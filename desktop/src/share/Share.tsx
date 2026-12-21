import {
  AppWindow,
  ArrowLeft,
  Check,
  ChevronRight,
  Copy,
  Link2,
  Monitor,
  MousePointer2,
  RefreshCw,
  Search,
  UserCheck,
  Volume2,
} from "lucide-react"
import {useEffect, useRef, useState, type ComponentType} from "react"

import type {GuestOptions, GuestSource} from "@/ipc"
import {Button, Group, Row, Select, Toggle} from "@/ui/Kit"
import {FRAME_RATES, RESOLUTIONS} from "@/ui/Quality"

interface Props {
  sources: GuestSource[]
  loading: boolean
  accessibility: boolean
  error: string
  busy: boolean
  copied: boolean
  created: boolean
  refresh: () => void
  close: () => void
  create: (options: GuestOptions) => void
  preview: ComponentType<{source: GuestSource}>
}

function OptionsRow({
  icon: Icon,
  title,
  detail,
  checked,
  onChange,
  disabled,
}: {
  icon: typeof MousePointer2
  title: string
  detail: string
  checked: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
}) {
  return (
    <Row>
      <Icon size={17} className="shrink-0 text-muted" />
      <div className="flex-1">
        <div className="font-medium">{title}</div>
        <div className="text-xs text-muted">{detail}</div>
      </div>
      <Toggle label={title} checked={checked} onChange={onChange} disabled={disabled} />
    </Row>
  )
}

