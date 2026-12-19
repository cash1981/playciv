/**
 * Per-browser display settings (issue #342): how large the map is drawn, how
 * large the icons of the player status sidebar are, how wide that sidebar is, how
 * many icons it shows per row and whether it names every value above its icon.
 * The layout settings add how wide the page is, how tall the board box is and
 * whether Auto zoom also fits the height; each has an `auto` that is the layout
 * from before they existed.
 *
 * They are a matter of screen and eyesight, not of the game, so they live in
 * `localStorage` of this browser and never reach the server. Everything here is
 * pure apart from `loadDisplaySettings`, `saveDisplaySettings` and `applyPageWidth`,
 * which swallow every storage and DOM failure: private modes and blocked storage
 * must not break the page.
 */

export interface DisplaySettings {
  /** A fixed zoom, or `auto` to fit the board to the width the map gets. */
  readonly mapZoom: number | 'auto'
  /** Multiplier on the size of the status icons and their numbers. */
  readonly iconScale: number
  /** Width of the status sidebar beside the map, in rem. Unused when it is stacked under the map. */
  readonly sidebarWidth: number
  /** Icons per row in each group of the status sidebar, or `auto` to fit as many as the width allows. */
  readonly sidebarColumns: number | 'auto'
  /** Whether every status value is named in small text above its icon, instead of only in its tooltip. */
  readonly showLabels: boolean
  /** Page width as a percentage of the window, or `auto` for 94 % up to {@link AUTO_PAGE_WIDTH_CAP_PX}. */
  readonly pageWidth: number | 'auto'
  /** Height of the board box as a percentage of the window height, or `auto` for {@link AUTO_BOARD_HEIGHT} %. */
  readonly boardHeight: number | 'auto'
  /** With Auto zoom: also fit the board to the height of its box, not only to its width. */
  readonly fitHeight: boolean
  /** The panels under Your actions: one long stack, a row of tabs, or `auto` (tabs on a wide window, a stack at {@link STACKED_QUERY}). */
  readonly panelLayout: PanelLayoutSetting
  /** Keep Chat as a collapsible window in the bottom corner instead of a panel in the stack (#436). */
  readonly floatingChat: boolean
}

export type PanelLayoutSetting = 'auto' | 'stacked' | 'tabs'
export const PANEL_LAYOUT_SETTINGS: readonly PanelLayoutSetting[] = ['auto', 'stacked', 'tabs']

export interface SettingRange {
  readonly min: number
  readonly max: number
  readonly step: number
}

export const DISPLAY_SETTINGS_KEY = 'civ.display'

export const MAP_ZOOM_RANGE: SettingRange = { min: 0.25, max: 1.5, step: 0.05 }
export const ICON_SCALE_RANGE: SettingRange = { min: 0.7, max: 1.5, step: 0.05 }
export const SIDEBAR_WIDTH_RANGE: SettingRange = { min: 14, max: 24, step: 0.5 }
/** Each group of the sidebar holds four stats, so more than four columns would only leave gaps. */
export const SIDEBAR_COLUMNS_RANGE: SettingRange = { min: 1, max: 4, step: 1 }

/** Percent of the window. Below 60 the page would be narrower than the board needs for the sidebar to sit beside it. */
export const PAGE_WIDTH_RANGE: SettingRange = { min: 60, max: 100, step: 1 }
/** Percent of the window height. */
export const BOARD_HEIGHT_RANGE: SettingRange = { min: 50, max: 100, step: 5 }

/** What `auto` means for the page width and the board height; the stylesheet's defaults (`.app`, `.board-scroll`). */
export const AUTO_PAGE_WIDTH_PERCENT = 94
export const AUTO_PAGE_WIDTH_CAP_PX = 2200
export const AUTO_BOARD_HEIGHT = 80

/** At or below this window width the status sidebar goes under the map (see `.board-main` in styles.css). */
export const STACKED_MAX_WIDTH_PX = 900
export const STACKED_QUERY = `(max-width: ${STACKED_MAX_WIDTH_PX}px)`
/** A phone, or a landscape phone: the board box keeps its own, smaller height there (see `.board-scroll` in styles.css). */
export const PHONE_QUERY = '(max-width: 700px), (max-height: 500px) and (orientation: landscape)'
/** The page never gets narrower than this (see `.app`), so a page width has no effect on a window below it. */
export const PAGE_MIN_WIDTH_PX = 1200

export const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = {
  mapZoom: 'auto',
  iconScale: 1,
  sidebarWidth: 16.5,
  sidebarColumns: 'auto',
  showLabels: true,
  pageWidth: 'auto',
  boardHeight: 'auto',
  fitHeight: false,
  panelLayout: 'auto',
  floatingChat: false,
}

/** Clamps into the range and snaps to its step, so a stored value is always one the slider can show. */
export function clampToRange(value: number, range: SettingRange): number {
  const clamped = Math.min(range.max, Math.max(range.min, value))
  const snapped = range.min + Math.round((clamped - range.min) / range.step) * range.step
  // Multiples of 0.05 are not exact in binary; round the noise away (0.35 stays 0.35).
  return Math.min(range.max, Math.round(snapped * 1000) / 1000)
}

function numberIn(value: unknown, range: SettingRange, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? clampToRange(value, range) : fallback
}

