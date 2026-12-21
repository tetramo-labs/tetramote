import {
  encodeInput,
  remote,
  type HostMessage,
  type InputEvent,
  type PhoneMessage,
  type RemoteState,
  type StreamPrefs,
} from "@tetramote/remote"
import * as Device from "expo-device"
import {Dimensions, PixelRatio} from "react-native"
import Toast from "react-native-toast-message"

import {translate, type TxKeyPath} from "@/i18n"
import {track, type ConnectionError} from "@/services/analytics"
import {loadSecretKey} from "@/services/identity"
import type {PairingCode} from "@/services/pairingUrl"
import {initialPractice, practiceInput, usePractice} from "@/services/practice"
import {useHostsStore, type PairedMac} from "@/stores/hosts"
import {useSessionStore, type SessionTarget} from "@/stores/session"
import {getSetting} from "@/stores/settings"

const RECONNECT_DELAYS_MS = [500, 1000, 2000, 4000, 8000]

let started: Promise<void> | null = null
let subscribed = false
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let reconnectAttempt = 0
let wantSession = false
let connectedOnce = false
let connectedAt: number | null = null

function deviceName(): string {
  return getSetting("device_name").trim() || Device.deviceName || Device.modelName || "Phone"
}

const KNOWN_ERRORS: Record<ConnectionError, TxKeyPath> = {
  shareEnded: "errors:shareEnded",
  notPaired: "errors:notPaired",
  badSecret: "errors:badSecret",
  version: "errors:version",
  badHello: "errors:badHello",
  timedOut: "errors:timedOut",
}

function knownError(reason: string): ConnectionError | null {
  return reason in KNOWN_ERRORS ? (reason as ConnectionError) : null
}

function errorText(reason: string): string {
  if (reason.includes("shareEnded") || reason.includes("guestDenied")) return translate("errors:shareEnded")
  const known = knownError(reason)
  return known ? translate(KNOWN_ERRORS[known]) : translate("errors:generic", {message: reason})
}

function failed(reason: string) {
  track("connection failed", {reason: knownError(reason) ?? "other"})
  useSessionStore.getState().setPhase("failed", errorText(reason))
}

function parse<T>(json: string): T | null {
  try {
    return JSON.parse(json) as T
  } catch {
    return null
  }
}

function subscribe() {
  if (subscribed) return
  subscribed = true
  remote.addListener("onState", ({json}) => {
    const state = parse<RemoteState>(json)
    if (state && !useSessionStore.getState().practice) handleState(state)
  })
  remote.addListener("onControl", ({json}) => {
    const message = parse<HostMessage>(json)
    const session = useSessionStore.getState()
    if (!message || session.practice) return
    if (message.t === "actionFailed") {
      Toast.show({
        type: "error",
        text1: translate(message.action === "fitWindow" ? "session:fitFailed" : "session:actionFailed"),
      })
      return
    }
    session.applyHostMessage(message)
    if (message.t === "audio" && useSessionStore.getState().guestSound) setAudio(getSetting("play_audio"))
  })
  remote.addListener("onStats", (stats) => useSessionStore.getState().setStats(stats))
}

function handleState(state: RemoteState) {
  const session = useSessionStore.getState()
  switch (state.type) {
    case "connecting":
      if (session.phase !== "reconnecting") session.setPhase("connecting")
      break
    case "connected": {
      track("session connected", {path: state.path ?? "unknown", reconnect: session.phase === "reconnecting"})
      connectedAt ??= Date.now()
      reconnectAttempt = 0
      connectedOnce = true
      const target = session.target
      if (target && !session.guestAccess) {
        useHostsStore.getState().upsert({
          id: state.endpointId,
          name: state.hostName,
          ticket: target.ticket,
          ...(target.pairingSecret ? {secret: target.pairingSecret} : {}),
          ...(target.machine ? {machine: target.machine} : {}),
        })
        useHostsStore.getState().markConnected(state.endpointId, state.hostName)
        useSessionStore.setState({target: {...target, id: state.endpointId, name: state.hostName, pairingSecret: null}})
      }
      session.setPath(state.path, state.rttMs)
      session.setPhase("connected")
      send({t: "setAudio", enabled: session.audio})
      break
    }
    case "path":
      session.setPath(state.path, state.rttMs)
      break
    case "rejected":
      wantSession = false
      failed(state.reason)
      break
    case "disconnected":
      if (state.reason === "local") break
      if (wantSession && !session.guestAccess && connectedOnce && session.target?.id) scheduleReconnect()
      else failed(state.reason)
      break
  }
}

function scheduleReconnect() {
  const session = useSessionStore.getState()
  session.setPhase("reconnecting")
  if (reconnectTimer) clearTimeout(reconnectTimer)
  const delay = RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)]
  reconnectAttempt += 1
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    const target = useSessionStore.getState().target
    if (wantSession && target) dial(target.ticket, target.id, null)
  }, delay)
}

