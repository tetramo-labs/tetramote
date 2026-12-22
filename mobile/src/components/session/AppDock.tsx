import {
  ArrowLeftRight,
  BookOpen,
  GalleryHorizontalEnd,
  LayoutGrid,
  NotebookPen,
  WandSparkles,
} from "lucide-react-native"
import {type ComponentRef, useEffect, useRef} from "react"
import {Image, Pressable, ScrollView, View} from "react-native"
import {Gesture, GestureDetector} from "react-native-gesture-handler"

import {Icon, PressableIcon} from "@/components/ignite/Icon"
import {Text} from "@/components/ignite/Text"
import GlassView from "@/components/ui/GlassView"
import {useAppTheme} from "@/contexts/ThemeContext"
import {translate} from "@/i18n"
import {windowShortcuts} from "@/services/keys"
import {keyboardDockLayout} from "@/services/railLayout"
import {send, sendInput} from "@/services/remote"
import {PHONE_KEY_GAP} from "@/services/sessionLayout"
import type {RailAction} from "@/stores/railToolbar"
import {useSessionStore} from "@/stores/session"

const windowIcons = {
  allWindows: LayoutGrid,
  switchApp: ArrowLeftRight,
  nextWindow: GalleryHorizontalEnd,
  actions: WandSparkles,
}

export function AppDock({width, onActions, onSwitch}: {width: number; onActions?: () => void; onSwitch: () => void}) {
  const hasApps = useSessionStore((s) => s.apps.length > 0)
  const practice = useSessionStore((s) => s.practice)
  const platform = useSessionStore((s) => s.tools?.platform)
  const shortcuts = practice ? [] : windowShortcuts(platform, hasApps)
  const buttons: {key: keyof typeof windowIcons; onPress: () => void}[] = shortcuts.map(({key, events}) => ({
    key,
    onPress: () => {
      sendInput(events)
      onSwitch()
    },
  }))
  if (onActions) buttons.push({key: "actions", onPress: onActions})
  const labeled = !hasApps && buttons.length > 0 && width >= buttons.length * 86
  const buttonWidth = labeled ? Math.min(116, width / buttons.length) : 44
  return (
    <View className="flex-row items-center justify-center">
      {hasApps && <RunningApps width={width - buttons.length * buttonWidth} onSwitch={onSwitch} />}
      {buttons.map(({key, onPress}) => (
        <Pressable
          key={key}
          accessibilityRole="button"
          accessibilityLabel={translate(`session:${key}`)}
          className="h-11 items-center justify-center"
          style={({pressed}) => ({width: buttonWidth, opacity: pressed ? 0.55 : 1})}
          onPress={onPress}>
          <Icon icon={windowIcons[key]} size={20} />
          {labeled && <Text tx={`session:${key}`} size="xs" numberOfLines={1} />}
        </Pressable>
      ))}
    </View>
  )
}

interface KeyboardDockProps {
  width: number
  stacked: boolean
  rail: "left" | "right" | null
  actions: RailAction[]
  onSwitch: () => void
}

export function KeyboardDock({width, rail, stacked, actions, onSwitch}: KeyboardDockProps) {
  const hasApps = useSessionStore((s) => s.apps.length > 0)
  const settings = actions.find((a) => a.key === "settings")
  const {appWidth, diameter, gap, paddingLeft, paddingRight} = keyboardDockLayout(
    width,
    rail,
    stacked,
    actions.length,
    hasApps,
  )
  const flexDirection = rail === "left" ? "row-reverse" : "row"
  const bubble = (a: RailAction) => (
    <PressableIcon
      key={a.key}
      icon={a.icon}
      diameter={diameter}
      glass
      accessibilityLabel={a.label}
      onPress={a.onPress}
    />
  )
  return (
    <View
      className="flex-1 justify-center"
      style={{
        flexDirection: stacked ? "column" : flexDirection,
        alignItems: stacked ? "stretch" : "center",
        gap: stacked ? PHONE_KEY_GAP : 12,
        paddingLeft,
        paddingRight,
      }}>
      {hasApps && (
        <GlassView className="rounded-2xl" style={{width: appWidth}}>
          <RunningApps width={appWidth} onSwitch={onSwitch} scrollable spread={stacked} />
        </GlassView>
      )}
      <View className="items-center" style={{flexDirection, gap, flex: stacked ? undefined : 1, height: diameter}}>
        <ScrollView
          horizontal
          className="flex-1"
          contentContainerClassName="grow items-center justify-between"
          contentContainerStyle={{gap}}
          showsHorizontalScrollIndicator={false}>
          {actions.filter((a) => a !== settings).map(bubble)}
        </ScrollView>
        {settings && bubble(settings)}
      </View>
    </View>
  )
}

