/** The computer opponent (issue #195). Specification: `docs/agents/decisions.md`, "Computer opponent". */
import { beforeAll, describe, expect, it } from 'vitest'

import { turnStatus } from '../src/turn.js'
import { chooseTech } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo } from '../src/actions/undo.js'
import { chooseComputerMove, computerStep, computerToMove } from '../src/computer/choose.js'
import { phaseToPlay } from '../src/computer/candidates.js'
import { imagine } from '../src/computer/imagine.js'
import type { ComputerMove } from '../src/computer/moves.js'
import { selfPlay } from '../src/computer/self-play.js'
import type { SelfPlayResult } from '../src/computer/self-play.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import { createGame } from '../src/create-game.js'
import { isUnit } from '../src/item.js'
import type { Item } from '../src/item.js'
import { shuffle } from '../src/random.js'
import { unwrap } from '../src/result.js'
import { openPhaseOf } from '../src/sot.js'
import { socialPolicySlots } from '../src/social-policy-slots.js'
import { findPlayer } from '../src/state.js'
import type { GameState, Playerhand, TechGrant } from '../src/state.js'

interface Moment {
  readonly state: GameState
  readonly playerId: string
  readonly move: ComputerMove
}

/** Freezes the state all the way down, so a change of it throws. */
function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  Object.freeze(value)
  Object.values(value).forEach(deepFreeze)
  return value
}

/**
 * The same game with everything `playerId` cannot see changed: other cards of the same decks in the opponent's hand and in the
 * decks, the hand in another order, other units of it drawn for the battle, other hidden techs of other levels, other hidden
 * policies, another private log, note, orders and seeds.
 */
function withOtherSecrets(state: GameState, playerId: string): GameState {
  const isSecret = (item: Item): boolean => item.hidden && !('inBattle' in item && item.inBattle)
  const places = [...state.items, ...state.players.filter((p) => p.playerId !== playerId).flatMap((p) => p.items.filter(isSecret))]
  const dealt = new Map<string, Item>()
  for (const sheet of new Set(places.map((item) => item.sheetName))) {
    const here = places.filter((item) => item.sheetName === sheet)
    const [mixed] = shuffle(here, 4711)
    here.forEach((place, index) => dealt.set(place.id, { ...(mixed[index] ?? place), hidden: place.hidden, ownerId: place.ownerId } as Item))
  }
  const swap = (item: Item): Item => dealt.get(item.id) ?? item
  const players = state.players.map((player): Playerhand => {
    if (player.playerId === playerId) return player
    const known = new Set(player.techsChosen.map((tech) => tech.name))
    const techsChosen = player.techsChosen.map((tech) => {
      const other = tech.hidden ? state.techs.find((option) => option.level !== tech.level && !known.has(option.name)) : undefined
      if (other === undefined) return tech
      known.add(other.name)
      return { ...other, hidden: true, ownerId: tech.ownerId }
    })
    const socialPolicies = player.socialPolicies.map((policy) => {
      const other = policy.hidden ? state.socialPolicies.find((option) => option.name === policy.flipside) : undefined
      return other === undefined ? policy : { ...other, hidden: true, ownerId: policy.ownerId }
    })
    const items = player.items.map((item) => (isSecret(item) ? swap(item) : item)).reverse()
    // As many units drawn for the battle, but others: the last of the hand instead of the ones that were drawn
    const played = player.battlehand.filter((unit) => unit.inBattle)
    const drawn = items.filter(isUnit).filter((unit) => !unit.inBattle).slice(-(player.battlehand.length - played.length) || Infinity)
    return {
      ...player,
      items,
      battlehand: [...played, ...drawn],
      techsChosen,
      socialPolicies,
      gamenote: 'I plan to attack',
      pyramidPlacements: player.pyramidPlacements.map((placement) => ({ ...placement, name: 'Another tech' })),
      playerTurns: player.playerTurns.map((turn) => (turn.revealed.CM ? turn : { ...turn, orders: { ...turn.orders, CM: 'Build an army' } })),
    }
  })
  return {
    ...state,
    items: state.items.map(swap),
    players,
    log: state.log.map((entry) => (entry.playerId === playerId || entry.privateLog === '' ? entry : { ...entry, privateLog: 'something else' })),
    logSecret: 'another secret',
    rng: state.rng + 1,
    ...(state.lootClaims === undefined ? {} : { lootClaims: state.lootClaims.map((claim) => ({ ...claim, rng: claim.rng + 1 })) }),
  }
}

const moments: Moment[] = []
let game: SelfPlayResult

beforeAll(() => {
  game = selfPlay({
    seed: 'computer-test',
    weights: [DEFAULT_WEIGHTS, DEFAULT_WEIGHTS],
    maxTurns: 30,
    onMove: (state, playerId, move) => moments.push({ state, playerId, move }),
  })
}, 120_000)

