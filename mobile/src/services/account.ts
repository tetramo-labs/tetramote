import {remote, type SyncComputer, type SyncRound} from "@tetramote/remote"
import * as SecureStore from "expo-secure-store"
import {AppState} from "react-native"

import {translate} from "@/i18n"
import {ensureStarted} from "@/services/remote"
import {useAccountStore} from "@/stores/account"
import {useHostsStore, type PairedMac} from "@/stores/hosts"

const KEY = "tetramote.accountKey"
const SETTLE_MS = 1500
const EVERY_MS = 2 * 60 * 1000

let applying = false
let timer: ReturnType<typeof setTimeout> | null = null
let running: Promise<void> | null = null
let again = false
let watching = false

/** The computers saved on this phone as list entries, dated by their last use so newer changes elsewhere win. */
export function seed(hosts: PairedMac[]): SyncComputer[] {
  return hosts
    .filter((h) => h.secret)
    .map((h) => ({
      id: h.id,
      name: h.name,
      secret: h.secret,
      ...(h.machine ? {machine: h.machine} : {}),
      updatedAt: Math.max(h.pairedAt, h.lastConnectedAt ?? 0),
    }))
}

/** What changed between two versions of the saved computers, as list entries stamped `now`. */
export function changesBetween(before: PairedMac[], after: PairedMac[], now: number): SyncComputer[] {
  const old = new Map(before.map((h) => [h.id, h]))
  const kept = new Set(after.map((h) => h.id))
  const changes: SyncComputer[] = []
  for (const h of after) {
    const was = old.get(h.id)
    if (h.secret && (!was || was.name !== h.name || was.secret !== h.secret || was.machine !== h.machine)) {
      changes.push({
        id: h.id,
        name: h.name,
        secret: h.secret,
        ...(h.machine ? {machine: h.machine} : {}),
        updatedAt: now,
      })
    }
  }
  for (const h of before) {
    if (!kept.has(h.id)) changes.push({id: h.id, name: "", updatedAt: now, removed: true})
  }
  return changes
}

/** Local changes replace their entries outright; the core merges with other devices when it syncs. */
export function withChanges(computers: SyncComputer[], changes: SyncComputer[]): SyncComputer[] {
  const changed = new Set(changes.map((c) => c.id))
  return [...computers.filter((c) => !changed.has(c.id)), ...changes]
}

function schedule(delay = SETTLE_MS) {
  if (!useAccountStore.getState().key) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void syncNow()
  }, delay)
}

function watch() {
  if (watching) return
  watching = true
  useHostsStore.subscribe((state, previous) => {
    const account = useAccountStore.getState()
    if (applying || !account.key || state.hosts === previous.hosts) return
    const changes = changesBetween(previous.hosts, state.hosts, Date.now())
    if (changes.length === 0) return
    account.setComputers(withChanges(account.computers, changes))
    schedule()
  })
  AppState.addEventListener("change", (state) => {
    if (state === "active") schedule(0)
  })
  setInterval(() => {
    if (AppState.currentState === "active") schedule(0)
  }, EVERY_MS)
}

/** Reads the saved key and syncs once; call at launch. */
export async function loadAccount(): Promise<void> {
  watch()
  const key = await SecureStore.getItemAsync(KEY)
  useAccountStore.getState().setKey(key)
  schedule(0)
}

/** Signs this phone in with a key or account link; false when the text is neither. */
export async function joinAccount(text: string): Promise<boolean> {
  const key = remote.normalizeAccountKey(text)
  if (!key) return false
  await SecureStore.setItemAsync(KEY, key, {keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY})
  const account = useAccountStore.getState()
  account.setComputers(seed(useHostsStore.getState().hosts))
  account.setKey(key)
  useAccountStore.setState({reached: [], lastSyncAt: null, error: null})
  schedule(0)
  return true
}

export async function createAccount(): Promise<void> {
  await joinAccount(remote.generateAccountKey())
}

/** Stops syncing on this phone. The saved computers stay. */
export async function leaveAccount(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY)
  const account = useAccountStore.getState()
  account.setKey(null)
  account.setComputers([])
  useAccountStore.setState({reached: [], lastSyncAt: null, error: null, syncing: false})
}

/** Runs one round now, or right after the one in progress. */
export function syncNow(): Promise<void> {
  if (running) {
    again = true
    return running
  }
  running = round().finally(() => {
    running = null
    if (again) {
      again = false
      void syncNow()
    }
  })
  return running
}

async function round() {
  const {key, computers} = useAccountStore.getState()
  if (!key) return
  useAccountStore.setState({syncing: true})
  try {
    await ensureStarted()
    const reply = JSON.parse(await remote.sync(JSON.stringify({accountKey: key, computers}))) as
      SyncRound | {error: string}
    if ("error" in reply) throw new Error(reply.error)
    if (useAccountStore.getState().key !== key) return
    const local = useAccountStore.getState().computers
    const changedMeanwhile = local.filter((c) => !computers.includes(c))
    useAccountStore.getState().setComputers(withChanges(reply.computers, changedMeanwhile))
    applying = true
    try {
      useHostsStore.getState().applySynced(reply.computers)
    } finally {
      applying = false
    }
    const names = new Map(reply.computers.map((c) => [c.id, c.name]))
    useAccountStore.getState().setSynced(reply.reached.map((id) => names.get(id) ?? translate("account:aComputer")))
    if (changedMeanwhile.length > 0) schedule()
  } catch (error) {
    useAccountStore.setState({syncing: false, error: error instanceof Error ? error.message : String(error)})
  }
}
