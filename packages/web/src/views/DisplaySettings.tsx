/**
 * The Display settings panel of the board (issue #342): sliders for the map zoom
 * (with an Auto switch), the status icon size, the status panel width, the icons per
 * row (with an Auto switch) and a switch that names every status value above its icon.
 * Layout settings add the board height (with an Auto switch), a switch that makes
 * Auto zoom fit the height too, and a switch for focus mode. Page width and Floating
 * chat live under Profile → Settings via {@link ProfileDisplaySettings}, sharing
 * {@link useDisplaySettings}.
 *
 * A gear button in the Board header opens it. It is a dialog (a bottom sheet on a
 * phone) that closes with Escape, its Close button or a tap outside it, and hands
 * focus back to the gear. The backdrop is only lightly dimmed so the map and the
 * sidebar stay visible as the sliders move. Settings are per browser; see
 * `lib/displaySettings.ts`.
 */

import { useEffect, useId, useRef, useState } from 'react'

import {
  AUTO_BOARD_HEIGHT,
  AUTO_PAGE_WIDTH_CAP_PX,
  AUTO_PAGE_WIDTH_PERCENT,
  BOARD_HEIGHT_RANGE,
  DEFAULT_DISPLAY_SETTINGS,
  DISPLAY_SETTINGS_EVENT,
  DISPLAY_SETTINGS_KEY,
  ICON_SCALE_RANGE,
  MAP_ZOOM_RANGE,
  PANEL_LAYOUT_SETTINGS,
  PAGE_MIN_WIDTH_PX,
  PAGE_WIDTH_RANGE,
  PHONE_QUERY,
  SIDEBAR_COLUMNS_RANGE,
  SIDEBAR_WIDTH_RANGE,
  STACKED_MAX_WIDTH_PX,
  STACKED_QUERY,
  applyPageWidth,
  clampToRange,
  loadDisplaySettings,
  saveDisplaySettings,
  serialiseDisplaySettings,
} from '../lib/displaySettings.js'
import type { DisplaySettings as Settings, SettingRange } from '../lib/displaySettings.js'
import { useT } from '../i18n/index.js'
import './DisplaySettings.css'

