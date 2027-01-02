// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import {
  BOARD_ASSETS,
  SQUARE_SIZE,
  TILE_SQUARES,
  areaBandTop,
  boardHeight,
  boardWidth,
  createBoard,
  createBoardForPlayers,
  findBoardAsset,
  mapTop,
  slotOrigin,
  tileTerrainGrid,
  wondersArea,
} from '@civ/engine'
import type { Terrain } from '@civ/engine'
import type { BoardAsset, BoardPiece, MovementPlayer, PlayerView } from '@civ/engine'

import type { GameRevisionView } from '../lib/api.js'
import { ACTION_CANCELLED, ApiError, api } from '../lib/api.js'
import { DISPLAY_SETTINGS_KEY } from '../lib/displaySettings.js'

import { BoardPalette, BoardView, fittingBoardZoom, fittingBoardZoomToBox, groupBuildings } from './BoardView.js'
import {
  GlobalReplayBar,
  loadConsistentLive,
  loadHistoricalIfCurrent,
  refreshBeforeLive,
} from './GameView.js'

const piece = (assetId: string, id: string): BoardPiece => ({
  id,
  assetId,
  path: 'buildings/academy.png',
  label: 'Academy',
  category: 'building',
  x: 0,
  y: 0,
  width: 1,
  height: 1,
  rotation: 0,
  placedBy: null,
})

// Display settings are kept in localStorage; start every test from the defaults.
beforeEach(() => {
  localStorage.clear()
})
afterEach(() => {
  cleanup()
})

/** Sets the map zoom the way a player does: through the Display settings panel, which is closed again after. */
function setZoom(value: number | 'auto'): void {
  fireEvent.click(screen.getByRole('button', { name: 'Display settings' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Display settings' }))
  const auto = dialog.getByRole('switch', { name: 'Auto' }) as HTMLInputElement
  if (value === 'auto') {
    if (!auto.checked) fireEvent.click(auto)
  } else {
    if (auto.checked) fireEvent.click(auto)
    fireEvent.change(dialog.getByLabelText('Map zoom'), { target: { value: String(value) } })
  }
  fireEvent.click(dialog.getByRole('button', { name: 'Close' }))
}

describe('BoardView area colours (issue #347)', () => {
  it('fills a player area with the player colour and the Wonders area with the wonder accent', () => {
    const area = { x: 0, y: 0, width: 100, height: 100 }
    const { container } = render(
      <BoardView
        gameId="game"
        board={createBoard()}
        numOfPlayers={2}
        areas={[
          { playerId: 'p1', username: 'Anna', color: 'Yellow', ...area },
          { playerId: '__wonders__', username: 'Wonders', color: null, ...area },
        ]}
        busy={false}
        run={async () => undefined}
      />,
    )
    const [player, wonders] = Array.from(container.querySelectorAll<HTMLElement>('.board-area'))
    expect(player?.style.background).toBe('yellow')
    expect(wonders?.style.background).toBe('var(--wonder-accent)')
    cleanup()
  })
})

describe('BoardView zoom', () => {
  it('chooses the largest fitting step and caps automatic zoom at 100%', () => {
    expect(fittingBoardZoom(1000, 1200)).toBe(1)
    expect(fittingBoardZoom(1000, 900)).toBe(0.8)
    expect(fittingBoardZoom(1000, 250)).toBe(0.3)
  })

  it('responds to width changes and leaves manual zoom alone', () => {
    const board = createBoard()
    const { container } = render(
      <BoardView gameId="game" board={board} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} />,
    )
    const scroll = container.querySelector('.board-scroll')
    const frame = container.querySelector('.board-frame')
    const surface = container.querySelector('.board-surface')
    if (!(scroll instanceof HTMLElement) || !(frame instanceof HTMLElement) || !(surface instanceof HTMLElement)) throw new Error('board missing')
    let availableWidth = boardWidth(board) + 100
    Object.defineProperty(scroll, 'clientWidth', { configurable: true, get: () => availableWidth })
    fireEvent(window, new Event('resize'))
    expect(surface.style.width).toBe(`${boardWidth(board)}px`)
    expect(parseFloat(frame.style.width)).toBe(parseFloat(surface.style.width) + 28)

    availableWidth = boardWidth(board) * 0.55
    fireEvent(window, new Event('resize'))
    expect(surface.style.width).toBe(`${boardWidth(board) * 0.5}px`)
    expect(parseFloat(frame.style.width)).toBe(parseFloat(surface.style.width) + 28)

    setZoom(1)
    expect(surface.style.width).toBe(`${boardWidth(board)}px`)
    availableWidth = boardWidth(board) * 0.38
    fireEvent(window, new Event('resize'))
    expect(surface.style.width).toBe(`${boardWidth(board)}px`)
    setZoom('auto')
    expect(surface.style.width).toBe(`${boardWidth(board) * 0.3}px`)
    cleanup()
  })

  it('replaces the Zoom dropdown with a readout and the Display settings gear', () => {
    render(<BoardView gameId="game" board={createBoard()} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} />)
    expect(screen.queryByLabelText('Zoom')).toBeNull()
    expect(screen.getByTestId('zoom-readout').textContent).toMatch(/^Zoom \d+ % \(auto\)$/)
    setZoom(0.65)
    expect(screen.getByTestId('zoom-readout').textContent).toBe('Zoom 65 %')
  })

  it('shows the fitted zoom on the disabled slider while Auto is on, and keeps it when Auto is switched off', () => {
    const board = createBoard()
    const { container } = render(
      <BoardView gameId="game" board={board} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} />,
    )
    const scroll = container.querySelector('.board-scroll')
    if (!(scroll instanceof HTMLElement)) throw new Error('board missing')
    Object.defineProperty(scroll, 'clientWidth', { configurable: true, get: () => boardWidth(board) * 0.55 })
    fireEvent(window, new Event('resize'))

    fireEvent.click(screen.getByRole('button', { name: 'Display settings' }))
    const slider = screen.getByLabelText('Map zoom') as HTMLInputElement
    const auto = screen.getByRole('switch', { name: 'Auto' }) as HTMLInputElement
    expect(auto.checked).toBe(true)
    expect(slider.disabled).toBe(true)
    expect(slider.value).toBe('0.5')

    fireEvent.click(auto)
    expect(slider.disabled).toBe(false)
    expect(slider.value).toBe('0.5')
    const surface = container.querySelector('.board-surface') as HTMLElement
    expect(surface.style.width).toBe(`${boardWidth(board) * 0.5}px`)
    // The slider is not limited to the steps auto picks from, and goes past 100 %.
    fireEvent.change(slider, { target: { value: '1.35' } })
    expect(surface.style.width).toBe(`${boardWidth(board) * 1.35}px`)
  })

  it('keeps the chosen zoom after the board is mounted again', () => {
    const view = <BoardView gameId="game" board={createBoard()} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} />
    const first = render(view)
    setZoom(0.4)
    first.unmount()
    const second = render(view)
    expect(second.container.querySelector<HTMLElement>('.board-surface')?.style.width).toBe(`${boardWidth(createBoard()) * 0.4}px`)
    expect(screen.getByTestId('zoom-readout').textContent).toBe('Zoom 40 %')
  })

  it('hands the icon size and the sidebar width to the status sidebar as CSS variables', () => {
    const { container } = render(
      <BoardView
        gameId="game"
        board={createBoard()}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async () => undefined}
        statusSidebar={<aside data-testid="side" />}
      />,
    )
    const main = container.querySelector('.board-main') as HTMLElement
    expect(main.contains(screen.getByTestId('side'))).toBe(true)
    expect(main.style.getPropertyValue('--pss-scale')).toBe('1')
    expect(main.style.getPropertyValue('--pss-width')).toBe('16.5rem')

    fireEvent.click(screen.getByRole('button', { name: 'Display settings' }))
    fireEvent.change(screen.getByLabelText('Status icon size'), { target: { value: '1.25' } })
    fireEvent.change(screen.getByLabelText('Status panel width'), { target: { value: '20' } })
    expect(main.style.getPropertyValue('--pss-scale')).toBe('1.25')
    expect(main.style.getPropertyValue('--pss-width')).toBe('20rem')
  })

  it('tells the status sidebar whether to show its labels through data-pss-labels on .board-main', () => {
    const { container } = render(
      <BoardView
        gameId="game"
        board={createBoard()}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async () => undefined}
        statusSidebar={<aside data-testid="side" />}
      />,
    )
    const main = container.querySelector('.board-main') as HTMLElement
    expect(main.getAttribute('data-pss-labels')).toBe('on')

    fireEvent.click(screen.getByRole('button', { name: 'Display settings' }))
    const dialog = within(screen.getByRole('dialog', { name: 'Display settings' }))
    fireEvent.click(dialog.getByRole('switch', { name: 'Show labels' }))
    expect(main.getAttribute('data-pss-labels')).toBe('off')

    fireEvent.click(dialog.getByRole('button', { name: 'Reset to defaults' }))
    expect(main.getAttribute('data-pss-labels')).toBe('on')
  })

  it('hands the chosen icons per row to the sidebar, and nothing while it is Auto', () => {
    const renderBoard = (): HTMLElement => {
      const { container } = render(
        <BoardView
          gameId="game"
          board={createBoard()}
          numOfPlayers={2}
          areas={[]}
          busy={false}
          run={async () => undefined}
          statusSidebar={<aside data-testid="side" />}
        />,
      )
      return container.querySelector('.board-main') as HTMLElement
    }
    const auto = renderBoard()
    expect(auto.getAttribute('data-pss-columns')).toBe('auto')
    expect(auto.style.getPropertyValue('--pss-columns')).toBe('')
    cleanup()

    localStorage.setItem(DISPLAY_SETTINGS_KEY, '{"sidebarColumns":3}')
    const fixed = renderBoard()
    expect(fixed.getAttribute('data-pss-columns')).toBe('fixed')
    expect(fixed.style.getPropertyValue('--pss-columns')).toBe('3')
  })

  it('starts with the labels off when this browser saved them off', () => {
    localStorage.setItem(DISPLAY_SETTINGS_KEY, '{"showLabels":false}')
    const { container } = render(
      <BoardView
        gameId="game"
        board={createBoard()}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async () => undefined}
        statusSidebar={<aside data-testid="side" />}
      />,
    )
    expect((container.querySelector('.board-main') as HTMLElement).getAttribute('data-pss-labels')).toBe('off')
  })

  it('works with browser storage blocked', () => {
    const blocked = {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('blocked') },
    }
    vi.stubGlobal('localStorage', blocked)
    try {
      const board = createBoard()
      const { container } = render(
        <BoardView gameId="game" board={board} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} />,
      )
      setZoom(0.8)
      expect(container.querySelector<HTMLElement>('.board-surface')?.style.width).toBe(`${boardWidth(board) * 0.8}px`)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('uses ResizeObserver when its container changes without a window resize', () => {
    let notifyResize: ResizeObserverCallback | undefined
    const disconnect = vi.fn()
    class TestResizeObserver {
      constructor(callback: ResizeObserverCallback) { notifyResize = callback }
      observe(): void {}
      disconnect(): void { disconnect() }
    }
    vi.stubGlobal('ResizeObserver', TestResizeObserver)
    try {
      const board = createBoard()
      const { container, unmount } = render(
        <BoardView gameId="game" board={board} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} />,
      )
      const scroll = container.querySelector('.board-scroll')
      const surface = container.querySelector('.board-surface')
      if (!(scroll instanceof HTMLElement) || !(surface instanceof HTMLElement)) throw new Error('board missing')
      Object.defineProperty(scroll, 'clientWidth', { configurable: true, value: boardWidth(board) + 100 })
      if (notifyResize === undefined) throw new Error('resize observer missing')
      act(() => notifyResize?.([], {} as ResizeObserver))
      expect(surface.style.width).toBe(`${boardWidth(board)}px`)
      unmount()
      expect(disconnect).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('BoardView layout settings', () => {
  const renderBoard = (): { readonly container: HTMLElement; readonly scroll: HTMLElement; readonly surface: HTMLElement } => {
    const { container } = render(
      <BoardView gameId="game" board={createBoard()} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} />,
    )
    const scroll = container.querySelector('.board-scroll')
    const surface = container.querySelector('.board-surface')
    if (!(scroll instanceof HTMLElement) || !(surface instanceof HTMLElement)) throw new Error('board missing')
    return { container, scroll, surface }
  }
  /** A wide box (so the width never limits) with the given height limit, like `.board-scroll` has in a browser. */
  const sizeBox = (scroll: HTMLElement, maxHeightPx: number): void => {
    const board = createBoard()
    Object.defineProperty(scroll, 'clientWidth', { configurable: true, get: () => boardWidth(board) * 2 })
    scroll.style.maxHeight = `${maxHeightPx}px`
    fireEvent(window, new Event('resize'))
  }
  const openSettings = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Display settings' }))
    return within(screen.getByRole('dialog', { name: 'Display settings' }))
  }

  it('fits the width and the height in 5 % steps, between the smallest step and 100 %', () => {
    expect(fittingBoardZoomToBox(1000, 2000, 1200, 1100)).toBe(0.55)
    expect(fittingBoardZoomToBox(1000, 2000, 1200, 1099)).toBe(0.5)
    expect(fittingBoardZoomToBox(1000, 2000, 520, 5000)).toBe(0.5)
    expect(fittingBoardZoomToBox(1000, 2000, 5000, 5000)).toBe(1)
    expect(fittingBoardZoomToBox(1000, 2000, 100, 100)).toBe(0.3)
  })

  it('does not look at the height by default: Auto zoom is what it was', () => {
    const board = createBoard()
    const { surface, scroll } = renderBoard()
    sizeBox(scroll, 600)
    expect(surface.style.width).toBe(`${boardWidth(board)}px`)
  })

  it('with Fit height too, Auto zoom shrinks the board until its height fits the box, and follows the window height', () => {
    const board = createBoard()
    const { surface, scroll } = renderBoard()
    sizeBox(scroll, 1100)
    expect(surface.style.width).toBe(`${boardWidth(board)}px`)

    fireEvent.click(openSettings().getByRole('switch', { name: 'Fit height too' }))
    const fitted = fittingBoardZoomToBox(boardWidth(board), boardHeight(board), boardWidth(board) * 2, 1100)
    expect(fitted).toBeLessThan(1)
    expect(surface.style.width).toBe(`${boardWidth(board) * fitted}px`)
    expect(screen.getByTestId('zoom-readout').textContent).toBe(`Zoom ${Math.round(fitted * 100)} % (auto)`)

    // A taller window gives the box more height.
    scroll.style.maxHeight = '1500px'
    fireEvent(window, new Event('resize'))
    const taller = fittingBoardZoomToBox(boardWidth(board), boardHeight(board), boardWidth(board) * 2, 1500)
    expect(taller).toBeGreaterThan(fitted)
    expect(surface.style.width).toBe(`${boardWidth(board) * taller}px`)
  })

  it('fits again when the board height setting changes, with no resize of the window', () => {
    localStorage.setItem(DISPLAY_SETTINGS_KEY, '{"fitHeight":true}')
    const board = createBoard()
    const { surface, scroll, container } = renderBoard()
    sizeBox(scroll, 800)
    const small = fittingBoardZoomToBox(boardWidth(board), boardHeight(board), boardWidth(board) * 2, 800)
    expect(surface.style.width).toBe(`${boardWidth(board) * small}px`)

    // In a browser the stylesheet turns the setting into the box's max-height; here it is done by hand.
    const main = container.querySelector('.board-main') as HTMLElement
    scroll.style.maxHeight = '1200px'
    const dialog = openSettings()
    fireEvent.click(dialog.getByRole('switch', { name: 'Auto height' }))
    expect(main.style.getPropertyValue('--board-max-height')).toBe('80vh')
    const large = fittingBoardZoomToBox(boardWidth(board), boardHeight(board), boardWidth(board) * 2, 1200)
    expect(large).toBeGreaterThan(small)
    expect(surface.style.width).toBe(`${boardWidth(board) * large}px`)
  })

  it('subtracts the padding and border of the box and the frame from the width and height it may use', () => {
    localStorage.setItem(DISPLAY_SETTINGS_KEY, '{"fitHeight":true}')
    const board = createBoard()
    const { container, scroll, surface } = renderBoard()
    const frame = container.querySelector('.board-frame') as HTMLElement
    scroll.style.padding = '60px'
    scroll.style.border = '1px solid red'
    frame.style.padding = '14px'
    sizeBox(scroll, 1100)
    const expected = fittingBoardZoomToBox(boardWidth(board), boardHeight(board), boardWidth(board) * 2 - 120 - 28, 1100 - 2 - 120 - 28)
    expect(surface.style.width).toBe(`${boardWidth(board) * expected}px`)
    // And it is not the zoom that ignoring them would give.
    expect(expected).toBeLessThan(fittingBoardZoomToBox(boardWidth(board), boardHeight(board), boardWidth(board) * 2, 1100))
  })

  it('leaves a manual zoom alone when Fit height too is on', () => {
    localStorage.setItem(DISPLAY_SETTINGS_KEY, '{"fitHeight":true,"mapZoom":0.8}')
    const board = createBoard()
    const { surface, scroll } = renderBoard()
    sizeBox(scroll, 300)
    expect(surface.style.width).toBe(`${boardWidth(board) * 0.8}px`)
  })

  it('ignores the height where the page scrolls (stacked layout) and where the box has no height limit', () => {
    localStorage.setItem(DISPLAY_SETTINGS_KEY, '{"fitHeight":true}')
    const board = createBoard()
    const { surface, scroll } = renderBoard()
    // No limit: `max-height: none`, or anything that is not pixels.
    sizeBox(scroll, 300)
    expect(surface.style.width).not.toBe(`${boardWidth(board)}px`)
    scroll.style.maxHeight = 'none'
    fireEvent(window, new Event('resize'))
    expect(surface.style.width).toBe(`${boardWidth(board)}px`)

    scroll.style.maxHeight = '300px'
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    try {
      fireEvent(window, new Event('resize'))
      expect(surface.style.width).toBe(`${boardWidth(board)}px`)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('ignores the height on a short landscape phone that is wider than the stacked layout', () => {
    localStorage.setItem(DISPLAY_SETTINGS_KEY, '{"fitHeight":true}')
    const board = createBoard()
    const { surface, scroll } = renderBoard()
    sizeBox(scroll, 300)
    expect(surface.style.width).not.toBe(`${boardWidth(board)}px`)
    // Only the phone query matches: not stacked, but the box keeps its own small height.
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('orientation: landscape') }))
    try {
      fireEvent(window, new Event('resize'))
      expect(surface.style.width).toBe(`${boardWidth(board)}px`)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('hands the board height to the board box as --board-max-height, and nothing while it is Auto', () => {
    const { container } = renderBoard()
    const main = container.querySelector('.board-main') as HTMLElement
    expect(main.style.getPropertyValue('--board-max-height')).toBe('')
    const dialog = openSettings()
    fireEvent.click(dialog.getByRole('switch', { name: 'Auto height' }))
    expect(main.style.getPropertyValue('--board-max-height')).toBe('80vh')
    fireEvent.change(dialog.getByLabelText('Board height'), { target: { value: '95' } })
    expect(main.style.getPropertyValue('--board-max-height')).toBe('95vh')
    fireEvent.click(dialog.getByRole('button', { name: 'Reset to defaults' }))
    expect(main.style.getPropertyValue('--board-max-height')).toBe('')
  })

  describe('focus mode', () => {
    const panel = (container: HTMLElement): HTMLElement => container.querySelector('.board-panel') as HTMLElement
    const toggle = (): HTMLElement => screen.getByRole('button', { name: /^(Focus|Leave focus)$/ })

    afterEach(() => {
      document.body.style.overflow = ''
    })

    it('is off to start with, and the header button turns it on and off', () => {
      const { container } = renderBoard()
      expect(panel(container).classList.contains('board-focus')).toBe(false)
      expect(toggle().textContent).toBe('Focus')
      expect(document.body.style.overflow).toBe('')

      fireEvent.click(toggle())
      expect(panel(container).classList.contains('board-focus')).toBe(true)
      expect(toggle().textContent).toBe('Leave focus')
      expect(document.body.style.overflow).toBe('hidden')

      fireEvent.click(toggle())
      expect(panel(container).classList.contains('board-focus')).toBe(false)
      expect(document.body.style.overflow).toBe('')
    })

    it('is switched with the Focus mode switch of Display settings too', () => {
      const { container } = renderBoard()
      const dialog = openSettings()
      fireEvent.click(dialog.getByRole('switch', { name: 'Focus mode' }))
      expect(panel(container).classList.contains('board-focus')).toBe(true)
      fireEvent.click(dialog.getByRole('switch', { name: 'Focus mode' }))
      expect(panel(container).classList.contains('board-focus')).toBe(false)
    })

    it('is not saved: a new visit starts without it', () => {
      renderBoard()
      fireEvent.click(toggle())
      expect(localStorage.getItem(DISPLAY_SETTINGS_KEY) ?? '').not.toContain('focus')
      cleanup()
      const second = renderBoard()
      expect(panel(second.container).classList.contains('board-focus')).toBe(false)
    })

    it('makes Auto zoom fit the whole board even without Fit height too', () => {
      const board = createBoard()
      const { surface, scroll } = renderBoard()
      sizeBox(scroll, 1100)
      expect(surface.style.width).toBe(`${boardWidth(board)}px`)
      fireEvent.click(toggle())
      const fitted = fittingBoardZoomToBox(boardWidth(board), boardHeight(board), boardWidth(board) * 2, 1100)
      expect(surface.style.width).toBe(`${boardWidth(board) * fitted}px`)
      fireEvent.click(toggle())
      expect(surface.style.width).toBe(`${boardWidth(board)}px`)
    })

    it('fits again when focus mode changes the box height, with no resize of the window', () => {
      localStorage.setItem(DISPLAY_SETTINGS_KEY, '{"fitHeight":true}')
      const board = createBoard()
      const { surface, scroll } = renderBoard()
      sizeBox(scroll, 800)
      const before = surface.style.width
      // In a browser the focus rule gives the box a taller limit; here it is done by hand.
      scroll.style.maxHeight = '1300px'
      fireEvent.click(toggle())
      expect(surface.style.width).not.toBe(before)
      const fitted = fittingBoardZoomToBox(boardWidth(board), boardHeight(board), boardWidth(board) * 2, 1300)
      expect(surface.style.width).toBe(`${boardWidth(board) * fitted}px`)
    })

    it('Escape leaves it, but not Escape that closes Display settings or is typed into a field', () => {
      const { container } = renderBoard()
      fireEvent.click(toggle())

      // Escape that closes the settings panel is spent on that.
      openSettings()
      fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(panel(container).classList.contains('board-focus')).toBe(true)

      const field = document.createElement('input')
      document.body.append(field)
      field.focus()
      fireEvent.keyDown(field, { key: 'Escape' })
      expect(panel(container).classList.contains('board-focus')).toBe(true)
      field.remove()

      ;(document.activeElement as HTMLElement | null)?.blur()
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(panel(container).classList.contains('board-focus')).toBe(false)
    })

    it('stops listening for Escape once it is off', () => {
      renderBoard()
      fireEvent.click(toggle())
      fireEvent.click(toggle())
      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      document.dispatchEvent(event)
      expect(toggle().textContent).toBe('Focus')
    })

    it('does not leave on an Escape that closes a dialog, even one that handles it after this listener has run', () => {
      const { container } = renderBoard()
      fireEvent.click(toggle())
      // Like ReferenceDialog: a modal dialog whose own document listener, added later, is the one that prevents the default.
      const dialog = document.createElement('section')
      dialog.setAttribute('role', 'dialog')
      dialog.setAttribute('aria-modal', 'true')
      document.body.append(dialog)
      const closeDialog = (event: KeyboardEvent) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        dialog.remove()
      }
      document.addEventListener('keydown', closeDialog)
      try {
        const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        document.dispatchEvent(escape)
        expect(dialog.isConnected).toBe(false)
        expect(panel(container).classList.contains('board-focus')).toBe(true)
        // With the dialog gone and its listener removed, the next Escape leaves.
        document.removeEventListener('keydown', closeDialog)
        act(() => {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
        })
        expect(panel(container).classList.contains('board-focus')).toBe(false)
      } finally {
        document.removeEventListener('keydown', closeDialog)
        dialog.remove()
      }
    })

    it('cannot be entered while a square is being picked, and a pick that starts leaves it', () => {
      const pick = {
        itemLabel: 'Library',
        cells: [{ column: 3, row: 4, label: 'D5' }],
        selected: null,
        onPick: vi.fn(),
        onCancel: vi.fn(),
      }
      const element = (picking: boolean) => (
        <BoardView
          gameId="game"
          board={createBoard()}
          numOfPlayers={2}
          areas={[]}
          busy={false}
          run={async () => undefined}
          {...(picking ? { pickSquares: pick } : {})}
        />
      )
      const { container, rerender } = render(element(true))
      expect((toggle() as HTMLButtonElement).disabled).toBe(true)
      expect(toggle().title).toBe('Not while you pick a square')
      expect(openSettings().getByRole('switch', { name: 'Focus mode' })).toHaveProperty('disabled', true)
      fireEvent.click(screen.getByRole('button', { name: 'Close' }))

      rerender(element(false))
      expect((toggle() as HTMLButtonElement).disabled).toBe(false)
      fireEvent.click(toggle())
      expect(panel(container).classList.contains('board-focus')).toBe(true)
      expect(document.body.style.overflow).toBe('hidden')
      rerender(element(true))
      expect(panel(container).classList.contains('board-focus')).toBe(false)
      expect(document.body.style.overflow).toBe('')
    })

    it('takes the rest of the page out of the tab order while it is on, and gives it back', () => {
      render(
        <div className="app" data-testid="app">
          <header data-testid="before">Top bar</header>
          <div data-testid="wrapper">
            <aside data-testid="inside">Beside</aside>
            <BoardView gameId="game" board={createBoard()} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} />
          </div>
          <footer data-testid="after">Footer</footer>
        </div>,
      )
      const outside = ['before', 'after', 'inside'].map((id) => screen.getByTestId(id))
      const app = screen.getByTestId('app')
      fireEvent.click(toggle())
      for (const element of outside) expect(element.hasAttribute('inert')).toBe(true)
      expect(document.querySelector('.board-panel')?.hasAttribute('inert')).toBe(false)
      expect(app.hasAttribute('inert')).toBe(false)
      expect(document.body.hasAttribute('inert')).toBe(false)

      fireEvent.click(toggle())
      for (const element of outside) expect(element.hasAttribute('inert')).toBe(false)
    })

    it('fits the whole board in focus mode even where the layout is stacked or a phone, but not outside it', () => {
      localStorage.setItem(DISPLAY_SETTINGS_KEY, '{"fitHeight":true}')
      const board = createBoard()
      vi.stubGlobal('matchMedia', () => ({ matches: true }))
      try {
        const { surface, scroll } = renderBoard()
        sizeBox(scroll, 800)
        expect(surface.style.width).toBe(`${boardWidth(board)}px`)
        fireEvent.click(toggle())
        const fitted = fittingBoardZoomToBox(boardWidth(board), boardHeight(board), boardWidth(board) * 2, 800)
        expect(surface.style.width).toBe(`${boardWidth(board) * fitted}px`)
      } finally {
        vi.unstubAllGlobals()
      }
    })

    it('lets the Board height setting shorten the focus box, with Auto filling the window and a phone never shortened (stylesheet)', () => {
      const css = readFileSync('src/styles.css', 'utf8').replaceAll('\r\n', '\n')
      const rule = (selector: string): string => new RegExp(`${selector} \\{[^}]*\\}`).exec(css)?.[0] ?? ''
      // Not set: 100vh, so the box is as tall as the window allows. Set: shorter, but never taller than that.
      const shortened = 'max-height: min(var(--board-max-height, 100vh), var(--focus-fill))'
      expect(rule('\\.board-panel\\.board-focus \\.board-scroll')).toContain(shortened)
      expect(rule('\\.board-panel\\.board-focus \\.board-main > \\.player-status-sidebar')).toContain(shortened)
      // The phone rules come after and fill the window without reading the setting.
      const phone = css.slice(css.indexOf('@media (max-width: 700px), (max-height: 500px) and (orientation: landscape) {\n  .board-panel.board-focus'))
      expect(phone).toContain('.board-panel.board-focus .board-scroll {\n    max-height: var(--focus-fill);')
      expect(css).toContain(
        '@media (max-height: 500px) and (orientation: landscape) and (min-width: 901px) {\n  .board-panel.board-focus .board-main > .player-status-sidebar {\n    max-height: var(--focus-fill);',
      )
    })

    it('hands a chosen board height to the board box while focus mode is on', () => {
      const { container } = renderBoard()
      const main = container.querySelector('.board-main') as HTMLElement
      fireEvent.click(toggle())
      expect(main.style.getPropertyValue('--board-max-height')).toBe('')
      const dialog = openSettings()
      fireEvent.click(dialog.getByRole('switch', { name: 'Auto height' }))
      fireEvent.change(dialog.getByLabelText('Board height'), { target: { value: '60' } })
      expect(main.style.getPropertyValue('--board-max-height')).toBe('60vh')
    })

    it('puts the page back where it was scrolled when focus mode ends', () => {
      const scrolling = { scrollTop: 240 }
      Object.defineProperty(document, 'scrollingElement', { configurable: true, value: scrolling })
      try {
        renderBoard()
        fireEvent.click(toggle())
        // The panel leaves the page flow, so the browser may move the page meanwhile.
        scrolling.scrollTop = 0
        fireEvent.click(toggle())
        expect(scrolling.scrollTop).toBe(240)
      } finally {
        delete (document as { scrollingElement?: unknown }).scrollingElement
      }
    })

    it('gives the page back its scrolling when the board is unmounted in focus mode', () => {
      renderBoard()
      fireEvent.click(toggle())
      expect(document.body.style.overflow).toBe('hidden')
      cleanup()
      expect(document.body.style.overflow).toBe('')
    })
  })
})

describe('what an earlier step of a pick put down', () => {
  it('outlines both squares under one name, lengthwise when they lie north and south', () => {
    const board = createBoard()
    const place = (cells: readonly { column: number; row: number }[]) => (
      <BoardView
        gameId="game"
        board={board}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async () => undefined}
        pickSquares={{ itemLabel: 'x', cells: [], selected: null, onPick: vi.fn(), onCancel: vi.fn(), placed: { label: 'Metropolis', cells } }}
      />
    )
    const { rerender } = render(place([{ column: 3, row: 4 }, { column: 3, row: 3 }]))
    setZoom(1)
    const size = board.squareSize
    const upright = screen.getByRole('img', { name: 'Metropolis on D5 and D4' })
    expect([upright.style.left, upright.style.width, upright.style.height]).toEqual([`${3 * size}px`, `${size}px`, `${2 * size}px`])
    expect(upright.classList.contains('tall')).toBe(true)

    rerender(place([{ column: 3, row: 4 }, { column: 2, row: 4 }]))
    const flat = screen.getByRole('img', { name: 'Metropolis on D5 and C5' })
    expect([flat.style.left, flat.style.width, flat.style.height]).toEqual([`${2 * size}px`, `${2 * size}px`, `${size}px`])
    expect(flat.classList.contains('tall')).toBe(false)
  })
})

describe('global replay controls', () => {
  const revisions = [
    {
      gameId: 'game',
      revision: 0,
      createdAt: '2026-09-19T10:00:00.000Z',
      actor: { playerId: 'one', username: 'Alice' },
      publicDescription: 'Game created',
      logIds: [],
    },
    {
      gameId: 'game',
      revision: 1,
      createdAt: '2026-09-19T10:01:00.000Z',
      actor: { playerId: 'two', username: 'Bob' },
      publicDescription: 'Bob joined',
      logIds: ['log-1'],
    },
  ] as const

  it('shows one global Back, Forward and Live timeline', () => {
    const markup = renderToStaticMarkup(
      <GlobalReplayBar
        revisions={revisions}
        selectedRevision={0}
        busy={false}
        onRevision={() => undefined}
        onLive={() => undefined}
      />,
    )
    expect(markup).toContain('Forward')
    expect(markup).toContain('Live')
    expect(markup).toContain('Revision 0')
    expect(markup).toContain('Newer revisions available')
    expect(markup).toContain('Game created')
  })

  it('refreshes the live cache before leaving a historical revision', async () => {
    const events: string[] = []
    await refreshBeforeLive(
      async () => {
        events.push('reload')
        return true
      },
      () => events.push('live'),
    )
    expect(events).toEqual(['reload', 'live'])

    await refreshBeforeLive(async () => false, () => events.push('must not leave replay'))
    expect(events).toEqual(['reload', 'live'])
  })

  it('reads revisions before the live game and retries a torn snapshot', async () => {
    const events: string[] = []
    let viewRevision = 3
    const loaded = await loadConsistentLive(
      async () => {
        events.push('revisions')
        return [{ ...revisions[1], revision: 4 }]
      },
      async () => {
        events.push(`game-${viewRevision}`)
        const view = { rev: viewRevision } as PlayerView
        viewRevision = 4
        return view
      },
    )

    expect(events).toEqual(['revisions', 'game-3', 'revisions', 'game-4'])
    expect(loaded.view.rev).toBe(4)
    expect(loaded.revisions.at(-1)?.revision).toBe(4)
  })

  it('discards a historical response after navigation changes the active game', async () => {
    let active = true
    const pending = loadHistoricalIfCurrent(
      async () => {
        active = false
        return { revision: 1 } as GameRevisionView
      },
      () => active,
    )
    await expect(pending).resolves.toBeNull()
  })
})

describe('shaped boards', () => {
  it('fogs each playable slot of the five-player map, and nothing in the hole', () => {
    const board = createBoardForPlayers(5)
    const { container } = render(
      <BoardView
        gameId="game"
        board={board}
        numOfPlayers={5}
        areas={[]}
        busy={false}
        run={async () => undefined}
      />,
    )

    // Twenty-two playable slots where the old rectangle had sixteen blocks;
    // the hole (squares 12..16 by 8..14) is not among them.
    expect(container.querySelectorAll('.board-fog-tile')).toHaveLength(22)
    expect(container.querySelectorAll('.board-map-slot')).toHaveLength(22)
    expect(container.querySelector('.board-map')).toBeNull()
    cleanup()
  })

  it('fogs each playable slot of the three-player pyramid', () => {
    const board = createBoardForPlayers(3)
    const { container } = render(
      <BoardView
        gameId="game"
        board={board}
        numOfPlayers={3}
        areas={[]}
        busy={false}
        run={async () => undefined}
      />,
    )

    expect(container.querySelectorAll('.board-fog-tile')).toHaveLength(10)
    cleanup()
  })

  it('lifts the fog from a slot that holds a tile', () => {
    const board = createBoardForPlayers(3)
    const first = board.slots[0]
    if (first === undefined) throw new Error('pyramid has no slots')
    const [x, y] = slotOrigin(board, first)
    const tile: BoardPiece = {
      ...piece('tiles/tile01', 'tile-one'),
      category: 'tile',
      x,
      y,
      width: 376,
      height: 376,
    }

    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...board, pieces: [tile] }}
        numOfPlayers={3}
        areas={[]}
        busy={false}
        run={async () => undefined}
      />,
    )

    expect(container.querySelectorAll('.board-fog-tile')).toHaveLength(9)
    cleanup()
  })

  it('keeps the single outlined mat on a rectangular board', () => {
    const { container } = render(
      <BoardView
        gameId="game"
        board={createBoard()}
        numOfPlayers={4}
        areas={[]}
        busy={false}
        run={async () => undefined}
      />,
    )

    expect(container.querySelectorAll('.board-map')).toHaveLength(1)
    expect(container.querySelectorAll('.board-map-slot')).toHaveLength(0)
    expect(container.querySelectorAll('.board-fog-tile')).toHaveLength(16)
    cleanup()
  })
})

