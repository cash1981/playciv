/**
 * The Great Persons played during a battle (issue #301): Leonidas, Joan of Arc and Florence Nightingale.
 * Sun Tzu passes the battle turn and has his own arena action (`sunTzuPass`).
 *
 * The battle is public, so a bonus or a saved unit is plain state on it. Each card names who may play it
 * (`battleCardBlock`); `applyBattleCard` changes the battle and `undoBattleCard` takes it back.
 */

import type { ArenaUnit, Battle, BattleSideId } from './battle.js'
import { endedBattleRestoreBlock, restoreEndedBattleBoard } from './loot-board.js'
import type { EndedBattle, GameState, Playerhand } from './state.js'
import type { DiscardedKilledCard } from './killed-units.js'
import { killedUnsaved, killedCardOnPile, rediscardKilledCard, returnKilledCard } from './killed-units.js'

export const LEONIDAS = 'Leonidas'
export const JOAN_OF_ARC = 'Joan of Arc'
export const NIGHTINGALE = 'Florence Nightingale'
export const SUN_TZU = 'Sun Tzu'
export const ZHUKOV = 'Georgy Zhukov'
export const GUSTAVUS = 'Gustavus Adolphus'

/** What Leonidas adds to the combat bonus (card text). */
export const LEONIDAS_BONUS = 8
/** What Sun Tzu costs to pass the battle turn (card text). */
export const SUN_TZU_COST = 3

/** The cards `applyBattleCard` carries out. */
export const BATTLE_CARDS: ReadonlySet<string> = new Set([LEONIDAS, JOAN_OF_ARC, NIGHTINGALE, ZHUKOV, GUSTAVUS])

const other = (side: BattleSideId): BattleSideId => (side === 'attacker' ? 'defender' : 'attacker')

/** The side a player fights on in this battle. The controller of the barbarians is not a combatant for a card. */
export function playerSideOf(battle: Battle, playerId: string): BattleSideId | null {
  if (battle.attacker.kind === 'player' && battle.attacker.playerId === playerId) return 'attacker'
  if (battle.defender.kind === 'player' && battle.defender.playerId === playerId) return 'defender'
  return null
}

/** The units a side has put in the arena so far, killed or not, and the ones reinforced away. */
export function forceOf(battle: Battle, side: BattleSideId): number {
  return [...battle.arena, ...battle.departedUnits].filter((unit) => unit.side === side).length
}

/**
 * The units a side has in the battle for Leonidas: the units drawn for it (the battlehand, or the barbarians), or the
 * ones put in the arena if that is more. The number of units drawn is public (the units themselves are not), so both
 * sides can count it before a unit is placed (human, 2026-11-03: 5 units against 3 is enough).
 */
export function unitsInBattle(state: GameState, battle: Battle, side: BattleSideId): number {
  const sideOf = side === 'attacker' ? battle.attacker : battle.defender
  const owner = state.players.find((candidate) => candidate.playerId === sideOf.playerId)
  const drawn = owner === undefined ? 0 : sideOf.kind === 'barbarians' ? owner.barbarians.length : owner.battlehand.length
  return Math.max(drawn, forceOf(battle, side))
}

/** The killed units of a side that Nightingale can still save, also the ones another unit has since replaced on their front. */
const killedOf = (battle: Battle, side: BattleSideId): readonly ArenaUnit[] =>
  killedUnsaved(battle).filter((unit) => unit.side === side)

/** The ids of every unit of a side that has been killed, saved or not. */
const killedIdsOf = (battle: Battle, side: BattleSideId): readonly string[] =>
  [...battle.arena, ...battle.departedUnits].filter((unit) => unit.side === side && unit.killed).map((unit) => unit.id)

/** Zhukov's wounds the player has earned and not yet dealt: their units killed since the card was played. */
export function zhukovOwed(battle: Battle, playerId: string): number {
  const entry = (battle.zhukov ?? []).find((candidate) => candidate.playerId === playerId)
  const side = playerSideOf(battle, playerId)
  if (entry === undefined || side === null) return 0
  return Math.max(0, killedIdsOf(battle, side).filter((id) => !entry.deadIds.includes(id)).length - entry.dealt)
}

/** The wounds Zhukov has dealt for the card play `actionId`, in the battle on now or the one set aside. */
export function zhukovDealt(state: GameState, actionId: string): number {
  const entries = [...(state.battle?.zhukov ?? []), ...(state.endedBattle?.battle.zhukov ?? [])]
  return entries.find((entry) => entry.actionId === actionId)?.dealt ?? 0
}

