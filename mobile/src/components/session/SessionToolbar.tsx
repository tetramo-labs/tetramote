import {
  Clipboard,
  Ellipsis,
  Hand,
  Keyboard,
  Maximize2,
  Minimize2,
  Monitor,
  MousePointer2,
  Settings,
  Volume2,
  VolumeX,
  WandSparkles,
  X,
  ZoomOut,
} from "lucide-react-native"
import {ScrollView, View} from "react-native"

import {PressableIcon} from "@/components/ignite/Icon"
import GlassView from "@/components/ui/GlassView"
import {translate} from "@/i18n"
import {RAIL_BUTTON, RAIL_GAP} from "@/services/railLayout"
import {setAudio} from "@/services/remote"
import type {RailAction} from "@/stores/railToolbar"
import {useSessionStore} from "@/stores/session"

const BAR = "rgba(46,46,46,0.85)"
const ICON = "#fafafa"

interface SessionActionHandlers {
  zoomed: boolean
  onUse: () => void
  onDisconnect: () => void
  onKeyboard: () => void
  onDisplays: () => void
  onClipboard?: () => void
  onActions: () => void
  onResetZoom: () => void
  onSettings: () => void
}

export function useSessionActions({
  zoomed,
  onUse,
  onDisconnect,
  onKeyboard,
  onDisplays,
  onClipboard,
  onActions,
  onResetZoom,
  onSettings,
}: SessionActionHandlers): RailAction[] {
  const inputMode = useSessionStore((s) => s.inputMode)
  const setInputMode = useSessionStore((s) => s.setInputMode)
  const fullScreen = useSessionStore((s) => s.fullScreen)
  const setFullScreen = useSessionStore((s) => s.setFullScreen)
  const audio = useSessionStore((s) => s.audio)
  const guestSound = useSessionStore((s) => s.guestSound)
  const access = useSessionStore((s) => s.guestAccess)
  const practice = useSessionStore((s) => s.practice)
  const displays = useSessionStore((s) => s.displays.length)
  const used = (fn: () => void) => () => {
    onUse()
    fn()
  }

  const disconnect = {key: "disconnect", icon: X, label: translate("session:disconnect"), onPress: onDisconnect}
  const actions: RailAction[] = [
    {
      key: "mode",
      icon: inputMode === "trackpad" ? MousePointer2 : Hand,
      label: translate(inputMode === "trackpad" ? "session:trackpad" : "session:direct_touch"),
      onPress: used(() => setInputMode(inputMode === "trackpad" ? "direct" : "trackpad")),
    },
    {key: "keyboard", icon: Keyboard, label: translate("session:keyboard"), onPress: used(onKeyboard)},
    ...(displays > 1
      ? [{key: "displays", icon: Monitor, label: translate("session:displays"), onPress: used(onDisplays)}]
      : []),
    ...(!onClipboard
      ? [{key: "actions", icon: WandSparkles, label: translate("session:actions"), onPress: used(onActions)}]
      : []),
    {
      key: "audio",
      icon: audio ? Volume2 : VolumeX,
      label: translate(audio ? "session:audioOn" : "session:audioOff"),
      onPress: used(() => setAudio(!audio)),
    },
    {key: "settings", icon: Settings, label: translate("settings:title"), onPress: used(onSettings)},
    ...(zoomed
      ? [{key: "zoom", icon: ZoomOut, label: translate("session:resetZoom"), onPress: used(onResetZoom)}]
      : []),
    {
      key: "fullScreen",
      icon: fullScreen ? Minimize2 : Maximize2,
      label: translate(fullScreen ? "session:exitFullScreen" : "session:fullScreen"),
      onPress: used(() => setFullScreen(!fullScreen)),
    },
  ]
  if (onClipboard) {
    if (!practice)
      actions.unshift({
        key: "clipboard",
        icon: Clipboard,
        label: translate("session:clipboard"),
        onPress: used(onClipboard),
      })
    actions.push(disconnect)
  } else actions.unshift(disconnect)
  if (access)
    return actions.filter(
      (a) =>
        ["disconnect", "zoom", "fullScreen"].includes(a.key) ||
        (guestSound && a.key === "audio") ||
        (access === "control" && ["mode", "keyboard"].includes(a.key)),
    )
  return practice ? actions.filter((a) => a.key !== "audio") : actions
}

export function SessionToolbar({actions, vertical}: {actions: RailAction[]; vertical: boolean}) {
  return (
    <GlassView className="rounded-full" style={{backgroundColor: BAR}}>
      <View className={vertical ? "py-2 px-1 gap-1" : "flex-row px-2 py-1 gap-1"}>
        {actions.map((a) => (
          <PressableIcon
            key={a.key}
            icon={a.icon}
            color={ICON}
            onPress={a.onPress}
            accessibilityLabel={a.label}
            diameter={42}
          />
        ))}
      </View>
    </GlassView>
  )
}

export function BottomRail({actions}: {actions: RailAction[]}) {
  return (
    <View className="flex-row justify-center" style={{gap: RAIL_GAP}}>
      {actions.map((a) => (
        <PressableIcon
          key={a.key}
          icon={a.icon}
          glass
          active={a.active}
          diameter={RAIL_BUTTON}
          onPress={a.onPress}
          accessibilityLabel={a.label}
        />
      ))}
    </View>
  )
}

export function RowActions({actions}: {actions: RailAction[]}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerClassName="grow flex-row items-center justify-center gap-1">
      {actions.map((a) => (
        <PressableIcon
          key={a.key}
          icon={a.icon}
          active={a.active}
          diameter={36}
          onPress={a.onPress}
          accessibilityLabel={a.label}
        />
      ))}
    </ScrollView>
  )
}

export function ControlsHandle({onPress}: {onPress: () => void}) {
  return (
    <GlassView className="rounded-full" style={{backgroundColor: BAR, opacity: 0.6}}>
      <PressableIcon
        icon={Ellipsis}
        color={ICON}
        onPress={onPress}
        accessibilityLabel={translate("session:showControls")}
        diameter={42}
        size={22}
      />
    </GlassView>
  )
}
