import {translate} from "@/i18n"
import type {AccountState} from "@/stores/account"

/** "just now", "5 min ago", "3 h ago", or a date once it's more than a day. */
export function ago(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return translate("account:justNow")
  if (minutes < 60) return translate("account:minutesAgo", {count: minutes})
  if (minutes < 24 * 60) return translate("account:hoursAgo", {count: Math.floor(minutes / 60)})
  return new Date(at).toLocaleDateString()
}

export function syncText(account: Pick<AccountState, "syncing" | "error" | "lastSyncAt" | "reached">): string {
  if (account.syncing) return translate("account:syncing")
  if (account.error) return account.error
  if (account.lastSyncAt === null) return translate("account:notSynced")
  const when = ago(account.lastSyncAt)
  if (account.reached.length === 0) return translate("account:noneAnswered", {when})
  return translate("account:syncedWith", {when, names: account.reached.join(", ")})
}
