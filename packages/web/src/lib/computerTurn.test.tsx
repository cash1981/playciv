// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { COMPUTER_PLAYER_ID } from '@civ/engine'
import type { BoardPiece } from '@civ/engine'

import type { GameRevisionSummary } from './api.js'
import { COMPUTER_SPEEDS, computerSpeed, setComputerSpeed } from './computerSpeed.js'
import { useComputerTurn } from './computerTurn.js'
import * as toasts from './toasts.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.localStorage.clear()
})

const piece = (id: string, x: number): BoardPiece => ({ id, x, y: 0 }) as BoardPiece
const line = (revision: number, playerId: string, text: string): GameRevisionSummary =>
  ({ revision, actor: { playerId, username: '' }, publicDescription: text }) as GameRevisionSummary

const still = { gameId: 'g', rev: 4, pieces: [piece('scout', 0), piece('mine', 9)], revisions: [line(3, COMPUTER_PLAYER_ID, 'last turn')], playing: false, toastMs: 5000 }
const after = { ...still, pieces: [piece('scout', 1), piece('mine', 9), piece('city', 2)], revisions: [...still.revisions, line(5, COMPUTER_PLAYER_ID, 'moved a scout. Item number #12'), line(6, 'me', 'mine'), line(7, COMPUTER_PLAYER_ID, 'built a city')] }

describe('following the computer', () => {
  it('says each of its moves once, and marks what it moved until the person plays', () => {
    const said = vi.spyOn(toasts, 'showToast')
    const { result, rerender } = renderHook(useComputerTurn, { initialProps: still })
    rerender({ ...still, playing: true })
    rerender({ ...after, playing: true, rev: 5, revisions: after.revisions.slice(0, 2) })
    // The last move arrives together with the turn being over
    rerender({ ...after, rev: 7 })
    expect(said.mock.calls.map((call) => [call[1], call[3]])).toEqual([['moved a scout', 5000], ['built a city', 5000]])
    expect([...result.current].sort()).toEqual(['city', 'scout'])
    rerender({ ...after, rev: 8 })
    expect(result.current.size).toBe(0)
  })

  it('never scrolls the page', () => {
    vi.useFakeTimers()
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    document.body.innerHTML = '<div id="game-board"><div class="board-scroll"><i data-piece-id="scout"></i></div></div>'
    const { rerender } = renderHook(useComputerTurn, { initialProps: still })
    rerender({ ...still, playing: true })
    rerender({ ...after, playing: true, rev: 7 })
    vi.runAllTimers()
    expect(scrolled).not.toHaveBeenCalled()
    delete (Element.prototype as Partial<Element>).scrollIntoView
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  it('shows nothing at the instant speed', () => {
    const said = vi.spyOn(toasts, 'showToast')
    const { result, rerender } = renderHook(useComputerTurn, { initialProps: { ...still, toastMs: 0 } })
    rerender({ ...still, toastMs: 0, playing: true })
    rerender({ ...after, toastMs: 0, playing: true, rev: 7 })
    expect(said).not.toHaveBeenCalled()
    expect(result.current.size).toBe(0)
  })

  it('keeps the chosen speed, starts at normal, and shows a message longer the slower it plays', () => {
    expect(computerSpeed().id).toBe('normal')
    setComputerSpeed('very-slow')
    expect(computerSpeed().pauseMs).toBe(4000)
    const times = COMPUTER_SPEEDS.map((speed) => speed.toastMs)
    expect([...times].sort((a, b) => b - a)).toEqual(times)
  })
})
