import {ChevronLeft, ChevronRight} from "lucide-react"
import {useEffect, useState, type Ref} from "react"

import {api, type ClientStatus, type KeyboardMode} from "@/ipc"
import {useAppStore} from "@/store"
import {Button, Dot, Group, GroupTitle, Row, Toggle} from "@/ui/Kit"
import {QualityRows} from "@/ui/Quality"

const TITLE = "Control another device"

const KEYBOARD_MODES: {mode: KeyboardMode; label: string}[] = [
  {mode: "raw", label: "Raw"},
  {mode: "translated", label: "Translated"},
]

type Message = {text: string; error: boolean; at: "link" | "paired"}

function statusTone(status: ClientStatus) {
  return status.kind === "connected" ? "success" : status.kind === "failed" ? "destructive" : "primary"
}

function statusText(status: Exclude<ClientStatus, {kind: "idle"}>) {
  return status.kind === "connected" ? "Connected" : status.kind === "connecting" ? "Connecting…" : status.message
}

export function OtherComputersRow({onOpen, ref}: {onOpen: () => void; ref: Ref<HTMLButtonElement>}) {
  const status = useAppStore((s) => s.client?.status)
  if (!status) return null
  return (
    <button
      ref={ref}
      onClick={onOpen}
      className="flex items-center gap-3 rounded-2xl bg-surface px-3.5 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand-secondary active:opacity-75">
      {status.kind !== "idle" && <Dot tone={statusTone(status)} />}
      <div className="min-w-0 flex-1">
        <div className="text-[13px]">{TITLE}</div>
        {status.kind !== "idle" && (
          <div className="truncate text-[11px] text-muted">
            {status.name} · {statusText(status)}
          </div>
        )}
      </div>
      <ChevronRight size={16} className="shrink-0 text-muted" />
    </button>
  )
}

