#![cfg(target_os = "linux")]

use std::sync::{mpsc, Arc};
use std::time::Duration;
use tetra_media::{
    guest, AudioPacket, EncodedFrame, InputRecord, MediaError, StreamConfig, StreamSink,
};
use x11rb::connection::Connection;
use x11rb::protocol::{xproto::*, Event};
use x11rb::wrapper::ConnectionExt as _;

struct Frames(mpsc::Sender<Result<EncodedFrame, MediaError>>);

impl StreamSink for Frames {
    fn should_encode(&self) -> bool {
        true
    }
    fn on_video(&self, frame: EncodedFrame) {
        let _ = self.0.send(Ok(frame));
    }
    fn on_audio(&self, _: AudioPacket) {
        panic!("Unexpected audio")
    }
    fn on_error(&self, error: MediaError) {
        let _ = self.0.send(Err(error));
    }
}

#[test]
#[ignore = "run with xvfb-run on a private display"]
fn window_input_stays_on_the_shared_window_when_another_window_has_focus() {
    let (conn, index) = x11rb::connect(None).unwrap();
    let screen = &conn.setup().roots[index];
    let pid = conn
        .intern_atom(false, b"_NET_WM_PID")
        .unwrap()
        .reply()
        .unwrap()
        .atom;
    let window = || {
        let id = conn.generate_id().unwrap();
        conn.create_window(
            screen.root_depth,
            id,
            screen.root,
            0,
            0,
            320,
            200,
            0,
            WindowClass::INPUT_OUTPUT,
            screen.root_visual,
            &CreateWindowAux::new().background_pixel(screen.white_pixel),
        )
        .unwrap()
        .check()
        .unwrap();
        conn.change_property32(
            PropMode::REPLACE,
            id,
            pid,
            AtomEnum::CARDINAL,
            &[std::process::id()],
        )
        .unwrap()
        .check()
        .unwrap();
        conn.map_window(id).unwrap().check().unwrap();
        id
    };
    let shared = window();
    let other = window();
    conn.set_input_focus(InputFocus::PARENT, other, x11rb::CURRENT_TIME)
        .unwrap()
        .check()
        .unwrap();
    let target = guest::Window {
        id: shared.into(),
        pid: std::process::id(),
        name: "Shared".into(),
        controllable: true,
    };
    let thumbnail = guest::thumbnail(None, Some(&target)).unwrap();
    let preview = png::Decoder::new(std::io::Cursor::new(thumbnail))
        .read_info()
        .unwrap();
    assert_eq!((preview.info().width, preview.info().height), (320, 200));
    let (tx, rx) = mpsc::channel();
    let mut capture = guest::start(
        StreamConfig {
            audio: false,
            ..StreamConfig::default()
        },
        Some(&target),
        true,
        Arc::new(Frames(tx)),
    )
    .unwrap();
    let first = rx.recv_timeout(Duration::from_secs(4)).unwrap().unwrap();
    assert!(first.keyframe);
    assert!(!first.data.is_empty());
    let input = capture.input.as_mut().unwrap();
    input.handle(&InputRecord::MoveTo { x: 1., y: 0. }).unwrap();
    input
        .handle(&InputRecord::Button {
            button: 0,
            down: true,
            clicks: 1,
        })
        .unwrap();
    input
        .handle(&InputRecord::Key {
            key_code: 0,
            down: true,
            flags: 0,
        })
        .unwrap();
    let mut targets = vec![];
    while let Some(event) = conn.poll_for_event().unwrap() {
        match event {
            Event::MotionNotify(e) => {
                assert_eq!((e.event_x, e.event_y), (319, 0));
                targets.push(e.event);
            }
            Event::ButtonPress(e) => targets.push(e.event),
            Event::KeyPress(e) => targets.push(e.event),
            _ => {}
        }
    }
    assert_eq!(targets, vec![shared, shared, shared]);
    assert_eq!(
        conn.get_input_focus().unwrap().reply().unwrap().focus,
        other
    );
    conn.destroy_window(shared).unwrap().check().unwrap();
    assert!(input.handle(&InputRecord::Text("hello".into())).is_err());
}
