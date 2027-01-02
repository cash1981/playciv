/**
 * Port of `no.asgari.civilization.server.action.PlayerAction`.
 *
 * Deliberately not ported here: `createPlayer`, `newPassword`,
 * `verifyPassword` and email sending. Those are account administration and
 * infrastructure rather than game rules, and belong in the server package.
 */

import { collectedTokenOf, moveCollectedToken } from '../assisted-resources.js'
import {
  areaSlotRegion,
  civTileAssetId,
  nextFreeSlot,
  cultureCellCenter,
  cultureStepOf,
  cultureTrackHeight,
  findBoardAsset,
  leaderAssetId,
  playerAreas,
  remainingBoardAssetCount,
  startingCorner,
  whiteFigureFor,
  supplyPieces,
} from '../board.js'
import {
  activeWonderOwnerIds,
  coinOnReveal,
  findCoinSource,
  socialPolicyCoinSource,
  techCoinSource,
  withCoinSource,
} from '../coins.js'
import { cultureCardsHeld, cultureHandSizeOf, isCultureHandOver } from '../culture-hand.js'
import { applyCoinPurchase, upgradeBuildingsOnReveal } from '../assisted.js'
import { payArchimedesOnReveal } from '../archimedes.js'
import { countEarlierOnReveal } from '../late-reveal.js'
import { tradeCeilingOf } from '../limits.js'
import { researchTradeCostOf } from '../research-cost.js'
import { PORCELAIN_TOWER_ASSET_ID, ownsActiveWonder } from '../wonder-effects.js'
import { grantUsableIn, grantsAfterTechRemoved, openPhaseOf, statsAfterGovernmentChange } from '../sot.js'
import type { PlayerTurn } from '../turn.js'
import { TRADE_SET_KEY, createPlayerTurn, turnStatus } from '../turn.js'
import { useTurnAction } from '../assisted-core.js'
import { blockadedPieceIds } from '../blockade.js'
import { unitLevelFromTechs } from '../build-item.js'
import type { EngineError } from '../errors.js'
import type { Government } from '../government.js'
import { isGovernment, startingGovernmentFor } from '../government.js'
import type { CivItem, GreatPersonItem, Item, SocialPolicyItem, TechItem } from '../item.js'
import { isTradable, isUnit, itemName, revealAll } from '../item.js'
import {
  appendInfoLog,
  appendItemLog,
  appendLog,
  appendPublicLog,
  appendRandomDiscardLog,
  createLogTexts,
  loggedItemNumber,
} from '../log.js'
import type { Result } from '../result.js'
import { err, ok } from '../result.js'
import { seedFrom, shuffle } from '../random.js'
import { hasHouseRule } from '../house-rules.js'
import { freeBuildingTechBlock } from '../house-free-building.js'
import { RESOURCE_KINDS } from '../tile-icons.js'
import type { ResourceKind } from '../tile-icons.js'
import { applyTechRevealAbilities, undoTechRevealAbilities } from '../tech-reveal-abilities.js'
import type { SheetName } from '../sheet-name.js'
import { ALL_WONDERS } from '../sheet-name.js'
import { socialPolicySlots } from '../social-policy-slots.js'
import type { CivRevealSetup, GameState, Playerhand, PlayerStats } from '../state.js'
import {
  DEFAULT_PLAYER_STATS,
  findPlayer,
  hasUserAccess,
  isCombatHandSizeValue,
  isMovementValue,
  withPlayer,
} from '../state.js'

import { markFollowsCard, placeUnchecked, removePieceAsSystem, setWonderCoinTokens } from './board.js'
import { draw, drawWonderToBoard } from './draw.js'
import { nativeArtCulture, resolveManualNativeArt } from './native-art.js'

type ActionResult = Result<GameState, EngineError>

/** The civilizations whose reveal does something by itself. */
const ARABS = 'Arabs'

/**
 * Spain's +1 travel speed, set as the typed bonus when the civilization is revealed (`movement.ts` reads it). Exported
 * for `migrateGameState`, which gives it to a Spanish player revealed before the reveal set it.
 */
export const SPANISH = 'Spanish'
export const SPANISH_MVMT = '3'

/** Java: `SecurityCheck.hasUserAccess` followed by a 403. */
function requireAccess(
  state: GameState,
  playerId: string,
): Result<Playerhand, EngineError> {
  if (!hasUserAccess(state, playerId)) return err({ kind: 'NO_ACCESS', playerId })
  const player = findPlayer(state, playerId)
  if (player === undefined) return err({ kind: 'PLAYER_NOT_FOUND', playerId })
  return ok(player)
}

// ---------------------------------------------------------------------------
// Techs
// ---------------------------------------------------------------------------

export interface ChooseTechInput {
  readonly playerId: string
  readonly techName: string
}

/** Drops one tech's Research choice when the tech leaves the hand. */
function withoutResearchTurn(
  turns: Readonly<Record<string, number>>,
  techName: string,
): Readonly<Record<string, number>> {
  const { [techName]: removed, ...rest } = turns
  void removed
  return rest
}

/**
 * The turn whose Research phase the player is in, or `null`. Normally that is
 * the current turn. A player who has finished it early and marked the next
 * turn up to Movement is working on that turn's Research instead, so the choice
 * is recorded for the turn it belongs to.
 */
export function openResearchTurnOf(state: GameState, player: Playerhand): number | null {
  const currentTurn = turnStatus(state).currentTurn
  const open = openPhaseOf(state, player.playerId)
  if (open === 'RESEARCH') return currentTurn
  if (open !== null) return null
  const ahead = [...player.playerTurns]
    .filter((turn) => turn.turnNumber > currentTurn)
    .sort((a, b) => a.turnNumber - b.turnNumber)
    .find(
      (turn) =>
        !turn.done.RESEARCH &&
        turn.done.SOT &&
        turn.done.TRADE &&
        turn.done.CM &&
        turn.done.MOVEMENT,
    )
  return ahead?.turnNumber ?? null
}

type Grant = Playerhand['techGrants'][number]

const grantCovers = (grant: Grant, tech: TechItem): boolean =>
  (grant.level === null || grant.level === tech.level) &&
  (grant.allowedTechNames === undefined || grant.allowedTechNames.includes(tech.name))

/** The free techs the player can use now, the narrowest first, so a broad one is left for the tech only it covers. */
function usableGrants(state: GameState, player: Playerhand): readonly Grant[] {
  const open = openPhaseOf(state, player.playerId)
  const turnNumber = turnStatus(state).currentTurn
  return player.techGrants
    .filter((grant) => grantUsableIn(grant, open) && grant.usedFor === undefined && grant.turnNumber === turnNumber)
    .sort(
      (a, b) =>
        (a.allowedTechNames?.length ?? Number.MAX_SAFE_INTEGER) - (b.allowedTechNames?.length ?? Number.MAX_SAFE_INTEGER) ||
        Number(a.level === null) - Number(b.level === null),
    )
}

/** The hidden techs that were not researched with trade, so each still waits for a free tech to be spent on it. */
const waitingForFreeTech = (player: Playerhand): readonly TechItem[] =>
  player.techsChosen.filter((chosen) => chosen.hidden && player.researchTurns[chosen.name] === undefined)

/** How many of `techs` can have a free tech of their own: one to one, moving an earlier one to another grant if it helps. */
function coveredCount(grants: readonly Grant[], techs: readonly TechItem[]): number {
  const holder = new Map<Grant, TechItem>()
  const place = (tech: TechItem, tried: Set<Grant>): boolean =>
    grants.some((grant) => {
      if (tried.has(grant) || !grantCovers(grant, tech)) return false
      tried.add(grant)
      const held = holder.get(grant)
      if (held !== undefined && !place(held, tried)) return false
      holder.set(grant, tech)
      return true
    })
  return techs.filter((tech) => place(tech, new Set())).length
}

/** Whether there is a free tech for `tech` on top of those the other hidden techs are waiting for. */
function hasFreeTechFor(state: GameState, player: Playerhand, tech: TechItem): boolean {
  const grants = usableGrants(state, player)
  const waiting = waitingForFreeTech(player)
  return coveredCount(grants, [...waiting, tech]) > coveredCount(grants, waiting)
}

/**
 * The free tech that revealing `tech` spends: the one that leaves the most of the other waiting techs with one of their
 * own. A tech researched with trade takes none that another tech is waiting for.
 */
function grantSpentOnReveal(state: GameState, player: Playerhand, tech: TechItem): Grant | undefined {
  const grants = usableGrants(state, player)
  const others = waitingForFreeTech(player).filter((waiting) => waiting.name !== tech.name)
  const coveredWithout = (spent: Grant): number =>
    coveredCount(
      grants.filter((grant) => grant !== spent),
      others,
    )
  let best: { readonly grant: Grant; readonly covered: number } | undefined
  for (const grant of grants.filter((candidate) => grantCovers(candidate, tech))) {
    const covered = coveredWithout(grant)
    if (best === undefined || covered > best.covered) best = { grant, covered }
  }
  if (best === undefined) return undefined
  if (player.researchTurns[tech.name] !== undefined && best.covered < coveredCount(grants, others)) return undefined
  return best.grant
}

