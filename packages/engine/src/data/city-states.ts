/**
 * City-state tiles in print order, with effect label and artwork key.
 */

export interface CityStateDefinition {
  readonly name: string
  readonly image: string
}

export const CITY_STATES: readonly CityStateDefinition[] = [
  { name: '3 Trades.', image: 'cs1' },
  { name: '3 Cultures.', image: 'cs2' },
  { name: '1 Coin & 1 Hammer.', image: 'cs3' },
  { name: '1 Culture & +2 Combat bonus.', image: 'cs4' },
  { name: '1 Random Resource & 1 Hammer & 1 Trade.', image: 'cs5' },
]
