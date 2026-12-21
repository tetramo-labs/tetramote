import {MOUSE_LEFT, MOUSE_RIGHT, SCROLL_BEGAN, SCROLL_CHANGED, SCROLL_ENDED, type InputEvent} from "@tetramote/remote"
import * as Haptics from "expo-haptics"
import {useEffect, useMemo, useRef, useState, type ReactNode} from "react"
import {
  ArrowBigUp,
  ArrowBigUpDash,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowRightToLine,
  ArrowUp,
  ChevronDown,
  Delete,
  Ellipsis,
  Keyboard as KeyboardIcon,
  MouseLeft,
  MouseRight,
  type LucideIcon,
} from "lucide-react-native"
import {Pressable, View, type LayoutChangeEvent} from "react-native"
import {Gesture, GestureDetector, PointerType, type GestureTouchEvent} from "react-native-gesture-handler"
import Animated, {useAnimatedStyle, useSharedValue, withTiming} from "react-native-reanimated"

import {Icon} from "@/components/ignite/Icon"
import {Text} from "@/components/ignite/Text"
import {TrackpadPanel} from "@/components/session/TrackpadPanel"
import {useArrowRepeat} from "@/components/session/useArrowRepeat"
import {useStickyModifiers} from "@/components/session/useHardwareKeyboard"
import {
  movePointerBy,
  playMomentum,
  useInputGesture,
  type FingerChange,
  type ZoomControls,
} from "@/components/session/useInputGesture"
import {useAppTheme} from "@/contexts/ThemeContext"
import {translate} from "@/i18n"
import {hardwareMouse} from "@/services/hardwareMouse"
import {
  F_KEYS,
  GAP_RATIO,
  type PhoneLayer,
  isShifted,
  keyAt,
  keyEvents,
  keyWidthFor,
  placeKeys,
  type KeyDef,
  type Rect,
} from "@/services/keyboardLayout"
import {KEY, keyPress} from "@/services/keys"
import {phoneArrows, phoneModifiers, placePhoneKeys} from "@/services/phoneKeyboard"
import {sendInput} from "@/services/remote"
import {ClickCounter, pointerGain} from "@/services/trackpad"
import {useSessionStore} from "@/stores/session"
import {getSetting, useSetting} from "@/stores/settings"

const KEY_SLOP = 10
const KEYS_RETURN_MS = 1000
const THREE_FINGER_TAP_MS = 400
const DIMMED = 0.12
const MIN_TOP_ROW = 36
const WORDED_KEY_WIDTH = 34
const FN_LABEL = "fn"
const ESC_LABEL = "esc"

interface Finger {
  key: KeyDef | null
  startX: number
  startY: number
  x: number
  y: number
  time: number
  vx: number
  vy: number
  moved: boolean
}

interface Touches {
  phase: "keys" | "point" | "scroll" | "multi" | "done"
  fingers: Map<number, Finger>
  pointer: number | null
  began: number
  travelled: boolean
  mouse: boolean
}

interface KeyboardTrackpadProps {
  screenWidth: number
  zoomControls: ZoomControls
  onThreeFingerTap: () => void
  onPhoneKeyboard: () => void
  grouped: boolean
  actions?: ReactNode
}

const idle = (): Touches => ({
  phase: "keys",
  fingers: new Map(),
  pointer: null,
  began: 0,
  travelled: false,
  mouse: false,
})

const lifted = (e: GestureTouchEvent) =>
  e.allTouches.filter((t) => !e.changedTouches.some((c) => c.id === t.id)).length === 0

