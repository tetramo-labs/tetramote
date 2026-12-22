import {Monitor} from "lucide-react-native"

import {keyboardDockLayout, railCapacity, splitRailActions} from "@/services/railLayout"
import type {RailAction} from "@/stores/railToolbar"

const action = (key: string): RailAction => ({key, icon: Monitor, label: key, onPress: () => undefined})
const six = ["close", "mode", "keyboard", "displays", "clipboard", "audio"].map(action)

describe("keyboard dock", () => {
  it("spreads seven controls across a phone row, keeping Settings one gap from its neighbor", () => {
    expect(keyboardDockLayout(396, null, true, 7)).toEqual({
      appWidth: 380,
      diameter: 44,
      paddingLeft: 8,
      paddingRight: 8,
      gap: 12,
    })
    expect(keyboardDockLayout(375, null, true, 9).gap).toBe(8.5)
  })

  it("centers Settings on the rail with room for three scrolling buttons beside it", () => {
    const right = keyboardDockLayout(466, "right")
    expect(right).toMatchObject({appWidth: 219, paddingLeft: 8, paddingRight: 26, diameter: 44})
    expect(right.gap).toBeCloseTo(8.333, 3)
    expect(keyboardDockLayout(466, "left")).toMatchObject({paddingLeft: 26, paddingRight: 8, diameter: 44})
  })

  it("keeps equal margins on a phone without a rail", () => {
    expect(keyboardDockLayout(393, null)).toEqual({
      appWidth: 182.5,
      paddingLeft: 8,
      paddingRight: 8,
      diameter: 42,
      gap: expect.closeTo(4.833, 3),
    })
  })
})

describe("rail capacity", () => {
  it("fits every session control down the folded Duo's rail", () => {
    expect(railCapacity(678, 174, 0)).toBe(9)
    expect(splitRailActions(six, 9)).toEqual({shown: six, overflow: []})
  })

  it("moves what doesn't fit behind More when the folded Duo is held sideways", () => {
    expect(railCapacity(466, 174, 0)).toBe(5)
    const {shown, overflow} = splitRailActions(six, 5)
    expect(shown.map((a) => a.key)).toEqual(["close", "mode", "keyboard", "displays"])
    expect(overflow.map((a) => a.key)).toEqual(["clipboard", "audio"])
  })

  it("always keeps room for one button", () => {
    expect(railCapacity(100, 174, 0)).toBe(1)
    expect(splitRailActions(six, 1).shown).toEqual([])
  })
})
