import {Monitor, Plus} from "lucide-react"
import {useRef, useState} from "react"

import {api, type ClientStatus} from "@/ipc"
import {useAppStore} from "@/store"
import {Button, Dot, Group, GroupTitle, Row} from "@/ui/Kit"

type Message = {text: string; error: boolean}

function statusText(status: Exclude<ClientStatus, {kind: "idle"}>) {
  return status.kind === "connected" ? "Connected" : status.kind === "connecting" ? "Connecting…" : status.message
}

function focusLink(input: HTMLInputElement | null) {
  input?.focus({preventScroll: true})
}

function plural(n: number) {
  return n === 1 ? "1 computer" : `${n} computers`
}

export function OtherComputers() {
  const client = useAppStore((s) => s.client)
  const [link, setLink] = useState("")
  const [mode, setMode] = useState<"list" | "add" | "edit">("list")
  const [message, setMessage] = useState<Message | null>(null)
  const add = useRef<HTMLButtonElement>(null)
  if (!client) return null
  const {status} = client
  const hosts = client.hosts.filter((h) => status.kind === "idle" || h.name !== status.name)
  const empty = status.kind === "idle" && hosts.length === 0
  const adding = mode === "add" || empty
  const editing = mode === "edit" && hosts.length > 0

  const transfer = async (run: () => Promise<number | null>, done: (n: number) => string) => {
    setMessage(null)
    try {
      const n = await run()
      if (n !== null) setMessage({text: done(n), error: false})
    } catch (e) {
      setMessage({text: String(e), error: true})
    }
  }

  const connect = async (run: () => Promise<void>) => {
    setMessage(null)
    try {
      await run()
      setLink("")
      setMode("list")
    } catch (e) {
      setMessage({text: String(e), error: true})
    }
  }

  return (
    <section>
      <GroupTitle
        action={
          <div className="flex items-center gap-3">
            {hosts.length > 0 && mode !== "add" && (
              <Button kind="link" className="!text-muted" onClick={() => setMode(editing ? "list" : "edit")}>
                {editing ? "Done" : "Edit"}
              </Button>
            )}
            {!empty && !editing && (
              <Button
                ref={add}
                kind="link"
                aria-expanded={adding}
                onClick={() => {
                  setMode(adding ? "list" : "add")
                  setMessage(null)
                }}>
                {!adding && <Plus size={14} />}
                {adding ? "Cancel" : "Add computer"}
              </Button>
            )}
          </div>
        }>
        Connect to
      </GroupTitle>
      <Group>
        {adding && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (link.trim()) void connect(() => api.connectLink(link.trim()))
            }}
            onKeyDown={(e) => {
              if (e.key !== "Escape" || empty) return
              setMode("list")
              add.current?.focus({preventScroll: true})
            }}>
            <Row>
              <input
                ref={empty ? undefined : focusLink}
                aria-label="Tetramote link"
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="Paste a Tetramote link"
                spellCheck={false}
                className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-[12px] outline-none focus:border-brand-secondary"
              />
              <Button kind="primary" disabled={!link.trim()}>
                Connect
              </Button>
            </Row>
            <div className="flex items-center gap-3 px-3 pb-2 text-[12px]">
              <span className="flex-1 text-muted">Pairing links</span>
              <Button
                type="button"
                kind="link"
                onClick={() =>
                  void transfer(api.importLinks, (n) =>
                    n === 0 ? "That file has no Tetramote links." : `Added ${plural(n)}.`,
                  )
                }>
                Import
              </Button>
              <Button
                type="button"
                kind="link"
                onClick={() =>
                  void transfer(api.exportLinks, (n) =>
                    n === 0 ? "No computers to export yet. Connect with a link first." : `Exported ${plural(n)}.`,
                  )
                }>
                Export
              </Button>
            </div>
          </form>
        )}
        {status.kind !== "idle" && (
          <Row>
            <Dot
              tone={status.kind === "connected" ? "success" : status.kind === "failed" ? "destructive" : "primary"}
            />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{status.name}</div>
              <div className="text-[11px] break-words text-muted">{statusText(status)}</div>
            </div>
            <Button kind="secondary" onClick={() => void api.clientDisconnect()}>
              {status.kind === "failed" ? "Dismiss" : "Disconnect"}
            </Button>
          </Row>
        )}
        {hosts.map((h) => (
          <Row key={h.id}>
            <Monitor size={16} className="shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium" title={h.name}>
                {h.name}
              </div>
              {h.lastConnectedAt !== null && (
                <div className="text-[11px] text-muted">
                  Last used{" "}
                  {new Date(h.lastConnectedAt).toLocaleString(undefined, {
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </div>
              )}
            </div>
            {editing ? (
              <Button
                kind="secondary"
                className="!text-destructive"
                onClick={() => {
                  if (hosts.length === 1) setMode("list")
                  void api.forget(h.id)
                }}>
                Remove
              </Button>
            ) : (
              <Button kind="secondary" onClick={() => void connect(() => api.connectSaved(h.id))}>
                Connect
              </Button>
            )}
          </Row>
        ))}
      </Group>
      {message && (
        <div role="status" className={`mt-1.5 px-1 text-[12px] ${message.error ? "text-destructive" : "text-muted"}`}>
          {message.text}
        </div>
      )}
    </section>
  )
}
