// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_DISPLAY_SETTINGS, DISPLAY_SETTINGS_KEY, saveDisplaySettings } from '../lib/displaySettings.js'
import type { PanelLayoutSetting } from '../lib/displaySettings.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'
import { PANEL_TAB_KEY, PANEL_TAB_ORDER, PanelStack } from './PanelStack.js'
import { revealPanel } from '../lib/reveal.js'
import { PageShortcuts, goToHandItem, goToPanel } from './PhaseSummary.js'

const setLayout = (panelLayout: PanelLayoutSetting): void =>
  localStorage.setItem(DISPLAY_SETTINGS_KEY, JSON.stringify({ ...DEFAULT_DISPLAY_SETTINGS, panelLayout }))

/** A window of this width for `matchMedia('(max-width: 900px)')`. */
const windowWidth = (width: number): void => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: /max-width:\s*(\d+)px/.test(query) ? width <= Number(/max-width:\s*(\d+)px/.exec(query)?.[1]) : false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const panels = (): ReactNode => (
  <>
    <CollapsiblePanel id="log" title="Log" defaultOpen>
      <p>log text</p>
    </CollapsiblePanel>
    <CollapsiblePanel id="hand" title="Your hand (2)" defaultOpen>
      <p>hand text</p>
    </CollapsiblePanel>
    <CollapsiblePanel id="revealed" title="Revealed and Discarded Items (5)" tabTitle="Revealed (5)">
      <p>revealed text</p>
    </CollapsiblePanel>
    <CollapsiblePanel id="coins" title="Coins">
      <p>coins text</p>
    </CollapsiblePanel>
  </>
)

const tabLabels = (): (string | null)[] => screen.getAllByRole('tab').map((tab) => tab.textContent)
const visiblePanels = (): string[] =>
  screen
    .queryAllByRole('tabpanel')
    .filter((panel) => !panel.hidden)
    .map((panel) => panel.id)

describe('PanelStack stacked', () => {
  it('is the stack of collapsible panels, as before tabs existed, where matchMedia is missing (Auto)', () => {
    const { container } = render(<PanelStack>{panels()}</PanelStack>)
    expect(container.querySelector('.panel-stack')).not.toBeNull()
    expect(container.querySelector('.panel-stack-tabs')).toBeNull()
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.getByRole('button', { name: 'Log' }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('button', { name: 'Coins' }).getAttribute('aria-expanded')).toBe('false')
  })

  it('is the stack when Stacked is chosen on a wide window', () => {
    windowWidth(1600)
    setLayout('stacked')
    render(<PanelStack>{panels()}</PanelStack>)
    expect(screen.queryByRole('tablist')).toBeNull()
  })
})

