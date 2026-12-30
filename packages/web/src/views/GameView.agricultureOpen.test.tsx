// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../lib/api.js'
import type { PlayerDto, PlayerView } from '../lib/api.js'
import { GameView } from './GameView.js'

// The page around the Reveal button is replaced; GameView's own request handling (`run`, busy, reload) stays real.
vi.mock('./BoardView.js', () => ({ BoardView: () => <section data-testid="board" /> }))
vi.mock('./ChatOrdersPanel.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./ChatOrdersPanel.js')>()),
  ChatOrdersPanel: () => <section />,
}))
vi.mock('./LogPanel.js', () => ({ LogPanel: () => <section /> }))
vi.mock('./OpponentHandPanel.js', () => ({ OpponentHandPanel: () => <section /> }))
vi.mock('./RevealedPanel.js', () => ({ RevealedPanel: () => <section /> }))
vi.mock('./SocialPolicyPanel.js', () => ({ SocialPolicyPanel: () => <section /> }))
vi.mock('./CoinsPanel.js', () => ({ CoinsPanel: () => <section /> }))
vi.mock('./WondersPanel.js', () => ({ WondersPanel: () => <section /> }))
// The Reveal button of the tech panel, as it calls the page's `run`
vi.mock('./TechPanel.js', () => ({
  TechPanel: ({ gameId, run, copy }: { gameId: string; run: (action: () => Promise<unknown>) => Promise<void>; copy?: boolean }) => copy === true ? null : (
    <section aria-label="Techs">
      <button type="button" onClick={() => void run(() => api.revealTech(gameId, 'Agriculture'))}>
        Reveal Agriculture
      </button>
    </section>
  ),
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
})

const REASON = 'No side of the capital is free (test reason)'

const viewWith = (hidden: boolean, rev: number): PlayerView =>
  ({
    rev,
    name: 'Agriculture reveal',
    active: true,
    winner: null,
    activeTurn: { turnNumber: 3, waitingFor: [{ username: 'viewer', phase: 'RESEARCH' }] },
    opponents: [],
    board: {},
    boardAreas: [],
    numOfPlayers: 2,
    battle: null,
    battleSummary: [],
    you: {
      playerId: 'p1',
      username: 'viewer',
      items: [],
      pendingRewards: [],
      // A capital, so the page has its actions panel (with the Research tab) before and after the reveal
      cities: [
        {
          pieceId: 'city-1',
          label: 'Capital D5',
          outskirts: 4,
          outskirtsDetail: [],
          modifiers: [],
          buildingProgram: false,
          caravan: false,
          estimate: 4,
          withBuildingProgram: null,
          override: null,
          effective: 4,
          notes: [],
        },
      ],
      techsChosen: [{ id: 'tech-agriculture', name: 'Agriculture', hidden, level: 1, kind: 'tech' }],
      availableActions: hidden ? [] : [{ action: 'agriculture', label: 'Agriculture', status: 'ready', reason: REASON, group: 'Cities', phase: 'ANY', buttonText: 'Grow your capital into a metropolis' }],
    },
  }) as unknown as PlayerView

const player = { username: 'viewer' } as unknown as PlayerDto

const renderGame = (): void => {
  localStorage.setItem('civ.autoRefresh', 'false')
  localStorage.setItem('civ.panel.actions', 'true')
  render(<GameView gameId="game-1" player={player} onUnauthorized={vi.fn()} onDeleted={vi.fn()} onWithdrawn={vi.fn()} onEnded={vi.fn()} />)
}

/** The press is the button's own: with no capital on the board it has no side to offer and names the reason in a status. */
const pressedNotice = (): HTMLElement | undefined =>
  screen.queryAllByRole('status').find((element) => element.className.includes('assisted-warning') && element.textContent === REASON)

describe('revealing Agriculture on the page', () => {
  it('presses the Agriculture button once the reveal request is done, though the buttons are disabled while it runs', async () => {
    vi.spyOn(api, 'revisions').mockResolvedValue([
      { gameId: 'game-1', revision: 1, createdAt: '2026-11-30T12:00:00Z', actor: { playerId: 'p1', username: 'viewer' }, publicDescription: 'Start', logIds: [] },
    ])
    // The confirmation text is read after the view is reloaded, so the revealed view is shown while the page is still busy
    vi.spyOn(api, 'confirmation').mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({ lines: [] } as never), 100)))
    // The game reads hidden until the reveal request has gone through, however often the page loads it
    let revealed = false
    vi.spyOn(api, 'game').mockImplementation(async () => viewWith(!revealed, revealed ? 2 : 1))
    vi.spyOn(api, 'revealTech').mockImplementation(async () => {
      revealed = true
      return viewWith(false, 2)
    })
    renderGame()

    // Research is the open tab, with the tech panel; the Agriculture button is in every phase tab
    fireEvent.click(await screen.findByRole('button', { name: 'Reveal Agriculture' }))

    await waitFor(() => expect(pressedNotice()).toBeDefined())
    expect(api.revealTech).toHaveBeenCalledTimes(1)
  })

  it('does not press it for a game opened with Agriculture already revealed', async () => {
    vi.spyOn(api, 'revisions').mockResolvedValue([])
    vi.spyOn(api, 'game').mockResolvedValue(viewWith(false, 2))
    renderGame()

    await screen.findAllByRole('tab')
    // The button and its reason are there for a player who comes back to the game, and nothing was pressed
    expect(screen.getAllByRole('button', { name: /metropolis/i }).length).toBeGreaterThan(0)
    expect(pressedNotice()).toBeUndefined()
  })
})
