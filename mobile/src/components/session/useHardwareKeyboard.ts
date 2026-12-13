import {remote} from "@tetramote/remote"
import {useEffect, useRef} from "react"
import {create} from "zustand"

import {HardwareKeys} from "@/services/hardwareKeys"
import {flagsFor, type Modifier} from "@/services/keys"
import {sendInput} from "@/services/remote"
import {useSetting} from "@/stores/settings"

const REPEAT_AFTER_MS = 400
const REPEAT_EVERY_MS = 40

/** True once a connected hardware keyboard has sent a key: iOS can report a keyboard that isn't being used. */
export const useHardwareKeyboardStore = create<{connected: boolean}>()(() => ({connected: false}))

export const useStickyModifiers = create<{
  modifiers: Modifier[]
  toggle: (modifier: Modifier) => void
  consume: () => number
}>()((set, get) => ({
  modifiers: [],
  toggle: (modifier) =>
    set(({modifiers}) => ({
      modifiers: modifiers.includes(modifier) ? modifiers.filter((m) => m !== modifier) : [...modifiers, modifier],
    })),
  consume: () => {
    const {modifiers} = get()
    if (modifiers.length === 0) return 0
    set({modifiers: []})
    return flagsFor(modifiers)
  },
}))

/**
 * iOS's GameController keyboard reports only presses and releases, so held keys repeat here; Android repeats on its
 * own.
 */
export function useHardwareKeyboard() {
  const [mode] = useSetting("hardware_keyboard")
  const modeRef = useRef(mode)
  modeRef.current = mode

  useEffect(() => {
    const keys = new HardwareKeys()
    const pressedSticky = new Map<number, number>()
    let repeating: {usage: number | undefined; timer: ReturnType<typeof setTimeout>} | null = null
    const stopRepeat = () => {
      if (repeating) clearTimeout(repeating.timer)
      repeating = null
    }
    let attached = false
    const keySub = remote.addListener("onKey", (event) => {
      if (attached && !useHardwareKeyboardStore.getState().connected)
        useHardwareKeyboardStore.setState({connected: true})
      const id = event.usage ?? event.code
      const pressed = id === undefined ? undefined : pressedSticky.get(id)
      const armed = event.down ? flagsFor(useStickyModifiers.getState().modifiers) : 0
      const action = keys.handle(event, modeRef.current, pressed ?? armed)
      if (id !== undefined && !event.down) pressedSticky.delete(id)
      if (id !== undefined && pressed === undefined && "send" in action && action.repeat) {
        pressedSticky.set(id, useStickyModifiers.getState().consume())
      }
      if ("type" in action) {
        sendInput([{kind: "text", text: action.type}])
        return
      }
      if ("ignore" in action) return
      const repeatsHere = event.usage !== undefined
      if (repeatsHere && (!event.down || repeating?.usage === event.usage)) stopRepeat()
      sendInput(action.send)
      if (!repeatsHere || !action.repeat) return
      stopRepeat()
      const again = () => {
        sendInput(action.send)
        if (repeating) repeating.timer = setTimeout(again, REPEAT_EVERY_MS)
      }
      repeating = {usage: event.usage, timer: setTimeout(again, REPEAT_AFTER_MS)}
    })
    const boardSub = remote.addListener("onKeyboard", ({connected}) => {
      attached = connected
      if (!connected) {
        useHardwareKeyboardStore.setState({connected: false})
        stopRepeat()
        keys.release()
        pressedSticky.clear()
      }
    })
    remote.setHardwareKeyboard(true)
    return () => {
      remote.setHardwareKeyboard(false)
      stopRepeat()
      keySub.remove()
      boardSub.remove()
      useHardwareKeyboardStore.setState({connected: false})
      useStickyModifiers.setState({modifiers: []})
    }
  }, [])
}