/** A spread of the decisions of the game, and all kinds of them. */
function sample(): readonly Moment[] {
  const kinds = new Set<string>()
  return moments.filter(({ move }, index) => {
    const kind = move.kind === 'action' ? move.action : move.kind
    const isNew = !kinds.has(kind)
    kinds.add(kind)
    return isNew || index % 40 === 0
  })
}

describe('the computer against itself', () => {
  it('plays a whole game to a victory, and the first victory ends it', () => {
    expect(game.stuck).toBeNull()
    expect(game.winner).not.toBeNull()
    expect(game.state.active).toBe(false)
  })

  it('does more than pass: it settles, builds, researches and moves', () => {
    const kinds = new Set(moments.map(({ move }) => (move.kind === 'action' ? move.action : move.kind)))
    for (const kind of ['foundCity', 'build', 'research', 'travel', 'explore']) expect(kinds).toContain(kind)
  })
})

describe('a simple move, for when a good one is too much work', () => {
  it('always finds one, so the game goes on, but it plays worse', () => {
    const quick = selfPlay({
      seed: 'computer-quick',
      weights: [DEFAULT_WEIGHTS, DEFAULT_WEIGHTS],
      maxTurns: 30,
      step: (state, seat, playerId) => computerStep(state, playerId, undefined, DEFAULT_WEIGHTS, seat === 1 ? 'least' : 'full'),
    })
    expect(quick.stuck).toBeNull()
    expect(quick.winner).toBe(0)
  }, 60_000)
})

describe('what the computer knows', () => {
  it('imagines the same game whatever the hidden cards, techs, notes and seed are', () => {
    for (const { state, playerId } of sample()) {
      expect(imagine(withOtherSecrets(state, playerId), playerId, 7)).toEqual(imagine(state, playerId, 7))
    }
  })

  it('decides the same whatever it cannot see', () => {
    let changed = 0
    for (const { state, playerId, move } of sample()) {
      const other = withOtherSecrets(state, playerId)
      if (JSON.stringify(other.players) !== JSON.stringify(state.players)) changed++
      expect(chooseComputerMove(other, playerId)).toEqual(move)
    }
    // The opponent did hold something hidden in most of them
    expect(changed).toBeGreaterThan(10)
  }, 60_000)

  it('decides the same whatever it cannot see when it plans ahead', () => {
    // Planning is slow, so a few moments: one in each phase that has any
    const few = [...new Map(sample().map((moment) => [phaseToPlay(moment.state, moment.playerId), moment])).values()]
    expect(few.length).toBeGreaterThan(2)
    for (const { state, playerId } of few) {
      expect(chooseComputerMove(withOtherSecrets(state, playerId), playerId, undefined, 'deep'))
        .toEqual(chooseComputerMove(state, playerId, undefined, 'deep'))
    }
  }, 120_000)

  it('knows how many units the opponent drew for a battle, and not which', () => {
    const drawnBy = (state: GameState, playerId: string): readonly string[] =>
      state.players.filter((p) => p.playerId !== playerId).flatMap((p) => p.battlehand.filter((unit) => !unit.inBattle).map((unit) => unit.sheetName)).sort()
    const played = (seed: string): readonly Moment[] => {
      const found: Moment[] = []
      selfPlay({ seed, weights: [DEFAULT_WEIGHTS, DEFAULT_WEIGHTS], maxTurns: 30, onMove: (state, playerId, move) => found.push({ state, playerId, move }) })
      return found
    }
    let fights = 0
    let others = 0
    // A game need not hold a battle where the swap changes the types (a whole hand may be drawn), and training changes which do
    for (const seed of [null, 'computer-test-2', 'computer-test-3', 'computer-test-4']) {
      if (fights > 10 && others > 3) break
      const found = seed === null ? moments : played(seed)
      for (const { state, playerId } of found.filter((m) => m.move.kind === 'placeUnit' && drawnBy(m.state, m.playerId).length > 0)) {
        fights++
        const other = withOtherSecrets(state, playerId)
        if (JSON.stringify(drawnBy(other, playerId)) !== JSON.stringify(drawnBy(state, playerId))) others++
        expect(drawnBy(imagine(state, playerId, 7), playerId)).toHaveLength(drawnBy(state, playerId).length)
        expect(chooseComputerMove(other, playerId)).toEqual(chooseComputerMove(state, playerId))
      }
    }
    expect(fights).toBeGreaterThan(10)
    // The units drawn were of other types in some of them, which is what the choice must not notice
    expect(others).toBeGreaterThan(3)
  }, 120_000)

  it('keeps its own hand and everything on the table as they are', () => {
    for (const { state, playerId } of sample()) {
      const imagined = imagine(state, playerId, 7)
      expect(imagined.players.find((p) => p.playerId === playerId)).toEqual(state.players.find((p) => p.playerId === playerId))
      expect(imagined.board).toBe(state.board)
      for (const [index, player] of imagined.players.entries()) {
        const real = state.players[index]
        // In another order, since the order of a hand tells when each card was drawn
        const backs = (cards: readonly Item[] = []): readonly string[] => cards.map((item) => `${item.sheetName} ${item.hidden}`).sort()
        const faces = (cards: readonly Item[] = []): readonly string[] => cards.filter((item) => !item.hidden).map((item) => item.id).sort()
        expect(backs(player.items)).toEqual(backs(real?.items))
        expect(faces(player.items)).toEqual(faces(real?.items))
      }
    }
  })
})

