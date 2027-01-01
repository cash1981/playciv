/**
 * What loot does to the board (`loot-board.ts`): scouts killed by an army that arrives where they stand alone (issue #420), and
 * the end of a battle between two players on its square (the loser's figures die, a capital that falls is a military victory, a
 * city that is not the capital is razed). cash1981 is Red and attacks, karandras1 is Blue and defends, itchi is Green.
 */

import { describe, expect, it } from 'vitest'

import { initiateUndo, vote } from '../src/actions/undo.js'
import { performAssistedAction } from '../src/assisted.js'
import { withCardInHand } from './assisted-fixture.js'
import { chineseSaveAction, moveArenaUnit, endBattleAction, initiateBattle, killArenaUnit, placeUnitInArena, undoEndBattle } from '../src/actions/arena.js'
import { draw, drawUnitsForBattle } from '../src/actions/draw.js'
import { redoLastBoardChange, undoLastBoardChange } from '../src/actions/board.js'
import { itemName } from '../src/item.js'
import { chooseTech, discardItem, revealTech } from '../src/actions/player.js'
import { travelFigureCollecting } from '../src/actions/token-collection.js'
import { travelGroup } from '../src/actions/travel-group.js'
import type { BoardPiece } from '../src/board.js'
import { describeError } from '../src/errors.js'
import type { LootClaim } from '../src/loot.js'
import { createLootClaim, dismissLoot, endedBattlesInPlay, takeLoot, undoLootTaking } from '../src/loot.js'
import { openPhaseOf } from '../src/sot.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState } from '../src/state.js'
import { findPlayer, toPlayerView } from '../src/state.js'

import { coverMap } from './cover-map.js'
import { withCivilization, withStats } from './culture-advance-fixture.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1 } from './fixture.js'
import { me, put, sotTurn } from './sot-fixture.js'
import { FORTIFICATION_ASSET_ID } from '../src/disband.js'
import { cityDefenceOf } from '../src/city-defence.js'
import { cityCenterCells } from '../src/blockade.js'
import type { CivItem } from '../src/item.js'
import { settleVictory } from '../src/victory.js'

/** The loser holds this, so there is something to loot unless a test empties it. */
const LOSER_TRADE = 6

/** The whole map explored, a 4-movement army for everyone, and karandras1 with trade to lose. */
function base(civ = 'Japanese'): GameState {
  const state = coverMap(sotTurn({ civ }))
  const stocked = withStats(state, { trade: LOSER_TRADE, culture: 5 }, KARANDRAS1)
  return { ...stocked, players: stocked.players.map((player) => ({ ...player, stats: { ...player.stats, mvmt: '4', stacking: 3 } })) }
}

const find = (state: GameState, assetId: string): BoardPiece => {
  const found = state.board.pieces.find((candidate) => candidate.assetId === assetId)
  if (found === undefined) throw new Error(`no ${assetId}`)
  return found
}
const count = (state: GameState, assetId: string): number => state.board.pieces.filter((candidate) => candidate.assetId === assetId).length
const claimsOf = (state: GameState): readonly LootClaim[] => state.lootClaims ?? []
const lines = (state: GameState): string[] => state.log.map((entry) => entry.publicLog)
const cell = { column: 2, row: 1 }

/** Red army on B2 (1,1), a Blue scout on C2 (2,1). */
const scoutScene = (civ?: string): GameState => put(put(base(civ), CASH1981, 'figures/redarmy', 1, 1), KARANDRAS1, 'figures/bluescout', cell.column, cell.row)

const march = (state: GameState, assetId = 'figures/redarmy') =>
  travelFigureCollecting(state, { playerId: CASH1981, pieceId: find(state, assetId).id, column: cell.column, row: cell.row })

// ---------------------------------------------------------------------------
// Scouts alone
// ---------------------------------------------------------------------------

describe('an army that arrives where enemy scouts stand alone', () => {
  it('kills them at once with no battle, and its player gets 1 loot as the winner', () => {
    const before = scoutScene()
    const after = unwrap(march(before))
    expect(after.battle).toBeNull()
    expect(count(after, 'figures/bluescout')).toBe(0)
    // The move ended there
    expect(find(after, 'figures/redarmy').movement?.locked).toBe(true)
    const [claim, ...rest] = claimsOf(after)
    expect(rest).toEqual([])
    expect(claim).toMatchObject({ winnerId: CASH1981, loserId: KARANDRAS1, total: 1, remaining: 1, source: 'scouts', square: 'C2', mongolBonus: false })
    expect(lines(after)).toContain('cash1981 killed 1 scout of Karandras1 on C2: no battle')
    expect(lines(after).some((line) => line.includes('gains 1 loot on C2 from Karandras1'))).toBe(true)
  })

  it('writes the kill into the board history entries, one group with the move, with the log counted into the last', () => {
    const after = unwrap(march(scoutScene()))
    const history = after.board.history
    const move = history.at(-2)
    const removal = history.at(-1)
    expect(removal?.change.kind).toBe('remove')
    expect(removal?.change.kind === 'remove' ? removal.change.piece.assetId : '').toBe('figures/bluescout')
    expect(move?.group).toBeDefined()
    expect(removal?.group).toBe(move?.group)
    expect(removal?.logLength).toBe(after.log.length)
    // The scouts go back to the owner's supply by leaving the board: it is the pieces the board does not hold
    expect(after.startedLoot).toHaveLength(1)
  })

  it('gives the Mongols 2 loot (1 and the bonus for attacking)', () => {
    const after = unwrap(march(scoutScene('Mongols')))
    expect(claimsOf(after)[0]).toMatchObject({ total: 2, mongolBonus: true })
  })

  it('kills the scouts and makes no claim when the loser has nothing to take', () => {
    const poor = withStats(scoutScene(), { trade: 0, culture: 0 }, KARANDRAS1)
    const after = unwrap(march(poor))
    expect(count(after, 'figures/bluescout')).toBe(0)
    expect(claimsOf(after)).toEqual([])
    expect(lines(after)).toContain('cash1981 gets no loot: Karandras1 has nothing to take')
  })

  it('makes one claim for each owner when scouts of two players stand on the square', () => {
    const state = put(scoutScene(), ITCHI, 'figures/greenscout', cell.column, cell.row)
    const poorItchi = withStats(state, { trade: 2, culture: 0 }, ITCHI)
    const after = unwrap(march(poorItchi))
    expect(count(after, 'figures/bluescout') + count(after, 'figures/greenscout')).toBe(0)
    expect(claimsOf(after).map((claim) => claim.loserId).sort()).toEqual([ITCHI, KARANDRAS1].sort())
    expect(after.startedLoot?.[0]?.kills).toHaveLength(2)
  })

  it('keeps today\'s battle for a square with an army, or an army and scouts, and kills nothing', () => {
    const mixed = put(put(scoutScene(), KARANDRAS1, 'figures/bluearmy', cell.column, cell.row), KARANDRAS1, 'figures/bluescout', cell.column, cell.row)
    const after = unwrap(march(mixed))
    expect(after.battle).toMatchObject({ attacker: { playerId: CASH1981 }, defender: { playerId: KARANDRAS1 } })
    expect(count(after, 'figures/bluescout')).toBe(2)
    expect(claimsOf(after)).toEqual([])
    expect(after.startedLoot).toBeUndefined()
  })

  it('makes no claim for a move onto an empty square', () => {
    const empty = unwrap(travelFigureCollecting(put(base(), CASH1981, 'figures/redarmy', 1, 1), { playerId: CASH1981, pieceId: find(put(base(), CASH1981, 'figures/redarmy', 1, 1), 'figures/redarmy').id, column: 2, row: 1 }))
    expect(claimsOf(empty)).toEqual([])
  })

  it('kills scouts alone although a battle between anyone is on: they need no battle', () => {
    const busy = unwrap(initiateBattle(scoutScene(), { initiatorId: KARANDRAS1, opponentId: ITCHI }))
    const after = unwrap(march(busy))
    expect(count(after, 'figures/bluescout')).toBe(0)
    expect(after.battle?.attacker).toMatchObject({ playerId: KARANDRAS1 })
    expect(claimsOf(after)).toHaveLength(1)
    expect(claimsOf(after)[0]).toMatchObject({ winnerId: CASH1981, loserId: KARANDRAS1, source: 'scouts' })
    expect(after.startedLoot).toHaveLength(1)
  })

  it('kills them again on a Redo while a battle is on, as the move did', () => {
    const killed = unwrap(march(scoutScene()))
    const undone = unwrap(undoLastBoardChange(killed, CASH1981))
    const busy = unwrap(initiateBattle(undone, { initiatorId: KARANDRAS1, opponentId: ITCHI }))
    const redone = unwrap(redoLastBoardChange(busy, CASH1981))
    expect(count(redone, 'figures/bluescout')).toBe(0)
    expect(claimsOf(redone)).toHaveLength(1)
    expect(redone.battle).not.toBeNull()
  })

  it('kills them for the lead army of a group, and only once', () => {
    // A scout cannot enter their square, so the group is two armies: the first moves with no battle of its own, the lead kills
    const state = put(scoutScene(), CASH1981, 'figures/redarmy', 1, 1)
    const [first, second] = state.board.pieces.filter((piece) => piece.assetId === 'figures/redarmy') as [BoardPiece, BoardPiece]
    const after = unwrap(travelGroup(state, { playerId: CASH1981, pieceIds: [first.id, second.id], column: cell.column, row: cell.row, route: [cell] }))
    expect(count(after, 'figures/bluescout')).toBe(0)
    expect(claimsOf(after)).toHaveLength(1)
    // Every entry of the group has one group id
    const groups = new Set(after.board.history.slice(-3).map((entry) => entry.group))
    expect(groups.size).toBe(1)
    expect(after.board.history.at(-1)?.logLength).toBe(after.log.length)
  })

  it('does not kill them for a scout that moves, which cannot enter their square', () => {
    const state = put(put(base(), CASH1981, 'figures/redscout', 1, 1), KARANDRAS1, 'figures/bluescout', cell.column, cell.row)
    expect(march(state, 'figures/redscout').ok).toBe(false)
  })
})

