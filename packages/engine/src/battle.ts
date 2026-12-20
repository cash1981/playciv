/**
 * Battle arena types — the shared state for an active player-vs-player (or
 * player-vs-barbarians) battle. One battle may be active at a time per game.
 *
 * This is entirely new: the old Java backend left battle as an open TODO and
 * never implemented arena tracking. See docs/agents/decisions.md.
 */

import type { Rotation } from './board.js'
import type { CityDefence } from './city-defence.js'
import type { UnitItem } from './item.js'

/** Which side of the arena. The initiator is always 'attacker', except for the barbarians of Roaming Horde. */
export type BattleSideId = 'attacker' | 'defender'

/**
 * One participant in a battle. Barbarians are their own side: the player to
 * the attacker's left moves for them in a village fight (the defender), the
 * player who plays Roaming Horde moves for them as the attacker. Their units
 * come from `Playerhand.barbarians` rather than the hand.
 */
export interface BattleSide {
  readonly kind: 'player' | 'barbarians'
  /**
   * The player who controls this side. For barbarians, this is the player to
   * the attacker's left (a village fight) or the player of Roaming Horde.
   */
  readonly playerId: string
}

/**
 * A unit standing in the arena.
 *
 * `unit` is a snapshot taken at placement — the card is face-up from that
 * moment on, so no projection needs to reach into a hidden hand to render it.
 *
 * `attack` and `health` are user-entered, not the card's printed values.
 * Units can be upgraded by techs and wonders without new artwork, so players
 * always type in the current combat stats. They are seeded from the card
 * values as a convenience, but are fully editable.
 *
 * `health` tracks remaining HP; it starts at the entered value and decreases
 * as damage is taken. It may be increased (healing). Both attack and health
 * may be edited by any game member, with every change logged.
 */
export interface ArenaUnit {
  /** Unique id for this slot — not the card id. Generated from `nextId`. */
  readonly id: string
  /** Which side this unit belongs to. */
  readonly side: BattleSideId
  /**
   * Column index. Explicit integer so that killing a unit leaves a gap rather
   * than silently shifting survivors into new matchups. Two units on the same
   * `position` — one per side — face each other. A unit with no opponent on
   * its position is holding an open front.
   */
  readonly position: number
  /** Snapshot of the card at the moment it was placed (for the image and name). */
  readonly unit: UnitItem
  /** Current attack value (user-entered, seeded from card). */
  readonly attack: number
  /**
   * Strength the owner's civilization (the Japanese infantry's +1) and Himeji Samurai Castle (+1 for every unit) add to the
   * printed attack at every level, set when the unit is placed. Absent when there is none, and on saves from before it existed.
   */
  readonly attackBonus?: number
  /**
   * The owner's The Pentagon was active when the unit was placed: no unit trumps it, so it never loses the first strike to
   * the unit facing it. Absent when it is not so, and on saves from before it existed.
   */
  readonly untrumpable?: boolean
  /** Current remaining health (user-entered, seeded from card). */
  readonly health: number
  /** The playerId of whoever dragged the card into the arena. */
  readonly placedBy: string
  /**
   * Visual rotation of the card, in 90° steps. The physical card prints one
   * unit level per edge (e.g. Archer/Catapult/Cannon/Mobile Artillery on an
   * Artillery card); rotating it is how a player shows which level the unit
   * is currently playing at. Purely cosmetic — it does not touch `attack` or
   * `health`, which stay independently user-entered.
   */
  readonly rotation: Rotation
  /**
   * Marked, not removed, when killed — so a kill can be undone (issue #71)
   * right up until the battle ends. The source card is only actually
   * discarded, and this unit dropped from the arena, when the battle ends
   * with this still `true`.
   */
  readonly killed: boolean
  /**
   * Florence Nightingale saved this killed unit: it stays in its owner's hand and is not discarded after the
   * battle. Absent on every unit not saved.
   */
  readonly saved?: boolean
  /**
   * What this unit's latest arrival on its front did, so taking it back off
   * that front (to hand, or to another front) undoes it. `null` when it
   * arrived on an open front with nobody facing it.
   */
  readonly arrival: ArenaArrival | null
  /**
   * Whether the public log has named this unit yet. A placement is only
   * announced when its player ends their battle turn (or the battle ends), so
   * a unit taken back before then never shows up in the log. Absent on units
   * placed before this field existed, which were announced when placed.
   */
  readonly announced?: boolean
}

