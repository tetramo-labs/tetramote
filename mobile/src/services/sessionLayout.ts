export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Insets {
  top: number
  bottom: number
  left: number
  right: number
}

export type ToolbarPlacement = "rail" | "panel" | "bottomRail" | "side" | "floating"

export type SessionLayout =
  | {
      kind: "stacked"
      video: Rect
      dock?: Rect
      groupedKeyboard?: boolean
      stackedDock?: boolean
      panel: Rect
      toolbar: "rail" | "panel" | "bottomRail"
      trackpad?: Rect
      trackpadAspect?: number
      gap?: Rect
    }
  | {kind: "overlay"; video: Rect; toolbar: "rail" | "side" | "floating"; gap?: Rect}

export const MIN_PANEL_HEIGHT = 180
export const PANEL_GAP = 12
const STATUS_PILL_HEIGHT = 30
const STATUS_PADDING = 10
export const STATUS_GAP_MIN = STATUS_PILL_HEIGHT + 2 * STATUS_PADDING
export const SIDE_TOOLBAR_WIDTH = 64
export const TRACKPAD_ASPECT = 16 / 9
export const TRACKPAD_INSET = 12
export const FLOATING_TOOLBAR_SPACE = 66

export interface SessionLayoutInput {
  width: number
  height: number
  insets: Insets
  rail: "left" | "right" | null
  aspect: number
  fold: Rect | null
  halfOpen?: boolean
  fullScreen?: boolean
  viewOnly?: boolean
  dock?: boolean
  hasApps?: boolean
  keyboard?: boolean
  status?: boolean
}

function fitInside(area: Rect, aspect: number): Rect {
  const width = Math.min(area.width, area.height * aspect)
  const height = width / aspect
  return {x: area.x + (area.width - width) / 2, y: area.y + (area.height - height) / 2, width, height}
}

function centredTrackpad(panel: Rect, screenBottom: number, windowHeight: number): Rect {
  const room: Rect = {
    x: panel.x + TRACKPAD_INSET,
    y: panel.y,
    width: panel.width - 2 * TRACKPAD_INSET,
    height: panel.height - TRACKPAD_INSET,
  }
  const fitted = fitInside(room, TRACKPAD_ASPECT)
  const centred = (screenBottom + windowHeight - fitted.height) / 2
  const y = Math.min(Math.max(centred, room.y), room.y + room.height - fitted.height)
  return {...fitted, y}
}

function horizontalFold(fold: Rect | null, content: Rect): Rect | null {
  if (!fold) return null
  const spans = fold.width >= content.width * 0.8
  const thin = fold.height < content.height / 4
  const inside = fold.y > content.y && fold.y + fold.height < content.y + content.height
  return spans && thin && inside ? fold : null
}

function overlayGap(video: Rect, bottom: number, toolbar: "rail" | "side" | "floating"): Rect | undefined {
  const top = video.y + video.height
  const height = bottom - top - (toolbar === "floating" ? FLOATING_TOOLBAR_SPACE : 0)
  return height > 0 ? {x: video.x, y: top, width: video.width, height} : undefined
}

function splitAt(content: Rect, crease: Rect, aspect: number): {video: Rect; panel: Rect; gap: Rect} {
  const top: Rect = {x: content.x, y: content.y, width: content.width, height: crease.y - content.y}
  const panelTop = crease.y + crease.height
  const panel: Rect = {x: content.x, y: panelTop, width: content.width, height: content.y + content.height - panelTop}
  const video = fitInside(top, aspect)
  const videoBottom = video.y + video.height
  const gap: Rect = {x: content.x, y: videoBottom, width: content.width, height: Math.max(0, crease.y - videoBottom)}
  return {video, panel, gap}
}

export const DOCK_HEIGHT = 46
export const COMPACT_KEY_GAP = 7
export const PHONE_KEY_GAP = 12
const GROUPED_DOCK_HEIGHT = 44 + 2 * COMPACT_KEY_GAP
const STACKED_DOCK_HEIGHT = 2 * 44 + 3 * PHONE_KEY_GAP
const MIN_STACKED_KEYBOARD_HEIGHT = 240
const TABLET_WIDTH = 768