describe('the Undo and Redo of a move that killed scouts', () => {
  it('puts the scouts back and removes the claim, in one Undo', () => {
    const before = scoutScene()
    const after = unwrap(march(before))
    const undone = unwrap(undoLastBoardChange(after, CASH1981))
    expect(undone.board.pieces).toEqual(before.board.pieces)
    expect(claimsOf(undone)).toEqual([])
    expect(undone.board.history).toHaveLength(before.board.history.length)
    expect(lines(undone).at(-1)).toContain('took the move back: 1 scout of Karandras1 on C2 is back and the loot is gone')
    // The record stays for a Redo, never as a live kill
    expect(undone.startedLoot?.[0]?.undone).toBe(true)
  })

  it('kills the scouts again and gives the claim again on a Redo', () => {
    const after = unwrap(march(scoutScene()))
    const redone = unwrap(redoLastBoardChange(unwrap(undoLastBoardChange(after, CASH1981)), CASH1981))
    expect(count(redone, 'figures/bluescout')).toBe(0)
    expect(claimsOf(redone)).toHaveLength(1)
    expect(claimsOf(redone)[0]).toMatchObject({ winnerId: CASH1981, loserId: KARANDRAS1, total: 1, remaining: 1 })
    expect(redone.board.pieces.map((piece) => piece.id).sort()).toEqual(after.board.pieces.map((piece) => piece.id).sort())
    expect(redone.startedLoot).toHaveLength(1)
    expect(redone.startedLoot?.[0]?.undone).toBeUndefined()
    // and it can be undone again
    const again = unwrap(undoLastBoardChange(redone, CASH1981))
    expect(count(again, 'figures/bluescout')).toBe(1)
    expect(claimsOf(again)).toEqual([])
  })

  it('refuses the Undo while the winner has taken any of the loot, and works once the taking is undone', () => {
    const after = unwrap(march(scoutScene()))
    const claim = claimsOf(after)[0] as LootClaim
    const taken = unwrap(takeLoot(after, { playerId: CASH1981, claimId: claim.id, effect: { kind: 'trade', amount: 2 } }))
    const refused = unwrapErr(undoLastBoardChange(taken, CASH1981))
    expect(refused.kind).toBe('ASSISTED_UNDO_BLOCKED')
    expect(describeError(refused)).toMatch(/taken some of the loot/)
    // Nothing changed
    expect(count(taken, 'figures/bluescout')).toBe(0)
    const given = unwrap(undoLootTaking(taken, { playerId: CASH1981, claimId: claim.id }))
    expect(unwrap(undoLastBoardChange(given, CASH1981)).board.pieces.filter((piece) => piece.assetId === 'figures/bluescout')).toHaveLength(1)
    // A claim that was given up after a taking stays and refuses too
    const dismissed = unwrap(dismissLoot(taken, { playerId: CASH1981, claimId: claim.id }))
    expect(undoLastBoardChange(dismissed, CASH1981).ok).toBe(false)
  })

  it('keeps refusing the Undo of a kill whose claim was used up, after a later kill made another claim', () => {
    // Two kills by two armies; the first claim is taken in full, the second kill is undone, and the first still refuses
    const scene = put(put(scoutScene(), CASH1981, 'figures/redarmy', 1, 3), KARANDRAS1, 'figures/bluescout', 2, 3)
    // `march` moves the first red army; the second one is moved by hand below
    const firstArmy = find(scene, 'figures/redarmy')
    const first = unwrap(march(scene))
    const firstClaim = claimsOf(first)[0] as LootClaim
    const taken = unwrap(takeLoot(first, { playerId: CASH1981, claimId: firstClaim.id, effect: { kind: 'trade', amount: 1 } }))
    expect(claimsOf(taken)[0]?.remaining).toBe(0)
    const secondArmy = taken.board.pieces.find((piece) => piece.assetId === 'figures/redarmy' && piece.id !== firstArmy.id) as BoardPiece
    const second = unwrap(travelFigureCollecting(taken, { playerId: CASH1981, pieceId: secondArmy.id, column: 2, row: 3 }))
    // The used-up claim is still there next to the new one
    expect(claimsOf(second).map((claim) => claim.id)).toContain(firstClaim.id)
    expect(claimsOf(second)).toHaveLength(2)
    // The second kill has nothing taken: its Undo works and takes its claim away; the first claim stays
    const secondUndone = unwrap(undoLastBoardChange(second, CASH1981))
    expect(claimsOf(secondUndone).map((claim) => claim.id)).toEqual([firstClaim.id])
    const refused = unwrapErr(undoLastBoardChange(secondUndone, CASH1981))
    expect(refused.kind).toBe('ASSISTED_UNDO_BLOCKED')
    expect(describeError(refused)).toMatch(/taken some of the loot/)
    expect(count(secondUndone, 'figures/bluescout')).toBe(1)
  })

  it('keeps the claim of an earlier battle while a battle that replaced it is on, so undoing the new battle\'s move cannot lift the refusal', () => {
    // Battle A is won and its loot is taken in full
    const fought = ended(fight(base(), KARANDRAS1, { at: true }), 'attacker')
    const claimA = claimsOf(fought)[0] as LootClaim
    const taken = unwrap(takeLoot(fought, { playerId: CASH1981, claimId: claimA.id, effect: { kind: 'trade', amount: 1 } }))
    expect(claimsOf(taken)[0]?.remaining).toBe(0)
    // A red army moves onto a blue army: battle B starts and replaces the ended battle A
    let scene = put(put(taken, CASH1981, 'figures/redarmy', 4, 4), KARANDRAS1, 'figures/bluearmy', 5, 4)
    scene = put(put(scene, CASH1981, 'figures/redarmy', 4, 6), ITCHI, 'figures/greenscout', 5, 6)
    scene = withStats(scene, { trade: 3, culture: 0 }, ITCHI)
    const mover = scene.board.pieces.filter((piece) => piece.assetId === 'figures/redarmy').at(-2) as BoardPiece
    const killer = scene.board.pieces.filter((piece) => piece.assetId === 'figures/redarmy').at(-1) as BoardPiece
    const battleB = unwrap(travelFigureCollecting(scene, { playerId: CASH1981, pieceId: mover.id, column: 5, row: 4 }))
    expect(battleB.battle).not.toBeNull()
    expect(battleB.endedBattle).toBeNull()
    // While B is on, another army kills lone scouts: a claim is made, and the used-up claim of A must not be pruned
    const killed = unwrap(travelFigureCollecting(battleB, { playerId: CASH1981, pieceId: killer.id, column: 5, row: 6 }))
    expect(claimsOf(killed).map((claim) => claim.loserId).sort()).toEqual([ITCHI, KARANDRAS1].sort())
    // Undo the scout move, then the move that started B: the ended battle A is back and its undo is still refused
    const scoutsBack = unwrap(undoLastBoardChange(killed, CASH1981))
    const callOff = unwrap(undoLastBoardChange(scoutsBack, CASH1981))
    expect(callOff.battle).toBeNull()
    expect(callOff.endedBattle?.lootClaimId).toBe(claimA.id)
    const refused = unwrapErr(undoEndBattle(callOff, { playerId: CASH1981 }))
    expect(refused.kind).toBe('ASSISTED_UNDO_BLOCKED')
    expect(describeError(refused)).toMatch(/taken some of the loot/)
  })

  it('drops the claim of a scout kill whose move can no longer be undone (its phase ended) when another claim is made', () => {
    const first = unwrap(march(scoutScene()))
    const claim = claimsOf(first)[0] as LootClaim
    const taken = unwrap(takeLoot(first, { playerId: CASH1981, claimId: claim.id, effect: { kind: 'trade', amount: 1 } }))
    // While the move can be undone the used-up claim stays, next to a new one
    const second = put(put(taken, CASH1981, 'figures/redarmy', 1, 3), ITCHI, 'figures/greenscout', 2, 3)
    const itchi = withStats(second, { trade: 2 }, ITCHI)
    const army = itchi.board.pieces.filter((piece) => piece.assetId === 'figures/redarmy').at(-1) as BoardPiece
    const kept = unwrap(travelFigureCollecting(itchi, { playerId: CASH1981, pieceId: army.id, column: 2, row: 3 }))
    expect(claimsOf(kept).map((c) => c.id)).toContain(claim.id)
    // The phase ends: the board Undo can no longer take the first kill back, so its claim goes when another is made
    const sealed = unwrap(markPhasesDone(taken, { playerId: CASH1981, turnNumber: 1, upToPhase: 'MOVEMENT' }))
    expect(sealed.board.history.at(-1)?.phaseEnded).toBe(true)
    const later = put(put(sealed, CASH1981, 'figures/redarmy', 1, 3), ITCHI, 'figures/greenscout', 2, 3)
    const laterArmy = later.board.pieces.filter((piece) => piece.assetId === 'figures/redarmy').at(-1) as BoardPiece
    const after = unwrap(travelFigureCollecting(withStats(later, { trade: 2 }, ITCHI), { playerId: CASH1981, pieceId: laterArmy.id, column: 2, row: 3 }))
    expect(claimsOf(after).map((c) => c.id)).not.toContain(claim.id)
    expect(claimsOf(after)).toHaveLength(1)
    expect(toPlayerView(after, CASH1981).you?.lootClaims.map((c) => c.id)).not.toContain(claim.id)
    expect(after.startedLoot?.some((record) => record.claimIds.includes(claim.id))).toBe(false)
  })

  it('takes a group move back together and brings it all again on a Redo', () => {
    const state = put(scoutScene(), CASH1981, 'figures/redarmy', 1, 1)
    const [first, second] = state.board.pieces.filter((piece) => piece.assetId === 'figures/redarmy') as [BoardPiece, BoardPiece]
    const after = unwrap(travelGroup(state, { playerId: CASH1981, pieceIds: [first.id, second.id], column: cell.column, row: cell.row, route: [cell] }))
    const undone = unwrap(undoLastBoardChange(after, CASH1981))
    expect(undone.board.pieces).toEqual(state.board.pieces)
    expect(claimsOf(undone)).toEqual([])
    const redone = unwrap(redoLastBoardChange(undone, CASH1981))
    expect(count(redone, 'figures/bluescout')).toBe(0)
    expect(claimsOf(redone)).toHaveLength(1)
    // And the taking in a group refuses the Undo of the whole group
    const claim = claimsOf(after)[0] as LootClaim
    const taken = unwrap(takeLoot(after, { playerId: CASH1981, claimId: claim.id, effect: { kind: 'culture', amount: 1 } }))
    expect(unwrapErr(undoLastBoardChange(taken, CASH1981)).kind).toBe('ASSISTED_UNDO_BLOCKED')
  })

  it('does not give the loot again when the Redo finds the army gone or the loser with nothing', () => {
    const after = unwrap(march(scoutScene()))
    const undone = unwrap(undoLastBoardChange(after, CASH1981))
    const poor = withStats(undone, { trade: 0, culture: 0 }, KARANDRAS1)
    const redone = unwrap(redoLastBoardChange(poor, CASH1981))
    expect(count(redone, 'figures/bluescout')).toBe(0)
    expect(claimsOf(redone)).toEqual([])
  })
})

