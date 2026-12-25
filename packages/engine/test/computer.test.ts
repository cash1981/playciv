/** The computer opponent (issue #195). Specification: `docs/agents/decisions.md`, "Computer opponent". */
import { beforeAll, describe, expect, it } from 'vitest'

import { chooseComputerMove, computerStep } from '../src/computer/choose.js'
import { imagine } from '../src/computer/imagine.js'
import type { ComputerMove } from '../src/computer/moves.js'
import { selfPlay } from '../src/computer/self-play.js'
import type { SelfPlayResult } from '../src/computer/self-play.js'
import { DEFAULT_WEIGHTS } from '../src/computer/weights.js'
import type { Item } from '../src/item.js'
import { shuffle } from '../src/random.js'
import { unwrap } from '../src/result.js'
import type { GameState, Playerhand } from '../src/state.js'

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
 * decks, other hidden techs and policies, another private log, note and seed.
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
      const other = tech.hidden ? state.techs.find((option) => option.level === tech.level && !known.has(option.name)) : undefined
      if (other === undefined) return tech
      known.add(other.name)
      return { ...tech, id: other.id, name: other.name, type: other.type }
    })
    const socialPolicies = player.socialPolicies.map((policy) => {
      const other = policy.hidden ? state.socialPolicies.find((option) => option.name === policy.flipside) : undefined
      return other === undefined ? policy : { ...policy, id: other.id, name: other.name, type: other.type, flipside: other.flipside }
    })
    // The battle hand holds the same cards as the hand
    const swapped = <T extends Item>(cards: readonly T[]): readonly T[] => cards.map((item) => (isSecret(item) ? (swap(item) as T) : item))
    return { ...player, items: swapped(player.items), battlehand: swapped(player.battlehand), techsChosen, socialPolicies, gamenote: 'I plan to attack' }
  })
  return {
    ...state,
    items: state.items.map(swap),
    players,
    log: state.log.map((entry) => (entry.playerId === playerId || entry.privateLog === '' ? entry : { ...entry, privateLog: 'something else' })),
    logSecret: 'another secret',
    rng: state.rng + 1,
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
      step: (state, seat, playerId) => computerStep(state, playerId, undefined, DEFAULT_WEIGHTS, seat === 1),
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

  it('keeps its own hand and everything on the table as they are', () => {
    for (const { state, playerId } of sample()) {
      const imagined = imagine(state, playerId, 7)
      expect(imagined.players.find((p) => p.playerId === playerId)).toEqual(state.players.find((p) => p.playerId === playerId))
      expect(imagined.board).toBe(state.board)
      for (const [index, player] of imagined.players.entries()) {
        const real = state.players[index]
        expect(player.items.map((item) => [item.sheetName, item.hidden])).toEqual(real?.items.map((item) => [item.sheetName, item.hidden]))
        expect(player.items.filter((item) => !item.hidden)).toEqual(real?.items.filter((item) => !item.hidden))
      }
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
