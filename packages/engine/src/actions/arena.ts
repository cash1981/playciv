/**
 * Battle arena reducers — the engine side of issue #63.
 *
 * All functions are pure: `(state, input) => Result<GameState, EngineError>`.
 * The arena is entirely new (the old Java backend left battle as a TODO).
 *
 * Design decisions recorded in docs/agents/decisions.md.
 */

import { nextRotation } from '../board.js'
import type { Rotation } from '../board.js'
import type { EngineError } from '../errors.js'
import type { UnitItem } from '../item.js'
import { isUnit, itemName, revealAll } from '../item.js'
import { appendPrivatePublicLog, appendPublicLog, itemNumberText } from '../log.js'
import { nextId } from '../random.js'
import type { Result } from '../result.js'
import { err, ok } from '../result.js'
import type { EmptiedBattlehand, EndedBattle, GameState, Playerhand } from '../state.js'
import { battleSummaries, battleWinner, findPlayer, withPlayer } from '../state.js'
import type { ArenaFaceOff, ArenaRefight, ArenaUnit, ArenaVitals, Battle, BattleSide, BattleSideId } from '../battle.js'
import { barbarianSideControlledBy, barbarianSideOf } from '../battle.js'
import { cityCenterCells, pieceColorOf } from '../blockade.js'
import { battlehandRevealText, drawBarbarians, putBarbariansOnDiscard } from './draw.js'
import { removePiece } from './board.js'
import { placeBack } from '../assisted-core.js'
import { cityMarkerMayReturn } from '../disband.js'
import { settleConquests, takeBackConquest } from '../conquest.js'
import { createLootClaim, isLootSettled, lootClaimOf, removeLootClaim } from '../loot.js'
import { applyBattleBoardEffects, applyWinnerArmyLosses, battleSquareOf, endedBattleRestoreBlock, restoreEndedBattleBoard } from '../loot-board.js'
import type { BattleBoardEffects } from '../loot-board.js'
import { SUN_TZU, SUN_TZU_COST, TECH_WOUNDS, ZHUKOV, healOwed, playerSideOf, techWoundsOwed, zhukovOwed } from '../battle-cards.js'
import { greatPersonBlockadeReason, isGreatPersonBlockaded } from '../blockade.js'
import { tradeCeilingOf } from '../limits.js'
import { earnTechCoin, returnTechCoin } from '../tech-coins.js'
import { discardKilledUnits, killedCardOnPile, restoreKilledCard, returnKilledCard } from '../killed-units.js'
import { chineseSaveCandidates } from '../chinese-save.js'
import { civilizationAttackBonus } from '../civ-strength.js'
import { HIMEJI_ASSET_ID, HIMEJI_STRENGTH, PENTAGON_ASSET_ID, ownsActiveWonder } from '../wonder-effects.js'
import { unitLevelFromTechs } from '../build-item.js'
import type { TechCoinGrant } from '../tech-coins.js'

type ActionResult = Result<GameState, EngineError>

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function requirePlayer(
  state: GameState,
  playerId: string,
): Result<Playerhand, EngineError> {
  const player = findPlayer(state, playerId)
  if (player === undefined) return err({ kind: 'PLAYER_NOT_FOUND', playerId })
  return ok(player)
}

function requireAccess(
  state: GameState,
  playerId: string,
): Result<Playerhand, EngineError> {
  const found = requirePlayer(state, playerId)
  if (!found.ok) return found
  const player = found.value
  if (!state.players.some((p) => p.playerId === playerId)) {
    return err({ kind: 'NO_ACCESS', playerId })
  }
  return ok(player)
}

/**
 * Finds the player to the left of `playerId` (next by index in `state.players`,
 * wrapping around). Using index rather than `playernumber + 1` avoids gaps when
 * a player has withdrawn and their number is no longer assigned.
 *
 * Returns undefined if `playerId` is not found.
 */
function playerToLeft(state: GameState, ofPlayerId: string): Playerhand | undefined {
  const idx = state.players.findIndex((p) => p.playerId === ofPlayerId)
  if (idx === -1) return undefined
  return state.players[(idx + 1) % state.players.length]
}

/**
 * Appends a log line for a repeatable arena adjustment (move, kill toggle),
 * dropping the immediately preceding entry first if `isSameAdjustment` says
 * it was the same kind of change on the same card — so nudging a unit back
 * and forth, or kill/undo-kill a few times, leaves one line instead of one
 * per click (issue #71). Only ever looks at the single most recent entry:
 * it is a clutter guard for a player changing their mind a few times in a
 * row, not a general log-history rewrite.
 *
 * Deliberately never sets `item` on the entry — `initiateUndo` treats any
 * log entry with a non-null `item` as undoable (its only gate), and an
 * accepted undo on a "kills X"/"moves X" line would try to pull the card
 * back into the player's hand or the deck while it is still referenced by
 * `battle.arena`, corrupting the game. Matching on the plain message text is
 * enough to catch same-unit repeats without opening that door; arena units
 * are already fully public, so nothing is hidden by not carrying `item`.
 */
function appendRollingArenaLog(
  state: GameState,
  username: string,
  playerId: string,
  message: string,
  isSameAdjustment: (previousPublicLog: string) => boolean,
): GameState {
  const last = state.log[state.log.length - 1]
  const trimmed =
    last !== undefined && isSameAdjustment(last.publicLog)
      ? { ...state, log: state.log.slice(0, -1) }
      : state

  return appendPublicLog(trimmed, username, playerId, message)
}

/**
 * Clears `inBattle` on an arena unit's source card, returning it to the
 * hand's (or barbarian list's) "available" state — whether or not the unit
 * was `killed`. Never discards: the player manages their own discards, kill
 * or no kill, per the original issue-63 decision (issue #75 reverts the
 * auto-discard tried in issue #71 — see `decisions.md`).
 *
 * Only called from `endBattleAction`, for every unit still in `battle.arena`
 * or `battle.departedUnits`. Reinforcing a front (`placeUnitInArena`,
 * `moveArenaUnit`) does not call this — it moves the displaced unit into
 * `departedUnits` instead, and its card stays locked until the battle ends
 * (issue #75).
 */
function returnArenaUnitCardToHand(
  state: GameState,
  arenaUnit: ArenaUnit,
  ownerSide: BattleSide,
): GameState {
  const owner = findPlayer(state, ownerSide.playerId)
  if (owner === undefined) return state

  if (ownerSide.kind === 'barbarians') {
    const updated = owner.barbarians.map((u) =>
      u.id === arenaUnit.unit.id ? { ...u, inBattle: false } : u,
    )
    return withPlayer(state, { ...owner, barbarians: updated })
  }
  const updatedBattlehand = owner.battlehand.map((u) =>
    u.id === arenaUnit.unit.id ? { ...u, inBattle: false } : u,
  )
  const updatedItems = owner.items.map((it) =>
    it.id === arenaUnit.unit.id ? { ...it, inBattle: false } as typeof it : it,
  )
  return withPlayer(state, { ...owner, battlehand: updatedBattlehand, items: updatedItems })
}

// ---------------------------------------------------------------------------
// initiateBattle
// ---------------------------------------------------------------------------

export interface InitiateBattleInput {
  readonly initiatorId: string
  /** A playerId or the literal string 'barbarians'. */
  readonly opponentId: string | 'barbarians'
}

/**
 * Starts a battle. The initiator is always the attacker.
 *
 * For barbarians: the player to the initiator's left controls their existing
 * barbarian hand, or draws 3 units automatically when they have none.
 *
 * The battle turn opens with the defender (issue #71) — the initiator called
 * the fight, so the side being called out gets to react first.
 *
 * Errors if a battle is already active, or if the initiator names themselves
 * as the opponent. Clears `endedBattle`: a new battle closes the window for
 * undoing the previous one.
 */
export function initiateBattle(
  state: GameState,
  input: InitiateBattleInput,
): ActionResult {
  if (state.battle !== null) return err({ kind: 'BATTLE_ALREADY_ACTIVE' })

  const initiatorFound = requireAccess(state, input.initiatorId)
  if (!initiatorFound.ok) return initiatorFound
  const initiator = initiatorFound.value

  if (input.opponentId === input.initiatorId) {
    return err({ kind: 'CANNOT_BATTLE_YOURSELF', playerId: input.initiatorId })
  }

  let current = state

  if (input.opponentId === 'barbarians') {
    // The player to the left controls the barbarians.
    const left = playerToLeft(state, input.initiatorId)
    if (left === undefined) return err({ kind: 'GAME_NOT_STARTED' })

    // The controller may have prepared their hand before the attacker started.
    if (left.barbarians.length === 0) {
      const drawn = drawBarbarians(state, left.playerId)
      if (!drawn.ok) return drawn
      current = drawn.value
    }

    const [battleId, rng2] = nextId(current.rng)
    current = { ...current, rng: rng2 }

    current = appendPublicLog(
      current,
      initiator.username,
      initiator.playerId,
      `has initiated a battle against the Barbarians (controlled by ${left.username})`,
    )

    return ok({
      ...current,
      battle: {
        id: battleId,
        attacker: { kind: 'player', playerId: input.initiatorId },
        defender: { kind: 'barbarians', playerId: left.playerId },
        turn: 'defender',
        arena: [],
        departedUnits: [],
      },
      endedBattle: null,
    })
  }

  // Player vs player
  const opponentFound = requireAccess(state, input.opponentId)
  if (!opponentFound.ok) return opponentFound
  const opponent = opponentFound.value

  const [battleId, rng2] = nextId(current.rng)
  current = { ...current, rng: rng2 }

  current = appendPublicLog(
    current,
    initiator.username,
    initiator.playerId,
    `has initiated a battle against ${opponent.username}`,
  )

  return ok({
    ...current,
    battle: {
      id: battleId,
      attacker: { kind: 'player', playerId: input.initiatorId },
      defender: { kind: 'player', playerId: input.opponentId },
      turn: 'defender',
      arena: [],
      departedUnits: [],
    },
    endedBattle: null,
  })
}

// ---------------------------------------------------------------------------
// initiateBarbarianAttack
// ---------------------------------------------------------------------------

export interface InitiateBarbarianAttackInput {
  /** The player who plays the barbarians (Roaming Horde's player); they draw the three units. */
  readonly controllerId: string
  /** The player whose army or city is attacked: the defender. */
  readonly targetId: string
  /** The barbarians' rank: every unit is placed one level above the printed card. */
  readonly rank: 2
  /** Whose battle turn comes first: the target, or the barbarians' controller (against a walled city). */
  readonly openingTurn: BattleSideId
  /**
   * The id of the target's city piece when the attack is on a city token, so the battle gets that city's defence bonus
   * (`Battle.defendedCityId`). Omit it for an attack on an army.
   */
  readonly defendedCityId?: string
  /** The one public line, written for the controller: what comes after their name ("plays Roaming Horde: ..."). */
  readonly publicLine: string
}

/**
 * Starts a battle where the barbarians ATTACK and a player defends (Roaming Horde, Wisdom and Warfare). The controller
 * draws three barbarian units (`drawBarbarians`, rank II through `Battle.barbarianRank`) and plays them for the attacker
 * side; the target is the defender and places like in any battle. Who may open is the caller's ruling (`openingTurn`).
 * No loot is taken and the end follows the ordinary battle end: the barbarians are discarded with it, a tie goes to the
 * defender, and Code of Laws is the target's if they win.
 *
 * The lines of the draw are not written: the one `publicLine` tells the table. Errors: a battle is active
 * (`BATTLE_ALREADY_ACTIVE`), controller and target are the same player (`CANNOT_BATTLE_YOURSELF`), either is not in the
 * game, the controller still holds barbarians (`BARBARIANS_NOT_DISCARDED`), the decks have nothing to draw
 * (`NO_MORE_ITEMS`), or `defendedCityId` is not one of the target's cities (`BOARD_PIECE_NOT_FOUND`). Clears `endedBattle`
 * as `initiateBattle` does.
 */
