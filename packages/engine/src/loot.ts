/**
 * Loot is taken by the winner (Fame and Fortune p. 7, Wisdom and Warfare p. 6, FAQ 2.0, the human's rulings of 2026-12-15).
 *
 * A won battle gives its winner a loot claim: an amount the winner has received at once and then takes as effects, each one
 * costing 1 or 2 of what is left. The old loser-side `loot()` (the loser sent an item) is gone from the rules: here the winner
 * chooses what to take, and nothing is made of a claim when the loser has nothing to take.
 *
 * - Amount: 1; 2 when the loser (the defender) lost a battle defending a city that is not the capital. An attacker who beats a
 *   defended capital wins the game by military victory instead (a line of its own, not loot), a defender who wins at the capital
 *   gets 1 (human). The barbarians neither get nor give loot. The Mongols get 1 more when they attack and gain loot: the claim is made when something can be taken with the
 *   total (the base and the bonus), so a Mongol attacker can take a 2-loot item that a 1-loot winner could not.
 * - 1 loot: up to 3 trade, up to 3 culture, one resource token (a hut or a village from the hand, the item picked at random),
 *   or the loser discards one coin token of the winner's choice.
 * - 2 loot: a tech the loser has revealed and the winner has not (free, learned with a tech grant), a culture card (random of
 *   the level named), or a coin token moved to the winner's sheet.
 * - With 2 loot: two 1-loot effects (the same one twice is allowed) or one 2-loot effect.
 *
 * Every taking records what its undo needs. The hidden item of a random pick (a hut, a village, a culture card) is chosen with a
 * generator of the claim's own (`LootClaim.rng`) and the winner sees it at once, so that taking is FINAL: it cannot be taken
 * back, which closes both the re-roll and the peek (take, read, undo). The other takings can be undone, last first, so a final
 * taking also holds back every taking before it. The public lines never name a hut, a village or a culture card; the winner's
 * and the loser's private lines do, like the old `loot()`'s.
 *
 * Not modelled: a resource token that lies in the loser's player area (a piece on the board). Only a hut or a village in the hand.
 */

import { moveCollectedToken } from './assisted-resources.js'
import { takeCoinMarker } from './culture-coins.js'
import type { TakenCoinMarker } from './culture-coins.js'
import { areaAt, areaSlotRegion, nextFreeSlot, playerAreas } from './board.js'
import type { BoardPiece } from './board.js'
import { cityDefenceOf, isCapital } from './city-defence.js'
import type { Battle } from './battle.js'
import { coinSourcesOf, findCoinSource } from './coins.js'
import type { CoinSourceKey } from './coins.js'
import { cultureCardsHeld, cultureHandSizeOf, isCultureHandOver } from './culture-hand.js'
import { exchangeableTechs } from './culture-tech-exchange.js'
import type { EngineError } from './errors.js'
import type { Item } from './item.js'
import { revealAll } from './item.js'
import { tradeCeilingOf } from './limits.js'
import { appendPrivateLog, appendPublicLog, itemNumberText } from './log.js'
import { nextId, seedFrom, shuffle } from './random.js'
import type { Rng } from './random.js'
import type { Result } from './result.js'
import { err, ok } from './result.js'
import type { EndedBattle, GameState, Playerhand, TechGrant } from './state.js'
import { findPlayer, withPlayer } from './state.js'
import { grantUndoBlock, waitingCardIds } from './assisted-core.js'
import { markFollowsCard, movePieceUnchecked, putPieceBackKeepingSheet } from './actions/board.js'
import { turnStatus } from './turn.js'
import { GREAT_WALL_ASSET_ID, ownsActiveWonder } from './wonder-effects.js'

/** The civilization whose attacks gain 1 extra loot. */
export const MONGOLS = 'Mongols'

/**
 * The coin counters that count as coin tokens a winner may make the loser discard or steal. An assumption (the rulebooks say
 * "coin token"): the counters that hold tokens won or earned, not the investments and not the ones read from the board
 * (Bank, Great People, terrain, Panama Canal, one-coin techs). One list, so it is easy to change.
 */
export const LOOTABLE_COIN_SOURCES = ['codeOfLaws', 'pottery', 'democracy', 'printingPress', 'education', 'sheet'] as const satisfies readonly CoinSourceKey[]
export type LootableCoinSource = (typeof LOOTABLE_COIN_SOURCES)[number]

export const MAX_LOOT_TRADE = 3
export const MAX_LOOT_CULTURE = 3

export type LootCultureLevel = 'cultureI' | 'cultureII' | 'cultureIII'
export const LOOT_CULTURE_LEVELS: readonly LootCultureLevel[] = ['cultureI', 'cultureII', 'cultureIII']
export type LootResourceKind = 'hut' | 'village'
export const LOOT_RESOURCE_KINDS: readonly LootResourceKind[] = ['hut', 'village']

/** What the winner takes, as the request names it. */
export type LootEffect =
  | { readonly kind: 'trade'; readonly amount: number }
  | { readonly kind: 'culture'; readonly amount: number }
  | { readonly kind: 'resource'; readonly item: LootResourceKind }
  /** An open resource piece (wheat, incense ...) lying in the loser's player area, chosen by the winner. */
  | { readonly kind: 'resourcePiece'; readonly pieceId: string }
  | { readonly kind: 'coinDiscard'; readonly source: LootableCoinSource }
  /** A free tech from the ones the loser has revealed: the winner picks which one in the usual free tech dialog. */
  | { readonly kind: 'tech' }
  | { readonly kind: 'cultureCard'; readonly level: LootCultureLevel }
  | { readonly kind: 'coinSteal'; readonly source: LootableCoinSource }

