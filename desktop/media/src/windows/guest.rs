use crate::guest::{unavailable, Capture, Position, Window};
use crate::{DisplayInfo, InputInjector, InputRecord, Result, StreamConfig, StreamSink};
use std::{mem::size_of, sync::Arc};
use windows::core::BOOL;
use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::Storage::Xps::{PrintWindow, PRINT_WINDOW_FLAGS};
use windows::Win32::UI::WindowsAndMessaging::*;

fn owner(hwnd: HWND) -> u32 {
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    pid
}

unsafe extern "system" fn collect(hwnd: HWND, param: LPARAM) -> BOOL {
    let pid = owner(hwnd);
    if pid != 0
        && pid != std::process::id()
        && IsWindowVisible(hwnd).as_bool()
        && !IsIconic(hwnd).as_bool()
    {
        let mut title = [0u16; 512];
        let n = GetWindowTextW(hwnd, &mut title);
        if n > 0 {
            let list = &mut *(param.0 as *mut Vec<Window>);
            list.push(Window {
                id: hwnd.0 as u64,
                pid,
                name: String::from_utf16_lossy(&title[..n as usize]),
                controllable: true,
            });
        }
    }
    true.into()
}

pub fn windows() -> Result<Vec<Window>> {
    super::dpi_aware();
    let mut list = Vec::new();
    unsafe {
        EnumWindows(
            Some(collect),
            LPARAM(&mut list as *mut Vec<Window> as isize),
        )
    }
    .map_err(|_| unavailable())?;
    Ok(list)
}

fn dimensions(hwnd: HWND, pid: u32) -> Result<(u32, u32)> {
    if owner(hwnd) != pid || !unsafe { IsWindowVisible(hwnd) }.as_bool() {
        return Err(unavailable());
    }
    let mut rect = RECT::default();
    unsafe { GetClientRect(hwnd, &mut rect) }.map_err(|_| unavailable())?;
    Ok((rect.right as u32, rect.bottom as u32))
}

fn pixels(hwnd: HWND, pid: u32, size: (u32, u32)) -> Result<Vec<u8>> {
    if dimensions(hwnd, pid)? != size {
        return Err(unavailable());
    }
    bitmap(size, |dc| unsafe {
        PrintWindow(hwnd, dc, PRINT_WINDOW_FLAGS(3)).as_bool()
    })
}

fn bitmap((w, h): (u32, u32), paint: impl FnOnce(HDC) -> bool) -> Result<Vec<u8>> {
    if w < 2 || h < 2 || w > 16384 || h > 16384 {
        return Err(unavailable());
    }
    let bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w as i32,
            biHeight: -(h as i32),
            biPlanes: 1,
            biBitCount: 32,
            ..Default::default()
        },
        ..Default::default()
    };
    unsafe {
        let mut bits = std::ptr::null_mut();
        let bitmap = CreateDIBSection(None, &bmi, DIB_RGB_COLORS, &mut bits, None, 0)
            .map_err(|_| unavailable())?;
        let dc = CreateCompatibleDC(None);
        let old = SelectObject(dc, bitmap.into());
        let data = if !bits.is_null() && !old.is_invalid() && paint(dc) {
            let _ = GdiFlush();
            Some(std::slice::from_raw_parts(bits.cast::<u8>(), (w * h * 4) as usize).to_vec())
        } else {
            None
        };
        SelectObject(dc, old);
        let _ = DeleteDC(dc);
        let _ = DeleteObject(bitmap.into());
        data.ok_or_else(unavailable)
    }
}

pub fn thumbnail(display: Option<u64>, window: Option<&Window>) -> Result<(u32, u32, Vec<u8>)> {
    super::dpi_aware();
    let (w, h, pixels) = if let Some(target) = window {
        let hwnd = HWND(target.id as *mut _);
        if unsafe { IsHungAppWindow(hwnd) }.as_bool() {
            return Err(unavailable());
        }
        let (w, h) = dimensions(hwnd, target.pid)?;
        (w, h, pixels(hwnd, target.pid, (w, h))?)
    } else {
        let out = super::display::outputs()?
            .into_iter()
            .find(|o| Some(o.info.id) == display)
            .ok_or_else(unavailable)?;
        let (w, h) = (out.info.width, out.info.height);
        let buffer = bitmap((w, h), |dc| unsafe {
            let screen = GetDC(None);
            if screen.is_invalid() {
                return false;
            }
            let ok = BitBlt(
                dc,
                0,
                0,
                w as i32,
                h as i32,
                Some(screen),
                out.rect.left,
                out.rect.top,
                SRCCOPY,
            )
            .is_ok();
            ReleaseDC(None, screen);
            ok
        })?;
        (w, h, buffer)
    };
    crate::guest::thumbnail_pixels(w, h, &pixels)
}