/** Why `tech` cannot be researched in the Research phase of `researchTurn`, or `undefined`. */
function researchRefusal(state: GameState, player: Playerhand, tech: TechItem, researchTurn: number): string | undefined {
  const researched = player.techsChosen.find((chosen) => player.researchTurns[chosen.name] === researchTurn)
  if (researched !== undefined) {
    return `You have already researched ${researched.name} this turn. Remove it first to research another tech.`
  }
  // Research marked ahead of the table: the trade is still the previous turn's, so it says nothing about this one
  if (researchTurn > turnStatus(state).currentTurn) return undefined
  const porcelainTower = ownsActiveWonder(state, player.playerId, PORCELAIN_TOWER_ASSET_ID)
  const cost = researchTradeCostOf(tech.level, player.civilization?.name, porcelainTower)
  if (cost === null || player.stats.trade >= cost) return undefined
  return `${tech.name} needs ${cost} trade to research. You have ${player.stats.trade}.`
}

/**
 * What choosing `tech` now means: the Research turn it is recorded for (`null` for a free tech, or outside Research), and
 * why it is refused, if it is. The one place both `chooseTech` and the player's view ask, so they cannot disagree.
 */
function researchChoiceOf(
  state: GameState,
  player: Playerhand,
  tech: TechItem,
): { readonly researchTurn: number | null; readonly refusal?: string } {
  // A free tech is learned, not researched: no trade, and it is not this phase's research
  const researchTurn = hasFreeTechFor(state, player, tech) ? null : openResearchTurnOf(state, player)
  const refusal = researchTurn === null ? undefined : researchRefusal(state, player, tech, researchTurn)
  return { researchTurn, ...(refusal === undefined ? {} : { refusal }) }
}

/** The techs the player cannot choose now, each with the reason. Holds the player's hidden choices: own view only. */
export function researchRefusalsOf(state: GameState, player: Playerhand): Readonly<Record<string, string>> {
  // Nothing is checked outside Research
  if (openResearchTurnOf(state, player) === null) return {}
  const chosen = new Set(player.techsChosen.map((tech) => tech.name))
  return Object.fromEntries(
    state.techs
      .filter((tech) => !chosen.has(tech.name))
      .flatMap((tech) => {
        const { refusal } = researchChoiceOf(state, player, tech)
        return refusal === undefined ? [] : [[tech.name, refusal] as const]
      }),
  )
}

/**
 * Java: `PlayerAction.chooseTech`.
 *
 * Java mutated the tech in `pbf.techs` (setting hidden and ownerId) and put
 * the SAME reference in the player's hand, so the global list was polluted by
 * who chose what. Here a copy goes in the hand and `state.techs` is untouched —
 * it is the catalogue of available techs, not an ownership list.
 */
export function chooseTech(
  state: GameState,
  input: ChooseTechInput,
  /** Set by Notre-Dame's second research, which has already checked its own trade. */
  secondResearch = false,
): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  const player = access.value

  const tech = state.techs.find((candidate) => candidate.name === input.techName)
  if (tech === undefined) return err({ kind: 'ITEM_NOT_FOUND' })

  // Java: Tech has @EqualsAndHashCode(of = "name"), so equality is by name
  if (player.techsChosen.some((chosen) => chosen.name === tech.name)) {
    return err({ kind: 'TECH_ALREADY_CHOSEN', techName: tech.name })
  }

  const chosen: TechItem = { ...tech, hidden: true, ownerId: input.playerId }
  // Choosing during the Research phase is what makes the trade at the end of
  // this turn count as researched; a free tech learned in Start of Turn is not.
  const { researchTurn, refusal } = secondResearch
    ? { researchTurn: openResearchTurnOf(state, player), refusal: undefined }
    : researchChoiceOf(state, player, tech)
  if (refusal !== undefined) return err({ kind: 'RESEARCH_REFUSED', reason: refusal })
  const next = withPlayer(state, {
    ...player,
    techsChosen: [...player.techsChosen, chosen],
    ...(researchTurn === null
      ? {}
      : { researchTurns: { ...player.researchTurns, [tech.name]: researchTurn } }),
  })

  return ok(appendItemLog(next, 'TECH', player.username, player.playerId, chosen))
}

/**
 * Java: `PlayerAction.removeTech`.
 *
 * Allowed at any time and for any chosen tech: hidden, revealed, or the
 * starting tech. The player may change their mind or play a house rule; the
 * log records it. The tech goes back into the pool of techs the player can
 * choose, and its coin counter is reset below.
 */
export function removeTech(state: GameState, input: ChooseTechInput): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  const player = access.value

  const tech = player.techsChosen.find((candidate) => candidate.name === input.techName)
  if (tech === undefined) return err({ kind: 'ITEM_NOT_FOUND' })

  const freeBuilding = freeBuildingTechBlock(state, player.playerId, tech.name)
  if (freeBuilding !== undefined) return err({ kind: 'RESEARCH_REFUSED', reason: freeBuilding })

  // Issue #158: the counter must not outlive the card that holds it. Removing
  // a tech is a correction path — FFG rules never take one away — so a mistyped
  // choice cannot strand a hidden value.
  const source = techCoinSource(tech.name)
  const archimedes = player.archimedesCulture[tech.name] ?? 0
  const { [tech.name]: _archimedes, ...archimedesCulture } = player.archimedesCulture
  const next = withPlayer(state, {
    ...player,
    techGrants: grantsAfterTechRemoved(player.techGrants, tech.name),
    techsChosen: player.techsChosen.filter((candidate) => candidate.name !== tech.name),
    researchTurns: withoutResearchTurn(player.researchTurns, tech.name),
    archimedesCulture,
    stats: {
      ...player.stats,
      culture: Math.max(0, player.stats.culture - archimedes),
      ...(source === undefined
        ? {}
        : { coinSources: withCoinSource(player.stats.coinSources, source, 0) }),
    },
  })

  return ok(appendItemLog(undoTechRevealAbilities(next, player.playerId, tech.name), 'REMOVED_TECH', player.username, player.playerId, tech))
}

/**
 * Java: `PlayerAction.revealTech`.
 *
 * Java took the whole `GameLog` document, because the tech was stored on the
 * log in Mongo. The name is enough here: the tech in the player's hand is the
 * source of truth.
 */
export function revealTech(
  state: GameState,
  input: ChooseTechInput,
  /**
   * Set when a turn ends and every hidden Research choice of that turn is shown at once (#414): the reveal is
   * recorded in the ending turn, spends no free-tech grant of the next Start of Turn, and leaves Archimedes to
   * the roll-over, which pays after everyone has revealed.
   */
  endingTurn?: number,
): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  const player = access.value

  const tech = player.techsChosen.find((candidate) => candidate.name === input.techName)
  if (tech === undefined) return err({ kind: 'ITEM_NOT_FOUND' })

  const revealed: TechItem = { ...tech, hidden: false }
  // A flat "1 coin" tech starts at 1 when it is revealed. Only the first reveal
  // counts, so revealing twice does not undo a counter the player has lowered,
  // and a hidden tech gives nothing because the counters are public.
  const source = tech.hidden ? techCoinSource(tech.name) : undefined
  // The first reveal also records the turn (a government is unlocked for a direct
  // change during the next Start of Turn) and spends a free tech the player was
  // owed in this Start of Turn (Rationalism, a hut, an investment).
  const turnNumber = endingTurn ?? turnStatus(state).currentTurn
  // A grant is spent in the Start of Turn, or in the phase it says (Education: City Management; Russia: Movement)
  const grant = endingTurn === undefined && tech.hidden ? grantSpentOnReveal(state, player, tech) : undefined
  const next = withPlayer(state, {
    ...player,
    ...(tech.hidden
      ? { techRevealTurns: { ...player.techRevealTurns, [tech.name]: turnNumber } }
      : {}),
    ...(grant === undefined
      ? {}
      : { techGrants: player.techGrants.map((candidate) => (candidate === grant ? { ...candidate, usedFor: tech.name } : candidate)) }),
    techsChosen: player.techsChosen.map((candidate) =>
      candidate.name === tech.name ? revealed : candidate,
    ),
    stats: {
      ...player.stats,
      // Revealing Flight unlocks Aircraft units. Only the reveal of a hidden copy
      // counts, so a player who unticked the box by hand is not overruled by
      // revealing it again.
      ...(tech.hidden && tech.name === 'Flight' ? { aircraft: true } : {}),
      // A unit upgrade (Chivalry, Logistics, Gunpowder, ...) raises the level the same way, never lowers it
      ...(tech.hidden
        ? {
            infantry: Math.max(player.stats.infantry, unitLevelFromTechs('infantry', [tech.name])),
            artillery: Math.max(player.stats.artillery, unitLevelFromTechs('artillery', [tech.name])),
            mounted: Math.max(player.stats.mounted, unitLevelFromTechs('mounted', [tech.name])),
          }
        : {}),
      ...(source === undefined
        ? {}
        : { coinSources: withCoinSource(player.stats.coinSources, source, coinOnReveal(source)) }),
    },
  })

  const shown = appendItemLog(next, 'REVEAL', player.username, player.playerId, revealed)
  const revealLogged = tech.hidden ? upgradeBuildingsOnReveal(shown, player.playerId, tech.name) : shown
  // Space Flight: "Immediately win the game with a Tech victory." Like the Culture Victory space it only says so in the log: the game
  // does not end and no winner is set, since a Military victory can still be won (also by another player in the same turn) and the
  // players name the winner themselves when they end the game (human, 2026-11-15). Only the first reveal says it.
  const logged =
    tech.hidden && tech.name === SPACE_FLIGHT
      ? appendLog(revealLogged, {
          username: player.username,
          playerId: player.playerId,
          publicLog: `${player.username} has researched ${SPACE_FLIGHT} and reached space: a Tech victory`,
          privateLog: '',
        })
      : revealLogged
  const researchedTurn = player.researchTurns[tech.name]
  const archimedes =
    endingTurn === undefined && researchedTurn !== undefined && turnStatus(logged).currentTurn > researchedTurn
      ? payArchimedesOnReveal(logged, player.playerId, tech.name, researchedTurn)
      : logged
  // Germans and Greeks: what the first reveal gives (never the starting tech, which does not come through here)
  // (A simultaneous Research reveal applies them after every choice is face up, so the Greeks' count does not depend on seats.)
  const abilities = tech.hidden && endingTurn === undefined ? applyTechRevealAbilities(archimedes, player.playerId, tech.name) : archimedes
  if (grant === undefined) return ok(abilities)
  return ok(
    appendLog(abilities, {
      username: player.username,
      playerId: player.playerId,
      publicLog: `${player.username} learned ${tech.name} with ${grant.source}`,
      privateLog: '',
    }),
  )
}

