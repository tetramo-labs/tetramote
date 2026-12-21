import {ChevronRight, Link2, Volume2} from "lucide-react"
import {useState} from "react"

import {api} from "@/ipc"
import {useAppStore} from "@/store"
import {resolutionLabel} from "@/ui/Quality"
import {Button, Row} from "@/ui/Kit"

export function GuestLinks() {
  const host = useAppStore((s) => s.host)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [copied, setCopied] = useState("")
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

  return (
    <div>
      <button
        type="button"
        className="flex min-h-11 w-full items-center gap-2.5 px-3 py-2.5 text-[13px] hover:bg-foreground/5"
        disabled={busy}
        onClick={() => void run(api.openGuestPicker)}>
        <Link2 size={16} />
        Create guest link
        <ChevronRight size={15} className="ml-auto text-muted" />
      </button>
      {host.links.map((link) => (
        <div key={link.id} className="border-t border-border/70 pb-2">
          <Row>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium" title={link.name}>
                {link.name}
              </div>
              <div className="text-[11px] text-muted">
                <div className="flex items-center gap-1">
                  {resolutionLabel(link.quality.resolution)} · {link.quality.fps} fps · {link.quality.bitrateMbps} Mbps
                  {link.audio && <Volume2 size={12} aria-label="Sound shared" />}
                </div>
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