export function initiateBarbarianAttack(
  state: GameState,
  input: InitiateBarbarianAttackInput,
): ActionResult {
  if (state.battle !== null) return err({ kind: 'BATTLE_ALREADY_ACTIVE' })

  const controllerFound = requireAccess(state, input.controllerId)
  if (!controllerFound.ok) return controllerFound
  const controller = controllerFound.value
  if (input.targetId === input.controllerId) {
    return err({ kind: 'CANNOT_BATTLE_YOURSELF', playerId: input.controllerId })
  }
  const targetFound = requireAccess(state, input.targetId)
  if (!targetFound.ok) return targetFound
  const target = targetFound.value

  if (controller.barbarians.length > 0) {
    return err({ kind: 'BARBARIANS_NOT_DISCARDED', playerId: input.controllerId })
  }

  if (input.defendedCityId !== undefined) {
    const colour = target.color?.toLowerCase()
    const city = state.board.pieces.find(
      (piece) => piece.id === input.defendedCityId && piece.category === 'city' && colour !== undefined && pieceColorOf(piece) === colour,
    )
    if (city === undefined || (cityCenterCells(state.board, city) ?? []).length === 0) {
      return err({ kind: 'BOARD_PIECE_NOT_FOUND', pieceId: input.defendedCityId })
    }
  }

  const drawn = drawBarbarians(state, input.controllerId)
  if (!drawn.ok) return drawn
  // The draw's closing line ("has drawn 3 barbarian units") is left out: the caller's line is the one the table reads. A reshuffle
  // of a deck and a substitute type are public events and keep their own lines, as they do for any draw of barbarians
  let current: GameState = { ...drawn.value, log: drawn.value.log.slice(0, -1) }

  const [battleId, rng2] = nextId(current.rng)
  current = appendPublicLog({ ...current, rng: rng2 }, controller.username, controller.playerId, input.publicLine)

  return ok({
    ...current,
    battle: {
      id: battleId,
      attacker: { kind: 'barbarians', playerId: input.controllerId },
      defender: { kind: 'player', playerId: input.targetId },
      turn: input.openingTurn,
      barbarianRank: input.rank,
      ...(input.defendedCityId === undefined ? {} : { defendedCityId: input.defendedCityId }),
      arena: [],
      departedUnits: [],
    },
    endedBattle: null,
  })
}

// ---------------------------------------------------------------------------
// Face-off resolution
// ---------------------------------------------------------------------------

/** Artillery trumps Infantry, Infantry trumps Mounted, Mounted trumps Artillery. */
export const TRUMPS: Readonly<Partial<Record<UnitItem['kind'], UnitItem['kind']>>> = {
  artillery: 'infantry',
  infantry: 'mounted',
  mounted: 'artillery',
}

/**
 * The attack/health a unit really has at its current rotation level — the
 * printed values plus one per rotate press (see `rotateArenaUnit`). Unlike
 * `ArenaUnit.attack/health` this ignores damage and hand edits, so the card
 * label can keep saying what the unit is while the fields show how it fares.
 * Aircraft print no level ladder, so they stay at the printed values. A civilization's strength
 * (`ArenaUnit.attackBonus`, the Japanese infantry's +1) is part of the attack.
 */
export function arenaUnitTier(unit: ArenaUnit): { readonly attack: number; readonly health: number } {
  const bonus = unit.unit.kind === 'aircraft' ? 0 : rotationLevel(unit.rotation)
  return { attack: unit.unit.attack + (unit.attackBonus ?? 0) + bonus, health: unit.unit.health + bonus }
}

/**
 * One round between two facing units. A trumping unit strikes first: if that
 * is lethal the trumped unit never strikes back and the trumper takes no
 * damage. Otherwise (no trump, or the first strike does not kill) they lock
 * and both take the other's attack. The Pentagon's owner's units cannot be trumped (`untrumpable`): they trump as usual.
 */
function faceOffDamage(a: ArenaUnit, b: ArenaUnit): { readonly toA: number; readonly toB: number } {
  if (TRUMPS[a.unit.kind] === b.unit.kind && b.untrumpable !== true && a.attack >= b.health) return { toA: 0, toB: a.attack }
  if (TRUMPS[b.unit.kind] === a.unit.kind && a.untrumpable !== true && b.attack >= a.health) return { toA: b.attack, toB: 0 }
  return { toA: b.attack, toB: a.attack }
}

function withDamage(unit: ArenaUnit, damage: number): ArenaUnit {
  const health = Math.max(0, unit.health - damage)
  return health === 0 ? { ...unit, health, killed: true } : { ...unit, health }
}

/**
 * Applies one face-off to a unit that just arrived on its front (placed or
 * moved) against the living unit facing it, if any. The arrival keeps the
 * values it came in with; the opponent's current health is what takes the
 * damage, so a survivor of an earlier round stays hurt. A killed unit is
 * flagged `killed` (still undoable by hand).
 *
 * Records on the arrival what it displaced and what the face-off changed, so
 * `undoArrival` can take it all back.
 */
function resolveArrival(
  arena: readonly ArenaUnit[],
  arrivalId: string,
  displacedId: string | null,
): readonly ArenaUnit[] {
  const arrival = arena.find((u) => u.id === arrivalId)
  if (arrival === undefined) return arena
  const opponent = arrival.killed
    ? undefined
    : arena.find((u) => u.side !== arrival.side && u.position === arrival.position && !u.killed)
  if (opponent === undefined) {
    const record = displacedId === null ? null : { displacedId, faceOff: null }
    return arena.map((u) => (u.id === arrival.id ? { ...u, arrival: record } : u))
  }
  const { toA, toB } = faceOffDamage(arrival, opponent)
  const self = withDamage(arrival, toA)
  const hit = withDamage(opponent, toB)
  const faceOff: ArenaFaceOff = {
    opponentId: opponent.id,
    opponentBefore: vitalsOf(opponent),
    opponentAfter: vitalsOf(hit),
    selfBefore: vitalsOf(arrival),
    selfAfter: vitalsOf(self),
  }
  return arena.map((u) =>
    u.id === arrival.id ? { ...self, arrival: { displacedId, faceOff } } : u.id === opponent.id ? hit : u,
  )
}

function vitalsOf(unit: ArenaUnit): ArenaVitals {
  return { health: unit.health, killed: unit.killed }
}

function hasVitals(unit: ArenaUnit, vitals: ArenaVitals): boolean {
  return unit.health === vitals.health && unit.killed === vitals.killed
}

/**
 * Takes back what a unit's latest arrival did, before it leaves its front:
 * the fallen unit it displaced returns from `departedUnits`, and both units
 * of its face-off get their earlier health and kill flag back.
 *
 * A unit is restored only while it still has exactly what the face-off left
 * it with (and the opponent still faces this front): a later hand HP edit or
 * face-off is a newer decision and stays. A kill toggle alone stays too, but
 * the HP the round took still comes back (`restoredVitals`). The displaced unit
 * comes back only to an empty front.
 */
/** Taking a death back also takes Florence Nightingale's mark back: it applies to the deaths there were when she was played. */
function revived(unit: ArenaUnit): ArenaUnit {
  if (unit.killed || unit.saved === undefined) return unit
  const { saved: _saved, ...rest } = unit
  return rest
}

/**
 * What a unit has once the face-off that hurt it is taken back. A unit that still has what the face-off left it with gets
 * its earlier vitals. One whose kill flag alone was toggled by hand since gets its HP back (the damage came from a round
 * that is no longer there) but keeps the toggle, which is the player's own decision. Any other edit of its HP stays.
 */
function restoredVitals(unit: ArenaUnit, before: ArenaVitals, after: ArenaVitals): ArenaVitals {
  if (hasVitals(unit, after)) return before
  if (unit.health === after.health) return { health: before.health, killed: unit.killed }
  return vitalsOf(unit)
}

/** The two units of a face-off that one of them is part of: the one whose arrival fought the round, and the one it fought. */
function faceOffOf(
  arena: readonly ArenaUnit[],
  unit: ArenaUnit,
): { readonly arrival: ArenaUnit; readonly opponent: ArenaUnit; readonly faceOff: ArenaFaceOff } | null {
  const own = unit.arrival?.faceOff ?? null
  if (own !== null && own.opponentId !== null) {
    const opponent = arena.find((u) => u.id === own.opponentId && u.side !== unit.side && u.position === unit.position)
    if (opponent !== undefined) return { arrival: unit, opponent, faceOff: own }
  }
  const arrival = arena.find(
    (u) => u.side !== unit.side && u.position === unit.position && u.arrival?.faceOff?.opponentId === unit.id,
  )
  const faceOff = arrival?.arrival?.faceOff ?? null
  return arrival === undefined || faceOff === null ? null : { arrival, opponent: unit, faceOff }
}

/**
 * A unit that fell in the round its own arrival fought, and has not been touched since. Metalworking's +3 is added "when
 * playing a unit", so such a unit may still take it: the round is fought again with the new attack and it may now survive.
 */
export function fellOnArrival(arena: readonly ArenaUnit[], unit: ArenaUnit): boolean {
  const faceOff = unit.arrival?.faceOff ?? null
  if (!unit.killed || faceOff === null || !faceOff.selfAfter.killed || !hasVitals(unit, faceOff.selfAfter)) return false
  // Both units must still have what the round left them with, or there is no round to fight again (a wound dealt since, a hand edit)
  const pair = faceOffOf(arena, unit)
  return pair !== null && hasVitals(pair.opponent, faceOff.opponentAfter)
}

/**
 * Gives a unit a new attack (Metalworking's +3) and, when it already fought a round on its front, fights that round
 * again as if the attack had been there: both units go back to what they had before the round and the round is worked
 * out with the new attack (a trumping unit whose attack is now lethal strikes first and takes nothing). Only while both
 * still have what the round left them with: a hand edit since is newer and stays, and then only the attack changes.
 * `refight` is what taking the change back needs, `null` when no round was fought again.
 */
export function refightWithAttack(
  arena: readonly ArenaUnit[],
  unitId: string,
  attack: number,
): { readonly arena: readonly ArenaUnit[]; readonly refight: ArenaRefight | null } {
  const unit = arena.find((u) => u.id === unitId)
  if (unit === undefined) return { arena, refight: null }
  const changed = arena.map((u) => (u.id === unitId ? { ...u, attack } : u))
  const pair = faceOffOf(arena, unit)
  if (pair === null) return { arena: changed, refight: null }
  const { arrival, opponent, faceOff } = pair
  if (!hasVitals(arrival, faceOff.selfAfter) || !hasVitals(opponent, faceOff.opponentAfter)) {
    return { arena: changed, refight: null }
  }
  const fresh = (u: ArenaUnit, before: ArenaVitals): ArenaUnit => ({ ...u, attack: u.id === unitId ? attack : u.attack, ...before })
  const arrivalBefore = fresh(arrival, faceOff.selfBefore)
  const opponentBefore = fresh(opponent, faceOff.opponentBefore)
  const { toA, toB } = faceOffDamage(arrivalBefore, opponentBefore)
  const self = withDamage(arrivalBefore, toA)
  const hit = withDamage(opponentBefore, toB)
  const next: ArenaFaceOff = { ...faceOff, opponentAfter: vitalsOf(hit), selfAfter: vitalsOf(self) }
  return {
    arena: arena.map((u) =>
      u.id === arrival.id
        ? // A unit the new round lets live is no longer one of the dead, so Florence Nightingale's mark goes with the death
          revived({ ...self, arrival: arrival.arrival === null ? null : { ...arrival.arrival, faceOff: next } })
        : u.id === opponent.id
          ? hit
          : u,
    ),
    refight: { arrivalId: arrival.id, opponentId: opponent.id, previous: faceOff, next },
  }
}

const sameVitals = (a: ArenaVitals, b: ArenaVitals): boolean => a.health === b.health && a.killed === b.killed

