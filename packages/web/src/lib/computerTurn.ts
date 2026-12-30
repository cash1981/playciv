/**
 * What the computer did in its last turn (issue #512), for the person to follow: the public lines of the game's history,
 * and the pieces it moved or put on the map.
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import { COMPUTER_PLAYER_ID } from '@civ/engine'
import type { BoardPiece } from '@civ/engine'

import type { GameRevisionSummary } from './api.js'

export interface ComputerTurn {
  /** Oldest first. */
  readonly lines: readonly { readonly revision: number; readonly text: string }[]
  readonly pieceIds: ReadonlySet<string>
  readonly open: boolean
  readonly close: () => void
}

interface Options {
  readonly gameId: string
  readonly rev: number
  readonly pieces: readonly BoardPiece[]
  readonly revisions: readonly GameRevisionSummary[]
  /** The computer is at it now. */
  readonly playing: boolean
  /** Off at the instant speed. */
  readonly follow: boolean
}

const NONE: ReadonlySet<string> = new Set()

interface Turn {
  readonly gameId: string
  /** The revision the computer started from. */
  readonly since: number
  readonly pieceIds: ReadonlySet<string>
}

const places = (pieces: readonly BoardPiece[]): ReadonlyMap<string, string> =>
  new Map(pieces.map((piece) => [piece.id, `${piece.x},${piece.y}`]))

export function useComputerTurn({ gameId, rev, pieces, revisions, playing, follow }: Options): ComputerTurn {
  const [turn, setTurn] = useState<Turn | null>(null)
  const wasPlaying = useRef(false)
  const before = useRef(places(pieces))

  useEffect(() => {
    const now = places(pieces)
    const moved = [...now].filter(([id, place]) => before.current.get(id) !== place).map(([id]) => id)
    if (playing && !wasPlaying.current) {
      setTurn({ gameId, since: rev, pieceIds: NONE })
    } else if (wasPlaying.current && moved.length > 0) {
      // Also the last move, which arrives together with the turn being over
      setTurn((current) => (current === null ? null : { ...current, // The newest last: the map follows that one
        pieceIds: new Set([...[...current.pieceIds].filter((id) => !moved.includes(id)), ...moved]) }))
    }
    wasPlaying.current = playing
    before.current = now
  }, [gameId, rev, pieces, playing])

  const close = useCallback(() => setTurn(null), [])
  const shown = follow && turn !== null && turn.gameId === gameId ? turn : null
  const lines = shown === null
    ? []
    : revisions
        .filter((entry) => entry.revision > shown.since && entry.actor.playerId === COMPUTER_PLAYER_ID && entry.publicDescription !== '')
        .map((entry) => ({ revision: entry.revision, text: entry.publicDescription }))
        .sort((a, b) => a.revision - b.revision)
  return { lines, pieceIds: shown?.pieceIds ?? NONE, open: shown !== null && (playing || lines.length > 0), close }
}
