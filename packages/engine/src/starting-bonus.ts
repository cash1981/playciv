import type { GameState, Playerhand } from './state.js'

export const STARTING_BONUSES = ['wonder', 'army', 'scout', 'technology', 'boost'] as const
export type StartingBonus = (typeof STARTING_BONUSES)[number]
export const STARTING_BONUS_LABELS: Record<StartingBonus, string> = {
  wonder: 'Random ancient wonder',
  army: 'Extra army',
  scout: 'Extra scout',
  technology: 'Level I technology',
  boost: 'Golden age',
}

export function goldenAge(state: GameState, player: Playerhand, turn: number): boolean {
  return state.live === true && player.startingBonus === 'boost' && turn >= 1 && turn <= 3
}
