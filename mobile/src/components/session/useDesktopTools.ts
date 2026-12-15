import {useEffect} from "react"
import {withTiming} from "react-native-reanimated"

import type {ZoomControls} from "@/components/session/useInputGesture"
import {send} from "@/services/remote"
import type {Rect} from "@/services/sessionLayout"
import {windowZoom} from "@/services/trackpad"
import {useSessionStore} from "@/stores/session"

export function useDesktopTools({zoom, offsetX, offsetY}: ZoomControls, {width, height}: Rect) {
  const tools = useSessionStore((s) => s.tools)
  const display = useSessionStore((s) => s.activeDisplay)
  const fitted = useSessionStore((s) => s.fitted)
  useEffect(() => {
    if (tools?.platform !== "macos") return
    send({t: "getApps", refresh: true})
    const timer = setInterval(() => send({t: "getApps"}), 2500)
    return () => clearInterval(timer)
  }, [tools])
  useEffect(() => {
    const rect = fitted?.displayId === display ? (fitted?.rect ?? null) : null
    const fit = windowZoom({width, height}, rect)
    zoom.value = withTiming(fit.zoom)
    offsetX.value = withTiming(fit.x)
    offsetY.value = withTiming(fit.y)
  }, [display, fitted, width, height, zoom, offsetX, offsetY])
}
