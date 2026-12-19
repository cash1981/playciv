// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'

import { DEFAULT_DISPLAY_SETTINGS, DISPLAY_SETTINGS_KEY, saveDisplaySettings } from '../lib/displaySettings.js'
import { DisplaySettings, useDisplaySettings } from './DisplaySettings.js'

function Harness({ autoZoom = 0.65, focusBlocked = false }: { readonly autoZoom?: number; readonly focusBlocked?: boolean }): React.JSX.Element {
  const { settings, setSettings, reset } = useDisplaySettings()
  const [focus, setFocus] = useState(false)
  return (
    <>
      <p data-testid="settings">{JSON.stringify(settings)}</p>
      <p data-testid="focus">{String(focus)}</p>
      <DisplaySettings
        settings={settings}
        autoZoom={autoZoom}
        focus={focus}
        focusBlocked={focusBlocked}
        onFocusChange={setFocus}
        onChange={setSettings}
        onReset={reset}
      />
    </>
  )
}

const stored = (): unknown => JSON.parse(localStorage.getItem(DISPLAY_SETTINGS_KEY) ?? 'null')
const shown = (): unknown => JSON.parse(screen.getByTestId('settings').textContent ?? 'null')
const openPanel = (): HTMLElement => {
  fireEvent.click(screen.getByRole('button', { name: 'Display settings' }))
  return screen.getByRole('dialog', { name: 'Display settings' })
}

function stubMatchMedia(matches: boolean): void {
  vi.stubGlobal('matchMedia', () => ({ matches }))
}

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  document.documentElement.style.removeProperty('--app-max-width')
  vi.unstubAllGlobals()
})

