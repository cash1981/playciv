// @vitest-environment jsdom

/** The page around a map pick and the civ choice: what the player is told, and where they are taken. */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  SQUARE_SIZE, chooseTech, createGame, joinGame, mapTop, placePiece, revealItem, revealTech, slotOrigin, toPlayerView, unwrap,
} from '@civ/engine'
import type { GameState } from '@civ/engine'

import { api } from '../lib/api.js'
import type { PlayerDto, PlayerView } from '../lib/api.js'
import type { PickSquares } from './BoardView.js'
import { GameView } from './GameView.js'

// The board is replaced by one button for each square a pick offers
vi.mock('./BoardView.js', () => ({
  BoardView: ({ pickSquares }: { pickSquares?: PickSquares | undefined }) => (
    <section data-testid="board">
      {pickSquares?.placed !== undefined && (
        <p>{`${pickSquares.placed.label} on ${pickSquares.placed.cells.map((cell) => `${cell.column},${cell.row}`).join(' ')}`}</p>
      )}
      {pickSquares?.cells.map((cell) => (
        <button key={cell.label} type="button" onClick={() => pickSquares.onPick(cell)}>
          {pickSquares.describeCell?.(cell) ?? cell.label}
        </button>
      ))}
    </section>
  ),
}))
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

const scrolled = vi.fn()
const scrollIntoView = Element.prototype.scrollIntoView

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
  scrolled.mockReset()
  Element.prototype.scrollIntoView = scrollIntoView
})

/** A started two-player game, with the civ cards it dealt, and the player on turn. */
function started(): { readonly state: GameState; readonly playerId: string; readonly username: string } {
  let state = createGame({ name: 'Pick', numOfPlayers: 2, seed: 'pick' })
  for (const [index, username] of ['anna', 'bo'].entries()) {
    state = unwrap(joinGame(state, { playerId: `id-${username}`, username, gameCreator: index === 0 }))
  }
  const holder = state.players.find((player) => player.yourTurn)
  return { state, playerId: holder?.playerId ?? '', username: holder?.username ?? '' }
}

/** The same game with a capital on D4, a scout north of it on D3 and Agriculture revealed. */
function withAgriculture(): ReturnType<typeof started> {
  const game = started()
  const { playerId } = game
  let state = game.state
  const colour = state.players.find((player) => player.playerId === playerId)?.color?.toLowerCase() ?? ''
  for (const [slotIndex, assetId] of [[0, 'tiles/tile12'], [1, 'tiles/tile23b'], [4, 'tiles/america'], [5, 'tiles/china']] as const) {
    const slot = state.board.slots[slotIndex]
    if (slot === undefined) throw new Error('no slot')
    const [x, y] = slotOrigin(state.board, slot)
    state = unwrap(placePiece(state, { playerId, assetId, x, y }))
  }
  for (const [assetId, column, row] of [[`cities/${colour}capital2`, 3, 3], [`figures/${colour}scout`, 3, 2]] as const) {
    state = unwrap(placePiece(state, { playerId, assetId, x: column * SQUARE_SIZE + 4, y: mapTop(state.board) + row * SQUARE_SIZE + 4 }))
  }
  state = unwrap(revealTech(unwrap(chooseTech(state, { playerId, techName: 'Agriculture' })), { playerId, techName: 'Agriculture' }))
  return { ...game, state }
}

function open(game: ReturnType<typeof started>, username: string | null = game.username): void {
  const view = { ...toPlayerView(game.state, username === null ? 'id-nobody' : game.playerId), rev: 1 } as unknown as PlayerView
  Element.prototype.scrollIntoView = scrolled
  localStorage.setItem('civ.autoRefresh', 'false')
  localStorage.setItem('civ.panel.actions', 'true')
  localStorage.setItem('civ.panel.techs', 'true')
  vi.spyOn(api, 'game').mockResolvedValue(view)
  vi.spyOn(api, 'revisions').mockResolvedValue([])
  render(
    <GameView
      gameId="game-1"
      player={{ username: username ?? 'nobody' } as unknown as PlayerDto}
      onUnauthorized={vi.fn()}
      onDeleted={vi.fn()}
      onWithdrawn={vi.fn()}
      onEnded={vi.fn()}
    />,
  )
}

describe('the civ choice at the start', () => {
  it('takes the player to the two cards, each with a Choose civ button', async () => {
    const game = started()
    const reveal = vi.spyOn(api, 'revealItem').mockResolvedValue({} as never)
    open(game)
    const buttons = await screen.findAllByRole('button', { name: 'Choose civ' })
    expect(buttons).toHaveLength(2)
    await waitFor(() => expect(scrolled).toHaveBeenCalled())
    expect((document.activeElement as HTMLElement).id).toContain('hand-item-')
    fireEvent.click(buttons[0] as HTMLElement)
    await waitFor(() => expect(reveal).toHaveBeenCalledWith('game-1', 'CIV', expect.any(Number)))
  })

  it('leaves the page where it is once a civ is chosen, and for a spectator', async () => {
    const game = started()
    const card = game.state.players.find((player) => player.playerId === game.playerId)?.items[0]
    const state = unwrap(revealItem(game.state, { playerId: game.playerId, sheetName: 'CIV', itemNumber: card?.itemNumber ?? 0 }))
    open({ ...game, state })
    await screen.findByTestId('board')
    expect(scrolled).not.toHaveBeenCalled()

    cleanup()
    open(game, null)
    await screen.findByTestId('board')
    expect(screen.queryByRole('button', { name: 'Choose civ' })).toBeNull()
    expect(scrolled).not.toHaveBeenCalled()
  })
})

describe('picking squares for a card', () => {
  it('says what each step asks for, and can be cancelled', async () => {
    const send = vi.spyOn(api, 'actionWithArgs')
    open(withAgriculture())
    fireEvent.click((await screen.findAllByRole('button', { name: 'Grow your capital into a metropolis' }))[0] as HTMLElement)

    const bar = await screen.findByRole('group', { name: 'Pick a square' })
    expect(within(bar).getByRole('status').textContent).toBe('Tap a marked square: the side your capital grows on')
    fireEvent.click(screen.getByRole('button', { name: /north onto D3/ }))

    // A scout stands on D3, so a second question follows: the metropolis is down first, and the question names the scout
    await waitFor(() => expect(within(screen.getByRole('group', { name: 'Pick a square' })).getByRole('status').textContent)
      .toBe('Tap a marked square: where your scout moves to (the metropolis takes D3)'))
    expect(screen.getByText('Metropolis on 3,3 3,2')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel selection' }))
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Pick a square' })).toBeNull())
    expect(send).not.toHaveBeenCalled()
  })

  it('closes the tech card it was started from, which would otherwise lie over the map', async () => {
    open(withAgriculture())
    await screen.findByTestId('board')
    fireEvent.click(screen.getByRole('tab', { name: /^Research/ }))
    await waitFor(() => expect(document.querySelector('.tech-slot.researched')).not.toBeNull())
    fireEvent.click(document.querySelector('.tech-slot.researched') as HTMLElement)
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Grow your capital into a metropolis' }))
    await screen.findByRole('group', { name: 'Pick a square' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
