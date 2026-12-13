import {FLAG_COMMAND, FLAG_OPTION, FLAG_SHIFT} from "@tetramote/remote"

import {keyAt, keyEvents, placeKeys, ROWS, type KeyDef} from "@/services/keyboardLayout"

const board = placeKeys(1615, 2000)

const byId = (id: string): KeyDef => {
  const found = board.keys.find((k) => k.key.id === id)
  if (!found) throw new Error(`no key ${id}`)
  return found.key
}

const rectOf = (id: string) => board.keys.find((k) => k.key.id === id)?.rect

const near = (r: {x: number; y: number; width: number; height: number}) => ({
  x: expect.closeTo(r.x, 6),
  y: expect.closeTo(r.y, 6),
  width: expect.closeTo(r.width, 6),
  height: expect.closeTo(r.height, 6),
})

const press = (keyCode: number, flags = 0) => [
  {kind: "key", keyCode, down: true, flags},
  {kind: "key", keyCode, down: false, flags},
]

const translated = {flags: 0, caps: false, fn: false, mode: "translated" as const}
const raw = {...translated, mode: "raw" as const}

describe("keyboard rows", () => {
  it("are each 14.5 key widths wide, like a Mac's", () => {
    for (const row of ROWS) {
      const units = row.reduce((sum, slot) => sum + (slot === "updown" ? 1.1 : (slot.width ?? 1)), 0)
      expect(units).toBeCloseTo(14.5, 6)
    }
  })
})

describe("placeKeys", () => {
  it("makes a 1615 point board's letters 100 wide and 163 tall, with 11 point gaps and padding", () => {
    expect(board.keyWidth).toBeCloseTo(100, 6)
    expect(board.gap).toBeCloseTo(11, 6)
    expect(board.height).toBeCloseTo(881, 6)
    expect(rectOf("`")).toEqual(near({x: 11, y: 11, width: 100, height: 163}))
    expect(rectOf("1")?.x).toBeCloseTo(122, 6)
  })

  it("ends every row one gap from the board's right edge", () => {
    expect(rectOf("delete")).toEqual(near({x: 1454, y: 11, width: 150, height: 163}))
    const right = rectOf("right")!
    expect(right.x + right.width).toBeCloseTo(1604, 6)
  })

  it("widens the keys of a row with fewer gaps, as taco.click does", () => {
    expect(rectOf("shiftLeft")?.width).toBeCloseTo(228.4138, 3)
    expect(rectOf("space")?.x).toBeCloseTo(554.7172, 3)
    expect(rectOf("space")?.width).toBeCloseTo(422.4414, 3)
  })

  it("stacks up and down in one slot with half a gap between them", () => {
    expect(rectOf("up")?.y).toBeCloseTo(707, 6)
    expect(rectOf("up")?.height).toBeCloseTo(78.75, 6)
    expect(rectOf("down")?.y).toBeCloseTo(791.25, 6)
  })

  it("shortens the keys to fit a short board", () => {
    const short = placeKeys(1615, 500)
    expect(short.height).toBeCloseTo(500, 6)
    expect(short.keys[0].rect.height).toBeCloseTo(86.8, 6)
  })
})

describe("keyAt", () => {
  const keys = board.keys

  it("finds the key under a point", () => {
    expect(keyAt(keys, 61, 90)?.id).toBe("`")
    expect(keyAt(keys, 60, 200)?.id).toBe("tab")
    expect(keyAt(keys, 760, 790)?.id).toBe("space")
    expect(keyAt(keys, 1420, 730)?.id).toBe("up")
    expect(keyAt(keys, 1420, 850)?.id).toBe("down")
  })

  it("gives a touch in a gap to the nearer key", () => {
    expect(keyAt(keys, 114, 90)?.id).toBe("`")
    expect(keyAt(keys, 119, 90)?.id).toBe("1")
    expect(keyAt(keys, 1420, 787)?.id).toBe("up")
  })

  it("takes a point past the edge to the nearest key", () => {
    expect(keyAt(keys, -50, -50)?.id).toBe("`")
    expect(keyAt(keys, 5000, 5000)?.id).toBe("right")
  })

  it("finds nothing before the keyboard has a size", () => {
    expect(keyAt(placeKeys(0, 0).keys, 10, 10)).toBeNull()
  })
})

describe("keyEvents", () => {
  it("types characters as text when Translated", () => {
    expect(keyEvents(byId("a"), translated)).toEqual([{kind: "text", text: "a"}])
    expect(keyEvents(byId("2"), {...translated, flags: FLAG_SHIFT})).toEqual([{kind: "text", text: "@"}])
    expect(keyEvents(byId("space"), translated)).toEqual([{kind: "text", text: " "}])
  })

  it("shifts letters with caps lock, and shift undoes it, but caps lock leaves digits alone", () => {
    expect(keyEvents(byId("a"), {...translated, caps: true})).toEqual([{kind: "text", text: "A"}])
    expect(keyEvents(byId("a"), {...translated, caps: true, flags: FLAG_SHIFT})).toEqual([{kind: "text", text: "a"}])
    expect(keyEvents(byId("2"), {...translated, caps: true})).toEqual([{kind: "text", text: "2"}])
  })

  it("sends a shortcut by position when Translated with a modifier other than shift held", () => {
    expect(keyEvents(byId("c"), {...translated, flags: FLAG_COMMAND})).toEqual(press(0x08, FLAG_COMMAND))
    expect(keyEvents(byId("e"), {...translated, flags: FLAG_OPTION})).toEqual(press(0x0e, FLAG_OPTION))
  })

  it("sends every key by position when Raw", () => {
    expect(keyEvents(byId("a"), raw)).toEqual(press(0x00))
    expect(keyEvents(byId("a"), {...raw, caps: true})).toEqual(press(0x00, FLAG_SHIFT))
    expect(keyEvents(byId("/"), {...raw, flags: FLAG_SHIFT | FLAG_COMMAND})).toEqual(
      press(0x2c, FLAG_SHIFT | FLAG_COMMAND),
    )
  })

  it("sends named keys by position in either mode", () => {
    expect(keyEvents(byId("return"), translated)).toEqual(press(0x24))
    expect(keyEvents(byId("delete"), translated)).toEqual(press(0x33))
    expect(keyEvents(byId("left"), {...translated, flags: FLAG_COMMAND})).toEqual(press(0x7b, FLAG_COMMAND))
  })

  it("turns the number row into F1–F12, delete into forward delete and the arrows into paging keys under fn", () => {
    const fn = {...translated, fn: true}
    expect(keyEvents(byId("1"), fn)).toEqual(press(0x7a))
    expect(keyEvents(byId("5"), fn)).toEqual(press(0x60))
    expect(keyEvents(byId("="), fn)).toEqual(press(0x6f))
    expect(keyEvents(byId("delete"), fn)).toEqual(press(0x75))
    expect(keyEvents(byId("left"), fn)).toEqual(press(0x73))
    expect(keyEvents(byId("right"), fn)).toEqual(press(0x77))
    expect(keyEvents(byId("up"), fn)).toEqual(press(0x74))
    expect(keyEvents(byId("down"), fn)).toEqual(press(0x79))
    expect(keyEvents(byId("q"), fn)).toEqual([{kind: "text", text: "q"}])
  })

  it("sends nothing for modifiers, caps lock and the phone keyboard key", () => {
    expect(keyEvents(byId("commandLeft"), translated)).toEqual([])
    expect(keyEvents(byId("caps"), raw)).toEqual([])
    expect(keyEvents(byId("phoneKeyboard"), raw)).toEqual([])
  })
})
