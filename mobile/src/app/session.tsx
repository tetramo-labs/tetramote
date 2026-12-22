import type {BottomSheetModal} from "@gorhom/bottom-sheet"
import * as NavigationBar from "expo-navigation-bar"
import {useFocusEffect} from "expo-router"
import {StatusBar} from "expo-status-bar"
import {useCallback, useEffect, useRef, useState, type ReactNode} from "react"
import {BackHandler, Platform, Pressable, useWindowDimensions, View, type ViewStyle} from "react-native"
import Animated, {useAnimatedStyle, useDerivedValue, withTiming} from "react-native-reanimated"
import {ReservedRegionsProvider, useReservedRegions} from "react-native-reserved-regions"
import {scheduleOnRN} from "react-native-worklets"

import {Text} from "@/components/ignite/Text"
import {ActionSheet} from "@/components/session/ActionSheet"
import {AppDock, KeyboardDock} from "@/components/session/AppDock"
import {useDesktopTools} from "@/components/session/useDesktopTools"
import {ClipboardSheet} from "@/components/session/ClipboardSheet"
import {DisplaySheet} from "@/components/session/DisplaySheet"
import {KeyboardInput, type KeyboardHandle} from "@/components/session/KeyboardInput"
import {KeyboardTrackpad} from "@/components/session/KeyboardTrackpad"
import {DEFAULT_ASPECT, RemoteSurface, useZoomControls} from "@/components/session/RemoteSurface"
import {SessionOverlay} from "@/components/session/SessionOverlay"
import {HardwareTextInput} from "@/components/session/HardwareTextInput"
import {HingeObserver} from "@/components/session/HingeObserver"
import {CornerHandle} from "@/components/session/CornerHandle"
import {
  BottomRail,
  ControlsHandle,
  RowActions,
  SessionToolbar,
  useSessionActions,
} from "@/components/session/SessionToolbar"
import {StatusPill} from "@/components/session/StatusPill"
import {StreamSheet} from "@/components/session/StreamSheet"
import {TrackpadPanel} from "@/components/session/TrackpadPanel"
import {useHardwareKeyboard} from "@/components/session/useHardwareKeyboard"
import {useHardwareMouse} from "@/components/session/useHardwareMouse"
import GlassView from "@/components/ui/GlassView"
import {useSaferAreaInsets} from "@/contexts/SaferAreaContext"
import {useAppTheme} from "@/contexts/ThemeContext"
import {translate} from "@/i18n"
import {useAutoHide} from "@/hooks/useAutoHide"
import {useLayout} from "@/hooks/useLayout"
import {RAIL_BUTTON, RAIL_GAP} from "@/services/railLayout"
import {applyPointer, disconnect, send} from "@/services/remote"
import {FLOATING_TOOLBAR_SPACE, PANEL_GAP, STATUS_GAP_MIN, sessionLayout, type Rect} from "@/services/sessionLayout"
import {useNavigationStore} from "@/stores/navigation"
import {useRailActions} from "@/stores/railToolbar"
import {useSessionStore} from "@/stores/session"
import {useSetting} from "@/stores/settings"

const PANEL_PADDING = 12

const rectStyle = (r: Rect): ViewStyle => ({
  position: "absolute",
  left: r.x,
  top: r.y,
  width: r.width,
  height: r.height,
})

function PermissionBanner() {
  const screenRecording = useSessionStore((s) => s.screenRecording)
  const accessibility = useSessionStore((s) => s.accessibility)
  const tx =
    screenRecording === false
      ? "session:needsScreenRecording"
      : accessibility === false
        ? "session:needsAccessibility"
        : null
  if (!tx) return null
  return (
    <GlassView className="rounded-2xl" style={{backgroundColor: "rgba(46,46,46,0.9)", maxWidth: 420}}>
      <Text tx={tx} size="xs" className="px-3 py-2" style={{color: "#fafafa"}} />
    </GlassView>
  )
}