/** A finite number clamped into the range, anything else (a missing field included) `auto`. */
function autoOrNumberIn(value: unknown, range: SettingRange): number | 'auto' {
  return typeof value === 'number' && Number.isFinite(value) ? clampToRange(value, range) : 'auto'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Reads stored JSON. Each field is validated on its own: one bad field falls back
 * to its default without discarding the others, and anything that is not an
 * object gives all defaults.
 */
export function parseDisplaySettings(raw: string | null): DisplaySettings {
  if (raw === null) return DEFAULT_DISPLAY_SETTINGS
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return DEFAULT_DISPLAY_SETTINGS
  }
  if (!isRecord(parsed)) return DEFAULT_DISPLAY_SETTINGS
  const { mapZoom, showLabels, sidebarColumns, pageWidth, boardHeight, fitHeight, panelLayout, floatingChat } = parsed
  return {
    // Anything but a finite number or 'auto' is the default, which is auto.
    mapZoom: typeof mapZoom === 'number' && Number.isFinite(mapZoom) ? clampToRange(mapZoom, MAP_ZOOM_RANGE) : 'auto',
    iconScale: numberIn(parsed['iconScale'], ICON_SCALE_RANGE, DEFAULT_DISPLAY_SETTINGS.iconScale),
    sidebarWidth: numberIn(parsed['sidebarWidth'], SIDEBAR_WIDTH_RANGE, DEFAULT_DISPLAY_SETTINGS.sidebarWidth),
    // Anything but a finite number or 'auto' is the default, which is auto.
    sidebarColumns:
      typeof sidebarColumns === 'number' && Number.isFinite(sidebarColumns)
        ? clampToRange(sidebarColumns, SIDEBAR_COLUMNS_RANGE)
        : 'auto',
    showLabels: typeof showLabels === 'boolean' ? showLabels : DEFAULT_DISPLAY_SETTINGS.showLabels,
    pageWidth: autoOrNumberIn(pageWidth, PAGE_WIDTH_RANGE),
    boardHeight: autoOrNumberIn(boardHeight, BOARD_HEIGHT_RANGE),
    fitHeight: typeof fitHeight === 'boolean' ? fitHeight : DEFAULT_DISPLAY_SETTINGS.fitHeight,
    // Settings saved before the panel layout existed, and anything unknown, load as Auto.
    panelLayout: PANEL_LAYOUT_SETTINGS.find((layout) => layout === panelLayout) ?? DEFAULT_DISPLAY_SETTINGS.panelLayout,
    floatingChat: typeof floatingChat === 'boolean' ? floatingChat : DEFAULT_DISPLAY_SETTINGS.floatingChat,
  }
}

export function serialiseDisplaySettings(settings: DisplaySettings): string {
  return JSON.stringify(settings)
}

export function loadDisplaySettings(): DisplaySettings {
  try {
    return parseDisplaySettings(localStorage.getItem(DISPLAY_SETTINGS_KEY))
  } catch {
    return DEFAULT_DISPLAY_SETTINGS
  }
}

/**
 * Fired on `window` after the settings are saved, so a part of the page that only reads them (the panel stack) stays
 * current. A `CustomEvent` whose `detail` is the settings themselves, so it does not depend on storage being readable.
 */
export const DISPLAY_SETTINGS_EVENT = 'playciv:display-settings'

export function saveDisplaySettings(settings: DisplaySettings): void {
  try {
    localStorage.setItem(DISPLAY_SETTINGS_KEY, serialiseDisplaySettings(settings))
  } catch {}
  try {
    window.dispatchEvent(new CustomEvent<DisplaySettings>(DISPLAY_SETTINGS_EVENT, { detail: settings }))
  } catch {}
}

/**
 * How the panels under Your actions are laid out for a setting: `auto` is tabs unless the window is narrow
 * ({@link STACKED_QUERY}). Without `matchMedia` (an old browser, a test DOM) Auto is the stack, the layout from before tabs.
 */
export function resolvePanelLayout(setting: PanelLayoutSetting, narrow: boolean | null): 'stacked' | 'tabs' {
  if (setting !== 'auto') return setting
  return narrow === false ? 'tabs' : 'stacked'
}

/** Whether Chat floats in a corner window: only when turned on and the screen is not a phone ({@link PHONE_QUERY}). */
export function resolveFloatingChat(setting: boolean, phone: boolean): boolean {
  return setting && !phone
}

/**
 * The `max-width` of the page for a page width setting, or `null` for `auto`, which leaves the
 * stylesheet's own value. `max(1200px, ...)` is what keeps a narrower window unchanged: there the
 * page is `width: auto`, so a cap above the window never applies.
 */
export function pageMaxWidthCss(pageWidth: DisplaySettings['pageWidth']): string | null {
  return pageWidth === 'auto' ? null : `max(${PAGE_MIN_WIDTH_PX}px, ${pageWidth}vw)`
}

/** Sets or clears `--app-max-width` on the document, which `.app` reads. Safe without a DOM. */
export function applyPageWidth(pageWidth: DisplaySettings['pageWidth']): void {
  try {
    const style = document.documentElement.style
    const css = pageMaxWidthCss(pageWidth)
    if (css === null) style.removeProperty('--app-max-width')
    else style.setProperty('--app-max-width', css)
  } catch {}
}