describe('an undo the computer is asked for', () => {
  const lateIn = (inBattle: boolean): Moment => {
    const late = moments.filter(({ state }) => (state.battle !== null) === inBattle)
    return late[Math.floor(late.length * 0.8)] ?? { state: game.state, playerId: '', move: { kind: 'endBattle' } }
  }

  it.each([['on its own turn', false], ['in a battle', true]])('gets one answer for good, %s, whoever did it and whether or not it can be undone', (_when, inBattle) => {
    const { state, playerId } = lateIn(inBattle)
    const rival = state.players.find((player) => player.playerId !== playerId)
    const lines = state.log.filter((entry) => entry.assistedActionId !== undefined && entry.undo === null && entry.superseded !== true)
    const answers: boolean[] = []
    for (const line of lines) {
      const asked = initiateUndo(state, { logId: line.id, playerId: rival?.playerId ?? '' })
      if (!asked.ok) continue
      const answer = unwrap(computerStep(asked.value, playerId))
      expect(answer.move).toMatchObject({ kind: 'voteUndo', logId: line.id })
      if (answer.move?.kind === 'voteUndo') answers.push(answer.move.agree)
      expect(chooseComputerMove(answer.state, playerId, DEFAULT_WEIGHTS, 'least')).not.toMatchObject({ kind: 'voteUndo' })
    }
    // It agrees where it can, and says no to what later play depends on
    expect(answers).toContain(true)
    expect(answers).toContain(false)
  })
})

describe('a policy too many, after a city is lost', () => {
  it('gives back the one it values least, and then keeps what it has', () => {
    const { state, playerId } = moments.find(({ state: at, playerId: id, move }) =>
      move.kind === 'endPhase' && findPlayer(at, id)!.setup?.finished === true && findPlayer(at, id)!.socialPolicies.length > 0)!
    const player = findPlayer(state, playerId)!
    const worth = (name: string): number => DEFAULT_WEIGHTS.policies[name] ?? 0
    const held = new Set(player.socialPolicies.flatMap((policy) => [policy.name, policy.flipside]))
    const spare = state.socialPolicies.filter((policy) => !held.has(policy.name)).sort((a, b) => worth(a.name) - worth(b.name))
    const policies = [...player.socialPolicies]
    while (policies.length <= socialPolicySlots(state, player).maximum) {
      policies.push({ ...spare.find((policy) => !policies.some((own) => own.name === policy.name || own.flipside === policy.name))!, hidden: false, ownerId: playerId })
    }
    const over = { ...state, players: state.players.map((p) => (p.playerId === playerId ? { ...p, socialPolicies: policies } : p)) }

    expect(computerToMove(over, playerId)).toBe(true)
    const step = unwrap(computerStep(over, playerId))
    const least = [...policies].sort((a, b) => worth(a.name) - worth(b.name))[0]!.name
    expect(step.move).toEqual({ kind: 'returnPolicy', name: least })
    expect(findPlayer(step.state, playerId)!.socialPolicies).toHaveLength(policies.length - 1)
    const after = chooseComputerMove(step.state, playerId)
    expect(after?.kind === 'returnPolicy' || after?.kind === 'choosePolicy').toBe(false)
  })
})