describe('what the players can see of a scout kill', () => {
  it('shows nobody the record, the loser\'s hand or the winner\'s options but the winner', () => {
    const rich = draw(scoutScene(), { playerId: KARANDRAS1, sheetName: 'HUTS', confirmedOutOfTurn: true })
    const state = unwrap(march(unwrap(rich)))
    const hut = findPlayer(state, KARANDRAS1)?.items.find((item) => item.kind === 'hut')
    expect(hut).toBeDefined()
    for (const viewer of [CASH1981, KARANDRAS1, ITCHI]) {
      const view = JSON.stringify(toPlayerView(state, viewer))
      expect(view).not.toContain('startedLoot')
      expect(view).not.toContain('"rng"')
      if (viewer !== KARANDRAS1) expect(view).not.toContain(hut?.id ?? 'missing')
    }
    // Only the winner sees the options; the loser and a bystander see the summary
    expect(toPlayerView(state, CASH1981).you?.lootClaims).toHaveLength(1)
    expect(toPlayerView(state, KARANDRAS1).you?.lootClaims).toEqual([])
    expect(toPlayerView(state, ITCHI).you?.lootClaims).toEqual([])
    expect(JSON.stringify(toPlayerView(state, ITCHI).lootClaims)).not.toContain('options')
    expect(toPlayerView(state, ITCHI).lootClaims).toHaveLength(1)
  })
})

// ---------------------------------------------------------------------------
// The end of a battle between players
// ---------------------------------------------------------------------------

/**
 * A battle between cash1981 (attacker, 20 health) and `opponent` (6 health), nothing killed yet. With `city` that city of Blue
 * stands on C2 and cash1981's army on its centre, so the battle is for the city; otherwise `at` puts the two armies on one square.
 */
