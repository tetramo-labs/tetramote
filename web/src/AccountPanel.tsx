import {Monitor, RefreshCw} from "lucide-react"
import {useCallback, useEffect, useState, type FormEvent} from "react"

import {ago, clearAccount, loadAccount, normalizeKey, saveAccount, syncAccount, type SavedAccount} from "@/account"
import {fragmentFor, parseAccountFragment} from "@/link"

const NOT_A_KEY = "That isn't an account key. Copy it again from a signed-in device."

function status(account: SavedAccount, syncing: boolean, error: string | null) {
  if (syncing) return "Syncing…"
  if (error) return error
  if (account.lastSyncAt === null) return "Not synced yet"
  if (account.reached.length === 0) {
    return `Checked ${ago(account.lastSyncAt)}, no computer answered`
  }
  return `Synced ${ago(account.lastSyncAt)} with ${account.reached.join(", ")}`
}

function SignIn({onSignedIn}: {onSignedIn: (account: SavedAccount) => void}) {
  const [key, setKey] = useState("")
  const [remember, setRemember] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const normalized = await normalizeKey(key)
    if (!normalized) {
      setError(NOT_A_KEY)
      return
    }
    onSignedIn({key: normalized, computers: [], lastSyncAt: null, reached: [], remember})
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
      <label htmlFor="account-key" className="text-[14px] text-muted">
        Account key
      </label>
      <input
        id="account-key"
        value={key}
        onChange={(e) => {
          setKey(e.target.value)
          setError(null)
        }}
        placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        aria-invalid={error !== null}
        aria-describedby={error ? "account-error" : undefined}
        className="min-h-12 rounded-2xl border border-border bg-surface px-4 font-mono text-[16px] text-foreground placeholder:text-muted"
      />
      {error && (
        <p id="account-error" className="text-[15px] text-destructive">
          {error}
        </p>
      )}
      <label className="flex items-center gap-2.5 text-[15px]">
        <input
          type="checkbox"
          checked={remember}
          onChange={(e) => setRemember(e.target.checked)}
          className="h-4 w-4 accent-[var(--foreground)]"
        />
        Remember on this browser
      </label>
      <p className="text-[14px] text-muted">Only on your own browser. Anyone using it could reach your computers.</p>
      <button
        type="submit"
        disabled={!key.trim()}
        className="inline-flex min-h-12 items-center justify-center rounded-full border border-border bg-surface px-6 font-semibold hover:opacity-85 disabled:opacity-40 dark:border-0">
        Sign in
      </button>
    </form>
  )
}

function Computers({
  account,
  syncing,
  error,
  onSync,
  onSignOut,
}: {
  account: SavedAccount
  syncing: boolean
  error: string | null
  onSync: () => void
  onSignOut: () => void
}) {
  const computers = account.computers.filter((c) => !c.removed && c.secret)
  return (
    <div className="flex flex-col gap-3">
      {computers.length === 0 ? (
        <p className="text-[15px] text-muted">
          {syncing ? "Looking for your computers…" : "No computers in this account yet."}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {computers.map((c) => (
            <li key={c.id}>
              <a
                href={fragmentFor({endpointId: c.id, secret: c.secret ?? "", name: c.name, machine: c.machine})}
                className="flex min-h-14 items-center gap-3 rounded-2xl bg-surface px-4 hover:opacity-85">
                <Monitor size={20} aria-hidden="true" className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate text-[16px] font-medium">{c.name}</span>
                <span className="text-[15px] font-semibold text-link">Connect</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className={`min-w-0 flex-1 text-[14px] ${error ? "text-destructive" : "text-muted"}`} role="status">
          {status(account, syncing, error)}
        </p>
        <button
          type="button"
          onClick={onSync}
          disabled={syncing}
          className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-link disabled:opacity-40">
          <RefreshCw size={14} aria-hidden="true" /> Sync now
        </button>
        <button type="button" onClick={onSignOut} className="text-[14px] font-semibold text-destructive">
          Sign out
        </button>
      </div>
    </div>
  )
}

/** The computers in the account this browser is signed in to, or a way to sign in with an account key. */
export function AccountPanel() {
  const [account, setAccount] = useState<SavedAccount | null>(loadAccount)
  const [syncing, setSyncing] = useState(() => account !== null)
  const [error, setError] = useState<string | null>(null)

  const settle = useCallback((run: Promise<SavedAccount>, key: string) => {
    run
      .then((next) => {
        if (loadAccount()?.key !== key) return
        saveAccount(next)
        setAccount(next)
      })
      .catch((e: unknown) => setError(`Syncing failed (${String(e)}). Check your connection, then sync again.`))
      .finally(() => setSyncing(false))
  }, [])

  const sync = useCallback((current: SavedAccount) => settle(syncAccount(current), current.key), [settle])

  const start = useCallback(
    (current: SavedAccount) => {
      setSyncing(true)
      setError(null)
      sync(current)
    },
    [sync],
  )

  const signIn = useCallback(
    (next: SavedAccount) => {
      saveAccount(next)
      setAccount(next)
      start(next)
    },
    [start],
  )

  useEffect(() => {
    const fromLink = parseAccountFragment(window.location.hash)
    if (fromLink) {
      history.replaceState(null, "", window.location.pathname)
      void normalizeKey(fromLink).then((key) => {
        if (key) signIn({key, computers: [], lastSyncAt: null, reached: [], remember: false})
        else setError(NOT_A_KEY)
      })
      return
    }
    const saved = loadAccount()
    if (saved) settle(syncAccount(saved), saved.key)
  }, [signIn, settle])

  return (
    <section className="mt-12 border-t border-border pt-8" aria-labelledby="account-title">
      <h2 id="account-title" className="text-[22px] font-semibold tracking-[-0.02em]">
        {account ? "Your computers" : "Your account"}
      </h2>
      {!account && <p className="mt-2 text-[15px] text-muted">Enter your account key to see your saved computers.</p>}
      <div className="mt-5">
        {account ? (
          <Computers
            account={account}
            syncing={syncing}
            error={error}
            onSync={() => start(account)}
            onSignOut={() => {
              clearAccount()
              setAccount(null)
              setError(null)
            }}
          />
        ) : (
          <SignIn onSignedIn={signIn} />
        )}
      </div>
    </section>
  )
}