export function sessionLayout(input: SessionLayoutInput): SessionLayout {
  const layout = baseLayout(input)
  if (layout.kind !== "stacked" || (!input.dock && !input.status)) return layout
  const {video, panel} = layout
  const groupedKeyboard = !!input.keyboard && input.height > input.width && input.width < TABLET_WIDTH
  const dockSize = groupedKeyboard ? GROUPED_DOCK_HEIGHT : DOCK_HEIGHT
  const x = input.insets.left
  const width = input.width - x - input.insets.right
  const screenBottom = video.y + video.height
  const crease = horizontalFold(input.fold, {
    x,
    y: input.insets.top,
    width,
    height: input.height - input.insets.bottom - input.insets.top,
  })
  if (crease || layout.toolbar === "bottomRail") {
    if (!input.dock) return layout
    const bottom = crease?.y ?? panel.y
    if (bottom - input.insets.top < dockSize + 60) return layout
    const dock = {x, width, height: dockSize, y: bottom - dockSize}
    const screen = fitInside(
      {x, y: input.insets.top, width, height: Math.max(0, dock.y - input.insets.top)},
      input.aspect,
    )
    const gap =
      groupedKeyboard && input.status && panel.height >= MIN_PANEL_HEIGHT + STATUS_GAP_MIN
        ? {...panel, height: STATUS_GAP_MIN}
        : undefined
    return {
      ...layout,
      video: screen,
      dock,
      groupedKeyboard,
      gap,
      panel: gap ? {...panel, y: panel.y + gap.height, height: panel.height - gap.height} : panel,
    }
  }
  const spare = panel.height + PANEL_GAP - MIN_PANEL_HEIGHT
  const stackedDock = !!(
    groupedKeyboard &&
    input.dock &&
    input.hasApps &&
    !input.rail &&
    !input.fold &&
    input.width < 600 &&
    panel.height + PANEL_GAP >= STACKED_DOCK_HEIGHT + MIN_STACKED_KEYBOARD_HEIGHT + (input.status ? STATUS_GAP_MIN : 0)
  )
  const preferred = stackedDock ? STACKED_DOCK_HEIGHT : dockSize
  const dockHeight = input.dock && spare >= DOCK_HEIGHT ? (spare >= preferred ? preferred : DOCK_HEIGHT) : 0
  const gap =
    input.status && (input.keyboard || dockHeight > 0) && spare >= dockHeight + STATUS_GAP_MIN
      ? {x: video.x, y: screenBottom, width: video.width, height: STATUS_GAP_MIN}
      : undefined
  if (!dockHeight && !gap) return layout
  const shift = dockHeight + (gap?.height ?? 0) - PANEL_GAP
  const dock = dockHeight
    ? {
        x: groupedKeyboard ? panel.x : x,
        width: groupedKeyboard ? panel.width : width,
        y: screenBottom + (gap?.height ?? 0),
        height: dockHeight,
      }
    : undefined
  const next = {...panel, y: panel.y + shift, height: panel.height - shift}
  return {
    ...layout,
    panel: next,
    groupedKeyboard: !!dock && groupedKeyboard,
    stackedDock,
    dock,
    gap,
    ...(layout.trackpad && {trackpad: centredTrackpad(next, next.y, input.height)}),
  }
}

function baseLayout({
  width,
  height,
  insets,
  rail,
  aspect,
  fold,
  halfOpen,
  fullScreen,
  viewOnly,
  keyboard,
}: SessionLayoutInput): SessionLayout {
  if (fullScreen) {
    const video = fitInside({x: 0, y: 0, width, height}, aspect)
    return {kind: "overlay", video, toolbar: (width - video.width) / 2 >= SIDE_TOOLBAR_WIDTH ? "side" : "floating"}
  }
  const content: Rect = {
    x: insets.left,
    y: insets.top,
    width: Math.max(0, width - insets.left - insets.right),
    height: Math.max(0, height - insets.top - insets.bottom),
  }
  if (viewOnly) {
    const video = fitInside(content, aspect)
    return {kind: "overlay", video, toolbar: rail ? "rail" : "floating"}
  }
  if (halfOpen && height > width) {
    const hinge = horizontalFold(fold, content) ?? {x: 0, y: height / 2, width, height: 0}
    return {kind: "stacked", ...splitAt(content, hinge, aspect), toolbar: "bottomRail"}
  }
  const stackedToolbar = rail ? "rail" : "panel"
  const crease = horizontalFold(fold, content)
  if (crease) {
    const split = splitAt(content, crease, aspect)
    if (split.panel.height >= MIN_PANEL_HEIGHT) return {kind: "stacked", ...split, toolbar: stackedToolbar}
  }

  const videoHeight = content.width / aspect
  const below = content.height - videoHeight - PANEL_GAP
  if (below >= MIN_PANEL_HEIGHT) {
    const video: Rect = {x: content.x, y: content.y, width: content.width, height: videoHeight}
    const panel: Rect = {x: content.x, y: content.y + videoHeight + PANEL_GAP, width: content.width, height: below}
    if (keyboard) {
      const underRail = rail ? {...panel, x: 0, width} : panel
      return {kind: "stacked", video, panel: underRail, toolbar: stackedToolbar}
    }
    if (!rail) return {kind: "stacked", video, panel, toolbar: stackedToolbar, trackpadAspect: TRACKPAD_ASPECT}
    const trackpad = centredTrackpad(panel, video.y + video.height, height)
    const gap: Rect = {
      x: content.x,
      y: video.y + video.height,
      width: content.width,
      height: trackpad.y - (video.y + video.height),
    }
    return {kind: "stacked", video, panel, toolbar: stackedToolbar, trackpad, gap}
  }

  const video = fitInside(content, aspect)
  const spare = (content.width - video.width) / 2
  const toolbar = rail ? "rail" : spare >= SIDE_TOOLBAR_WIDTH ? "side" : "floating"
  const gap = overlayGap(video, height, toolbar)
  return {kind: "overlay", video, toolbar, ...(gap && {gap})}
}