describe('PanelStack with tabs', () => {
  it('puts the panels in the fixed order, shows only the first and gives the long titles a short tab', () => {
    setLayout('tabs')
    render(<PanelStack>{panels()}</PanelStack>)
    // Mounted as log, hand, revealed, coins; the row follows PANEL_TAB_ORDER
    expect(tabLabels()).toEqual(['Your hand (2)', 'Coins', 'Log', 'Revealed (5)'])
    expect(PANEL_TAB_ORDER.indexOf('hand')).toBeLessThan(PANEL_TAB_ORDER.indexOf('log'))
    expect(visiblePanels()).toEqual(['hand-tabpanel'])
    expect(screen.getByRole('tab', { name: 'Your hand (2)' }).getAttribute('aria-selected')).toBe('true')
    // No collapse buttons: the tab is the heading
    expect(screen.queryByRole('button', { name: 'Log' })).toBeNull()
    expect(screen.queryByRole('heading')).toBeNull()
  })

  it('shows the panel of the tab that is clicked, remembers it, and keeps the hidden ones mounted', () => {
    setLayout('tabs')
    render(<PanelStack>{panels()}</PanelStack>)
    fireEvent.click(screen.getByRole('tab', { name: 'Log' }))
    expect(visiblePanels()).toEqual(['log-tabpanel'])
    expect(localStorage.getItem(PANEL_TAB_KEY)).toBe('log')
    expect(screen.getByText('hand text')).toBeTruthy()
    expect(screen.getByText('hand text').closest('[role="tabpanel"]')?.hasAttribute('hidden')).toBe(true)
    // The tab names the panel it shows
    expect(screen.getByRole('tab', { name: 'Log' }).getAttribute('aria-controls')).toBe('log-tabpanel')
    expect(screen.getByRole('tabpanel', { name: 'Log' })).toBeTruthy()
  })

  it('opens on the tab chosen last time, and on the first one when that panel is not on the page', () => {
    setLayout('tabs')
    localStorage.setItem(PANEL_TAB_KEY, 'coins')
    const first = render(<PanelStack>{panels()}</PanelStack>)
    expect(visiblePanels()).toEqual(['coins-tabpanel'])
    first.unmount()

    localStorage.setItem(PANEL_TAB_KEY, 'social-policy')
    const { rerender } = render(<PanelStack>{panels()}</PanelStack>)
    expect(visiblePanels()).toEqual(['hand-tabpanel'])
    // Falling back does not forget the choice: the panel is selected again when it turns up
    expect(localStorage.getItem(PANEL_TAB_KEY)).toBe('social-policy')
    rerender(
      <PanelStack>
        {panels()}
        <CollapsiblePanel id="social-policy" title="Social policy">
          <p>policies</p>
        </CollapsiblePanel>
      </PanelStack>,
    )
    expect(visiblePanels()).toEqual(['social-policy-tabpanel'])
    expect(tabLabels()).toEqual(['Your hand (2)', 'Social policy', 'Coins', 'Log', 'Revealed (5)'])
  })

  it('drops the tab of a panel that leaves, and follows a title that changes', () => {
    setLayout('tabs')
    const Harness = (): React.JSX.Element => {
      const [show, setShow] = useState(true)
      const [count, setCount] = useState(2)
      return (
        <>
          <button type="button" onClick={() => setShow(false)}>hide</button>
          <button type="button" onClick={() => setCount(3)}>more</button>
          <PanelStack>
            <CollapsiblePanel id="hand" title={`Your hand (${count})`}><p>hand text</p></CollapsiblePanel>
            {show && <CollapsiblePanel id="wonders" title="Wonders in play (0)"><p>w</p></CollapsiblePanel>}
          </PanelStack>
        </>
      )
    }
    render(<Harness />)
    expect(tabLabels()).toEqual(['Your hand (2)', 'Wonders in play (0)'])
    fireEvent.click(screen.getByRole('button', { name: 'more' }))
    expect(tabLabels()).toEqual(['Your hand (3)', 'Wonders in play (0)'])
    fireEvent.click(screen.getByRole('tab', { name: 'Wonders in play (0)' }))
    fireEvent.click(screen.getByRole('button', { name: 'hide' }))
    expect(tabLabels()).toEqual(['Your hand (3)'])
    expect(visiblePanels()).toEqual(['hand-tabpanel'])
  })

  it('moves between the tabs with the arrow keys, Home and End', () => {
    setLayout('tabs')
    render(<PanelStack>{panels()}</PanelStack>)
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Your hand (2)' }), { key: 'ArrowRight' })
    expect(visiblePanels()).toEqual(['coins-tabpanel'])
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Coins' }), { key: 'End' })
    expect(visiblePanels()).toEqual(['revealed-tabpanel'])
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Revealed (5)' }), { key: 'Home' })
    expect(visiblePanels()).toEqual(['hand-tabpanel'])
    // Only the selected tab is in the tab order
    expect(screen.getAllByRole('tab').filter((tab) => tab.tabIndex === 0)).toHaveLength(1)
  })

  it('uses tabs on a wide window and the stack on a narrow one when the setting is Auto', () => {
    windowWidth(1600)
    const wide = render(<PanelStack>{panels()}</PanelStack>)
    expect(screen.getAllByRole('tab')).toHaveLength(4)
    wide.unmount()

    windowWidth(900)
    render(<PanelStack>{panels()}</PanelStack>)
    expect(screen.queryByRole('tab')).toBeNull()
  })

  it('switches when the setting changes or the window is resized, without remounting the panels', () => {
    windowWidth(1600)
    const Typing = (): React.JSX.Element => {
      const [text, setText] = useState('')
      return <input aria-label="draft" value={text} onChange={(event) => setText(event.target.value)} />
    }
    render(
      <PanelStack>
        <CollapsiblePanel id="hand" title="Your hand"><Typing /></CollapsiblePanel>
      </PanelStack>,
    )
    fireEvent.change(screen.getByLabelText('draft'), { target: { value: 'half a message' } })
    expect(screen.getAllByRole('tab')).toHaveLength(1)

    act(() => saveDisplaySettings({ ...DEFAULT_DISPLAY_SETTINGS, panelLayout: 'stacked' }))
    expect(screen.queryByRole('tab')).toBeNull()
    expect((screen.getByLabelText('draft') as HTMLInputElement).value).toBe('half a message')

    act(() => saveDisplaySettings({ ...DEFAULT_DISPLAY_SETTINGS, panelLayout: 'auto' }))
    expect(screen.getAllByRole('tab')).toHaveLength(1)
    windowWidth(600)
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(screen.queryByRole('tab')).toBeNull()
    expect((screen.getByLabelText('draft') as HTMLInputElement).value).toBe('half a message')
  })
})

