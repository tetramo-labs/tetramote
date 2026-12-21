import {FLAG_SHIFT} from "@tetramote/remote"
import {renderHook} from "@testing-library/react-native"

import {useArrowRepeat} from "@/components/session/useArrowRepeat"
import {useStickyModifiers} from "@/components/session/useHardwareKeyboard"
import {sendInput} from "@/services/remote"

jest.mock("@/services/remote", () => ({sendInput: jest.fn()}))

describe("held on-screen arrows", () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.mocked(sendInput).mockClear()
    useStickyModifiers.setState({modifiers: []})
  })
  afterEach(() => jest.useRealTimers())

  it.each([0x7b, 0x7c, 0x7d, 0x7e])("repeats arrow %i with its original modifiers until release", async (code) => {
    const {result} = await renderHook(useArrowRepeat)
    const handlers = result.current.pressableProps(code)
    expect(handlers?.delayLongPress).toBe(400)
    useStickyModifiers.getState().toggle("shift")
    handlers?.onLongPress()
    expect(useStickyModifiers.getState().modifiers).toEqual([])
    jest.advanceTimersByTime(79)
    expect(sendInput).toHaveBeenCalledTimes(2)
    jest.advanceTimersByTime(1)
    handlers?.onPressOut()
    jest.advanceTimersByTime(1000)
    expect(sendInput).toHaveBeenCalledTimes(3)
    for (const [events] of jest.mocked(sendInput).mock.calls) {
      expect(events).toEqual([
        {kind: "key", keyCode: code, flags: FLAG_SHIFT, down: true},
        {kind: "key", keyCode: code, flags: FLAG_SHIFT, down: false},
      ])
    }
  })

  it("leaves quick taps and slides to the trackpad without consuming a modifier", async () => {
    const {result} = await renderHook(useArrowRepeat)
    useStickyModifiers.getState().toggle("option")
    const held = jest.fn()
    result.current.armTrackpadHold(0x7b, held)
    jest.advanceTimersByTime(399)
    result.current.stop()
    jest.advanceTimersByTime(500)
    expect(held).not.toHaveBeenCalled()
    expect(sendInput).not.toHaveBeenCalled()
    expect(useStickyModifiers.getState().modifiers).toEqual(["option"])
  })

  it("claims a trackpad hold once and stops repeating on unmount", async () => {
    const {result, unmount} = await renderHook(useArrowRepeat)
    const held = jest.fn()
    result.current.armTrackpadHold(0x7e, held)
    jest.advanceTimersByTime(480)
    await unmount()
    jest.advanceTimersByTime(500)
    expect(held).toHaveBeenCalledTimes(1)
    expect(sendInput).toHaveBeenCalledTimes(3)
  })

  it("does not repeat Tab or Delete", async () => {
    const {result} = await renderHook(useArrowRepeat)
    expect(result.current.pressableProps(0x30)).toBeUndefined()
    result.current.armTrackpadHold(0x33, jest.fn())
    jest.advanceTimersByTime(1000)
    expect(sendInput).not.toHaveBeenCalled()
  })
})
