import {
  ARROW_DOWN,
  ARROW_UP,
  ROWS,
  type KeyboardGeometry,
  type KeyDef,
  type PhoneLayer,
  type PlacedKey,
} from "@/services/keyboardLayout"

const keys = ROWS.flat().filter((key) => key !== "updown")

function named(id: string): KeyDef {
  const key = keys.find((k) => k.id === id)
  if (!key) throw new Error(`Missing keyboard key ${id}`)
  return key
}

function characters(text: string): KeyDef[] {
  return [...text].map((c) => {
    const key = keys.find((k) => k.kind === "char" && (k.base === c || k.shifted === c))
    if (!key || key.kind !== "char") throw new Error(`Missing keyboard character ${c}`)
    if (key.base === c) return key
    return {...key, id: c, base: c, requiresShift: true}
  })
}

export const phoneArrows = [named("left"), ARROW_UP, ARROW_DOWN, named("right")]
export const phoneModifiers = [named("tab"), named("controlLeft"), named("optionLeft"), named("commandLeft")]

const layer = (id: PhoneLayer): KeyDef => ({kind: "layer", id})
const bottom = (id: PhoneLayer) => [layer(id), named("space"), named("return")]
const punctuation = (id: PhoneLayer) => [layer(id), ...characters(".,?!'"), named("delete")]
const rows = {
  "ABC": [
    characters("qwertyuiop"),
    characters("asdfghjkl"),
    [named("shiftLeft"), ...characters("zxcvbnm"), named("delete")],
    bottom("123"),
  ],
  "123": [characters("1234567890"), characters('-/:;()$&@"'), punctuation("#+="), bottom("ABC")],
  "#+=": [characters("[]{}#%^*+="), characters("_\\|~<>`"), punctuation("123"), bottom("ABC")],
}

const columns = rows.ABC[0].length

// Six key rows share five gaps. The keyboard background adds half a gap below the space bar.
export function phoneKeyRows(height: number, spacing: number) {
  const gap = Math.min(spacing, Math.max(0, height / 24))
  const topRow = Math.max(32, (height - 5.5 * gap) / 6)
  return {gap, topRow, available: Math.max(0, height - 2 * topRow - 1.5 * gap)}
}

export function placePhoneKeys(
  width: number,
  maxHeight: number,
  page: PhoneLayer,
  rowGap = Math.min(10, maxHeight / 20),
): KeyboardGeometry {
  const pitch = width / columns
  const gap = Math.min(8, pitch * 0.15)
  const height = Math.max(0, maxHeight)
  const vertical = Math.max(0, Math.min(rowGap, height / 8))
  const h = (height - 4 * vertical) / 4
  const bottomEdge = 2.4
  const sideKey = 1.5
  const placed: PlacedKey[] = []
  rows[page].forEach((row, i) => {
    const spans =
      i === 3
        ? [bottomEdge, columns - 2 * bottomEdge, bottomEdge]
        : i === 2
          ? [sideKey, ...row.slice(1, -1).map(() => (columns - 2 * sideKey) / (row.length - 2)), sideKey]
          : row.map(() => 1)
    let x = i < 2 ? (columns - row.length) / 2 : 0
    row.forEach((key, j) => {
      placed.push({
        key,
        rect: {x: x * pitch + gap / 2, y: vertical / 2 + i * (h + vertical), width: spans[j] * pitch - gap, height: h},
      })
      x += spans[j]
    })
  })
  return {keys: placed, keyWidth: pitch - gap, gap, height}
}
