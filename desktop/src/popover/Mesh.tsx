import {Monitor, Network} from "lucide-react"
import {useCallback, useEffect, useState} from "react"

import {api, type MeshStatus} from "@/ipc"
import {Button, Disclosure, Group, GroupTitle, Row} from "@/ui/Kit"

export function Mesh() {
  const [status, setStatus] = useState<MeshStatus>({devices: [], error: null})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const refresh = useCallback(async () => {
    try {
      setStatus(await api.meshStatus())
    } catch (e) {
      setStatus({devices: [], error: String(e)})
    }
  }, [])
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) void refresh()
    }
    tick()
    const timer = window.setInterval(tick, 5000)
    document.addEventListener("visibilitychange", tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", tick)
    }
  }, [refresh])

  const perform = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      await refresh()
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }
  if (!status.devices.length && !status.error) return null
  const allowed = status.devices.filter((d) => d.allowed)
  return (
    <section>
      <GroupTitle>Tetra Mesh</GroupTitle>
      <Group>
        {status.devices
          .filter((d) => d.available)
          .map((d) => (
            <Row key={d.id}>
              <Monitor size={16} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{d.name}</span>
              <span className="text-[11px] text-muted">
                {d.path === "relay" ? "Relay" : d.path === "direct" ? "Direct" : "Online"}
              </span>
              <Button disabled={busy} kind="secondary" onClick={() => void perform(() => api.meshConnect(d.id))}>
                Connect
              </Button>
            </Row>
          ))}
        {status.devices.length > 0 && (
          <Disclosure
            icon={Network}
            title="Allow remote control"
            detail={allowed.length === 0 ? "Off" : allowed.length + " allowed"}>
            <p className="px-3 py-2 text-[12px] text-muted">
              Allowed computers can see your screen, control this computer and transfer files without a pairing link.
            </p>
            {status.devices.map((d) => (
              <Row key={d.id}>
                <div className="min-w-0 flex-1">
                  <div className="truncate">{d.name}</div>
                  <div className="text-[11px] text-muted" title={d.id}>
                    {d.id.slice(0, 10)} · {d.path}
                  </div>
                </div>
                <Button
                  disabled={busy}
                  kind="secondary"
                  className={d.allowed ? "!text-destructive" : ""}
                  onClick={() => void perform(() => api.meshAllow(d.id, !d.allowed))}>
                  {d.allowed ? "Revoke" : "Allow"}
                </Button>
              </Row>
            ))}
          </Disclosure>
        )}
      </Group>
      {(status.error || error) && (
        <div role="alert" className="mt-1.5 px-1 text-[12px] text-destructive">
          {error || status.error}
        </div>
      )}
    </section>
  )
}
