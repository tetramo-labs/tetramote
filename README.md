# Tetramote

Control your computers from your phone, another computer or a browser, over [iroh](https://iroh.computer).
No account or Tetramote server is required. Pair your own devices with the pairing link or QR code.
For temporary access, create a guest link. Connections are end-to-end encrypted QUIC.
They go direct (hole-punched) when they can, and fall back to n0's public relays, or a relay you run yourself,
when they can't. Browsers always go through a relay.

```
Phone (Expo app)  or  desktop viewer (Tauri)                   Desktop host (Tauri)
  gestures / mouse + keyboard ─ input records ─┐            ┌─ CGEvent · SendInput · RemoteDesktop portal
  native decoder or WebCodecs ◄─ H.264 ────────┤   iroh     ├── VideoToolbox · Media Foundation · openh264
  AudioQueue · MediaCodec · cpal ◄─ Opus ──────┤   QUIC     ├── system audio → Opus
  clipboard / displays ◄─ control JSON ────────┘            └─ clipboard, display list
            └──────── core/ (Rust, iroh 1.4): the same crate on every side ────────┘
```

## Connect over Tetra Mesh

On macOS and Linux, run Tetra Mesh 0.2.3 or later and Tetramote Desktop on both computers.
On the computer you want to control, open **Tetra Mesh → Allow remote control** and choose
**Allow** next to the viewing computer. Check the device ID before allowing it. On the
viewer, choose **Connect** when the host appears under **Tetra Mesh**.

Mesh authenticates the computers and carries the session over a direct connection or relay.
An allowed device can view the screen, control input, use the clipboard and transfer files.
Choose **Revoke** on the host to end Mesh access, including a running session. Mesh grants
stay on that host. They are independent of pairing links, saved devices and guest links.

## Share with guests

Open Tetramote in the menu bar or tray and choose **Create guest link**. Select a preview under
**Windows** or **Screens**, then choose **Next**. Set the resolution, frame rate and bitrate for
this link (defaults of 1080p, 30 FPS and 4 Mbps). Choose a duration (one hour by default, or
**No expiration**) and select **Create and copy link**.
Anyone with the link can join in a browser or paste the link into a Tetramote app. **Require approval**
asks you about each new connection. Guests start with view-only access unless you select **Allow control**.

Each link has its own guest list and settings. Multiple guests can watch and interact at once using a shared
pointer and keyboard. Use **Disconnect** to remove one guest or **Stop** to invalidate the link for everyone.
Links end when the host quits or restarts, even with no expiration. Guests cannot transfer files or sync
the clipboard. They never pair or enter the list of saved computers.

**Share sound** starts off. When enabled, each guest can independently turn playback on or off.
On macOS, sharing a window can include audio from other windows of that app. Screen shares
and Windows and Linux window shares can include all system audio. Browser guests can turn on
sound in the viewer toolbar.

**Desktop control gives guests access to the whole computer**, even if you stream one monitor. Only give it
to people you trust. Window control addresses the chosen window directly. On macOS it uses accessible
actions and editable text fields. Windows and Linux X11 apps may ignore synthetic window messages.
Linux's system window picker supports viewing only. For control, select a listed X11 window.
If a window stops sharing after a resize, create a new link.

## Layout

- `core/`: the Rust transport every side links. It handles iroh endpoints, pairing and trust, the control
  stream, one QUIC stream per video frame, audio datagrams and input records, and exposes a C API
  (`core/include/tetra_core.h`) plus JNI glue for Android. `PROTOCOL.md` is the wire spec.
- `desktop/`: the desktop app for macOS, Windows and Linux, on [Tauri 2](https://v2.tauri.app). One app
  shares its computer (menu bar or tray popover with the pairing QR code) and controls others (a viewer
  window). `desktop/src-tauri` is the Rust backend, `desktop/src` the React frontend, and `desktop/media`
  (`tetra_media`) the per-OS screen capture, H.264 encoding, Opus audio and input injection. See
  [`desktop/README.md`](desktop/README.md).
- `mobile/`: the phone app (Expo 58, React Native 0.88, expo-router, Uniwind, Zustand, MMKV, i18next). It
  follows the Glassly App's design and stack. The native module `mobile/modules/remote` wraps the core,
  decodes video and audio natively and renders the screen in a native view, so frames never cross the JS
  bridge.
- `web/`: the browser client at [remote.tetramote.com](https://remote.tetramote.com), static files on
  Cloudflare Pages. `web/wasm` (`tetra_web`) is the core's protocol plus iroh compiled to WebAssembly, built
  into `web/src/core/` by `scripts/build-web-core.sh` and committed; the React app around it decodes video and
  audio with WebCodecs. `?debug` in the URL sends iroh's logs to the console.
- `site/`: [tetramote.com](https://tetramote.com), a static React and Vite page prerendered at build time
  and deployed by Cloudflare Pages from `main`. `cd site && bun install && bun run dev` serves it locally.

## Build

Requirements: Rust (with the Apple and Android targets in `scripts/build-core.sh` for the phone), bun 1.4,
cmake, Xcode 27.1 or later on macOS, cargo-ndk plus Java 17 and the Android SDK for Android, and Tauri's
system packages on Linux (see `desktop/README.md`). iOS gives an app the iPhone Duo's full window, status
rail included, only when it is linked against the 27.1 SDK or later; `bun ios` builds with the newest Xcode
in `/Applications` for that reason.

```bash
cd core && cargo test                      # protocol unit tests and loopback sessions

cd desktop && bun install && bunx tauri dev                      # the desktop app
cd desktop && cargo test -p tetra_media -p tetramote-desktop      # cap jobs at 2 on macOS 27: CARGO_BUILD_JOBS=2
cd desktop && bunx vitest run && bunx tsc --noEmit -p . && bunx eslint .

scripts/build-core.sh ios|android          # the core for the phone
cd mobile && bun install && bun ios        # connected iPhone; --simulator, --release, --prebuild
cd mobile && bun android                   # connected Android phone; --emulator
cd mobile && bun run test && bun compile && bun run lint:check

scripts/build-web-core.sh                  # web/wasm -> web/src/core (rustup llvm-tools, wasm-bindgen-cli)
cd web && bun install && bun run dev       # the browser client; open it with a link's #fragment
cd web && bunx vitest run && bun run build && bunx eslint .
```

## Releases and updates

`scripts/release-desktop.sh <version>` publishes the desktop app as the GitHub release `v<version>` from any
machine: it stamps the version, pushes, and runs `.github/workflows/release-desktop.yml`, which builds and signs
the universal macOS app on the self-hosted Mac, adds the Windows and Linux builds, and publishes once
`latest.json` lists every platform. With "Check for and install updates automatically" on (the default),
installed copies check `latest.json` on the newest release every few hours and install while nothing is
connected. Updates are signed with the updater key (`~/.tauri/tetramote.key`, also the
`TAURI_SIGNING_PRIVATE_KEY` Actions secret); back it up, since installed copies only accept updates signed with
it. The macOS app is signed with the team's Developer ID Application certificate (the
`APPLE_DEVELOPER_ID_P12_B64` and `APPLE_DEVELOPER_ID_P12_PASSWORD` secrets) and notarized, app and DMG, with an
App Store Connect API key (`ASC_API_KEY_P8_B64`, `ASC_API_KEY_ID`, `ASC_API_ISSUER_ID`). macOS keeps the app's
Screen Recording and Accessibility grants across updates only while it stays signed by the same team.

The phone app also takes over-the-air updates. JavaScript-only fixes reach installed apps without a store
release, through the update server at `updates.tetramo.com`: run the **OTA update** workflow from `main`
(`gh workflow run ota-update.yml -f message="…"`), which publishes iOS and Android to the `production` channel.
A phone downloads the update in the background and uses it from the next launch. An update only loads on builds
with the same runtime version. `mobile/runtime-version.json` records that version and a hash of every native
input, including `core/`. `bun runtime-version check` (run by CI and by the workflow) fails when a native input
changed; that change needs a store release, so run `bun runtime-version bump` and commit the file. When `main` is
ahead of the store build by a bump, publish the fix from a branch cut at the released commit.
`mobile/updates.json` and `mobile/certs/certificate.pem` come from the server's setup script, and the publish
token is the repository secret `EOO_TOKEN`.

## iPhone Duo

The phone app is designed for the iPhone Duo first and widens rather than switching designs:

- Whenever the window has room under the Mac's screen, the session becomes a laptop: screen on top, a
  trackpad below. On the open display it splits at the fold when iOS reports one (reserved regions).
- In a portrait phone window, the keyboard has four rows. Tap **123** for numbers, **#+=** for symbols,
  and **fn** for function keys. Double-tap Shift for caps lock. Slide over the keys to move the pointer.
  Drag from the left mouse button, or hold it while sliding another finger across the keys.
- On tall phones, running Mac apps and session controls each have a row above the keyboard. On Duo
  they share a row, with Settings at the rail. With no app list, the controls use the whole row.
- With the plain trackpad or a sideways window, session controls can also appear in the status rail.
  Extra buttons go behind More.
- Full screen (toolbar button, or Settings › Open sessions in full screen) works like a video player: the
  Mac fills the display, the status bar and rail turn off, and the controls float over it and hide on their
  own.
- Settings › Hide controls automatically fades the controls after a few seconds outside full screen too; a
  three-finger tap or the handle that stays behind brings them back.

`duoctl` (`brew install skarol/tap/duoctl`) folds, rotates, taps and screenshots the Duo simulator.

## Session tools

Choose **Try the keyboard and trackpad** on the phone to practice typing, clicking, dragging, scrolling
and switching apps on a local desktop without pairing. In a live portrait keyboard session, tap an app
icon to switch or the clipboard button to transfer text. Other layouts offer **Actions** through the
wand in the dock or toolbar. The available controls depend on the host.

- In layouts with **Actions** on a Mac, use **All windows** to open Mission Control or **Next window** to cycle through the active
  app’s windows. These controls appear below the video or in **Actions** when space is tight. Tap a
  running app or swipe along the dock to switch apps. If the Mac doesn’t send app icons, **Switch app**
  switches to the last app. The desktop and web viewers also have an app picker.
- **Fit window** resizes the focused window and zooms the phone to it. **Restore windows**
  returns fitted windows to their original frames. Disconnecting does this too. Allow Accessibility on
  the Mac and use a resizable window outside macOS full screen.
- Actions includes clipboard and editing shortcuts. Mac hosts also support screenshots, playback, volume
  and locking. Screenshots use the Mac's screenshot settings.
- Paired phones can send files, photos and new camera shots to **Downloads/Tetramote**. **Get file**
  opens a picker on the host. Choose the file through the remote screen and save or share it on the phone.
  Transfers support one file at a time up to 2 GiB. Browser guests cannot transfer files.
- During a session the Mac requests that its display stay awake. Windows keeps the system and display
  awake during capture. Linux requests idle inhibition when `systemd-inhibit` is installed. Disconnecting
  releases the request. Closing a laptop lid can still put it to sleep.

## Pairing and trust

1. The shared computer keeps an iroh key and a 128-bit link secret in the system keychain, and shows
   `https://remote.tetramote.com/#id=…&secret=…&name=…` as a QR code and a copyable link.
2. A phone, another computer or a browser dials the endpoint id and sends the secret in its hello. iroh's TLS
   already proves both endpoint keys, so the secret only has to show that this device has the link.
3. The apps pair: the computer adds their endpoint id to its trusted list, and later connections need no
   secret. A browser joins as a guest for that connection only. New link in the popover replaces the secret,
   which stops the old link and disconnects a guest that used it; removing a paired device drops its session.

The secret sits after `#`, which browsers keep to themselves, so neither Cloudflare (serving remote.tetramote.com)
nor the relays or n0's DNS address lookup ever see it. They see endpoint ids and encrypted packets only.

## Testing without hardware

- `cargo run --release --example fakehost -- --h264 test.h264 --opus test.ogg --pairing-file /tmp/pair.txt`
  streams a recorded clip to the phone and logs the input it receives; `--name` sets the computer name the phone
  shows. The clip needs access unit delimiters and the sound 20 ms packets:

  ```sh
  ffmpeg -f lavfi -i testsrc2=size=1280x800:rate=30 -t 10 -c:v libx264 -bf 0 -g 30 \
    -x264-params aud=1:repeat-headers=1 -pix_fmt yuv420p -f h264 test.h264
  ffmpeg -f lavfi -i sine=frequency=440:sample_rate=48000 -ac 2 -t 10 -c:a libopus -b:a 128k \
    -frame_duration 20 -application lowdelay test.ogg
  ```

  To pair a simulator without scanning, launch the app with the URL:
  `xcrun simctl launch <udid> com.tetramo.tetramote -TetramotePairURL "$(cat /tmp/pair.txt)"` (on Android, a
  `TetramotePairURL` string extra on the launch intent). `simctl openurl` with the link opens the browser
  client in Safari instead, which is how to test `web/` on a phone.
- `cargo run --release --example probe -- --pair "<url>" --out /tmp/probe.h264` acts as a phone (or, with
  `--guest`, a browser) against the desktop app. Environment variables for the desktop app in tests:
  - `TETRAMOTE_PROFILE=<name>`: separate settings and keys, so the real ones are never read (no keychain
    prompts).
  - `TETRAMOTE_TEST_PATTERN=1`: share a synthetic display (software encoder, silent audio) instead of the
    screen; `TETRAMOTE_INPUT_LOG=<file>` then receives the input records instead of the pointer and keyboard.
  - `TETRAMOTE_PAIRING_FILE=<file>`: write the pairing link there.
  - `TETRAMOTE_CONNECT=<link>`: connect to another computer at launch.
  - `TETRAMOTE_SHOW_POPOVER=1`: open the popover at launch and keep it open.

## License

MIT. See [LICENSE](LICENSE).
