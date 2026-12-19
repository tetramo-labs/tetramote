import {FLAG_SHIFT, type InputEvent} from "@tetramote/remote"

import {KEY, keyPress, type Modifier} from "@/services/keys"
import type {HardwareKeyboardMode} from "@/stores/settings"

interface FnLayer {
  code: number
  label: string
}

export type PhoneLayer = "ABC" | "123" | "#+="

export type KeyDef =
  | {kind: "layer"; id: PhoneLayer; width?: number}
  | {
      kind: "char"
      id: string
      code: number
      base: string
      shifted: string
      requiresShift?: boolean
      width?: number
      fn?: FnLayer
    }
  | {
      kind: "key"
      id: string
      code: number
      label: string
      symbol?: string
      width?: number
      fn?: FnLayer
      align?: "left" | "right"
    }
  | {
      kind: "modifier"
      id: string
      modifier: Modifier
      label: string
      symbol?: string
      width?: number
      align?: "left" | "right"
    }
  | {kind: "caps"; id: string; label: string; symbol: string; width?: number}
  | {kind: "phoneKeyboard"; id: string; width?: number}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface PlacedKey {
  key: KeyDef
  rect: Rect
}

export const F_KEYS = [0x7a, 0x78, 0x63, 0x76, 0x60, 0x61, 0x62, 0x64, 0x65, 0x6d, 0x67, 0x6f]

const char = (code: number, base: string, shifted: string, fnIndex?: number): KeyDef => ({
  kind: "char",
  id: base,
  code,
  base,
  shifted,
  ...(fnIndex !== undefined && {fn: {code: F_KEYS[fnIndex], label: `F${fnIndex + 1}`}}),
})

const letters = (codes: [string, number][]): KeyDef[] => codes.map(([c, code]) => char(code, c, c.toUpperCase()))

export const ARROW_UP: KeyDef = {kind: "key", id: "up", code: KEY.up, label: "▲", fn: {code: KEY.pageUp, label: "⇞"}}
export const ARROW_DOWN: KeyDef = {
  kind: "key",
  id: "down",
  code: KEY.down,
  label: "▼",
  fn: {code: KEY.pageDown, label: "⇟"},
}

export const ROWS: (KeyDef | "updown")[][] = [
  [
    char(0x32, "`", "~"),
    char(0x12, "1", "!", 0),
    char(0x13, "2", "@", 1),
    char(0x14, "3", "#", 2),
    char(0x15, "4", "$", 3),
    char(0x17, "5", "%", 4),
    char(0x16, "6", "^", 5),
    char(0x1a, "7", "&", 6),
    char(0x1c, "8", "*", 7),
    char(0x19, "9", "(", 8),
    char(0x1d, "0", ")", 9),
    char(0x1b, "-", "_", 10),
    char(0x18, "=", "+", 11),
    {
      kind: "key",
      id: "delete",
      code: KEY.delete,
      label: "delete",
      symbol: "⌫",
      width: 1.5,
      align: "right",
      fn: {code: KEY.forwardDelete, label: "⌦"},
    },
  ],
  [
    {kind: "key", id: "tab", code: KEY.tab, label: "tab", symbol: "⇥", width: 1.5, align: "left"},
    ...letters([
      ["q", 0x0c],
      ["w", 0x0d],
      ["e", 0x0e],
      ["r", 0x0f],
      ["t", 0x11],
      ["y", 0x10],
      ["u", 0x20],
      ["i", 0x22],
      ["o", 0x1f],
      ["p", 0x23],
    ]),
    char(0x21, "[", "{"),
    char(0x1e, "]", "}"),
    char(0x2a, "\\", "|"),
  ],
  [
    {kind: "caps", id: "caps", label: "caps lock", symbol: "⇪", width: 1.75},
    ...letters([
      ["a", 0x00],
      ["s", 0x01],
      ["d", 0x02],
      ["f", 0x03],
      ["g", 0x05],
      ["h", 0x04],
      ["j", 0x26],
      ["k", 0x28],
      ["l", 0x25],
    ]),
    char(0x29, ";", ":"),
    char(0x27, "'", '"'),
    {kind: "key", id: "return", code: KEY.return, label: "return", symbol: "⏎", width: 1.75, align: "right"},
  ],
  [
    {
      kind: "modifier",
      id: "shiftLeft",
      modifier: "shift",
      label: "⇧ shift",
      symbol: "⇧",
      width: 2.25,
      align: "left",
    },
    ...letters([
      ["z", 0x06],
      ["x", 0x07],
      ["c", 0x08],
      ["v", 0x09],
      ["b", 0x0b],
      ["n", 0x2d],
      ["m", 0x2e],
    ]),
    char(0x2b, ",", "<"),
    char(0x2f, ".", ">"),
    char(0x2c, "/", "?"),
    {
      kind: "modifier",
      id: "shiftRight",
      modifier: "shift",
      label: "shift ⇧",
      symbol: "⇧",
      width: 2.25,
      align: "right",
    },
  ],
  [
    {kind: "phoneKeyboard", id: "phoneKeyboard", width: 1.6},
    {kind: "modifier", id: "controlLeft", modifier: "control", label: "⌃"},
    {kind: "modifier", id: "optionLeft", modifier: "option", label: "⌥"},
    {kind: "modifier", id: "commandLeft", modifier: "command", label: "⌘", width: 1.25},
    {kind: "char", id: "space", code: KEY.space, base: " ", shifted: " ", width: 4.1},
    {kind: "modifier", id: "commandRight", modifier: "command", label: "⌘", width: 1.25},
    {kind: "modifier", id: "optionRight", modifier: "option", label: "⌥"},
    {kind: "key", id: "left", code: KEY.left, label: "◀", width: 1.1, fn: {code: KEY.home, label: "↖"}},
    "updown",
    {kind: "key", id: "right", code: KEY.right, label: "▶", width: 1.1, fn: {code: KEY.end, label: "↘"}},
  ],
]

