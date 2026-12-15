import {FLAG_COMMAND, FLAG_SHIFT, type InputEvent} from "@tetramote/remote"
import {create} from "zustand"

import {ROWS} from "@/services/keyboardLayout"
import {KEY} from "@/services/keys"

const chars = ROWS.flat().filter((key) => key !== "updown" && key.kind === "char")
const clamp = (value: number, max = 1) => Math.max(0, Math.min(max, value))

export const initialPractice = {
  x: 0.5,
  y: 0.5,
  left: 0.11,
  top: 0.12,
  dragging: false,
  clicked: false,
  dragged: false,
  scrolled: false,
  right: false,
  text: "",
  scroll: 0,
  fitted: false,
}

type Practice = typeof initialPractice
export const usePractice = create<Practice>(() => initialPractice)

export function practiceInput(state: Practice, events: InputEvent[]): Practice {
  const s = {...state}
  for (const e of events) {
    switch (e.kind) {
      case "move":
      case "moveTo": {
        const x = clamp(e.kind === "move" ? s.x + e.dx / 800 : e.x)
        const y = clamp(e.kind === "move" ? s.y + e.dy / 500 : e.y)
        if (s.dragging && !s.fitted) {
          s.left = clamp(s.left + x - s.x, 0.22)
          s.top = clamp(s.top + y - s.y, 0.24)
          s.dragged ||= x !== s.x || y !== s.y
        }
        s.x = x
        s.y = y
        break
      }
      case "button":
        if (e.down) {
          s.clicked = true
          s.right = e.button === 1
        }
        s.dragging =
          e.down && e.button === 0 && s.x >= s.left && s.x <= s.left + 0.78 && s.y >= s.top && s.y <= s.top + 0.76
        break
      case "scroll":
        s.scrolled ||= e.dy !== 0
        s.scroll = clamp(s.scroll - e.dy, 160)
        break
      case "text":
        s.text += e.text
        break
      case "key": {
        if (!e.down || e.flags & FLAG_COMMAND) break
        const key = chars.find((c) => c.code === e.keyCode)
        if (key) s.text += e.flags & FLAG_SHIFT ? key.shifted : key.base
        if (e.keyCode === KEY.delete) s.text = [...s.text].slice(0, -1).join("")
        if (e.keyCode === KEY.return) s.text += "\n"
        break
      }
    }
  }
  s.text = s.text.slice(-500)
  return s
}