export type LootEffectKind = LootEffect['kind']

/** The kinds of effect that show the winner a hidden item at once, so they are never taken back. */
export const FINAL_LOOT_EFFECTS: readonly LootEffectKind[] = ['resource', 'cultureCard']
export const isFinalLootEffect = (kind: LootEffectKind): boolean => FINAL_LOOT_EFFECTS.includes(kind)

const COSTS: Readonly<Record<LootEffectKind, 1 | 2>> = {
  trade: 1,
  culture: 1,
  resource: 1,
  resourcePiece: 1,
  coinDiscard: 1,
  tech: 2,
  cultureCard: 2,
  coinSteal: 2,
}

/** What an effect costs of the loot that is left. */
export const lootCostOf = (kind: LootEffectKind): 1 | 2 => COSTS[kind]

/** An effect the winner can take now, with the choices that are open. Never says what a hidden item is. */
export type LootOption =
  | { readonly kind: 'trade'; readonly cost: 1; readonly max: number }
  | { readonly kind: 'culture'; readonly cost: 1; readonly max: number }
  | { readonly kind: 'resource'; readonly cost: 1; readonly items: readonly LootResourceKind[] }
  | { readonly kind: 'resourcePiece'; readonly cost: 1; readonly pieces: readonly { readonly id: string; readonly label: string }[] }
  | { readonly kind: 'coinDiscard'; readonly cost: 1; readonly sources: readonly LootableCoinSource[] }
  | { readonly kind: 'tech'; readonly cost: 2; readonly names: readonly string[] }
  | { readonly kind: 'cultureCard'; readonly cost: 2; readonly levels: readonly LootCultureLevel[] }
  | { readonly kind: 'coinSteal'; readonly cost: 2; readonly sources: readonly LootableCoinSource[] }

/** One taking with what is needed to undo it exactly. */
export type LootTaking = {
  readonly cost: 1 | 2
  /** The id of the public log line that told of it. */
  readonly logId: string
  /** The turn it was taken in; a taking saved before it was recorded gets the turn it is loaded in (`migrate.ts`). */
  readonly turnNumber?: number
  /** Taken when the winner had already finished Movement, so the Undo stays in their view until the next turn. */
  readonly afterMovement?: true
} & (
  | { readonly effect: 'trade'; readonly amount: number; readonly gained: number }
  | { readonly effect: 'culture'; readonly amount: number }
  | { readonly effect: 'resource'; readonly item: Item }
  /** The piece moved from the loser's area to the winner's; `from` is where it lay, for the undo. */
  | { readonly effect: 'resourcePiece'; readonly pieceId: string; readonly label: string; readonly from: { readonly x: number; readonly y: number } }
  /** `marker`: the loser's coin marker that left their area with a Sheet coin. */
  | { readonly effect: 'coinDiscard'; readonly source: LootableCoinSource; readonly marker?: TakenCoinMarker }
  | { readonly effect: 'tech'; readonly names: readonly string[]; readonly grantId: string }
  | { readonly effect: 'cultureCard'; readonly item: Item }
  | { readonly effect: 'coinSteal'; readonly source: LootableCoinSource; readonly marker?: TakenCoinMarker }
)

export interface LootClaim {
  readonly id: string
  readonly winnerId: string
  readonly loserId: string
  readonly total: number
  readonly remaining: number
  readonly source: 'battle' | 'scouts'
  /** Where it was won ("Capital D5", or "" when the battle has no square of its own). */
  readonly square: string
  /** Whether 1 of the total is the Mongols' bonus for attacking. */
  readonly mongolBonus: boolean
  readonly taken: readonly LootTaking[]
  /** The winner gave up what was left. The claim stays while it holds takings, so they can still be undone. */
  readonly closed?: true
  /** The generator of the random picks, seeded from the id. Server only, never projected. */
  readonly rng: Rng
}

// ---------------------------------------------------------------------------
// State helpers
// ---------------------------------------------------------------------------

/** The claims replaced by `claims`; a game without any carries no trace of the field. */
function withClaims(state: GameState, claims: readonly LootClaim[]): GameState {
  const { lootClaims: _old, ...rest } = state
  return claims.length === 0 ? rest : { ...rest, lootClaims: claims }
}

const replaceClaim = (state: GameState, claim: LootClaim): GameState =>
  withClaims(state, (state.lootClaims ?? []).map((candidate) => (candidate.id === claim.id ? claim : candidate)))

/** Whether the winner may still take from the claim. */
export const isLootOpen = (claim: LootClaim): boolean => claim.remaining > 0 && claim.closed !== true

/**
 * Whether a claim that is used up or closed must stay because its source can still be undone: the end of the battle that made it
 * (`endedBattle`, undone by `undoEndBattle`), or the scout kill of a move that is not taken back (`startedLoot`, undone by the
 * Undo of the move). Both refuse while the claim holds takings, so such a claim must not be dropped.
 */
export function lootClaimStillUndoable(state: GameState, claim: LootClaim): boolean {
  if (claim.source === 'battle') return endedBattlesInPlay(state).some((ended) => ended.lootClaimId === claim.id)
  return (state.startedLoot ?? []).some((record) => record.undone !== true && record.claimIds.includes(claim.id) && boardEntryUndoable(state, record.historyId))
}