describe('where the layout setting comes from', () => {
  it('follows the settings panel even where storage cannot be written', () => {
    windowWidth(1600)
    render(<PanelStack>{panels()}</PanelStack>)
    expect(screen.getAllByRole('tab')).toHaveLength(4)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    act(() => saveDisplaySettings({ ...DEFAULT_DISPLAY_SETTINGS, panelLayout: 'stacked' }))
    expect(screen.queryByRole('tab')).toBeNull()
    act(() => saveDisplaySettings({ ...DEFAULT_DISPLAY_SETTINGS, panelLayout: 'tabs' }))
    expect(screen.getAllByRole('tab')).toHaveLength(4)
  })

  it('follows another tab of the browser, which is only heard through the storage event', () => {
    windowWidth(1600)
    render(<PanelStack>{panels()}</PanelStack>)
    expect(screen.getAllByRole('tab')).toHaveLength(4)
    setLayout('stacked')
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: DISPLAY_SETTINGS_KEY }))
    })
    expect(screen.queryByRole('tab')).toBeNull()
    // A key that is not the settings is none of its business
    setLayout('tabs')
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'civ.something-else' }))
    })
    expect(screen.queryByRole('tab')).toBeNull()
  })

  it('does not read the saved settings again on a resize', () => {
    windowWidth(1600)
    render(<PanelStack>{panels()}</PanelStack>)
    const read = vi.spyOn(Storage.prototype, 'getItem')
    act(() => {
      window.dispatchEvent(new Event('resize'))
      window.dispatchEvent(new Event('resize'))
    })
    expect(read).not.toHaveBeenCalledWith(DISPLAY_SETTINGS_KEY)
  })
})

