/**
 * The house rules the game itself enforces (issue #477). A rule is enforced only when the game carries its
 * `automation` identifier, which is stamped at creation; a game created before that keeps the same rule as text.
 *
 * The eight below are catalog rules (issue #402), keyed by their catalog id. Their wording lives here, so the text
 * a player accepts cannot disagree with what the engine does. `tileChoice` is the built-in Live rule
 * (`actions/tile-choice.ts`) and is not a catalog entry.
 */

export type CatalogAutomation =
  | 'noTile13'
  | 'noRelics'
  | 'cityNextToCityState'
  | 'nerfSpain'
  | 'noMarieCurie'
  | 'freeBuilding'
  | 'nerfArabs'
  | 'indiaMysticism'

export type HouseRuleAutomation = 'tileChoice' | CatalogAutomation

export interface AutomatedCatalogRule {
  readonly automation: CatalogAutomation
  readonly title: string
  readonly description: string
}

/** Keyed by catalog id (`house_rule_catalog.id`, seeded by migration 0009). */
export const AUTOMATED_CATALOG_RULES: Readonly<Record<string, AutomatedCatalogRule>> = {
  'hr-no-tile-13': {
    automation: 'noTile13',
    title: 'No Tile 13',
    description: 'Tile 13 is banned and is not used on the map.',
  },
  'hr-no-relics': {
    automation: 'noRelics',
    title: 'No Relics',
    description: 'Map tiles with relics are not used.',
  },
  'hr-city-next-to-city-state': {
    automation: 'cityNextToCityState',
    title: 'City next to city state',
    description: 'A city may be built next to a city state. The city state is then disbanded in exchange for 3 culture.',
  },
  'hr-nerf-spain': {
    automation: 'nerfSpain',
    title: 'Nerf Spain',
    description: 'Spain only gets its free buildings in its capital.',
  },
  'hr-no-marie-curie': {
    automation: 'noMarieCurie',
    title: 'No Marie Curie',
    description: 'The Great Person Marie Curie is removed from the game.',
  },
  'hr-free-building': {
    automation: 'freeBuilding',
    title: 'Free building',
    description:
      'When a player learns a tech that grants a building without a star, that building is built for free, on a legal square the player chooses. A starting tech gives no free building.',
  },
  'hr-nerf-arabs': {
    automation: 'nerfArabs',
    title: 'Nerf Arabs',
    description: 'The Arabs start with 2 random resources from the market instead of 4.',
  },
  'hr-indian-starting-tech': {
    automation: 'indiaMysticism',
    title: 'Indian starting tech',
    description: 'India starts with Mysticism instead of Agriculture, but they have Metropolis.',
  },
}

/** The enforced rule behind a catalog id, or `undefined` for a rule that is only text. */
export const automatedCatalogRule = (catalogId: string): AutomatedCatalogRule | undefined =>
  Object.hasOwn(AUTOMATED_CATALOG_RULES, catalogId) ? AUTOMATED_CATALOG_RULES[catalogId] : undefined

/** Whether the game enforces this rule. */
export const hasHouseRule = (
  state: { readonly houseRules?: readonly { readonly automation?: HouseRuleAutomation }[] },
  automation: HouseRuleAutomation,
): boolean => state.houseRules?.some((rule) => rule.automation === automation) === true
