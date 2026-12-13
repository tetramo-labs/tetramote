import type {RemotePointer} from "@/ipc"

const MAX_CSS_PX = 128
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function pngWidth(base64: string): number | null {
  if (!BASE64.test(base64)) return null
  let header: string
  try {
    header = atob(base64.slice(0, 32))
  } catch {
    return null
  }
  if (header.length < 24 || PNG_SIGNATURE.some((b, i) => header.charCodeAt(i) !== b)) return null
  if (header.slice(12, 16) !== "IHDR") return null
  return [16, 17, 18, 19].reduce((n, i) => n * 256 + header.charCodeAt(i), 0)
}

const clamp = (n: number, max: number) => Math.min(Math.max(0, n), max)

/** Chromium, WebView2 and WebKit skip cursor images over 128×128 CSS px, so those get `default`. */
export function pointerCursor(
  pointer: RemotePointer | null,
  hidden: boolean,
  supports: (cursor: string) => boolean,
): string {
  if (hidden) return "none"
  if (!pointer) return "default"
  const {width, height} = pointer
  const pixels = pngWidth(pointer.png)
  if (!pixels || !(width > 0) || !(height > 0) || Math.ceil(width) > MAX_CSS_PX || Math.ceil(height) > MAX_CSS_PX)
    return "default"
  const resolution = pixels / width
  const x = clamp(Math.round(pointer.hotX), Math.ceil(width) - 1)
  const y = clamp(Math.round(pointer.hotY), Math.ceil(height) - 1)
  const image = `url("data:image/png;base64,${pointer.png}") ${resolution}x`
  for (const imageSet of ["image-set", "-webkit-image-set"]) {
    const cursor = `${imageSet}(${image}) ${x} ${y}, default`
    if (supports(cursor)) return cursor
  }
  return "default"
}
