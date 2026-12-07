import type {SyncComputer} from "@tetramote/remote"
import {create} from "zustand"

import {load, save} from "@/utils/storage"

const COMPUTERS = "account.computers"
const LAST_SYNC = "account.lastSyncAt"

export interface AccountState {
  key: string | null
  computers: SyncComputer[]
  syncing: boolean
  lastSyncAt: number | null
  reached: string[]
  error: string | null
  setKey: (key: string | null) => void
  setComputers: (computers: SyncComputer[]) => void
  setSynced: (reached: string[]) => void
}

/** The account this phone syncs with. The key itself lives in the keychain; `services/account` loads it. */
export const useAccountStore = create<AccountState>()((set) => ({
  key: null,
  computers: load<SyncComputer[]>(COMPUTERS).value_or([]),
  syncing: false,
  lastSyncAt: load<number | null>(LAST_SYNC).value_or(null),
  reached: [],
  error: null,
  setKey: (key) => set({key}),
  setComputers: (computers) => {
    save(COMPUTERS, computers)
    set({computers})
  },
  setSynced: (reached) => {
    const lastSyncAt = Date.now()
    save(LAST_SYNC, lastSyncAt)
    set({syncing: false, reached, lastSyncAt, error: null})
  },
}))
