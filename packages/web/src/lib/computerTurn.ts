/**
 * Lets the person follow the computer's turn (issue #512): a message for each of its moves, the map brought into view, and
 * the pieces it moved or put there picked out.
 */

import { useEffect, useRef, useState } from 'react'

import { COMPUTER_PLAYER_ID } from '@civ/engine'
import type { BoardPiece } from '@civ/engine'

import type { GameRevisionSummary } from './api.js'
import { showToast } from './toasts.js'

interface Options {
  readonly gameId: string
  readonly rev: number
  readonly pieces: readonly BoardPiece[]
  readonly revisions: readonly GameRevisionSummary[]
  /** The computer is at it now. */
  readonly playing: boolean
  /** How long a message about a move stays; 0 at the instant speed, where nothing is shown. */
  readonly toastMs: number
}

const NONE: ReadonlySet<string> = new Set()
const SCROLL_AFTER_MS = 300

/** A line of the history as a person reads it: the number of each card says nothing to them. */
export const plainLine = (line: string): string => line.replace(/\.? Item number #\d+/g, '')

interface Turn {
  readonly gameId: string
  /** The newest revision a message has been shown for, or the one the computer started from. */
  readonly told: number
  readonly pieceIds: ReadonlySet<string>
  /** The revision the turn ended on, `null` while it lasts. */
  readonly endedAt: number | null
}

const places = (pieces: readonly BoardPiece[]): ReadonlyMap<string, string> =>
  new Map(pieces.map((piece) => [piece.id, `${piece.x},${piece.y}`]))

/** Answers with the pieces the computer moved or put down, the newest last. */
export function useComputerTurn({ gameId, rev, pieces, revisions, playing, toastMs }: Options): ReadonlySet<string> {
  const [turn, setTurn] = useState<Turn | null>(null)
  const wasPlaying = useRef(false)
  const before = useRef(places(pieces))
  const follow = toastMs > 0

  useEffect(() => {
    const now = places(pieces)
    const moved = [...now].filter(([id, place]) => before.current.get(id) !== place).map(([id]) => id)
    const was = wasPlaying.current
    wasPlaying.current = playing
    before.current = now
    setTurn((current) => {
      if (playing && !was) return { gameId, told: rev, pieceIds: NONE, endedAt: null }
      if (current === null || current.gameId !== gameId) return null
      // The turn is over and the game has moved on again: the person is playing
      if (!was && current.endedAt !== null && rev > current.endedAt) return null
      const pieceIds = was && moved.length > 0
        ? new Set([...[...current.pieceIds].filter((id) => !moved.includes(id)), ...moved])
        : current.pieceIds
      // The last move arrives together with the turn being over
      return { ...current, pieceIds, endedAt: was && !playing ? rev : current.endedAt }
    })
  }, [gameId, rev, pieces, playing])

  useEffect(() => {
    if (turn === null || turn.gameId !== gameId) return
    const news = revisions
      .filter((entry) => entry.revision > turn.told && entry.actor.playerId === COMPUTER_PLAYER_ID && entry.publicDescription !== '')
      .sort((a, b) => a.revision - b.revision)
    const last = news.at(-1)
    if (last === undefined) return
    if (follow) for (const entry of news) showToast('computer', plainLine(entry.publicDescription), undefined, toastMs)
    // Only `told`: the pieces may have changed in the same pass
    setTurn((current) => (current === null ? null : { ...current, told: last.revision }))
  }, [turn, revisions, gameId, follow, toastMs])

  // The map comes into view as the computer's turn starts, once: the person may scroll on from there
  useEffect(() => {
    if (!playing || !follow) return
    // A moment later, when a page that was just opened has settled
    const timer = setTimeout(() => {
      // At once: a smooth scroll is easily dropped while the page is still filling in
      document.querySelector('#game-board .board-scroll')?.scrollIntoView?.({ block: 'start' })
    }, SCROLL_AFTER_MS)
    return () => clearTimeout(timer)
  }, [playing, follow])

  const shown = follow && turn !== null && turn.gameId === gameId ? turn.pieceIds : NONE

  // A map wider than the screen follows the piece the computer touched last
  const newest = [...shown].at(-1)
  useEffect(() => {
    if (newest === undefined || !playing) return
    const timer = setTimeout(() => {
      document.querySelector(`[data-piece-id="${newest}"]`)?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
    }, SCROLL_AFTER_MS * 2)
    return () => clearTimeout(timer)
  }, [newest, playing])

  return shown
}
