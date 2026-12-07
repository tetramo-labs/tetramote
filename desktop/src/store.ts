import {create} from "zustand"

import {
  api,
  onAccountState,
  onClientState,
  onHostState,
  type AccountState,
  type ClientState,
  type HostState,
  type SettingsView,
} from "@/ipc"

interface AppStore {
  host: HostState | null
  client: ClientState | null
  account: AccountState | null
  settings: SettingsView | null
  load: () => Promise<void>
}

/** The services' state, kept current by the backend's events. */
export const useAppStore = create<AppStore>()((set) => ({
  host: null,
  client: null,
  account: null,
  settings: null,
  load: async () => {
    await onHostState((host) => set({host}))
    await onClientState((client) => set({client}))
    await onAccountState((account) => set({account}))
    const [host, client, account, settings] = await Promise.all([
      api.hostState(),
      api.clientState(),
      api.accountState(),
      api.settings(),
    ])
    set({host, client, account, settings})
  },
}))