export const ROW_UNITS = 14.5
const UPDOWN_UNITS = 1.1
export const GAP_RATIO = 0.11
export const KEY_HEIGHT_RATIO = 1.63

export function keyWidthFor(width: number): number {
  return Math.max(0, width / (ROW_UNITS + 15 * GAP_RATIO))
}

export interface KeyboardGeometry {
  keys: PlacedKey[]
  keyWidth: number
  gap: number
  height: number
}

export function placeKeys(width: number, maxHeight: number): KeyboardGeometry {
  const keyWidth = keyWidthFor(width)
  const gap = keyWidth * GAP_RATIO
  const inner = Math.max(0, width - 2 * gap)
  const fitted = (maxHeight - 2 * gap - (ROWS.length - 1) * gap) / ROWS.length
  const keyHeight = Math.max(0, Math.min(keyWidth * KEY_HEIGHT_RATIO, fitted))
  const keys = ROWS.flatMap((row, r) => {
    const unit = (inner - (row.length - 1) * gap) / ROW_UNITS
    const y = gap + r * (keyHeight + gap)
    let x = gap
    return row.flatMap((slot): PlacedKey[] => {
      const span = (slot === "updown" ? UPDOWN_UNITS : (slot.width ?? 1)) * unit
      const left = x
      x += span + gap
      if (slot !== "updown") return [{key: slot, rect: {x: left, y, width: span, height: keyHeight}}]
      const half = (keyHeight - gap / 2) / 2
      return [
        {key: ARROW_UP, rect: {x: left, y, width: span, height: half}},
        {key: ARROW_DOWN, rect: {x: left, y: y + keyHeight - half, width: span, height: half}},
      ]
    })
  })
  return {keys, keyWidth, gap, height: 2 * gap + ROWS.length * keyHeight + (ROWS.length - 1) * gap}
}

export function keyAt(keys: PlacedKey[], x: number, y: number): KeyDef | null {
  let best: PlacedKey | null = null
  let bestDistance = Infinity
  for (const placed of keys) {
    const {rect} = placed
    const dx = Math.max(rect.x - x, 0, x - (rect.x + rect.width))
    const dy = Math.max(rect.y - y, 0, y - (rect.y + rect.height))
    const distance = Math.hypot(dx, dy)
    if (distance < bestDistance) {
      best = placed
      bestDistance = distance
    }
  }
  return best && best.rect.width > 0 ? best.key : null
}

export interface KeyState {
  flags: number
  caps: boolean
  fn: boolean
  mode: HardwareKeyboardMode
}

export function isShifted(key: Extract<KeyDef, {kind: "char"}>, shift: boolean, caps: boolean): boolean {
  const letter = key.base !== key.shifted && key.base.toUpperCase() === key.shifted
  return shift !== (caps && letter)
}

export function keyEvents(key: KeyDef, {flags, caps, fn, mode}: KeyState): InputEvent[] {
  if (key.kind !== "key" && key.kind !== "char") return []
  if (fn && key.fn) return keyPress(key.fn.code, flags)
  if (key.kind === "key") return keyPress(key.code, flags)
  const shifted = isShifted(key, (flags & FLAG_SHIFT) !== 0, caps)
  const others = flags & ~FLAG_SHIFT
  if (mode === "translated" && others === 0) return [{kind: "text", text: shifted ? key.shifted : key.base}]
  return keyPress(key.code, others | (shifted || key.requiresShift ? FLAG_SHIFT : 0))
}
