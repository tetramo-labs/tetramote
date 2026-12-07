import {getCurrentWindow, LogicalSize} from "@tauri-apps/api/window"
import {useCallback, useEffect, useLayoutEffect, useRef, useState} from "react"

import {Account, AccountRow} from "@/popover/Account"
import {Footer} from "@/popover/Footer"
import {OtherComputers, OtherComputersRow} from "@/popover/OtherComputers"
import {Pairing} from "@/popover/Pairing"
import {Permissions} from "@/popover/Permissions"
import {Settings} from "@/popover/Settings"
import {SharedDevices} from "@/popover/SharedDevices"
import {StatusHeader} from "@/popover/StatusHeader"
import {useAppStore} from "@/store"
import {scheduleUpdateChecks} from "@/updates"

const WIDTH = 360
const MAX_HEIGHT = 720

/** The menu bar popover. The window follows the content's height up to a cap, then scrolls. */
export function Popover() {
  const ref = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const controlRow = useRef<HTMLButtonElement>(null)
  const accountRow = useRef<HTMLButtonElement>(null)
  const returning = useRef<"control" | "account" | null>(null)
  const [page, setPage] = useState<"main" | "control" | "account">("main")
  const load = useAppStore((s) => s.load)

  useEffect(() => {
    void load()
    scheduleUpdateChecks(() => {
      const {host, client} = useAppStore.getState()
      return host?.status.kind === "connected" || (client !== null && client.status.kind !== "idle")
    })
  }, [load])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const resize = () => {
      const height = Math.min(MAX_HEIGHT, Math.ceil(el.scrollHeight))
      void getCurrentWindow().setSize(new LogicalSize(WIDTH, height))
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    resize()
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    scroller.current?.scrollTo(0, 0)
    const row = returning.current === "account" ? accountRow : controlRow
    if (page === "main" && returning.current) row.current?.focus()
    returning.current = null
  }, [page])

  const back = useCallback(() => {
    setPage((from) => {
      returning.current = from === "main" ? null : from
      return "main"
    })
  }, [])

  return (
    <div ref={scroller} className="max-h-[720px] overflow-y-auto">
      <div ref={ref} className="flex flex-col gap-3 p-4">
        {page === "control" ? (
          <OtherComputers onBack={back} />
        ) : page === "account" ? (
          <Account onBack={back} />
        ) : (
          <>
            <StatusHeader />
            <Pairing />
            <Permissions />
            <SharedDevices />
            <OtherComputersRow ref={controlRow} onOpen={() => setPage("control")} />
            <AccountRow ref={accountRow} onOpen={() => setPage("account")} />
            <Settings />
            <Footer />
          </>
        )}
      </div>
    </div>
  )
}
