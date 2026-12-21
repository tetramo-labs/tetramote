import {RemoteScreen} from "@tetramote/remote"
import {useEffect, useState} from "react"
import {View, type LayoutChangeEvent} from "react-native"
import {GestureDetector} from "react-native-gesture-handler"
import Animated, {useAnimatedStyle, useSharedValue} from "react-native-reanimated"

import {PracticeDesktop} from "@/components/session/PracticeDesktop"
import {LocalPointer} from "@/components/session/LocalPointer"
import {useInputGesture, type ZoomControls} from "@/components/session/useInputGesture"
import {useSessionStore} from "@/stores/session"
import {useSetting} from "@/stores/settings"

export type {ZoomControls}

export const DEFAULT_ASPECT = 16 / 10

function fit(containerW: number, containerH: number, aspect: number) {
  if (containerW <= 0 || containerH <= 0) return {width: 0, height: 0}
  return containerW / containerH > aspect
    ? {width: containerH * aspect, height: containerH}
    : {width: containerW, height: containerW / aspect}
}

interface RemoteSurfaceProps {
  zoomControls: ZoomControls
  onThreeFingerTap: () => void
}

export function RemoteSurface({zoomControls, onThreeFingerTap}: RemoteSurfaceProps) {
  const practice = useSessionStore((s) => s.practice)
  const video = useSessionStore((s) => s.video)
  const inputMode = useSessionStore((s) => s.inputMode)
  const pointerShape = useSessionStore((s) => s.pointerShape)
  const [speed] = useSetting("trackpad_speed")
  const [pointerMode] = useSetting("pointer_mode")
  const [showLocalPointer] = useSetting("show_local_pointer")
  const [pointerSize] = useSetting("pointer_size")
  const absolute = pointerMode === "absolute"
  const access = useSessionStore((s) => s.guestAccess)
  const painted =
    (!access || access === "control") && absolute && showLocalPointer && inputMode === "trackpad" && video !== null
  const [container, setContainer] = useState({width: 0, height: 0})
  const {zoom, offsetX, offsetY} = zoomControls
  const frame = fit(container.width, container.height, video ? video.width / video.height : DEFAULT_ASPECT)

  useEffect(() => {
    zoomControls.view.value = {frame: {width: frame.width, height: frame.height}, container}
  }, [zoomControls.view, frame.width, frame.height, container])

  const gesture = useInputGesture({
    surface: "screen",
    inputMode,
    speed,
    container,
    frame,
    pointWidth: video?.pointWidth ?? 0,
    absolute,
    zoomControls,
    onThreeFingerTap,
  })

  const animated = useAnimatedStyle(() => ({
    transform: [{translateX: offsetX.value}, {translateY: offsetY.value}, {scale: zoom.value}],
  }))

  const onLayout = (e: LayoutChangeEvent) => {
    const {width, height} = e.nativeEvent.layout
    setContainer({width, height})
  }

  return (
    <GestureDetector gesture={gesture}>
      <View
        className="flex-1 items-center justify-center overflow-hidden bg-background"
        onLayout={onLayout}
        collapsable={false}>
        <Animated.View style={[{width: frame.width, height: frame.height}, animated]}>
          {practice ? <PracticeDesktop /> : <RemoteScreen style={{flex: 1}} />}
          {!practice && painted && video.pointWidth > 0 && (
            <LocalPointer
              pointer={zoomControls.pointer}
              shape={pointerShape}
              frame={frame}
              pointWidth={video.pointWidth}
              scale={Number(pointerSize) / 100}
            />
          )}
        </Animated.View>
      </View>
    </GestureDetector>
  )
}

export function useZoomControls(): ZoomControls {
  return {
    zoom: useSharedValue(1),
    offsetX: useSharedValue(0),
    offsetY: useSharedValue(0),
    view: useSharedValue({frame: {width: 0, height: 0}, container: {width: 0, height: 0}}),
    pointer: useSharedValue({x: 0.5, y: 0.5}),
  }
}