/** A claim whose coin marker removal the board Undo can still reach: it must stay, or that Undo would give the coin back. */
const guardsCoinMarker = (state: GameState, claim: LootClaim): boolean =>
  claim.taken.some(
    (taking) => (taking.effect === 'coinDiscard' || taking.effect === 'coinSteal') && taking.marker !== undefined && boardEntryUndoable(state, taking.marker.historyId),
  )

/**
 * The ended battles an undo can still bring back as `endedBattle`: the current one, and the one that a battle still on (or one
 * that has ended since and can be undone back to on) has replaced (a move that started it keeps it in `startedBattles[].endedBefore`, a Roaming Horde card in its record), which the
 * Undo of that move or card restores. Used for what must stay refused while it is possible.
 */
export function endedBattlesInPlay(state: GameState): readonly EndedBattle[] {
  const found: EndedBattle[] = []
  if (state.endedBattle !== null) found.push(state.endedBattle)
  // The battle that replaced an ended one may be on, or ended itself and still be undone back to on (`undoEndBattle`), after
  // which the Undo of the move or card that started it brings the first ended battle back
  const replacing = new Set<string>()
  if (state.battle !== null) replacing.add(state.battle.id)
  if (state.endedBattle !== null) replacing.add(state.endedBattle.battle.id)
  for (const started of state.startedBattles ?? []) {
    if (replacing.has(started.battleId) && started.endedBefore !== null) found.push(started.endedBefore)
  }
  for (const record of state.assistedActions) {
    const horde = record.status === 'applied' && 'horde' in record.effect ? record.effect.horde : undefined
    if (horde !== undefined && replacing.has(horde.battleId) && horde.endedBefore !== undefined) found.push(horde.endedBefore)
  }
  return found
}

/** Whether the board Undo may still take back the history entry `historyId`: it is there, its phase is not ended and it is above the undo floor. */
export function boardEntryUndoable(state: GameState, historyId: string): boolean {
  const index = state.board.history.findIndex((entry) => entry.id === historyId)
  const entry = state.board.history[index]
  return entry !== undefined && entry.phaseEnded !== true && index >= (state.board.undoFloor ?? 0)
}

/** A claim the end of a battle made, if it is still in the game. */
export const lootClaimOf = (state: GameState, claimId: string): LootClaim | undefined =>
  (state.lootClaims ?? []).find((claim) => claim.id === claimId)

// ---------------------------------------------------------------------------
// Availability
// ---------------------------------------------------------------------------

/** The hut, village or culture cards the loser can lose: in the hand, unspent, not waiting as the choice of a reward. */
function lootableItems(loser: Playerhand, test: (item: Item) => boolean): readonly Item[] {
  const waiting = waitingCardIds(loser)
  return loser.items.filter((item) => item.ownerId === loser.playerId && !item.used && !waiting.has(item.id) && test(item))
}

/**
 * The open resource pieces (wheat, incense, iron ...) lying in the loser's own area, which the winner may take: the centre of the
 * piece is inside the area. The hut and village icons stand for the items in the hand (taken as `resource`), and a token still
 * covering a village or hut square is bound to the map.
 */
function lootablePieces(state: GameState, loser: Playerhand): readonly BoardPiece[] {
  const areas = playerAreas(state.board, state.players)
  const bound = new Set((state.underTokens ?? []).map((token) => token.pieceId))
  return state.board.pieces.filter(
    (piece) =>
      piece.category === 'resource' &&
      piece.assetId !== 'resources/hut' &&
      piece.assetId !== 'resources/village' &&
      !bound.has(piece.id) &&
      areaAt(areas, piece.x + piece.width / 2, piece.y + piece.height / 2)?.playerId === loser.playerId,
  )
}

/** The effects the winner could take from the loser now that fit in `remaining`: empty when there is nothing to take. */
function optionsAgainst(state: GameState, winner: Playerhand, loser: Playerhand, remaining: number): readonly LootOption[] {
  const options: LootOption[] = []
  if (remaining >= 1) {
    const trade = Math.min(MAX_LOOT_TRADE, loser.stats.trade)
    if (trade > 0) options.push({ kind: 'trade', cost: 1, max: trade })
    const culture = Math.min(MAX_LOOT_CULTURE, loser.stats.culture)
    if (culture > 0) options.push({ kind: 'culture', cost: 1, max: culture })
    const items = LOOT_RESOURCE_KINDS.filter((kind) => lootableItems(loser, (item) => item.kind === kind).length > 0)
    if (items.length > 0) options.push({ kind: 'resource', cost: 1, items })
    const pieces = lootablePieces(state, loser)
    if (pieces.length > 0) options.push({ kind: 'resourcePiece', cost: 1, pieces: pieces.map((piece) => ({ id: piece.id, label: piece.label })) })
  }
  const coins = coinSourcesOf(state, loser)
  const sources = LOOTABLE_COIN_SOURCES.filter((key) => coins[key] > 0 && loser.stats.coinSources[key] > 0)
  if (remaining >= 1 && sources.length > 0) options.push({ kind: 'coinDiscard', cost: 1, sources })
  if (remaining >= 2) {
    const names = exchangeableTechs(loser, winner, 5)
    if (names.length > 0) options.push({ kind: 'tech', cost: 2, names })
    // A culture card cannot come into a hand that is over its size
    const levels = isCultureHandOver(state, winner)
      ? []
      : LOOT_CULTURE_LEVELS.filter((level) => lootableItems(loser, (item) => item.kind === level).length > 0)
    if (levels.length > 0) options.push({ kind: 'cultureCard', cost: 2, levels })
    if (sources.length > 0) options.push({ kind: 'coinSteal', cost: 2, sources })
  }
  return options
}

