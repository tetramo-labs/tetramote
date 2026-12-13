export function isRelayUrl(value: string): boolean {
  if (!value) return true
  return /^https?:\/\/[^\s/]+(\/\S*)?$/i.test(value)
}