/** The same round, whoever the opponent was recorded as: a record whose opponent moved away has `opponentId: null`. */
const sameRound = (a: ArenaFaceOff, b: ArenaFaceOff): boolean =>
  sameVitals(a.opponentBefore, b.opponentBefore) &&
  sameVitals(a.opponentAfter, b.opponentAfter) &&
  sameVitals(a.selfBefore, b.selfBefore) &&
  sameVitals(a.selfAfter, b.selfAfter)

/**
 * Takes `refightWithAttack` back, so both units are where the round fought without the new attack left them.
 * - The arriving unit gets that while it is still in the arena with the record the new round wrote (its opponent may have
 *   left since: that does not undo the arriving unit's own round). A unit that still has what the new round left it with gets
 *   the earlier vitals; one whose kill flag alone was toggled by hand gets its HP back and keeps the toggle (`restoredVitals`).
 * - The opponent gets it only while it still faces the arriving unit, by the same rule. Once the
 *   arriving unit has been returned or moved, `undoArrival` has already taken the round back, and nothing is put back.
 * Without the arriving unit only the attack goes back (done by the caller). Undoing two boosts of one face-off in the
 * order they were made is exact; out of order the HP is left as the later round made it, and is corrected by hand.
 */
export function undoRefight(arena: readonly ArenaUnit[], refight: ArenaRefight): readonly ArenaUnit[] {
  const arrival = arena.find((u) => u.id === refight.arrivalId)
  const record = arrival?.arrival?.faceOff ?? null
  if (arrival === undefined || record === null || !sameRound(record, refight.next)) return arena
  const facing = record.opponentId === refight.opponentId
  return arena.map((u) => {
    if (u.id === refight.arrivalId) {
      const restored = restoredVitals(u, refight.previous.selfAfter, refight.next.selfAfter)
      return revived({ ...u, ...restored, arrival: arrival.arrival === null ? null : { ...arrival.arrival, faceOff: { ...refight.previous, opponentId: record.opponentId } } })
    }
    if (facing && u.id === refight.opponentId && u.side !== arrival.side && u.position === arrival.position) {
      return revived({ ...u, ...restoredVitals(u, refight.previous.opponentAfter, refight.next.opponentAfter) })
    }
    return u
  })
}

function undoArrival(
  arena: readonly ArenaUnit[],
  departedUnits: readonly ArenaUnit[],
  unit: ArenaUnit,
): { readonly arena: readonly ArenaUnit[]; readonly departedUnits: readonly ArenaUnit[] } {
  const record = unit.arrival
  if (record === null) return { arena, departedUnits }

  const faceOff = record.faceOff
  let nextArena = arena.map((u): ArenaUnit => {
    if (u.id === unit.id) {
      const restored = faceOff === null ? vitalsOf(u) : restoredVitals(u, faceOff.selfBefore, faceOff.selfAfter)
      return revived({ ...u, ...restored, arrival: null })
    }
    if (faceOff !== null && u.id === faceOff.opponentId && u.position === unit.position) {
      return revived({ ...u, ...restoredVitals(u, faceOff.opponentBefore, faceOff.opponentAfter) })
    }
    return u
  })

  let nextDeparted = departedUnits
  const displaced = departedUnits.find((u) => u.id === record.displacedId)
  if (
    displaced !== undefined &&
    !nextArena.some((u) => u.id !== unit.id && u.side === displaced.side && u.position === displaced.position)
  ) {
    nextArena = [...nextArena, displaced]
    nextDeparted = departedUnits.filter((u) => u.id !== displaced.id)
  }
  return { arena: nextArena, departedUnits: nextDeparted }
}

// ---------------------------------------------------------------------------
// placeUnitInArena
// ---------------------------------------------------------------------------

export interface PlaceUnitInArenaInput {
  readonly playerId: string
  /**
   * The id of the unit to place. Must be in the player's battlehand, or in their barbarians list when
   * they control the barbarians of this battle (the defender of a village fight, the attacker of Roaming Horde).
   */
  readonly unitId: string
  readonly side: BattleSideId
  /** The column index. Two units on the same position face each other. */
  readonly position: number
  /** Attack value (user-supplied; may differ from card value due to upgrades). */
  readonly attack: number
  /** Current health (user-supplied). */
  readonly health: number
}

/**
 * Moves a unit from the player's battlehand (or the barbarian list) into the
 * arena, marking it `inBattle` so it cannot be placed again.
 *
 * Does NOT flip the battle turn — the player must press "End battle turn"
 * separately, which allows playing a unit and then ending turn as two distinct
 * steps.
 */
export function placeUnitInArena(
  state: GameState,
  input: PlaceUnitInArenaInput,
): ActionResult {
  if (state.battle === null) return err({ kind: 'NO_BATTLE_ACTIVE' })

  const found = requireAccess(state, input.playerId)
  if (!found.ok) return found
  const player = found.value

  const battle = state.battle

  // Determine which side this player acts for
  const side = sideForPlayer(battle, input.playerId)
  if (side === null) return err({ kind: 'NOT_IN_THIS_BATTLE', playerId: input.playerId })

  // Validate that the declared side matches what the player controls
  if (side !== input.side) {
    return err({ kind: 'NOT_IN_THIS_BATTLE', playerId: input.playerId })
  }

  // Find the unit — in battlehand for player/attacker sides, in barbarians
  // for the barbarian controller
  const isBarbController = barbarianSideControlledBy(battle, input.playerId) === input.side

  let sourceUnit: UnitItem | undefined
  if (isBarbController) {
    sourceUnit = player.barbarians.find((u) => u.id === input.unitId)
  } else {
    sourceUnit = player.battlehand.find((u) => isUnit(u) && u.id === input.unitId) as
      | UnitItem
      | undefined
  }

  if (sourceUnit === undefined) {
    return err({ kind: 'ITEM_NOT_FOUND' })
  }
  if (sourceUnit.inBattle) {
    return err({ kind: 'UNIT_ALREADY_IN_BATTLE', unitId: input.unitId })
  }

  const atPosition = battle.arena.filter(
    (u) => u.side === input.side && u.position === input.position,
  )
  // A killed unit does not hold its front open — reinforcing it is exactly
  // how you get a second unit onto that front to fight back (issue #71
  // follow-up). Only a still-living unit blocks the position.
  if (atPosition.some((u) => !u.killed)) {
    return err({ kind: 'ARENA_POSITION_OCCUPIED' })
  }
  const fallenUnit = atPosition.find((u) => u.killed)

  // Mark the unit inBattle in the source hand
  let nextState: GameState
  if (isBarbController) {
    const updatedBarbarians = player.barbarians.map((u) =>
      u.id === input.unitId ? { ...u, inBattle: true } : u,
    )
    nextState = withPlayer(state, { ...player, barbarians: updatedBarbarians })
  } else {
    const updatedBattlehand = player.battlehand.map((u) =>
      u.id === input.unitId ? { ...u, inBattle: true } : u,
    )
    const updatedItems = player.items.map((it) =>
      it.id === input.unitId ? { ...it, inBattle: true } as typeof it : it,
    )
    nextState = withPlayer(state, { ...player, battlehand: updatedBattlehand, items: updatedItems })
  }

  // Reinforcing a front does not free up whatever it displaces — its card
  // stays inBattle (unavailable) for the rest of this battle, exactly as if
  // it were still standing. It moves to `departedUnits`, off the visible
  // arena, and only actually returns to hand once the whole battle ends
  // (issue #75), same as every other unit.
  let arena = battle.arena
  let departedUnits = battle.departedUnits
  if (fallenUnit !== undefined) {
    arena = arena.filter((u) => u.id !== fallenUnit.id)
    departedUnits = [...departedUnits, fallenUnit]
  }

  // Create the arena unit
  const [arenaUnitId, rng2] = nextId(nextState.rng)
  nextState = { ...nextState, rng: rng2 }

  // A civilization's strength (the Japanese infantry's +1) and Himeji Samurai Castle's +1 for every unit are added to the
  // printed attack the client sends. A barbarian unit is not the controller's army.
  const attackBonus = isBarbController
    ? 0
    : civilizationAttackBonus(player, sourceUnit) +
      (ownsActiveWonder(state, player.playerId, HIMEJI_ASSET_ID) ? HIMEJI_STRENGTH : 0)
  // The unit's level from the player's techs (Chivalry makes mounted level 2, a 3/3 for the printed 2/2): the card is placed
  // already turned to that tier, so a rotate press goes on to the next one. A barbarian unit has no techs behind it: rank I
  // barbarians stand at the printed card, rank II ones (Roaming Horde) one level above it, as a tech's level 2 would be.
  const techBonus = isBarbController ? barbarianLevelBonus(battle, sourceUnit) : unitTechBonus(player, sourceUnit)
  const arenaUnit: ArenaUnit = {
    id: arenaUnitId,
    side: input.side,
    position: input.position,
    unit: sourceUnit,
    attack: input.attack + attackBonus + techBonus,
    ...(attackBonus > 0 ? { attackBonus } : {}),
    ...(!isBarbController && ownsActiveWonder(state, player.playerId, PENTAGON_ASSET_ID) ? { untrumpable: true } : {}),
    health: input.health + techBonus,
    placedBy: input.playerId,
    rotation: rotationOfLevel(techBonus),
    killed: false,
    arrival: null,
    announced: false,
  }

  // The placement is logged when the turn ends, so changing your mind first
  // does not reveal the unit you took back.
  return ok({
    ...nextState,
    battle: {
      ...battle,
      arena: resolveArrival([...arena, arenaUnit], arenaUnitId, fallenUnit?.id ?? null),
      departedUnits,
    },
  })
}

// ---------------------------------------------------------------------------
// moveArenaUnit
// ---------------------------------------------------------------------------

export interface MoveArenaUnitInput {
  readonly playerId: string
  readonly arenaUnitId: string
  readonly position: number
}

/**
 * Moves an already-placed unit to a different front on the same side
 * (issue #71) — the arrangement is only locked in once the battle ends, so a
 * player can rethink their formation right up to that point. Restricted to
 * the side's own participant, same as `placeUnitInArena`: rearranging an
 * opponent's units is not a legitimate "any game member" action.
 */
export function moveArenaUnit(
  state: GameState,
  input: MoveArenaUnitInput,
): ActionResult {
  if (state.battle === null) return err({ kind: 'NO_BATTLE_ACTIVE' })

  const found = requireAccess(state, input.playerId)
  if (!found.ok) return found
  const player = found.value

  const battle = state.battle
  const unit = battle.arena.find((u) => u.id === input.arenaUnitId)
  if (unit === undefined) {
    return err({ kind: 'ARENA_UNIT_NOT_FOUND', arenaUnitId: input.arenaUnitId })
  }

  if (sideForPlayer(battle, input.playerId) !== unit.side) {
    return err({ kind: 'NOT_IN_THIS_BATTLE', playerId: input.playerId })
  }

  if (input.position === unit.position) return ok(state)

  const atTarget = battle.arena.filter(
    (u) => u.id !== unit.id && u.side === unit.side && u.position === input.position,
  )
  // Same rule as placeUnitInArena: a killed unit does not hold its front
  // open, so moving a unit onto it reinforces it rather than being blocked
  // (issue #74). Reinforcing does not free up the card it displaces — see
  // the matching comment in placeUnitInArena.
  if (atTarget.some((u) => !u.killed)) {
    return err({ kind: 'ARENA_POSITION_OCCUPIED' })
  }
  const fallenUnit = atTarget.find((u) => u.killed)

  const movePrefix = `${player.username} moves ${revealAll(unit.unit)} to`
  // A unit not yet announced is not named: its placement line carries where it ends up.
  const nextState =
    unit.announced === false
      ? state
      : appendRollingArenaLog(
          state,
          player.username,
          player.playerId,
          `moves ${revealAll(unit.unit)} to ${unit.side} front #${input.position}`,
          (previous) => previous.startsWith(movePrefix),
        )

  // Leaving a front takes back what arriving there did, the same as
  // returning the unit to hand; the new front then gets its own arrival.
  let { arena, departedUnits } = undoArrival(battle.arena, battle.departedUnits, unit)
  // Moving away invalidates older opponent restoration, even if it later returns.
  const invalidateOpponent = (u: ArenaUnit): ArenaUnit => {
    const arrival = u.arrival
    return arrival?.faceOff?.opponentId === unit.id
      ? { ...u, arrival: { ...arrival, faceOff: { ...arrival.faceOff, opponentId: null } } }
      : u
  }
  arena = arena.map(invalidateOpponent)
  departedUnits = departedUnits.map(invalidateOpponent)
  if (fallenUnit !== undefined) {
    arena = arena.filter((u) => u.id !== fallenUnit.id)
    departedUnits = [...departedUnits, fallenUnit]
  }

  return ok({
    ...nextState,
    battle: {
      ...battle,
      arena: resolveArrival(
        arena.map((u) => (u.id === input.arenaUnitId ? { ...u, position: input.position } : u)),
        input.arenaUnitId,
        fallenUnit?.id ?? null,
      ),
      departedUnits,
    },
  })
}

