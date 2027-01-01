/**
 * Loot claims: the winner of a battle receives the loot and takes it as effects (`loot.ts`). cash1981 is Red and attacks,
 * karandras1 is Blue and defends, itchi is a bystander. The America tile is in the first map slot; the defended city is on C2
 * (column 2, row 1).
 */

import { describe, expect, it } from 'vitest'

import { endBattleAction, initiateBattle, killArenaUnit, placeUnitInArena, undoEndBattle } from '../src/actions/arena.js'
import { undoLastBoardChange } from '../src/actions/board.js'
import { draw, drawUnitsForBattle } from '../src/actions/draw.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { turnStatus } from '../src/turn.js'
import { chooseTech, revealTech } from '../src/actions/player.js'
import { areaAt, playerAreas } from '../src/board.js'
import { EMPTY_COIN_SOURCES } from '../src/coins.js'
import { describeError } from '../src/errors.js'
import { migrateGameState } from '../src/migrate.js'
import { itemName } from '../src/item.js'
import type { LootClaim, LootEffect } from '../src/loot.js'
import { createLootClaim, dismissLoot, lootAvailability, takeLoot, undoLootTaking } from '../src/loot.js'
import { GREAT_WALL_ASSET_ID } from '../src/wonder-effects.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState, Playerhand } from '../src/state.js'
import { findPlayer, toPlayerView } from '../src/state.js'

import { withOwnedWonder, withPieceInArea } from './assisted-fixture.js'
import { withStats } from './culture-advance-fixture.js'
import { CASH1981, ITCHI, KARANDRAS1 } from './fixture.js'
import { me, put, sotTurn, withAmerica } from './sot-fixture.js'

const C2 = { column: 2, row: 1 }

/** The battle's loser holds this, so there is something to loot unless a test empties it. */
const LOSER_TRADE = 6
const LOSER_CULTURE = 5

const claimsOf = (state: GameState): readonly LootClaim[] => state.lootClaims ?? []
const onlyClaim = (state: GameState): LootClaim => {
  const claim = claimsOf(state)[0]
  if (claim === undefined) throw new Error('no loot claim')
  return claim
}
const lines = (state: GameState): string[] => state.log.map((entry) => entry.publicLog)
const hand = (state: GameState, playerId: string): Playerhand => me(state, playerId)

const withCoins = (state: GameState, playerId: string, coins: Partial<Playerhand['stats']['coinSources']>): GameState =>
  withStats(state, { coinSources: { ...EMPTY_COIN_SOURCES, ...coins } }, playerId)

/** Gives a player cards of the sheets, drawn from the deck. */
const giveCards = (state: GameState, playerId: string, sheetName: 'HUTS' | 'VILLAGES' | 'CULTURE_1' | 'CULTURE_2' | 'CULTURE_3', count = 1): GameState => {
  let next = state
  for (let i = 0; i < count; i++) next = unwrap(draw(next, { playerId, sheetName, confirmedOutOfTurn: true }))
  return next
}

const withRevealedTech = (state: GameState, playerId: string, techName: string): GameState =>
  unwrap(revealTech(unwrap(chooseTech(state, { playerId, techName })), { playerId, techName }))

/**
 * A battle between cash1981 (attacker) and `opponent`, two units each (10 health for the attacker, 3 for the defender), nothing killed yet. With `city` a blue city
 * stands on C2 and cash1981's army on its centre, so the battle is for that city.
 */
