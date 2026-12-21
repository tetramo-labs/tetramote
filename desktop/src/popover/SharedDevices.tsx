import {ShieldCheck} from "lucide-react"

import {api} from "@/ipc"
import {useAppStore} from "@/store"
import {Button, Disclosure, Row} from "@/ui/Kit"

export function SharedDevices() {
  const trusted = useAppStore((s) => s.host?.trusted)
  if (!trusted) return null
  return (
    <Disclosure
      icon={ShieldCheck}
      title="Who has access"
      detail={trusted.length === 1 ? "1 device" : `${trusted.length} devices`}>
      {trusted.length === 0 && <Row className="text-muted">No paired devices yet</Row>}
      {trusted.map((d) => (
        <Row key={d.id}>
          <div className="min-w-0 flex-1 truncate" title={d.name}>
            {d.name}
          </div>
          <Button kind="secondary" onClick={() => void api.hostRemove(d.id)}>
            Remove
          </Button>
        </Row>
      ))}
    </Disclosure>
  )
}
