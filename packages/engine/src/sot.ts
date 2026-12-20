/**
 * What the Start of Turn phase allows, read off the state (assisted play, part 13).
 *
 * Pure and read-only, like `culture-hand.ts`: everything is derived each time from the
 * board, the revealed cards and the turn marks, so the numbers follow the game and
 * cannot drift. The rules are the base rulebook p. 12 to 14 and 26 to 27, Wisdom and
 * Warfare p. 9 to 10, Fame and Fortune p. 13 and FAQ 2.0, summarised in
 * `docs/agents/decisions.md` ("Assisted play").
 */

import {
  isGreatPersonBlockaded,
  blockadedPieceIds,
  cityFootprintsOf,
  cityStateHolderColour,
  mapCellOf,
  pieceColorOf,
} from './blockade.js'
import { whiteFigureCivilization } from './board.js'
import type { BoardPiece } from './board.js'
import {
  activeWonderOwnerIds,
  coinOnReveal,
  coinSourcesOf,
  socialPolicyCoinSource,
  withCoinSource,
} from './coins.js'
import type { CoinSourceKey } from './coins.js'
import { GOVERNMENTS } from './government.js'
import type { Government } from './government.js'
import type { GameState, GovernmentLoss, InvestmentCard, Playerhand, PlayerStats, TechGrant } from './state.js'
import { createPlayerTurn, turnStatus } from './turn.js'
import type { PlayerTurn, TurnPhase } from './turn.js'

// ---------------------------------------------------------------------------
// The open phase
// ---------------------------------------------------------------------------

/** The phase the player is working on: the first one not marked done, or `null` once all are. */
export function openPhaseOf(state: GameState, playerId: string): TurnPhase | null {
  return turnStatus(state).players.find((candidate) => candidate.playerId === playerId)?.phase ?? null
}

/**
 * The player's turn record while their Start of Turn is the open phase. The record
 * does not exist before the player has written an order or marked a phase, so a
 * fresh one is returned then; writing a usage key adds it to the player.
 */
export function openStartOfTurn(state: GameState, player: Playerhand): PlayerTurn | undefined {
  if (openPhaseOf(state, player.playerId) !== 'SOT') return undefined
  const turnNumber = turnStatus(state).currentTurn
  return (
    player.playerTurns.find((candidate) => candidate.turnNumber === turnNumber) ??
    createPlayerTurn(player.username, turnNumber)
  )
}

/** The grants with the one that `techName` was learned with free again: that tech is no longer the player's. */
export function grantsAfterTechRemoved(
  grants: readonly TechGrant[],
  techName: string,
): readonly TechGrant[] {
  return grants.map((grant) => {
    if (grant.usedFor !== techName) return grant
    const { usedFor: _spent, ...free } = grant
    return free
  })
}

/**
 * Whether a free tech can be spent while `open` is the player's open phase: only in the phase it names (the Start of Turn when it
 * names none). The Russian sacrifice, made in Movement, is learned in Movement and never in Research (human 2026-12-14).
 */
export function grantUsableIn(grant: Pick<TechGrant, 'phase'>, open: TurnPhase | null): boolean {
  // A tech won as loot is learned at once, whatever the phase (even one the player has finished) and whoever's turn it is
  if (grant.phase === 'ANY') return true
  if (open === null) return false
  const phase = grant.phase ?? 'SOT'
  return open === phase
}

export const SOT_PHASE_REASON = 'Only available during your open Start of Turn phase.'

// ---------------------------------------------------------------------------
// Figures and city-states on the map
// ---------------------------------------------------------------------------

/**
 * The armies or the scouts of a player that stand on the map. The colour is the
 * player's; the white army and the white scout belong to the Russians and the
 * Spanish. A figure in a player area or off the map is not on the map.
 */
export function figuresOnMap(
  state: GameState,
  player: Playerhand,
  type: 'army' | 'scout',
): readonly BoardPiece[] {
  const colour = player.color?.toLowerCase()
  return state.board.pieces.filter((piece) => {
    if (piece.category !== 'figure' || !piece.assetId.endsWith(type)) return false
    if (mapCellOf(state.board, piece) === null) return false
    const white = whiteFigureCivilization(piece.assetId)
    return white === undefined ? colour !== undefined && pieceColorOf(piece) === colour : white === player.civilization?.name
  })
}

export const ENGLAND = 'England'

/**
 * Whether the piece is one of the player's figures that gathers its square for a city: a scout, and for the English an army
 * too ("armies may gather icons and resources as though they were scouts"). The colour is the player's, or the white scout of the Spanish.
 */