describe('BoardPalette finite supplies', () => {
  it('calls the tap selection callback for an available asset', () => {
    const hut = findBoardAsset('resources/hut')
    if (hut === undefined) throw new Error('hut missing from manifest')
    let selected: string | null = null

    render(
      <BoardPalette
        assets={[hut]}
        category="resource"
        onCategoryChange={() => undefined}
        replaying={false}
        pieces={[]}
        numOfPlayers={2}
        onSelectAsset={(asset) => { selected = asset.id }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /hut/i }))
    expect(selected).toBe('resources/hut')
    cleanup()
  })

  it('lists wonders by level, then alphabetically', () => {
    const wonders = ['wonders/internet', 'wonders/pyramids', 'wonders/hanginggardens']
      .map((id) => findBoardAsset(id))
      .filter((asset): asset is NonNullable<typeof asset> => asset !== undefined)
    expect(wonders).toHaveLength(3)

    render(
      <BoardPalette
        assets={[...wonders]}
        category="wonder"
        onCategoryChange={() => undefined}
        replaying={false}
        pieces={[]}
        numOfPlayers={2}
      />,
    )
    const labels = screen.getAllByRole('button', { name: /Hanging|Pyramids|Internet/ })
      .map((button) => button.getAttribute('title'))
    expect(labels).toEqual(['The Hanging Gardens', 'The Pyramids', 'The Internet'])
    cleanup()
  })

  it('shows the remaining count and disables an exhausted building family', () => {
    const academy = findBoardAsset('buildings/academy')
    if (academy === undefined) throw new Error('academy missing from manifest')

    const exhausted = renderToStaticMarkup(
      <BoardPalette
        assets={[academy]}
        category="building"
        onCategoryChange={() => undefined}
        replaying={false}
        pieces={Array.from({ length: 5 }, (_, index) => piece('buildings/barracks', String(index)))}
        numOfPlayers={4}
      />,
    )
    expect(exhausted).toContain('Academy (0)')
    expect(exhausted).toContain('type="button"')
    expect(exhausted).toContain('draggable="false"')

    const restored = renderToStaticMarkup(
      <BoardPalette
        assets={[academy]}
        category="building"
        onCategoryChange={() => undefined}
        replaying={false}
        pieces={Array.from({ length: 4 }, (_, index) => piece('buildings/barracks', String(index)))}
        numOfPlayers={4}
      />,
    )
    expect(restored).toContain('Academy (1)')
    expect(restored).toContain('draggable="true"')
  })

  it('groups the buildings by upgrade family, in the order of the supply sheet', () => {
    const buildings = BOARD_ASSETS.filter((asset) => asset.category === 'building')
    const groups = groupBuildings(buildings).map((group) => group.map((asset) => asset.id))

    expect(groups).toEqual([
      ['buildings/library', 'buildings/university'],
      ['buildings/market', 'buildings/bank'],
      ['buildings/temple', 'buildings/cathedral'],
      ['buildings/barracks', 'buildings/academy'],
      ['buildings/workshop', 'buildings/ironmine'],
      ['buildings/shipyard', 'buildings/militarydock'],
      ['buildings/granary', 'buildings/aqueduct'],
      ['buildings/tradingpost'],
      ['buildings/harbor'],
    ])
    // Every building in the manifest is shown exactly once.
    expect(groups.flat().sort()).toEqual(buildings.map((asset) => asset.id).sort())
  })

  it('shows a building that is not in the grouping table after the groups', () => {
    const stranger: BoardAsset = {
      id: 'buildings/newthing',
      category: 'building',
      path: 'buildings/newthing.png',
      label: 'New thing',
      width: 80,
      height: 80,
    }
    const buildings = [stranger, ...BOARD_ASSETS.filter((asset) => asset.category === 'building')]
    const groups = groupBuildings(buildings)

    expect(groups.at(-1)?.map((asset) => asset.id)).toEqual(['buildings/newthing'])
    expect(groups).toHaveLength(10)
  })

  it('renders each building family inside one group box', () => {
    const buildings = BOARD_ASSETS.filter((asset) => asset.category === 'building')
    const markup = renderToStaticMarkup(
      <BoardPalette
        assets={buildings}
        category="building"
        onCategoryChange={() => undefined}
        replaying={false}
        pieces={[]}
        numOfPlayers={4}
      />,
    )

    expect(markup.match(/class="palette-group palette-group-pair"/g)).toHaveLength(7)
    expect(markup.match(/class="palette-group"/g)).toHaveLength(2)
    expect(markup.indexOf('Library')).toBeLessThan(markup.indexOf('University'))
    expect(markup.indexOf('University')).toBeLessThan(markup.indexOf('Market'))
    expect(markup.indexOf('Shipyard')).toBeLessThan(markup.indexOf('Military dock'))
  })

  it('does not group the other categories', () => {
    const markup = renderToStaticMarkup(
      <BoardPalette
        assets={BOARD_ASSETS}
        category="relic"
        onCategoryChange={() => undefined}
        replaying={false}
        pieces={[]}
        numOfPlayers={4}
      />,
    )
    expect(markup).toContain('palette-item')
    expect(markup).not.toContain('palette-group')
  })

  it('lists disasters in their own draggable Pieces category', () => {
    const disasters = BOARD_ASSETS.filter((asset) => asset.category === 'disaster')
    expect(disasters).toHaveLength(4)
    const markup = renderToStaticMarkup(
      <BoardPalette
        assets={BOARD_ASSETS}
        category="disaster"
        onCategoryChange={() => undefined}
        replaying={false}
        pieces={[]}
        numOfPlayers={4}
      />,
    )
    expect(markup).toContain('Disasters')
    expect(markup).toContain('Drought')
    expect(markup).toContain('Forest')
    expect(markup).toContain('Grassland')
    expect(markup).toContain('Water')
    expect(markup).toContain('draggable="true"')
  })

  it('lists the relics in their own group and disables one once it is on the board (issue #227)', () => {
    const relics = BOARD_ASSETS.filter((asset) => asset.category === 'relic')
    expect(relics).toHaveLength(5)
    const atlantis = findBoardAsset('relics/atlantis')
    if (atlantis === undefined) throw new Error('atlantis missing from manifest')
    const onBoard: BoardPiece = {
      ...piece('relics/atlantis', 'atlantis-1'),
      path: atlantis.path,
      label: atlantis.label,
      category: 'relic',
    }

    const markup = renderToStaticMarkup(
      <BoardPalette
        assets={BOARD_ASSETS}
        category="relic"
        onCategoryChange={() => undefined}
        replaying={false}
        pieces={[onBoard]}
        numOfPlayers={4}
      />,
    )
    // The group has its own tab, and every relic is shown with its supply.
    expect(markup).toContain('Relics')
    expect(markup).toContain('Atlantis (0)')
    expect(markup).toContain('Ark of the Covenant (1)')
    expect(markup).toContain("Attila&#x27;s Village (1)")
    expect(markup).toContain('School of Confucius (1)')
    expect(markup).toContain('Seven Cities of Gold (1)')
    // Buildings are not in this group.
    expect(markup).not.toContain('Academy')

    const empty = renderToStaticMarkup(
      <BoardPalette
        assets={BOARD_ASSETS}
        category="relic"
        onCategoryChange={() => undefined}
        replaying={false}
        pieces={[]}
        numOfPlayers={4}
      />,
    )
    expect(empty).toContain('Atlantis (1)')
  })

  it('shows no count and keeps a hut draggable at the cap (issue #116)', () => {
    const hut = findBoardAsset('resources/hut')
    if (hut === undefined) throw new Error('hut missing from manifest')

    // Two huts in a two-player game is exactly where a capped resource would be
    // exhausted; a hut must stay unlimited, so it must not show "(0)".
    const huts: readonly BoardPiece[] = [0, 1].map((index) => ({
      ...piece('resources/hut', String(index)),
      category: 'resource',
    }))

    const markup = renderToStaticMarkup(
      <BoardPalette
        assets={[hut]}
        category="resource"
        onCategoryChange={() => undefined}
        replaying={false}
        pieces={huts}
        numOfPlayers={2}
      />,
    )
    expect(markup).toContain('Hut')
    expect(markup).not.toContain('Hut (')
    expect(markup).toContain('draggable="true"')
    expect(markup).not.toContain('unavailable')
  })
})

describe('BoardPalette figures (issue #204)', () => {
  const figures = (): BoardAsset[] =>
    BOARD_ASSETS.filter((asset) => asset.category === 'figure')
  const figurePiece = (assetId: string, id: string): BoardPiece => ({
    ...piece(assetId, id),
    category: 'figure',
  })
  const markup = (pieces: readonly BoardPiece[], viewerCivilization?: string | null): string =>
    renderToStaticMarkup(
      <BoardPalette
        assets={figures()}
        category="figure"
        onCategoryChange={() => undefined}
        replaying={false}
        pieces={pieces}
        numOfPlayers={4}
        {...(viewerCivilization === undefined ? {} : { viewerCivilization })}
      />,
    )

  it('shows the remaining armies and scouts per colour', () => {
    const pieces = [
      ...Array.from({ length: 4 }, (_, index) => figurePiece('figures/redarmy', `a${index}`)),
      figurePiece('figures/bluescout', 's'),
    ]
    const html = markup(pieces)
    expect(html).toContain('Red army (2)')
    expect(html).toContain('Blue scout (1)')
    expect(html).toContain('Blue army (6)')
    expect(html).toContain('Green scout (2)')
  })

  it('disables a colour at zero and leaves the others available', () => {
    const pieces = Array.from({ length: 2 }, (_, index) => figurePiece('figures/redscout', `s${index}`))
    const html = markup(pieces)
    expect(html).toContain('Red scout (0)')
    expect(html.match(/palette-item unavailable/g)).toHaveLength(1)
  })

  it('lists the white army only for a Russian viewer', () => {
    expect(markup([])).not.toContain('White army')
    expect(markup([], null)).not.toContain('White army')
    expect(markup([], 'Spanish')).not.toContain('White army')
    expect(markup([], 'Russians')).toContain('White army (1)')
  })

  it('lists the white scout only for a Spanish viewer', () => {
    expect(markup([])).not.toContain('White scout')
    expect(markup([], null)).not.toContain('White scout')
    expect(markup([], 'Russians')).not.toContain('White scout')
    expect(markup([], 'Spanish')).toContain('White scout (1)')
  })

  it('disables a white figure once it has been placed', () => {
    const army = markup([figurePiece('figures/whitearmy', 'w')], 'Russians')
    expect(army).toContain('White army (0)')
    expect(army).toContain('palette-item unavailable')
    const scout = markup([figurePiece('figures/whitescout', 'w')], 'Spanish')
    expect(scout).toContain('White scout (0)')
    expect(scout).toContain('palette-item unavailable')
  })
})