function RunningApps({
  width,
  onSwitch,
  scrollable = false,
  spread = false,
}: {
  width: number
  onSwitch: () => void
  scrollable?: boolean
  spread?: boolean
}) {
  const apps = useSessionStore((s) => s.apps)
  const practice = useSessionStore((s) => s.practice)
  const {theme} = useAppTheme()
  const index = Math.max(
    0,
    apps.findIndex((a) => a.active),
  )
  const count = Math.max(1, Math.floor((width + (scrollable ? 1 : 0)) / 44))
  const itemWidth = scrollable && apps.length > count ? width / count : 44
  const first = Math.max(0, Math.min(index - Math.floor(count / 2), apps.length - count))
  const strip = useRef<ComponentRef<typeof ScrollView>>(null)
  useEffect(() => {
    strip.current?.scrollTo({x: first * itemWidth, animated: false})
  }, [first, itemWidth, index])
  const activate = (id: number) => {
    send({t: "activateApp", id})
    onSwitch()
    if (!practice) setTimeout(() => send({t: "getApps"}), 200)
  }
  const swipe = Gesture.Pan()
    .runOnJS(true)
    .activeOffsetX([-12, 12])
    .failOffsetY([-18, 18])
    .onEnd((e) => {
      if (Math.abs(e.translationX) < 24) return
      const step = e.translationX < 0 ? 1 : -1
      activate(apps[(index + step + apps.length) % apps.length].id)
    })
  const icons = (scrollable ? apps : apps.slice(first, first + count)).map((app) => (
    <Pressable
      key={app.id}
      accessibilityRole="button"
      accessibilityLabel={app.name}
      accessibilityState={{selected: app.active}}
      onPress={() => activate(app.id)}
      className="size-11 items-center justify-center"
      style={({pressed}) => ({width: itemWidth, opacity: pressed ? 0.55 : 1})}>
      <View className={app.active && !scrollable ? "rounded-xl bg-secondary p-1" : "p-1"}>
        {app.icon ? (
          <Image
            source={{uri: `data:image/png;base64,${app.icon}`}}
            style={{width: scrollable ? 38 : 32, height: scrollable ? 38 : 32}}
            fadeDuration={0}
          />
        ) : practice ? (
          <Icon icon={app.id === 1 ? NotebookPen : BookOpen} size={26} color={theme.colors.foreground} />
        ) : (
          <Text text={app.name.slice(0, 2)} weight="bold" />
        )}
      </View>
      {app.active && (
        <View
          className={
            scrollable
              ? "absolute bottom-0 h-[3px] w-3 rounded-full bg-foreground"
              : "absolute bottom-0 h-1 w-3 rounded-full bg-primary"
          }
        />
      )}
    </Pressable>
  ))
  if (scrollable)
    return (
      <View className="overflow-hidden rounded-2xl">
        <ScrollView
          ref={strip}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName={spread ? "grow items-center justify-evenly" : "grow items-center justify-center"}>
          {icons}
        </ScrollView>
      </View>
    )
  return (
    <GestureDetector gesture={swipe}>
      <View className="flex-row items-center" collapsable={false}>
        {icons}
      </View>
    </GestureDetector>
  )
}