function fight(state: GameState, opponent: 'barbarians' | string, where: { readonly city?: string; readonly at?: boolean }, force = 2): GameState {
  let next = state
  const prepare = (playerId: string): GameState => {
    let drawn = next
    for (let i = 0; i < force; i++) drawn = unwrap(draw(drawn, { playerId, sheetName: 'INFANTRY', confirmedOutOfTurn: true }))
    return unwrap(drawUnitsForBattle(drawn, { playerId, numberOfDraws: force }))
  }
  if (where.city !== undefined) {
    next = put(next, KARANDRAS1, where.city, cell.column, cell.row)
    next = put(next, CASH1981, 'figures/redarmy', cell.column, cell.row)
  } else if (where.at === true) {
    next = put(next, CASH1981, 'figures/redarmy', 1, 1)
    next = put(next, KARANDRAS1, 'figures/bluearmy', 1, 1)
  }
  next = prepare(CASH1981)
  if (opponent !== 'barbarians') next = prepare(opponent)
  next = unwrap(initiateBattle(next, { initiatorId: CASH1981, opponentId: opponent }))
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

describe('the winner’s army losses', () => {
  function stack(dead: number, armies = 3, civ = 'Japanese', village = false, alive = 1): GameState {
    let state = base(civ)
    for (let i = 0; i < armies; i++) state = put(state, CASH1981, 'figures/redarmy', 1, 1)
    if (!village) state = put(state, KARANDRAS1, 'figures/bluearmy', 1, 1)
    else state = { ...state, pendingConquests: [{ kind: 'village', playerId: CASH1981, pieceId: find(state, 'figures/redarmy').id, column: 1, row: 1, square: 'B2' }] }
    state = fight(state, village ? 'barbarians' : KARANDRAS1, {}, dead + alive)
    for (const unit of state.battle!.arena.filter((u) => u.side === 'attacker').slice(0, dead)) {
      state = unwrap(killArenaUnit(state, { playerId: CASH1981, arenaUnitId: unit.id }))
    }
    return state
  }

  const play = (state: GameState, name = 'Florence Nightingale', playerId = CASH1981, requestId = 'save') => {
    // A second play takes the card played before off the pile, as if the deck had brought it round again
    const used = state.items.some((item) => 'name' in item && item.name === name)
      ? undefined
      : state.discardedItems.find((item) => 'name' in item && item.name === name)
    const deck = used === undefined ? state : { ...state, items: [...state.items, used], discardedItems: state.discardedItems.filter((item) => item !== used) }
    // An undone play has put the card back in the hand
    const inHand = findPlayer(state, playerId)?.items.find((item) => 'name' in item && item.name === name)
    const held = inHand === undefined ? withCardInHand(deck, name, playerId) : { state, itemId: inHand.id }
    return unwrap(performAssistedAction(held.state, {
      playerId, action: 'playCard', requestId, at: '2026-12-15T12:00:00.000Z', payload: { itemId: held.itemId, targets: [] },
    }))
  }

  it.each([[0, 3], [1, 3], [2, 2], [3, 2], [4, 1]] as const)('leaves the right stack after %i deaths', (dead, left) => {
    const before = stack(dead)
    const after = ended(before, 'attacker')
    expect(count(after, 'figures/redarmy')).toBe(left)
    expect(count(after, 'figures/bluearmy')).toBe(0)
    const back = unwrap(undoEndBattle(after, { playerId: CASH1981 }))
    expect(back.board.pieces).toEqual(before.board.pieces)
    expect(count(unwrap(endBattleAction(back, { playerId: CASH1981 })), 'figures/redarmy')).toBe(left)
  })

  it('never takes the last local army, a scout, or an army elsewhere', () => {
    const before = put(put(stack(4, 2), CASH1981, 'figures/redscout', 1, 1), CASH1981, 'figures/redarmy', 5, 5)
    const after = ended(before, 'attacker')
    expect(count(after, 'figures/redarmy')).toBe(2)
    expect(count(after, 'figures/redscout')).toBe(1)
    expect(after.board.pieces).toContainEqual(before.board.pieces.at(-1))
    expect(after.board.history.at(-1)?.battleEnd).toBe(true)
    expect(lines(after)).toContain('cash1981 loses 1 army on B2 for 4 killed units')
  })

  it('charges a winning defender even when the attacker ends the battle', () => {
    const before = put(fight(base(), KARANDRAS1, { at: true }), KARANDRAS1, 'figures/bluearmy', 1, 1)
    const after = ended(killSide(before, 'defender'), 'defender')
    expect(count(after, 'figures/bluearmy')).toBe(1)
    expect(count(after, 'figures/redarmy')).toBe(0)
  })

  it('counts a replaced casualty once, and a revived casualty no longer', () => {
    const before = stack(2)
    const [dead, , mover] = before.battle!.arena
    const moved = unwrap(moveArenaUnit(before, { playerId: CASH1981, arenaUnitId: mover!.id, position: dead!.position }))
    expect(moved.battle!.departedUnits).toHaveLength(1)
    expect(count(ended(moved, 'attacker'), 'figures/redarmy')).toBe(2)
    const revived = unwrap(killArenaUnit(before, { playerId: CASH1981, arenaUnitId: dead!.id }))
    expect(count(ended(revived, 'attacker'), 'figures/redarmy')).toBe(3)
  })

  it('uses the confirmed village and leaves an ambiguous field alone', () => {
    const village = ended(stack(2, 3, 'Japanese', true), 'attacker')
    expect(count(village, 'figures/redarmy')).toBe(2)
    expect(village.conquestOffers).toHaveLength(1)
    const unclear = put(put(stack(2), CASH1981, 'figures/redarmy', 5, 5), KARANDRAS1, 'figures/bluearmy', 5, 5)
    expect(ended(unclear, 'attacker').board.pieces).toEqual(unclear.board.pieces)
  })

  it('spares saved units, not units with a general who only deals wounds', () => {
    expect(count(ended(play(stack(2)), 'attacker'), 'figures/redarmy')).toBe(3)
    expect(count(ended(play(stack(2), 'Georgy Zhukov'), 'attacker'), 'figures/redarmy')).toBe(2)
  })

  it('returns only the winner’s losses on a late save, once even on undo', () => {
    const before = stack(4)
    const after = ended(before, 'attacker')
    expect(count(play(after, 'Florence Nightingale', KARANDRAS1), 'figures/redarmy')).toBe(1)
    const saved = play(after)
    expect(count(saved, 'figures/redarmy')).toBe(3)
    expect(count(saved, 'figures/bluearmy')).toBe(0)
    const back = unwrap(undoEndBattle(saved, { playerId: CASH1981 }))
    expect(back.board.pieces).toEqual(before.board.pieces)
    expect(count(unwrap(endBattleAction(back, { playerId: CASH1981 })), 'figures/redarmy')).toBe(3)
  })

  it('only returns the difference when some cards have left the pile', () => {
    const after = ended(stack(4), 'attacker')
    const gone = after.endedBattle!.killedDiscarded!.filter((c) => c.ownerId === CASH1981).slice(0, 2)
    const saved = play({ ...after, discardedItems: after.discardedItems.filter((c) => !gone.some((g) => g.cardId === c.id)) })
    expect(count(saved, 'figures/redarmy')).toBe(2)
  })

  const undoSave = (state: GameState) => {
    const logId = state.log.find((line) => line.assistedActionId === 'save')!.id
    const start = unwrap(initiateUndo(state, { playerId: CASH1981, logId }))
    return [KARANDRAS1, ITCHI, CHUL].reduce((next, playerId) =>
      unwrap(vote(next, { playerId, logId, vote: true, at: '2026-12-15T12:01:00.000Z' })), start)
  }

  it('keeps a save that spared an army tied to End battle even after the saved cards leave the hand', () => {
    const discardSaved = (armies: number) => {
      const after = ended(play(stack(2, armies)), 'attacker')
      return after.endedBattle!.battle.arena.filter((unit) => unit.saved).reduce((next, { unit }) =>
        unwrap(discardItem(next, { playerId: CASH1981, sheetName: 'INFANTRY', itemNumber: unit.itemNumber, name: itemName(unit) })), after)
    }
    expect(() => undoSave(discardSaved(2))).toThrow(/Undo End battle first/)
    expect(() => undoSave(discardSaved(1))).not.toThrow()
  })

  it('requires Undo End battle before undoing a save that put flags back', () => {
    const saved = play(ended(stack(2), 'attacker'))
    expect(() => undoSave(saved)).toThrow(/Undo End battle first/)
    const reopened = unwrap(undoEndBattle(saved, { playerId: CASH1981 }))
    expect(count(unwrap(endBattleAction(undoSave(reopened), { playerId: CASH1981 })), 'figures/redarmy')).toBe(2)
  })

  it('never creates an extra army when the freed place in supply has been used', () => {
    let after = ended(stack(2, 2), 'attacker')
    for (let i = 0; i < 5; i++) after = put(after, CASH1981, 'figures/redarmy', 6 + (i % 3), 6 + Math.floor(i / 3))
    expect(unwrapErr(undoEndBattle(after, { playerId: CASH1981 })).kind).toBe('ASSISTED_UNDO_BLOCKED')
    expect(() => play(after)).toThrow(/supply/)
  })

  it('does not recover a capped loss if two casualties still remain', () => {
    const after = ended(stack(4, 2), 'attacker')
    const gone = after.endedBattle!.killedDiscarded!.filter((c) => c.ownerId === CASH1981).slice(0, 2)
    const saved = play({ ...after, discardedItems: after.discardedItems.filter((c) => !gone.some((g) => g.cardId === c.id)) })
    expect(count(saved, 'figures/redarmy')).toBe(1)
  })

  it('remembers a capped partial recovery, so a later recovery returns the army', () => {
    const after = ended(stack(4, 2), 'attacker')
    const gone = after.endedBattle!.killedDiscarded!.filter((c) => c.ownerId === CASH1981).slice(0, 2)
    const goneCards = after.discardedItems.filter((c) => gone.some((g) => g.cardId === c.id))
    const partial = play({ ...after, discardedItems: after.discardedItems.filter((c) => !goneCards.includes(c)) })
    expect(count(partial, 'figures/redarmy')).toBe(1)
    expect(partial.endedBattle!.winnerLosses?.killed).toBe(2)
    const back = { ...partial, discardedItems: [...partial.discardedItems, ...goneCards] }
    const rest = play(back, 'Florence Nightingale', CASH1981, 'save2')
    expect(count(rest, 'figures/redarmy')).toBe(2)
    // The first save is in the count that let the army return
    expect(() => undoSave(rest)).toThrow(/ASSISTED_UNDO_BLOCKED/)
    // Undone on its own it counts its casualties again
    const undone = undoSave(back)
    expect(undone.endedBattle!.winnerLosses?.killed).toBe(4)
    expect(count(play(undone, 'Florence Nightingale', CASH1981, 'save2'), 'figures/redarmy')).toBe(2)
  })

  it('counts a capped in-combat save again when it is undone after its cards left the hand', () => {
    let before = play(stack(2, 3, 'Japanese', false, 5))
    for (const unit of before.battle!.arena.filter((u) => u.side === 'attacker' && !u.killed).slice(0, 4)) {
      before = unwrap(killArenaUnit(before, { playerId: CASH1981, arenaUnitId: unit.id }))
    }
    const after = ended(before, 'attacker')
    expect(count(after, 'figures/redarmy')).toBe(1)
    const discarded = after.endedBattle!.battle.arena.filter((unit) => unit.saved).reduce((next, { unit }) =>
      unwrap(discardItem(next, { playerId: CASH1981, sheetName: 'INFANTRY', itemNumber: unit.itemNumber, name: itemName(unit) })), after)
    const undone = undoSave(discarded)
    expect(undone.endedBattle!.winnerLosses?.killed).toBe(6)
    // The four settlement discards come back; two casualties still cost one army
    expect(count(play(undone, 'Florence Nightingale', CASH1981, 'save2'), 'figures/redarmy')).toBe(2)
  })

  it('does not count a Chinese save again when Nightingale recovers one of the other two cards', () => {
    const after = ended(stack(3, 2, 'Chinese'), 'attacker')
    const [chosen, gone] = after.endedBattle!.battle.arena
    const saved = unwrap(chineseSaveAction(after, { playerId: CASH1981, arenaUnitId: chosen!.id }))
    const recovered = play({ ...saved, discardedItems: saved.discardedItems.filter((card) => card.id !== gone!.unit.id) })
    expect(recovered.endedBattle!.battle.arena.filter((unit) => unit.saved)).toHaveLength(2)
    expect(count(recovered, 'figures/redarmy')).toBe(1)
  })

  it('counts the Russian white army only for its owner', () => {
    const withWhite = (owner: string) => {
      const before = withCivilization(stack(2, 1), 'Russians', owner)
      return ended(put(before, owner, 'figures/whitearmy', 1, 1), 'attacker')
    }
    const flags = (state: GameState) => count(state, 'figures/redarmy') + count(state, 'figures/whitearmy')
    expect(flags(withWhite(CASH1981))).toBe(1)
    expect(flags(withWhite(ITCHI))).toBe(2)
  })

  it('the Chinese save follows the loss of figures (FAQ p. 2)', () => {
    const after = ended(stack(2, 2, 'Chinese'), 'attacker')
    const saved = unwrap(chineseSaveAction(after, { playerId: CASH1981, arenaUnitId: after.endedBattle!.battle.arena[0]!.id }))
    expect(count(saved, 'figures/redarmy')).toBe(1)
    expect(count(unwrap(undoEndBattle(saved, { playerId: CASH1981 })), 'figures/redarmy')).toBe(2)
  })
})

describe('the loser\'s figures at the end of a battle', () => {
  const field = (): GameState => put(put(base(), KARANDRAS1, 'figures/bluescout', 1, 1), KARANDRAS1, 'figures/bluearmy', 5, 5)

  it('are killed on the battle square, and the winner\'s stay', () => {
    const state = ended(fight(field(), KARANDRAS1, { at: true }), 'attacker')
    // The army and the scout of the loser on B2 die, a Blue army elsewhere lives, the Red army stays
    expect(count(state, 'figures/bluescout')).toBe(0)
    expect(count(state, 'figures/bluearmy')).toBe(1)
    expect(state.board.pieces.find((piece) => piece.assetId === 'figures/bluearmy')?.x).toBeDefined()
    expect(count(state, 'figures/redarmy')).toBe(1)
    expect(lines(state)).toContain('cash1981 kills 2 figures of Karandras1 on B2: they lost the battle')
    expect(state.endedBattle?.killedFigures).toHaveLength(2)
    expect(claimsOf(state)[0]).toMatchObject({ total: 1, square: 'B2' })
  })

  it('come back with the undo of the end of the battle, exactly where they were', () => {
    const before = fight(field(), KARANDRAS1, { at: true })
    const state = ended(before, 'attacker')
    const back = unwrap(undoEndBattle(state, { playerId: CASH1981 }))
    expect(back.board.pieces.map((piece) => piece.id).sort()).toEqual(before.board.pieces.map((piece) => piece.id).sort())
    expect(back.board.pieces.find((piece) => piece.assetId === 'figures/bluescout')).toEqual(before.board.pieces.find((piece) => piece.assetId === 'figures/bluescout'))
    expect(claimsOf(back)).toEqual([])
    expect(back.endedBattle).toBeNull()
    expect(lines(back).at(-1)).toContain('undoes ending the battle and puts back the killed figures')
  })

  it('cannot be taken back one by one with the board Undo: only the undo of the end of the battle puts them back', () => {
    const before = fight(field(), KARANDRAS1, { at: true })
    const state = ended(before, 'attacker')
    const killedIds = (state.endedBattle?.killedFigures ?? []).map((removed) => removed.historyId)
    expect(killedIds).toHaveLength(2)
    expect(state.board.history.at(-1)?.id).toBe(killedIds.at(-1))
    // The ender (also the winner) and the loser are refused, and nothing changes
    expect(unwrapErr(undoLastBoardChange(state, CASH1981)).kind).toBe('BOARD_UNDO_BATTLE_END')
    expect(undoLastBoardChange(state, KARANDRAS1).ok).toBe(false)
    expect(state.board.pieces.map((piece) => piece.id)).not.toContain(state.endedBattle?.killedFigures?.[0]?.piece.id)
    // The undo of the end of the battle restores them exactly
    const back = unwrap(undoEndBattle(state, { playerId: CASH1981 }))
    expect(back.board.pieces.map((piece) => piece.id).sort()).toEqual(before.board.pieces.map((piece) => piece.id).sort())
  })

  it('stay protected from the board Undo while a new battle that replaced the ended one is on', () => {
    const state = ended(fight(field(), KARANDRAS1, { at: true }), 'attacker')
    const killed = state.endedBattle
    expect(killed?.killedFigures).toHaveLength(2)
    // A new battle (a Roaming Horde card opens one without a board entry) clears `endedBattle`: the record keeps the old one
    const opened = unwrap(initiateBattle(state, { initiatorId: KARANDRAS1, opponentId: CASH1981 }))
    expect(opened.endedBattle).toBeNull()
    const record = { historyId: 'move', battleId: opened.battle?.id ?? '', endedBefore: killed ?? null, attackerId: KARANDRAS1, opponentId: CASH1981, moverId: 'none' }
    const refused = unwrapErr(undoLastBoardChange({ ...opened, startedBattles: [record] }, CASH1981))
    expect(refused.kind).toBe('BOARD_UNDO_BATTLE_END')
    expect(opened.board.history.at(-1)?.id).toBe(killed?.killedFigures?.at(-1)?.historyId)
  })

  it('stay protected from the board Undo after a battle started by hand has discarded the ended one with no record', () => {
    const state = ended(fight(field(), KARANDRAS1, { at: true }), 'attacker')
    const killed = state.endedBattle?.killedFigures ?? []
    expect(killed).toHaveLength(2)
    // A battle started by hand clears `endedBattle` and keeps no record of it: nothing can undo that end any more
    const opened = unwrap(initiateBattle(state, { initiatorId: KARANDRAS1, opponentId: CASH1981 }))
    expect(endedBattlesInPlay(opened)).toEqual([])
    expect(opened.board.history.at(-1)?.id).toBe(killed.at(-1)?.historyId)
    // The killed figures still cannot come back one by one, while the loot may have been taken
    expect(unwrapErr(undoLastBoardChange(opened, CASH1981)).kind).toBe('BOARD_UNDO_BATTLE_END')
    for (const removed of killed) expect(opened.board.history.find((entry) => entry.id === removed.historyId)?.battleEnd).toBe(true)
  })

  it('cannot be taken off again one by one with the board Undo once the undo of the end has put them back', () => {
    const state = ended(fight(field(), KARANDRAS1, { at: true }), 'attacker')
    const back = unwrap(undoEndBattle(state, { playerId: CASH1981 }))
    expect(back.battle).not.toBeNull()
    const restored = back.board.history.slice(state.board.history.length)
    expect(restored).toHaveLength(2)
    for (const entry of restored) expect(entry.battleEnd).toBe(true)
    expect(unwrapErr(undoLastBoardChange(back, CASH1981)).kind).toBe('BOARD_UNDO_BATTLE_END')
  })

  it('leave an ordinary move made after the end of the battle to the board Undo', () => {
    const state = ended(fight(field(), KARANDRAS1, { at: true }), 'attacker')
    const moved = put(state, CASH1981, 'figures/redarmy', 7, 7)
    expect(moved.board.history.at(-1)?.battleEnd).toBeUndefined()
    const undone = unwrap(undoLastBoardChange(moved, CASH1981))
    expect(undone.board.pieces).toEqual(state.board.pieces)
  })

  it('count the ended battle a replacing battle saved also after that battle has itself ended', () => {
    const first = ended(fight(field(), KARANDRAS1, { at: true }), 'attacker')
    const a = first.endedBattle
    if (a === null) throw new Error('the first battle did not end')
    // Battle B replaced A and ended in turn (its end can be undone back to on, and its move undone to call it off)
    const b = { ...a, battle: { ...a.battle, id: 'battle-b' } }
    const record = { historyId: 'move', battleId: 'battle-b', endedBefore: a, attackerId: KARANDRAS1, opponentId: CASH1981, moverId: 'none' }
    const state = { ...first, endedBattle: b, startedBattles: [record] }
    expect(endedBattlesInPlay(state)).toEqual([b, a])
    // A record of some battle that is neither on nor the ended one keeps nothing alive
    expect(endedBattlesInPlay({ ...state, startedBattles: [{ ...record, battleId: 'older' }] })).toEqual([b])
  })

  it('kill the attacker\'s figures when the defender wins', () => {
    const state = ended(fight(field(), KARANDRAS1, { at: true }), 'defender')
    expect(count(state, 'figures/redarmy')).toBe(0)
    expect(count(state, 'figures/bluearmy')).toBe(2)
    expect(claimsOf(state)[0]).toMatchObject({ winnerId: KARANDRAS1, loserId: CASH1981 })
  })

  it('stay for a battle with no known square, and the claim is as it was', () => {
    const state = ended(fight(field(), KARANDRAS1, {}), 'attacker')
    expect(count(state, 'figures/bluescout')).toBe(1)
    expect(state.endedBattle?.killedFigures).toBeUndefined()
    expect(claimsOf(state)[0]).toMatchObject({ total: 1, square: '' })
    expect(unwrap(undoEndBattle(state, { playerId: CASH1981 })).board.pieces).toEqual(state.board.pieces)
  })

  it('are never touched in a battle against the barbarians', () => {
    const state = ended(fight(put(field(), CASH1981, 'figures/redarmy', 1, 1), 'barbarians', {}), 'attacker')
    expect(count(state, 'figures/bluescout')).toBe(1)
    expect(state.endedBattle?.killedFigures).toBeUndefined()
    expect(claimsOf(state)).toEqual([])
  })

  it('cannot be put back once the supply has been used, and the undo then changes nothing', () => {
    const state = ended(fight(field(), KARANDRAS1, { at: true }), 'attacker')
    // Another build used the freed place: six blue armies stand on the board, the most there are
    let crowded = state
    for (let i = 0; i < 5; i++) crowded = put(crowded, KARANDRAS1, 'figures/bluearmy', 6 + (i % 3), 6 + Math.floor(i / 3))
    const refused = undoEndBattle(crowded, { playerId: CASH1981 })
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error.kind).toBe('ASSISTED_UNDO_BLOCKED')
  })
})

