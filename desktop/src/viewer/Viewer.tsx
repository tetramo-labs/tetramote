import {Channel} from "@tauri-apps/api/core"
import {getCurrentWindow} from "@tauri-apps/api/window"
import {ChevronDown} from "lucide-react"
import {useEffect, useMemo, useRef, useState} from "react"

import {api, type KeyboardMode, type ViewerInput} from "@/ipc"
import {useAppStore} from "@/store"
import {Button, Dot, Group, GroupTitle} from "@/ui/Kit"
import {QualityRows} from "@/ui/Quality"
import {pointerCursor} from "@/viewer/cursor"
import {RemoteDecoder} from "@/viewer/decoder"
import {parseFrame} from "@/viewer/frames"
import {contentRect, createKeyHandler, normalized, protocolButton, scrollFromWheel} from "@/viewer/input"

const BAR = "bg-[#1f1f1f] text-[#fafafa]"

export function Viewer() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const queue = useRef<ViewerInput[]>([])
  const load = useAppStore((s) => s.load)
  const client = useAppStore((s) => s.client)
  const access = client?.guestAccess
  const readOnly = access === "pending" || access === "view"
  const [fps, setFps] = useState(0)
  const [decodeError, setDecodeError] = useState<string | null>(
    RemoteDecoder.supported()
      ? null
      : "This system's web view can't decode video. Update it (WebKitGTK 2.46 or later on Linux).",
  )
  const [hasPicture, setHasPicture] = useState(false)
  const [qualityOpen, setQualityOpen] = useState(false)
  const keyboardMode = useRef<KeyboardMode>("translated")

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    keyboardMode.current = client?.keyboardMode ?? "translated"
  }, [client?.keyboardMode])

  useEffect(() => {
    if (!RemoteDecoder.supported()) return
    let frames = 0
    const counter = setInterval(() => {
      setFps(frames)
      frames = 0
    }, 1000)
    const decoder = new RemoteDecoder({
      draw: (frame) => {
        const c = canvas.current
        if (c) {
          if (c.width !== frame.displayWidth || c.height !== frame.displayHeight) {
            c.width = frame.displayWidth
            c.height = frame.displayHeight
          }
          c.getContext("2d")?.drawImage(frame, 0, 0)
          setHasPicture(true)
        }
        frame.close()
        frames++
      },
      needKeyframe: () => void api.keyframe(),
      onError: setDecodeError,
    })
    const channel = new Channel<ArrayBuffer>()
    channel.onmessage = (buffer) => {
      const frame = parseFrame(buffer)
      if (frame) decoder.push(frame)
    }
    void api.attach(channel)
    return () => {
      clearInterval(counter)
      decoder.close()
    }
  }, [])

  useEffect(() => {
    if (readOnly) return
    let raf = 0
    const flush = () => {
      raf = 0
      const events = queue.current
      if (events.length === 0) return
      queue.current = []
      void api.input(events)
    }
    const send = (event: ViewerInput, timing: "frame" | "immediate" = "frame") => {
      const q = queue.current
      if (event.kind === "moveTo" && q.length > 0 && q[q.length - 1].kind === "moveTo") q[q.length - 1] = event
      else q.push(event)
      if (timing === "immediate") {
        if (raf) cancelAnimationFrame(raf)
        flush()
      } else if (!raf) raf = requestAnimationFrame(flush)
    }
    const c = canvas.current
    if (!c) return
    const point = (e: MouseEvent) =>
      normalized(e.clientX, e.clientY, contentRect(c.getBoundingClientRect(), c.width / Math.max(1, c.height)))
    const move = (e: MouseEvent) => send({kind: "moveTo", ...point(e)}, e.buttons ? "immediate" : "frame")
    const button = (down: boolean) => (e: MouseEvent) => {
      const b = protocolButton(e.button)
      if (b === null) return
      e.preventDefault()
      send({kind: "moveTo", ...point(e)})
      send({kind: "button", button: b, down, clicks: Math.max(1, Math.min(3, e.detail || 1))}, "immediate")
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      send(scrollFromWheel(e))
    }
    const keyAction = createKeyHandler()
    const key = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === "SELECT" || tag === "INPUT") return
      e.preventDefault()
      const input = keyAction(e, keyboardMode.current)
      if (input) send(input)
    }
    const onDown = button(true)
    const onUp = button(false)
    const noMenu = (e: Event) => e.preventDefault()
    c.addEventListener("mousemove", move)
    c.addEventListener("mousedown", onDown)
    c.addEventListener("mouseup", onUp)
    c.addEventListener("wheel", wheel, {passive: false})
    c.addEventListener("contextmenu", noMenu)
    window.addEventListener("keydown", key)
    window.addEventListener("keyup", key)
    return () => {
      c.removeEventListener("mousemove", move)
      c.removeEventListener("mousedown", onDown)
      c.removeEventListener("mouseup", onUp)
      c.removeEventListener("wheel", wheel)
      c.removeEventListener("contextmenu", noMenu)
      window.removeEventListener("keydown", key)
      window.removeEventListener("keyup", key)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [readOnly])

  const pointer = client?.pointer ?? null
  const hidePointer = !access && (client?.hideLocalPointer ?? false)
  const cursor = useMemo(
    () => pointerCursor(pointer, hidePointer, (value) => CSS.supports("cursor", value)),
    [pointer, hidePointer],
  )
  const status = client?.status
  const connected = status?.kind === "connected"
  const hasApps = connected && !!client?.apps
  useEffect(() => {
    if (!hasApps) return
    void api.apps()
    const timer = setInterval(() => void api.apps(), 2500)
    return () => clearInterval(timer)
  }, [hasApps])
  const name = status && status.kind !== "idle" ? status.name : ""
  const path =
    status?.kind === "connected"
      ? status.path === "mesh"
        ? "Tetra Mesh"
        : status.path === "relay"
          ? "Relay"
          : "Direct"
      : null
  const rtt = status?.kind === "connected" && status.rttMs !== null ? `${status.rttMs} ms` : null
  const blocked =
    client?.remoteStatus && !client.remoteStatus.screenRecording
      ? `${name} hasn't allowed Screen Recording for Tetramote yet. Allow it in Tetramote's menu on that computer.`
      : client?.remoteStatus && !client.remoteStatus.accessibility
        ? `${name} hasn't allowed Accessibility for Tetramote, so input won't work until it does.`
        : null

  return (
    <div className="flex h-screen flex-col bg-black">
      <div className={`flex h-10 shrink-0 items-center gap-3 px-3 text-[12px] ${BAR}`}>
        <Dot
          tone={
            connected
              ? path === "Relay"
                ? "warning"
                : "success"
              : status?.kind === "failed"
                ? "destructive"
                : "primary"
          }
        />
        <span className="font-medium">{name}</span>
        {access ? (
          <span>
            {access === "pending" ? "Waiting for approval" : access === "view" ? "View only" : "Guest control"}
          </span>
        ) : (
          <button
            type="button"
            title="Stream quality"
            aria-expanded={qualityOpen}
            onClick={() => setQualityOpen((open) => !open)}
            className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[#a3a3a3] hover:bg-[#2e2e2e]">
            {[path, rtt, connected ? `${fps} fps` : null].filter(Boolean).join(" · ")}
            <ChevronDown size={12} />
          </button>
        )}
        <div className="flex-1" />
        {connected && client?.apps && client.apps.length > 0 && (
          <select
            aria-label="Switch app"
            className="max-w-32 rounded-md bg-[#2e2e2e] px-2 py-1"
            value={client.apps.find((a) => a.active)?.id ?? ""}
            onChange={(e) => {
              void api.apps(Number(e.target.value))
              e.target.blur()
            }}>
            <option value="" disabled>
              Switch app
            </option>
            {client.apps.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        )}
        {client && client.displays.length > 1 && (
          <select
            value={client.activeDisplay ?? ""}
            onChange={(e) => void api.selectDisplay(Number(e.target.value))}
            className="rounded-md bg-[#2e2e2e] px-2 py-1 text-[12px] outline-none">
            {client.displays.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        )}
        {client && (!access || client.guestSound) && (
          <Button
            kind="secondary"
            className="!border-[#525252] !bg-[#2e2e2e] !text-[#fafafa]"
            onClick={() => void api.setAudio(!client.playAudio)}>
            {client.playAudio ? "Sound on" : "Sound off"}
          </Button>
        )}
        <Button
          kind="destructive"
          onClick={() => {
            void api.clientDisconnect()
            void getCurrentWindow().close()
          }}>
          Disconnect
        </Button>
      </div>
      <div className="relative min-h-0 flex-1">
        <canvas ref={canvas} className="h-full w-full object-contain" style={{cursor}} width={16} height={10} />
        {(!connected || !hasPicture || decodeError || blocked) && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-8">
            <div className="max-w-[420px] rounded-3xl bg-[#2e2e2e] px-6 py-5 text-center text-[13px] text-[#fafafa]">
              {status?.kind === "failed"
                ? status.message
                : (decodeError ??
                  blocked ??
                  (access === "pending"
                    ? "Waiting for host approval…"
                    : connected
                      ? "Waiting for the screen…"
                      : `Connecting to ${name}…`))}
            </div>
          </div>
        )}
        {!access && qualityOpen && (
          <>
            <div className="absolute inset-0" onMouseDown={() => setQualityOpen(false)} />
            <div className="absolute top-2 left-2 w-[300px] rounded-3xl bg-[#1f1f1f] p-3 text-[#fafafa] shadow-xl">
              <GroupTitle>Stream quality</GroupTitle>
              <Group>
                <QualityRows />
              </Group>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