/** The wounds a tech's Iron ability deals "while involved in a battle", up to this many (card text, issue #327). */
export const TECH_WOUNDS: Readonly<Record<string, number>> = { Mathematics: 3, Ballistics: 6 }

/** The wounds the player has paid for with `tech` in this battle and not yet dealt. */
export function techWoundsOwed(battle: Battle, playerId: string, tech: string): number {
  return (battle.techWounds ?? [])
    .filter((entry) => entry.playerId === playerId && entry.tech === tech)
    .reduce((sum, entry) => sum + entry.total - entry.dealt, 0)
}

/** The wounds already dealt for the assisted action `actionId`, in the battle on now or the one set aside. */
export function techWoundsDealt(state: GameState, actionId: string): number {
  const entries = [...(state.battle?.techWounds ?? []), ...(state.endedBattle?.battle.techWounds ?? [])]
  return entries.find((entry) => entry.actionId === actionId)?.dealt ?? 0
}

/**
 * The healing techs and the wounds each heals once per battle (card text, issue #354): Animal Husbandry up to a total of 3,
 * Biology all of them (`null`).
 */
export const HEAL_TECHS: Readonly<Record<string, number | null>> = { 'Animal Husbandry': 3, Biology: null }

/** Whether the player has pressed `tech`'s heal in this battle: it works once per battle. */
export const healUsed = (battle: Battle, playerId: string, tech: string): boolean =>
  (battle.heals ?? []).some((entry) => entry.playerId === playerId && entry.tech === tech)

/** The wounds the player has paid for with `tech` in this battle and not yet healed. */
export const healOwed = (battle: Battle, playerId: string, tech: string): number =>
  (battle.heals ?? []).filter((entry) => entry.playerId === playerId && entry.tech === tech).reduce((sum, entry) => sum + entry.total - entry.healed, 0)

/** The wounds already healed for the assisted action `actionId`, in the battle on now or the one set aside. */
export function healsDone(state: GameState, actionId: string): number {
  const entries = [...(state.battle?.heals ?? []), ...(state.endedBattle?.battle.heals ?? [])]
  return entries.find((entry) => entry.actionId === actionId)?.healed ?? 0
}

/** The discarded cards of `killed` that End battle put on the pile and that are still there, for their owner to take back. */
function recoverableKilled(
  state: GameState,
  ended: NonNullable<GameState['endedBattle']>,
  playerId: string,
  killed: readonly ArenaUnit[],
): readonly DiscardedKilledCard[] {
  const cardIds = new Set(killed.map((unit) => unit.unit.id))
  return (ended.killedDiscarded ?? []).filter(
    (record) => record.ownerId === playerId && cardIds.has(record.cardId) && killedCardOnPile(state, record),
  )
}

/**
 * The winner's losses once `saved` more of their casualties are saved (negative: a save is undone). Only Nightingale changes the
 * count; a Chinese save comes after the losses (FAQ p. 2). `returning` are the armies no longer due, and `missing` how many more
 * would be due than were taken. `undefined` when the player is not the winner charged at End battle.
 */
function lossesAfter(ended: EndedBattle, playerId: string, saved: number) {
  const losses = ended.winnerLosses
  if (losses === undefined || losses.playerId !== playerId) return undefined
  const killed = losses.killed - saved
  const due = Math.min(Math.floor(Math.max(killed, 0) / 2), losses.cap)
  return {
    returning: losses.removed.slice(due),
    missing: Math.max(due - losses.removed.length, 0),
    remaining: { ...losses, killed, removed: losses.removed.slice(0, due) },
  }
}

/**
 * Why a Nightingale play on the battle End battle closed cannot be undone now, or `undefined`. Its saves are in the winner's
 * loss count: taking them back must not call for an army the end did not take.
 */
export function battleCardUndoBlock(state: GameState, effect: BattleCardEffect, playerId: string, name: string): string | undefined {
  const ended = state.endedBattle
  if (ended === null || ended.battle.id !== effect.battleId) return undefined
  const saved = effect.saved ?? []
  if (saved.some((id) => ended.armySavingUnits?.includes(id)) || (lossesAfter(ended, playerId, -saved.length)?.missing ?? 0) > 0) {
    return `${name} spared an army. Undo End battle first.`
  }
  return undefined
}