describe('going to a panel with tabs', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
  })
  afterEach(() => {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
  })

  it('selects the tab first, then scrolls to the row of tabs and focuses the tab', () => {
    vi.useFakeTimers()
    try {
      setLayout('tabs')
      const { container } = render(<PanelStack>{panels()}</PanelStack>)
      act(() => goToPanel('log'))
      act(() => {
        vi.runAllTimers()
      })
      expect(visiblePanels()).toEqual(['log-tabpanel'])
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
      expect(vi.mocked(Element.prototype.scrollIntoView).mock.instances[0]).toBe(container.querySelector('.panel-stack-tabs'))
      expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Log' }))
    } finally {
      vi.useRealTimers()
    }
  })

  it('selects the hand before it looks for a card in it', () => {
    vi.useFakeTimers()
    try {
      setLayout('tabs')
      localStorage.setItem(PANEL_TAB_KEY, 'log')
      render(
        <PanelStack>
          <CollapsiblePanel id="hand" title="Your hand"><button type="button" id="hand-item-7">card</button></CollapsiblePanel>
          <CollapsiblePanel id="log" title="Log"><p>log</p></CollapsiblePanel>
        </PanelStack>,
      )
      expect(visiblePanels()).toEqual(['log-tabpanel'])
      act(() => goToHandItem('7'))
      act(() => {
        vi.runAllTimers()
      })
      expect(visiblePanels()).toEqual(['hand-tabpanel'])
      expect(document.activeElement).toBe(document.getElementById('hand-item-7'))
    } finally {
      vi.useRealTimers()
    }
  })

  it('revealPanel selects the tab and scrolls to the target inside it, without touching the hidden collapse state', async () => {
    setLayout('tabs')
    const scrolled: Element[] = []
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this)
    }
    render(
      <PanelStack>
        <CollapsiblePanel id="battle" title="Battle"><p>battle</p></CollapsiblePanel>
        <CollapsiblePanel id="log" title="Log"><p id="votes">votes</p></CollapsiblePanel>
      </PanelStack>,
    )
    expect(visiblePanels()).toEqual(['battle-tabpanel'])
    revealPanel('log', 'votes')
    await Promise.resolve()
    expect(visiblePanels()).toEqual(['log-tabpanel'])
    expect(scrolled).toEqual([document.getElementById('votes')])
    // Neither panel's saved open state was flipped by a click on its hidden toggle
    expect(localStorage.getItem('civ.panel.log')).toBe('false')
    expect(localStorage.getItem('civ.panel.battle')).toBe('false')
    revealPanel('battle')
    await Promise.resolve()
    expect(visiblePanels()).toEqual(['battle-tabpanel'])
    expect(localStorage.getItem('civ.panel.battle')).toBe('false')
  })

  it('an automatic move does not take the viewer off their tab, and still scrolls when the panel is already shown', () => {
    vi.useFakeTimers()
    try {
      setLayout('tabs')
      render(<PanelStack>{panels()}</PanelStack>)
      act(() => goToPanel('log', true, true))
      act(() => {
        vi.runAllTimers()
      })
      expect(visiblePanels()).toEqual(['hand-tabpanel'])
      expect(localStorage.getItem(PANEL_TAB_KEY)).toBeNull()
      expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled()

      act(() => goToPanel('hand', false, true))
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('an automatic move in the stack scrolls as before', () => {
    render(<PanelStack>{panels()}</PanelStack>)
    goToPanel('log', true, true)
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it('still scrolls to a collapsed panel in the stack, as before', () => {
    render(<PanelStack>{panels()}</PanelStack>)
    goToPanel('coins')
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Coins' }))
  })
})

describe('the page shortcuts for the panels', () => {
  const buttons = (): (string | null)[] =>
    Array.from(screen.getByRole('navigation', { name: 'Go to' }).querySelectorAll('button')).map((button) => button.textContent)

  const page = (
    <>
      <PageShortcuts actions={false} />
      <PanelStack>
        <CollapsiblePanel id="chat-orders" title="Chat and orders"><p>chat</p></CollapsiblePanel>
        <CollapsiblePanel id="battle" title="Battle"><p>b</p></CollapsiblePanel>
        <CollapsiblePanel id="log" title="Log"><p>log</p></CollapsiblePanel>
        <CollapsiblePanel id="revealed" title="Revealed and Discarded Items (0)"><p>r</p></CollapsiblePanel>
      </PanelStack>
    </>
  )

  it('add a button for each panel that is on the page when the panels are stacked', () => {
    render(page)
    expect(buttons()).toEqual(['Board', 'Your cards', 'Tech tree', 'Chat and orders', 'Battle', 'Log', 'Revealed'])
  })

  it('leave the panels to the tab row when there are tabs', () => {
    setLayout('tabs')
    render(page)
    expect(buttons()).toEqual(['Board', 'Your cards', 'Tech tree'])
    expect(tabLabels()).toEqual(['Chat and orders', 'Battle', 'Log', 'Revealed and Discarded Items (0)'])
  })

  it('go to the panel, opening a collapsed one first', () => {
    Element.prototype.scrollIntoView = vi.fn()
    try {
      render(page)
      fireEvent.click(within(screen.getByRole('navigation', { name: 'Go to' })).getByRole('button', { name: 'Battle' }))
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(document.querySelector('[aria-controls="battle-content"]'))
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })
})
