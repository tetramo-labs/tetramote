import type {LucideIcon} from "lucide-react-native"
import {useEffect, useId, useState} from "react"
import {create} from "zustand"

export interface RailAction {
  key: string
  icon: LucideIcon
  label: string
  onPress: () => void
  active?: boolean
}

export interface RailEntry {
  key: string
  order: number
  actions: RailAction[]
  allInMenu?: boolean
}

interface RailToolbarState {
  entries: RailEntry[]
  set: (entry: RailEntry) => void
  remove: (key: string) => void
}

export const useRailToolbarStore = create<RailToolbarState>()((set) => ({
  entries: [],
  set: (entry) =>
    set((s) => ({
      entries: [...s.entries.filter((e) => e.key !== entry.key), entry].sort((a, b) => a.order - b.order),
    })),
  remove: (key) => set((s) => ({entries: s.entries.filter((e) => e.key !== key)})),
}))

let nextOrder = 0

export function useRailActions(actions: RailAction[] | null, allInMenu = false) {
  const key = useId()
  const [order] = useState(() => nextOrder++)
  const setEntry = useRailToolbarStore((s) => s.set)
  const remove = useRailToolbarStore((s) => s.remove)
  useEffect(() => {
    if (actions) setEntry({key, order, actions, allInMenu})
    else remove(key)
  })
  useEffect(() => () => remove(key), [key, remove])
}