export function gathersForCity(player: Pick<Playerhand, 'civilization' | 'color'>, piece: BoardPiece): boolean {
  if (piece.category !== 'figure') return false
  const gathers = piece.assetId.endsWith('scout') || (piece.assetId.endsWith('army') && player.civilization?.name === ENGLAND)
  if (!gathers) return false
  const white = whiteFigureCivilization(piece.assetId)
  if (white !== undefined) return white === player.civilization?.name
  const colour = player.color?.toLowerCase()
  return colour !== undefined && pieceColorOf(piece) === colour
}

/** The city-states a player controls: the ones with a figure of theirs on the square (W&W p. 9). */
export function controlledCityStates(state: GameState, player: Playerhand): readonly BoardPiece[] {
  const colour = player.color?.toLowerCase()
  if (colour === undefined) return []
  return state.board.pieces.filter(
    (piece) => piece.category === 'citystate' && cityStateHolderColour(state, piece) === colour,
  )
}

// ---------------------------------------------------------------------------
// Governments
// ---------------------------------------------------------------------------

/** The tech that unlocks a government. Despotism and Anarchy need none. */
export const GOVERNMENT_UNLOCK_TECH: Readonly<Partial<Record<Government, string>>> = {
  Republic: 'Code of Laws',
  Feudalism: 'Chivalry',
  Democracy: 'Democracy',
  Monarchy: 'Monarchy',
  Communism: 'Communism',
  Fundamentalism: 'Theology',
}

export const PYRAMIDS_ASSET_ID = 'wonders/pyramids'

/**
 * Whether the player owns a Pyramids wonder that can be used: explicitly owned and not
 * blockaded. A wonder made obsolete is disabled and has no owner, so it does not count.
 */
export const hasUsablePyramids = (state: GameState, player: Playerhand): boolean =>
  activeWonderOwnerIds(state.board.pieces, PYRAMIDS_ASSET_ID, blockadedPieceIds(state)).has(player.playerId)

const MARTIN_LUTHER_KING = 'Dr. Martin Luther King'

/**
 * Whether the player never needs Anarchy: they own the Pyramids, or they hold a revealed
 * Dr. Martin Luther King whose Humanitarian tokens are not all blockaded (F&F p. 5).
 */
export function isImmuneToAnarchy(state: GameState, player: Playerhand): boolean {
  if (hasUsablePyramids(state, player)) return true
  return player.items.some(
    (item) => item.kind === 'greatperson' && item.name === MARTIN_LUTHER_KING && !item.hidden && !isGreatPersonBlockaded(state, player, item),
  )
}

/** The governments the player has unlocked: Despotism, and one for each revealed tech that gives one. */
export function unlockedGovernments(state: GameState, player: Playerhand): readonly Government[] {
  if (hasUsablePyramids(state, player)) return GOVERNMENTS.filter((government) => government !== 'Anarchy')
  return GOVERNMENTS.filter((government) => {
    if (government === 'Anarchy') return false
    if (government === 'Despotism') return true
    const tech = GOVERNMENT_UNLOCK_TECH[government]
    return (
      tech !== undefined && player.techsChosen.some((chosen) => chosen.name === tech && !chosen.hidden)
    )
  })
}

/** How a change to a government goes. */
export interface GovernmentOption {
  readonly government: Government
  /** `direct`: the player becomes this government now. `anarchy`: they enter Anarchy first. */
  readonly route: 'direct' | 'anarchy'
  /** Why, as a sentence. */
  readonly reason: string
}

/**
 * Where the player can change to in this Start of Turn (base rulebook p. 14, FAQ 2.0).
 * A government unlocked during the Research of last turn, or during this Start of Turn,
 * can be taken directly. Any other change goes through Anarchy, and from Anarchy any
 * unlocked government can be taken directly. Immunity to Anarchy takes any unlocked
 * government directly.
 */
export function governmentOptionsOf(state: GameState, player: Playerhand): readonly GovernmentOption[] {
  const turn = turnStatus(state).currentTurn
  const immune = isImmuneToAnarchy(state, player)
  const options: GovernmentOption[] = []
  for (const government of unlockedGovernments(state, player)) {
    if (government === player.government) continue
    const tech = GOVERNMENT_UNLOCK_TECH[government]
    const learned = tech === undefined ? undefined : player.techRevealTurns[tech]
    if (player.government === 'Anarchy') {
      options.push({ government, route: 'direct', reason: 'You are in Anarchy, so you can take any government you know.' })
    } else if (immune) {
      options.push({ government, route: 'direct', reason: 'You are immune to Anarchy.' })
    } else if (learned !== undefined && learned >= turn - 1) {
      options.push({ government, route: 'direct', reason: `You learned ${tech ?? government} recently, so you can change at once.` })
    } else {
      options.push({
        government,
        route: 'anarchy',
        reason: `Changing to ${government} now goes through Anarchy: your capital takes no action this turn, and next Start of Turn you can take it.`,
      })
    }
  }
  return options
}

