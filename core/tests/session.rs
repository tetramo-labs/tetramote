use std::sync::mpsc::Receiver;
use std::time::{Duration, Instant};

use tetra_core::protocol::{
    hex_encode, VideoHeader, EVENT_AUDIO, EVENT_CONTROL, EVENT_INPUT, EVENT_STATE, EVENT_VIDEO,
    FLAG_KEYFRAME,
};
use tetra_core::{Client, ConnectRequest, EndpointConfig, Events, Host, HostConfig};

fn local(seed: u8) -> EndpointConfig {
    EndpointConfig {
        secret_key: hex_encode(&[seed; 32]),
        relay_url: None,
        local_only: true,
    }
}

fn wait_for(rx: &Receiver<Vec<u8>>, mut pred: impl FnMut(u8, &[u8]) -> bool) -> Vec<u8> {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        let event = rx.recv_timeout(left).expect("timed out waiting for event");
        if pred(event[0], &event[1..]) {
            return event;
        }
    }
}

fn state_type(kind: u8, body: &[u8], ty: &str) -> bool {
    kind == EVENT_STATE
        && serde_json::from_slice::<serde_json::Value>(body).is_ok_and(|v| v["type"] == ty)
}

fn json(body: &[u8]) -> serde_json::Value {
    serde_json::from_slice(body).unwrap()
}

async fn host(trusted: Vec<String>, secret: Option<&str>) -> (Host, Receiver<Vec<u8>>) {
    let (events, rx) = Events::channel();
    let host = Host::start(
        HostConfig {
            endpoint: local(1),
            host_name: "Studio Mac".into(),
            trusted,
            pairing_secret: secret.map(Into::into),
            ..Default::default()
        },
        events,
    )
    .await
    .unwrap();
    (host, rx)
}

async fn client(seed: u8) -> (Client, Receiver<Vec<u8>>) {
    let (events, rx) = Events::channel();
    (Client::start(local(seed), events).await.unwrap(), rx)
}

fn request(host: &Host, secret: Option<&str>) -> ConnectRequest {
    ConnectRequest {
        ticket: Some(host.ticket()),
        endpoint_id: host.endpoint().id().to_string(),
        pairing_secret: secret.map(Into::into),
        device_name: "Duo".into(),
        guest: false,
        stream: Some(serde_json::json!({"maxLongEdge": 1398, "bitrate": 8_000_000})),
        timeout_ms: 5000,
    }
}