describe('a city that is not the capital when its defender loses', () => {
  const CITY = 'cities/bluecity2'
  /** A Blue city on C2 with a library north of it, a wonder to the east, a Great Person south, a caravan on the centre, and a Blue scout. */
  const walled = (marker: string = 'markers/caravan'): GameState => {
    let state = base()
    state = put(state, KARANDRAS1, 'buildings/library', 2, 0)
    state = put(state, KARANDRAS1, 'wonders/stonehenge', 3, 1)
    state = put(state, KARANDRAS1, 'great people/scientist', 2, 2)
    state = put(state, KARANDRAS1, marker, cell.column, cell.row)
    return state
  }
  const razed = (): { before: GameState; after: GameState } => {
    const before = fight(put(walled(), KARANDRAS1, 'figures/bluescout', cell.column, cell.row), KARANDRAS1, { city: CITY })
    return { before, after: ended(before, 'attacker') }
  }

  it('is destroyed: the marker, the caravan, the buildings, the wonder and the Great Person leave the board, 2 loot', () => {
    const { after } = razed()
    for (const asset of [CITY, 'buildings/library', 'wonders/stonehenge', 'great people/scientist', 'markers/caravan', 'figures/bluescout']) {
      expect(count(after, asset)).toBe(0)
    }
    // The winner's army stays on the city square
    expect(count(after, 'figures/redarmy')).toBe(1)
    expect(claimsOf(after)[0]).toMatchObject({ total: 2, square: 'City C2' })
    const razing = lines(after).find((line) => line.includes('razes'))
    expect(razing).toContain("cash1981 razes Karandras1's City C2")
    expect(razing).toContain('go back to the market')
    expect(razing).toContain('leave the game')
    expect(after.endedBattle?.razed?.cityLabel).toBe('City C2')
    expect(after.endedBattle?.militaryVictory).toBeUndefined()
    expect(after.winner).toBeNull()
  })

  it('comes back whole with the undo of the end of the battle', () => {
    const { before, after } = razed()
    const back = unwrap(undoEndBattle(after, { playerId: CASH1981 }))
    expect(back.board.pieces.map((piece) => piece.id).sort()).toEqual(before.board.pieces.map((piece) => piece.id).sort())
    for (const asset of [CITY, 'buildings/library', 'wonders/stonehenge', 'great people/scientist', 'markers/caravan']) {
      expect(find(back, asset)).toEqual(find(before, asset))
    }
    expect(claimsOf(back)).toEqual([])
    expect(back.battle).not.toBeNull()
    expect(lines(back).at(-1)).toContain('puts back City C2 with what stood around it and the killed figures')
  })

  it('uses up its fortification first, and the undo puts the city and then the fortification back; nothing of it is projected', () => {
    const before = fight(walled(FORTIFICATION_ASSET_ID), KARANDRAS1, { city: CITY })
    const after = ended(before, 'attacker')
    expect(count(after, FORTIFICATION_ASSET_ID)).toBe(0)
    expect(count(after, CITY)).toBe(0)
    expect(lines(after).some((line) => line.includes('removes the fortification of City C2'))).toBe(true)
    // The claim was judged on the city before it was razed
    expect(claimsOf(after)[0]).toMatchObject({ total: 2 })
    for (const viewer of [CASH1981, KARANDRAS1, ITCHI]) {
      const view = JSON.stringify(toPlayerView(after, viewer))
      expect(view).not.toContain('killedFigures')
      expect(view).not.toContain('"razed"')
    }
    const back = unwrap(undoEndBattle(after, { playerId: CASH1981 }))
    expect(count(back, CITY)).toBe(1)
    expect(count(back, FORTIFICATION_ASSET_ID)).toBe(1)
    expect(back.board.pieces.map((piece) => piece.id).sort()).toEqual(before.board.pieces.map((piece) => piece.id).sort())
  })

  it('cannot be taken back piece by piece with the board Undo, and the end of the battle still undoes whole', () => {
    const { before, after } = razed()
    let state = after
    const razedIds = new Set((after.endedBattle?.razed?.removed ?? []).map((removed) => removed.historyId))
    const killedIds = new Set((after.endedBattle?.killedFigures ?? []).map((removed) => removed.historyId))
    expect(razedIds.size).toBeGreaterThan(1)
    // Every history entry the end made is refused in turn from the ender's side, so none can be reached one by one
    for (const id of [...killedIds, ...razedIds]) expect(after.board.history.some((entry) => entry.id === id)).toBe(true)
    const refused = unwrapErr(undoLastBoardChange(state, CASH1981))
    expect(refused.kind).toBe('BOARD_UNDO_BATTLE_END')
    expect(undoLastBoardChange(state, KARANDRAS1).ok).toBe(false)
    expect(state).toBe(after)
    expect(count(state, CITY)).toBe(0)
    state = unwrap(undoEndBattle(after, { playerId: CASH1981 }))
    expect(state.board.pieces.map((piece) => piece.id).sort()).toEqual(before.board.pieces.map((piece) => piece.id).sort())
    for (const asset of [CITY, 'buildings/library', 'wonders/stonehenge', 'great people/scientist', 'markers/caravan', 'figures/bluescout']) {
      expect(find(state, asset)).toEqual(find(before, asset))
    }
  })

  it('is not razed when armies of the attacker stand on the centres of two of the defender\'s cities: the square is not known', () => {
    const before = fight(put(put(walled(), KARANDRAS1, CITY, 6, 6), CASH1981, 'figures/redarmy', 6, 6), KARANDRAS1, { city: CITY })
    const after = ended(before, 'attacker')
    expect(count(after, CITY)).toBe(2)
    expect(after.endedBattle?.razed).toBeUndefined()
    expect(after.endedBattle?.killedFigures).toBeUndefined()
    expect(after.board.pieces.map((piece) => piece.id).sort()).toEqual(before.board.pieces.map((piece) => piece.id).sort())
    // Nor is either city the one defended: no city bonus, and the loot of a battle with no known square
    expect(cityDefenceOf(before, before.battle as NonNullable<typeof before.battle>)).toBeNull()
    expect(claimsOf(after)[0]).toMatchObject({ total: 1, square: '' })
  })

  it('gives no military victory and plain loot when one of the two cities the attacker stands on is the capital', () => {
    const before = fight(put(put(walled(), KARANDRAS1, 'cities/bluecapital2', 6, 6), CASH1981, 'figures/redarmy', 6, 6), KARANDRAS1, { city: CITY })
    const after = ended(before, 'attacker')
    expect(after.endedBattle?.militaryVictory).toBeUndefined()
    expect(count(after, 'cities/bluecapital2')).toBe(1)
    expect(count(after, CITY)).toBe(1)
    expect(claimsOf(after)[0]).toMatchObject({ total: 1, square: '' })
  })

  it('cannot be taken off again piece by piece once the undo of the end has put it back', () => {
    const { after } = razed()
    const back = unwrap(undoEndBattle(after, { playerId: CASH1981 }))
    expect(count(back, CITY)).toBe(1)
    expect(unwrapErr(undoLastBoardChange(back, CASH1981)).kind).toBe('BOARD_UNDO_BATTLE_END')
    // Ended again, the end still undoes whole over the marked entries of the first end and its undo
    const again = ended(back, 'attacker')
    expect(count(again, CITY)).toBe(0)
    const backAgain = unwrap(undoEndBattle(again, { playerId: CASH1981 }))
    expect(backAgain.board.pieces.map((piece) => piece.id).sort()).toEqual(back.board.pieces.map((piece) => piece.id).sort())
  })

  it('is refused to undo when another city now stands on the razed centre', () => {
    const { after } = razed()
    const rebuilt = put(after, ITCHI, 'cities/greencity2', cell.column, cell.row)
    const refused = unwrapErr(undoEndBattle(rebuilt, { playerId: CASH1981 }))
    expect(refused.kind).toBe('ASSISTED_UNDO_BLOCKED')
    expect(describeError(refused)).toMatch(/razed city/)
  })

  it('is not razed when its defender wins, nor when the attacker wins with no city on the square', () => {
    const defended = ended(fight(walled(), KARANDRAS1, { city: CITY }), 'defender')
    expect(count(defended, CITY)).toBe(1)
    expect(count(defended, 'buildings/library')).toBe(1)
    // The attacker's army on the city dies instead
    expect(count(defended, 'figures/redarmy')).toBe(0)
    expect(claimsOf(defended)[0]).toMatchObject({ winnerId: KARANDRAS1, total: 1 })
    expect(defended.endedBattle?.razed).toBeUndefined()
  })
})