// ---------------------------------------------------------------------------
// returnArenaUnitToHand
// ---------------------------------------------------------------------------

export interface ReturnArenaUnitToHandInput {
  readonly playerId: string
  readonly arenaUnitId: string
}

/**
 * Pulls a placed unit back out of the arena — undoes `placeUnitInArena`
 * entirely (issue #71: the "x" button). Clears `inBattle` on the source card
 * so it is playable again, and drops the arena entry. Same side restriction
 * as `moveArenaUnit`. Works on a killed unit too: that simply undoes both the
 * kill and the placement in one step. What its arrival did is taken back too
 * (`undoArrival`): the fallen unit it replaced returns, and the unit it fought
 * gets its health back.
 */
export function returnArenaUnitToHand(
  state: GameState,
  input: ReturnArenaUnitToHandInput,
): ActionResult {
  if (state.battle === null) return err({ kind: 'NO_BATTLE_ACTIVE' })

  const found = requireAccess(state, input.playerId)
  if (!found.ok) return found
  const player = found.value

  const battle = state.battle
  const arenaUnit = battle.arena.find((u) => u.id === input.arenaUnitId)
  if (arenaUnit === undefined) {
    return err({ kind: 'ARENA_UNIT_NOT_FOUND', arenaUnitId: input.arenaUnitId })
  }

  if (sideForPlayer(battle, input.playerId) !== arenaUnit.side) {
    return err({ kind: 'NOT_IN_THIS_BATTLE', playerId: input.playerId })
  }

  const owner = findPlayer(state, arenaUnit.placedBy)
  let nextState = state
  if (owner !== undefined) {
    if (barbarianSideOf(battle) === arenaUnit.side) {
      const updated = owner.barbarians.map((u) =>
        u.id === arenaUnit.unit.id ? { ...u, inBattle: false } : u,
      )
      nextState = withPlayer(nextState, { ...owner, barbarians: updated })
    } else {
      const updatedBattlehand = owner.battlehand.map((u) =>
        u.id === arenaUnit.unit.id ? { ...u, inBattle: false } : u,
      )
      const updatedItems = owner.items.map((it) =>
        it.id === arenaUnit.unit.id ? { ...it, inBattle: false } as typeof it : it,
      )
      nextState = withPlayer(nextState, { ...owner, battlehand: updatedBattlehand, items: updatedItems })
    }
  }

  if (arenaUnit.announced !== false) {
    nextState = appendPublicLog(
      nextState,
      player.username,
      player.playerId,
      `returns ${revealAll(arenaUnit.unit)} to hand`,
    )
  }

  const undone = undoArrival(battle.arena, battle.departedUnits, arenaUnit)
  return ok({
    ...nextState,
    battle: {
      ...battle,
      arena: undone.arena.filter((u) => u.id !== input.arenaUnitId),
      departedUnits: undone.departedUnits,
    },
  })
}

// ---------------------------------------------------------------------------
// setArenaUnitStat
// ---------------------------------------------------------------------------

export type ArenaStatKey = 'attack' | 'health'

export interface SetArenaUnitStatInput {
  readonly playerId: string
  readonly arenaUnitId: string
  readonly key: ArenaStatKey
  readonly value: number
}

/**
 * Updates the attack or health of an arena unit. Any game member may call
 * this; every change is logged with the editor's name and the old/new values.
 */
export function setArenaUnitStat(
  state: GameState,
  input: SetArenaUnitStatInput,
): ActionResult {
  if (state.battle === null) return err({ kind: 'NO_BATTLE_ACTIVE' })

  const found = requireAccess(state, input.playerId)
  if (!found.ok) return found
  const player = found.value

  if (!Number.isInteger(input.value) || input.value < 0) {
    return err({ kind: 'INVALID_ARENA_STAT_VALUE', value: input.value })
  }

  const battle = state.battle
  const unit = battle.arena.find((u) => u.id === input.arenaUnitId)
  if (unit === undefined) {
    return err({ kind: 'ARENA_UNIT_NOT_FOUND', arenaUnitId: input.arenaUnitId })
  }

  const oldValue = unit[input.key]
  const updatedUnit: ArenaUnit = { ...unit, [input.key]: input.value }

  const nextState =
    unit.announced === false
      ? state
      : appendPublicLog(
          state,
          player.username,
          player.playerId,
          `updates ${revealAll(unit.unit)} ${input.key}: ${oldValue} → ${input.value}`,
        )

  return ok({
    ...nextState,
    battle: {
      ...battle,
      arena: battle.arena.map((u) => (u.id === input.arenaUnitId ? updatedUnit : u)),
    },
  })
}

// ---------------------------------------------------------------------------
// rotateArenaUnit
// ---------------------------------------------------------------------------

export interface RotateArenaUnitInput {
  readonly playerId: string
  readonly arenaUnitId: string
}

/**
 * How many rotate presses (0–3) a unit is at, derived purely from its stored
 * `rotation` — no separate counter field needed. Counting counter-clockwise
 * from 0° (the direction the rotate button turns, see below) so a fresh unit
 * is always level 0 and a full 360° cycle returns to it.
 */
function rotationLevel(rotation: Rotation): 0 | 1 | 2 | 3 {
  return (((360 - rotation) / 90) % 4) as 0 | 1 | 2 | 3
}

/** The rotation that shows `bonus` steps up from the printed tier (the inverse of `rotationLevel`). */
const rotationOfLevel = (bonus: number): Rotation => ((360 - 90 * bonus) % 360) as Rotation

/**
 * The steps up from the printed card that the player's techs give a unit: its level minus one, from the unit level the player
 * has (`stats`, raised when a unit tech is revealed, or set by hand) and the revealed techs. Aircraft have no levels.
 */
export function unitTechBonus(player: Playerhand, unit: Pick<UnitItem, 'kind'>): number {
  if (unit.kind === 'aircraft') return 0
  const raw = player.stats[unit.kind]
  const fromStats = Number.isFinite(raw) ? Math.min(4, Math.max(1, Math.floor(raw))) : 1
  const revealed = player.techsChosen.filter((tech) => !tech.hidden).map((tech) => tech.name)
  return Math.max(fromStats, unitLevelFromTechs(unit.kind, revealed)) - 1
}

/**
 * The steps up from the printed card a barbarian unit is placed at: none for rank I (a village fight), one for the rank II
 * barbarians of Roaming Horde. Aircraft have no levels.
 */
export function barbarianLevelBonus(battle: Pick<Battle, 'barbarianRank'>, unit: Pick<UnitItem, 'kind'>): number {
  return unit.kind === 'aircraft' || battle.barbarianRank === undefined ? 0 : battle.barbarianRank - 1
}

/**
 * Rotates an arena unit's card 90° counter-clockwise ("left") — issue #68:
 * rotating left is the upgrade direction — and suggests the next tier's
 * attack/health (base + 1 per press, wrapping back to the base values after a
 * full 360°). Any game member may call this, same as `setArenaUnitStat`; it
 * is not a participant-only action.
 *
 * The suggestion is seeded from the card's pristine snapshot (`unit.unit`),
 * not the currently-edited arena values, and overwrites them — the player
 * can still hand-edit attack/health afterwards via the existing inputs.
 * Aircraft print no level ladder, so rotation stays cosmetic-only for them.
 */
export function rotateArenaUnit(
  state: GameState,
  input: RotateArenaUnitInput,
): ActionResult {
  if (state.battle === null) return err({ kind: 'NO_BATTLE_ACTIVE' })

  const found = requireAccess(state, input.playerId)
  if (!found.ok) return found
  const player = found.value

  const battle = state.battle
  const unit = battle.arena.find((u) => u.id === input.arenaUnitId)
  if (unit === undefined) {
    return err({ kind: 'ARENA_UNIT_NOT_FOUND', arenaUnitId: input.arenaUnitId })
  }

  const rotation = nextRotation(unit.rotation, false)
  // Aircraft print no level ladder (no Archer/Cannon/Catapult-style tiers), so
  // there is no card face to justify a stat suggestion — rotation stays
  // cosmetic-only for them, same as before issue #68.
  const hasLevels = unit.unit.kind !== 'aircraft'
  const bonus = hasLevels ? rotationLevel(rotation) : 0
  const attack = hasLevels ? unit.unit.attack + (unit.attackBonus ?? 0) + bonus : unit.attack
  const health = hasLevels ? unit.unit.health + bonus : unit.health
  const reseeded: ArenaUnit = { ...unit, rotation, attack, health }
  // The new tier starts undamaged, but the unit still faces whoever it was
  // fighting: re-apply that opponent's blows (and only those) so the HP field
  // keeps showing what the unit has lost.
  const opponent = unit.killed
    ? undefined
    : battle.arena.find((u) => u.side !== unit.side && u.position === unit.position && !u.killed)
  const updatedUnit: ArenaUnit =
    opponent === undefined ? reseeded : withDamage(reseeded, opponent.attack)

  const nextState =
    unit.announced === false
      ? state
      : appendPublicLog(
          state,
          player.username,
          player.playerId,
          `rotates ${revealAll(unit.unit)} to ${rotation}° (${updatedUnit.attack}.${updatedUnit.health})`,
        )

  return ok({
    ...nextState,
    battle: {
      ...battle,
      arena: battle.arena.map((u) => (u.id === input.arenaUnitId ? updatedUnit : u)),
    },
  })
}

// ---------------------------------------------------------------------------
// killArenaUnit
// ---------------------------------------------------------------------------

export interface KillArenaUnitInput {
  readonly playerId: string
  readonly arenaUnitId: string
}

/**
 * Toggles `killed` on an arena unit (issue #71) rather than removing it
 * outright — a kill can be regretted, so it stays undoable (call this again)
 * right up until its front is reinforced or the battle ends, whichever
 * comes first (issue #74). Nothing about the source card changes here.
 * Reinforcing moves the unit to `departedUnits`, where its card stays
 * locked (`inBattle: true`) until the battle ends; the source card is never
 * auto-discarded either way (issue #75) — the player discards it
 * themselves once it is back in hand. Still participant-only (issue #65's
 * guard stands) — being undoable lowers the risk, but deciding who is alive
 * stays with the two combatants.
 */
