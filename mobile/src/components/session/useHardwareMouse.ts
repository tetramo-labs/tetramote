import {remote} from "@tetramote/remote"
import {useEffect, useRef} from "react"

import {moveOwnedPointer, type ZoomControls} from "@/components/session/useInputGesture"
import {hardwareMouse, mouseScroll} from "@/services/hardwareMouse"
import {sendInput} from "@/services/remote"
import {useSessionStore} from "@/stores/session"
import {getSetting} from "@/stores/settings"

export function useHardwareMouse(zoomControls: ZoomControls) {
  const controls = useRef(zoomControls)
  controls.current = zoomControls

  useEffect(() => {
    const mouse = hardwareMouse
    const mouseSub = remote.addListener("onMouse", (event) => {
      const owned = getSetting("pointer_mode") === "absolute"
      switch (event.type) {
        case "move": {
          const {dx, dy} = mouse.move(event.dx, event.dy, getSetting("trackpad_speed"))
          if (!owned) sendInput([{kind: "move", dx, dy}])
          else moveOwnedPointer(controls.current, useSessionStore.getState().video?.pointWidth ?? 0, dx, dy)
          return
        }
        case "button": {
          const press = mouse.button(event.button, event.down, Date.now())
          if (!press) return
          const {x, y} = controls.current.pointer.value
          sendInput(owned && event.down ? [{kind: "moveTo", x, y}, press] : [press])
          return
        }
        case "scroll":
          sendInput([mouseScroll(event.dx, event.dy)])
      }
    })
    const connectSub = remote.addListener("onMouseConnected", ({connected}) => {
      mouse.connected = connected
      if (!connected) sendInput(mouse.release())
    })
    remote.setHardwareMouse(true)
    return () => {
      remote.setHardwareMouse(false)
      mouseSub.remove()
      connectSub.remove()
      mouse.connected = false
    }
  }, [])
}
