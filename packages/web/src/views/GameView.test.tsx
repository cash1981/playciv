// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SQUARE_SIZE, createBoard, findBoardAsset, mapTop } from '@civ/engine'
import type { BoardPiece, Item, PlayableCard } from '@civ/engine'

import { useIsBusy } from '../lib/activity.js'
import { ApiError, api } from '../lib/api.js'
import type { GameRevisionSummary, GameRevisionView, PlayerDto, PlayerView } from '../lib/api.js'
import { clearToasts, showToast } from '../lib/toasts.js'
import { ToastRegion } from './ToastRegion.js'
import { LATER_UNDO_WARNING } from './LaterUndoPrompt.js'
import type { GameMenuActions } from './Navigation.js'
import { BOARD_PANEL_ID } from './PhaseSummary.js'
import type { PickSquares } from './BoardView.js'
import {
  GlobalReplayBar,
  AUTO_REFRESH_MS,
  ArenaUnitCard,
  BattlePanel,
  GameView,
  activePlayerOf,
  canJoinLiveGame,
  chatAuthorsOf,
  HandItem,
  cultureLevelQuestion,
  gameMenuGate,
  winnerCandidatesOf,
  loadAfterKnownRevision,
  reloadIfRevisionChanged,
} from './GameView.js'

vi.mock('./BoardView.js', () => ({
  BoardView: ({
    viewerCivilization,
    movementOverlay,
    repositionFigures,
    pickSquares,
    readOnly,
    showReadOnlyOutline,
  }: {
    viewerCivilization?: string | null
    movementOverlay?: boolean
    repositionFigures?: readonly unknown[]
    pickSquares?: PickSquares
    readOnly?: boolean
    showReadOnlyOutline?: boolean
  }) => (
    <section
      id={BOARD_PANEL_ID}
      tabIndex={-1}
      data-testid="board"
      data-viewer-civilization={String(viewerCivilization)}
      data-pick-count={pickSquares === undefined ? 'off' : String(pickSquares.cells.length)}
      data-readonly={String(readOnly)}
      data-show-outline={String(showReadOnlyOutline)}
      data-movement-overlay={String(movementOverlay)}
      data-reposition-count={String(repositionFigures?.length)}
    >
      {pickSquares?.cells[0] !== undefined && (
        <button
          type="button"
          aria-label={`Pick ${pickSquares.itemLabel} ${pickSquares.cells[0].label}`}
          onClick={() => pickSquares.onPick(pickSquares.cells[0]!)}
        />
      )}
    </section>
  ),
}))
// Only the panel is replaced; the helpers GameView uses stay real
const chatProps = vi.hoisted(() => ({ announced: 0, refreshMs: undefined as number | undefined }))
vi.mock('./ChatOrdersPanel.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./ChatOrdersPanel.js')>()),
  ChatOrdersPanel: (props: { announced?: number; refreshMs?: number }) => {
    chatProps.announced = props.announced ?? 0
    chatProps.refreshMs = props.refreshMs
    return <section><h2>Chat</h2></section>
  },
}))
vi.mock('./LogPanel.js', () => ({ LogPanel: () => <section><h2>Log</h2></section> }))
vi.mock('./OpponentHandPanel.js', () => ({ OpponentHandPanel: () => <section><h2>Other players' hands</h2></section> }))
vi.mock('./RevealedPanel.js', () => ({ RevealedPanel: () => <section><h2>Revealed</h2></section> }))
vi.mock('./SocialPolicyPanel.js', () => ({ SocialPolicyPanel: ({ readOnly }: { readOnly?: boolean }) => (
  <section data-readonly={String(readOnly)}><h2>Social policy</h2></section>
) }))
vi.mock('./CoinsPanel.js', () => ({ CoinsPanel: () => <section><h2>Coins</h2></section> }))
vi.mock('./TechPanel.js', () => ({ TechPanel: ({ standalone, copy }: { standalone?: boolean; copy?: boolean }) => copy === true ? (
    <section aria-label="Tech tree copy" />
  ) : (
    <section aria-label="Techs">{standalone === true && <h2>Techs</h2>}</section>
  ) }))
vi.mock('./WondersPanel.js', () => ({ WondersPanel: () => <section><h2>Wonders</h2></section> }))

afterEach(() => {
  cleanup()
  clearToasts()
  vi.restoreAllMocks()
})

/** The reload only reads `rev`, so the rest of the view is irrelevant here. */
const viewAt = (rev: number): PlayerView => ({ rev }) as unknown as PlayerView

const revisionsUpTo = (revision: number): readonly GameRevisionSummary[] =>
  [{ revision }] as unknown as readonly GameRevisionSummary[]

const you = (overrides: Partial<PlayerView['you']> = {}): PlayerView['you'] =>
  ({ playerId: 'p1', gameCreator: false, ...overrides }) as unknown as PlayerView['you']

describe('gameMenuGate', () => {
  it('offers nothing while the game has not loaded yet', () => {
    expect(gameMenuGate(null, false, false)).toBeNull()
  })

  it('offers nothing to a plain spectator', () => {
    expect(gameMenuGate({ you: null, active: true }, false, false)).toBeNull()
  })

  it('offers Withdraw only, disabled once the game has ended, to an ordinary player', () => {
    expect(gameMenuGate({ you: you(), active: true }, false, false)).toEqual({
      canWithdraw: true,
      withdrawDisabled: false,
      canDelete: false,
      deleteDisabled: false,
      canEnd: false,
      endDisabled: false,
    })
    expect(gameMenuGate({ you: you(), active: false }, false, false)?.withdrawDisabled).toBe(true)
  })

  it('offers both, to the game creator', () => {
    expect(gameMenuGate({ you: you({ gameCreator: true }), active: true }, false, false)).toEqual({
      canWithdraw: true,
      withdrawDisabled: false,
      canDelete: true,
      deleteDisabled: false,
      canEnd: true,
      endDisabled: false,
    })
  })

  it('offers End game to the creator and an admin, never to another player or a spectator', () => {
    expect(gameMenuGate({ you: you({ gameCreator: true }), active: true }, false, false)?.canEnd).toBe(true)
    expect(gameMenuGate({ you: you(), active: true }, true, false)?.canEnd).toBe(true)
    // An admin who never joined has `you === null` and still gets it.
    expect(gameMenuGate({ you: null, active: true }, true, false)?.canEnd).toBe(true)
    expect(gameMenuGate({ you: you(), active: true }, false, false)?.canEnd).toBe(false)
    expect(gameMenuGate({ you: null, active: true }, false, false)).toBeNull()
  })

  it('hides End game once the game has ended, even for the creator and an admin', () => {
    expect(gameMenuGate({ you: you({ gameCreator: true }), active: false }, false, false)?.canEnd).toBe(false)
    expect(gameMenuGate({ you: null, active: false }, true, false)?.canEnd).toBe(false)
  })

  // The regression this pins: an admin who is not a player in the game (`you`
  // is `null`) must still get Delete — old-civ-web's own "Admin settings"
  // dropdown gated Delete on the admin flag alone, never on membership. An
  // admin has no hand to withdraw, so Withdraw stays absent.
  it('offers Delete but not Withdraw to an admin who never joined', () => {
    // `withdrawDisabled` only reflects busy/game-active state; the button is
    // never rendered at all for this viewer, gated by `canWithdraw` instead.
    expect(gameMenuGate({ you: null, active: true }, true, false)).toEqual({
      canWithdraw: false,
      withdrawDisabled: false,
      canDelete: true,
      deleteDisabled: false,
      canEnd: true,
      endDisabled: false,
    })
  })

  it('disables the actions while an action is already in flight', () => {
    expect(gameMenuGate({ you: you(), active: true }, false, true)).toEqual({
      canWithdraw: true,
      withdrawDisabled: true,
      canDelete: false,
      deleteDisabled: true,
      canEnd: false,
      endDisabled: true,
    })
  })
})

describe('game auto-refresh', () => {
  // The human asked for 10 s specifically ("setter auto refresh til 10
  // sekunder"); the toggle was introduced at 30 s (issue #63). This fails if
  // the interval is changed back without a decision.
  it('checks the live game every 10 seconds', () => {
    expect(AUTO_REFRESH_MS).toBe(10_000)
  })

  it('loads the game as a background request when auto-refresh finds a change', async () => {
    localStorage.setItem('civ.autoRefresh', 'true')
    let poll: (() => void) | undefined
    vi.spyOn(globalThis, 'setInterval').mockImplementation((handler, delay) => {
      if (delay === AUTO_REFRESH_MS) poll = handler as () => void
      return 1 as unknown as ReturnType<typeof setInterval>
    })
    const loadGame = vi.spyOn(api, 'game').mockImplementation(async (_gameId, background = false) =>
      orderView({ rev: background ? 2 : 1 }),
    )
    vi.spyOn(api, 'revisions').mockResolvedValue([])
    vi.spyOn(api, 'gameRev').mockResolvedValue({ rev: 2 })

    render(
      <GameView
        gameId="game-1"
        player={{ username: 'viewer' } as unknown as PlayerDto}
        onUnauthorized={vi.fn()}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
      />,
    )
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Draw' })).toBeTruthy())
    expect(loadGame).toHaveBeenCalledWith('game-1', false)

    await act(async () => {
      poll?.()
    })
    await waitFor(() => expect(loadGame).toHaveBeenCalledWith('game-1', true))
    localStorage.setItem('civ.autoRefresh', 'false')
  })

  // Issue #473: a live game is followed without the switch, and less often while nothing happens
  it('polls a live game at its own pace, and fast again after a change', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    vi.useFakeTimers()
    try {
      let rev = 1
      vi.spyOn(api, 'game').mockImplementation(async () => orderView({ rev, live: true, started: true }))
      vi.spyOn(api, 'revisions').mockResolvedValue([])
      const gameRev = vi.spyOn(api, 'gameRev').mockImplementation(async () => ({ rev }))
      const after = async (ms: number): Promise<number> => {
        gameRev.mockClear()
        await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
        return gameRev.mock.calls.length
      }

      render(
        <GameView
          gameId="game-1"
          player={{ username: 'viewer' } as unknown as PlayerDto}
          onUnauthorized={vi.fn()}
          onDeleted={vi.fn()}
          onWithdrawn={vi.fn()}
          onEnded={vi.fn()}
        />,
      )
      await after(0)
      expect(await after(30_000)).toBe(10)
      expect(await after(30_000)).toBe(6)
      rev = 2
      await after(5_000)
      expect(await after(9_000)).toBe(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('says that a waiting table is gone when it has been deleted', async () => {
    vi.useFakeTimers()
    const menu = vi.fn()
    clearToasts()
    try {
    let gone = false
    vi.spyOn(api, 'game').mockImplementation(async () => {
      if (gone) throw new ApiError(404, 'GAME_NOT_FOUND', 'No game with id game-1')
      return orderView({ rev: 1, live: true, started: false, active: true, you: you({ gameCreator: true }) })
    })
    vi.spyOn(api, 'revisions').mockResolvedValue([])
    vi.spyOn(api, 'gameRev').mockImplementation(async () => {
      if (gone) throw new ApiError(404, 'GAME_NOT_FOUND', 'No game with id game-1')
      return { rev: 1 }
    })
    render(
      <>
      <ToastRegion />
      <GameView
        gameId="game-1"
        player={{ username: 'viewer' } as unknown as PlayerDto}
        onUnauthorized={vi.fn()}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
        onGameActions={menu}
      />
      </>,
    )
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(screen.getByRole('heading', { name: 'Draw' })).toBeTruthy()
    expect(menu.mock.lastCall?.[0]).not.toBeNull()
    gone = true

    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    expect(screen.getByText(/This table is gone/).getAttribute('role')).toBe('alert')
    expect(screen.getByRole('link', { name: 'Back to the live games' }).getAttribute('href')).toBe('/live')
    // The site menu offers nothing for it any more
    expect(menu.mock.lastCall?.[0]).toBeNull()
    // Said once, in words, and the deleted table is not asked about again
    expect(screen.queryByText('No game with id game-1')).toBeNull()
    const asked = vi.mocked(api.gameRev).mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(vi.mocked(api.gameRev).mock.calls.length).toBe(asked)
    } finally {
      vi.useRealTimers()
    }
  })

  it('counts the live clocks by the server’s time, whatever the device says', async () => {
    // The device is an hour ahead of the server
    const serverNow = new Date(Date.now() - 3_600_000).toISOString()
    const clock = { bankSeconds: 3600, incrementSeconds: 60, leftMs: { viewer: 600_000 }, running: 'viewer', since: serverNow }
    vi.spyOn(api, 'game').mockResolvedValue(Object.assign(orderView({ live: true, started: true, clock }), { serverNow }))
    vi.spyOn(api, 'revisions').mockResolvedValue([])
    render(
      <GameView
        gameId="game-1"
        player={{ username: 'viewer' } as unknown as PlayerDto}
        onUnauthorized={vi.fn()}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
      />,
    )
    // Without the difference the hour would be taken from the ten minutes left
    expect((await screen.findByLabelText('Clocks')).textContent).toMatch(/viewer(New)?(10:00|9:5)/)
  })

  it('asks at once when the socket announces a change, and hardly otherwise', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    vi.useFakeTimers()
    const sockets: EventTarget[] = []
    vi.stubGlobal('WebSocket', class extends EventTarget {
      static readonly OPEN = 1
      readonly readyState = 1
      constructor() {
        super()
        sockets.push(this)
      }

      send(): void { this.dispatchEvent(new MessageEvent('message', { data: 'pong' })) }
      close(): void {}
    })
    try {
      let rev = 1
      vi.spyOn(api, 'game').mockImplementation(async () => orderView({ rev, live: true, started: true }))
      vi.spyOn(api, 'revisions').mockResolvedValue([])
      const gameRev = vi.spyOn(api, 'gameRev').mockImplementation(async () => ({ rev }))
      const after = async (ms: number, act_?: () => void): Promise<number> => {
        gameRev.mockClear()
        await act(async () => {
          act_?.()
          await vi.advanceTimersByTimeAsync(ms)
        })
        return gameRev.mock.calls.length
      }

      render(
        <GameView
          gameId="game-1"
          player={{ username: 'viewer' } as unknown as PlayerDto}
          onUnauthorized={vi.fn()}
          onDeleted={vi.fn()}
          onWithdrawn={vi.fn()}
          onEnded={vi.fn()}
        />,
      )
      await after(0)
      expect(sockets).toHaveLength(1)
      // Opening asks once, for what happened before there was a socket
      expect(await after(0, () => sockets[0]?.dispatchEvent(new Event('open')))).toBe(1)
      expect(await after(59_000)).toBe(0)

      // A chat line is not a change of the game: the timeline alone is told, and it asks rarely by itself
      const heardChat = chatProps.announced
      expect(await after(0, () => sockets[0]?.dispatchEvent(new MessageEvent('message', { data: '{"type":"chat"}' })))).toBe(0)
      expect(chatProps.announced).toBe(heardChat + 1)
      expect(chatProps.refreshMs).toBe(60_000)

      const hears = (value: number) => () => {
        sockets[0]?.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'changed', rev: value }) }))
      }
      // The revision the page already has is its own change, announced back
      expect(await after(0, hears(1))).toBe(0)
      rev = 2
      expect(await after(0, hears(2))).toBe(1)
      // The new revision restarts the polling, not the socket
      expect(sockets).toHaveLength(1)

      // A load that fails is tried again soon, not left for the safety poll
      rev = 3
      vi.mocked(api.game).mockRejectedValueOnce(new Error('offline'))
      expect(await after(0, hears(3))).toBe(1)
      expect(await after(3_000)).toBe(1)
      expect(await after(50_000)).toBe(0)

      // Without the socket the page polls as before
      await after(0, () => sockets[0]?.dispatchEvent(new Event('close')))
      expect(await after(30_000)).toBeGreaterThan(5)
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  // The viewer's clock is nearly out by the server's time, while the device clock is an hour behind it
  it('keeps polling every 3 seconds while the viewer is running out of time', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    vi.useFakeTimers()
    try {
      const serverNow = Date.now() + 3_600_000
      const view = orderView({
        rev: 1,
        live: true,
        started: true,
        clock: {
          bankSeconds: 600,
          incrementSeconds: 0,
          leftMs: { viewer: 30_000 },
          running: 'viewer',
          since: new Date(serverNow).toISOString(),
        },
      })
      vi.spyOn(api, 'game').mockResolvedValue({ ...view, you: { ...view.you!, username: 'viewer' }, serverNow: new Date(serverNow).toISOString() } as PlayerView)
      vi.spyOn(api, 'revisions').mockResolvedValue([])
      const gameRev = vi.spyOn(api, 'gameRev').mockResolvedValue({ rev: 1 })

      render(
        <GameView
          gameId="game-1"
          player={{ username: 'viewer' } as unknown as PlayerDto}
          onUnauthorized={vi.fn()}
          onDeleted={vi.fn()}
          onWithdrawn={vi.fn()}
          onEnded={vi.fn()}
        />,
      )
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
      expect(gameRev).toHaveBeenCalledTimes(20)
    } finally {
      vi.useRealTimers()
    }
  })

  it('marks the browser tab when a poll finds that it is the viewer’s turn', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    document.title = 'Civilization'
    vi.useFakeTimers()
    try {
      let rev = 1
      vi.spyOn(api, 'game').mockImplementation(async () => orderView({
        rev,
        live: true,
        started: true,
        you: { ...you(), username: 'viewer' } as PlayerView['you'],
        clock: {
          bankSeconds: 600,
          incrementSeconds: 0,
          leftMs: {},
          running: rev === 1 ? 'someone-else' : 'viewer',
          since: null,
        },
      }))
      vi.spyOn(api, 'revisions').mockResolvedValue([])
      vi.spyOn(api, 'gameRev').mockImplementation(async () => ({ rev }))

      render(
        <GameView
          gameId="game-1"
          player={{ username: 'viewer' } as unknown as PlayerDto}
          onUnauthorized={vi.fn()}
          onDeleted={vi.fn()}
          onWithdrawn={vi.fn()}
          onEnded={vi.fn()}
        />,
      )
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      expect(document.title).toBe('Civilization')
      rev = 2
      await act(async () => { await vi.advanceTimersByTimeAsync(3_000) })
      expect(document.title).toBe('● Your turn · Civilization')
    } finally {
      vi.useRealTimers()
    }
  })

  it('asks nothing of the viewer for a turn found in the history', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    document.title = 'Civilization'
    const withClock = (rev: number, running: string): PlayerView => orderView({
      rev,
      live: true,
      started: true,
      you: { ...you(), username: 'viewer' } as PlayerView['you'],
      clock: { bankSeconds: 600, incrementSeconds: 0, leftMs: {}, running, since: null },
    })
    vi.spyOn(api, 'game').mockResolvedValue(withClock(2, 'someone-else'))
    vi.spyOn(api, 'revisions').mockResolvedValue([
      { revision: 1, actor: { username: 'alice' }, publicDescription: 'Game created' },
      { revision: 2, actor: { username: 'bob' }, publicDescription: 'bob joined' },
    ] as unknown as GameRevisionSummary[])
    const revision = vi.spyOn(api, 'revision').mockResolvedValue(
      { revision: 1, view: withClock(1, 'viewer'), publicLog: [], privateLog: [] } as unknown as GameRevisionView,
    )

    render(
      <GameView
        gameId="game-1"
        player={{ username: 'viewer' } as unknown as PlayerDto}
        onUnauthorized={vi.fn()}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: '◀ Back' }))
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Forward ▶' }) as HTMLButtonElement).disabled).toBe(false))
    expect(revision).toHaveBeenCalled()
    expect(document.title).toBe('Civilization')
  })

  it('says in the header that a game is unrated, and nothing on a rated one', async () => {
    const view = await renderOrder(orderView({ unrated: true }))
    expect(screen.getByText('Unrated')).toBeTruthy()
    view.unmount()
    await renderOrder(orderView())
    expect(screen.queryByText('Unrated')).toBeNull()
  })

  it('does not poll a turn-based game while the page is hidden, and checks when it is shown', async () => {
    localStorage.setItem('civ.autoRefresh', 'true')
    vi.useFakeTimers()
    const setHidden = (hidden: boolean): void => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    try {
      vi.spyOn(api, 'game').mockResolvedValue(orderView({ rev: 1 }))
      vi.spyOn(api, 'revisions').mockResolvedValue([])
      const gameRev = vi.spyOn(api, 'gameRev').mockResolvedValue({ rev: 1 })

      render(
        <GameView
          gameId="game-1"
          player={{ username: 'viewer' } as unknown as PlayerDto}
          onUnauthorized={vi.fn()}
          onDeleted={vi.fn()}
          onWithdrawn={vi.fn()}
          onEnded={vi.fn()}
        />,
      )
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      setHidden(true)
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
      expect(gameRev).not.toHaveBeenCalled()
      await act(async () => {
        setHidden(false)
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(gameRev).toHaveBeenCalledTimes(1)
    } finally {
      setHidden(false)
      vi.useRealTimers()
      localStorage.setItem('civ.autoRefresh', 'false')
    }
  })

  it('checks only the marker and skips a full reload when unchanged', async () => {
    const readRevision = vi.fn(async () => 7)
    const reload = vi.fn(async () => true)
    expect(await reloadIfRevisionChanged(readRevision, () => 7, reload)).toBe(false)
    expect(readRevision).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads after the marker changes', async () => {
    const reload = vi.fn(async () => true)
    expect(await reloadIfRevisionChanged(async () => 8, () => 7, reload)).toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('loadAfterKnownRevision', () => {
  it('skips the revision list when the live revision has not moved', async () => {
    const loadRevisions = vi.fn(async () => revisionsUpTo(7))
    const loadView = vi.fn(async () => viewAt(7))

    const result = await loadAfterKnownRevision(loadRevisions, loadView, 7)

    expect(result.revisions).toBeNull()
    expect(loadRevisions).not.toHaveBeenCalled()
    expect(loadView).toHaveBeenCalledTimes(1)
  })

  it('reads the consistent history pair when the live revision has moved', async () => {
    const revisions = revisionsUpTo(8)
    const loadRevisions = vi.fn(async () => revisions)
    const loadView = vi.fn(async () => viewAt(8))

    const result = await loadAfterKnownRevision(loadRevisions, loadView, 7)

    expect(result.revisions).toBe(revisions)
    expect(loadRevisions).toHaveBeenCalledTimes(1)
    // History is read first (#70), so the view is read a second time here.
    expect(loadView).toHaveBeenCalledTimes(2)
  })

  it('still pairs a revision that moved without a new revision, like a private note', async () => {
    // A private note advances `rev` but writes no revision, so the newest
    // revision is older than the view. The pair must still be accepted.
    const revisions = revisionsUpTo(3)
    const loadRevisions = vi.fn(async () => revisions)
    const loadView = vi.fn(async () => viewAt(4))

    const result = await loadAfterKnownRevision(loadRevisions, loadView, 3)

    expect(result.revisions).toBe(revisions)
    expect(loadRevisions).toHaveBeenCalledTimes(1)
  })
})

const base = {
  itemNumber: 1,
  description: null,
  used: false,
  hidden: true,
  ownerId: 'player-me',
  type: null,
} as const

const run = async (action: () => Promise<unknown>): Promise<void> => {
  await action()
}

const orderView = (overrides: Record<string, unknown> = {}): PlayerView =>
  ({
    rev: 1,
    name: 'Panel order test',
    active: true,
    winner: null,
    activeTurn: null,
    you: null,
    opponents: [],
    board: {},
    boardAreas: [],
    numOfPlayers: 2,
    battle: null,
    battleSummary: [],
    ...overrides,
  }) as unknown as PlayerView

const renderOrder = async (view: PlayerView, player: PlayerDto | null = { username: 'viewer' } as unknown as PlayerDto) => {
  localStorage.setItem('civ.autoRefresh', 'false')
  vi.spyOn(api, 'game').mockResolvedValue(view)
  vi.spyOn(api, 'revisions').mockResolvedValue([])
  const rendered = render(
    <>
      <GameView
        gameId="game-1"
        player={player}
        onUnauthorized={vi.fn()}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
      />
      <ToastRegion />
    </>,
  )
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Draw' })).toBeTruthy())
  return rendered
}

/** Renders the page and opens the City Management tab of Your actions, where the cities and their orders are. */
const renderOrderInCityManagement = async (
  view: PlayerView,
  player: PlayerDto | null = { username: 'viewer' } as unknown as PlayerDto,
) => {
  const rendered = await renderOrder(view, player)
  const tab = screen.queryByRole('tab', { name: /^City management/ })
  if (tab !== null) fireEvent.click(tab)
  return rendered
}

describe('movement overlay and repositioning', () => {
  const viewIn = (phase: string | null, repositionableFigures: readonly unknown[] = []): PlayerView =>
    orderView({
      activeTurn: {
        playerId: 'p1',
        username: 'viewer',
        turnNumber: 1,
        phase: phase ?? 'SOT',
        startPlayer: 'viewer',
        waitingFor: phase === null ? [] : [{ username: 'viewer', phase }],
      },
      you: {
        playerId: 'p1',
        username: 'viewer',
        color: 'Red',
        civilization: null,
        items: [],
        playableCards: [],
        stats: { trade: 0 },
        tradeEstimate: { total: 0, set: true },
        cities: [],
        repositionableFigures,
      },
    })

  it.each([
    ['SOT', 'false'],
    ['TRADE', 'false'],
    ['CM', 'false'],
    ['MOVEMENT', 'true'],
    ['RESEARCH', 'false'],
    [null, 'false'],
  ])('draws the movement range in %s: %s', async (phase, expected) => {
    await renderOrder(viewIn(phase))
    expect(screen.getByTestId('board').getAttribute('data-movement-overlay')).toBe(expected)
  })

  it('hands the board the figures a Build placed, and none for a player without any', async () => {
    await renderOrder(viewIn('CM', [{ pieceId: 'army', squares: [{ column: 1, row: 1, label: 'B2' }] }]))
    expect(screen.getByTestId('board').getAttribute('data-reposition-count')).toBe('1')
    cleanup()
    await renderOrder(viewIn('CM'))
    expect(screen.getByTestId('board').getAttribute('data-reposition-count')).toBe('0')
  })
})

describe('map pick lifecycle', () => {
  it('cancels a pending destination pick when the view changes games', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    const board = createBoard()
    const army = findBoardAsset('figures/redarmy')
    if (army === undefined) throw new Error('missing army asset')
    const pieceAt = (id: string, column: number, row: number): BoardPiece => ({
      id,
      assetId: army.id,
      path: army.path,
      label: army.label,
      category: 'figure',
      x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - army.width) / 2),
      y: Math.round(mapTop(board) + row * SQUARE_SIZE + (SQUARE_SIZE - army.height) / 2),
      width: army.width,
      height: army.height,
      rotation: 0,
      placedBy: 'p1',
    })
    const card = {
      itemId: 'gp-hannibal',
      name: 'Hannibal',
      kind: 'greatPerson',
      description: '',
      timings: ['CM'],
      targets: { kind: 'none' },
      prompt: '',
      resources: [],
      automatic: null,
      passive: false,
      discards: true,
      coinSources: [],
      substituteResources: [],
      status: 'ready',
      reason: '',
      mapMove: { kind: 'hannibal', allowance: 0 },
    } as unknown as PlayableCard
    const item = {
      id: 'gp-hannibal',
      kind: 'greatperson',
      sheetName: 'GREAT_PERSON',
      name: 'Hannibal',
      type: 'General',
      description: null,
      itemNumber: 1,
      used: false,
      hidden: false,
      ownerId: 'p1',
    } as unknown as Item
    const view = orderView({
      board: { ...board, pieces: [pieceAt('source', 2, 2), pieceAt('destination', 2, 4)] },
      activeTurn: {
        playerId: 'p1',
        username: 'viewer',
        turnNumber: 1,
        phase: 'CM',
        startPlayer: 'viewer',
        waitingFor: [],
      },
      communismLocks: [],
      brandenburgZones: [],
      you: {
        playerId: 'p1',
        username: 'viewer',
        color: 'Red',
        civilization: null,
        items: [item],
        blockadedGreatPersonTypes: [],
        playableCards: [card],
        stackingLimit: 2,
        stats: { mvmt: '2' },
        socialPolicies: [],
        techsChosen: [],
        playerTurns: [],
      },
    })
    vi.spyOn(api, 'game').mockResolvedValue(view)
    vi.spyOn(api, 'revisions').mockResolvedValue([])
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const props = {
      player: { username: 'viewer' } as unknown as PlayerDto,
      onUnauthorized: vi.fn(),
      onDeleted: vi.fn(),
      onWithdrawn: vi.fn(),
      onEnded: vi.fn(),
    }
    const rendered = render(<GameView gameId="game-1" {...props} />)

    await screen.findByRole('heading', { name: 'Your hand (1)' })
    fireEvent.click(screen.getByRole('button', { name: 'Play Hannibal' }))
    fireEvent.click(screen.getByRole('button', { name: 'Choose source square' }))
    fireEvent.click(await screen.findByRole('button', { name: /source square C3/ }))
    const destinationPick = await screen.findByRole('button', { name: /destination square C5/ })

    expect(destinationPick).toBeTruthy()
    rendered.rerender(<GameView gameId="game-2" {...props} />)

    await waitFor(() => expect(screen.getByTestId('board').getAttribute('data-pick-count')).toBe('off'))
    expect(send).not.toHaveBeenCalled()
  })
})

/** A city of the projection's `cities` list, with the fields the card reads. */
const cityOf = (pieceId: string, label: string): Record<string, unknown> => ({
  pieceId,
  label,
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
})

/** The page top to bottom: each panel heading, and the board, after the header's own title. */
const pageOrder = (container: HTMLElement): string[] =>
  Array.from(container.querySelectorAll('h1, h2, [data-testid="board"]'))
    .slice(1)
    // A collapsible heading ends with its open or closed sign
    .map((element) => (element.getAttribute('data-testid') === 'board' ? 'Board' : (element.textContent ?? '').replace(/[−+]$/, '')))

describe('primary game panel order', () => {
  // Changed on purpose (#260): Your actions sat above the board for a while, and now sits right under it, before Your hand.
  it('runs the board, Your actions, Your cards, Draw, chat, the rest, then the log and the revealed feed', async () => {
    const view = orderView({
      you: {
        playerId: 'p1',
        username: 'viewer',
        items: [],
        pendingRewards: [],
        availableActions: [{ action: 'cultureAdvance', label: 'Culture', status: 'ready', reason: 'Ready' }],
      },
    })
    const { container } = await renderOrder(view)

    expect(pageOrder(container)).toEqual([
      'Board',
      'Your actions',
      'Your hand (0)',
      'Draw',
      'Chat',
      "Other players' hands",
      'Battle',
      'Social policy',
      'Coins',
      'Wonders',
      'Log',
      'Revealed',
    ])
  })

  it('keeps the Tech panel in the Research tab for a player, and on its own for a spectator', async () => {
    await renderOrder(orderView({
      you: {
        playerId: 'p1',
        username: 'viewer',
        items: [],
        pendingRewards: [],
        availableActions: [{ action: 'cultureAdvance', label: 'Culture', status: 'ready', reason: 'Ready' }],
      },
    }))
    // A player reads the pyramids in a copy of their own, without opening Research
    expect(screen.getByRole('region', { name: 'Tech tree copy' })).toBeTruthy()
    // Only the Research tab holds the one to research in, and that tab is not open by default.
    expect(screen.queryByRole('region', { name: 'Techs' })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: /^Research/ }))
    expect(screen.getAllByRole('region', { name: 'Techs' })).toHaveLength(1)

    cleanup()
    await renderOrder(orderView(), null)
    // A spectator has no Your actions, so the Tech content stays in the page with its heading.
    expect(screen.getByRole('heading', { name: 'Techs' })).toBeTruthy()
  })

  it('puts the viewer’s own cities in Your actions and has no panel for the opponents’ cities', async () => {
    const view = orderView({
      you: {
        playerId: 'p1',
        username: 'viewer',
        items: [],
        pendingRewards: [],
        cities: [cityOf('mine', 'Capital D5')],
      },
      opponents: [{ playerId: 'p2', username: 'rival', cities: [cityOf('theirs', 'City H8')] }],
    })
    const { container } = await renderOrderInCityManagement(view)

    expect(pageOrder(container)).toEqual([
      'Board',
      'Your actions',
      'Your hand (0)',
      'Draw',
      'Chat',
      "Other players' hands",
      'Battle',
      'Social policy',
      'Coins',
      'Wonders',
      'Log',
      'Revealed',
    ])
    const actions = screen.getByRole('heading', { name: 'Your actions' }).closest('section') as HTMLElement
    expect(within(actions).getByRole('heading', { name: 'Capital D5' })).toBeTruthy()
    // The opponent's city is on the board and nowhere else: no panel lists it.
    expect(screen.queryByRole('heading', { name: 'City H8' })).toBeNull()
    expect(screen.queryByRole('heading', { name: /cities \(/i })).toBeNull()
    const ids = Array.from(container.querySelectorAll('[id]')).map((element) => element.id)
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([])
  })

  it('warns in Your hand when the culture cards exceed the culture hand size', async () => {
    const cultureCard = (id: string) => ({ id, kind: 'cultureI', sheetName: 'CULTURE_1', name: id, hidden: true, ownerId: 'p1' })
    const you = (cards: number, size: number) => ({
      playerId: 'p1',
      username: 'viewer',
      items: Array.from({ length: cards }, (_, index) => cultureCard(`c${index}`)),
      pendingRewards: [],
      stats: { cultureHandSize: size },
    })
    await renderOrder(orderView({ you: you(3, 2) }))
    expect(screen.getByText(/Culture hand limit: you hold 3 culture cards, over your culture hand size of 2/)).toBeTruthy()
    expect(screen.getByText('Your culture hand is over its size. Drawing a culture card asks first.')).toBeTruthy()
    cleanup()
    await renderOrder(orderView({ you: you(2, 2) }))
    expect(screen.queryByText(/Culture hand limit/)).toBeNull()
    expect(screen.queryByText(/Drawing a culture card asks first/)).toBeNull()
  })

  it('has Your actions directly under the board and Your cards right after it', async () => {
    const view = orderView({
      you: {
        playerId: 'p1',
        username: 'viewer',
        items: [],
        pendingRewards: [],
        availableActions: [{ action: 'cultureAdvance', label: 'Culture', status: 'ready', reason: 'Ready' }],
      },
    })
    const { container } = await renderOrder(view)
    const board = screen.getByTestId('board')
    const actions = screen.getByRole('heading', { name: 'Your actions' }).closest('section')
    const panelStack = container.querySelector('.panel-stack')
    const hand = screen.getByRole('heading', { name: 'Your hand (0)' }).closest('section')

    expect(board.nextElementSibling).toBe(actions)
    expect(actions?.nextElementSibling).toBe(panelStack)
    expect(panelStack?.children[0]).toBe(hand)
  })

  it('has Your cards directly under the board, and no Your actions panel when there is nothing to show', async () => {
    const { container } = await renderOrder(orderView({
      you: {
        playerId: 'p1',
        username: 'viewer',
        items: [],
        pendingRewards: [],
        availableActions: [],
        cities: [],
      },
    }))
    const board = screen.getByTestId('board')
    const panelStack = container.querySelector('.panel-stack')
    const hand = screen.getByRole('heading', { name: 'Your hand (0)' }).closest('section')

    expect(board.nextElementSibling).toBe(panelStack)
    expect(panelStack?.children[0]).toBe(hand)
    expect(screen.queryByRole('heading', { name: 'Your actions' })).toBeNull()
    expect(screen.getAllByRole('heading', { name: 'Techs' })).toHaveLength(1)
  })

  it('gives a spectator a read-only board, battle and social policy panel, and leaves a player editable', async () => {
    localStorage.setItem('civ.panel.battle', 'true')
    try {
      await renderOrder(orderView(), null)
      const board = screen.getByTestId('board')
      expect(board.dataset['readonly']).toBe('true')
      expect(board.dataset['showOutline']).toBe('false')
      expect(
        screen.getByRole('heading', { name: 'Social policy' }).closest('section')?.getAttribute('data-readonly'),
      ).toBe('true')
      expect((screen.getByRole('button', { name: 'Draw battlehand' }) as HTMLButtonElement).disabled).toBe(true)
      expect((screen.getByRole('button', { name: 'Start battle' }) as HTMLButtonElement).disabled).toBe(true)

      cleanup()
      await renderOrder(orderView({
        you: { playerId: 'p1', username: 'viewer', items: [], pendingRewards: [] },
      }))
      expect(screen.getByTestId('board').dataset['readonly']).toBe('false')
      expect(
        screen.getByRole('heading', { name: 'Social policy' }).closest('section')?.getAttribute('data-readonly'),
      ).toBe('false')
      expect((screen.getByRole('button', { name: 'Draw battlehand' }) as HTMLButtonElement).disabled).toBe(false)
    } finally {
      localStorage.removeItem('civ.panel.battle')
    }
  })

  it('opens Your hand when a civilization waits to be chosen, also if it was collapsed before', async () => {
    localStorage.setItem('civ.panel.hand', 'false')
    const hand = (): HTMLElement => document.getElementById('hand-content') as HTMLElement
    const you = (items: readonly unknown[]) => ({ you: { playerId: 'p1', username: 'viewer', items, pendingRewards: [] } })
    try {
      const first = await renderOrder(orderView(you([])))
      expect(hand().hidden).toBe(true)
      first.unmount()
      await renderOrder(orderView(you([{ id: 'c1', kind: 'civ', name: 'Romans', sheetName: 'CIV', hidden: true, ownerId: 'p1', startingTech: { kind: 'tech', name: 'Code of Laws' } }])))
      await waitFor(() => expect(hand().hidden).toBe(false))
    } finally {
      localStorage.removeItem('civ.panel.hand')
    }
  })

  it('takes the tab to Your hand when a civilization waits to be chosen', async () => {
    localStorage.setItem('civ.display', JSON.stringify({ panelLayout: 'tabs' }))
    localStorage.setItem('civ.panel-tab', 'draw')
    const civ = { id: 'c1', kind: 'civ', name: 'Romans', sheetName: 'CIV', hidden: true, ownerId: 'p1', startingTech: { kind: 'tech', name: 'Code of Laws' } }
    try {
      // Not `renderOrder`: with tabs the other panels' headings are hidden
      vi.spyOn(api, 'game').mockResolvedValue(orderView({ you: { playerId: 'p1', username: 'viewer', items: [civ], pendingRewards: [] } }))
      vi.spyOn(api, 'revisions').mockResolvedValue([])
      render(<GameView gameId="game-1" player={{ username: 'viewer' } as unknown as PlayerDto} onUnauthorized={vi.fn()} onDeleted={vi.fn()} onWithdrawn={vi.fn()} onEnded={vi.fn()} />)
      await waitFor(() => expect(document.getElementById('hand-tab')?.getAttribute('aria-selected')).toBe('true'))
    } finally {
      localStorage.removeItem('civ.display')
      localStorage.removeItem('civ.panel-tab')
    }
  })

  it('explains where a game on this device is saved, and says nothing about a hosted one', async () => {
    const help = { name: 'Help: Where this game is saved' }
    const hosted = await renderOrder(orderView({ vsComputer: true }))
    expect(screen.queryByRole('button', help)).toBeNull()
    hosted.unmount()
    localStorage.setItem('playciv.localGames', JSON.stringify(['game-1']))
    try {
      // Its requests go to the worker, which is not here: the game is answered by the same stub
      await renderOrder(orderView({ vsComputer: true }))
      fireEvent.click(screen.getByRole('button', help))
      expect(screen.getByText(/saved only on this device/)).toBeTruthy()
    } finally {
      localStorage.removeItem('playciv.localGames')
    }
  })

  it('leaves the chat panel out for a spectator without an account, and keeps the shortcuts', async () => {
    const { container } = await renderOrder(orderView(), null)
    expect(pageOrder(container)).not.toContain('Chat')
    expect(screen.getByRole('navigation', { name: 'Go to' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull()
  })
})

describe('game page shortcuts', () => {
  const scrolled: Element[] = []

  beforeEach(() => {
    scrolled.length = 0
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this)
    }
  })

  afterEach(() => {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
  })

  it('scrolls the board into view and focuses it', async () => {
    await renderOrder(orderView())
    fireEvent.click(screen.getByRole('button', { name: 'Board' }))
    expect(scrolled).toEqual([screen.getByTestId('board')])
    expect(document.activeElement).toBe(screen.getByTestId('board'))
  })

  it('scrolls Your cards into view and focuses its heading button', async () => {
    await renderOrder(orderView())
    fireEvent.click(screen.getByRole('button', { name: 'Your cards' }))
    const heading = screen.getByRole('heading', { name: 'Your hand (0)' })
    expect(scrolled).toEqual([heading.closest('section')])
    expect(document.activeElement).toBe(heading.querySelector('button'))
  })

  const shortcutLabels = (): (string | null)[] =>
    Array.from(screen.getByRole('navigation', { name: 'Go to' }).querySelectorAll('button')).map(
      (button) => button.textContent,
    )
  const withCity = (overrides: Record<string, unknown> = {}): PlayerView =>
    orderView({
      you: { playerId: 'p1', username: 'viewer', items: [], pendingRewards: [], cities: [cityOf('mine', 'Capital D5')], ...overrides },
    })

  it('offers Board, Actions, Your cards and Tech tree to a player who has Your actions', async () => {
    await renderOrder(withCity())
    // Stacked (the default where `matchMedia` is missing): every panel on the page has its button after the four main ones
    expect(shortcutLabels()).toEqual(['Board', 'Actions', 'Your cards', 'Tech tree', 'Draw', 'Battle'])
  })

  it('scrolls Your actions into view and focuses its heading button', async () => {
    await renderOrder(withCity())
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }))
    const heading = screen.getByRole('heading', { name: 'Your actions' })
    expect(scrolled).toEqual([heading.closest('section')])
    expect(document.activeElement).toBe(heading.querySelector('button'))
  })

  it('offers no Actions button to a spectator, who has no Your actions panel', async () => {
    await renderOrder(orderView(), null)
    expect(shortcutLabels()).toEqual(['Board', 'Your cards', 'Tech tree', 'Draw', 'Battle'])
    cleanup()

    // Signed in but not seated in the game: the view has no `you`.
    await renderOrder(orderView())
    expect(shortcutLabels()).toEqual(['Board', 'Your cards', 'Tech tree', 'Draw', 'Battle'])
  })

  it('offers no Actions button to a player with nothing in Your actions yet, before the game has a turn', async () => {
    await renderOrder(orderView({ you: { playerId: 'p1', username: 'viewer', items: [], pendingRewards: [], cities: [] } }))
    expect(screen.queryByRole('heading', { name: 'Your actions' })).toBeNull()
    expect(shortcutLabels()).toEqual(['Board', 'Your cards', 'Tech tree', 'Draw', 'Battle'])
  })

  it('the card choice button still goes to Your actions', async () => {
    await renderOrder(
      withCity({
        pendingRewards: [{ id: 'adv-1', kind: 'event', level: 2, step: 9, keep: 1, candidates: [] }],
        availableActions: [],
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: '1 card choice waiting' }))
    const heading = screen.getByRole('heading', { name: 'Your actions (1 choice waiting)' })
    expect(scrolled).toEqual([heading.closest('section')])
  })
})