export function KeyboardTrackpad({
  screenWidth,
  zoomControls,
  onThreeFingerTap,
  onPhoneKeyboard,
  actions,
  grouped,
}: KeyboardTrackpadProps) {
  const {theme} = useAppTheme()
  const video = useSessionStore((s) => s.video)
  const [speed] = useSetting("trackpad_speed")
  const [pointerMode] = useSetting("pointer_mode")
  const modifiers = useStickyModifiers((s) => s.modifiers)
  const [size, setSize] = useState({width: 0, height: 0})
  const [pointing, setPointing] = useState(false)
  const [pressed, setPressed] = useState<string | null>(null)
  const [caps, setCaps] = useState(false)
  const [fn, setFn] = useState(false)
  const [page, setPage] = useState<PhoneLayer>("ABC")
  const [fnPage, setFnPage] = useState(0)
  const repeat = useArrowRepeat()
  const lastShift = useRef(0)
  const desktopWidth = keyWidthFor(size.width)
  const gap = grouped ? 7 : desktopWidth * GAP_RATIO
  const topRow = grouped ? Math.min(48, Math.max(32, size.height * 0.145)) : Math.max(MIN_TOP_ROW, desktopWidth * 1.1)
  const available = size.height - (topRow + gap) * (grouped ? 2 : 1)
  const board = useMemo(
    () => (grouped ? placePhoneKeys(size.width, available, page) : placeKeys(size.width, available)),
    [size.width, available, grouped, page],
  )
  const keyWidth = board.keyWidth
  const keys = board.keys
  const opacity = useSharedValue(1)
  const touches = useRef<Touches>(idle())
  const returnTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const momentum = useRef<(() => void) | null>(null)
  const clickCounter = useRef(new ClickCounter()).current
  const held = useRef(new Map<number, number>()).current
  const [buttons, setButtons] = useState<number[]>([])
  const pointWidth = video?.pointWidth ?? 0
  const owned = pointerMode === "absolute"

  useEffect(() => repeat.stop, [repeat, grouped, fn, size.width, size.height])

  const latest = useRef({
    keys,
    caps,
    fn,
    grouped,
    screenWidth,
    pointWidth,
    speed,
    owned,
    onThreeFingerTap,
    onPhoneKeyboard,
  })
  latest.current = {keys, caps, fn, grouped, screenWidth, pointWidth, speed, owned, onThreeFingerTap, onPhoneKeyboard}

  useEffect(
    () => () => {
      if (returnTimer.current) clearTimeout(returnTimer.current)
      momentum.current?.()
      for (const [button, clicks] of held) sendInput([{kind: "button", button, down: false, clicks}])
      held.clear()
    },
    [held],
  )

  const pointGesture = useInputGesture({
    surface: "trackpad",
    inputMode: "trackpad",
    speed,
    container: size,
    frame: {width: screenWidth, height: size.height},
    pointWidth,
    absolute: owned,
    zoomControls,
    onThreeFingerTap,
  })

  const gesture = useMemo(() => {
    const holdPointing = () => {
      if (returnTimer.current) clearTimeout(returnTimer.current)
      returnTimer.current = null
    }
    const returnKeys = () => {
      holdPointing()
      returnTimer.current = setTimeout(() => {
        returnTimer.current = null
        opacity.value = withTiming(1, {duration: 250})
        setPointing(false)
      }, KEYS_RETURN_MS)
    }
    const startPointing = () => {
      repeat.stop()
      holdPointing()
      setPressed(null)
      opacity.value = withTiming(DIMMED, {duration: 150})
    }
    const place = (): InputEvent[] =>
      latest.current.owned ? [{kind: "moveTo", x: zoomControls.pointer.value.x, y: zoomControls.pointer.value.y}] : []
    const press = (key: KeyDef) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
      if (key.kind === "layer") {
        if (useStickyModifiers.getState().modifiers.includes("shift")) useStickyModifiers.getState().toggle("shift")
        setPage(key.id)
        return
      }
      if (key.kind === "modifier") {
        const sticky = useStickyModifiers.getState()
        if (latest.current.grouped && key.modifier === "shift") {
          const now = Date.now()
          if (latest.current.caps) {
            setCaps(false)
            lastShift.current = 0
            return
          }
          if (now - lastShift.current < 350 && sticky.modifiers.includes("shift")) setCaps(true)
          lastShift.current = now
        }
        sticky.toggle(key.modifier)
        return
      }
      if (key.kind === "caps") {
        setCaps((on) => !on)
        return
      }
      if (key.kind === "phoneKeyboard") {
        latest.current.onPhoneKeyboard()
        return
      }
      lastShift.current = 0
      if (key.id === "space" || key.id === "return") setPage("ABC")
      const {caps, fn} = latest.current
      const flags = useStickyModifiers.getState().consume()
      sendInput(keyEvents(key, {flags, caps, fn, mode: getSetting("hardware_keyboard")}))
      if (fn) setFn(false)
    }
    const showPressed = (st: Touches) => {
      const last = [...st.fingers.values()].pop()
      setPressed(st.phase === "keys" && last?.key ? last.key.id : null)
    }

    const move = (e: FingerChange) => {
      const {screenWidth, pointWidth, speed, owned} = latest.current
      const gain = pointerGain(screenWidth, pointWidth, zoomControls.zoom.value, speed)
      movePointerBy(zoomControls, {owned, pointWidth, gain}, e)
    }

    const watcher = Gesture.Manual()
      .runOnJS(true)
      .onTouchesDown(holdPointing)
      .onTouchesUp((e, manager) => {
        if (!lifted(e)) return
        returnKeys()
        manager.end()
      })
      .onTouchesCancelled((_e, manager) => {
        returnKeys()
        manager.end()
      })

    const keysGesture = Gesture.Manual()
      .runOnJS(true)
      .onTouchesDown((e, manager) => {
        const st = touches.current
        if (st.fingers.size === 0) {
          touches.current = {...idle(), began: Date.now()}
          touches.current.mouse = hardwareMouse.ownsTouch(e.pointerType === PointerType.MOUSE, Date.now())
          momentum.current?.()
          momentum.current = null
          manager.activate()
        }
        const now = touches.current
        const time = Date.now()
        for (const t of e.changedTouches) {
          const key = keyAt(latest.current.keys, t.x, t.y)
          now.fingers.set(t.id, {key, startX: t.x, startY: t.y, x: t.x, y: t.y, time, vx: 0, vy: 0, moved: false})
        }
        if (now.mouse) return
        repeat.stop()
        if (now.fingers.size === 1 && now.phase === "keys" && !latest.current.fn) {
          const finger = now.fingers.get(e.changedTouches[0].id)
          if (finger?.key?.kind === "key") {
            repeat.armTrackpadHold(finger.key.code, () => {
              finger.key = null
            })
          }
        }
        if (held.size && now.phase === "keys") {
          now.phase = "point"
          now.pointer = e.changedTouches[0].id
          startPointing()
        }
        if (now.fingers.size >= 3 && now.phase === "keys") now.phase = "multi"
        showPressed(now)
      })
      .onTouchesMove((e) => {
        const st = touches.current
        if (st.mouse) return
        const time = Date.now()
        let dx = 0
        let dy = 0
        for (const t of e.changedTouches) {
          const f = st.fingers.get(t.id)
          if (!f) continue
          const cx = t.x - f.x
          const cy = t.y - f.y
          const dt = Math.max(1, time - f.time)
          f.vx = 0.6 * f.vx + 0.4 * ((cx / dt) * 1000)
          f.vy = 0.6 * f.vy + 0.4 * ((cy / dt) * 1000)
          f.x = t.x
          f.y = t.y
          f.time = time
          if (!f.moved && Math.hypot(t.x - f.startX, t.y - f.startY) > KEY_SLOP) {
            f.moved = true
            st.travelled = true
          }
          dx += cx
          dy += cy
          if (st.phase === "point" && t.id === st.pointer) {
            move({changeX: cx, changeY: cy, velocityX: f.vx, velocityY: f.vy})
          }
        }
        if (st.phase === "keys") {
          const mover = [...st.fingers.entries()].find(([, f]) => f.moved)
          if (mover && st.fingers.size === 1) {
            st.phase = "point"
            st.pointer = mover[0]
            startPointing()
          } else if (mover && st.fingers.size === 2) {
            st.phase = "scroll"
            startPointing()
            sendInput([...place(), {kind: "scroll", dx: 0, dy: 0, phase: SCROLL_BEGAN}])
            return
          }
        }
        if (st.phase === "scroll" && (dx !== 0 || dy !== 0)) {
          const n = Math.max(1, st.fingers.size)
          sendInput([{kind: "scroll", dx: dx / n, dy: dy / n, phase: SCROLL_CHANGED}])
        }
      })
      .onTouchesUp((e, manager) => {
        const st = touches.current
        repeat.stop()
        for (const t of e.changedTouches) {
          const f = st.fingers.get(t.id)
          if (st.phase === "scroll" && st.fingers.size === 2) {
            const fingers = [...st.fingers.values()]
            const vx = fingers.reduce((sum, g) => sum + g.vx, 0) / fingers.length
            const vy = fingers.reduce((sum, g) => sum + g.vy, 0) / fingers.length
            sendInput([{kind: "scroll", dx: 0, dy: 0, phase: SCROLL_ENDED}])
            momentum.current = playMomentum(vx, vy)
            st.phase = "done"
          }
          st.fingers.delete(t.id)
          if (st.mouse || !f) continue
          if (st.phase === "keys" && !f.moved && f.key) press(f.key)
          if (st.phase === "point" && t.id === st.pointer) st.phase = "done"
        }
        if (!lifted(e) && st.fingers.size > 0) {
          if (!st.mouse) showPressed(st)
          return
        }
        setPressed(null)
        if (!st.mouse) {
          const tapped = !st.travelled && Date.now() - st.began <= THREE_FINGER_TAP_MS
          if (st.phase === "multi" && tapped) latest.current.onThreeFingerTap()
          if (st.phase === "point" || st.phase === "scroll" || st.phase === "done") {
            setPointing(!held.size)
            returnKeys()
          }
        }
        touches.current = idle()
        manager.end()
      })
      .onTouchesCancelled((_e, manager) => {
        repeat.stop()
        if (touches.current.phase === "scroll") sendInput([{kind: "scroll", dx: 0, dy: 0, phase: SCROLL_ENDED}])
        touches.current = idle()
        setPressed(null)
        opacity.value = withTiming(1, {duration: 250})
        manager.fail()
      })

    const buttonGesture = (button: number) =>
      Gesture.Pan()
        .runOnJS(true)
        .minDistance(3)
        .shouldCancelWhenOutside(false)
        .simultaneousWithExternalGesture(keysGesture, ...pointGesture.toGestureArray())
        .onBegin((e) => {
          if (held.has(button) || hardwareMouse.ownsTouch(e.pointerType === PointerType.MOUSE, Date.now())) return
          momentum.current?.()
          momentum.current = null
          if (returnTimer.current) {
            holdPointing()
            setPointing(false)
            opacity.value = withTiming(1, {duration: 150})
          }
          const clicks = button === MOUSE_LEFT ? clickCounter.register(Date.now(), 0, 0) : 1
          held.set(button, clicks)
          setButtons([...held.keys()])
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
          sendInput([...place(), {kind: "button", button, down: true, clicks}])
        })
        .onChange((e) => {
          if (held.has(button)) move(e)
        })
        .onFinalize(() => {
          const clicks = held.get(button)
          if (clicks === undefined) return
          held.delete(button)
          if (!held.size && returnTimer.current && !touches.current.fingers.size) setPointing(true)
          setButtons([...held.keys()])
          sendInput([{kind: "button", button, down: false, clicks}])
        })
    return {
      pointing: Gesture.Simultaneous(pointGesture, watcher),
      keys: keysGesture,
      press,
      left: buttonGesture(MOUSE_LEFT),
      right: buttonGesture(MOUSE_RIGHT),
    }
  }, [opacity, pointGesture, zoomControls, held, clickCounter, repeat])

  const dimmed = useAnimatedStyle(() => ({opacity: opacity.value}))

  const onLayout = (e: LayoutChangeEvent) => {
    const {width, height} = e.nativeEvent.layout
    setSize({width, height})
  }

  const mouseButton = (button: number) => {
    const left = button === MOUSE_LEFT
    const label = translate(left ? "session:leftClick" : "session:rightClick")
    const down = buttons.includes(button)
    return (
      <GestureDetector gesture={left ? gesture.left : gesture.right}>
        <View
          collapsable={false}
          accessible
          accessibilityRole="button"
          accessibilityLabel={label}
          onAccessibilityTap={() => {
            const {x, y} = zoomControls.pointer.value
            const place: InputEvent[] = owned ? [{kind: "moveTo", x, y}] : []
            sendInput([
              ...place,
              {kind: "button", button, down: true, clicks: 1},
              {kind: "button", button, down: false, clicks: 1},
            ])
          }}
          className="items-center justify-center"
          style={{
            height: topRow,
            flex: grouped ? 1 : undefined,
            minWidth: grouped ? undefined : Math.max(48, keyWidth * 1.5),
            borderRadius: grouped ? 12 : radius,
            backgroundColor: down ? theme.colors.secondary_foreground : theme.colors.primary_foreground,
          }}>
          <Icon
            icon={left ? MouseLeft : MouseRight}
            size={Math.min(24, topRow * 0.56)}
            color={down ? theme.colors.background : theme.colors.foreground}
          />
        </View>
      </GestureDetector>
    )
  }

  const radius = Math.max(6, keyWidth * 0.16)
  const rowKey = (label: string, onPress: () => void, active = false, icon?: LucideIcon, repeatCode?: number) => (
    <Pressable
      key={label}
      {...(repeatCode !== undefined && repeat.pressableProps(repeatCode))}
      onPress={onPress}
      accessibilityRole="keyboardkey"
      accessibilityLabel={label}
      className="items-center justify-center"
      style={({pressed: down}) => ({
        height: topRow,
        flex: grouped ? 1 : undefined,
        minWidth: grouped ? undefined : Math.max(48, keyWidth * 1.5),
        borderRadius: grouped ? 12 : radius,
        backgroundColor: active
          ? theme.colors.secondary_foreground
          : grouped
            ? undefined
            : theme.colors.primary_foreground,
        opacity: down ? 0.55 : 1,
      })}>
      {icon ? (
        <Icon
          icon={icon}
          size={Math.min(23, topRow * 0.52)}
          color={active ? theme.colors.background : theme.colors.foreground}
        />
      ) : (
        <Text
          text={label}
          weight="medium"
          style={{
            color: active ? theme.colors.background : theme.colors.foreground,
            fontSize: grouped ? 18 : Math.min(17, Math.max(13, keyWidth * 0.36)),
          }}
        />
      )}
    </Pressable>
  )
  const esc = rowKey(ESC_LABEL, () => sendInput(keyPress(KEY.escape, useStickyModifiers.getState().consume())))
  const toggleFn = () => {
    setFnPage(0)
    setFn((on) => !on)
  }
  const functionKey = rowKey(FN_LABEL, toggleFn, fn)
  const group = (items: ReactNode[], flex = 1, arrows = false) => (
    <View
      className="flex-row items-center rounded-2xl"
      style={{flex, backgroundColor: arrows ? theme.colors.border : theme.colors.primary_foreground}}>
      {items.map((item, i) => (
        <View key={i} className="flex-1 flex-row items-center">
          {i > 0 && <View className="h-5 w-px bg-muted-foreground opacity-25" />}
          {item}
        </View>
      ))}
    </View>
  )
  const specialKeys = () =>
    fn
      ? [
          rowKey(translate("common:back"), toggleFn, false, ChevronDown),
          ...F_KEYS.slice(fnPage * 4, fnPage * 4 + 4).map((code, i) =>
            rowKey("F" + (fnPage * 4 + i + 1), () => {
              sendInput(keyPress(code, useStickyModifiers.getState().consume()))
              toggleFn()
            }),
          ),
          rowKey(translate("common:more"), () => setFnPage((page) => (page + 1) % 3), false, Ellipsis),
        ]
      : [
          esc,
          ...phoneModifiers.map((key) =>
            rowKey(
              "label" in key ? key.label : key.id,
              () => gesture.press(key),
              key.kind === "modifier" && modifiers.includes(key.modifier),
              key.id === "tab" ? ArrowRightToLine : undefined,
            ),
          ),
          functionKey,
        ]
  const arrows = () =>
    phoneArrows.map((key, i) =>
      rowKey(
        fn && "fn" in key && key.fn ? key.fn.label : key.id,
        () => gesture.press(key),
        false,
        fn ? undefined : [ArrowLeft, ArrowUp, ArrowDown, ArrowRight][i],
        !fn && key.kind === "key" ? key.code : undefined,
      ),
    )
  const pressedKey = pressed ? keys.find((k) => k.key.id === pressed) : undefined
  const shift = modifiers.includes("shift")

  return (
    <View className="flex-1 justify-end" onLayout={onLayout}>
      {grouped && available - board.height >= 72 && (
        <View className="flex-1 py-3">
          <TrackpadPanel
            bare
            screenWidth={screenWidth}
            zoomControls={zoomControls}
            onThreeFingerTap={onThreeFingerTap}
          />
        </View>
      )}
      {grouped ? (
        <View style={{gap, marginBottom: gap}}>
          <View className="flex-row">{group(specialKeys())}</View>
          <View className="flex-row gap-3">
            {group(arrows(), 2, true)}
            {group([mouseButton(MOUSE_LEFT), mouseButton(MOUSE_RIGHT)])}
          </View>
        </View>
      ) : (
        <View className="flex-row items-center" style={{height: topRow, marginBottom: gap, gap}}>
          {esc}
          {functionKey}
          <View className="flex-1 flex-row items-center justify-center">{actions}</View>
          {mouseButton(MOUSE_LEFT)}
          {mouseButton(MOUSE_RIGHT)}
        </View>
      )}
      <GestureDetector gesture={pointing ? gesture.pointing : gesture.keys}>
        <View
          collapsable={false}
          style={{height: board.height, borderRadius: radius + gap, backgroundColor: theme.colors.gradient}}>
          <Animated.View pointerEvents="none" className="absolute inset-0" style={dimmed}>
            {keys.map(({key, rect}) =>
              grouped ? (
                <PhoneKeycap
                  key={key.id}
                  def={key}
                  rect={rect}
                  shift={shift}
                  caps={caps}
                  pressed={pressed === key.id}
                />
              ) : (
                <Keycap
                  key={key.id}
                  def={key}
                  rect={rect}
                  keyWidth={keyWidth}
                  pressed={pressed === key.id}
                  active={
                    (key.kind === "modifier" && modifiers.includes(key.modifier)) || (key.kind === "caps" && caps)
                  }
                  shift={shift}
                  caps={caps}
                  fn={fn}
                />
              ),
            )}
            {pressedKey && pressedKey.key.kind === "char" && pressedKey.key.id !== "space" && (
              <Bubble
                rect={pressedKey.rect}
                width={size.width}
                radius={radius}
                label={isShifted(pressedKey.key, shift, caps) ? pressedKey.key.shifted : pressedKey.key.base}
              />
            )}
          </Animated.View>
        </View>
      </GestureDetector>
    </View>
  )
}