export function killArenaUnit(
  state: GameState,
  input: KillArenaUnitInput,
): ActionResult {
  if (state.battle === null) return err({ kind: 'NO_BATTLE_ACTIVE' })

  const found = requireAccess(state, input.playerId)
  if (!found.ok) return found
  const player = found.value

  const battle = state.battle

  // Participant guard: only combatants may kill (or undo a kill on) an arena unit.
  if (sideForPlayer(battle, input.playerId) === null) {
    return err({ kind: 'NOT_IN_THIS_BATTLE', playerId: input.playerId })
  }

  const arenaUnit = battle.arena.find((u) => u.id === input.arenaUnitId)
  if (arenaUnit === undefined) {
    return err({ kind: 'ARENA_UNIT_NOT_FOUND', arenaUnitId: input.arenaUnitId })
  }

  const killed = !arenaUnit.killed
  const updatedUnit: ArenaUnit = revived({ ...arenaUnit, killed })

  // Both directions of the toggle recognize each other as "the same
  // adjustment" so kill/undo/kill/undo in a row collapses to one line —
  // whichever the player last clicked — not one line per click.
  const killedMessage = `kills ${revealAll(arenaUnit.unit)} in the arena`
  const undoneMessage = `undoes the kill on ${revealAll(arenaUnit.unit)} in the arena`
  const killedLog = `${player.username} ${killedMessage}`
  const undoneLog = `${player.username} ${undoneMessage}`
  const nextState =
    arenaUnit.announced === false
      ? state
      : appendRollingArenaLog(
          state,
          player.username,
          player.playerId,
          killed ? killedMessage : undoneMessage,
          (previous) => previous === killedLog || previous === undoneLog,
        )

  return ok({
    ...nextState,
    battle: {
      ...battle,
      arena: battle.arena.map((u) => (u.id === input.arenaUnitId ? updatedUnit : u)),
    },
  })
}

/**
 * Wounds paid for with Mathematics or Ballistics, and Animal Husbandry's heal, are used in the battle turn they were
 * pressed in: what a player has left when they pass the battle turn is lost (issue #455). Only their own, so an opponent's
 * End turn takes nothing from them. The entries stay, so the undo vote and the once-per-battle heal still see them.
 */
function lapseUnusedWounds(battle: Battle, playerId: string): Battle {
  return {
    ...battle,
    ...(battle.techWounds === undefined
      ? {}
      : { techWounds: battle.techWounds.map((entry) => (entry.playerId === playerId ? { ...entry, total: entry.dealt } : entry)) }),
    ...(battle.heals === undefined
      ? {}
      : { heals: battle.heals.map((entry) => (entry.playerId === playerId ? { ...entry, total: entry.healed } : entry)) }),
  }
}

// ---------------------------------------------------------------------------
// endBattleTurn
// ---------------------------------------------------------------------------

export interface EndBattleTurnInput {
  readonly playerId: string
}

/** The placement log's note on `attackBonus`: the civilization's part, and the rest from Himeji Samurai Castle. */
function attackBonusNote(owner: Playerhand, u: ArenaUnit): string {
  if (u.attackBonus === undefined) return ''
  const civilization = civilizationAttackBonus(owner, u.unit)
  const sources = [
    ...(civilization > 0 ? ['Japanese strength'] : []),
    ...(u.attackBonus > civilization ? ['Himeji Samurai Castle'] : []),
  ]
  return ` (+${u.attackBonus} ${sources.join(' and ')})`
}

/**
 * Logs every placement `playerId` made that the log has not named yet, and
 * marks those units announced. Called when their battle turn (or the battle)
 * ends, so a unit placed and then taken back is never revealed.
 */
function announcePlacements(state: GameState, playerId: string): GameState {
  const battle = state.battle
  const owner = findPlayer(state, playerId)
  if (battle === null || owner === undefined) return state
  let next = state
  for (const u of [...battle.arena, ...battle.departedUnits]) {
    if (u.placedBy !== playerId || u.announced !== false) continue
    next = appendPrivatePublicLog(
      next,
      owner.username,
      owner.playerId,
      `places ${revealAll(u.unit)} ${itemNumberText(state.logSecret, owner, u.unit)} (${u.attack}/${u.health})${attackBonusNote(owner, u)} into the arena`,
    )
  }
  const markAnnounced = (u: ArenaUnit): ArenaUnit =>
    u.placedBy === playerId && u.announced === false ? { ...u, announced: true } : u
  return {
    ...next,
    battle: {
      ...battle,
      arena: battle.arena.map(markAnnounced),
      departedUnits: battle.departedUnits.map(markAnnounced),
    },
  }
}

/** Whether `side` is barbarians who have played every unit they drew. A player side may still act without units. */
function barbariansPlayedOut(state: GameState, battle: Battle, side: BattleSideId): boolean {
  if (battle[side].kind !== 'barbarians') return false
  const units = findPlayer(state, battle[side].playerId)?.barbarians ?? []
  return units.length > 0 && units.every((unit) => unit.inBattle)
}

/**
 * Flips the battle turn to the other side.
 *
 * Advisory: not enforced server-side, consistent with the general approach in
 * this codebase (see docs/agents/decisions.md).
 */
export function endBattleTurn(
  state: GameState,
  input: EndBattleTurnInput,
): ActionResult {
  if (state.battle === null) return err({ kind: 'NO_BATTLE_ACTIVE' })

  const found = requireAccess(state, input.playerId)
  if (!found.ok) return found
  const player = found.value

  const battle = state.battle

  // Participant guard: only combatants may end the battle turn.
  if (sideForPlayer(battle, input.playerId) === null) {
    return err({ kind: 'NOT_IN_THIS_BATTLE', playerId: input.playerId })
  }

  const otherSide: BattleSideId = battle.turn === 'attacker' ? 'defender' : 'attacker'
  // Barbarians with every unit played have nothing left to do, so the player with units left goes on playing them
  const nextTurn = barbariansPlayedOut(state, battle, otherSide) ? battle.turn : otherSide

  const announced = announcePlacements(state, input.playerId)
  const nextState = appendPublicLog(
    announced,
    player.username,
    player.playerId,
    `ends their battle turn`,
  )

  return ok({
    ...nextState,
    battle: { ...lapseUnusedWounds(nextState.battle ?? battle, input.playerId), turn: nextTurn },
  })
}

// ---------------------------------------------------------------------------
// sunTzuPass
// ---------------------------------------------------------------------------

export interface SunTzuPassInput {
  readonly playerId: string
}

/**
 * Sun Tzu (issue #301): "Once per battle, you may spend 3 trade to pass your turn instead of playing a unit."
 * Spends the trade, turns the card faceup (it stays in the hand) and flips the battle turn. Like the rest of the
 * arena it is not undone by the assisted-action undo; the player corrects the trade by hand.
 */
export function sunTzuPass(state: GameState, input: SunTzuPassInput): ActionResult {
  if (state.battle === null) return err({ kind: 'NO_BATTLE_ACTIVE' })
  const found = requireAccess(state, input.playerId)
  if (!found.ok) return found
  const player = found.value
  const battle = state.battle
  const side = playerSideOf(battle, input.playerId)
  if (side === null) return err({ kind: 'NOT_IN_THIS_BATTLE', playerId: input.playerId })

  const refuse = (reason: string): ActionResult => err({ kind: 'BATTLE_CARD_REFUSED', reason })
  const card = player.items.find((item) => item.kind === 'greatperson' && item.name === SUN_TZU)
  if (card === undefined || card.kind !== 'greatperson') return refuse(`You do not hold ${SUN_TZU}.`)
  if (isGreatPersonBlockaded(state, player, card)) {
    return refuse(greatPersonBlockadeReason(card, SUN_TZU))
  }
  // A card still being chosen between is not the player's yet
  if (player.pendingRewards.some((reward) => reward.candidateIds.includes(card.id))) {
    return refuse(`${SUN_TZU} is one of the cards you are choosing between. Choose the card to keep first.`)
  }
  if ((battle.sunTzu ?? []).includes(input.playerId)) return refuse(`${SUN_TZU} works once per battle.`)
  if (player.stats.trade < SUN_TZU_COST) {
    return refuse(`${SUN_TZU} costs ${SUN_TZU_COST} trade and you have ${player.stats.trade}.`)
  }

  const paid = withPlayer(state, {
    ...player,
    stats: { ...player.stats, trade: player.stats.trade - SUN_TZU_COST },
    items: player.items.map((item) => (item.id === card.id ? { ...item, hidden: false } : item)),
  })
  const next = appendPublicLog(
    paid,
    player.username,
    player.playerId,
    `uses ${SUN_TZU}: spends ${SUN_TZU_COST} (${player.stats.trade - SUN_TZU_COST}) trade and passes the battle turn`,
  )
  return ok({
    ...next,
    battle: {
      ...lapseUnusedWounds(battle, input.playerId),
      turn: side === 'attacker' ? 'defender' : 'attacker',
      sunTzu: [...(battle.sunTzu ?? []), input.playerId],
    },
  })
}

// ---------------------------------------------------------------------------
// zhukovWound
// ---------------------------------------------------------------------------

export interface ZhukovWoundInput {
  readonly playerId: string
  readonly arenaUnitId: string
}

/**
 * Georgy Zhukov (issue #301): "Each time one of your units is killed during a battle, deal 1 wound to an enemy unit
 * of your choice." Deals one of the wounds the player has earned since playing the card to a living enemy unit; a
 * unit at 0 health is killed (which can earn the other side a wound of its own). It is not undone by the
 * assisted-action undo: the health is corrected by hand.
 */
export function zhukovWound(state: GameState, input: ZhukovWoundInput): ActionResult {
  if (state.battle === null) return err({ kind: 'NO_BATTLE_ACTIVE' })
  const found = requireAccess(state, input.playerId)
  if (!found.ok) return found
  const player = found.value
  const battle = state.battle
  const side = playerSideOf(battle, input.playerId)
  if (side === null) return err({ kind: 'NOT_IN_THIS_BATTLE', playerId: input.playerId })

  const refuse = (reason: string): ActionResult => err({ kind: 'BATTLE_CARD_REFUSED', reason })
  const entry = (battle.zhukov ?? []).find((candidate) => candidate.playerId === input.playerId)
  if (entry === undefined) return refuse(`${ZHUKOV} has not been played in this battle.`)
  // The ability stops while every figure of the card's type is blockaded, even after it has been played
  const card = player.items.find((item) => item.kind === 'greatperson' && item.name === ZHUKOV)
  if (card !== undefined && card.kind === 'greatperson' && isGreatPersonBlockaded(state, player, card)) {
    return refuse(greatPersonBlockadeReason(card, ZHUKOV))
  }
  if (zhukovOwed(battle, input.playerId) <= 0) return refuse(`${ZHUKOV} has no wound to deal: one is owed for each of your units killed in this battle, and none is left.`)
  const target = battle.arena.find((unit) => unit.id === input.arenaUnitId)
  if (target === undefined) return err({ kind: 'ARENA_UNIT_NOT_FOUND', arenaUnitId: input.arenaUnitId })
  if (target.side === side) return refuse('Choose an enemy unit.')
  if (target.killed) return refuse('That unit is already killed.')

  const health = Math.max(0, target.health - 1)
  const dead = health === 0
  const next = appendPublicLog(
    state,
    player.username,
    player.playerId,
    `uses ${ZHUKOV}: deals 1 wound to ${publicUnitName(target)}${dead ? ', which is killed' : ` (${health} health left)`}`,
  )
  return ok({
    ...next,
    battle: {
      ...battle,
      arena: battle.arena.map((unit) => (unit.id === target.id ? { ...unit, health, killed: dead } : unit)),
      zhukov: (battle.zhukov ?? []).map((candidate) =>
        candidate.playerId === input.playerId ? { ...candidate, dealt: candidate.dealt + 1 } : candidate,
      ),
    },
  })
}

// ---------------------------------------------------------------------------
// techWound
// ---------------------------------------------------------------------------

/** The wounds one arena unit takes, or gets back, in an assignment. */
export interface WoundTarget {
  readonly arenaUnitId: string
  readonly wounds: number
}

export interface TechWoundInput {
  readonly playerId: string
  /** Mathematics or Ballistics. */
  readonly tech: string
  /** Every enemy unit the wounds go to, each once: the whole use of the ability. */
  readonly targets: readonly WoundTarget[]
}

