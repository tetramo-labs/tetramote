import type {RailAction} from "@/stores/railToolbar"

export const RAIL_BUTTON = 44
export const RAIL_CENTER_FROM_EDGE = 48
export const RAIL_GAP = 12

export function keyboardDockLayout(
  width: number,
  rail: "left" | "right" | null,
  stacked = false,
  count = 4,
  hasApps = true,
) {
  const inset = 8
  const appWidth = stacked || !hasApps ? width - 2 * inset : (width - 2 * inset - 12) / 2
  const slots = Math.max(2, Math.min(count, Math.floor((appWidth + 4) / 44)))
  const diameter =
    rail || stacked ? RAIL_BUTTON : Math.min(RAIL_BUTTON, Math.max(40, Math.floor((appWidth + 4) / slots) - 4))
  const railInset = RAIL_CENTER_FROM_EDGE - diameter / 2
  const controlsWidth = rail ? appWidth + inset - railInset : appWidth
  const visible = Math.min(slots, Math.floor((controlsWidth + 4) / (diameter + 4)))
  const gap = Math.max(4, (controlsWidth - visible * diameter) / Math.max(1, visible - 1))
  return {
    appWidth,
    diameter,
    gap,
    paddingLeft: rail === "left" ? railInset : inset,
    paddingRight: rail === "right" ? railInset : inset,
  }
}

export function railCapacity(height: number, top: number, bottomInset: number): number {
  return Math.max(1, Math.floor((height - top - bottomInset) / (RAIL_BUTTON + RAIL_GAP)))
}

export function splitRailActions(
  actions: RailAction[],
  capacity: number,
): {shown: RailAction[]; overflow: RailAction[]} {
  if (actions.length <= capacity) return {shown: actions, overflow: []}
  const keep = Math.max(0, capacity - 1)
  return {shown: actions.slice(0, keep), overflow: actions.slice(keep)}
}
