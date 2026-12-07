import {normalize_account_key, Session} from "@/core/tetra_web"
import {loadCore} from "@/remote"

const STORAGE_KEY = "tetramote.account"

/** One computer in an account's synced list, as `core/src/sync.rs` defines it. */
export interface SyncComputer {
  id: string
  name: string
  secret?: string
  updatedAt: number
  removed?: boolean
  machine?: string
}

export interface SavedAccount {
  key: string
  computers: SyncComputer[]
  lastSyncAt: number | null
  reached: string[]
  remember: boolean
}

interface Round {
  computers: SyncComputer[]
  reached: string[]
}

/** The account kept in this browser: in localStorage when remembered, otherwise only for this tab. */
export function loadAccount(): SavedAccount | null {
  for (const storage of [localStorage, sessionStorage]) {
    try {
      const raw = storage.getItem(STORAGE_KEY)
      if (raw) return JSON.parse(raw) as SavedAccount
    } catch {
      continue
    }
  }
  return null
}

export function saveAccount(account: SavedAccount) {
  const [keep, drop] = account.remember ? [localStorage, sessionStorage] : [sessionStorage, localStorage]
  drop.removeItem(STORAGE_KEY)
  keep.setItem(STORAGE_KEY, JSON.stringify(account))
}

export function clearAccount() {
  localStorage.removeItem(STORAGE_KEY)
  sessionStorage.removeItem(STORAGE_KEY)
}

export async function normalizeKey(text: string): Promise<string | null> {
  await loadCore()
  return normalize_account_key(text) ?? null
}

let session: Promise<Session> | null = null

/** Syncs through the account's computers, over a page endpoint kept only for syncing. */
export async function syncAccount(account: SavedAccount): Promise<SavedAccount> {
  await loadCore()
  session ??= Session.start(() => undefined).catch((error: unknown) => {
    session = null
    throw error
  })
  const reply = JSON.parse(
    (await (await session).sync(account.key, JSON.stringify(account.computers))) as string,
  ) as Round
  const names = new Map(reply.computers.map((c) => [c.id, c.name]))
  return {
    ...account,
    computers: reply.computers,
    lastSyncAt: Date.now(),
    reached: reply.reached.map((id) => names.get(id) ?? "a computer"),
  }
}

/** "just now", "5 min ago", "3 h ago", or a date once it's more than a day. */
export function ago(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`
  return new Date(at).toLocaleDateString()
}