describe('a capital that falls', () => {
  const CAPITAL = 'cities/bluecapital2'
  const scene = (): GameState => put(base(), KARANDRAS1, 'buildings/library', 2, 0)

  it('is a military victory for the attacker: a line, no loot, and the capital stays', () => {
    const state = ended(fight(scene(), KARANDRAS1, { city: CAPITAL }), 'attacker')
    expect(lines(state)).toContain("cash1981 wins by a military victory: Karandras1's Capital C2 was taken")
    expect(state.endedBattle?.militaryVictory).toBe(CASH1981)
    expect(claimsOf(state)).toEqual([])
    expect(count(state, CAPITAL)).toBe(1)
    expect(count(state, 'buildings/library')).toBe(1)
    expect(state.active).toBe(true)
    expect(state.winner).toBeNull()
    // Public: the view carries it for the banner
    expect(toPlayerView(state, ITCHI).lastBattle?.militaryVictory).toBe(CASH1981)
    // The undo withdraws it
    const back = unwrap(undoEndBattle(state, { playerId: CASH1981 }))
    expect(back.endedBattle).toBeNull()
    expect(lines(back).at(-1)).toContain('the military victory is withdrawn')
  })

  it('ends the game, also between people, and a coin the defender gains in the same action does not come before it', () => {
    const fought = fight(scene(), KARANDRAS1, { city: CAPITAL })
    const state = ended(fought, 'attacker')
    // Karandras1 first in turn order, with a 15th coin from this very action
    const first = (game: GameState, sheet: number): GameState => ({
      ...withStats(game, { coinSources: { ...me(game, KARANDRAS1).stats.coinSources, sheet } }, KARANDRAS1),
      startPlayerId: KARANDRAS1,
      board: { ...game.board, pieces: game.board.pieces.filter((piece) => piece.assetId !== 'markers/startplayer') },
    })
    expect(settleVictory(first(fought, 14), first(state, 15))).toMatchObject({ active: false, winner: 'cash1981' })
    // The next action after it is not a second victory
    expect(settleVictory(state, { ...state })).toMatchObject({ active: true, winner: null })
    // The closing line says who did what to whom, the loser with their civilization (human, 2026-12-26)
    const asRomans = (game: GameState): GameState => ({
      ...game,
      players: game.players.map((player) => (player.playerId === KARANDRAS1 ? { ...player, civilization: { kind: 'civ', name: 'Romans' } as unknown as CivItem } : player)),
    })
    expect(lines(settleVictory(asRomans(fought), asRomans(state))).slice(-2)).toEqual([
      'System: cash1981 won the game! Congratulations!',
      'System: cash1981 destroyed the capital of Karandras1 (Romans): the military victory Ended this game',
    ])
  })

  it('is not won again when the Undo of a later move puts the ended battle back (a game that went on after a capital fell)', () => {
    const old = ended(fight(scene(), KARANDRAS1, { city: CAPITAL }), 'attacker')
    const ready = put(put(old, CASH1981, 'figures/redarmy', 5, 5), KARANDRAS1, 'figures/bluearmy', 6, 5)
    const army = ready.board.pieces.at(-2)
    const moved = unwrap(travelFigureCollecting(ready, { playerId: CASH1981, pieceId: army?.id ?? '', column: 6, row: 5 }))
    expect(moved.battle).not.toBeNull()
    expect(moved.endedBattle).toBeNull()
    const undone = unwrap(undoLastBoardChange(moved, CASH1981))
    expect(undone.endedBattle?.militaryVictory).toBe(CASH1981)
    expect(settleVictory(moved, undone)).toBe(undone)
  })

  it('is a military victory when armies of the attacker stand on both centres of a metropolis: one city, not two', () => {
    let state = put(base(), KARANDRAS1, 'cities/bluemetropolis2', 6, 6)
    const centres = cityCenterCells(state.board, find(state, 'cities/bluemetropolis2')) ?? []
    expect(centres).toHaveLength(2)
    for (const centre of centres) state = put(state, CASH1981, 'figures/redarmy', centre.column, centre.row)
    const after = ended(fight(state, KARANDRAS1, {}), 'attacker')
    expect(after.endedBattle?.militaryVictory).toBe(CASH1981)
    expect(count(after, 'cities/bluemetropolis2')).toBe(1)
  })

  it('gives the defender who wins 1 loot, and kills the attacker\'s figures', () => {
    const state = ended(fight(scene(), KARANDRAS1, { city: CAPITAL }), 'defender')
    expect(claimsOf(state)[0]).toMatchObject({ winnerId: KARANDRAS1, loserId: CASH1981, total: 1 })
    expect(count(state, 'figures/redarmy')).toBe(0)
    expect(count(state, CAPITAL)).toBe(1)
    expect(state.endedBattle?.militaryVictory).toBeUndefined()
    expect(lines(state).some((line) => line.includes('military victory'))).toBe(false)
  })
})