/** The settings of this browser, saved whenever they change. */
export function useDisplaySettings(): {
  readonly settings: Settings
  readonly setSettings: (next: Settings) => void
  readonly reset: () => void
} {
  const [settings, setSettings] = useState<Settings>(loadDisplaySettings)
  const lastSavedSerialRef = useRef<string | null>(null)
  useEffect(() => {
    const serial = serialiseDisplaySettings(settings)
    if (lastSavedSerialRef.current === serial) return
    lastSavedSerialRef.current = serial
    saveDisplaySettings(settings)
  }, [settings])
  // Stay in sync when another control on the page (such as Chat's Pop out / Dock button) or another tab updates settings.
  useEffect(() => {
    const sync = (next: Settings): void => {
      const nextSerial = serialiseDisplaySettings(next)
      if (lastSavedSerialRef.current === nextSerial) return
      lastSavedSerialRef.current = nextSerial
      setSettings(next)
    }
    const onSettings = (event: Event): void => {
      const detail = (event as CustomEvent<Settings | undefined>).detail
      sync(detail ?? loadDisplaySettings())
    }
    const onStorage = (event: StorageEvent): void => {
      if (event.key === null || event.key === DISPLAY_SETTINGS_KEY) sync(loadDisplaySettings())
    }
    window.addEventListener(DISPLAY_SETTINGS_EVENT, onSettings)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(DISPLAY_SETTINGS_EVENT, onSettings)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  // The page itself reads the width from the document (see `.app`), so it is set here and, before the
  // board is on screen, at startup (see `main.tsx`). It stays set on other pages: a setting of this browser.
  useEffect(() => applyPageWidth(settings.pageWidth), [settings.pageWidth])
  return {
    settings,
    setSettings,
    reset: () =>
      setSettings((current) => ({
        ...DEFAULT_DISPLAY_SETTINGS,
        pageWidth: current.pageWidth,
        floatingChat: current.floatingChat,
      })),
  }
}

/** True while the media query matches. False where `matchMedia` does not exist. */
export function useMatchMedia(query: string): boolean {
  const read = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia(query).matches
  const [matches, setMatches] = useState<boolean>(read)
  // A resize (or a rotation) is when the query can change; this also works where a
  // MediaQueryList cannot be listened to.
  useEffect(() => {
    const update = () => setMatches(read())
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [query])
  return matches
}

/** The window width, kept current while the component is mounted (a resize re-renders it). */
function useWindowWidth(): number {
  const [width, setWidth] = useState<number>(() => window.innerWidth)
  useEffect(() => {
    const update = () => setWidth(window.innerWidth)
    // The window may have been resized between the first render and this effect.
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return width
}

export const formatZoom = (zoom: number): string => `${Math.round(zoom * 100)} %`
const formatScale = (scale: number): string => `${Math.round(scale * 100)} %`
const formatWidth = (rem: number): string => `${rem} rem`
const formatPercent = (percent: number): string => `${percent} %`

const PANEL_LAYOUT_LABEL: Record<Settings['panelLayout'], string> = { auto: 'Auto', stacked: 'Stacked', tabs: 'Tabs' }

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

function SliderRow({
  id,
  label,
  range,
  value,
  display,
  disabled = false,
  note,
  onChange,
}: {
  readonly id: string
  readonly label: string
  readonly range: SettingRange
  readonly value: number
  readonly display: string
  readonly disabled?: boolean
  readonly note?: string
  readonly onChange: (value: number) => void
}): React.JSX.Element {
  const noteId = `${id}-note`
  return (
    <div className="ds-row">
      <div className="ds-row-head">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id}>{display}</output>
      </div>
      <input
        id={id}
        type="range"
        min={range.min}
        max={range.max}
        step={range.step}
        value={value}
        disabled={disabled}
        aria-valuetext={display}
        aria-describedby={note === undefined ? undefined : noteId}
        onChange={(event) => onChange(clampToRange(Number(event.target.value), range))}
      />
      {note !== undefined && (
        <p id={noteId} className="ds-note">
          {note}
        </p>
      )}
    </div>
  )
}

/** A slider with an Auto switch: Auto is a setting of `'auto'`, and turning it off keeps the value Auto stands for. */
function AutoSliderRow({
  id,
  label,
  switchLabel,
  autoNote,
  range,
  setting,
  autoValue,
  disabled = false,
  note,
  onChange,
}: {
  readonly id: string
  readonly label: string
  readonly switchLabel: string
  readonly autoNote: string
  readonly range: SettingRange
  readonly setting: number | 'auto'
  /** The value Auto stands for, shown (greyed out) and kept when Auto is switched off. */
  readonly autoValue: number
  readonly disabled?: boolean
  readonly note?: string
  readonly onChange: (next: number | 'auto') => void
}): React.JSX.Element {
  const auto = setting === 'auto'
  const value = clampToRange(setting === 'auto' ? autoValue : setting, range)
  return (
    <>
      <SliderRow
        id={id}
        label={label}
        range={range}
        value={value}
        display={auto ? 'Auto' : formatPercent(value)}
        disabled={auto || disabled}
        {...(note === undefined ? {} : { note })}
        onChange={onChange}
      />
      <div className="ds-switch-row">
        <label className="ds-switch">
          <input
            type="checkbox"
            role="switch"
            checked={auto}
            aria-describedby={`${id}-auto-note`}
            onChange={(event) => onChange(event.target.checked ? 'auto' : value)}
          />
          <span>{switchLabel}</span>
        </label>
        <span id={`${id}-auto-note`} className="ds-note">
          {autoNote}
        </span>
      </div>
    </>
  )
}

/**
 * How many icons per row the first status group shows right now, so that turning Auto
 * off keeps what is on screen instead of jumping. Falls back to the most there can be.
 */
function shownSidebarColumns(): number {
  const cells = document.querySelectorAll('.pss-grid')[0]?.querySelectorAll('.pss-stat')
  if (cells === undefined || cells.length === 0) return SIDEBAR_COLUMNS_RANGE.max
  const lefts = new Set([...cells].map((cell) => Math.round(cell.getBoundingClientRect().left)))
  return clampToRange(lefts.size, SIDEBAR_COLUMNS_RANGE)
}

function GearIcon(): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
        d="M10.3 2.6h3.4l.5 2.5 1.7.7 2.1-1.4 2.4 2.4-1.4 2.1.7 1.7 2.5.5v3.4l-2.5.5-.7 1.7 1.4 2.1-2.4 2.4-2.1-1.4-1.7.7-.5 2.5h-3.4l-.5-2.5-1.7-.7-2.1 1.4-2.4-2.4 1.4-2.1-.7-1.7-2.5-.5v-3.4l2.5-.5.7-1.7-1.4-2.1 2.4-2.4 2.1 1.4 1.7-.7z"
      />
      <circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  )
}

interface Props {
  readonly settings: Settings
  /** The zoom the board currently fits to; shown by the zoom slider while Auto is on. */
  readonly autoZoom: number
  /** Focus mode: the board panel fills the window. It is not a saved setting; it starts off on every visit. */
  readonly focus: boolean
  /** True while a square is being picked: focus mode cannot be entered then (its Build bar would be covered). */
  readonly focusBlocked: boolean
  readonly onFocusChange: (focus: boolean) => void
  readonly onChange: (next: Settings) => void
  readonly onReset: () => void
}

export function DisplaySettings({ settings, autoZoom, focus, focusBlocked, onFocusChange, onChange, onReset }: Props): React.JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)
  const gearRef = useRef<HTMLButtonElement>(null)
  const sheetRef = useRef<HTMLElement>(null)
  /** True when the current press began on the backdrop itself, so the click that follows is an outside tap. */
  const pressedBackdropRef = useRef(false)
  const closeRef = useRef<HTMLButtonElement>(null)
  const stacked = useMatchMedia(STACKED_QUERY)
  const phone = useMatchMedia(PHONE_QUERY)
  /** Stacked or a phone: the page scrolls or the box keeps its own height, so there is no height to fit to. */
  const narrow = stacked || phone
  const titleId = useId()
  const idPrefix = useId()

  useEffect(() => {
    if (open) closeRef.current?.focus({ preventScroll: true })
  }, [open])

  function close(): void {
    setOpen(false)
    gearRef.current?.focus({ preventScroll: true })
  }

  // Escape and the Tab trap work wherever focus is: a click on text or padding, or on a
  // control in a browser that does not focus it, leaves focus on <body>. A capture listener
  // on the document runs before the board's own Escape and arrow handlers.
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      const sheet = sheetRef.current
      if (sheet === null) return
      const inside = sheet.contains(document.activeElement)
      if (event.key === 'Escape') {
        // Marked as handled so that the board's Escape (cancel a build pick) does not also fire.
        event.preventDefault()
        close()
        return
      }
      // The board nudges the selected piece with the arrows. Inside the sheet they belong to
      // the sliders (see `onSheetKeyDown`); with focus elsewhere nothing here wants them.
      if (event.key.startsWith('Arrow') && !inside) event.stopPropagation()
      if (event.key !== 'Tab') return
      const focusable = Array.from(sheet.querySelectorAll<HTMLElement>(FOCUSABLE))
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (first === undefined || last === undefined) return
      // Focus on the sheet itself (a click on its text or padding) is in none of the tab
      // positions, so it is treated like focus outside: Tab goes to the first control and
      // Shift+Tab to the last, instead of leaving the dialog for the gear behind it.
      if (!inside || document.activeElement === sheet) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus({ preventScroll: true })
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus({ preventScroll: true })
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus({ preventScroll: true })
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [open])

  function onSheetKeyDown(event: React.KeyboardEvent): void {
    // Stopped at the sheet, after the slider has seen it, so the board does not nudge a piece.
    if (event.key.startsWith('Arrow')) event.stopPropagation()
  }

  const auto = settings.mapZoom === 'auto'
  const columnsAuto = settings.sidebarColumns === 'auto'
  const zoomValue = clampToRange(settings.mapZoom === 'auto' ? autoZoom : settings.mapZoom, MAP_ZOOM_RANGE)

  return (
    <>
      <button
        ref={gearRef}
        type="button"
        className="small ds-gear"
        aria-label={t('General.Term.DisplaySettings')}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t('General.Term.DisplaySettings')}
        onClick={() => setOpen(true)}
      >
        <GearIcon />
      </button>
      {open && (
        // Closes on the click that ends a press which began on the backdrop: a slider drag that
        // ends over the backdrop must not close the sheet, and closing on pointer down would let
        // the same tap reach whatever sits under the finger.
        <div
          className="ds-backdrop"
          role="presentation"
          onPointerDown={(event) => {
            pressedBackdropRef.current = event.target === event.currentTarget
          }}
          onClick={(event) => {
            const outsideTap = pressedBackdropRef.current && event.target === event.currentTarget
            pressedBackdropRef.current = false
            if (outsideTap) close()
          }}
        >
          <section
            ref={sheetRef}
            className="ds-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            // Focusable, so a click on text or padding keeps focus inside the dialog.
            tabIndex={-1}
            onKeyDown={onSheetKeyDown}
          >
            <div className="ds-heading">
              <h2 id={titleId}>{t('General.Term.DisplaySettings')}</h2>
              <button ref={closeRef} type="button" onClick={close}>
                {t('General.Button.Close')}
              </button>
            </div>
            <p className="ds-note">Saved in this browser only.</p>

            <div className="ds-switch-row">
              <label className="ds-switch">
                <input
                  type="checkbox"
                  role="switch"
                  checked={focus}
                  disabled={focusBlocked}
                  aria-describedby={`${idPrefix}-focus-note`}
                  onChange={(event) => onFocusChange(event.target.checked)}
                />
                <span>Focus mode</span>
              </label>
              <span id={`${idPrefix}-focus-note`} className="ds-note">
                {focusBlocked
                  ? 'Not while you pick a square.'
                  : 'Fill the window with the board and the status panel. Esc leaves it. Not saved.'}
              </span>
            </div>

            <h3 className="ds-section">Map</h3>
            <SliderRow
              id={`${idPrefix}-zoom`}
              label="Map zoom"
              range={MAP_ZOOM_RANGE}
              value={zoomValue}
              display={formatZoom(zoomValue)}
              disabled={auto}
              onChange={(mapZoom) => onChange({ ...settings, mapZoom })}
            />
            <div className="ds-switch-row">
              <label className="ds-switch">
                <input
                  type="checkbox"
                  role="switch"
                  checked={auto}
                  aria-describedby={`${idPrefix}-auto-note`}
                  onChange={(event) =>
                    onChange({ ...settings, mapZoom: event.target.checked ? 'auto' : clampToRange(autoZoom, MAP_ZOOM_RANGE) })
                  }
                />
                <span>Auto</span>
              </label>
              <span id={`${idPrefix}-auto-note`} className="ds-note">
                Fit the map to the width it gets
              </span>
            </div>
            <div className="ds-switch-row">
              <label className="ds-switch">
                <input
                  type="checkbox"
                  role="switch"
                  checked={settings.fitHeight}
                  disabled={!auto || narrow}
                  aria-describedby={`${idPrefix}-fit-note`}
                  onChange={(event) => onChange({ ...settings, fitHeight: event.target.checked })}
                />
                <span>Fit height too</span>
              </label>
              <span id={`${idPrefix}-fit-note`} className="ds-note">
                {!auto
                  ? 'Only with Auto zoom.'
                  : narrow
                    ? 'On narrow and short screens the map only fits the width.'
                    : 'With Auto zoom, make the whole board fit its box, not only its width. Focus mode always does.'}
              </span>
            </div>

            <h3 className="ds-section">Layout</h3>
            <AutoSliderRow
              id={`${idPrefix}-board-height`}
              label="Board height"
              switchLabel="Auto height"
              autoNote={focus && !phone ? 'Fills the window in focus mode' : `${AUTO_BOARD_HEIGHT} % of the window height`}
              range={BOARD_HEIGHT_RANGE}
              setting={settings.boardHeight}
              // In focus mode Auto fills the window, so turning it off keeps that (100 %) instead of dropping to 80 %.
              autoValue={focus && !phone ? BOARD_HEIGHT_RANGE.max : AUTO_BOARD_HEIGHT}
              disabled={phone}
              {...(phone ? { note: 'On a phone the board box keeps its own height, so this has no effect.' } : {})}
              onChange={(boardHeight) => onChange({ ...settings, boardHeight })}
            />

            <fieldset className="ds-choice">
              <legend>Panel layout</legend>
              {PANEL_LAYOUT_SETTINGS.map((layout) => (
                <label key={layout} className="ds-choice-option">
                  <input
                    type="radio"
                    name={`${idPrefix}-panel-layout`}
                    value={layout}
                    checked={settings.panelLayout === layout}
                    aria-describedby={`${idPrefix}-panel-layout-note`}
                    onChange={() => onChange({ ...settings, panelLayout: layout })}
                  />
                  <span>{PANEL_LAYOUT_LABEL[layout]}</span>
                </label>
              ))}
              <span id={`${idPrefix}-panel-layout-note`} className="ds-note">
                The panels under Your actions: one long stack, or tabs that show one at a time. Auto is tabs on a wide
                window and the stack at {STACKED_MAX_WIDTH_PX} px and below.
              </span>
            </fieldset>

            <h3 className="ds-section">Status panel</h3>
            <SliderRow
              id={`${idPrefix}-icons`}
              label="Status icon size"
              range={ICON_SCALE_RANGE}
              value={settings.iconScale}
              display={formatScale(settings.iconScale)}
              onChange={(iconScale) => onChange({ ...settings, iconScale })}
            />
            <div className="ds-switch-row">
              <label className="ds-switch">
                <input
                  type="checkbox"
                  role="switch"
                  checked={settings.showLabels}
                  aria-describedby={`${idPrefix}-labels-note`}
                  onChange={(event) => onChange({ ...settings, showLabels: event.target.checked })}
                />
                <span>Show labels</span>
              </label>
              <span id={`${idPrefix}-labels-note`} className="ds-note">
                Name every status value above its icon instead of waiting for a tooltip
              </span>
            </div>
            <SliderRow
              id={`${idPrefix}-width`}
              label="Status panel width"
              range={SIDEBAR_WIDTH_RANGE}
              value={settings.sidebarWidth}
              display={formatWidth(settings.sidebarWidth)}
              disabled={stacked}
              {...(stacked ? { note: 'On narrow screens the status panel fills the width, so this has no effect.' } : {})}
              onChange={(sidebarWidth) => onChange({ ...settings, sidebarWidth })}
            />

            <SliderRow
              id={`${idPrefix}-columns`}
              label="Icons per row"
              range={SIDEBAR_COLUMNS_RANGE}
              value={columnsAuto ? SIDEBAR_COLUMNS_RANGE.max : settings.sidebarColumns}
              display={columnsAuto ? 'Auto' : String(settings.sidebarColumns)}
              disabled={columnsAuto}
              onChange={(sidebarColumns) => onChange({ ...settings, sidebarColumns })}
            />
            <div className="ds-switch-row">
              <label className="ds-switch">
                <input
                  type="checkbox"
                  role="switch"
                  checked={columnsAuto}
                  aria-describedby={`${idPrefix}-columns-note`}
                  onChange={(event) =>
                    onChange({
                      ...settings,
                      sidebarColumns: event.target.checked ? 'auto' : shownSidebarColumns(),
                    })
                  }
                />
                <span>Auto columns</span>
              </label>
              <span id={`${idPrefix}-columns-note`} className="ds-note">
                As many per row as the width and icon size allow
              </span>
            </div>

            <div className="ds-actions">
              <button type="button" onClick={onReset}>
                Reset to defaults
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  )
}