/** The two things a face-off changes on a unit. */
export interface ArenaVitals {
  readonly health: number
  readonly killed: boolean
}

/**
 * The side effects of a unit arriving on a front. A player who places a unit
 * and then changes their mind expects the arena to look as it did before —
 * the fallen unit it replaced back, the unit it fought unhurt.
 */
export interface ArenaArrival {
  /** Slot id of the fallen unit it displaced into `departedUnits`, or null. */
  readonly displacedId: string | null
  /** The face-off fought on arrival, or null when no living unit faced it. */
  readonly faceOff: ArenaFaceOff | null
}

/**
 * Both units' vitals before and after a face-off. Undoing restores a unit
 * only while it still has the "after" vitals: a later hand HP edit is the
 * player's own and is never overwritten. A kill toggle alone is kept, but the
 * HP the round took still comes back (`restoredVitals`).
 */
export interface ArenaFaceOff {
  /** Null once the opponent has moved, invalidating its restoration. */
  readonly opponentId: string | null
  readonly opponentBefore: ArenaVitals
  readonly opponentAfter: ArenaVitals
  readonly selfBefore: ArenaVitals
  readonly selfAfter: ArenaVitals
}

/**
 * A face-off fought again because a unit's attack changed after it was fought (Metalworking): the record before and after,
 * so taking the change back puts both units where the earlier round left them.
 */
export interface ArenaRefight {
  /** The unit whose arrival fought the round, and the unit it fought. */
  readonly arrivalId: string
  readonly opponentId: string
  readonly previous: ArenaFaceOff
  readonly next: ArenaFaceOff
}

/**
 * A combat bonus a Great Person card added until the battle ends (Leonidas, Joan of Arc). Public: the card was
 * played in the open. `actionId` names the card play, so an undo takes the bonus back.
 */
export interface BattleCardBonus {
  readonly playerId: string
  readonly card: string
  readonly amount: number
  readonly actionId: string
}

/**
 * Georgy Zhukov was played in this battle: each of the player's units killed that was not already dead (`deadIds`,
 * the units dead when the card was played) earns a wound on an enemy unit, `dealt` of which have been dealt.
 * `actionId` names the card play.
 */
export interface ZhukovEntry {
  readonly playerId: string
  readonly deadIds: readonly string[]
  readonly dealt: number
  readonly actionId: string
}

/**
 * Wounds a player paid Iron for with Mathematics or Ballistics (issue #327): up to `total` are dealt to living enemy
 * units in one assignment, after which `total` is lowered to the `dealt` number and the rest is void (issue #455). The
 * same happens to wounds not assigned when the player passes the battle turn. `actionId` names the assisted action, so its undo takes the entry back.
 */
export interface TechWoundEntry {
  readonly playerId: string
  readonly tech: string
  readonly total: number
  readonly dealt: number
  readonly actionId: string
}

/**
 * Animal Husbandry's or Biology's heal, pressed in this battle (issue #354): "Once per battle, heal up to a total of 3 wounds
 * (all wounds) from your units in play." Animal Husbandry owes `total` (3) wounds, healed in one assignment (`total` is then
 * lowered to `healed`); Biology heals every wounded unit when pressed, so `total` is what it healed and `healed` the same. `actionId`
 * names the assisted action, so its undo takes the entry back.
 */
export interface HealEntry {
  readonly playerId: string
  readonly tech: string
  readonly total: number
  readonly healed: number
  readonly actionId: string
}