describe('a tech won as loot', () => {
  /** Cash has revealed Pottery; Karandras holds a 2-loot claim against Cash (made by hand: a defender's own claim is 1 in play). */
  function karandrasWon(): GameState {
    const revealed = unwrap(revealTech(unwrap(chooseTech(sotTurn(), { playerId: CASH1981, techName: 'Pottery' })), { playerId: CASH1981, techName: 'Pottery' }))
    const made = createLootClaim(revealed, { winnerId: KARANDRAS1, loserId: CASH1981, source: 'battle', square: '' })
    const claim = claimsOf(made.state)[0] as LootClaim
    return { ...made.state, lootClaims: [{ ...claim, total: 2, remaining: 2 }] }
  }
  const takePottery = (state: GameState): GameState =>
    unwrap(takeLoot(state, { playerId: KARANDRAS1, claimId: (claimsOf(state)[0] as LootClaim).id, effect: { kind: 'tech' } }))
  const learn = (state: GameState): GameState =>
    unwrap(revealTech(unwrap(chooseTech(state, { playerId: KARANDRAS1, techName: 'Pottery' })), { playerId: KARANDRAS1, techName: 'Pottery' }))

  it('can be learned at once by its holder whatever phase they are in', () => {
    // Karandras is in his Start of Turn: the grant is not a Start of Turn or Movement grant, and still pays
    const state = takePottery(karandrasWon())
    expect(me(state, KARANDRAS1).techGrants[0]).toMatchObject({ source: 'Loot', phase: 'ANY' })
    expect(openPhaseOf(state, KARANDRAS1)).toBe('SOT')
    const learned = learn(state)
    expect(me(learned, KARANDRAS1).techGrants[0]?.usedFor).toBe('Pottery')
    expect(me(learned, KARANDRAS1).techsChosen.find((tech) => tech.name === 'Pottery')?.hidden).toBe(false)
  })

  it('can be learned when the holder has finished every phase of the turn (a defender in the attacker\'s turn)', () => {
    const finished = unwrap(markPhasesDone(karandrasWon(), { playerId: KARANDRAS1, turnNumber: 1, upToPhase: 'RESEARCH' }))
    expect(openPhaseOf(finished, KARANDRAS1)).toBeNull()
    const state = takePottery(finished)
    const learned = learn(state)
    expect(me(learned, KARANDRAS1).techGrants[0]?.usedFor).toBe('Pottery')
    // The view says it is usable now
    expect(toPlayerView(state, KARANDRAS1).you?.startOfTurn?.techGrants[0]?.usableNow).toBe(true)
  })

  it('can be taken back while unused, and is refused once the tech was learned with it', () => {
    const state = takePottery(karandrasWon())
    const claimId = (claimsOf(state)[0] as LootClaim).id
    const back = unwrap(undoLootTaking(state, { playerId: KARANDRAS1, claimId }))
    expect(me(back, KARANDRAS1).techGrants).toEqual([])
    expect(claimsOf(back)[0]?.remaining).toBe(2)
    expect(undoLootTaking(learn(state), { playerId: KARANDRAS1, claimId }).ok).toBe(false)
  })
})