/** Whether the player has Organized Religion revealed: the policy whose coin Anarchy switches off. */
export const hasRevealedReligion = (player: Playerhand): boolean =>
  player.socialPolicies.some((policy) => !policy.hidden && socialPolicyCoinSource(policy.name) === 'organizedReligion')

/** Puts the player in Anarchy and keeps what an undo needs to give the government back (`leaveAnarchy`). */
export function enterAnarchy(state: GameState, player: Playerhand): { readonly state: GameState; readonly loss: GovernmentLoss } {
  const loss: GovernmentLoss = {
    targetId: player.playerId,
    from: player.government,
    democracyCoin: player.stats.coinSources.democracyGovernment,
    religionCoin: player.stats.coinSources.organizedReligion,
    religionPolicy: hasRevealedReligion(player),
  }
  const next = { ...player, government: 'Anarchy' as const, stats: statsAfterGovernmentChange(player, 'Anarchy') }
  return { state: replacePlayer(state, next), loss }
}

/** Gives back the government `enterAnarchy` took, with its coins; the player must still be in Anarchy. */
export function leaveAnarchy(state: GameState, loss: GovernmentLoss): GameState | undefined {
  const victim = [...state.players, ...state.withdrawnPlayers].find((candidate) => candidate.playerId === loss.targetId)
  if (victim === undefined || victim.government !== 'Anarchy') return undefined
  const restored = statsAfterGovernmentChange(victim, loss.from)
  return replacePlayer(state, {
    ...victim,
    government: loss.from,
    stats: {
      ...restored,
      // The Organized Religion coin comes back only when the policy is as it was: one revealed or removed under Anarchy has
      // its own counter, worked out from the policy as it stands
      coinSources: withCoinSource(
        hasRevealedReligion(victim) === loss.religionPolicy
          ? withCoinSource(restored.coinSources, 'organizedReligion', loss.religionCoin)
          : restored.coinSources,
        'democracyGovernment',
        loss.democracyCoin,
      ),
    },
  })
}

const replacePlayer = (state: GameState, player: Playerhand): GameState => ({
  ...state,
  players: state.players.map((candidate) => (candidate.playerId === player.playerId ? player : candidate)),
  withdrawnPlayers: state.withdrawnPlayers.map((candidate) => (candidate.playerId === player.playerId ? player : candidate)),
})

/**
 * Unofficial ruling 236: a player who loses the Pyramids (made obsolete or disabled) and has not unlocked their government
 * with a revealed tech goes into Anarchy at once. Dr. Martin Luther King keeps them out of it; they must then take a
 * government they unlocked, which is left to them (`note`). Call it on the game after the wonder lost its owner.
 */
export function anarchyForLostPyramids(
  state: GameState,
  ownerId: string,
): { readonly state: GameState; readonly loss?: GovernmentLoss; readonly note: string } {
  const player = state.players.find((candidate) => candidate.playerId === ownerId)
  if (player === undefined || player.government === 'Anarchy' || hasUsablePyramids(state, player)) return { state, note: '' }
  if (unlockedGovernments(state, player).includes(player.government)) return { state, note: '' }
  if (isImmuneToAnarchy(state, player)) {
    return { state, note: `; ${player.username} no longer knows ${player.government} and must take a government they unlocked (Dr. Martin Luther King keeps them out of Anarchy)` }
  }
  const entered = enterAnarchy(state, player)
  return { state: entered.state, loss: entered.loss, note: `; ${player.username} does not know ${player.government} without the Pyramids and goes into Anarchy` }
}

/** Whether the player can go through Anarchy at all: they are not in it and not immune to it. */
export const canEnterAnarchy = (state: GameState, player: Playerhand): boolean =>
  player.government !== 'Anarchy' && !isImmuneToAnarchy(state, player)

// ---------------------------------------------------------------------------
// Investments (F&F p. 13)
// ---------------------------------------------------------------------------