describe('BoardView mobile placement', () => {
  it('shows a pending placement status after tapping a palette asset', async () => {
    const hut = findBoardAsset('resources/hut')
    if (hut === undefined) throw new Error('hut missing from manifest')
    const assets = vi.spyOn(api, 'boardAssets').mockResolvedValue([hut])

    render(
      <BoardView
        gameId="game"
        board={createBoard()}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async () => undefined}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Resources' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /hut/i })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /hut/i }))
    expect(screen.getByRole('status').textContent).toContain('Placing Hut')
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
    assets.mockRestore()
    cleanup()
  })

  it('places an armed asset when tapping an existing starting tile', async () => {
    const hut = findBoardAsset('resources/hut')
    if (hut === undefined) throw new Error('hut missing from manifest')
    const assets = vi.spyOn(api, 'boardAssets').mockResolvedValue([hut])
    const placePiece = vi.spyOn(api, 'placePiece').mockResolvedValue({} as PlayerView)
    const startingTile: BoardPiece = {
      ...piece('tiles/starting', 'starting-tile'),
      path: 'tiles/starting.png',
      label: 'Starting tile',
      category: 'civtile',
      x: 100,
      y: 100,
      width: 4,
      height: 4,
    }

    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [startingTile] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async action => { await action() }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Resources' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /hut/i })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /hut/i }))

    const tile = container.querySelector('.board-piece')
    if (!(tile instanceof HTMLElement)) throw new Error('starting tile missing from board')
    const dispatchPointer = (type: 'pointerdown' | 'pointerup') => {
      const event = new Event(type, { bubbles: true })
      for (const [name, value] of Object.entries({
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        button: 0,
        clientX: 120,
        clientY: 120,
      })) Object.defineProperty(event, name, { value })
      tile.dispatchEvent(event)
    }
    dispatchPointer('pointerdown')
    dispatchPointer('pointerup')

    await waitFor(() => expect(placePiece).toHaveBeenCalledWith('game', hut.id, expect.any(Number), expect.any(Number)))
    placePiece.mockRestore()
    assets.mockRestore()
    cleanup()
  })

  it('a touch selects and arms a figure, and the next board tap moves it', async () => {
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    const boardPiece = piece('buildings/academy', 'academy-1')
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [boardPiece] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async action => { await action() }}
      />,
    )

    const tile = container.querySelector('.board-piece')
    const surface = container.querySelector('.board-surface')
    if (!(tile instanceof HTMLElement) || !(surface instanceof HTMLElement)) throw new Error('board elements missing')
    const dispatchPointer = (target: HTMLElement, type: 'pointerdown' | 'pointerup', clientX: number, clientY: number) => {
      const event = new Event(type, { bubbles: true })
      for (const [name, value] of Object.entries({
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        button: 0,
        clientX,
        clientY,
      })) Object.defineProperty(event, name, { value })
      target.dispatchEvent(event)
    }

    // One touch selects the piece and arms destination mode in the same tap.
    dispatchPointer(tile, 'pointerdown', 20, 20)
    dispatchPointer(tile, 'pointerup', 20, 20)
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Moving Academy'))

    dispatchPointer(surface, 'pointerdown', 120, 120)
    dispatchPointer(surface, 'pointerup', 120, 120)
    await waitFor(() => expect(movePiece).toHaveBeenCalledWith('game', boardPiece.id, expect.any(Number), expect.any(Number)))
    movePiece.mockRestore()
    cleanup()
  })

  it('highlights legal movement for the viewer’s figure and sends the pick (issue #302)', async () => {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    const travel = vi.spyOn(api, 'travelFigure').mockResolvedValue({} as PlayerView)
    const army = findBoardAsset('figures/redarmy')
    if (army === undefined) throw new Error('missing army asset')
    const top = mapTop(createBoard())
    const back = findBoardAsset('tiles/tileback')
    if (back === undefined) throw new Error('missing tile back asset')
    const tileBack: BoardPiece = {
      id: 'tile-back',
      assetId: back.id,
      path: back.path,
      label: back.label,
      category: 'tile',
      x: 0,
      y: top,
      width: back.width,
      height: back.height,
      rotation: 0,
      placedBy: 'player-one',
    }
    const boardPiece: BoardPiece = {
      id: 'army-1',
      assetId: army.id,
      path: army.path,
      label: army.label,
      category: 'figure',
      x: SQUARE_SIZE + (SQUARE_SIZE - army.width) / 2,
      y: top + SQUARE_SIZE + (SQUARE_SIZE - army.height) / 2,
      width: army.width,
      height: army.height,
      rotation: 0,
      placedBy: 'player-one',
    }
    const movementPlayer: MovementPlayer = {
      playerId: 'p1', color: 'Red',
      civilization: null,
      stats: { mvmt: '2' },
      items: [],
      socialPolicies: [],
      techsChosen: [],
      playerTurns: [],
    }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [tileBack, boardPiece] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        movementPlayer={movementPlayer}
        movementTurn={1}
        run={async action => { await action() }}
      />,
    )

    const tile = container.querySelector('[data-piece-id="army-1"]')
    if (!(tile instanceof HTMLElement)) throw new Error('piece missing')
    const event = new Event('pointerdown', { bubbles: true })
    for (const [name, value] of Object.entries({
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      clientX: 20,
      clientY: 20,
    })) Object.defineProperty(event, name, { value })
    tile.dispatchEvent(event)

    const squares = await screen.findAllByRole('button', { name: /Route Red army to/ })
    expect(squares.length).toBeGreaterThan(0)
    fireEvent.click(squares[0] as HTMLElement)
    // A tap only previews the route: nothing is sent until Move
    expect(travel).not.toHaveBeenCalled()
    expect(screen.getByRole('group', { name: 'Route for Red army' })).toBeTruthy()
    // The floating chat sheet reads the bar's height to stand on it
    expect(document.body.style.getPropertyValue('--route-bar-height')).toMatch(/^\d+px$/)
    // A real press starts with pointerdown on the bar, which must not clear the selection under it
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Move' }))
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))

    await waitFor(() =>
      expect(travel).toHaveBeenCalledWith('game', boardPiece.id, expect.any(Number), expect.any(Number), false, false, false, [
        expect.objectContaining({ column: expect.any(Number), row: expect.any(Number) }),
      ]),
    )
    travel.mockRestore()
    cleanup()
    expect(document.body.style.getPropertyValue('--route-bar-height')).toBe('')
  })

  it('suspends targets and grabbing for a figure while its recorded route plays back (issue #362)', async () => {
    vi.useFakeTimers()
    try {
      vi.spyOn(api, 'boardAssets').mockResolvedValue([])
      const army = findBoardAsset('figures/redarmy')
      const back = findBoardAsset('tiles/tileback')
      if (army === undefined || back === undefined) throw new Error('missing asset')
      const top = mapTop(createBoard())
      const tileBack: BoardPiece = {
        id: 'tile-back', assetId: back.id, path: back.path, label: back.label, category: 'tile',
        x: 0, y: top, width: back.width, height: back.height, rotation: 0, placedBy: 'player-one',
      }
      const at = (row: number): BoardPiece => ({
        id: 'army-1', assetId: army.id, path: army.path, label: army.label, category: 'figure',
        x: SQUARE_SIZE + (SQUARE_SIZE - army.width) / 2,
        y: top + row * SQUARE_SIZE + (SQUARE_SIZE - army.height) / 2,
        width: army.width, height: army.height, rotation: 0, placedBy: 'player-one',
      })
      const movementPlayer: MovementPlayer = {
        playerId: 'p1', color: 'Red', civilization: null, stats: { mvmt: '3' }, items: [], socialPolicies: [], techsChosen: [], playerTurns: [],
      }
      const before = { ...createBoard(), pieces: [tileBack, at(1)] }
      const after = {
        ...before,
        pieces: [tileBack, at(3)],
        history: [{
          id: 'h1', at: null, playerId: 'player-one', username: 'one', description: 'moved', logLength: 0,
          change: {
            kind: 'move' as const, pieceId: 'army-1',
            from: { x: at(1).x, y: at(1).y }, to: { x: at(3).x, y: at(3).y }, fromIndex: 1,
            route: [{ column: 1, row: 2 }, { column: 1, row: 3 }],
          },
        }],
      }
      const props = { gameId: 'game', numOfPlayers: 2, areas: [], busy: false, movementPlayer, movementTurn: 1, run: async (action: () => Promise<unknown>) => { await action() } }
      const { container, rerender } = render(<BoardView {...props} board={before} />)
      const piece = (): HTMLElement => {
        const found = container.querySelector('[data-piece-id="army-1"]')
        if (!(found instanceof HTMLElement)) throw new Error('piece missing')
        return found
      }
      const press = (): void => {
        const event = new Event('pointerdown', { bubbles: true })
        for (const [name, value] of Object.entries({ pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX: 20, clientY: 20 })) {
          Object.defineProperty(event, name, { value })
        }
        act(() => void piece().dispatchEvent(event))
      }
      press()
      expect(screen.queryAllByRole('button', { name: /Route Red army to/ }).length).toBeGreaterThan(0)

      // The move arrives: the figure is drawn on its start square and offers no targets
      rerender(<BoardView {...props} board={after} />)
      expect(screen.queryAllByRole('button', { name: /Route Red army to/ })).toHaveLength(0)
      const drawnTop = piece().style.top
      press() // ignored: no drag starts from the real square
      expect(piece().style.top).toBe(drawnTop)
      // Arrow keys do not nudge from the real square either while the figure is drawn on an earlier one
      const nudge = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
      act(() => void fireEvent.keyDown(document, { key: 'ArrowRight' }))
      expect(nudge).not.toHaveBeenCalled()

      // Playback ends: the real position and the targets are back, and the arrow keys work again
      act(() => void vi.advanceTimersByTime(10_000))
      expect(screen.queryAllByRole('button', { name: /Route Red army to/ }).length).toBeGreaterThan(0)
      act(() => void fireEvent.keyDown(document, { key: 'ArrowRight' }))
      expect(nudge).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
      cleanup()
    }
  })

  it('routes through a waypoint and sends nothing until Move; Cancel drops the preview (issue #362)', async () => {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    const travel = vi.spyOn(api, 'travelFigure').mockResolvedValue({} as PlayerView)
    const army = findBoardAsset('figures/redarmy')
    const back = findBoardAsset('tiles/tileback')
    if (army === undefined || back === undefined) throw new Error('missing asset')
    const top = mapTop(createBoard())
    const pieces: BoardPiece[] = [
      {
        id: 'tile-back', assetId: back.id, path: back.path, label: back.label, category: 'tile',
        x: 0, y: top, width: back.width, height: back.height, rotation: 0, placedBy: 'player-one',
      },
      {
        id: 'army-1', assetId: army.id, path: army.path, label: army.label, category: 'figure',
        x: SQUARE_SIZE + (SQUARE_SIZE - army.width) / 2,
        y: top + SQUARE_SIZE + (SQUARE_SIZE - army.height) / 2,
        width: army.width, height: army.height, rotation: 0, placedBy: 'player-one',
      },
    ]
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        movementPlayer={{
          playerId: 'p1', color: 'Red', civilization: null, stats: { mvmt: '4' }, items: [], socialPolicies: [], techsChosen: [], playerTurns: [],
        }}
        movementTurn={1}
        run={async action => { await action() }}
      />,
    )
    const select = () => {
      const tile = container.querySelector('[data-piece-id="army-1"]')
      if (!(tile instanceof HTMLElement)) throw new Error('piece missing')
      const event = new Event('pointerdown', { bubbles: true })
      for (const [name, value] of Object.entries({
        pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, clientX: 20, clientY: 20,
      })) Object.defineProperty(event, name, { value })
      tile.dispatchEvent(event)
    }
    select()

    fireEvent.click(await screen.findByRole('button', { name: /Route Red army to C2, 1 square/ }))
    expect(screen.getAllByRole('status').some((node) => node.textContent?.includes('1 movement, 3 left'))).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Add waypoint' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Route through C3' }))
    expect(screen.getAllByRole('status').some((node) => node.textContent?.includes('3 movement, 1 left'))).toBe(true)
    expect(travel).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Reset route' }))
    expect(screen.getAllByRole('status').some((node) => node.textContent?.includes('1 movement, 3 left'))).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Add waypoint' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Route through C3' }))
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    await waitFor(() =>
      expect(travel).toHaveBeenCalledWith('game', 'army-1', 2, 1, false, false, false, [
        { column: 1, row: 2 },
        { column: 2, row: 2 },
        { column: 2, row: 1 },
      ]),
    )

    travel.mockClear()
    select()
    fireEvent.click(await screen.findByRole('button', { name: /Route Red army to C2, 1 square/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('group', { name: 'Route for Red army' })).toBeNull()
    expect(travel).not.toHaveBeenCalled()

    fireEvent.click(await screen.findByRole('button', { name: /Route Red army to C2, 1 square/ }))
    expect(screen.getByRole('group', { name: 'Route for Red army' })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('group', { name: 'Route for Red army' })).toBeNull()
    expect(travel).not.toHaveBeenCalled()

    // Tapping the chosen destination a second time sends the previewed route
    const target = await screen.findByRole('button', { name: /Route Red army to C2, 1 square/ })
    fireEvent.click(target)
    expect(travel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Route Red army to C2, 1 square/ }))
    await waitFor(() =>
      expect(travel).toHaveBeenCalledWith('game', 'army-1', 2, 1, false, false, false, [{ column: 2, row: 1 }]),
    )
    travel.mockRestore()
    cleanup()
  })

  describe('a route past a square Communism has locked', () => {
    /** Red's army on B2 with 4 movement and C3 locked: it may walk into C3 but not on. C2 is chosen as the destination. */
    async function chosenC2(extra: readonly { readonly assetId: string; readonly column: number; readonly row: number }[] = []) {
      vi.spyOn(api, 'boardAssets').mockResolvedValue([])
      const army = findBoardAsset('figures/redarmy')
      const back = findBoardAsset('tiles/tileback')
      if (army === undefined || back === undefined) throw new Error('missing asset')
      const top = mapTop(createBoard())
      const pieces: BoardPiece[] = [
        {
          id: 'tile-back', assetId: back.id, path: back.path, label: back.label, category: 'tile',
          x: 0, y: top, width: back.width, height: back.height, rotation: 0, placedBy: 'player-one',
        },
        {
          id: 'army-1', assetId: army.id, path: army.path, label: army.label, category: 'figure',
          x: SQUARE_SIZE + (SQUARE_SIZE - army.width) / 2, y: top + SQUARE_SIZE + (SQUARE_SIZE - army.height) / 2,
          width: army.width, height: army.height, rotation: 0, placedBy: 'player-one',
        },
        ...extra.map(({ assetId, column, row }): BoardPiece => {
          const asset = findBoardAsset(assetId)
          if (asset === undefined) throw new Error(`missing asset ${assetId}`)
          return {
            id: `extra-${assetId}`, assetId, path: asset.path, label: asset.label, category: asset.category,
            x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2, y: top + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
            width: asset.width, height: asset.height, rotation: 0, placedBy: 'player-one',
          }
        }),
      ]
      const { container } = render(
        <BoardView
          gameId="game"
          board={{ ...createBoard(), pieces }}
          numOfPlayers={2}
          areas={[]}
          busy={false}
          movementPlayer={{
            playerId: 'p1', color: 'Red', civilization: null, stats: { mvmt: '4' }, items: [], socialPolicies: [], techsChosen: [], playerTurns: [],
          }}
          movementTurn={1}
          movementLocks={[{ column: 2, row: 2 }]}
          run={async action => { await action() }}
        />,
      )
      const press = (element: Element, type: 'pointerdown' | 'pointerup', at = { x: 20, y: 20 }, pointerType = 'touch') => {
        const event = new Event(type, { bubbles: true })
        for (const [name, value] of Object.entries({
          pointerId: 1, pointerType, isPrimary: true, button: 0, clientX: at.x, clientY: at.y,
        })) Object.defineProperty(event, name, { value })
        act(() => void element.dispatchEvent(event))
      }
      press(container.querySelector('[data-piece-id="army-1"]') as Element, 'pointerdown')
      fireEvent.click(await screen.findByRole('button', { name: /Route Red army to C2, 1 square/ }))
      // A tap on the middle of map square A1, which is no target of the route: it lands on the map tile under it
      const tapBoard = (pointerType: string) => {
        const surface = container.querySelector('.board-surface') as HTMLElement
        const tile = container.querySelector('[data-piece-id="tile-back"]') as HTMLElement
        const zoom = parseFloat(surface.style.width) / boardWidth(createBoard())
        const at = { x: (SQUARE_SIZE / 2) * zoom, y: (top + SQUARE_SIZE / 2) * zoom }
        press(tile, 'pointerdown', at, pointerType)
        press(tile, 'pointerup', at, pointerType)
      }
      const summary = () => screen.getByRole('group', { name: 'Route for Red army' }).querySelector('.route-bar-summary')?.textContent
      // A tap on the piece lying in the middle of that map square
      const tapPiece = (id: string, column: number, row: number, pointerType: string) => {
        const surface = container.querySelector('.board-surface') as HTMLElement
        const piece = container.querySelector(`[data-piece-id="${id}"]`) as HTMLElement
        const zoom = parseFloat(surface.style.width) / boardWidth(createBoard())
        const at = { x: (column + 0.5) * SQUARE_SIZE * zoom, y: (top + (row + 0.5) * SQUARE_SIZE) * zoom }
        press(piece, 'pointerdown', at, pointerType)
        press(piece, 'pointerup', at, pointerType)
      }
      return { tapBoard, tapPiece, summary }
    }

    it('keeps the stops drawn when the tapped square cannot follow them, and says why', async () => {
      const { summary } = await chosenC2()
      fireEvent.click(screen.getByRole('button', { name: /Continue the route with Red army to C3/ }))
      expect(summary()).toContain('B2 → C2 → C3')

      fireEvent.click(screen.getByRole('button', { name: 'B3 cannot be added to the route' }))
      expect(summary()).toContain('B2 → C2 → C3')
      expect(summary()).toContain('B3 cannot be added: C3 is locked by Communism, so the move ends there.')

      // The sentence goes with the route it was about
      fireEvent.click(screen.getByRole('button', { name: 'Remove last stop' }))
      expect(summary()).toContain('B2 → C2')
      expect(summary()).not.toContain('cannot be added')
      cleanup()
    })

    it('still replaces a route of one stop when the tapped square cannot follow it', async () => {
      // An army cannot walk on from a relic, so nothing can follow C2
      const { summary } = await chosenC2([{ assetId: 'relics/ark_of_the_covenant', column: 2, row: 1 }])
      fireEvent.click(screen.getByRole('button', { name: /Route Red army to B3/ }))
      expect(summary()).toContain('B2 → B3')
      cleanup()
    })

    it('says the walk cannot go on from a relic an army has to stop on', async () => {
      const { summary } = await chosenC2([{ assetId: 'relics/ark_of_the_covenant', column: 1, row: 0 }])
      fireEvent.click(screen.getByRole('button', { name: /Continue the route with Red army to B1/ }))
      fireEvent.click(screen.getByRole('button', { name: 'A3 cannot be added to the route' }))
      expect(summary()).toContain('A3 cannot be added: the route cannot go on from B1.')
      cleanup()
    })

    it.each(['touch', 'mouse'])('keeps a route with stops for a %s tap on a tile or a marker', async (pointerType) => {
      const { tapBoard, tapPiece, summary } = await chosenC2([{ assetId: 'resources/hut', column: 3, row: 3 }])
      fireEvent.click(screen.getByRole('button', { name: /Continue the route with Red army to C3/ }))
      tapBoard(pointerType)
      tapPiece('extra-resources/hut', 3, 3, pointerType)
      expect(summary()).toContain('B2 → C2 → C3')
      cleanup()
    })

    it('adds the locked square as the next stop when it is tapped after Add waypoint', async () => {
      const { summary } = await chosenC2()
      fireEvent.click(screen.getByRole('button', { name: 'Add waypoint' }))
      // It cannot be walked through on the way to C2, so it is offered as the stop after it
      expect(screen.queryByRole('button', { name: 'Route through C3' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: /Continue the route with Red army to C3/ }))
      expect(summary()).toContain('B2 → C2 → C3')
      cleanup()
    })

    it.each(['touch', 'mouse'])('does not drop the route for a %s tap on a square that is no target while a waypoint is being added', async (pointerType) => {
      const { tapBoard, summary } = await chosenC2()
      fireEvent.click(screen.getByRole('button', { name: 'Add waypoint' }))
      tapBoard(pointerType)
      expect(summary()).toContain('B2 → C2')
      expect(summary()).toContain('Tap a square to route through it.')
      cleanup()
    })
  })

  it('keeps the route already drawn when another destination is tapped; a square on the route starts over (issue #362)', async () => {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    const travel = vi.spyOn(api, 'travelFigure').mockResolvedValue({} as PlayerView)
    const army = findBoardAsset('figures/redarmy')
    const back = findBoardAsset('tiles/tileback')
    if (army === undefined || back === undefined) throw new Error('missing asset')
    const top = mapTop(createBoard())
    const pieces: BoardPiece[] = [
      {
        id: 'tile-back', assetId: back.id, path: back.path, label: back.label, category: 'tile',
        x: 0, y: top, width: back.width, height: back.height, rotation: 0, placedBy: 'player-one',
      },
      {
        id: 'army-1', assetId: army.id, path: army.path, label: army.label, category: 'figure',
        x: SQUARE_SIZE + (SQUARE_SIZE - army.width) / 2,
        y: top + SQUARE_SIZE + (SQUARE_SIZE - army.height) / 2,
        width: army.width, height: army.height, rotation: 0, placedBy: 'player-one',
      },
    ]
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        movementPlayer={{
          playerId: 'p1', color: 'Red', civilization: null, stats: { mvmt: '4' }, items: [], socialPolicies: [], techsChosen: [], playerTurns: [],
        }}
        movementTurn={1}
        run={async action => { await action() }}
      />,
    )
    const select = () => {
      const tile = container.querySelector('[data-piece-id="army-1"]')
      if (!(tile instanceof HTMLElement)) throw new Error('piece missing')
      const event = new Event('pointerdown', { bubbles: true })
      for (const [name, value] of Object.entries({
        pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, clientX: 20, clientY: 20,
      })) Object.defineProperty(event, name, { value })
      tile.dispatchEvent(event)
    }
    select()

    fireEvent.click(await screen.findByRole('button', { name: /Route Red army to B3, 1 square/ }))
    // C2 is one square away, but the player drew B3 first: the route goes on from B3 instead of starting over
    fireEvent.click(await screen.findByRole('button', { name: /Continue the route with Red army to C2/ }))
    expect(screen.getAllByRole('status').some((node) => node.textContent?.includes('3 movement, 1 left'))).toBe(true)
    expect(travel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    await waitFor(() =>
      expect(travel).toHaveBeenCalledWith('game', 'army-1', 2, 1, false, false, false, [
        { column: 1, row: 2 },
        { column: 2, row: 2 },
        { column: 2, row: 1 },
      ]),
    )

    // Remove last drops the destination: the route ends at the stop before it
    travel.mockClear()
    select()
    fireEvent.click(await screen.findByRole('button', { name: /Route Red army to B3, 1 square/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Continue the route with Red army to C2/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove last stop' }))
    expect(screen.getAllByRole('status').some((node) => node.textContent?.includes('1 movement, 3 left'))).toBe(true)
    expect((screen.getByRole('button', { name: 'Remove last stop' }) as HTMLButtonElement).disabled).toBe(true)

    // With every movement spent there is nothing to route through, so Add waypoint is off
    fireEvent.click(await screen.findByRole('button', { name: /Continue the route with Red army to D3/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Continue the route with Red army to D2/ }))
    expect(screen.getAllByRole('status').some((node) => node.textContent?.includes('4 movement, 0 left'))).toBe(true)
    expect((screen.getByRole('button', { name: 'Add waypoint' }) as HTMLButtonElement).disabled).toBe(true)

    // Tapping a square the route already passes starts over with the shortest way there
    travel.mockClear()
    select()
    fireEvent.click(await screen.findByRole('button', { name: /Route Red army to B3, 1 square/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Continue the route with Red army to C2/ }))
    expect(screen.getAllByRole('status').some((node) => node.textContent?.includes('3 movement, 1 left'))).toBe(true)
    fireEvent.click(await screen.findByRole('button', { name: /Route Red army to B3, 1 square/ }))
    expect(screen.getAllByRole('status').some((node) => node.textContent?.includes('1 movement, 3 left'))).toBe(true)
  })

  it.each([
    [true, true],
    [false, false],
  ])('asks before an army enters its own city centre and sends the answer (F&F p. 7): OK %s', async (answer, disband) => {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    const travel = vi.spyOn(api, 'travelFigure').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(answer)
    const top = mapTop(createBoard())
    const at = (assetId: string, id: string, column: number, row: number): BoardPiece => {
      const asset = findBoardAsset(assetId)
      if (asset === undefined) throw new Error(`missing ${assetId}`)
      return {
        id,
        assetId,
        path: asset.path,
        label: asset.label,
        category: asset.category,
        x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
        y: top + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
        width: asset.width,
        height: asset.height,
        rotation: 0,
        placedBy: 'player-one',
      }
    }
    const back = findBoardAsset('tiles/tileback')
    if (back === undefined) throw new Error('missing tile back asset')
    const tileBack = { ...at('tiles/tileback', 'tile-back', 0, 0), x: 0, y: top }
    const city = at('cities/redcity2', 'city-1', 1, 2)
    const army = at('figures/redarmy', 'army-1', 1, 1)
    const movementPlayer: MovementPlayer = {
      playerId: 'p1', color: 'Red',
      civilization: null,
      stats: { mvmt: '2' },
      items: [],
      socialPolicies: [],
      techsChosen: [],
      playerTurns: [],
    }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [tileBack, city, army] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        viewerColor="Red"
        movementPlayer={movementPlayer}
        movementTurn={1}
        run={async action => { await action() }}
      />,
    )

    const tile = container.querySelector('[data-piece-id="army-1"]')
    if (!(tile instanceof HTMLElement)) throw new Error('piece missing')
    const event = new Event('pointerdown', { bubbles: true })
    for (const [name, value] of Object.entries({
      pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX: 20, clientY: 20,
    })) Object.defineProperty(event, name, { value })
    tile.dispatchEvent(event)

    fireEvent.click(await screen.findByRole('button', { name: /Route Red army to B3/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    // A figure cannot stand in a city: Disband, or Cancel, which moves nothing
    expect(await screen.findByText(/Red army cannot stand in City B3: it is disbanded there for a fortification marker/)).toBeTruthy()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: disband ? 'Disband' : 'Cancel' }))
    if (disband) await waitFor(() => expect(travel).toHaveBeenCalledWith('game', 'army-1', 1, 2, true, false, false, [{ column: 1, row: 2 }]))
    else {
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(travel).not.toHaveBeenCalled()
    }

    // Elsewhere nothing is asked
    confirm.mockClear()
    tile.dispatchEvent(event)
    fireEvent.click(await screen.findByRole('button', { name: /Route Red army to A2/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    await waitFor(() => expect(travel).toHaveBeenCalledWith('game', 'army-1', 0, 1, false, false, false, [{ column: 0, row: 1 }]))
    expect(confirm).not.toHaveBeenCalled()
    confirm.mockRestore()
    travel.mockRestore()
    cleanup()
  })

  it('does not send a Russian scout into an enemy city when there is nothing to steal, and says why (issue #368)', async () => {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    const travel = vi.spyOn(api, 'travelFigure').mockResolvedValue({} as PlayerView)
    const errors: string[] = []
    const top = mapTop(createBoard())
    const at = (assetId: string, id: string, column: number, row: number): BoardPiece => {
      const asset = findBoardAsset(assetId)
      if (asset === undefined) throw new Error(`missing ${assetId}`)
      return {
        id, assetId, path: asset.path, label: asset.label, category: asset.category,
        x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
        y: top + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
        width: asset.width, height: asset.height, rotation: 0, placedBy: 'player-one',
      }
    }
    const tileBack = { ...at('tiles/tileback', 'tile-back', 0, 0), x: 0, y: top }
    const movementPlayer: MovementPlayer = { playerId: 'p1', color: 'Red', civilization: { name: 'Russians' }, stats: { mvmt: '2' }, items: [], socialPolicies: [], techsChosen: [], playerTurns: [] }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [tileBack, at('cities/bluecity2', 'city-1', 1, 2), at('figures/redscout', 'scout-1', 1, 1)] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        viewerColor="Red"
        viewerCivilization="Russians"
        stealableByColour={{}}
        movementPlayer={movementPlayer}
        movementTurn={1}
        run={async (action) => {
          try {
            await action()
          } catch (caught) {
            errors.push(caught instanceof Error ? caught.message : String(caught))
          }
        }}
      />,
    )
    const tile = container.querySelector('[data-piece-id="scout-1"]')
    if (!(tile instanceof HTMLElement)) throw new Error('piece missing')
    const event = new Event('pointerdown', { bubbles: true })
    for (const [name, value] of Object.entries({ pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX: 20, clientY: 20 })) Object.defineProperty(event, name, { value })
    tile.dispatchEvent(event)
    fireEvent.click(await screen.findByRole('button', { name: /Route Red scout to B3/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    await waitFor(() => expect(errors[0]).toContain('Nothing to steal there now'))
    expect(travel).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
    travel.mockRestore()
    cleanup()
  })

  it.each([
    ['Attack the city', true],
    ['Cancel', false],
  ] as const)('asks any army before it attacks another player’s city, and Cancel moves nothing (issue #368): %s', async (answer, moves) => {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    const travel = vi.spyOn(api, 'travelFigure').mockResolvedValue({} as PlayerView)
    const top = mapTop(createBoard())
    const at = (assetId: string, id: string, column: number, row: number): BoardPiece => {
      const asset = findBoardAsset(assetId)
      if (asset === undefined) throw new Error(`missing ${assetId}`)
      return {
        id, assetId, path: asset.path, label: asset.label, category: asset.category,
        x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
        y: top + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
        width: asset.width, height: asset.height, rotation: 0, placedBy: 'player-one',
      }
    }
    const tileBack = { ...at('tiles/tileback', 'tile-back', 0, 0), x: 0, y: top }
    const movementPlayer: MovementPlayer = { playerId: 'p1', color: 'Red', civilization: { name: 'Romans' }, stats: { mvmt: '2' }, items: [], socialPolicies: [], techsChosen: [], playerTurns: [] }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [tileBack, at('cities/bluecity2', 'city-1', 1, 2), at('figures/redarmy', 'army-1', 1, 1)] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        viewerColor="Red"
        viewerCivilization="Romans"
        movementPlayer={movementPlayer}
        movementTurn={1}
        run={async action => { await action() }}
      />,
    )
    const tile = container.querySelector('[data-piece-id="army-1"]')
    if (!(tile instanceof HTMLElement)) throw new Error('piece missing')
    const event = new Event('pointerdown', { bubbles: true })
    for (const [name, value] of Object.entries({ pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX: 20, clientY: 20 })) Object.defineProperty(event, name, { value })
    tile.dispatchEvent(event)
    fireEvent.click(await screen.findByRole('button', { name: /Route Red army to B3/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    expect(await screen.findByText(/another player's city. Attack it with/)).toBeTruthy()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: answer }))
    if (moves) await waitFor(() => expect(travel).toHaveBeenCalledWith('game', 'army-1', 1, 2, false, false, false, [{ column: 1, row: 2 }]))
    else {
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(travel).not.toHaveBeenCalled()
    }
    travel.mockRestore()
    cleanup()
  })

  it.each([
    ['figures/redarmy', 'Steal a tech', true],
    ['figures/redarmy', 'Attack', false],
    ['figures/redarmy', 'Cancel', null],
    ['figures/redscout', 'Steal a tech', true],
    ['figures/redscout', 'Cancel', null],
  ] as const)('asks a Russian figure that enters another player’s city to steal a tech, attack (army) or cancel (issue #368): %s %s', async (figure, answer, sacrifices) => {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    const travel = vi.spyOn(api, 'travelFigure').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const top = mapTop(createBoard())
    const at = (assetId: string, id: string, column: number, row: number): BoardPiece => {
      const asset = findBoardAsset(assetId)
      if (asset === undefined) throw new Error(`missing ${assetId}`)
      return {
        id,
        assetId,
        path: asset.path,
        label: asset.label,
        category: asset.category,
        x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
        y: top + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
        width: asset.width,
        height: asset.height,
        rotation: 0,
        placedBy: 'player-one',
      }
    }
    const tileBack = { ...at('tiles/tileback', 'tile-back', 0, 0), x: 0, y: top }
    const city = at('cities/bluecity2', 'city-1', 1, 2)
    const army = at(figure, 'army-1', 1, 1)
    const movementPlayer: MovementPlayer = {
      playerId: 'p1', color: 'Red',
      civilization: { name: 'Russians' },
      stats: { mvmt: '2' },
      items: [],
      socialPolicies: [],
      techsChosen: [],
      playerTurns: [],
    }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [tileBack, city, army] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        viewerColor="Red"
        viewerCivilization="Russians"
        stealableByColour={{ blue: ['Pottery'] }}
        movementPlayer={movementPlayer}
        movementTurn={1}
        run={async action => { await action() }}
      />,
    )
    const tile = container.querySelector('[data-piece-id="army-1"]')
    if (!(tile instanceof HTMLElement)) throw new Error('piece missing')
    const event = new Event('pointerdown', { bubbles: true })
    for (const [name, value] of Object.entries({
      pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX: 20, clientY: 20,
    })) Object.defineProperty(event, name, { value })
    tile.dispatchEvent(event)

    fireEvent.click(await screen.findByRole('button', { name: figure === 'figures/redarmy' ? /Route Red army to B3/ : /Route Red scout to B3/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    expect(await screen.findByText(/enters an enemy city on B3/)).toBeTruthy()
    const dialog = within(screen.getByRole('dialog'))
    // A scout cannot attack, so it is only offered the steal; the primary answer has the focus
    expect(dialog.queryByRole('button', { name: 'Attack' }) !== null).toBe(figure === 'figures/redarmy')
    expect(document.activeElement).toBe(dialog.getByRole('button', { name: 'Steal a tech' }))
    fireEvent.click(dialog.getByRole('button', { name: answer }))
    // Cancel moves nothing; Attack is an ordinary move, which fights if armies defend the city
    if (sacrifices === null) {
      await waitFor(() => expect(screen.queryByText(/enters an enemy city on B3/)).toBeNull())
      expect(travel).not.toHaveBeenCalled()
      confirm.mockRestore()
      travel.mockRestore()
      cleanup()
      return
    }
    expect(confirm).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(travel).toHaveBeenCalledWith(
        ...(sacrifices
          ? (['game', 'army-1', 1, 2, false, false, false, [{ column: 1, row: 2 }], true] as const)
          : (['game', 'army-1', 1, 2, false, false, false, [{ column: 1, row: 2 }]] as const)),
      ),
    )
    confirm.mockRestore()
    travel.mockRestore()
    cleanup()
  })

  async function openMovementFixture(outOfTurnQuestion: string | null, tileChoice?: { readonly mayExplore: boolean }) {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    const explore = vi.spyOn(api, 'exploreSquare').mockResolvedValue({} as PlayerView)
    const travel = vi.spyOn(api, 'travelFigure').mockResolvedValue({} as PlayerView)
    const army = findBoardAsset('figures/redarmy')
    if (army === undefined) throw new Error('missing army asset')
    const top = mapTop(createBoard())
    const back = findBoardAsset('tiles/tileback')
    if (back === undefined) throw new Error('missing tile back asset')
    const tileBack: BoardPiece = {
      id: 'tile-back',
      assetId: back.id,
      path: back.path,
      label: back.label,
      category: 'tile',
      x: 0,
      y: top,
      width: back.width,
      height: back.height,
      rotation: 0,
      placedBy: 'player-one',
    }
    const boardPiece: BoardPiece = {
      id: 'army-1',
      assetId: army.id,
      path: army.path,
      label: army.label,
      category: 'figure',
      x: 3 * SQUARE_SIZE + (SQUARE_SIZE - army.width) / 2,
      y: top + SQUARE_SIZE + (SQUARE_SIZE - army.height) / 2,
      width: army.width,
      height: army.height,
      rotation: 0,
      placedBy: 'player-one',
    }
    const movementPlayer: MovementPlayer = {
      playerId: 'p1', color: 'Red',
      civilization: null,
      stats: { mvmt: '2' },
      items: [],
      socialPolicies: [],
      techsChosen: [],
      playerTurns: [],
    }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [tileBack, boardPiece] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        movementPlayer={movementPlayer}
        movementTurn={1}
        outOfTurnQuestion={outOfTurnQuestion}
        {...(tileChoice === undefined ? {} : { tileChoice })}
        run={async action => { await action() }}
      />,
    )

    const tile = container.querySelector('[data-piece-id="army-1"]')
    if (!(tile instanceof HTMLElement)) throw new Error('piece missing')
    const event = new Event('pointerdown', { bubbles: true })
    for (const [name, value] of Object.entries({
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      clientX: 20,
      clientY: 20,
    })) Object.defineProperty(event, name, { value })
    tile.dispatchEvent(event)

    const moves = await screen.findAllByRole('button', { name: /Route Red army to/ })
    const fog = screen.queryByRole('button', { name: /Explore E2 with Red army for 1 movement/ })
    return { explore, travel, fog: fog as HTMLElement, moves }
  }

  it('offers no exploring, direct or after a walk, when the tile choice rule bars it now (#497)', async () => {
    await openMovementFixture('It is not your turn.', { mayExplore: false })
    expect(screen.queryByRole('button', { name: /explore/i })).toBeNull()
    cleanup()
  })

  it.each([
    ['without the tile choice rule', undefined, 'Spend 1 movement to explore E2? The next map tile is drawn and placed there.'],
    ['with the tile choice rule', { mayExplore: true }, 'Spend 1 movement to explore E2?'],
  ])('asks before exploring %s', async (_, tileChoice, question) => {
    const { explore, fog } = await openMovementFixture(null, tileChoice)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    fireEvent.click(fog)
    expect(confirm).toHaveBeenCalledWith(question)
    expect(explore).not.toHaveBeenCalled()
    confirm.mockRestore()
    explore.mockRestore()
    cleanup()
  })

  it('offers to explore the fog next to the viewer’s figure for 1 movement (issue #302)', async () => {
    const { explore, fog } = await openMovementFixture(null)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.click(fog)

    await waitFor(() => expect(explore).toHaveBeenCalledWith('game', 'army-1', 4, 1))
    explore.mockRestore()
    cleanup()
  })

  async function openStackFixture(options: { readonly overlay?: boolean; readonly scoutSpent?: boolean; readonly scoutUsed?: number; readonly hutAtC2?: boolean; readonly token?: 'resources/hut' | 'resources/village'; readonly extraArmy?: boolean; readonly pacifism?: boolean } = {}) {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    const group = vi.spyOn(api, 'travelGroup').mockResolvedValue({} as PlayerView)
    const exploreGroup = vi.spyOn(api, 'exploreGroup').mockResolvedValue({} as PlayerView)
    const travel = vi.spyOn(api, 'travelFigure').mockResolvedValue({} as PlayerView)
    const top = mapTop(createBoard())
    const back = findBoardAsset('tiles/tileback')
    const army = findBoardAsset('figures/redarmy')
    const scout = findBoardAsset('figures/redscout')
    if (back === undefined || army === undefined || scout === undefined) throw new Error('missing asset')
    const at = (asset: NonNullable<typeof army>, id: string, dx: number, spent = false): BoardPiece => ({
      id,
      assetId: asset.id,
      path: asset.path,
      label: asset.label,
      category: 'figure',
      x: 1 * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2 + dx,
      y: top + SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
      width: asset.width,
      height: asset.height,
      rotation: 0,
      placedBy: 'player-one',
      ...(spent ? { movement: { turn: 1, used: 3, locked: true, reason: 'travel' as const } } : {}),
    })
    const tileBack: BoardPiece = {
      id: 'tile-back',
      assetId: back.id,
      path: back.path,
      label: back.label,
      category: 'tile',
      x: 0,
      y: top,
      width: back.width,
      height: back.height,
      rotation: 0,
      placedBy: 'player-one',
    }
    const movementPlayer: MovementPlayer = {
      playerId: 'p1', color: 'Red',
      civilization: null,
      stackingLimit: options.extraArmy === true ? 3 : 2,
      stats: { mvmt: '3' },
      items: [],
      socialPolicies: options.pacifism === true ? [{ name: 'Pacifism', hidden: false } as MovementPlayer['socialPolicies'][number]] : [],
      techsChosen: [],
      playerTurns: [],
    }
    const hutAsset = findBoardAsset(options.token ?? 'resources/hut')
    if (hutAsset === undefined) throw new Error('missing hut')
    const hutPiece: BoardPiece | null = options.hutAtC2 === true
      ? {
          id: 'hut-1', assetId: hutAsset.id, path: hutAsset.path, label: hutAsset.label, category: 'resource',
          x: 2 * SQUARE_SIZE + (SQUARE_SIZE - hutAsset.width) / 2,
          y: top + SQUARE_SIZE + (SQUARE_SIZE - hutAsset.height) / 2,
          width: hutAsset.width, height: hutAsset.height, rotation: 0, placedBy: 'player-one',
        }
      : null
    const board = { ...createBoard(), pieces: [tileBack, at(army, 'army-1', -20), { ...at(scout, 'scout-1', 20, options.scoutSpent === true), ...(options.scoutUsed === undefined ? {} : { movement: { turn: 1, used: options.scoutUsed, locked: false, reason: 'travel' as const } }) }, ...(options.extraArmy === true ? [at(army, 'army-2', 0)] : []), ...(hutPiece === null ? [] : [hutPiece])] }
    const { container, rerender } = render(
      <BoardView
        gameId="game"
        board={board}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        movementPlayer={movementPlayer}
        movementTurn={1}
        outOfTurnQuestion={null}
        movementOverlay={options.overlay ?? true}
        run={async action => { await action() }}
      />,
    )
    const without = (id: string): void => {
      rerender(
        <BoardView
          gameId="game"
          board={{ ...board, pieces: board.pieces.filter((piece) => piece.id !== id) }}
          numOfPlayers={2}
          areas={[]}
          busy={false}
          movementPlayer={movementPlayer}
          movementTurn={1}
          outOfTurnQuestion={null}
          movementOverlay={options.overlay ?? true}
          run={async action => { await action() }}
        />,
      )
    }
    const tap = (id: string, pointerType = 'mouse') => {
      const piece = container.querySelector(`[data-piece-id="${id}"]`)
      if (!(piece instanceof HTMLElement)) throw new Error('piece missing')
      for (const type of ['pointerdown', 'pointerup']) {
        const event = new Event(type, { bubbles: true })
        for (const [name, value] of Object.entries({ pointerId: 1, pointerType, isPrimary: true, button: 0, clientX: 20, clientY: 20 })) {
          Object.defineProperty(event, name, { value })
        }
        piece.dispatchEvent(event)
      }
    }
    return { group, exploreGroup, travel, tap, without }
  }

  it('lets a group with a scout take a hut: the army goes on alone and the scout stays free to move (issue #362)', async () => {
    const { group, travel, tap } = await openStackFixture({ hutAtC2: true })
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    tap('army-1')
    expect(await screen.findAllByRole('button', { name: 'Moving all 2' })).not.toHaveLength(0)
    fireEvent.click((await screen.findAllByRole('button', { name: /Route Red army to C2, 1 square/ }))[0] as HTMLElement)
    expect(screen.getAllByRole('status').some((node) => node.textContent?.includes('the scouts stay'))).toBe(true)
    expect(screen.getAllByRole('status').some((node) => node.textContent?.includes('1 movement, 2 left'))).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    await waitFor(() => expect(travel).toHaveBeenCalledTimes(1))
    expect(travel.mock.calls[0]?.slice(1, 4)).toEqual(['army-1', 2, 1])
    expect(travel.mock.calls[0]?.[7]).toEqual([{ column: 2, row: 1 }])
    expect(group).not.toHaveBeenCalled()
  })

  it('counts the armies’ own movement on a hut route when the scout has spent some (issue #362)', async () => {
    const { travel, tap } = await openStackFixture({ hutAtC2: true, scoutUsed: 1 })
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    tap('army-1')
    expect(await screen.findAllByRole('button', { name: 'Moving all 2' })).not.toHaveLength(0)
    fireEvent.click((await screen.findAllByRole('button', { name: /Route Red army to C2, 1 square/ }))[0] as HTMLElement)
    // The army has all 3 movement, the scout only 2: the group's 2 must not be what the bar shows
    expect(screen.getAllByRole('status').some((node) => node.textContent?.includes('1 movement, 2 left'))).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    await waitFor(() => expect(travel).toHaveBeenCalledTimes(1))
    expect(travel.mock.calls[0]?.[1]).toBe('army-1')
  })

  it('sends two armies of a group with a scout together onto a village and asks the army’s questions (issue #362)', async () => {
    const { group, travel, tap } = await openStackFixture({ hutAtC2: true, token: 'resources/village', extraArmy: true })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    tap('army-1')
    expect(await screen.findAllByRole('button', { name: 'Moving all 3' })).not.toHaveLength(0)
    fireEvent.click((await screen.findAllByRole('button', { name: /Route 2 armies to C2, 1 square/ }))[0] as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    expect(await screen.findByText(/ends its move on a village/)).toBeTruthy()
    // There is no moving onto a village without fighting for it
    expect(screen.queryByRole('button', { name: 'Just move there' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Fight the barbarians' }))
    await waitFor(() => expect(group).toHaveBeenCalledTimes(1))
    const [, ids] = group.mock.calls[0] as unknown as [string, string[]]
    expect(ids).toEqual(['army-1', 'army-2'])
    expect(group.mock.calls[0]?.[5]).toMatchObject({ collectToken: false, fightVillage: true })
    expect(travel).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
  })

  it('keeps the group together onto a hut under Pacifism, where scouts may enter huts (issue #362)', async () => {
    const { group, tap } = await openStackFixture({ hutAtC2: true, pacifism: true })
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    tap('army-1')
    expect(await screen.findAllByRole('button', { name: 'Moving all 2' })).not.toHaveLength(0)
    fireEvent.click((await screen.findAllByRole('button', { name: /Route 2 figures to C2, 1 square/ }))[0] as HTMLElement)
    expect(screen.getAllByRole('status').some((node) => node.textContent?.includes('the scouts stay'))).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    await waitFor(() => expect(group).toHaveBeenCalledTimes(1))
    expect((group.mock.calls[0] as unknown as [string, string[]])[1]).toEqual(['army-1', 'scout-1'])
  })

  it('moves a stack together by default and one figure alone after a tap on it (issue #362)', async () => {
    const { group, travel, tap } = await openStackFixture()
    tap('army-1')
    // Everyone on the square goes along to begin with
    expect(await screen.findAllByRole('button', { name: 'Moving all 2' })).not.toHaveLength(0)
    const moves = await screen.findAllByRole('button', { name: /Route 2 figures to/ })
    fireEvent.click(moves[0] as HTMLElement)
    expect(await screen.findByText(/2 figures to/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    await waitFor(() => expect(group).toHaveBeenCalledTimes(1))
    const [, ids, , , route] = group.mock.calls[0] as unknown as [string, string[], number, number, unknown[]]
    expect(ids).toEqual(['army-1', 'scout-1'])
    expect(route.length).toBeGreaterThanOrEqual(1)
    expect(travel).not.toHaveBeenCalled()

    // Tapping the stack again picks the tapped figure alone: it then travels alone
    group.mockClear()
    tap('army-1')
    expect(await screen.findAllByRole('button', { name: 'Moving Red army only (1 of 2)' })).not.toHaveLength(0)
    const alone = await screen.findAllByRole('button', { name: /Route Red army to/ })
    fireEvent.click(alone[0] as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    await waitFor(() => expect(travel).toHaveBeenCalledTimes(1))
    expect(group).not.toHaveBeenCalled()
    group.mockRestore()
    travel.mockRestore()
    cleanup()
  })

  it('does not mark the walk-to square of an explore preview as the chosen move, and a tap there asks for the plain move (issue #362)', async () => {
    const { group, exploreGroup, tap } = await openStackFixture()
    tap('army-1')
    const ahead = await screen.findAllByRole('button', { name: /Move 2 figures next to [A-Z]\d+ and explore it/ })
    fireEvent.click(ahead[0] as HTMLElement)
    expect(await screen.findByRole('button', { name: 'Move and explore' })).toBeTruthy()
    // No move square carries the exploration: none is pressed
    const moveCells = Array.from(document.querySelectorAll('button[data-move-column]'))
    expect(moveCells.length).toBeGreaterThan(0)
    expect(moveCells.filter((cell) => cell.getAttribute('aria-pressed') === 'true')).toHaveLength(0)

    // Tapping a move square starts the plain move: the button says Move and nothing is explored
    fireEvent.click(moveCells[0] as HTMLElement)
    fireEvent.click(await screen.findByRole('button', { name: 'Move' }))
    await waitFor(() => expect(group).toHaveBeenCalledTimes(1))
    expect(exploreGroup).not.toHaveBeenCalled()
    group.mockRestore()
    exploreGroup.mockRestore()
    cleanup()
  })

  it('asks the group questions once, about its army, and sends the flags (issue #362)', async () => {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    const group = vi.spyOn(api, 'travelGroup').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const top = mapTop(createBoard())
    const at = (assetId: string, id: string, column: number, row: number): BoardPiece => {
      const asset = findBoardAsset(assetId)
      if (asset === undefined) throw new Error(`missing ${assetId}`)
      return {
        id, assetId, path: asset.path, label: asset.label, category: asset.category,
        x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
        y: top + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
        width: asset.width, height: asset.height, rotation: 0, placedBy: 'player-one',
      }
    }
    const tileBack = { ...at('tiles/tileback', 'tile-back', 0, 0), x: 0, y: top }
    const movementPlayer: MovementPlayer = {
      playerId: 'p1', color: 'Red', civilization: null, stackingLimit: 2, stats: { mvmt: '2' }, items: [], socialPolicies: [], techsChosen: [], playerTurns: [],
    }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [tileBack, at('cities/redcity2', 'city-1', 1, 2), at('figures/redscout', 'scout-1', 1, 1), at('figures/redarmy', 'army-1', 1, 1)] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        viewerColor="Red"
        movementPlayer={movementPlayer}
        movementTurn={1}
        run={async action => { await action() }}
      />,
    )
    // The scout is the one tapped, but the question is about the group and its army (a fortification)
    const scout = container.querySelector('[data-piece-id="scout-1"]')
    if (!(scout instanceof HTMLElement)) throw new Error('piece missing')
    const event = new Event('pointerdown', { bubbles: true })
    for (const [name, value] of Object.entries({ pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX: 20, clientY: 20 })) {
      Object.defineProperty(event, name, { value })
    }
    scout.dispatchEvent(event)
    fireEvent.click(await screen.findByRole('button', { name: /Route 2 figures to B3/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    expect(confirm).not.toHaveBeenCalled()
    expect(await screen.findByText(/The group cannot stand in City B3: it is disbanded there for a fortification marker/)).toBeTruthy()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Disband' }))
    await waitFor(() =>
      expect(group).toHaveBeenCalledWith('game', ['scout-1', 'army-1'], 1, 2, [{ column: 1, row: 2 }], { disband: true, collectToken: false, fightVillage: false }),
    )
    group.mockRestore()
    confirm.mockRestore()
    cleanup()
  })

  it('goes from the group to each figure alone and back to the group, by touch on any figure of the stack and by the button (issue #362)', async () => {
    const { tap } = await openStackFixture()
    const moving = async (name: string): Promise<void> => {
      expect(await screen.findAllByRole('button', { name })).not.toHaveLength(0)
    }
    // The first touch only selects the stack, as a group
    tap('army-1', 'touch')
    await moving('Moving all 2')
    // The second touch picks the tapped figure alone
    tap('army-1', 'touch')
    await moving('Moving Red army only (1 of 2)')
    // Any figure of the stack moves it on, so the same spot can be tapped again and again: the other figure, then everyone
    tap('army-1', 'touch')
    await moving('Moving Red scout only (2 of 2)')
    tap('army-1', 'touch')
    await moving('Moving all 2')
    // The tapped figure starts the round: the scout this time
    tap('scout-1', 'touch')
    await moving('Moving Red scout only (2 of 2)')
    tap('scout-1', 'touch')
    await moving('Moving Red army only (1 of 2)')
    tap('scout-1', 'touch')
    await moving('Moving all 2')
    // The button takes the same steps from the selected figure
    fireEvent.click((await screen.findAllByRole('button', { name: 'Moving all 2' }))[0] as HTMLElement)
    await moving('Moving Red scout only (2 of 2)')
    fireEvent.click((await screen.findAllByRole('button', { name: 'Moving Red scout only (2 of 2)' }))[0] as HTMLElement)
    await moving('Moving Red army only (1 of 2)')
    fireEvent.click((await screen.findAllByRole('button', { name: 'Moving Red army only (1 of 2)' }))[0] as HTMLElement)
    await moving('Moving all 2')
    cleanup()
  })

  it('goes round a stack of three from the middle figure and ends on the group (issue #362)', async () => {
    const { tap } = await openStackFixture({ extraArmy: true })
    const moving = async (name: string): Promise<void> => {
      expect(await screen.findAllByRole('button', { name })).not.toHaveLength(0)
    }
    tap('scout-1')
    await moving('Moving all 3')
    tap('scout-1')
    await moving('Moving Red scout only (2 of 3)')
    tap('scout-1')
    await moving('Moving Red army only (3 of 3)')
    tap('scout-1')
    await moving('Moving Red army only (1 of 3)')
    tap('scout-1')
    await moving('Moving all 3')
    cleanup()
  })

  it('ends the round when its anchor leaves the stack, so the group is offered again (issue #362)', async () => {
    const { tap, without } = await openStackFixture({ extraArmy: true })
    const moving = async (name: string): Promise<void> => {
      expect(await screen.findAllByRole('button', { name })).not.toHaveLength(0)
    }
    // The round starts at the first army; the scout is alone now
    tap('army-1')
    await moving('Moving all 3')
    tap('army-1')
    await moving('Moving Red army only (1 of 3)')
    tap('army-1')
    await moving('Moving Red scout only (2 of 3)')
    // The anchor travels away (another tab, an undo): the round cannot come back to it
    without('army-1')
    await moving('Moving all 2')
    cleanup()
  })

  it('sends the figure picked alone, whichever spot of the stack was tapped (issue #362)', async () => {
    const { group, travel, tap } = await openStackFixture()
    tap('army-1')
    expect(await screen.findAllByRole('button', { name: 'Moving all 2' })).not.toHaveLength(0)
    tap('army-1')
    expect(await screen.findAllByRole('button', { name: 'Moving Red army only (1 of 2)' })).not.toHaveLength(0)
    tap('army-1')
    expect(await screen.findAllByRole('button', { name: 'Moving Red scout only (2 of 2)' })).not.toHaveLength(0)
    fireEvent.click((await screen.findAllByRole('button', { name: /Route Red scout to/ }))[0] as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    await waitFor(() => expect(travel).toHaveBeenCalledTimes(1))
    expect(travel.mock.calls[0]?.[1]).toBe('scout-1')
    expect(group).not.toHaveBeenCalled()
    cleanup()
  })

  it('offers no group outside the Movement phase or with a stack mate that has no movement left (issue #362)', async () => {
    const outside = await openStackFixture({ overlay: false })
    outside.tap('army-1')
    await screen.findAllByText(/to place it there by hand/)
    expect(screen.queryByRole('button', { name: /^Moving (all|.* only)/ })).toBeNull()
    cleanup()

    const spent = await openStackFixture({ scoutSpent: true })
    spent.tap('army-1')
    // The scout cannot go, so the army travels alone and is not offered a group
    expect(screen.queryByRole('button', { name: /^Moving (all|.* only)/ })).toBeNull()
    const moves = await screen.findAllByRole('button', { name: /Route Red army to/ })
    fireEvent.click(moves[0] as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
    await waitFor(() => expect(spent.travel).toHaveBeenCalledTimes(1))
    expect(spent.group).not.toHaveBeenCalled()

    // A selected figure with no movement left goes with nobody either
    cleanup()
    const tapSpent = await openStackFixture({ scoutSpent: true })
    tapSpent.tap('scout-1')
    expect(screen.queryByRole('button', { name: /^Moving (all|.* only)/ })).toBeNull()
    cleanup()
  })

  it('walks a stack next to fog and explores it with every figure, as one confirmed move (issue #362)', async () => {
    const { group, exploreGroup, tap } = await openStackFixture()
    tap('army-1')
    const ahead = await screen.findAllByRole('button', { name: /Move 2 figures next to [A-Z]\d+ and explore it/ })
    const first = ahead[0] as HTMLElement
    const column = Number(first.getAttribute('data-explore-ahead-column'))
    const row = Number(first.getAttribute('data-explore-ahead-row'))
    fireEvent.click(first)
    expect(group).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: 'Move and explore' }))

    await waitFor(() => expect(exploreGroup).toHaveBeenCalledWith('game', ['army-1', 'scout-1'], column, row))
    expect(group).toHaveBeenCalledTimes(1)
    expect((group.mock.calls[0] as unknown[])[1]).toEqual(['army-1', 'scout-1'])
    group.mockRestore()
    exploreGroup.mockRestore()
    cleanup()
  })

  it('walks next to fog two squares away and explores it in one confirmed move (issue #362)', async () => {
    const { explore, travel } = await openMovementFixture(null)
    const ahead = await screen.findAllByRole('button', { name: /Move Red army next to [A-Z]\d+ and explore it, 2 movement/ })
    const first = ahead[0] as HTMLElement
    const column = Number(first.getAttribute('data-explore-ahead-column'))
    const row = Number(first.getAttribute('data-explore-ahead-row'))
    fireEvent.click(first)
    // The first tap only previews: nothing is sent until Move and explore
    expect(travel).not.toHaveBeenCalled()
    expect(explore).not.toHaveBeenCalled()
    expect(await screen.findByText(/→ explore [A-Z]\d+/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Move and explore' }))

    await waitFor(() => expect(explore).toHaveBeenCalledWith('game', 'army-1', column, row))
    expect(travel).toHaveBeenCalledTimes(1)
    const [, , toColumn, toRow, disband, collect, fight, route] = travel.mock.calls[0] as unknown[] as [string, string, number, number, boolean, boolean, boolean, unknown[]]
    expect(Math.abs(toColumn - column) + Math.abs(toRow - row)).toBe(1)
    expect([disband, collect, fight]).toEqual([false, false, false])
    expect(route).toHaveLength(1)
    explore.mockRestore()
    travel.mockRestore()
    cleanup()
  })

  it('asks before moving or exploring a figure out of turn and does nothing when declined', async () => {
    const question = 'It is not your turn. Karandras1 is up. Do it anyway?'
    const { explore, travel, fog, moves } = await openMovementFixture(question)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    fireEvent.click(fog)
    fireEvent.click(moves[0] as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))

    expect(confirm).toHaveBeenCalledTimes(2)
    expect(confirm).toHaveBeenNthCalledWith(1, question)
    expect(confirm).toHaveBeenNthCalledWith(2, question)
    expect(explore).not.toHaveBeenCalled()
    expect(travel).not.toHaveBeenCalled()
    confirm.mockRestore()
    explore.mockRestore()
    travel.mockRestore()
    cleanup()
  })

  it('moves a figure out of turn once the question is confirmed', async () => {
    const question = 'It is not your turn. Karandras1 is up. Do it anyway?'
    const { explore, travel, moves } = await openMovementFixture(question)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.click(moves[0] as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))

    expect(confirm).toHaveBeenCalledWith(question)
    await waitFor(() => expect(travel).toHaveBeenCalledTimes(1))
    confirm.mockRestore()
    explore.mockRestore()
    travel.mockRestore()
    cleanup()
  })


  it.each([
    // [the battle on before the move, whether the move brings the Battle panel into view]
    [null, 1],
    ['battle-1', 0],
  ] as const)('offers an enemy square as a red destination and asks before the battle starts, with %s on (issue #302)', async (onBefore, opened) => {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    // The move starts the battle against the owner of the figures: the collapsed Battle panel is opened (as `revealPanel` finds it)
    const travel = vi.spyOn(api, 'travelFigure').mockResolvedValue({ battle: { id: 'battle-1' } } as unknown as PlayerView)
    const toggle = document.createElement('button')
    toggle.setAttribute('aria-controls', 'battle-content')
    toggle.setAttribute('aria-expanded', 'false')
    const toggled = vi.fn()
    toggle.addEventListener('click', toggled)
    document.body.append(toggle)
    const army = findBoardAsset('figures/redarmy')
    if (army === undefined) throw new Error('missing army asset')
    const top = mapTop(createBoard())
    const back = findBoardAsset('tiles/tileback')
    if (back === undefined) throw new Error('missing tile back asset')
    const tileBack: BoardPiece = {
      id: 'tile-back',
      assetId: back.id,
      path: back.path,
      label: back.label,
      category: 'tile',
      x: 0,
      y: top,
      width: back.width,
      height: back.height,
      rotation: 0,
      placedBy: 'player-one',
    }
    const boardPiece: BoardPiece = {
      id: 'army-1',
      assetId: army.id,
      path: army.path,
      label: army.label,
      category: 'figure',
      x: SQUARE_SIZE + (SQUARE_SIZE - army.width) / 2,
      y: top + SQUARE_SIZE + (SQUARE_SIZE - army.height) / 2,
      width: army.width,
      height: army.height,
      rotation: 0,
      placedBy: 'player-one',
    }
    const blue = findBoardAsset('figures/bluearmy')
    if (blue === undefined) throw new Error('missing blue army asset')
    const enemy: BoardPiece = {
      id: 'army-enemy',
      assetId: blue.id,
      path: blue.path,
      label: blue.label,
      category: 'figure',
      x: 2 * SQUARE_SIZE + (SQUARE_SIZE - blue.width) / 2,
      y: top + SQUARE_SIZE + (SQUARE_SIZE - blue.height) / 2,
      width: blue.width,
      height: blue.height,
      rotation: 0,
      placedBy: 'player-two',
    }
    const movementPlayer: MovementPlayer = {
      playerId: 'p1', color: 'Red',
      civilization: null,
      stats: { mvmt: '2' },
      items: [],
      socialPolicies: [],
      techsChosen: [],
      playerTurns: [],
    }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [tileBack, boardPiece, enemy] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        movementPlayer={movementPlayer}
        movementTurn={1}
        battleId={onBefore}
        run={async action => { await action() }}
      />,
    )

    const tile = container.querySelector('[data-piece-id="army-1"]')
    if (!(tile instanceof HTMLElement)) throw new Error('piece missing')
    const event = new Event('pointerdown', { bubbles: true })
    for (const [name, value] of Object.entries({
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      clientX: 20,
      clientY: 20,
    })) Object.defineProperty(event, name, { value })
    tile.dispatchEvent(event)

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const target = await screen.findByRole('button', { name: /Route Red army to C2, 1 square, onto another player’s figures/ })
    expect(target.className).toContain('board-contact-cell')
    fireEvent.click(target)
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('starts a battle against their armies there, unless a battle is already on. The loser'))
    await waitFor(() => expect(travel).toHaveBeenCalledWith('game', 'army-1', 2, 1, false, false, false, [{ column: 2, row: 1 }]))
    await waitFor(() => expect(travel).toHaveBeenCalledTimes(1))
    // The panel opens only for a battle the move started
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(toggled).toHaveBeenCalledTimes(opened)
    toggle.remove()
    travel.mockRestore()
    confirm.mockRestore()
    cleanup()
  })

  it.each([true, false])('tells an army that another player\'s scouts alone are killed at once, with no battle, and sends the answer %s', async (answer) => {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    const travel = vi.spyOn(api, 'travelFigure').mockResolvedValue({} as PlayerView)
    const army = findBoardAsset('figures/redarmy')
    const scout = findBoardAsset('figures/bluescout')
    const back = findBoardAsset('tiles/tileback')
    if (army === undefined || scout === undefined || back === undefined) throw new Error('missing asset')
    const top = mapTop(createBoard())
    const made = (id: string, asset: typeof army, column: number, row: number): BoardPiece => ({
      id,
      assetId: asset.id,
      path: asset.path,
      label: asset.label,
      category: asset.category,
      x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
      y: top + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
      width: asset.width,
      height: asset.height,
      rotation: 0,
      placedBy: 'player-one',
    })
    const movementPlayer: MovementPlayer = {
      playerId: 'p1', color: 'Red',
      civilization: null,
      stats: { mvmt: '2' },
      items: [],
      socialPolicies: [],
      techsChosen: [],
      playerTurns: [],
    }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [{ ...made('tile-back', back, 0, 0), x: 0, y: top }, made('army-1', army, 1, 1), made('scout-enemy', scout, 2, 1)] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        viewerColor="Red"
        movementPlayer={movementPlayer}
        movementTurn={1}
        run={async action => { await action() }}
      />,
    )
    const figure = container.querySelector('[data-piece-id="army-1"]')
    if (!(figure instanceof HTMLElement)) throw new Error('piece missing')
    const event = new Event('pointerdown', { bubbles: true })
    for (const [name, value] of Object.entries({ pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX: 20, clientY: 20 })) {
      Object.defineProperty(event, name, { value })
    }
    figure.dispatchEvent(event)

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(answer)
    fireEvent.click(await screen.findByRole('button', { name: /Route Red army to C2/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('scouts stand alone on C2. Moving there ends the move: the scouts are killed at once, with no battle'))
    expect(confirm).toHaveBeenCalledTimes(1)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(travel).toHaveBeenCalledTimes(answer ? 1 : 0)
    travel.mockRestore()
    confirm.mockRestore()
    cleanup()
  })

  it.each([
    [true, 'resources/hut', 'Draw the hut now?'],
    [false, 'resources/hut', 'Draw the hut now?'],
    [true, 'relics/atlantis', 'relic on C2'],
    [false, 'relics/atlantis', 'relic on C2'],
  ])('asks before drawing the hut or taking the relic the figure ends on and sends the answer %s on %s (issue #364)', async (answer, markerId, question) => {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    const travel = vi.spyOn(api, 'travelFigure').mockResolvedValue({} as PlayerView)
    const army = findBoardAsset('figures/redarmy')
    const hut = findBoardAsset(markerId)
    const back = findBoardAsset('tiles/tileback')
    if (army === undefined || hut === undefined || back === undefined) throw new Error('missing asset')
    const top = mapTop(createBoard())
    const made = (id: string, asset: typeof army, column: number, row: number): BoardPiece => ({
      id,
      assetId: asset.id,
      path: asset.path,
      label: asset.label,
      category: asset.category,
      x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
      y: top + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
      width: asset.width,
      height: asset.height,
      rotation: 0,
      placedBy: 'player-one',
    })
    const movementPlayer: MovementPlayer = {
      playerId: 'p1', color: 'Red',
      civilization: null,
      stats: { mvmt: '2' },
      items: [],
      socialPolicies: [],
      techsChosen: [],
      playerTurns: [],
    }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [{ ...made('tile-back', back, 0, 0), x: 0, y: top }, made('army-1', army, 1, 1), made('hut-1', hut, 2, 1)] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        movementPlayer={movementPlayer}
        movementTurn={1}
        run={async action => { await action() }}
      />,
    )
    const figure = container.querySelector('[data-piece-id="army-1"]')
    if (!(figure instanceof HTMLElement)) throw new Error('piece missing')
    const event = new Event('pointerdown', { bubbles: true })
    for (const [name, value] of Object.entries({ pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX: 20, clientY: 20 })) {
      Object.defineProperty(event, name, { value })
    }
    figure.dispatchEvent(event)

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(answer)
    fireEvent.click(await screen.findByRole('button', { name: /Route Red army to C2/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining(question))
    await waitFor(() =>
      expect(travel).toHaveBeenCalledWith(...(answer ? (['game', 'army-1', 2, 1, false, true, false, [{ column: 2, row: 1 }]] as const) : (['game', 'army-1', 2, 1, false, false, false, [{ column: 2, row: 1 }]] as const))),
    )
    travel.mockRestore()
    confirm.mockRestore()
    cleanup()
  })

  it('still asks about the hut the figure ends on when only an enemy scout stands there: a scout is no contact', async () => {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    const travel = vi.spyOn(api, 'travelFigure').mockResolvedValue({} as PlayerView)
    const army = findBoardAsset('figures/redarmy')
    const hut = findBoardAsset('resources/hut')
    const scout = findBoardAsset('figures/bluescout')
    const back = findBoardAsset('tiles/tileback')
    if (army === undefined || hut === undefined || scout === undefined || back === undefined) throw new Error('missing asset')
    const top = mapTop(createBoard())
    const made = (id: string, asset: typeof army, column: number, row: number, placedBy = 'player-one'): BoardPiece => ({
      id,
      assetId: asset.id,
      path: asset.path,
      label: asset.label,
      category: asset.category,
      x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
      y: top + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
      width: asset.width,
      height: asset.height,
      rotation: 0,
      placedBy,
    })
    const movementPlayer: MovementPlayer = { playerId: 'p1', color: 'Red', civilization: null, stats: { mvmt: '2' }, items: [], socialPolicies: [], techsChosen: [], playerTurns: [] }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [{ ...made('tile-back', back, 0, 0), x: 0, y: top }, made('army-1', army, 1, 1), made('hut-1', hut, 2, 1), made('scout-enemy', scout, 2, 1, 'player-two')] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        movementPlayer={movementPlayer}
        movementTurn={1}
        run={async action => { await action() }}
      />,
    )
    const figure = container.querySelector('[data-piece-id="army-1"]')
    if (!(figure instanceof HTMLElement)) throw new Error('piece missing')
    const event = new Event('pointerdown', { bubbles: true })
    for (const [name, value] of Object.entries({ pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX: 20, clientY: 20 })) {
      Object.defineProperty(event, name, { value })
    }
    figure.dispatchEvent(event)

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const target = await screen.findByRole('button', { name: /Route Red army to C2/ })
    expect(target.className).not.toContain('board-contact-cell')
    fireEvent.click(target)
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Draw the hut now?'))
    await waitFor(() => expect(travel).toHaveBeenCalledWith('game', 'army-1', 2, 1, false, true, false, [{ column: 2, row: 1 }]))
    travel.mockRestore()
    confirm.mockRestore()
    cleanup()
  })

  it.each([
    // [figure, civilization, answer, the question asked, the call, a battle after the move, Battle panel opened]
    ['figures/redarmy', null, true, 'Fight the barbarians for it?', ['game', 'army-1', 2, 1, false, false, true, [{ column: 2, row: 1 }]], true, 1],
    // No battle came of the move (another player's figures): no scroll to an empty arena
    ['figures/redarmy', null, true, 'Fight the barbarians for it?', ['game', 'army-1', 2, 1, false, false, true, [{ column: 2, row: 1 }]], false, 0],
    // Cancelled: the army does not go onto the village at all
    ['figures/redarmy', null, false, 'Fight the barbarians for it?', null, false, 0],
    ['figures/redarmy', 'Zulu', true, 'Draw the village now?', ['game', 'army-1', 2, 1, false, true, false, [{ column: 2, row: 1 }]], false, 0],
    ['figures/redarmy', 'Zulu', false, 'Draw the village now?', ['game', 'army-1', 2, 1, false, false, false, [{ column: 2, row: 1 }]], false, 0],
  ] as const)('asks an army to fight for a village and a Zulu army to draw it: %s, %s, answer %s (case %#)', async (figureId, civilization, answer, question, call, battleAfter, opened) => {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    const travel = vi.spyOn(api, 'travelFigure').mockResolvedValue({ battle: battleAfter ? { id: 'battle-1' } : null } as unknown as PlayerView)
    // The collapsed Battle panel's toggle, as `revealPanel` finds it
    const toggle = document.createElement('button')
    toggle.setAttribute('aria-controls', 'battle-content')
    toggle.setAttribute('aria-expanded', 'false')
    const toggled = vi.fn()
    toggle.addEventListener('click', toggled)
    document.body.append(toggle)
    const figureAsset = findBoardAsset(figureId)
    const village = findBoardAsset('resources/village')
    const back = findBoardAsset('tiles/tileback')
    if (figureAsset === undefined || village === undefined || back === undefined) throw new Error('missing asset')
    const top = mapTop(createBoard())
    const made = (id: string, asset: typeof figureAsset, column: number, row: number): BoardPiece => ({
      id,
      assetId: asset.id,
      path: asset.path,
      label: asset.label,
      category: asset.category,
      x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
      y: top + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
      width: asset.width,
      height: asset.height,
      rotation: 0,
      placedBy: 'player-one',
    })
    const movementPlayer: MovementPlayer = {
      playerId: 'p1',
      color: 'Red',
      civilization: civilization === null ? null : { name: civilization },
      stats: { mvmt: '2' },
      items: [],
      socialPolicies: [],
      techsChosen: [],
      playerTurns: [],
    } as MovementPlayer
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [{ ...made('tile-back', back, 0, 0), x: 0, y: top }, made('army-1', figureAsset, 1, 1), made('village-1', village, 2, 1)] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        viewerCivilization={civilization}
        movementPlayer={movementPlayer}
        movementTurn={1}
        run={async action => { await action() }}
      />,
    )
    const figure = container.querySelector('[data-piece-id="army-1"]')
    if (!(figure instanceof HTMLElement)) throw new Error('piece missing')
    const event = new Event('pointerdown', { bubbles: true })
    for (const [name, value] of Object.entries({ pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX: 20, clientY: 20 })) {
      Object.defineProperty(event, name, { value })
    }
    figure.dispatchEvent(event)

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(answer)
    fireEvent.click(await screen.findByRole('button', { name: /Route Red army to C2/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))

    if (question.startsWith('Fight')) {
      // An army is asked in a dialog, not with a confirm
      expect(confirm).not.toHaveBeenCalled()
      // The route bar has a Cancel of its own: the one in the question is meant
      const dialog = within(await screen.findByRole('dialog'))
      fireEvent.click(dialog.getByRole('button', { name: answer ? 'Fight the barbarians' : 'Cancel' }))
    } else {
      expect(confirm).toHaveBeenCalledTimes(1)
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining(question))
    }
    if (call === null) {
      // The question is closed, and what would follow the answer has had its turn to run, before looking
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
      expect(travel).not.toHaveBeenCalled()
    } else await waitFor(() => expect(travel).toHaveBeenCalledWith(...call))
    // Only the fight question for an army asks anything about the battle; nothing is ever sent as a draw together with it
    expect(travel.mock.calls.some((args) => args[5] === true && args[6] === true)).toBe(false)
    await waitFor(() => expect(toggled).toHaveBeenCalledTimes(opened))
    toggle.remove()
    travel.mockRestore()
    confirm.mockRestore()
    cleanup()
  })



  it('arranges the viewer’s map figure only inside its own square (issue #302)', async () => {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    const army = findBoardAsset('figures/redarmy')
    if (army === undefined) throw new Error('missing army asset')
    const top = mapTop(createBoard())
    const boardPiece: BoardPiece = {
      id: 'army-2',
      assetId: army.id,
      path: army.path,
      label: army.label,
      category: 'figure',
      x: SQUARE_SIZE + (SQUARE_SIZE - army.width) / 2,
      y: top + SQUARE_SIZE + (SQUARE_SIZE - army.height) / 2,
      width: army.width,
      height: army.height,
      rotation: 0,
      placedBy: 'player-one',
    }
    const movementPlayer: MovementPlayer = {
      playerId: 'p1', color: 'Red',
      civilization: null,
      stats: { mvmt: '2' },
      items: [],
      socialPolicies: [],
      techsChosen: [],
      playerTurns: [],
    }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [boardPiece] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        movementPlayer={movementPlayer}
        movementTurn={1}
        run={async action => { await action() }}
      />,
    )
    const tile = container.querySelector('.board-piece')
    const surface = container.querySelector('.board-surface')
    if (!(tile instanceof HTMLElement) || !(surface instanceof HTMLElement)) throw new Error('board elements missing')
    const dispatch = (
      target: HTMLElement,
      pointerType: 'mouse' | 'touch',
      type: 'pointerdown' | 'pointermove' | 'pointerup',
      clientX: number,
      clientY: number,
    ) => {
      const event = new Event(type, { bubbles: true })
      for (const [name, value] of Object.entries({
        pointerId: 1,
        pointerType,
        isPrimary: true,
        button: 0,
        clientX,
        clientY,
      })) Object.defineProperty(event, name, { value })
      target.dispatchEvent(event)
    }
    const pointer = (type: 'pointerdown' | 'pointermove' | 'pointerup', clientX: number, clientY: number) =>
      dispatch(tile, 'mouse', type, clientX, clientY)

    // A click or a first touch only selects: a later tap elsewhere on the board must not move it freely
    for (const pointerType of ['mouse', 'touch'] as const) {
      dispatch(tile, pointerType, 'pointerdown', 20, 20)
      dispatch(tile, pointerType, 'pointerup', 20, 20)
      await act(async () => {})
      dispatch(surface, pointerType, 'pointerdown', 400, 400)
      dispatch(surface, pointerType, 'pointerup', 400, 400)
      await act(async () => {})
    }
    expect(movePiece).not.toHaveBeenCalled()

    // With the figure selected, a touch drag arranges it inside its square
    dispatch(tile, 'touch', 'pointerdown', 20, 20)
    dispatch(tile, 'touch', 'pointerup', 20, 20)
    await act(async () => {})
    dispatch(tile, 'touch', 'pointerdown', 20, 20)
    dispatch(tile, 'touch', 'pointermove', 30, 20)
    dispatch(tile, 'touch', 'pointerup', 30, 20)
    await waitFor(() =>
      expect(movePiece).toHaveBeenCalledWith('game', 'army-2', expect.any(Number), Math.round(boardPiece.y), false),
    )
    movePiece.mockClear()
    // Mouse paths below start unselected
    dispatch(surface, 'mouse', 'pointerdown', 400, 400)
    dispatch(surface, 'mouse', 'pointerup', 400, 400)

    // A drop in another square springs back: travel goes through the highlighted squares
    pointer('pointerdown', 20, 20)
    pointer('pointermove', 400, 20)
    pointer('pointerup', 400, 20)
    expect(movePiece).not.toHaveBeenCalled()

    // A short drag to the right stays in the square: a plain move, no movement spent
    pointer('pointerdown', 20, 20)
    pointer('pointermove', 30, 20)
    pointer('pointerup', 30, 20)
    await waitFor(() =>
      expect(movePiece).toHaveBeenCalledWith('game', 'army-2', expect.any(Number), Math.round(boardPiece.y), false),
    )
    const dragged = movePiece.mock.calls[0]?.[2]
    expect(dragged).toBeGreaterThan(boardPiece.x)
    // Only the centre has to stay in the square
    expect(dragged).toBeLessThan(boardPiece.x + SQUARE_SIZE / 2)

    movePiece.mockClear()
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    await waitFor(() =>
      expect(movePiece).toHaveBeenCalledWith('game', 'army-2', expect.any(Number), Math.round(boardPiece.y), false),
    )
    expect(movePiece.mock.calls[0]?.[2]).toBeGreaterThan(boardPiece.x)
    movePiece.mockRestore()
    cleanup()
  })

  it('selects another piece instead of moving the first one when it is tapped', async () => {
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    const first = { ...piece('resources/hut', 'hut-one'), category: 'resource' as const, label: 'Hut', path: 'resources/hut.png' }
    const second = { ...piece('resources/incense', 'incense-one'), category: 'resource' as const, label: 'Incense', path: 'resources/incense.png', x: 100 }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [first, second] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async action => { await action() }}
      />,
    )
    const pointerTap = (target: HTMLElement, pointerId: number) => {
      for (const type of ['pointerdown', 'pointerup'] as const) {
        const event = new Event(type, { bubbles: true })
        for (const [name, value] of Object.entries({ pointerId, pointerType: 'touch', isPrimary: true, button: 0, clientX: 20, clientY: 20 })) {
          Object.defineProperty(event, name, { value })
        }
        target.dispatchEvent(event)
      }
    }
    const pieces = () => Array.from(container.querySelectorAll<HTMLElement>('.board-piece'))

    pointerTap(pieces()[0] as HTMLElement, 5)
    await screen.findByText('Hut')
    pointerTap(pieces()[1] as HTMLElement, 6)
    await screen.findByText('Incense')
    expect(screen.queryByText('Hut')).toBeNull()
    expect(movePiece).not.toHaveBeenCalled()
    movePiece.mockRestore()
    cleanup()
  })

  describe('map tiles', () => {
    const setup = () => {
      const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
      const board = createBoard()
      const [sx, sy] = slotOrigin(board, board.slots[0] as { x: number; y: number })
      const tileA = { ...piece('tiles/tile01', 'tile-a'), category: 'tile' as const, label: 'Tile A', path: 'tiles/tile01.png', x: sx, y: sy, width: 376, height: 376 }
      const tileB = { ...piece('tiles/tile02', 'tile-b'), category: 'tile' as const, label: 'Tile B', path: 'tiles/tile02.png', x: slotOrigin(board, board.slots[2] as { x: number; y: number })[0], y: slotOrigin(board, board.slots[2] as { x: number; y: number })[1], width: 376, height: 376 }
      const figure = { ...piece('figures/bluearmy', 'army'), category: 'figure' as const, label: 'Army', path: 'figures/bluearmy.png', x: sx + 500, y: sy + 500, width: 33, height: 51 }
      const figure2 = { ...figure, id: 'army2', label: 'Army Two', x: figure.x + 100 }
      const all = [tileA, tileB, figure, figure2]
      const utils = render(
        <BoardView
          gameId="game"
          board={{ ...board, pieces: all }}
          numOfPlayers={2}
          areas={[]}
          busy={false}
          run={async action => { await action() }}
        />,
      )
      const el = (id: string) => {
        const index = all.findIndex(candidate => candidate.id === id)
        return utils.container.querySelectorAll<HTMLElement>('.board-piece')[index] as HTMLElement
      }
      const surface = utils.container.querySelector('.board-surface') as HTMLElement
      let pointerId = 30
      const tap = (target: HTMLElement, clientX = 20, clientY = 20) => {
        pointerId += 1
        for (const type of ['pointerdown', 'pointerup'] as const) {
          const event = new Event(type, { bubbles: true })
          for (const [name, value] of Object.entries({ pointerId, pointerType: 'touch', isPrimary: true, button: 0, clientX, clientY })) {
            Object.defineProperty(event, name, { value })
          }
          target.dispatchEvent(event)
        }
      }
      const zoom = parseFloat(el('tile-b').style.left) / tileB.x
      return { movePiece, board, tileA, tileB, figure, el, surface, tap, zoom, container: utils.container }
    }

    it('a selected tile is cleared by a tap on another tile, without moving', async () => {
      const { movePiece, el, tap, container } = setup()
      tap(el('tile-a'))
      await waitFor(() => expect(container.querySelector('.board-piece.selected')).not.toBeNull())
      expect(screen.queryByRole('status')).toBeNull()
      tap(el('tile-b'))
      await waitFor(() => expect(container.querySelector('.board-piece.selected')).toBeNull())
      expect(movePiece).not.toHaveBeenCalled()
      movePiece.mockRestore()
      cleanup()
    })

    it('a selected tile is replaced by a tap on a figure', async () => {
      const { movePiece, el, tap, container } = setup()
      tap(el('tile-a'))
      tap(el('army'))
      await waitFor(() => expect(container.querySelector('.board-piece.selected')?.getAttribute('data-piece-id')).toBe('army'))
      expect(movePiece).not.toHaveBeenCalled()
      movePiece.mockRestore()
      cleanup()
    })

    it('a selected tile moves into an empty map slot', async () => {
      const { movePiece, board, el, surface, tap, zoom, container } = setup()
      const empty = board.slots[1] as { x: number; y: number }
      const [ex, ey] = slotOrigin(board, empty)
      tap(el('tile-a'))
      await waitFor(() => expect(container.querySelector('.board-piece.selected')).not.toBeNull())
      tap(surface, (ex + 20) * zoom, (ey + 20) * zoom)
      await waitFor(() => expect(movePiece).toHaveBeenCalledWith('game', 'tile-a', ex, ey))
      movePiece.mockRestore()
      cleanup()
    })

    it('a figure on the map has no Move button: it moves with Movement, not by hand (any figure, any phase)', async () => {
      const { movePiece, el, tap, container } = setup()
      tap(el('army'))
      await waitFor(() => expect(container.querySelector('.board-piece.selected')?.getAttribute('data-piece-id')).toBe('army'))
      expect(screen.queryByRole('button', { name: 'Move' })).toBeNull()
      tap(el('army2'))
      await waitFor(() => expect(container.querySelector('.board-piece.selected')?.getAttribute('data-piece-id')).toBe('army2'))
      expect(movePiece).not.toHaveBeenCalled()
      movePiece.mockRestore()
      cleanup()
    })

    const mouse = (target: HTMLElement, type: 'pointerdown' | 'pointermove' | 'pointerup', clientX: number, clientY: number) => {
      const event = new Event(type, { bubbles: true })
      for (const [name, value] of Object.entries({ pointerId: 90, pointerType: 'mouse', isPrimary: true, button: 0, clientX, clientY })) {
        Object.defineProperty(event, name, { value })
      }
      target.dispatchEvent(event)
    }

    it('a mouse drag of a tile works while a figure is selected', async () => {
      const { movePiece, el, container } = setup()
      mouse(el('army'), 'pointerdown', 20, 20)
      mouse(el('army'), 'pointerup', 20, 20)
      await waitFor(() => expect(container.querySelector('.board-piece.selected')?.getAttribute('data-piece-id')).toBe('army'))
      mouse(el('tile-a'), 'pointerdown', 20, 20)
      mouse(el('tile-a'), 'pointermove', 80, 80)
      mouse(el('tile-a'), 'pointerup', 80, 80)
      await waitFor(() => expect(movePiece).toHaveBeenCalledWith('game', 'tile-a', expect.any(Number), expect.any(Number)))
      movePiece.mockRestore()
      cleanup()
    })

    it('arrow keys pressed in floating chat, or already used elsewhere, leave the selected figure alone', async () => {
      const { movePiece, el, container } = setup()
      mouse(el('army'), 'pointerdown', 20, 20)
      mouse(el('army'), 'pointerup', 20, 20)
      await waitFor(() => expect(container.querySelector('.board-piece.selected')?.getAttribute('data-piece-id')).toBe('army'))
      const chat = document.createElement('div')
      chat.className = 'chat-floating'
      const filter = document.createElement('button')
      chat.append(filter)
      document.body.append(chat)
      try {
        filter.focus()
        fireEvent.keyDown(filter, { key: 'ArrowRight' })
        fireEvent.keyDown(filter, { key: 'ArrowDown' })
        filter.blur()
        const used = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
        used.preventDefault()
        document.dispatchEvent(used)
        await act(async () => {})
        expect(movePiece).not.toHaveBeenCalled()
        // The figure is still selected and nudges once focus is back on the board's side
        fireEvent.keyDown(document, { key: 'ArrowRight' })
        await waitFor(() => expect(movePiece).toHaveBeenCalledTimes(1))
      } finally {
        chat.remove()
      }
    })

    it('a drag of another player’s figure into a different square springs back, and the arrow keys only arrange it in its square', async () => {
      const { movePiece, el, board, figure, container } = setup()
      const squareOf = (x: number, y: number) => [Math.floor(x / board.squareSize), Math.floor((y - mapTop(board)) / board.squareSize)]
      mouse(el('army'), 'pointerdown', 20, 20)
      mouse(el('army'), 'pointermove', 400, 220)
      mouse(el('army'), 'pointerup', 400, 220)
      await act(async () => {})
      expect(movePiece).not.toHaveBeenCalled()
      await waitFor(() => expect(container.querySelector('.board-piece.selected')?.getAttribute('data-piece-id')).toBe('army'))
      // Arrow keys arrange it: every request stays in the figure's own square
      for (let step = 0; step < 6; step += 1) fireEvent.keyDown(document, { key: 'ArrowRight' })
      await act(async () => {})
      const home = squareOf(figure.x + figure.width / 2, figure.y + figure.height / 2)
      for (const call of movePiece.mock.calls) {
        expect(squareOf((call[2] as number) + figure.width / 2, (call[3] as number) + figure.height / 2)).toEqual(home)
      }
      movePiece.mockRestore()
      cleanup()
    })

    it('a click or tap on a figure on the map does not arm it, so a tap on a tile never moves it', async () => {
      const { movePiece, el, tap, container } = setup()
      mouse(el('army'), 'pointerdown', 20, 20)
      mouse(el('army'), 'pointerup', 20, 20)
      await waitFor(() => expect(container.querySelector('.board-piece.selected')?.getAttribute('data-piece-id')).toBe('army'))
      expect(screen.queryByRole('status')?.textContent ?? '').not.toContain('Moving Army')
      mouse(el('tile-b'), 'pointerdown', 30, 30)
      mouse(el('tile-b'), 'pointerup', 30, 30)
      await act(async () => {})
      expect(movePiece).not.toHaveBeenCalled()
      tap(el('army2'))
      await waitFor(() => expect(container.querySelector('.board-piece.selected')?.getAttribute('data-piece-id')).toBe('army2'))
      expect(screen.queryByRole('status')?.textContent ?? '').not.toContain('Moving Army Two')
      tap(el('tile-b'))
      await act(async () => {})
      expect(movePiece).not.toHaveBeenCalled()
      movePiece.mockRestore()
      cleanup()
    })
  })

  it('clears a touch selection when tapping outside the board without moving', async () => {
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    const boardPiece = piece('buildings/academy', 'academy-outside')
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [boardPiece] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async action => { await action() }}
      />,
    )
    const tile = container.querySelector('.board-piece')
    if (!(tile instanceof HTMLElement)) throw new Error('board piece missing')
    const dispatchPointer = (target: HTMLElement, type: 'pointerdown' | 'pointerup') => {
      const event = new Event(type, { bubbles: true })
      for (const [name, value] of Object.entries({
        pointerId: 7,
        pointerType: 'touch',
        isPrimary: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      })) Object.defineProperty(event, name, { value })
      target.dispatchEvent(event)
    }

    dispatchPointer(tile, 'pointerdown')
    dispatchPointer(tile, 'pointerup')
    await waitFor(() => expect(container.querySelector('.board-piece')?.classList.contains('selected')).toBe(true))

    const outside = document.createElement('div')
    document.body.appendChild(outside)
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await waitFor(() => expect(container.querySelector('.board-piece')?.classList.contains('selected')).toBe(false))
    outside.remove()
    expect(movePiece).not.toHaveBeenCalled()
    movePiece.mockRestore()
    cleanup()
  })

  it('drags a marked touch piece without scrolling the board', async () => {
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    const boardPiece = piece('buildings/academy', 'academy-drag')
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [boardPiece] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async action => { await action() }}
      />,
    )
    const pointer = (target: HTMLElement, type: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number) => {
      const event = new Event(type, { bubbles: true })
      for (const [name, value] of Object.entries({ pointerId: 2, pointerType: 'touch', isPrimary: true, button: 0, clientX: x, clientY: y })) {
        Object.defineProperty(event, name, { value })
      }
      target.dispatchEvent(event)
    }
    const firstTile = container.querySelector('.board-piece')
    if (!(firstTile instanceof HTMLElement)) throw new Error('board piece missing')
    pointer(firstTile, 'pointerdown', 20, 20)
    pointer(firstTile, 'pointerup', 20, 20)
    await waitFor(() => expect(container.querySelector('.board-piece')?.classList.contains('selected')).toBe(true))

    const markedTile = container.querySelector('.board-piece')
    if (!(markedTile instanceof HTMLElement)) throw new Error('marked board piece missing')
    pointer(markedTile, 'pointerdown', 20, 20)
    pointer(markedTile, 'pointermove', 100, 100)
    pointer(markedTile, 'pointerup', 100, 100)
    await waitFor(() => expect(movePiece).toHaveBeenCalledWith('game', boardPiece.id, expect.any(Number), expect.any(Number)))
    movePiece.mockRestore()
    cleanup()
  })

  it('does not keep destination mode armed after a touch drag moved the piece', async () => {
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    const boardPiece = piece('buildings/academy', 'academy-disarm')
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [boardPiece] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async action => { await action() }}
      />,
    )
    const pointer = (target: HTMLElement, type: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number) => {
      const event = new Event(type, { bubbles: true })
      for (const [name, value] of Object.entries({ pointerId: 8, pointerType: 'touch', isPrimary: true, button: 0, clientX: x, clientY: y })) {
        Object.defineProperty(event, name, { value })
      }
      target.dispatchEvent(event)
    }
    const tile = container.querySelector('.board-piece')
    const surface = container.querySelector('.board-surface')
    if (!(tile instanceof HTMLElement) || !(surface instanceof HTMLElement)) throw new Error('board elements missing')

    pointer(tile, 'pointerdown', 20, 20)
    pointer(tile, 'pointerup', 20, 20)
    await waitFor(() => expect(container.querySelector('.board-piece')?.classList.contains('selected')).toBe(true))

    const markedTile = container.querySelector('.board-piece')
    if (!(markedTile instanceof HTMLElement)) throw new Error('marked board piece missing')
    pointer(markedTile, 'pointerdown', 20, 20)
    pointer(markedTile, 'pointermove', 100, 100)
    pointer(markedTile, 'pointerup', 100, 100)
    await waitFor(() => expect(movePiece).toHaveBeenCalledTimes(1))

    // The drag already moved the piece; a later tap must not move it again.
    pointer(surface, 'pointerdown', 200, 200)
    pointer(surface, 'pointerup', 200, 200)
    await waitFor(() => expect(container.querySelector('.board-piece')?.classList.contains('selected')).toBe(false))
    expect(movePiece).toHaveBeenCalledTimes(1)
    movePiece.mockRestore()
    cleanup()
  })

  it('can select and remove another player-area resource after removing one', async () => {
    const removePiece = vi.spyOn(api, 'removePiece').mockResolvedValue({} as PlayerView)
    const first = { ...piece('resources/hut', 'hut-one'), category: 'resource' as const, label: 'Hut', path: 'resources/hut.png' }
    const second = { ...piece('resources/incense', 'incense-one'), category: 'resource' as const, label: 'Incense', path: 'resources/incense.png', x: 100 }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [first, second] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async action => { await action() }}
      />,
    )
    const pointerTap = (target: HTMLElement, pointerId: number) => {
      for (const type of ['pointerdown', 'pointerup'] as const) {
        const event = new Event(type, { bubbles: true })
        for (const [name, value] of Object.entries({ pointerId, pointerType: 'touch', isPrimary: true, button: 0, clientX: 20, clientY: 20 })) {
          Object.defineProperty(event, name, { value })
        }
        target.dispatchEvent(event)
      }
    }
    const pieces = () => Array.from(container.querySelectorAll<HTMLElement>('.board-piece'))
    pointerTap(pieces()[0] as HTMLElement, 3)
    await waitFor(() => expect(pieces()[0]?.classList.contains('selected')).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(removePiece).toHaveBeenCalledWith('game', first.id))

    pointerTap(pieces()[1] as HTMLElement, 4)
    await waitFor(() => expect(pieces()[1]?.classList.contains('selected')).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(removePiece).toHaveBeenCalledWith('game', second.id))
    removePiece.mockRestore()
    cleanup()
  })
})

describe('BoardView arrow-key nudge (issue #193)', () => {
  const selectByTouchTap = (target: HTMLElement, pointerId: number) => {
    for (const type of ['pointerdown', 'pointerup'] as const) {
      const event = new Event(type, { bubbles: true })
      for (const [name, value] of Object.entries({ pointerId, pointerType: 'touch', isPrimary: true, button: 0, clientX: 20, clientY: 20 })) {
        Object.defineProperty(event, name, { value })
      }
      target.dispatchEvent(event)
    }
  }

  it('does nothing and does not block scrolling when no piece is selected', () => {
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [piece('buildings/academy', 'academy-idle')] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async action => { await action() }}
      />,
    )

    const notCancelled = fireEvent.keyDown(document, { key: 'ArrowRight' })
    expect(notCancelled).toBe(true)
    expect(movePiece).not.toHaveBeenCalled()
    movePiece.mockRestore()
    cleanup()
  })

  it('nudges the selected piece the same visible distance at two different zoom levels', async () => {
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    const boardPiece = piece('buildings/academy', 'academy-nudge')
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [boardPiece] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async action => { await action() }}
      />,
    )
    const tile = container.querySelector('.board-piece')
    if (!(tile instanceof HTMLElement)) throw new Error('board piece missing')
    selectByTouchTap(tile, 1)
    await waitFor(() => expect(tile.classList.contains('selected')).toBe(true))

    setZoom(1)
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    await waitFor(() => expect(movePiece).toHaveBeenCalledTimes(1))
    const stepAtFullZoom = (movePiece.mock.calls[0]?.[2] as number) - boardPiece.x

    movePiece.mockClear()
    setZoom(0.5)
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    await waitFor(() => expect(movePiece).toHaveBeenCalledTimes(1))
    const stepAtHalfZoom = (movePiece.mock.calls[0]?.[2] as number) - boardPiece.x

    // The on-screen distance (board step * zoom) is the same at both zoom
    // levels, so halving zoom doubles the board-coordinate step.
    expect(stepAtHalfZoom).toBeCloseTo(stepAtFullZoom * 2)
    movePiece.mockRestore()
    cleanup()
  })

  it('moves the selected piece in the direction of the pressed arrow key', async () => {
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    // Well clear of every edge, so all four directions actually change the
    // position instead of being clamped back to where the piece started.
    const boardPiece = { ...piece('buildings/academy', 'academy-direction'), x: 200, y: 400 }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [boardPiece] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async action => { await action() }}
      />,
    )
    const tile = container.querySelector('.board-piece')
    if (!(tile instanceof HTMLElement)) throw new Error('board piece missing')
    selectByTouchTap(tile, 1)
    await waitFor(() => expect(tile.classList.contains('selected')).toBe(true))

    const nudge = async (key: string) => {
      movePiece.mockClear()
      fireEvent.keyDown(document, { key })
      await waitFor(() => expect(movePiece).toHaveBeenCalledTimes(1))
      // The 5th argument (snap: false) is what makes the nudge bypass the
      // map-tile snapping (review round 1); assert it explicitly so deleting
      // it cannot slip past the suite unnoticed (review round 2).
      expect(movePiece).toHaveBeenCalledWith('game', boardPiece.id, expect.any(Number), expect.any(Number), false)
      const [, , x, y] = movePiece.mock.calls[0] as [string, string, number, number]
      return { x: x - boardPiece.x, y: y - boardPiece.y }
    }

    expect((await nudge('ArrowRight')).x).toBeGreaterThan(0)
    expect((await nudge('ArrowLeft')).x).toBeLessThan(0)
    expect((await nudge('ArrowDown')).y).toBeGreaterThan(0)
    expect((await nudge('ArrowUp')).y).toBeLessThan(0)
    movePiece.mockRestore()
    cleanup()
  })

  it('does not move the piece while busy or read-only', async () => {
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    const boardPiece = piece('buildings/academy', 'academy-guarded')
    const board = { ...createBoard(), pieces: [boardPiece] }
    const { container, rerender } = render(
      <BoardView gameId="game" board={board} numOfPlayers={2} areas={[]} busy={false} run={async action => { await action() }} />,
    )
    const tile = container.querySelector('.board-piece')
    if (!(tile instanceof HTMLElement)) throw new Error('board piece missing')
    selectByTouchTap(tile, 1)
    await waitFor(() => expect(tile.classList.contains('selected')).toBe(true))

    rerender(
      <BoardView gameId="game" board={board} numOfPlayers={2} areas={[]} busy run={async action => { await action() }} />,
    )
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    expect(movePiece).not.toHaveBeenCalled()

    rerender(
      <BoardView gameId="game" board={board} numOfPlayers={2} areas={[]} busy={false} readOnly run={async action => { await action() }} />,
    )
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    expect(movePiece).not.toHaveBeenCalled()
    movePiece.mockRestore()
    cleanup()
  })

  it('does not draw the replay outline on a spectator board, but keeps it for a replay', () => {
    const renderBoard = (props: { readonly showReadOnlyOutline?: boolean; readonly readOnlyReason?: string } = {}) =>
      render(
        <BoardView
          gameId="game"
          board={createBoard()}
          numOfPlayers={2}
          areas={[]}
          busy={false}
          readOnly
          {...props}
          run={async action => { await action() }}
        />,
      )
    const spectator = renderBoard({
      showReadOnlyOutline: false,
      readOnlyReason: 'Viewing — only players can change the board.',
    })
    const frame = spectator.container.querySelector('.board-frame')
    expect(frame?.classList.contains('replaying')).toBe(false)
    expect(spectator.getByText('Viewing — only players can change the board.')).toBeTruthy()
    spectator.unmount()

    const replay = renderBoard()
    expect(replay.container.querySelector('.board-frame')?.classList.contains('replaying')).toBe(true)
    expect(replay.getByText('Replaying — return to now to make changes.')).toBeTruthy()
  })

  it('leaves an unrelated focused text input alone instead of nudging the piece', async () => {
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    const boardPiece = piece('buildings/academy', 'academy-focus')
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [boardPiece] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async action => { await action() }}
      />,
    )
    const tile = container.querySelector('.board-piece')
    if (!(tile instanceof HTMLElement)) throw new Error('board piece missing')
    selectByTouchTap(tile, 1)
    await waitFor(() => expect(tile.classList.contains('selected')).toBe(true))

    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()

    const notCancelled = fireEvent.keyDown(input, { key: 'ArrowRight' })
    expect(notCancelled).toBe(true)
    expect(movePiece).not.toHaveBeenCalled()

    input.remove()
    movePiece.mockRestore()
    cleanup()
  })

  it('cancels the browser default on a successful nudge, unlike the no-op paths above', async () => {
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    // Well clear of every edge, so the nudge actually goes through.
    const boardPiece = { ...piece('buildings/academy', 'academy-preventdefault'), x: 200, y: 400 }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [boardPiece] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async action => { await action() }}
      />,
    )
    const tile = container.querySelector('.board-piece')
    if (!(tile instanceof HTMLElement)) throw new Error('board piece missing')
    selectByTouchTap(tile, 1)
    await waitFor(() => expect(tile.classList.contains('selected')).toBe(true))

    const cancelled = fireEvent.keyDown(document, { key: 'ArrowRight' })
    expect(cancelled).toBe(false)
    await waitFor(() => expect(movePiece).toHaveBeenCalledTimes(1))
    movePiece.mockRestore()
    cleanup()
  })

  it('does not call the server when the nudge would not move an already-clamped piece', async () => {
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    // Sits exactly at the board's top-left corner, so ArrowUp/ArrowLeft clamp
    // straight back to the same spot — the same no-op guard the drag path
    // already has for a plain click without movement.
    const boardPiece = piece('buildings/academy', 'academy-edge')
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [boardPiece] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async action => { await action() }}
      />,
    )
    const tile = container.querySelector('.board-piece')
    if (!(tile instanceof HTMLElement)) throw new Error('board piece missing')
    selectByTouchTap(tile, 1)
    await waitFor(() => expect(tile.classList.contains('selected')).toBe(true))

    fireEvent.keyDown(document, { key: 'ArrowUp' })
    fireEvent.keyDown(document, { key: 'ArrowLeft' })
    expect(movePiece).not.toHaveBeenCalled()
    movePiece.mockRestore()
    cleanup()
  })
})