/** The tech whose reveal is a Tech victory. */
export const SPACE_FLIGHT = 'Space Flight'

export interface SetTechSlotInput {
  readonly playerId: string
  readonly techName: string
  readonly slot: 1 | 2 | 3 | 4 | 5
}

/**
 * New in this port, no old-system equivalent — see decisions.md. Lets a
 * player change which pyramid row one of their own chosen techs displays in.
 * Deliberately unvalidated against any card's printed rule text (Nikola
 * Tesla's effect, or anything else): the player manages this themselves.
 */
export function setTechSlot(state: GameState, input: SetTechSlotInput): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  const player = access.value

  const tech = player.techsChosen.find((candidate) => candidate.name === input.techName)
  if (tech === undefined) return err({ kind: 'ITEM_NOT_FOUND' })

  return ok(withPlayer(state, withTechSlot(player, tech.name, input.slot)))
}

/**
 * The player with one chosen tech shown in another pyramid row. The move a player makes by hand
 * (`setTechSlot`) and the one Nikola Tesla makes are this same move, so the row is kept in one place.
 * `null` takes the override away, which is the tech's own level again.
 */
export function withTechSlot(player: Playerhand, techName: string, slot: 1 | 2 | 3 | 4 | 5 | null): Playerhand {
  return {
    ...player,
    techsChosen: player.techsChosen.map((candidate): TechItem => {
      if (candidate.name !== techName) return candidate
      if (slot === null) {
        const { slot: _slot, ...rest } = candidate
        return rest
      }
      return { ...candidate, slot }
    }),
  }
}

export interface PlaceGreatPersonInput {
  readonly playerId: string
  readonly itemId: string
  readonly slot: 1 | 2 | 3 | 4 | 5
}

/**
 * New in this port, no old-system equivalent — see decisions.md. Takes a
 * Great Person out of the normal hand and records it as a blank pyramid
 * occupant at the given row (Sir Isaac Newton's printed effect). Anyone's
 * Great Person can be placed at the engine level — the web client is what
 * restricts the button to Newton by name; see the task brief.
 */
export function placeGreatPersonInPyramid(state: GameState, input: PlaceGreatPersonInput): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  const player = access.value

  const item = player.items.find((candidate) => candidate.id === input.itemId)
  if (item === undefined || item.kind !== 'greatperson') return err({ kind: 'ITEM_NOT_FOUND' })

  return ok(
    withPlayer(state, {
      ...player,
      items: player.items.filter((candidate) => candidate.id !== item.id),
      pyramidPlacements: [...player.pyramidPlacements, { name: item.name, slot: input.slot }],
    }),
  )
}

export interface SetPyramidPlacementSlotInput {
  readonly playerId: string
  readonly name: string
  readonly slot: 1 | 2 | 3 | 4 | 5
}

/** Moves an already-placed Great Person (see `placeGreatPersonInPyramid`) to
 *  a different pyramid row. Same unenforced/unlogged shape as `setTechSlot`. */
export function setPyramidPlacementSlot(state: GameState, input: SetPyramidPlacementSlotInput): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  const player = access.value

  const placement = player.pyramidPlacements.find((candidate) => candidate.name === input.name)
  if (placement === undefined) return err({ kind: 'ITEM_NOT_FOUND' })

  return ok(
    withPlayer(state, {
      ...player,
      pyramidPlacements: player.pyramidPlacements.map((candidate) =>
        candidate.name === input.name ? { ...candidate, slot: input.slot } : candidate,
      ),
    }),
  )
}

/**
 * Java: `PlayerAction.getRemaingTechsForPlayer`.
 *
 * Java did `techs.removeAll(techsChosen)` on the list that came from Mongo, a
 * read that mutated the in-memory state. Here it is a plain filter.
 */
export function remainingTechsForPlayer(
  state: GameState,
  playerId: string,
): readonly TechItem[] {
  const player = findPlayer(state, playerId)
  if (player === undefined) return state.techs

  const taken = new Set(player.techsChosen.map((tech) => tech.name))
  // Java also added the starting tech from the civilization. It is in
  // `techsChosen` from the civ reveal, so it is only offered again once the
  // player has removed it.

  return state.techs
    .filter((tech) => !taken.has(tech.name))
    .sort((a, b) => a.level - b.level)
}

/** Java: `PlayerAction.getTechsForAllPlayers` — revealed techs only. */
export interface RevealedTechs {
  readonly civilization: string
  readonly color: string | null
  readonly techs: readonly { readonly name: string; readonly level: number }[]
}

export function revealedTechsForAllPlayers(state: GameState): readonly RevealedTechs[] {
  return state.players
    .filter((player) => player.civilization !== null)
    .map((player) => ({
      civilization: (player.civilization as CivItem).name,
      color: player.color,
      techs: player.techsChosen
        .filter((tech) => !tech.hidden)
        .map((tech) => ({ name: tech.name, level: tech.level })),
    }))
}

// ---------------------------------------------------------------------------
// Revealing items
// ---------------------------------------------------------------------------

export interface RevealItemInput {
  readonly playerId: string
  readonly sheetName: SheetName
  /** Java looked by itemNumber first, then by name. */
  readonly itemNumber?: number
  readonly name?: string
}

/**
 * Java: `PlayerAction.revealItem`.
 *
 * Revealing is really just writing a public log line carrying the hidden
 * contents. Civilizations are the exception: the starting tech is set, the
 * other civ cards are discarded, starting units are drawn, and once everyone
 * has chosen a civ, four ancient wonders are drawn.
 */
export function revealItem(state: GameState, input: RevealItemInput): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  const player = access.value

  const byNumber = input.itemNumber === undefined
    ? undefined
    : player.items.find(
        (item) =>
          item.itemNumber === input.itemNumber &&
          item.sheetName === input.sheetName &&
          item.hidden,
      )

  const byName = input.name === undefined
    ? undefined
    : player.items.find(
        (item) =>
          itemName(item) === input.name &&
          item.sheetName === input.sheetName &&
          item.hidden,
      )

  const found = byNumber ?? byName
  if (found === undefined) {
    return err({ kind: 'ITEM_ALREADY_REVEALED', name: input.name ?? String(input.itemNumber) })
  }

  // Java: isCivilization threw a 400 when a civilization was already chosen
  if (input.sheetName === 'CIV' && player.civilization !== null) {
    return err({ kind: 'CIVILIZATION_ALREADY_CHOSEN', playerId: input.playerId })
  }

  const revealed: Item = { ...found, hidden: false }

  if (revealed.kind !== 'civ') {
    const next = withPlayer(state, {
      ...player,
      items: player.items.map((item) => (item.id === revealed.id ? revealed : item)),
    })
    const logged = appendItemLog(next, 'REVEAL', player.username, player.playerId, revealed)
    if (revealed.kind !== 'greatperson') return ok(logged)
    // Kept secret until it was needed: it also counts for what happened earlier in the phase
    const earlier = countEarlierOnReveal(logged, player.playerId, revealed)
    if (earlier.said === '') return ok(logged)
    return ok(appendLog(earlier.state, {
      username: player.username,
      playerId: player.playerId,
      publicLog: `${player.username}'s ${revealed.name} counts for the whole phase${earlier.said}`,
      privateLog: '',
    }))
  }

  return revealCivilization(state, player, revealed)
}

