import "@/styles.css"

import {convertFileSrc} from "@tauri-apps/api/core"
import {getCurrentWindow} from "@tauri-apps/api/window"
import {AppWindow, Monitor} from "lucide-react"
import {useEffect, useRef, useState} from "react"
import {createRoot} from "react-dom/client"

import {api, type GuestOptions, type GuestSource} from "@/ipc"
import {Share} from "@/share/Share"

function Preview({source}: {source: GuestSource}) {
  const ref = useRef<HTMLImageElement>(null)
  const [ready, setReady] = useState(false)
  const Icon = source.window ? AppWindow : Monitor
  useEffect(() => {
    const img = ref.current
    if (!img || source.portal) return
    let timer: number
    let visible = false
    const update = () => {
      clearTimeout(timer)
      if (!visible || document.hidden) return
      img.src = convertFileSrc(source.id, "thumbnail") + "?v=" + Date.now()
    }
    const complete = () => {
      setReady(img.naturalWidth > 0)
      timer = window.setTimeout(update, 4000)
    }
    img.onload = img.onerror = complete
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible) update()
    })
    observer.observe(img)
    document.addEventListener("visibilitychange", update)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
      img.onload = img.onerror = null
      document.removeEventListener("visibilitychange", update)
    }
  }, [source.id, source.portal])
  return (
    <>
      {!ready && <Icon size={28} className="absolute text-muted" />}
      {!source.portal && (
        <img ref={ref} alt="" className={`h-full w-full object-contain ${ready ? "" : "opacity-0"}`} />
      )}
    </>
  )
}

function Picker() {
  const [sources, setSources] = useState<GuestSource[]>([])
  const [accessibility, setAccessibility] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [created, setCreated] = useState<string>()
  const refresh = async () => {
    setLoading(true)
    setError("")
    try {
      const [list, host] = await Promise.all([api.guestSources(), api.hostState()])
      setSources(list)
      setAccessibility(host.accessibility)
    } catch (err) {
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  const create = async (options: GuestOptions) => {
    setBusy(true)
    setError("")
    const result = created ? Promise.resolve(created) : api.guestCreate(options)
    const written =
      typeof ClipboardItem !== "undefined" && navigator.clipboard?.write
        ? navigator.clipboard
            .write([new ClipboardItem({"text/plain": result.then((url) => new Blob([url], {type: "text/plain"}))})])
            .then(
              () => true,
              () => false,
            )
        : false
    try {
      const url = await result
      setCreated(url)
      if (!(await written)) await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch (e) {
      setError(
        await result.then(
          () => "The link is active. Try copying again or copy it from the tray.",
          () => String(e),
        ),
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <Share
      sources={sources}
      loading={loading}
      error={error}
      accessibility={accessibility}
      busy={busy}
      copied={copied}
      created={!!created}
      close={() => void getCurrentWindow().close()}
      refresh={refresh}
      create={create}
      preview={Preview}
    />
  )
}

createRoot(document.getElementById("root")!).render(<Picker />)