function Relay() {
  const saved = useAppStore((s) => s.settings?.relayUrl)
  const [draft, setRelay] = useState<string | null>(null)
  const relay = draft ?? saved ?? ""
  const [relayError, setRelayError] = useState<string | null>(null)

  const applyRelay = async () => {
    setRelayError(null)
    try {
      await api.setRelay(relay)
    } catch (e) {
      setRelayError(String(e))
    }
  }

  return (
    <Row className="flex-col !items-stretch gap-1.5">
      <div className="text-[13px]">Relay</div>
      <div className="flex gap-2">
        <input
          value={relay}
          onChange={(e) => setRelay(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void applyRelay()}
          placeholder="Public n0 relays"
          className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1 text-[12px] outline-none focus:border-brand-secondary"
        />
        <Button kind="secondary" disabled={relay === saved} onClick={() => void applyRelay()}>
          Apply
        </Button>
      </div>
      <div className="text-[11px] text-muted">
        Used when devices can't reach each other directly. Leave empty for n0's public relays.
      </div>
      {relayError && <div className="text-[11px] text-destructive">{relayError}</div>}
    </Row>
  )
}

export function OtherComputers({onBack}: {onBack: () => void}) {
  const client = useAppStore((s) => s.client)
  const [link, setLink] = useState("")
  const [message, setMessage] = useState<Message | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onBack()
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onBack])

  if (!client) return null
  const status = client.status
  const activeName = status.kind === "idle" ? null : status.name
  const hosts = client.hosts.filter((h) => !(status.kind !== "idle" && h.name === activeName))

  const plural = (n: number) => (n === 1 ? "1 computer" : `${n} computers`)

  const transfer = async (run: () => Promise<number | null>, done: (n: number) => string) => {
    setMessage(null)
    try {
      const n = await run()
      if (n !== null) setMessage({text: done(n), error: false, at: "paired"})
    } catch (e) {
      setMessage({text: String(e), error: true, at: "paired"})
    }
  }

  const connect = async (run: () => Promise<void>, at: Message["at"]) => {
    setMessage(null)
    try {
      await run()
      setLink("")
    } catch (e) {
      setMessage({text: String(e), error: true, at})
    }
  }

  const messageAt = (at: Message["at"]) =>
    message?.at === at && (
      <div className={`mt-1.5 px-1 text-[12px] ${message.error ? "text-destructive" : "text-muted"}`}>
        {message.text}
      </div>
    )

  return (
    <>
      <div className="flex items-center gap-1.5">
        <button
          autoFocus
          aria-label="Back"
          onClick={onBack}
          className="-ml-1.5 rounded-full p-1 outline-none focus-visible:ring-2 focus-visible:ring-brand-secondary active:opacity-75">
          <ChevronLeft size={20} />
        </button>
        <div className="min-w-0 truncate text-[16px] font-semibold">{TITLE}</div>
      </div>
      <div>
        <Group>
          <Row>
            <input
              value={link}
              onChange={(e) => setLink(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && link && void connect(() => api.connectLink(link), "link")}
              placeholder="Paste a Tetramote link"
              className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1 text-[12px] outline-none focus:border-brand-secondary"
            />
            <Button disabled={!link} onClick={() => void connect(() => api.connectLink(link), "link")}>
              Connect
            </Button>
          </Row>
        </Group>
        {messageAt("link")}
      </div>
      <div>
        <GroupTitle>Paired devices</GroupTitle>
        <Group>
          {status.kind !== "idle" && (
            <Row>
              <Dot tone={statusTone(status)} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px]">{activeName}</div>
                <div className="text-[11px] text-muted">{statusText(status)}</div>
              </div>
              <Button kind="secondary" onClick={() => void api.clientDisconnect()}>
                {status.kind === "failed" ? "Dismiss" : "Disconnect"}
              </Button>
            </Row>
          )}
          {hosts.map((h) => (
            <Row key={h.id}>
              <div className="min-w-0 flex-1 truncate text-[13px]">{h.name}</div>
              <Button kind="secondary" onClick={() => void api.forget(h.id)}>
                Remove
              </Button>
              <Button onClick={() => void connect(() => api.connectSaved(h.id), "paired")}>Connect</Button>
            </Row>
          ))}
          {status.kind === "idle" && hosts.length === 0 && (
            <Row>
              <div className="flex-1 text-[13px] text-muted">No paired devices yet</div>
            </Row>
          )}
          <Row>
            <div className="min-w-0 flex-1 text-[13px]">Pairing links</div>
            <Button
              kind="secondary"
              onClick={() =>
                void transfer(api.importLinks, (n) =>
                  n === 0 ? "That file has no Tetramote links." : `Added ${plural(n)}.`,
                )
              }>
              Import
            </Button>
            <Button
              kind="secondary"
              onClick={() =>
                void transfer(api.exportLinks, (n) =>
                  n === 0 ? "No computers to export yet. Connect with a link first." : `Exported ${plural(n)}.`,
                )
              }>
              Export
            </Button>
          </Row>
        </Group>
        {messageAt("paired")}
      </div>
      <div>
        <GroupTitle>Settings</GroupTitle>
        <Group>
          <Row>
            <div className="flex-1 text-[13px]">Show local pointer</div>
            <Toggle
              label="Show local pointer"
              checked={!client.hideLocalPointer}
              onChange={(v) => void api.setHideLocalPointer(!v)}
            />
          </Row>
          <Row className="flex-col !items-stretch gap-1">
            <div className="flex items-center gap-1.5">
              <div className="flex-1 text-[13px]">Keyboard</div>
              {KEYBOARD_MODES.map(({mode, label}) => (
                <Button
                  key={mode}
                  kind={client.keyboardMode === mode ? "default" : "secondary"}
                  aria-pressed={client.keyboardMode === mode}
                  onClick={() => void api.setKeyboardMode(mode)}>
                  {label}
                </Button>
              ))}
            </div>
            <div className="text-[11px] text-muted">
              Translated types the characters this computer's layout makes. Raw sends keys by position, so the other
              computer's layout makes them.
            </div>
          </Row>
        </Group>
      </div>
      <div>
        <GroupTitle>Quality</GroupTitle>
        <Group>
          <QualityRows />
        </Group>
      </div>
      <div>
        <GroupTitle>Advanced</GroupTitle>
        <Group>
          <Relay />
        </Group>
      </div>
    </>
  )
}
