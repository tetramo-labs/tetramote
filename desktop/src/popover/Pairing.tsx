import {Copy, QrCode, RefreshCw} from "lucide-react"
import {useState} from "react"

import {api} from "@/ipc"
import {GuestLinks} from "@/popover/GuestLinks"
import {SharedDevices} from "@/popover/SharedDevices"
import {useAppStore} from "@/store"
import {Button, Disclosure, Group, GroupTitle, Row} from "@/ui/Kit"

function pathText(path: string | null, rttMs: number | null) {
  const kind = path === "mesh" ? "Tetra Mesh" : path === "relay" ? "Relay" : path === "direct" ? "Direct" : "Connecting"
  return rttMs === null ? kind : `${kind} · ${rttMs} ms`
}

export function Pairing() {
  const host = useAppStore((s) => s.host)
  const mac = useAppStore((s) => s.settings?.os === "macos")
  const [copied, setCopied] = useState(false)
  const [linkError, setLinkError] = useState<string | null>(null)
  if (!host) return null

  const copy = async () => {
    if (!host.pairingUrl) return
    setLinkError(null)
    try {
      await navigator.clipboard.writeText(host.pairingUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setLinkError("Couldn’t copy the link. Try again or scan the pairing code.")
    }
  }

  return (
    <section>
      <GroupTitle
        action={
          host.status.kind !== "connected" && (
            <Button kind="link" disabled={!host.pairingUrl} onClick={() => void copy()}>
              <Copy size={13} />
              {copied ? "Copied" : "Copy pairing link"}
            </Button>
          )
        }>
        {mac ? "Share this Mac" : "Share this computer"}
      </GroupTitle>
      <Group>
        {host.status.kind === "connected" ? (
          <div>
            <Row>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{host.status.name}</div>
                <div className="text-[12px] text-muted">
                  {pathText(host.status.path, host.status.rttMs)}
                  {host.encoder ? ` · ${host.encoder}` : ""}
                </div>
              </div>
              <Button kind="destructive" onClick={() => void api.hostDisconnect()}>
                Disconnect
              </Button>
            </Row>
            {host.streamError && <div className="px-3 pb-2 text-[12px] text-destructive">{host.streamError}</div>}
          </div>
        ) : (
          <Disclosure icon={QrCode} title="Pair a device">
            <div className="flex flex-col items-center gap-2.5 p-3.5">
              <div className="rounded-xl bg-white p-2.5">
                {host.qrSvg ? (
                  <div
                    className="size-[184px] [&>svg]:h-full [&>svg]:w-full"
                    dangerouslySetInnerHTML={{__html: host.qrSvg}}
                  />
                ) : (
                  <div className="size-[184px] animate-pulse rounded-lg bg-neutral-200" />
                )}
              </div>
              <span className="text-[12px] text-muted">Scan with Tetramote on your phone</span>
              <Button
                kind="secondary"
                onClick={() => {
                  setLinkError(null)
                  setCopied(false)
                  api.hostNewLink().catch((error: unknown) => setLinkError(String(error)))
                }}>
                <RefreshCw size={13} />
                New link
              </Button>
            </div>
          </Disclosure>
        )}
        <GuestLinks />
        <SharedDevices />
      </Group>
      {linkError && <div className="mt-1.5 px-1 text-[12px] text-destructive">{linkError}</div>}
    </section>
  )
}