fn guest_request(host: &Host, secret: &str) -> ConnectRequest {
    ConnectRequest {
        device_name: "Safari on Mac".into(),
        guest: true,
        ..request(host, Some(secret))
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn pairs_then_streams_video_audio_input_and_control() {
    let (host, host_rx) = host(vec![], Some("one-time")).await;
    let (client, client_rx) = client(2).await;
    let phone_id = client.endpoint().id().to_string();

    client.connect(request(&host, Some("one-time")));
    let connected = wait_for(&client_rx, |k, b| state_type(k, b, "connected"));
    assert_eq!(json(&connected[1..])["hostName"], "Studio Mac");
    assert_eq!(json(&connected[1..])["paired"], true);
    let welcome = wait_for(&client_rx, |k, _| k == EVENT_CONTROL);
    assert_eq!(json(&welcome[1..])["t"], "welcome");

    let paired = wait_for(&host_rx, |k, b| state_type(k, b, "paired"));
    assert_eq!(json(&paired[1..])["id"], phone_id);
    assert_eq!(json(&paired[1..])["name"], "Duo");
    let peer = wait_for(&host_rx, |k, b| state_type(k, b, "peerConnected"));
    assert_eq!(
        json(&peer[1..])["stream"],
        serde_json::json!({"maxLongEdge": 1398, "bitrate": 8_000_000})
    );

    assert_eq!(host.send_video(10, 0, b"before-key"), 0);
    assert_eq!(host.send_video(20, FLAG_KEYFRAME, b"key"), 0);
    assert_eq!(host.send_video(30, 0, b"delta"), 0);
    let first = wait_for(&client_rx, |k, _| k == EVENT_VIDEO);
    let header = VideoHeader::decode(&first[1..]).unwrap();
    assert_eq!(
        (header.seq, header.pts_us, header.is_keyframe()),
        (1, 20, true)
    );
    assert_eq!(&first[14..], b"key");
    let second = wait_for(&client_rx, |k, _| k == EVENT_VIDEO);
    assert_eq!(VideoHeader::decode(&second[1..]).unwrap().seq, 2);
    assert_eq!(&second[14..], b"delta");
    let keyframe_request = wait_for(&host_rx, |k, _| k == EVENT_CONTROL);
    assert_eq!(json(&keyframe_request[1..])["t"], "keyframe");

    assert_eq!(host.send_audio(99, &[1, 2, 3]), 0);
    let audio = wait_for(&client_rx, |k, _| k == EVENT_AUDIO);
    assert_eq!(&audio[1..], &[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 99, 1, 2, 3]);

    assert_eq!(client.send_input(&[0, 3, 0x05, 0xaa, 0xbb, 0, 1, 0x07]), 0);
    let a = wait_for(&host_rx, |k, _| k == EVENT_INPUT);
    assert_eq!(&a[1..], &[0x05, 0xaa, 0xbb]);
    let b = wait_for(&host_rx, |k, _| k == EVENT_INPUT);
    assert_eq!(&b[1..], &[0x07]);

    assert_eq!(client.send_control(br#"{"t":"getClipboard"}"#), 0);
    let ctl = wait_for(&host_rx, |k, b| {
        k == EVENT_CONTROL && json(b)["t"] == "getClipboard"
    });
    assert_eq!(json(&ctl[1..])["t"], "getClipboard");
    assert_eq!(host.send_control(br#"{"t":"clipboard","text":"hi"}"#), 0);
    let clip = wait_for(&client_rx, |k, b| {
        k == EVENT_CONTROL && json(b)["t"] == "clipboard"
    });
    assert_eq!(json(&clip[1..])["text"], "hi");

    client.disconnect();
    wait_for(&host_rx, |k, b| state_type(k, b, "peerDisconnected"));
    assert_eq!(host.send_video(40, FLAG_KEYFRAME, b"k"), -2);

    client.connect(request(&host, None));
    let again = wait_for(&client_rx, |k, b| state_type(k, b, "connected"));
    assert_eq!(json(&again[1..])["paired"], false);

    client.close().await;
    host.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_link_secret_pairs_many_devices_until_it_changes() {
    let (host, host_rx) = host(vec![], Some("0123456789abcdef0123456789abcdef")).await;
    let (stranger, stranger_rx) = client(3).await;
    stranger.connect(request(&host, None));
    let rejected = wait_for(&stranger_rx, |k, b| state_type(k, b, "rejected"));
    assert_eq!(json(&rejected[1..])["reason"], "notPaired");
    wait_for(&host_rx, |k, b| state_type(k, b, "rejected"));

    let (first, first_rx) = client(4).await;
    first.connect(request(&host, Some("0123456789abcdef0123456789abcdef")));
    wait_for(&first_rx, |k, b| state_type(k, b, "connected"));
    wait_for(&host_rx, |k, b| state_type(k, b, "paired"));

    stranger.connect(request(&host, Some("0123456789abcdef0123456789abcdef")));
    let second = wait_for(&stranger_rx, |k, b| state_type(k, b, "connected"));
    assert_eq!(json(&second[1..])["paired"], true);

    host.set_pairing_secret(Some("fedcba9876543210fedcba9876543210".into()));
    let (late, late_rx) = client(6).await;
    late.connect(request(&host, Some("0123456789abcdef0123456789abcdef")));
    let old_link = wait_for(&late_rx, |k, b| state_type(k, b, "rejected"));
    assert_eq!(json(&old_link[1..])["reason"], "badSecret");

    first.connect(request(&host, None));
    wait_for(&first_rx, |k, b| state_type(k, b, "connected"));

    late.close().await;
    stranger.close().await;
    first.close().await;
    host.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn a_guest_stays_untrusted_and_leaves_when_the_link_changes() {
    let secret = "0123456789abcdef0123456789abcdef";
    let (host, host_rx) = host(vec![], Some(secret)).await;
    let (browser, browser_rx) = client(7).await;
    browser.connect(guest_request(&host, secret));
    let welcome = wait_for(&browser_rx, |k, b| state_type(k, b, "connected"));
    assert_eq!(json(&welcome[1..])["paired"], false);
    let peer = wait_for(&host_rx, |k, b| state_type(k, b, "peerConnected"));
    assert_eq!(json(&peer[1..])["guest"], true);
    assert!(!host.serve_files(std::env::temp_dir(), || None));
    assert_eq!(json(&peer[1..])["name"], "Safari on Mac");

    host.set_pairing_secret(Some(secret.into()));
    host.set_pairing_secret(Some("fedcba9876543210fedcba9876543210".into()));
    let gone = wait_for(&browser_rx, |k, b| state_type(k, b, "disconnected"));
    assert!(json(&gone[1..])["reason"]
        .as_str()
        .unwrap()
        .contains("linkChanged"));

    browser.connect(request(&host, None));
    let untrusted = wait_for(&browser_rx, |k, b| state_type(k, b, "rejected"));
    assert_eq!(json(&untrusted[1..])["reason"], "notPaired");

    let (phone, phone_rx) = client(8).await;
    phone.connect(request(&host, Some("fedcba9876543210fedcba9876543210")));
    wait_for(&phone_rx, |k, b| state_type(k, b, "connected"));
    host.set_pairing_secret(Some("00000000000000000000000000000000".into()));
    assert!(phone_rx
        .recv_timeout(std::time::Duration::from_millis(500))
        .map_or(true, |e| !state_type(e[0], &e[1..], "disconnected")));

    phone.close().await;
    browser.close().await;
    host.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn revoking_a_trusted_phone_drops_its_session() {
    let (client, client_rx) = client(5).await;
    let id = client.endpoint().id().to_string();
    let (host, host_rx) = host(vec![id], None).await;
    client.connect(request(&host, None));
    wait_for(&client_rx, |k, b| state_type(k, b, "connected"));
    wait_for(&host_rx, |k, b| state_type(k, b, "peerConnected"));

    host.set_trusted(vec![]);
    wait_for(&client_rx, |k, b| state_type(k, b, "disconnected"));
    client.connect(request(&host, None));
    let rejected = wait_for(&client_rx, |k, b| state_type(k, b, "rejected"));
    assert_eq!(json(&rejected[1..])["reason"], "notPaired");

    client.close().await;
    host.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn files_round_trip_without_overwrite_or_control_stream_payloads() {
    let (host, hr) = host(vec![], Some("pair")).await;
    let (client, cr) = client(9).await;
    client.connect(request(&host, Some("pair")));
    wait_for(&cr, |k, b| state_type(k, b, "connected"));
    wait_for(&hr, |k, b| state_type(k, b, "peerConnected"));
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("photo.jpg");
    std::fs::write(&source, vec![19u8; 1_100_000]).unwrap();
    let picked = dir.path().join("1-photo.jpg");
    assert!(host.serve_files(dir.path().to_owned(), move || Some(picked.clone())));
    assert_eq!(
        client
            .transfer(source.clone(), Some("photo.jpg".into()))
            .await
            .unwrap(),
        "1-photo.jpg"
    );
    let output = dir.path().join("cache");
    assert_eq!(
        client.transfer(output.clone(), None).await.unwrap(),
        "1-photo.jpg"
    );
    assert_eq!(
        std::fs::read(output.join("1-photo.jpg")).unwrap(),
        vec![19u8; 1_100_000]
    );
    assert!(client
        .transfer(source, Some("../escape".into()))
        .await
        .is_err());
    client.close().await;
    host.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn independent_guest_shares_do_not_replace_a_paired_session_or_grant_trust() {
    use tetra_core::host::guests::{GuestEvent, GuestShare};
    let (host, hr) = host(vec![], Some("pair")).await;
    let (phone, pr) = client(21).await;
    phone.connect(request(&host, Some("pair")));
    wait_for(&pr, |k, b| state_type(k, b, "connected"));
    wait_for(&hr, |k, b| state_type(k, b, "peerConnected"));
    let (view, vr) = GuestShare::new("guest-view".into(), None, false, false);
    let (edit, er) = GuestShare::new("guest-edit".into(), None, true, true);
    host.publish_guest(&view, serde_json::json!({"t":"video","width":800}), false);
    host.publish_guest(&edit, serde_json::json!({"t":"video","width":600}), false);
    let (a, ar) = client(22).await;
    let (b, br) = client(23).await;
    let (c, cr) = client(24).await;
    a.connect(guest_request(&host, "guest-view"));
    b.connect(request(&host, Some("guest-view")));
    c.connect(guest_request(&host, "guest-edit"));
    for rx in [&ar, &br] {
        let event = wait_for(rx, |k, b| state_type(k, b, "connected"));
        assert_eq!(json(&event[1..])["paired"], false);
        wait_for(rx, |k, b| k == EVENT_CONTROL && json(b)["access"] == "view");
    }
    wait_for(&cr, |k, b| {
        k == EVENT_CONTROL && json(b)["guestAccess"] == "pending"
    });
    assert_eq!(view.guests().len(), 2);
    let id = edit.guests()[0].id;
    assert!(!edit.watching());
    assert!(!edit.can_input(id));
    let input = [0, 4, 3, 0, 1, 1];
    a.send_input(&input);
    c.send_input(&input);
    for msg in [
        r#"{"t":"getClipboard"}"#,
        r#"{"t":"selectDisplay","id":4}"#,
        r#"{"t":"activateApp","id":1}"#,
    ] {
        a.send_control(msg.as_bytes());
    }
    view.video(100, true, b"view");
    edit.video(101, true, b"hidden");
    for rx in [&ar, &br] {
        assert_eq!(&wait_for(rx, |k, _| k == EVENT_VIDEO)[14..], b"view");
    }
    assert!(!vr
        .try_iter()
        .chain(er.try_iter())
        .any(|e| matches!(e, GuestEvent::Input(..))));
    assert!(!hr.try_iter().any(
        |e| matches!(e[0], EVENT_INPUT | EVENT_CONTROL) || state_type(e[0], &e[1..], "paired")
    ));
    edit.decide(id, true);
    wait_for(&cr, |k, b| {
        k == EVENT_CONTROL && json(b)["access"] == "control"
    });
    edit.video(102, true, b"edit");
    assert_eq!(&wait_for(&cr, |k, _| k == EVENT_VIDEO)[14..], b"edit");
    c.send_input(&input);
    while !matches!(er.recv_timeout(Duration::from_secs(3)).unwrap(), GuestEvent::Input(i,_) if i == id)
    {
    }
    view.stop();
    for rx in [&ar, &br] {
        wait_for(rx, |k, b| state_type(k, b, "disconnected"));
    }
    b.connect(request(&host, None));
    wait_for(&br, |k, b| state_type(k, b, "rejected"));
    a.connect(guest_request(&host, "guest-view"));
    wait_for(&ar, |k, b| {
        state_type(k, b, "rejected") && json(b)["reason"] == "shareEnded"
    });
    assert!(edit.watching());
    edit.decide(id, false);
    assert!(!edit.can_input(id));
    wait_for(&cr, |k, b| state_type(k, b, "disconnected"));
    host.send_video(105, FLAG_KEYFRAME, b"private");
    assert_eq!(&wait_for(&pr, |k, _| k == EVENT_VIDEO)[14..], b"private");
    host.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn expiry_disconnects_pending_guests_and_blocks_reentry() {
    let (host, _) = host(vec![], None).await;
    let (share, _) = tetra_core::host::guests::GuestShare::new(
        "guest-short".into(),
        Some(tetra_core::sync::now_ms() + 1000),
        true,
        true,
    );
    host.publish_guest(&share, serde_json::json!({"t":"video"}), false);
    let (a, rx) = client(25).await;
    a.connect(guest_request(&host, "guest-short"));
    wait_for(&rx, |k, b| state_type(k, b, "connected"));
    wait_for(&rx, |k, b| state_type(k, b, "disconnected"));
    assert!(!share.active());
    a.connect(guest_request(&host, "guest-short"));
    wait_for(&rx, |k, b| state_type(k, b, "rejected"));
    host.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn collaborators_have_separate_approvals_even_for_a_trusted_endpoint() {
    use tetra_core::host::guests::{GuestEvent, GuestShare};
    let (a, ar) = client(31).await;
    let (b, br) = client(32).await;
    let (host, hr) = host(vec![a.endpoint().id().to_string()], Some("pair")).await;
    let (share, rx) = GuestShare::new("guest-team".into(), None, true, true);
    host.publish_guest(&share, serde_json::json!({"t":"video"}), false);
    a.connect(request(&host, Some("guest-team")));
    wait_for(&ar, |k, b| state_type(k, b, "connected"));
    while !matches!(
        rx.recv_timeout(Duration::from_secs(3)).unwrap(),
        GuestEvent::Changed
    ) {}
    let first = share.guests()[0].id;
    share.decide(first, true);
    wait_for(&ar, |k, b| {
        k == EVENT_CONTROL && json(b)["access"] == "control"
    });
    b.connect(guest_request(&host, "guest-team"));
    wait_for(&br, |k, b| state_type(k, b, "connected"));
    while share.guests().len() < 2 {
        rx.recv_timeout(Duration::from_secs(3)).unwrap();
    }
    let second = share.guests().iter().find(|g| g.pending).unwrap().id;
    assert_ne!(first, second);
    assert!(share.can_input(first));
    assert!(!share.can_input(second));
    share.decide(second, true);
    wait_for(&br, |k, b| {
        k == EVENT_CONTROL && json(b)["access"] == "control"
    });
    a.send_input(&[0, 4, 3, 0, 1, 1]);
    b.send_input(&[0, 4, 3, 1, 1, 1]);
    let mut ids = Vec::new();
    while ids.len() < 2 {
        if let GuestEvent::Input(id, _) = rx.recv_timeout(Duration::from_secs(3)).unwrap() {
            ids.push(id);
        }
    }
    ids.sort();
    assert_eq!(ids, [first, second]);
    assert!(!hr
        .try_iter()
        .any(|e| state_type(e[0], &e[1..], "peerConnected")));
    share.stop();
    wait_for(&ar, |k, b| state_type(k, b, "disconnected"));
    a.connect(guest_request(&host, "guest-team"));
    wait_for(&ar, |k, b| {
        state_type(k, b, "rejected") && json(b)["reason"] == "shareEnded"
    });
    host.close().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn guest_sound_requires_host_permission_admission_and_each_listeners_opt_in() {
    use tetra_core::host::guests::{GuestEvent, GuestShare};
    let (host, _) = host(vec![], None).await;
    let (share, events) = GuestShare::new("guest-sound".into(), None, false, true);
    let (silent, silent_events) = GuestShare::new("guest-muted".into(), None, true, false);
    host.publish_guest(&share, serde_json::json!({"t":"video"}), true);
    host.publish_guest(&silent, serde_json::json!({"t":"video"}), false);
    let (a, ar) = client(71).await;
    let (b, br) = client(72).await;
    let (c, cr) = client(73).await;
    let listen = |client: &Client, events: &Receiver<GuestEvent>, on: bool| {
        client.send_control(if on {
            br#"{"t":"setAudio","enabled":true}"#
        } else {
            br#"{"t":"setAudio","enabled":false}"#
        });
        client.send_control(br#"{"t":"keyframe"}"#);
        while !matches!(
            events.recv_timeout(Duration::from_secs(3)).unwrap(),
            GuestEvent::Keyframe
        ) {}
    };
    a.connect(guest_request(&host, "guest-sound"));
    wait_for(&ar, |k, b| {
        k == EVENT_CONTROL && json(b)["guestAccess"] == "pending"
    });
    while share.guests().is_empty() {
        events.recv_timeout(Duration::from_secs(3)).unwrap();
    }
    share.decide(share.guests()[0].id, true);
    wait_for(&ar, |k, b| k == EVENT_CONTROL && json(b)["codec"] == "opus");
    b.connect(guest_request(&host, "guest-sound"));
    wait_for(&br, |k, b| {
        k == EVENT_CONTROL && json(b)["guestAccess"] == "pending"
    });
    c.connect(guest_request(&host, "guest-muted"));
    wait_for(&cr, |k, b| k == EVENT_CONTROL && json(b)["t"] == "video");
    events.try_iter().for_each(drop);
    silent_events.try_iter().for_each(drop);
    listen(&a, &events, true);
    listen(&c, &silent_events, true);
    b.send_control(br#"{"t":"setAudio","enabled":true}"#);
    silent.audio(43, b"private");
    share.audio(42, b"first");
    assert_eq!(&wait_for(&ar, |k, _| k == EVENT_AUDIO)[13..], b"first");
    assert!(!br.try_iter().any(|e| e[0] == EVENT_AUDIO));
    let pending = share.guests().into_iter().find(|g| g.pending).unwrap();
    share.decide(pending.id, true);
    wait_for(&br, |k, b| {
        assert_ne!(k, EVENT_AUDIO);
        k == EVENT_CONTROL && json(b)["codec"] == "opus"
    });
    events.try_iter().for_each(drop);
    listen(&b, &events, true);
    listen(&a, &events, false);
    share.audio(44, b"second");
    assert_eq!(&wait_for(&br, |k, _| k == EVENT_AUDIO)[13..], b"second");
    std::thread::sleep(Duration::from_millis(100));
    assert!(!ar
        .try_iter()
        .chain(cr.try_iter())
        .any(|e| e[0] == EVENT_AUDIO));
}

#[tokio::test(flavor = "multi_thread")]
async fn mesh_carries_media_and_input_until_grant_closes_without_pairing() {
    let (viewer, server) = tokio::io::duplex(65536);
    exercise_mesh(viewer, server).await;
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires two enrolled Tetra Mesh test daemons"]
async fn mesh_with_live_daemons() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::UnixStream;
    async fn request(side: &str, body: serde_json::Value) -> (UnixStream, serde_json::Value) {
        let mut socket = UnixStream::connect(std::env::var(side).unwrap())
            .await
            .unwrap();
        let body = serde_json::to_vec(&body).unwrap();
        socket.write_u32(body.len() as u32).await.unwrap();
        socket.write_all(&body).await.unwrap();
        let size = socket.read_u32().await.unwrap();
        assert!(size <= 1_048_576);
        let mut reply = vec![0; size as usize];
        socket.read_exact(&mut reply).await.unwrap();
        (socket, json(&reply))
    }
    let viewer_id = std::env::var("TEST_VIEWER_ID").unwrap();
    let host_id = std::env::var("TEST_HOST_ID").unwrap();
    let host = tokio::spawn(request(
        "TEST_HOST_SOCKET",
        serde_json::json!({"AcceptDesktop":{"peer":viewer_id}}),
    ));
    tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            let (_, reply) = request("TEST_VIEWER_SOCKET", serde_json::json!("List")).await;
            if reply["List"]
                .as_array()
                .unwrap()
                .iter()
                .any(|d| d["id"] == host_id && d["tetramote"] == true)
            {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    })
    .await
    .unwrap();
    let (viewer, ack) = request(
        "TEST_VIEWER_SOCKET",
        serde_json::json!({"ConnectDesktop":{"peer":host_id}}),
    )
    .await;
    assert_eq!(ack["Ready"], "tcp");
    let (server, ack) = host.await.unwrap();
    assert_eq!(ack["Ready"], "tcp");
    exercise_mesh(viewer, server).await;
}

async fn exercise_mesh(
    viewer: impl tetra_core::mesh::Channel,
    server: impl tetra_core::mesh::Channel,
) {
    let (host, hrx) = host(vec![], None).await;
    let host = std::sync::Arc::new(host);
    let (client, crx) = client(4).await;
    let h = host.clone();
    let task = tokio::spawn(async move {
        h.serve_mesh(server, "a1".into(), "Laptop".into())
            .await
            .unwrap()
    });
    client.connect_mesh(request(&host, None), viewer);
    let connected = wait_for(&crx, |k, b| {
        state_type(k, b, "connected") || state_type(k, b, "disconnected")
    });
    let connected = json(&connected[1..]);
    assert_eq!(connected["path"], "mesh", "{connected}");
    assert_eq!(connected["paired"], false);
    let peer = wait_for(&hrx, |k, b| state_type(k, b, "peerConnected"));
    assert_eq!(json(&peer[1..])["name"], "Laptop");
    assert_eq!(json(&peer[1..])["id"], "mesh:a1");
    host.set_trusted(vec![]);
    assert_eq!(host.send_video(20, FLAG_KEYFRAME, &[9; 80000]), 0);
    let frame = wait_for(&crx, |k, _| k == EVENT_VIDEO);
    assert_eq!(&frame[14..], &[9; 80000]);
    assert_eq!(host.send_audio(99, &[1, 2, 3]), 0);
    let audio = wait_for(&crx, |k, _| k == EVENT_AUDIO);
    assert_eq!(&audio[13..], &[1, 2, 3]);
    assert_eq!(client.send_input(&[0, 1, 7]), 0);
    assert_eq!(&wait_for(&hrx, |k, _| k == EVENT_INPUT)[1..], &[7]);
    task.abort();
    wait_for(&hrx, |k, b| state_type(k, b, "peerDisconnected"));
    wait_for(&crx, |k, b| state_type(k, b, "disconnected"));
    client.connect(request(&host, None));
    wait_for(&crx, |k, b| state_type(k, b, "rejected"));
    client.close().await;
    host.close().await;
}
