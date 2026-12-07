import * as Clipboard from "expo-clipboard"
import {Monitor} from "lucide-react-native"
import {useLocalSearchParams} from "expo-router"
import {useEffect, useRef, useState} from "react"
import {Alert, Share, TextInput, View} from "react-native"
import Toast from "react-native-toast-message"

import {Button} from "@/components/ignite/Button"
import {Header} from "@/components/ignite/Header"
import {Icon} from "@/components/ignite/Icon"
import {Screen} from "@/components/ignite/Screen"
import {Text} from "@/components/ignite/Text"
import {Group} from "@/components/ui/Group"
import {Row} from "@/components/ui/Rows"
import {useAppTheme} from "@/contexts/ThemeContext"
import {translate} from "@/i18n"
import {createAccount, joinAccount, leaveAccount, syncNow} from "@/services/account"
import {makeAccountUrl} from "@/services/pairingUrl"
import {syncText} from "@/services/syncStatus"
import {useAccountStore} from "@/stores/account"
import {useNavigationStore} from "@/stores/navigation"

function SignedOut() {
  const {theme} = useAppTheme()
  const push = useNavigationStore((s) => s.push)
  const [key, setKey] = useState("")

  const signIn = async () => {
    if (await joinAccount(key)) {
      setKey("")
      Toast.show({type: "success", text1: translate("account:joined")})
    } else {
      Toast.show({type: "error", text1: translate("account:notAKey")})
    }
  }

  return (
    <>
      <Text tx="account:intro" size="sm" className="text-muted-foreground px-1 mt-2" />
      <Group titleTx="account:haveKey">
        <Row labelTx="account:scan" subtitleTx="account:scanHint" onPress={() => push("/pair")} />
        <View
          className="flex-row items-center gap-3 px-4 py-3"
          style={{backgroundColor: theme.colors.primary_foreground}}>
          <TextInput
            value={key}
            onChangeText={setKey}
            placeholder={translate("account:keyPlaceholder")}
            placeholderTextColor={theme.colors.muted_foreground}
            autoCapitalize="characters"
            autoCorrect={false}
            onSubmitEditing={() => void signIn()}
            style={{flex: 1, color: theme.colors.foreground, fontSize: 15, fontFamily: "Menlo", paddingVertical: 6}}
          />
          <Button tx="account:signIn" compact disabled={!key.trim()} onPress={() => void signIn()} />
        </View>
      </Group>
      <Group titleTx="account:newAccount">
        <Row labelTx="account:create" onPress={() => void createAccount()} />
      </Group>
    </>
  )
}

function SignedIn({accountKey}: {accountKey: string}) {
  const {theme} = useAppTheme()
  const account = useAccountStore()

  const copy = async () => {
    await Clipboard.setStringAsync(accountKey)
    Toast.show({type: "success", text1: translate("account:keyCopied")})
  }

  const confirmSignOut = () =>
    Alert.alert(translate("account:signOutTitle"), translate("account:signOutMessage"), [
      {text: translate("common:cancel"), style: "cancel"},
      {text: translate("account:signOut"), style: "destructive", onPress: () => void leaveAccount()},
    ])

  return (
    <>
      <Group titleTx="account:key">
        <View className="px-4 py-4 gap-3" style={{backgroundColor: theme.colors.primary_foreground}}>
          <Text
            text={accountKey}
            selectable
            style={{fontFamily: "Menlo", fontSize: 17, letterSpacing: 0.5, color: theme.colors.foreground}}
          />
          <View className="flex-row gap-2">
            <Button tx="account:copyKey" preset="outlined" compact onPress={() => void copy()} />
            <Button
              tx="account:shareKey"
              preset="outlined"
              compact
              onPress={() => void Share.share({message: makeAccountUrl(accountKey)})}
            />
            <Button tx="account:signOut" preset="destructive" compact onPress={confirmSignOut} />
          </View>
        </View>
      </Group>
      <Text tx="account:keyHint" size="xs" className="text-muted-foreground px-1" />
      <Group titleTx="account:sync">
        <Row
          label={syncText(account)}
          destructive={!!account.error}
          trailing={
            <Button
              tx="account:syncNow"
              preset="outlined"
              compact
              disabled={account.syncing}
              onPress={() => void syncNow()}
            />
          }
        />
        {!account.syncing &&
          account.reached.map((name, i) => (
            <Row
              key={`${i}-${name}`}
              label={name}
              trailing={<Icon icon={Monitor} size={18} color={theme.colors.muted_foreground} />}
            />
          ))}
      </Group>
    </>
  )
}

/** Signs this phone in to an account so its saved computers sync with the account's other devices. */
export default function AccountScreen() {
  const key = useAccountStore((s) => s.key)
  const params = useLocalSearchParams<{join?: string}>()
  const offered = useRef(false)

  useEffect(() => {
    if (offered.current || !params.join) return
    offered.current = true
    Alert.alert(translate("account:joinTitle"), translate("account:joinMessage"), [
      {text: translate("common:cancel"), style: "cancel"},
      {
        text: translate("account:signIn"),
        onPress: () =>
          void joinAccount(params.join ?? "").then((joined) =>
            Toast.show(
              joined
                ? {type: "success", text1: translate("account:joined")}
                : {type: "error", text1: translate("account:notAKey")},
            ),
          ),
      },
    ])
  }, [params.join])

  return (
    <Screen preset="scroll" header={<Header titleTx="account:title" back />}>
      {key ? <SignedIn accountKey={key} /> : <SignedOut />}
    </Screen>
  )
}
