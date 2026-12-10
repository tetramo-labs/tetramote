import "react-native-gesture-handler/jestSetup"

import {SCROLL_BEGAN, SCROLL_CHANGED, SCROLL_ENDED} from "@tetramote/remote"
import {renderHook} from "@testing-library/react-native"
import {type LegacyPanGesture, type LegacyPinchGesture, State} from "react-native-gesture-handler"

import {useInputGesture, type ZoomControls} from "@/components/session/useInputGesture"
import {sendInput} from "@/services/remote"

jest.mock("@/services/remote", () => ({sendInput: jest.fn()}))

async function session(initialZoom = 1, surface: "screen" | "trackpad" = "screen") {
  const box = {width: 400, height: 300}
  const controls = {
    zoom: {value: initialZoom},
    offsetX: {value: 0},
    offsetY: {value: 0},
    view: {value: {frame: box, container: box}},
    pointer: {value: {x: 0.5, y: 0.5}},
  } as unknown as ZoomControls
  const hook = await renderHook(() =>
    useInputGesture({
      surface,
      inputMode: "trackpad",
      speed: "normal",
      container: box,
      frame: box,
      pointWidth: 1600,
      absolute: false,
      zoomControls: controls,
      onThreeFingerTap: jest.fn(),
    }),
  )
  const gestures = hook.result.current.toGestureArray()
  const pinch = gestures.find((gesture) => gesture.handlerName === "PinchGestureHandler") as LegacyPinchGesture
  const pan = gestures.find(
    (gesture) => gesture.handlerName === "PanGestureHandler" && gesture.config.minPointers === 2,
  ) as LegacyPanGesture
  const base = {handlerTag: 0, numberOfPointers: 2, state: State.ACTIVE}
  const pinchEvent = (scale: number) => ({...base, scale, focalX: 200, focalY: 150, velocity: 0, pointerType: 0})
  const panEvent = (dx: number, dy: number) => ({
    ...base,
    x: 200,
    y: 150,
    absoluteX: 200,
    absoluteY: 150,
    translationX: dx,
    translationY: dy,
    changeX: dx,
    changeY: dy,
    velocityX: 0,
    velocityY: 0,
    pointerType: 0,
  })
  return {
    controls,
    pan,
    begin: () => {
      pinch.handlers.onBegin?.({...pinchEvent(1), oldState: State.UNDETERMINED})
      pan.handlers.onStart?.({...panEvent(0, 0), oldState: State.BEGAN})
    },
    pinch: (scale: number) => pinch.handlers.onUpdate?.(pinchEvent(scale)),
    panBy: (dx: number, dy: number) => pan.handlers.onChange?.(panEvent(dx, dy)),
    endPan: () => pan.handlers.onEnd?.({...panEvent(0, 0), oldState: State.ACTIVE}, true),
  }
}

function sent() {
  return jest.mocked(sendInput).mock.calls.flatMap(([events]) => events)
}

describe("session pinch zoom", () => {
  beforeEach(() => jest.mocked(sendInput).mockClear())

  it("uses both fingers for Android two-finger pan motion", async () => {
    const gesture = await session()
    expect(gesture.pan.config.avgTouches).toBe(true)
  })

  it.each(["screen", "trackpad"] as const)(
    "zooms the %s after initial motion was interpreted as scrolling",
    async (surface) => {
      const gesture = await session(1, surface)
      gesture.begin()
      gesture.panBy(13, 0)
      gesture.pinch(1.04)
      expect(gesture.controls.zoom.value).toBe(1)
      gesture.pinch(1.25)
      expect(gesture.controls.zoom.value).toBe(1.25)
      expect(sent()).toEqual([
        {kind: "scroll", dx: 0, dy: 0, phase: SCROLL_BEGAN},
        {kind: "scroll", dx: 13, dy: 0, phase: SCROLL_CHANGED},
        {kind: "scroll", dx: 0, dy: 0, phase: SCROLL_ENDED},
      ])
      gesture.panBy(10, 0)
      gesture.endPan()
      expect(gesture.controls.offsetX.value).toBe(10)
      expect(sent()).toHaveLength(3)
    },
  )

  it("keeps parallel two-finger motion as scrolling", async () => {
    const gesture = await session()
    gesture.begin()
    gesture.panBy(0, 13)
    gesture.pinch(1.03)
    gesture.panBy(0, 20)
    gesture.endPan()
    expect(gesture.controls.zoom.value).toBe(1)
    expect(sent()).toEqual([
      {kind: "scroll", dx: 0, dy: 0, phase: SCROLL_BEGAN},
      {kind: "scroll", dx: 0, dy: 13, phase: SCROLL_CHANGED},
      {kind: "scroll", dx: 0, dy: 20, phase: SCROLL_CHANGED},
      {kind: "scroll", dx: 0, dy: 0, phase: SCROLL_ENDED},
    ])
  })

  it("keeps zoom between fit and 4x and resets arbitration for the next gesture", async () => {
    const gesture = await session()
    gesture.begin()
    gesture.pinch(5)
    expect(gesture.controls.zoom.value).toBe(4)
    gesture.pinch(0.5)
    expect(gesture.controls.zoom.value).toBe(1)
    gesture.begin()
    gesture.panBy(0, 15)
    gesture.endPan()
    expect(sent().map((event) => event.kind)).toEqual(["scroll", "scroll", "scroll"])
  })

  it("pans an already zoomed screen without scrolling the host", async () => {
    const gesture = await session(2)
    gesture.begin()
    gesture.panBy(0, 30)
    gesture.pinch(1.5)
    gesture.endPan()
    expect(gesture.controls.zoom.value).toBe(3)
    expect(gesture.controls.offsetY.value).toBe(45)
    expect(sent()).toEqual([])
  })
})