/** What is wrong with the shape of an assignment, whatever the units are, or `undefined`. */
function assignmentProblem(targets: readonly WoundTarget[], owed: number, verb: string): string | undefined {
  if (targets.length === 0) return `Choose at least one unit to ${verb}.`
  if (new Set(targets.map((target) => target.arenaUnitId)).size !== targets.length) return 'Name each unit once.'
  if (targets.some((target) => !Number.isInteger(target.wounds) || target.wounds < 1)) return `Choose how many wounds to ${verb}: a whole number, at least 1.`
  const total = targets.reduce((sum, target) => sum + target.wounds, 0)
  return total > owed ? `There ${owed === 1 ? 'is only 1 wound' : `are only ${owed} wounds`} to ${verb}.` : undefined
}

/**
 * How a public line names an arena unit: in full once it is announced; before that by its front, since a freshly placed unit's
 * card is not public yet and may be taken back (its placement line comes when its owner ends their battle turn).
 */
const publicUnitName = (unit: ArenaUnit): string =>
  unit.announced === false ? `the unit on ${unit.side} front #${unit.position}` : `${revealAll(unit.unit)} in the arena`

/**
 * Mathematics and Ballistics (issue #327): "while involved in a battle, deal up to 3 (6) wounds, spread across enemy
 * units however you choose." Pressing the tech's button pays the Iron and records the wounds owed
 * (`Battle.techWounds`); this assigns them all in one go, and a unit at 0 is killed. What is not assigned is void
 * (issue #455). Like Zhukov's, the health is corrected by hand if wrong, and the assisted-action undo is refused once a
 * wound has been dealt.
 */
export function techWound(state: GameState, input: TechWoundInput): ActionResult {
  if (state.battle === null) return err({ kind: 'NO_BATTLE_ACTIVE' })
  const found = requireAccess(state, input.playerId)
  if (!found.ok) return found
  const player = found.value
  const battle = state.battle
  const side = playerSideOf(battle, input.playerId)
  if (side === null) return err({ kind: 'NOT_IN_THIS_BATTLE', playerId: input.playerId })

  const refuse = (reason: string): ActionResult => err({ kind: 'BATTLE_CARD_REFUSED', reason })
  if (!Object.hasOwn(TECH_WOUNDS, input.tech)) return refuse(`${input.tech} deals no wounds in a battle.`)
  const owed = techWoundsOwed(battle, input.playerId, input.tech)
  if (owed <= 0) return refuse(`${input.tech} has no wound to deal: spend Iron on it first. A use is assigned once.`)
  const problem = assignmentProblem(input.targets, owed, 'deal')
  if (problem !== undefined) return refuse(problem)

  const healthAfter = new Map<string, number>()
  const parts: string[] = []
  for (const { arenaUnitId, wounds } of input.targets) {
    const target = battle.arena.find((unit) => unit.id === arenaUnitId)
    if (target === undefined) return err({ kind: 'ARENA_UNIT_NOT_FOUND', arenaUnitId })
    if (target.side === side) return refuse('Choose an enemy unit.')
    if (target.killed) return refuse('That unit is already killed.')
    if (wounds > Math.max(1, target.health)) return refuse(`That unit has only ${Math.max(1, target.health)} health, so it cannot take ${wounds} wounds.`)
    const health = Math.max(0, target.health - wounds)
    healthAfter.set(arenaUnitId, health)
    parts.push(`${wounds} wound${wounds === 1 ? '' : 's'} to ${publicUnitName(target)}${health === 0 ? ', which is killed' : ` (${health} health left)`}`)
  }

  const next = appendPublicLog(state, player.username, player.playerId, `uses ${input.tech}: deals ${parts.join('; ')}`)
  const dealt = input.targets.reduce((sum, target) => sum + target.wounds, 0)
  return ok({
    ...next,
    battle: {
      ...battle,
      arena: battle.arena.map((unit) => {
        const health = healthAfter.get(unit.id)
        return health === undefined ? unit : { ...unit, health, killed: health === 0 }
      }),
      // The one entry that is owed takes what was assigned, and the rest of it is void
      techWounds: (battle.techWounds ?? []).map((entry) =>
        entry.playerId === input.playerId && entry.tech === input.tech && entry.dealt < entry.total
          ? { ...entry, total: entry.dealt + dealt, dealt: entry.dealt + dealt }
          : entry,
      ),
    },
  })
}

// ---------------------------------------------------------------------------
// Animal Husbandry: heal
// ---------------------------------------------------------------------------

export interface HealInput {
  readonly playerId: string
  /** Animal Husbandry. */
  readonly tech: string
  /** Every own unit that gets wounds back, each once: the whole use of the ability. */
  readonly targets: readonly WoundTarget[]
}

/** How many wounds a unit can get back: up to the health its card has at its level (or what it already has when that is more). */
export const healableWounds = (unit: ArenaUnit): number => Math.max(0, arenaUnitTier(unit).health - unit.health)

/**
 * Animal Husbandry (issue #354): "Once per battle, heal up to a total of 3 wounds from your units in play." Pressing its
 * button owes the wounds (`Battle.heals`, free); this heals them on the player's own living arena units in one go, each up
 * to the health its card has at its level (a killed unit stays dead). What is not assigned is void (issue #455). Like
 * Mathematics' wounds, the assisted undo is refused once a wound has been healed, and the health is corrected by hand.
 */
export function healUnits(state: GameState, input: HealInput): ActionResult {
  if (state.battle === null) return err({ kind: 'NO_BATTLE_ACTIVE' })
  const found = requireAccess(state, input.playerId)
  if (!found.ok) return found
  const player = found.value
  const battle = state.battle
  const side = playerSideOf(battle, input.playerId)
  if (side === null) return err({ kind: 'NOT_IN_THIS_BATTLE', playerId: input.playerId })

  const refuse = (reason: string): ActionResult => err({ kind: 'BATTLE_CARD_REFUSED', reason })
  if (input.tech !== 'Animal Husbandry') return refuse(`${input.tech} heals nothing one unit at a time.`)
  const owed = healOwed(battle, input.playerId, input.tech)
  if (owed <= 0) return refuse(`${input.tech} has no wound to heal: press its button first. A use is assigned once.`)
  const problem = assignmentProblem(input.targets, owed, 'heal')
  if (problem !== undefined) return refuse(problem)

  const healthAfter = new Map<string, number>()
  const parts: string[] = []
  for (const { arenaUnitId, wounds } of input.targets) {
    const target = battle.arena.find((unit) => unit.id === arenaUnitId)
    if (target === undefined) return err({ kind: 'ARENA_UNIT_NOT_FOUND', arenaUnitId })
    if (target.side !== side) return refuse('Choose one of your own units.')
    if (target.killed) return refuse('That unit is killed, and healing does not bring it back.')
    const lost = healableWounds(target)
    if (lost < 1) return refuse('That unit has no wound to heal.')
    if (wounds > lost) return refuse(`That unit has lost only ${lost} health, so it cannot heal ${wounds} wounds.`)
    const health = target.health + wounds
    healthAfter.set(arenaUnitId, health)
    parts.push(`${wounds} wound${wounds === 1 ? '' : 's'} on ${publicUnitName(target)} (${health} health)`)
  }

  const next = appendPublicLog(state, player.username, player.playerId, `uses ${input.tech}: heals ${parts.join('; ')}`)
  const healed = input.targets.reduce((sum, target) => sum + target.wounds, 0)
  return ok({
    ...next,
    battle: {
      ...battle,
      arena: battle.arena.map((unit) => ({ ...unit, health: healthAfter.get(unit.id) ?? unit.health })),
      heals: (battle.heals ?? []).map((entry) =>
        entry.playerId === input.playerId && entry.tech === input.tech && entry.healed < entry.total
          ? { ...entry, total: entry.healed + healed, healed: entry.healed + healed }
          : entry,
      ),
    },
  })
}

// ---------------------------------------------------------------------------
// endBattle (extends the existing one in draw.ts)
// ---------------------------------------------------------------------------

/** Civilization abilities that act when a battle ends. */
const AZTECS = 'Aztecs'
const AZTEC_WIN_TRADE = 3

export interface EndBattleInput {
  readonly playerId: string
  /** ISO timestamp for the board history entry that removes a fortification. */
  readonly at?: string
}

/**
 * Ends the active battle and cleans up.
 *
 * If a battle is active:
 *   - Every arena unit's source card has `inBattle` cleared, so it returns to
 *     the hand's "available" state.
 *   - The cards of the killed units of the player sides go to the discard pile
 *     (`discardKilledUnits`), each with a public discard line. Issue #75 left
 *     that to the players; the human asked for it to be automatic in #373.
 *   - The units left in each player's battlehand, named in the log, leave it
 *     and turn face up in the hand.
 *   - The barbarian units, killed or not, go to the discard pile, named in the
 *     log (the human asked for it to be automatic).
 *   - Sets `battle` to null.
 *
 * If no battle is active, falls back to the original `endBattle` behaviour in
 * `draw.ts` (clears `inBattle` on the caller's hand units) so the standalone
 * battlehand mechanics continue to work.
 */