function PhoneKeycap({
  def,
  rect,
  shift,
  caps,
  pressed,
}: Pick<KeycapProps, "def" | "rect" | "shift" | "caps" | "pressed">) {
  const {theme} = useAppTheme()
  const space = def.id === "space"
  const letter = def.kind === "char" && !space
  const active = pressed || (def.id === "shiftLeft" && (shift || caps))
  const color = active ? theme.colors.background : theme.colors.foreground
  const backgroundColor = active
    ? theme.colors.secondary_foreground
    : letter || space
      ? theme.colors.border
      : theme.colors.primary_foreground
  const icon = def.id === "delete" ? Delete : def.id === "shiftLeft" ? (caps ? ArrowBigUpDash : ArrowBigUp) : null
  const label = space
    ? translate("session:spaceKey")
    : def.id === "return"
      ? translate("session:returnKey")
      : def.kind === "char"
        ? isShifted(def, shift, caps)
          ? def.shifted
          : def.base
        : def.id
  const fontSize = Math.min(rect.height * 0.64, letter ? 26 : 17)
  return (
    <View
      className="absolute items-center justify-center rounded-lg"
      style={{left: rect.x, top: rect.y, width: rect.width, height: rect.height, backgroundColor}}>
      {icon ? (
        <Icon icon={icon} size={Math.min(25, rect.height * 0.62)} color={color} />
      ) : (
        <Text text={label} numberOfLines={1} style={{color, fontSize, lineHeight: fontSize * 1.2}} />
      )}
    </View>
  )
}

