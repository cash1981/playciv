/**
 * Playing a culture event or a Great Person card (assisted play, part 13).
 *
 * The game does exactly two things for the player: it takes the card out of the hand
 * (to the discard pile, or turned faceup for a Great Person that stays), and it
 * writes a public line saying who played what, against whom and as which resource.
 * It does not apply the card. Other players can cancel a card, and most effects
 * (kill a figure, destroy a building, discard a coin) need a choice on the map, so
 * the player carries the effect out by hand once nobody cancels it (the human's
 * decision, 2026-10-23).
 *
 * Which cards can be played, and when, is read from the card's own effect text (see
 * `card-timing.ts`). The list is own view only, because it names cards in the hand.
 */

import { tradeCeilingOf } from './limits.js'
import { DARWIN_NAME, KUROSAWA_NAME, payKurosawa, takeBackKurosawa } from './assisted-arts.js'
import { countEarlierInPhase, takeBackEarlierInPhase } from './late-reveal.js'
import { cityActionsOf } from './city-actions.js'
import { BATTLE_CARDS, applyBattleCard, battleCardBlock, battleCardUndoBlock, undoBattleCard, zhukovDealt } from './battle-cards.js'
import { applyGustavus, gustavusBlock, gustavusChoiceOf, undoGustavus } from './gustavus.js'
import { EDISON_MAX_LEVEL, TECH_EXCHANGE_CARDS, applyTechExchange, exchangeableTechs, techExchangeHasPartner, techExchangeUndoBlock, undoTechExchange } from './culture-tech-exchange.js'
import { FREE_UNIT_CARDS, applyFreeUnits, freeUnitsBlock, freeUnitsChoiceOf, freeUnitsDecksBlock, freeUnitsUndoBlock, undoFreeUnits } from './culture-unit-cards.js'
import { TESLA_NAME, applyTesla, teslaBlock, teslaChoicesOf, teslaUndoBlock, undoTesla } from './tesla.js'
import { ZHENG_HE_NAME, lookUnderTokens, putBackTokens } from './zheng-he.js'
import {
  EXTRA_ACTION_CARD_NAMES,
  SUPPLY_DROP_NAME,
  waitingCardIds,
  cityActionsTakenThisTurn,
  earlierCityActions,
  extraCityActionFor,
  lovelaceCreditWasUsed,
} from './assisted-core.js'
import { capitalOf, enterAnarchy, investableCoinsOf, isImmuneToAnarchy, leaveAnarchy } from './sot.js'
import { coinSourcesOf, findCoinSource, totalCoins, withCoinSource } from './coins.js'
import { COIN_DISCARD_CARDS, applyCoinDiscard, coinTargetsOf, restoreCoinDiscard } from './culture-coins.js'
import { buildingNameOf } from './building-data.js'
import { putBackBlock } from './card-removal.js'
import { DEFECTION_CARDS, DEFECTION_RULES, applyDefection, defectionSquaresOf, restoreDefection } from './culture-defection.js'
import type { DefectionChoice } from './culture-defection.js'
import { HORDE_CARD, HORDE_RANGE, applyHorde, hordeBlock, hordeNoTargetText, hordeSquaresOf, hordeUndoBlock, undoHorde } from './culture-horde.js'
import { SABOTAGE_CARDS, SABOTAGE_RULES, applySabotage, restoreSabotage, sabotageSquaresOf } from './culture-sabotage.js'
import { DISASTER_CARDS, applyDisaster, disasterSquaresOf } from './culture-disasters.js'
import { ENCAMPMENT_CARD, applyEncampment, encampmentSquaresOf } from './culture-encampment.js'
import { GIFT_CARD, giftRecipientName, giftUndoBlock, giveGiftCoin, takeGiftCoinBack } from './culture-gift.js'
import { POLICY_SWITCH_CARDS, applyPolicySwitch, policySwitchBlock, policySwitchChoiceOf, policySwitchUndoBlock, policySwitchUndoText, undoPolicySwitch } from './culture-policy-switch.js'
import { WE_LOVE_HAMMERS } from './hammer-data.js'
import { createPlayerTurn } from './turn.js'
import { unitedNationsHolders } from './united-nations.js'
import { moveFigureWithMovementUnchecked, placeStartMarker, placeUnchecked, removePiece, tagBoardGroup, travelSentence } from './actions/board.js'
import { unbuiltArmies } from './assisted-abilities.js'
import { awardArabCulture, takeBackArabCulture } from './assisted-resources.js'
import {
  countLinesIn,
  drawCandidates,
  freeAdvancesLeft,
  livePendingRewards,
  performAdvance,
  reverseAdvanceEffect,
  shuffleSheetTwice,
} from './assisted-culture.js'
import { CULTURE_VICTORY_STEP, findBoardAsset, ownMovement, remainingBoardAssetCount } from './board.js'
import { cultureMarkerOf, rewardDrawCount } from './culture-track.js'
import { levelOfMarker } from './assisted-sot.js'
import { cultureCardsHeld, cultureHandSizeOf } from './culture-hand.js'
import { SHEET_LABEL } from './sheet-name.js'
import { buildSquareRefusal, freeBuildingSquaresOf, squareCentre, squareLabel, unitSheetOf } from './build-options.js'
import { cityFootprintsOf, mapCellOf, pieceColorOf } from './blockade.js'
import { cityLabelOf } from './disband.js'
import { cardMoveFigureChoices, cardMoveRuleOf, cardMoveSources } from './card-movement.js'
import {
  GALILEO_NAME,
  galileoDestinationAllowed,
  galileoFiguresAt,
  isOuterEdgeCell,
} from './galileo.js'
import { mapTop } from './board.js'
import { brandenburgForbiddenFor } from './brandenburg.js'
import { communismLocksOf } from './communism.js'
import type { BoardPiece, PieceMovement } from './board.js'
import {
  canCityMoveFigure,
  cardWaterRulesOf,
  checkCardRoute,
  figuresAt,
  planCardRoute,
} from './movement.js'
import type { CardCrossing, WaterAllowed } from './movement.js'
import { blockadedGreatPersonTypes, greatPersonBlockadeReason, isGreatPersonBlockaded } from './blockade.js'
import { reconcileGreatPersonBlockades } from './great-person-blockade.js'
import { buildingsInCitiesOf, stackingLimitOf } from './great-person-effects.js'
import {
  READY,
  blocked,
  freeTurnAction,
  lastLogId,
  levelSheet,
  massMediaShield,
  playerOf,
  rejected,
  useTurnAction,
  withPlayerHand,
} from './assisted-core.js'
import type { ApplyContext, AssistedActionDefinition } from './assisted-core.js'
import { pullBackTo } from './pull-back.js'
import {
  AUTOMATIC_EFFECTS,
  CARDS_WITH_OWN_BUTTON,
  CARD_TIMING_TEXT,
  PASSIVE_GREAT_PERSONS,
  cardPlayRuleOf,
  discardsWhenUsed,
  timingsOf,
} from './card-timing.js'
import type { CardTiming, HarborChoice, PlayableCard } from './card-timing.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import { itemName } from './item.js'
import { deckWith } from './item-number.js'
import type { Item } from './item.js'
import { appendLog, itemNumberText, numberedItemName } from './log.js'
import type { AssistedEffect, GameState, PendingReward, Playerhand, PlayerStats } from './state.js'
import { cityCountOf, withPlayer } from './state.js'
import type { CardSquare, PlayCardPayload } from './assisted-core.js'
import type { TechGrant } from './state.js'
import { startPlayerOf, turnStatus } from './turn.js'
import type { TurnPhase } from './turn.js'

const KIND_OF: Readonly<Partial<Record<Item['kind'], PlayableCard['kind']>>> = {
  cultureI: 'culture',
  cultureII: 'culture',
  cultureIII: 'culture',
  greatperson: 'greatPerson',
}

/** The phase the player is working on: the first not marked done, `null` once every phase is done. */
export function currentPhaseOf(state: GameState, playerId: string): TurnPhase | null {
  return turnStatus(state).players.find((candidate) => candidate.playerId === playerId)?.phase ?? null
}

const timingsText = (timings: readonly CardTiming[]): string =>
  timings.map((timing) => CARD_TIMING_TEXT[timing]).join(' or ')

/** Whether a card with these timings can be played while the player is in `now`, and why or why not. */
function playableIn(
  timings: readonly CardTiming[],
  now: TurnPhase | null,
): { readonly status: 'ready' | 'wrong-phase'; readonly reason: string } {
  if (timings.includes('ANY')) return { status: 'ready', reason: 'Can be played at any time.' }
  if (now !== null && timings.includes(now)) {
    return { status: 'ready', reason: `Can be played in ${CARD_TIMING_TEXT[now]}, which you are in.` }
  }
  if (timings.length === 1 && timings[0] === 'BATTLE') {
    return { status: 'wrong-phase', reason: 'Played during a battle.' }
  }
  const where =
    now === null ? 'You have finished every phase of this turn.' : `You are in ${CARD_TIMING_TEXT[now]}.`
  return { status: 'wrong-phase', reason: `Played in ${timingsText(timings)}. ${where}` }
}

/**
 * Defection and its kin are played in every player's Movement phase, not only the owner's (game owner, 2026-12-23), and
 * for the rest of the turn once another player has moved, so that player ending the phase cannot shut the card out
 * (game owner, 2026-12-26).
 */
function playableInAnyMovement(
  state: GameState,
  playerId: string,
): { readonly status: 'ready' | 'wrong-phase'; readonly reason: string; readonly anyPlayersMovement?: boolean } {
  const { players } = turnStatus(state)
  const moving = players.filter((candidate) => candidate.phase === 'MOVEMENT')
  const mover = moving.find((candidate) => candidate.playerId === playerId) ?? moving[0]
  if (mover === undefined) {
    const moved = players.find((candidate) => candidate.playerId !== playerId && (candidate.phase === 'RESEARCH' || candidate.phase === null))
    if (moved === undefined) {
      return { status: 'wrong-phase', reason: "Played in any player's movement. No player is in movement and no other player has moved yet." }
    }
    return { status: 'ready', reason: `Can be played for the rest of the turn; ${moved.username} has moved.`, anyPlayersMovement: true }
  }
  const who = mover.playerId === playerId ? 'you are' : `${mover.username} is`
  return { status: 'ready', reason: `Can be played in any player's movement; ${who} in it.`, anyPlayersMovement: true }
}

/** The cards that always cancel a culture event, and name whose; Primetime TV and Mark Twain may cancel something else, so they are not here. */
const CULTURE_EVENT_CANCELS: ReadonlySet<string> = new Set(['Bread and Circuses', 'Jousting Tourney'])

/**
 * The cards of the player's hand that can be played at some time, with whether each
 * can be played now. A card with no timing in its text (a passive Great Person) is
 * not listed. A Great Person whose tokens are all blockaded cannot be used (FAQ 2.0).
 */
