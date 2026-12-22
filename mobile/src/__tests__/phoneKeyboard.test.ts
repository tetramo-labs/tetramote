import {FLAG_COMMAND, FLAG_SHIFT} from "@tetramote/remote"

import {keyAt, keyEvents, type PhoneLayer} from "@/services/keyboardLayout"
import {phoneArrows, phoneKeyRows, phoneModifiers, placePhoneKeys} from "@/services/phoneKeyboard"

const board = placePhoneKeys(400, 240, "ABC")
const raw = {mode: "raw", caps: false, fn: false, flags: 0} as const

function key(layer: PhoneLayer, id: string) {
  const found = placePhoneKeys(400, 240, layer).keys.find((k) => k.key.id === id)
  if (!found) throw new Error(`No ${id} on ${layer}`)
  return found.key
}

it("centers the home row, keeps shift and delete outside the letters, and reserves a wide space bar", () => {
  expect(
    board.keys
      .slice(0, 10)
      .map((k) => k.key.id)
      .join(""),
  ).toBe("qwertyuiop")
  expect(board.keys[10]).toMatchObject({key: {id: "a"}, rect: {x: 23, y: 65, width: 34, height: 50}})
  expect(keyAt(board.keys, 20, 140)?.id).toBe("shiftLeft")
  expect(keyAt(board.keys, 80, 140)?.id).toBe("z")
  expect(keyAt(board.keys, 380, 140)?.id).toBe("delete")
  expect(keyAt(board.keys, 30, 200)).toMatchObject({kind: "layer", id: "123"})
  expect(keyAt(board.keys, 120, 200)?.id).toBe("space")
  expect(keyAt(board.keys, 295, 200)?.id).toBe("space")
  expect(keyAt(board.keys, 350, 200)?.id).toBe("return")
})

it.each([
  {height: 450, gap: 12, row: 64, available: 304, tops: [6, 82, 158, 234]},
  {height: 326.5, gap: 7, row: 48, available: 220, tops: [3.5, 58.5, 113.5, 168.5]},
])("shares the $height point panel across six evenly spaced rows", ({height, gap, row, available, tops}) => {
  expect(phoneKeyRows(height, gap)).toEqual({gap, topRow: row, available})
  const keys = placePhoneKeys(400, available, "ABC", gap).keys
  expect([...new Set(keys.map(({rect}) => rect.y))]).toEqual(tops)
  expect([...new Set(keys.map(({rect}) => rect.height))]).toEqual([row])
})

it.each(["ABC", "123", "#+="] as const)("keeps every %s key inside a short panel", (layer) => {
  const small = placePhoneKeys(360, 156, layer)
  expect(small.height).toBe(156)
  for (const {rect} of small.keys) {
    expect(rect.x).toBeGreaterThanOrEqual(0)
    expect(rect.height).toBeGreaterThan(30)
    expect(rect.x + rect.width).toBeLessThanOrEqual(360)
    expect(rect.y + rect.height).toBeLessThanOrEqual(156)
  }
})

it("keeps the space and enter positions across layers and switches layers without sending input", () => {
  expect(keyEvents(key("123", "#+="), raw)).toEqual([])
  expect(keyEvents(key("#+=", "ABC"), raw)).toEqual([])
  expect(keyAt(placePhoneKeys(400, 240, "123").keys, 310, 210)?.id).toBe("return")
  expect(keyAt(placePhoneKeys(400, 240, "#+=").keys, 110, 210)?.id).toBe("space")
})

it("sends shifted symbols as text or as the corresponding Mac key with Shift", () => {
  expect(keyEvents(key("123", "@"), {...raw, mode: "translated"})).toEqual([{kind: "text", text: "@"}])
  expect(keyEvents(key("123", "!"), raw)).toEqual([
    {kind: "key", keyCode: 0x12, flags: FLAG_SHIFT, down: true},
    {kind: "key", keyCode: 0x12, flags: FLAG_SHIFT, down: false},
  ])
  expect(keyEvents(key("#+=", "{"), {...raw, flags: FLAG_COMMAND})[0]).toEqual({
    kind: "key",
    keyCode: 0x21,
    flags: FLAG_COMMAND | FLAG_SHIFT,
    down: true,
  })
  expect(keyEvents(key("#+=", "\\"), raw)[0]).toEqual({kind: "key", keyCode: 0x2a, flags: 0, down: true})
})

it("keeps Mac shortcuts, arrows, and function navigation above the typing area", () => {
  expect(phoneModifiers.map((k) => k.id)).toEqual(["tab", "controlLeft", "optionLeft", "commandLeft"])
  expect(phoneArrows.map((k) => k.id)).toEqual(["left", "up", "down", "right"])
  expect(keyEvents(phoneArrows[0], {...raw, fn: true})[0]).toMatchObject({keyCode: 0x73})
  expect(keyEvents(phoneArrows[3], {...raw, flags: FLAG_COMMAND})[0]).toMatchObject({
    keyCode: 0x7c,
    flags: FLAG_COMMAND,
  })
})
