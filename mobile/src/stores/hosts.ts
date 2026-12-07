import type {SyncComputer} from "@tetramote/remote"
import {create} from "zustand"

import type {PairingCode} from "@/services/pairingUrl"
import {load, save} from "@/utils/storage"

export interface PairedMac {
  id: string
  name: string
  ticket: string
  secret?: string
  machine?: string
  pairedAt: number
  lastConnectedAt: number | null
}

const STORAGE_KEY = "hosts"

interface HostsState {
  hosts: PairedMac[]
  upsert: (host: Omit<PairedMac, "pairedAt" | "lastConnectedAt">) => void
  markConnected: (id: string, name: string) => void
  forget: (id: string) => void
  importCodes: (codes: PairingCode[]) => void
  forgetAll: () => void
  applySynced: (computers: SyncComputer[]) => void
}

function persist(hosts: PairedMac[]) {
  save(STORAGE_KEY, hosts)
  return {hosts}
}

export const useHostsStore = create<HostsState>()((set, get) => ({
  hosts: load<PairedMac[]>(STORAGE_KEY).value_or([]),
  upsert: (host) => {
    const existing = get().hosts.find((h) => h.id === host.id)
    const merged: PairedMac = existing ? {...existing, ...host} : {...host, pairedAt: Date.now(), lastConnectedAt: null}
    const others = get().hosts.filter((h) => h.id !== host.id && !(merged.machine && h.machine === merged.machine))
    set(persist([merged, ...others]))
  },
  markConnected: (id, name) => {
    set(persist(get().hosts.map((h) => (h.id === id ? {...h, name, lastConnectedAt: Date.now()} : h))))
  },
  forget: (id) => set(persist(get().hosts.filter((h) => h.id !== id))),
  importCodes: (codes) => {
    for (const code of codes) {
      get().upsert({
        id: code.endpointId,
        name: code.name,
        ticket: "",
        secret: code.secret,
        ...(code.machine ? {machine: code.machine} : {}),
      })
    }
  },
  forgetAll: () => set(persist([])),
  applySynced: (computers) => {
    let hosts = get().hosts
    for (const c of computers) {
      if (c.removed || !c.secret) {
        hosts = hosts.filter((h) => h.id !== c.id)
        continue
      }
      const existing = hosts.find((h) => h.id === c.id)
      const machine = c.machine ? {machine: c.machine} : {}
      hosts = existing
        ? hosts.map((h) => (h.id === c.id ? {...h, name: c.name, secret: c.secret, ...machine} : h))
        : [
            ...hosts,
            {
              id: c.id,
              name: c.name,
              ticket: "",
              secret: c.secret,
              ...machine,
              pairedAt: Date.now(),
              lastConnectedAt: null,
            },
          ]
    }
    set(persist(hosts))
  },
}))
