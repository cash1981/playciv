/**
 * The moves of a game against the computer, a page at a time in a panel that keeps its size (issue #512). Choosing one shows
 * the game as it stood after it.
 */

import { useEffect, useState } from 'react'

import type { GameRevisionSummary } from '../lib/api.js'
import { plainLine } from '../lib/computerTurn.js'
import './ComputerMoves.css'

export const MOVES_PER_PAGE = 8

interface Props {
  /** Oldest first, as the server lists them. */
  readonly revisions: readonly GameRevisionSummary[]
  /** `null` while the live game is shown. */
  readonly selectedRevision: number | null
  readonly busy: boolean
  readonly onRevision: (revision: number) => void
}

export function MoveList({ revisions, selectedRevision, busy, onRevision }: Props): React.JSX.Element {
  const [newestFirst, setNewestFirst] = useState(true)
  const [page, setPage] = useState(0)
  const sorted = newestFirst ? [...revisions].reverse() : revisions
  const pages = Math.max(1, Math.ceil(sorted.length / MOVES_PER_PAGE))
  const shown = Math.min(page, pages - 1)

  // Back and Forward move the choice, and the list turns to the page it is on
  useEffect(() => {
    if (selectedRevision === null) return
    const at = revisions.findIndex((entry) => entry.revision === selectedRevision)
    if (at >= 0) setPage(Math.floor((newestFirst ? revisions.length - 1 - at : at) / MOVES_PER_PAGE))
  }, [selectedRevision, newestFirst, revisions])

  return (
    <div className="move-list">
      <label className="move-list-sort">
        Moves
        <select
          value={newestFirst ? 'newest' : 'oldest'}
          onChange={(event) => {
            setNewestFirst(event.target.value === 'newest')
            setPage(0)
          }}
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </select>
      </label>
      <ul>
        {sorted.slice(shown * MOVES_PER_PAGE, (shown + 1) * MOVES_PER_PAGE).map((entry) => {
          const text = plainLine(entry.publicDescription)
          // Most lines begin with who did it, which is then said once
          const who = entry.actor.username
          const rest = text.startsWith(`${who} `) ? text.slice(who.length + 1) : text
          return (
            <li key={entry.revision}>
              <button
                type="button"
                className={`link${entry.revision === selectedRevision ? ' current' : ''}`}
                aria-current={entry.revision === selectedRevision}
                disabled={busy}
                title={text}
                onClick={() => onRevision(entry.revision)}
              >
                <strong>{who}</strong> {rest}
              </button>
            </li>
          )
        })}
      </ul>
      <div className="move-list-pages">
        <button type="button" className="small" disabled={shown === 0} onClick={() => setPage(shown - 1)}>‹ Previous page</button>
        <span className="muted">Page {shown + 1} of {pages}</span>
        <button type="button" className="small" disabled={shown >= pages - 1} onClick={() => setPage(shown + 1)}>Next page ›</button>
      </div>
    </div>
  )
}