function Fade({visible, children, style}: {visible: boolean; children: ReactNode; style?: ViewStyle}) {
  const animated = useAnimatedStyle(() => ({opacity: withTiming(visible ? 1 : 0, {duration: visible ? 200 : 300})}))
  return (
    <Animated.View pointerEvents={visible ? "box-none" : "none"} style={[style, animated]}>
      {children}
    </Animated.View>
  )
}

function SessionBody() {
  const {themeContext} = useAppTheme()
  const [connectionDetails] = useSetting("show_connection_details")
  const {width, height} = useWindowDimensions()
  const insets = useSaferAreaInsets()
  const layout = useLayout()
  const regions = useReservedRegions()
  const goHome = useNavigationStore((s) => s.goHome)
  const push = useNavigationStore((s) => s.push)
  const video = useSessionStore((s) => s.video)
  const hasApps = useSessionStore((s) => s.apps.length > 0)
  const access = useSessionStore((s) => s.guestAccess)
  const viewOnly = access === "pending" || access === "view"
  const phase = useSessionStore((s) => s.phase)
  const fullScreen = useSessionStore((s) => s.fullScreen)
  const [autoHide] = useSetting("auto_hide_controls")
  const [pointerMode] = useSetting("pointer_mode")
  const [showLocalPointer] = useSetting("show_local_pointer")
  const [showKeyboard] = useSetting("keyboard_trackpad")
  const inputMode = useSessionStore((s) => s.inputMode)
  const pointerPainted = pointerMode === "absolute" && showLocalPointer && inputMode === "trackpad"
  const zoomControls = useZoomControls()
  const keyboard = useRef<KeyboardHandle>(null)
  const displaySheet = useRef<BottomSheetModal>(null)
  const actionSheet = useRef<BottomSheetModal>(null)
  const pickingFile = useSessionStore((s) => s.pickingFile)
  const hasPath = useSessionStore((s) => s.path !== null)
  const practice = useSessionStore((s) => s.practice)
  const keyboardTrackpad = !access && (practice || showKeyboard)
  const clipboardSheet = useRef<BottomSheetModal>(null)
  const streamSheet = useRef<BottomSheetModal>(null)
  const [zoomed, setZoomed] = useState(false)
  const [halfOpen, setHalfOpen] = useState(false)
  const [revealDots, setRevealDots] = useState(0)

  useDerivedValue(() => {
    scheduleOnRN(setZoomed, zoomControls.zoom.value > 1.01)
  })

  const leave = () => {
    disconnect()
    goHome()
  }

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        disconnect()
        goHome()
        return true
      })
      return () => sub.remove()
    }, [goHome]),
  )

  useEffect(() => () => disconnect(), [])
  useHardwareKeyboard()
  useHardwareMouse(zoomControls)

  useEffect(() => {
    applyPointer()
  }, [pointerPainted, phase])

  useEffect(() => {
    if (Platform.OS !== "android") return
    NavigationBar.setVisibilityAsync(fullScreen ? "hidden" : "visible")
    return () => {
      NavigationBar.setVisibilityAsync("visible")
    }
  }, [fullScreen])

  const resetZoom = () => {
    useSessionStore.setState({fitted: null})
    zoomControls.zoom.value = withTiming(1)
    zoomControls.offsetX.value = withTiming(0)
    zoomControls.offsetY.value = withTiming(0)
  }

  const fold = regions.find((r) => r.kind === "division")?.frame ?? null
  const plan = sessionLayout({
    width,
    height,
    insets: {top: insets.top, bottom: insets.bottom, left: layout.insetLeft, right: layout.insetRight},
    rail: layout.rail,
    aspect: video ? video.width / video.height : DEFAULT_ASPECT,
    fold,
    halfOpen,
    fullScreen,
    dock: !access && phase === "connected",
    hasApps,
    viewOnly,
    status: !!access || (connectionDetails && hasPath),
    keyboard: keyboardTrackpad,
  })
  useDesktopTools(zoomControls, plan.video)
  const laptop = plan.toolbar === "bottomRail"
  const roomBelow = height - insets.bottom - (plan.video.y + plan.video.height)
  const overScreen = plan.toolbar === "floating" && roomBelow < FLOATING_TOOLBAR_SPACE
  const controls = useAutoHide((autoHide || fullScreen) && overScreen && phase === "connected")

  const grouped = plan.kind === "stacked" && !!plan.groupedKeyboard
  const openClipboard = () => {
    send({t: "getClipboard"})
    clipboardSheet.current?.present()
  }
  const toolbarActions = useSessionActions({
    onClipboard: grouped ? openClipboard : undefined,
    zoomed,
    onUse: controls.show,
    onDisconnect: leave,
    onKeyboard: () => keyboard.current?.toggle(),
    onDisplays: () => displaySheet.current?.present(),
    onActions: () => actionSheet.current?.present(),
    onResetZoom: resetZoom,
    onSettings: () => push("/settings"),
  })
  const actions =
    plan.kind === "stacked" && plan.dock ? toolbarActions.filter((action) => action.key !== "actions") : toolbarActions
  useRailActions(plan.toolbar === "rail" && !grouped ? actions : [], keyboardTrackpad && plan.kind === "stacked")
  const bottomRailFits =
    plan.kind === "stacked" &&
    actions.length * RAIL_BUTTON + (actions.length - 1) * RAIL_GAP <= plan.panel.width - 2 * PANEL_PADDING

  const status = (centered: boolean) => (
    <Fade visible={controls.visible} style={{gap: 8, alignItems: centered ? "center" : "flex-start"}}>
      {access && access !== "pending" && (
        <Text
          tx={access === "view" ? "session:viewOnly" : "session:guestControl"}
          size="xs"
          className="rounded-full bg-primary-foreground text-foreground px-3 py-1"
        />
      )}
      {!access && connectionDetails && <StatusPill onPress={() => streamSheet.current?.present()} />}
      <PermissionBanner />
    </Fade>
  )
  const statusGap = plan.gap && plan.gap.height >= STATUS_GAP_MIN ? plan.gap : null
  const inlineToolbar = (vertical: boolean) =>
    controls.visible ? (
      <SessionToolbar actions={actions} vertical={vertical} />
    ) : fullScreen ? null : (
      <ControlsHandle onPress={controls.show} />
    )

  return (
    <View className="flex-1 bg-background">
      <StatusBar
        style={themeContext === "dark" ? "light" : "dark"}
        hidden={!pickingFile && (fullScreen || laptop || !layout.rail)}
        verticalBarBehaviorIOS={fullScreen || laptop ? "disabled" : "automatic"}
      />
      {fullScreen && !controls.visible && (
        <Pressable
          className="absolute inset-0"
          accessibilityLabel={translate("session:showControls")}
          onPress={() => setRevealDots((n) => n + 1)}
        />
      )}
      <View style={rectStyle(plan.video)}>
        <RemoteSurface zoomControls={zoomControls} onThreeFingerTap={controls.toggle} />
      </View>

      {plan.kind === "stacked" && plan.dock && (
        <View style={rectStyle(plan.dock)}>
          {grouped ? (
            <KeyboardDock
              width={plan.dock.width}
              stacked={!!plan.stackedDock}
              rail={plan.dock.width === width ? layout.rail : null}
              actions={actions}
              onSwitch={resetZoom}
            />
          ) : (
            <AppDock width={plan.dock.width} onActions={() => actionSheet.current?.present()} onSwitch={resetZoom} />
          )}
        </View>
      )}

      {plan.kind === "stacked" && keyboardTrackpad ? (
        <>
          {!statusGap && (
            <View
              pointerEvents="box-none"
              className="absolute"
              style={{top: plan.video.y + 8, left: plan.video.x + 12}}>
              {status(false)}
            </View>
          )}
          <View className="px-2 pb-2" style={rectStyle(plan.panel)}>
            <KeyboardTrackpad
              screenWidth={plan.video.width}
              zoomControls={zoomControls}
              onThreeFingerTap={controls.toggle}
              onPhoneKeyboard={() => keyboard.current?.toggle()}
              grouped={grouped}
              stackedDock={plan.stackedDock}
              actions={!grouped && plan.toolbar !== "rail" ? <RowActions actions={actions} /> : null}
            />
          </View>
        </>
      ) : plan.kind === "stacked" && plan.trackpad ? (
        <>
          {!statusGap && (
            <View pointerEvents="box-none" className="px-3" style={rectStyle(access ? plan.video : plan.panel)}>
              {status(false)}
            </View>
          )}
          <View style={rectStyle(plan.trackpad)}>
            <TrackpadPanel
              bare
              screenWidth={plan.video.width}
              zoomControls={zoomControls}
              onThreeFingerTap={controls.toggle}
            />
          </View>
        </>
      ) : plan.kind === "stacked" ? (
        <View style={rectStyle(plan.panel)}>
          <TrackpadPanel
            aspect={plan.trackpadAspect}
            headerSpace={(access || connectionDetails) && !statusGap ? STATUS_GAP_MIN - PANEL_GAP : 0}
            headerLift={PANEL_GAP}
            screenWidth={plan.video.width}
            zoomControls={zoomControls}
            onThreeFingerTap={controls.toggle}
            header={statusGap ? undefined : status(plan.trackpadAspect !== undefined)}
            footer={
              plan.toolbar === "rail" ? null : laptop || bottomRailFits ? (
                <BottomRail actions={actions} />
              ) : (
                <View className="items-center">{inlineToolbar(false)}</View>
              )
            }
          />
        </View>
      ) : (
        <>
          {fullScreen ? (
            <View
              pointerEvents="box-none"
              className="absolute"
              style={{
                bottom: insets.bottom + 12 + (plan.toolbar === "floating" ? FLOATING_TOOLBAR_SPACE : 0),
                left: insets.left + 12,
              }}>
              {status(false)}
            </View>
          ) : (
            !statusGap && (
              <View
                pointerEvents="box-none"
                className="absolute"
                style={{top: insets.top + 8, left: layout.insetLeft + 12}}>
                {status(false)}
              </View>
            )
          )}
          {plan.toolbar === "side" && (
            <View
              pointerEvents="box-none"
              className="absolute justify-center"
              style={{top: 0, bottom: 0, right: insets.right + 8}}>
              {inlineToolbar(true)}
            </View>
          )}
          {plan.toolbar === "floating" && (
            <View
              pointerEvents="box-none"
              className="absolute items-center"
              style={{left: 0, right: 0, bottom: insets.bottom + 8}}>
              {inlineToolbar(false)}
            </View>
          )}
          {fullScreen && !controls.visible && (
            <CornerHandle
              origin={plan.toolbar === "side" ? "right" : "bottom"}
              reveal={revealDots}
              onOpen={controls.show}
            />
          )}
        </>
      )}

      {statusGap && (
        <View pointerEvents="box-none" className="items-center justify-center" style={rectStyle(statusGap)}>
          {status(true)}
        </View>
      )}

      <HingeObserver onHalfOpenChange={setHalfOpen} />
      {!practice && <SessionOverlay onBack={leave} />}
      <KeyboardInput ref={keyboard} dockTop={laptop ? plan.panel.y : null} />
      {!viewOnly && <HardwareTextInput />}
      <DisplaySheet ref={displaySheet} />
      <ActionSheet ref={actionSheet} video={plan.video} onSwitch={resetZoom} onClipboard={openClipboard} />
      <ClipboardSheet ref={clipboardSheet} />
      <StreamSheet ref={streamSheet} />
    </View>
  )
}

export default function SessionScreen() {
  const {theme} = useAppTheme()
  return (
    <ReservedRegionsProvider style={{flex: 1, backgroundColor: theme.colors.background}}>
      <SessionBody />
    </ReservedRegionsProvider>
  )
}
