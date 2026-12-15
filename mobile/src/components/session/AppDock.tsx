import {
  ArrowLeftRight,
  BookOpen,
  GalleryHorizontalEnd,
  LayoutGrid,
  NotebookPen,
  WandSparkles,
} from "lucide-react-native"
import {Image, Pressable, View} from "react-native"
import {Gesture, GestureDetector} from "react-native-gesture-handler"

import {Icon} from "@/components/ignite/Icon"
import {Text} from "@/components/ignite/Text"
import {useAppTheme} from "@/contexts/ThemeContext"
import {translate} from "@/i18n"
import {windowShortcuts} from "@/services/keys"
import {send, sendInput} from "@/services/remote"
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

function RunningApps({width, onSwitch}: {width: number; onSwitch: () => void}) {
  const apps = useSessionStore((s) => s.apps)
  const practice = useSessionStore((s) => s.practice)
  const {theme} = useAppTheme()
  const index = Math.max(
    0,
    apps.findIndex((a) => a.active),
  )
  const count = Math.max(1, Math.floor(width / 44))
  const first = Math.max(0, Math.min(index - Math.floor(count / 2), apps.length - count))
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
  return (
    <GestureDetector gesture={swipe}>
      <View className="flex-row items-center" collapsable={false}>
        {apps.slice(first, first + count).map((app) => (
          <Pressable
            key={app.id}
            accessibilityRole="button"
            accessibilityLabel={app.name}
            accessibilityState={{selected: app.active}}
            onPress={() => activate(app.id)}
            className="size-11 items-center justify-center"
            style={({pressed}) => ({opacity: pressed ? 0.55 : 1})}>
            <View className={app.active ? "rounded-xl bg-secondary p-1" : "p-1"}>
              {app.icon ? (
                <Image
                  source={{uri: `data:image/png;base64,${app.icon}`}}
                  style={{width: 32, height: 32}}
                  fadeDuration={0}
                />
              ) : practice ? (
                <Icon icon={app.id === 1 ? NotebookPen : BookOpen} size={26} color={theme.colors.foreground} />
              ) : (
                <Text text={app.name.slice(0, 2)} weight="bold" />
              )}
            </View>
            {app.active && <View className="absolute bottom-0 h-1 w-3 rounded-full bg-primary" />}
          </Pressable>
        ))}
      </View>
    </GestureDetector>
  )
}
