/**
 * What the computer wants, as numbers. One point is about one culture token. They live in
 * `data/computer-weights.json`, which the training script rewrites when a change wins more games
 * (`packages/engine/scripts/computer-train.mjs`).
 */

import data from '../../data/computer-weights.json' with { type: 'json' }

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
  /** What each tech is good for beyond its place in the pyramid. A tech not listed is worth nothing extra. */
  readonly techs: Readonly<Record<string, number>>
  /** The social policies, the best first when a slot opens. */
  readonly policies: Readonly<Record<string, number>>
  readonly governments: Readonly<Record<string, number>>
}

export const DEFAULT_WEIGHTS: Weights = data
