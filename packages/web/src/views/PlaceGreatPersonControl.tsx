import { useState } from 'react'

import { api } from '../lib/api.js'
import type { Run } from './GameView.js'

/** The one Great Person that is placed in the tech pyramid instead of being used. */
export const NEWTON = 'Sir Isaac Newton'

/**
 * "Place in tech pyramid" — Sir Isaac Newton's printed effect: *"Before
 * researching, you may place this card facedown in your tech pyramid as a
 * blank tech card of level IV or less. It remains in your tech pyramid for
 * the rest of the game, even if Newton dies."* Deliberately unvalidated: any
 * pyramid row 1-5 is accepted, not just "level IV or less". It takes the place
 * of the card's Use button, which only logged and did not place anything.
 */
export function PlaceGreatPersonControl({
  itemId,
  name,
  gameId,
  busy,
  run,
}: {
  readonly itemId: string
  readonly name: string
  readonly gameId: string
  readonly busy: boolean
  readonly run: Run
}): React.JSX.Element {
  const [slot, setSlot] = useState<1 | 2 | 3 | 4 | 5>(1)

  return (
    <span className="row">
      <select
        aria-label={`Pyramid row for ${name}`}
        value={slot}
        disabled={busy}
        onChange={(event) => setSlot(Number(event.target.value) as 1 | 2 | 3 | 4 | 5)}
      >
        {[1, 2, 3, 4, 5].map((level) => (
          <option key={level} value={level}>
            Row {level}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="small"
        disabled={busy}
        onClick={() => void run(() => api.placeGreatPersonInPyramid(gameId, itemId, slot))}
      >
        Place in tech pyramid
      </button>
    </span>
  )
}
