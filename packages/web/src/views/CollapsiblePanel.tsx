import type { ReactNode } from 'react'

import { tabPanelProps, defaultTabPanelId, usePanelTab } from './PanelStack.js'
import { usePanelOpen } from './usePanelOpen.js'

interface Props {
  readonly id: string
  readonly title: string
  readonly defaultOpen?: boolean
  readonly className?: string
  /** The label of the panel's tab when the stack shows tabs (#423), where `title` is too long. */
  readonly tabTitle?: string
  readonly children: ReactNode
}

/**
 * A panel whose open state is remembered across a page reload, keyed by
 * `id` in `localStorage` (issue #71; see `usePanelOpen`). `defaultOpen` is only
 * the fallback for the first time a given `id` is ever seen on this browser.
 *
 * Inside a `PanelStack` that shows tabs (#423) it is a tab panel instead: no heading, no collapsing.
 */
export function CollapsiblePanel({
  id,
  title,
  defaultOpen = false,
  className = '',
  tabTitle,
  children,
}: Props): React.JSX.Element {
  const [open, setOpen] = usePanelOpen(id, defaultOpen)
  const contentId = `${id}-content`
  const tab = usePanelTab(id, tabTitle ?? title)

  // One element tree in both layouts, so a panel keeps its state (a half-written message) when the layout changes.
  // A tab is the panel's heading: with tabs the heading and the collapse toggle are hidden, and the content is open.
  return (
    <section
      className={`panel collapsible-panel ${className}`.trim()}
      {...(tab.tabbed ? tabPanelProps(id, defaultTabPanelId(id), tab.active) : {})}
    >
      <h2 className="collapsible-heading" hidden={tab.tabbed}>
        <button
          type="button"
          className="collapsible-toggle"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen(!open)}
        >
          <span>{title}</span>
          <span className="collapsible-indicator" aria-hidden="true">
            {open ? '−' : '+'}
          </span>
        </button>
      </h2>
      <div id={contentId} className="collapsible-content" hidden={!tab.tabbed && !open}>
        {children}
      </div>
    </section>
  )
}
