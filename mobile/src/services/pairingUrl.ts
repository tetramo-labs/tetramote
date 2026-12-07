export interface PairingCode {
  endpointId: string
  secret: string
  name: string
  machine?: string
}

const HOST = "remote.tetramote.com"
const ID = /^[0-9a-f]{64}$/
const SECRET = /^[0-9a-f]{32}$/
const MACHINE = /^[0-9a-f]{16}$/

function fragmentParams(raw: string): Map<string, string> | null {
  const text = raw.trim()
  const hash = text.indexOf("#")
  if (hash < 0) return null
  const location = text
    .slice(0, hash)
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "")
  if (location.toLowerCase() !== HOST) return null
  const params = new Map<string, string>()
  for (const part of text.slice(hash + 1).split("&")) {
    const eq = part.indexOf("=")
    if (eq <= 0) continue
    try {
      params.set(part.slice(0, eq), decodeURIComponent(part.slice(eq + 1).replace(/\+/g, " ")))
    } catch {
      return null
    }
  }
  return params
}

/** Reads a `https://remote.tetramote.com/#id=…&secret=…&name=…` link as `core/src/link.rs` writes it; null otherwise. */
export function parsePairingUrl(raw: string): PairingCode | null {
  const params = fragmentParams(raw)
  if (!params) return null
  return pairingFromParams({
    id: params.get("id"),
    secret: params.get("secret"),
    name: params.get("name"),
    machine: params.get("machine"),
  })
}

/** The key in a `https://remote.tetramote.com/#account=…` link, unchecked; null for any other text. */
export function parseAccountUrl(raw: string): string | null {
  const key = fragmentParams(raw)?.get("account")?.trim()
  return key ? key : null
}

export function makeAccountUrl(key: string): string {
  return `https://${HOST}/#account=${key}`
}

/** `machine` is the computer's hashed machine id, which tells a computer that got a new key from a different one. */
export function pairingFromParams(params: {
  id?: unknown
  secret?: unknown
  name?: unknown
  machine?: unknown
}): PairingCode | null {
  const endpointId = typeof params.id === "string" ? params.id.trim().toLowerCase() : ""
  const secret = typeof params.secret === "string" ? params.secret.trim().toLowerCase() : ""
  const name = typeof params.name === "string" && params.name.trim() ? params.name.trim() : "Computer"
  const machine = typeof params.machine === "string" ? params.machine.trim().toLowerCase() : ""
  if (!ID.test(endpointId) || !SECRET.test(secret)) return null
  return {endpointId, secret, name, ...(MACHINE.test(machine) ? {machine} : {})}
}

/** The link `core/src/link.rs` writes, encoding the name the same way (only `-_.~` and letters and digits stay). */
export function makePairingUrl(code: PairingCode): string {
  const name = encodeURIComponent(code.name).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  const machine = code.machine ? `&machine=${code.machine}` : ""
  return `https://${HOST}/#id=${code.endpointId}&secret=${code.secret}&name=${name}${machine}`
}
