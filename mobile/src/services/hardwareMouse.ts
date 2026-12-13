import {SCROLL_NONE, type InputEvent} from "@tetramote/remote"

import {ClickCounter, SPEED} from "@/services/trackpad"
import type {TrackpadSpeed} from "@/stores/settings"

const POINTS_PER_NOTCH = 48
const TOUCH_AFTER_BUTTON_MS = 500

export class HardwareMouse {
  connected = false
  private clicks = new ClickCounter()
  private lastButton: number | null = null
  private held = new Map<number, number>()
  private at = {x: 0, y: 0}
  private changedAt = -Infinity

  move(dx: number, dy: number, speed: TrackpadSpeed): {dx: number; dy: number} {
    const step = {dx: dx * SPEED[speed], dy: dy * SPEED[speed]}
    this.at = {x: this.at.x + step.dx, y: this.at.y + step.dy}
    return step
  }

  button(button: number, down: boolean, time: number): InputEvent | null {
    this.changedAt = time
    const pressed = this.held.get(button)
    if (down === (pressed !== undefined)) return null
    if (pressed !== undefined) {
      this.held.delete(button)
      return {kind: "button", button, down, clicks: pressed}
    }
    if (button !== this.lastButton) this.clicks = new ClickCounter()
    this.lastButton = button
    const clicks = this.clicks.register(time, this.at.x, this.at.y)
    this.held.set(button, clicks)
    return {kind: "button", button, down, clicks}
  }

  release(): InputEvent[] {
    const ups = [...this.held].map(([button, clicks]): InputEvent => ({kind: "button", button, down: false, clicks}))
    this.held.clear()
    return ups
  }

  ownsTouch(pointer: boolean, time: number): boolean {
    return this.connected && (pointer || this.held.size > 0 || time - this.changedAt < TOUCH_AFTER_BUTTON_MS)
  }
}

export const hardwareMouse = new HardwareMouse()

export function mouseScroll(dx: number, dy: number): InputEvent {
  return {kind: "scroll", dx: -dx * POINTS_PER_NOTCH, dy: -dy * POINTS_PER_NOTCH, phase: SCROLL_NONE}
}
