import {parseAccountUrl, parsePairingUrl} from "@/services/pairingUrl"

export function redirectSystemPath({path}: {path: string; initial: boolean}): string {
  const account = parseAccountUrl(path)
  if (account) return `/account?join=${encodeURIComponent(account)}`
  const code = parsePairingUrl(path)
  if (!code) return path
  const machine = code.machine ? `&machine=${code.machine}` : ""
  return `/pair?id=${code.endpointId}&secret=${code.secret}&name=${encodeURIComponent(code.name)}${machine}`
}