const seat = (
  username: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
  playerId: `id-${username}`,
  username,
  color: null,
  civilization: null,
  cities: [],
  ...overrides,
})

const headerView = (
  youSeat: Record<string, unknown> | null,
  opponents: readonly Record<string, unknown>[],
  activeUsername: string | null,
  waitingFor?: readonly { readonly username: string; readonly phase: string }[],
): PlayerView =>
  ({
    rev: 1,
    name: 'Header test',
    active: true,
    winner: null,
    activeTurn:
      activeUsername === null
        ? null
        : { playerId: `id-${activeUsername}`, username: activeUsername, turnNumber: 1, phase: 'SOT', waitingFor: waitingFor ?? [{ username: activeUsername, phase: 'SOT' }] },
    you: youSeat,
    opponents,
    board: {},
    boardAreas: [],
    numOfPlayers: 2,
    battle: null,
    battleSummary: [],
  }) as unknown as PlayerView

async function renderHeader(view: PlayerView): Promise<HTMLElement> {
  localStorage.setItem('civ.autoRefresh', 'false')
  vi.spyOn(api, 'game').mockResolvedValue(view)
  vi.spyOn(api, 'revisions').mockResolvedValue([])
  const { container } = render(
    <GameView
      gameId="game-1"
      player={{ username: 'viewer' } as unknown as PlayerDto}
      onUnauthorized={vi.fn()}
      onDeleted={vi.fn()}
      onWithdrawn={vi.fn()}
      onEnded={vi.fn()}
    />,
  )
  await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toBeTruthy())
  return container
}