/** Whether a reveal now opens setup: it is the first turn and the player has not marked its Start of Turn done. */
function setupStillOpen(state: GameState, player: Playerhand): boolean {
  if (turnStatus(state).currentTurn > Math.max(1, state.chatOrdersStartTurn)) return false
  return !player.playerTurns.some((turn) => turn.done.SOT === true)
}

/**
 * Java: the sequence in `revealItem` when the item is a Civ. The order is
 * kept: set the starting tech, log REVEAL, draw starting units, discard the
 * other civs, and draw wonders last.
 */
function revealCivilization(
  state: GameState,
  player: Playerhand,
  civ: CivItem,
): ActionResult {
  // Java: setStartingTech
  const startingTech: TechItem = {
    ...civ.startingTech,
    hidden: false,
    ownerId: player.playerId,
  }

  const government = startingGovernmentFor(civ.name)
  const stats = government === 'Democracy' ? statsAfterGovernmentChange(player, government) : player.stats
  // Starting techs arrive face up, bypassing revealTech's unit upgrade.
  const level = unitLevelFromTechs('mounted', [startingTech.name])
  const mounted = level > 1 && level > stats.mounted ? { before: stats.mounted, set: level } : undefined
  let next = withPlayer(state, {
    ...player,
    civilization: civ,
    government,
    stats: mounted === undefined ? stats : { ...stats, mounted: mounted.set },
    items: player.items.map((item) => (item.id === civ.id ? civ : item)),
    techsChosen: [...player.techsChosen, startingTech],
    // The setup before turn 1 (issue #374): the capital, figures, trade and the rest are done by the player in the Setup
    // tab. The Chinese walled capital and the Indian metropolis are created there, not handed out here. Only while the
    // player's first Start of Turn is still to do: a reveal after it, or in a later turn, has no setup to gate
    ...(setupStillOpen(state, player) ? { setup: { required: true, finished: false, placed: [], historyIds: [] } } : {}),
  })
  next = appendItemLog(next, 'REVEAL', player.username, player.playerId, civ)
  const revealIndex = next.log.length - 1
  const afterReveal = next

  // Java drew starting units only if the player had none already
  const hasUnits = (findPlayer(next, player.playerId)?.items ?? []).some(isUnit)
  if (!hasUnits) {
    const drawn = drawStartingItems(next, player.playerId, civ.name)
    if (!drawn.ok) return drawn
    next = drawn.value
  }
  const handIds = (state: GameState): ReadonlySet<string> =>
    new Set((findPlayer(state, player.playerId)?.items ?? []).map((item) => item.id))
  const handBefore = handIds(afterReveal)
  const unitIds = [...handIds(next)].filter((id) => !handBefore.has(id))

  const discardedCivIds = (findPlayer(next, player.playerId)?.items ?? [])
    .filter((item) => item.kind === 'civ' && item.id !== civ.id)
    .map((item) => item.id)
  next = discardTheOtherCivs(next, player.playerId, civ)
  next = placeStartingTile(next, player, civ)
  next = placeLeaderMarker(next, player, civ)
  next = placeWhiteFigure(next, player, civ)
  next = placeArabResources(next, player, civ)
  const ownPieces = newPieces(afterReveal, next)
  const ownWonders = wondersTakenFromDeck(afterReveal, next)

  let dealt: CivRevealSetup['dealt']
  if (shouldDrawWonders(next)) {
    const beforeDeal = next
    const drawn = drawStartingWonders(next, player.playerId)
    if (!drawn.ok) return drawn
    next = drawn.value
    dealt = { wonders: wondersTakenFromDeck(beforeDeal, next), pieceIds: newPieces(beforeDeal, next) }
  }

  // Spain: +1 travel speed, written as the typed bonus (`2` becomes `2+1`). A value the player typed is left alone.
  let mvmt: CivRevealSetup['mvmt']
  if (civ.name === SPANISH) {
    const holder = findPlayer(next, player.playerId)
    if (holder !== undefined && holder.stats.mvmt === DEFAULT_PLAYER_STATS.mvmt) {
      mvmt = { before: holder.stats.mvmt, set: SPANISH_MVMT }
      next = withPlayer(next, { ...holder, stats: { ...holder.stats, mvmt: SPANISH_MVMT } })
    }
  }

  const civSetup: CivRevealSetup = {
    unitIds,
    discardedCivIds,
    pieceIds: ownPieces,
    wonders: ownWonders,
    ...(dealt === undefined ? {} : { dealt }),
    ...(mvmt === undefined ? {} : { mvmt }),
    ...(mounted === undefined ? {} : { mounted }),
  }
  const withSetup: GameState = {
    ...next,
    log: next.log.map((entry, index) => (index === revealIndex ? { ...entry, civSetup } : entry)),
  }
  return ok(
    mvmt === undefined
      ? withSetup
      : appendPublicLog(withSetup, player.username, player.playerId, `gets +1 travel speed as the Spanish (movement ${mvmt.set})`),
  )
}

/** The ids of the board pieces that `after` has and `before` did not. */
function newPieces(before: GameState, after: GameState): readonly string[] {
  const known = new Set(before.board.pieces.map((piece) => piece.id))
  return after.board.pieces.filter((piece) => !known.has(piece.id)).map((piece) => piece.id)
}

/** The wonders that were in the deck in `before` and are gone from it in `after`. */
function wondersTakenFromDeck(before: GameState, after: GameState): readonly Item[] {
  const left = new Set(after.items.map((item) => item.id))
  return before.items.filter((item) => item.kind === 'wonder' && !left.has(item.id))
}

/**
 * Puts the civilization's starting tile in the player's corner.
 *
 * Player 1 takes the top-left slot (A1-D4), and the others walk clockwise
 * around the board; on the two-player board player 2 instead takes the opposite
 * south-east corner. The tile is turned so the arrow points in towards the
 * middle. See `startingCorner` in board.ts for how the slot and the rotation
 * follow from the player count.
 *
 * The tile can be moved and turned afterwards like any other piece.
 */
function placeStartingTile(
  state: GameState,
  player: Playerhand,
  civ: CivItem,
): GameState {
  const assetId = civTileAssetId(civ.name)
  if (assetId === undefined) return state

  // Do not lay out the same starting tile twice
  if (state.board.pieces.some((piece) => piece.assetId === assetId)) return state

  const corner = startingCorner(state.board, player.playernumber)
  return (
    placeUnchecked(state, {
      playerId: player.playerId,
      assetId,
      x: corner.x,
      y: corner.y,
      rotation: corner.rotation,
    }) ?? state
  )
}

/**
 * Puts the player's leader on the first space of the culture track.
 *
 * Which leader follows from the civilization and the player's colour, so
 * choosing Japan as the red player puts the red Japanese marker on Start. It is
 * an ordinary piece from there on: drag it along the track as you gain culture.
 */
function placeLeaderMarker(
  state: GameState,
  player: Playerhand,
  civ: CivItem,
): GameState {
  if (player.color === null) return state

  const assetId = leaderAssetId(civ.name, player.color)
  if (assetId === undefined) return state

  // A player who somehow reveals twice should not get a second marker
  if (state.board.pieces.some((piece) => piece.assetId === assetId)) return state

  const asset = findBoardAsset(assetId)
  if (asset === undefined) return state

  const start = cultureCellCenter(state.board, 0)
  const sharing = state.board.pieces.filter(
    (piece) => piece.category === 'leader' && cultureStepOf(state.board, piece) === 0,
  ).length
  const lanes = Math.max(1, Math.floor(cultureTrackHeight(state.board) / asset.height))

  return (
    placeUnchecked(state, {
      playerId: player.playerId,
      assetId,
      x: Math.round(start.x - asset.width / 2),
      y: Math.round(
        (cultureTrackHeight(state.board) - lanes * asset.height) / 2 +
          (sharing % lanes) * asset.height,
      ),
    }) ?? state
  )
}

/**
 * Puts Russia's white army or Spain's white scout in the player's own area.
 *
 * It sits there like any other piece: the palette then shows none left, and
 * removing it from the board puts it back in the supply to be placed again.
 */
function placeWhiteFigure(
  state: GameState,
  player: Playerhand,
  civ: CivItem,
): GameState {
  const assetId = whiteFigureFor(civ.name)
  if (assetId === undefined) return state

  const asset = findBoardAsset(assetId)
  if (asset === undefined) return state

  // The supply is one: a second reveal, or a figure already placed by hand, must not add another
  if (remainingBoardAssetCount(asset, supplyPieces(state.board.pieces, player.playerId), state.numOfPlayers) === 0) return state

  const area = playerAreas(state.board, state.players).find(
    (candidate) => candidate.playerId === player.playerId,
  )
  if (area === undefined) return state

  const region = areaSlotRegion(area)
  return (
    placeUnchecked(state, {
      playerId: player.playerId,
      assetId,
      x: region.x,
      y: region.y,
    }) ?? state
  )
}

const capitalised = (kind: string): string => kind.charAt(0).toUpperCase() + kind.slice(1)