export interface InvestmentCardInfo {
  readonly key: InvestmentCard
  readonly label: string
  /** The marker totals at which each ability becomes active. */
  readonly thresholds: readonly number[]
  /** What the card does once its markers are on it. Not named `effect`: that word marks an action record in the privacy tests. */
  readonly ability: string
}

/** The four investment cards. Endowment for the Arts follows the W&W replacement card (FAQ 2.0). */
export const INVESTMENT_CARDS: readonly InvestmentCardInfo[] = [
  { key: 'infra', label: 'Infrastructure', thresholds: [1, 2, 3], ability: 'Your cities produce +1/+2/+3 production.' },
  {
    key: 'efta',
    label: 'Endowment for the Arts',
    thresholds: [1, 2, 4],
    ability: 'Pay 0/1/2 less culture to advance; +1 culture hand size.',
  },
  { key: 'mic', label: 'Military-Industrial Complex', thresholds: [2, 4, 6], ability: 'Combat bonus +4/+8/+12.' },
  { key: 'pe', label: 'Public Education', thresholds: [3, 6, 9], ability: 'Each time an ability activates, learn a tech for free.' },
]

/**
 * The coin counters a coin can be invested from: only coin tokens, the ones on the
 * civilization sheet and on the tech cards that hold tokens. Coins printed on the map,
 * on a building, a government, a policy or a Great Person card, and the coins on a
 * wonder, cannot be invested (the human; F&F p. 13).
 */
export const INVESTABLE_COIN_SOURCES: readonly CoinSourceKey[] = [
  'sheet',
  'codeOfLaws',
  'pottery',
  'democracy',
  'printingPress',
  'education',
]

/** The investable counters that hold at least one coin. */
export function investableCoinsOf(
  state: GameState,
  player: Playerhand,
): readonly { readonly key: CoinSourceKey; readonly coins: number }[] {
  const sources = coinSourcesOf(state, player)
  return INVESTABLE_COIN_SOURCES.flatMap((key) => (sources[key] > 0 ? [{ key, coins: sources[key] }] : []))
}

// ---------------------------------------------------------------------------
// What a change of government does to the coin counters
// ---------------------------------------------------------------------------

/**
 * The status board after the player's government becomes `government` (issue #158). The
 * government card holds its coin, so leaving Democracy clears that counter and moving
 * to it starts it at 1; setting it again leaves a lowered counter alone. Anarchy
 * switches every social policy off, so the Organized Religion coin goes to 0 there, and
 * leaving Anarchy brings it back only for a policy the player has revealed, because a
 * hidden policy must not show up in a public counter. Shared by the manual government
 * marker and the assisted change, so the two cannot disagree.
 */
export function statsAfterGovernmentChange(player: Playerhand, government: Government): PlayerStats {
  let coinSources = player.stats.coinSources
  if (government !== 'Democracy') {
    coinSources = withCoinSource(coinSources, 'democracyGovernment', 0)
  } else if (player.government !== 'Democracy') {
    coinSources = withCoinSource(coinSources, 'democracyGovernment', coinOnReveal('democracyGovernment'))
  }
  if (government === 'Anarchy') {
    coinSources = withCoinSource(coinSources, 'organizedReligion', 0)
  } else if (player.government === 'Anarchy') {
    const hasPolicy = player.socialPolicies.some(
      (policy) => !policy.hidden && socialPolicyCoinSource(policy.name) === 'organizedReligion',
    )
    if (hasPolicy) coinSources = withCoinSource(coinSources, 'organizedReligion', coinOnReveal('organizedReligion'))
  }
  return { ...player.stats, coinSources }
}

// ---------------------------------------------------------------------------
// Scouts sending their square to a city (base rulebook p. 26)
// ---------------------------------------------------------------------------

/** A scout's square, sent to one of the player's cities for this turn. */
export interface ScoutAssignment {
  readonly scoutPieceId: string
  readonly cityPieceId: string
  readonly column: number
  readonly row: number
  /** `false` when no `assignScout` record chose the city and the capital is the default. */
  readonly chosen: boolean
}

/** The centre squares of the player's own cities, as "column:row". A scout there never sends its square (human, #319). */
export function ownCityCentreKeys(state: GameState, player: Playerhand): ReadonlySet<string> {
  const colour = player.color?.toLowerCase()
  if (colour === undefined) return new Set()
  return new Set(cityFootprintsOf(state, colour).flatMap((footprint) => footprint.centers.map((centre) => `${centre.column}:${centre.row}`)))
}

