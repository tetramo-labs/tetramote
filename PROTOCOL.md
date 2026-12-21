# Tetramote wire protocol, version 2

The phone dials the Mac over [iroh](https://iroh.computer) with ALPN `tetramote/1`. The ALPN stays the same
across protocol versions, so a phone and a Mac on different versions still get as far as `rejected` with
reason `version`. iroh authenticates both ends by their endpoint keys, so a link only needs to carry the
computer's endpoint id and a secret. Everything below is big-endian. `core/src/protocol.rs`
implements the framing; a change to either changes both in the same commit.

## Links and pairing

A computer offers one pairing link as a QR code and as text.

```
https://remote.tetramote.com/#id=<endpoint id, 64 hex chars>&secret=<32 hex chars>&name=<url-encoded computer name>&machine=<16 hex chars>
```

`machine` is optional: the first 8 bytes, in hex, of BLAKE3 `derive_key("tetramote machine id v1", <the OS's id for
the machine>)`, from IOPlatformUUID on macOS, MachineGuid on Windows and /etc/machine-id on Linux. It stays the same
when the computer gets a new key, so an app that saves a computer drops any saved computer with the same `machine`
and a different endpoint id. Readers ignore parameters they don't know.

Browsers never send what follows `#` to a server, so the secret stays between the devices. `core/src/link.rs`
writes and reads the link. The secret is reusable: it lasts until the computer makes a new link. Dialers find the
computer by its endpoint id through iroh's address lookup, so the link never goes stale.

A `hello` with the current secret either pairs or joins as a guest:

- The phone and desktop apps pair. The computer adds their endpoint id to its trusted list and accepts them
  without a secret from then on, through later link changes, until the device is removed. An app keeps the
  computer's endpoint id (and the last ticket it saw, if any) to redial.
- A browser at remote.tetramote.com sends `guest: true`. The computer admits it for that connection only and
  closes the connection with code 4 (`linkChanged`) when it makes a new link. Browsers can't send UDP, so they
  always reach the computer through an iroh relay.

## Guest links

A desktop can issue multiple guest links. Each uses the pairing URL format with a separate
`secret=guest-<32 hex chars>` and no `machine`. The host generates each token independently.
Browsers and native viewers send the whole prefixed value as `hello.secret` and set `guest: true`.
The prefix always selects guest authorization before the trusted-device lookup, regardless of the
`guest` flag. Unknown, revoked and expired guest tokens fail with `shareEnded`. A guest connection
never pairs, updates a saved computer, or replaces another connection.

Each link binds one capture source, a view or control permission, an optional expiration and an optional
approval requirement. The host answers with `welcome` carrying `paired: false` and `guestAccess: "pending"`.
It sends `guestAccess` followed by `video` on admission, immediately when approval is off. Pending
connections receive no media and cannot send input. Approval lasts for the current connection only.
Guests on a link share one encoder at the host's chosen quality with independent frame sequences
and queues. If the host enabled sound, it sends the existing `audio` descriptor after `video`.
An admitted viewer can request a `keyframe` and use `setAudio` to subscribe to or mute Opus
datagrams on its own connection. Audio starts unsubscribed. A silent share never sends audio.
Only approved controllers can send input records. Window input targets that window directly.
The host never forwards guest clipboard, file,
display selection, or workspace requests. Stopping or expiring a link closes its connections with
code 4 (`shareEnded`). Denial or removal closes only that connection with code 4 (`guestDenied`).
Guest links live in memory until the host stops. Changing the pairing link does not affect them.

## Account sync

Devices can share one list of saved computers by holding the same account key: 15 random bytes written as 24
Crockford base32 characters in groups of four (`K7QM-3HXA-…`), or as the link
`https://remote.tetramote.com/#account=<key>`. Nothing is stored anywhere but on the devices; they exchange the
list directly over iroh with ALPN `tetramote/sync/1`. `core/src/sync.rs` implements it.

From the key (BLAKE3 `derive_key` with these contexts):

- `tetramote account id v1`: its first 8 bytes in hex name the account in a hello.
- `tetramote sync auth v1`: the key for proofs. A proof is the BLAKE3 keyed hash of `<role>\n<from id>\n<to id>`
  in hex, where the ids are the two endpoint ids iroh authenticated, so it can't be replayed elsewhere.
- `tetramote discovery v1`: an iroh secret key. Computers in the account publish a pkarr record under it to n0's
  DNS server, with no addresses and user data listing up to three computers' endpoint ids (the publisher first,
  comma-separated hex). A device with only the key finds the account's computers there.

A computer in the account accepts `tetramote/sync/1` on its host endpoint and adds itself to the list with its
current link. Phones and browsers only dial. One round dials every computer in the list and in the discovery
record at once, then dials again any that answered with an older list. One bi-stream carries three
length-prefixed JSON messages:

