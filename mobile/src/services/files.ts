import {remote} from "@tetramote/remote"
import * as DocumentPicker from "expo-document-picker"
import {Directory, File, Paths} from "expo-file-system"
import * as ImagePicker from "expo-image-picker"
import * as Sharing from "expo-sharing"
import {Alert} from "react-native"
import Toast from "react-native-toast-message"

import {translate} from "@/i18n"
import {useSessionStore} from "@/stores/session"

export type FileAction = "sendFile" | "photo" | "camera" | "receiveFile"

async function choose(action: FileAction) {
  if (action === "sendFile") {
    const result = await DocumentPicker.getDocumentAsync({copyToCacheDirectory: true})
    return result.assets?.[0]
  }
  if (action === "camera" && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
    Alert.alert(translate("session:cameraAccess"))
    return
  }
  const pick = action === "camera" ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync
  const result = await pick({mediaTypes: ["images"], quality: 1})
  const asset = result.assets?.[0]
  return asset ? {uri: asset.uri, name: new File(asset.uri).name} : undefined
}

async function withPicker<T>(open: () => Promise<T>) {
  useSessionStore.setState({pickingFile: true})
  try {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    return await open()
  } finally {
    useSessionStore.setState({pickingFile: false})
  }
}

let busy = false

export async function transfer(action: FileAction) {
  const session = useSessionStore.getState().tools
  if (!session?.files) return
  if (busy) {
    Alert.alert(translate("session:transferBusy"))
    return
  }
  busy = true
  try {
    const receive = action === "receiveFile"
    const picked = receive ? null : await withPicker(() => choose(action))
    if ((!receive && !picked) || session !== useSessionStore.getState().tools) return
    const cache = new Directory(Paths.cache, "Transfers")
    const uri = picked?.uri ?? cache.uri
    if (!uri.startsWith("file://")) throw new Error()
    if (picked && new File(picked.uri).size > 2147483648) {
      Alert.alert(translate("session:fileTooLarge"))
      return
    }
    Toast.show({type: "info", text1: translate(receive ? "session:picking" : "session:transferring"), autoHide: false})
    const result = JSON.parse(
      await remote.transfer(JSON.stringify({path: decodeURIComponent(uri.slice(7)), name: picked?.name})),
    )
    Toast.hide()
    if (result.error === "cancel" || session !== useSessionStore.getState().tools) return
    if (!result.name) throw new Error()
    if (receive) {
      const file = new File(cache, result.name)
      await withPicker(() => Sharing.shareAsync(file.uri))
    } else Toast.show({type: "success", text1: translate("session:fileSent"), text2: result.name})
  } catch {
    Toast.hide()
    if (session === useSessionStore.getState().tools) Alert.alert(translate("session:transferFailed"))
  } finally {
    busy = false
  }
}