/** The effects open to the winner of `claim` now (empty once it is used up or closed). Winner's eyes only. */
export function lootAvailability(state: GameState, claim: Pick<LootClaim, 'winnerId' | 'loserId' | 'remaining'> & { readonly closed?: true }): readonly LootOption[] {
  const winner = findPlayer(state, claim.winnerId)
  const loser = findPlayer(state, claim.loserId)
  if (winner === undefined || loser === undefined || claim.closed === true) return []
  return optionsAgainst(state, winner, loser, claim.remaining)
}

// ---------------------------------------------------------------------------
// Creating a claim
// ---------------------------------------------------------------------------

export interface CreateLootInput {
  readonly winnerId: string
  readonly loserId: string
  readonly source: 'battle' | 'scouts'
  /** Where it was won, "" when unknown. */
  readonly square: string
  /** The battle, for the amount (a defended non-capital city) and the sides: barbarians give and get nothing. */
  readonly battle?: Battle
}

/** The loot a won battle is worth before any civilization bonus, or 0 when it gives none. */
function baseAmountOf(state: GameState, input: CreateLootInput): number {
  const battle = input.battle
  if (battle === undefined) return 1
  if (battle.attacker.kind !== 'player' || battle.defender.kind !== 'player') return 0
  const attackerWon = battle.attacker.playerId === input.winnerId
  if (!attackerWon) return 1
  const defence = cityDefenceOf(state, battle)
  if (defence === null) return 1
  const city = state.board.pieces.find((piece) => piece.id === defence.cityPieceId)
  // An attacker who beats a defended capital wins by military victory, which is not loot
  return city !== undefined && isCapital(city) ? 0 : 2
}

/**
 * Makes the winner's loot claim, and tells its id (`null` when none is made: the barbarians are a side, the capital fell to its
 * attacker, or the loser has nothing to take, in which case nothing is logged). Claims that are used up or given up are dropped,
 * unless the battle or the scout kill that made them can still be undone (`lootClaimStillUndoable`): they hold takings that
 * keep that undo refused.
 */
export function createLootClaim(state: GameState, input: CreateLootInput): { readonly state: GameState; readonly claimId: string | null } {
  const none = { state, claimId: null }
  const winner = findPlayer(state, input.winnerId)
  const loser = findPlayer(state, input.loserId)
  if (winner === undefined || loser === undefined || winner.playerId === loser.playerId) return none
  const base = baseAmountOf(state, input)
  if (base <= 0) return none
  // The Great Wall: "When you lose a battle, your opponent gains one less loot". A scout kill is not a battle. With no loot
  // left there is nothing gained, so no Mongol bonus either.
  const greatWall = input.battle !== undefined && ownsActiveWonder(state, loser.playerId, GREAT_WALL_ASSET_ID)
  const gained = greatWall ? base - 1 : base
  if (gained <= 0) return none
  // The Mongols gain 1 extra when they attack and gain loot: a scout kill is always the attacker's
  const attacking = input.battle === undefined ? true : input.battle.attacker.playerId === input.winnerId
  const mongolBonus = attacking && winner.civilization?.name === MONGOLS
  const total = gained + (mongolBonus ? 1 : 0)
  // Judged on the total: a Mongol attacker with 2 can take what costs 2 where another winner with 1 could not
  if (optionsAgainst(state, winner, loser, total).length === 0) return none
  const [id, rng] = nextId(state.rng)
  const claim: LootClaim = {
    id,
    winnerId: input.winnerId,
    loserId: input.loserId,
    total,
    remaining: total,
    source: input.source,
    square: input.square,
    mongolBonus,
    taken: [],
    rng: seedFrom(`${id}:loot`),
  }
  const kept = (state.lootClaims ?? []).filter((claim) => isLootOpen(claim) || lootClaimStillUndoable(state, claim) || guardsCoinMarker(state, claim))
  const where = input.square === '' ? '' : ` on ${input.square}`
  const bonus = mongolBonus ? ' (1 of it is the Mongols\' bonus for attacking)' : ''
  const wall = greatWall ? ` (${loser.username}'s Great Wall took 1 off)` : ''
  const next = appendPublicLog(
    withClaims({ ...state, rng }, [...kept, claim]),
    winner.username,
    winner.playerId,
    `gains ${total} loot${where} from ${loser.username}${bonus}${wall} and takes it as the winner`,
  )
  return { state: next, claimId: id }
}

// ---------------------------------------------------------------------------
// Taking
// ---------------------------------------------------------------------------

export interface TakeLootInput {
  readonly playerId: string
  readonly claimId: string
  readonly effect: LootEffect
}

const refuse = (reason: string): Result<never, EngineError> => err({ kind: 'LOOT_REFUSED', reason })

/** The claim for a winner's request, with the two hands. */
function claimFor(
  state: GameState,
  playerId: string,
  claimId: string,
): Result<{ readonly claim: LootClaim; readonly winner: Playerhand; readonly loser: Playerhand }, EngineError> {
  const claim = lootClaimOf(state, claimId)
  if (claim === undefined) return err({ kind: 'LOOT_CLAIM_NOT_FOUND', claimId })
  if (claim.winnerId !== playerId) return err({ kind: 'LOOT_NOT_THE_WINNER', playerId, claimId })
  const winner = findPlayer(state, claim.winnerId)
  const loser = findPlayer(state, claim.loserId)
  if (winner === undefined || loser === undefined) return err({ kind: 'PLAYER_NOT_FOUND', playerId: winner === undefined ? claim.winnerId : claim.loserId })
  return ok({ claim, winner, loser })
}