export function playableCardsOf(state: GameState, player: Playerhand): readonly PlayableCard[] {
  const now = currentPhaseOf(state, player.playerId)
  const blockaded = blockadedGreatPersonTypes(state, player)
  // The cards drawn for a choice are in the hand until one is kept: none of them is the player's yet
  const waiting = waitingCardIds(player)
  return player.items.flatMap((item): readonly PlayableCard[] => {
    const kind = KIND_OF[item.kind]
    if (kind === undefined || item.description === null || item.description === undefined) return []
    const name = itemName(item)
    const passiveText = kind === 'greatPerson' ? PASSIVE_GREAT_PERSONS.get(name) : undefined
    const timings = timingsOf(item.description)
    if (timings.length === 0 && passiveText === undefined) return []
    if (item.kind === 'greatperson' && CARDS_WITH_OWN_BUTTON.has(name)) return []
    const rule = cardPlayRuleOf(name)
    const moveRule = cardMoveRuleOf(name)
    const mapMove =
      moveRule === undefined
        ? null
        : moveRule.kind === 'one'
          ? now === 'MOVEMENT'
            ? moveRule
            : null
          : now === 'CM'
            ? moveRule
            : null
    // Migrants, Colonists and Immigrants are the policy switch in City Management and the move in Movement: one phase per play
    const policySwitch = kind === 'culture' && now === 'CM' ? policySwitchChoiceOf(state, player, name) : null
    const base = {
      itemId: item.id,
      name,
      kind,
      description: item.description,
      inEffect: false,
      timings: passiveText === undefined ? timings : (['ANY'] as const),
      targets: rule.targets,
      prompt: rule.prompt,
      resources: rule.resources,
      unitedNations: kind === 'culture' ? unitedNationsHolders(state, player.playerId).map((holder) => holder.playerId) : [],
      automatic:
        passiveText === undefined
          ? kind === 'greatPerson'
            ? (AUTOMATIC_EFFECTS.get(name) ?? null)
            : /^The Citizens are Revolting/.test(name)
              ? "changes another player's government to Anarchy"
              : policySwitch !== null
                ? `switches ${policySwitch.max === 1 ? 'one' : `up to ${policySwitch.max}`} of your social policies: flips ${policySwitch.max === 1 ? 'it' : 'each'} or swaps ${policySwitch.max === 1 ? 'it' : 'each'} for a card you do not use`
              : WE_LOVE_HAMMERS.has(name)
              ? `gives one of your cities ${WE_LOVE_HAMMERS.get(name) ?? 0} extra hammers this turn`
              : name === SUPPLY_DROP_NAME && now === 'SOT'
                ? `gains ${SUPPLY_DROP_TRADE} trade`
                : name === SUPPLY_DROP_NAME && now === 'CM'
                  ? supplyDropCityActionText(cityCountOf(state, player.playerId))
                  : mapMove === null
                    ? (AUTOMATIC_EFFECTS.get(name) ?? null)
                    : mapMove.kind === 'one'
                      ? `moves one of your figures up to ${mapMove.allowance} squares to an empty square`
                      : `moves all figures of another player in a square up to ${mapMove.allowance} squares to an empty square`
          : passiveText,
      mapMove,
      passive: passiveText !== undefined,
      discards: kind === 'culture' || discardsWhenUsed(item.description),
      coinSources:
        name === 'Mother Teresa'
          ? investableCoinsOf(state, player).map((source) => ({
              ...source,
              label: findCoinSource(source.key)?.label ?? source.key,
            }))
          : [],
      conversion:
        name === 'Albert Einstein'
          ? {
              trade: player.stats.trade,
              // Only as much culture as the trade track has room for: more would be refused
              culture: Math.max(0, Math.min(player.stats.culture, tradeCeilingOf(player.civilization?.name) - player.stats.trade)),
            }
          : null,
      harbors: name === 'Jacques Cousteau' ? harborChoicesOf(state, player) : null,
      cities: WE_LOVE_HAMMERS.has(name) ? ownCityChoicesOf(state, player) : null,
      gustavus: name === 'Gustavus Adolphus' ? gustavusChoiceOf(player) : null,
      freeUnits: FREE_UNIT_CARDS.has(name) ? freeUnitsChoiceOf(state, player, name) : null,
      tesla: name === TESLA_NAME ? teslaChoicesOf(state, player) : null,
      cultureHand:
        name === FRIDA
          ? cultureCardsOf(player).map((card) => ({ itemId: card.id, name: itemName(card) }))
          : null,
      coinTargets:
        kind === 'culture' && COIN_DISCARD_CARDS.has(name)
          ? coinTargetsOf(state, state.players.filter((candidate) => candidate.playerId !== player.playerId))
          : null,
      // Drought, Deforestation and Flooding list the squares for a disaster token; Barbarian Encampment those for its village token
      squares:
        kind === 'culture' && DISASTER_CARDS.has(name)
          ? disasterSquaresOf(state, name)
          : kind === 'culture' && name === ENCAMPMENT_CARD
            ? encampmentSquaresOf(state)
            : null,
      defection:
        kind === 'culture' && DEFECTION_CARDS.has(name)
          ? { range: DEFECTION_RULES.get(name)?.range ?? null, kills: DEFECTION_RULES.get(name)?.kills ?? 1, greatPerson: DEFECTION_RULES.get(name)?.greatPerson ?? false, squares: defectionSquaresOf(state, player, name) }
          : null,
      policySwitch,
      horde: kind === 'culture' && name === HORDE_CARD ? { range: HORDE_RANGE, squares: hordeSquaresOf(state, player) } : null,
      sabotage:
        kind === 'culture' && SABOTAGE_CARDS.has(name)
          ? { range: SABOTAGE_RULES.get(name)?.range ?? null, destroys: SABOTAGE_RULES.get(name)?.destroys ?? 1, squares: sabotageSquaresOf(state, player, name) }
          : null,
      substituteResources:
        name === 'Marie Curie'
          ? ['Iron', 'Wheat', 'Spy', 'Silk', 'Incense']
          : [],
    }
    if (waiting.has(item.id)) {
      return [
        {
          ...base,
          status: 'unavailable',
          reason: `${name} is one of the cards you are choosing between. Choose the card to keep first.`,
        },
      ]
    }
    // A card the blockade puts out of play is neither playable nor "in effect", faceup and kept or not
    if (item.kind === 'greatperson' && isGreatPersonBlockaded(state, player, item, blockaded)) {
      return [
        {
          ...base,
          status: 'unavailable',
          reason: greatPersonBlockadeReason(item, name),
        },
      ]
    }
    // A kept Great Person is used once: the faceup card stays and its effect stands. Shakespeare has no
    // button effect at all, his skip is a choice of the advance, so showing him faceup is using him.
    const usedAlready =
      kind === 'greatPerson' &&
      !base.discards &&
      !item.hidden &&
      // Leonidas works in each battle he is played in, which `battleCardBlock` keeps to one
      !BATTLE_CARDS.has(name) &&
      (name === 'William Shakespeare' ||
        state.assistedActions.some(
          (record) =>
            record.status === 'applied' &&
            record.playerId === player.playerId &&
            record.effect.kind === 'playCard' &&
            record.effect.item.id === item.id,
        ))
    if (usedAlready) {
      return [
        {
          ...base,
          inEffect: true,
          status: 'used',
          reason:
            name === 'William Shakespeare'
              ? 'William Shakespeare is faceup. Skip occupied spaces with the advance buttons on the culture track.'
              : `${name} has been used and stays faceup.`,
        },
      ]
    }
    const usedThisTurn = player.playerTurns
      .find((turn) => turn.turnNumber === turnStatus(state).currentTurn)
      ?.usedActions.includes('card:Mother Teresa')
    if (name === 'Mother Teresa' && usedThisTurn === true) {
      return [
        {
          ...base,
          status: 'used',
          reason: 'Mother Teresa can give only one coin each turn.',
        },
      ]
    }
    if (name === 'Mother Teresa' && base.coinSources.length === 0) {
      return [
        {
          ...base,
          status: 'unavailable',
          reason: 'You have no coin token to give. Put a coin on your sheet or a tech card first.',
        },
      ]
    }
    if (name === 'Thomas Edison' && !state.players.some((other) => other.playerId !== player.playerId && exchangeableTechs(other, player, EDISON_MAX_LEVEL).length > 0)) {
      return [
        {
          ...base,
          status: 'unavailable',
          reason: 'No other player has revealed a tech you have not revealed and have room for on your tech pyramid.',
        },
      ]
    }
    // Tesla is played on a tech just added in Research, so with none to move the card is not ready
    if (name === TESLA_NAME && now === 'RESEARCH') {
      const block = teslaBlock(state, player)
      if (block !== undefined) return [{ ...base, status: 'unavailable', reason: block }]
    }
    // Duty and Honor, Nationalism and Patriotism build units in a battle that has started: ready for a combatant of it, in any
    // phase of the turn
    if (FREE_UNIT_CARDS.has(name) && kind === 'culture') {
      const block = freeUnitsBlock(state, player)
      const empty = freeUnitsDecksBlock(state, player)
      return [
        block !== undefined
          ? { ...base, status: 'wrong-phase' as const, reason: block }
          : empty !== undefined
            ? { ...base, status: 'unavailable' as const, reason: empty }
            : { ...base, status: 'ready' as const, reason: 'Can be played in the battle you are fighting.' },
      ]
    }
    // A card played in a battle is ready for a combatant while one is on, in any phase of the turn
    if (BATTLE_CARDS.has(name) && base.timings.includes('BATTLE')) {
      // Gustavus works before the battle starts, on the units drawn for it, so no battle need be on
      const block = name === 'Gustavus Adolphus' ? gustavusBlock(state, player) : battleCardBlock(state, player, name)
      return [
        block === undefined
          ? {
              ...base,
              status: 'ready' as const,
              reason:
                name === 'Gustavus Adolphus'
                  ? 'Can be played on the units you have drawn for a battle.'
                  : state.battle === null
                    ? 'Can be played on the battle that has just ended.'
                    : 'Can be played in the battle you are fighting.',
            }
          : { ...base, status: 'wrong-phase' as const, reason: block },
      ]
    }
    const timed =
      kind === 'culture' && DEFECTION_CARDS.has(name)
        ? playableInAnyMovement(state, player.playerId)
        : playableIn(base.timings, now)
    // A card with nobody to hit or nowhere to go cannot be played: it would only discard itself
    if (timed.status === 'ready' && TECH_EXCHANGE_CARDS.has(name) && kind === 'culture' && !techExchangeHasPartner(state, player, name)) {
      return [
        {
          ...base,
          status: 'unavailable',
          reason: `The exchange gives a tech each way, and no other player can swap level ${TECH_EXCHANGE_CARDS.get(name) ?? 1} or lower techs with you: each needs a revealed tech the other has not revealed and has room for on their tech pyramid. Reveal techs first, or wait until someone has.`,
        },
      ]
    }
    // The policy switch needs a held policy to switch, and room to choose one again
    if (timed.status === 'ready' && base.policySwitch !== null) {
      const block = policySwitchBlock(state, player)
      if (block !== undefined) return [{ ...base, status: 'unavailable', reason: block }]
    }
    if (timed.status === 'ready' && base.coinTargets?.length === 0) {
      return [{ ...base, status: 'unavailable', reason: `No other player holds a coin token, so ${name} has nobody to make discard one.` }]
    }
    // Sabotage, Catastrophe and Disaster are played on a building in reach: with none there is nothing to play it on
    if (timed.status === 'ready' && base.sabotage != null && base.sabotage.squares.length === 0) {
      const range = base.sabotage.range
      return [
        {
          ...base,
          status: 'unavailable',
          reason:
            range === null
              ? `No building of another player is on the map, so ${name} has nothing to destroy.`
              : `No building of another player is within ${range} squares (no diagonals) of your figures or cities, so ${name} has nothing to destroy. Get a figure or city closer first.`,
        },
      ]
    }
    // Roaming Horde is played on an army or city near a village, with no battle on and no barbarians held
    if (timed.status === 'ready' && base.horde != null) {
      const block = hordeBlock(state, player)
      if (block !== undefined) return [{ ...base, status: 'unavailable', reason: block }]
      if (base.horde.squares.length === 0) return [{ ...base, status: 'unavailable', reason: hordeNoTargetText(state) }]
    }
    // Defection, Mass Defection and Wholesale Defection are played on figures in reach, so with none they cannot be played
    if (timed.status === 'ready' && base.defection != null && base.defection.squares.length === 0) {
      const range = base.defection.range
      return [
        {
          ...base,
          status: 'unavailable',
          reason:
            range === null
              ? `No figure of another player is on the map, so ${name} has nothing to strike.`
              : `No figure of another player is within ${range} squares (no diagonals) of your figures or cities, so ${name} has nothing to strike. Get a figure or city closer first.`,
        },
      ]
    }
    if (timed.status === 'ready' && base.squares?.length === 0) {
      return [{ ...base, status: 'unavailable', reason: `No square on the map can take the ${name} token now.` }]
    }
    return [{ ...base, ...timed }]
  })
}

const FRIDA = 'Frida Kahlo'
const GIANNINI_NAME = 'A. P. Giannini'

/** The culture cards of the hand that are the player's own: not the ones still being chosen between. */
function cultureCardsOf(player: Playerhand): readonly Item[] {
  const waiting = waitingCardIds(player)
  return player.items.filter(
    (item) =>
      (item.kind === 'cultureI' || item.kind === 'cultureII' || item.kind === 'cultureIII') && !waiting.has(item.id),
  )
}

const HARBOR = 'buildings/harbor'

/** Every empty square where Jacques Cousteau can put a Harbor, with the city it belongs to. */
function harborChoicesOf(state: GameState, player: Playerhand): readonly HarborChoice[] {
  if (player.color === null) return []
  const choices: HarborChoice[] = []
  for (const footprint of cityFootprintsOf(state, player.color.toLowerCase())) {
    for (const square of freeBuildingSquaresOf(state, player, footprint.piece.id, HARBOR)) {
      // A square in the outskirts of two cities is listed once, under the first
      if (choices.some((choice) => choice.column === square.column && choice.row === square.row)) continue
      choices.push({
        cityPieceId: footprint.piece.id,
        cityLabel: cityLabelOf(state.board, footprint.piece),
        column: square.column,
        row: square.row,
        label: square.label,
      })
    }
  }
  return choices
}

/**
 * Supply Drop's City Management half, said to the player before they confirm: one extra action for a city that is not the capital
 * (`extraActionCredits`). With no city besides the capital the card gives nothing, and the text says so.
 */
export const SUPPLY_DROP_CITY_ACTION =
  'gives one of your cities that is not your capital one extra action this turn: its second action is taken without the question'
function supplyDropCityActionText(cities: number): string {
  return cities >= 2
    ? SUPPLY_DROP_CITY_ACTION
    : 'gives an extra action only to a city that is not your capital, and you have no other city: the extra action would be lost'
}

/** Supply Drop's Start of Turn half: 7 trade. */
const SUPPLY_DROP_TRADE = 7

function ownCityChoicesOf(state: GameState, player: Playerhand): readonly { readonly cityPieceId: string; readonly cityLabel: string }[] {
  if (player.color === null) return []
  return cityFootprintsOf(state, player.color.toLowerCase()).map((footprint) => ({
    cityPieceId: footprint.piece.id,
    cityLabel: cityLabelOf(state.board, footprint.piece),
  }))
}

