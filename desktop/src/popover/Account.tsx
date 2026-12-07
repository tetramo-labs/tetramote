import {ChevronLeft, ChevronRight, Monitor} from "lucide-react"
import {useEffect, useState, type Ref} from "react"

import {api, type AccountState} from "@/ipc"
import {useAppStore} from "@/store"
import {Button, Group, GroupTitle, Row} from "@/ui/Kit"

const TITLE = "Account"

/** "just now", "5 min ago", "3 h ago", or a date for anything older than a day. */
export function ago(at: number, now = Date.now()) {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`
  return new Date(at).toLocaleDateString()
}

function syncText(account: AccountState) {
  if (account.syncing) return "Syncing…"
  if (account.error) return account.error
  if (account.lastSyncAt === null) return "Not synced yet"
  if (account.reached.length === 0) {
    return `Checked ${ago(account.lastSyncAt)}, no computer answered`
  }
  return `Synced ${ago(account.lastSyncAt)}`
}

/** The popover's way into the Account page. */
export function AccountRow({onOpen, ref}: {onOpen: () => void; ref: Ref<HTMLButtonElement>}) {
  const account = useAppStore((s) => s.account)
  if (!account) return null
  const subtitle = !account.key
    ? "Sync saved devices"
    : account.syncing
      ? "Syncing…"
      : account.lastSyncAt === null
        ? "Signed in"
        : `Synced ${ago(account.lastSyncAt)}`
  return (
    <button
      ref={ref}
      onClick={onOpen}
      className="flex items-center gap-3 rounded-2xl bg-surface px-3.5 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand-secondary active:opacity-75">
      <div className="min-w-0 flex-1">
        <div className="text-[13px]">{TITLE}</div>
        <div className="truncate text-[11px] text-muted">{subtitle}</div>
      </div>
      <ChevronRight size={16} className="shrink-0 text-muted" />
    </button>
  )
}

function SignedOut() {
  const [key, setKey] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const run = async (action: () => Promise<void>) => {
    setError(null)
    setBusy(true)
    try {
      await action()
      setKey("")
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="px-1 text-[12px] leading-relaxed text-muted">
        Sync saved devices to every computer, phone and browser you sign in. They sync directly, never through a server.
      </div>
      <div>
        <GroupTitle>New account</GroupTitle>
        <Group>
          <Row>
            <div className="min-w-0 flex-1 text-[13px]">Make a key</div>
            <Button disabled={busy} onClick={() => void run(api.accountCreate)}>
              Create
            </Button>
          </Row>
        </Group>
      </div>
      <div>
        <GroupTitle>Have a key</GroupTitle>
        <Group>
          <Row>
            <input
              value={key}
              onChange={(e) => setKey(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && key && void run(() => api.accountJoin(key))}
              placeholder="Paste an account key"
              spellCheck={false}
              className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1 font-mono text-[12px] outline-none focus:border-brand-secondary"
            />
            <Button disabled={!key || busy} onClick={() => void run(() => api.accountJoin(key))}>
              Sign in
            </Button>
          </Row>
        </Group>
        {error && <div className="mt-1.5 px-1 text-[12px] text-destructive">{error}</div>}
      </div>
    </>
  )
}

function SignedIn({account}: {account: AccountState & {key: string}}) {
  const [copied, setCopied] = useState(false)
  const [confirmLeave, setConfirmLeave] = useState(false)

  const copy = async () => {
    await navigator.clipboard.writeText(account.key)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <>
      <div className="flex flex-col items-center gap-2.5 rounded-2xl bg-surface p-3.5">
        <div className="rounded-xl bg-white p-2.5">
          {account.qrSvg && (
            <div
              className="h-[148px] w-[148px] [&>svg]:h-full [&>svg]:w-full"
              dangerouslySetInnerHTML={{__html: account.qrSvg}}
            />
          )}
        </div>
        <div className="font-mono text-[13px] tracking-wide select-all">{account.key}</div>
        <Button kind="secondary" onClick={() => void copy()}>
          {copied ? "Copied" : "Copy key"}
        </Button>
        <div className="text-center text-[11px] leading-relaxed text-muted">
          Scan with your phone or enter the key on another device. Anyone with this key can reach your computers.
        </div>
      </div>
      <div>
        <GroupTitle>Sync</GroupTitle>
        <Group>
          <Row>
            <div className={`min-w-0 flex-1 text-[12px] ${account.error ? "text-destructive" : "text-muted"}`}>
              {syncText(account)}
            </div>
            <Button kind="secondary" disabled={account.syncing} onClick={() => void api.accountSync()}>
              Sync now
            </Button>
          </Row>
          {!account.syncing &&
            account.reached.map((name, i) => (
              <Row key={`${i}-${name}`}>
                <Monitor size={15} className="shrink-0 text-muted" />
                <div className="min-w-0 flex-1 truncate text-[13px]">{name}</div>
              </Row>
            ))}
        </Group>
      </div>
      <div>
        <Group>
          <Row>
            <div className="min-w-0 flex-1">
              <div className="text-[13px]">Sign out of this computer</div>
              <div className="text-[11px] text-muted">Saved devices stay here</div>
            </div>
            {confirmLeave ? (
              <Button kind="destructive" onClick={() => void api.accountLeave()}>
                Sign out
              </Button>
            ) : (
              <Button kind="secondary" onClick={() => setConfirmLeave(true)}>
                Sign out
              </Button>
            )}
          </Row>
        </Group>
      </div>
    </>
  )
}

/** Sign in with an account key to sync saved devices with the account's other devices. */
export function Account({onBack}: {onBack: () => void}) {
  const account = useAppStore((s) => s.account)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onBack()
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onBack])

  if (!account) return null
  return (
    <>
      <div className="flex items-center gap-1.5">
        <button
          autoFocus
          aria-label="Back"
          onClick={onBack}
          className="-ml-1.5 rounded-full p-1 outline-none focus-visible:ring-2 focus-visible:ring-brand-secondary active:opacity-75">
          <ChevronLeft size={20} />
        </button>
        <div className="min-w-0 truncate text-[16px] font-semibold">{TITLE}</div>
      </div>
      {account.key ? <SignedIn account={{...account, key: account.key}} /> : <SignedOut />}
    </>
  )
}
