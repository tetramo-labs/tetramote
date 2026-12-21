import icon from "/src-tauri/icons/64x64.png"

import {useAppStore} from "@/store"
import {Dot} from "@/ui/Kit"

export function StatusHeader() {
  const host = useAppStore((s) => s.host)
  const name = useAppStore((s) => s.settings?.computerName)
  const status = host?.status
  const guests = host?.links.flatMap((l) => l.guests) ?? []
  const count = guests.filter((g) => !g.pending).length
  const pending = guests.length - count
  const tone = status?.kind === "failed" ? "destructive" : !status || status.kind === "starting" ? "muted" : "success"
  const text =
    status?.kind === "connected"
      ? `${status.name} is controlling this computer`
      : status?.kind === "waiting"
        ? count
          ? `Sharing with ${count} ${count === 1 ? "guest" : "guests"}`
          : `${name || "This computer"} is ready to share`
        : status?.kind === "failed"
          ? status.message
          : "Starting…"
  return (
    <div className="flex items-center gap-2.5">
      <img src={icon} alt="" className="size-8 rounded-lg" />
      <div className="min-w-0">
        <div className="text-[16px] font-semibold">Tetramote</div>
        <div className="flex items-center gap-1.5 text-[12px] text-muted">
          <Dot tone={tone} />
          <span className="min-w-0 break-words">
            {text}
            {pending > 0 && ` · ${pending} waiting for approval`}
          </span>
        </div>
      </div>
    </div>
  )
}
