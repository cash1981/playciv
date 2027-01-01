/**
 * The panels under "Your actions" (issue #423): one long stack, or a row of tabs that shows one panel at a time.
 *
 * Every panel in the stack is a `CollapsiblePanel` (or the spectator's Techs panel). In tabs mode each one
 * registers its id and title here with `usePanelTab`, the tab row is built from what is registered, and only the
 * selected panel is visible. A panel that is not on the page (no opponents, no social policy) never registers, so
 * it has no tab. The inactive panels stay mounted but hidden, so a half-written chat message and the data a panel
 * has fetched survive a tab change, exactly as a collapsed panel keeps them.
 *
 * The layout is the `panelLayout` display setting; see `lib/displaySettings.ts`.
 */

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'

import {
  DISPLAY_SETTINGS_EVENT,
  DISPLAY_SETTINGS_KEY,
  STACKED_QUERY,
  loadDisplaySettings,
  resolvePanelLayout,
} from '../lib/displaySettings.js'
import type { DisplaySettings, PanelLayoutSetting } from '../lib/displaySettings.js'
import { handleTabKeyDown } from './tabKeys.js'
import './PanelStack.css'

/** Where each panel sits in the row, whatever order they mounted in. A panel that is not listed goes last. */
export const PANEL_TAB_ORDER: readonly string[] = [
  'hand',
  'draw',
  'techs',
  'tech-copy',
  'chat-orders',
  'opponent-hands',
  'battle',
  'social-policy',
  'coins',
  'wonders',
  'log',
  'revealed',
]

/** The selected tab, remembered across a reload. */
export const PANEL_TAB_KEY = 'civ.panel-tab'

interface PanelTabsContextValue {
  /** The id of the visible panel, or `null` while none has registered yet. */
  readonly active: string | null
  readonly register: (id: string, title: string, panelId: string) => void
  readonly unregister: (id: string) => void
}

const PanelTabsContext = createContext<PanelTabsContextValue | null>(null)

const tabId = (id: string): string => `${id}-tab`
export const defaultTabPanelId = (id: string): string => `${id}-tabpanel`

/**
 * The layout the panel stack uses now: the setting, with Auto resolved by the window width. The setting is kept in
 * state, read from storage once and then from what the settings panel announces (so it works where storage cannot be
 * written) and from another tab of this browser; a resize only re-evaluates the width.
 */
export function usePanelLayout(): 'stacked' | 'tabs' {
  const [setting, setSetting] = useState<PanelLayoutSetting>(() => loadDisplaySettings().panelLayout)
  const narrow = (): boolean | null =>
    typeof window.matchMedia === 'function' ? window.matchMedia(STACKED_QUERY).matches : null
  const [isNarrow, setNarrow] = useState<boolean | null>(narrow)
  useEffect(() => {
    const onResize = (): void => setNarrow(narrow())
    const onSettings = (event: Event): void => {
      const detail = (event as CustomEvent<Partial<DisplaySettings> | undefined>).detail
      setSetting(detail?.panelLayout ?? loadDisplaySettings().panelLayout)
    }
    // Another tab of this browser changed the setting.
    const onStorage = (event: StorageEvent): void => {
      if (event.key === null || event.key === DISPLAY_SETTINGS_KEY) setSetting(loadDisplaySettings().panelLayout)
    }
    onResize()
    window.addEventListener('resize', onResize)
    window.addEventListener(DISPLAY_SETTINGS_EVENT, onSettings)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener(DISPLAY_SETTINGS_EVENT, onSettings)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  return resolvePanelLayout(setting, isNarrow)
}

/**
 * For a panel of the stack: registers it as a tab while the stack shows tabs. `tabbed` is true then, and `active`
 * says whether this panel is the visible one. Outside a stack in tabs mode (the stacked layout, or a panel that is
 * not in the stack at all) it is `{ tabbed: false }` and the panel renders as it always did.
 */
export function usePanelTab(
  id: string,
  title: string,
  panelId: string = defaultTabPanelId(id),
  enabled = true,
): { readonly tabbed: boolean; readonly active: boolean } {
  const context = useContext(PanelTabsContext)
  // A panel that is not a tab panel here (the embedded Techs panel) never registers
  const tabs = enabled ? context : null
  const register = tabs?.register
  const unregister = tabs?.unregister
  useLayoutEffect(() => {
    if (register === undefined || unregister === undefined) return undefined
    register(id, title, panelId)
    return () => unregister(id)
  }, [register, unregister, id, title, panelId])
  return { tabbed: tabs !== null, active: tabs?.active === id }
}

/** The props a tabbed panel's wrapper needs: its tab labels it, it is hidden unless selected. */
export const tabPanelProps = (id: string, panelId: string, active: boolean) =>
  ({
    id: panelId,
    role: 'tabpanel' as const,
    'aria-labelledby': tabId(id),
    hidden: !active,
  })

function readSelected(): string | null {
  try {
    return localStorage.getItem(PANEL_TAB_KEY)
  } catch {
    return null
  }
}

interface Registered {
  readonly title: string
  readonly panelId: string
}

export function PanelStack({ children }: { readonly children: ReactNode }): React.JSX.Element {
  const layout = usePanelLayout()
  const [registered, setRegistered] = useState<Readonly<Record<string, Registered>>>({})
  const [selected, setSelected] = useState<string | null>(readSelected)

  const register = useCallback((id: string, title: string, panelId: string) => {
    setRegistered((previous) => {
      const current = previous[id]
      return current !== undefined && current.title === title && current.panelId === panelId
        ? previous
        : { ...previous, [id]: { title, panelId } }
    })
  }, [])
  const unregister = useCallback((id: string) => {
    setRegistered((previous) => {
      if (!(id in previous)) return previous
      const { [id]: _removed, ...rest } = previous
      return rest
    })
  }, [])

  const ids = useMemo(() => {
    const rank = (id: string): number => {
      const index = PANEL_TAB_ORDER.indexOf(id)
      return index < 0 ? PANEL_TAB_ORDER.length : index
    }
    return Object.keys(registered).sort((a, b) => rank(a) - rank(b))
  }, [registered])
  // A remembered tab that is not on the page now (no social policy this game) shows the first one without forgetting the choice.
  const active = selected !== null && ids.includes(selected) ? selected : (ids[0] ?? null)

  const select = useCallback((id: string) => {
    setSelected(id)
    try {
      localStorage.setItem(PANEL_TAB_KEY, id)
    } catch {}
  }, [])

  const tabbed = layout === 'tabs'
  const context = useMemo<PanelTabsContextValue | null>(
    () => (tabbed ? { active, register, unregister } : null),
    [tabbed, active, register, unregister],
  )

  return (
    <PanelTabsContext.Provider value={context}>
      <div className={tabbed ? 'panel-stack panel-stack-tabs' : 'panel-stack'}>
        {tabbed && ids.length > 0 && (
          <div className="panel-tabs" role="tablist" aria-label="Game panels">
            {ids.map((id) => {
              const selectedTab = id === active
              return (
                <button
                  key={id}
                  id={tabId(id)}
                  type="button"
                  role="tab"
                  aria-selected={selectedTab}
                  aria-controls={registered[id]?.panelId ?? defaultTabPanelId(id)}
                  tabIndex={selectedTab ? 0 : -1}
                  className={`panel-tab${selectedTab ? ' active' : ''}`}
                  onClick={() => select(id)}
                  onKeyDown={handleTabKeyDown}
                >
                  {registered[id]?.title ?? id}
                </button>
              )
            })}
          </div>
        )}
        {children}
      </div>
    </PanelTabsContext.Provider>
  )
}
