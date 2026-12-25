/**
 * House rules (issue #402): the admin catalog, the usage record kept for later analysis, and the one place the
 * normalised comparison key is made. The catalog seed here is what `JsonFileRepository` starts with; migration
 * `0009_house_rules.sql` seeds D1 with the same rows, and a test keeps the two from drifting apart.
 */

import { AUTOMATED_CATALOG_RULES, automatedCatalogRule } from '@civ/engine'
import type { CatalogAutomation } from '@civ/engine'

/** A rule in the admin-managed catalog. Creators pick from the enabled ones. */
export interface HouseRuleCatalogEntry {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly enabled: boolean
  readonly position: number
  /** Games created with this catalog rule, maintained when the game is created. */
  readonly useCount: number
  readonly createdAt: string
}

/**
 * A catalog entry as creators and admins see it. A rule the game enforces (issue #477) is worded by the engine and
 * carries its `automation`, so no stored or edited text can disagree with what happens in the game.
 */
export function withAutomation(entry: HouseRuleCatalogEntry): HouseRuleCatalogEntry & { readonly automation?: CatalogAutomation } {
  const automated = automatedCatalogRule(entry.id)
  return automated === undefined ? entry : { ...entry, ...automated }
}

/**
 * Whether this is the wording an enforced rule is shown under. The stores keep two texts unique on what is stored,
 * which need not be what is shown (an older or edited row), so no other rule may be given an enforced wording.
 */
export function wordsEnforcedRule(title: string, description: string): boolean {
  const key = normalizedRuleKey(title, description)
  return Object.values(AUTOMATED_CATALOG_RULES).some((rule) => normalizedRuleKey(rule.title, rule.description) === key)
}

/**
 * The entries creators are offered: each with its automation, less a text-only rule worded like an enforced one that
 * is offered too. Such a row could be stored before the enforced wording applied, and the two cannot be told apart.
 */
export function offeredRules(entries: readonly HouseRuleCatalogEntry[]) {
  const shown = entries.map(withAutomation)
  const enforced = new Set(
    shown.filter((entry) => entry.automation !== undefined).map((entry) => normalizedRuleKey(entry.title, entry.description)),
  )
  return shown.filter((entry) => entry.automation !== undefined || !enforced.has(normalizedRuleKey(entry.title, entry.description)))
}

export interface HouseRuleCatalogUpdate {
  readonly title?: string
  readonly description?: string
  readonly enabled?: boolean
  readonly position?: number
}

/** One house rule of one game as it was recorded at creation: the raw text, as typed or copied. */
export interface HouseRuleUseRow {
  readonly gameId: string
  readonly position: number
  readonly catalogId: string | null
  readonly title: string
  readonly description: string
  readonly normalizedKey: string
  /** Filled by a later grouping pass (a language model); always `null` here. */
  readonly clusterId: string | null
  readonly createdAt: string
}

/** Every use of one normalised text, for the admin's usage list and later export. */
export interface HouseRuleUsageGroup {
  readonly normalizedKey: string
  /** The raw text of the newest use. */
  readonly title: string
  readonly description: string
  /** The catalog rule the newest catalog-sourced use came from; `null` when only ever typed by hand. */
  readonly catalogId: string | null
  readonly clusterId: string | null
  readonly count: number
  readonly firstUsedAt: string
  readonly lastUsedAt: string
}

/**
 * Lowercased, trimmed, whitespace-collapsed title and description, joined by a newline. Two rules with the same
 * key are the same wording for counting; anything looser (typos, paraphrases) is for the later grouping pass.
 */
export function normalizedRuleKey(title: string, description: string): string {
  const fold = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase()
  return `${fold(title)}\n${fold(description)}`
}

/** The use rows a new game adds, one per rule, in the order the creator listed them. */
export function houseRuleUseRows(game: {
  readonly id: string
  readonly createdAt: string | null
  readonly houseRules: readonly { readonly title: string; readonly description: string; readonly catalogId: string | null }[]
}): readonly HouseRuleUseRow[] {
  return game.houseRules.map((rule, position) => ({
    gameId: game.id,
    position,
    catalogId: rule.catalogId,
    title: rule.title,
    description: rule.description,
    normalizedKey: normalizedRuleKey(rule.title, rule.description),
    clusterId: null,
    createdAt: game.createdAt ?? '',
  }))
}