export function Share({
  sources,
  loading,
  accessibility,
  error,
  busy,
  copied,
  created,
  refresh,
  close,
  create,
  preview: Preview,
}: Props) {
  const [windows, setWindows] = useState(true)
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState("")
  const [settings, setSettings] = useState(false)
  const [minutes, setMinutes] = useState("60")
  const [control, setControl] = useState(false)
  const [approval, setApproval] = useState(false)
  const [audio, setAudio] = useState(false)
  const [resolution, setResolution] = useState(1920)
  const [fps, setFps] = useState(30)
  const [bitrateMbps, setBitrate] = useState(4)
  const grid = useRef<HTMLDivElement>(null)
  const filtered = sources.filter(
    (s) => s.window === windows && s.name.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const source = filtered.find((s) => s.id === selected)
  const configure = settings && !!source
  const canControl = !!source?.controllable && accessibility
  const select = (id: string) => {
    if (id !== selected) {
      setControl(false)
      setAudio(false)
      setSelected(id)
    }
  }
  const back = () => {
    if (busy) return
    if (configure && !created) setSettings(false)
    else close()
  }
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") back()
    }
    window.addEventListener("keydown", escape)
    return () => window.removeEventListener("keydown", escape)
  })
  const next = () => {
    if (!source || loading || busy) return
    if (!configure) {
      setFps(Math.min(fps, source.maxFps))
      setSettings(true)
      return
    }
    create({
      source: source.id,
      minutes: minutes ? Number(minutes) : null,
      control: canControl && control,
      approval,
      audio,
      quality: {resolution, fps: Math.min(fps, source.maxFps), bitrateMbps},
    })
  }
  return (
    <main className="flex h-full flex-col text-[13px] text-foreground">
      <header className="flex items-center justify-between px-6 pt-5 pb-4">
        <h1 className="text-xl font-semibold tracking-tight">
          {configure ? "Share settings" : "Choose what to share"}
        </h1>
        <span className="flex items-center gap-1.5 text-xs text-muted">
          <Link2 size={15} />
          Guest link
        </span>
      </header>
      {!configure ? (
        <>
          <div className="flex items-center gap-3 px-6 pb-4">
            <div className="flex shrink-0 rounded-xl bg-surface p-1" aria-label="Source type">
              {[true, false].map((tab) => {
                const Icon = tab ? AppWindow : Monitor
                return (
                  <button
                    key={String(tab)}
                    aria-pressed={tab === windows}
                    onClick={() => {
                      if (tab === windows) return
                      setWindows(tab)
                      select("")
                      setQuery("")
                      if (grid.current) grid.current.scrollTop = 0
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${tab === windows ? "bg-background shadow-sm" : "text-muted hover:text-foreground"}`}>
                    <Icon size={16} />
                    {tab ? "Windows" : "Screens"}
                  </button>
                )
              })}
            </div>
            <label className="ml-auto flex min-w-0 items-center gap-2 rounded-xl border border-border px-3 py-2 text-muted focus-within:border-brand-secondary">
              <Search size={15} className="shrink-0" />
              <input
                type="search"
                aria-label="Search sources"
                placeholder={windows ? "Search windows" : "Search screens"}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  select("")
                  if (grid.current) grid.current.scrollTop = 0
                }}
                className="w-full min-w-0 text-foreground outline-none placeholder:text-muted"
              />
            </label>
            <button
              aria-label="Refresh sources"
              title="Refresh sources"
              disabled={loading}
              onClick={refresh}
              className="rounded-lg p-2 text-muted hover:bg-surface hover:text-foreground">
              <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
            </button>
          </div>
          <div ref={grid} className="min-h-0 flex-1 overflow-y-auto px-6 pt-1 pb-4">
            {filtered.length ? (
              <div className="grid grid-cols-2 gap-x-4 gap-y-5 min-[560px]:grid-cols-3">
                {filtered.map((item) => {
                  const active = item.id === selected
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={item.name}
                      aria-pressed={active}
                      onClick={() => select(item.id)}
                      onDoubleClick={() => {
                        select(item.id)
                        setFps(Math.min(fps, item.maxFps))
                        setSettings(true)
                      }}
                      className="group min-w-0 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-secondary">
                      <div
                        className={`relative flex aspect-video items-center justify-center overflow-hidden rounded-xl bg-surface ${active ? "ring-2 ring-primary ring-offset-2 ring-offset-background dark:ring-brand-secondary" : "ring-1 ring-border/70 group-hover:ring-muted"}`}>
                        <Preview source={item} />
                        {active && (
                          <span className="absolute top-2 right-2 grid size-5 place-items-center rounded-full bg-primary text-white shadow dark:bg-brand-secondary dark:text-black">
                            <Check size={14} strokeWidth={3} />
                          </span>
                        )}
                      </div>
                      <div
                        className={`mt-2.5 truncate px-0.5 font-medium ${active ? "text-primary dark:text-brand-secondary" : ""}`}>
                        {item.name}
                      </div>
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-muted">
                {windows ? <AppWindow size={34} /> : <Monitor size={34} />}
                {loading
                  ? "Finding sources…"
                  : query
                    ? "No matches. Try another search."
                    : windows
                      ? "Open a window and refresh, or choose Screens."
                      : "Connect a screen and refresh."}
              </div>
            )}
          </div>
        </>
      ) : (
        <fieldset
          disabled={busy || created}
          className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto px-6 pb-4 [overflow-anchor:none]">
          <div className="flex items-center gap-3.5">
            <div className="flex aspect-video w-28 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface ring-1 ring-border">
              <Preview source={source} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-muted">{source.window ? "Window" : "Screen"}</p>
              <p className="truncate text-sm font-medium" title={source.name}>
                {source.name}
              </p>
            </div>
            <Button kind="secondary" disabled={busy || created} onClick={back}>
              Change
            </Button>
          </div>
          <section>
            <h2 className="mb-2 font-medium">Stream quality</h2>
            <div className="grid grid-cols-3 gap-3 [&_select]:w-full">
              <label className="grid gap-1.5 text-xs text-muted">
                Resolution
                <Select value={resolution} onChange={(e) => setResolution(Number(e.target.value))}>
                  {RESOLUTIONS.filter((r) => r.value !== "auto").map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </Select>
              </label>
              <label className="grid gap-1.5 text-xs text-muted">
                Frame rate
                <Select value={Math.min(fps, source.maxFps)} onChange={(e) => setFps(Number(e.target.value))}>
                  {FRAME_RATES.filter((rate) => rate <= source.maxFps).map((rate) => (
                    <option key={rate} value={rate}>
                      {rate} FPS
                    </option>
                  ))}
                </Select>
              </label>
              <label className="grid gap-1.5 text-xs text-muted">
                Bitrate
                <Select value={bitrateMbps} onChange={(e) => setBitrate(Number(e.target.value))}>
                  {[1, 2, 4, 6, 8, 12, 16, 20, 25].map((rate) => (
                    <option key={rate} value={rate}>
                      {rate} Mbps
                    </option>
                  ))}
                </Select>
              </label>
            </div>
          </section>
          <Group>
            <OptionsRow
              icon={Volume2}
              title="Share sound"
              checked={audio}
              onChange={setAudio}
              detail={
                source.appAudio
                  ? "Guests may hear other windows of this app."
                  : "Guests can hear all computer audio, including other apps."
              }
            />
            <OptionsRow
              icon={MousePointer2}
              title="Allow control"
              checked={canControl && control}
              disabled={!canControl}
              onChange={setControl}
              detail={
                !source.controllable
                  ? "Choose a listed X11 window for control."
                  : !accessibility
                    ? "Allow Accessibility to enable control."
                    : source.window
                      ? "Input stays in this window. Some controls may be unavailable."
                      : "Guests can control this computer across all apps and screens."
              }
            />
            <OptionsRow
              icon={UserCheck}
              title="Require approval"
              checked={approval}
              onChange={setApproval}
              detail={
                approval
                  ? "Approve each guest in the tray before they join."
                  : "Anyone with the link can join immediately."
              }
            />
            <Row>
              <div className="flex-1">
                <div className="font-medium">Expires</div>
                <div className="text-xs text-muted">All links end when Tetramote quits.</div>
              </div>
              <Select aria-label="Expires" value={minutes} onChange={(e) => setMinutes(e.target.value)}>
                <option value="15">15 minutes</option>
                <option value="60">1 hour</option>
                <option value="240">4 hours</option>
                <option value="1440">1 day</option>
                <option value="">No expiration</option>
              </Select>
            </Row>
          </Group>
        </fieldset>
      )}
      {error && (
        <p role="alert" className="px-6 pb-2 text-xs text-destructive">
          {error}
        </p>
      )}
      <footer className="flex items-center justify-between gap-2 border-t border-border px-6 py-4">
        <Button kind="secondary" disabled={busy} onClick={back} className="!px-4 !py-2">
          {configure && !created && <ArrowLeft size={14} />}
          {created ? "Done" : configure ? "Back" : "Cancel"}
        </Button>
        <Button kind="primary" className="!px-5 !py-2" disabled={loading || !source || busy || copied} onClick={next}>
          {copied ? (
            <>
              <Check size={15} />
              Link copied
            </>
          ) : busy ? (
            "Creating…"
          ) : created ? (
            "Copy link"
          ) : configure ? (
            <>
              <Copy size={15} />
              Create and copy link
            </>
          ) : (
            <>
              Next
              <ChevronRight size={15} />
            </>
          )}
        </Button>
      </footer>
    </main>
  )
}
