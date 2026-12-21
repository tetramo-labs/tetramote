export type PathKind = "direct" | "relay"

export type RejectReason = "shareEnded" | "notPaired" | "badSecret" | "version" | "badHello"

export type RemoteState =
  | {type: "connecting"}
  | {
      type: "connected"
      hostName: string
      paired: boolean
      endpointId: string
      path: PathKind | null
      rttMs: number | null
    }
  | {type: "path"; path: PathKind; rttMs: number}
  | {type: "rejected"; reason: RejectReason}
  | {type: "disconnected"; reason: string}

export interface MacDisplay {
  id: number
  name: string
  width: number
  height: number
  main: boolean
}

export interface RemoteApp {
  id: number
  name: string
  icon: string
  active: boolean
}

export type MediaKey = "quieter" | "mute" | "louder" | "previous" | "play" | "next"

export type HostMessage =
  | {t: "guestAccess"; access: "view" | "control"}
  | {t: "tools"; platform: "macos" | "windows" | "linux"; files: boolean}
  | {t: "apps"; apps: RemoteApp[]}
  | {t: "window"; rect: [number, number, number, number] | null; displayId?: number}
  | {t: "actionFailed"; action: string}
  | {t: "welcome"; v: number; hostName: string; paired: boolean}
  | {t: "status"; screenRecording: boolean; accessibility: boolean}
  | {t: "displays"; displays: MacDisplay[]; active: number}
  | {
      t: "video"
      codec: "h264"
      width: number
      height: number
      pointWidth: number
      pointHeight: number
      displayId: number
    }
  | {t: "audio"; codec: "opus"; sampleRate: number; channels: number; frameMs: number}
  | {t: "clipboard"; text: string}
  | {t: "pointer"; png: string; width: number; height: number; hotX: number; hotY: number}

export type PhoneMessage =
  | {t: "getApps"; refresh?: boolean}
  | {t: "activateApp"; id: number}
  | {t: "fitWindow"; width: number; height: number}
  | {t: "restoreWindows"}
  | {t: "mediaKey"; key: MediaKey}
  | ({t: "stream"} & StreamPrefs)
  | {t: "clipboard"; text: string}
  | {t: "getClipboard"}
  | {t: "selectDisplay"; id: number}
  | {t: "setAudio"; enabled: boolean}
  | {t: "cursor"; shown: boolean}
  | {t: "keyframe"}

export interface StreamStats {
  fps: number
  kbps: number
  dropped: number
}

export interface StartConfig {
  secretKey: string
  relayUrl: string | null
}

export interface StreamPrefs {
  maxLongEdge: number
  resolution?: number
  bitrate?: number
  fps?: number
  cursor?: boolean
}

export interface ConnectRequest {
  ticket: string | null
  endpointId: string
  pairingSecret: string | null
  guest?: boolean
  deviceName: string
  stream?: StreamPrefs
}

/** A hardware keyboard key: a HID usage on iOS, or an Android key code with the character the layout makes of it. */
export interface HardwareKeyEvent {
  usage?: number
  code?: number
  unicode?: number
  down: boolean
}

/**
 * A hardware mouse or trackpad, summed over at most 8 ms: motion in counts with y down, buttons 0 left, 1 right and
 * 2 middle, and scroll in wheel notches, dy toward the end of the page and dx toward the right.
 */
export type HardwareMouseEvent =
  | {type: "move"; dx: number; dy: number}
  | {type: "button"; button: 0 | 1 | 2; down: boolean}
  | {type: "scroll"; dx: number; dy: number}

export interface SyncComputer {
  id: string
  name: string
  secret?: string
  updatedAt: number
  removed?: boolean
  machine?: string
}

export interface SyncRound {
  computers: SyncComputer[]
  reached: string[]
  tried: number
}
