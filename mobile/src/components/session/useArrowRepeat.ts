import {useEffect, useMemo} from "react"
import {AppState} from "react-native"

import {useStickyModifiers} from "@/components/session/useHardwareKeyboard"
import {isArrow, keyPress, REPEAT_AFTER_MS, REPEAT_EVERY_MS} from "@/services/keys"
import {sendInput} from "@/services/remote"

// Pressable recognizes long presses itself. The trackpad must first give a slide time to claim the touch.
export function useArrowRepeat() {
  const repeat = useMemo(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = () => {
      clearTimeout(timer)
      timer = undefined
    }
    const start = (code: number) => {
      stop()
      const events = keyPress(code, useStickyModifiers.getState().consume())
      const tick = () => {
        timer = setTimeout(tick, REPEAT_EVERY_MS)
        sendInput(events)
      }
      tick()
    }
    const arm = (code: number, onHold: () => void) => {
      stop()
      if (!isArrow(code)) return
      timer = setTimeout(() => {
        onHold()
        start(code)
      }, REPEAT_AFTER_MS)
    }
    const handlers = (code: number) =>
      isArrow(code) ? {delayLongPress: REPEAT_AFTER_MS, onLongPress: () => start(code), onPressOut: stop} : undefined
    return {arm, handlers, stop}
  }, [])

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") repeat.stop()
    })
    return () => {
      subscription.remove()
      repeat.stop()
    }
  }, [repeat])
  return repeat
}