| `t` | Direction | Fields |
| --- | --- | --- |
| `syncHello` | dialer → computer | `v` (1), `account`, `proof` (role `dial`, from the dialer to the computer) |
| `syncList` | computer → dialer | `proof` (role `accept`, from the computer to the dialer), `computers` |
| `syncRejected` | computer → dialer | `reason`: `account` (not in this account, or a bad proof) |
| `syncList` | dialer → computer | `computers`: the dialer's list merged with the computer's |

A computer is `{id, name, secret, updatedAt, removed, machine}`: its endpoint id, name, link secret (absent once
removed), the time in milliseconds of the change that set it, whether it was removed, and its link's `machine` when
known. Per id the newest `updatedAt` wins; ties go to `removed`, then the greater name and secret. Of computers
that aren't removed and share a `machine`, the one with the newest `updatedAt` (then the greater id) stays and each
other becomes a removal stamped with its `updatedAt`. Removals are kept for 90 days, then dropped.

## Connection layout

| Channel | Opened by | Carries |
| --- | --- | --- |
| Control bi-stream | phone, first | Length-prefixed JSON messages both ways |
| File bi-stream | paired viewer, after `tools.files` | One file per stream, requested by the viewer |
| Input uni-stream | phone, after `welcome` | First byte `0x10`, then input records |
| One uni-stream per video frame | Mac | First byte `0x01`, frame header, H.264 access unit |
| Datagrams | Mac | First byte `0x02`, audio packet |

### Control messages

Each message is `u32 length` followed by that many bytes of UTF-8 JSON (at most 1 MiB). The `t` field
names the message.

The phone's first message is `hello`. The Mac answers it with `welcome` or with `rejected`, and closes
the connection after `rejected`. The Mac closes a connection with code 1 after `rejected`, 2 when another
device's connection replaces it, 3 when the device is removed, and 4 when guest access ends.

