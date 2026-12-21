import {relaunch} from "@tauri-apps/plugin-process"
import {check, type Update} from "@tauri-apps/plugin-updater"
import {afterEach, beforeEach, expect, it, vi} from "vitest"

import {scheduleUpdateChecks, useUpdates} from "@/updates"

vi.mock("@tauri-apps/plugin-process", () => ({relaunch: vi.fn()}))
vi.mock("@tauri-apps/plugin-updater", () => ({check: vi.fn()}))
vi.hoisted(() => vi.stubGlobal("localStorage", {getItem: () => null, setItem: vi.fn()}))

const update = {version: "1.2.3", download: vi.fn(), install: vi.fn(), close: vi.fn()}

beforeEach(() => {
  vi.useFakeTimers()
  useUpdates.setState(useUpdates.getInitialState())
  vi.mocked(check).mockResolvedValue(update as unknown as Update)
})

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

it("keeps the update available if a session starts during the check", async () => {
  let busy = false
  scheduleUpdateChecks(() => busy)
  vi.advanceTimersByTime(10_000)
  busy = true
  await vi.advanceTimersByTimeAsync(0)
  expect(useUpdates.getState().phase).toBe("available")
  expect(update.download).not.toHaveBeenCalled()
  expect(relaunch).not.toHaveBeenCalled()
})

it("defers automatic installation if a session starts during download", async () => {
  let busy = false
  update.download.mockImplementation(() => {
    busy = true
  })
  scheduleUpdateChecks(() => busy)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(useUpdates.getState().phase).toBe("available")
  expect(update.install).not.toHaveBeenCalled()
  expect(relaunch).not.toHaveBeenCalled()
  busy = false
  await useUpdates.getState().install()
  expect(update.download).toHaveBeenCalledOnce()
  expect(update.install).toHaveBeenCalledOnce()
  expect(relaunch).toHaveBeenCalledOnce()
})

it("leaves the app running if a session starts during installation", async () => {
  let busy = false
  update.install.mockImplementation(() => {
    busy = true
  })
  scheduleUpdateChecks(() => busy)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(useUpdates.getState().phase).toBe("installed")
  expect(relaunch).not.toHaveBeenCalled()
})

it("installs and relaunches when idle", async () => {
  scheduleUpdateChecks(() => false)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(update.install).toHaveBeenCalledOnce()
  expect(relaunch).toHaveBeenCalledOnce()
})