describe('a 15th coin against the computer that is taken back before the turn is over', () => {
  const atFourteen = (state: GameState): GameState => ({ ...withSheet(state, CASH1981, 14), vsComputer: true })
  const withSheet = (state: GameState, playerId: string, sheet: number): GameState => ({
    ...state,
    players: state.players.map((player) =>
      player.playerId === playerId ? { ...player, stats: { ...player.stats, coinSources: { ...player.stats.coinSources, sheet } } } : player),
  })

  it('goes with the stolen coin when the loot taking is undone', () => {
    const before = atFourteen(withSheet(scoutScene('Mongols'), KARANDRAS1, 1))
    const killed = settleVictory(before, unwrap(march(before)))
    const claimId = claimsOf(killed)[0]!.id
    const taken = settleVictory(killed, unwrap(takeLoot(killed, { playerId: CASH1981, claimId, effect: { kind: 'coinSteal', source: 'sheet' } })))
    expect(taken.reachedVictories).toMatchObject([{ playerId: CASH1981, kind: 'economic' }])
    const back = settleVictory(taken, unwrap(undoLootTaking(taken, { playerId: CASH1981, claimId })))
    expect(back.reachedVictories).toEqual([])
  })

  it('goes with the Code of Laws coin when the end of the battle is undone', () => {
    const chosen = unwrap(chooseTech(atFourteen(base()), { playerId: CASH1981, techName: 'Code of Laws' }))
    const learned = unwrap(revealTech(chosen, { playerId: CASH1981, techName: 'Code of Laws' }))
    const before = fight(learned, KARANDRAS1, { at: true })
    const over = settleVictory(before, ended(before, 'attacker'))
    expect(over.reachedVictories).toMatchObject([{ playerId: CASH1981, kind: 'economic' }])
    const back = settleVictory(over, unwrap(undoEndBattle(over, { playerId: CASH1981 })))
    expect(back.reachedVictories).toEqual([])
  })
})
