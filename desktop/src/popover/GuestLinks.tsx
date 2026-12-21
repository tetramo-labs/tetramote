import {ChevronRight, Copy, Link2, RefreshCw} from "lucide-react"
import {useState} from "react"

import {api, type GuestSource} from "@/ipc"
import {useAppStore} from "@/store"
import {Button, Row, Select, Toggle} from "@/ui/Kit"

export function GuestLinks() {
  const host = useAppStore((s) => s.host)
  const [open, setOpen] = useState(false)
  const [sources, setSources] = useState<GuestSource[]>([])
  const [source, setSource] = useState("")
  const [control, setControl] = useState(false)
  const [approval, setApproval] = useState(false)
  const [minutes, setMinutes] = useState("60")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [copied, setCopied] = useState("")
  const current = sources.find((s) => s.id === source)
  if (!host) return null

  async function run(action: () => Promise<void>) {
    setError("")
    setBusy(true)
    try {
      await action()
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  const refresh = () =>
    run(async () => {
      const next = await api.guestSources()
      setSources(next)
      setSource(next.some((s) => s.id === source) ? source : (next[0]?.id ?? ""))
      setControl(false)
      if (!next.length) setError("No source is available. Open a window and refresh.")
    })

  const markCopied = (url: string) => {
    setCopied(url)
    setTimeout(() => setCopied((last) => (last === url ? "" : last)), 1800)
  }

  const copy = async (url: string) => {
    setError("")
    try {
      await navigator.clipboard.writeText(url)
      markCopied(url)
    } catch {
      setError("The link is active. Click Copy to try copying it again.")
    }
  }

  const create = () =>
    run(async () => {
      const created = api.guestCreate({source, minutes: minutes ? Number(minutes) : null, control, approval})
      const written =
        typeof ClipboardItem !== "undefined" && navigator.clipboard?.write
          ? navigator.clipboard
              .write([new ClipboardItem({"text/plain": created.then((url) => new Blob([url], {type: "text/plain"}))})])
              .then(
                () => true,
                () => false,
              )
          : false
      const url = await created
      setOpen(false)
      setControl(false)
      if (await written) {
        markCopied(url)
      } else await copy(url)
    })

  return (
    <div>
      <button
        type="button"
        className="flex min-h-11 w-full items-center gap-2.5 px-3 py-2.5 text-[13px] hover:bg-foreground/5"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open)
          if (!open) void refresh()
        }}>
        <Link2 size={16} />
        Create guest link
        <ChevronRight size={15} className={`ml-auto text-muted ${open ? "rotate-90" : ""}`} />
      </button>
      {open && (
        <div className="space-y-3 px-3 pb-3 text-[12px]">
          <div className="flex items-center gap-2">
            <select
              aria-label="Share a screen or window"
              className="min-w-0 flex-1 rounded-lg border border-border bg-background p-2"
              disabled={busy || !current}
              value={source}
              onChange={(e) => {
                setSource(e.target.value)
                setControl(false)
              }}>
              {sources.length === 0 && (
                <option value="">{busy ? "Finding screens and windows…" : "No source available"}</option>
              )}
              {[false, true].map((window) => (
                <optgroup key={String(window)} label={window ? "Windows" : "Screens"}>
                  {sources
                    .filter((s) => s.window === window)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <Button kind="link" aria-label="Refresh sources" disabled={busy} onClick={() => void refresh()}>
              <RefreshCw size={14} />
            </Button>
          </div>
          <label className="flex items-center justify-between">
            Expires
            <Select value={minutes} onChange={(e) => setMinutes(e.target.value)}>
              <option value="15">15 minutes</option>
              <option value="60">1 hour</option>
              <option value="240">4 hours</option>
              <option value="1440">1 day</option>
              <option value="">No expiration</option>
            </Select>
          </label>
          <div className="flex items-center justify-between">
            Allow control
            <Toggle
              label="Allow control"
              checked={control}
              disabled={!current?.controllable || !host.accessibility}
              onChange={setControl}
            />
          </div>
          <div className="flex items-center justify-between">
            Require approval
            <Toggle label="Require approval" checked={approval} onChange={setApproval} />
          </div>
          <p className="text-muted">
            {current && !current.controllable
              ? "The system picker supports view only. Choose a listed X11 window for control."
              : !host.accessibility
                ? "Allow Accessibility to enable control."
                : control
                  ? current?.window
                    ? "Controls stay in this window. Some apps and shortcuts may not respond."
                    : "Guests can control this computer, including other apps and screens."
                  : "Guests can only watch the selected source."}{" "}
            {approval ? "Approve each connection here." : "Anyone with the link can join."} Links end when Tetramote
            quits.
          </p>
          <Button kind="primary" className="w-full" disabled={busy || !current} onClick={() => void create()}>
            <Copy size={13} />
            Create and copy link
          </Button>
        </div>
      )}
      {host.links.map((link) => (
        <div key={link.id} className="border-t border-border/70 pb-2">
          <Row>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium" title={link.name}>
                {link.name}
              </div>
              <div className="text-[11px] text-muted">
                {link.control ? "Can control" : "View only"} ·{" "}
                {link.expiresAt
                  ? `Until ${new Date(link.expiresAt).toLocaleString(undefined, {month: "short", day: "numeric", hour: "numeric", minute: "2-digit"})}`
                  : "No expiration"}
                {link.approval ? " · Approval on" : ""}
              </div>
            </div>
            <Button kind="link" onClick={() => void copy(link.url)}>
              {copied === link.url ? "Copied" : "Copy"}
            </Button>
            <Button
              kind="destructive"
              aria-label={`Stop sharing ${link.name}`}
              onClick={() => void run(() => api.guestStop(link.id))}>
              Stop
            </Button>
          </Row>
          {!link.guests.length && <p className="px-3 text-[12px] text-muted">Waiting for guests</p>}
          {link.guests.map((g) => (
            <Row key={g.id} className="!min-h-8 !py-1">
              <span className="min-w-0 flex-1 truncate">
                {g.name || "Guest"} · {g.pending ? "Requesting access" : "Connected"}
              </span>
              {g.pending && (
                <Button kind="primary" onClick={() => void run(() => api.guestDecide(link.id, g.id, true))}>
                  Allow
                </Button>
              )}
              <Button kind="secondary" onClick={() => void run(() => api.guestDecide(link.id, g.id, false))}>
                {g.pending ? "Deny" : "Disconnect"}
              </Button>
            </Row>
          ))}
        </div>
      ))}
      {(error || host.guestError) && (
        <p role="alert" className="px-3 pb-2 text-[12px] text-destructive">
          {error || host.guestError}
        </p>
      )}
    </div>
  )
}