const joinNames = (names: readonly string[]): string =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`

type PlayCardEffect = Extract<AssistedEffect, { readonly kind: 'playCard' }>

interface Automated {
  readonly state: GameState
  readonly extra: Pick<
    PlayCardEffect,
    | 'gain'
    | 'drew'
    | 'starter'
    | 'grantId'
    | 'exchange'
    | 'wonderDiscount'
    | 'coin'
    | 'advance'
    | 'freeAdvances'
    | 'harbors'
    | 'hammers'
    | 'anarchy'
    | 'frida'
    | 'curieSubstitute'
    | 'usedAction'
    | 'galileo'
    | 'cardMove'
    | 'garcia'
    | 'kurosawa'
    | 'zhengHe'
    | 'battleCard'
    | 'gustavus'
    | 'freeUnits'
    | 'tesla'
    | 'coinDiscard'
    | 'disaster'
    | 'encampment'
    | 'defection'
    | 'sabotage'
    | 'horde'
    | 'policySwitch'
  >
  /** The end of the public line: what the game did for the card. */
  readonly said: string
  /** A line for the player's own log, naming cards the public line must not. */
  readonly privateSaid?: string
  /** More lines for the player's own log, one entry each (Zheng He's look). */
  readonly privateLines?: readonly string[]
}

/** The current turn's record, or a fresh one when the player has not written anything yet. */
function turnFor(state: GameState, player: Playerhand) {
  const turnNumber = turnStatus(state).currentTurn
  return player.playerTurns.find((turn) => turn.turnNumber === turnNumber) ?? createPlayerTurn(player.username, turnNumber)
}

interface CardMoveResult {
  readonly state: GameState
  readonly moves: readonly {
    readonly pieceId: string
    readonly from: { readonly x: number; readonly y: number }
    readonly to: { readonly x: number; readonly y: number }
    readonly movement: PieceMovement | null
    readonly historyId: string
  }[]
}

/** The colours (lowercase) of the owners of the pieces a card moved, read from the game before the move. */
function moveOwners(state: GameState, moves: readonly { readonly pieceId: string }[]): readonly string[] {
  const colours = moves.flatMap((move) => {
    const piece = state.board.pieces.find((candidate) => candidate.id === move.pieceId)
    const colour = piece === undefined ? undefined : pieceColorOf(piece)
    return colour === undefined ? [] : [colour]
  })
  return [...new Set(colours)]
}

/** What a card needs to find or check the way of a figure or a group on the map: the rules the move is held to. */
interface CardWay {
  readonly state: GameState
  readonly from: CardSquare
  readonly to: CardSquare
  readonly allowance: number
  readonly water: WaterAllowed
  readonly flight: boolean
  readonly forbidden: readonly CardSquare[]
  readonly crossing: CardCrossing
}

/**
 * The route a movement culture card takes: the player's own when `chosen` is given (every square checked, and it must end
 * on `to`), else the shortest legal one. A sentence for the player when there is none.
 */
function cardRouteOf(way: CardWay, chosen: readonly CardSquare[] | undefined): readonly CardSquare[] | string {
  const locks = communismLocksOf(way.state)
  const { state, from, to, allowance, water, flight, forbidden, crossing } = way
  if (chosen === undefined) {
    const planned = planCardRoute(state.board, from, allowance, water, flight, locks, forbidden, crossing, [], to)
    return planned.ok
      ? planned.route
      : `${squareLabel(to)} is not an empty square within ${allowance} of ${squareLabel(from)}.`
  }
  const checked = checkCardRoute(state.board, from, allowance, water, flight, locks, forbidden, crossing, chosen)
  if (!checked.ok) return checked.reason
  if (checked.destination.column !== to.column || checked.destination.row !== to.row) {
    return `The route ends on ${checked.destination.label}, not on ${squareLabel(to)}.`
  }
  return checked.route
}

/**
 * Moves a set of figures together for a culture card, keeping their offsets within the square. A card that moves
 * along a route (every movement card but Hannibal and Galileo) records it with each figure's move, as travel does.
 */
function moveFiguresForCard(
  state: GameState,
  playerId: string,
  cardName: string,
  figures: readonly BoardPiece[],
  from: { readonly column: number; readonly row: number },
  to: { readonly column: number; readonly row: number },
  at: string | undefined,
  route?: readonly CardSquare[],
): CardMoveResult | string {
  const sourceX = from.column * state.board.squareSize
  const sourceY = mapTop(state.board) + from.row * state.board.squareSize
  const destX = to.column * state.board.squareSize
  const destY = mapTop(state.board) + to.row * state.board.squareSize
  let current = state
  const moves: {
    pieceId: string
    from: { x: number; y: number }
    to: { x: number; y: number }
    movement: PieceMovement | null
    historyId: string
  }[] = []
  for (const figure of figures) {
    const x = destX + (figure.x - sourceX)
    const y = destY + (figure.y - sourceY)
    const next = moveFigureWithMovementUnchecked(current, {
      playerId,
      pieceId: figure.id,
      x,
      y,
      movementFrom: figure.movement ?? null,
      movementTo: figure.movement ?? null,
      ...(route === undefined ? {} : { route }),
      description:
        route === undefined
          ? `moved ${figure.label} from ${squareLabel(from)} to ${squareLabel(to)} with ${cardName}`
          : `${cardTravelSentence(figure.label, from, to, route)} with ${cardName}`,
      ...(at === undefined ? {} : { at }),
    })
    if (next === undefined) return 'The figures could not be moved.'
    const historyId = next.board.history.at(-1)?.id
    if (historyId === undefined) return 'The move could not be recorded.'
    current = next
    moves.push({
      pieceId: figure.id,
      from: { x: figure.x, y: figure.y },
      to: { x, y },
      movement: figure.movement ?? null,
      historyId,
    })
  }
  return { state: current, moves }
}

/** "moved Army B2 → C2 → C3 (2 squares)": the words of ordinary travel for a card's move along `route`. */
const cardTravelSentence = (label: string, from: CardSquare, to: CardSquare, route: readonly CardSquare[]): string =>
  travelSentence(label, squareLabel(from), { column: to.column, row: to.row, label: squareLabel(to), distance: route.length }, route)

const sameCell = (
  a: { readonly column: number; readonly row: number },
  b: { readonly column: number; readonly row: number },
): boolean => a.column === b.column && a.row === b.row

/** Whether the figure itself has done nothing since: another figure's move ending its own is not the figure's doing. */
const sameMovement = (first: PieceMovement | null, second: PieceMovement | null): boolean => {
  const a = ownMovement(first)
  const b = ownMovement(second)
  if (a === null || b === null) return a === b
  return a.turn === b.turn && a.used === b.used && a.locked === b.locked && a.reason === b.reason
}

const hasFlight = (player: Playerhand): boolean =>
  player.techsChosen.some((tech) => tech.name === 'Flight' && !tech.hidden)

/**
 * The effects of a Great Person card the game can carry out itself, because they need
 * no choice on the map: trade or culture gained, or a unit card drawn. Every other card
 * is only logged and discarded, and the player does the rest by hand. `Err` is a
 * sentence for the player, and then the card stays in the hand.
 */
/**
 * ", 17 (10) trade removed": what an undone card took off or gave back, with the new totals. The amount
 * is the real change of the counter, so what the player had already spent since is not claimed as removed.
 */
function gainUndoneText(before: PlayerStats | undefined, after: Playerhand): string {
  if (before === undefined) return ''
  const parts = (['trade', 'culture'] as const).flatMap((stat) => {
    const change = after.stats[stat] - before[stat]
    return change === 0 ? [] : [`${Math.abs(change)} (${after.stats[stat]}) ${stat} ${change < 0 ? 'removed' : 'returned'}`]
  })
  return parts.length === 0 ? '' : `, ${parts.join(' and ')}`
}

function automate(
  state: GameState,
  player: Playerhand,
  name: string,
  at: string | undefined,
  payload: PlayCardPayload | undefined,
  targets: readonly Playerhand[],
  requestId: string,
): Result<Automated | null, string> {
  const gained = (trade: number, culture: number, said: string): Result<Automated, string> =>
    ok({
      state: withPlayerHand(state, {
        ...player,
        stats: { ...player.stats, trade: player.stats.trade + trade, culture: player.stats.culture + culture },
      }),
      extra: { gain: { trade, culture } },
      said,
    })
  switch (name) {
    case 'We Love the Despot Day!':
    case 'We Love the Queen Day!':
    case 'We Love the President Day!': {
      const amount = WE_LOVE_HAMMERS.get(name) ?? 0
      const city = ownCityChoicesOf(state, player).find((choice) => choice.cityPieceId === payload?.hammerCityId)
      if (city === undefined) return err('Choose one of your cities to produce the extra hammers.')
      return ok({
        state,
        extra: { hammers: { cityPieceId: city.cityPieceId, cityLabel: city.cityLabel, amount } },
        said: `, so ${city.cityLabel} produces ${amount} extra hammers this turn`,
      })
    }
    case 'The Citizens are Revolting!':
    case 'The Citizens are Revolting II!': {
      const target = targets[0]
      if (target === undefined) return err('Choose another player.')
      if (target.government === 'Anarchy') return err(`${target.username} is already in Anarchy.`)
      // The government card is replaced: its abilities and the social policies stop from the next phase, what the player already did this turn stands
      const entered = enterAnarchy(state, target)
      return ok({
        state: entered.state,
        extra: { anarchy: entered.loss },
        said: `, so ${target.username}'s government changes from ${target.government} to Anarchy`,
      })
    }
    case 'Supply Drop': {
      const trade = Math.max(0, Math.min(tradeCeilingOf(player.civilization?.name), player.stats.trade + SUPPLY_DROP_TRADE) - player.stats.trade)
      return gained(trade, 0, `, gaining ${trade} (${player.stats.trade + trade}) trade`)
    }
    case 'Marco Polo': {
      const trade = Math.max(0, Math.min(tradeCeilingOf(player.civilization?.name), player.stats.trade + 27) - player.stats.trade)
      return gained(trade, 0, `, gaining ${trade} (${player.stats.trade + trade}) trade`)
    }
    case 'St. Francis of Assisi': {
      const armies = unbuiltArmies(state, player)
      return gained(0, armies * 3, `, gaining ${armies * 3} (${player.stats.culture + armies * 3}) culture for ${armies} unbuilt ${armies === 1 ? 'army' : 'armies'}`)
    }
    case 'Frank Lloyd Wright': {
      const buildings = buildingsInCitiesOf(state, player)
      const trade = Math.max(0, Math.min(tradeCeilingOf(player.civilization?.name), player.stats.trade + buildings) - player.stats.trade)
      return gained(
        trade,
        buildings,
        `, gaining ${trade} (${player.stats.trade + trade}) trade and ${buildings} (${player.stats.culture + buildings}) culture for ${buildings} ${buildings === 1 ? 'building' : 'buildings'}`,
      )
    }
    case 'Albert Einstein': {
      const convert = payload?.convert
      if (convert === undefined || (convert.from !== 'trade' && convert.from !== 'culture')) {
        return err('Choose whether to turn trade into culture or culture into trade, and how much.')
      }
      const held = convert.from === 'trade' ? player.stats.trade : player.stats.culture
      if (held < 1) return err(`You have no ${convert.from} to turn.`)
      if (!Number.isInteger(convert.amount) || convert.amount < 1 || convert.amount > held) {
        return err(`Choose a whole amount from 1 to ${held} of your ${convert.from}.`)
      }
      if (convert.from === 'culture') {
        const room = tradeCeilingOf(player.civilization?.name) - player.stats.trade
        if (convert.amount > room) {
          return err(`Your trade track has room for only ${Math.max(0, room)} more trade.`)
        }
        return gained(convert.amount, -convert.amount, `, turning ${convert.amount} (${player.stats.culture - convert.amount}) culture into ${convert.amount} (${player.stats.trade + convert.amount}) trade`)
      }
      return gained(-convert.amount, convert.amount, `, turning ${convert.amount} (${player.stats.trade - convert.amount}) trade into ${convert.amount} (${player.stats.culture + convert.amount}) culture`)
    }
    case 'Andrew Carnegie': {
      const marker = cultureMarkerOf(state, player)
      if (marker === undefined) return err('Your leader marker is not on the culture track.')
      // One grant a turn, so an undo of it can tell that none of the bank is anyone else's
      if (player.freeAdvancesTurn === turnStatus(state).currentTurn) {
        return err('Andrew Carnegie has already given free advances this turn.')
      }
      const room = CULTURE_VICTORY_STEP - marker.step
      const earned = Math.min(Math.floor(totalCoins(coinSourcesOf(state, player)) / 3), room - freeAdvancesLeft(state, player))
      if (earned < 1) {
        return err(
          room <= 0 || freeAdvancesLeft(state, player) >= room
            ? 'There are no culture spaces left to advance onto.'
            : 'You need at least 3 coins to advance with Andrew Carnegie.',
        )
      }
      return ok({
        state: withPlayerHand(state, {
          ...player,
          freeAdvances: freeAdvancesLeft(state, player) + earned,
          freeAdvancesTurn: turnStatus(state).currentTurn,
        }),
        extra: { freeAdvances: earned },
        said: `, earning ${earned} free culture ${earned === 1 ? 'advance' : 'advances'} to make one space at a time`,
      })
    }
    case 'Jerry Garcia': {
      // The capital's own action: every city is devoted for the culture the board gives it, and the other
      // cities may still act (the card's text). The scouts' squares are not sent, so the figure can be
      // corrected by hand on the counter.
      const cities = cityActionsOf(state, player)
      const capitalPiece = capitalOf(state, player)
      const capital = capitalPiece === undefined ? undefined : cities.find((city) => city.cityPieceId === capitalPiece.id)
      if (capital === undefined) return err('You have no capital on the map, so there is no city action for Jerry Garcia to take.')
      const devoted = cities.map((city) => ({
        cityPieceId: city.cityPieceId,
        cityLabel: city.label,
        culture: city.devoteToTheArts.culture,
      }))
      const culture = devoted.reduce((total, city) => total + city.culture, 0)
      const acted = cityActionsTakenThisTurn(state, player, capital.cityPieceId)
      // Garcia's devotion is the capital's action like any other, so the Monarchy rule that forbids the same action twice applies to it
      // in either order; confirming is not asked of a card, so only the refusal is taken from here
      const refusal = earlierCityActions(state, player, capital, true, 'Devote to the Arts').refusal
      if (refusal !== undefined) return err(refusal.reason)
      const gained = withPlayerHand(state, {
        ...player,
        stats: { ...player.stats, culture: player.stats.culture + culture },
      })
      const kurosawa = payKurosawa(gained, player, devoted.length)
      const list = devoted.map((city) => `${city.cityLabel} ${city.culture}`).join(', ')
      return ok({
        state: kurosawa.state,
        extra: {
          gain: { trade: 0, culture },
          garcia: { capitalPieceId: capital.cityPieceId, cities: devoted },
          ...(kurosawa.paid.length === 0 ? {} : { kurosawa: kurosawa.paid }),
        },
        said:
          `, devoting ${devoted.length} ${devoted.length === 1 ? 'city' : 'cities'} to the arts as the action of ${capital.label} ` +
          `and gaining ${culture} (${player.stats.culture + culture}) culture (${list})` +
          (acted.length === 0
            ? ''
            : (extraCityActionFor(state, player, capital.cityPieceId, 'Devote to the Arts')?.note ??
              ` (${capital.label} had already acted this turn: ${acted.join(', ')})`)) +
          kurosawa.said,
      })
    }
    case 'Jacques Cousteau': {
      const chosen = payload?.harbors ?? []
      if (chosen.length < 1 || chosen.length > 3) return err('Choose from 1 to 3 squares for the Harbors.')
      let working = state
      const built: { pieceId: string; historyId: string; cityPieceId: string; square: { column: number; row: number; label: string } }[] = []
      for (const [index, target] of chosen.entries()) {
        if (!Number.isInteger(target.column) || !Number.isInteger(target.row) || target.column < 0 || target.row < 0 || target.column > 999 || target.row > 999) {
          return err('Choose squares on the map.')
        }
        const where = squareLabel(target)
        if (chosen.findIndex((other) => other.column === target.column && other.row === target.row) !== index) {
          return err(`${where} is chosen twice.`)
        }
        const holder = playerOf(working, player.playerId) ?? player
        const legal = freeBuildingSquaresOf(working, holder, target.cityPieceId, HARBOR).find(
          (square) => square.column === target.column && square.row === target.row,
        )
        if (legal === undefined) {
          const why = buildSquareRefusal(working, holder, target.cityPieceId, { kind: 'building', assetId: HARBOR }, target)
          return err(`${why ?? `${where} cannot take a Harbor: it must be an empty water square in the outskirts of one of your cities.`}`)
        }
        const asset = findBoardAsset(HARBOR)
        if (asset === undefined) return err('The Harbor has no artwork to put on the board.')
        if ((remainingBoardAssetCount(asset, working.board.pieces, working.numOfPlayers) ?? Infinity) <= 0) {
          return err('There is no Harbor left in the supply.')
        }
        const centre = squareCentre(working.board, target)
        const placed = placeUnchecked(working, {
          playerId: player.playerId,
          assetId: HARBOR,
          x: centre.x - asset.width / 2,
          y: centre.y - asset.height / 2,
          ...(at === undefined ? {} : { at }),
        })
        const entry = placed?.board.history.at(-1)
        if (placed === undefined || entry === undefined || entry.change.kind !== 'place') {
          return err(`The Harbor could not be placed on ${where}.`)
        }
        const landed = mapCellOf(placed.board, entry.change.piece)
        if (landed === null || landed.column !== target.column || landed.row !== target.row) {
          return err(`The Harbor could not be placed on ${where}.`)
        }
        working = placed
        built.push({
          pieceId: entry.change.piece.id,
          historyId: entry.id,
          cityPieceId: target.cityPieceId,
          square: { column: target.column, row: target.row, label: where },
        })
      }
      return ok({
        state: working,
        extra: { harbors: built },
        said: `, building ${built.length === 1 ? 'a Harbor' : `${built.length} Harbors`} for free on ${joinNames(built.map((harbor) => harbor.square.label))}`,
      })
    }
    case 'Frida Kahlo': {
      const marker = cultureMarkerOf(state, player)
      if (marker === undefined) return err('Your leader marker is not on the culture track, so there is no culture deck to draw from.')
      // The start space belongs to no level; every other space, a Great Person space and the last one included, is in
      // the area of a level, as for Patronage
      if (marker.step < 1) return err('Your leader marker is still at the start of the culture track, so there is no culture deck to draw from.')
      const level = levelOfMarker(marker.step)
      const sheetName = levelSheet(level)
      const deck = `the ${SHEET_LABEL[sheetName]} deck`

      if (livePendingRewards(player).length > 0) {
        return err('Choose the card to keep from your last draw first.')
      }
      const wanted = payload?.discard ?? []
      if (!Array.isArray(wanted) || new Set(wanted).size !== wanted.length) {
        return err('Choose each culture card to discard once.')
      }
      const own = cultureCardsOf(player)
      const thrown = wanted.map((id) => own.find((card) => card.id === id))
      if (thrown.some((card) => card === undefined)) return err('Choose only culture cards from your own hand to discard.')
      const discarding = thrown.filter((card): card is Item => card !== undefined)

      const holderBefore: Playerhand = { ...player, items: player.items.filter((card) => !wanted.includes(card.id)) }
      const discarded: GameState = reconcileGreatPersonBlockades({
        ...withPlayerHand(state, holderBefore),
        discardedItems: [...state.discardedItems, ...discarding.map((card) => ({ ...card, hidden: true }))],
      })
      const holder: Playerhand = playerOf(discarded, player.playerId) ?? holderBefore
      const room = Math.max(0, cultureHandSizeOf(discarded, holder) - cultureCardsHeld(holder))
      // A discard is open information: the public line names each card in full with its item number
      const fullName = (card: Item): string => `${itemName(card)} item number #${card.itemNumber}`
      const thrownText = discarding.length === 0 ? '' : `discarding ${discarding.map(fullName).join(', ')}`
      const effectOf = (drawn: readonly string[]) => ({ frida: { discarded: discarding, drawn, sheetName } })
      if (room === 0) {
        return ok({
          state: discarded,
          extra: effectOf([]),
          said:
            discarding.length === 0
              ? ', but the culture hand was already full, so nothing was drawn'
              : `, ${thrownText}; the culture hand was already full, so nothing was drawn`,
          ...(discarding.length === 0 ? {} : { privateSaid: `${player.username} discarded ${discarding.map(fullName).join(', ')} with ${FRIDA}` }),
        })
      }
      // Every card of the hand is a draw of its own, which with Mysticism takes an extra card to choose from
      const count = rewardDrawCount(discarded, holder, 'event')
      let working = discarded
      const groups: Item[][] = []
      for (let draw = 0; draw < room; draw += 1) {
        const taken = drawCandidates(working, sheetName, count)
        if (!taken.ok) {
          if (groups.length === 0) return err(`No ${SHEET_LABEL[sheetName]} cards are left in the deck or the discard pile.`)
          break
        }
        working = taken.value.state
        const items = taken.value.items.map((card): Item => ({ ...card, ownerId: player.playerId, hidden: true }))
        if (items.length > 0) groups.push(items)
      }
      const cards = groups.flat()
      // A draw with one card has no choice: that card is kept
      const keptAtOnce = groups.flatMap((items) => (items.length === 1 ? items.map((card) => card.id) : []))
      // The second choice is `<request id>:2`, so the record of the card still finds both
      const rewards = groups.flatMap((items, draw): readonly PendingReward[] =>
        items.length < 2
          ? []
          : [
              {
                id: draw === 0 ? requestId : `${requestId}:${draw + 1}`,
                kind: 'event',
                level,
                step: marker.step,
                candidateIds: items.map((card) => card.id),
                keep: 1,
              },
            ],
      )
      const drawer = playerOf(working, player.playerId) ?? holder
      const drawnText =
        // The drawn cards are hidden, so the public line carries only their item numbers
        `drawing ${cards.length} from ${deck} (item number${cards.length === 1 ? '' : 's'} ${cards.map((card) => `#${card.itemNumber}`).join(', ')})` +
        (rewards.length === 0 ? '' : ', keeping one of each pair') +
        (groups.length < room ? ' (no more cards were left)' : '')
      return ok({
        state: withPlayerHand(working, {
          ...drawer,
          items: [...drawer.items, ...cards],
          pendingRewards: [...livePendingRewards(drawer), ...rewards],
        }),
        extra: { frida: { discarded: discarding, drawn: cards.map((card) => card.id), kept: keptAtOnce, sheetName } },
        said: `, ${thrownText === '' ? '' : `${thrownText} and `}${drawnText}`,
        privateSaid:
          `${player.username} ` +
          (discarding.length === 0 ? '' : `discarded ${discarding.map(fullName).join(', ')} and `) +
          `drew ${cards.map((card) => `${itemName(card)} item number #${card.itemNumber}`).join(', ')} (${SHEET_LABEL[sheetName]}) with ${FRIDA}` +
          (rewards.length === 0 ? '' : ', keeps one of each pair'),
      })
    }
    case TESLA_NAME: {
      const placed = applyTesla(state, player, payload?.tech)
      if (!placed.ok) return err(placed.error)
      return ok({
        state: placed.value.state,
        extra: { tesla: placed.value.effect },
        // The tech may still be hidden, so the public line says only that one moved, and the player's own log names it
        said: ', placing a tech one level lower in their pyramid',
        privateSaid: `${TESLA_NAME} placed ${placed.value.tech.name}, a level ${placed.value.tech.level} tech, in the level ${placed.value.effect.to} row of your pyramid.`,
      })
    }
    case 'Gustavus Adolphus': {
      const applied = applyGustavus(state, player, payload?.units)
      if (!applied.ok) return err(applied.error)
      return ok({
        state: applied.value.state,
        extra: { gustavus: applied.value.effect },
        said: applied.value.said,
        privateLines: applied.value.privateLines,
      })
    }
    case 'Leonidas':
    case 'Joan of Arc':
    case 'Georgy Zhukov':
    case 'Florence Nightingale': {
      const applied = applyBattleCard(state, player, name, requestId)
      if (applied === undefined) return err(`${name} is played in a battle you are fighting.`)
      return ok({ state: applied.state, extra: { battleCard: applied.effect }, said: applied.said })
    }
    case 'Zheng He': {
      const look = lookUnderTokens(state, state.players.filter((candidate) => candidate.playerId !== player.playerId))
      return ok({
        state: look.state,
        extra: { zhengHe: { bound: look.bound } },
        said: ", looking under the hut and village tokens on the map and in the other players' hands",
        privateLines: look.lines,
      })
    }
    case 'Orville Wright': {
      const sheetName = unitSheetOf('aircraft')
      const drawn = drawCandidates(state, sheetName, 1)
      const first = drawn.ok ? drawn.value.items[0] : undefined
      if (!drawn.ok || first === undefined) return err('No aircraft unit cards are left in the deck or the discard pile.')
      const card = { ...first, ownerId: player.playerId, hidden: true }
      const holder = playerOf(drawn.value.state, player.playerId) ?? player
      return ok({
        state: withPlayerHand(drawn.value.state, { ...holder, items: [...holder.items, card] }),
        extra: { drew: { itemId: card.id, sheetName } },
        said: `, building an aircraft unit for free (${itemNumberText(state.logSecret, player, card)})`,
        privateSaid: `${player.username} drew ${numberedItemName(state.logSecret, player, card)} (${SHEET_LABEL[sheetName]}) with Orville Wright`,
      })
    }
    case 'Khalid ibn al-Walid': {
      const current = startPlayerOf(state)
      if (current === undefined || current.playerId === player.playerId) {
        return ok({ state, extra: {}, said: `, but ${player.username} was already the start player` })
      }
      const moved = placeStartMarker(state, player, player.playerId, at)
      const entry = moved.board.history.at(-1)
      if (moved === state || entry === undefined) return err('The start player marker could not be moved to your area.')
      return ok({
        state: { ...moved, startPlayerId: player.playerId },
        extra: { starter: { from: current.playerId, historyId: entry.id } },
        said: `, becoming the start player (next turn passes clockwise from ${player.username})`,
      })
    }
    case 'Michelangelo': {
      if (player.wonderDiscount > 0) return err('Michelangelo\'s discount is already armed for your next wonder.')
      return ok({
        state: withPlayerHand(state, { ...player, wonderDiscount: 5 }),
        extra: { wonderDiscount: 5 },
        said: ', taking 5 production off their next wonder',
      })
    }
    case 'Thomas Edison': {
      const target = targets[0]
      // The list is taken when the card is played, so a tech learned earlier in the phase has already made room (human 2026-12-14)
      const allowedTechNames = target === undefined || target.playerId === player.playerId ? [] : exchangeableTechs(target, player, EDISON_MAX_LEVEL)
      if (allowedTechNames.length === 0) {
        return err(`${target?.username ?? 'That player'} has no revealed tech you have not revealed and have room for on your tech pyramid.`)
      }
      const grant: TechGrant = {
        id: requestId,
        source: 'Thomas Edison',
        level: null,
        turnNumber: turnStatus(state).currentTurn,
        allowedTechNames,
      }
      return ok({
        state: withPlayerHand(state, { ...player, techGrants: [...player.techGrants, grant] }),
        extra: { grantId: grant.id },
        said: `, and may research one tech another player knows (${allowedTechNames.join(', ')}) for free`,
      })
    }
    case 'Exchange of Ideas':
    case 'Knowledge Shared':
    case 'Think Tank': {
      const exchanged = applyTechExchange(state, player, name, targets[0], requestId)
      if (!exchanged.ok) return err(exchanged.error)
      if (exchanged.value === null) return ok(null)
      return ok({
        state: exchanged.value.state,
        extra: { ...(exchanged.value.grantId === null ? {} : { grantId: exchanged.value.grantId }), ...(exchanged.value.exchange === null ? {} : { exchange: exchanged.value.exchange }) },
        said: exchanged.value.said,
      })
    }
    case 'Mother Teresa': {
      const target = targets[0]
      const source = payload?.coinSource
      if (target === undefined || source === undefined) return err('Choose the player and the coin token to give.')
      const known = findCoinSource(source)
      const coins = coinSourcesOf(state, player)
      const held = known === undefined ? 0 : coins[source as keyof typeof coins]
      if (known === undefined || typeof held !== 'number' || held < 1) {
        return err(`You have no ${known?.label ?? source} coin to give.`)
      }
      const usedKey = 'card:Mother Teresa'
      const turn = turnFor(state, player)
      if (turn.usedActions.includes(usedKey)) return err('Mother Teresa can give only one coin each turn.')

      const payer = withPlayerHand(state, {
        ...player,
        stats: { ...player.stats, coinSources: withCoinSource(player.stats.coinSources, source as never, held - 1) },
      })
      const recipient = playerOf(payer, target.playerId) ?? target
      const paid = withPlayer(payer, {
        ...recipient,
        stats: {
          ...recipient.stats,
          coinSources: withCoinSource(
            recipient.stats.coinSources,
            'sheet',
            recipient.stats.coinSources.sheet + 1,
          ),
        },
      })
      const advanced = performAdvance(
        paid,
        playerOf(paid, player.playerId) ?? player,
        { requestId, at },
        { free: true, tagLog: false },
      )
      if (!advanced.ok) return err('The free culture advance could not be made.')
      const holder = playerOf(advanced.value.state, player.playerId) ?? player
      const marked = useTurnAction(advanced.value.state, holder, turn, usedKey, holder.stats)
      return ok({
        state: marked,
        extra: {
          coin: { source: known.key, targetId: target.playerId },
          advance: advanced.value.effect,
        },
        said: `, gave their ${known.label} coin (${totalCoins(coinSourcesOf(paid, playerOf(paid, player.playerId) ?? player))}) to ${target.username} (${totalCoins(coinSourcesOf(paid, playerOf(paid, target.playerId) ?? target))}) and advanced one space for free`,
      })
    }
    case 'Captain James Cook': {
      const key = 'card:Captain James Cook'
      const turn = turnFor(state, player)
      if (turn.usedActions.includes(key)) {
        return err('Captain James Cook can double travel speed only once each turn.')
      }
      return ok({
        state: useTurnAction(state, player, turn, key, player.stats),
        extra: { usedAction: { key, turnNumber: turn.turnNumber } },
        said: ', doubling their travel speed until the end of the turn',
      })
    }
    case GALILEO_NAME: {
      const from = payload?.from
      const to = payload?.to
      if (from === undefined || to === undefined) {
        return err('Choose a source square with your figures and an empty outer-edge destination.')
      }
      const figures = galileoFiguresAt(state.board, player, from)
      if (figures.length === 0) {
        return err(`No figure of yours stands on ${squareLabel(from)}.`)
      }
      if (figures.some((figure) => !canCityMoveFigure(figure, turnStatus(state).currentTurn))) {
        return err(`A figure on ${squareLabel(from)} cannot move again this turn: Galileo or Steam Power moved it, or it just came from Friendly Barbarians.`)
      }
      if (communismLocksOf(state).some((cell) => sameCell(cell, from))) {
        return err(`${squareLabel(from)} is locked by Communism; no figure may leave it this turn.`)
      }
      const sameSquare = from.column === to.column && from.row === to.row
      if (sameSquare) {
        if (!isOuterEdgeCell(state.board, from)) {
          return err('Galileo can only lock figures in place when they stand on the outer edge.')
        }
      } else {
        if (!isOuterEdgeCell(state.board, to)) {
          return err('The destination must be a square on the outer edge of the map.')
        }
        if (!galileoDestinationAllowed(state.board, to)) {
          return err(`${squareLabel(to)} is not an empty outer-edge square.`)
        }
        if (brandenburgForbiddenFor(state, player.playerId).some((cell) => sameCell(cell, to))) {
          return err(`${squareLabel(to)} is in the outskirts of a Brandenburg Gate; your figures may not end there.`)
        }
      }

      const turnNumber = turnStatus(state).currentTurn
      const sourceX = from.column * state.board.squareSize
      const sourceY = mapTop(state.board) + from.row * state.board.squareSize
      const destX = to.column * state.board.squareSize
      const destY = mapTop(state.board) + to.row * state.board.squareSize
      const moves: {
        pieceId: string
        from: { x: number; y: number }
        to: { x: number; y: number }
        movementFrom: PieceMovement | null
        historyId: string
      }[] = []
      let current = state
      for (const figure of figures) {
        const before = figure.movement?.turn === turnNumber ? figure.movement : null
        const movementTo: PieceMovement = {
          turn: turnNumber,
          used: before?.used ?? 0,
          locked: true,
          reason: 'galileo',
        }
        const x = destX + (figure.x - sourceX)
        const y = destY + (figure.y - sourceY)
        const next = moveFigureWithMovementUnchecked(current, {
          playerId: player.playerId,
          pieceId: figure.id,
          x,
          y,
          movementFrom: figure.movement ?? null,
          movementTo,
          description: sameSquare
            ? `locked ${figure.label} on ${squareLabel(from)} with ${GALILEO_NAME}`
            : `moved ${figure.label} from ${squareLabel(from)} to ${squareLabel(to)} with ${GALILEO_NAME}`,
          ...(at === undefined ? {} : { at }),
        })
        if (next === undefined) return err('The figures could not be moved.')
        const historyId = next.board.history.at(-1)?.id
        if (historyId === undefined) return err('The move could not be recorded.')
        current = next
        moves.push({
          pieceId: figure.id,
          from: { x: figure.x, y: figure.y },
          to: { x, y },
          movementFrom: figure.movement ?? null,
          historyId,
        })
      }
      return ok({
        state: current,
        extra: { galileo: { from, to, moves } },
        said: sameSquare
          ? `, locked ${figures.length} ${figures.length === 1 ? 'figure' : 'figures'} on ${squareLabel(from)}`
          : `, moved ${figures.length} ${figures.length === 1 ? 'figure' : 'figures'} from ` +
            `${squareLabel(from)} to ${squareLabel(to)}`,
      })
    }
    case 'Hannibal': {
      const from = payload?.from
      const to = payload?.to
      if (from === undefined || to === undefined) {
        return err('Choose a source square with your figures and another square with your figures.')
      }
      if (sameCell(from, to)) return err('Hannibal moves figures to another square.')
      const sourceFigures = cardMoveFigureChoices(state.board, player, from, turnStatus(state).currentTurn, 'hannibal')
      if (sourceFigures.length === 0) return err(`No movable figure of yours stands on ${squareLabel(from)}.`)
      if (communismLocksOf(state).some((cell) => sameCell(cell, from))) {
        return err(`${squareLabel(from)} is locked by Communism; no figure may leave it this turn.`)
      }
      const atDestination = figuresAt(state.board, player, to)
      if (atDestination.length === 0) {
        return err(`${squareLabel(to)} must already contain one of your figures.`)
      }
      if (brandenburgForbiddenFor(state, player.playerId).some((cell) => sameCell(cell, to))) {
        return err(`${squareLabel(to)} is in the outskirts of a Brandenburg Gate; your figures may not end there.`)
      }
      const selected =
        payload?.figureIds === undefined
          ? sourceFigures
          : sourceFigures.filter((figure) => payload.figureIds?.includes(figure.id) === true)
      if (selected.length === 0) return err('Choose at least one figure to move.')
      if (
        payload?.figureIds !== undefined &&
        (new Set(payload.figureIds).size !== payload.figureIds.length || selected.length !== payload.figureIds.length)
      ) {
        return err('Choose each figure in the source square only once.')
      }
      const room = stackingLimitOf(state, player) - atDestination.length
      if (selected.length > room) {
        return err(
          `${squareLabel(to)} has room for ${Math.max(0, room)} more of your figures, not ${selected.length}.`,
        )
      }
      const moved = moveFiguresForCard(state, player.playerId, name, selected, from, to, at)
      if (typeof moved === 'string') return err(moved)
      return ok({
        state: moved.state,
        extra: { cardMove: { card: name, kind: 'hannibal', owners: moveOwners(state, moved.moves), from, to, moves: moved.moves } },
        said: `, moved ${selected.length} ${selected.length === 1 ? 'figure' : 'figures'} from ${squareLabel(from)} to ${squareLabel(to)}`,
      })
    }
    case 'Migrants':
    case 'Colonists':
    case 'Immigrants': {
      // In City Management the card switches social policies; in Movement it moves a figure
      if (currentPhaseOf(state, player.playerId) === 'CM') {
        const switched = applyPolicySwitch(state, player, name, payload?.policySwitches)
        if (!switched.ok) return err(switched.error)
        return ok({ state: switched.value.state, extra: { policySwitch: switched.value.effect }, said: switched.value.said })
      }
      const rule = cardMoveRuleOf(name)
      const from = payload?.from
      const to = payload?.to
      if (rule === undefined || from === undefined || to === undefined) {
        return err('Choose one of your figures and an empty destination square.')
      }
      const turnNumber = turnStatus(state).currentTurn
      if (communismLocksOf(state).some((cell) => sameCell(cell, from))) {
        return err(`${squareLabel(from)} is locked by Communism; no figure may leave it this turn.`)
      }
      const choices = cardMoveFigureChoices(state.board, player, from, turnNumber, 'one')
      const figureId = payload?.figureId
      const figure =
        figureId === undefined
          ? choices.length === 1
            ? choices[0]
            : undefined
          : choices.find((candidate) => candidate.id === figureId)
      if (figure === undefined) return err('Choose one of your figures in the source square.')
      const route = cardRouteOf(
        {
          state,
          from,
          to,
          allowance: rule.allowance,
          water: cardWaterRulesOf(player),
          flight: hasFlight(player),
          forbidden: brandenburgForbiddenFor(state, player.playerId),
          crossing: { owner: player, stackingLimit: stackingLimitOf(state, player) },
        },
        payload?.route,
      )
      if (typeof route === 'string') return err(route)
      const moved = moveFiguresForCard(state, player.playerId, name, [figure], from, to, at, route)
      if (typeof moved === 'string') return err(moved)
      return ok({
        state: moved.state,
        extra: { cardMove: { card: name, kind: 'one', owners: moveOwners(state, moved.moves), from, to, moves: moved.moves } },
        said: `, ${cardTravelSentence(figure.label, from, to, route)}`,
      })
    }
    case 'Disoriented':
    case 'Lost':
    case 'Out of Position': {
      const rule = cardMoveRuleOf(name)
      const from = payload?.from
      const to = payload?.to
      if (rule === undefined || from === undefined || to === undefined) {
        return err('Choose a square with another player\'s figures and an empty destination.')
      }
      if (communismLocksOf(state).some((cell) => sameCell(cell, from))) {
        return err(`${squareLabel(from)} is locked by Communism; no figure may leave it this turn.`)
      }
      const holders = state.players
        .filter((candidate) => candidate.playerId !== player.playerId)
        .filter((candidate) => figuresAt(state.board, candidate, from).length > 0)
      const target = holders.length === 1 ? holders[0] : undefined
      if (target === undefined) {
        return err(`Choose a square holding figures of exactly one other player.`)
      }
      // The figures of another player are moved against them: the owner of the United Nations must have agreed
      const unAgreed = unitedNationsHolders(state, player.playerId).some((holder) => holder.playerId === target.playerId)
      if (unAgreed && !(payload?.consents ?? []).includes(target.playerId)) {
        return err(`${target.username} owns the United Nations: culture events cannot target them against their will. Ask, and confirm that they agree to play it.`)
      }
      const turnNumber = turnStatus(state).currentTurn
      if (!cardMoveSources(state.board, target, turnNumber, 'group').some((cell) => sameCell(cell, from))) {
        return err(`No movable figures of ${target.username} stand on ${squareLabel(from)}.`)
      }
      const figures = figuresAt(state.board, target, from)
      const route = cardRouteOf(
        {
          state,
          from,
          to,
          allowance: rule.allowance,
          water: { cross: false, end: false },
          flight: hasFlight(target),
          forbidden: brandenburgForbiddenFor(state, target.playerId),
          crossing: { owner: target, stackingLimit: stackingLimitOf(state, target), moving: figures.length },
        },
        payload?.route,
      )
      if (typeof route === 'string') return err(route)
      // The figures walk together: every one of them is recorded on the same route
      const moved = moveFiguresForCard(state, player.playerId, name, figures, from, to, at, route)
      if (typeof moved === 'string') return err(moved)
      return ok({
        // One group in the board history, so the replay shows the figures walking together, however many there are
        state: tagBoardGroup(moved.state, state.board.history.length),
        extra: { cardMove: { card: name, kind: 'group', owners: moveOwners(state, moved.moves), from, to, moves: moved.moves } },
        said:
          `, ${cardTravelSentence(`${figures.length} ${figures.length === 1 ? 'figure' : 'figures'} of ${target.username}`, from, to, route)}` +
          (unAgreed ? `, with the agreement of ${target.username} (United Nations)` : ''),
      })
    }
    case 'Counterfeiters':
    case 'Depression':
    case 'Bank Scandal': {
      const applied = applyCoinDiscard(
        state,
        name,
        targets.map((target) => playerOf(state, target.playerId) ?? target),
        payload?.coinPicks,
        { playerId: player.playerId, ...(at === undefined ? {} : { at }) },
      )
      if (!applied.ok) return err(applied.error)
      return ok({ state: applied.value.state, extra: { coinDiscard: applied.value.discarded }, said: applied.value.said })
    }
    case 'Drought':
    case 'Deforestation':
    case 'Flooding': {
      const placed = applyDisaster(state, player.playerId, name, payload?.disasterSquare, at)
      if (!placed.ok) return err(placed.error)
      return ok({ state: placed.value.state, extra: { disaster: placed.value.effect }, said: placed.value.said })
    }
    case ENCAMPMENT_CARD: {
      const placed = applyEncampment(state, player.playerId, payload?.disasterSquare, at)
      if (!placed.ok) return err(placed.error)
      return ok({ state: placed.value.state, extra: { encampment: placed.value.effect }, said: placed.value.said })
    }
    case 'Defection':
    case 'Mass Defection':
    case 'Wholesale Defection': {
      const struck = applyDefection(state, player, name, payload?.defection, targets, at)
      if (!struck.ok) return err(struck.error)
      // Without a chosen move the card is only logged, as before
      return struck.value === null ? ok(null) : ok({ state: struck.value.state, extra: { defection: struck.value.effect }, said: struck.value.said })
    }
    case 'Duty and Honor':
    case 'Nationalism':
    case 'Patriotism': {
      const built = applyFreeUnits(state, player, name, payload?.units)
      if (!built.ok) return err(built.error)
      return ok({
        state: built.value.state,
        extra: { freeUnits: built.value.effect },
        said: built.value.said,
        privateLines: built.value.privateLines,
      })
    }
    case HORDE_CARD: {
      const attacked = applyHorde(state, player, payload?.horde, targets)
      if (!attacked.ok) return err(attacked.error)
      return ok({ state: attacked.value.state, extra: { horde: attacked.value.effect }, said: attacked.value.said })
    }
    case 'Sabotage':
    case 'Catastrophe':
    case 'Disaster': {
      const destroyed = applySabotage(state, player, name, payload?.sabotage, targets, at)
      if (!destroyed.ok) return err(destroyed.error)
      // Without a chosen building the card is only logged, as before
      return destroyed.value === null ? ok(null) : ok({ state: destroyed.value.state, extra: { sabotage: destroyed.value.effect }, said: destroyed.value.said })
    }
    case 'Marie Curie': {
      const substitute = payload?.substitute
      if (substitute === undefined) return err('Choose the resource to spend instead of Uranium.')
      if (player.curieSubstitute !== null) return err('Marie Curie is already armed for the next Uranium spend.')
      return ok({
        state: withPlayerHand(state, { ...player, curieSubstitute: substitute }),
        extra: { curieSubstitute: substitute },
        said: ', so their next Uranium spend may use the resource they chose instead',
      })
    }
    default:
      return ok(null)
  }
}