describe('game header chips (issue #206)', () => {
  const greeks = { name: 'Greeks' }
  const chipTexts = (container: HTMLElement): string[] =>
    Array.from(container.querySelectorAll('.header-chips .tag')).map((tag) => tag.textContent?.trim() ?? '')

  it('shows the active opponent\'s civ, then colour, before the title, not the viewer\'s', async () => {
    const container = await renderHeader(
      headerView(
        seat('viewer', { civilization: { name: 'Romans' }, color: 'Red' }),
        [seat('s3s3', { civilization: greeks, color: 'Green' })],
        's3s3',
      ),
    )

    expect(chipTexts(container)).toEqual(['Greeks', 'Green'])
    const chips = container.querySelector('.header-chips')
    const title = screen.getByRole('heading', { level: 1 })
    expect(title.textContent).toBe("Turn 1 · s3s3's turn — start of turn phase")
    // Chips first, title straight after them in the same row
    expect(chips?.nextElementSibling).toBe(title)
    expect(container.textContent).not.toContain('Romans')
  })

  it('shows the viewer\'s own chips on their turn', async () => {
    const container = await renderHeader(
      headerView(
        seat('viewer', { civilization: { name: 'Romans' }, color: 'Red' }),
        [seat('s3s3', { civilization: greeks, color: 'Green' })],
        'viewer',
      ),
    )
    expect(chipTexts(container)).toEqual(['Romans', 'Red'])
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Your turn')
  })

  it('puts the chips and the title on the player furthest behind, not the holder', async () => {
    const container = await renderHeader(
      headerView(
        seat('viewer', { civilization: { name: 'Romans' }, color: 'Red' }),
        [seat('s3s3', { civilization: greeks, color: 'Green' })],
        'viewer',
        [
          { username: 'viewer', phase: 'MOVEMENT' },
          { username: 's3s3', phase: 'CM' },
        ],
      ),
    )
    expect(chipTexts(container)).toEqual(['Greeks', 'Green'])
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("Turn 1 · s3s3's turn — city management phase")
  })

  it('keeps naming the turn holder in a tie, so the viewer does not read "Your turn" at the start of a round', async () => {
    await renderHeader(
      headerView(seat('viewer'), [seat('s3s3')], 's3s3', [
        { username: 'viewer', phase: 'SOT' },
        { username: 's3s3', phase: 'SOT' },
      ]),
    )
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe("Turn 1 · s3s3's turn — start of turn phase")
  })

  it('has no civ chip while the civilization is not revealed', async () => {
    const container = await renderHeader(
      headerView(seat('viewer'), [seat('s3s3', { color: 'Blue' })], 's3s3'),
    )
    expect(chipTexts(container)).toEqual(['Blue'])
    expect(container.querySelector('.tag.revealed')).toBeNull()
  })

  it('has no chips at all before anyone has a turn, colour or civ', async () => {
    const container = await renderHeader(headerView(null, [seat('s3s3')], null))
    expect(container.querySelector('.header-chips')).toBeNull()
  })
})

