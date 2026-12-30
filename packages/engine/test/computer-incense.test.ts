/**
 * Incense and the techs that turn it into culture (issue #195): Chivalry is worth more than Democracy to a computer whose city
 * reaches incense, and Feudalism, whose free harvest feeds it, more than Democracy once it has Chivalry.
 */
import { describe, expect, it } from 'vitest'

// The engine's entry first: `candidates` on its own walks into an import cycle
import '../src/index.js'
import { evaluate, readMap } from '../src/computer/evaluate.js'
import type { MapKnowledge } from '../src/computer/evaluate.js'
import { incenseCultureWorth } from '../src/computer/strategy.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import type { GameState } from '../src/state.js'

import { CASH1981 } from './fixture.js'
import { put, sotTurn, withAmerica } from './sot-fixture.js'

const w = { ...DEFAULT_WEIGHTS, civilizations: {} }
const base = put(withAmerica(sotTurn()), CASH1981, 'cities/redcapital2', 1, 1)

/** The map with incense on every square around the city, or on none. */
function mapWith(incense: boolean): MapKnowledge {
  const map = readMap(base.board)
  return { ...map, squares: new Map([...map.squares].map(([key, square]) => [key, { ...square, incense }])) }
}

function having(names: readonly string[], government: 'Despotism' | 'Democracy' | 'Feudalism'): GameState {
  return {
    ...base,
    players: base.players.map((player) =>
      player.playerId !== CASH1981
        ? player
        : { ...player, government, techsChosen: base.techs.filter((tech) => names.includes(tech.name)).map((tech) => ({ ...tech, hidden: false })) },
    ),
  }
}

const score = (names: readonly string[], government: 'Despotism' | 'Democracy' | 'Feudalism', incense: boolean): number =>
  evaluate(having(names, government), CASH1981, w, mapWith(incense))

const EARLIER = ['Irrigation', 'Pottery', 'Horseback Riding', 'Navigation']

describe('the computer with incense at its city', () => {
  it('would rather have Chivalry than Democracy', () => {
    expect(score([...EARLIER, 'Chivalry'], 'Despotism', true)).toBeGreaterThan(score([...EARLIER, 'Democracy'], 'Despotism', true))
  })

  it('would rather have Democracy without it', () => {
    expect(score([...EARLIER, 'Democracy'], 'Despotism', false)).toBeGreaterThan(score([...EARLIER, 'Chivalry'], 'Despotism', false))
  })

  it('would rather rule by Feudalism than by Democracy once it has Chivalry', () => {
    const techs = [...EARLIER, 'Chivalry', 'Democracy']
    expect(score(techs, 'Feudalism', true)).toBeGreaterThan(score(techs, 'Democracy', true))
  })

  it('counts a second incense tech only with a second source, and never Currency', () => {
    const worth = (names: readonly string[], sources: number): number =>
      incenseCultureWorth(names.map((name) => ({ name })), { sources, feudalism: true, turnsLeft: 5 }, w)
    expect(worth(['Chivalry', 'Metal Casting'], 1)).toBe(worth(['Metal Casting'], 1))
    expect(worth(['Chivalry', 'Metal Casting'], 2)).toBeGreaterThan(worth(['Metal Casting'], 2))
    expect(worth(['Currency'], 2)).toBe(0)
  })
})