/** Groups use rows by normalised key, newest use first. */
export function groupHouseRuleUsage(rows: readonly HouseRuleUseRow[]): readonly HouseRuleUsageGroup[] {
  const newestFirst = [...rows].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || a.gameId.localeCompare(b.gameId) || a.position - b.position,
  )
  const groups = new Map<string, HouseRuleUsageGroup>()
  for (const row of newestFirst) {
    const group = groups.get(row.normalizedKey)
    groups.set(
      row.normalizedKey,
      group === undefined
        ? {
            normalizedKey: row.normalizedKey,
            title: row.title,
            description: row.description,
            catalogId: row.catalogId,
            clusterId: row.clusterId,
            count: 1,
            firstUsedAt: row.createdAt,
            lastUsedAt: row.createdAt,
          }
        : {
            ...group,
            catalogId: group.catalogId ?? row.catalogId,
            clusterId: group.clusterId ?? row.clusterId,
            count: group.count + 1,
            firstUsedAt: row.createdAt,
          },
    )
  }
  return [...groups.values()].sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt) || a.normalizedKey.localeCompare(b.normalizedKey))
}

export const HOUSE_RULE_TITLE_MAX = 60
export const HOUSE_RULE_DESCRIPTION_MAX = 500

const SEED_CREATED_AT = '2026-12-17T00:00:00.000Z'

const SEED: readonly (readonly [string, string, string])[] = [
  ['hr-no-tile-13', 'No Tile 13', 'Tile 13 is banned and is not used on the map.'],
  ['hr-no-relics', 'No Relics', 'Map tiles with relics are not used.'],
  ['hr-city-next-to-city-state', 'City next to city state', 'A city may be built next to a city state. The city state is then disbanded in exchange for 3 culture.'],
  ['hr-advanced-variant', 'Advanced Variant', 'Play with the full advanced variant rules from the Civilization FAQ v2.0: https://playciv.app/help/Civilization%20FAQ_v2.0.pdf'],
  ['hr-egypt-wonder', 'Egypt Wonder', "Egypt's starting wonder cannot be made obsolete by Monarchy."],
  ['hr-nerf-spain', 'Nerf Spain', 'Spain only gets its free buildings in its capital.'],
  ['hr-no-marie-curie', 'No Marie Curie', 'The Great Person Marie Curie is removed from the game.'],
  ['hr-free-building', 'Free building', 'When a player learns a tech that grants a building without a star, that building is built for free.'],
  ['hr-boost-economic-victory', 'Boost economic victory', 'Taking or discarding a coin costs 2 loot, which makes an economic victory a little easier.'],
  ['hr-nerf-arabs', 'Nerf Arabs', 'The Arabs start with 2 optional resources from the market instead of 4.'],
  ['hr-indian-starting-tech', 'Indian starting tech', 'India starts with Mysticism instead of Agriculture, but they have Metropolis.'],
]

/** The catalog a fresh store starts with, in display order. */
export const SEED_HOUSE_RULE_CATALOG: readonly HouseRuleCatalogEntry[] = SEED.map(([id, title, description], index) => ({
  id,
  title,
  description,
  enabled: true,
  position: index + 1,
  useCount: 0,
  createdAt: SEED_CREATED_AT,
}))

/** The most different rule texts the usage list returns; the most used ones are kept, the rest stay in the table. */
export const HOUSE_RULE_USAGE_LIMIT = 1000

/** Keeps the `HOUSE_RULE_USAGE_LIMIT` most used texts (ties: newest first) and returns them newest first. */
export function mostUsedHouseRules(groups: readonly HouseRuleUsageGroup[]): readonly HouseRuleUsageGroup[] {
  if (groups.length <= HOUSE_RULE_USAGE_LIMIT) return groups
  const newestFirst = (a: HouseRuleUsageGroup, b: HouseRuleUsageGroup): number =>
    b.lastUsedAt.localeCompare(a.lastUsedAt) || a.normalizedKey.localeCompare(b.normalizedKey)
  return [...groups]
    .sort((a, b) => b.count - a.count || newestFirst(a, b))
    .slice(0, HOUSE_RULE_USAGE_LIMIT)
    .sort(newestFirst)
}

/** Control, zero-width and bidirectional characters: invisible, so two texts that differ only by them would look alike. */
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g

/**
 * A title or description in NFC without invisible characters, trimmed and length-checked; `undefined` when it is not
 * a string or out of range. What is checked, counted and shown is the same string.
 */
export function checkedRuleText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.normalize('NFC').replace(INVISIBLE, '').trim()
  return text.length >= 1 && text.length <= max ? text : undefined
}