/**
 * Arabs (civilization card): the game starts with one of each resource from the market. Each token is put in the
 * player's area and counts as a piece of the reveal, so undoing the reveal takes them off again. A resource whose
 * supply is used up is skipped and the log says so.
 */
function placeArabResources(state: GameState, player: Playerhand, civ: CivItem): GameState {
  if (civ.name !== ARABS) return state
  const area = playerAreas(state.board, state.players).find((candidate) => candidate.playerId === player.playerId)
  if (area === undefined) return state
  const region = areaSlotRegion(area)
  let next = state
  const taken: string[] = []
  const missing: string[] = []
  const nerfed = hasHouseRule(state, 'nerfArabs')
  const inSupply = (kind: ResourceKind): boolean => {
    const asset = findBoardAsset(`resources/${kind}`)
    return asset !== undefined && (remainingBoardAssetCount(asset, state.board.pieces, state.numOfPlayers) ?? Infinity) > 0
  }
  // Nerf Arabs (issue #477): two random kinds of those in supply. Seeded from the game's secret, so nobody can foresee
  // them and undoing the reveal and revealing again gives the same two.
  const wanted: readonly ResourceKind[] = nerfed
    ? shuffle(RESOURCE_KINDS.filter(inSupply), seedFrom(`${state.logSecret}:arabs:${player.playerId}`))[0].slice(0, 2)
    : RESOURCE_KINDS
  for (const kind of wanted) {
    const asset = findBoardAsset(`resources/${kind}`)
    if (asset === undefined || (remainingBoardAssetCount(asset, next.board.pieces, next.numOfPlayers) ?? Infinity) <= 0) {
      missing.push(kind)
      continue
    }
    const [x, y] = nextFreeSlot(next.board, area, next.board.pieces, { x: region.x, y: region.y })
    const placed = placeUnchecked(next, { playerId: player.playerId, assetId: asset.id, x, y })
    if (placed === undefined) {
      missing.push(kind)
      continue
    }
    next = placed
    taken.push(kind)
  }
  return appendPublicLog(
    next,
    player.username,
    player.playerId,
    `starts with ${nerfed ? 'two random resources' : 'one of each resource'} from the market as the Arabs (${taken.map(capitalised).join(', ') || 'none'})` +
      (missing.length === 0 ? '' : `; the market has no ${missing.map(capitalised).join(', ')} left`),
  )
}

/**
 * Java: `drawStartingItems`. Units only, plus one ancient wonder for Egypt.
 * The counts come from the civilization cards in the rulebook.
 */
export const STARTING_UNITS: Readonly<Record<string, readonly SheetName[]>> = {
  Germans: ['INFANTRY', 'INFANTRY', 'INFANTRY', 'ARTILLERY', 'MOUNTED'],
  Mongols: ['INFANTRY', 'ARTILLERY', 'MOUNTED', 'MOUNTED', 'MOUNTED'],
  Zulu: ['INFANTRY', 'ARTILLERY', 'ARTILLERY', 'ARTILLERY', 'MOUNTED'],
  Egyptians: ['INFANTRY', 'ARTILLERY', 'MOUNTED', 'ANCIENT_WONDERS'],
}

export const DEFAULT_STARTING_UNITS: readonly SheetName[] = ['INFANTRY', 'ARTILLERY', 'MOUNTED']

/** Whether a sheet holds wonders, which go to the board rather than a hand. */
const isWonderSheet = (sheetName: SheetName): boolean => ALL_WONDERS.has(sheetName)

function drawStartingItems(
  state: GameState,
  playerId: string,
  civName: string,
): ActionResult {
  const sheets = STARTING_UNITS[civName] ?? DEFAULT_STARTING_UNITS
  let next = state
  for (const sheetName of sheets) {
    if (isWonderSheet(sheetName)) {
      // Egypt's starting list includes an ancient wonder, which — like every
      // wonder — goes onto the board rather than into the hand. It goes into
      // Egypt's own player area (issue #172), not the shared Wonders area, and
      // does not mark the wonders as dealt: the game's own start-of-game deal
      // still runs separately once every seat's civilization is revealed, see
      // {@link drawStartingWonders}.
      const drawn = drawWonderToBoard(next, playerId, sheetName, 'player', 'own-area')
      if (!drawn.ok) return drawn
      next = drawn.value
    } else {
      // The reveal is not a turn action: any seat may reveal its civ in any order.
      const drawn = draw(next, { playerId, sheetName, confirmedOutOfTurn: true })
      if (!drawn.ok) return drawn
      next = drawn.value
    }
  }
  return ok(next)
}

/**
 * Java: `drawStartingWonders` — four ancient wonders. They no longer go into
 * the player's hand: each is placed in the shared Wonders area and named in a
 * public log line credited to "System", because the deal is the game's, not the
 * last player who revealed a civ. See {@link drawWonderToBoard}.
 *
 * Issue #172: when Egypt has already drawn its own starting wonder (into its
 * own player area, not this shared deal — see {@link drawStartingItems}),
 * this deal draws 3 ancient wonders plus 1 medieval wonder instead of the
 * usual 4 ancient wonders, so the shared Wonders area still ends up with 4
 * cards. There is no old-system rule behind the medieval wonder; it is a
 * deliberate deviation agreed with the human, see `decisions.md`.
 *
 * Whether Egypt "has already drawn its own starting wonder" is read from the
 * board, not from `state.players` having an Egyptian civilization: Java only
 * draws starting units (and Egypt's wonder) the first time a player reveals a
 * civ with no units yet, so an Egypt player who happened to draw a unit
 * manually before revealing never gets the bonus wonder. Keying on the civ
 * alone would then short the shared deal by one wonder with no way to get it
 * back; keying on the piece Egypt actually received does not.
 */
function drawStartingWonders(state: GameState, playerId: string): ActionResult {
  const egyptPlayer = state.players.find((player) => player.civilization?.name === 'Egyptians')
  const egyptHasWonder =
    egyptPlayer !== undefined &&
    state.board.pieces.some(
      (piece) => piece.category === 'wonder' && piece.ownerId === egyptPlayer.playerId,
    )

  if (!egyptHasWonder) {
    let next = appendInfoLog(state, 'Drawing 4 ancient wonders')
    for (let i = 0; i < 4; i++) {
      const drawn = drawWonderToBoard(next, playerId, 'ANCIENT_WONDERS', 'system')
      if (!drawn.ok) return drawn
      next = drawn.value
    }
    return ok({ ...next, wondersDealt: true })
  }

  let next = appendInfoLog(state, 'Drawing 3 ancient wonders and 1 medieval wonder')
  for (let i = 0; i < 3; i++) {
    const drawn = drawWonderToBoard(next, playerId, 'ANCIENT_WONDERS', 'system')
    if (!drawn.ok) return drawn
    next = drawn.value
  }
  const medieval = drawWonderToBoard(next, playerId, 'MEDIEVAL_WONDERS', 'system')
  if (!medieval.ok) return medieval
  return ok({ ...medieval.value, wondersDealt: true })
}

/** Java: `deleteTheOtherCivs` — the civ cards the player did not pick are discarded. */
function discardTheOtherCivs(state: GameState, playerId: string, chosen: CivItem): GameState {
  const player = findPlayer(state, playerId)
  if (player === undefined) return state

  const toDiscard = player.items.filter(
    (item) => item.kind === 'civ' && item.id !== chosen.id,
  )
  if (toDiscard.length === 0) return state

  const hidden = toDiscard.map((item) => ({ ...item, hidden: true }))

  let next: GameState = {
    ...withPlayer(state, {
      ...player,
      items: player.items.filter((item) => !toDiscard.some((other) => other.id === item.id)),
    }),
    discardedItems: [...state.discardedItems, ...hidden],
  }

  for (const item of hidden) {
    next = appendItemLog(next, 'DISCARD', player.username, playerId, item)
  }
  return next
}

/**
 * Java: `shouldDrawWonders` — every seat filled, everyone has chosen a
 * civilization, and no wonders have been dealt or discarded yet.
 */
function shouldDrawWonders(state: GameState): boolean {
  // `wondersDealt` — not a wonder piece on the board — is the authority: a
  // moderator may place wonder art from the palette, and that must not cancel
  // the deal. Only `drawStartingWonders` itself sets this flag (issue #172):
  // Egypt's own starting wonder no longer does, so it no longer suppresses
  // the bulk deal the way Egypt's hand wonder did in Java.
  if (state.wondersDealt) return false
  if (state.numOfPlayers !== state.players.length) return false
  return state.players.every((player) => player.civilization !== null)
}

// ---------------------------------------------------------------------------
// Social policy
// ---------------------------------------------------------------------------

export interface ChooseSocialPolicyInput {
  readonly playerId: string
  readonly name: string
}

/**
 * Java: `PlayerAction.chooseSocialPolicy`.
 *
 * Java built a brand-new `SocialPolicy` object with only a name and a flipside,
 * which left `itemNumber` at 0. Allocate a fresh number for each choice so the
 * same policy can be chosen again after removal without reusing its old log
 * reference.
 */
