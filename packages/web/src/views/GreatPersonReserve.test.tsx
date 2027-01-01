// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createBoard, findBoardAsset, mapTop, playerAreas } from '@civ/engine'
import type { BoardPiece } from '@civ/engine'

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import type { Run } from './GameView.js'
import { GreatPersonReserve } from './GreatPersonReserve.js'
import { MapPickerContext } from './mapPick.js'
import type { MapPicker } from './mapPick.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const square = { column: 1, row: 2, label: 'B3' }
const board = createBoard()
const you = { playerId: 'me', username: 'Ada', color: 'Red', playernumber: 1, greatPersonSquares: [square] }
const area = playerAreas(board, [you as never])[0]!
const asset = findBoardAsset('great people/scientist')!
const marker = {
  id: 'gp1', assetId: asset.id, category: 'greatperson', label: 'Scientist',
  x: area.x + 40, y: area.y + 60, width: asset.width, height: asset.height,
} as unknown as BoardPiece

const view = (phase: string, mine: Partial<typeof you> = {}): PlayerView =>
  ({
    active: true,
    you: { ...you, ...mine },
    opponents: [],
    activeTurn: { turnNumber: 2, waitingFor: [{ username: 'Ada', phase }] },
    board: { ...board, pieces: [marker] },
  }) as unknown as PlayerView

const run: Run = async (action) => {
  await action()
}

const show = (shown: PlayerView, picker: MapPicker) =>
  render(
    <MapPickerContext.Provider value={picker}>
      <GreatPersonReserve gameId="g1" view={shown} busy={false} readOnly={false} run={run} />
    </MapPickerContext.Provider>,
  )

const picker = (): MapPicker => ({ begin: vi.fn().mockResolvedValue(square), cancel: vi.fn() }) as unknown as MapPicker

describe('the Great Person reminder in Start of turn', () => {
  it('offers to put the marker back, and moves it to the picked square', async () => {
    const move = vi.spyOn(api, 'movePiece').mockResolvedValue({} as PlayerView)
    const mapPicker = picker()
    show(view('SOT'), mapPicker)

    fireEvent.click(screen.getByRole('button', { name: 'Place Scientist on the map' }))

    expect(mapPicker.begin).toHaveBeenCalledWith(expect.objectContaining({ cells: [square] }))
    const x = Math.round(square.column * board.squareSize + (board.squareSize - marker.width) / 2)
    const y = Math.round(mapTop(board) + square.row * board.squareSize + (board.squareSize - marker.height) / 2)
    await waitFor(() => expect(move).toHaveBeenCalledWith('g1', 'gp1', x, y))
  })

  /** A pick that stays open until it is cancelled, as the map's does. */
  const pending = (): MapPicker => {
    let settle: (cell: null) => void = () => {}
    return {
      begin: vi.fn(() => new Promise<null>((resolve) => { settle = resolve })),
      cancel: vi.fn(() => settle(null)),
    } as unknown as MapPicker
  }

  const again = (mapPicker: MapPicker, shown: PlayerView, interrupted = false) => (
    <MapPickerContext.Provider value={mapPicker}>
      <GreatPersonReserve gameId="g1" view={shown} busy={false} readOnly={false} run={run} interrupted={interrupted} />
    </MapPickerContext.Provider>
  )

  it.each([
    ['Start of turn ends', view('TRADE'), false],
    ['the marker leaves the player area', { ...view('SOT'), board: { ...board, pieces: [] } } as PlayerView, false],
    ['the squares change', view('SOT', { greatPersonSquares: [{ column: 3, row: 3, label: 'D4' }] }), false],
    ['a Build starts', view('SOT'), true],
  ])('closes the pick it opened when %s, and moves nothing', (_, next, interrupted) => {
    const move = vi.spyOn(api, 'movePiece')
    const mapPicker = pending()
    const shown = show(view('SOT'), mapPicker)
    fireEvent.click(screen.getByRole('button', { name: 'Place Scientist on the map' }))
    shown.rerender(again(mapPicker, view('SOT')))
    expect(mapPicker.cancel).not.toHaveBeenCalled()

    shown.rerender(again(mapPicker, next, interrupted))

    expect(mapPicker.cancel).toHaveBeenCalledTimes(1)
    expect(move).not.toHaveBeenCalled()
  })

  it('closes its pick when it goes out of sight, and never a pick it did not open', () => {
    const mine = pending()
    const shown = show(view('SOT'), mine)
    fireEvent.click(screen.getByRole('button', { name: 'Place Scientist on the map' }))
    shown.unmount()
    expect(mine.cancel).toHaveBeenCalledTimes(1)

    const other = pending()
    show(view('SOT'), other).unmount()
    expect(other.cancel).not.toHaveBeenCalled()
  })

  it('cannot be pressed while a Build is open, and says why', () => {
    render(again(picker(), view('SOT'), true))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Place Scientist on the map' }).disabled).toBe(true)
    expect(screen.getByText('Finish or cancel your build first.')).toBeTruthy()
  })

  it('says nothing after Start of turn', () => {
    show(view('TRADE'), picker())
    expect(screen.queryByRole('region', { name: 'Great people in your player area' })).toBeNull()
  })

  it('still reminds, without a button, when no city has a square', () => {
    show(view('SOT', { greatPersonSquares: [] }), picker())
    expect(screen.getByText(/none of your cities has a square/)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
