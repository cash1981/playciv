/**
 * The social policy rules the computer has to live with (W&W p. 10, issue #195): the French hold one more, the two sides of a
 * card are one card, and a policy does nothing under Anarchy.
 */

import { describe, expect, it } from 'vitest'

// The fixtures load the engine's actions first: entering through the computer's own modules meets an import cycle
import { sotTurn } from './sot-fixture.js'
import { CASH1981 } from './fixture.js'

import { phaseMoves, setupMoves } from '../src/computer/candidates.js'
import { chooseComputerMove } from '../src/computer/choose.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import { applyComputerMove } from '../src/computer/moves.js'
import { migrateGameState } from '../src/migrate.js'
import { unwrap } from '../src/result.js'
import { socialPolicySlots } from '../src/social-policy-slots.js'
import type { GameState } from '../src/state.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { turnStatus } from '../src/turn.js'
import { findPlayer } from '../src/state.js'


const player = (state: GameState) => findPlayer(state, CASH1981)!

/** The policies the computer may take now, by name. */
const offered = (state: GameState): readonly string[] =>
  setupMoves(state, player(state)).flatMap((move) => (move.kind === 'choosePolicy' ? [move.name] : []))

describe('the social policies the computer may take', () => {
  /** Setup at its policy step: the civilization known, the capital and figures already there. */
  const choosing = (civ: string, policies: readonly string[] = []): GameState => {
    const state = sotTurn({ civ, policies })
    const unfinished = ({ setup: _setup, ...rest }: GameState['players'][number]) => rest
    return { ...state, players: state.players.map((p) => (p.playerId === CASH1981 ? unfinished(p) : p)) }
  }

  it('gives the French one more than their cities', () => {
    const french = choosing('French', ['Pacifism'])
    const americans = choosing('Americans', ['Pacifism'])
    expect(socialPolicySlots(french, player(french)).free).toBe(socialPolicySlots(americans, player(americans)).free + 1)
    expect(offered(french).length).toBeGreaterThan(0)
  })

  it('never takes the other side of a card it holds', () => {
    const state = choosing('French', ['Pacifism'])
    const flipside = player(state).socialPolicies[0]!.flipside
    expect(offered(state)).not.toContain('Pacifism')
    expect(offered(state)).not.toContain(flipside)
  })

  it('presses no policy button under Anarchy', () => {
    const buttons = (government: 'Despotism' | 'Anarchy') =>
      phaseMoves(sotTurn({ policies: ['Expansionism'], government }), CASH1981, 'SOT')
        .filter((move) => move.kind === 'action' && move.action === 'expansionism')
    expect(buttons('Despotism').length).toBeGreaterThan(0)
    expect(buttons('Anarchy')).toEqual([])
  })

  it('takes a policy the engine accepts', () => {
    const state = choosing('French', ['Pacifism'])
    const move = setupMoves(state, player(state)).find((candidate) => candidate.kind === 'choosePolicy')!
    expect(player(unwrap(applyComputerMove(state, CASH1981, move))).socialPolicies).toHaveLength(2)
  })
})

describe('a game saved while Expansionism was misspelt', () => {
  it('reads the name and the flipside of its own cards as Expansionism', () => {
    const state = sotTurn({ policies: ['Expansionism'] })
    const old = (name: string): string => (name === 'Expansionism' ? 'Expansionsim' : name)
    const misspelt = (policies: GameState['socialPolicies']) =>
      policies.map((policy) => ({ ...policy, name: old(policy.name), flipside: policy.flipside === null ? null : old(policy.flipside) }))
    const saved = {
      ...state,
      socialPolicies: misspelt(state.socialPolicies),
      players: state.players.map((p) => ({ ...p, socialPolicies: misspelt(p.socialPolicies) })),
    }

    const read = migrateGameState(saved)
    expect(JSON.stringify([read.socialPolicies, read.players.map((p) => p.socialPolicies)])).not.toContain('Expansionsim')
    expect(player(read).socialPolicies.map((policy) => policy.name)).toEqual(['Expansionism'])
  })
})

describe('Bureaucracy', () => {
  const researching = (techs: readonly string[]) => {
    let state = sotTurn({ policies: ['Pacifism'], techs })
    for (const { playerId } of state.players) {
      state = unwrap(markPhasesDone(state, { playerId, turnNumber: turnStatus(state).currentTurn, upToPhase: 'MOVEMENT' }))
    }
    return state
  }
  const switches = (state: GameState) =>
    phaseMoves(state, CASH1981, 'RESEARCH').flatMap((move) => (move.kind === 'switchPolicy' ? [move] : []))

  it('offers a switch from the policy it holds to another, the other side of the card included', () => {
    const state = researching(['Bureaucracy'])
    const held = player(state).socialPolicies[0]!
    expect(switches(state).every((move) => move.from === 'Pacifism' && move.to !== 'Pacifism')).toBe(true)
    expect(switches(state).map((move) => move.to)).toContain(held.flipside)
  })

  it('switches once in a turn', () => {
    const state = researching(['Bureaucracy'])
    const [move] = switches(state)
    const after = unwrap(applyComputerMove(state, CASH1981, move!))
    expect(player(after).socialPolicies.map(({ name, hidden }) => ({ name, hidden }))).toEqual([{ name: move!.to, hidden: false }])
    expect(switches(after)).toEqual([])
  })

  it('offers nothing without the tech', () => {
    expect(switches(researching([]))).toEqual([])
  })
})

describe('the computer with Bureaucracy', () => {
  it('switches to a policy that is worth much more to it', () => {
    let state = sotTurn({ policies: ['Pacifism'], techs: ['Bureaucracy'] })
    for (const { playerId } of state.players) {
      state = unwrap(markPhasesDone(state, { playerId, turnNumber: turnStatus(state).currentTurn, upToPhase: 'MOVEMENT' }))
    }
    const weights = { ...DEFAULT_WEIGHTS, civilizations: {}, policies: { Expansionism: 1000 } }
    expect(chooseComputerMove(state, CASH1981, weights, 'full')).toEqual({ kind: 'switchPolicy', from: 'Pacifism', to: 'Expansionism' })
  }, 60_000)
})
