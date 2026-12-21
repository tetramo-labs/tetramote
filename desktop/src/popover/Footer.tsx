import {api} from "@/ipc"
import {useAppStore} from "@/store"
import {Button} from "@/ui/Kit"
import {useUpdates} from "@/updates"

export function Footer() {
  const version = useAppStore((s) => s.settings?.version)
  const updates = useUpdates()

  const updateText =
    updates.phase === "checking"
      ? "Checking…"
      : updates.phase === "upToDate"
        ? "Up to date"
        : updates.phase === "available"
          ? `Version ${updates.pending?.update.version} is ready`
          : updates.phase === "installing"
            ? "Installing…"
            : updates.phase === "installed"
              ? "Updated. Reopen Tetramote to finish."
              : null

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 px-1 text-[11px] text-muted">
          <div>Version {version}</div>
          {updateText && <div>{updateText}</div>}
        </div>
        {updates.phase === "available" ? (
          <Button onClick={() => void updates.install()}>Install</Button>
        ) : updates.phase === "installed" || updates.phase === "installing" ? null : (
          <Button kind="secondary" disabled={updates.phase === "checking"} onClick={() => void updates.check()}>
            Check for updates
          </Button>
        )}
        <Button kind="destructive" onClick={() => void api.quit()}>
          Quit
        </Button>
      </div>
      {updates.error && <div className="px-1 text-[11px] text-destructive">{updates.error}</div>}
    </div>
  )
}
