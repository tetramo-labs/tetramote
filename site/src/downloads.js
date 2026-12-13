export const REPO = "https://github.com/tetramo-labs/tetramote"
export const LATEST = `${REPO}/releases/latest`
export const APP_STORE = "https://apps.apple.com/app/tetramote/id6837369826"
export const PLAY_STORE = "https://play.google.com/store/apps/details?id=com.tetramo.tetramote"
const API = "https://api.github.com/repos/tetramo-labs/tetramote/releases/latest"

const PATTERNS = {
  mac: /_universal\.dmg$/,
  windows: /-setup\.exe$/,
  appimage: /\.AppImage$/,
  deb: /\.deb$/,
}

export function detectPlatform(userAgent = "") {
  if (/iPhone|iPad|iPod|Android/i.test(userAgent)) return "phone"
  if (/Mac OS X|Macintosh/i.test(userAgent)) return "mac"
  if (/Windows/i.test(userAgent)) return "windows"
  if (/Linux|X11|CrOS/i.test(userAgent)) return "linux"
  return null
}

export function pickAssets(assets = []) {
  return Object.fromEntries(
    Object.entries(PATTERNS).map(([key, pattern]) => [
      key,
      assets.find((asset) => pattern.test(asset.name))?.browser_download_url ?? LATEST,
    ]),
  )
}

export const fallbackLinks = pickAssets([])

export async function latestRelease(fetchImpl = fetch) {
  try {
    const response = await fetchImpl(API, {headers: {Accept: "application/vnd.github+json"}})
    if (!response.ok) return null
    const release = await response.json()
    return {version: release.tag_name?.replace(/^v/, "") ?? null, links: pickAssets(release.assets)}
  } catch {
    return null
  }
}