/**
 * Why the player cannot play a battle card now, or `undefined` when they can. Leonidas and Joan of Arc are for the
 * defender; Leonidas also needs fewer units played than the opponent, which is judged when it is played.
 */
export function battleCardBlock(state: GameState, player: Playerhand, name: string): string | undefined {
  // Florence Nightingale saves the killed units "after a battle" (human, 2026-11-03), so she can also be played on the
  // battle End battle has just set aside, by whichever combatant holds her, until the next battle starts
  const battle = state.battle ?? (name === NIGHTINGALE ? (state.endedBattle?.battle ?? null) : null)
  if (battle === null) return name === NIGHTINGALE ? 'Played during a battle, or right after it.' : 'Played during a battle.'
  const side = playerSideOf(battle, player.playerId)
  if (side === null) return 'You are not fighting in this battle.'
  switch (name) {
    case LEONIDAS: {
      if (side !== 'defender') return 'Leonidas can be played only by the defender.'
      if ((battle.cardBonuses ?? []).some((bonus) => bonus.card === LEONIDAS && bonus.playerId === player.playerId)) {
        return 'Leonidas has already been played in this battle.'
      }
      const own = unitsInBattle(state, battle, side)
      const theirs = unitsInBattle(state, battle, other(side))
      if (own >= theirs) {
        return `Leonidas needs fewer units than your opponent: you have ${own}, they have ${theirs}.`
      }
      return undefined
    }
    case JOAN_OF_ARC:
      if (side !== 'defender') return 'Joan of Arc can be played only by the defender.'
      if (player.stats.culture <= 0) return 'You have no unspent culture for Joan of Arc to add.'
      return undefined
    case ZHUKOV:
      return (battle.zhukov ?? []).some((entry) => entry.playerId === player.playerId)
        ? 'Georgy Zhukov has already been played in this battle.'
        : undefined
    case NIGHTINGALE: {
      const killed = killedOf(battle, side)
      if (killed.length === 0) return 'None of your units has been killed in this battle.'
      // After the battle only a card still on the discard pile can come back: a reshuffle may have taken it into the deck
      if (state.battle === null && state.endedBattle !== null) {
        const returned = recoverableKilled(state, state.endedBattle, player.playerId, killed)
        if (returned.length === 0) return 'None of your killed units can come back: their cards are no longer on the discard pile.'
        const after = lossesAfter(state.endedBattle, player.playerId, returned.length)
        if (after !== undefined && after.returning.length > 0) {
          return endedBattleRestoreBlock(state, { winnerLosses: { ...after.remaining, removed: after.returning } })
        }
      }
      return undefined
    }
    default:
      return undefined
  }
}

/** What a battle card changed in its battle, kept on the card play so an undo can take it back. */
export interface BattleCardEffect {
  readonly battleId: string
  readonly bonus?: number
  readonly saved?: readonly string[]
  /** Florence Nightingale after the battle: the discarded cards she took back into the hand, for an undo to discard again. */
  readonly returned?: readonly DiscardedKilledCard[]
  readonly zhukov?: boolean
}

export interface AppliedBattleCard {
  readonly state: GameState
  readonly effect: BattleCardEffect
  /** The end of the public line. */
  readonly said: string
}

