import {Image} from "react-native"
import Animated, {useAnimatedStyle, type SharedValue} from "react-native-reanimated"
import Svg, {Path} from "react-native-svg"

import type {PointerShape} from "@/stores/session"

const PATH_WIDTH = 17
const PATH_HEIGHT = 25
const PATH_TIP = 1.5
const PATH_BOTTOM = 22.4
const PATH_STROKE = 1.5
const ARROW_DRAWN_HEIGHT = PATH_BOTTOM - PATH_TIP + PATH_STROKE
const MAC_POINTER_HEIGHT_PT = 17.5

export function LocalPointer({
  pointer,
  shape,
  frame,
  pointWidth,
  scale,
}: {
  pointer: SharedValue<{x: number; y: number}>
  shape: PointerShape | null
  frame: {width: number; height: number}
  pointWidth: number
  scale: number
}) {
  const unit = (frame.width / pointWidth) * scale
  const pathUnit = (unit * MAC_POINTER_HEIGHT_PT) / ARROW_DRAWN_HEIGHT
  const width = shape ? shape.width * unit : PATH_WIDTH * pathUnit
  const height = shape ? shape.height * unit : PATH_HEIGHT * pathUnit
  const hotX = shape ? shape.hotX * unit : PATH_TIP * pathUnit
  const hotY = shape ? shape.hotY * unit : PATH_TIP * pathUnit
  const style = useAnimatedStyle(() => ({
    transform: [
      {translateX: pointer.value.x * frame.width - hotX},
      {translateY: pointer.value.y * frame.height - hotY},
    ],
  }))
  return (
    <Animated.View pointerEvents="none" style={[{position: "absolute", left: 0, top: 0, width, height}, style]}>
      {shape ? (
        <Image source={{uri: shape.uri}} style={{width, height}} fadeDuration={0} />
      ) : (
        <Svg width="100%" height="100%" viewBox={`0 0 ${PATH_WIDTH} ${PATH_HEIGHT}`}>
          <Path
            d={`M${PATH_TIP} ${PATH_TIP}V19.6L6.1 15.3L9.1 ${PATH_BOTTOM}L12 21.2L9.1 14.3H15.3L${PATH_TIP} ${PATH_TIP}Z`}
            fill="#000000"
            stroke="#ffffff"
            strokeWidth={PATH_STROKE}
            strokeLinejoin="round"
          />
        </Svg>
      )}
    </Animated.View>
  )
}