describe('BoardView undo and redo', () => {
  const historyEntry = (playerId: string) => ({
    id: 'h1',
    at: null,
    playerId,
    username: 'someone',
    description: 'someone did something',
    change: { kind: 'place' as const, piece: piece('figures/redarmy', 'p1'), onTop: true },
    logLength: 0,
  })

  it('disables Undo when the board has no history yet', () => {
    render(
      <BoardView gameId="game" board={createBoard()} numOfPlayers={2} areas={[]} busy={false} youId="alice" run={async () => undefined} />,
    )
    expect(screen.getByRole('button', { name: 'Undo' }).hasAttribute('disabled')).toBe(true)
    cleanup()
  })

  it('disables Undo when the last change belongs to someone else', () => {
    const board = { ...createBoard(), history: [historyEntry('bob')] }
    render(
      <BoardView gameId="game" board={board} numOfPlayers={2} areas={[]} busy={false} youId="alice" run={async () => undefined} />,
    )
    expect(screen.getByRole('button', { name: 'Undo' }).hasAttribute('disabled')).toBe(true)
    cleanup()
  })

  it('enables Undo and calls the API when the last change is your own', async () => {
    const undoBoard = vi.spyOn(api, 'undoBoard').mockResolvedValue({} as PlayerView)
    const board = { ...createBoard(), history: [historyEntry('alice')] }
    render(
      <BoardView
        gameId="game"
        board={board}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        youId="alice"
        run={async action => { await action() }}
      />,
    )
    const undo = screen.getByRole('button', { name: 'Undo' })
    expect(undo.hasAttribute('disabled')).toBe(false)
    fireEvent.click(undo)
    await waitFor(() => expect(undoBoard).toHaveBeenCalledWith('game'))
    undoBoard.mockRestore()
    cleanup()
  })

  it('disables Undo for a change made before the player ended a phase', () => {
    const board = { ...createBoard(), history: [{ ...historyEntry('alice'), phaseEnded: true as const }] }
    render(
      <BoardView gameId="game" board={board} numOfPlayers={2} areas={[]} busy={false} youId="alice" run={async () => undefined} />,
    )
    expect(screen.getByRole('button', { name: 'Undo' }).hasAttribute('disabled')).toBe(true)
    cleanup()
  })

  it('warns before an Undo that is written in the log, asks again with confirm, and does nothing when declined', async () => {
    const logged = new ApiError(409, 'BOARD_UNDO_LOGGED', 'Undoing this will be written in the game log')
    const undoBoard = vi.spyOn(api, 'undoBoard').mockRejectedValueOnce(logged).mockResolvedValue({} as PlayerView)
    const results: unknown[] = []
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(true).mockReturnValueOnce(false)
    const board = { ...createBoard(), history: [historyEntry('alice')] }
    render(
      <BoardView gameId="game" board={board} numOfPlayers={2} areas={[]} busy={false} youId="alice" run={async (action) => { results.push(await action()) }} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(undoBoard).toHaveBeenLastCalledWith('game', true))
    expect(String(confirm.mock.calls[0]?.[0])).toContain('written in the game log')

    undoBoard.mockReset().mockRejectedValueOnce(logged)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(results).toHaveLength(2))
    expect(results[1]).toBe(ACTION_CANCELLED)
    expect(undoBoard).toHaveBeenCalledTimes(1)
    undoBoard.mockRestore()
    confirm.mockRestore()
    cleanup()
  })

  it('disables Redo until there is something to redo, then calls the API', async () => {
    const redoBoard = vi.spyOn(api, 'redoBoard').mockResolvedValue({} as PlayerView)
    const { rerender } = render(
      <BoardView gameId="game" board={createBoard()} numOfPlayers={2} areas={[]} busy={false} youId="alice" run={async () => undefined} />,
    )
    expect(screen.getByRole('button', { name: 'Redo' }).hasAttribute('disabled')).toBe(true)

    const board = { ...createBoard(), redo: [historyEntry('alice')] }
    rerender(
      <BoardView
        gameId="game"
        board={board}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        youId="alice"
        run={async action => { await action() }}
      />,
    )
    const redo = screen.getByRole('button', { name: 'Redo' })
    expect(redo.hasAttribute('disabled')).toBe(false)
    fireEvent.click(redo)
    await waitFor(() => expect(redoBoard).toHaveBeenCalledWith('game'))
    redoBoard.mockRestore()
    cleanup()
  })
})

