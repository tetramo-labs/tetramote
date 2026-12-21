use crate::guest::{unavailable, Capture, Position, Window};
use crate::{DisplayInfo, InputInjector, InputRecord, Result, StreamConfig, StreamSink};
use std::sync::Arc;
use x11rb::connection::Connection;
use x11rb::protocol::{
    composite::{ConnectionExt as _, Redirect},
    xproto::{self as x, ConnectionExt as _},
};
use x11rb::rust_connection::RustConnection;

pub fn portal_capture(
    mut config: StreamConfig,
    window: bool,
    control: bool,
    sink: Arc<dyn StreamSink>,
) -> Result<Capture> {
    config.display_id = None;
    if !control {
        return Ok(Capture {
            stream: super::capture::view_only(window, config, sink)?,
            input: None,
        });
    }
    if window {
        return Err(unavailable());
    }
    let portal = Arc::new(super::portal::open(false)?);
    let stream = super::capture::start_portal(portal.clone(), config, sink)?;
    let input = Box::new(super::input::Injector::with_portal(portal)?);
    Ok(Capture {
        stream,
        input: Some(input),
    })
}

fn property(conn: &RustConnection, id: u32, name: &[u8]) -> Option<x::GetPropertyReply> {
    let atom = conn.intern_atom(true, name).ok()?.reply().ok()?.atom;
    conn.get_property(false, id, atom, x::AtomEnum::ANY, 0, 16384)
        .ok()?
        .reply()
        .ok()
}

fn owner(conn: &RustConnection, id: u32) -> Option<u32> {
    property(conn, id, b"_NET_WM_PID")?.value32()?.next()
}

pub fn windows() -> Result<Vec<Window>> {
    let mut list = vec![Window {
        id: 0,
        pid: 0,
        name: "Choose a window in the system dialog".into(),
        controllable: false,
    }];
    if let Ok((conn, index)) = x11rb::connect(None) {
        let root = conn.setup().roots[index].root;
        if let Some(ids) = property(&conn, root, b"_NET_CLIENT_LIST") {
            for id in ids.value32().into_iter().flatten() {
                let Some(pid) = owner(&conn, id).filter(|p| *p != std::process::id()) else {
                    continue;
                };
                let Some(title) = property(&conn, id, b"_NET_WM_NAME") else {
                    continue;
                };
                let name = String::from_utf8_lossy(&title.value).to_string();
                if !name.is_empty() {
                    list.push(Window {
                        id: id.into(),
                        pid,
                        name,
                        controllable: true,
                    })
                }
            }
        }
    }
    Ok(list)
}

struct Pixmap {
    conn: Arc<RustConnection>,
    root: u32,
    id: u32,
    pid: u32,
    pixmap: u32,
    w: u16,
    h: u16,
}

impl Pixmap {
    fn open(target: &Window) -> Result<Self> {
        let (conn, index) = x11rb::connect(None).map_err(|_| unavailable())?;
        let conn = Arc::new(conn);
        let root = conn.setup().roots[index].root;
        let id = target.id as u32;
        let pid = target.pid;
        if owner(&conn, id) != Some(pid) {
            return Err(unavailable());
        }
        conn.composite_query_version(0, 4)
            .map_err(|_| unavailable())?
            .reply()
            .map_err(|_| unavailable())?;
        conn.composite_redirect_window(id, Redirect::AUTOMATIC)
            .map_err(|_| unavailable())?
            .check()
            .map_err(|_| unavailable())?;
        let pixmap = conn.generate_id().map_err(|_| unavailable())?;
        conn.composite_name_window_pixmap(id, pixmap)
            .map_err(|_| unavailable())?
            .check()
            .map_err(|_| unavailable())?;
        let geo = conn
            .get_geometry(pixmap)
            .map_err(|_| unavailable())?
            .reply()
            .map_err(|_| unavailable())?;
        let (w, h) = (geo.width, geo.height);
        Ok(Self {
            conn,
            root,
            id,
            pid,
            pixmap,
            w,
            h,
        })
    }

    fn pixels(&self) -> Result<Vec<u8>> {
        let Self {
            ref conn,
            id,
            pid,
            pixmap,
            w,
            h,
            ..
        } = *self;
        let current = conn
            .get_geometry(id)
            .map_err(|_| unavailable())?
            .reply()
            .map_err(|_| unavailable())?;
        if current.width != w || current.height != h || owner(conn, id) != Some(pid) {
            return Err(unavailable());
        }
        Ok(conn
            .get_image(x::ImageFormat::Z_PIXMAP, pixmap, 0, 0, w, h, u32::MAX)
            .map_err(|_| unavailable())?
            .reply()
            .map_err(|_| unavailable())?
            .data)
    }
}