export function chooseSocialPolicy(
  state: GameState,
  input: ChooseSocialPolicyInput,
): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  const player = access.value

  const policy = state.socialPolicies.find((candidate) => candidate.name === input.name)
  if (policy === undefined) return err({ kind: 'ITEM_NOT_FOUND' })

  if (player.socialPolicies.some((chosen) => chosen.name === policy.name)) {
    return err({ kind: 'SOCIAL_POLICY_ALREADY_CHOSEN', name: policy.name })
  }

  if (
    policy.flipside !== null &&
    player.socialPolicies.some((chosen) => chosen.name === policy.flipside)
  ) {
    return err({
      kind: 'SOCIAL_POLICY_FLIPSIDE_TAKEN',
      name: policy.name,
      flipside: policy.flipside,
    })
  }

  // Issue #378: one policy per built city, one more for the French. Removing one first (a switch) frees the slot.
  const slots = socialPolicySlots(state, player)
  if (slots.free === 0) {
    return err({ kind: 'SOCIAL_POLICY_LIMIT', maximum: slots.maximum, held: slots.held })
  }

  const itemNumber = state.itemCounter + 1
  const chosen: SocialPolicyItem = {
    ...policy,
    itemNumber,
    ownerId: input.playerId,
    hidden: true,
  }
  const next = {
    ...withPlayer(state, {
      ...player,
      socialPolicies: [...player.socialPolicies, chosen],
    }),
    itemCounter: itemNumber,
  }

  return ok(appendItemLog(next, 'SOCIAL_POLICY', player.username, player.playerId, chosen))
}

/** Remove a social policy chosen by the player. */
export function removeSocialPolicy(
  state: GameState,
  input: ChooseSocialPolicyInput,
): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  const player = access.value

  const policy = player.socialPolicies.find((candidate) => candidate.name === input.name)
  if (policy === undefined) return err({ kind: 'ITEM_NOT_FOUND' })

  // Issue #158: Organised Religion holds a coin, and a social policy can be
  // swapped away; the counter goes with it.
  const source = socialPolicyCoinSource(policy.name)
  // A revealed Natural Religion wrote its army bonus into Movement (`2+1`): it goes with the policy
  const writtenBonus = policy.name === 'Natural Religion' && !policy.hidden ? /^(\d+)\+1$/.exec(player.stats.mvmt) : null
  const stats = writtenBonus === null ? player.stats : { ...player.stats, mvmt: writtenBonus[1] as string }
  const next = withPlayer(state, {
    ...player,
    socialPolicies: player.socialPolicies.filter((candidate) => candidate.name !== policy.name),
    stats:
      source === undefined
        ? stats
        : { ...stats, coinSources: withCoinSource(player.stats.coinSources, source, 0) },
  })

  return ok(appendItemLog(next, 'REMOVED_SOCIAL_POLICY', player.username, player.playerId, policy))
}

/**
 * There is no `PlayerAction.revealSocialPolicy` in Java — social policies were
 * never revealable there. This mirrors `revealTech` above, which is the
 * in-repo pattern for revealing a chosen item.
 */
export function revealSocialPolicy(
  state: GameState,
  input: ChooseSocialPolicyInput,
): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  const player = access.value

  const policy = player.socialPolicies.find((candidate) => candidate.name === input.name)
  if (policy === undefined) return err({ kind: 'ITEM_NOT_FOUND' })

  const revealed: SocialPolicyItem = { ...policy, hidden: false }
  // Organized Religion starts at 1 coin when it is revealed, or 0 under
  // Anarchy, where social policies have no effect. As for techs, only the first
  // reveal counts.
  const source = policy.hidden ? socialPolicyCoinSource(policy.name) : undefined
  // Natural Religion: +1 travel speed for the army, written as the typed bonus (`2` becomes `2+1`; see `travelSpeedOf`,
  // which gives a scout that point back). Only the first reveal, not under Anarchy, and a bonus the player typed is left alone.
  const naturalReligion =
    policy.hidden && policy.name === 'Natural Religion' && player.government !== 'Anarchy' && !player.stats.mvmt.includes('+')
  const withStats = {
    ...player.stats,
    ...(naturalReligion ? { mvmt: `${player.stats.mvmt}+1` } : {}),
  }
  const next = withPlayer(state, {
    ...player,
    socialPolicies: player.socialPolicies.map((candidate) =>
      candidate.name === policy.name ? revealed : candidate,
    ),
    stats:
      source === undefined
        ? withStats
        : {
            ...withStats,
            coinSources: withCoinSource(
              player.stats.coinSources,
              source,
              player.government === 'Anarchy' ? 0 : coinOnReveal(source),
            ),
          },
  })

  const logged = appendItemLog(next, 'REVEAL', player.username, player.playerId, revealed)
  return ok(
    naturalReligion
      ? appendPublicLog(logged, player.username, player.playerId, `gets +1 travel speed for the army from Natural Religion (movement ${withStats.mvmt})`)
      : logged,
  )
}

// ---------------------------------------------------------------------------
// Trading and discarding
// ---------------------------------------------------------------------------

export interface TradeInput {
  readonly playerId: string
  readonly targetPlayerId: string
  readonly sheetName: SheetName
  readonly itemNumber?: number
  readonly name?: string
}

/**
 * Java: `PlayerAction.tradeToPlayer` — gives a Tradable item to another
 * player. Unlike `loot` this is voluntary, and the player picks the item.
 *
 * Only the old `Tradable` set may be given away: Great Person, Civ, City-state
 * and every other kind are rejected with `ITEM_NOT_FOUND`, and the client does
 * not even draw the Give control for them.
 */
export function tradeToPlayer(state: GameState, input: TradeInput): ActionResult {
  const from = requireAccess(state, input.playerId)
  if (!from.ok) return from
  const to = requireAccess(state, input.targetPlayerId)
  if (!to.ok) return to

  const fromPlayer = from.value
  const toPlayer = to.value

  const matchesName = (item: Item): boolean =>
    input.name !== undefined && itemName(item).toLowerCase() === input.name.toLowerCase()

  const tradable = fromPlayer.items.filter(isTradable)
  const found =
    tradable.find((item) => item.itemNumber === input.itemNumber && matchesName(item)) ??
    tradable.find((item) => item.sheetName === input.sheetName && matchesName(item))

  if (found === undefined) return err({ kind: 'ITEM_NOT_FOUND', sheetName: input.sheetName })

  // A culture card cannot be given to a hand that already holds more than its size
  if (
    (found.kind === 'cultureI' || found.kind === 'cultureII' || found.kind === 'cultureIII') &&
    isCultureHandOver(state, toPlayer)
  ) {
    return err({
      kind: 'CULTURE_HAND_OVER',
      playerId: toPlayer.playerId,
      held: cultureCardsHeld(toPlayer),
      size: cultureHandSizeOf(state, toPlayer),
    })
  }

  const traded: Item = { ...found, ownerId: toPlayer.playerId }

  let next = withPlayer(state, {
    ...fromPlayer,
    items: fromPlayer.items.filter((item) => item.id !== found.id),
  })
  const updatedTo = findPlayer(next, input.targetPlayerId) as Playerhand
  next = withPlayer(next, { ...updatedTo, items: [...updatedTo.items, traded] })
  const token = found.kind === 'hut' || found.kind === 'village' ? collectedTokenOf(next, fromPlayer.playerId, found.kind) : undefined
  if (found.kind === 'hut' || found.kind === 'village') next = moveCollectedToken(next, fromPlayer.playerId, toPlayer.playerId, found.kind)

  // Java: createTradeGameLog wrote two entries. The first is attributed to the
  // RECEIVER, because Java read the username from item.ownerId after the swap.
  const texts = createLogTexts(
    'TRADE_BETWEEN_PLAYERS',
    toPlayer.username,
    traded,
    traded.itemNumber,
    state.logSecret,
    undefined,
    toPlayer.numberName,
  )
  next = appendLog(next, {
    username: toPlayer.username,
    logType: 'TRADE_BETWEEN_PLAYERS',
    item: traded,
    playerId: toPlayer.playerId,
    ...texts,
  })
  // The token that moved with the card, for the undo of this line
  if (token !== undefined) next = { ...next, log: next.log.map((entry, index) => (index === next.log.length - 1 ? { ...entry, tokenPiece: token } : entry)) }
  // The second is attributed to the giver, and is private only
  next = appendLog(next, {
    username: fromPlayer.username,
    playerId: fromPlayer.playerId,
    privateLog: `${toPlayer.username} has received - ${revealAll(traded)}. Item number #${loggedItemNumber(state.logSecret, toPlayer, traded)}`,
    publicLog: '',
  })

  return ok(next)
}

export interface DiscardInput {
  readonly playerId: string
  readonly sheetName: SheetName
  readonly itemNumber?: number
  readonly name?: string
}

/**
 * Java: `PlayerAction.discardItem`. Discarded items land in `discardedItems`,
 * which is what a reshuffle draws from. Java deliberately did NOT set `ownerId`
 * to null here, noting that it is needed in case of an undo.
 */