describe('the white figures are offered to their civ only (issue #204)', () => {
  const civOf = async (civilization: { name: string } | null): Promise<string | null> => {
    await renderHeader(headerView(seat('viewer', { civilization }), [seat('s3s3')], null))
    return screen.getByTestId('board').getAttribute('data-viewer-civilization')
  }

  it('tells the board which civ the viewer plays', async () => {
    expect(await civOf({ name: 'Russians' })).toBe('Russians')
    cleanup()
    expect(await civOf({ name: 'Spanish' })).toBe('Spanish')
  })

  it('tells it nothing before the civ is revealed', async () => {
    expect(await civOf(null)).toBe('null')
  })
})

describe('End game wiring', () => {
  const seatNo = (username: string, playernumber: number, overrides: Record<string, unknown> = {}) =>
    seat(username, { playernumber, ...overrides })

  it('lists every seat by username in seat order, and nothing else about them', () => {
    const view = headerView(
      seatNo('viewer', 2, { gameCreator: true, secretHandCard: 'TOP-SECRET-CARD' }),
      [seatNo('s3s3', 3), seatNo('ola', 1)],
      null,
    )
    const names = winnerCandidatesOf(view)
    expect(names).toEqual(['ola', 'viewer', 's3s3'])
    expect(JSON.stringify(names)).not.toContain('TOP-SECRET-CARD')
  })

  it('is just the opponents for a spectator', () => {
    expect(winnerCandidatesOf(headerView(null, [seatNo('s3s3', 2), seatNo('ola', 1)], null))).toEqual(['ola', 's3s3'])
  })

  const renderWithMenu = async (
    view: PlayerView,
    role: 'user' | 'admin',
    onEnded: () => void = vi.fn(),
  ): Promise<() => GameMenuActions | null> => {
    localStorage.setItem('civ.autoRefresh', 'false')
    vi.spyOn(api, 'game').mockResolvedValue(view)
    vi.spyOn(api, 'revisions').mockResolvedValue([])
    const latest: { current: GameMenuActions | null } = { current: null }
    render(
      <>
        <GameView
          gameId="game-1"
          player={{ username: 'viewer', role } as unknown as PlayerDto}
          onUnauthorized={vi.fn()}
          onDeleted={vi.fn()}
          onWithdrawn={vi.fn()}
          onEnded={onEnded}
          onGameActions={(actions) => { latest.current = actions }}
        />
        <ToastRegion />
      </>,
    )
    await waitFor(() => expect(latest.current).not.toBeNull())
    return () => latest.current
  }

  const creatorView = (): PlayerView =>
    headerView(
      seatNo('viewer', 1, { gameCreator: true }),
      [seatNo('s3s3', 2), seatNo('ola', 3)],
      null,
    )

  it('hands the menu the End game gate and the winner list', async () => {
    const menu = await renderWithMenu(creatorView(), 'user')
    expect(menu()?.canEnd).toBe(true)
    expect(menu()?.endDisabled).toBe(false)
    expect(menu()?.endPlayers).toEqual(['viewer', 's3s3', 'ola'])
  })

  it('does not offer End game to a player who is not the creator', async () => {
    const view = headerView(seatNo('viewer', 1), [seatNo('s3s3', 2, { gameCreator: true })], null)
    const menu = await renderWithMenu(view, 'user')
    expect(menu()?.canEnd).toBe(false)
  })

  it('does not offer End game once the game has ended', async () => {
    const menu = await renderWithMenu({ ...creatorView(), active: false }, 'user')
    expect(menu()?.canEnd).toBe(false)
  })

  it('also puts an End game button in the game header, next to auto-refresh', async () => {
    const endGame = vi.spyOn(api, 'endGame').mockResolvedValue(creatorView())
    await renderWithMenu(creatorView(), 'user')

    const button = await screen.findByRole('button', { name: 'End game' })
    fireEvent.click(button)
    const dialog = screen.getByRole('dialog', { name: 'End game' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'End game' }))

    await waitFor(() => expect(endGame).toHaveBeenCalledWith('game-1'))
  })

  it('shows no header End game button to a player who is not the creator', async () => {
    const view = headerView(seatNo('viewer', 1), [seatNo('s3s3', 2, { gameCreator: true })], null)
    await renderWithMenu(view, 'user')
    expect(screen.queryByRole('button', { name: 'End game' })).toBeNull()
  })

  it('ends the game with the chosen winner and leaves the game', async () => {
    const endGame = vi.spyOn(api, 'endGame').mockResolvedValue(creatorView())
    const onEnded = vi.fn()
    const menu = await renderWithMenu(creatorView(), 'user', onEnded)

    menu()?.onEnd('s3s3')

    await waitFor(() => expect(endGame).toHaveBeenCalledTimes(1))
    expect(endGame).toHaveBeenCalledWith('game-1', 's3s3')
    await waitFor(() => expect(onEnded).toHaveBeenCalledTimes(1))
  })

  it('tells the global spinner the game is busy from the click until the reload is done (issue #225)', async () => {
    let finish: (view: PlayerView) => void = () => {}
    vi.spyOn(api, 'endGame').mockReturnValue(new Promise<PlayerView>((resolve) => { finish = resolve }))
    const menu = await renderWithMenu(creatorView(), 'user')
    const busy = renderHook(() => useIsBusy())
    expect(busy.result.current).toBe(false)

    act(() => menu()?.onEnd('s3s3'))
    await waitFor(() => expect(busy.result.current).toBe(true))

    await act(async () => { finish(creatorView()) })
    await waitFor(() => expect(busy.result.current).toBe(false))
  })

  it('stays on the game when ending it fails', async () => {
    vi.spyOn(api, 'endGame').mockRejectedValue(new Error('boom'))
    const onEnded = vi.fn()
    const menu = await renderWithMenu(creatorView(), 'user', onEnded)

    menu()?.onEnd(undefined)

    await screen.findByText('boom')
    expect(onEnded).not.toHaveBeenCalled()
  })

  it('ends the game without a winner argument for No winner', async () => {
    const endGame = vi.spyOn(api, 'endGame').mockResolvedValue(creatorView())
    const menu = await renderWithMenu(creatorView(), 'admin')

    menu()?.onEnd(undefined)

    await waitFor(() => expect(endGame).toHaveBeenCalledTimes(1))
    expect(endGame).toHaveBeenCalledWith('game-1')
  })
})

describe('chatAuthorsOf and activePlayerOf (issue #206)', () => {
  it('maps every seat by username and leaves an unrevealed civilization null', () => {
    const view = headerView(
      seat('viewer', { civilization: { name: 'Romans' }, color: 'Red' }),
      [seat('s3s3', { color: 'Green' })],
      null,
    )
    expect(chatAuthorsOf(view)).toEqual(
      new Map([
        ['viewer', { civilization: 'Romans', color: 'Red' }],
        ['s3s3', { civilization: null, color: 'Green' }],
      ]),
    )
  })

  it('finds the player in focus among the seats, the viewer included, when only the holder is waited for', () => {
    const view = headerView(seat('viewer'), [seat('s3s3')], 's3s3')
    expect(activePlayerOf(view)?.username).toBe('s3s3')
    expect(activePlayerOf(headerView(seat('viewer'), [seat('s3s3')], 'viewer'))?.username).toBe('viewer')
  })

  it('finds the player furthest behind, not the holder of the turn', () => {
    const view = headerView(seat('viewer'), [seat('s3s3')], 'viewer', [
      { username: 'viewer', phase: 'MOVEMENT' },
      { username: 's3s3', phase: 'CM' },
    ])
    expect(activePlayerOf(view)?.username).toBe('s3s3')
    const behind = headerView(seat('viewer'), [seat('s3s3')], 's3s3', [
      { username: 'viewer', phase: 'CM' },
      { username: 's3s3', phase: 'MOVEMENT' },
    ])
    expect(activePlayerOf(behind)?.username).toBe('viewer')
  })

  it('names the turn holder in a tie, whoever is looking', () => {
    const tie = [
      { username: 'viewer', phase: 'SOT' },
      { username: 's3s3', phase: 'SOT' },
    ]
    expect(activePlayerOf(headerView(seat('viewer'), [seat('s3s3')], 's3s3', tie))?.username).toBe('s3s3')
    expect(activePlayerOf(headerView(seat('viewer'), [seat('s3s3')], 'viewer', tie))?.username).toBe('viewer')
  })

  it('names nobody when the active turn belongs to someone who left, or there is none', () => {
    expect(activePlayerOf(headerView(seat('viewer'), [seat('s3s3')], 'someone-who-left'))).toBeUndefined()
    expect(activePlayerOf(headerView(seat('viewer'), [seat('s3s3')], null))).toBeUndefined()
  })
})

describe('HandPanel groups items by kind (issue #190 follow-up)', () => {
  it('orders hand cards by old-civ-web bucket, not draw order, with no headings', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    const village: Item = { ...base, id: 'village-1', sheetName: 'VILLAGES', kind: 'village', name: 'Village A' }
    const hut: Item = { ...base, id: 'hut-1', sheetName: 'HUTS', kind: 'hut', name: 'Hut A' }
    const culture: Item = { ...base, id: 'culture-1', sheetName: 'CULTURE_1', kind: 'cultureI', name: 'Culture A' }
    // Exercises the `default` arm of `bucketFor`: a wonder (falls into the
    // catch-all "Items" bucket, along with tech/city-state/social policy) and
    // an infantry unit (the "Units" bucket) — both deleted from
    // RevealedPanel.test.tsx by this same change, so covered here instead.
    const wonder: Item = {
      ...base, id: 'wonder-1', sheetName: 'ANCIENT_WONDERS', kind: 'wonder', name: 'Wonder A', type: 'Ancient',
    }
    const infantry: Item = {
      ...base, id: 'infantry-1', sheetName: 'INFANTRY', kind: 'infantry',
      attack: 1, health: 3, level: 0, killed: false, inBattle: false,
    }
    // Draw order (as stored in `you.items`) is village, hut, culture, wonder,
    // infantry; the fixed old-client bucket order (Items, Units, Culture
    // Cards, Huts, Villages) reorders that into wonder, infantry, culture,
    // hut, village.
    const view = {
      rev: 1,
      name: 'Hand grouping test',
      active: true,
      winner: null,
      activeTurn: null,
      you: { items: [village, hut, culture, wonder, infantry] },
      opponents: [],
      board: {},
      boardAreas: [],
      numOfPlayers: 2,
      battle: null,
      battleSummary: [],
    } as unknown as PlayerView
    vi.spyOn(api, 'game').mockResolvedValue(view)
    vi.spyOn(api, 'revisions').mockResolvedValue([])

    render(
      <GameView
        gameId="game-1"
        player={{ username: 'viewer' } as unknown as PlayerDto}
        onUnauthorized={vi.fn()}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
      />,
    )

    await waitFor(() => expect(screen.getByText('Culture A')).toBeTruthy())

    const hand = screen.getByRole('heading', { name: 'Your hand (5)' }).closest('section')
    const sequence = Array.from(
      hand?.querySelectorAll('li.card strong') ?? [],
    ).map((node) => node.textContent)
    expect(hand?.querySelectorAll('.item-group-heading')).toHaveLength(0)
    expect(hand?.querySelectorAll('ul.card-grid > li')).toHaveLength(5)
    expect(sequence).toEqual([
      'Wonder A',
      'Infantry 1.3',
      'Culture A',
      'Hut: Hut A',
      'Village: Village A',
    ])
  })
})

describe('House rules panel (issue #402)', () => {
  const baseView = {
    rev: 1,
    name: 'Ruled game',
    active: true,
    winner: null,
    activeTurn: null,
    you: null,
    opponents: [],
    board: {},
    boardAreas: [],
    numOfPlayers: 2,
    battle: null,
    battleSummary: [],
  }

  async function renderGame(houseRules: unknown, signedIn: boolean): Promise<void> {
    localStorage.setItem('civ.autoRefresh', 'false')
    vi.spyOn(api, 'game').mockResolvedValue({ ...baseView, houseRules } as unknown as PlayerView)
    vi.spyOn(api, 'revisions').mockResolvedValue([])
    render(
      <GameView
        gameId="game-1"
        player={signedIn ? ({ username: 'viewer' } as unknown as PlayerDto) : null}
        onUnauthorized={vi.fn()}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
      />,
    )
    await waitFor(() => expect(screen.getByText('Ruled game')).toBeTruthy())
  }

  const rules = [
    { id: 'r1', title: 'No Relics', description: 'Map tiles with relics are not used.', catalogId: 'c1' },
    { id: 'r2', title: 'Mine', description: 'My own rule.', catalogId: null },
  ]

  it('shows the rules to a spectator who is not signed in', async () => {
    await renderGame(rules, false)
    const panel = screen.getByRole('heading', { name: 'House rules (2)' }).closest('section') as HTMLElement
    expect(within(panel).getByText('No Relics')).toBeTruthy()
    expect(within(panel).getByText('My own rule.')).toBeTruthy()
  })

  it('shows the rules to a signed-in viewer who is not in the game', async () => {
    await renderGame(rules, true)
    expect(screen.getByRole('heading', { name: 'House rules (2)' })).toBeTruthy()
  })

  it('has no panel for a standard game', async () => {
    await renderGame([], false)
    expect(screen.queryByText(/^House rules/)).toBeNull()
  })
})