/** Plays the chosen card on the game as given. */
function playTheCard(state: GameState, player: Playerhand, context: ApplyContext): ReturnType<AssistedActionDefinition['apply']> {
  const payload = context.payload
  if (payload === undefined || !('itemId' in payload) || !('targets' in payload) || !Array.isArray(payload.targets)) {
    return err(rejected('playCard', blocked('unavailable', 'Choose the card to play.')))
  }
  const card = playableCardsOf(state, player).find((candidate) => candidate.itemId === payload.itemId)
  if (card === undefined) {
    return err(rejected('playCard', blocked('unavailable', 'That card is not in your hand, or cannot be played.')))
  }
  if (card.status !== 'ready') return err(rejected('playCard', blocked(card.status, card.reason)))

  // Who the card names: every other player for a card that hits all, else the choice
  const others = state.players.filter((candidate) => candidate.playerId !== player.playerId)
  const named =
    card.targets.kind === 'allOthers'
      ? others
      : card.targets.kind === 'none'
        ? []
        : payload.targets.map((id) => others.find((candidate) => candidate.playerId === id))
  if (named.some((target) => target === undefined) || new Set(payload.targets).size !== payload.targets.length) {
    return err(rejected('playCard', blocked('unavailable', 'Choose other players of this game, each once.')))
  }
  // Roaming Horde names nobody in the payload: the owner of the army or city picked on the map is its target, so Bread and
  // Circuses and the United Nations treat the card as aimed at them
  const hordeOwner = card.name === HORDE_CARD && payload.horde !== undefined ? others.find((candidate) => candidate.playerId === payload.horde?.ownerId) : undefined
  const targets = hordeOwner !== undefined ? [hordeOwner] : named.filter((target): target is Playerhand => target !== undefined)
  if (card.targets.kind === 'none' && payload.targets.length > 0) {
    return err(rejected('playCard', blocked('unavailable', `${card.name} names no player.`)))
  }
  if (card.targets.kind === 'players' && (targets.length < card.targets.min || targets.length > card.targets.max)) {
    const { min, max } = card.targets
    const wanted = min === max ? `${min}` : `${min} to ${max}`
    return err(rejected('playCard', blocked('unavailable', `${card.name} names ${wanted} other player${max === 1 ? '' : 's'}.`)))
  }

  // Mass Media: a culture event cannot be canceled, so a cancel aimed at its owner is refused
  if (CULTURE_EVENT_CANCELS.has(card.name)) {
    const shield = targets.map(massMediaShield).find((reason) => reason !== undefined)
    if (shield !== undefined) return err(rejected('playCard', blocked('unavailable', shield)))
  }

  if (/^The Citizens are Revolting/.test(card.name)) {
    const shielded = targets.find((target) => isImmuneToAnarchy(state, target))
    if (shielded !== undefined) {
      return err(rejected('playCard', blocked('unavailable', `${shielded.username} never needs Anarchy, so ${card.name} cannot target them.`)))
    }
  }

  // The United Nations: a culture event cannot name its owner against their will, so the player confirms they agreed
  const consents = payload.consents ?? []
  const agreed = card.kind === 'culture'
    ? targets.filter((target) => unitedNationsHolders(state, player.playerId).some((holder) => holder.playerId === target.playerId))
    : []
  const unasked = agreed.filter((holder) => !consents.includes(holder.playerId))
  if (unasked.length > 0) {
    const who = unasked.map((holder) => holder.username).join(', ')
    return err(rejected('playCard', blocked('unavailable',
      `${who} ${unasked.length === 1 ? 'owns' : 'own'} the United Nations: culture events cannot target ${unasked.length === 1 ? 'them' : 'those players'} against their will. Ask, and confirm that they agree to play it.`)))
  }

  if (card.name === 'Mother Teresa' && !card.coinSources.some((source) => source.key === payload.coinSource)) {
    return err(rejected('playCard', blocked('unavailable', 'Choose one of your coin tokens to give.')))
  }
  if (
    card.name === 'Marie Curie' &&
    (payload.substitute === undefined || !card.substituteResources.includes(payload.substitute))
  ) {
    return err(rejected('playCard', blocked('unavailable', `Choose a resource to spend instead of Uranium: ${card.substituteResources.join(', ')}.`)))
  }

  // These cards are played on the map: a play with no building or figure chosen would only log the card and take nothing off
  if (SABOTAGE_CARDS.has(card.name) && payload.sabotage === undefined) {
    return err(rejected('playCard', blocked('unavailable', `Choose the building on the map that ${card.name} destroys.`)))
  }
  if (card.name === HORDE_CARD && payload.horde === undefined) {
    return err(rejected('playCard', blocked('unavailable', 'Choose the army or city on the map that Roaming Horde attacks.')))
  }
  if (payload.horde !== undefined && card.name !== HORDE_CARD) {
    return err(rejected('playCard', blocked('unavailable', `${card.name} does not attack a target on the map.`)))
  }
  if (DEFECTION_CARDS.has(card.name) && payload.defection === undefined) {
    return err(rejected('playCard', blocked('unavailable', `Choose the figure on the map that ${card.name} strikes.`)))
  }

  // The switch is made in City Management with the policies chosen; a list sent to any other play would be ignored in silence
  if (payload.policySwitches !== undefined && card.policySwitch == null) {
    return err(rejected('playCard', blocked('unavailable', POLICY_SWITCH_CARDS.has(card.name) ? `${card.name} switches social policies only in City Management.` : `${card.name} does not switch social policies.`)))
  }
  if (card.policySwitch != null && payload.policySwitches === undefined) {
    return err(rejected('playCard', blocked('unavailable', 'Choose the social policies to switch and what each becomes.')))
  }

  // The resource a card is played as
  const resource = payload.resource ?? null
  if (card.resources.length > 0) {
    if (resource === null || !card.resources.includes(resource)) {
      return err(rejected('playCard', blocked('unavailable', `Choose a resource: ${card.resources.join(', ')}.`)))
    }
  } else if (resource !== null) {
    return err(rejected('playCard', blocked('unavailable', `${card.name} is not played as a resource.`)))
  }

  const item = player.items.find((candidate) => candidate.id === card.itemId)
  if (item === undefined) {
    return err(rejected('playCard', blocked('unavailable', 'That card is not in your hand.')))
  }
  const now = currentPhaseOf(state, player.playerId)
  const when = card.timings.includes('ANY')
    ? CARD_TIMING_TEXT.ANY
    : card.name === 'Gustavus Adolphus' && state.battle === null
      ? 'before a battle'
    : DEFECTION_CARDS.has(card.name)
      ? CARD_TIMING_TEXT.MOVEMENT
    : BATTLE_CARDS.has(card.name) || FREE_UNIT_CARDS.has(card.name)
      ? CARD_TIMING_TEXT.BATTLE
      : CARD_TIMING_TEXT[now ?? 'SOT']

  // The card leaves the hand: to the discard pile, or faceup in place for a Great Person that stays
  // A card that leaves the hand can free a blockaded card of its type, so the marks are settled before an effect reads them
  const moved: GameState = card.discards
    ? reconcileGreatPersonBlockades({
        ...withPlayerHand(state, { ...player, items: player.items.filter((candidate) => candidate.id !== item.id) }),
        discardedItems: [...state.discardedItems, { ...item, hidden: true }],
      })
    : withPlayerHand(state, {
        ...player,
        items: player.items.map((candidate) => (candidate.id === item.id ? { ...candidate, hidden: false } : candidate)),
      })

  const automated =
    card.kind === 'greatPerson' ||
    card.mapMove != null ||
    card.policySwitch != null ||
    WE_LOVE_HAMMERS.has(card.name) ||
    COIN_DISCARD_CARDS.has(card.name) ||
    DISASTER_CARDS.has(card.name) ||
    card.name === ENCAMPMENT_CARD ||
    (DEFECTION_CARDS.has(card.name) && payload.defection !== undefined) ||
    (SABOTAGE_CARDS.has(card.name) && payload.sabotage !== undefined) ||
    (card.name === HORDE_CARD && payload.horde !== undefined) ||
    (FREE_UNIT_CARDS.has(card.name) && payload.units !== undefined) ||
    TECH_EXCHANGE_CARDS.has(card.name) ||
    /^The Citizens are Revolting/.test(card.name) ||
    (card.name === SUPPLY_DROP_NAME && now === 'SOT')
      ? automate(moved, playerOf(moved, player.playerId) ?? player, card.name, context.at, payload, targets, context.requestId)
      : ok<Automated | null>(null)
  if (!automated.ok) return err(rejected('playCard', blocked('unavailable', automated.error)))
  // A Gift from Afar played as a resource gives its coin token to the player it names: the same helper as when it pays for an ability
  const unGifted = automated.value?.state ?? moved
  const gifted = card.name === GIFT_CARD && resource !== null
    ? giveGiftCoin(unGifted, player.playerId, targets[0]?.playerId, context.at)
    : null
  if (gifted !== null && !gifted.ok) return err(rejected('playCard', blocked('unavailable', gifted.error)))
  const after = gifted?.value.state ?? unGifted

  const verb = card.kind === 'culture' ? 'played' : card.discards ? 'played' : 'used'
  const aimed =
    (card.targets.kind === 'allOthers'
      ? ', targeting every other player'
      : targets.length > 0
        ? `, targeting ${joinNames(targets.map((target) => target.username))}`
        : '') +
    (agreed.length === 0 ? '' : `, with the agreement of ${joinNames(agreed.map((holder) => holder.username))} (United Nations)`)
  // A Great Person that stays also counts for what happened earlier in the phase
  const earlier = card.kind === 'greatPerson' && !card.discards
    ? countEarlierInPhase(after, player.playerId, card.name, context.requestId)
    : { state: after, said: '' }
  // A played card is open information, so one line serves the log of everyone and the player's own,
  // and the card is named with its own item number as well as the cards its effect moves
  const playedText =
    `${player.username} ${verb} ${card.name} ${itemNumberText(state.logSecret, player, item)} (${when})` +
    (resource === null ? '' : ` as ${resource}`) +
    aimed +
    (gifted === null ? '' : ', who gets a coin token') +
    (card.discards && card.kind === 'greatPerson' ? ' and discarded it' : '') +
    (automated.value === null ? '' : automated.value.said) +
    earlier.said
  const logged = appendLog(earlier.state, {
    username: player.username,
    playerId: player.playerId,
    publicLog: playedText,
    privateLog: playedText,
    createdAt: context.at ?? null,
    assistedActionId: context.requestId,
  })
  const logId = lastLogId(logged)
  // Names of cards go to the player's own log only, after the public line the undo is tied to
  const privateLines = [
    ...(automated.value?.privateSaid === undefined ? [] : [automated.value.privateSaid]),
    ...(automated.value?.privateLines ?? []),
  ]
  const withPrivate = privateLines.reduce(
    (log, line) =>
      appendLog(log, { username: player.username, playerId: player.playerId, privateLog: line, createdAt: context.at ?? null }),
    logged,
  )
  // The Arabs gain culture for a resource as for any they spend: a card played as one is a resource they spent. This
  // path never goes through `spendResource`, which is where a card that pays for an ability is counted, so the
  // culture is not given twice. The amount is kept for the undo.
  const arab = resource === null ? { state: withPrivate, culture: 0 } : awardArabCulture(withPrivate, player.playerId, resource)
  return ok({
    state: countLinesIn(arab.state, [
      ...(automated.value?.extra.harbors ?? []).map((harbor) => harbor.historyId),
      automated.value?.extra.disaster?.historyId,
      automated.value?.extra.encampment?.historyId,
      gifted?.value.gift.historyId,
      ...(automated.value?.extra.coinDiscard ?? []).map((taken) => taken.piece?.historyId),
      ...(automated.value?.extra.defection?.removed ?? []).map((taken) => taken.historyId),
      ...(automated.value?.extra.sabotage?.removed ?? []).map((taken) => taken.historyId),
    ]),
    effect: {
      kind: 'playCard',
      item,
      discarded: card.discards,
      targets: targets.map((target) => target.playerId),
      resource,
      ...(arab.culture === 0 ? {} : { arabCulture: arab.culture }),
      ...(gifted === null ? {} : { gift: gifted.value.gift }),
      name: card.name,
      ...automated.value?.extra,
    },
    logId,
  })
}