/** Carries out a battle card that `battleCardBlock` allowed. `actionId` ties the bonus to the card play. */
export function applyBattleCard(
  state: GameState,
  player: Playerhand,
  name: string,
  actionId: string,
): AppliedBattleCard | undefined {
  if (name === NIGHTINGALE) {
    // The battle on now, or the one that has just ended
    const ended = state.battle === null ? state.endedBattle : null
    const target = state.battle ?? ended?.battle ?? null
    const own = target === null ? null : playerSideOf(target, player.playerId)
    if (target === null || own === null) return undefined
    const killed = killedOf(target, own)
    // After the battle only the units whose cards can come back are saved
    const returned = ended === null ? [] : recoverableKilled(state, ended, player.playerId, killed)
    const savedUnits = ended === null ? killed : killed.filter((unit) => returned.some((record) => record.cardId === unit.unit.id))
    if (ended !== null && returned.length === 0) return undefined
    const saved = savedUnits.map((unit) => unit.id)
    const mark = (unit: ArenaUnit): ArenaUnit => (saved.includes(unit.id) ? { ...unit, saved: true } : unit)
    const marked = { ...target, arena: target.arena.map(mark), departedUnits: target.departedUnits.map(mark) }
    if (ended === null) {
      return {
        state: { ...state, battle: marked },
        effect: { battleId: target.id, saved },
        said: `, saving ${saved.length} killed unit${saved.length === 1 ? '' : 's'}: they stay in the hand`,
      }
    }
    // After the battle End battle has discarded the killed units' cards: the saved ones go back to the hand
    const back = returned.reduce((next, record) => returnKilledCard(next, record), state)
    // Every recovered card counts, even while the cap keeps the armies off: a later save may then bring one back
    const after = lossesAfter(ended, player.playerId, returned.length)
    const returning = after?.returning ?? []
    const count = returning.length
    const updated = {
      ...ended,
      battle: marked,
      ...(after === undefined ? {} : { winnerLosses: after.remaining }),
      ...(count === 0 ? {} : { armySavingUnits: [...(ended.armySavingUnits ?? []), ...saved] }),
    }
    const restored = count === 0 || after === undefined
      ? back
      : restoreEndedBattleBoard(back, { winnerLosses: { ...after.remaining, removed: returning } }, { playerId: player.playerId })
    return {
      state: { ...restored, endedBattle: updated },
      effect: { battleId: target.id, saved, returned },
      said: `, saving ${saved.length} killed unit${saved.length === 1 ? '' : 's'}: they go back to the hand` +
        (count === 0 ? '' : `, and ${count === 1 ? '1 army returns' : count + ' armies return'} to the battle square`),
    }
  }
  const battle = state.battle
  if (battle === null) return undefined
  const side = playerSideOf(battle, player.playerId)
  if (side === null) return undefined
  if (name === ZHUKOV) {
    const entry = { playerId: player.playerId, deadIds: killedIdsOf(battle, side), dealt: 0, actionId }
    return {
      state: { ...state, battle: { ...battle, zhukov: [...(battle.zhukov ?? []), entry] } },
      effect: { battleId: battle.id, zhukov: true },
      said: ', dealing 1 wound to an enemy unit each time one of their units is killed from now on',
    }
  }
  const amount = name === LEONIDAS ? LEONIDAS_BONUS : name === JOAN_OF_ARC ? player.stats.culture : undefined
  if (amount === undefined) return undefined
  const cardBonuses = [...(battle.cardBonuses ?? []), { playerId: player.playerId, card: name, amount, actionId }]
  return {
    state: { ...state, battle: { ...battle, cardBonuses } },
    effect: { battleId: battle.id, bonus: amount },
    said: `, adding ${amount} to the combat bonus until the battle ends`,
  }
}

/** A battle without what a card play changed in it. */
function withoutCard(battle: Battle, effect: BattleCardEffect, actionId: string): Battle {
  const saved = effect.saved ?? []
  const clear = (unit: ArenaUnit): ArenaUnit => {
    if (!saved.includes(unit.id)) return unit
    const { saved: _saved, ...rest } = unit
    return rest
  }
  return {
    ...battle,
    arena: battle.arena.map(clear),
    departedUnits: battle.departedUnits.map(clear),
    cardBonuses: (battle.cardBonuses ?? []).filter((bonus) => bonus.actionId !== actionId),
    zhukov: (battle.zhukov ?? []).filter((entry) => entry.actionId !== actionId),
  }
}

/**
 * Takes a battle card back, from the battle it was played in: the one on now, or the one End battle has set aside
 * for its ender to bring back, which must not return with the card's bonus in it. A battle that is gone altogether
 * has nothing left to take back (its result stands), so the card alone returns.
 */
export function undoBattleCard(state: GameState, effect: BattleCardEffect, actionId: string, playerId: string): GameState {
  const battle = state.battle
  if (battle !== null && battle.id === effect.battleId) {
    return { ...state, battle: withoutCard(battle, effect, actionId) }
  }
  const ended = state.endedBattle
  if (ended !== null && ended.battle.id === effect.battleId) {
    const discarded = (effect.returned ?? []).reduce((next, record) => rediscardKilledCard(next, record), state)
    // Its saved units count among the winner's casualties again (`battleCardUndoBlock` has checked no army is then due)
    const after = lossesAfter(ended, playerId, -(effect.saved ?? []).length)
    return {
      ...discarded,
      endedBattle: {
        ...ended,
        battle: withoutCard(ended.battle, effect, actionId),
        ...(after === undefined ? {} : { winnerLosses: { ...after.remaining, removed: ended.winnerLosses?.removed ?? [] } }),
      },
    }
  }
  return state
}
