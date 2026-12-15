import {CheckCircle2, Circle, MousePointer2} from "lucide-react-native"
import {View} from "react-native"

import {Icon} from "@/components/ignite/Icon"
import {Text} from "@/components/ignite/Text"
import {useAppTheme} from "@/contexts/ThemeContext"
import {usePractice} from "@/services/practice"
import {useSessionStore} from "@/stores/session"

export function PracticeDesktop() {
  const s = usePractice()
  const guide = useSessionStore((state) => state.apps[1]?.active)
  const {theme} = useAppTheme()
  const hints = ["tapHint", "dragHint", "scrollHint", "appHint"] as const
  const typed = s.text ? s.text + "▏" : undefined
  const tasks = [
    ["click", s.clicked],
    ["drag", s.dragged],
    ["scroll", s.scrolled],
    ["type", !!s.text],
  ] as const
  return (
    <View className="flex-1 overflow-hidden bg-secondary">
      <View
        className="absolute rounded-2xl overflow-hidden bg-background"
        style={
          s.fitted
            ? {left: 0, top: 0, width: "100%", height: "100%"}
            : {left: `${s.left * 100}%`, top: `${s.top * 100}%`, width: "78%", height: "76%"}
        }>
        <View className="flex-row items-center gap-2 bg-primary-foreground px-3 py-1">
          <View className="size-2 rounded-full bg-primary" />
          <Text tx={guide ? "practice:guide" : "practice:notes"} weight="semibold" size="xs" />
          {s.right && <Text tx="practice:right" size="xs" className="text-muted-foreground" />}
        </View>
        <View className="flex-1 overflow-hidden px-3">
          <View className="gap-2 pt-2" style={{transform: [{translateY: -s.scroll}]}}>
            {!guide && <Text text={typed} tx={s.text ? undefined : "practice:hint"} size="sm" numberOfLines={4} />}
            {hints.map((key) => (
              <Text key={key} size="xs" tx={`practice:${key}`} className="text-muted-foreground" />
            ))}
          </View>
        </View>
        <View className="flex-row justify-evenly py-1">
          {tasks.map(([key, done]) => (
            <View key={key} className="flex-row items-center gap-1">
              <Icon
                icon={done ? CheckCircle2 : Circle}
                size={12}
                color={done ? theme.colors.success : theme.colors.muted_foreground}
              />
              <Text tx={`practice:${key}`} size="xs" />
            </View>
          ))}
        </View>
      </View>
      <View className="absolute" style={{left: `${s.x * 100}%`, top: `${s.y * 100}%`}}>
        <MousePointer2 size={22} fill={theme.colors.black} color={theme.colors.white} />
      </View>
    </View>
  )
}