/** The one battle that may be active in a game at a time. */
export interface Battle {
  /** Unique id — generated by `nextId(state.rng)`. */
  readonly id: string
  readonly attacker: BattleSide
  readonly defender: BattleSide
  /**
   * Whose battle turn it is. Advisory only — not enforced server-side,
   * consistent with how `NOT_YOUR_TURN` is handled elsewhere in the codebase.
   * The UI greys out the "end battle turn" button when it is not your turn.
   */
  readonly turn: BattleSideId
  /**
   * The rank of the barbarians in this battle. Absent for the barbarians of a village fight, who are rank I: their units
   * are placed at the printed card. `2` is Roaming Horde's rank II barbarians: every barbarian unit is placed one level
   * above the printed card (attack and health +1, the card turned one step, as a tech's level does for a player's
   * unit), and a rotate press goes on to level III as usual. Meaningless when neither side is the barbarians.
   */
  readonly barbarianRank?: 2
  /**
   * The city this battle is for, when no army stands on it (Roaming Horde against a city token): the id of the
   * defender's city piece, which adds its defence bonus to the defender's combat bonus like a city an attacking
   * army stands on (`cityDefenceOf`). Absent otherwise: a battle between players derives the city from the board.
   */
  readonly defendedCityId?: string
  readonly arena: readonly ArenaUnit[]
  /**
   * Units reinforced away from their front (issue #74) while the battle is
   * still going. Their source card stays `inBattle` — unavailable — for the
   * rest of the battle, exactly as if they were still standing; it only
   * returns to hand when the battle actually ends (issue #75), the same
   * moment every other arena unit's card does. Never rendered: once
   * reinforced, a unit is gone from the visible arena for good.
   */
  readonly departedUnits: readonly ArenaUnit[]
  /** Combat bonuses from cards played in this battle; absent when none was. */
  readonly cardBonuses?: readonly BattleCardBonus[]
  /** The players who have passed the battle turn with Sun Tzu; he works once per battle. */
  readonly sunTzu?: readonly string[]
  /** The players who have played Georgy Zhukov in this battle; absent when none has. */
  readonly zhukov?: readonly ZhukovEntry[]
  /** The wounds paid for with Mathematics and Ballistics, to be dealt; absent when none was paid. */
  readonly techWounds?: readonly TechWoundEntry[]
  /** The heals used with Animal Husbandry and Biology; absent when none was. */
  readonly heals?: readonly HealEntry[]
}

/** Derived totals per side — computed in `toPlayerView`, never stored. */
export interface BattleSideSummary {
  readonly side: BattleSideId
  readonly kind: 'player' | 'barbarians'
  readonly playerId: string
  /** Display name: the username for players, "Barbarians" for the barbarian side. */
  readonly label: string
  readonly unitCount: number
  readonly totalHealth: number
  readonly totalAttack: number
  /**
   * The player's derived combat bonus (`combatBonusOf`, issue #197) for player
   * sides, plus the defended city's bonus for the defender. Barbarians have no
   * combat bonus; their value is always 0.
   */
  readonly combatBonus: number
  /**
   * The defender only, in a battle for one of their cities (an attacking army on
   * its centre): what the city adds, already counted in `combatBonus`. `null`
   * otherwise. Derived from the public board.
   */
  readonly cityDefence: CityDefence | null
}

/** The sides of a battle, as far as the barbarian helpers need them. */
interface BattleSides {
  readonly attacker: { readonly kind: 'player' | 'barbarians'; readonly playerId: string }
  readonly defender: { readonly kind: 'player' | 'barbarians'; readonly playerId: string }
}

/**
 * The side the barbarians fight on, or `null` when the battle is between two players. A village fight has them as the
 * defender; Roaming Horde has them as the attacker. They are never on both sides.
 */
export function barbarianSideOf(battle: BattleSides): BattleSideId | null {
  if (battle.defender.kind === 'barbarians') return 'defender'
  if (battle.attacker.kind === 'barbarians') return 'attacker'
  return null
}

/**
 * The side of the battle whose barbarians `playerId` controls, or `null` when they control no barbarians in it. The
 * controller moves for the barbarian side with units from `Playerhand.barbarians`, not the battlehand.
 */
export function barbarianSideControlledBy(battle: BattleSides, playerId: string): BattleSideId | null {
  const side = barbarianSideOf(battle)
  return side !== null && battle[side].playerId === playerId ? side : null
}

/** Whether `playerId` controls the barbarians of this battle, whichever side they fight on. */
export function controlsBarbarians(battle: BattleSides, playerId: string): boolean {
  return barbarianSideControlledBy(battle, playerId) !== null
}
