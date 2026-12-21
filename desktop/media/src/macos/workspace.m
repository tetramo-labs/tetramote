#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <IOKit/hidsystem/ev_keymap.h>
#import <IOKit/pwr_mgt/IOPMLib.h>

@interface TetraWorkspace : NSObject
@property(nonatomic) IOPMAssertionID assertion;
@property(nonatomic, strong) NSMutableDictionary *icons;
@property(nonatomic, strong) NSMutableArray *windows;
@end

@implementation TetraWorkspace
@end

void *tetra_workspace_new(void) {
    @autoreleasepool {
        TetraWorkspace *session = [TetraWorkspace new];
        session.icons = [NSMutableDictionary dictionary];
        session.windows = [NSMutableArray array];
        IOPMAssertionID assertion = kIOPMNullAssertionID;
        if (IOPMAssertionCreateWithName(kIOPMAssertionTypePreventUserIdleDisplaySleep,
                kIOPMAssertionLevelOn, CFSTR("Tetramote remote session"), &assertion) == kIOReturnSuccess)
            session.assertion = assertion;
        return (__bridge_retained void *)session;
    }
}

static NSString *iconPNG(NSImage *icon) {
    if (!icon) return @"";
    NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
        pixelsWide:56 pixelsHigh:56 bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO
        colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
    [NSGraphicsContext saveGraphicsState];
    NSGraphicsContext.currentContext = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
    [icon drawInRect:NSMakeRect(0, 0, 56, 56)];
    [NSGraphicsContext restoreGraphicsState];
    NSData *data = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    return [data base64EncodedStringWithOptions:0] ?: @"";
}