/** `item number #N`, numbered by the loser's name as the old loot did, so the number matches the other lines about that card. */
const numberedFor = (state: GameState, loser: Playerhand, item: Item): string => `${revealAll(item)} ${itemNumberText(state.logSecret, loser, item)}`

const coinLabel = (key: LootableCoinSource): string => findCoinSource(key)?.label ?? key

/** A taking that moves nothing but numbers or coin counters, to add the log lines to. */
interface Done {
  readonly state: GameState
  readonly taking: Omit<LootTaking, 'cost' | 'logId'>
  /** What the public line says after "takes". */
  readonly said: string
  /** The hidden item named in full, for the two private lines. */
  readonly named?: string
  readonly rng?: Rng
}

function applyEffect(state: GameState, claim: LootClaim, winner: Playerhand, loser: Playerhand, effect: LootEffect, options: readonly LootOption[]): Result<Done, EngineError> {
  const option = options.find((candidate) => candidate.kind === effect.kind)
  const who = loser.username
  switch (effect.kind) {
    case 'trade': {
      if (option?.kind !== 'trade') return refuse(`${who} has no trade to take.`)
      if (!Number.isInteger(effect.amount) || effect.amount < 1 || effect.amount > option.max) {
        return refuse(`Take 1 to ${option.max} trade: ${who} has ${loser.stats.trade} and at most ${MAX_LOOT_TRADE} can be taken at once.`)
      }
      const room = Math.max(0, tradeCeilingOf(winner.civilization?.name) - winner.stats.trade)
      const gained = Math.min(effect.amount, room)
      const withLoser = withPlayer(state, { ...loser, stats: { ...loser.stats, trade: loser.stats.trade - effect.amount } })
      const next = withPlayer(withLoser, { ...winner, stats: { ...winner.stats, trade: winner.stats.trade + gained } })
      const capped = gained < effect.amount ? `, ${gained} of it fits under the trade ceiling` : ''
      return ok({ state: next, taking: { effect: 'trade', amount: effect.amount, gained }, said: `${effect.amount} trade from ${who}${capped}` })
    }
    case 'culture': {
      if (option?.kind !== 'culture') return refuse(`${who} has no culture to take.`)
      if (!Number.isInteger(effect.amount) || effect.amount < 1 || effect.amount > option.max) {
        return refuse(`Take 1 to ${option.max} culture: ${who} has ${loser.stats.culture} and at most ${MAX_LOOT_CULTURE} can be taken at once.`)
      }
      const withLoser = withPlayer(state, { ...loser, stats: { ...loser.stats, culture: loser.stats.culture - effect.amount } })
      const next = withPlayer(withLoser, { ...winner, stats: { ...winner.stats, culture: winner.stats.culture + effect.amount } })
      return ok({ state: next, taking: { effect: 'culture', amount: effect.amount }, said: `${effect.amount} culture from ${who}` })
    }
    case 'resource': {
      if (option?.kind !== 'resource' || !option.items.includes(effect.item)) return refuse(`${who} has no ${effect.item} to take.`)
      return pickItem(state, claim, winner, loser, (item) => item.kind === effect.item, 'resource', effect.item === 'hut' ? 'a hut' : 'a village')
    }
    case 'resourcePiece': {
      const offered = option?.kind === 'resourcePiece' ? option.pieces.find((candidate) => candidate.id === effect.pieceId) : undefined
      const piece = offered === undefined ? undefined : state.board.pieces.find((candidate) => candidate.id === effect.pieceId)
      if (offered === undefined || piece === undefined) return refuse(`That resource does not lie in ${who}'s area, so it cannot be taken.`)
      const area = playerAreas(state.board, state.players).find((candidate) => candidate.playerId === winner.playerId)
      if (area === undefined) return refuse('You have no area to put the resource in.')
      // As a token a figure collects: at the first free place of the winner's area (a full area still takes it)
      const region = areaSlotRegion(area)
      const [x, y] = nextFreeSlot(state.board, area, state.board.pieces, { x: region.x, y: region.y })
      const moved = movePieceUnchecked(state, { playerId: winner.playerId, pieceId: piece.id, x, y, snap: false })
      if (moved === undefined) return refuse('The resource could not be moved.')
      return ok({
        state: moved,
        taking: { effect: 'resourcePiece', pieceId: piece.id, label: piece.label, from: { x: piece.x, y: piece.y } },
        said: `the ${piece.label} resource from ${who}`,
      })
    }
    case 'cultureCard': {
      if (isCultureHandOver(state, winner)) {
        return err({ kind: 'CULTURE_HAND_OVER', playerId: winner.playerId, held: cultureCardsHeld(winner), size: cultureHandSizeOf(state, winner) })
      }
      if (option?.kind !== 'cultureCard' || !option.levels.includes(effect.level)) return refuse(`${who} has no culture card of that level to take.`)
      return pickItem(state, claim, winner, loser, (item) => item.kind === effect.level, 'cultureCard', 'a culture card')
    }
    case 'coinDiscard': {
      if (option?.kind !== 'coinDiscard' || !option.sources.includes(effect.source)) return refuse(`${who} has no coin on ${coinLabel(effect.source)} to discard.`)
      const sources = { ...loser.stats.coinSources, [effect.source]: loser.stats.coinSources[effect.source] - 1 }
      const lowered = withPlayer(state, { ...loser, stats: { ...loser.stats, coinSources: sources } })
      const { state: next, marker } = takeSheetMarker(lowered, effect.source, loser.playerId, winner.playerId)
      return ok({ state: next, taking: { effect: 'coinDiscard', source: effect.source, ...(marker === undefined ? {} : { marker }) }, said: `a coin from ${coinLabel(effect.source)}: ${who} discards it` })
    }
    case 'coinSteal': {
      if (option?.kind !== 'coinSteal' || !option.sources.includes(effect.source)) return refuse(`${who} has no coin on ${coinLabel(effect.source)} to take.`)
      const lost = { ...loser.stats.coinSources, [effect.source]: loser.stats.coinSources[effect.source] - 1 }
      const withLoser = withPlayer(state, { ...loser, stats: { ...loser.stats, coinSources: lost } })
      const gained = { ...winner.stats.coinSources, sheet: winner.stats.coinSources.sheet + 1 }
      const paid = withPlayer(withLoser, { ...winner, stats: { ...winner.stats, coinSources: gained } })
      const { state: next, marker } = takeSheetMarker(paid, effect.source, loser.playerId, winner.playerId)
      return ok({ state: next, taking: { effect: 'coinSteal', source: effect.source, ...(marker === undefined ? {} : { marker }) }, said: `a coin from ${coinLabel(effect.source)} of ${who} onto their sheet` })
    }
    case 'tech': {
      if (option?.kind !== 'tech') return refuse(`${who} has no revealed tech you can learn now.`)
      const grantId = `loot:${claim.id}:${claim.taken.length}`
      const heldHidden = winner.techsChosen.filter((tech) => tech.hidden && option.names.includes(tech.name)).map((tech) => tech.name)
      // As the cards that exchange techs (`culture-tech-exchange.ts`): a free tech limited to what the other has revealed, which
      // the winner picks in the usual dialog, with the room on the tech pyramid judged there
      const grant: TechGrant = {
        id: grantId,
        source: 'Loot',
        level: null,
        turnNumber: turnStatus(state).currentTurn,
        allowedTechNames: option.names,
        phase: 'ANY',
        ...(heldHidden.length === 0 ? {} : { heldHidden }),
      }
      const next = withPlayer(state, { ...winner, techGrants: [...winner.techGrants, grant] })
      return ok({ state: next, taking: { effect: 'tech', names: option.names, grantId }, said: `a free tech from ${who}: they may learn ${option.names.join(', ')} for free at once` })
    }
  }
}

