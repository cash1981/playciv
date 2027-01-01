/** What the computer does differently with each civilization (issue #195). */
import { describe, expect, it } from 'vitest'

import { selfPlay } from '../src/computer/self-play.js'
import { CIVILIZATION_ADJUSTMENTS, DEFAULT_WEIGHTS, weightsFor } from '../src/computer/weights.js'
import type { Weights } from '../src/computer/weights.js'
import { createGame } from '../src/create-game.js'
import { findPlayer } from '../src/state.js'

const profile: Weights = {
  ...DEFAULT_WEIGHTS,
  civilizations: { Germans: { scale: { army: 2 }, techs: { Masonry: 3, Printing: 1 }, governments: { Republic: -1 } } },
}

describe('the numbers of a civilization', () => {
  it('multiplies the plain numbers and adds points to the tables, and leaves the rest alone', () => {
    const germans = weightsFor(profile, 'Germans')
    expect(germans.army).toBe(profile.army * 2)
    expect(germans.city).toBe(profile.city)
    expect(germans.techs['Masonry']).toBe((profile.techs['Masonry'] ?? 0) + 3)
    expect(germans.techs['Printing']).toBe((profile.techs['Printing'] ?? 0) + 1)
    expect(germans.governments['Republic']).toBe((profile.governments['Republic'] ?? 0) - 1)
    expect(germans.policies).toEqual(profile.policies)
  })

  it('changes nothing for a civilization without any, or before one is chosen', () => {
    expect(weightsFor(profile, 'Zulu')).toBe(profile)
    expect(weightsFor(profile, undefined)).toBe(profile)
  })

  it('gives a profile without its own the bundled ones, and an empty list switches them off', () => {
    const [civilization, adjustment] = Object.entries(CIVILIZATION_ADJUSTMENTS)[0]!
    const [name, factor] = Object.entries(adjustment.scale!)[0]!
    expect(weightsFor(DEFAULT_WEIGHTS, civilization)[name as 'army']).toBe(DEFAULT_WEIGHTS[name as 'army'] * factor)
    const off = { ...DEFAULT_WEIGHTS, civilizations: {} }
    expect(weightsFor(off, civilization)).toBe(off)
  })

  it('names only civilizations of the game, and numbers that exist', () => {
    const civilizations = createGame({ name: 'names', numOfPlayers: 2, seed: 'names', players: [] }).items.flatMap((item) => (item.kind === 'civ' ? [item.name] : []))
    for (const [civilization, adjustment] of Object.entries(CIVILIZATION_ADJUSTMENTS)) {
      expect(civilizations).toContain(civilization)
      for (const [name, factor] of Object.entries(adjustment.scale ?? {})) {
        expect(typeof DEFAULT_WEIGHTS[name as keyof Weights]).toBe('number')
        expect(factor).toBeGreaterThan(0)
      }
    }
  })
})

describe('self-play on a chosen civilization', () => {
  it('gives each seat the one named, and another card to a seat that held it', () => {
    for (const civilizations of [['Germans', null], [null, 'Germans'], ['Zulu', 'Romans']] as const) {
      const { state } = selfPlay({ seed: 'chosen-civ', weights: [DEFAULT_WEIGHTS, DEFAULT_WEIGHTS], maxTurns: 1, civilizations })
      const names = ['computer-a', 'computer-b'].map((id) => findPlayer(state, id)!.civilization?.name)
      civilizations.forEach((name, seat) => {
        if (name !== null) expect(names[seat]).toBe(name)
      })
      expect(new Set(names).size).toBe(2)
      expect(new Set(state.items.map((item) => item.id)).size).toBe(state.items.length)
    }
  }, 60_000)
})