describe('a free tech', () => {
  it('is chosen and revealed at once, also in the opponent\'s turn and when it gives nothing yet', () => {
    const early = moments.find(({ state, playerId, move }) => move.kind === 'travel' && state.battle === null && playerId === 'computer-a')
    expect(early).toBeDefined()
    if (early === undefined) return
    // The winner of a battle may be the one who was attacked, and learns their loot in the attacker's turn
    const owner = 'computer-b'
    const names = early.state.techs.filter((tech) => tech.level === 1 && !early.state.players.some((p) => p.techsChosen.some((own) => own.name === tech.name))).map((tech) => tech.name)
    const grant = { id: 'loot:test', source: 'Loot', level: null, turnNumber: turnStatus(early.state).currentTurn, allowedTechNames: names, phase: 'ANY' as const }
    let state: GameState = { ...early.state, players: early.state.players.map((p) => (p.playerId === owner ? { ...p, techGrants: [grant] } : p)) }
    expect(computerToMove(state, owner)).toBe(true)
    const kinds: string[] = []
    for (let step = 0; step < 4 && computerToMove(state, owner); step++) {
      const done = unwrap(computerStep(state, owner))
      kinds.push(done.move?.kind ?? 'nothing')
      state = done.state
    }
    expect(kinds).toEqual(['research', 'revealTech'])
    const own = state.players.find((p) => p.playerId === owner)
    const learned = own?.techGrants[0]?.usedFor
    expect(names).toContain(learned)
    expect(own?.techsChosen.find((tech) => tech.name === learned)?.hidden).toBe(false)
  })

  it.each(['full', 'little', 'least'] as const)('learns loot in Research without revealing paid research early (%s effort)', (effort) => {
    const playerId = 'computer-a'
    const turnNumber = 1
    const initial = createGame({
      name: 'Loot in Research',
      numOfPlayers: 2,
      seed: 'loot-in-research',
      players: [
        { playerId, username: 'Ada', color: 'Red', gameCreator: true, yourTurn: true },
        { playerId: 'human', username: 'Bo', color: 'Blue' },
      ],
    })
    const movementDone = (state: GameState, id: string) =>
      unwrap(markPhasesDone(state, { playerId: id, turnNumber, upToPhase: 'MOVEMENT' }))
    const research = movementDone(movementDone(initial, playerId), 'human')
    const paid = unwrap(chooseTech({
      ...research,
      players: research.players.map((player) => player.playerId === playerId ? { ...player, stats: { ...player.stats, trade: 6 } } : player),
    }, { playerId, techName: 'Pottery' }))
    const loot: TechGrant = { id: 'loot:test', source: 'Loot', level: null, turnNumber, allowedTechNames: ['Navy'], phase: 'ANY' }
    const movementGrant: TechGrant = { ...loot, id: 'movement:test', source: 'Russian sacrifice', phase: 'MOVEMENT' }
    const state = {
      ...paid,
      players: paid.players.map((player) => player.playerId === playerId ? { ...player, techGrants: [movementGrant, loot] } : player),
    }

    const chosen = unwrap(computerStep(state, playerId, undefined, DEFAULT_WEIGHTS, effort))
    expect(chosen.move).toEqual({ kind: 'research', techName: 'Navy' })
    const revealed = unwrap(computerStep(chosen.state, playerId, undefined, DEFAULT_WEIGHTS, effort))
    expect(revealed.move).toEqual({ kind: 'revealTech', techName: 'Navy' })

    for (const { state: next } of [chosen, revealed]) {
      const own = findPlayer(next, playerId)
      expect(openPhaseOf(next, playerId)).toBe('RESEARCH')
      expect(own?.researchTurns).toEqual({ Pottery: turnNumber })
      expect(own?.techsChosen.find((tech) => tech.name === 'Pottery')?.hidden).toBe(true)
    }
    expect(findPlayer(chosen.state, playerId)?.techGrants).toEqual([movementGrant, loot])
    const own = findPlayer(revealed.state, playerId)
    expect(own?.techGrants).toEqual([movementGrant, { ...loot, usedFor: 'Navy' }])
    expect(own?.techsChosen.find((tech) => tech.name === 'Navy')?.hidden).toBe(false)
  })

  it('is never left unused in a whole game', () => {
    for (const { state, playerId, move } of moments) {
      const own = state.players.find((p) => p.playerId === playerId)
      if (move.kind === 'endPhase') expect(own?.techsChosen.filter((tech) => tech.hidden && own.researchTurns[tech.name] === undefined)).toEqual([])
    }
  })
})

describe('a step of the computer', () => {
  it('leaves the state it was given alone', () => {
    const { state, playerId } = moments[Math.floor(moments.length / 2)] ?? { state: game.state, playerId: '' }
    expect(unwrap(computerStep(deepFreeze(structuredClone(state)), playerId)).move).not.toBeNull()
  })

  it('does nothing in a game that is over, or while someone else is to play', () => {
    expect(unwrap(computerStep(game.state, 'computer-a'))).toEqual({ state: game.state, move: null })
    const waiting = moments.find(({ state, playerId, move }) => move.kind === 'travel' && state.battle === null && playerId === 'computer-a')
    expect(waiting).toBeDefined()
    if (waiting !== undefined) expect(unwrap(computerStep(waiting.state, 'computer-b')).move).toBeNull()
  })
})