describe('relic outline', () => {
  it('marks relic pieces, and only relic pieces, so the stylesheet can frame them', () => {
    const atlantis = findBoardAsset('relics/atlantis')
    if (atlantis === undefined) throw new Error('atlantis missing from manifest')
    const relic: BoardPiece = {
      ...piece('relics/atlantis', 'atlantis-1'),
      path: atlantis.path,
      label: atlantis.label,
      category: 'relic',
    }
    const building = piece('buildings/academy', 'academy-1')

    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [relic, building] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async () => undefined}
      />,
    )

    const relicImage = container.querySelector('[data-piece-id="atlantis-1"]')
    const buildingImage = container.querySelector('[data-piece-id="academy-1"]')
    expect(relicImage?.classList.contains('board-piece-relic')).toBe(true)
    expect(buildingImage?.classList.contains('board-piece-relic')).toBe(false)
    cleanup()
  })

  it('keeps the relic class on a selected relic, where the stylesheet lets .selected win', async () => {
    const atlantis = findBoardAsset('relics/atlantis')
    if (atlantis === undefined) throw new Error('atlantis missing from manifest')
    const relic: BoardPiece = {
      ...piece('relics/atlantis', 'atlantis-1'),
      path: atlantis.path,
      label: atlantis.label,
      category: 'relic',
    }

    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [relic] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async () => undefined}
      />,
    )
    const image = container.querySelector('[data-piece-id="atlantis-1"]')
    if (!(image instanceof HTMLElement)) throw new Error('relic missing from board')
    for (const type of ['pointerdown', 'pointerup']) {
      const event = new Event(type, { bubbles: true })
      for (const [name, value] of Object.entries({
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        button: 0,
        clientX: 5,
        clientY: 5,
      })) Object.defineProperty(event, name, { value })
      image.dispatchEvent(event)
    }

    await waitFor(() => expect(image.classList.contains('selected')).toBe(true))
    expect(image.classList.contains('board-piece-relic')).toBe(true)
    cleanup()
  })
})

