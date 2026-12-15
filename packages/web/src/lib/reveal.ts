/**
 * Scrolls to a collapsible panel, opening it first if it is collapsed: hidden
 * content is not on the page, so the panel's toggle is clicked and the scroll
 * waits for React to show the content. Smooth unless the player asks for reduced
 * motion. `targetId` names an element inside the panel to scroll to instead.
 *
 * When the panels are tabs (#423) the panel has a tab and no usable toggle: the
 * tab is selected instead (a hidden toggle is never clicked, it would flip the
 * saved collapsed state) and the scroll waits for the panel to be shown.
 */
export function revealPanel(panelId: string, targetId?: string): void {
  const toggle = document.querySelector<HTMLElement>(`[aria-controls="${panelId}-content"]`)
  const tab = document.getElementById(`${panelId}-tab`)
  const tabbed = tab?.getAttribute('role') === 'tab'
  const unselected = tabbed && tab?.getAttribute('aria-selected') !== 'true'
  const collapsed = !tabbed && toggle?.getAttribute('aria-expanded') === 'false'
  if (unselected) tab?.click()
  if (collapsed) toggle?.click()
  const show = (): void => {
    const target =
      (targetId === undefined ? null : document.getElementById(targetId)) ?? toggle?.closest('section') ?? null
    const reduced =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target?.scrollIntoView?.({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
  }
  if (collapsed || unselected) queueMicrotask(show)
  else show()
}