describe('GameView expected pace (issue #448)', () => {
  const baseView = {
    rev: 1,
    id: 'game-1',
    name: 'Paced game',
    active: true,
    winner: null,
    activeTurn: null,
    you: null,
    opponents: [],
    board: {},
    boardAreas: [],
    numOfPlayers: 2,
    battle: null,
    battleSummary: [],
    houseRules: [],
  }

  async function renderGame(pace: unknown, signedIn: boolean): Promise<void> {
    localStorage.setItem('civ.autoRefresh', 'false')
    vi.spyOn(api, 'game').mockResolvedValue({ ...baseView, pace } as unknown as PlayerView)
    vi.spyOn(api, 'revisions').mockResolvedValue([])
    render(
      <GameView
        gameId="game-1"
        player={signedIn ? ({ username: 'viewer' } as unknown as PlayerDto) : null}
        onUnauthorized={vi.fn()}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
      />,
    )
    await waitFor(() => expect(screen.getByText('Paced game')).toBeTruthy())
  }

  it('shows the pace badge in the game header for players and spectators', async () => {
    await renderGame('fast', false)
    expect(screen.getByText('Fast')).toBeTruthy()
    cleanup()

    await renderGame('moderate', true)
    expect(screen.getByText('Moderate')).toBeTruthy()
  })

  it('omits the pace badge when pace is null or missing', async () => {
    await renderGame(null, false)
    expect(document.querySelector('.pace-badge')).toBeNull()
    cleanup()

    await renderGame(undefined, true)
    expect(document.querySelector('.pace-badge')).toBeNull()
  })

  it('shows both expected pace and house rules in the in-game Join dialog', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    vi.spyOn(api, 'game').mockResolvedValue({
      ...baseView,
      pace: 'fast',
      houseRules: [{ id: 'r1', title: 'No Relics', description: 'No relics allowed.', catalogId: 'c1' }],
      mayJoin: true,
      availableColors: ['Red', 'Blue'],
    } as unknown as PlayerView)
    vi.spyOn(api, 'revisions').mockResolvedValue([])
    render(
      <GameView
        gameId="game-1"
        player={{ username: 'viewer' } as unknown as PlayerDto}
        onUnauthorized={vi.fn()}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
      />,
    )
    await waitFor(() => expect(screen.getByRole('button', { name: 'Join' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))

    const dialog = screen.getByRole('dialog', { name: 'Join Paced game' })
    expect(within(dialog).getByText('Expected pace:')).toBeTruthy()
    expect(within(dialog).getByText('Fast')).toBeTruthy()
    expect(within(dialog).getByText(/Multiple rounds per day/)).toBeTruthy()
    expect(within(dialog).getByText('No Relics')).toBeTruthy()
  })

  it('ignores an unknown pace value in both the header and in-game Join dialog', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    vi.spyOn(api, 'game').mockResolvedValue({
      ...baseView,
      pace: 'unknown',
      mayJoin: true,
      availableColors: ['Red', 'Blue'],
    } as unknown as PlayerView)
    vi.spyOn(api, 'revisions').mockResolvedValue([])
    render(
      <GameView
        gameId="game-1"
        player={{ username: 'viewer' } as unknown as PlayerDto}
        onUnauthorized={vi.fn()}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
      />,
    )
    await waitFor(() => expect(screen.getByRole('button', { name: 'Join' })).toBeTruthy())
    expect(document.querySelector('.pace-badge')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    const dialog = screen.getByRole('dialog', { name: 'Join Paced game' })
    expect(dialog.querySelector('.join-game-pace')).toBeNull()
  })
})

/**
 * New in this port — see the pyramid-reposition task brief. "Place in tech
 * pyramid" must appear only for Sir Isaac Newton, by exact name match, never
 * for any other Great Person.
 */
describe('HandItem: place a Great Person in the tech pyramid (#168 follow-up)', () => {
  const newton: Item = {
    ...base,
    id: 'gp-newton',
    sheetName: 'GREAT_PERSON',
    kind: 'greatperson',
    name: 'Sir Isaac Newton',
    type: 'Scientist',
  }

  const otherGreatPerson: Item = {
    ...base,
    id: 'gp-other',
    sheetName: 'GREAT_PERSON',
    kind: 'greatperson',
    name: 'Louis Pasteur',
    type: 'Scientist',
  }

  it('shows the control only for Sir Isaac Newton, by exact name match', () => {
    const { unmount } = render(
      <HandItem item={newton} gameId="g" busy={false} run={run} opponents={[]} />,
    )
    expect(screen.getByRole('button', { name: 'Place in tech pyramid' })).toBeTruthy()
    unmount()

    render(<HandItem item={otherGreatPerson} gameId="g" busy={false} run={run} opponents={[]} />)
    expect(screen.queryByRole('button', { name: 'Place in tech pyramid' })).toBeNull()
  })

  it('has no Use button for him, although the card can be used', () => {
    const playable = { itemId: 'gp-newton', name: 'Sir Isaac Newton', kind: 'greatPerson', status: 'ready', timings: ['RESEARCH'], discards: false }
    const view = { you: { playerId: 'me', items: [newton], playableCards: [playable] } } as unknown as PlayerView
    render(<HandItem item={newton} gameId="g" busy={false} run={run} opponents={[]} view={view} playable={playable as never} />)

    expect(screen.queryByRole('button', { name: /^Use/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Place in tech pyramid' })).toBeTruthy()
  })

  it('calls placeGreatPersonInPyramid with the item id and the chosen row', () => {
    const place = vi.spyOn(api, 'placeGreatPersonInPyramid').mockResolvedValue({} as PlayerView)
    render(<HandItem item={newton} gameId="game-1" busy={false} run={run} opponents={[]} />)

    fireEvent.change(screen.getByRole('combobox', { name: 'Pyramid row for Sir Isaac Newton' }), {
      target: { value: '3' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Place in tech pyramid' }))

    expect(place).toHaveBeenCalledWith('game-1', 'gp-newton', 3)
  })

  it('defaults the chosen row to 1', () => {
    const place = vi.spyOn(api, 'placeGreatPersonInPyramid').mockResolvedValue({} as PlayerView)
    render(<HandItem item={newton} gameId="game-1" busy={false} run={run} opponents={[]} />)

    fireEvent.click(screen.getByRole('button', { name: 'Place in tech pyramid' }))

    expect(place).toHaveBeenCalledWith('game-1', 'gp-newton', 1)
  })
})

describe('HandItem: playing the card from the hand', () => {
  const card: Item = { ...base, id: 'c-play', sheetName: 'CULTURE_1', kind: 'cultureI', name: 'Counterfeiters', type: null }
  const playable = {
    itemId: 'c-play',
    name: 'Counterfeiters',
    kind: 'culture',
    description: 'Start of Turn: Choose another player.',
    timings: ['SOT'],
    targets: { kind: 'none' },
    prompt: '',
    resources: [],
    passive: false,
    discards: true,
    coinSources: [],
    substituteResources: [],
    status: 'ready',
    reason: 'Can be played in start of turn, which you are in.',
  } as unknown as NonNullable<NonNullable<PlayerView['you']>['playableCards']>[number]
  const view = { rev: 3, you: { playerId: 'me', username: 'Alice', playableCards: [playable] }, opponents: [] } as unknown as PlayerView

  it('shows a Play button when the engine lists the card as playable, and no other', () => {
    const { unmount } = render(
      <HandItem item={card} gameId="g" busy={false} run={run} opponents={[]} view={view} playable={playable} />,
    )
    expect(screen.getByRole('button', { name: 'Play Counterfeiters' })).toBeTruthy()
    unmount()
    render(<HandItem item={card} gameId="g" busy={false} run={run} opponents={[]} />)
    expect(screen.queryByRole('button', { name: 'Play Counterfeiters' })).toBeNull()
    // Without the view there is no revision to send, so no button either
    cleanup()
    render(<HandItem item={card} gameId="g" busy={false} run={run} opponents={[]} playable={playable} />)
    expect(screen.queryByRole('button', { name: 'Play Counterfeiters' })).toBeNull()
  })

  it('offers no Reveal for a culture card that can be played, and keeps it for one that cannot', () => {
    const hidden: Item = { ...card, hidden: true }
    const { unmount } = render(
      <HandItem item={hidden} gameId="g" busy={false} run={run} opponents={[]} view={view} playable={playable} />,
    )
    expect(screen.getByRole('button', { name: 'Play Counterfeiters' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Reveal' })).toBeNull()
    // The other controls stay
    expect(screen.getByRole('button', { name: 'Discard' })).toBeTruthy()
    unmount()
    // No Play for the card (the engine does not list it): Reveal stays
    render(<HandItem item={hidden} gameId="g" busy={false} run={run} opponents={[]} />)
    expect(screen.getByRole('button', { name: 'Reveal' })).toBeTruthy()
  })

  it('keeps Reveal for a hidden card that is not a culture card, even with a Play button', () => {
    const resource: Item = { ...card, hidden: true, sheetName: 'GREAT_PERSON', kind: 'greatperson', name: 'Sun Tzu', type: 'General' }
    render(<HandItem item={resource} gameId="g" busy={false} run={run} opponents={[]} view={view} playable={playable} />)
    expect(screen.getByRole('button', { name: 'Reveal' })).toBeTruthy()
  })

  it('plays the card with the revision of the view', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    render(<HandItem item={card} gameId="g" busy={false} run={run} opponents={[]} view={view} playable={playable} />)
    fireEvent.click(screen.getByRole('button', { name: 'Play Counterfeiters' }))
    fireEvent.click(screen.getByRole('button', { name: /^Confirm/ }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith('g', 'playCard', expect.any(String), 3, { itemId: 'c-play', targets: [] })
  })
})

describe('a Great Person card whose tokens are blockaded (issue #241)', () => {
  const general: Item = {
    ...base,
    id: 'gp-general',
    sheetName: 'GREAT_PERSON',
    kind: 'greatperson',
    name: 'Sun Tzu',
    type: 'General',
  }

  it('shows a Blockaded tag and a struck-through card, and keeps the card usable', () => {
    const { container } = render(
      <HandItem item={general} gameId="g" busy={false} run={run} opponents={[]} blockaded />,
    )
    expect(screen.getByText('Blockaded')).toBeTruthy()
    expect(container.querySelector('li.card.card-blockaded')).not.toBeNull()
    // A marker, not a lock: discarding is still offered.
    expect(screen.getByRole('button', { name: 'Discard' }).hasAttribute('disabled')).toBe(false)
  })

  it('asks before a Great Person is discarded, and discards only after Yes', async () => {
    const discard = vi.spyOn(api, 'discardItem').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<HandItem item={general} gameId="g" busy={false} run={run} opponents={[]} />)

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      "Discard does not use Sun Tzu's effect. To use the card, press Play in Your actions. Discard it anyway (for example because it was killed)?",
    )
    await Promise.resolve()
    expect(discard).not.toHaveBeenCalled()

    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(discard).toHaveBeenCalledTimes(1))
  })

  it('discards any other card without asking', async () => {
    const discard = vi.spyOn(api, 'discardItem').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<HandItem item={{ ...general, kind: 'cultureI', sheetName: 'CULTURE_1', name: 'Drought' } as unknown as Item} gameId="g" busy={false} run={run} opponents={[]} />)

    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(confirm).not.toHaveBeenCalled()
    await waitFor(() => expect(discard).toHaveBeenCalledTimes(1))
  })

  it('shows nothing extra on a card that is not blockaded', () => {
    const { container } = render(
      <HandItem item={general} gameId="g" busy={false} run={run} opponents={[]} />,
    )
    expect(screen.queryByText('Blockaded')).toBeNull()
    expect(container.querySelector('.card-blockaded')).toBeNull()
  })

  it('marks only the cards whose type is in the viewer’s blockaded types', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    const scientist: Item = { ...general, id: 'gp-sci', name: 'Marie Curie', type: 'Scientist' }
    const view = {
      rev: 1,
      name: 'Blockade hand test',
      active: true,
      winner: null,
      activeTurn: null,
      you: { items: [general, scientist], blockadedGreatPersonTypes: ['General'] },
      opponents: [],
      board: {},
      boardAreas: [],
      blockadedPieceIds: [],
      numOfPlayers: 2,
      battle: null,
      battleSummary: [],
    } as unknown as PlayerView
    vi.spyOn(api, 'game').mockResolvedValue(view)
    vi.spyOn(api, 'revisions').mockResolvedValue([])

    render(
      <GameView
        gameId="game-1"
        player={{ username: 'viewer' } as unknown as PlayerDto}
        onUnauthorized={vi.fn()}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
      />,
    )

    await waitFor(() => expect(screen.getByText(/Sun Tzu/)).toBeTruthy())
    const hand = screen.getByRole('heading', { name: 'Your hand (2)' }).closest('section')
    expect(hand?.querySelectorAll('.card-blockaded')).toHaveLength(1)
    expect(hand?.querySelector('.card-blockaded')?.textContent).toContain('Sun Tzu')
    expect(hand?.querySelectorAll('.tag.blockaded')).toHaveLength(1)
  })
})

describe('the game page (issue #215)', () => {
  const chatSeat = (username: string, playernumber: number, overrides: Record<string, unknown> = {}) =>
    seat(username, { playernumber, ...overrides })

  /** Alice (the viewer) and Bob; `upUsername` is who the timeline says is up. */
  const chatView = (
    upUsername: string,
    overrides: Record<string, unknown> = {},
    youOverrides: Record<string, unknown> = {},
  ): PlayerView => {
    const you = chatSeat('Alice', 1, { color: 'Red', socialPolicies: [], ...youOverrides })
    const bob = chatSeat('Bob', 2, { color: 'Blue' })
    return {
      ...headerView(you, [bob], upUsername),
      activeTurn: {
        playerId: `id-${upUsername}`,
        username: upUsername,
        turnNumber: 4,
        phase: 'CM',
        startPlayer: 'Bob',
        waitingFor: [
          { username: 'Alice', phase: 'CM' },
          { username: 'Bob', phase: 'SOT' },
        ],
      },
      ...overrides,
    } as unknown as PlayerView
  }

  const renderGame = async (
    view: PlayerView,
    role: 'user' | 'admin' = 'user',
    signedIn = true,
    revisions: readonly GameRevisionSummary[] = [],
  ): Promise<void> => {
    localStorage.setItem('civ.autoRefresh', 'false')
    vi.spyOn(api, 'game').mockResolvedValue(view)
    vi.spyOn(api, 'revisions').mockResolvedValue([...revisions])
    render(
      <>
        <GameView
          gameId="game-1"
          player={signedIn ? ({ username: 'Alice', role } as unknown as PlayerDto) : null}
          onUnauthorized={vi.fn()}
          onDeleted={vi.fn()}
          onWithdrawn={vi.fn()}
          onEnded={vi.fn()}
        />
        <ToastRegion />
      </>,
    )
    await screen.findByRole('heading', { level: 1 })
  }

  const drawButton = (label: string): HTMLButtonElement =>
    screen.getByRole('button', { name: label }) as HTMLButtonElement

  describe('the page', () => {
    it('shows the timeline and names the player furthest behind with their phase', async () => {
      await renderGame(chatView('Bob'))

      // Alice is on City management, Bob is still on Start of turn: Bob holds the round up.
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
        "Turn 4 · Bob's turn — start of turn phase",
      )
      expect(screen.getByRole('heading', { name: 'Chat' })).toBeTruthy()
      // The log stays
      expect(screen.getByRole('heading', { name: 'Log' })).toBeTruthy()
      expect(screen.getByRole('list', { name: 'Turn progress' }).textContent).toContain('BobSOT')
    })

    it('has no Take the turn button, because there is no baton', async () => {
      await renderGame(chatView('Alice'))

      expect(screen.queryByText('Take the turn')).toBeNull()
    })

    it('ends the viewer’s phase from End turn in Your actions, then shows the next one', async () => {
      const markDone = vi.spyOn(api, 'markDone').mockResolvedValue({} as PlayerView)
      await renderGame(chatView('Alice'))
      const panel = screen.getByRole('group', { name: 'Your actions' })

      // The reload after the press reads the projection the server would send
      const later = chatView('Alice', {
        activeTurn: {
          playerId: 'id-Alice',
          username: 'Alice',
          turnNumber: 4,
          phase: 'MOVEMENT',
          startPlayer: 'Bob',
          waitingFor: [
            { username: 'Alice', phase: 'MOVEMENT' },
            { username: 'Bob', phase: 'SOT' },
          ],
        },
      })
      vi.spyOn(api, 'game').mockResolvedValue(later)
      fireEvent.click(within(panel).getByRole('button', { name: 'End turn: mark City management as done' }))

      await waitFor(() => expect(markDone).toHaveBeenCalledExactlyOnceWith('game-1', 'CM', 4))
      expect(
        await within(screen.getByRole('group', { name: 'Your actions' })).findByRole('button', {
          name: 'End turn: mark Movement as done',
        }),
      ).toBeTruthy()
    })

    it('shows a signed-out spectator the log but not the timeline, which needs a player', async () => {
      await renderGame({ ...chatView('Bob'), you: null } as unknown as PlayerView, 'user', false)

      expect(screen.queryByRole('heading', { name: 'Chat' })).toBeNull()
      expect(screen.getByRole('heading', { name: 'Log' })).toBeTruthy()
      expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Turn 4')
    })

    it('calls nobody done while the game waits for players', async () => {
      await renderGame({ ...chatView('Bob'), activeTurn: null } as unknown as PlayerView)

      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Waiting for players')
      expect(screen.queryByRole('list', { name: 'Turn progress' })).toBeNull()
    })

    it('says Live once in the replay bar, and offers the way back only from the past', () => {
      const actor = { id: 'p1', username: 'Alice' }
      const revisions = [0, 1].map((revision) =>
        ({ revision, publicDescription: 'moved', actor, createdAt: '2026-12-22T12:00:00.000Z', logIds: [] }) as unknown as GameRevisionSummary)
      const onLive = vi.fn()
      const bar = (selected: number | null) => (
        <GlobalReplayBar revisions={revisions} selectedRevision={selected} busy={false} onRevision={vi.fn()} onLive={onLive} />
      )
      const view = render(bar(null))
      expect(screen.getAllByText('Live')).toHaveLength(1)
      expect(screen.queryByRole('button', { name: 'Live' })).toBeNull()
      view.rerender(bar(0))
      expect(screen.getByText('Revision 0')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Live' }))
      expect(onLive).toHaveBeenCalledTimes(1)
    })

    describe('an ended game', () => {
      const ended = (winner: string | null): PlayerView =>
        ({ ...chatView('Bob'), active: false, winner }) as unknown as PlayerView

      it('names the winner in the title, and claims nobody is up or waiting', async () => {
        await renderGame(ended('Alice'))

        const title = screen.getByRole('heading', { level: 1 }).textContent
        expect(title).toBe('Alice won the game')
        expect(title).not.toContain('Nobody is up')
        expect(title).not.toContain("Bob's turn")
        // The winner is not repeated in a second tag
        expect(screen.queryByText('Alice won')).toBeNull()
        expect(screen.getByText('ended')).toBeTruthy()
        expect(screen.queryByRole('list', { name: 'Turn progress' })).toBeNull()
        expect(screen.queryByRole('group', { name: 'Phase summary' })).toBeNull()
      })

      it('says the game ended when nobody won, with no second tag saying the same', async () => {
        await renderGame(ended(null))

        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Game ended')
        expect(screen.queryByText('ended')).toBeNull()
        expect(screen.queryByRole('list', { name: 'Turn progress' })).toBeNull()
      })

      it('shows no civ or colour chips for whoever was up when it ended', async () => {
        await renderGame(ended('Alice'))
        expect(document.querySelector('.header-chips')).toBeNull()
      })

      it('still draws the title of a running game from the active turn', async () => {
        await renderGame({ ...chatView('Bob'), active: true } as unknown as PlayerView)
        expect(screen.getByRole('heading', { level: 1 }).textContent).toContain("Bob's turn")
      })
    })
  })

  describe('drawing a hut or a village', () => {
    const withTokens = (): PlayerView =>
      chatView('Alice', {
        drawTokens: [
          { pieceId: 'hut-c2', sheet: 'HUTS', label: 'C2' },
          { pieceId: 'hut-j6', sheet: 'HUTS', label: 'J6' },
          { pieceId: 'village-l7', sheet: 'VILLAGES', label: 'L7' },
        ],
      })

    it('asks which token the hut is from, listing the huts on the map by square and not the villages', async () => {
      const draw = vi.spyOn(api, 'draw').mockResolvedValue(withTokens())
      await renderGame(withTokens())

      fireEvent.click(drawButton('Huts'))
      const group = screen.getByRole('group', { name: 'Draw a hut from' })
      expect(within(group).getAllByRole('button').map((button) => button.textContent)).toEqual([
        'C2',
        'J6',
        'Random hut (not from a token)',
        'Cancel',
      ])
      expect(draw).not.toHaveBeenCalled()

      fireEvent.click(within(group).getByRole('button', { name: 'J6' }))
      await waitFor(() => expect(draw).toHaveBeenCalledExactlyOnceWith('game-1', 'HUTS', false, undefined, { fromPieceId: 'hut-j6' }))
      expect(screen.queryByRole('group', { name: 'Draw a hut from' })).toBeNull()
    })

    it('draws a random card, not from a token, and nothing after Cancel', async () => {
      const draw = vi.spyOn(api, 'draw').mockResolvedValue(withTokens())
      await renderGame(withTokens())

      fireEvent.click(drawButton('Villages'))
      expect(within(screen.getByRole('group', { name: 'Draw a village from' })).getAllByRole('button').map((button) => button.textContent)).toEqual([
        'L7',
        'Random village (not from a token)',
        'Cancel',
      ])
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByRole('group', { name: 'Draw a village from' })).toBeNull()
      expect(draw).not.toHaveBeenCalled()

      fireEvent.click(drawButton('Huts'))
      fireEvent.click(screen.getByRole('button', { name: 'Random hut (not from a token)' }))
      await waitFor(() => expect(draw).toHaveBeenCalledExactlyOnceWith('game-1', 'HUTS'))
    })

    it('lists a token moved away by the square it was read on, and draws from it', async () => {
      const draw = vi.spyOn(api, 'draw').mockResolvedValue(withTokens())
      const view = chatView('Alice', {
        drawTokens: [
          { pieceId: 'hut-j6', sheet: 'HUTS', label: 'J6' },
          { pieceId: 'hut-c2', sheet: 'HUTS', label: "C2 (in Alice's area)" },
        ],
      })
      await renderGame(view)

      fireEvent.click(drawButton('Huts'))
      const group = screen.getByRole('group', { name: 'Draw a hut from' })
      expect(within(group).getAllByRole('button').map((button) => button.textContent)).toEqual([
        'J6',
        "C2 (in Alice's area)",
        'Random hut (not from a token)',
        'Cancel',
      ])
      fireEvent.click(within(group).getByRole('button', { name: "C2 (in Alice's area)" }))
      await waitFor(() => expect(draw).toHaveBeenCalledExactlyOnceWith('game-1', 'HUTS', false, undefined, { fromPieceId: 'hut-c2' }))
    })

    it('draws at once when no token of that kind lies on the board', async () => {
      const draw = vi.spyOn(api, 'draw').mockResolvedValue(chatView('Alice', { drawTokens: [] }))
      await renderGame(chatView('Alice', { drawTokens: [] }))

      fireEvent.click(drawButton('Huts'))
      await waitFor(() => expect(draw).toHaveBeenCalledExactlyOnceWith('game-1', 'HUTS'))
      expect(screen.queryByRole('group', { name: 'Draw a hut from' })).toBeNull()
    })
  })

  describe('playing on while a cancellation asks about what was played after the cancelled action', () => {
    const asked = { cancellations: { laterUndo: { eventId: 'c1', by: 'Bob', card: 'Mark Twain', action: 'Alice played Supply Drop' }, responseCards: [], techCancels: [] } }

    it('warns that playing on counts as keeping it, and plays on after Yes', async () => {
      const draw = vi.spyOn(api, 'draw').mockResolvedValue(chatView('Alice'))
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
      await renderGame(chatView('Alice', asked))

      fireEvent.click(drawButton('Civ'))

      expect(confirm).toHaveBeenCalledExactlyOnceWith(LATER_UNDO_WARNING)
      await waitFor(() => expect(draw).toHaveBeenCalledExactlyOnceWith('game-1', 'CIV'))
    })

    it('sends nothing after No, and the question stays', async () => {
      const draw = vi.spyOn(api, 'draw').mockResolvedValue(chatView('Alice'))
      vi.spyOn(window, 'confirm').mockReturnValue(false)
      await renderGame(chatView('Alice', asked))

      fireEvent.click(drawButton('Civ'))

      expect(window.confirm).toHaveBeenCalledOnce()
      await Promise.resolve()
      expect(draw).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'Keep what was played' })).toBeTruthy()
    })

    it('does not warn when nothing is asked', async () => {
      const draw = vi.spyOn(api, 'draw').mockResolvedValue(chatView('Alice'))
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
      await renderGame(chatView('Alice'))

      fireEvent.click(drawButton('Civ'))

      await waitFor(() => expect(draw).toHaveBeenCalledExactlyOnceWith('game-1', 'CIV'))
      expect(confirm).not.toHaveBeenCalled()
    })
  })

  describe('drawing out of turn', () => {
    it('asks first, and sends the confirmation only after Yes', async () => {
      const draw = vi.spyOn(api, 'draw').mockResolvedValue(chatView('Bob'))
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
      await renderGame(chatView('Bob'))

      fireEvent.click(drawButton('Civ'))

      expect(confirm).toHaveBeenCalledExactlyOnceWith('It is not your turn. Bob is up. Draw anyway?')
      await waitFor(() => expect(draw).toHaveBeenCalledExactlyOnceWith('game-1', 'CIV', true))
    })

    it('sends nothing after No', async () => {
      const draw = vi.spyOn(api, 'draw').mockResolvedValue(chatView('Bob'))
      vi.spyOn(window, 'confirm').mockReturnValue(false)
      await renderGame(chatView('Bob'))

      fireEvent.click(drawButton('Civ'))

      expect(window.confirm).toHaveBeenCalledOnce()
      // Let a stray call settle before asserting there was none
      await Promise.resolve()
      expect(draw).not.toHaveBeenCalled()
    })

    it('covers wonders too, which the server draws through the same route', async () => {
      const draw = vi.spyOn(api, 'draw').mockResolvedValue(chatView('Bob'))
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      await renderGame(chatView('Bob'))

      fireEvent.click(drawButton('Ancient wonder'))

      await waitFor(() => expect(draw).toHaveBeenCalledExactlyOnceWith('game-1', 'ANCIENT_WONDERS', true))
    })

    describe('culture cards', () => {
      const cultureCards = (count: number) =>
        Array.from({ length: count }, (_, index) => ({
          id: `c${index}`,
          kind: 'cultureI',
          sheetName: 'CULTURE_1',
          name: `card ${index}`,
          hidden: true,
          ownerId: 'id-Alice',
        }))
      const aliceWith = (marker: number, cards: number, size = 5) =>
        chatView('Alice', {}, { cultureMarkerLevel: marker, items: cultureCards(cards), stats: { cultureHandSize: size } })

      it('asks "Are you sure?" for a deck that is not the level of the marker, and draws only after Yes', async () => {
        const draw = vi.spyOn(api, 'draw').mockResolvedValue(aliceWith(9, 0))
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
        await renderGame(aliceWith(9, 0))

        fireEvent.click(drawButton('Culture I'))

        expect(confirm).toHaveBeenCalledExactlyOnceWith(cultureLevelQuestion(1, 2))
        await waitFor(() => expect(draw).toHaveBeenCalledExactlyOnceWith('game-1', 'CULTURE_1'))
      })

      it('draws nothing after No to the level question', async () => {
        const draw = vi.spyOn(api, 'draw').mockResolvedValue(aliceWith(9, 0))
        vi.spyOn(window, 'confirm').mockReturnValue(false)
        await renderGame(aliceWith(9, 0))

        fireEvent.click(drawButton('Culture III'))

        expect(window.confirm).toHaveBeenCalledExactlyOnceWith(cultureLevelQuestion(3, 2))
        await Promise.resolve()
        expect(draw).not.toHaveBeenCalled()
      })

      it('does not ask for the level of the marker, for Start (level I) or for other decks', async () => {
        const draw = vi.spyOn(api, 'draw').mockResolvedValue(aliceWith(9, 0))
        const confirm = vi.spyOn(window, 'confirm')
        await renderGame(aliceWith(9, 0))
        fireEvent.click(drawButton('Culture II'))
        await waitFor(() => expect(draw).toHaveBeenCalledTimes(1))
        await waitFor(() => expect(drawButton('Infantry').disabled).toBe(false))
        fireEvent.click(drawButton('Infantry'))
        await waitFor(() => expect(draw).toHaveBeenCalledTimes(2))
        expect(confirm).not.toHaveBeenCalled()
        cleanup()
        await renderGame(aliceWith(0, 0))
        fireEvent.click(drawButton('Culture I'))
        expect(confirm).not.toHaveBeenCalled()
      })

      it('asks before a culture card when the hand is over its size, and sends the confirmation after Yes', async () => {
        const draw = vi.spyOn(api, 'draw').mockResolvedValue(aliceWith(9, 3, 2))
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
        await renderGame(aliceWith(9, 3, 2))

        fireEvent.click(drawButton('Culture II'))

        expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/over its size of 2/))
        await waitFor(() => expect(draw).toHaveBeenCalledExactlyOnceWith('game-1', 'CULTURE_2', false, true))
      })

      it('does not ask about the hand for other decks', async () => {
        const draw = vi.spyOn(api, 'draw').mockResolvedValue(aliceWith(9, 3, 2))
        const confirm = vi.spyOn(window, 'confirm')
        await renderGame(aliceWith(9, 3, 2))
        fireEvent.click(drawButton('Infantry'))
        await waitFor(() => expect(draw).toHaveBeenCalledExactlyOnceWith('game-1', 'INFANTRY'))
        expect(confirm).not.toHaveBeenCalled()
      })
    })

    it('does not ask, or send the flag, when the viewer is the one who is up', async () => {
      const draw = vi.spyOn(api, 'draw').mockResolvedValue(chatView('Alice'))
      const confirm = vi.spyOn(window, 'confirm')
      await renderGame(chatView('Alice'))

      fireEvent.click(drawButton('Civ'))

      await waitFor(() => expect(draw).toHaveBeenCalledExactlyOnceWith('game-1', 'CIV'))
      expect(confirm).not.toHaveBeenCalled()
    })

    it('shows the normal error when the server still says NOT_YOUR_TURN', async () => {
      vi.spyOn(api, 'draw').mockRejectedValue(new ApiError(409, 'NOT_YOUR_TURN', 'Player is not on turn'))
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      await renderGame(chatView('Bob'))

      fireEvent.click(drawButton('Civ'))

      expect(await screen.findByText('Player is not on turn')).toBeTruthy()
      // A red toast, and no green one to contradict it
      expect(screen.getByRole('alert').textContent).toContain('Player is not on turn')
      expect(screen.getByRole('status').textContent).toBe('')
    })

    it('confirms a draw with a green toast carrying the player\'s own log text', async () => {
      const baseline = { revision: 1, actor: { username: 'Alice' }, publicDescription: 'Alice drew a Civ card' }
      const view = chatView('Alice')
      vi.spyOn(api, 'draw').mockResolvedValue(view)
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      await renderGame(view, 'user', true, [baseline as unknown as GameRevisionSummary])
      const confirmation = vi.spyOn(api, 'confirmation').mockResolvedValue({ lines: ['Alice drew Americans'] })

      fireEvent.click(drawButton('Civ'))

      expect((await screen.findByText('You drew Americans')).closest('[role="status"]')).not.toBeNull()
      expect(confirmation).toHaveBeenCalledWith('game-1', 1)
    })

    it('still says Done when the confirmation cannot be fetched', async () => {
      const baseline = { revision: 1, actor: { username: 'Alice' }, publicDescription: '' }
      const view = chatView('Alice')
      vi.spyOn(api, 'draw').mockResolvedValue(view)
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      await renderGame(view, 'user', true, [baseline as unknown as GameRevisionSummary])
      vi.spyOn(api, 'confirmation').mockRejectedValue(new Error('offline'))

      fireEvent.click(drawButton('Civ'))

      expect((await screen.findByText('Done')).closest('[role="status"]')).not.toBeNull()
    })

    it('leaves Draw disabled for a spectator and does not promise a question', async () => {
      await renderGame({ ...chatView('Bob'), you: null } as unknown as PlayerView, 'user', false)
      expect(drawButton('Civ').disabled).toBe(true)
      expect(screen.queryByText(/You will be asked/)).toBeNull()
      expect(screen.getByText('Only players can draw.')).toBeTruthy()
    })

    it('tells a player out of turn that they will be asked', async () => {
      await renderGame(chatView('Bob'))
      expect(screen.getByText('It is not your turn. You will be asked before you draw.')).toBeTruthy()
    })
  })
})