/**
 * The cities the player chose for their scouts this turn. They are not stored on their own:
 * each is a record of the `assignScout` action, so the log, the undo vote and a retry already
 * cover them. The latest applied record of a scout wins, and a record that was undone does
 * not count, so undoing a change brings back the one before it. A choice holds only while the
 * scout still stands on the square it was declared for and the city marker is still on the board.
 * A square goes to one city only (human, #319): of two scouts sending the same square, the
 * latest send keeps it. `assignScout` refuses a send while another covers the square, so the
 * latest was legal when made; an older one can come back by an undo vote or by a scout
 * returning to its square, and then loses. A scout on a centre of the player's own city sends
 * nothing, chosen or not.
 * A scout without a choice goes to the capital: see `scoutDestinationsOf`.
 */
export function scoutAssignmentsOf(state: GameState, player: Playerhand): readonly ScoutAssignment[] {
  const turn = turnStatus(state).currentTurn
  const latest = new Map<string, ScoutAssignment | null>()
  for (const record of state.assistedActions) {
    if (record.kind !== 'assignScout' || record.status !== 'applied') continue
    if (record.playerId !== player.playerId || record.turnNumber !== turn) continue
    const effect = record.effect
    if (effect.kind !== 'assignScout') continue
    // Delete first so the map keeps the scouts in the order of their latest choice
    latest.delete(effect.scoutPieceId)
    latest.set(
      effect.scoutPieceId,
      effect.cityPieceId === null
        ? null
        : {
            scoutPieceId: effect.scoutPieceId,
            cityPieceId: effect.cityPieceId,
            column: effect.column,
            row: effect.row,
            chosen: true,
          },
    )
  }
  const centres = ownCityCentreKeys(state, player)
  const holding = [...latest.values()].filter((assignment): assignment is ScoutAssignment => {
    if (assignment === null || centres.has(`${assignment.column}:${assignment.row}`)) return false
    const scout = state.board.pieces.find((piece) => piece.id === assignment.scoutPieceId)
    const at = scout === undefined ? null : mapCellOf(state.board, scout)
    const city = state.board.pieces.find((piece) => piece.id === assignment.cityPieceId && piece.category === 'city')
    return at !== null && at.column === assignment.column && at.row === assignment.row && city !== undefined
  })
  // The last send of each square, in record order, is the one that counts
  const winner = new Map(holding.map((assignment) => [`${assignment.column}:${assignment.row}`, assignment.scoutPieceId]))
  return holding.filter((assignment) => winner.get(`${assignment.column}:${assignment.row}`) === assignment.scoutPieceId)
}

/**
 * The player's capital on the map: the capital marker, or the metropolis, which only the
 * capital can grow into (human, #319).
 */
export function capitalOf(state: GameState, player: Playerhand): BoardPiece | undefined {
  const colour = player.color?.toLowerCase()
  if (colour === undefined) return undefined
  const pieces = cityFootprintsOf(state, colour).map((footprint) => footprint.piece)
  return pieces.find((piece) => piece.assetId.includes('capital')) ?? pieces.find((piece) => piece.assetId.includes('metropolis'))
}

/**
 * Where each of the player's scouts on the map sends its square this turn: the city they chose,
 * and for a scout they did not send anywhere, the capital. An English army sent to a city is
 * kept too, but never goes to the capital on its own. Without a capital on the map a scout that
 * was not sent has no destination. A scout on a city's own centre square sends nothing by
 * default (the centre is not a square to gather), and a square is sent once: a second scout on
 * it, or one already sent from it, adds nothing.
 */
export function scoutDestinationsOf(state: GameState, player: Playerhand): readonly ScoutAssignment[] {
  const chosen = scoutAssignmentsOf(state, player)
  const capital = capitalOf(state, player)
  const colour = player.color?.toLowerCase()
  if (capital === undefined || colour === undefined) return chosen
  const sent = new Set(chosen.map((assignment) => assignment.scoutPieceId))
  const taken = new Set([...chosen.map((assignment) => `${assignment.column}:${assignment.row}`), ...ownCityCentreKeys(state, player)])
  const defaults = figuresOnMap(state, player, 'scout').flatMap((scout): readonly ScoutAssignment[] => {
    const at = mapCellOf(state.board, scout)
    if (sent.has(scout.id) || at === null) return []
    const key = `${at.column}:${at.row}`
    if (taken.has(key)) return []
    taken.add(key)
    return [{ scoutPieceId: scout.id, cityPieceId: capital.id, column: at.column, row: at.row, chosen: false }]
  })
  return [...chosen, ...defaults]
}