export function discardItem(state: GameState, input: DiscardInput): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  const player = access.value

  const matchesName = (item: Item): boolean =>
    input.name !== undefined && itemName(item).toLowerCase() === input.name.toLowerCase()

  const found =
    player.items.find((item) => item.itemNumber === input.itemNumber && matchesName(item)) ??
    player.items.find((item) => item.sheetName === input.sheetName && matchesName(item))

  if (found === undefined) return err({ kind: 'ITEM_NOT_FOUND', sheetName: input.sheetName })

  // Games saved before Native Art resolved on draw may still have the marker in hand.
  const culture = nativeArtCulture(found)
  if (culture !== undefined) return ok(resolveManualNativeArt(state, player, found, culture, undefined, true))

  const discarded: Item = { ...found, hidden: true }
  const next: GameState = {
    ...withPlayer(state, {
      ...player,
      items: player.items.filter((item) => item.id !== found.id),
    }),
    discardedItems: [...state.discardedItems, discarded],
  }

  const logged = appendItemLog(next, 'DISCARD', player.username, player.playerId, discarded)
  if (found.kind !== 'hut' && found.kind !== 'village') return ok(logged)
  // The card's token leaves the player's area with it, and the undo of this line brings both back
  const token = collectedTokenOf(logged, player.playerId, found.kind)
  const removed = token === undefined ? undefined : removePieceAsSystem(logged, token.id)
  if (token === undefined || removed === undefined) return ok(logged)
  return ok({ ...markFollowsCard(logged, removed), log: removed.log.map((entry, index) => (index === logged.log.length - 1 ? { ...entry, tokenPiece: token } : entry)) })
}

export interface DiscardRandomGreatPersonInput {
  readonly playerId: string
  /** The Great Person `type`, e.g. "General" or "Artist or Thinker". */
  readonly type: string
}

/**
 * New mechanic, with no old-system counterpart — see
 * `docs/agents/decisions.md` ("Arena and card handling"). It covers the case the human
 * described: a player holds two Generals and one is killed, so which card is
 * lost must be random rather than picked.
 *
 * Deliberately mirror two neighbours: `loot` for the shuffle-and-take over the
 * seeded RNG, and `discardItem` for the destination (`discardedItems`, hidden)
 * and the public `DISCARD` log line. The "two or more" rule is a UI affordance,
 * not an engine guard: discarding the only card of a type is just the manual
 * discard, so there is nothing to protect here.
 */
export function discardRandomGreatPerson(
  state: GameState,
  input: DiscardRandomGreatPersonInput,
): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  const player = access.value

  const candidates = player.items.filter(
    (item): item is GreatPersonItem => item.kind === 'greatperson' && item.type === input.type,
  )
  if (candidates.length === 0) {
    return err({ kind: 'NOTHING_TO_DISCARD', playerId: input.playerId, type: input.type })
  }

  const [shuffled, rng] = shuffle(candidates, state.rng)
  const discardedItem = shuffled[0] as Item

  const discarded: Item = { ...discardedItem, hidden: true }
  const next: GameState = {
    ...withPlayer(state, {
      ...player,
      items: player.items.filter((item) => item.id !== discardedItem.id),
    }),
    discardedItems: [...state.discardedItems, discarded],
    rng,
  }

  return ok(appendRandomDiscardLog(next, player.username, player.playerId, discarded))
}

/** Java: `PlayerAction.saveNote` — a private note, never in any public log. */
export function saveNote(state: GameState, playerId: string, note: string): ActionResult {
  const access = requireAccess(state, playerId)
  if (!access.ok) return access
  return ok(withPlayer(state, { ...access.value, gamenote: note }))
}

// ---------------------------------------------------------------------------
// Status board (issue #43)
//
// Java has no equivalent — the players tracked these values on a manual
// spreadsheet alongside the game. This replaces it with a shared board: every
// member of the game may edit every player's numbers, exactly as they could
// reach across the physical table and update someone else's tally.
// ---------------------------------------------------------------------------

const STAT_KEYS = [
  'trade',
  'culture',
  'cultureHandSize',
  'infantry',
  'artillery',
  'mounted',
  'aircraft',
  'stacking',
  'mvmt',
  'combat',
  'combatHandSize',
  'efta',
  'infra',
  'mic',
  'pe',
] as const satisfies readonly (keyof PlayerStats)[]

/**
 * A status-board key `setPlayerStat` accepts. Coin sources are deliberately not
 * here: they are a record of their own, written through `setCoinSource`, so
 * `stat: 'coinSources'` is a compile error rather than an `UNKNOWN_STAT`.
 */
export type PlayerStatKey = (typeof STAT_KEYS)[number]

const STAT_LABEL: Readonly<Record<PlayerStatKey, string>> = {
  trade: 'trade',
  culture: 'culture',
  cultureHandSize: 'culture hand size',
  infantry: 'infantry',
  artillery: 'artillery',
  mounted: 'mounted',
  aircraft: 'aircraft unlocked',
  stacking: 'stacking',
  mvmt: 'movement',
  combat: 'combat',
  combatHandSize: 'combat hand size',
  efta: 'EftA',
  infra: 'Infra',
  mic: 'MIC',
  pe: 'PE',
}

function isPlayerStatKey(stat: string): stat is PlayerStatKey {
  return (STAT_KEYS as readonly string[]).includes(stat)
}

/**
 * The value `setPlayerStat` accepts for a given stat. Everything is a number
 * except Movement (issue #102), whose expression (`3+1`) is a string — though a
 * bare number is still accepted and normalised, so older callers keep working.
 * `aircraft` is the one yes/no value.
 * `K` is inferred from `stat`, so passing a Movement expression to `combat` is
 * a compile error as well as a runtime one.
 */
export type PlayerStatValue<K extends PlayerStatKey> = K extends 'mvmt' | 'combatHandSize'
  ? number | string
  : PlayerStats[K]

export type SetPlayerStatInput<K extends PlayerStatKey = PlayerStatKey> = {
  readonly editorPlayerId: string
  readonly targetPlayerId: string
  readonly stat: K
  readonly value: PlayerStatValue<K>
  /** ISO timestamp for the log entry. The engine itself stays pure. */
  readonly at?: string
}

/** Drops the automatic collection record when a manual trade edit replaces it. */
function withoutTradeCollection(turn: PlayerTurn): PlayerTurn {
  if (turn.tradeCollected === undefined) return turn
  const { tradeCollected, ...rest } = turn
  void tradeCollected
  return rest
}

/**
 * Sets one entry on a player's status board. Any current player may edit any
 * other current player's numbers — the board is shared bookkeeping, not a
 * private hand, so there is no owner-only restriction here.
 */
export function setPlayerStat<K extends PlayerStatKey>(
  state: GameState,
  input: SetPlayerStatInput<K>,
): ActionResult {
  const editorAccess = requireAccess(state, input.editorPlayerId)
  if (!editorAccess.ok) return editorAccess
  const editor = editorAccess.value

  const targetAccess = requireAccess(state, input.targetPlayerId)
  if (!targetAccess.ok) return targetAccess
  const target = targetAccess.value

  if (!isPlayerStatKey(input.stat)) {
    return err({ kind: 'UNKNOWN_STAT', stat: String(input.stat) })
  }

  // Combat is derived from the board, MIC, government and civilization (issue #197), and
  // Culture hand size from the techs, coins, Great Person, EftA and Cristo Redentor, so neither can be typed in.
  if (input.stat === 'combat' || input.stat === 'cultureHandSize') {
    return err({ kind: 'STAT_NOT_EDITABLE', stat: input.stat })
  }

  // `input.value` is `PlayerStatValue<K>`, a type the compiler cannot narrow
  // through a generic key; the runtime checks below are what make the cast safe.
  const value = input.value as number | string | boolean

  // Aircraft unlocked is the one yes/no value; it is checked before the numeric
  // and text stats below, which never see a boolean.
  if (input.stat === 'aircraft') {
    if (typeof value !== 'boolean') {
      return err({ kind: 'INVALID_STAT_VALUE', value })
    }
    return ok(logStatChange(withPlayer(state, {
      ...target,
      stats: { ...target.stats, aircraft: value },
    }), editor, target, input, value ? 'yes' : 'no'))
  }
  if (typeof value === 'boolean') {
    return err({ kind: 'INVALID_STAT_VALUE', value })
  }

  // Movement (issue #102) is the one value written as an expression, `3+1`, to
  // record a natural-religion bonus. Every other stat stays a plain integer.
  let storedValue: number | string
  if (input.stat === 'mvmt') {
    if (!isMovementValue(value)) {
      return err({ kind: 'INVALID_STAT_VALUE', value })
    }
    // A bare number is accepted and normalised, so older callers and games
    // saved before Movement was text keep working.
    storedValue = String(value)
  } else if (input.stat === 'combatHandSize') {
    // Free text (`+1`, `5+2`), kept as typed apart from the trim. A bare number is
    // accepted as its text, like Movement.
    const text = typeof value === 'number' ? String(value) : value
    if (!isCombatHandSizeValue(text)) {
      return err({ kind: 'INVALID_STAT_VALUE', value })
    }
    storedValue = text.trim()
  } else {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      return err({ kind: 'INVALID_STAT_VALUE', value })
    }
    // The trade track ends at 27, or 25 for the Japanese (the human): a bigger number is refused, not trimmed
    const ceiling = tradeCeilingOf(target.civilization?.name)
    if (input.stat === 'trade' && value > ceiling) {
      return err({ kind: 'TRADE_ABOVE_CEILING', value, ceiling })
    }
    storedValue = value
  }

  const stats = { ...target.stats, [input.stat]: storedValue } as PlayerStats
  let next: GameState
  if (input.stat === 'trade') {
    // Setting the trade, from any panel, marks it as set for this turn, so the Trade tab stops guessing.
    // It also replaces the automatic city collection: reopening Start of Turn must not subtract the
    // old collection from the number the player typed.
    const turnNumber = turnStatus(state).currentTurn
    const turn = target.playerTurns.find((candidate) => candidate.turnNumber === turnNumber) ?? createPlayerTurn(target.username, turnNumber)
    next = useTurnAction(state, target, withoutTradeCollection(turn), TRADE_SET_KEY, stats)
  } else {
    next = withPlayer(state, { ...target, stats })
  }

  // Combat hand size is the one stat that can be cleared; say so rather than end on "to ".
  return ok(logStatChange(next, editor, target, input, storedValue === '' ? 'empty' : storedValue))
}