/** The loser's coin marker goes with a coin taken from their Sheet; the other counters have none. */
const takeSheetMarker = (state: GameState, source: LootableCoinSource, loserId: string, winnerId: string) =>
  source === 'sheet' ? takeCoinMarker(state, loserId, { playerId: winnerId }) : { state, marker: undefined }

/** A hidden item picked at random from the loser's hand with the claim's generator, moved to the winner's hand. */
function pickItem(
  state: GameState,
  claim: LootClaim,
  winner: Playerhand,
  loser: Playerhand,
  test: (item: Item) => boolean,
  effect: 'resource' | 'cultureCard',
  publicName: string,
): Result<Done, EngineError> {
  const candidates = lootableItems(loser, test)
  if (candidates.length === 0) return refuse(`${loser.username} has nothing of that kind to take.`)
  const [shuffled, rng] = shuffle(candidates, claim.rng)
  const picked = shuffled[0] as Item
  const withLoser = withPlayer(state, { ...loser, items: loser.items.filter((item) => item.id !== picked.id) })
  const next = withPlayer(withLoser, { ...winner, items: [...winner.items, { ...picked, ownerId: winner.playerId }] })
  return ok({
    // The winner sees a hut or village token leave with the card
    state: picked.kind === 'hut' || picked.kind === 'village' ? moveCollectedToken(next, loser.playerId, winner.playerId, picked.kind) : next,
    taking: { effect, item: picked },
    said: `${publicName} from ${loser.username}`,
    named: numberedFor(state, loser, picked),
    rng,
  })
}

/**
 * The winner takes one effect of the claim. Only the winner may; the claim must be open and the effect must fit what is left
 * and be possible against the loser now (`lootAvailability`). The public line says what it was in public terms, the winner's and
 * the loser's private lines name a hidden item in full.
 */
export function takeLoot(state: GameState, input: TakeLootInput): Result<GameState, EngineError> {
  const found = claimFor(state, input.playerId, input.claimId)
  if (!found.ok) return found
  const { claim, winner, loser } = found.value
  if (!isLootOpen(claim)) return refuse('There is no loot left to take.')
  const cost = lootCostOf(input.effect.kind)
  if (cost > claim.remaining) {
    return refuse(`That takes ${cost} loot and only ${claim.remaining} is left.`)
  }
  const options = optionsAgainst(state, winner, loser, claim.remaining)
  const applied = applyEffect(state, claim, winner, loser, input.effect, options)
  if (!applied.ok) return applied
  const { taking, said, named } = applied.value
  // The private lines first, so that the last line (whose id the taking keeps) is the public one
  let next = applied.value.state
  if (named !== undefined) {
    next = appendPrivateLog(next, winner.username, winner.playerId, `takes ${named} from ${loser.username} as loot`)
    next = appendPrivateLog(next, loser.username, loser.playerId, `loses ${named} as loot to ${winner.username}`)
  }
  next = appendPublicLog(next, winner.username, winner.playerId, `takes ${said} as loot (${claim.remaining - cost} left)`)
  const logId = next.log.at(-1)?.id ?? ''
  const status = turnStatus(next)
  const phase = status.players.find((player) => player.playerId === winner.playerId)?.phase
  const moved = phase === 'RESEARCH' || phase === null
  const entry = { ...taking, cost, logId, turnNumber: status.currentTurn, ...(moved ? { afterMovement: true } : {}) } as LootTaking
  const updated: LootClaim = { ...claim, remaining: claim.remaining - cost, taken: [...claim.taken, entry], rng: applied.value.rng ?? claim.rng }
  return ok(replaceClaim(next, updated))
}