/**
 * A Defection on a figure that has walked on, or whose arrival did something: the game goes back to before that walk,
 * the figure walks to the square, and the card is played there (human 2026-12-24). Going back only adds to what the card
 * can do: when it cannot, a figure still standing on the square is struck as the board stands.
 */
function playAfterTheFact(state: GameState, player: Playerhand, context: ApplyContext): ReturnType<typeof playTheCard> {
  const payload = context.payload
  if (payload === undefined || !('itemId' in payload) || !('defection' in payload) || payload.defection === undefined) return playTheCard(state, player, context)
  // Only a card the player may play now can take anything back
  const card = playableCardsOf(state, player).find((candidate) => candidate.itemId === payload.itemId)
  if (card === undefined || card.status !== 'ready' || !DEFECTION_CARDS.has(card.name)) return playTheCard(state, player, context)
  const choice = payload.defection
  const rewound = playRewound(state, player, context, { itemId: payload.itemId, name: card.name, choice })
  if (rewound === null) return playTheCard(state, player, context)
  if (rewound.ok) return rewound
  const standing = choice.pieceIds.every((id) => {
    const piece = state.board.pieces.find((candidate) => candidate.id === id)
    const cell = piece === undefined ? null : mapCellOf(state.board, piece)
    return cell !== null && cell.column === choice.column && cell.row === choice.row
  })
  const plain = standing ? playTheCard(state, player, context) : rewound
  return plain.ok ? plain : rewound
}

