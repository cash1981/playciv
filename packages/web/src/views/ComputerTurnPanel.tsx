/** The list of what the computer is doing, and how fast it is to do it (issue #512). */

import { useEffect, useRef } from 'react'

import { COMPUTER_SPEEDS, setComputerSpeed, useComputerSpeed } from '../lib/computerSpeed.js'
import type { ComputerTurn } from '../lib/computerTurn.js'
import './ComputerTurnPanel.css'

const SCROLL_AFTER_MS = 300
/** The history numbers every card, which says nothing to the one watching. */
const ITEM_NUMBERS = /\.? Item number #\d+/g

export function ComputerSpeedSelect(): React.JSX.Element {
  const speed = useComputerSpeed()
  return (
    <label className="computer-speed">
      Computer speed
      <select value={speed.id} onChange={(event) => setComputerSpeed(event.target.value)}>
        {COMPUTER_SPEEDS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
  )
}

export function ComputerTurnPanel({ turn, playing }: { readonly turn: ComputerTurn; readonly playing: boolean }): React.JSX.Element | null {
  const list = useRef<HTMLOListElement>(null)
  const last = turn.lines.at(-1)?.revision

  // The map comes into view as the computer's turn starts, once: the person may scroll on from there
  useEffect(() => {
    if (!turn.open || !playing) return
    // A moment later, when a page that was just opened has settled
    const timer = setTimeout(() => {
      // At once: a smooth scroll is easily dropped while the page is still filling in
      // The map itself, so its heading and zoom buttons do not push it under the list
      document.querySelector('#game-board .board-scroll')?.scrollIntoView?.({ block: 'start' })
    }, SCROLL_AFTER_MS)
    return () => clearTimeout(timer)
  }, [turn.open, playing])

  // A map wider than the screen follows the piece the computer touched last
  const newest = [...turn.pieceIds].at(-1)
  useEffect(() => {
    if (newest === undefined || !playing) return
    const timer = setTimeout(() => {
      document.querySelector(`[data-piece-id="${newest}"]`)?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
    }, SCROLL_AFTER_MS * 2)
    return () => clearTimeout(timer)
  }, [newest, playing])

  useEffect(() => {
    if (list.current !== null) list.current.scrollTop = list.current.scrollHeight
  }, [last])

  if (!turn.open) return null
  return (
    <section className="computer-turn panel" aria-label="What the computer did">
      <div className="computer-turn-head">
        <strong>{playing ? 'The computer is playing …' : 'The computer’s turn'}</strong>
        <ComputerSpeedSelect />
        <button type="button" className="small" onClick={turn.close}>Close</button>
      </div>
      <ol ref={list} aria-live="polite">
        {turn.lines.map((line) => <li key={line.revision} className={line.revision === last ? 'computer-turn-latest' : undefined}>{line.text.replace(ITEM_NUMBERS, '')}</li>)}
      </ol>
    </section>
  )
}