function fight(state: GameState, opponent: 'barbarians' | string, city?: string): GameState {
  let next = state
  const prepare = (playerId: string): GameState => {
    let drawn = next
    for (let i = 0; i < 2; i++) drawn = unwrap(draw(drawn, { playerId, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
    return unwrap(drawUnitsForBattle(drawn, { playerId, numberOfDraws: 2 }))
  }
  if (city !== undefined) {
    next = put(next, KARANDRAS1, city, C2.column, C2.row)
    next = put(next, CASH1981, 'figures/redarmy', C2.column, C2.row)
  }
  next = prepare(CASH1981)
  if (opponent !== 'barbarians') next = prepare(opponent)
  next = unwrap(initiateBattle(next, { initiatorId: CASH1981, opponentId: opponent }))
  // The attacker is strong enough to beat a defended capital (12), since a tie goes to the defender
  const place = (playerId: string, side: 'attacker' | 'defender', first: number, from: 'battlehand' | 'barbarians', health: number): void => {
    for (const [index, unit] of (findPlayer(next, playerId)?.[from] ?? []).entries()) {
      next = unwrap(placeUnitInArena(next, { playerId, unitId: unit.id, side, position: first + index, attack: 1, health }))
    }
  }
  place(CASH1981, 'attacker', 0, 'battlehand', 10)
  if (opponent === 'barbarians') place(KARANDRAS1, 'defender', 10, 'barbarians', 3)
  else place(opponent, 'defender', 10, 'battlehand', 3)
  return next
}

const killSide = (state: GameState, side: 'attacker' | 'defender'): GameState =>
  (state.battle?.arena ?? [])
    .filter((unit) => unit.side === side)
    .reduce((next, unit) => unwrap(killArenaUnit(next, { playerId: CASH1981, arenaUnitId: unit.id })), state)

/** The battle ends with the other side wiped out: `win` says who wins. */
const ended = (state: GameState, win: 'attacker' | 'defender'): GameState =>
  unwrap(endBattleAction(killSide(state, win === 'attacker' ? 'defender' : 'attacker'), { playerId: CASH1981 }))

/** Karandras1 holds trade, culture, a hut, a village and a Culture I card, and has revealed Pottery. */
function richLoser(civ = 'Japanese'): GameState {
  let state = withAmerica(sotTurn({ civ, trade: 4, culture: 3 }))
  state = withStats(state, { trade: LOSER_TRADE, culture: LOSER_CULTURE }, KARANDRAS1)
  state = giveCards(state, KARANDRAS1, 'HUTS')
  state = giveCards(state, KARANDRAS1, 'VILLAGES')
  state = giveCards(state, KARANDRAS1, 'CULTURE_1', 2)
  state = withRevealedTech(state, KARANDRAS1, 'Pottery')
  return withCoins(state, KARANDRAS1, { sheet: 2, pottery: 1 })
}

/** A claim of 1 loot (no city) against the rich loser. */
const claimOne = (civ?: string): GameState => ended(fight(richLoser(civ), KARANDRAS1), 'attacker')
/** A claim of 2 loot: the attacker beats the defender of a city that is not the capital. */
const claimTwo = (civ?: string): GameState => ended(fight(richLoser(civ), KARANDRAS1, 'cities/bluecity2'), 'attacker')

const take = (state: GameState, effect: LootEffect, playerId = CASH1981): GameState => {
  return unwrap(takeLoot(state, { playerId, claimId: onlyClaim(state).id, effect }))
}
const refusal = (state: GameState, effect: LootEffect, playerId = CASH1981): string =>
  describeError(unwrapErr(takeLoot(state, { playerId, claimId: onlyClaim(state).id, effect })))

/** Everything but the log and the generator: what an undo must put back exactly. */
const bare = (state: GameState) => ({ ...state, log: [], rng: 0 })

describe('how much loot a battle gives', () => {
  it('gives 1 loot to the winner of a battle in the open, announced in a public line', () => {
    const state = claimOne()
    const claim = onlyClaim(state)
    expect(claim).toMatchObject({ winnerId: CASH1981, loserId: KARANDRAS1, total: 1, remaining: 1, source: 'battle', mongolBonus: false, taken: [] })
    expect(lines(state).some((line) => line.includes('cash1981 gains 1 loot') && line.includes('Karandras1'))).toBe(true)
    expect(state.endedBattle?.lootClaimId).toBe(claim.id)
  })

  it('gives 2 loot when the attacker beats the defender of a city that is not the capital, and names the city', () => {
    const claim = onlyClaim(claimTwo())
    expect(claim).toMatchObject({ total: 2, remaining: 2, square: 'City C2' })
  })

  it('gives the attacker no loot for a defended capital: that is a military victory', () => {
    const state = ended(fight(richLoser(), KARANDRAS1, 'cities/bluecapital2'), 'attacker')
    expect(claimsOf(state)).toEqual([])
    expect(state.endedBattle?.lootClaimId).toBeUndefined()
  })

  it('gives the defender who wins at the capital 1 loot, taken from the attacker', () => {
    const state = ended(fight(richLoser(), KARANDRAS1, 'cities/bluecapital2'), 'defender')
    expect(onlyClaim(state)).toMatchObject({ winnerId: KARANDRAS1, loserId: CASH1981, total: 1 })
  })

  it('gives the defender who wins at a city that is not the capital 1 loot, not 2', () => {
    const state = ended(fight(richLoser(), KARANDRAS1, 'cities/bluecity2'), 'defender')
    expect(onlyClaim(state)).toMatchObject({ winnerId: KARANDRAS1, total: 1 })
  })

  it('gives no loot to or from the barbarians', () => {
    const won = ended(fight(richLoser(), 'barbarians'), 'attacker')
    expect(claimsOf(won)).toEqual([])
    const lost = ended(fight(richLoser(), 'barbarians'), 'defender')
    expect(claimsOf(lost)).toEqual([])
  })

  it('makes no claim, and logs nothing about loot, when the loser has nothing to take', () => {
    let state = withAmerica(sotTurn({ trade: 4, culture: 3 }))
    state = withStats(state, { trade: 0, culture: 0, coinSources: EMPTY_COIN_SOURCES }, KARANDRAS1)
    const after = ended(fight(state, KARANDRAS1), 'attacker')
    expect(claimsOf(after)).toEqual([])
    expect(lines(after).some((line) => line.includes('loot'))).toBe(false)
  })

  it('makes no claim when the loser holds only what 2 loot could take and the battle gives 1', () => {
    // Karandras1 holds a Culture I card and a revealed tech: both cost 2
    let state = withAmerica(sotTurn())
    state = withStats(state, { trade: 0, culture: 0 }, KARANDRAS1)
    state = withRevealedTech(giveCards(state, KARANDRAS1, 'CULTURE_1'), KARANDRAS1, 'Pottery')
    expect(claimsOf(ended(fight(state, KARANDRAS1), 'attacker'))).toEqual([])
    expect(onlyClaim(ended(fight(state, KARANDRAS1, 'cities/bluecity2'), 'attacker')).total).toBe(2)
  })
})

describe('the Mongols', () => {
  it('gain 1 more loot when they attack and gain loot', () => {
    expect(onlyClaim(claimOne('Mongols'))).toMatchObject({ total: 2, remaining: 2, mongolBonus: true })
    expect(onlyClaim(claimTwo('Mongols'))).toMatchObject({ total: 3, mongolBonus: true })
  })

  it('make a claim when something costing 2 can be taken with the total, where a winner with 1 gets none', () => {
    // Karandras1 holds only a Culture I card and a revealed tech: both cost 2
    const loser = (civ?: string): GameState => {
      let state = withAmerica(sotTurn(civ === undefined ? {} : { civ }))
      state = withStats(state, { trade: 0, culture: 0 }, KARANDRAS1)
      return withRevealedTech(giveCards(state, KARANDRAS1, 'CULTURE_1'), KARANDRAS1, 'Pottery')
    }
    expect(claimsOf(ended(fight(loser(), KARANDRAS1), 'attacker'))).toEqual([])
    const mongol = ended(fight(loser('Mongols'), KARANDRAS1), 'attacker')
    expect(onlyClaim(mongol)).toMatchObject({ total: 2, remaining: 2, mongolBonus: true })
    expect(lootAvailability(mongol, onlyClaim(mongol)).map((option) => option.kind).sort()).toEqual(['cultureCard', 'tech'])
  })

  it('get no bonus when they defend', () => {
    // Karandras1 is Mongol and wins as the defender
    let state = richLoser()
    state = { ...state, players: state.players.map((player) => (player.playerId === KARANDRAS1 ? { ...player, civilization: { kind: 'civ', name: 'Mongols' } as never } : player)) }
    const after = ended(fight(state, KARANDRAS1), 'defender')
    expect(onlyClaim(after)).toMatchObject({ winnerId: KARANDRAS1, total: 1, mongolBonus: false })
  })

  it('get nothing when the loser has nothing to take: the bonus needs loot', () => {
    let state = withAmerica(sotTurn({ civ: 'Mongols' }))
    state = withStats(state, { trade: 0, culture: 0, coinSources: EMPTY_COIN_SOURCES }, KARANDRAS1)
    expect(claimsOf(ended(fight(state, KARANDRAS1), 'attacker'))).toEqual([])
  })

  it('give another civilization no bonus', () => {
    expect(onlyClaim(claimOne('Romans')).mongolBonus).toBe(false)
  })
})

describe('what the winner can take', () => {
  it('lists the effects open against the loser with their limits', () => {
    const options = lootAvailability(claimTwo(), onlyClaim(claimTwo()))
    expect(options.map((option) => option.kind).sort()).toEqual(['coinDiscard', 'coinSteal', 'cultureCard', 'culture', 'resource', 'tech', 'trade'].sort())
    expect(options.find((option) => option.kind === 'trade')).toMatchObject({ max: 3, cost: 1 })
    expect(options.find((option) => option.kind === 'resource')).toMatchObject({ items: ['hut', 'village'] })
    expect(options.find((option) => option.kind === 'tech')).toMatchObject({ names: ['Pottery'] })
    expect(options.find((option) => option.kind === 'coinDiscard')).toMatchObject({ sources: ['pottery', 'sheet'] })
  })

  it('offers only the 1-loot effects when 1 is left', () => {
    const options = lootAvailability(claimOne(), onlyClaim(claimOne()))
    expect(options.map((option) => option.kind)).toEqual(['trade', 'culture', 'resource', 'coinDiscard'])
  })

  it('takes trade: the loser loses it all, the winner gains it up to the ceiling', () => {
    const state = take(claimOne(), { kind: 'trade', amount: 3 })
    expect(hand(state, CASH1981).stats.trade).toBe(7)
    expect(hand(state, KARANDRAS1).stats.trade).toBe(LOSER_TRADE - 3)
    expect(onlyClaim(state)).toMatchObject({ remaining: 0 })
    expect(lines(state).at(-1)).toBe('cash1981 takes 3 trade from Karandras1 as loot (0 left)')
    // At the ceiling the winner gains nothing, and the loser still loses the full amount
    const capped = take(withStats(claimOne(), { trade: 27 }), { kind: 'trade', amount: 2 })
    expect(hand(capped, CASH1981).stats.trade).toBe(27)
    expect(hand(capped, KARANDRAS1).stats.trade).toBe(LOSER_TRADE - 2)
  })

  it('refuses trade that is 0, more than 3, or more than the loser has', () => {
    const state = claimOne()
    for (const amount of [0, 4, -1, 1.5]) expect(refusal(state, { kind: 'trade', amount })).toMatch(/Take 1 to 3 trade/)
    const poor = withStats(state, { trade: 2 }, KARANDRAS1)
    expect(refusal(poor, { kind: 'trade', amount: 3 })).toMatch(/Take 1 to 2 trade/)
  })

  it('takes culture: the loser loses it, the winner gains it', () => {
    const state = take(claimOne(), { kind: 'culture', amount: 2 })
    expect(hand(state, CASH1981).stats.culture).toBe(5)
    expect(hand(state, KARANDRAS1).stats.culture).toBe(LOSER_CULTURE - 2)
    expect(refusal(claimOne(), { kind: 'culture', amount: 4 })).toMatch(/Take 1 to 3 culture/)
  })

  it('takes a resource of the kind named, the item picked at random, and names it only privately', () => {
    const before = claimOne()
    const hut = hand(before, KARANDRAS1).items.find((item) => item.kind === 'hut')
    if (hut === undefined) throw new Error('no hut')
    const state = take(before, { kind: 'resource', item: 'hut' })
    expect(hand(state, KARANDRAS1).items.some((item) => item.id === hut.id)).toBe(false)
    expect(hand(state, CASH1981).items.find((item) => item.id === hut.id)).toMatchObject({ ownerId: CASH1981 })
    const entries = state.log.slice(-3)
    expect(entries.map((entry) => entry.publicLog)).toEqual(['', '', 'cash1981 takes a hut from Karandras1 as loot (0 left)'])
    expect(entries[0]?.privateLog).toContain(itemName(hut))
    expect(entries[1]?.privateLog).toContain(itemName(hut))
    // A kind the loser does not hold is refused
    const none = take(claimTwo(), { kind: 'resource', item: 'hut' })
    expect(refusal(none, { kind: 'resource', item: 'hut' })).toMatch(/no hut/)
  })

  it('picks a random card of the kind from several, and the winner keeps it: a hidden taking is never taken back', () => {
    const base = giveCards(claimOne(), KARANDRAS1, 'HUTS', 3)
    const claim = onlyClaim(base)
    const first = take(base, { kind: 'resource', item: 'hut' })
    const gone = (state: GameState): string[] => hand(state, CASH1981).items.filter((item) => item.kind === 'hut').map((item) => item.id)
    expect(gone(first)).toHaveLength(1)
    // No peek and no re-roll: the undo is refused, and the item stays with the winner
    const refused = unwrapErr(undoLootTaking(first, { playerId: CASH1981, claimId: claim.id }))
    expect(refused.kind).toBe('LOOT_UNDO_BLOCKED')
    expect(describeError(refused)).toMatch(/has been seen by the winner: it cannot be taken back/)
    expect(gone(first)).toHaveLength(1)
    expect(onlyClaim(first).remaining).toBe(0)
  })

  it('makes the loser discard a coin of the source the winner names, and gives the winner nothing', () => {
    const state = take(claimOne(), { kind: 'coinDiscard', source: 'pottery' })
    expect(hand(state, KARANDRAS1).stats.coinSources.pottery).toBe(0)
    expect(hand(state, CASH1981).stats.coinSources).toEqual(me(claimOne()).stats.coinSources)
    expect(refusal(claimOne(), { kind: 'coinDiscard', source: 'codeOfLaws' })).toMatch(/no coin on Code of Laws/)
  })

  describe.each(['coinDiscard', 'coinSteal'] as const)('%s with a coin marker in the loser area (issue #456)', (kind) => {
    const marked = () => {
      const claim = claimTwo()
      const sheet = hand(claim, KARANDRAS1).stats.coinSources.sheet
      const placed = withPieceInArea(claim, 'markers/coin1', KARANDRAS1)
      return { ...placed, sheet: sheet + 1 }
    }
    const onBoard = (state: GameState, id: string) => state.board.pieces.some((candidate) => candidate.id === id)

    it('takes the marker off with the Sheet coin, once, and the loot undo gives both back', () => {
      const { state, piece, sheet } = marked()
      expect(hand(state, KARANDRAS1).stats.coinSources.sheet).toBe(sheet)
      const taken = take(state, { kind, source: 'sheet' })
      expect(onBoard(taken, piece.id)).toBe(false)
      expect(hand(taken, KARANDRAS1).stats.coinSources.sheet).toBe(sheet - 1)
      expect(unwrapErr(undoLastBoardChange(taken, CASH1981)).kind).toBe('BOARD_UNDO_ASSISTED')
      const undone = unwrap(undoLootTaking(taken, { playerId: CASH1981, claimId: onlyClaim(taken).id }))
      expect(onBoard(undone, piece.id)).toBe(true)
      expect(hand(undone, KARANDRAS1).stats.coinSources.sheet).toBe(sheet)
      // Nor can the board Undo take the put-back marker off again
      expect(unwrapErr(undoLastBoardChange(undone, CASH1981))).toBeDefined()
    })

    it('keeps the closed claim while the board Undo can still reach the marker removal', () => {
      const { state } = marked()
      const taken = take(state, { kind, source: 'sheet' })
      const first = onlyClaim(taken)
      const closed = unwrap(dismissLoot(taken, { playerId: CASH1981, claimId: first.id }))
      const later = createLootClaim(closed, { winnerId: CASH1981, loserId: KARANDRAS1, source: 'scouts', square: '' }).state
      expect(claimsOf(later).map((claim) => claim.id)).toContain(first.id)
      expect(unwrapErr(undoLastBoardChange(later, CASH1981)).kind).toBe('BOARD_UNDO_ASSISTED')
    })

    it('leaves the marker when the coin comes from another counter', () => {
      const { state, piece } = marked()
      expect(onBoard(take(state, { kind, source: 'pottery' }), piece.id)).toBe(true)
    })
  })

  it('never takes an investment or a coin counter that is not a token', () => {
    const state = withCoins(claimOne(), KARANDRAS1, { bank: 3, greatPeople: 2 })
    expect(refusal(state, { kind: 'coinDiscard', source: 'bank' as never })).toMatch(/no coin/)
  })

  it('takes a free tech limited to what the loser has revealed and the winner has not, as a grant usable at once', () => {
    const state = take(claimTwo(), { kind: 'tech' })
    expect(hand(state, CASH1981).techGrants).toEqual([
      expect.objectContaining({ source: 'Loot', phase: 'ANY', allowedTechNames: ['Pottery'], level: null }),
    ])
    expect(onlyClaim(state).remaining).toBe(0)
    // A tech the winner has revealed is not offered, so with nothing else the effect is refused
    expect(refusal(withRevealedTech(claimTwo(), CASH1981, 'Pottery'), { kind: 'tech' })).toMatch(/no revealed tech/)
  })

  it('lets the winner learn any of the loser\'s revealed techs with the one grant, and takes the grant away with the undo', () => {
    const state = take(withRevealedTech(claimTwo(), KARANDRAS1, 'Writing'), { kind: 'tech' })
    const grant = hand(state, CASH1981).techGrants[0]
    expect([...(grant?.allowedTechNames ?? [])].sort()).toEqual(['Pottery', 'Writing'])
    expect(grant?.level).toBeNull()
    const undone = unwrap(undoLootTaking(state, { playerId: CASH1981, claimId: onlyClaim(state).id }))
    expect(hand(undone, CASH1981).techGrants).toEqual([])
    expect(onlyClaim(undone).remaining).toBe(2)
  })

  it('takes an open resource piece the loser has in their own area, which the winner picks, and puts it in the winner\'s area', () => {
    const { state: placed, piece } = withPieceInArea(claimOne(), 'resources/wheat', KARANDRAS1)
    const options = lootAvailability(placed, onlyClaim(placed))
    expect(options.find((option) => option.kind === 'resourcePiece')).toMatchObject({ cost: 1, pieces: [{ id: piece.id, label: piece.label }] })
    const taken = take(placed, { kind: 'resourcePiece', pieceId: piece.id })
    const areas = playerAreas(taken.board, taken.players)
    const moved = taken.board.pieces.find((candidate) => candidate.id === piece.id)
    expect(areaAt(areas, (moved?.x ?? 0) + (moved?.width ?? 0) / 2, (moved?.y ?? 0) + (moved?.height ?? 0) / 2)?.playerId).toBe(CASH1981)
    expect(onlyClaim(taken).remaining).toBe(0)
    expect(lines(taken).some((line) => line.includes('takes the') && line.includes('resource from Karandras1 as loot'))).toBe(true)
  })

  it('offers no hut or village icon, and no resource piece that is not in the loser\'s area', () => {
    let state = withPieceInArea(claimOne(), 'resources/hut', KARANDRAS1).state
    state = withPieceInArea(state, 'resources/wheat', CASH1981).state
    expect(lootAvailability(state, onlyClaim(state)).some((option) => option.kind === 'resourcePiece')).toBe(false)
    const wheat = state.board.pieces.find((candidate) => candidate.assetId === 'resources/wheat')
    expect(refusal(state, { kind: 'resourcePiece', pieceId: wheat?.id ?? '' })).toMatch(/does not lie in Karandras1's area/)
  })

  it('gives the resource piece back with the undo, where it lay, and takes it back when it was moved by hand already', () => {
    const { state: placed, piece } = withPieceInArea(claimOne(), 'resources/wheat', KARANDRAS1)
    const taken = take(placed, { kind: 'resourcePiece', pieceId: piece.id })
    const claimId = onlyClaim(taken).id
    const back = unwrap(undoLootTaking(taken, { playerId: CASH1981, claimId }))
    const home = back.board.pieces.find((candidate) => candidate.id === piece.id)
    expect({ x: home?.x, y: home?.y }).toEqual({ x: piece.x, y: piece.y })
    expect(onlyClaim(back).remaining).toBe(1)
    // The board Undo of the move put it back already: the loot is given back all the same
    const byBoardUndo = unwrap(undoLastBoardChange(taken, CASH1981))
    expect(unwrap(undoLootTaking(byBoardUndo, { playerId: CASH1981, claimId })).lootClaims?.[0]?.remaining).toBe(1)
    // Spent or removed: refused, and nothing changes
    const gone = { ...taken, board: { ...taken.board, pieces: taken.board.pieces.filter((candidate) => candidate.id !== piece.id) } }
    expect(unwrapErr(undoLootTaking(gone, { playerId: CASH1981, claimId })).kind).toBe('LOOT_UNDO_BLOCKED')
  })

  it('does not offer a tech the loser holds hidden', () => {
    let state = withAmerica(sotTurn())
    state = withStats(state, { trade: 3 }, KARANDRAS1)
    state = unwrap(chooseTech(state, { playerId: KARANDRAS1, techName: 'Pottery' }))
    const after = ended(fight(state, KARANDRAS1, 'cities/bluecity2'), 'attacker')
    expect(lootAvailability(after, onlyClaim(after)).some((option) => option.kind === 'tech')).toBe(false)
  })

  it('takes a culture card of the level named, from the loser to the winner, and calls it only "a culture card" in public', () => {
    const before = claimTwo()
    const state = take(before, { kind: 'cultureCard', level: 'cultureI' })
    expect(hand(state, KARANDRAS1).items.filter((item) => item.kind === 'cultureI')).toHaveLength(1)
    const taken = hand(state, CASH1981).items.filter((item) => item.kind === 'cultureI')
    expect(taken).toHaveLength(1)
    expect(taken[0]?.ownerId).toBe(CASH1981)
    expect(state.log.slice(-1)[0]?.publicLog).toBe('cash1981 takes a culture card from Karandras1 as loot (0 left)')
    expect(refusal(before, { kind: 'cultureCard', level: 'cultureII' })).toMatch(/no culture card of that level/)
  })

  it('refuses a culture card when the winner’s culture hand is over its size', () => {
    let state = claimTwo()
    state = giveCards(state, CASH1981, 'CULTURE_2', 3)
    const error = unwrapErr(takeLoot(state, { playerId: CASH1981, claimId: onlyClaim(state).id, effect: { kind: 'cultureCard', level: 'cultureI' } }))
    expect(error.kind).toBe('CULTURE_HAND_OVER')
    expect(lootAvailability(state, onlyClaim(state)).some((option) => option.kind === 'cultureCard')).toBe(false)
  })

  it('steals a coin onto the winner’s sheet', () => {
    const state = take(claimTwo(), { kind: 'coinSteal', source: 'pottery' })
    expect(hand(state, KARANDRAS1).stats.coinSources.pottery).toBe(0)
    expect(hand(state, CASH1981).stats.coinSources.sheet).toBe(me(claimTwo()).stats.coinSources.sheet + 1)
  })
})

describe('splitting 2 loot', () => {
  it('takes two 1-loot effects, the same one twice too', () => {
    let state = take(claimTwo(), { kind: 'trade', amount: 3 })
    expect(onlyClaim(state).remaining).toBe(1)
    state = take(state, { kind: 'resource', item: 'village' })
    expect(onlyClaim(state).remaining).toBe(0)
    const twice = take(take(claimTwo(), { kind: 'culture', amount: 2 }), { kind: 'culture', amount: 2 })
    expect(hand(twice, CASH1981).stats.culture).toBe(3 + 2 + 2)
    expect(hand(twice, KARANDRAS1).stats.culture).toBe(LOSER_CULTURE - 4)
  })

  it('takes one 2-loot effect', () => {
    const state = take(claimTwo(), { kind: 'coinSteal', source: 'sheet' })
    expect(onlyClaim(state).remaining).toBe(0)
  })

  it('refuses to take more than is left, and a 2-loot effect with 1 left', () => {
    const state = take(claimTwo(), { kind: 'trade', amount: 1 })
    expect(refusal(state, { kind: 'tech' })).toMatch(/takes 2 loot and only 1 is left/)
    const used = take(state, { kind: 'trade', amount: 1 })
    expect(refusal(used, { kind: 'trade', amount: 1 })).toMatch(/no loot left/)
    expect(refusal(claimOne(), { kind: 'coinSteal', source: 'sheet' })).toMatch(/takes 2 loot and only 1 is left/)
  })

  it('lets only the winner take, undo or give up', () => {
    const state = claimOne()
    const id = onlyClaim(state).id
    expect(unwrapErr(takeLoot(state, { playerId: KARANDRAS1, claimId: id, effect: { kind: 'trade', amount: 1 } })).kind).toBe('LOOT_NOT_THE_WINNER')
    expect(unwrapErr(takeLoot(state, { playerId: ITCHI, claimId: id, effect: { kind: 'trade', amount: 1 } })).kind).toBe('LOOT_NOT_THE_WINNER')
    expect(unwrapErr(undoLootTaking(state, { playerId: KARANDRAS1, claimId: id })).kind).toBe('LOOT_NOT_THE_WINNER')
    expect(unwrapErr(dismissLoot(state, { playerId: KARANDRAS1, claimId: id })).kind).toBe('LOOT_NOT_THE_WINNER')
    expect(unwrapErr(takeLoot(state, { playerId: CASH1981, claimId: 'nope', effect: { kind: 'trade', amount: 1 } })).kind).toBe('LOOT_CLAIM_NOT_FOUND')
  })
})

describe('undo and dismiss', () => {
  const effects: readonly LootEffect[] = [
    { kind: 'trade', amount: 3 },
    { kind: 'culture', amount: 2 },
    { kind: 'resource', item: 'village' },
    { kind: 'coinDiscard', source: 'sheet' },
    { kind: 'tech' },
    { kind: 'cultureCard', level: 'cultureI' },
    { kind: 'coinSteal', source: 'pottery' },
  ]

  const undoable = effects.filter((effect) => effect.kind !== 'resource' && effect.kind !== 'cultureCard')

  it.each(undoable.map((effect) => [effect.kind, effect] as const))('taking %s back restores the state exactly', (_name, effect) => {
    const before = claimTwo()
    const taken = take(before, effect)
    const undone = unwrap(undoLootTaking(taken, { playerId: CASH1981, claimId: onlyClaim(before).id }))
    expect(bare(undone)).toEqual(bare(before))
    expect(lines(undone).at(-1)).toMatch(/^cash1981 takes back /)
  })

  it.each([
    ['a village', { kind: 'resource', item: 'village' }],
    ['a culture card', { kind: 'cultureCard', level: 'cultureI' }],
  ] as const)('refuses to take back %s, which the winner has seen, and changes nothing', (_name, effect) => {
    const taken = take(claimTwo(), effect)
    const refused = undoLootTaking(taken, { playerId: CASH1981, claimId: onlyClaim(taken).id })
    expect(unwrapErr(refused).kind).toBe('LOOT_UNDO_BLOCKED')
    expect(describeError(unwrapErr(refused))).toMatch(/has been seen by the winner/)
    // The claim says so, so the panel can disable its button
    expect(toPlayerView(taken, CASH1981).you?.lootClaims[0]?.taken).toEqual([{ effect: effect.kind, cost: effect.kind === 'resource' ? 1 : 2, final: true }])
  })

  it('refuses every earlier taking too once a hidden one is the last: the undo is last taking first', () => {
    const trade = take(claimTwo(), { kind: 'trade', amount: 2 })
    const hidden = take(trade, { kind: 'resource', item: 'hut' })
    expect(unwrapErr(undoLootTaking(hidden, { playerId: CASH1981, claimId: onlyClaim(hidden).id })).kind).toBe('LOOT_UNDO_BLOCKED')
    expect(hand(hidden, CASH1981).stats.trade).toBe(me(trade).stats.trade)
    expect(toPlayerView(hidden, CASH1981).you?.lootClaims[0]?.taken.map((taking) => taking.final)).toEqual([false, true])
    // A hidden taking first and a trade after it: the trade can be taken back, the hidden item stays
    const hiddenFirst = take(take(claimTwo(), { kind: 'resource', item: 'hut' }), { kind: 'trade', amount: 2 })
    const back = unwrap(undoLootTaking(hiddenFirst, { playerId: CASH1981, claimId: onlyClaim(hiddenFirst).id }))
    expect(onlyClaim(back).taken.map((taking) => taking.effect)).toEqual(['resource'])
    expect(unwrapErr(undoLootTaking(back, { playerId: CASH1981, claimId: onlyClaim(back).id })).kind).toBe('LOOT_UNDO_BLOCKED')
  })

  it('is refused for a trade taking when the loser has gained trade up to the ceiling since', () => {
    const taken = take(claimOne(), { kind: 'trade', amount: 3 })
    const claimId = onlyClaim(taken).id
    // Karandras1 has the ceiling of 27: 3 given back must fit
    const full = withStats(taken, { trade: 25 }, KARANDRAS1)
    const refused = unwrapErr(undoLootTaking(full, { playerId: CASH1981, claimId }))
    expect(refused.kind).toBe('LOOT_UNDO_BLOCKED')
    expect(describeError(refused)).toMatch(/Karandras1 has gained trade since/)
    expect(hand(full, KARANDRAS1).stats.trade).toBe(25)
    // At the ceiling exactly it still fits
    const fits = unwrap(undoLootTaking(withStats(taken, { trade: 24 }, KARANDRAS1), { playerId: CASH1981, claimId }))
    expect(hand(fits, KARANDRAS1).stats.trade).toBe(27)
  })

  it('undoes only the last taking and gives its loot back', () => {
    const first = take(claimTwo(), { kind: 'trade', amount: 1 })
    const second = take(first, { kind: 'culture', amount: 1 })
    const undone = unwrap(undoLootTaking(second, { playerId: CASH1981, claimId: onlyClaim(second).id }))
    expect(bare(undone)).toEqual(bare(first))
    expect(onlyClaim(undone).remaining).toBe(1)
  })

  it('is refused when the winner has spent what they took, and changes nothing', () => {
    const taken = take(claimOne(), { kind: 'trade', amount: 3 })
    const spent = withStats(taken, { trade: 0 })
    const error = unwrapErr(undoLootTaking(spent, { playerId: CASH1981, claimId: onlyClaim(spent).id }))
    expect(error.kind).toBe('LOOT_UNDO_BLOCKED')
    const card = take(claimTwo(), { kind: 'cultureCard', level: 'cultureI' })
    const played = cardAway(card)
    expect(unwrapErr(undoLootTaking(played, { playerId: CASH1981, claimId: onlyClaim(played).id })).kind).toBe('LOOT_UNDO_BLOCKED')
  })

  it('is refused for a tech once it was learned with the free grant', () => {
    const taken = take(claimTwo(), { kind: 'tech' })
    const winner = hand(taken, CASH1981)
    const learned = { ...taken, players: taken.players.map((player) => (player.playerId === CASH1981 ? { ...winner, techGrants: winner.techGrants.map((grant) => ({ ...grant, usedFor: 'Pottery' })) } : player)) }
    expect(unwrapErr(undoLootTaking(learned, { playerId: CASH1981, claimId: onlyClaim(learned).id })).kind).toBe('LOOT_UNDO_BLOCKED')
  })

  it('drops a claim with nothing taken when the winner gives up, and keeps one with takings, closed', () => {
    const fresh = claimTwo()
    const dropped = unwrap(dismissLoot(fresh, { playerId: CASH1981, claimId: onlyClaim(fresh).id }))
    expect(claimsOf(dropped)).toEqual([])
    expect(lines(dropped).at(-1)).toBe('cash1981 gives up the 2 loot that was left from Karandras1')
    const partly = take(fresh, { kind: 'trade', amount: 1 })
    const closed = unwrap(dismissLoot(partly, { playerId: CASH1981, claimId: onlyClaim(partly).id }))
    expect(claimsOf(closed)).toHaveLength(1)
    expect(refusal(closed, { kind: 'trade', amount: 1 })).toMatch(/no loot left/)
    // Undoing the taking opens it again
    const reopened = unwrap(undoLootTaking(closed, { playerId: CASH1981, claimId: onlyClaim(closed).id }))
    expect(bare(reopened)).toEqual(bare(fresh))
  })

  it('goes with the battle: undoing the end removes the claim, but is refused while anything was taken', () => {
    const state = claimOne()
    const undone = unwrap(undoEndBattle(state, { playerId: CASH1981 }))
    expect(claimsOf(undone)).toEqual([])
    expect(undone.battle).not.toBeNull()
    const taken = take(state, { kind: 'trade', amount: 1 })
    const refused = unwrapErr(undoEndBattle(taken, { playerId: CASH1981 }))
    expect(refused.kind).toBe('ASSISTED_UNDO_BLOCKED')
    expect(describeError(refused)).toMatch(/taken some of the loot/)
    // Dismissing does not get round it
    const closed = unwrap(dismissLoot(taken, { playerId: CASH1981, claimId: onlyClaim(taken).id }))
    expect(unwrapErr(undoEndBattle(closed, { playerId: CASH1981 })).kind).toBe('ASSISTED_UNDO_BLOCKED')
    // Taking it back, then undoing the end, works
    const empty = unwrap(undoLootTaking(taken, { playerId: CASH1981, claimId: onlyClaim(taken).id }))
    expect(claimsOf(unwrap(undoEndBattle(empty, { playerId: CASH1981 })))).toEqual([])
  })

  it('keeps a used-up claim while the end of its battle can be undone, so the undo stays refused after another claim', () => {
    const taken = take(claimOne(), { kind: 'trade', amount: 1 })
    const first = onlyClaim(taken)
    expect(first.remaining).toBe(0)
    // Another claim is made while the battle is still the one that can be undone (a scout kill)
    const other = createLootClaim(taken, { winnerId: CASH1981, loserId: KARANDRAS1, source: 'scouts', square: 'E4' })
    expect(other.claimId).not.toBeNull()
    expect(claimsOf(other.state).map((claim) => claim.id)).toEqual([first.id, other.claimId])
    const refused = unwrapErr(undoEndBattle(other.state, { playerId: CASH1981 }))
    expect(refused.kind).toBe('ASSISTED_UNDO_BLOCKED')
    expect(describeError(refused)).toMatch(/taken some of the loot/)
    // Closed after takings is kept the same way
    const partly = take(claimTwo(), { kind: 'trade', amount: 1 })
    const closed = unwrap(dismissLoot(partly, { playerId: CASH1981, claimId: onlyClaim(partly).id }))
    const more = createLootClaim(closed, { winnerId: CASH1981, loserId: KARANDRAS1, source: 'scouts', square: 'E4' })
    expect(claimsOf(more.state)).toHaveLength(2)
    expect(unwrapErr(undoEndBattle(more.state, { playerId: CASH1981 })).kind).toBe('ASSISTED_UNDO_BLOCKED')
  })

  it('drops the used-up claim of an earlier battle once a new battle has ended', () => {
    const first = take(claimOne(), { kind: 'trade', amount: 1 })
    const firstId = onlyClaim(first).id
    const second = ended(fight(first, KARANDRAS1), 'attacker')
    expect(claimsOf(second).map((claim) => claim.id)).not.toContain(firstId)
    expect(claimsOf(second)).toHaveLength(1)
    expect(second.endedBattle?.lootClaimId).toBe(onlyClaim(second).id)
  })

  it('a claim made by a scout kill is a plain claim of 1 (phase 2 calls it)', () => {
    const state = withAmerica(sotTurn())
    const made = createLootClaim(state, { winnerId: CASH1981, loserId: KARANDRAS1, source: 'scouts', square: 'C2' })
    expect(made.claimId).toBeNull()
    const rich = createLootClaim(withStats(state, { trade: 2 }, KARANDRAS1), { winnerId: CASH1981, loserId: KARANDRAS1, source: 'scouts', square: 'C2' })
    expect(claimsOf(rich.state)[0]).toMatchObject({ total: 1, source: 'scouts', square: 'C2' })
  })
})

/** The winner's card is gone from the hand (played or discarded), so it cannot be given back. */
function cardAway(state: GameState): GameState {
  const winner = hand(state, CASH1981)
  const kept = winner.items.filter((item) => item.kind !== 'cultureI')
  return { ...state, players: state.players.map((player) => (player.playerId === CASH1981 ? { ...winner, items: kept } : player)) }
}

describe('the Undo of loot taken after Movement', () => {
  const taken = (state: GameState) => toPlayerView(state, CASH1981).you?.lootClaims[0]?.taken[0]

  it('marks a taking made after the winner finished Movement, so it stays in view', () => {
    const state = claimOne()
    const moved = unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: turnStatus(state).currentTurn, upToPhase: 'MOVEMENT' }))
    expect(taken(take(moved, { kind: 'trade', amount: 1 }))?.afterMovement).toBe(true)
  })

  it('counts a taking saved before its turn was recorded as made now, so it can still be undone', () => {
    const state = take(claimOne(), { kind: 'trade', amount: 1 })
    const old: GameState = {
      ...state,
      lootClaims: state.lootClaims!.map((claim) => ({ ...claim, taken: claim.taken.map(({ turnNumber: _, ...taking }) => taking as typeof claim.taken[number]) })),
    }
    const loaded = migrateGameState(old)
    expect(onlyClaim(loaded).taken[0]?.turnNumber).toBe(turnStatus(state).currentTurn)
    expect(undoLootTaking(loaded, { playerId: CASH1981, claimId: onlyClaim(loaded).id }).ok).toBe(true)
  })

  it('leaves a taking made during Movement unmarked', () => {
    expect(taken(take(claimOne(), { kind: 'trade', amount: 1 }))).not.toHaveProperty('afterMovement')
  })
})

describe('what other players see', () => {
  const taken = (): GameState => take(take(claimTwo(), { kind: 'resource', item: 'village' }), { kind: 'resource', item: 'hut' })
  const before = claimTwo()

  it('shows the winner the claim with the open effects, and nobody else any option', () => {
    const winnerView = toPlayerView(before, CASH1981)
    const claim = winnerView.you?.lootClaims[0]
    expect(claim).toMatchObject({ winner: 'cash1981', loser: 'Karandras1', total: 2, remaining: 2, open: true, taken: [] })
    expect(claim?.options.length).toBeGreaterThan(0)
    for (const viewer of [KARANDRAS1, ITCHI]) {
      const view = toPlayerView(before, viewer)
      expect(view.you?.lootClaims).toEqual([])
      expect(view.lootClaims).toEqual([{ id: onlyClaim(before).id, winnerId: CASH1981, loserId: KARANDRAS1, winner: 'cash1981', loser: 'Karandras1', total: 2, remaining: 2, source: 'battle', square: 'City C2', mongolBonus: false }])
      // Other parts of the view say "options" or name techs; the loot parts must not
      const text = JSON.stringify([view.lootClaims, view.you?.lootClaims])
      for (const secret of ['options', 'taken', 'rng', 'Pottery', 'coinSteal', 'cultureCard', 'trade']) expect(text).not.toContain(secret)
    }
  })

  it('never carries the identity of a hidden item taken: not in the public log, not in the views of the loser’s opponents', () => {
    const state = taken()
    const claim = onlyClaim(state)
    const looted = claim.taken.flatMap((taking) => ('item' in taking ? [taking.item] : []))
    expect(looted).toHaveLength(2)
    // The hidden pick of a hut or a village is public as nothing more than its kind
    expect(lines(state).filter((line) => line.includes('as loot'))).toEqual([
      'cash1981 takes a village from Karandras1 as loot (1 left)',
      'cash1981 takes a hut from Karandras1 as loot (0 left)',
    ])
    for (const item of looted) {
      // The draw lines of the game give a card's number in public, so only the loot lines are searched
      const lootLines = JSON.stringify(state.log.filter((entry) => entry.publicLog.includes('as loot')).map((entry) => entry.publicLog))
      expect(lootLines).not.toContain(itemName(item))
      expect(lootLines).not.toContain(`#${item.itemNumber}`)
      // A bystander gets no card of the loser's or the winner's hand, taken or not
      expect(JSON.stringify(toPlayerView(state, ITCHI))).not.toContain(item.id)
    }
    // The loser and the winner read their own private lines, and those name the card
    expect(state.log.some((entry) => entry.playerId === KARANDRAS1 && entry.privateLog.includes(itemName(looted[0] as never)))).toBe(true)
    expect(state.log.some((entry) => entry.playerId === CASH1981 && entry.privateLog.includes(itemName(looted[0] as never)))).toBe(true)
  })

  it('does not show the winner what a hidden item is before it is taken', () => {
    const winnerView = JSON.stringify(toPlayerView(before, CASH1981))
    const claims = JSON.stringify(toPlayerView(before, CASH1981).you?.lootClaims)
    const loserItems = hand(before, KARANDRAS1).items.filter((item) => item.kind === 'hut' || item.kind === 'village' || item.kind === 'cultureI')
    expect(loserItems.length).toBeGreaterThan(0)
    for (const item of loserItems) {
      expect(winnerView).not.toContain(item.id)
      // Resource names are printed on other parts of the view (what an ability costs), so the claim itself is what is searched
      expect(claims).not.toContain(itemName(item))
      expect(claims).not.toContain(`#${item.itemNumber}`)
    }
  })

  it('drops finished loot from the winner’s view once the turn it was taken in is over', () => {
    const state = take(claimOne(), { kind: 'trade', amount: 1 })
    // Turns before this number count as finished for everybody
    const later: GameState = { ...state, chatOrdersStartTurn: 2 }
    expect(toPlayerView(later, CASH1981).you?.lootClaims).toEqual([])
    // It stays in the game, so the end of the battle still cannot be undone over its taking, and the refusals say why
    expect(claimsOf(later)).toHaveLength(1)
    expect(describeError(unwrapErr(undoEndBattle(later, { playerId: CASH1981 })))).toContain('in an earlier turn')
    expect(describeError(unwrapErr(undoLootTaking(later, { playerId: CASH1981, claimId: onlyClaim(later).id })))).toContain('earlier turn')
  })

  it('keeps loot not yet taken in the winner’s view in a later turn, and then until that turn is over', () => {
    const later: GameState = { ...claimOne(), chatOrdersStartTurn: 2 }
    expect(toPlayerView(later, CASH1981).you?.lootClaims).toHaveLength(1)
    const taken = take(later, { kind: 'trade', amount: 1 })
    expect(toPlayerView(taken, CASH1981).you?.lootClaims[0]?.taken).toHaveLength(1)
    expect(toPlayerView({ ...taken, chatOrdersStartTurn: 3 }, CASH1981).you?.lootClaims).toEqual([])
  })

  it('shows a closed or used up claim as nothing left to take', () => {
    const state = take(claimOne(), { kind: 'trade', amount: 1 })
    expect(toPlayerView(state, ITCHI).lootClaims[0]?.remaining).toBe(0)
    expect(toPlayerView(state, CASH1981).you?.lootClaims[0]).toMatchObject({ open: false, options: [], taken: [{ effect: 'trade', cost: 1 }] })
  })
})

describe('the Great Wall', () => {
  const walled = (civ?: string): GameState => withOwnedWonder(richLoser(civ), GREAT_WALL_ASSET_ID, KARANDRAS1)

  it('takes 1 off the loot of a battle the owner loses, which can leave none', () => {
    expect(claimsOf(ended(fight(walled(), KARANDRAS1), 'attacker'))).toEqual([])
    const claim = onlyClaim(ended(fight(walled(), KARANDRAS1, 'cities/bluecity2'), 'attacker'))
    expect(claim.total).toBe(1)
  })

  it('applies before the Mongol bonus, and leaves no bonus when nothing is gained', () => {
    expect(claimsOf(ended(fight(walled('Mongols'), KARANDRAS1), 'attacker'))).toEqual([])
    expect(onlyClaim(ended(fight(walled('Mongols'), KARANDRAS1, 'cities/bluecity2'), 'attacker'))).toMatchObject({ total: 2, mongolBonus: true })
  })

  it('does nothing when its owner wins', () => {
    expect(onlyClaim(ended(fight(walled(), KARANDRAS1), 'defender')).total).toBe(1)
  })
})

describe('a looted hut or village takes its token along (issue #457 follow-up)', () => {
  const owner = (state: GameState, id: string) => {
    const piece = state.board.pieces.find((candidate) => candidate.id === id)!
    return areaAt(playerAreas(state.board, state.players), piece.x + piece.width / 2, piece.y + piece.height / 2)?.playerId
  }

  it.each(['hut', 'village'] as const)('moves the %s token from the loser area to the winner area', (item) => {
    const { state, piece } = withPieceInArea(claimOne(), `resources/${item}`, KARANDRAS1)
    const taken = take(state, { kind: 'resource', item })
    expect(owner(taken, piece.id)).toBe(CASH1981)
  })
})