/** Per-browser Page width and Floating chat settings, shown under Profile -> Settings. */
export function ProfileDisplaySettings(): React.JSX.Element {
  const { settings, setSettings } = useDisplaySettings()
  const narrowPage = useMatchMedia(`(max-width: ${PAGE_MIN_WIDTH_PX}px)`)
  const windowWidth = useWindowWidth()
  const idPrefix = useId()
  // What Auto gives on this window, so that turning it off keeps the page as wide as it is: 94 %, but at most 2200 px.
  const autoPageWidth = Math.round(
    Math.min(AUTO_PAGE_WIDTH_PERCENT, (AUTO_PAGE_WIDTH_CAP_PX / Math.max(windowWidth, 1)) * 100),
  )
  return (
    <>
      <div className="profile-fieldset profile-display-section profile-page-width">
        <AutoSliderRow
          id={`${idPrefix}-page-width`}
          label="Page width"
          switchLabel="Auto width"
          autoNote={`${AUTO_PAGE_WIDTH_PERCENT} % of the window, at most ${AUTO_PAGE_WIDTH_CAP_PX} px`}
          range={PAGE_WIDTH_RANGE}
          setting={settings.pageWidth}
          autoValue={autoPageWidth}
          disabled={narrowPage}
          {...(narrowPage
            ? { note: `A window narrower than ${PAGE_MIN_WIDTH_PX} px always uses its full width, so this has no effect.` }
            : {})}
          onChange={(pageWidth) => setSettings({ ...settings, pageWidth })}
        />
      </div>
      <div className="profile-fieldset profile-display-section profile-floating-chat">
        <div className="ds-switch-row">
          <label className="ds-switch">
            <input
              type="checkbox"
              role="switch"
              checked={settings.floatingChat}
              aria-describedby={`${idPrefix}-floating-chat-note`}
              onChange={(event) => setSettings({ ...settings, floatingChat: event.target.checked })}
            />
            <span>Floating chat</span>
          </label>
          <span id={`${idPrefix}-floating-chat-note`} className="ds-note">
            Keep Chat as a collapsible window in the bottom corner so you can see the board and other panels while writing.
          </span>
        </div>
      </div>
    </>
  )
}
