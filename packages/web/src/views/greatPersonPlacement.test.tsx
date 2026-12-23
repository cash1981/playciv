// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createBoard, findBoardAsset, playerAreas } from '@civ/engine'
import type { Board, BoardPiece } from '@civ/engine'

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import type { Run } from './GameView.js'
import { HAND_PLACED_EVENT, useGreatPersonPlacement } from './greatPersonPlacement.js'
import type { MapPicker } from './mapPick.js'
import type { PickableSquare } from './BoardView.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const you = { playerId: 'me', username: 'Ada', color: 'Red', playernumber: 1, greatPersonSquares: [{ column: 1, row: 2, label: 'B3' }] }
const board: Board = createBoard()
const area = playerAreas(board, [you as never])[0]!

const marker = (id: string): BoardPiece => {
  const asset = findBoardAsset('great people/artist')!
  return { id, assetId: asset.id, path: asset.path, label: asset.label, category: asset.category, x: area.x + 20, y: area.y + 40, width: asset.width, height: asset.height, rotation: 0, placedBy: 'me' }
}
const viewWith = (...pieces: BoardPiece[]): PlayerView =>
  ({ active: true, you, opponents: [], board: { ...board, pieces } }) as unknown as PlayerView

const run: Run = async (action) => {
  await action()
}

function setup(answer: PickableSquare | null, cancel: () => void = () => {}) {
  const begin = vi.fn<MapPicker['begin']>().mockResolvedValue(answer)
  const mapPicker: MapPicker = { begin, cancel, showRoute: () => {} }
  const hook = renderHook(({ view, interrupted }) => useGreatPersonPlacement({ gameId: 'g', view, mapPicker, idle: true, interrupted, run }), {
    initialProps: { view: viewWith(marker('old')), interrupted: false },
  })
  return { begin, show: (view: PlayerView, interrupted = false) => act(async () => hook.rerender({ view, interrupted })) }
}

describe('placing a newly gained Great Person', () => {
  it('offers a marker that appears in the player area on the map and moves it to the picked square', async () => {
    const move = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    const { begin, show } = setup({ column: 1, row: 2, label: 'B3' })
    expect(begin).not.toHaveBeenCalled()
    await show(viewWith(marker('old'), marker('new')))
    expect(begin).toHaveBeenCalledTimes(1)
    expect(begin.mock.calls[0]?.[0].cells).toEqual(you.greatPersonSquares)
    expect(move).toHaveBeenCalledWith('g', 'new', expect.any(Number), expect.any(Number))
  })

  it('leaves the marker in the area when the player keeps it, and does not ask again', async () => {
    const move = vi.spyOn(api, 'movePiece')
    const { begin, show } = setup(null)
    await show(viewWith(marker('old'), marker('new')))
    await show(viewWith(marker('old'), marker('new')))
    expect(begin).toHaveBeenCalledTimes(1)
    expect(move).not.toHaveBeenCalled()
  })

  it('does not offer a marker the player put there by hand', async () => {
    const { begin, show } = setup(null)
    window.dispatchEvent(new CustomEvent(HAND_PLACED_EVENT, { detail: ['new'] }))
    await show(viewWith(marker('old'), marker('new')))
    expect(begin).not.toHaveBeenCalled()
    // A later one of the same kind, gained in the game, is still offered
    await show(viewWith(marker('old'), marker('new'), marker('gained')))
    expect(begin).toHaveBeenCalledTimes(1)
  })

  it('closes the offer when its marker leaves the player area', async () => {
    const cancel = vi.fn()
    const { begin, show } = setup(null, cancel)
    begin.mockReturnValue(new Promise(() => {}))
    await show(viewWith(marker('old'), marker('new')))
    await show(viewWith(marker('old'), marker('new')))
    expect(cancel).not.toHaveBeenCalled()
    await show(viewWith(marker('old')))
    expect(cancel).toHaveBeenCalled()
  })

  it('gives way to a Build or a replay started while the offer is open', async () => {
    const cancel = vi.fn()
    const { begin, show } = setup(null, cancel)
    begin.mockReturnValue(new Promise(() => {}))
    await show(viewWith(marker('old'), marker('new')))
    expect(cancel).not.toHaveBeenCalled()
    await show(viewWith(marker('old'), marker('new')), true)
    expect(cancel).toHaveBeenCalled()
  })
})