describe('blockaded pieces (issue #241)', () => {
  it('draws a blockaded piece greyed and struck through, with text for screen readers and a tooltip (issue #241)', () => {
    const blockaded = piece('buildings/academy', 'academy-blockaded')
    const free = piece('buildings/barracks', 'barracks-free')

    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [blockaded, free] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        blockadedPieceIds={['academy-blockaded']}
        run={async () => undefined}
      />,
    )

    const struck = container.querySelector('[data-piece-id="academy-blockaded"]')
    const other = container.querySelector('[data-piece-id="barracks-free"]')
    expect(struck?.classList.contains('board-piece-blockaded')).toBe(true)
    expect(struck?.getAttribute('title')).toContain('Blockaded by an enemy figure')
    // Not colour alone: the accessible name says so too.
    expect(struck?.getAttribute('alt')).toBe('Academy, blockaded')
    expect(container.querySelectorAll('.board-piece-strike')).toHaveLength(1)
    expect(container.querySelector('.board-piece-strike')?.getAttribute('aria-hidden')).toBe('true')

    expect(other?.classList.contains('board-piece-blockaded')).toBe(false)
    expect(other?.getAttribute('title')).not.toContain('Blockaded')
    expect(other?.getAttribute('alt')).toBe('Academy')
    cleanup()
  })

  it('draws a blockaded wonder like any other blockaded piece', () => {
    const zeus = findBoardAsset('wonders/statueofzeus')
    if (zeus === undefined) throw new Error('statue of zeus missing from manifest')
    const wonder: BoardPiece = {
      ...piece('wonders/statueofzeus', 'zeus-1'),
      path: zeus.path,
      label: zeus.label,
      category: 'wonder',
      ownerId: 'player-me',
    }
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [wonder] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        blockadedPieceIds={['zeus-1']}
        run={async () => undefined}
      />,
    )
    const image = container.querySelector('[data-piece-id="zeus-1"]')
    expect(image?.classList.contains('board-piece-blockaded')).toBe(true)
    expect(image?.getAttribute('title')).toContain('Blockaded by an enemy figure')
    expect(container.querySelectorAll('.board-piece-strike')).toHaveLength(1)
    cleanup()
  })

  it('draws no blockade marks when the view has no blockaded pieces', () => {
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces: [piece('buildings/academy', 'academy-1')] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async () => undefined}
      />,
    )
    expect(container.querySelector('.board-piece-blockaded')).toBeNull()
    expect(container.querySelector('.board-piece-strike')).toBeNull()
    cleanup()
  })
})

