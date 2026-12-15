import {BottomSheetBackdrop, BottomSheetModal, BottomSheetScrollView} from "@gorhom/bottom-sheet"
import type {MediaKey} from "@tetramote/remote"
import {
  Camera,
  ClipboardList,
  ClipboardPaste,
  Copy,
  Crop,
  FileDown,
  FileUp,
  Image,
  Lock,
  Maximize2,
  Minimize2,
  Monitor,
  Play,
  Redo2,
  RotateCcw,
  Scissors,
  SkipBack,
  SkipForward,
  SquareDashed,
  Undo2,
  Volume1,
  Volume2,
  VolumeX,
  type LucideIcon,
} from "lucide-react-native"
import {forwardRef} from "react"
import {Alert, Pressable, View} from "react-native"

import {Icon} from "@/components/ignite/Icon"
import {Text} from "@/components/ignite/Text"
import {AppDock} from "@/components/session/AppDock"
import {useSaferAreaInsets} from "@/contexts/SaferAreaContext"
import {useAppTheme} from "@/contexts/ThemeContext"
import {useLayout} from "@/hooks/useLayout"
import {translate, type TxKeyPath} from "@/i18n"
import {transfer, type FileAction} from "@/services/files"
import {shortcutFor, type Modifier} from "@/services/keys"
import {initialPractice, usePractice} from "@/services/practice"
import {send, sendInput} from "@/services/remote"
import type {Rect} from "@/services/sessionLayout"
import {useSessionStore} from "@/stores/session"

interface Props {
  video: Rect
  onSwitch: () => void
  onClipboard: () => void
}

export const ActionSheet = forwardRef<BottomSheetModal, Props>(function ActionSheet(
  {video, onSwitch, onClipboard},
  ref,
) {
  const {theme} = useAppTheme()
  const {width, insetLeft, insetRight, height} = useLayout()
  const {bottom, top} = useSaferAreaInsets()
  const tools = useSessionStore((s) => s.tools)
  const practice = useSessionStore((s) => s.practice)
  const mac = tools?.platform === "macos"
  const room = width - insetLeft - insetRight - 32
  const columns = practice ? 3 : room >= 510 ? 6 : room >= 340 ? 4 : 3
  const close = () => {
    if (ref && typeof ref === "object") ref.current?.dismiss()
  }
  const shortcut =
    (char: string, modifiers: Modifier[] = mac ? ["command"] : ["control"]) =>
    () =>
      sendInput(shortcutFor(char, modifiers) ?? [])
  const button = (tx: TxKeyPath, icon: LucideIcon, act: () => void, stay = false) => (
    <View key={tx} style={{width: `${100 / columns}%`}} className="p-1">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={translate(tx)}
        className="items-center justify-center gap-1 rounded-2xl bg-primary-foreground px-1 py-2"
        style={({pressed}) => ({minHeight: 72, opacity: pressed ? 0.6 : 1})}
        onPress={() => {
          if (!stay) close()
          act()
        }}>
        <Icon icon={icon} size={21} />
        <Text tx={tx} size="xs" weight="medium" className="text-center" />
      </Pressable>
    </View>
  )
  const media = (key: MediaKey, icon: LucideIcon) =>
    button(`session:${key}`, icon, () => send({t: "mediaKey", key}), true)
  const file = (action: FileAction, icon: LucideIcon) => button(`session:${action}`, icon, () => void transfer(action))
  const lock = () =>
    Alert.alert(translate("session:lock"), translate("session:lockPrompt"), [
      {text: translate("common:cancel"), style: "cancel"},
      {text: translate("session:lock"), onPress: shortcut("q", ["command", "control"])},
    ])
  const actions = []
  if (mac || practice)
    actions.push(
      button("session:fit", Maximize2, () => send({t: "fitWindow", width: video.width, height: video.height})),
      button("session:restore", Minimize2, () => send({t: "restoreWindows"})),
    )
  if (practice)
    actions.push(
      button("practice:reset", RotateCcw, () => {
        usePractice.setState(initialPractice)
        send({t: "activateApp", id: 1})
        onSwitch()
      }),
    )
  else actions.push(button("session:clipboard", ClipboardList, onClipboard))
  if (tools)
    actions.push(
      button("session:undo", Undo2, shortcut("z")),
      button("session:redo", Redo2, shortcut(tools.platform === "windows" ? "y" : "Z")),
      button("session:cut", Scissors, shortcut("x")),
      button("common:copy", Copy, shortcut("c")),
      button("session:paste", ClipboardPaste, shortcut("v")),
      button("session:selectAll", SquareDashed, shortcut("a")),
    )
  if (mac)
    actions.push(
      button("session:screenshot", Monitor, shortcut("3", ["command", "shift"])),
      button("session:region", Crop, shortcut("4", ["command", "shift"])),
      button("session:lock", Lock, lock),
      media("previous", SkipBack),
      media("play", Play),
      media("next", SkipForward),
      media("quieter", Volume1),
      media("mute", VolumeX),
      media("louder", Volume2),
    )
  const files = [file("sendFile", FileUp), file("photo", Image), file("camera", Camera), file("receiveFile", FileDown)]
  return (
    <BottomSheetModal
      ref={ref}
      enableDynamicSizing
      maxDynamicContentSize={height - top - 12}
      backdropComponent={(props) => <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} />}
      backgroundStyle={{backgroundColor: theme.colors.background, borderRadius: 24}}
      handleIndicatorStyle={{backgroundColor: theme.colors.muted_foreground, width: 52}}>
      <BottomSheetScrollView
        contentContainerStyle={{
          paddingLeft: insetLeft + 16,
          paddingRight: insetRight + 16,
          paddingBottom: bottom + 16,
          gap: 10,
        }}>
        <Text tx="session:actions" preset="subheading" className="px-1" />
        <AppDock
          width={room}
          onSwitch={() => {
            onSwitch()
            close()
          }}
        />
        <View className="flex-row flex-wrap">{actions}</View>
        {tools?.files && (
          <>
            <Text tx="session:files" weight="medium" className="px-1" />
            <View className="flex-row flex-wrap">{files}</View>
          </>
        )}
      </BottomSheetScrollView>
    </BottomSheetModal>
  )
})