/** The public log line for one status-board edit; `shown` is the new value as written. */
function logStatChange(
  state: GameState,
  editor: Playerhand,
  target: Playerhand,
  input: { readonly stat: PlayerStatKey; readonly at?: string },
  shown: number | string,
): GameState {
  const message =
    editor.playerId === target.playerId
      ? `set their ${STAT_LABEL[input.stat]} to ${shown}`
      : `set ${target.username}'s ${STAT_LABEL[input.stat]} to ${shown}`
  return appendLog(state, {
    username: editor.username,
    playerId: editor.playerId,
    publicLog: `${editor.username} ${message}`,
    privateLog: '',
    createdAt: input.at ?? null,
  })
}

export interface SetPlayerGovernmentInput {
  readonly editorPlayerId: string
  readonly targetPlayerId: string
  readonly government: Government
  /** ISO timestamp for the log entry. The engine itself stays pure. */
  readonly at?: string
}

/**
 * Changes one player's public government marker. As with the numeric status
 * board, any current player may maintain any other player's shared value.
 */
export function setPlayerGovernment(
  state: GameState,
  input: SetPlayerGovernmentInput,
): ActionResult {
  const editorAccess = requireAccess(state, input.editorPlayerId)
  if (!editorAccess.ok) return editorAccess
  const editor = editorAccess.value

  const targetAccess = requireAccess(state, input.targetPlayerId)
  if (!targetAccess.ok) return targetAccess
  const target = targetAccess.value

  if (!isGovernment(input.government)) {
    return err({ kind: 'UNKNOWN_GOVERNMENT', government: String(input.government) })
  }

  const stats = statsAfterGovernmentChange(target, input.government)

  const next = withPlayer(state, { ...target, government: input.government, stats })
  const message =
    editor.playerId === target.playerId
      ? `set their government to ${input.government}`
      : `set ${target.username}'s government to ${input.government}`

  return ok(
    appendLog(next, {
      username: editor.username,
      playerId: editor.playerId,
      publicLog: `${editor.username} ${message}`,
      privateLog: '',
      createdAt: input.at ?? null,
    }),
  )
}

export interface SetCoinSourceInput {
  readonly editorPlayerId: string
  readonly targetPlayerId: string
  /** The row's key from {@link COIN_SOURCES}; validated at runtime. */
  readonly source: string
  readonly value: number
  /** ISO timestamp for the log entry. The engine itself stays pure. */
  readonly at?: string
}

export type CoinPurchaseSource = 'democracy' | 'printingPress'

export interface PurchaseCoinInput {
  readonly playerId: string
  readonly source: CoinPurchaseSource
  readonly at?: string
}

/**
 * Atomically pays for one Democracy or Printing Press coin during the player's
 * open City Management phase. Usage is stored on that player's turn, so retry,
 * refresh and phase re-marking cannot grant it twice. The same `usedActions`
 * field is available to later phase effects (#247).
 */
export function purchaseCoin(state: GameState, input: PurchaseCoinInput): ActionResult {
  const access = requireAccess(state, input.playerId)
  if (!access.ok) return access
  // The check, the payment and the log line live in `assisted.ts`, where the
  // registry's Democracy and Printing Press entries use the same code.
  const applied = applyCoinPurchase(state, access.value, input.source, {
    ...(input.at === undefined ? {} : { at: input.at }),
  })
  return applied.ok ? ok(applied.value.state) : applied
}

/**
 * Sets one coin counter on a player's status board, except Panama tokens which
 * are stored on their wonder marker. Like `setPlayerStat`, any current player
 * may maintain another player's editable counters — they are shared
 * bookkeeping, not a private hand. Bank, Adam Smith and Great People are
 * derived; a manual correction for missing map data belongs in Sheet.
 */
export function setCoinSource(state: GameState, input: SetCoinSourceInput): ActionResult {
  const editorAccess = requireAccess(state, input.editorPlayerId)
  if (!editorAccess.ok) return editorAccess
  const editor = editorAccess.value

  const targetAccess = requireAccess(state, input.targetPlayerId)
  if (!targetAccess.ok) return targetAccess
  const target = targetAccess.value

  const source = findCoinSource(input.source)
  if (source === undefined) {
    return err({ kind: 'UNKNOWN_COIN_SOURCE', source: input.source })
  }

  // Great People is derived from the tokens on the board (issue #241), so a
  // typed value would only be ignored on read; refuse it instead.
  if (source.key === 'adamSmith' || source.key === 'greatPeople' || source.key === 'bank') {
    return err({ kind: 'COIN_SOURCE_NOT_EDITABLE', source: source.key })
  }
  if (
    source.key === 'education' &&
    !target.techsChosen.some((tech) => tech.name === 'Education' && !tech.hidden)
  ) {
    return err({ kind: 'COIN_SOURCE_NOT_EDITABLE', source: source.key })
  }

  const blockadedIds = blockadedPieceIds(state)
  const internetOwners = activeWonderOwnerIds(state.board.pieces, 'wonders/internet', blockadedIds)
  const panamaOwners = activeWonderOwnerIds(state.board.pieces, 'wonders/panamacanal', blockadedIds)
  if (source.key === 'panamaCanal') {
    const panama = state.board.pieces.find(
      (piece) =>
        piece.category === 'wonder' &&
        piece.assetId === 'wonders/panamacanal' &&
        piece.ownerId === target.playerId &&
        !blockadedIds.includes(piece.id),
    )
    if (!panamaOwners.has(target.playerId) || panama === undefined) {
      return err({ kind: 'INVALID_COIN_VALUE', value: input.value, max: null })
    }
    const updated = setWonderCoinTokens(state, {
      playerId: editor.playerId,
      pieceId: panama.id,
      value: input.value,
      ...(input.at === undefined ? {} : { at: input.at }),
    })
    if (!updated.ok) return updated
    const message = editor.playerId === target.playerId
      ? `set their coins on ${source.label} to ${input.value}`
      : `set ${target.username}'s coins on ${source.label} to ${input.value}`
    return ok(appendLog(updated.value, {
      username: editor.username,
      playerId: editor.playerId,
      publicLog: `${editor.username} ${message}`,
      privateLog: '',
      createdAt: input.at ?? null,
    }))
  }

  const techCoinSources = new Set(['codeOfLaws', 'pottery', 'democracy', 'printingPress', 'education'])
  const ownsInternet = internetOwners.has(target.playerId)
  const max = source.max !== null && techCoinSources.has(source.key) && ownsInternet
    ? source.max + 2
    : source.max
  const loweringExistingCount = input.value < target.stats.coinSources[source.key as keyof PlayerStats['coinSources']]
  if (
    !Number.isInteger(input.value) ||
    input.value < 0 ||
    (max !== null && input.value > max && !loweringExistingCount)
  ) {
    return err({ kind: 'INVALID_COIN_VALUE', value: input.value, max })
  }

  const next = withPlayer(state, {
    ...target,
    stats: {
      ...target.stats,
      // The lookup above proves the key; a computed key cannot carry its
      // narrowed type through the spread, so the cast states what is known.
      coinSources: { ...target.stats.coinSources, [source.key]: input.value } as PlayerStats['coinSources'],
    },
  })

  const message =
    editor.playerId === target.playerId
      ? `set their coins on ${source.label} to ${input.value}`
      : `set ${target.username}'s coins on ${source.label} to ${input.value}`

  return ok(
    appendLog(next, {
      username: editor.username,
      playerId: editor.playerId,
      publicLog: `${editor.username} ${message}`,
      privateLog: '',
      createdAt: input.at ?? null,
    }),
  )
}
