import {BookOpen, NotebookPen, WandSparkles} from "lucide-react-native"
import {Image, Pressable, View} from "react-native"
import {Gesture, GestureDetector} from "react-native-gesture-handler"

import {Icon, PressableIcon} from "@/components/ignite/Icon"
import {Text} from "@/components/ignite/Text"
import {useAppTheme} from "@/contexts/ThemeContext"
import {translate} from "@/i18n"
import {send} from "@/services/remote"
import {useSessionStore} from "@/stores/session"

export function AppDock({width, onActions, onSwitch}: {width: number; onActions?: () => void; onSwitch: () => void}) {
  const apps = useSessionStore((s) => s.apps)
  const practice = useSessionStore((s) => s.practice)
  const {theme} = useAppTheme()
  if (!apps.length) return null
  const index = Math.max(
    0,
    apps.findIndex((a) => a.active),
  )
  const count = Math.max(1, Math.floor((width - (onActions ? 52 : 8)) / 44))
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
    <View className="flex-row items-center justify-center">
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
      {onActions && (
        <PressableIcon
          icon={WandSparkles}
          diameter={44}
          accessibilityLabel={translate("session:actions")}
          onPress={onActions}
        />
      )}
    </View>
  )
}