/** The card played in the game gone back to; `null` when the choice takes nothing back. */
function playRewound(
  state: GameState, player: Playerhand, context: ApplyContext,
  { itemId, name, choice }: { readonly itemId: string; readonly name: string; readonly choice: DefectionChoice },
): ReturnType<typeof playTheCard> | null {
  const pulled = pullBackTo(state, context.baseline, {
    playerId: player.playerId, square: choice, pieceIds: choice.pieceIds, requestId: context.requestId, at: context.at,
  })
  if (!pulled.ok) return err(rejected('playCard', blocked('unavailable', pulled.error)))
  if (pulled.value === null) return null
  const holder = playerOf(pulled.value.state, player.playerId)
  if (holder === undefined || !holder.items.some((item) => item.id === itemId)) {
    return err(rejected('playCard', blocked('unavailable', `You did not hold ${name} when that figure walked, so it cannot be moved back.`)))
  }
  const played = playTheCard(pulled.value.state, holder, context)
  if (!played.ok) return played
  const effect = played.value.effect
  if (effect.kind !== 'playCard' || effect.defection === undefined) return played
  const names = joinNames(pulled.value.figures.map((figure) => `${figure.username}'s ${figure.label}`))
  const said = appendLog(played.value.state, {
    username: player.username,
    playerId: player.playerId,
    publicLog: `${name} caught ${names} on ${effect.defection.square.label}: everything done since that walk is undone`,
    privateLog: '',
    createdAt: context.at ?? null,
    assistedActionId: context.requestId,
  })
  return ok({
    ...played.value,
    state: said,
    effect: { ...effect, defection: { ...effect.defection, pulledBack: pulled.value.figures.map((figure) => figure.pieceId) } },
  })
}