describe('the ended-battle banner', () => {
  const endedView = (youId: string | null, battleUndo: unknown = { endedBy: 'me' }): PlayerView =>
    ({
      rev: 7,
      you: youId === null ? null : { playerId: youId, battlehand: [], barbarians: [], items: [] },
      opponents: [{ playerId: 'other', username: 'Karandras1' }],
      battle: null,
      battleUndo,
      battleSummary: [],
    }) as unknown as PlayerView

  const renderPanel = (view: PlayerView, busy = false) => {
    const result = render(<BattlePanel gameId="game-1" busy={busy} run={run} view={view} />)
    fireEvent.click(result.getByText('Battle'))
    return result
  }

  it('shows after End battle, with an Undo button for the player who ended it', () => {
    const undo = vi.spyOn(api, 'undoEndBattle').mockResolvedValue(endedView('me', null))
    const { container, getByText } = renderPanel(endedView('me'))

    const banner = container.querySelector('.battle-ended-banner')
    expect(banner?.textContent).toContain('Battle ended')
    fireEvent.click(getByText('Undo'))
    // The current revision goes with it, like every other arena action
    expect(undo).toHaveBeenCalledWith('game-1', 7)
  })

  it('shows to everyone else too, but without an Undo button', () => {
    const { container, queryByText } = renderPanel(endedView('other', { endedBy: 'me' }))
    expect(container.querySelector('.battle-ended-banner')?.textContent).toContain('Battle ended')
    expect(queryByText('Undo')).toBeNull()
  })

  it('names the player who ended it for the others, and offers a spectator no Undo', () => {
    const { container, queryByText } = renderPanel(endedView(null, { endedBy: 'other' }))
    expect(container.querySelector('.battle-ended-banner')?.textContent).toContain('by Karandras1')
    expect(queryByText('Undo')).toBeNull()
  })

  it('is absent when there is nothing to undo', () => {
    const { container } = renderPanel(endedView('me', null))
    expect(container.querySelector('.battle-ended-banner')).toBeNull()
  })

  it('is absent while a battle is running', () => {
    const running = {
      ...endedView('me'),
      battle: {
        attacker: { playerId: 'me', kind: 'player' },
        defender: { playerId: 'other', kind: 'player' },
        turn: 'attacker', arena: [], departedUnits: [],
      },
    } as unknown as PlayerView
    const { container } = renderPanel(running)
    expect(container.querySelector('.battle-ended-banner')).toBeNull()
  })

  it('does not offer Undo while another action is running', () => {
    const { getByText } = renderPanel(endedView('me'), true)
    expect((getByText('Undo') as HTMLButtonElement).disabled).toBe(true)
  })

  describe('the final arena', () => {
    const finalUnit = (side: 'attacker' | 'defender', health: number, killed: boolean) => ({
      id: `${side}-0`, side, position: 0, attack: 2, health, placedBy: side === 'attacker' ? 'me' : 'other',
      rotation: 0, killed, arrival: null,
      unit: {
        kind: 'infantry', sheetName: 'INFANTRY', id: `${side}-0`, itemNumber: 0, description: null,
        used: false, hidden: false, ownerId: null, attack: 2, health: 3, level: 0, killed: false, inBattle: false,
      },
    })
    const withLastBattle = (youId: string | null): PlayerView => ({
      ...endedView(youId, { endedBy: 'me' }),
      lastBattle: {
        endedBy: 'me',
        winner: 'defender',
        summary: [
          { side: 'attacker', kind: 'player', playerId: 'me', label: 'Shervin', unitCount: 0, totalHealth: 0, totalAttack: 0, combatBonus: 0 },
          { side: 'defender', kind: 'player', playerId: 'other', label: 'Karandras1', unitCount: 1, totalHealth: 2, totalAttack: 2, combatBonus: 1 },
        ],
        arena: [finalUnit('attacker', 0, true), finalUnit('defender', 2, false)],
      },
    }) as unknown as PlayerView

    it('shows the other player how the battle ended, with nothing to change', () => {
      const { container, queryByText } = renderPanel(withLastBattle('other'))
      expect(container.querySelector('.battle-ended-banner')?.textContent).toContain('Karandras1 won with 3 HP vs 0 HP')
      const arena = container.querySelector('.ended-battle-arena')
      expect(arena).not.toBeNull()
      expect(arena!.textContent).toContain('Karandras1 (won)')
      // The scrubbed log number is not shown as "#0".
      expect(arena!.textContent).not.toContain('#0')
      expect(arena!.querySelectorAll('.arena-slot')).not.toHaveLength(0)
      expect(arena!.querySelectorAll('input:not([disabled])')).toHaveLength(0)
      expect(arena!.querySelectorAll('button:not([disabled])')).toHaveLength(0)
      expect(arena!.querySelector('[draggable="true"]')).toBeNull()
      expect(queryByText('Undo')).toBeNull()
    })

    it('can be hidden and shown again', () => {
      const { container, getByText } = renderPanel(withLastBattle(null))
      fireEvent.click(getByText('Hide final arena'))
      expect(container.querySelector('.ended-battle-arena')).toBeNull()
      fireEvent.click(getByText('Show final arena'))
      expect(container.querySelector('.ended-battle-arena')).not.toBeNull()
    })

    it('is absent when the view has no last battle', () => {
      const { container, queryByText } = renderPanel(endedView('me'))
      expect(container.querySelector('.ended-battle-arena')).toBeNull()
      expect(queryByText('Hide final arena')).toBeNull()
    })
  })

  it('disables active-battle actions in a read-only view', () => {
    const battleView = {
      ...endedView('me', null),
      battle: {
        attacker: { playerId: 'me', kind: 'player' },
        defender: { playerId: 'other', kind: 'player' },
        turn: 'attacker',
        arena: [],
        departedUnits: [],
      },
    } as unknown as PlayerView
    const { getByText } = render(
      <BattlePanel gameId="game-1" busy={false} run={run} view={battleView} readOnly />,
    )
    fireEvent.click(getByText('Battle'))

    expect((getByText('End turn') as HTMLButtonElement).disabled).toBe(true)
    expect((getByText('End battle') as HTMLButtonElement).disabled).toBe(true)
  })

  it('does not make a movable arena card draggable in a read-only view', () => {
    const unit = {
      id: 'arena-1',
      side: 'attacker',
      position: 0,
      unit: {
        kind: 'artillery',
        sheetName: 'ARTILLERY',
        id: 'unit-1',
        itemNumber: 43,
        description: null,
        used: false,
        hidden: false,
        ownerId: 'me',
        attack: 1,
        health: 3,
        level: 0,
        killed: false,
        inBattle: true,
      },
      attack: 1,
      health: 3,
      placedBy: 'me',
      rotation: 0,
      killed: false,
      arrival: null,
    } as const
    const { container } = render(
      <ArenaUnitCard
        unit={unit}
        gameId="game-1"
        busy={false}
        readOnly
        rev={0}
        run={run}
        canManage={false}
        canMove
        onDragStart={() => undefined}
        onDragEnd={() => undefined}
      />,
    )

    expect(container.querySelector('[draggable="true"]')).toBeNull()
  })
})

