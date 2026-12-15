import type {TrackpadSpeed} from "@/stores/settings"

export const SPEED: Record<TrackpadSpeed, number> = {slow: 0.6, normal: 1, fast: 1.6}
const DOUBLE_CLICK_MS = 350
const DOUBLE_CLICK_SLOP = 24
export const FOLLOW_MARGIN = 32

interface Size {
  width: number
  height: number
}

export function pointerGain(viewWidth: number, pointWidth: number, zoom: number, speed: TrackpadSpeed): number {
  if (viewWidth <= 0 || pointWidth <= 0) return SPEED[speed]
  return (pointWidth / viewWidth / Math.max(zoom, 1)) * SPEED[speed]
}

export function acceleration(velocity: number): number {
  return 1 + Math.min(Math.abs(velocity) / 2000, 1.5)
}

export function clampOffset(offset: number, content: number, container: number, zoom: number): number {
  "worklet"
  const max = Math.max(0, (content * zoom - container) / 2)
  return Math.min(max, Math.max(-max, offset))
}

export function followOffset(
  pointer: {x: number; y: number},
  frame: Size,
  container: Size,
  zoom: number,
  offset: {x: number; y: number},
  margin: number,
): {x: number; y: number} {
  "worklet"
  if (zoom <= 1) return offset
  const axis = (p: number, content: number, box: number, current: number) => {
    const at = current + (p - 0.5) * content * zoom
    const edge = box / 2 - Math.min(margin, box / 2)
    const shift = at > edge ? edge - at : at < -edge ? -edge - at : 0
    return clampOffset(current + shift, content, box, zoom)
  }
  return {
    x: axis(pointer.x, frame.width, container.width, offset.x),
    y: axis(pointer.y, frame.height, container.height, offset.y),
  }
}

export function nudgePointer(
  pointer: {x: number; y: number},
  dx: number,
  dy: number,
  pointWidth: number,
  frame: Size,
): {x: number; y: number} | null {
  if (pointWidth <= 0 || frame.width <= 0) return null
  const pointHeight = (pointWidth * frame.height) / frame.width
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  return {x: clamp(pointer.x + dx / pointWidth), y: clamp(pointer.y + dy / pointHeight)}
}

export function normalize(x: number, y: number, width: number, height: number): {x: number; y: number} {
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  if (width <= 0 || height <= 0) return {x: 0.5, y: 0.5}
  return {x: clamp(x / width), y: clamp(y / height)}
}

export class ClickCounter {
  private last: {time: number; x: number; y: number; count: number} | null = null

  register(time: number, x: number, y: number): number {
    const prev = this.last
    const near = prev && Math.hypot(prev.x - x, prev.y - y) <= DOUBLE_CLICK_SLOP
    const count = prev && near && time - prev.time <= DOUBLE_CLICK_MS ? Math.min(prev.count + 1, 3) : 1
    this.last = {time, x, y, count}
    return count
  }
}

export const HOLD_DRAG_MS = 800
export const DIRECT_RIGHT_CLICK_MS = 350

export function momentumSteps(vx: number, vy: number, decay = 0.92, minStep = 0.5): {dx: number; dy: number}[] {
  const steps: {dx: number; dy: number}[] = []
  let dx = (vx / 1000) * 16
  let dy = (vy / 1000) * 16
  while (Math.abs(dx) >= minStep || Math.abs(dy) >= minStep) {
    steps.push({dx, dy})
    dx *= decay
    dy *= decay
    if (steps.length > 120) break
  }
  return steps
}

export function windowZoom(frame: Size, rect: [number, number, number, number] | null) {
  const [x, y, w, h] = rect ?? [0, 0, 1, 1]
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return {zoom: 1, x: 0, y: 0}
  const zoom = Math.max(1, Math.min(4, 1 / w, 1 / h))
  return {
    zoom,
    x: clampOffset((0.5 - x - w / 2) * frame.width * zoom, frame.width, frame.width, zoom),
    y: clampOffset((0.5 - y - h / 2) * frame.height * zoom, frame.height, frame.height, zoom),
  }
}