// ---------------------------------------------------------------------------
// Undo and dismiss
// ---------------------------------------------------------------------------

export interface LootClaimInput {
  readonly playerId: string
  readonly claimId: string
}

const blockedUndo = (reason: string): Result<never, EngineError> => err({ kind: 'LOOT_UNDO_BLOCKED', reason })

/** A taking that can be undone: everything but the hidden items. */
type UndoableTaking = Exclude<LootTaking, { readonly effect: 'resource' | 'cultureCard' }>

/** The text a taking is called in the lines that undo it. */
function describeTaking(taking: UndoableTaking, loser: Playerhand): string {
  switch (taking.effect) {
    case 'trade':
      return `${taking.amount} trade`
    case 'culture':
      return `${taking.amount} culture`
    case 'resourcePiece':
      return `the ${taking.label} resource`
    case 'coinDiscard':
    case 'coinSteal':
      return `a coin from ${coinLabel(taking.source)} of ${loser.username}`
    case 'tech':
      return 'the free tech'
  }
}

/**
 * The winner takes back their last taking, while the claim is in the game. Everything it moved goes back as it was. Refused with
 * `LOOT_UNDO_BLOCKED`, changing nothing, when
 * - the last taking is a hidden item (a hut, a village, a culture card): the winner has seen it, so it is final, and as the undo
 *   goes last taking first, nothing taken before it can be taken back either;
 * - the winner has used what they took (spent the trade, played the card, learned the tech);
 * - the loser holds more than the taking left them (a trade ceiling, a coin counter's maximum).
 */
export function undoLootTaking(state: GameState, input: LootClaimInput): Result<GameState, EngineError> {
  const found = claimFor(state, input.playerId, input.claimId)
  if (!found.ok) return found
  if (isLootSettled(state, found.value.claim)) return blockedUndo('That loot was taken in an earlier turn, so it can no longer be taken back.')
  const { claim, winner, loser } = found.value
  const taking = claim.taken.at(-1)
  if (taking === undefined) return blockedUndo('Nothing has been taken from this loot yet.')
  if (taking.effect === 'resource' || taking.effect === 'cultureCard') {
    const what = taking.effect === 'resource' ? (taking.item.kind === 'hut' ? 'The hut' : 'The village') : 'The culture card'
    return blockedUndo(`${what} has been seen by the winner: it cannot be taken back, and neither can what was taken before it.`)
  }

  let next: GameState = state
  switch (taking.effect) {
    case 'trade': {
      if (winner.stats.trade < taking.gained) return blockedUndo(`You no longer hold the ${taking.gained} trade you took, so it cannot be given back.`)
      if (loser.stats.trade + taking.amount > tradeCeilingOf(loser.civilization?.name)) return blockedUndo(`${loser.username} has gained trade since, so ${taking.amount} trade cannot be given back.`)
      next = withPlayer(next, { ...loser, stats: { ...loser.stats, trade: loser.stats.trade + taking.amount } })
      next = withPlayer(next, { ...winner, stats: { ...winner.stats, trade: winner.stats.trade - taking.gained } })
      break
    }
    case 'culture': {
      if (winner.stats.culture < taking.amount) return blockedUndo(`You no longer hold the ${taking.amount} culture you took, so it cannot be given back.`)
      next = withPlayer(next, { ...loser, stats: { ...loser.stats, culture: loser.stats.culture + taking.amount } })
      next = withPlayer(next, { ...winner, stats: { ...winner.stats, culture: winner.stats.culture - taking.amount } })
      break
    }
    case 'coinDiscard':
    case 'coinSteal': {
      const max = findCoinSource(taking.source)?.max ?? null
      if (max !== null && loser.stats.coinSources[taking.source] + 1 > max) return blockedUndo(`${loser.username} holds ${max} coins on ${coinLabel(taking.source)} again, so the coin cannot be given back.`)
      if (taking.effect === 'coinSteal') {
        if (winner.stats.coinSources.sheet < 1) return blockedUndo('The coin you took is no longer on your sheet, so it cannot be given back.')
        next = withPlayer(next, { ...winner, stats: { ...winner.stats, coinSources: { ...winner.stats.coinSources, sheet: winner.stats.coinSources.sheet - 1 } } })
      }
      const current = findPlayer(next, loser.playerId) ?? loser
      next = withPlayer(next, { ...current, stats: { ...current.stats, coinSources: { ...current.stats.coinSources, [taking.source]: current.stats.coinSources[taking.source] + 1 } } })
      if (taking.marker !== undefined) {
        const put = putPieceBackKeepingSheet(next, { playerId: winner.playerId, piece: taking.marker.piece, index: taking.marker.index })
        // Neither the removal nor the return is the board Undo's: it would leave the Sheet and the marker out of step
        next = markFollowsCard(next, put, [taking.marker.historyId])
      }
      break
    }
    case 'resourcePiece': {
      const piece = state.board.pieces.find((candidate) => candidate.id === taking.pieceId)
      const areas = playerAreas(state.board, state.players)
      const holder = piece === undefined ? undefined : areaAt(areas, piece.x + piece.width / 2, piece.y + piece.height / 2)?.playerId
      if (piece === undefined || holder === undefined || (holder !== winner.playerId && holder !== loser.playerId)) {
        return blockedUndo(`The ${taking.label} you took is no longer in your area, so it cannot be given back.`)
      }
      // A board Undo or a drag may have put it back already: then only the loot is given back
      if (holder === winner.playerId) {
        const returned = movePieceUnchecked(next, { playerId: winner.playerId, pieceId: taking.pieceId, x: taking.from.x, y: taking.from.y, snap: false })
        if (returned === undefined) return blockedUndo(`The ${taking.label} could not be given back.`)
        next = returned
      }
      break
    }
    case 'tech': {
      const block = grantUndoBlock(winner, taking.grantId)
      if (block !== undefined) return blockedUndo(block)
      next = withPlayer(next, { ...winner, techGrants: winner.techGrants.filter((grant) => grant.id !== taking.grantId) })
      break
    }
  }

  const { closed: _closed, ...open } = claim
  const restored: LootClaim = { ...open, remaining: claim.remaining + taking.cost, taken: claim.taken.slice(0, -1) }
  const what = describeTaking(taking, loser)
  next = appendPublicLog(next, winner.username, winner.playerId, `takes back ${what} from the loot of ${loser.username}`)
  return ok(replaceClaim(next, restored))
}

