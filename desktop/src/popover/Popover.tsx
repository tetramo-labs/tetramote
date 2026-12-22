import {getCurrentWindow, LogicalSize} from "@tauri-apps/api/window"
import {useEffect, useLayoutEffect, useRef} from "react"

import {Footer} from "@/popover/Footer"
import {Mesh} from "@/popover/Mesh"
import {OtherComputers} from "@/popover/OtherComputers"
import {Pairing} from "@/popover/Pairing"
import {Permissions} from "@/popover/Permissions"
import {Settings} from "@/popover/Settings"
import {StatusHeader} from "@/popover/StatusHeader"
import {useAppStore} from "@/store"
import {scheduleUpdateChecks} from "@/updates"

const WIDTH = 360
const MAX_HEIGHT = 720

export function Popover() {
  const ref = useRef<HTMLDivElement>(null)
  const load = useAppStore((s) => s.load)

  useEffect(() => {
    void load()
    scheduleUpdateChecks(() => {
      const {host, client} = useAppStore.getState()
      return (
        Boolean(host?.links.length) ||
        host?.status.kind === "connected" ||
        (client !== null && client.status.kind !== "idle")
      )
    })
  }, [load])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    let lastHeight = 0
    const resize = () => {
      const height = Math.min(MAX_HEIGHT, Math.ceil(el.scrollHeight))
      if (height === lastHeight) return
      lastHeight = height
      void getCurrentWindow().setSize(new LogicalSize(WIDTH, height))
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    resize()
    return () => observer.disconnect()
  }, [])

  return (
    <div className="max-h-[720px] overflow-y-auto [overflow-anchor:none]">
      <div ref={ref} className="flex flex-col gap-3.5 p-4">
        <StatusHeader />
        <OtherComputers />
        <Mesh />
        <Pairing />
        <Permissions />
        <Settings />
        <Footer />
      </div>
    </div>
  )
}