interface KeycapProps {
  def: KeyDef
  rect: Rect
  keyWidth: number
  pressed: boolean
  active: boolean
  shift: boolean
  caps: boolean
  fn: boolean
}

function Keycap({def, rect, keyWidth, pressed, active, shift, caps, fn}: KeycapProps) {
  const {theme} = useAppTheme()
  const color = active ? theme.colors.background : theme.colors.foreground
  const muted = active ? theme.colors.background : theme.colors.muted_foreground
  const letterSize = Math.min(26, keyWidth * 0.4)
  const nameSize = Math.max(9, Math.min(14, keyWidth * 0.26))
  const inset = keyWidth * 0.17
  const fnLabel = fn && "fn" in def && def.fn ? def.fn.label : null
  const symbol = "symbol" in def ? def.symbol : undefined
  const worded = !symbol || keyWidth >= WORDED_KEY_WIDTH
  const align = !worded ? undefined : def.kind === "caps" ? "left" : "align" in def ? def.align : undefined
  const text = (value: string, size: number, tint = color) => (
    <Text text={value} numberOfLines={1} style={{color: tint, fontSize: size, lineHeight: size * 1.2}} />
  )

  const legend = (): ReactNode => {
    if (fnLabel) return text(fnLabel, nameSize + 1)
    if (def.kind === "layer") return null
    if (def.kind === "phoneKeyboard") return <Icon icon={KeyboardIcon} size={letterSize} color={color} />
    if (def.kind === "char") {
      if (def.id === "space") return null
      const letter = def.base !== def.shifted && def.base.toUpperCase() === def.shifted
      if (letter) {
        return (
          <>
            {text(isShifted(def, shift, caps) ? def.shifted : def.base, letterSize)}
            {(def.id === "f" || def.id === "j") && (
              <View
                className="absolute rounded-full"
                style={{
                  top: rect.height * 0.74,
                  width: keyWidth * 0.18,
                  height: Math.max(1.5, keyWidth * 0.02),
                  backgroundColor: muted,
                }}
              />
            )}
          </>
        )
      }
      return (
        <View className="items-center">
          {text(def.shifted, letterSize * 0.6, muted)}
          {text(def.base, letterSize * 0.85)}
        </View>
      )
    }
    if (!worded && def.id === "tab") return <Icon icon={ArrowRightToLine} size={letterSize} color={color} />
    if (!worded && symbol) return text(symbol, letterSize * 0.85)
    if (align) return text(def.label, nameSize, muted)
    if (def.id === "up" || def.id === "down" || def.id === "left" || def.id === "right")
      return text(def.label, Math.max(8, keyWidth * 0.2))
    return text(def.label, letterSize * 0.85)
  }

  return (
    <View
      className="absolute"
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        borderRadius: Math.max(6, keyWidth * 0.16),
        backgroundColor: active || pressed ? theme.colors.secondary_foreground : theme.colors.primary_foreground,
        opacity: pressed && !active ? 0.6 : 1,
        alignItems: align === "left" ? "flex-start" : align === "right" ? "flex-end" : "center",
        justifyContent: align ? "flex-end" : "center",
        paddingHorizontal: align ? inset : 0,
        paddingBottom: align ? inset : 0,
      }}>
      {def.kind === "caps" && (
        <View
          className="absolute rounded-full"
          style={{
            top: inset,
            left: inset,
            width: Math.max(4, keyWidth * 0.08),
            height: Math.max(4, keyWidth * 0.08),
            backgroundColor: caps ? theme.colors.success : theme.colors.muted_foreground,
          }}
        />
      )}
      {legend()}
    </View>
  )
}

function Bubble({rect, width, radius, label}: {rect: Rect; width: number; radius: number; label: string}) {
  const {theme} = useAppTheme()
  const w = Math.max(44, rect.width * 1.5)
  const h = Math.max(48, rect.height * 1.1)
  const fontSize = Math.min(30, h * 0.55)
  const left = Math.min(Math.max(rect.x + rect.width / 2 - w / 2, 0), Math.max(0, width - w))
  return (
    <View
      className="absolute items-center justify-center"
      style={{
        left,
        top: rect.y - h,
        width: w,
        height: h,
        borderRadius: radius,
        backgroundColor: theme.colors.primary_foreground,
        borderColor: theme.colors.border,
        borderWidth: 1,
      }}>
      <Text
        text={label}
        numberOfLines={1}
        style={{color: theme.colors.foreground, fontSize, lineHeight: fontSize * 1.35}}
      />
    </View>
  )
}