| `t` | Direction | Fields |
| --- | --- | --- |
| `hello` | phone → Mac | `v` (2), `name` (device name), `secret` (the link's secret, when not yet trusted), `guest` (true from a browser or a guest link), `stream` (optional: `maxLongEdge`, the viewer's display size in pixels; `resolution`, a long edge in pixels that overrides it; `bitrate`, a maximum in bits per second, without which the Mac adapts between 1.5 and 20 Mbps; `fps`, a maximum frame rate from 1 to 120, 60 when absent; `cursor`, whether the Mac draws its pointer into the video from the start, like `cursor`'s `shown`, true when absent) |
| `welcome` | Mac → phone | `v`, `hostName`, `paired` (true when this hello paired the phone), `guestAccess` (`pending` for guest links) |
| `guestAccess` | host → viewer | `access` (`view` or `control`) |
| `rejected` | Mac → phone | `reason`: `notPaired`, `badSecret`, `version`, `badHello` or `shareEnded` |
| `status` | Mac → phone | `screenRecording`, `accessibility` (Mac permissions granted) |
| `displays` | Mac → phone | `displays` (`[{id, name, width, height, main}]`), `active` (display id) |
| `video` | Mac → phone | `codec` (`h264`), `width`, `height` (stream pixels), `pointWidth`, `pointHeight` (display size in Mac points), `displayId`; sent whenever the stream changes |
| `audio` | Mac → phone | `codec` (`opus`), `sampleRate` (48000), `channels` (2), `frameMs` (20) |
| `pointer` | Mac → phone | `png` (the pointer's image: standard base64 of a PNG with straight alpha), `width`, `height` (its size in display points, the points of `video`'s `pointWidth`), `hotX`, `hotY` (the hotspot in points from its top left); numbers may be fractional. Sent once per stream when capture first reads the pointer, then whenever its image changes. A Mac that can't read its pointer's image (Linux) sends none, and the phone draws an arrow |
| `clipboard` | both | `text` |
| `getClipboard` | phone → Mac | (none); the Mac answers with `clipboard` |
| `selectDisplay` | phone → Mac | `id` |
| `setAudio` | phone → Mac | `enabled` |
| `stream` | phone → Mac | the same object as `hello`'s `stream`; the Mac restarts the stream to match. Without one, the Mac streams up to 2560 pixels at 8 to 20 Mbps |
| `cursor` | phone → Mac | `shown`: whether the Mac draws its pointer into the video (true until a viewer sends this; a viewer that shows its own pointer sends false). A Mac that can't change it mid-stream (Linux) keeps drawing it |
| `tools` | host → viewer | `platform` (`macos`, `windows` or `linux`), `files` (whether the viewer may open file streams). Only macOS offers the following workspace controls |
| `getApps` | viewer → Mac | `refresh` (optional boolean). Request the running apps, even if unchanged when true |
| `apps` | Mac → viewer | `apps` (up to 48 entries with numeric process `id`, `name`, `active` and `icon`, a standard base64 PNG or an empty string) |
| `activateApp` | viewer → Mac | `id` of a running graphical app |
| `fitWindow` | viewer → Mac | `width`, `height` of the viewing area in logical points. Move and resize the focused window on the streamed display |
| `restoreWindows` | viewer → Mac | Restore the original frames of windows fitted this session. The host also restores on disconnect or replacement |
| `window` | Mac → viewer | After fit, `displayId` and `rect` as [x, y, width, height] relative to that display, with a top-left origin and 1 for its full extent. After restore, `rect` is null |
| `mediaKey` | viewer → Mac | `key` (`previous`, `play`, `next`, `quieter`, `mute` or `louder`) |
| `actionFailed` | Mac → viewer | `action`, the failed request's message type |
| `keyframe` | phone → Mac | (none); the phone lost a frame and needs a keyframe |

A side ignores message types it does not know.

### File streams

Only a paired viewer whose host advertised `files: true` may initiate a transfer. The first bi-stream remains
the control stream. Each later bi-stream carries one transfer. Headers use the same length-prefixed JSON as
control messages. The file itself is raw bytes on that stream, independent of input and video.

- For upload the viewer sends `{"t":"file","name":"notes.txt","size":5}`, exactly that many bytes and FIN.
  After committing the file the host replies with `{"t":"saved","name":"notes.txt"}` and FIN.
- For download the viewer sends `{"t":"pickFile"}` and FIN. The host opens its own file picker and responds
  with a `file` header, the bytes and FIN, or `{"t":"cancel"}` and FIN if cancelled.
- The maximum is 2 GiB per file. Names are single portable filenames of at most 240 UTF-8 bytes. Neither
  side accepts a remote path. Receivers stage files in their own directory, discard partial transfers and
  prefix a counter on name collisions. A missing or invalid response, reset or timeout fails the transfer.

The native client API `tetra_client_transfer` blocks on a worker thread. Its local JSON request contains
`path` and `name` for an upload or only a destination directory `path` for a download. Only the resulting
`name` or `error` crosses the bridge, with `cancel` for a dismissed host picker.

### Video

H.264 (Annex B, start codes, no B-frames). Every keyframe carries its SPS and PPS in band. Each frame
travels on its own uni-stream:

```
u8  0x01
u32 seq       frame number, +1 per frame, wraps
u64 pts_us    capture time in microseconds
u8  flags     bit 0: keyframe
..  payload   one access unit, until the stream ends
```

The Mac resets the streams of every frame older than a keyframe it sends. The phone reads the streams in
order. After a missing sequence number or a reset stream, it drops frames until the next keyframe and
sends `keyframe` (at most every 300 ms). A Mac that falls behind skips frames but still spends their
sequence numbers, so the phone sees the gap.

### Audio

Opus at 48 kHz in stereo, one 20 ms packet (960 samples per channel) per datagram. The `audio` message
announces the stream; the format is fixed, so the Mac sends no Opus header and the phone builds its own.

```
u8  0x02
u32 seq
u64 pts_us
..  payload   one Opus packet
```

Audio is best effort; a lost datagram is a 20 ms gap.

### Input records

Every record is `u16 length` (type byte plus payload), then `u8 type`, then the payload. Coordinates and
deltas are `f32`.

| Type | Name | Payload |
| --- | --- | --- |
| `0x01` | move relative | `dx`, `dy` in Mac points |
| `0x02` | move absolute | `x`, `y` from 0 to 1 across the streamed display |
| `0x03` | button | `u8 button` (0 left, 1 right, 2 middle), `u8 down` (1 or 0), `u8 clicks` (1 to 3) |
| `0x04` | scroll | `dx`, `dy` (finger movement in points: positive `dy` drags content down), `u8 phase` (0 none, 1 began, 2 changed, 3 ended, 4 momentum) |
| `0x05` | key | `u16 keyCode` (macOS virtual key code), `u8 down`, `u32 flags` (CGEventFlags: shift `0x20000`, control `0x40000`, option `0x80000`, command `0x100000`) |
| `0x06` | text | UTF-8 text to type, at most 1000 bytes |

A record longer than 1024 bytes, or one of length 0, ends the input stream.

## What the core library hands each side

`tetra_next_event` returns one buffer per event. Its first byte is the kind:

| Kind | Body |
| --- | --- |
| 0 | none: the handle was stopped |
| 1 | JSON state event from the core (`connecting`, `connected`, `path`, `rejected`, `disconnected` on the phone; `ticket`, `paired`, `peerConnected`, `peerDisconnected`, `path`, `rejected`, `handshakeFailed` on the Mac) |
| 2 | a control message from the other side, raw JSON |
| 3 | one input record without its length (Mac only) |
| 4 | the 13-byte video header, then the access unit (phone only, already gated to decodable frames) |
| 5 | `u32 seq`, `u64 pts_us`, Opus packet (phone only) |