describe('BoardView terrain warning (issue #255)', () => {
  // A failing test must not leave its board or its spies for the next one.
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  // Aztec has every terrain. Squares are found by search, so a corrected tile
  // file does not break the tests. Zoom is set to 100 %, and jsdom reports a
  // zero-size surface, so a client coordinate is a board coordinate.
  const tileId = 'tiles/Aztec'
  const grid = tileTerrainGrid(tileId) as readonly (readonly Terrain[])[]
  const board0 = createBoard()
  const [tileX, tileY] = slotOrigin(board0, board0.slots[0] as { x: number; y: number })
  const centreOfSquare = (row: number, column: number): readonly [number, number] => [
    tileX + column * SQUARE_SIZE + SQUARE_SIZE / 2,
    tileY + row * SQUARE_SIZE + SQUARE_SIZE / 2,
  ]
  const squaresOf = (terrain: Terrain): readonly (readonly [number, number])[] =>
    grid.flatMap((cells, row) =>
      cells.flatMap((cell, column) => (cell === terrain ? [centreOfSquare(row, column)] : [])),
    )
  const squareOf = (terrain: Terrain, index = 0): readonly [number, number] => {
    const found = squaresOf(terrain)[index]
    if (found === undefined) throw new Error(`${tileId} has no ${terrain} square number ${index}`)
    return found
  }

  const mapTile = {
    ...piece(tileId, 'aztec'),
    category: 'tile' as const,
    label: 'Aztec',
    path: 'tiles/Aztec.png',
    x: tileX,
    y: tileY,
    width: TILE_SQUARES * SQUARE_SIZE,
    height: TILE_SQUARES * SQUARE_SIZE,
  }
  const asset = (id: string): BoardAsset => {
    const found = findBoardAsset(id)
    if (found === undefined) throw new Error(`${id} missing from manifest`)
    return found
  }
  /** A building of the real size whose centre is at (cx, cy). */
  const building = (id: string, pieceId: string, [cx, cy]: readonly [number, number]): BoardPiece => {
    const { width, height, label, path, category } = asset(id)
    return { ...piece(id, pieceId), label, path, category, width, height, x: cx - width / 2, y: cy - height / 2 }
  }

  const pointer = (target: HTMLElement, type: string, pointerType: string, clientX: number, clientY: number) => {
    const event = new Event(type, { bubbles: true })
    for (const [name, value] of Object.entries({ pointerId: 7, pointerType, isPrimary: true, button: 0, clientX, clientY })) {
      Object.defineProperty(event, name, { value })
    }
    target.dispatchEvent(event)
  }
  const tap = (target: HTMLElement, [x, y]: readonly [number, number]) => {
    pointer(target, 'pointerdown', 'touch', x, y)
    pointer(target, 'pointerup', 'touch', x, y)
  }

  const setup = (extra: readonly BoardPiece[] = [], assetIds: readonly string[] = []) => {
    const assets = vi.spyOn(api, 'boardAssets').mockResolvedValue(assetIds.map(asset))
    const placePiece = vi.spyOn(api, 'placePiece').mockResolvedValue({} as PlayerView)
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const all = [mapTile, ...extra]
    const utils = render(
      <BoardView
        gameId="game"
        board={{ ...board0, pieces: all }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async action => { await action() }}
      />,
    )
    setZoom(1)
    const surface = utils.container.querySelector('.board-surface') as HTMLElement
    const element = (id: string) =>
      utils.container.querySelectorAll<HTMLElement>('.board-piece')[all.findIndex(candidate => candidate.id === id)] as HTMLElement
    return { assets, placePiece, movePiece, confirm, surface, element, container: utils.container }
  }
  const finish = (mocks: ReturnType<typeof setup>) => {
    mocks.assets.mockRestore()
    mocks.placePiece.mockRestore()
    mocks.movePiece.mockRestore()
    mocks.confirm.mockRestore()
    cleanup()
  }

  /** Arms a building from the palette, as a tap on the board would place it. */
  const arm = async (label: RegExp) => {
    fireEvent.click(screen.getByRole('button', { name: 'Buildings' }))
    const item = await screen.findByRole('button', { name: label })
    fireEvent.click(item)
  }

  it('asks before a tapped Library goes onto forest, and places it on OK', async () => {
    const mocks = setup([], ['buildings/library'])
    const library = asset('buildings/library')
    const [x, y] = squareOf('forest')
    await arm(/^Library/)
    tap(mocks.surface, [x, y])

    await waitFor(() => expect(mocks.placePiece).toHaveBeenCalledWith('game', library.id, x - library.width / 2, y - library.height / 2))
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(mocks.confirm).toHaveBeenCalledWith(
      'A Library is meant for grassland, but this square is forest. Place it anyway?',
    )
    finish(mocks)
  })

  it('does not place the Library when the question is cancelled, and keeps it armed', async () => {
    const mocks = setup([], ['buildings/library'])
    mocks.confirm.mockReturnValue(false)
    const [fx, fy] = squareOf('forest')
    await arm(/^Library/)
    tap(mocks.surface, [fx, fy])

    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(mocks.placePiece).not.toHaveBeenCalled()
    expect(screen.getByRole('status').textContent).toContain('Placing Library')

    // The next tap, on grassland, needs no question and places it.
    const [gx, gy] = squareOf('grassland')
    tap(mocks.surface, [gx, gy])
    await waitFor(() => expect(mocks.placePiece).toHaveBeenCalledOnce())
    expect(mocks.confirm).toHaveBeenCalledOnce()
    finish(mocks)
  })

  it('does not ask for a Library on grassland', async () => {
    const mocks = setup([], ['buildings/library'])
    await arm(/^Library/)
    tap(mocks.surface, squareOf('grassland'))
    await waitFor(() => expect(mocks.placePiece).toHaveBeenCalledOnce())
    expect(mocks.confirm).not.toHaveBeenCalled()
    finish(mocks)
  })

  it('does not ask for a Harbor on water, but asks for a Market on water', async () => {
    const mocks = setup([], ['buildings/harbor', 'buildings/market'])
    await arm(/^Harbor/)
    tap(mocks.surface, squareOf('water'))
    await waitFor(() => expect(mocks.placePiece).toHaveBeenCalledOnce())
    expect(mocks.confirm).not.toHaveBeenCalled()

    mocks.placePiece.mockClear()
    await arm(/^Market/)
    tap(mocks.surface, squareOf('water'))
    await waitFor(() => expect(mocks.placePiece).toHaveBeenCalledOnce())
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(String(mocks.confirm.mock.calls[0]?.[0])).toContain(
      'A Market is meant for any terrain except water, but this square is water.',
    )
    finish(mocks)
  })

  it('asks before a Library is dropped from the palette onto forest', async () => {
    const mocks = setup([], ['buildings/library'])
    const library = asset('buildings/library')
    const [x, y] = squareOf('forest')
    const dataTransfer = { getData: (type: string) => (type === 'text/civ-asset' ? library.id : '') }
    // jsdom has no DragEvent, so the coordinates go on a plain event.
    const drop = () => {
      const event = new Event('drop', { bubbles: true, cancelable: true })
      for (const [name, value] of Object.entries({ clientX: x, clientY: y, dataTransfer })) {
        Object.defineProperty(event, name, { value })
      }
      fireEvent(mocks.surface, event)
    }
    // The palette fills in after the asset list has loaded; the drop reads from the same list.
    fireEvent.click(screen.getByRole('button', { name: 'Buildings' }))
    await screen.findByRole('button', { name: /^Library/ })

    mocks.confirm.mockReturnValue(false)
    drop()
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(mocks.placePiece).not.toHaveBeenCalled()

    mocks.confirm.mockReturnValue(true)
    drop()
    await waitFor(() => expect(mocks.placePiece).toHaveBeenCalledWith('game', library.id, x - library.width / 2, y - library.height / 2))
    finish(mocks)
  })

  /** Drops a palette asset at a board point; jsdom has no DragEvent, so the fields go on a plain event. */
  const dropAsset = (surface: HTMLElement, assetId: string, [x, y]: readonly [number, number]) => {
    const event = new Event('drop', { bubbles: true, cancelable: true })
    const dataTransfer = { getData: (type: string) => (type === 'text/civ-asset' ? assetId : '') }
    for (const [name, value] of Object.entries({ clientX: x, clientY: y, dataTransfer })) {
      Object.defineProperty(event, name, { value })
    }
    fireEvent(surface, event)
  }

  it('asks before a wonder is dropped on water, and places it only on OK', async () => {
    const mocks = setup([], ['wonders/pyramids'])
    const pyramids = asset('wonders/pyramids')
    const [x, y] = squareOf('water')
    fireEvent.click(screen.getByRole('button', { name: 'Wonders' }))
    await screen.findByRole('button', { name: /Pyramids/ })

    mocks.confirm.mockReturnValue(false)
    dropAsset(mocks.surface, pyramids.id, [x, y])
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(mocks.confirm).toHaveBeenCalledWith(
      'The Pyramids is meant for any terrain except water, but this square is water. Place it anyway?',
    )
    expect(mocks.placePiece).not.toHaveBeenCalled()

    mocks.confirm.mockReturnValue(true)
    dropAsset(mocks.surface, pyramids.id, [x, y])
    await waitFor(() => expect(mocks.placePiece).toHaveBeenCalledWith('game', pyramids.id, x - pyramids.width / 2, y - pyramids.height / 2))
  })

  it('does not ask for a wonder dropped on forest, or in the Wonders area', async () => {
    const mocks = setup([], ['wonders/pyramids'])
    const pyramids = asset('wonders/pyramids')
    fireEvent.click(screen.getByRole('button', { name: 'Wonders' }))
    await screen.findByRole('button', { name: /Pyramids/ })

    dropAsset(mocks.surface, pyramids.id, squareOf('forest'))
    const area = wondersArea(board0)
    dropAsset(mocks.surface, pyramids.id, [area.x + area.width / 2, area.y + area.height / 2])
    await waitFor(() => expect(mocks.placePiece).toHaveBeenCalledTimes(2))
    expect(mocks.confirm).not.toHaveBeenCalled()
  })

  it('asks before a Great Person is tapped onto water, but not onto desert', async () => {
    const mocks = setup([], ['great people/general'])
    mocks.confirm.mockReturnValue(false)
    fireEvent.click(screen.getByRole('button', { name: 'Great People' }))
    fireEvent.click(await screen.findByRole('button', { name: /^General/ }))
    tap(mocks.surface, squareOf('water'))
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(String(mocks.confirm.mock.calls[0]?.[0])).toBe(
      'A General is meant for any terrain except water, but this square is water. Place it anyway?',
    )
    expect(mocks.placePiece).not.toHaveBeenCalled()

    tap(mocks.surface, squareOf('desert'))
    await waitFor(() => expect(mocks.placePiece).toHaveBeenCalledOnce())
    expect(mocks.confirm).toHaveBeenCalledOnce()
  })

  it('asks before a moved Library lands on forest, and moves nothing when cancelled', async () => {
    const library = building('buildings/library', 'library-1', squareOf('grassland'))
    const mocks = setup([library])
    mocks.confirm.mockReturnValue(false)
    const [x, y] = squareOf('forest')

    tap(mocks.element('library-1'), [20, 20])
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Moving Library'))
    tap(mocks.surface, [x, y])
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(mocks.movePiece).not.toHaveBeenCalled()

    // Still armed: a tap on another grassland square moves it without a question.
    tap(mocks.surface, squareOf('grassland', 1))
    await waitFor(() => expect(mocks.movePiece).toHaveBeenCalledOnce())
    expect(mocks.confirm).toHaveBeenCalledOnce()
    finish(mocks)
  })

  it('keeps the armed Library selected when the question is cancelled after a press on a map tile', async () => {
    const library = building('buildings/library', 'library-1', squareOf('grassland'))
    const mocks = setup([library])
    mocks.confirm.mockReturnValue(false)
    const [x, y] = squareOf('forest')
    const clickTile = () => {
      pointer(mocks.element('aztec'), 'pointerdown', 'mouse', x, y)
      pointer(mocks.element('aztec'), 'pointerup', 'mouse', x, y)
    }

    tap(mocks.element('library-1'), [20, 20])
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Moving Library'))
    // A mouse click on the tile is a board tap for the armed piece.
    clickTile()
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(mocks.movePiece).not.toHaveBeenCalled()
    await waitFor(() => expect(mocks.element('library-1').classList.contains('selected')).toBe(true))
    expect(screen.getByRole('status').textContent).toContain('Moving Library')
    expect(mocks.element('aztec').classList.contains('selected')).toBe(false)

    // Still armed, so a second click and OK moves it.
    mocks.confirm.mockReturnValue(true)
    clickTile()
    await waitFor(() => expect(mocks.movePiece).toHaveBeenCalledWith('game', 'library-1', x - library.width / 2, y - library.height / 2))
  })

  it('moves the Library on OK', async () => {
    const library = building('buildings/library', 'library-1', squareOf('grassland'))
    const mocks = setup([library])
    const [x, y] = squareOf('forest')
    tap(mocks.element('library-1'), [20, 20])
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Moving Library'))
    tap(mocks.surface, [x, y])
    await waitFor(() => expect(mocks.movePiece).toHaveBeenCalledWith('game', 'library-1', x - library.width / 2, y - library.height / 2))
    expect(mocks.confirm).toHaveBeenCalledOnce()
    finish(mocks)
  })

  it('does not ask when a Library already on forest moves to another forest square', async () => {
    // It was placed there after an OK earlier, so asking again would be nagging.
    const library = building('buildings/library', 'library-1', squareOf('forest', 0))
    const mocks = setup([library])
    tap(mocks.element('library-1'), [20, 20])
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Moving Library'))
    tap(mocks.surface, squareOf('forest', 1))
    await waitFor(() => expect(mocks.movePiece).toHaveBeenCalledOnce())
    expect(mocks.confirm).not.toHaveBeenCalled()
    finish(mocks)
  })

  it('does not ask when a Library is moved off the map into the player band, where it is tidied into a slot', async () => {
    const library = building('buildings/library', 'library-1', squareOf('grassland'))
    const mocks = setup([library])
    tap(mocks.element('library-1'), [20, 20])
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Moving Library'))
    tap(mocks.surface, [200, areaBandTop(board0) + SQUARE_SIZE])
    await waitFor(() => expect(mocks.movePiece).toHaveBeenCalledOnce())
    expect(mocks.confirm).not.toHaveBeenCalled()
    finish(mocks)
  })

  it('asks before a dragged Library is dropped on forest, and the drag moves nothing when cancelled', async () => {
    const start = squareOf('grassland')
    const library = building('buildings/library', 'library-1', start)
    const mocks = setup([library])
    const [x, y] = squareOf('forest')
    const target = mocks.element('library-1')
    mocks.confirm.mockReturnValue(false)

    pointer(target, 'pointerdown', 'mouse', start[0], start[1])
    pointer(target, 'pointermove', 'mouse', x, y)
    pointer(target, 'pointerup', 'mouse', x, y)
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(mocks.movePiece).not.toHaveBeenCalled()

    mocks.confirm.mockReturnValue(true)
    pointer(target, 'pointerdown', 'mouse', start[0], start[1])
    pointer(target, 'pointermove', 'mouse', x, y)
    pointer(target, 'pointerup', 'mouse', x, y)
    await waitFor(() => expect(mocks.movePiece).toHaveBeenCalledOnce())
    expect(mocks.movePiece).toHaveBeenCalledWith('game', 'library-1', x - library.width / 2, y - library.height / 2)
    finish(mocks)
  })

  /** A Library 3 px short of the border with other terrain to its right, so one 6 px nudge crosses it. */
  const libraryNextToBorder = (): BoardPiece => {
    let border: readonly [number, number] | undefined
    for (let row = 0; row < TILE_SQUARES; row++) {
      for (let column = 0; column < TILE_SQUARES - 1; column++) {
        if (grid[row]?.[column] === 'grassland' && grid[row]?.[column + 1] !== 'grassland') {
          border = [tileX + (column + 1) * SQUARE_SIZE, centreOfSquare(row, column)[1]]
        }
      }
    }
    if (border === undefined) throw new Error(`${tileId} has no grassland square with another terrain to its right`)
    return building('buildings/library', 'library-1', [border[0] - 3, border[1]])
  }

  it('asks before an arrow-key nudge carries a Library from grassland onto other terrain', async () => {
    const mocks = setup([libraryNextToBorder()])
    mocks.confirm.mockReturnValue(false)

    tap(mocks.element('library-1'), [20, 20])
    await waitFor(() => expect(mocks.element('library-1').classList.contains('selected')).toBe(true))
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(mocks.movePiece).not.toHaveBeenCalled()

    mocks.confirm.mockReturnValue(true)
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    await waitFor(() => expect(mocks.movePiece).toHaveBeenCalledOnce())
    expect(mocks.movePiece).toHaveBeenCalledWith('game', 'library-1', expect.any(Number), expect.any(Number), false)

    // A nudge that stays inside the square it is on needs no question.
    mocks.confirm.mockClear()
    mocks.movePiece.mockClear()
    fireEvent.keyDown(document, { key: 'ArrowDown' })
    expect(mocks.confirm).not.toHaveBeenCalled()
  })

  it('a held arrow key does not ask again after Cancel, and moves nothing', async () => {
    const mocks = setup([libraryNextToBorder()])
    mocks.confirm.mockReturnValue(false)
    tap(mocks.element('library-1'), [20, 20])
    await waitFor(() => expect(mocks.element('library-1').classList.contains('selected')).toBe(true))

    fireEvent.keyDown(document, { key: 'ArrowRight' })
    expect(mocks.confirm).toHaveBeenCalledOnce()
    // The browser repeats keydown while the key is held down.
    for (let repeat = 0; repeat < 3; repeat++) fireEvent.keyDown(document, { key: 'ArrowRight', repeat: true })
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(mocks.movePiece).not.toHaveBeenCalled()

    // A repeat that crosses no terrain border is an ordinary nudge.
    fireEvent.keyDown(document, { key: 'ArrowDown', repeat: true })
    await waitFor(() => expect(mocks.movePiece).toHaveBeenCalledOnce())
    expect(mocks.confirm).toHaveBeenCalledOnce()
  })

  it('never asks about a piece that is not one of the listed buildings', async () => {
    const hut = { ...piece('resources/hut', 'hut-1'), category: 'resource' as const, label: 'Hut', path: 'resources/hut.png', width: 40, height: 40 }
    const [x, y] = squareOf('water')
    const mocks = setup([{ ...hut, x: x - 20, y: y - 20 }])
    tap(mocks.element('hut-1'), [20, 20])
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Moving Hut'))
    tap(mocks.surface, squareOf('forest'))
    await waitFor(() => expect(mocks.movePiece).toHaveBeenCalledOnce())
    expect(mocks.confirm).not.toHaveBeenCalled()
    finish(mocks)
  })
})