/**
 * The winner gives up the rest of the loot. A claim with nothing taken is removed; one with takings stays, closed, so they can
 * still be undone (and so undoing the end of the battle stays refused).
 */
export function dismissLoot(state: GameState, input: LootClaimInput): Result<GameState, EngineError> {
  const found = claimFor(state, input.playerId, input.claimId)
  if (!found.ok) return found
  const { claim, winner, loser } = found.value
  const left = isLootOpen(claim) ? claim.remaining : 0
  const next =
    claim.taken.length === 0
      ? withClaims(state, (state.lootClaims ?? []).filter((candidate) => candidate.id !== claim.id))
      : replaceClaim(state, { ...claim, closed: true })
  if (left === 0) return ok(next)
  return ok(appendPublicLog(next, winner.username, winner.playerId, `gives up the ${left} loot that was left from ${loser.username}`))
}

/** Removes a claim and its record, for undoing the end of the battle that made it. */
export function removeLootClaim(state: GameState, claimId: string): GameState {
  return withClaims(state, (state.lootClaims ?? []).filter((claim) => claim.id !== claimId))
}

// ---------------------------------------------------------------------------
// Projection
// ---------------------------------------------------------------------------

/** What everyone may see of a claim: who won it from whom and how much is left. Never the options or what was taken. */
export interface LootClaimSummary {
  readonly id: string
  readonly winnerId: string
  readonly loserId: string
  readonly winner: string
  readonly loser: string
  readonly total: number
  readonly remaining: number
  readonly source: 'battle' | 'scouts'
  readonly square: string
  readonly mongolBonus: boolean
}

/** The winner's own view: the summary, the effects open to them and what has been taken (which can be undone). */
export interface LootClaimView extends LootClaimSummary {
  readonly open: boolean
  readonly options: readonly LootOption[]
  /** `final`: a hidden item the winner has seen, which cannot be taken back (nor can the takings before it). */
  readonly taken: readonly { readonly effect: LootEffectKind; readonly cost: 1 | 2; readonly final: boolean; readonly afterMovement?: true }[]
}

const summaryOf = (state: GameState, claim: LootClaim): LootClaimSummary => ({
  id: claim.id,
  winnerId: claim.winnerId,
  loserId: claim.loserId,
  winner: findPlayer(state, claim.winnerId)?.username ?? '',
  loser: findPlayer(state, claim.loserId)?.username ?? '',
  total: claim.total,
  remaining: isLootOpen(claim) ? claim.remaining : 0,
  source: claim.source,
  square: claim.square,
  mongolBonus: claim.mongolBonus,
})

/** The claims everyone sees. */
export const publicLootClaimsOf = (state: GameState): readonly LootClaimSummary[] => (state.lootClaims ?? []).map((claim) => summaryOf(state, claim))

/**
 * Used up or given up, and last taken from in an earlier turn: the winner is done with it, so their view drops it. It
 * stays in the game, where it keeps the end of the battle and the move that made it from being undone over its takings.
 */
export const isLootSettled = (state: GameState, claim: LootClaim): boolean =>
  !isLootOpen(claim) && claim.taken.at(-1)?.turnNumber !== turnStatus(state).currentTurn

/** The viewer's own claims as the winner: with the effects open to them. Nothing for the loser or anyone else. */
export function lootClaimViewsOf(state: GameState, player: Playerhand): readonly LootClaimView[] {
  return (state.lootClaims ?? [])
    .filter((claim) => claim.winnerId === player.playerId && !isLootSettled(state, claim))
    .map((claim) => ({
      ...summaryOf(state, claim),
      open: isLootOpen(claim),
      options: lootAvailability(state, claim),
      taken: claim.taken.map((taking) => ({
        effect: taking.effect,
        cost: taking.cost,
        final: isFinalLootEffect(taking.effect),
        ...(taking.afterMovement === true ? { afterMovement: true as const } : {}),
      })),
    }))
}