export function endBattleAction(
  state: GameState,
  input: EndBattleInput,
): ActionResult {
  const found = requireAccess(state, input.playerId)
  if (!found.ok) return found
  const player = found.value

  if (state.battle === null) {
    // Fallback: no arena — just clear inBattle on the caller's hand (original behaviour)
    const updatedPlayer = {
      ...player,
      items: player.items.map((item) =>
        isUnit(item) ? { ...item, inBattle: false } : item,
      ),
    }
    return ok(withPlayer(state, updatedPlayer))
  }

  const battle = state.battle

  // Participant guard: only combatants may end an active battle.
  // This prevents a third player from accidentally wiping another pair's arena.
  const isParticipant =
    battle.attacker.playerId === input.playerId ||
    battle.defender.playerId === input.playerId
  if (!isParticipant) return err({ kind: 'NOT_IN_THIS_BATTLE', playerId: input.playerId })

  // Every arena unit's source card returns to the hand's "available" state.
  // This includes `departedUnits` (issue #74's reinforced-away units): their
  // cards stayed locked for the rest of the battle, and this is the moment
  // they finally free up too. The killed ones are discarded below.
  let nextState = announcePlacements(
    announcePlacements(state, battle.attacker.playerId),
    battle.defender.playerId,
  )
  const announcedBattle = nextState.battle ?? battle
  for (const arenaUnit of [...battle.arena, ...battle.departedUnits]) {
    const ownerSide =
      arenaUnit.side === 'attacker' ? battle.attacker : battle.defender
    nextState = returnArenaUnitCardToHand(nextState, arenaUnit, ownerSide)
  }

  // Winner: whichever side's remaining HP plus its combat bonus (the derived
  // `combatBonusOf`, issue #197, always 0 for barbarians) is higher; a draw
  // goes to the defender, per the human's explicit tie-break rule.
  const summaries = battleSummaries(state)
  const winner = battleWinner(summaries)
  const loser = summaries.find((s) => s !== winner)
  const outcome =
    winner === null || loser === undefined
      ? null
      : {
          winner,
          winnerScore: winner.totalHealth + winner.combatBonus,
          loserScore: loser.totalHealth + loser.combatBonus,
        }

  // Every combatant's battlehand is shown in the log, the killed units too: they are still in the hand here, before
  // their cards are discarded below (#415). Once named, the living ones leave the battlehand face up, as Reveal does
  const shownBattlehands: string[] = []
  for (const side of [battle.attacker, battle.defender]) {
    if (side.kind !== 'player') continue
    const owner = findPlayer(nextState, side.playerId)
    if (owner === undefined || owner.battlehand.length === 0) continue
    shownBattlehands.push(owner.playerId)
    nextState = appendPrivatePublicLog(
      nextState,
      owner.username,
      owner.playerId,
      `reveals ${battlehandRevealText(nextState, owner, owner.battlehand)} from their battlehand`,
    )
  }

  nextState = appendPublicLog(
    nextState,
    player.username,
    player.playerId,
    outcome === null
      ? 'ends the battle'
      : `ends the battle — ${outcome.winner.label} won with ${outcome.winnerScore} HP vs ${outcome.loserScore} HP`,
  )

  // Code of Laws: once per turn, after winning a battle, a coin on the tech (max 4). Barbarians win for nobody
  let codeOfLawsCoin: TechCoinGrant | undefined
  if (outcome !== null && outcome.winner.kind === 'player') {
    const earned = earnTechCoin(nextState, outcome.winner.playerId, 'Code of Laws')
    if (earned.granted !== null) {
      const winnerHand = findPlayer(earned.state, outcome.winner.playerId)
      // The winner is the author of the line (the helper prefixes the name), not the player who pressed End battle
      nextState = appendPublicLog(
        earned.state,
        winnerHand?.username ?? outcome.winner.label,
        outcome.winner.playerId,
        `gains a coin on Code of Laws for winning (${winnerHand?.stats.coinSources.codeOfLaws ?? 0}/${earned.granted.capacity})`,
      )
      codeOfLawsCoin = earned.granted
    }
  }

  // Aztecs (civilization card): 3 trade for winning a battle, and 1 culture for each unit killed in a battle they fought,
  // killed units of both sides counted. A side the barbarians fight on is not a player's own army, so it never counts.
  // The trade stops at the ceiling: only what fits is gained, and `aztecs` records that, so the undo takes back the same
  let aztecs: { readonly playerId: string; readonly trade: number; readonly culture: number } | undefined
  const aztec = [battle.attacker, battle.defender].find(
    (side) => side.kind === 'player' && findPlayer(nextState, side.playerId)?.civilization?.name === AZTECS,
  )
  const aztecHand = aztec === undefined ? undefined : findPlayer(nextState, aztec.playerId)
  if (aztec !== undefined && aztecHand !== undefined) {
    const won = outcome !== null && outcome.winner.kind === 'player' && outcome.winner.playerId === aztec.playerId
    const room = Math.max(0, tradeCeilingOf(aztecHand.civilization?.name) - aztecHand.stats.trade)
    const trade = won ? Math.min(AZTEC_WIN_TRADE, room) : 0
    const culture = [...battle.arena, ...battle.departedUnits].filter((unit) => unit.killed).length
    if (trade > 0 || culture > 0) {
      const gained = [
        trade > 0 ? `${trade} (${aztecHand.stats.trade + trade}) trade for winning` : undefined,
        culture > 0 ? `${culture} (${aztecHand.stats.culture + culture}) culture for the ${culture === 1 ? 'unit' : 'units'} killed` : undefined,
      ].filter((part) => part !== undefined)
      nextState = appendPublicLog(
        withPlayer(nextState, {
          ...aztecHand,
          stats: { ...aztecHand.stats, trade: aztecHand.stats.trade + trade, culture: aztecHand.stats.culture + culture },
        }),
        aztecHand.username,
        aztecHand.playerId,
        `gains ${gained.join(' and ')} as the Aztecs`,
      )
      aztecs = { playerId: aztecHand.playerId, trade, culture }
    }
  }

  // The killed units' cards go to the discard pile. The Chinese may take one back afterwards (`chineseSaveAction`)
  const killed = discardKilledUnits(nextState, announcedBattle)
  nextState = killed.state

  // Only now, so the discard above recorded where each killed card stood
  const emptiedBattlehands: EmptiedBattlehand[] = []
  for (const playerId of shownBattlehands) {
    const owner = findPlayer(nextState, playerId)
    // Recorded even with no survivor, so an undo still replaces a battlehand drawn since
    if (owner === undefined) continue
    const shown = new Set(owner.battlehand.map((unit) => unit.id))
    emptiedBattlehands.push({
      playerId,
      unitIds: [...shown],
      hiddenIds: owner.items.filter((item) => shown.has(item.id) && item.hidden).map((item) => item.id),
    })
    nextState = withPlayer(nextState, {
      ...owner,
      battlehand: [],
      items: owner.items.map((item) => (shown.has(item.id) ? { ...item, hidden: false } : item)),
    })
  }

  // The barbarians are not anybody's units: all of them go to the discard pile with the battle
  let barbariansDiscarded: EndedBattle['barbariansDiscarded']
  const barbarianSide = [battle.attacker, battle.defender].find((side) => side.kind === 'barbarians')
  const controller = barbarianSide === undefined ? undefined : findPlayer(nextState, barbarianSide.playerId)
  if (controller !== undefined && controller.barbarians.length > 0) {
    const put = putBarbariansOnDiscard(nextState, controller)
    nextState = put.state
    barbariansDiscarded = { playerId: controller.playerId, units: put.units }
  }

  // The Romans' and the Chinese's conquests (civ cards): a won battle for the village or city their army stands on makes an
  // offer they answer later; the pending conquests of the combatants are used up whatever the outcome
  const settled = settleConquests(nextState, battle, outcome?.winner.side ?? null)
  nextState = settled.state

  // A fortification is used up by the battle for its city, whoever won (Fame and Fortune p. 7, the human)
  const defence = summaries.find((s) => s.side === 'defender')?.cityDefence ?? null
  const fortification =
    defence?.fortificationPieceId == null
      ? undefined
      : state.board.pieces.find((piece) => piece.id === defence.fortificationPieceId)
  if (fortification !== undefined) {
    const removed = removePiece(nextState, {
      playerId: input.playerId,
      pieceId: fortification.id,
      ...(input.at === undefined ? {} : { at: input.at }),
    })
    if (removed.ok) {
      nextState = appendPublicLog(
        removed.value,
        player.username,
        player.playerId,
        `removes the fortification of ${defence?.cityLabel ?? 'the city'}: the battle used it up`,
      )
    }
  }

  // The winner receives the loot and takes it as effects (`loot.ts`): the loser of a won battle between players, the
  // barbarians being nobody's. No claim when the loser has nothing to take, or the attacker took a capital.
  let lootClaimId: string | undefined
  let boardEffects: BattleBoardEffects | undefined
  // Use the original board before any city or figure leaves it. A village requires a confirmed conquest on that square.
  const village = settled.conquest?.pending.find((entry) => entry.kind === 'village' && entry.playerId === winner?.playerId)
  const square = village !== undefined && loser?.kind === 'barbarians' && settled.conquest?.offerIds.length
    ? { cell: village, label: village.square }
    : battleSquareOf(state, battle)
  if (outcome !== null && outcome.winner.kind === 'player' && loser !== undefined && loser.kind === 'player') {
    // Make the claim before razing the city its amount was judged on.
    const looted = createLootClaim(nextState, {
      winnerId: outcome.winner.playerId,
      loserId: loser.playerId,
      source: 'battle',
      square: defence?.cityLabel ?? square?.label ?? '',
      battle: announcedBattle,
    })
    nextState = looted.state
    lootClaimId = looted.claimId ?? undefined
    // Between two players, on a known square: the loser's figures there die, a capital that fell is a military victory, a city
    // that is not the capital is razed
    if (square !== undefined) {
      boardEffects = applyBattleBoardEffects(nextState, {
        battle: announcedBattle,
        winnerId: outcome.winner.playerId,
        loserId: loser.playerId,
        defence,
        square,
        actorId: input.playerId,
        at: input.at,
      })
      nextState = boardEffects.state
    }
  }

  const casualties = winner?.kind === 'player' ? applyWinnerArmyLosses(nextState, battle, winner, square, input) : undefined
  if (casualties !== undefined) nextState = casualties.state

  // Keep the battle as it stood so its ender can undo an accidental press and
  // everyone can still see how it ended (`lastBattle`, ids scrubbed). The log
  // line above carries no unit names.
  return ok({
    ...nextState,
    battle: null,
    endedBattle: {
      battle: announcedBattle,
      endedBy: input.playerId,
      summary: summaries,
      ...(fortification === undefined ? {} : { fortification }),
      ...(codeOfLawsCoin === undefined ? {} : { codeOfLawsCoin }),
      ...(aztecs === undefined ? {} : { aztecs }),
      ...(killed.discarded.length === 0 ? {} : { killedDiscarded: killed.discarded }),
      ...(emptiedBattlehands.length === 0 ? {} : { emptiedBattlehands }),
      ...(barbariansDiscarded === undefined ? {} : { barbariansDiscarded }),
      // The killed units were named above, so a later Reveal battlehand does not list them again
      ...(shownBattlehands.length === 0 ? {} : { killedRevealed: shownBattlehands }),
      ...(settled.conquest === undefined ? {} : { conquest: settled.conquest }),
      ...(lootClaimId === undefined ? {} : { lootClaimId }),
      ...(boardEffects?.militaryVictory === undefined ? {} : { militaryVictory: boardEffects.militaryVictory }),
      ...(boardEffects?.killedFigures === undefined ? {} : { killedFigures: boardEffects.killedFigures }),
      ...(casualties?.armySavingUnits === undefined ? {} : { armySavingUnits: casualties.armySavingUnits }),
      ...(casualties?.losses === undefined ? {} : { winnerLosses: casualties.losses }),
      ...(boardEffects?.razed === undefined ? {} : { razed: boardEffects.razed }),
    },
  })
}

// ---------------------------------------------------------------------------
// undoEndBattle
// ---------------------------------------------------------------------------

export interface UndoEndBattleInput {
  readonly playerId: string
  /** ISO timestamp for the board history entry that puts a fortification back. */
  readonly at?: string
}

/** Sets `inBattle` on an arena unit's source card, if the card is still there. */
function lockArenaUnitCard(
  state: GameState,
  arenaUnit: ArenaUnit,
  ownerSide: BattleSide,
): GameState {
  const owner = findPlayer(state, ownerSide.playerId)
  if (owner === undefined) return state

  if (ownerSide.kind === 'barbarians') {
    return withPlayer(state, {
      ...owner,
      barbarians: owner.barbarians.map((u) =>
        u.id === arenaUnit.unit.id ? { ...u, inBattle: true } : u,
      ),
    })
  }
  return withPlayer(state, {
    ...owner,
    battlehand: owner.battlehand.map((u) =>
      u.id === arenaUnit.unit.id ? { ...u, inBattle: true } : u,
    ),
    items: owner.items.map((it) =>
      it.id === arenaUnit.unit.id ? ({ ...it, inBattle: true } as typeof it) : it,
    ),
  })
}

/**
 * Brings back the battle that "End battle" just discarded, for the player who
 * pressed it. No vote: the human decided the ender alone may take it back.
 *
 * Available until a new battle is initiated; other game actions do not expire
 * it. Only the battle comes back: the arena, the turn, `inBattle` on the
 * source cards, the battlehands End battle emptied (face down again) and the
 * killed units' cards it put on the discard pile.
 * A card discarded, removed or reshuffled in between is simply skipped, and
 * the arena unit keeps its own snapshot of it.
 *
 * Like the other arena log lines it never sets `item` on the entry —
 * `initiateUndo` treats any entry with an `item` as undoable (see
 * `appendRollingArenaLog`). The earlier "ends the battle" line stays.
 *
 * The trade and culture the Aztecs gained for the battle go back with it, exactly as recorded in `endedBattle.aztecs`. When
 * they no longer hold all of it the undo is refused (`END_BATTLE_UNDO_AZTEC_SPENT`) and nothing changes: the ender undoes
 * alone, so a partial take-back would let a spent reward be earned again.
 *
 * Errors: a battle is already active (`BATTLE_ALREADY_ACTIVE`), nothing was
 * ended (`NO_BATTLE_ACTIVE`), the caller is not who ended it
 * (`NOT_IN_THIS_BATTLE`), or the Aztec reward was spent (`END_BATTLE_UNDO_AZTEC_SPENT`).
 */
