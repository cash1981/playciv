// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { COMPUTER_PLAYER_ID } from '@civ/engine'
import type { BoardPiece } from '@civ/engine'

import type { GameRevisionSummary } from './api.js'
import { computerSpeed, setComputerSpeed } from './computerSpeed.js'
import { useComputerTurn } from './computerTurn.js'

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

const piece = (id: string, x: number): BoardPiece => ({ id, x, y: 0 }) as BoardPiece
const line = (revision: number, playerId: string, text: string): GameRevisionSummary =>
  ({ revision, actor: { playerId, username: '' }, publicDescription: text }) as GameRevisionSummary

const still = { gameId: 'g', rev: 4, pieces: [piece('scout', 0), piece('mine', 9)], revisions: [line(3, COMPUTER_PLAYER_ID, 'last turn')], playing: false, follow: true }

describe('following the computer', () => {
  it('lists its public lines and marks what it moved, also with the move that ends its turn', () => {
    const { result, rerender } = renderHook(useComputerTurn, { initialProps: still })
    expect(result.current.open).toBe(false)
    rerender({ ...still, playing: true })
    rerender({ ...still, playing: true, rev: 5, pieces: [piece('scout', 1), piece('mine', 9)], revisions: [line(5, COMPUTER_PLAYER_ID, 'moved a scout'), ...still.revisions] })
    rerender({ ...still, playing: false, rev: 7, pieces: [piece('scout', 1), piece('mine', 9), piece('city', 2)], revisions: [line(7, COMPUTER_PLAYER_ID, 'built a city'), line(6, 'me', 'mine'), line(5, COMPUTER_PLAYER_ID, 'moved a scout')] })
    expect(result.current.lines.map((entry) => entry.text)).toEqual(['moved a scout', 'built a city'])
    expect([...result.current.pieceIds].sort()).toEqual(['city', 'scout'])
    expect(result.current.open).toBe(true)
    act(() => result.current.close())
    expect(result.current.open).toBe(false)
    expect(result.current.pieceIds.size).toBe(0)
  })

  it('shows nothing at the instant speed', () => {
    const { result, rerender } = renderHook(useComputerTurn, { initialProps: { ...still, follow: false } })
    rerender({ ...still, follow: false, playing: true })
    expect(result.current.open).toBe(false)
  })

  it('keeps the chosen speed, and starts at normal', () => {
    expect(computerSpeed().id).toBe('normal')
    setComputerSpeed('very-slow')
    expect(computerSpeed().pauseMs).toBe(4000)
  })
})
