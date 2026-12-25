// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createBoard, mapTop } from '@civ/engine'

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import { AssistedActionGroups, resetPendingRequestIds } from './AssistedActions.js'
import type { Run } from './GameView.js'
import { MapPickerContext } from './mapPick.js'
import type { MapPicker } from './mapPick.js'

beforeEach(() => resetPendingRequestIds())
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const run: Run = async (action) => { await action() }

/** Bob's army walked from B2 through B3 to B4 this turn. */
function view(): PlayerView {
  const board = createBoard()
  const size = board.squareSize
  const centre = (column: number, row: number) => ({ x: column * size, y: mapTop(board) + row * size })
  const army = { id: 'army', assetId: 'figures/bluearmy', path: '', label: 'Blue army', category: 'figure', width: size, height: size, rotation: 0, ...centre(1, 3) }
  return {
    rev: 5,
    board: {
      ...board,
      pieces: [army],
      history: [{ id: 'walk', change: {
        kind: 'move', pieceId: 'army', from: centre(1, 1), to: centre(1, 3), fromIndex: 0, rev: 4,
        movement: { from: null, to: { turn: 1, used: 2, locked: false, reason: 'travel' } },
        route: [{ column: 1, row: 2 }, { column: 1, row: 3 }],
      } }],
    },
    activeTurn: { turnNumber: 1 },
    opponents: [{ playerId: 'bob', username: 'Bob', color: 'Blue', civilization: null }],
    techs: [],
    you: {
      playerId: 'me', items: [], techsChosen: [], playerTurns: [],
      availableActions: [{ action: 'communism', label: 'Communism', phase: 'MOVEMENT', group: 'Resource abilities', status: 'ready', reason: 'Ready to use.', repeatable: true, anyPlayersMovement: true }],
    },
  } as unknown as PlayerView
}

/** Renders the Research tab's actions and picks `row` of column B on the map. */
function lockB(row: number): { readonly descriptions: string[] } {
  const descriptions: string[] = []
  const mapPicker: MapPicker = {
    begin: vi.fn(async (request: Parameters<MapPicker['begin']>[0]) => {
      const cell = request.cells.find((candidate) => candidate.column === 1 && candidate.row === row)
      if (cell === undefined) throw new Error('not a map square')
      descriptions.push(request.describeCell?.(cell) ?? '')
      return cell
    }),
    cancel: vi.fn(),
  }
  render(
    <MapPickerContext.Provider value={mapPicker}>
      <AssistedActionGroups gameId="g1" view={view()} busy={false} readOnly={false} run={run} phase="RESEARCH" />
    </MapPickerContext.Provider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Use Communism' }))
  return { descriptions }
}

describe('Communism on a square a figure has walked on from', () => {
  it('is listed in another phase tab, says whose figure goes back and asks before doing it', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    const { descriptions } = lockB(2)

    await waitFor(() => expect(send).toHaveBeenCalled())
    expect(descriptions).toEqual(["Lock B3 with Communism and move Bob's Blue army back to it"])
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Everything done since that walk is undone'))
  })

  it('sends nothing when the player says no', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)

    lockB(2)

    await waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(send).not.toHaveBeenCalled()
  })

  it('asks nothing for a square the figure ended on', async () => {
    const send = vi.spyOn(api, 'actionWithArgs').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm')

    lockB(3)

    await waitFor(() => expect(send).toHaveBeenCalled())
    expect(confirm).not.toHaveBeenCalled()
  })
})