export function undoEndBattle(
  state: GameState,
  input: UndoEndBattleInput,
): ActionResult {
  const found = requireAccess(state, input.playerId)
  if (!found.ok) return found
  const player = found.value

  if (state.battle !== null) return err({ kind: 'BATTLE_ALREADY_ACTIVE' })
  const ended = state.endedBattle
  if (ended === null) return err({ kind: 'NO_BATTLE_ACTIVE' })
  if (ended.endedBy !== input.playerId) {
    return err({ kind: 'NOT_IN_THIS_BATTLE', playerId: input.playerId })
  }

  // What the Aztecs gained for this battle must still be there: the ender may undo alone, so a reward that was spent
  // cannot be taken back in part (and the loop of spend, undo and win again is closed). Nothing has changed at this point
  const aztecs = ended.aztecs
  const aztecHand = aztecs === undefined ? undefined : findPlayer(state, aztecs.playerId)
  if (aztecs !== undefined && aztecHand !== undefined && (aztecHand.stats.trade < aztecs.trade || aztecHand.stats.culture < aztecs.culture)) {
    return err({ kind: 'END_BATTLE_UNDO_AZTEC_SPENT' })
  }

  // The loot this end gave its winner goes back with it, but not once the winner has taken any of it
  const lootClaim = ended.lootClaimId === undefined ? undefined : lootClaimOf(state, ended.lootClaimId)
  if (lootClaim !== undefined && lootClaim.taken.length > 0) {
    return err({
      kind: 'ASSISTED_UNDO_BLOCKED',
      logId: lootClaim.taken.at(-1)?.logId ?? '',
      reason: isLootSettled(state, lootClaim)
        ? 'The winner took loot from this battle in an earlier turn. It can no longer be taken back, so the end of the battle cannot be undone.'
        : 'The winner has taken some of the loot. Undo those takings first, then undo the end of the battle.',
    })
  }

  // What the end took off the board (the loser's figures, a razed city) must be able to come back, or nothing changes
  const restoreBlock = endedBattleRestoreBlock(state, ended)
  if (restoreBlock !== undefined) return err({ kind: 'ASSISTED_UNDO_BLOCKED', logId: '', reason: restoreBlock })

  // The unit the Chinese saved is killed and unsaved again, as it stood in the battle
  const unsave = (unit: ArenaUnit): ArenaUnit => {
    if (unit.id !== ended.chineseSaved) return unit
    const { saved: _saved, ...rest } = unit
    return rest
  }
  const battle: Battle =
    ended.chineseSaved === undefined
      ? ended.battle
      : { ...ended.battle, arena: ended.battle.arena.map(unsave), departedUnits: ended.battle.departedUnits.map(unsave) }
  // The conquest offers this end made are withdrawn and its pending conquests given back; an offer that was answered
  // refuses first, and nothing has changed by then
  const conquestBack = ended.conquest === undefined ? ok(state) : takeBackConquest(state, ended.conquest)
  if (!conquestBack.ok) return conquestBack
  let nextState = conquestBack.value
  if (ended.lootClaimId !== undefined) nextState = removeLootClaim(nextState, ended.lootClaimId)
  // The killed units' cards come back from the discard pile, one that has left it since (reshuffled, traded) is skipped,
  // into the places they had, locked again. Those the Chinese or Florence Nightingale saved since are moved back into place
  const killedBack = (ended.killedDiscarded ?? []).filter(
    (record) => killedCardOnPile(nextState, record) && findPlayer(nextState, record.ownerId) !== undefined,
  )
  // The battlehands come back first, so each killed card finds its old place among them. One drawn since is replaced:
  // it was not this battle's. A card that has left the hand is skipped
  let replacedDraw = false
  for (const emptied of ended.emptiedBattlehands ?? []) {
    const owner = findPlayer(nextState, emptied.playerId)
    if (owner === undefined) continue
    if (owner.battlehand.some((unit) => !emptied.unitIds.includes(unit.id))) replacedDraw = true
    const hidden = new Set(emptied.hiddenIds)
    const items = owner.items.map((item) => (hidden.has(item.id) ? { ...item, hidden: true } : item))
    const battlehand = emptied.unitIds.flatMap((id) => items.filter(isUnit).filter((item) => item.id === id))
    nextState = withPlayer(nextState, { ...owner, items, battlehand })
  }
  for (const record of [...(ended.killedDiscarded ?? [])].reverse()) nextState = restoreKilledCard(nextState, record)
  // The barbarians come back from the discard pile; one that has left it (reshuffled) is skipped. Ones drawn since are
  // replaced, as a battlehand is: they were not this battle's
  let barbariansBack = false
  let replacedBarbarians = false
  const discardedBarbarians = ended.barbariansDiscarded
  const theirs = discardedBarbarians === undefined ? undefined : findPlayer(nextState, discardedBarbarians.playerId)
  if (discardedBarbarians !== undefined && theirs !== undefined) {
    const taken = discardedBarbarians.units.flatMap(({ id, itemNumber }) => {
      const card = nextState.discardedItems.find((item) => item.id === id && item.itemNumber === itemNumber)
      return card !== undefined && isUnit(card) ? [{ ...card, ownerId: theirs.playerId }] : []
    })
    if (taken.length > 0) {
      replacedBarbarians = theirs.barbarians.length > 0
      if (replacedBarbarians) nextState = putBarbariansOnDiscard(nextState, theirs).state
      const ids = new Set(taken.map((unit) => unit.id))
      nextState = {
        ...withPlayer(nextState, { ...findPlayer(nextState, theirs.playerId)!, barbarians: taken }),
        discardedItems: nextState.discardedItems.filter((item) => !ids.has(item.id)),
      }
      barbariansBack = true
    }
  }
  for (const arenaUnit of [...battle.arena, ...battle.departedUnits]) {
    const ownerSide =
      arenaUnit.side === 'attacker' ? battle.attacker : battle.defender
    nextState = lockArenaUnitCard(nextState, arenaUnit, ownerSide)
  }

  // The razed city and the figures the end killed come back first: they went after the fortification
  const boardBack = (ended.winnerLosses?.removed.length ?? 0) + (ended.killedFigures?.length ?? 0) + (ended.razed?.removed.length ?? 0) > 0
  nextState = restoreEndedBattleBoard(nextState, ended, { playerId: player.playerId, ...(input.at === undefined ? {} : { at: input.at }) })
  // The fortification the end removed comes back, unless a board Undo already put it back or the
  // city has received another marker since (one per city)
  const fortification = ended.fortification
  const restoring =
    fortification !== undefined &&
    !nextState.board.pieces.some((piece) => piece.id === fortification.id) &&
    cityMarkerMayReturn(nextState.board, fortification)
  if (restoring) nextState = placeBack(nextState, player, fortification, input.at ?? null)

  // The coin the winner earned for this battle goes back with it, and the turn's use is free again
  const coinBack = ended.codeOfLawsCoin !== undefined
  if (ended.codeOfLawsCoin !== undefined) nextState = returnTechCoin(nextState, ended.codeOfLawsCoin)

  // What the Aztecs gained goes back with it: all of it, as checked above, and exactly what was recorded
  let aztecNote = ''
  const aztecNow = aztecs === undefined ? undefined : findPlayer(nextState, aztecs.playerId)
  if (aztecs !== undefined && aztecNow !== undefined) {
    const trade = aztecNow.stats.trade - aztecs.trade
    const culture = aztecNow.stats.culture - aztecs.culture
    nextState = withPlayer(nextState, { ...aztecNow, stats: { ...aztecNow.stats, trade, culture } })
    // The amount and, in parentheses, the total that is left, as every gain line says it
    const part = (word: string, back: number, left: number): string | undefined => (back === 0 ? undefined : `${back} (${left}) ${word}`)
    aztecNote = ` and takes back ${[part('trade', aztecs.trade, trade), part('culture', aztecs.culture, culture)].filter((x) => x !== undefined).join(' and ')} the Aztecs gained`
  }

  // What came back to the board, as one phrase: the razed city, the killed figures and the fortification
  const backParts = [
    ended.razed === undefined ? undefined : `${ended.razed.cityLabel} with what stood around it`,
    (ended.killedFigures?.length ?? 0) === 0 ? undefined : 'the killed figures',
    (ended.winnerLosses?.removed.length ?? 0) === 0 ? undefined : "the winner's lost armies",
    boardBack && restoring ? 'the fortification' : undefined,
  ].filter((part) => part !== undefined)
  const putBackText =
    backParts.length > 0
      ? ` and puts back ${backParts.length === 1 ? backParts[0] : `${backParts.slice(0, -1).join(', ')} and ${backParts.at(-1)}`}`
      : restoring
        ? ' and puts the fortification back'
        : ''

  nextState = appendPublicLog(
    nextState,
    player.username,
    player.playerId,
    `undoes ending the battle${putBackText}${ended.militaryVictory === undefined ? '' : ', and the military victory is withdrawn'}${coinBack ? ' and takes the Code of Laws coin off' : ''}${aztecNote}${killedBack.length === 0 ? '' : `, and ${killedBack.length === 1 ? 'the killed unit goes' : `the ${killedBack.length} killed units go`} back to the hand`}${barbariansBack ? `, and the barbarians are taken back off the discard pile${replacedBarbarians ? ', replacing those drawn since' : ''}` : ''}${replacedDraw ? ', and the battlehand drawn since is replaced by the one from the battle' : ''}${ended.chineseSaved === undefined ? '' : ', and the saved Chinese unit is killed again'}${(ended.conquest?.offerIds.length ?? 0) === 0 ? '' : ', and the conquest offer is withdrawn'}`,
  )

  return ok({ ...nextState, battle, endedBattle: null })
}

// ---------------------------------------------------------------------------
// The Chinese save a killed unit
// ---------------------------------------------------------------------------

export interface ChineseSaveInput {
  readonly playerId: string
  /** The arena unit id of the killed unit, as `you.chineseSave` lists it. */
  readonly arenaUnitId: string
}

/**
 * The Chinese civilization card: after a battle the Chinese may save one of their killed units, returning it to their
 * standing forces. End battle has discarded the card; this takes it off the pile into the hand and marks the unit
 * `saved` (as Florence Nightingale does). Once per battle, until the next battle starts, by the Chinese player who
 * fought. The public line names the unit, already seen in the arena and on the pile. Undoing End battle takes it back.
 *
 * Errors: nothing to save now (`CHINESE_SAVE_UNAVAILABLE`), or the unit is not one of the choices (`CHINESE_SAVE_INVALID`).
 */
export function chineseSaveAction(state: GameState, input: ChineseSaveInput): ActionResult {
  const found = requireAccess(state, input.playerId)
  if (!found.ok) return found
  const player = found.value

  const candidates = chineseSaveCandidates(state, player)
  const ended = state.endedBattle
  if (candidates.length === 0 || ended === null) return err({ kind: 'CHINESE_SAVE_UNAVAILABLE' })
  const chosen = candidates.find((candidate) => candidate.unit.id === input.arenaUnitId)
  if (chosen === undefined) return err({ kind: 'CHINESE_SAVE_INVALID', arenaUnitId: input.arenaUnitId })

  const mark = (unit: ArenaUnit): ArenaUnit => (unit.id === chosen.unit.id ? { ...unit, saved: true } : unit)
  const battle = { ...ended.battle, arena: ended.battle.arena.map(mark), departedUnits: ended.battle.departedUnits.map(mark) }
  const returned = returnKilledCard(state, chosen.record)
  return ok(
    appendPublicLog(
      { ...returned, endedBattle: { ...ended, battle, chineseSaved: chosen.unit.id } },
      player.username,
      player.playerId,
      `saves the killed ${itemName(chosen.unit.unit)} as the Chinese: it goes back to the hand`,
    ),
  )
}

// ---------------------------------------------------------------------------
// Utility
// ---------------------------------------------------------------------------

/**
 * Returns which side (`'attacker'` or `'defender'`) a player controls, or
 * `null` if they are not a participant.
 */
export function sideForPlayer(
  battle: { attacker: { playerId: string }; defender: { playerId: string } },
  playerId: string,
): BattleSideId | null {
  if (battle.attacker.playerId === playerId) return 'attacker'
  if (battle.defender.playerId === playerId) return 'defender'
  return null
}

// Re-export for convenience
export type { ArenaUnit, BattleSideId }