char *tetra_apps(void *ptr) {
    @autoreleasepool {
        TetraWorkspace *session = (__bridge TetraWorkspace *)ptr;
        NSMutableArray *apps = [NSMutableArray array];
        dispatch_sync(dispatch_get_main_queue(), ^{
            NSMutableDictionary *icons = [NSMutableDictionary dictionary];
            for (NSRunningApplication *app in NSWorkspace.sharedWorkspace.runningApplications) {
                if (app.processIdentifier <= 0) continue;
                if (app.activationPolicy != NSApplicationActivationPolicyRegular || app.terminated) continue;
                NSNumber *pid = @(app.processIdentifier);
                icons[pid] = session.icons[pid] ?: iconPNG(app.icon);
                [apps addObject:@{@"id":pid, @"name":app.localizedName ?: @"", @"icon":icons[pid], @"active":@(app.active)}];
                if (apps.count == 48) break;
            }
            session.icons = icons;
        });
        NSData *data = [NSJSONSerialization dataWithJSONObject:apps options:0 error:nil];
        return strdup([[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding].UTF8String ?: "[]");
    }
}

bool tetra_activate(pid_t pid) {
    @autoreleasepool {
        __block BOOL ok = NO;
        dispatch_sync(dispatch_get_main_queue(), ^{
            NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
            if (app && app.activationPolicy == NSApplicationActivationPolicyRegular)
                ok = [app activateWithOptions:NSApplicationActivateAllWindows];
        });
        return ok;
    }
}

static id attribute(AXUIElementRef element, CFStringRef key) {
    CFTypeRef value = NULL;
    AXUIElementCopyAttributeValue(element, key, &value);
    return CFBridgingRelease(value);
}

static BOOL frameOf(AXUIElementRef window, CGRect *frame) {
    id pos = attribute(window, kAXPositionAttribute);
    id size = attribute(window, kAXSizeAttribute);
    return pos && size && CFGetTypeID((__bridge CFTypeRef)pos) == AXValueGetTypeID()
        && CFGetTypeID((__bridge CFTypeRef)size) == AXValueGetTypeID()
        && AXValueGetValue((__bridge AXValueRef)pos, kAXValueCGPointType, &frame->origin)
        && AXValueGetValue((__bridge AXValueRef)size, kAXValueCGSizeType, &frame->size);
}

static BOOL setFrame(AXUIElementRef window, CGRect frame) {
    AXValueRef pos = AXValueCreate(kAXValueCGPointType, &frame.origin);
    AXValueRef size = AXValueCreate(kAXValueCGSizeType, &frame.size);
    AXUIElementSetAttributeValue(window, kAXSizeAttribute, size);
    AXError moved = AXUIElementSetAttributeValue(window, kAXPositionAttribute, pos);
    AXError resized = AXUIElementSetAttributeValue(window, kAXSizeAttribute, size);
    CFRelease(pos);
    CFRelease(size);
    return moved == kAXErrorSuccess && resized == kAXErrorSuccess;
}

bool tetra_fit(void *ptr, uint32_t display, double width, double height, double *rect) {
    @autoreleasepool {
        TetraWorkspace *session = (__bridge TetraWorkspace *)ptr;
        __block CGRect area = CGRectZero;
        __block pid_t pid = 0;
        dispatch_sync(dispatch_get_main_queue(), ^{
            pid = NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier;
            for (NSScreen *screen in NSScreen.screens) {
                if ([screen.deviceDescription[@"NSScreenNumber"] unsignedIntValue] != display) continue;
                area = screen.visibleFrame;
                area.origin.y = NSMaxY(NSScreen.screens.firstObject.frame) - NSMaxY(area);
            }
        });
        if (pid <= 0 || CGRectIsEmpty(area) || !AXIsProcessTrusted()) return false;
        AXUIElementRef app = AXUIElementCreateApplication(pid);
        AXUIElementSetMessagingTimeout(app, 0.5);
        id selected = attribute(app, kAXFocusedWindowAttribute);
        CFRelease(app);
        if (!selected || CFGetTypeID((__bridge CFTypeRef)selected) != AXUIElementGetTypeID()) return false;
        AXUIElementRef window = (__bridge AXUIElementRef)selected;
        AXUIElementSetMessagingTimeout(window, 0.5);
        CGRect original;
        if ([attribute(window, CFSTR("AXFullScreen")) boolValue] || !frameOf(window, &original)) return false;
        BOOL saved = NO;
        for (NSArray *entry in session.windows)
            if (CFEqual((__bridge CFTypeRef)entry[0], window)) saved = YES;
        if (!saved) [session.windows addObject:@[selected, [NSValue valueWithRect:original]]];
        double scale = MIN(2, MIN(area.size.width / width, area.size.height / height));
        CGRect target = CGRectMake(round(CGRectGetMidX(area) - width * scale / 2),
            round(CGRectGetMidY(area) - height * scale / 2), floor(width * scale), floor(height * scale));
        CGRect actual;
        if (!setFrame(window, target) || !frameOf(window, &actual) || CGRectIsEmpty(actual)) {
            setFrame(window, original);
            if (!saved) [session.windows removeLastObject];
            return false;
        }
        CGRect bounds = CGDisplayBounds(display);
        rect[0] = (actual.origin.x - bounds.origin.x) / bounds.size.width;
        rect[1] = (actual.origin.y - bounds.origin.y) / bounds.size.height;
        rect[2] = actual.size.width / bounds.size.width;
        rect[3] = actual.size.height / bounds.size.height;
        return true;
    }
}

void tetra_restore(void *ptr) {
    @autoreleasepool {
        TetraWorkspace *session = (__bridge TetraWorkspace *)ptr;
        for (NSArray *entry in session.windows)
            setFrame((__bridge AXUIElementRef)entry[0], [entry[1] rectValue]);
        [session.windows removeAllObjects];
    }
}

void tetra_workspace_drop(void *ptr) {
    @autoreleasepool {
        tetra_restore(ptr);
        TetraWorkspace *session = CFBridgingRelease(ptr);
        if (session.assertion) IOPMAssertionRelease(session.assertion);
    }
}

bool tetra_media_key(unsigned key) {
    @autoreleasepool {
        const int keys[] = { NX_KEYTYPE_SOUND_DOWN, NX_KEYTYPE_MUTE, NX_KEYTYPE_SOUND_UP,
                             NX_KEYTYPE_PREVIOUS, NX_KEYTYPE_PLAY, NX_KEYTYPE_NEXT };
        if (key >= sizeof(keys)/sizeof(keys[0]) || !AXIsProcessTrusted()) return false;
        for (int state = 0xa00; state <= 0xb00; state += 0x100) {
            NSEvent *event = [NSEvent otherEventWithType:NSEventTypeSystemDefined location:NSZeroPoint
                modifierFlags:state timestamp:0 windowNumber:0 context:nil subtype:8
                data1:(keys[key] << 16) | state data2:-1];
            if (!event.CGEvent) return false;
            CGEventPost(kCGHIDEventTap, event.CGEvent);
        }
        return true;
    }
}

#import <dlfcn.h>

static id childAt(AXUIElementRef parent, CGPoint point, unsigned depth, unsigned *remaining) {
    if (!depth || !*remaining) return nil;
    NSArray *children = attribute(parent, kAXChildrenAttribute);
    if (![children isKindOfClass:NSArray.class]) return nil;
    for (id child in children) {
        if (!*remaining) break;
        (*remaining)--;
        if (CFGetTypeID((__bridge CFTypeRef)child) != AXUIElementGetTypeID()) continue;
        AXUIElementRef element = (__bridge AXUIElementRef)child;
        CGRect bounds;
        if (frameOf(element, &bounds) && CGRectContainsPoint(bounds, point))
            return childAt(element, point, depth - 1, remaining) ?: child;
    }
    return nil;
}

bool tetra_window_action(pid_t pid, uint32_t ident, float x, float y, const uint8_t *bytes, size_t length, int action) {
    @autoreleasepool {
        typedef AXError (*WindowID)(AXUIElementRef, CGWindowID *);
        WindowID windowID = (WindowID)dlsym(RTLD_DEFAULT, "_AXUIElementGetWindow");
        if (!windowID || !AXIsProcessTrusted()) return false;
        id owner = CFBridgingRelease(AXUIElementCreateApplication(pid));
        AXUIElementRef app = (__bridge AXUIElementRef)owner;
        AXUIElementSetMessagingTimeout(app, 0.25);
        id selected = nil;
        for (id item in attribute(app, kAXWindowsAttribute)) {
            CGWindowID number = 0;
            if (windowID((__bridge AXUIElementRef)item, &number) == kAXErrorSuccess && number == ident) {
                selected = item;
                break;
            }
        }
        if (!selected) return false;
        if (action == 0) return true;
        AXUIElementRef window = (__bridge AXUIElementRef)selected;
        id target;
        if (action == 2 || action == 3) {
            target = attribute(app, kAXFocusedUIElementAttribute);
        } else {
            CGRect frame;
            if (!frameOf(window, &frame)) return false;
            AXUIElementRef hit = NULL;
            CGPoint point = CGPointMake(frame.origin.x + x * (frame.size.width - 1), frame.origin.y + y * (frame.size.height - 1));
            AXUIElementCopyElementAtPosition(app, point.x, point.y, &hit);
            target = CFBridgingRelease(hit);
            id hitWindow = target ? attribute((__bridge AXUIElementRef)target, kAXWindowAttribute) : nil;
            if (!hitWindow || !CFEqual((__bridge CFTypeRef)hitWindow, window)) {
                unsigned remaining = 256;
                target = childAt(window, point, 16, &remaining);
            }
        }
        if (!target) return false;
        AXUIElementRef element = (__bridge AXUIElementRef)target;
        id parent = attribute(element, kAXWindowAttribute);
        if (!parent || !CFEqual((__bridge CFTypeRef)parent, window)) return false;
        if (action == 1) {
            if (AXUIElementPerformAction(element, kAXPressAction) == kAXErrorSuccess) return true;
            return AXUIElementSetAttributeValue(element, kAXFocusedAttribute, kCFBooleanTrue) == kAXErrorSuccess;
        }
        if (action == 4 || action == 5)
            return AXUIElementPerformAction(element, action == 4 ? CFSTR("AXScrollDownByPage") : CFSTR("AXScrollUpByPage")) == kAXErrorSuccess;
        if (action == 3) {
            id value = attribute(element, kAXSelectedTextRangeAttribute);
            CFRange range;
            if (!value || CFGetTypeID((__bridge CFTypeRef)value) != AXValueGetTypeID()
                || !AXValueGetValue((__bridge AXValueRef)value, kAXValueCFRangeType, &range)) return false;
            if (!range.length && range.location > 0) {
                range.location--;
                range.length++;
                id changed = CFBridgingRelease(AXValueCreate(kAXValueCFRangeType, &range));
                if (AXUIElementSetAttributeValue(element, kAXSelectedTextRangeAttribute, (__bridge CFTypeRef)changed) != kAXErrorSuccess) return false;
            }
        }
        NSString *text = [[NSString alloc] initWithBytes:bytes length:length encoding:NSUTF8StringEncoding];
        return text && AXUIElementSetAttributeValue(element, kAXSelectedTextAttribute, (__bridge CFStringRef)text) == kAXErrorSuccess;
    }
}
