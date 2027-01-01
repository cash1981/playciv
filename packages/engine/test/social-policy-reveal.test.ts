/** A social policy is revealed when it is chosen: no phase is ended, and setup is neither finished nor passed, until then. Finish setup is covered in `setup.test.ts`. */
import { describe, expect, it } from 'vitest'

import {
  chooseSocialPolicy,
  computerStep,
  dealStartingCivs,
  createGame,
  joinGame,
  markNoResearch,
  markPhasesDone,
  passSetup,
  revealItem,
  revealSocialPolicy,
  toPlayerView,
  unwrap,
} from '../src/index.js'
import type { GameState, TurnPhase } from '../src/index.js'

const AT = '2027-01-01T12:00:00.000Z'
const ANNA = 'id-anna'

/** A started game with the civilizations dealt. */
function started(): GameState {
  const names = ['anna', 'bo']
  return dealStartingCivs(names.reduce(
    (state, name) => unwrap(joinGame(state, { playerId: `id-${name}`, username: name, gameCreator: state.players.length === 0, at: AT })),
    createGame({ name: 'Evening', numOfPlayers: 2, seed: 'policy-reveal' }),
  ))
}

/** Anna with her civilization chosen: setup is open. */
function withCivilization(): GameState {
  const game = started()
  const civ = game.players[0]!.items.find((item) => item.kind === 'civ')!
  return unwrap(revealItem(game, { playerId: ANNA, sheetName: 'CIV', itemNumber: civ.itemNumber }))
}

const policyOf = (state: GameState): string => state.socialPolicies[0]!.name
const chosen = (state: GameState): GameState => unwrap(chooseSocialPolicy(state, { playerId: ANNA, name: policyOf(state) }))
const revealed = (state: GameState): GameState => unwrap(revealSocialPolicy(state, { playerId: ANNA, name: policyOf(state) }))
const end = (state: GameState, upToPhase: TurnPhase) => markPhasesDone(state, { playerId: ANNA, turnNumber: 1, upToPhase, at: AT })

describe('a chosen social policy that is not revealed', () => {
  it('holds every phase, and lets it end once revealed', () => {
    const game = started()
    // Setup is done with, so that only the policy is in the way
    const ready: GameState = { ...game, players: game.players.map(({ setup: _setup, ...player }) => player) }
    const hidden = chosen(ready)
    for (const phase of ['SOT', 'TRADE', 'RESEARCH'] as const) {
      const refused = end(hidden, phase)
      expect(refused.ok).toBe(false)
      if (!refused.ok) expect(refused.error).toEqual({ kind: 'SOCIAL_POLICY_HIDDEN', names: [policyOf(ready)] })
    }
    expect(end(revealed(hidden), 'RESEARCH').ok).toBe(true)
  })

  it('holds Research for "no research" too, and logs nothing', () => {
    const game = started()
    const ready: GameState = { ...game, players: game.players.map(({ setup: _setup, ...player }) => player) }
    const open = chosen(unwrap(end(ready, 'MOVEMENT')))
    const refused = markNoResearch(open, { playerId: ANNA, turnNumber: 1, at: AT })
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error.kind).toBe('SOCIAL_POLICY_HIDDEN')
  })

  it('holds the pass in setup', () => {
    const game = withCivilization()
    const refused = passSetup(chosen(game), { playerId: ANNA, at: AT })
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error.kind).toBe('SOCIAL_POLICY_HIDDEN')
    expect(passSetup(revealed(chosen(game)), { playerId: ANNA, at: AT }).ok).toBe(true)
  })

  it('is not done in the setup steps until it is revealed', () => {
    const game = withCivilization()
    const step = (state: GameState) => toPlayerView(state, ANNA).you!.setup!.steps.find(({ id }) => id === 'policy')!
    // One policy is the starting count of every civilization but the French, who have two
    expect(toPlayerView(game, ANNA).you!.civilization).not.toBe('French')
    expect(step(chosen(game))).toMatchObject({ status: 'todo', reason: 'Reveal your social policy in the Social policy panel: setup is not over until then.' })
    expect(step(revealed(chosen(game))).status).toBe('done')
  })

  it('holds while the second of two is still face down', () => {
    const game = started()
    const ready: GameState = { ...game, players: game.players.map(({ setup: _setup, ...player }) => (player.playerId === ANNA ? { ...player, civilization: { ...player.items.find((item) => item.kind === 'civ')!, name: 'French' } as never } : player)) }
    const first = revealed(chosen(ready))
    const other = ready.socialPolicies.find((policy) => policy.name !== policyOf(ready) && policy.flipside !== policyOf(ready))!.name
    const both = unwrap(chooseSocialPolicy(first, { playerId: ANNA, name: other }))
    const refused = end(both, 'SOT')
    expect(!refused.ok && refused.error).toEqual({ kind: 'SOCIAL_POLICY_HIDDEN', names: [other] })
  })

  it('is chosen and revealed by the computer in one move', () => {
    const game = withCivilization()
    const open: GameState = { ...game, players: game.players.map(({ setup: _setup, ...player }) => player) }
    let next = open
    for (let moves = 0; moves < 20 && next.players[0]!.socialPolicies.length === 0; moves++) {
      const step = unwrap(computerStep(next, ANNA, AT))
      if (step.move === null) break
      next = step.state
    }
    expect(next.players[0]!.socialPolicies.length).toBeGreaterThan(0)
    expect(next.players[0]!.socialPolicies.every((policy) => !policy.hidden)).toBe(true)
  })

  it('is revealed by the computer before it goes on', () => {
    const game = started()
    const held = chosen({ ...game, players: game.players.map(({ setup: _setup, ...player }) => player) })
    const moved = unwrap(computerStep(held, ANNA, AT))
    expect(moved.move).toEqual({ kind: 'revealPolicy', name: policyOf(game) })
  })
})