describe('the Build flow in the game page', () => {
  const library = {
    assetId: 'buildings/library',
    item: { kind: 'building', assetId: 'buildings/library' },
    placement: 'square',
    label: 'Library',
    cost: 6,
    tradeToPay: 0,
    payOptions: [{ id: 'none', cards: [], boosts: [], hammers: 0, tradeToPay: 0 }],
    squares: [
      { column: 3, row: 4, label: 'D5' },
      { column: 4, row: 4, label: 'E5' },
    ],
  }
  const city = {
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
  }
  const buildOptions = [
    {
      cityPieceId: 'city-1',
      label: 'Capital D5',
      status: 'ready',
      reason: 'Ready to build.',
      production: 4,
      productionSource: 'estimate',
      caravan: false,
      hammerSources: { cards: [], boosts: [], wheat: 0 },
      choices: [library],
      unavailable: [],
    },
  ]
  const viewWith = (overrides: Record<string, unknown> = {}): PlayerView =>
    orderView({
      you: { playerId: 'p1', username: 'viewer', items: [], pendingRewards: [], cities: [city], buildOptions },
      ...overrides,
    })

  beforeEach(() => localStorage.setItem('civ.panel.actions', 'true'))
  afterEach(() => localStorage.removeItem('civ.panel.actions'))

  it('puts the board in pick mode after a choice and takes it out on Cancel', async () => {
    await renderOrderInCityManagement(viewWith())
    expect(screen.getByTestId('board').getAttribute('data-pick-count')).toBe('off')
    fireEvent.click(screen.getByRole('button', { name: 'Build in Capital D5' }))
    fireEvent.click(screen.getByRole('button', { name: 'Choose Library' }))
    expect(screen.getByTestId('board').getAttribute('data-pick-count')).toBe('2')
    expect(screen.getByRole('group', { name: 'Build' }).textContent).toContain('Build Library in Capital D5')

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByTestId('board').getAttribute('data-pick-count')).toBe('off')
    expect(screen.queryByRole('group', { name: 'Build' })).toBeNull()
  })

  it('shows the confirm bar for a unit and leaves the board out of pick mode', async () => {
    const infantry = {
      assetId: 'units/infantry',
      item: { kind: 'unit', unitType: 'infantry' },
      placement: 'none',
      label: 'Infantry unit',
      cost: 4,
      tradeToPay: 0,
      payOptions: [{ id: 'none', cards: [], boosts: [], hammers: 0, tradeToPay: 0 }],
      squares: [],
    }
    const withUnit = [{ ...buildOptions[0], choices: [library, infantry] }]
    await renderOrderInCityManagement(
      viewWith({ you: { playerId: 'p1', username: 'viewer', items: [], pendingRewards: [], cities: [city], buildOptions: withUnit } }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Build in Capital D5' }))
    fireEvent.click(screen.getByRole('button', { name: 'Units' })); fireEvent.click(screen.getByRole('button', { name: 'Choose Infantry unit' }))
    expect(screen.getByRole('group', { name: 'Build' }).textContent).toContain('Build an infantry unit in Capital D5')
    expect((within(screen.getByRole('group', { name: 'Build' })).getByRole('button', { name: 'Confirm' }) as HTMLButtonElement).disabled).toBe(false)
    // Nothing to pick: the board gets no squares
    expect(screen.getByTestId('board').getAttribute('data-pick-count')).toBe('0')
  })

  it('has no Build button once the game is locked, and none for a spectator', async () => {
    const locked = await renderOrderInCityManagement(viewWith({ active: false }))
    // The city card and its figure stay in Your actions; only the controls go.
    expect(screen.getByRole('heading', { name: 'Capital D5' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Build in/ })).toBeNull()
    locked.unmount()

    // A spectator's view has no `you`, so there are no cards of their own and no options.
    await renderOrderInCityManagement(orderView(), null)
    expect(screen.queryByRole('button', { name: /^Build in/ })).toBeNull()
  })
})

describe('the city actions in the game page', () => {
  const city = {
    pieceId: 'city-1',
    label: 'Capital B3',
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
  }
  const cityActions = [
    {
      cityPieceId: 'city-1',
      label: 'Capital B3',
      startBuildingProgram: { status: 'ready', reason: 'Ready to start a Building Program.', hasMarker: false },
      devoteToTheArts: { status: 'ready', reason: 'Ready.', culture: 1, parts: [], notes: [], scouts: [] },
      harvest: { status: 'unavailable', reason: 'Nothing to harvest.', choices: [], notes: [] },
    },
  ]
  const upgradeOptions = [
    {
      basicAssetId: 'buildings/granary',
      upgradedAssetId: 'buildings/aqueduct',
      basicLabel: 'Granary',
      upgradedLabel: 'Aqueduct',
      label: 'Granary to Aqueduct',
      count: 1,
      squares: [{ column: 0, row: 0, label: 'A1' }],
    },
  ]
  const viewWith = (overrides: Record<string, unknown> = {}): PlayerView =>
    orderView({
      you: {
        playerId: 'p1',
        username: 'viewer',
        items: [],
        pendingRewards: [],
        cities: [city],
        cityActions,
        upgradeOptions,
      },
      ...overrides,
    })

  beforeEach(() => localStorage.setItem('civ.panel.actions', 'true'))
  afterEach(() => localStorage.removeItem('civ.panel.actions'))

  it('shows the Start button and the Upgrades block to a player in a live game', async () => {
    await renderOrderInCityManagement(viewWith())
    expect(screen.getByRole('button', { name: 'Start Building Program in Capital B3' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Upgrade Granary to Aqueduct (1)' })).toBeTruthy()
  })

  it('shows neither once the game is locked, and neither to a spectator', async () => {
    const locked = await renderOrderInCityManagement(viewWith({ active: false }))
    expect(screen.getByRole('heading', { name: 'Capital B3' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Start Building Program/ })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Upgrades' })).toBeNull()
    locked.unmount()

    await renderOrderInCityManagement(orderView(), null)
    expect(screen.queryByRole('button', { name: /Start Building Program/ })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Upgrades' })).toBeNull()
  })
})

describe('viewer change on sign-out', () => {
  it('clears toasts and drops a stale signed-in response instead of leaking the player hand', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    let resolveSignedInView!: (value: PlayerView) => void
    const pendingSignedInView = new Promise<PlayerView>((resolve) => {
      resolveSignedInView = resolve
    })
    const spectatorView = orderView({ you: null })
    const gameSpy = vi.spyOn(api, 'game')
      .mockReturnValueOnce(pendingSignedInView)
      .mockResolvedValue(spectatorView)
    vi.spyOn(api, 'revisions').mockResolvedValue([])

    const signedIn: PlayerDto = { id: 'p1', username: 'viewer', email: null, role: 'user', disabled: false }
    const callbacks = {
      onUnauthorized: vi.fn(),
      onDeleted: vi.fn(),
      onWithdrawn: vi.fn(),
      onEnded: vi.fn(),
    }

    const rendered = render(
      <>
        <GameView gameId="game-1" player={signedIn} {...callbacks} />
        <ToastRegion />
      </>,
    )

    act(() => {
      showToast('ok', 'Signed-in action done')
    })
    expect(screen.getByText('Signed-in action done')).toBeTruthy()

    rendered.rerender(
      <>
        <GameView gameId="game-1" player={null} {...callbacks} />
        <ToastRegion />
      </>,
    )

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Draw' })).toBeTruthy())
    expect(screen.queryByText('Signed-in action done')).toBeNull()

    // Now the earlier signed-in response resolves late; its private `you` hand must not appear.
    await act(async () => {
      resolveSignedInView(
        orderView({
          rev: 99,
          you: {
            playerId: 'p1',
            username: 'viewer',
            items: [{
              id: 'secret-1',
              kind: 'cultureI',
              sheetName: 'CULTURE_1',
              name: 'Secret Culture Card',
              type: null,
              description: null,
              itemNumber: 1,
              used: false,
              hidden: true,
              ownerId: 'p1',
            }],
            pendingRewards: [],
          },
        }),
      )
      await Promise.resolve()
    })

    expect(gameSpy.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(screen.queryByText('Secret Culture Card')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Your hand (0)' })).toBeTruthy()
  })

  it('drops a stale in-flight revision replay response after sign-out', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    const signedIn: PlayerDto = { id: 'p1', username: 'viewer', email: null, role: 'user', disabled: false }
    const signedInLiveView = orderView({
      rev: 2,
      you: { playerId: 'p1', username: 'viewer', items: [], pendingRewards: [] },
    })
    const spectatorView = orderView({ rev: 2, you: null })
    const revisions = [
      { revision: 1, actor: { username: 'viewer' }, publicDescription: 'Turn 1' },
      { revision: 2, actor: { username: 'viewer' }, publicDescription: 'Turn 2' },
    ] as unknown as GameRevisionSummary[]
    vi.spyOn(api, 'game')
      .mockResolvedValueOnce(signedInLiveView)
      .mockResolvedValueOnce(signedInLiveView)
      .mockResolvedValue(spectatorView)
    vi.spyOn(api, 'revisions').mockResolvedValue(revisions)

    let resolveRevision!: (value: GameRevisionView) => void
    vi.spyOn(api, 'revision').mockReturnValue(
      new Promise((resolve) => {
        resolveRevision = resolve
      }),
    )

    const callbacks = {
      onUnauthorized: vi.fn(),
      onDeleted: vi.fn(),
      onWithdrawn: vi.fn(),
      onEnded: vi.fn(),
    }
    const rendered = render(
      <>
        <GameView gameId="game-1" player={signedIn} {...callbacks} />
        <ToastRegion />
      </>,
    )

    fireEvent.click(await screen.findByRole('button', { name: '◀ Back' }))
    expect(api.revision).toHaveBeenCalledWith('game-1', 1)

    rendered.rerender(
      <>
        <GameView gameId="game-1" player={null} {...callbacks} />
        <ToastRegion />
      </>,
    )

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Draw' })).toBeTruthy())

    await act(async () => {
      resolveRevision({
        revision: 1,
        view: orderView({
          rev: 1,
          you: {
            playerId: 'p1',
            username: 'viewer',
            items: [{
              id: 'secret-rev',
              kind: 'cultureI',
              sheetName: 'CULTURE_1',
              name: 'Secret Revision Card',
              type: null,
              description: null,
              itemNumber: 1,
              used: false,
              hidden: true,
              ownerId: 'p1',
            }],
            pendingRewards: [],
          },
        }),
        publicLog: [],
        privateLog: [],
      } as unknown as GameRevisionView)
      await Promise.resolve()
    })

    expect(screen.queryByText('Secret Revision Card')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Your hand (0)' })).toBeTruthy()
  })

  it('drops a stale in-flight action confirmation toast after sign-out', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    const signedIn: PlayerDto = { id: 'p1', username: 'viewer', email: null, role: 'user', disabled: false }
    const signedInLiveView = orderView({
      rev: 1,
      activeTurn: { playerId: 'p1', username: 'viewer', turnNumber: 1, phase: 'SOT', startPlayer: 'viewer', waitingFor: [] },
      you: { playerId: 'p1', username: 'viewer', items: [], pendingRewards: [] },
    })
    const spectatorView = orderView({ rev: 2, you: null })
    vi.spyOn(api, 'game')
      .mockResolvedValueOnce(signedInLiveView)
      .mockResolvedValueOnce(signedInLiveView)
      .mockResolvedValue(spectatorView)
    vi.spyOn(api, 'revisions').mockResolvedValue([])

    let resolveDraw!: (value: PlayerView) => void
    vi.spyOn(api, 'draw').mockReturnValue(
      new Promise((resolve) => {
        resolveDraw = resolve
      }),
    )
    const confirmationSpy = vi.spyOn(api, 'confirmation').mockResolvedValue({ lines: ['viewer drew Americans'] })

    const callbacks = {
      onUnauthorized: vi.fn(),
      onDeleted: vi.fn(),
      onWithdrawn: vi.fn(),
      onEnded: vi.fn(),
    }
    const rendered = render(
      <>
        <GameView gameId="game-1" player={signedIn} {...callbacks} />
        <ToastRegion />
      </>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Civ' }))
    expect(api.draw).toHaveBeenCalled()

    rendered.rerender(
      <>
        <GameView gameId="game-1" player={null} {...callbacks} />
        <ToastRegion />
      </>,
    )

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Draw' })).toBeTruthy())

    await act(async () => {
      resolveDraw(signedInLiveView)
      await Promise.resolve()
    })

    expect(confirmationSpy).not.toHaveBeenCalled()
    expect(screen.queryByText(/drew Americans/)).toBeNull()
    expect(screen.queryByText('Done')).toBeNull()
  })
})

describe('canJoinLiveGame', () => {
  const openView = (overrides: Partial<PlayerView> = {}): PlayerView => ({
    active: true,
    you: null,
    opponents: [{ playerId: 'p1', username: 'alice' }],
    numOfPlayers: 4,
    private: false,
    mayJoin: true,
    availableColors: ['Green', 'Yellow'],
    ...overrides,
  }) as unknown as PlayerView

  it('returns true only for an active open game the viewer is allowed to join', () => {
    expect(canJoinLiveGame(null)).toBe(false)
    expect(canJoinLiveGame(openView())).toBe(true)
    expect(canJoinLiveGame(openView({ active: false }))).toBe(false)
    expect(canJoinLiveGame(openView({ you: you() }))).toBe(false)
    expect(canJoinLiveGame(openView({
      opponents: [{ playerId: 'p1' }, { playerId: 'p2' }] as unknown as PlayerView['opponents'],
      numOfPlayers: 2,
    }))).toBe(false)
    expect(canJoinLiveGame(openView({ private: true, mayJoin: false }))).toBe(false)
    expect(canJoinLiveGame(openView({ private: true, mayJoin: true }))).toBe(true)
    expect(canJoinLiveGame(openView({ availableColors: [] }))).toBe(false)
  })
})

describe('GameView in-game join button (issue #430)', () => {
  const signedIn: PlayerDto = { id: 'p2', username: 'bob', email: null, role: 'user', disabled: false }
  const admin: PlayerDto = { id: 'admin-1', username: 'admin1', email: null, role: 'admin', disabled: false }

  const openSpectatorView = (overrides: Record<string, unknown> = {}): PlayerView =>
    orderView({
      rev: 1,
      name: 'Open table',
      numOfPlayers: 3,
      opponents: [{ playerId: 'p1', username: 'alice', color: 'Red', playernumber: 0, civilization: null }],
      private: false,
      mayJoin: true,
      availableColors: ['Green', 'Yellow', 'Purple', 'Blue'],
      ...overrides,
    })

  it('places the green Join button right after Auto-refresh and joins in place with chosen color', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    let currentView = openSpectatorView()
    const joinedView = orderView({
      rev: 2,
      name: 'Open table',
      numOfPlayers: 3,
      you: { playerId: 'p2', username: 'bob', color: 'Blue', items: [], pendingRewards: [] },
      opponents: [{ playerId: 'p1', username: 'alice', color: 'Red', playernumber: 0, civilization: null }],
      private: false,
      mayJoin: true,
      availableColors: ['Green', 'Yellow', 'Purple'],
    })
    vi.spyOn(api, 'game').mockImplementation(async () => currentView)
    vi.spyOn(api, 'revisions').mockResolvedValue([])
    const joinSpy = vi.spyOn(api, 'join').mockImplementation(async () => {
      currentView = joinedView
      return joinedView
    })
    vi.spyOn(api, 'confirmation').mockResolvedValue({ lines: ['bob joined the game and is playing color Blue'] })

    render(
      <>
        <GameView
          gameId="game-1"
          player={signedIn}
          onUnauthorized={vi.fn()}
          onDeleted={vi.fn()}
          onWithdrawn={vi.fn()}
          onEnded={vi.fn()}
        />
        <ToastRegion />
      </>,
    )

    const joinButton = await screen.findByRole('button', { name: 'Join' })
    expect(joinButton.className).toBe('small good')

    // Positioned immediately after the Auto-refresh switcher in the header row.
    const headerRow = joinButton.closest('.row') as HTMLElement
    const buttons = within(headerRow).getAllByRole('button')
    const refreshIndex = buttons.findIndex((button) => button.textContent?.includes('Auto-refresh') ?? false)
    expect(buttons[refreshIndex + 1]).toBe(joinButton)

    fireEvent.click(joinButton)
    const dialog = screen.getByRole('dialog', { name: 'Join Open table' })
    fireEvent.click(within(dialog).getByLabelText(/Blue/))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Join game' }))

    await waitFor(() => expect(joinSpy).toHaveBeenCalledWith('game-1', 'Blue'))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Join' })).toBeNull())
    expect(screen.queryByText('Watching (not a player)')).toBeNull()
  })

  it('shows Join for an invited viewer on a private game and hides it for an uninvited viewer', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    vi.spyOn(api, 'revisions').mockResolvedValue([])
    const invited = openSpectatorView({ private: true, mayJoin: true })
    const uninvited = openSpectatorView({ private: true, mayJoin: false })
    const gameSpy = vi.spyOn(api, 'game').mockImplementation(async (id) =>
      id === 'game-1' ? invited : uninvited,
    )

    const first = render(
      <GameView
        gameId="game-1"
        player={signedIn}
        onUnauthorized={vi.fn()}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
      />,
    )
    expect(await screen.findByRole('button', { name: 'Join' })).toBeTruthy()
    first.unmount()

    render(
      <GameView
        gameId="game-2"
        player={signedIn}
        onUnauthorized={vi.fn()}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
      />,
    )
    await screen.findByText('Watching (not a player)')
    expect(gameSpy).toHaveBeenCalledWith('game-2', false)
    expect(screen.queryByRole('button', { name: 'Join' })).toBeNull()
  })

  it('places Join between Auto-refresh and End game for an admin spectator', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    vi.spyOn(api, 'game').mockResolvedValue(openSpectatorView())
    vi.spyOn(api, 'revisions').mockResolvedValue([])

    render(
      <GameView
        gameId="game-1"
        player={admin}
        onUnauthorized={vi.fn()}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
        onGameActions={vi.fn()}
      />,
    )

    const joinButton = await screen.findByRole('button', { name: 'Join' })
    const endButton = screen.getByRole('button', { name: 'End game' })
    const headerRow = joinButton.closest('.row') as HTMLElement
    const buttons = within(headerRow).getAllByRole('button')
    const refreshIndex = buttons.findIndex((button) => button.textContent?.includes('Auto-refresh') ?? false)
    expect(buttons[refreshIndex + 1]).toBe(joinButton)
    expect(buttons[refreshIndex + 2]).toBe(endButton)
  })

  it('judges joinability from the live view and disables Join while replaying', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    const revisions = [
      { revision: 1, actor: { username: 'alice' }, publicDescription: 'Game created' },
      { revision: 2, actor: { username: 'bob' }, publicDescription: 'bob joined' },
    ] as unknown as GameRevisionSummary[]
    vi.spyOn(api, 'revisions').mockResolvedValue(revisions)

    const livePlayerView = openSpectatorView({
      rev: 2,
      you: { playerId: 'p2', username: 'bob', items: [], pendingRewards: [] },
    })
    const liveSpectatorView = openSpectatorView({ rev: 2, you: null })
    vi.spyOn(api, 'game').mockImplementation(async (id) =>
      id === 'game-1' ? livePlayerView : liveSpectatorView,
    )
    vi.spyOn(api, 'revision').mockResolvedValue({
      revision: 1,
      view: openSpectatorView({ rev: 1, you: null }),
      publicLog: [],
      privateLog: [],
    } as unknown as GameRevisionView)

    // Case 1: Live viewer is already a player, but revision 1 snapshot has you: null.
    const first = render(
      <GameView
        gameId="game-1"
        player={signedIn}
        onUnauthorized={vi.fn()}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: '◀ Back' }))
    await waitFor(() => expect(screen.getByText('Watching (not a player)')).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Join' })).toBeNull()
    first.unmount()

    // Case 2: Live viewer is not a player in an open game, and scrubs back to revision 1.
    render(
      <GameView
        gameId="game-2"
        player={signedIn}
        onUnauthorized={vi.fn()}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
      />,
    )
    const joinButton = await screen.findByRole('button', { name: 'Join' })
    expect((joinButton as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '◀ Back' }))
    await waitFor(() => expect((screen.getByRole('button', { name: 'Join' }) as HTMLButtonElement).disabled).toBe(true))
  })

  it('offers Sign in to join in the same slot for signed-out visitors on open public games only', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    vi.spyOn(api, 'revisions').mockResolvedValue([])
    const onSignIn = vi.fn()
    const publicGame = openSpectatorView({ private: false, mayJoin: true })
    const privateGame = openSpectatorView({ private: true, mayJoin: false })
    vi.spyOn(api, 'game').mockImplementation(async (id) =>
      id === 'game-1' ? publicGame : privateGame,
    )

    const first = render(
      <GameView
        gameId="game-1"
        player={null}
        onUnauthorized={vi.fn()}
        onSignIn={onSignIn}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
      />,
    )
    const signInButton = await screen.findByRole('button', { name: 'Sign in to join' })
    expect(signInButton.className).toBe('small good')
    fireEvent.click(signInButton)
    expect(onSignIn).toHaveBeenCalledTimes(1)
    first.unmount()

    render(
      <GameView
        gameId="game-2"
        player={null}
        onUnauthorized={vi.fn()}
        onSignIn={onSignIn}
        onDeleted={vi.fn()}
        onWithdrawn={vi.fn()}
        onEnded={vi.fn()}
      />,
    )
    await screen.findByText('Watching (not a player)')
    expect(screen.queryByRole('button', { name: 'Sign in to join' })).toBeNull()
  })

  it('reloads the game view and shows the error toast when join fails with 400', async () => {
    localStorage.setItem('civ.autoRefresh', 'false')
    let currentView = openSpectatorView({ rev: 1 })
    const fullView = openSpectatorView({
      rev: 2,
      numOfPlayers: 2,
      opponents: [
        { playerId: 'p1', username: 'alice', color: 'Red', playernumber: 1, civilization: null },
        { playerId: 'p3', username: 'carol', color: 'Green', playernumber: 2, civilization: null },
      ],
    })
    vi.spyOn(api, 'game').mockImplementation(async () => currentView)
    vi.spyOn(api, 'revisions').mockResolvedValue([])
    vi.spyOn(api, 'join').mockImplementation(async () => {
      currentView = fullView
      throw new ApiError(400, 'GAME_IS_FULL', 'Game is already full')
    })

    render(
      <>
        <GameView
          gameId="game-1"
          player={signedIn}
          onUnauthorized={vi.fn()}
          onDeleted={vi.fn()}
          onWithdrawn={vi.fn()}
          onEnded={vi.fn()}
        />
        <ToastRegion />
      </>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Join' }))
    fireEvent.click(screen.getByRole('button', { name: 'Join game' }))

    await waitFor(() => expect(screen.getByText('Game is already full')).toBeTruthy())
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Join' })).toBeNull())
  })
})

describe('gameMenuGate for a live game (issue #473)', () => {
  const started = { live: true, started: true, active: true }
  const you = (gameCreator: boolean) => ({ gameCreator }) as never

  it('once it has started, ends by a vote or by leaving, which is a loss: nobody deletes or ends it alone', () => {
    for (const creator of [true, false]) {
      expect(gameMenuGate({ ...started, you: you(creator) }, false, false)).toMatchObject({
        canWithdraw: true, leaves: true, canDelete: false, canEnd: true, endByVote: true,
      })
    }
  })

  it('lets the creator call off a table that has not started', () => {
    const gate = gameMenuGate({ live: true, started: false, active: true, you: you(true) }, false, false)
    expect(gate).toMatchObject({ canWithdraw: true, canDelete: true, canEnd: true })
    expect(gate?.endByVote).toBeUndefined()
  })

  it('holds an admin who is playing to the same, also after the game has ended', () => {
    expect(gameMenuGate({ ...started, you: you(false) }, true, false)).toMatchObject({ canDelete: false, endByVote: true })
    expect(gameMenuGate({ ...started, active: false, you: you(true) }, true, false))
      .toMatchObject({ canDelete: false, canWithdraw: false })
  })

  it('hides End game while a vote is open', () => {
    const endVote = { proposedBy: 'bo', winner: null, agreed: ['bo'] }
    expect(gameMenuGate({ ...started, endVote, you: you(true) }, false, false)?.canEnd).toBe(false)
  })

  it('lets an admin who is not playing end and delete it directly', () => {
    const gate = gameMenuGate({ ...started, you: null }, true, false)
    expect(gate).toMatchObject({ canDelete: true, canEnd: true })
    expect(gate?.endByVote).toBeUndefined()
  })
})