pub fn thumbnail(_: Option<u64>, window: Option<&Window>) -> Result<(u32, u32, Vec<u8>)> {
    let map = Pixmap::open(window.ok_or_else(unavailable)?)?;
    crate::guest::thumbnail_pixels(map.w.into(), map.h.into(), &map.pixels()?)
}

pub fn start(
    config: StreamConfig,
    target: &Window,
    control: bool,
    sink: Arc<dyn StreamSink>,
) -> Result<Capture> {
    let map = Pixmap::open(target)?;
    let Pixmap {
        ref conn,
        root,
        id,
        pid,
        w,
        h,
        ..
    } = map;
    let input = control.then(|| {
        Box::new(WindowInput {
            conn: conn.clone(),
            root,
            id,
            pid,
            position: Position::new(w.into(), h.into()),
        }) as Box<dyn InputInjector>
    });
    let stream = crate::guest::capture(target, (w.into(), h.into()), config, sink, move || {
        map.pixels()
    })?;
    Ok(Capture { stream, input })
}

struct WindowInput {
    conn: Arc<RustConnection>,
    root: u32,
    id: u32,
    pid: u32,
    position: Position,
}

impl WindowInput {
    fn send(&self, kind: u8, detail: u8, shift: bool) -> Result<()> {
        let (x, y) = self.position.pixels();
        let event = x::KeyPressEvent {
            response_type: kind,
            detail,
            sequence: 0,
            time: x11rb::CURRENT_TIME,
            root: self.root,
            event: self.id,
            child: 0,
            root_x: x,
            root_y: y,
            event_x: x,
            event_y: y,
            state: if shift {
                x::KeyButMask::SHIFT
            } else {
                x::KeyButMask::default()
            },
            same_screen: true,
        };
        self.conn
            .send_event(false, self.id, x::EventMask::NO_EVENT, event)
            .map_err(|_| unavailable())?
            .check()
            .map_err(|_| unavailable())
    }
}

impl InputInjector for WindowInput {
    fn set_display(&mut self, _: &DisplayInfo) {}
    fn handle(&mut self, record: &InputRecord) -> Result<()> {
        if owner(&self.conn, self.id) != Some(self.pid) {
            return Err(unavailable());
        }
        self.position.update(record);
        match record {
            InputRecord::Move { .. } | InputRecord::MoveTo { .. } => {
                self.send(x::MOTION_NOTIFY_EVENT, 0, false)?
            }
            InputRecord::Button { button, down, .. } => self.send(
                if *down {
                    x::BUTTON_PRESS_EVENT
                } else {
                    x::BUTTON_RELEASE_EVENT
                },
                match button {
                    1 => 3,
                    2 => 2,
                    _ => 1,
                },
                false,
            )?,
            InputRecord::Key {
                key_code,
                down,
                flags,
            } => {
                if let Some(code) =
                    crate::keymap::linux_evdev(*key_code).and_then(|v| u8::try_from(v + 8).ok())
                {
                    self.send(
                        if *down {
                            x::KEY_PRESS_EVENT
                        } else {
                            x::KEY_RELEASE_EVENT
                        },
                        code,
                        flags & tetra_core::input::FLAG_SHIFT != 0,
                    )?;
                }
            }
            InputRecord::Text(text) => {
                for ch in text.chars() {
                    for flags in [0, tetra_core::input::FLAG_SHIFT] {
                        if let Some(code) = (0..128)
                            .find(|code| crate::keymap::printable(*code, flags) == Some(ch))
                            .and_then(crate::keymap::linux_evdev)
                        {
                            self.send(x::KEY_PRESS_EVENT, (code + 8) as u8, flags != 0)?;
                            self.send(x::KEY_RELEASE_EVENT, (code + 8) as u8, flags != 0)?;
                            break;
                        }
                    }
                }
            }
            InputRecord::Scroll { dy, .. } if *dy != 0. => {
                let button = if *dy > 0. { 5 } else { 4 };
                self.send(x::BUTTON_PRESS_EVENT, button, false)?;
                self.send(x::BUTTON_RELEASE_EVENT, button, false)?;
            }
            _ => {}
        }
        Ok(())
    }
}