export const playCard: AssistedActionDefinition = {
  kind: 'playCard',
  techName: null,
  label: 'Play a card',
  button: false,
  usageKey: null,
  phase: 'ANY',
  group: 'Cards',
  labelOf: (record) => (record.effect.kind === 'playCard' ? record.effect.name : 'Play a card'),

  // Which card can be played depends on the card chosen, so `apply` decides with the
  // payload and says why in its own words; a player is always allowed to try.
  availability(state, playerId) {
    return playerOf(state, playerId) === undefined
      ? blocked('unavailable', 'You are not a player in this game.')
      : READY
  },

  apply: playAfterTheFact,

  reverse(state, player, record, at) {
    const effect = record.effect
    if (effect.kind !== 'playCard') return err({ kind: 'NOTHING_TO_UNDO', logId: record.logId })
    const blockedBy = (reason: string) => err({ kind: 'ASSISTED_UNDO_BLOCKED' as const, logId: record.logId, reason })

    if (effect.battleCard !== undefined) {
      const recordIndex = state.assistedActions.findIndex((candidate) => candidate.id === record.id)
      const laterUse = state.assistedActions.slice(recordIndex + 1).some((candidate) => {
        const laterEffect = candidate.effect
        return (
          candidate.status === 'applied' &&
          laterEffect.kind === 'playCard' &&
          laterEffect.item.id === effect.item.id &&
          laterEffect.battleCard !== undefined
        )
      })
      if (laterUse) return blockedBy(`A later use of ${effect.name} is still applied. Undo it first.`)
    }

    // The extra city action of Ada Lovelace or Supply Drop cannot be taken away while a city action that used it is in force
    if (EXTRA_ACTION_CARD_NAMES.includes(effect.name) && lovelaceCreditWasUsed(state, record.id)) {
      return blockedBy(`The extra city action from ${effect.name} has already been used. Undo that city action first.`)
    }

    // A devotion that Darwin or Kurosawa changed names the card play that made it so
    const dependentAction = state.assistedActions.find(
      (other) =>
        other.status === 'applied' &&
        ((effect.name === DARWIN_NAME && other.effect.kind === 'devoteToTheArts' && other.effect.darwinActivationId === record.id) ||
          (effect.name === KUROSAWA_NAME &&
            'kurosawa' in other.effect &&
            other.effect.kurosawa?.some((payment) => payment.cardActionId === record.id && payment.late !== true) === true)),
    )
    if (dependentAction !== undefined) {
      return blockedBy(`${effect.name} has already affected a devotion. Undo that devotion first.`)
    }

    // His free building came with his being faceup when the coin was invested
    if (
      effect.name === GIANNINI_NAME &&
      state.assistedActions.some((other) => other.status === 'applied' && other.kind === 'gianniniBuild' && other.playerId === record.playerId)
    ) {
      return blockedBy(`${effect.name} has already given a free building. Undo that building first.`)
    }

    if (effect.battleCard?.zhukov === true && zhukovDealt(state, record.id) > 0) {
      return blockedBy(`${effect.name} has already dealt wounds in this battle, which cannot be taken back.`)
    }

    // A card played during a battle that End battle has since closed: its saved units were left in the hand, so taking the
    // marks back would leave killed units in the hand that End battle should have discarded
    const closedBattle = state.endedBattle
    const lossBlock = effect.battleCard === undefined ? undefined : battleCardUndoBlock(state, effect.battleCard, record.playerId, effect.name)
    if (lossBlock !== undefined) return blockedBy(lossBlock)
    if (
      effect.battleCard !== undefined &&
      effect.battleCard.returned === undefined &&
      state.battle?.id !== effect.battleCard.battleId &&
      closedBattle !== null &&
      closedBattle.battle.id === effect.battleCard.battleId
    ) {
      const savedIds = new Set(effect.battleCard.saved ?? [])
      const stillHeld = [...closedBattle.battle.arena, ...closedBattle.battle.departedUnits].some(
        (unit) => savedIds.has(unit.id) && player.items.some((item) => item.id === unit.unit.id),
      )
      if (stillHeld) return blockedBy(`${effect.name} was played during a battle that has ended. Undo End battle first.`)
    }

    // What the game did besides logging goes first, checked before anything changes
    const drewCard = effect.drew === undefined ? undefined : player.items.find((candidate) => candidate.id === effect.drew?.itemId)
    if (effect.drew !== undefined && drewCard === undefined) {
      return blockedBy(`The unit card ${effect.name} gave is no longer in ${player.username}'s hand.`)
    }
    if (effect.frida !== undefined) {
      const { drawn, discarded, kept = [] } = effect.frida
      const inHand = (id: string): boolean => player.items.some((candidate) => candidate.id === id)
      const inPile = (id: string): boolean => state.discardedItems.some((candidate) => candidate.id === id)
      // A card kept has to be in the hand; the others wait there for the choice or were put in the discard pile by it
      if (kept.some((id) => !inHand(id)) || drawn.some((id) => !kept.includes(id) && !inHand(id) && !inPile(id))) {
        return blockedBy(`A culture card ${effect.name} drew is no longer in ${player.username}'s hand, so it cannot be undone.`)
      }
      // A discard reshuffled into the deck and drawn again is among the drawn cards, and goes back with them
      if (discarded.some((card) => !drawn.includes(card.id) && !inPile(card.id))) {
        return blockedBy(`A culture card ${effect.name} discarded is no longer in the discard pile, so it cannot be undone.`)
      }
    }
    if (effect.discarded && !state.discardedItems.some((candidate) => candidate.id === effect.item.id)) {
      return blockedBy(`${effect.name} is no longer in the discard pile.`)
    }
    if (!effect.discarded && !player.items.some((candidate) => candidate.id === effect.item.id)) {
      return blockedBy(`${effect.name} has left ${player.username}'s hand.`)
    }

    if (effect.starter !== undefined && startPlayerOf(state)?.playerId !== player.playerId) {
      return blockedBy(`${player.username} is no longer the start player, so ${effect.name} cannot be undone.`)
    }
    const grant =
      effect.grantId === undefined
        ? undefined
        : player.techGrants.find((candidate) => candidate.id === effect.grantId)
    if (effect.grantId !== undefined && grant === undefined) {
      return blockedBy(`The free tech ${effect.name} gave is no longer pending.`)
    }
    if (grant?.usedFor !== undefined) {
      return blockedBy(`The free tech from ${effect.name} was already used for ${grant.usedFor}. Remove that tech first.`)
    }
    const exchangeBlock = effect.exchange === undefined ? undefined : techExchangeUndoBlock(state, effect.name, effect.exchange)
    if (exchangeBlock !== undefined) return blockedBy(exchangeBlock)
    if (effect.wonderDiscount !== undefined && player.wonderDiscount < effect.wonderDiscount) {
      return blockedBy(`The ${effect.wonderDiscount}-production discount from ${effect.name} has already been used.`)
    }
    if (
      effect.freeAdvances !== undefined &&
      (player.freeAdvancesTurn !== record.turnNumber || player.freeAdvances !== effect.freeAdvances)
    ) {
      return blockedBy(`Some of the free advances from ${effect.name} have already been made. Undo those advances first.`)
    }
    const missingHarbor = effect.harbors?.find(
      (harbor) => !state.board.pieces.some((piece) => piece.id === harbor.pieceId),
    )
    if (missingHarbor !== undefined) {
      return blockedBy(`The Harbor on ${missingHarbor.square.label} is no longer on the board, so ${effect.name} cannot be undone.`)
    }
    const movedHarbor = effect.harbors?.find((harbor) => {
      const piece = state.board.pieces.find((candidate) => candidate.id === harbor.pieceId)
      const cell = piece === undefined ? null : mapCellOf(state.board, piece)
      return cell === null || cell.column !== harbor.square.column || cell.row !== harbor.square.row
    })
    if (movedHarbor !== undefined) {
      return blockedBy(`The Harbor has left ${movedHarbor.square.label}. Move it back first.`)
    }
    if (effect.disaster !== undefined) {
      const token = state.board.pieces.find((piece) => piece.id === effect.disaster?.pieceId)
      if (token === undefined) {
        return blockedBy(`The disaster token on ${effect.disaster.square.label} is no longer on the board, so ${effect.name} cannot be undone.`)
      }
      const cell = mapCellOf(state.board, token)
      if (cell === null || cell.column !== effect.disaster.square.column || cell.row !== effect.disaster.square.row) {
        return blockedBy(`The disaster token has left ${effect.disaster.square.label}. Move it back first.`)
      }
    }
    if (effect.gift !== undefined) {
      const stuck = giftUndoBlock(state, effect.gift)
      if (stuck !== undefined) return blockedBy(stuck)
    }
    if (effect.encampment !== undefined) {
      const token = state.board.pieces.find((piece) => piece.id === effect.encampment?.pieceId)
      if (token === undefined) {
        return blockedBy(`The village token on ${effect.encampment.square.label} is no longer on the board, so ${effect.name} cannot be undone.`)
      }
      const cell = mapCellOf(state.board, token)
      // A figure that collected the village moved it to its player area and drew its card: undo that collection first
      if ((state.tokenCollections ?? []).some((collection) => collection.pieceId === token.id)) {
        return blockedBy(`The village token on ${effect.encampment.square.label} was collected, so ${effect.name} cannot be undone. Undo the collection on the board first.`)
      }
      if (cell === null || cell.column !== effect.encampment.square.column || cell.row !== effect.encampment.square.row) {
        return blockedBy(`The village token has left ${effect.encampment.square.label}. Move it back first.`)
      }
    }
    if (effect.freeUnits !== undefined) {
      const cards = freeUnitsUndoBlock(state, player, effect.name, effect.freeUnits)
      if (cards !== undefined) return blockedBy(cards)
    }
    if (effect.policySwitch !== undefined) {
      const stuck = policySwitchUndoBlock(player, effect.name, effect.policySwitch)
      if (stuck !== undefined) return blockedBy(stuck)
    }
    if (effect.horde !== undefined) {
      const stuck = hordeUndoBlock(state, player, effect.horde)
      if (stuck !== undefined) return blockedBy(stuck)
    }
    // Figures or buildings a card took off the board: another build or placement may have taken their place since
    const crowded = putBackBlock(state, [...(effect.defection?.removed ?? []), ...(effect.sabotage?.removed ?? [])])
    if (crowded !== undefined) return blockedBy(crowded)
    // The Great Person card lost with a killed marker: it must still be in the discard pile or back in the deck
    const lostCard = effect.defection?.card
    if (lostCard !== undefined) {
      if (playerOf(state, effect.defection?.ownerId ?? '') === undefined) {
        return blockedBy('The owner of the killed Great Person is no longer in the game, so the card cannot be given back.')
      }
      if (![...state.discardedItems, ...state.items].some((card) => card.id === lostCard.id)) {
        return blockedBy(`The Great Person card discarded with ${effect.name} has been drawn again, so it cannot be undone.`)
      }
    }
    if (effect.coinDiscard?.some((entry) => playerOf(state, entry.targetId) === undefined) === true) {
      return blockedBy('A player who discarded a coin is no longer in the game, so the coin cannot be given back.')
    }
    if (effect.curieSubstitute !== undefined && player.curieSubstitute !== effect.curieSubstitute) {
      return blockedBy(`The Uranium substitution from ${effect.name} has already been used or replaced.`)
    }
    if (effect.tesla !== undefined) {
      const stuck = teslaUndoBlock(player, effect.tesla)
      if (stuck !== undefined) return blockedBy(stuck)
    }
    if (effect.galileo !== undefined) {
      const movedAway = effect.galileo.moves.find((move) => {
        const piece = state.board.pieces.find((candidate) => candidate.id === move.pieceId)
        // Still where the card put it and still carrying its lock from that turn: a later exploration
        // or move of the figure changes the allowance, which an undo would otherwise refund
        return (
          piece === undefined ||
          piece.x !== move.to.x ||
          piece.y !== move.to.y ||
          piece.movement?.turn !== record.turnNumber ||
          piece.movement.locked !== true ||
          piece.movement.reason !== 'galileo'
        )
      })
      if (movedAway !== undefined) {
        return blockedBy(`${effect.name} cannot be undone: a figure it moved has been moved again.`)
      }
    }
    if (effect.cardMove !== undefined) {
      const changed = effect.cardMove.moves.find((move) => {
        const piece = state.board.pieces.find((candidate) => candidate.id === move.pieceId)
        return (
          piece === undefined ||
          piece.x !== move.to.x ||
          piece.y !== move.to.y ||
          !sameMovement(piece.movement ?? null, move.movement)
        )
      })
      if (changed !== undefined) {
        return blockedBy(`${effect.name} cannot be undone: a figure it moved has moved or changed movement since.`)
      }
    }
    const coinTarget =
      effect.coin === undefined ? undefined : playerOf(state, effect.coin.targetId)
    if (effect.coin !== undefined && (coinTarget === undefined || coinTarget.stats.coinSources.sheet < 1)) {
      return blockedBy(`${coinTarget?.username ?? 'The other player'} no longer has the coin ${effect.name} gave them.`)
    }

    const anarchyTarget = effect.anarchy === undefined ? undefined : playerOf(state, effect.anarchy.targetId)
    if (effect.anarchy !== undefined && anarchyTarget?.government !== 'Anarchy') {
      return blockedBy(`${anarchyTarget?.username ?? 'The other player'} is no longer in Anarchy, so ${effect.name} cannot be undone. Set the government back by hand first.`)
    }

    if (effect.garcia !== undefined && effect.gain !== undefined && player.stats.culture < effect.gain.culture) {
      return blockedBy(`Only ${player.stats.culture} culture is left, so the ${effect.gain.culture} culture from ${effect.name} cannot be taken back. It has been spent, or the counter was changed by hand.`)
    }

    // Einstein's gain is negative on the side he spent, so the undo gives that back: it has to fit
    // the track and the other side has to still hold what he gave, or the undo would invent resources
    if (effect.gain !== undefined && effect.name === 'Albert Einstein') {
      const trade = player.stats.trade - effect.gain.trade
      const culture = player.stats.culture - effect.gain.culture
      if (trade < 0 || culture < 0) {
        return blockedBy(`${player.username} has already spent what ${effect.name} gave, so it cannot be undone.`)
      }
      if (trade > tradeCeilingOf(player.civilization?.name)) {
        return blockedBy(`Giving the trade back would pass the end of ${player.username}'s trade track, so ${effect.name} cannot be undone.`)
      }
    }

    let current: GameState = state
    let hand: Playerhand = player
    if (effect.starter !== undefined) {
      const previous = state.players.find((candidate) => candidate.playerId === effect.starter?.from)
      if (previous === undefined) return blockedBy('The previous start player has left the game.')
      current = { ...placeStartMarker(current, previous, player.playerId, at ?? undefined), startPlayerId: previous.playerId }
    }
    for (const harbor of [...(effect.harbors ?? [])].reverse()) {
      const removed = removePiece(current, {
        playerId: player.playerId,
        pieceId: harbor.pieceId,
        ...(at === null || at === undefined ? {} : { at }),
      })
      if (!removed.ok) return blockedBy(`The Harbor on ${harbor.square.label} could not be taken off the board.`)
      current = removed.value
    }
    if (effect.disaster !== undefined) {
      const removed = removePiece(current, {
        playerId: player.playerId,
        pieceId: effect.disaster.pieceId,
        ...(at === null || at === undefined ? {} : { at }),
      })
      if (!removed.ok) return blockedBy(`The disaster token on ${effect.disaster.square.label} could not be taken off the board.`)
      current = removed.value
    }
    if (effect.gift !== undefined) {
      const taken = takeGiftCoinBack(current, player.playerId, effect.gift, at ?? null)
      if (!taken.ok) return blockedBy(taken.error)
      current = taken.value
    }
    if (effect.encampment !== undefined) {
      const removed = removePiece(current, {
        playerId: player.playerId,
        pieceId: effect.encampment.pieceId,
        ...(at === null || at === undefined ? {} : { at }),
      })
      if (!removed.ok) return blockedBy(`The village token on ${effect.encampment.square.label} could not be taken off the board.`)
      current = removed.value
    }
    if (effect.defection !== undefined) {
      current = restoreDefection(current, effect.defection, { playerId: player.playerId, ...(at === null || at === undefined ? {} : { at }) })
      const { card, ownerId } = effect.defection
      if (card !== undefined) {
        current = {
          ...current,
          discardedItems: current.discardedItems.filter((candidate) => candidate.id !== card.id),
          items: current.items.filter((candidate) => candidate.id !== card.id),
          players: current.players.map((candidate) =>
            candidate.playerId === ownerId ? { ...candidate, items: [...candidate.items, card] } : candidate),
        }
        hand = playerOf(current, player.playerId) ?? hand
      }
    }
    if (effect.sabotage !== undefined) {
      current = restoreSabotage(current, effect.sabotage, { playerId: player.playerId, ...(at === null || at === undefined ? {} : { at }) })
    }
    if (effect.coinDiscard !== undefined) {
      const given = restoreCoinDiscard(current, effect.coinDiscard, { playerId: player.playerId, ...(at === null || at === undefined ? {} : { at }) })
      if (!given.ok) return blockedBy(given.error)
      current = given.value
    }
    if (effect.advance !== undefined) {
      const reversed = reverseAdvanceEffect(current, player, record, effect.advance, at)
      if (!reversed.ok) return reversed
      current = reversed.value.state
      hand = playerOf(current, player.playerId) ?? hand
    }
    // The counters before the gain comes off, so the line can report what really changed
    const statsBeforeGain = effect.gain === undefined ? undefined : hand.stats
    if (effect.gain !== undefined) {
      hand = {
        ...hand,
        stats: {
          ...hand.stats,
          trade: Math.max(0, hand.stats.trade - effect.gain.trade),
          culture: Math.max(0, hand.stats.culture - effect.gain.culture),
        },
      }
    }
    if (effect.drew !== undefined && drewCard !== undefined) {
      current = {
        ...withPlayerHand(current, { ...hand, items: hand.items.filter((candidate) => candidate.id !== drewCard.id) }),
        ...deckWith(current, [drewCard]),
      }
      current = shuffleSheetTwice(current, effect.drew.sheetName)
      hand = playerOf(current, player.playerId) ?? hand
    }
    if (effect.frida !== undefined) {
      const { drawn, discarded, sheetName } = effect.frida
      // The drawn cards go back to the deck first, from the hand or, once the choice was made, the discard pile; a
      // discard that was reshuffled and drawn again is among them
      const returning = [
        ...hand.items.filter((candidate) => drawn.includes(candidate.id)),
        ...current.discardedItems.filter((candidate) => drawn.includes(candidate.id)),
      ]
      const ownsChoice = (id: string): boolean => id === record.id || id.startsWith(`${record.id}:`)
      current = {
        ...withPlayerHand(current, {
          ...hand,
          items: hand.items.filter((candidate) => !drawn.includes(candidate.id)),
          pendingRewards: hand.pendingRewards.filter((reward) => !ownsChoice(reward.id)),
        }),
        discardedItems: current.discardedItems.filter((candidate) => !drawn.includes(candidate.id)),
        ...deckWith(current, returning),
      }
      const restored = discarded.map((card) => card.id)
      hand = playerOf(current, player.playerId) ?? hand
      current = {
        ...withPlayerHand(current, { ...hand, items: [...hand.items, ...discarded] }),
        discardedItems: current.discardedItems.filter((candidate) => !restored.includes(candidate.id)),
        items: current.items.filter((candidate) => !restored.includes(candidate.id)),
      }
      current = shuffleSheetTwice(current, sheetName)
      hand = playerOf(current, player.playerId) ?? hand
    }
    if (effect.grantId !== undefined) {
      hand = { ...hand, techGrants: hand.techGrants.filter((candidate) => candidate.id !== effect.grantId) }
    }
    if (effect.exchange !== undefined) {
      // The other player's grant is on another hand: taken off there, and the player's own hand stays as it is
      current = undoTechExchange(withPlayerHand(current, hand), effect.exchange)
      hand = playerOf(current, player.playerId) ?? hand
    }
    if (effect.wonderDiscount !== undefined) {
      hand = { ...hand, wonderDiscount: Math.max(0, hand.wonderDiscount - effect.wonderDiscount) }
    }
    if (effect.curieSubstitute !== undefined) {
      hand = { ...hand, curieSubstitute: null }
    }
    if (effect.freeAdvances !== undefined) {
      // The whole bank is this grant's: it is the only one of its turn and none of it is spent
      hand = { ...hand, freeAdvances: 0, freeAdvancesTurn: 0 }
    }
    if (effect.galileo !== undefined) {
      for (const move of [...effect.galileo.moves].reverse()) {
        const piece = current.board.pieces.find((candidate) => candidate.id === move.pieceId)
        if (piece === undefined) return blockedBy(`${effect.name} cannot be undone: a figure it moved is gone.`)
        const next = moveFigureWithMovementUnchecked(current, {
          playerId: player.playerId,
          pieceId: move.pieceId,
          x: move.from.x,
          y: move.from.y,
          movementFrom: piece.movement ?? null,
          movementTo: move.movementFrom,
          description: `moved ${piece.label} back with ${effect.name}`,
          ...(at === null || at === undefined ? {} : { at }),
        })
        if (next === undefined) return blockedBy(`${effect.name} cannot be undone: a figure could not be moved back.`)
        current = next
      }
      hand = playerOf(current, player.playerId) ?? hand
    }
    if (effect.cardMove !== undefined) {
      for (const move of [...effect.cardMove.moves].reverse()) {
        const piece = current.board.pieces.find((candidate) => candidate.id === move.pieceId)
        if (piece === undefined) return blockedBy(`${effect.name} cannot be undone: a figure it moved is gone.`)
        const next = moveFigureWithMovementUnchecked(current, {
          playerId: player.playerId,
          pieceId: move.pieceId,
          x: move.from.x,
          y: move.from.y,
          movementFrom: piece.movement ?? null,
          // A card spends no movement, so the figure keeps what it has now, an end from another figure's move included
          movementTo: piece.movement ?? null,
          description: `moved ${piece.label} back with ${effect.name}`,
          ...(at === null || at === undefined ? {} : { at }),
        })
        if (next === undefined) return blockedBy(`${effect.name} cannot be undone: a figure could not be moved back.`)
        current = next
      }
      hand = playerOf(current, player.playerId) ?? hand
    }
    if (effect.anarchy !== undefined && anarchyTarget !== undefined) {
      current = leaveAnarchy(current, effect.anarchy) ?? current
      hand = playerOf(current, player.playerId) ?? hand
    }
    if (effect.coin !== undefined && coinTarget !== undefined) {
      const recipient = playerOf(current, effect.coin.targetId) ?? coinTarget
      current = withPlayer(current, {
        ...recipient,
        stats: {
          ...recipient.stats,
          coinSources: withCoinSource(recipient.stats.coinSources, 'sheet', recipient.stats.coinSources.sheet - 1),
        },
      })
      const source = effect.coin.source as keyof typeof hand.stats.coinSources
      hand = {
        ...hand,
        stats: {
          ...hand.stats,
          coinSources: withCoinSource(hand.stats.coinSources, source, hand.stats.coinSources[source] + 1),
        },
      }
    }

    // What Zheng He's player saw is worth nothing after this: the tokens still set aside go back to the deck and the
    // decks they came from are shuffled, also an item an earlier draw has put on top of them
    if (effect.zhengHe !== undefined) {
      current = putBackTokens(current, effect.zhengHe.bound)
      for (const sheetName of new Set(effect.zhengHe.bound.map((token) => token.item.sheetName))) {
        current = shuffleSheetTwice(current, sheetName)
      }
      if (effect.zhengHe.bound.length > 0) {
        current = appendLog(current, {
          username: player.username,
          playerId: player.playerId,
          privateLog: `${ZHENG_HE_NAME}: the look was undone and the huts and villages were reshuffled, so what you saw no longer holds`,
          createdAt: at ?? null,
        })
      }
      hand = playerOf(current, player.playerId) ?? hand
    }

    if (effect.tesla !== undefined) {
      current = undoTesla(current, hand, effect.tesla)
      hand = playerOf(current, player.playerId) ?? hand
    }
    if (effect.gustavus !== undefined) {
      const undone = undoGustavus(current, hand, effect.gustavus)
      if (!undone.ok) return blockedBy(undone.error)
      current = undone.value
      hand = playerOf(current, player.playerId) ?? hand
    }
    if (effect.freeUnits !== undefined) {
      current = undoFreeUnits(current, hand, effect.freeUnits)
      hand = playerOf(current, player.playerId) ?? hand
    }
    if (effect.policySwitch !== undefined) {
      current = undoPolicySwitch(current, hand, effect.policySwitch)
      hand = playerOf(current, player.playerId) ?? hand
    }
    if (effect.horde !== undefined) {
      current = undoHorde(current, hand, effect.horde)
      hand = playerOf(current, player.playerId) ?? hand
    }
    if (effect.battleCard !== undefined) {
      current = undoBattleCard(current, effect.battleCard, record.id, record.playerId)
      hand = playerOf(current, player.playerId) ?? hand
    }

    // Akira Kurosawa's culture goes back from the holder, as far as it is still there
    const kurosawa = takeBackKurosawa(current, effect.kurosawa ?? [])
    current = kurosawa.state

    const tableUndone =
      (effect.coinDiscard === undefined ? '' : `, and the discarded coin${effect.coinDiscard.length === 1 ? ' was' : 's were'} given back`) +
      (effect.freeUnits === undefined ? '' : `, and the free ${effect.freeUnits.drew.length === 1 ? 'unit went' : 'units went'} back to ${effect.freeUnits.drew.length === 1 ? 'its deck' : 'their decks'}`) +
      (effect.policySwitch === undefined ? '' : `, and ${policySwitchUndoText(effect.policySwitch)}`) +
      (effect.horde === undefined ? '' : `, and the battle against the barbarians was called off: the barbarian units went back to their decks`) +
      (effect.disaster === undefined ? '' : `, and the disaster token was taken off ${effect.disaster.square.label}`) +
      (effect.gift === undefined ? '' : `, and the coin token it gave ${giftRecipientName(current, effect.gift.toId)} was taken back`) +
      (effect.encampment === undefined ? '' : `, and the village token was taken off ${effect.encampment.square.label}`) +
      (effect.defection?.removed === undefined || effect.defection.removed.length === 0
        ? ''
        : `, and ${effect.defection.removed.map((taken) => taken.piece.label).join(', ')} ${effect.defection.removed.length === 1 ? 'was' : 'were'} put back on the board`) +
      (effect.defection?.card === undefined ? '' : `, and the discarded Great Person card was given back`) +
      (effect.sabotage?.removed === undefined || effect.sabotage.removed.length === 0
        ? ''
        : `, and ${effect.sabotage.removed.map((taken) => buildingNameOf(taken.piece.assetId) ?? taken.piece.label).join(', ')} ${effect.sabotage.removed.length === 1 ? 'was' : 'were'} built again`)
    const freeTurnUse = (state: GameState): GameState => {
      let freed = state
      if (effect.coin !== undefined) {
        freed = freeTurnAction(freed, playerOf(freed, player.playerId) ?? hand, record.turnNumber, 'card:Mother Teresa')
      }
      if (effect.usedAction !== undefined) {
        freed = freeTurnAction(
          freed,
          playerOf(freed, player.playerId) ?? hand,
          effect.usedAction.turnNumber,
          effect.usedAction.key,
        )
      }
      return freed
    }
    // The Arabs' culture for playing the card as a resource goes back as far as it is still there (the line says how much),
    // written on the finished state so the hand it changes is the one that is kept
    const withoutArabCulture = (restored: GameState): GameState =>
      takeBackArabCulture(restored, player.playerId, effect.arabCulture ?? 0, effect.resource ?? '')
    if (effect.discarded) {
      const back: GameState = withoutArabCulture(freeTurnUse({
        ...withPlayerHand(current, { ...hand, items: [...hand.items, effect.item] }),
        discardedItems: current.discardedItems.filter((candidate) => candidate.id !== effect.item.id),
      }))
      return ok({ state: back, text: `${player.username}'s ${effect.name} was undone: the card is back in their hand${gainUndoneText(statsBeforeGain, hand)}${kurosawa.said}${tableUndone}` })
    }
    const back = withoutArabCulture(freeTurnUse(
      withPlayerHand(current, {
        ...hand,
        items: hand.items.map((candidate) =>
          candidate.id === effect.item.id ? { ...candidate, hidden: effect.item.hidden } : candidate,
        ),
      }),
    ))
    // What the play gave for earlier in the phase goes back last, from the finished state, as it may be the player's own
    const earlier = takeBackEarlierInPhase(back, record.playerId, effect.name, record.id)
    return ok({ state: earlier.state, text: `${player.username}'s use of ${effect.name} was undone: ${effect.item.hidden ? 'the card is facedown again' : 'the card stays faceup'}${gainUndoneText(statsBeforeGain, hand)}${earlier.said}${tableUndone}` })
  },
}
