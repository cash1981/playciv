/**
 * Technologies across levels 1–5 in print order. Space Flight (level 5) has no
 * spreadsheet row and is included here directly so each game still gets a fresh
 * TechItem instance.
 */

export type TechLevel = 1 | 2 | 3 | 4 | 5

export interface TechDefinition {
  readonly level: TechLevel
  readonly name: string
}

export const TECHS: readonly TechDefinition[] = [
  { level: 1, name: 'Animal Husbandry' },
  { level: 1, name: 'Agriculture' },
  { level: 1, name: 'Code of Laws' },
  { level: 1, name: 'Currency' },
  { level: 1, name: 'Horseback Riding' },
  { level: 1, name: 'Masonry' },
  { level: 1, name: 'Metalworking' },
  { level: 1, name: 'Navigation' },
  { level: 1, name: 'Philosophy' },
  { level: 1, name: 'Pottery' },
  { level: 1, name: 'Writing' },
  { level: 1, name: 'Navy' },
  { level: 2, name: 'Civil Service' },
  { level: 2, name: 'Chivalry' },
  { level: 2, name: 'Construction' },
  { level: 2, name: 'Democracy' },
  { level: 2, name: 'Engineering' },
  { level: 2, name: 'Irrigation' },
  { level: 2, name: 'Mathematics' },
  { level: 2, name: 'Monarchy' },
  { level: 2, name: 'Mysticism' },
  { level: 2, name: 'Printing Press' },
  { level: 2, name: 'Sailing' },
  { level: 2, name: 'Logistics' },
  { level: 2, name: 'Bureaucracy' },
  { level: 3, name: 'Banking' },
  { level: 3, name: 'Biology' },
  { level: 3, name: 'Communism' },
  { level: 3, name: 'Ecology' },
  { level: 3, name: 'Gunpowder' },
  { level: 3, name: 'Metal Casting' },
  { level: 3, name: 'Military Science' },
  { level: 3, name: 'Railroad' },
  { level: 3, name: 'Steam Power' },
  { level: 3, name: 'Theology' },
  { level: 3, name: 'Education' },
  { level: 4, name: 'Atomic Theory' },
  { level: 4, name: 'Ballistics' },
  { level: 4, name: 'Combustion' },
  { level: 4, name: 'Computers' },
  { level: 4, name: 'Flight' },
  { level: 4, name: 'Mass Media' },
  { level: 4, name: 'Plastics' },
  { level: 4, name: 'Replacement Parts' },
  { level: 5, name: 'Space Flight' },
]
