import {relaunch} from "@tauri-apps/plugin-process"
import {check, type Update} from "@tauri-apps/plugin-updater"
import {create} from "zustand"

const AUTO_KEY = "tetramote.autoUpdate"
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000

type Phase = "idle" | "checking" | "upToDate" | "available" | "installing" | "installed" | "failed"

interface UpdateStore {
  auto: boolean
  phase: Phase
  pending: {update: Update; downloaded: boolean} | null
  error: string | null
  setAuto: (auto: boolean) => void
  check: (canAutoInstall?: () => boolean) => Promise<void>
  install: (canContinue?: () => boolean) => Promise<void>
}

export const useUpdates = create<UpdateStore>()((set, get) => ({
  auto: localStorage.getItem(AUTO_KEY) !== "false",
  phase: "idle",
  pending: null,
  error: null,
  setAuto: (auto) => {
    localStorage.setItem(AUTO_KEY, String(auto))
    set({auto})
  },
  check: async (canAutoInstall) => {
    const {phase, pending} = get()
    if (phase === "checking" || phase === "installing" || phase === "installed") return
    set({phase: "checking", pending: null, error: null})
    try {
      await pending?.update.close()
      const update = await check()
      if (!update) {
        set({phase: "upToDate"})
        return
      }
      set({phase: "available", pending: {update, downloaded: false}})
      if (canAutoInstall?.()) await get().install(canAutoInstall)
    } catch (error) {
      set({phase: "failed", error: `Checking for updates failed: ${String(error)}. Try again later.`})
    }
  },
  install: async (canContinue = () => true) => {
    const {phase, pending} = get()
    if (!pending || phase !== "available") return
    const {update, downloaded} = pending
    set({phase: "installing"})
    try {
      if (!downloaded) await update.download()
      if (!canContinue()) {
        set({phase: "available", pending: {update, downloaded: true}})
        return
      }
      await update.install()
      set({phase: "installed"})
      if (canContinue()) await relaunch()
    } catch (error) {
      set({
        phase: "failed",
        error: `Installing the update failed: ${String(error)}. Try again, or download it from GitHub.`,
      })
    }
  },
}))

export function scheduleUpdateChecks(isBusy: () => boolean) {
  const run = () => {
    if (!useUpdates.getState().auto) return
    void useUpdates.getState().check(() => useUpdates.getState().auto && !isBusy())
  }
  setTimeout(run, 10_000)
  setInterval(run, CHECK_EVERY_MS)
}