describe('DisplaySettings', () => {
  it('is closed until the gear is pressed, and the gear says what it opens', () => {
    render(<Harness />)
    const gear = screen.getByRole('button', { name: 'Display settings' })
    expect(gear.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(gear)
    expect(gear.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('dialog', { name: 'Display settings' }).getAttribute('aria-modal')).toBe('true')
  })

  it('offers three range sliders with labels, ranges and live readouts', () => {
    render(<Harness />)
    const dialog = within(openPanel())
    const zoom = dialog.getByLabelText('Map zoom') as HTMLInputElement
    const icons = dialog.getByLabelText('Status icon size') as HTMLInputElement
    const width = dialog.getByLabelText('Status panel width') as HTMLInputElement
    for (const slider of [zoom, icons, width]) expect(slider.type).toBe('range')
    expect([zoom.min, zoom.max, zoom.step]).toEqual(['0.25', '1.5', '0.05'])
    expect([icons.min, icons.max, icons.step]).toEqual(['0.7', '1.5', '0.05'])
    expect([width.min, width.max, width.step]).toEqual(['14', '24', '0.5'])
    expect(zoom.getAttribute('aria-valuetext')).toBe('65 %')
    expect(icons.getAttribute('aria-valuetext')).toBe('100 %')
    expect(width.getAttribute('aria-valuetext')).toBe('16.5 rem')

    fireEvent.change(icons, { target: { value: '1.3' } })
    fireEvent.change(width, { target: { value: '21' } })
    expect(dialog.getByText('130 %')).toBeTruthy()
    expect(dialog.getByText('21 rem')).toBeTruthy()
  })

  it('the sliders change the settings and save them', () => {
    render(<Harness />)
    const dialog = within(openPanel())
    fireEvent.click(dialog.getByRole('switch', { name: 'Auto' }))
    fireEvent.change(dialog.getByLabelText('Map zoom'), { target: { value: '0.8' } })
    fireEvent.change(dialog.getByLabelText('Status icon size'), { target: { value: '1.2' } })
    fireEvent.change(dialog.getByLabelText('Status panel width'), { target: { value: '19.5' } })
    const expected = { ...DEFAULT_DISPLAY_SETTINGS, mapZoom: 0.8, iconScale: 1.2, sidebarWidth: 19.5 }
    expect(shown()).toEqual(expected)
    expect(stored()).toEqual(expected)
  })

  it('reads what an earlier visit saved', () => {
    localStorage.setItem(DISPLAY_SETTINGS_KEY, '{"mapZoom":0.5,"iconScale":1.4,"sidebarWidth":22,"showLabels":false}')
    render(<Harness />)
    expect(shown()).toEqual({ ...DEFAULT_DISPLAY_SETTINGS, mapZoom: 0.5, iconScale: 1.4, sidebarWidth: 22, showLabels: false })
    const dialog = within(openPanel())
    expect((dialog.getByLabelText('Status icon size') as HTMLInputElement).value).toBe('1.4')
    // An explicit off is respected, not replaced by the default.
    expect((dialog.getByRole('switch', { name: 'Show labels' }) as HTMLInputElement).checked).toBe(false)
    expect((dialog.getByRole('switch', { name: 'Auto' }) as HTMLInputElement).checked).toBe(false)
  })

  it('Auto disables the zoom slider and shows the fitted zoom; turning it off keeps that zoom', () => {
    render(<Harness autoZoom={0.65} />)
    const dialog = within(openPanel())
    const zoom = dialog.getByLabelText('Map zoom') as HTMLInputElement
    const auto = dialog.getByRole('switch', { name: 'Auto' }) as HTMLInputElement
    expect(auto.checked).toBe(true)
    expect(zoom.disabled).toBe(true)
    expect(zoom.value).toBe('0.65')

    fireEvent.click(auto)
    expect(zoom.disabled).toBe(false)
    expect(shown()).toMatchObject({ mapZoom: 0.65 })

    fireEvent.change(zoom, { target: { value: '1.1' } })
    fireEvent.click(auto)
    expect(zoom.disabled).toBe(true)
    expect(shown()).toMatchObject({ mapZoom: 'auto' })
  })

  it('Reset to defaults restores every setting and the saved copy', () => {
    localStorage.setItem(DISPLAY_SETTINGS_KEY, '{"mapZoom":0.5,"iconScale":1.4,"sidebarWidth":22,"showLabels":false}')
    render(<Harness />)
    const dialog = within(openPanel())
    expect((dialog.getByRole('switch', { name: 'Show labels' }) as HTMLInputElement).checked).toBe(false)
    fireEvent.click(dialog.getByRole('button', { name: 'Reset to defaults' }))
    const defaults = DEFAULT_DISPLAY_SETTINGS
    expect(shown()).toEqual(defaults)
    expect(stored()).toEqual(defaults)
    expect((dialog.getByRole('switch', { name: 'Auto' }) as HTMLInputElement).checked).toBe(true)
    expect((dialog.getByRole('switch', { name: 'Show labels' }) as HTMLInputElement).checked).toBe(true)
  })

  it('Icons per row is a 1-4 slider that Auto disables; turning Auto off starts from what is shown, and it saves', () => {
    render(<Harness />)
    const dialog = within(openPanel())
    const columns = dialog.getByLabelText('Icons per row') as HTMLInputElement
    const auto = dialog.getByRole('switch', { name: 'Auto columns' }) as HTMLInputElement
    expect([columns.min, columns.max, columns.step]).toEqual(['1', '4', '1'])
    expect(auto.checked).toBe(true)
    expect(columns.disabled).toBe(true)
    expect(columns.getAttribute('aria-valuetext')).toBe('Auto')
    expect(auto.getAttribute('aria-describedby')).toBe(
      dialog.getByText('As many per row as the width and icon size allow').id,
    )

    // No sidebar is mounted here, so it starts from the most there can be.
    fireEvent.click(auto)
    expect(columns.disabled).toBe(false)
    expect(shown()).toMatchObject({ sidebarColumns: 4 })
    fireEvent.change(columns, { target: { value: '2' } })
    expect(columns.getAttribute('aria-valuetext')).toBe('2')
    expect(shown()).toMatchObject({ sidebarColumns: 2 })
    expect(stored()).toMatchObject({ sidebarColumns: 2 })

    fireEvent.click(auto)
    expect(shown()).toMatchObject({ sidebarColumns: 'auto' })
    expect(stored()).toMatchObject({ sidebarColumns: 'auto' })
  })

  it('Reset to defaults gives icons per row back to Auto', () => {
    localStorage.setItem(DISPLAY_SETTINGS_KEY, '{"sidebarColumns":3}')
    render(<Harness />)
    fireEvent.click(within(openPanel()).getByRole('button', { name: 'Reset to defaults' }))
    expect(shown()).toMatchObject({ sidebarColumns: 'auto' })
  })

  it('Show labels is a switch that is on by default, has a help sentence, toggles and saves', () => {
    render(<Harness />)
    const dialog = within(openPanel())
    const labels = dialog.getByRole('switch', { name: 'Show labels' }) as HTMLInputElement
    expect(labels.checked).toBe(true)
    expect(labels.getAttribute('aria-describedby')).toBe(
      dialog.getByText('Name every status value above its icon instead of waiting for a tooltip').id,
    )

    fireEvent.click(labels)
    expect(labels.checked).toBe(false)
    expect(shown()).toMatchObject({ showLabels: false })
    expect(stored()).toMatchObject({ showLabels: false })

    fireEvent.click(labels)
    expect(labels.checked).toBe(true)
    expect(stored()).toMatchObject({ showLabels: true })
  })

  it('Show labels keeps the other settings, and they keep it', () => {
    render(<Harness />)
    const dialog = within(openPanel())
    fireEvent.click(dialog.getByRole('switch', { name: 'Show labels' }))
    fireEvent.change(dialog.getByLabelText('Status icon size'), { target: { value: '1.3' } })
    expect(shown()).toMatchObject({ mapZoom: 'auto', iconScale: 1.3, sidebarWidth: 16.5, showLabels: false })
  })

  it('Escape closes the panel and returns focus to the gear', () => {
    render(<Harness />)
    const gear = screen.getByRole('button', { name: 'Display settings' })
    gear.focus()
    const dialog = openPanel()
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBe(document.activeElement)
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(gear)
  })

  it('the Close button closes the panel and returns focus to the gear', () => {
    render(<Harness />)
    const dialog = openPanel()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Display settings' }))
  })

  it('a tap outside closes it on the click, a tap inside does not', () => {
    render(<Harness />)
    const dialog = openPanel()
    const backdrop = dialog.parentElement as HTMLElement
    const slider = within(dialog).getByLabelText('Status icon size')
    fireEvent.pointerDown(slider)
    fireEvent.click(slider)
    fireEvent.pointerDown(dialog)
    fireEvent.click(dialog)
    expect(screen.queryByRole('dialog')).not.toBeNull()
    // Nothing happens on the press itself, so the tap cannot also act on what is underneath.
    fireEvent.pointerDown(backdrop)
    expect(screen.queryByRole('dialog')).not.toBeNull()
    fireEvent.click(backdrop)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Display settings' }))
  })

  it('a slider drag that ends over the backdrop does not close it', () => {
    render(<Harness />)
    const dialog = openPanel()
    // The click after such a drag is dispatched to the common ancestor: the backdrop.
    fireEvent.pointerDown(within(dialog).getByLabelText('Status icon size'))
    fireEvent.click(dialog.parentElement as HTMLElement)
    expect(screen.queryByRole('dialog')).not.toBeNull()
    // And a stray click that was not preceded by a press on the backdrop closes nothing.
    fireEvent.click(dialog.parentElement as HTMLElement)
    expect(screen.queryByRole('dialog')).not.toBeNull()
  })

  it('Escape works when focus has fallen to the page body, and returns focus to the gear', () => {
    render(<Harness />)
    openPanel()
    ;(document.activeElement as HTMLElement).blur()
    expect(document.activeElement).toBe(document.body)
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => {
      document.dispatchEvent(event)
    })
    expect(event.defaultPrevented).toBe(true)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Display settings' }))
  })

  it('stops listening for keys once it is closed', () => {
    render(<Harness />)
    const dialog = openPanel()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })

  it('a click on text in the sheet keeps focus inside the dialog', () => {
    render(<Harness />)
    const dialog = openPanel()
    expect(dialog.tabIndex).toBe(-1)
    dialog.focus()
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  it('keeps Tab inside the panel, wrapping from the last control to the first and back', () => {
    render(<Harness />)
    const dialog = within(openPanel())
    const close = dialog.getByRole('button', { name: 'Close' })
    const reset = dialog.getByRole('button', { name: 'Reset to defaults' })
    reset.focus()
    fireEvent.keyDown(reset, { key: 'Tab' })
    expect(document.activeElement).toBe(close)
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(reset)
  })

  it('Tab and Shift+Tab with focus on the sheet itself stay inside the panel', () => {
    render(<Harness />)
    const dialog = openPanel()
    const inDialog = within(dialog)
    dialog.focus()
    expect(document.activeElement).toBe(dialog)
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(inDialog.getByRole('button', { name: 'Reset to defaults' }))
    dialog.focus()
    fireEvent.keyDown(dialog, { key: 'Tab' })
    expect(document.activeElement).toBe(inDialog.getByRole('button', { name: 'Close' }))
  })

  it('Tab from the page body lands inside the sheet', () => {
    render(<Harness />)
    const dialog = within(openPanel())
    ;(document.activeElement as HTMLElement).blur()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(dialog.getByRole('button', { name: 'Close' }))
    ;(document.activeElement as HTMLElement).blur()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(dialog.getByRole('button', { name: 'Reset to defaults' }))
  })

  it('arrow keys on a slider do not reach the board', () => {
    const onDocumentKey = vi.fn()
    document.addEventListener('keydown', onDocumentKey)
    try {
      render(<Harness />)
      const slider = within(openPanel()).getByLabelText('Status icon size')
      fireEvent.keyDown(slider, { key: 'ArrowRight' })
      expect(onDocumentKey).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener('keydown', onDocumentKey)
    }
  })

  it('arrow keys with focus on the page body do not reach the board either', () => {
    const onDocumentKey = vi.fn()
    document.addEventListener('keydown', onDocumentKey)
    try {
      render(<Harness />)
      openPanel()
      ;(document.activeElement as HTMLElement).blur()
      fireEvent.keyDown(document, { key: 'ArrowLeft' })
      expect(onDocumentKey).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener('keydown', onDocumentKey)
    }
  })

  it('leaves the width slider usable on a wide screen', () => {
    stubMatchMedia(false)
    render(<Harness />)
    const dialog = within(openPanel())
    expect((dialog.getByLabelText('Status panel width') as HTMLInputElement).disabled).toBe(false)
    expect(dialog.queryByText(/fills the width/)).toBeNull()
  })

  it('disables the width slider with a note where the sidebar is stacked and full width', () => {
    stubMatchMedia(true)
    render(<Harness />)
    const dialog = within(openPanel())
    const width = dialog.getByLabelText('Status panel width') as HTMLInputElement
    expect(width.disabled).toBe(true)
    expect(width.getAttribute('aria-describedby')).toBe(dialog.getByText(/fills the width/).id)
  })

  it('follows the viewport while the panel is open', () => {
    stubMatchMedia(false)
    render(<Harness />)
    const width = within(openPanel()).getByLabelText('Status panel width') as HTMLInputElement
    expect(width.disabled).toBe(false)
    stubMatchMedia(true)
    fireEvent(window, new Event('resize'))
    expect(width.disabled).toBe(true)
  })

  it('Board height and Page width are sliders that Auto disables; turning Auto off starts from what Auto stands for, and they save', () => {
    stubMatchMedia(false)
    render(<Harness />)
    const dialog = within(openPanel())
    const height = dialog.getByLabelText('Board height') as HTMLInputElement
    const heightAuto = dialog.getByRole('switch', { name: 'Auto height' }) as HTMLInputElement
    const page = dialog.getByLabelText('Page width') as HTMLInputElement
    const pageAuto = dialog.getByRole('switch', { name: 'Auto width' }) as HTMLInputElement
    expect([height.min, height.max, height.step]).toEqual(['50', '100', '5'])
    expect([page.min, page.max, page.step]).toEqual(['60', '100', '1'])
    for (const [slider, auto] of [[height, heightAuto], [page, pageAuto]] as const) {
      expect(auto.checked).toBe(true)
      expect(slider.disabled).toBe(true)
      expect(slider.getAttribute('aria-valuetext')).toBe('Auto')
    }
    expect(height.value).toBe('80')
    expect(page.value).toBe('94')

    fireEvent.click(heightAuto)
    fireEvent.click(pageAuto)
    expect(shown()).toMatchObject({ boardHeight: 80, pageWidth: 94 })
    fireEvent.change(height, { target: { value: '95' } })
    fireEvent.change(page, { target: { value: '99' } })
    expect(height.getAttribute('aria-valuetext')).toBe('95 %')
    expect(page.getAttribute('aria-valuetext')).toBe('99 %')
    expect(shown()).toMatchObject({ boardHeight: 95, pageWidth: 99 })
    expect(stored()).toMatchObject({ boardHeight: 95, pageWidth: 99 })
    expect(document.documentElement.style.getPropertyValue('--app-max-width')).toBe('max(1200px, 99vw)')

    fireEvent.click(heightAuto)
    fireEvent.click(pageAuto)
    expect(shown()).toMatchObject({ boardHeight: 'auto', pageWidth: 'auto' })
    expect(document.documentElement.style.getPropertyValue('--app-max-width')).toBe('')
  })

  it('says why Board height and Page width do nothing on a phone and on a window narrower than the page minimum', () => {
    stubMatchMedia(true)
    render(<Harness />)
    const dialog = within(openPanel())
    fireEvent.click(dialog.getByRole('switch', { name: 'Auto height' }))
    fireEvent.click(dialog.getByRole('switch', { name: 'Auto width' }))
    const height = dialog.getByLabelText('Board height') as HTMLInputElement
    const page = dialog.getByLabelText('Page width') as HTMLInputElement
    expect(height.disabled).toBe(true)
    expect(page.disabled).toBe(true)
    expect(height.getAttribute('aria-describedby')).toBe(dialog.getByText(/keeps its own height/).id)
    expect(page.getAttribute('aria-describedby')).toBe(dialog.getByText(/always uses its full width/).id)
  })

  it('leaves them usable on a wide, tall screen', () => {
    stubMatchMedia(false)
    render(<Harness />)
    const dialog = within(openPanel())
    fireEvent.click(dialog.getByRole('switch', { name: 'Auto height' }))
    fireEvent.click(dialog.getByRole('switch', { name: 'Auto width' }))
    expect((dialog.getByLabelText('Board height') as HTMLInputElement).disabled).toBe(false)
    expect((dialog.getByLabelText('Page width') as HTMLInputElement).disabled).toBe(false)
    expect(dialog.queryByText(/keeps its own height/)).toBeNull()
  })

  it('in focus mode, Auto board height says it fills the window, and turning Auto off keeps that (100 %)', () => {
    stubMatchMedia(false)
    render(<Harness />)
    const dialog = within(openPanel())
    expect(dialog.getByText('80 % of the window height')).toBeTruthy()
    fireEvent.click(dialog.getByRole('switch', { name: 'Focus mode' }))
    expect(dialog.getByText('Fills the window in focus mode')).toBeTruthy()
    expect((dialog.getByLabelText('Board height') as HTMLInputElement).value).toBe('100')
    fireEvent.click(dialog.getByRole('switch', { name: 'Auto height' }))
    expect(shown()).toMatchObject({ boardHeight: 100 })
    fireEvent.change(dialog.getByLabelText('Board height'), { target: { value: '70' } })
    expect(shown()).toMatchObject({ boardHeight: 70 })
  })

  it('on a phone, focus mode does not change what Auto board height says', () => {
    stubMatchMedia(true)
    render(<Harness />)
    const dialog = within(openPanel())
    fireEvent.click(dialog.getByRole('switch', { name: 'Focus mode' }))
    expect(dialog.getByText('80 % of the window height')).toBeTruthy()
    expect(dialog.queryByText('Fills the window in focus mode')).toBeNull()
  })

  it('Fit height too is off by default, only works with Auto zoom on a wide screen, and saves', () => {
    stubMatchMedia(false)
    render(<Harness />)
    const dialog = within(openPanel())
    const fit = dialog.getByRole('switch', { name: 'Fit height too' }) as HTMLInputElement
    expect(fit.checked).toBe(false)
    expect(fit.disabled).toBe(false)
    fireEvent.click(fit)
    expect(shown()).toMatchObject({ fitHeight: true })
    expect(stored()).toMatchObject({ fitHeight: true })

    // A manual zoom has nothing to fit.
    fireEvent.click(dialog.getByRole('switch', { name: 'Auto' }))
    expect(fit.disabled).toBe(true)
    expect(fit.getAttribute('aria-describedby')).toBe(dialog.getByText('Only with Auto zoom.').id)
  })

  it('Fit height too is disabled with a note where the page scrolls (stacked layout)', () => {
    stubMatchMedia(true)
    render(<Harness />)
    const dialog = within(openPanel())
    const fit = dialog.getByRole('switch', { name: 'Fit height too' }) as HTMLInputElement
    expect(fit.disabled).toBe(true)
    expect(fit.getAttribute('aria-describedby')).toBe(dialog.getByText(/only fits the width/).id)
  })

  it('Focus mode is a switch that reports to the board, is not saved, and is not touched by Reset', () => {
    render(<Harness />)
    const dialog = within(openPanel())
    const focus = dialog.getByRole('switch', { name: 'Focus mode' }) as HTMLInputElement
    expect(focus.checked).toBe(false)
    fireEvent.click(focus)
    expect(screen.getByTestId('focus').textContent).toBe('true')
    expect(focus.checked).toBe(true)
    expect(JSON.stringify(shown())).not.toContain('focus')
    expect(localStorage.getItem(DISPLAY_SETTINGS_KEY) ?? '').not.toContain('focus')
    fireEvent.click(dialog.getByRole('button', { name: 'Reset to defaults' }))
    expect(screen.getByTestId('focus').textContent).toBe('true')
    fireEvent.click(focus)
    expect(screen.getByTestId('focus').textContent).toBe('false')
  })

  it('keeps the page width Auto stands for current when the window is resized while the panel is open', () => {
    const innerWidth = window.innerWidth
    const resizeTo = (width: number): void => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
      fireEvent(window, new Event('resize'))
    }
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 2400 })
    try {
      stubMatchMedia(false)
      render(<Harness />)
      const dialog = within(openPanel())
      const page = dialog.getByLabelText('Page width') as HTMLInputElement
      // 2200 px of 2400 px is 92 %.
      expect(page.value).toBe('92')
      resizeTo(3000)
      expect(page.value).toBe('73')
      fireEvent.click(dialog.getByRole('switch', { name: 'Auto width' }))
      expect(shown()).toMatchObject({ pageWidth: 73 })
      fireEvent.click(dialog.getByRole('switch', { name: 'Auto width' }))
      // And back down: 94 % of 1800 px is under the cap.
      resizeTo(1800)
      expect(page.value).toBe('94')
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  it('Focus mode is disabled with a note while a square is being picked', () => {
    render(<Harness focusBlocked />)
    const dialog = within(openPanel())
    const focus = dialog.getByRole('switch', { name: 'Focus mode' }) as HTMLInputElement
    expect(focus.disabled).toBe(true)
    expect(focus.getAttribute('aria-describedby')).toBe(dialog.getByText('Not while you pick a square.').id)
  })

  it('Fit height too is also disabled on a short landscape phone that is not stacked', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('orientation: landscape') }))
    render(<Harness />)
    const dialog = within(openPanel())
    expect((dialog.getByRole('switch', { name: 'Fit height too' }) as HTMLInputElement).disabled).toBe(true)
    // The width slider is for the stacked layout only, so it stays usable.
    expect((dialog.getByLabelText('Status panel width') as HTMLInputElement).disabled).toBe(false)
  })

  it('turning Auto off for the page width keeps the page as wide as it is, including past the 2200 px cap', () => {
    const innerWidth = window.innerWidth
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 3000 })
    try {
      stubMatchMedia(false)
      render(<Harness />)
      const dialog = within(openPanel())
      fireEvent.click(dialog.getByRole('switch', { name: 'Auto width' }))
      // 2200 px of 3000 px is 73 %, not the 94 % that would make the page jump to 2820 px.
      expect(shown()).toMatchObject({ pageWidth: 73 })
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })

  it('Reset to defaults gives the layout settings back to Auto', () => {
    localStorage.setItem(DISPLAY_SETTINGS_KEY, '{"pageWidth":99,"boardHeight":95,"fitHeight":true}')
    render(<Harness />)
    expect(shown()).toMatchObject({ pageWidth: 99, boardHeight: 95, fitHeight: true })
    fireEvent.click(within(openPanel()).getByRole('button', { name: 'Reset to defaults' }))
    expect(shown()).toMatchObject({ pageWidth: 'auto', boardHeight: 'auto', fitHeight: false })
    expect(document.documentElement.style.getPropertyValue('--app-max-width')).toBe('')
  })

  it('applies a saved page width as soon as the settings are read', () => {
    localStorage.setItem(DISPLAY_SETTINGS_KEY, '{"pageWidth":96}')
    render(<Harness />)
    expect(document.documentElement.style.getPropertyValue('--app-max-width')).toBe('max(1200px, 96vw)')
  })

  it('works with storage blocked: the sliders still change the settings', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('blocked') },
    })
    render(<Harness />)
    fireEvent.change(within(openPanel()).getByLabelText('Status icon size'), { target: { value: '1.5' } })
    expect(shown()).toMatchObject({ iconScale: 1.5 })
  })

  it('Panel layout is Auto, Stacked or Tabs; it is Auto by default, saves, tells the page and is reset', () => {
    render(<Harness />)
    const dialog = within(openPanel())
    const group = dialog.getByRole('group', { name: 'Panel layout' })
    const radios = within(group).getAllByRole('radio') as HTMLInputElement[]
    expect(radios.map((radio) => radio.value)).toEqual(['auto', 'stacked', 'tabs'])
    expect(radios.map((radio) => radio.checked)).toEqual([true, false, false])
    expect(group.textContent).toContain('Auto is tabs on a wide window and the stack at 900 px and below')

    const heard = vi.fn()
    window.addEventListener('playciv:display-settings', heard)
    fireEvent.click(within(group).getByRole('radio', { name: 'Tabs' }))
    window.removeEventListener('playciv:display-settings', heard)
    expect(shown()).toMatchObject({ panelLayout: 'tabs' })
    expect(stored()).toMatchObject({ panelLayout: 'tabs' })
    expect(heard).toHaveBeenCalled()
    expect((within(group).getByRole('radio', { name: 'Tabs' }) as HTMLInputElement).checked).toBe(true)
    // The other settings are kept
    expect(stored()).toMatchObject({ mapZoom: 'auto', showLabels: true })

    fireEvent.click(within(group).getByRole('radio', { name: 'Stacked' }))
    expect(stored()).toMatchObject({ panelLayout: 'stacked' })
    fireEvent.click(dialog.getByRole('button', { name: 'Reset to defaults' }))
    expect(stored()).toMatchObject({ panelLayout: 'auto' })
  })

  it('reads the panel layout an earlier visit saved', () => {
    localStorage.setItem(DISPLAY_SETTINGS_KEY, JSON.stringify({ ...DEFAULT_DISPLAY_SETTINGS, panelLayout: 'tabs' }))
    render(<Harness />)
    const group = within(openPanel()).getByRole('group', { name: 'Panel layout' })
    expect((within(group).getByRole('radio', { name: 'Tabs' }) as HTMLInputElement).checked).toBe(true)
  })

  it('Floating chat is off by default, saves, emits, resets, and stays in sync with external updates', () => {
    render(<Harness />)
    const dialog = within(openPanel())
    const toggle = dialog.getByRole('switch', { name: 'Floating chat' }) as HTMLInputElement
    expect(toggle.checked).toBe(false)
    expect(dialog.getByText(/Keep Chat as a collapsible window/)).toBeTruthy()

    const heard = vi.fn()
    window.addEventListener('playciv:display-settings', heard)
    fireEvent.click(toggle)
    expect(shown()).toMatchObject({ floatingChat: true })
    expect(stored()).toMatchObject({ floatingChat: true })
    expect(heard).toHaveBeenCalledTimes(1)
    expect(toggle.checked).toBe(true)

    // External update (e.g. Chat's Dock button) updates the switch without re-emitting
    heard.mockClear()
    act(() => saveDisplaySettings({ ...DEFAULT_DISPLAY_SETTINGS, floatingChat: false }))
    expect(shown()).toMatchObject({ floatingChat: false })
    expect(toggle.checked).toBe(false)
    expect(heard).toHaveBeenCalledTimes(1)

    // Cross-tab storage update also syncs without re-emitting
    heard.mockClear()
    localStorage.setItem(DISPLAY_SETTINGS_KEY, JSON.stringify({ ...DEFAULT_DISPLAY_SETTINGS, floatingChat: true }))
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: DISPLAY_SETTINGS_KEY })) })
    expect(shown()).toMatchObject({ floatingChat: true })
    expect(toggle.checked).toBe(true)
    expect(heard).not.toHaveBeenCalled()

    fireEvent.click(toggle)
    expect(stored()).toMatchObject({ floatingChat: false })
    fireEvent.click(toggle)
    expect(stored()).toMatchObject({ floatingChat: true })
    fireEvent.click(dialog.getByRole('button', { name: 'Reset to defaults' }))
    expect(stored()).toMatchObject({ floatingChat: false })
    window.removeEventListener('playciv:display-settings', heard)
  })

  it('reads a saved floatingChat setting and disables the switch on phones', () => {
    localStorage.setItem(DISPLAY_SETTINGS_KEY, JSON.stringify({ ...DEFAULT_DISPLAY_SETTINGS, floatingChat: true }))
    stubMatchMedia(true)
    render(<Harness />)
    const dialog = within(openPanel())
    const toggle = dialog.getByRole('switch', { name: 'Floating chat' }) as HTMLInputElement
    expect(toggle.checked).toBe(true)
    expect(toggle.disabled).toBe(true)
    expect(dialog.getByText('On a phone Chat stays in the panels, so this has no effect.')).toBeTruthy()
  })
})