function streamPrefs(): StreamPrefs {
  const {width, height} = Dimensions.get("screen")
  const resolution = getSetting("stream_resolution")
  return {
    maxLongEdge: Math.round(Math.max(width, height) * PixelRatio.get()),
    ...(resolution === "auto" ? {} : {resolution: Number(resolution)}),
    fps: Number(getSetting("stream_fps")),
    cursor: hostPointerShown(),
    ...(getSetting("stream_bitrate_auto") ? {} : {bitrate: getSetting("stream_bitrate_mbps") * 1_000_000}),
  }
}

function dial(ticket: string, endpointId: string | null, pairingSecret: string | null) {
  remote.connect({
    ticket: ticket || null,
    endpointId: endpointId ?? "",
    pairingSecret,
    ...(pairingSecret?.startsWith("guest-") ? {guest: true} : {}),
    deviceName: deviceName(),
    stream: streamPrefs(),
  })
}

export function hostPointerShown(): boolean {
  const painted = getSetting("pointer_mode") === "absolute" && getSetting("show_local_pointer")
  return !(painted && useSessionStore.getState().inputMode === "trackpad")
}

export function applyPointer() {
  if (useSessionStore.getState().phase === "connected") send({t: "cursor", shown: hostPointerShown()})
}

export function applyStreamSettings() {
  if (useSessionStore.getState().phase === "connected") send({t: "stream", ...streamPrefs()})
}

export function ensureStarted(): Promise<void> {
  subscribe()
  started ??= (async () => {
    const secretKey = await loadSecretKey()
    const relay = getSetting("relay_url").trim()
    await remote.start({secretKey, relayUrl: relay || null})
  })().catch((error: unknown) => {
    started = null
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(translate("errors:startFailed", {message}))
  })
  return started
}

export async function restart(): Promise<void> {
  disconnect()
  started = null
  await remote.stop()
  await ensureStarted()
}

export function startPractice() {
  usePractice.setState(initialPractice)
  const session = useSessionStore.getState()
  session.end()
  useSessionStore.setState({
    phase: "connected",
    practice: true,
    fullScreen: false,
    inputMode: "trackpad",
    video: {width: 800, height: 500, pointWidth: 800, pointHeight: 500, displayId: 0},
    apps: [
      {id: 1, name: translate("practice:notes"), icon: "", active: true},
      {id: 2, name: translate("practice:guide"), icon: "", active: false},
    ],
  })
}

export async function connectTo(host: PairedMac): Promise<void> {
  await startSession({
    id: host.id,
    name: host.name,
    ticket: host.ticket,
    pairingSecret: host.secret ?? null,
    machine: host.machine,
  })
}

export async function pair(code: PairingCode): Promise<void> {
  await startSession({
    id: code.endpointId,
    name: code.name,
    ticket: "",
    pairingSecret: code.secret,
    machine: code.machine,
  })
}

async function startSession(target: SessionTarget) {
  wantSession = true
  connectedOnce = false
  reconnectAttempt = 0
  if (reconnectTimer) clearTimeout(reconnectTimer)
  const session = useSessionStore.getState()
  session.begin(target, getSetting("default_input_mode"), getSetting("start_full_screen"))
  const audio = !target.pairingSecret?.startsWith("guest-") && getSetting("play_audio")
  session.setAudio(audio)
  remote.setAudioEnabled(audio)
  try {
    await ensureStarted()
  } catch (error) {
    session.setPhase("failed", error instanceof Error ? error.message : String(error))
    return
  }
  dial(target.ticket, target.id, target.pairingSecret)
}

export function retry() {
  const target = useSessionStore.getState().target
  if (!target) return
  wantSession = true
  if (target.pairingSecret?.startsWith("guest-")) useSessionStore.setState({guestAccess: "pending"})
  useSessionStore.getState().setPhase("connecting")
  dial(target.ticket, target.id, target.pairingSecret)
}

export function disconnect() {
  if (connectedAt !== null) track("session ended", {seconds: Math.round((Date.now() - connectedAt) / 1000)})
  connectedAt = null
  wantSession = false
  if (reconnectTimer) clearTimeout(reconnectTimer)
  reconnectTimer = null
  if (!useSessionStore.getState().practice) remote.disconnect()
  useSessionStore.getState().end()
}

export function send(message: PhoneMessage) {
  const session = useSessionStore.getState()
  if (session.practice) {
    if (message.t === "activateApp")
      useSessionStore.setState({apps: session.apps.map((a) => ({...a, active: a.id === message.id}))})
    if (message.t === "fitWindow" || message.t === "restoreWindows")
      usePractice.setState({fitted: message.t === "fitWindow"})
    return
  }
  if (!session.guestAccess || message.t === "keyframe" || (session.guestSound && message.t === "setAudio"))
    remote.sendControl(JSON.stringify(message))
}

export function sendInput(events: InputEvent[]) {
  const access = useSessionStore.getState().guestAccess
  if (events.length === 0 || (access && access !== "control")) return
  if (useSessionStore.getState().practice) {
    usePractice.setState((s) => practiceInput(s, events))
    return
  }
  remote.sendInput(encodeInput(events))
}

export function setAudio(enabled: boolean) {
  useSessionStore.getState().setAudio(enabled)
  remote.setAudioEnabled(enabled)
  send({t: "setAudio", enabled})
}
