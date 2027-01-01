/**
 * What the computer wants, as numbers. One point is about one culture token. They live in
 * `data/computer-weights.json`, which the training script rewrites when a change wins more games
 * (`pnpm train:computer`).
 */

import adjustments from '../../data/computer-civilizations.json' with { type: 'json' }
import data from '../../data/computer-weights.json' with { type: 'json' }

/** An opening with a policy that buys a free tech as the game starts. */
export interface Opening {
  /** The trade the capital is to give at setup; the most there is when no square gives that much. */
  readonly capitalTrade: number
  /** The social policy to take: only Rationalism buys a tech. */
  readonly policy: string
  /** What the free tech is to be, the most wanted first. */
  readonly techs: readonly string[]
}

/** A weight that is a plain number, and one that is a table of names and points. */
type NumberWeight = { [K in keyof Weights]-?: Weights[K] extends number ? K : never }[keyof Weights]

/**
 * What one civilization does differently: a factor on a plain number (1 leaves it as it is) and points added to the entries
 * of a table. They live in `data/computer-civilizations.json`, which `pnpm train:computer --civilizations` rewrites.
 */
export interface Adjustment {
  /** Not a value: moves the computer makes as the game starts (`strategy.ts`). */
  readonly opening?: Opening
  readonly scale?: Readonly<Partial<Record<NumberWeight, number>>>
  readonly techs?: Readonly<Record<string, number>>
  readonly policies?: Readonly<Record<string, number>>
  readonly governments?: Readonly<Record<string, number>>
}

export interface Weights {
  /** The turn the game is expected to end in: what an income is worth depends on the turns left. */
  readonly horizon: number
  readonly tradeIncome: number
  readonly production: number
  readonly cultureIncome: number
  /** Trade that is kept for the next turn, and trade the coming research is about to wipe. */
  readonly trade: number
  readonly spareTrade: number
  readonly culture: number
  readonly coin: number
  /** A resource token in hand, counted once for each kind: what it is kept for is not weighed, so without this it is never harvested. */
  readonly resource: number
  /** Added for each coin already held, so the 15th is worth far more than the first. */
  readonly coinRace: number
  readonly step: number
  readonly stepRace: number
  readonly tech: number
  readonly techRace: number
  readonly techLevel: number
  readonly city: number
  readonly army: number
  readonly scout: number
  readonly unit: number
  readonly combat: number
  readonly card: number
  readonly greatPerson: number
  readonly wonder: number
  readonly hut: number
  readonly village: number
  readonly explore: number
  /** The part of a new city's worth that a scout on its way to the site counts already. */
  readonly site: number
  readonly gather: number
  /** What a goal is still worth for each turn of movement it is away. */
  readonly patience: number
  readonly conquest: number
  readonly fear: number
  /** How much the opponent's standing counts against the computer's own. */
  readonly rival: number
  /** What an opponent who is about to win counts against the computer, on top of their standing. */
  readonly threat: number
  /**
   * How hard the advice of `strategy.ts` is pushed; 0 switches a piece off. Trade in the opening, cities founded early, the
   * advised techs, how much a threat of loot takes off the coin race, how far culture waits for a level 3 tech, and how much
   * more an attack is feared on the way to a culture victory.
   */
  readonly openingTrade: number
  readonly earlyCity: number
  readonly techPath: number
  readonly lootRisk: number
  readonly techFirst: number
  readonly guard: number
  /**
   * Against an opponent on the way to a culture or economic victory (human, 2027-01-01): how much going after their figures
   * counts, as a part of `conquest`, and how much more units and combat bonus are worth. And the part of its worth that a city
   * with little production loses. 0 switches a piece off.
   */
  readonly raid: number
  readonly arm: number
  readonly weakCity: number
  /**
   * The same pull towards any opponent's figures, racing or not, as a part of `conquest`: every unit they lose makes their
   * cities easier to take (a scout costs them no unit, but is free to take and may give loot). And what a marker on Endowment for the Arts counts as, more the further the computer is on the
   * culture track.
   */
  readonly attrit: number
  readonly arts: number
  /** What each tech is good for beyond its place in the pyramid. A tech not listed is worth nothing extra. */
  readonly techs: Readonly<Record<string, number>>
  /** The social policies, the best first when a slot opens. */
  readonly policies: Readonly<Record<string, number>>
  readonly governments: Readonly<Record<string, number>>
  /** The civilization's opening, where it has one: set by `weightsFor`, not part of the shared numbers. */
  readonly opening?: Opening
  /** By civilization name. A profile without it gets the bundled adjustments; `{}` switches them all off. */
  readonly civilizations?: Readonly<Record<string, Adjustment>>
}

export const DEFAULT_WEIGHTS: Weights = data

export const CIVILIZATION_ADJUSTMENTS: Readonly<Record<string, Adjustment>> = adjustments

const added = (table: Readonly<Record<string, number>>, more: Readonly<Record<string, number>> = {}): Readonly<Record<string, number>> =>
  Object.fromEntries([...new Set([...Object.keys(table), ...Object.keys(more)])].map((name) => [name, (table[name] ?? 0) + (more[name] ?? 0)]))

/** What the computer wants when it plays `civilization`. */
export function weightsFor(weights: Weights, civilization: string | undefined): Weights {
  const adjustment = civilization === undefined ? undefined : (weights.civilizations ?? CIVILIZATION_ADJUSTMENTS)[civilization]
  if (adjustment === undefined) return weights
  const scaled = Object.entries(adjustment.scale ?? {}).map(([name, factor]) => [name, weights[name as NumberWeight] * factor])
  return {
    ...weights,
    ...(Object.fromEntries(scaled) as Partial<Weights>),
    techs: added(weights.techs, adjustment.techs),
    policies: added(weights.policies, adjustment.policies),
    governments: added(weights.governments, adjustment.governments),
    ...(adjustment.opening === undefined ? {} : { opening: adjustment.opening }),
  }
}