pub fn start(
    config: StreamConfig,
    target: &Window,
    control: bool,
    sink: Arc<dyn StreamSink>,
) -> Result<Capture> {
    let id = target.id;
    let pid = target.pid;
    let size = dimensions(HWND(id as *mut _), pid)?;
    let input = control.then(|| {
        Box::new(WindowInput {
            id,
            pid,
            position: Position::new(size.0, size.1),
        }) as Box<dyn InputInjector>
    });
    let stream = crate::guest::capture(target, size, config, sink, move || {
        pixels(HWND(id as *mut _), pid, size)
    })?;
    Ok(Capture { stream, input })
}

struct WindowInput {
    id: u64,
    pid: u32,
    position: Position,
}

impl InputInjector for WindowInput {
    fn set_display(&mut self, _: &DisplayInfo) {}
    fn handle(&mut self, record: &InputRecord) -> Result<()> {
        let hwnd = HWND(self.id as *mut _);
        if dimensions(hwnd, self.pid)? != (self.position.width, self.position.height) {
            return Err(unavailable());
        }
        self.position.update(record);
        let (x, y) = self.position.pixels();
        let mut pt = POINT {
            x: x.into(),
            y: y.into(),
        };
        let mut dest = hwnd;
        unsafe {
            if matches!(record, InputRecord::Key { .. } | InputRecord::Text(_)) {
                let mut info = GUITHREADINFO {
                    cbSize: size_of::<GUITHREADINFO>() as u32,
                    ..Default::default()
                };
                let thread = GetWindowThreadProcessId(hwnd, None);
                if GetGUIThreadInfo(thread, &mut info).is_ok()
                    && IsChild(hwnd, info.hwndFocus).as_bool()
                {
                    dest = info.hwndFocus;
                }
            } else {
                let child = ChildWindowFromPointEx(hwnd, pt, CWP_SKIPINVISIBLE | CWP_SKIPDISABLED);
                if IsChild(hwnd, child).as_bool() {
                    dest = child;
                    ClientToScreen(hwnd, &mut pt)
                        .ok()
                        .map_err(|_| unavailable())?;
                    ScreenToClient(dest, &mut pt)
                        .ok()
                        .map_err(|_| unavailable())?;
                }
            }
        }
        let post = |msg: u32, w: usize, l: isize| {
            if owner(dest) != self.pid
                || (dest != hwnd && !unsafe { IsChild(hwnd, dest) }.as_bool())
            {
                return Err(unavailable());
            }
            unsafe { PostMessageW(Some(dest), msg, WPARAM(w), LPARAM(l)) }
                .map_err(|_| unavailable())
        };
        let point = |p: POINT| (p.x as u16 as isize) | ((p.y as u16 as isize) << 16);
        match record {
            InputRecord::Move { .. } | InputRecord::MoveTo { .. } => {
                post(WM_MOUSEMOVE, 0, point(pt))?
            }
            InputRecord::Button { button, down, .. } => {
                let (press, release, mask) = match button {
                    1 => (WM_RBUTTONDOWN, WM_RBUTTONUP, 2),
                    2 => (WM_MBUTTONDOWN, WM_MBUTTONUP, 16),
                    _ => (WM_LBUTTONDOWN, WM_LBUTTONUP, 1),
                };
                post(
                    if *down { press } else { release },
                    if *down { mask } else { 0 },
                    point(pt),
                )?;
            }
            InputRecord::Scroll { dy, .. } if *dy != 0. => {
                unsafe { ClientToScreen(dest, &mut pt) }
                    .ok()
                    .map_err(|_| unavailable())?;
                post(
                    WM_MOUSEWHEEL,
                    ((if *dy > 0. { -120i16 } else { 120i16 }) as u16 as usize) << 16,
                    point(pt),
                )?;
            }
            InputRecord::Key {
                key_code,
                down,
                flags,
            } => {
                if let Some(ch) = crate::keymap::printable(*key_code, *flags) {
                    if *down {
                        post(WM_CHAR, ch as usize, 1)?
                    }
                } else if let Some(vk) = crate::keymap::windows_virtual_key(*key_code) {
                    post(if *down { WM_KEYDOWN } else { WM_KEYUP }, vk as usize, 1)?;
                }
            }
            InputRecord::Text(text) => {
                for unit in text.encode_utf16() {
                    post(WM_CHAR, unit as usize, 1)?
                }
            }
            _ => {}
        }
        Ok(())
    }
}
