import {disable, enable, isEnabled} from "@tauri-apps/plugin-autostart"
import {Globe, Power, SlidersHorizontal} from "lucide-react"
import {useEffect, useState} from "react"

import {api} from "@/ipc"
import {Account} from "@/popover/Account"
import {useAppStore} from "@/store"
import {Button, Disclosure, Group, GroupTitle, Row, Select, Toggle} from "@/ui/Kit"
import {QualityRows, resolutionLabel} from "@/ui/Quality"
import {useUpdates} from "@/updates"

function Startup() {
  const settings = useAppStore((s) => s.settings)
  const [login, setLogin] = useState(false)
  const [loginWindow, setLoginWindow] = useState(false)
  const [loginWindowBusy, setLoginWindowBusy] = useState(false)
  const [loginWindowError, setLoginWindowError] = useState<string | null>(null)
  const updates = useUpdates()
  const mac = settings?.os === "macos"

  useEffect(() => {
    isEnabled()
      .then(setLogin)
      .catch(() => setLogin(false))
    api
      .loginWindowGet()
      .then(setLoginWindow)
      .catch(() => setLoginWindow(false))
  }, [])

  const toggleLogin = async (on: boolean) => {
    await (on ? enable() : disable())
    setLogin(await isEnabled())
  }

  const toggleLoginWindow = async (on: boolean) => {
    setLoginWindowError(null)
    setLoginWindowBusy(true)
    try {
      setLoginWindow(await api.loginWindowSet(on))
      if (on && !(await isEnabled())) await toggleLogin(true)
    } catch (e) {
      setLoginWindowError(String(e))
      setLoginWindow(await api.loginWindowGet().catch(() => false))
    } finally {
      setLoginWindowBusy(false)
    }
  }

  return (
    <Disclosure icon={Power} title="Startup & updates">
      <Row>
        <div className="flex-1 text-[13px]">Open at login</div>
        <Toggle label="Open at login" checked={login} onChange={(v) => void toggleLogin(v)} />
      </Row>
      {mac && (
        <Row className="flex-col !items-stretch gap-1">
          <div className="flex items-center">
            <div className="flex-1 text-[13px]">Open at boot</div>
            <Toggle
              label="Open at boot"
              checked={loginWindow}
              disabled={loginWindowBusy}
              onChange={(v) => void toggleLoginWindow(v)}
            />
          </div>
          <div className="text-[11px] text-muted">
            Runs at the login screen after a restart or log out, so paired devices can connect and log in. Turning it on
            asks for an administrator password.
          </div>
          {loginWindowError && <div className="text-[11px] text-destructive">{loginWindowError}</div>}
        </Row>
      )}
      <Row>
        <div className="flex-1 text-[13px]">Automatic updates</div>
        <Toggle label="Check for and install updates automatically" checked={updates.auto} onChange={updates.setAuto} />
      </Row>
      <Row>
        <div className="flex-1 text-muted">Version {settings?.version}</div>
        {updates.phase !== "installed" && updates.phase !== "installing" && updates.phase !== "available" && (
          <Button kind="secondary" disabled={updates.phase === "checking"} onClick={() => void updates.check()}>
            {updates.phase === "checking" ? "Checking…" : "Check for updates"}
          </Button>
        )}
      </Row>
    </Disclosure>
  )
}

function Relay() {
  const saved = useAppStore((s) => s.settings?.relayUrl)
  const [draft, setRelay] = useState<string | null>(null)
  const relay = draft ?? saved ?? ""
  const [relayError, setRelayError] = useState<string | null>(null)

  const applyRelay = async () => {
    setRelayError(null)
    try {
      await api.setRelay(relay)
      useAppStore.setState({settings: await api.settings()})
      setRelay(null)
    } catch (e) {
      setRelayError(String(e))
    }
  }

  return (
    <Disclosure icon={Globe} title="Network" detail={saved ? "Custom relay" : "Public relays"}>
      <Row className="flex-col !items-stretch gap-1.5">
        <label htmlFor="relay" className="text-[13px]">
          Relay
        </label>
        <div className="flex gap-2">
          <input
            id="relay"
            value={relay}
            onChange={(e) => setRelay(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void applyRelay()}
            placeholder="Public n0 relays"
            className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1 text-[12px] outline-none focus:border-brand-secondary"
          />
          <Button kind="secondary" disabled={relay === saved} onClick={() => void applyRelay()}>
            Apply
          </Button>
        </div>
        <div className="text-[11px] text-muted">
          Used when devices can't reach each other directly. Leave empty for n0's public relays.
        </div>
        {relayError && <div className="text-[11px] text-destructive">{relayError}</div>}
      </Row>
    </Disclosure>
  )
}

function ViewerSettings() {
  const client = useAppStore((s) => s.client)
  if (!client) return null
  const {resolution, fps} = client.streamQuality
  return (
    <Disclosure icon={SlidersHorizontal} title="Viewer" detail={`${resolutionLabel(resolution)} · ${fps} fps`}>
      <Row>
        <span className="flex-1">Play sound</span>
        <Toggle label="Play sound" checked={client.playAudio} onChange={(v) => void api.setAudio(v)} />
      </Row>
      <Row>
        <span className="flex-1">Show local pointer</span>
        <Toggle
          label="Show local pointer"
          checked={!client.hideLocalPointer}
          onChange={(v) => void api.setHideLocalPointer(!v)}
        />
      </Row>
      <Row className="flex-col !items-stretch gap-1">
        <div className="flex items-center justify-between">
          <label htmlFor="keyboard">Keyboard</label>
          <Select
            id="keyboard"
            value={client.keyboardMode}
            onChange={(e) => void api.setKeyboardMode(e.target.value === "raw" ? "raw" : "translated")}>
            <option value="translated">Translated</option>
            <option value="raw">Raw</option>
          </Select>
        </div>
        <div className="text-[11px] text-muted">
          {client.keyboardMode === "translated"
            ? "Type characters using this computer’s keyboard layout."
            : "Send keys by position using the remote keyboard layout."}
        </div>
      </Row>
      <QualityRows />
    </Disclosure>
  )
}

export function Settings() {
  return (
    <section>
      <GroupTitle>Preferences</GroupTitle>
      <Group>
        <ViewerSettings />
        <Account />
        <Startup />
        <Relay />
      </Group>
    </section>
  )
}