describe('BoardView square picking for a Build', () => {
  const cells = [
    { column: 3, row: 4, label: 'D5' },
    { column: 4, row: 4, label: 'E5' },
  ]
  const picking = (overrides: Partial<NonNullable<React.ComponentProps<typeof BoardView>['pickSquares']>> = {}) => ({
    itemLabel: 'Library',
    cells,
    selected: null,
    onPick: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  })
  const squares = (): HTMLElement[] => screen.queryAllByRole('button', { name: /^Place Library on / })
  const pointerTap = (target: HTMLElement, pointerId: number) => {
    for (const type of ['pointerdown', 'pointerup'] as const) {
      const event = new Event(type, { bubbles: true })
      for (const [name, value] of Object.entries({ pointerId, pointerType: 'touch', isPrimary: true, button: 0, clientX: 20, clientY: 20 })) {
        Object.defineProperty(event, name, { value })
      }
      target.dispatchEvent(event)
    }
  }

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('draws no square buttons outside pick mode', () => {
    render(<BoardView gameId="game" board={createBoard()} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} />)
    expect(squares()).toHaveLength(0)
  })

  it('draws one named button per candidate square inside the board surface, placed on its cell', () => {
    const board = createBoard()
    const { container } = render(
      <BoardView gameId="game" board={board} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} pickSquares={picking()} />,
    )
    setZoom(1)
    const surface = container.querySelector('.board-surface')
    if (!(surface instanceof HTMLElement)) throw new Error('surface missing')
    expect(surface.classList.contains('picking')).toBe(true)
    const buttons = squares()
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual(['Place Library on D5', 'Place Library on E5'])
    for (const [index, button] of buttons.entries()) {
      const cell = cells[index]
      if (cell === undefined) throw new Error('cell missing')
      expect(surface.contains(button)).toBe(true)
      expect(button.tagName).toBe('BUTTON')
      expect(button.style.left).toBe(`${cell.column * board.squareSize}px`)
      expect(button.style.top).toBe(`${mapTop(board) + cell.row * board.squareSize}px`)
      expect(button.style.width).toBe(`${board.squareSize}px`)
      expect(button.style.height).toBe(`${board.squareSize}px`)
    }

    // The same cells at another zoom step: every length is scaled, the origin included.
    setZoom(0.5)
    const zoom = 0.5
    const scaled = squares()
    expect(scaled).toHaveLength(cells.length)
    for (const [index, button] of scaled.entries()) {
      const cell = cells[index]
      if (cell === undefined) throw new Error('cell missing')
      expect(button.style.left).toBe(`${cell.column * board.squareSize * zoom}px`)
      expect(button.style.top).toBe(`${(mapTop(board) + cell.row * board.squareSize) * zoom}px`)
      expect(button.style.width).toBe(`${board.squareSize * zoom}px`)
      expect(button.style.height).toBe(`${board.squareSize * zoom}px`)
    }
  })

  it('selects on click and on the keyboard, and marks the chosen square', () => {
    const onPick = vi.fn()
    const { rerender } = render(
      <BoardView gameId="game" board={createBoard()} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} pickSquares={picking({ onPick })} />,
    )
    const [d5, e5] = squares()
    if (d5 === undefined || e5 === undefined) throw new Error('squares missing')
    fireEvent.click(d5)
    expect(onPick).toHaveBeenCalledWith(cells[0])

    // A native button answers Enter and Space with a click; it only has to be focusable and not hidden.
    e5.focus()
    expect(document.activeElement).toBe(e5)
    expect(e5.tabIndex).toBe(0)
    fireEvent.click(e5)
    expect(onPick).toHaveBeenLastCalledWith(cells[1])

    rerender(
      <BoardView gameId="game" board={createBoard()} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} pickSquares={picking({ onPick, selected: { column: 4, row: 4 } })} />,
    )
    expect(squares().map((button) => button.getAttribute('aria-pressed'))).toEqual(['false', 'true'])
  })

  it('cancels on Escape, except in a field that owns the key', () => {
    const onCancel = vi.fn()
    render(
      <BoardView gameId="game" board={createBoard()} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} pickSquares={picking({ onCancel })} />,
    )
    // A slider in the open Display settings panel owns Escape: it closes the panel, not the pick.
    fireEvent.click(screen.getByRole('button', { name: 'Display settings' }))
    const slider = screen.getByLabelText('Status icon size')
    slider.focus()
    fireEvent.keyDown(slider, { key: 'Escape' })
    expect(onCancel).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: 'Display settings' })).toBeNull()

    // So does a button in the panel, which is not a text field.
    fireEvent.click(screen.getByRole('button', { name: 'Display settings' }))
    const reset = screen.getByRole('button', { name: 'Reset to defaults' })
    reset.focus()
    fireEvent.keyDown(reset, { key: 'Escape' })
    expect(onCancel).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: 'Display settings' })).toBeNull()

    ;(document.activeElement as HTMLElement).blur()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledOnce()
  })

  it('does not cancel on Escape in a plain input outside the panel', () => {
    const onCancel = vi.fn()
    render(
      <>
        <input aria-label="Note" />
        <BoardView gameId="game" board={createBoard()} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} pickSquares={picking({ onCancel })} />
      </>,
    )
    const note = screen.getByLabelText('Note')
    note.focus()
    fireEvent.keyDown(note, { key: 'Escape' })
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('Escape with focus on the body closes the open Display settings, not the pick', () => {
    const onCancel = vi.fn()
    render(
      <BoardView gameId="game" board={createBoard()} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} pickSquares={picking({ onCancel })} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Display settings' }))
    ;(document.activeElement as HTMLElement).blur()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Display settings' })).toBeNull()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('does not listen for Escape when it is not in pick mode', () => {
    const onCancel = vi.fn()
    const { rerender } = render(
      <BoardView gameId="game" board={createBoard()} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} pickSquares={picking({ onCancel })} />,
    )
    rerender(<BoardView gameId="game" board={createBoard()} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('leaves pieces alone while picking: a tap neither selects nor moves them', async () => {
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    const board = { ...createBoard(), pieces: [piece('buildings/academy', 'academy-1')] }
    const { container } = render(
      <BoardView gameId="game" board={board} numOfPlayers={2} areas={[]} busy={false} run={async (action) => { await action() }} pickSquares={picking()} />,
    )
    const tile = container.querySelector('.board-piece')
    const surface = container.querySelector('.board-surface')
    if (!(tile instanceof HTMLElement) || !(surface instanceof HTMLElement)) throw new Error('board elements missing')

    pointerTap(tile, 1)
    expect(tile.classList.contains('selected')).toBe(false)
    expect(screen.queryByRole('status')).toBeNull()
    pointerTap(surface, 2)
    expect(movePiece).not.toHaveBeenCalled()
  })

  it('drops a piece selection and armed move when pick mode starts, and tap then tap works again after', async () => {
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    const board = { ...createBoard(), pieces: [piece('buildings/academy', 'academy-1')] }
    const props = { gameId: 'game', board, numOfPlayers: 2, areas: [], busy: false, run: async (action: () => Promise<unknown>) => { await action() } }
    const { container, rerender } = render(<BoardView {...props} />)
    const tile = container.querySelector('.board-piece')
    const surface = container.querySelector('.board-surface')
    if (!(tile instanceof HTMLElement) || !(surface instanceof HTMLElement)) throw new Error('board elements missing')

    pointerTap(tile, 1)
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Moving Academy'))

    rerender(<BoardView {...props} pickSquares={picking()} />)
    expect(screen.queryByRole('status')).toBeNull()

    rerender(<BoardView {...props} />)
    pointerTap(tile, 3)
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Moving Academy'))
    pointerTap(surface, 4)
    await waitFor(() => expect(movePiece).toHaveBeenCalledOnce())
  })

  describe('the palette while a Build waits for its square', () => {
    const pyramids = findBoardAsset('wonders/pyramids')
    if (pyramids === undefined) throw new Error('wonders/pyramids missing from manifest')
    const props = { gameId: 'game', board: createBoard(), numOfPlayers: 2, areas: [], busy: false, run: async (action: () => Promise<unknown>) => { await action() } }
    const wonderButton = async (): Promise<HTMLButtonElement> => {
      fireEvent.click(screen.getByRole('button', { name: 'Wonders' }))
      return (await screen.findByRole('button', { name: /Pyramids/ })) as HTMLButtonElement
    }
    const dropOnWondersArea = (surface: HTMLElement) => {
      const area = wondersArea(props.board)
      const event = new Event('drop', { bubbles: true, cancelable: true })
      const dataTransfer = { getData: (type: string) => (type === 'text/civ-asset' ? pyramids.id : '') }
      for (const [name, value] of Object.entries({ clientX: area.x + area.width / 2, clientY: area.y + area.height / 2, dataTransfer })) {
        Object.defineProperty(event, name, { value })
      }
      fireEvent(surface, event)
    }

    it('ignores a piece dropped on the board while picking, and places it again after', async () => {
      vi.spyOn(api, 'boardAssets').mockResolvedValue([pyramids])
      const placePiece = vi.spyOn(api, 'placePiece').mockResolvedValue({} as PlayerView)
      const { container, rerender } = render(<BoardView {...props} pickSquares={picking()} />)
      const surface = container.querySelector('.board-surface')
      if (!(surface instanceof HTMLElement)) throw new Error('surface missing')
      await wonderButton()

      dropOnWondersArea(surface)
      expect(placePiece).not.toHaveBeenCalled()

      rerender(<BoardView {...props} />)
      dropOnWondersArea(surface)
      await waitFor(() => expect(placePiece).toHaveBeenCalledOnce())
    })

    it('does not let the palette arm a piece while picking, and says why', async () => {
      vi.spyOn(api, 'boardAssets').mockResolvedValue([pyramids])
      const { rerender } = render(<BoardView {...props} pickSquares={picking()} />)
      const button = await wonderButton()
      expect(button.disabled).toBe(true)
      expect(button.draggable).toBe(false)
      expect(screen.getByText('Finish or cancel the build first.')).toBeTruthy()
      fireEvent.click(button)
      expect(screen.queryByText(/^Placing /)).toBeNull()
      expect(screen.queryByRole('status')).toBeNull()

      // Outside pick mode the same button arms the piece as before.
      rerender(<BoardView {...props} />)
      expect(screen.queryByText('Finish or cancel the build first.')).toBeNull()
      const free = screen.getByRole('button', { name: /Pyramids/ }) as HTMLButtonElement
      expect(free.disabled).toBe(false)
      fireEvent.click(free)
      expect(screen.getByRole('status').textContent).toContain('Placing The Pyramids')
    })
  })

  it('brings the squares into view on entering, smoothly unless reduced motion is asked for, and not again on a refresh', () => {
    const board = createBoard()
    const props = { gameId: 'game', board, numOfPlayers: 2, areas: [], busy: false, run: async () => undefined }
    const scrollTo = vi.fn()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const first = render(<BoardView {...props} />)
    const scroll = first.container.querySelector('.board-scroll')
    if (!(scroll instanceof HTMLElement)) throw new Error('scroll box missing')
    ;(scroll as { scrollTo: unknown }).scrollTo = scrollTo

    first.rerender(<BoardView {...props} pickSquares={picking()} />)
    expect(scrollTo).toHaveBeenCalledOnce()
    expect(scrollTo.mock.calls[0]?.[0]).toMatchObject({ behavior: 'smooth' })

    first.rerender(<BoardView {...props} pickSquares={picking({ selected: { column: 3, row: 4 } })} />)
    expect(scrollTo).toHaveBeenCalledOnce()
    first.unmount()

    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }))
    const second = render(<BoardView {...props} />)
    const box = second.container.querySelector('.board-scroll')
    if (!(box instanceof HTMLElement)) throw new Error('scroll box missing')
    const reducedScroll = vi.fn()
    ;(box as { scrollTo: unknown }).scrollTo = reducedScroll
    second.rerender(<BoardView {...props} pickSquares={picking()} />)
    expect(reducedScroll.mock.calls[0]?.[0]).toMatchObject({ behavior: 'auto' })
  })
})

describe('BoardView Great Person on a wonder (base rules p. 18)', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  // Aztec has every terrain; the city, the wonder and the squares are found by search so a corrected
  // tile file does not break the tests. Zoom is 100 % and jsdom reports a zero-size surface, so a client
  // coordinate is a board coordinate.
  const tileId = 'tiles/Aztec'
  const grid = tileTerrainGrid(tileId) as readonly (readonly Terrain[])[]
  const board0 = createBoard()
  const [tileX, tileY] = slotOrigin(board0, board0.slots[0] as { x: number; y: number })
  const centreOf = (row: number, column: number): readonly [number, number] => [
    tileX + column * SQUARE_SIZE + SQUARE_SIZE / 2,
    tileY + row * SQUARE_SIZE + SQUARE_SIZE / 2,
  ]
  const land = (row: number, column: number): boolean => grid[row]?.[column] !== undefined && grid[row]?.[column] !== 'water'

  /** A city on (cityRow, cityColumn) with a land square east of it (in its outskirts) and a land square outside them. */
  const layout = (() => {
    for (const cityRow of [1, 2]) {
      for (const cityColumn of [1, 2]) {
        const outside = [[0, 0], [0, 3], [3, 0], [3, 3]].find(
          ([row, column]) => land(row as number, column as number) && Math.max(Math.abs((row as number) - cityRow), Math.abs((column as number) - cityColumn)) > 1,
        )
        if (land(cityRow, cityColumn + 1) && outside !== undefined) {
          return { city: [cityRow, cityColumn] as const, inside: [cityRow, cityColumn + 1] as const, outside: [outside[0] as number, outside[1] as number] as const }
        }
      }
    }
    throw new Error('no usable layout on the Aztec tile')
  })()

  const mapTile = {
    ...piece(tileId, 'aztec'),
    category: 'tile' as const,
    label: 'Aztec',
    path: 'tiles/Aztec.png',
    x: tileX,
    y: tileY,
    width: TILE_SQUARES * SQUARE_SIZE,
    height: TILE_SQUARES * SQUARE_SIZE,
  }
  const asset = (id: string): BoardAsset => {
    const found = findBoardAsset(id)
    if (found === undefined) throw new Error(`${id} missing from manifest`)
    return found
  }
  /** A piece of the real size whose centre is at the given board point. */
  const at = (id: string, pieceId: string, [cx, cy]: readonly [number, number], extra: Partial<BoardPiece> = {}): BoardPiece => {
    const { width, height, label, path, category } = asset(id)
    return { ...piece(id, pieceId), label, path, category, width, height, x: cx - width / 2, y: cy - height / 2, ...extra }
  }

  const pointer = (target: HTMLElement, type: string, clientX: number, clientY: number) => {
    const event = new Event(type, { bubbles: true })
    for (const [name, value] of Object.entries({ pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientX, clientY })) {
      Object.defineProperty(event, name, { value })
    }
    target.dispatchEvent(event)
  }
  const tap = (target: HTMLElement, [x, y]: readonly [number, number]) => {
    pointer(target, 'pointerdown', x, y)
    pointer(target, 'pointerup', x, y)
  }

  const setup = (extra: readonly BoardPiece[]) => {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([asset('great people/artist')])
    const placePiece = vi.spyOn(api, 'placePiece').mockResolvedValue({} as PlayerView)
    const movePiece = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const all = [mapTile, at('cities/redcity2', 'city', centreOf(...layout.city)), ...extra]
    const utils = render(
      <BoardView
        gameId="game"
        board={{ ...board0, pieces: all }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        youId="p1"
        viewerColor="Red"
        run={async action => { await action() }}
      />,
    )
    setZoom(1)
    const surface = utils.container.querySelector('.board-surface') as HTMLElement
    return { placePiece, movePiece, confirm, surface, container: utils.container, all }
  }
  const armArtist = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Great People' }))
    fireEvent.click(await screen.findByRole('button', { name: /^Artist/ }))
  }

  it('asks before a tapped Great Person destroys a wonder in the outskirts of the viewer\'s city, and places it on OK', async () => {
    const mocks = setup([at('wonders/stonehenge', 'henge', centreOf(...layout.inside))])
    const artist = asset('great people/artist')
    const [x, y] = centreOf(...layout.inside)
    await armArtist()
    tap(mocks.surface, [x, y])

    await waitFor(() => expect(mocks.placePiece).toHaveBeenCalledWith('game', artist.id, x - artist.width / 2, y - artist.height / 2))
    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(mocks.confirm).toHaveBeenCalledWith(
      `Placing ${artist.label} here destroys ${asset('wonders/stonehenge').label}, which cannot be built again for the rest of the game. Place it anyway?`,
    )
  })

  it('places nothing when the question is cancelled, and keeps the marker armed', async () => {
    const mocks = setup([at('wonders/stonehenge', 'henge', centreOf(...layout.inside))])
    mocks.confirm.mockReturnValue(false)
    await armArtist()
    tap(mocks.surface, centreOf(...layout.inside))
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
    expect(mocks.placePiece).not.toHaveBeenCalled()
    // Armed still: another square can be tapped without the palette again
    tap(mocks.surface, centreOf(...layout.outside))
    await waitFor(() => expect(mocks.placePiece).toHaveBeenCalledOnce())
  })

  it('does not ask for a building, which is replaced without a question', async () => {
    const mocks = setup([at('buildings/temple', 'temple', centreOf(...layout.inside))])
    await armArtist()
    tap(mocks.surface, centreOf(...layout.inside))
    await waitFor(() => expect(mocks.placePiece).toHaveBeenCalledOnce())
    expect(mocks.confirm).not.toHaveBeenCalled()
  })

  it('does not ask outside the outskirts of the viewer\'s cities, or for another player\'s wonder', async () => {
    const mocks = setup([
      at('wonders/stonehenge', 'far', centreOf(...layout.outside)),
      at('wonders/pyramids', 'theirs', centreOf(...layout.inside), { ownerId: 'p2' }),
    ])
    await armArtist()
    tap(mocks.surface, centreOf(...layout.outside))
    await waitFor(() => expect(mocks.placePiece).toHaveBeenCalledOnce())
    expect(mocks.confirm).not.toHaveBeenCalled()
  })

  it('asks when an existing marker is tapped to move from outside the outskirts onto the wonder, and moves it on OK', async () => {
    const [wx, wy] = centreOf(...layout.inside)
    const [ox, oy] = centreOf(...layout.outside)
    const mocks = setup([at('wonders/stonehenge', 'henge', [wx, wy]), at('great people/artist', 'artist', [ox, oy])])
    const marker = mocks.container.querySelectorAll<HTMLElement>('.board-piece')[mocks.all.length - 1] as HTMLElement
    // A tap selects and arms the marker, and a tap on the board then moves it there
    tap(marker, [ox, oy])
    await waitFor(() => expect(marker.classList.contains('selected')).toBe(true))
    tap(mocks.surface, [wx, wy])
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
    expect(mocks.confirm.mock.calls[0]?.[0]).toContain('destroys')
    await waitFor(() => expect(mocks.movePiece).toHaveBeenCalledOnce())
  })

  it('moves nothing when the question about the wonder is cancelled, for a tapped move', async () => {
    const [wx, wy] = centreOf(...layout.inside)
    const [ox, oy] = centreOf(...layout.outside)
    const mocks = setup([at('wonders/stonehenge', 'henge', [wx, wy]), at('great people/artist', 'artist', [ox, oy])])
    mocks.confirm.mockReturnValue(false)
    const marker = mocks.container.querySelectorAll<HTMLElement>('.board-piece')[mocks.all.length - 1] as HTMLElement
    tap(marker, [ox, oy])
    await waitFor(() => expect(marker.classList.contains('selected')).toBe(true))
    tap(mocks.surface, [wx, wy])
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
    expect(mocks.movePiece).not.toHaveBeenCalled()
  })

  it('judges a drop past the left edge of the board on the square the server clamps it into', async () => {
    // A wonder on column A of the board and a city next to it; the drop centre is left of the board
    const column = 0
    const row = 1
    const board = { ...board0 }
    const wonderCentre: readonly [number, number] = [column * SQUARE_SIZE + SQUARE_SIZE / 2, mapTop(board) + row * SQUARE_SIZE + SQUARE_SIZE / 2]
    const cityCentre: readonly [number, number] = [wonderCentre[0] + SQUARE_SIZE, wonderCentre[1]]
    vi.spyOn(api, 'boardAssets').mockResolvedValue([asset('great people/artist')])
    vi.spyOn(api, 'placePiece').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...board, pieces: [at('cities/redcity2', 'city', cityCentre), at('wonders/stonehenge', 'henge', wonderCentre)] }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        youId="p1"
        viewerColor="Red"
        run={async action => { await action() }}
      />,
    )
    setZoom(1)
    fireEvent.click(screen.getByRole('button', { name: 'Great People' }))
    fireEvent.click(await screen.findByRole('button', { name: /^Artist/ }))
    // The raw centre is a few pixels left of the board, which the server clamps to column A
    tap(container.querySelector('.board-surface') as HTMLElement, [-6, wonderCentre[1]])
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce())
    expect(confirm.mock.calls[0]?.[0]).toContain('destroys')
  })

  it('does not ask when a marker that already stands on the wonder\'s square is nudged within it', async () => {
    const [x, y] = centreOf(...layout.inside)
    const mocks = setup([
      at('wonders/stonehenge', 'henge', [x, y]),
      at('great people/artist', 'artist', [x, y]),
    ])
    const marker = mocks.container.querySelectorAll<HTMLElement>('.board-piece')[mocks.all.length - 1] as HTMLElement
    tap(marker, [x, y])
    await waitFor(() => expect(marker.classList.contains('selected')).toBe(true))
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    await waitFor(() => expect(mocks.movePiece).toHaveBeenCalledTimes(1))
    expect(mocks.confirm).not.toHaveBeenCalled()
  })
})

describe('BoardView status sidebar slot', () => {
  it('renders the status sidebar next to the map, inside the same row', () => {
    const { container } = render(
      <BoardView
        gameId="game"
        board={createBoard()}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        run={async () => undefined}
        statusSidebar={<aside data-testid="sidebar-slot">players</aside>}
      />,
    )
    const slot = screen.getByTestId('sidebar-slot')
    const row = container.querySelector('.board-main')
    expect(row).not.toBeNull()
    expect(slot.parentElement).toBe(row)
    expect(row?.querySelector(':scope > .board-scroll')).not.toBeNull()
  })

  it('renders no sidebar slot when none is given', () => {
    const { container } = render(
      <BoardView gameId="game" board={createBoard()} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} />,
    )
    expect(container.querySelector('.board-main')?.children).toHaveLength(1)
  })
})

describe('the route of a movement culture card on the map', () => {
  const cardRoute = {
    route: [{ column: 1, row: 1 }, { column: 2, row: 1 }, { column: 2, row: 2 }],
    via: [{ column: 2, row: 1 }],
  }
  const stepLabels = (container: HTMLElement): string[] =>
    Array.from(container.querySelectorAll('.board-route-step')).map((step) => step.textContent ?? '')

  it('draws the steps like a travel preview: numbers, a diamond on a waypoint, a flag on the last', () => {
    const { container } = render(
      <BoardView gameId="game" board={createBoard()} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} cardRoute={cardRoute} />,
    )
    expect(stepLabels(container)).toEqual(['1', '◆2', '3 ⚑'])
    expect(container.querySelectorAll('.board-route-step.via')).toHaveLength(1)
    expect(container.querySelectorAll('.board-route-step.end')).toHaveLength(1)
  })

  it('draws nothing without a route, and the route goes when it is cleared', () => {
    const board = createBoard()
    const { container, rerender } = render(
      <BoardView gameId="game" board={board} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} />,
    )
    expect(stepLabels(container)).toEqual([])
    rerender(<BoardView gameId="game" board={board} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} cardRoute={cardRoute} />)
    expect(stepLabels(container)).toHaveLength(3)
    rerender(<BoardView gameId="game" board={board} numOfPlayers={2} areas={[]} busy={false} run={async () => undefined} />)
    expect(stepLabels(container)).toEqual([])
  })

  it('is not drawn together with a travel route: the travel draft wins', async () => {
    vi.spyOn(api, 'boardAssets').mockResolvedValue([])
    const army = findBoardAsset('figures/redarmy')
    const back = findBoardAsset('tiles/tileback')
    if (army === undefined || back === undefined) throw new Error('missing asset')
    const top = mapTop(createBoard())
    const pieces: BoardPiece[] = [
      {
        id: 'tile-back', assetId: back.id, path: back.path, label: back.label, category: 'tile',
        x: 0, y: top, width: back.width, height: back.height, rotation: 0, placedBy: 'player-one',
      },
      {
        id: 'army-1', assetId: army.id, path: army.path, label: army.label, category: 'figure',
        x: SQUARE_SIZE + (SQUARE_SIZE - army.width) / 2,
        y: top + SQUARE_SIZE + (SQUARE_SIZE - army.height) / 2,
        width: army.width, height: army.height, rotation: 0, placedBy: 'player-one',
      },
    ]
    const { container } = render(
      <BoardView
        gameId="game"
        board={{ ...createBoard(), pieces }}
        numOfPlayers={2}
        areas={[]}
        busy={false}
        cardRoute={cardRoute}
        movementPlayer={{
          playerId: 'p1', color: 'Red', civilization: null, stats: { mvmt: '4' }, items: [], socialPolicies: [], techsChosen: [], playerTurns: [],
        }}
        movementTurn={1}
        run={async (action) => { await action() }}
      />,
    )
    expect(stepLabels(container)).toEqual(['1', '◆2', '3 ⚑'])
    const tile = container.querySelector('[data-piece-id="army-1"]')
    if (!(tile instanceof HTMLElement)) throw new Error('piece missing')
    const event = new Event('pointerdown', { bubbles: true })
    for (const [name, value] of Object.entries({ pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0, clientX: 20, clientY: 20 })) {
      Object.defineProperty(event, name, { value })
    }
    tile.dispatchEvent(event)
    fireEvent.click(await screen.findByRole('button', { name: /Route Red army to C2, 1 square/ }))
    // Only the travel route (one square, flagged) is on the map
    expect(stepLabels(container)).toEqual(['1 ⚑'])
  })
})
