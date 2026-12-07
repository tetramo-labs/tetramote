export interface Link {
  endpointId: string
  secret: string
  name: string
  machine?: string
}

const HOST = "remote.tetramote.com"
const ID = /^[0-9a-f]{64}$/
const SECRET = /^[0-9a-f]{32}$/
const MACHINE = /^[0-9a-f]{16}$/

/** The `id`, `secret` and `name` after `#`, as `core/src/link.rs` writes them; null when either value is malformed. */
export function parseFragment(fragment: string): Link | null {
  const params = new Map<string, string>()
  for (const part of fragment.replace(/^#/, "").split("&")) {
    const eq = part.indexOf("=")
    if (eq <= 0) continue
    try {
      params.set(part.slice(0, eq), decodeURIComponent(part.slice(eq + 1).replace(/\+/g, " ")))
    } catch {
      return null
    }
  }
  const endpointId = params.get("id")?.trim().toLowerCase() ?? ""
  const secret = params.get("secret")?.trim().toLowerCase() ?? ""
  if (!ID.test(endpointId) || !SECRET.test(secret)) return null
  const machine = params.get("machine")?.trim().toLowerCase() ?? ""
  return {
    endpointId,
    secret,
    name: params.get("name")?.trim() || "Computer",
    ...(MACHINE.test(machine) ? {machine} : {}),
  }
}

/** A pasted or scanned link: `https://remote.tetramote.com/#…`, with or without its scheme or trailing slash. */
export function parseLink(text: string): Link | null {
  const trimmed = text.trim()
  const hash = trimmed.indexOf("#")
  if (hash < 0) return null
  const location = trimmed
    .slice(0, hash)
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "")
  if (location.toLowerCase() !== HOST) return null
  return parseFragment(trimmed.slice(hash + 1))
}

export function fragmentFor(link: Link): string {
  const machine = link.machine ? `&machine=${link.machine}` : ""
  return `#id=${link.endpointId}&secret=${link.secret}&name=${encodeURIComponent(link.name)}${machine}`
}

/** The key in an account link's fragment (`#account=…`), unchecked; null for any other fragment. */
export function parseAccountFragment(fragment: string): string | null {
  for (const part of fragment.replace(/^#/, "").split("&")) {
    if (!part.startsWith("account=")) continue
    try {
      const key = decodeURIComponent(part.slice("account=".length)).trim()
      return key || null
    } catch {
      return null
    }
  }
  return null
}
