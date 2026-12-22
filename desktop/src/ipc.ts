import {Channel, invoke} from "@tauri-apps/api/core"
import {listen, type UnlistenFn} from "@tauri-apps/api/event"

export interface MeshStatus {
  devices: {id: string; name: string; path: string; available: boolean; allowed: boolean}[]
  error: string | null
}

export type HostStatus =
  | {kind: "starting"}
  | {kind: "waiting"}
  | {kind: "connected"; name: string; path: string | null; rttMs: number | null}
  | {kind: "failed"; message: string}

export interface PairedDevice {
  id: string
  name: string
  pairedAt: number
}

export interface GuestSource {
  id: string
  name: string
  window: boolean
  controllable: boolean
  maxFps: number
  appAudio: boolean
  portal: boolean
}

export interface GuestOptions {
  source: string
  minutes: number | null
  control: boolean
  approval: boolean
  audio: boolean
  quality: {resolution: number; fps: number; bitrateMbps: number}
}

export interface GuestLink {
  id: string
  name: string
  url: string
  control: boolean
  approval: boolean
  expiresAt: number | null
  quality: GuestOptions["quality"]
  audio: boolean
  guests: {id: number; name: string; pending: boolean}[]
}

export interface HostState {
  links: GuestLink[]
  guestError: string | null
  status: HostStatus
  pairingUrl: string | null
  qrSvg: string | null
  trusted: PairedDevice[]
  screenRecording: boolean
  accessibility: boolean
  streamError: string | null
  endpointId: string | null
  encoder: string | null
}

export type ClientStatus =
  | {kind: "idle"}
  | {kind: "connecting"; name: string}
  | {kind: "connected"; name: string; path: string | null; rttMs: number | null}
  | {kind: "failed"; name: string; message: string}

export interface SavedHost {
  id: string
  name: string
  ticket: string
  lastConnectedAt: number | null
}

export interface RemoteDisplay {
  id: number
  name: string
  width: number
  height: number
  main: boolean
}

export interface ClientState {
  guestSound: boolean
  guestAccess: "pending" | "view" | "control" | null
  status: ClientStatus
  hosts: SavedHost[]
  apps: {id: number; name: string; active: boolean}[] | null
  displays: RemoteDisplay[]
  activeDisplay: number | null
  video: {width: number; height: number; displayId: number} | null
  remoteStatus: {screenRecording: boolean; accessibility: boolean} | null
  playAudio: boolean
  hideLocalPointer: boolean
  keyboardMode: KeyboardMode
  streamQuality: StreamQuality
  pointer: RemotePointer | null
}

export type KeyboardMode = "raw" | "translated"

export interface StreamQuality {
  resolution: number | null
  fps: number
  bitrateAuto: boolean
  bitrateMbps: number
}

export interface RemotePointer {
  png: string
  width: number
  height: number
  hotX: number
  hotY: number
}

export interface AccountState {
  key: string | null
  link: string | null
  qrSvg: string | null
  syncing: boolean
  lastSyncAt: number | null
  reached: string[]
  tried: number
  error: string | null
}

export interface SettingsView {
  computerName: string
  relayUrl: string
  version: string
  os: string
}

export type ViewerInput =
  | {kind: "moveTo"; x: number; y: number}
  | {kind: "button"; button: number; down: boolean; clicks: number}
  | {kind: "scroll"; dx: number; dy: number}
  | {kind: "key"; code: string; down: boolean; flags: number}
  | {kind: "text"; text: string}

export const api = {
  openGuestPicker: () => invoke<void>("open_guest_picker"),
  guestSources: () => invoke<GuestSource[]>("guest_sources"),
  guestCreate: (options: GuestOptions) => invoke<string>("guest_create", {options}),
  guestStop: (id: string) => invoke<void>("guest_stop", {id}),
  guestDecide: (id: string, guest: number, allow: boolean) => invoke<void>("guest_decide", {id, guest, allow}),
  hostState: () => invoke<HostState>("host_state"),
  hostNewLink: () => invoke<void>("host_new_link"),
  loginWindowGet: () => invoke<boolean>("login_window_get"),
  loginWindowSet: (enabled: boolean) => invoke<boolean>("login_window_set", {enabled}),
  meshStatus: () => invoke<MeshStatus>("mesh_status"),
  meshAllow: (id: string, allow: boolean) => invoke<void>("mesh_allow", {id, allow}),
  meshConnect: (id: string) => invoke<void>("mesh_connect", {id}),
  hostRemove: (id: string) => invoke<void>("host_remove", {id}),
  hostDisconnect: () => invoke<void>("host_disconnect"),
  requestPermission: (kind: "screenRecording" | "accessibility") => invoke<void>("request_permission", {kind}),
  settings: () => invoke<SettingsView>("settings_get"),
  setRelay: (url: string) => invoke<void>("set_relay", {url}),
  clientState: () => invoke<ClientState>("client_state"),
  connectLink: (link: string) => invoke<void>("client_connect_link", {link}),
  connectSaved: (id: string) => invoke<void>("client_connect_saved", {id}),
  forget: (id: string) => invoke<void>("client_forget", {id}),
  exportLinks: () => invoke<number | null>("client_export_links"),
  importLinks: () => invoke<number | null>("client_import_links"),
  clientDisconnect: () => invoke<void>("client_disconnect"),
  attach: (frames: Channel<ArrayBuffer>) => invoke<void>("viewer_attach", {frames}),
  input: (events: ViewerInput[]) => invoke<void>("viewer_input", {events}),
  apps: (id?: number) => invoke<void>("viewer_apps", {id: id ?? null}),
  selectDisplay: (id: number) => invoke<void>("viewer_select_display", {id}),
  setAudio: (enabled: boolean) => invoke<void>("viewer_set_audio", {enabled}),
  setHideLocalPointer: (hide: boolean) => invoke<void>("viewer_set_hide_local_pointer", {hide}),
  setKeyboardMode: (mode: KeyboardMode) => invoke<void>("viewer_set_keyboard_mode", {mode}),
  setStreamQuality: (quality: StreamQuality) => invoke<void>("viewer_set_stream_quality", {quality}),
  keyframe: () => invoke<void>("viewer_keyframe"),
  accountState: () => invoke<AccountState>("account_state"),
  accountCreate: () => invoke<void>("account_create"),
  accountJoin: (key: string) => invoke<void>("account_join", {key}),
  accountLeave: () => invoke<void>("account_leave"),
  accountSync: () => invoke<void>("account_sync"),
  quit: () => invoke<void>("app_quit"),
}

export function onHostState(cb: (s: HostState) => void): Promise<UnlistenFn> {
  return listen<HostState>("host-state", (e) => cb(e.payload))
}

export function onAccountState(cb: (s: AccountState) => void): Promise<UnlistenFn> {
  return listen<AccountState>("account-state", (e) => cb(e.payload))
}

export function onClientState(cb: (s: ClientState) => void): Promise<UnlistenFn> {
  return listen<ClientState>("client-state", (e) => cb(e.payload))
}
