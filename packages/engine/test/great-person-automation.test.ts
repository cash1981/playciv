/**
 * The first automated Great Person batch: Archimedes, Shakespeare, Pasteur,
 * Michelangelo, Edison, Mother Teresa and Marie Curie. Each test names the
 * printed ability it covers.
 */

import { revealItem } from '../src/actions/player.js'
import { describe, expect, it } from 'vitest'

import { placePiece, undoLastBoardChange } from '../src/actions/board.js'
import { drawWonderToBoard } from '../src/actions/draw.js'
import { chooseTech, removeTech, revealTech } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { assistedAvailability, performAssistedAction } from '../src/assisted.js'
import { spendResource, returnResource } from '../src/assisted-resources.js'
import { playableCardsOf } from '../src/assisted-cards.js'
import { buildOptionsOf } from '../src/build-options.js'
import type { BuildPayload } from '../src/build-options.js'
import { cultureMarkerLevelOf, toPlayerView } from '../src/state.js'
import { stackingLimitOf } from '../src/great-person-effects.js'
import { findBoardAsset, mapTop, slotOrigin } from '../src/board.js'
import { SQUARE_SIZE } from '../src/board.js'
import type { GameState, Playerhand } from '../src/state.js'
import { findPlayer } from '../src/state.js'
import { unwrap, unwrapErr } from '../src/result.js'

import { startOfTurn, withCardInHand, withHutInHand, withPieceInArea } from './assisted-fixture.js'
import { withCivilization, withMarkerAt, withStats } from './culture-advance-fixture.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'
import { chooseAnyway } from './research-fixture.js'

const AT = '2026-10-27T10:00:00.000Z'
const OTHERS = [KARANDRAS1, ITCHI, CHUL]

const me = (state: GameState, playerId = CASH1981): Playerhand => {
  const found = findPlayer(state, playerId)
  if (found === undefined) throw new Error(`no player ${playerId}`)
  return found
}

const revealed = (state: GameState, itemId: string): GameState => ({
  ...state,
  players: state.players.map((candidate) =>
    candidate.playerId === CASH1981
      ? {
          ...candidate,
          items: candidate.items.map((item) => (item.id === itemId ? { ...item, hidden: false } : item)),
        }
      : candidate,
  ),
})

const play = (
  state: GameState,
  requestId: string,
  itemId: string,
  options: {
    readonly targets?: readonly string[]
    readonly resource?: string
    readonly coinSource?: string
    readonly substitute?: string
  } = {},
) =>
  performAssistedAction(state, {
    playerId: CASH1981,
    action: 'playCard',
    requestId,
    at: AT,
    payload: {
      itemId,
      targets: options.targets ?? [],
      ...(options.resource === undefined ? {} : { resource: options.resource }),
      ...(options.coinSource === undefined ? {} : { coinSource: options.coinSource }),
      ...(options.substitute === undefined ? {} : { substitute: options.substitute }),
    },
  })

function undoByVote(state: GameState, requestId: string): GameState {
  const entry = state.log.find((candidate) => candidate.assistedActionId === requestId)
  if (entry === undefined) throw new Error('no log line for the action')
  let next = unwrap(initiateUndo(state, { logId: entry.id, playerId: CASH1981 }))
  for (const playerId of OTHERS) next = unwrap(vote(next, { logId: entry.id, playerId, vote: true, at: AT }))
  return next
}

/** Start of Turn and Trade done, City Management open; Research is not. */
const cityManagement = (state: GameState): GameState =>
  unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'TRADE' }))

/** Everything but Research done, so choosing a tech counts as research this turn. */
const researching = (state: GameState): GameState =>
  unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'MOVEMENT' }))

describe('Archimedes', () => {
  const finishResearch = (state: GameState): GameState => {
    let next = state
    for (const playerId of [CASH1981, KARANDRAS1, ITCHI, CHUL]) {
      next = unwrap(markPhasesDone(next, { playerId, turnNumber: 1, upToPhase: 'RESEARCH' }))
    }
    return next
  }

  it('pays 3 culture after everyone has finished Research, and removing the tech takes it back', () => {
    const card = withCardInHand(firstCivGame(), 'Archimedes')
    const state = researching(revealed(card.state, card.itemId))
    const chosen = chooseAnyway(state, CASH1981, 'Code of Laws')
    const revealedTech = unwrap(revealTech(chosen, { playerId: CASH1981, techName: 'Code of Laws' }))
    expect(me(revealedTech).stats.culture).toBe(0)

    const done = finishResearch(revealedTech)
    expect(me(done).stats.culture).toBe(3)
    expect(done.log.at(-2)?.publicLog).toBe('cash1981 gained 3 (3) culture from Archimedes')

    const removed = unwrap(removeTech(done, { playerId: CASH1981, techName: 'Code of Laws' }))
    expect(me(removed).stats.culture).toBe(0)
    expect(me(removed).archimedesCulture).toEqual({})
  })

  it('gives nothing while the card is hidden or when another player has the tech revealed', () => {
    const hidden = withCardInHand(firstCivGame(), 'Archimedes')
    const state = researching(hidden.state)
    const chosen = chooseAnyway(state, CASH1981, 'Code of Laws')
    expect(me(finishResearch(chosen)).stats.culture).toBe(0)

    const otherKnows = unwrap(chooseTech(firstCivGame(), { playerId: KARANDRAS1, techName: 'Code of Laws' }))
    const revealedOther = unwrap(revealTech(otherKnows, { playerId: KARANDRAS1, techName: 'Code of Laws' }))
    const card = withCardInHand(revealedOther, 'Archimedes')
    const mine = researching(revealed(card.state, card.itemId))
    const after = chooseAnyway(mine, CASH1981, 'Code of Laws')
    expect(me(finishResearch(after)).stats.culture).toBe(0)
  })

  it('keeps research hidden until everyone has ended Research, then reveals it and pays Archimedes (#414)', () => {
    const knownTech = unwrap(chooseTech(firstCivGame(), { playerId: KARANDRAS1, techName: 'Code of Laws' }))
    const knownTechRevealed = unwrap(revealTech(knownTech, { playerId: KARANDRAS1, techName: 'Code of Laws' }))
    const card = withCardInHand(knownTechRevealed, 'Archimedes')
    const chosenBy = (techName: string): GameState =>
      chooseAnyway(researching(revealed(card.state, card.itemId)), CASH1981, techName)
    const matching = chosenBy('Code of Laws')
    const different = chosenBy('Pottery')

    // Before the last player ends Research an opponent or spectator cannot tell the two choices apart
    for (const viewerId of [KARANDRAS1, 'spectator']) {
      const evidence = (state: GameState) => {
        const holder = toPlayerView(state, viewerId).opponents.find((opponent) => opponent.playerId === CASH1981)
        return { culture: holder?.stats.culture, revealed: holder?.revealedTechs }
      }
      expect(evidence(matching)).toEqual(evidence(different))
    }

    const doneMatching = finishResearch(matching)
    const donePottery = finishResearch(different)
    // Both choices are shown now, with no manual reveal; another player already shows Code of Laws
    expect(me(doneMatching).techsChosen.find((tech) => tech.name === 'Code of Laws')?.hidden).toBe(false)
    expect(me(donePottery).techsChosen.find((tech) => tech.name === 'Pottery')?.hidden).toBe(false)
    expect(me(doneMatching).stats.culture).toBe(0)
    expect(me(donePottery).stats.culture).toBe(3)
  })
})

describe('Automatic Research reveal (#414)', () => {
  const endResearch = (state: GameState): GameState => {
    let next = state
    for (const playerId of [CASH1981, KARANDRAS1, ITCHI, CHUL]) {
      next = unwrap(markPhasesDone(next, { playerId, turnNumber: 1, upToPhase: 'RESEARCH' }))
    }
    return next
  }
  const hiddenOf = (state: GameState, name: string): boolean | undefined =>
    me(state).techsChosen.find((tech) => tech.name === name)?.hidden

  it('reveals only what was chosen in Research, and records the reveal in the ending turn', () => {
    const base = researching(firstCivGame())
    // Chosen while Research is closed (a free tech in Start of Turn) is not research
    const early = unwrap(chooseTech(firstCivGame(), { playerId: CASH1981, techName: 'Pottery' }))
    const both = chooseAnyway({ ...base, players: base.players.map((p) => (p.playerId === CASH1981 ? { ...p, techsChosen: early.players.find((e) => e.playerId === CASH1981)?.techsChosen ?? [] } : p)) }, CASH1981, 'Code of Laws')
    expect(hiddenOf(both, 'Code of Laws')).toBe(true)
    const done = endResearch(both)
    expect(hiddenOf(done, 'Code of Laws')).toBe(false)
    expect(hiddenOf(done, 'Pottery')).toBe(true)
    expect(me(done).techRevealTurns['Code of Laws']).toBe(1)
  })

  it('pays Archimedes to nobody when two players research the same tech together', () => {
    const card = withCardInHand(firstCivGame(), 'Archimedes')
    let state = researching(revealed(card.state, card.itemId))
    state = chooseAnyway(state, CASH1981, 'Pottery')
    state = unwrap(markPhasesDone(state, { playerId: KARANDRAS1, turnNumber: 1, upToPhase: 'MOVEMENT' }))
    state = chooseAnyway(state, KARANDRAS1, 'Pottery')
    const done = endResearch(state)
    expect(hiddenOf(done, 'Pottery')).toBe(false)
    expect(me(done).stats.culture).toBe(0)
  })
})

describe('William Shakespeare', () => {
  const shakespeareTurn = (): GameState => {
    const base = advanceTurnWithMarkers()
    const card = withCardInHand(base, 'William Shakespeare')
    return revealed(card.state, card.itemId)
  }

  it('skips every consecutive occupied space, pays only for the landing and undoes', () => {
    const state = shakespeareTurn()
    const before = me(state).stats.culture
    expect(assistedAvailability(state, CASH1981, 'cultureAdvanceSkip')).toMatchObject({ status: 'ready' })

    const done = unwrap(
      performAssistedAction(state, { playerId: CASH1981, action: 'cultureAdvanceSkip', requestId: 'skip-1', at: AT }),
    )
    expect(cultureMarkerLevelOf(done, CASH1981)).toBe(3)
    expect(me(done).stats.culture).toBe(before - 3)
    expect(done.log.find((entry) => entry.assistedActionId === 'skip-1')?.publicLog).toContain('space 3')

    const undone = undoByVote(done, 'skip-1')
    expect(cultureMarkerLevelOf(undone, CASH1981)).toBe(0)
    expect(me(undone).stats.culture).toBe(before)
  })

  it('is not owned without the card and unavailable when the next space is free', () => {
    expect(assistedAvailability(advanceTurnWithMarkers(), CASH1981, 'cultureAdvanceSkip')).toMatchObject({
      status: 'not-owned',
      reason: 'You do not hold William Shakespeare.',
    })

    const hidden = withCardInHand(advanceTurnWithMarkers(), 'William Shakespeare')
    expect(assistedAvailability(hidden.state, CASH1981, 'cultureAdvanceSkip')).toMatchObject({
      status: 'unavailable',
      reason: 'Reveal William Shakespeare before using his ability.',
    })

    let free = withCivilization(firstCivGame(), 'Japanese')
    free = withMarkerAt(free, 0, 'Japanese')
    free = cityManagement(free)
    const card = withCardInHand(free, 'William Shakespeare')
    const revealedCard = revealed(card.state, card.itemId)
    expect(assistedAvailability(revealedCard, CASH1981, 'cultureAdvanceSkip')).toMatchObject({
      status: 'unavailable',
      reason: 'The next culture space has no other player on it, so there is nothing to skip.',
    })
  })
})

/** Cash on Japanese at step 0, two other markers on 1 and 2, City Management open. */
function advanceTurnWithMarkers(): GameState {
  let state = withCivilization(firstCivGame(), 'Japanese')
  state = withCivilization(state, 'Americans', KARANDRAS1)
  state = withCivilization(state, 'Chinese', ITCHI)
  state = withStats(state, { culture: 100, trade: 25 })
  state = withMarkerAt(state, 0, 'Japanese')
  state = withMarkerAt(state, 1, 'Americans', KARANDRAS1)
  state = withMarkerAt(state, 2, 'Chinese', ITCHI)
  return cityManagement(state)
}

describe('Louis Pasteur', () => {
  it('raises the effective stacking limit by 1 while revealed, and not while hidden', () => {
    const hidden = withCardInHand(firstCivGame(), 'Louis Pasteur')
    expect(stackingLimitOf(hidden.state, me(hidden.state))).toBe(me(hidden.state).stats.stacking)

    const state = revealed(hidden.state, hidden.itemId)
    expect(stackingLimitOf(state, me(state))).toBe(me(state).stats.stacking + 1)
  })
})

/** The America tile and a red city on B2. */
function scene(): GameState {
  let state = firstCivGame()
  const colors: Record<string, string> = {
    [CASH1981]: 'Red',
    [KARANDRAS1]: 'Blue',
    [ITCHI]: 'Green',
    [CHUL]: 'Yellow',
  }
  state = {
    ...state,
    players: state.players.map((candidate) => ({
      ...candidate,
      color: colors[candidate.playerId] ?? candidate.color,
      government: candidate.playerId === CASH1981 ? 'Monarchy' : candidate.government,
    })),
  }
  const slot = state.board.slots[0]
  if (slot === undefined) throw new Error('no board slot')
  const [x, y] = slotOrigin(state.board, slot)
  state = unwrap(placePiece(state, { playerId: CASH1981, assetId: 'tiles/america', x, y }))
  return put(state, 'cities/redcity2', 1, 1)
}

function put(state: GameState, assetId: string, column: number, row: number): GameState {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`no asset ${assetId}`)
  return unwrap(
    placePiece(state, {
      playerId: CASH1981,
      assetId,
      x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
      y: mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
    }),
  )
}

describe('Michelangelo', () => {
  it('arms a 5-production wonder discount, shows it in Build, consumes it and restores it on undo', () => {
    // Trade enough to rush any ancient wonder, since the city's own production is small
    let state = withStats(cityManagement(scene()), { trade: 60 })
    const wonder = unwrap(drawWonderToBoard(state, CASH1981, 'ANCIENT_WONDERS'))
    state = wonder
    const card = withCardInHand(state, 'Michelangelo')
    state = card.state
    const before = buildOptionsOf(state, me(state))[0]
    const wonderBefore = before?.choices.find((choice) => choice.item.kind === 'wonder')
    if (wonderBefore === undefined) throw new Error('no wonder in the market')
    const baseCost = wonderBefore.cost

    const played = unwrap(play(state, 'michelangelo-1', card.itemId))
    expect(me(played).wonderDiscount).toBe(5)
    expect(played.log.at(-1)?.publicLog).toBe(
      'cash1981 played Michelangelo item number #264 (city management) and discarded it, taking 5 production off their next wonder',
    )
    const after = buildOptionsOf(played, me(played))[0]
    const wonderAfter = after?.choices.find((choice) => choice.item.kind === 'wonder')
    expect(wonderAfter?.cost).toBe(Math.max(0, baseCost - 5))
    expect(wonderAfter?.costNote).toContain('5 less with Michelangelo')

    const city = placedCity(played)
    const target = wonderAfter?.squares[0]
    if (target === undefined) throw new Error('no wonder square')
    const payload: BuildPayload = { cityPieceId: city.id, item: { kind: 'wonder', assetId: wonderBefore.assetId }, target, rush: true }
    const built = unwrap(
      performAssistedAction(played, {
        playerId: CASH1981,
        action: 'build',
        requestId: 'build-1',
        at: AT,
        payload,
      }),
    )
    expect(me(built).wonderDiscount).toBe(0)
    // The rush covers the discounted cost only: 3 trade per production the city lacks
    const shortfall = Math.max(0, (wonderAfter?.cost ?? 0) - (after?.production ?? 0))
    expect(shortfall).toBeGreaterThan(0)
    expect(wonderAfter?.tradeToPay).toBe(3 * shortfall)
    expect(me(built).stats.trade).toBe(60 - 3 * shortfall)

    const undone = undoByVote(built, 'build-1')
    expect(me(undone).wonderDiscount).toBe(5)
    expect(me(undone).stats.trade).toBe(60)
  })
})

describe('Jim Henson', () => {
  const wonderBuild = (state: GameState): GameState => {
    const options = buildOptionsOf(state, me(state))[0]
    const wonder = options?.choices.find((choice) => choice.item.kind === 'wonder')
    const target = wonder?.squares[0]
    if (wonder === undefined || target === undefined) throw new Error('no wonder to build')
    const payload: BuildPayload = { cityPieceId: placedCity(state).id, item: { kind: 'wonder', assetId: wonder.assetId }, target, rush: true }
    return unwrap(performAssistedAction(state, { playerId: CASH1981, action: 'build', requestId: 'henson-build', at: AT, payload }))
  }

  it('takes a wound marker for a wonder built while faceup, and gives it back on undo', () => {
    const market = unwrap(drawWonderToBoard(withStats(cityManagement(scene()), { trade: 60 }), CASH1981, 'ANCIENT_WONDERS'))
    const card = withCardInHand(market, 'Jim Henson')
    const faceup = revealed(card.state, card.itemId)
    const built = wonderBuild(faceup)
    expect(me(built).hensonWounds).toBe(1)
    expect(built.log.find((entry) => entry.assistedActionId === 'henson-build')?.publicLog).toContain('Jim Henson took a wound marker')
    expect(me(undoByVote(built, 'henson-build')).hensonWounds).toBe(0)
  })

  it('takes no wound marker while hidden', () => {
    const market = unwrap(drawWonderToBoard(withStats(cityManagement(scene()), { trade: 60 }), CASH1981, 'ANCIENT_WONDERS'))
    const card = withCardInHand(market, 'Jim Henson')
    expect(me(wonderBuild(card.state)).hensonWounds).toBe(0)
  })
})

describe('Jacques Cousteau', () => {
  const coastal = () => {
    const card = withCardInHand(scene(), 'Jacques Cousteau')
    return { ...card, city: placedCity(card.state) }
  }
  const playHarbors = (state: GameState, itemId: string, harbors: readonly { cityPieceId: string; column: number; row: number }[], id = 'cousteau-1') =>
    performAssistedAction(state, { playerId: CASH1981, action: 'playCard', requestId: id, at: AT, payload: { itemId, targets: [], harbors } })

  it('lists the squares where a free Harbor can go, to its owner', () => {
    const { state, itemId, city } = coastal()
    const listed = playableCardsOf(state, me(state)).find((card) => card.itemId === itemId)
    expect(listed?.harbors).toEqual([expect.objectContaining({ cityPieceId: city.id, column: 2, row: 0, label: 'C1' })])
  })

  it('builds a Harbor for free without the tech, discards the card, and takes it all back on undo', () => {
    const { state, itemId, city } = coastal()
    const played = unwrap(playHarbors(state, itemId, [{ cityPieceId: city.id, column: 2, row: 0 }]))
    const harbor = played.board.pieces.find((piece) => piece.assetId === 'buildings/harbor')
    expect(harbor).toBeDefined()
    expect(played.discardedItems.some((item) => item.id === itemId)).toBe(true)
    expect(played.log.at(-1)?.publicLog).toBe('cash1981 played Jacques Cousteau item number #129 (start of turn) and discarded it, building a Harbor for free on C1')
    expect(me(played).stats.trade).toBe(me(state).stats.trade)

    const undone = undoByVote(played, 'cousteau-1')
    expect(undone.board.pieces.some((piece) => piece.assetId === 'buildings/harbor')).toBe(false)
    expect(me(undone).items.some((item) => item.id === itemId)).toBe(true)
    expect(undone.discardedItems.some((item) => item.id === itemId)).toBe(false)
  })

  it('keeps the board Undo from taking a Harbor off alone, before or after the vote', () => {
    const { state, itemId, city } = coastal()
    const played = unwrap(playHarbors(state, itemId, [{ cityPieceId: city.id, column: 2, row: 0 }]))
    expect(unwrapErr(undoLastBoardChange(played, CASH1981)).kind).toBe('BOARD_UNDO_ASSISTED')

    const undone = undoByVote(played, 'cousteau-1')
    expect(undone.board.redo).toEqual([])
    expect(undoLastBoardChange(undone, CASH1981).ok).toBe(false)
  })

  it('refuses no square, more than three, the same square twice, and a square that cannot take a Harbor', () => {
    const { state, itemId, city } = coastal()
    const at = (column: number, row: number) => ({ cityPieceId: city.id, column, row })
    expect(playHarbors(state, itemId, []).ok).toBe(false)
    expect(playHarbors(state, itemId, [at(2, 0), at(2, 0)]).ok).toBe(false)
    expect(playHarbors(state, itemId, [at(2, 0), at(0, 0), at(1, 0), at(2, 1)]).ok).toBe(false)
    expect(JSON.stringify(playHarbors(state, itemId, [at(0, 2)]))).toContain('Harbor')
    expect(playHarbors(state, itemId, [{ cityPieceId: 'nobody', column: 2, row: 0 }]).ok).toBe(false)
  })
})

describe('Jim Henson revealed after a wonder of the same City Management', () => {
  /** A rushed wonder, and Henson still hidden in the hand. */
  function wonderBuilt(): { readonly state: GameState; readonly itemNumber: number } {
    const drawn = unwrap(drawWonderToBoard(withStats(cityManagement(scene()), { trade: 60 }), CASH1981, 'ANCIENT_WONDERS'))
    const choice = buildOptionsOf(drawn, me(drawn))[0]!.choices.find((each) => each.item.kind === 'wonder')!
    const payload: BuildPayload = { cityPieceId: placedCity(drawn).id, item: { kind: 'wonder', assetId: choice.assetId }, target: choice.squares[0]!, rush: true }
    const built = unwrap(performAssistedAction(drawn, { playerId: CASH1981, action: 'build', requestId: 'build-h', at: AT, payload }))
    const card = withCardInHand(built, 'Jim Henson')
    return { state: card.state, itemNumber: me(card.state).items.find((item) => item.id === card.itemId)!.itemNumber }
  }

  it('takes a wound for it, which goes with the build', () => {
    const { state, itemNumber } = wonderBuilt()
    const after = unwrap(revealItem(state, { playerId: CASH1981, sheetName: 'GREAT_PERSON', itemNumber }))
    expect(me(after).hensonWounds).toBe(1)
    expect(me(undoByVote(after, 'build-h')).hensonWounds).toBe(0)
  })

  it('gives the wound back when the reveal is undone', () => {
    const { state, itemNumber } = wonderBuilt()
    const after = unwrap(revealItem(state, { playerId: CASH1981, sheetName: 'GREAT_PERSON', itemNumber }))
    const entry = after.log.find((each) => each.logType === 'REVEAL' && each.item?.kind === 'greatperson')!
    let next = unwrap(initiateUndo(after, { logId: entry.id, playerId: CASH1981 }))
    for (const playerId of [KARANDRAS1, ITCHI, CHUL]) next = unwrap(vote(next, { logId: entry.id, playerId, vote: true, at: AT }))
    expect(me(next).hensonWounds).toBe(0)
  })
})

function placedCity(state: GameState) {
  const city = state.board.pieces.find((piece) => piece.category === 'city')
  if (city === undefined) throw new Error('no city')
  return city
}

describe('Thomas Edison', () => {
  it('grants a free tech from the named player, and refuses an unrelated one', () => {
    let state = firstCivGame()
    state = chooseAnyway(state, KARANDRAS1, 'Code of Laws')
    state = unwrap(revealTech(state, { playerId: KARANDRAS1, techName: 'Code of Laws' }))
    const card = withCardInHand(state, 'Thomas Edison')
    state = card.state

    const played = unwrap(play(state, 'edison-1', card.itemId, { targets: [KARANDRAS1] }))
    const grant = me(played).techGrants.find((candidate) => candidate.source === 'Thomas Edison')
    expect(grant?.allowedTechNames).toEqual(['Code of Laws'])
    expect(played.log.at(-1)?.publicLog).toContain('another player knows (Code of Laws)')
    expect(toPlayerView(played, CASH1981).you?.startOfTurn?.techGrants).toEqual([
      { id: 'edison-1', source: 'Thomas Edison', level: null, usableNow: true, allowedTechNames: ['Code of Laws'] },
    ])

    const wrong = unwrap(chooseTech(played, { playerId: CASH1981, techName: 'Pottery' }))
    const wrongReveal = unwrap(revealTech(wrong, { playerId: CASH1981, techName: 'Pottery' }))
    expect(me(wrongReveal).techGrants.find((candidate) => candidate.source === 'Thomas Edison')?.usedFor).toBeUndefined()

    const right = unwrap(chooseTech(played, { playerId: CASH1981, techName: 'Code of Laws' }))
    const rightReveal = unwrap(revealTech(right, { playerId: CASH1981, techName: 'Code of Laws' }))
    expect(me(rightReveal).techGrants.find((candidate) => candidate.source === 'Thomas Edison')?.usedFor).toBe('Code of Laws')
  })

  it('offers only techs the player has not revealed and has room for on the pyramid, checked when the card is played', () => {
    let state = firstCivGame()
    for (const techName of ['Code of Laws', 'Mathematics']) {
      state = chooseAnyway(state, KARANDRAS1, techName)
      state = unwrap(revealTech(state, { playerId: KARANDRAS1, techName }))
    }
    // Code of Laws is level I, Mathematics level II: with no level I tech, there is no room for Mathematics yet
    const card = withCardInHand(state, 'Thomas Edison')
    const played = unwrap(play(card.state, 'edison-room', card.itemId, { targets: [KARANDRAS1] }))
    expect(me(played).techGrants.find((candidate) => candidate.source === 'Thomas Edison')?.allowedTechNames).toEqual(['Code of Laws'])
    // A level I tech learned first makes room: the list is taken at the press of Play
    let roomy = unwrap(chooseTech(card.state, { playerId: CASH1981, techName: 'Pottery' }))
    roomy = unwrap(revealTech(roomy, { playerId: CASH1981, techName: 'Pottery' }))
    roomy = unwrap(chooseTech(roomy, { playerId: CASH1981, techName: 'Agriculture' }))
    roomy = unwrap(revealTech(roomy, { playerId: CASH1981, techName: 'Agriculture' }))
    const later = unwrap(play(roomy, 'edison-room-2', card.itemId, { targets: [KARANDRAS1] }))
    expect(me(later).techGrants.find((candidate) => candidate.source === 'Thomas Edison')?.allowedTechNames).toEqual(['Code of Laws', 'Mathematics'])
  })

  it('refuses the card when the other player has nothing the player can learn', () => {
    let state = firstCivGame()
    state = chooseAnyway(state, KARANDRAS1, 'Code of Laws')
    state = unwrap(revealTech(state, { playerId: KARANDRAS1, techName: 'Code of Laws' }))
    state = chooseAnyway(state, CASH1981, 'Code of Laws')
    state = unwrap(revealTech(state, { playerId: CASH1981, techName: 'Code of Laws' }))
    const card = withCardInHand(state, 'Thomas Edison')
    expect(unwrapErr(play(card.state, 'edison-none', card.itemId, { targets: [KARANDRAS1] }))).toBeDefined()
  })

  it('takes the grant back with the card when it has not been used', () => {
    let state = firstCivGame()
    state = chooseAnyway(state, KARANDRAS1, 'Code of Laws')
    state = unwrap(revealTech(state, { playerId: KARANDRAS1, techName: 'Code of Laws' }))
    const card = withCardInHand(state, 'Thomas Edison')
    const played = unwrap(play(card.state, 'edison-2', card.itemId, { targets: [KARANDRAS1] }))
    const undone = undoByVote(played, 'edison-2')
    expect(me(undone).techGrants.some((grant) => grant.source === 'Thomas Edison')).toBe(false)
    expect(me(undone).items.some((item) => item.id === card.itemId)).toBe(true)
  })
})

describe('Mother Teresa', () => {
  const teresaTurn = (): ReturnType<typeof withCardInHand> => {
    let state = withCivilization(firstCivGame(), 'Japanese')
    state = withStats(state, { coinSources: { ...me(state).stats.coinSources, sheet: 1 } })
    state = withMarkerAt(state, 0, 'Japanese')
    const card = withCardInHand(state, 'Mother Teresa')
    return card
  }

  it('gives one chosen coin, advances one space for free and undoes both', () => {
    const card = teresaTurn()
    const done = unwrap(
      play(card.state, 'teresa-1', card.itemId, { targets: [KARANDRAS1], coinSource: 'sheet' }),
    )
    expect(me(done).stats.coinSources.sheet).toBe(0)
    expect(me(done, KARANDRAS1).stats.coinSources.sheet).toBe(1)
    expect(cultureMarkerLevelOf(done, CASH1981)).toBe(1)
    expect(done.log.find((entry) => entry.assistedActionId === 'teresa-1')?.publicLog).toContain(
      'gave their Sheet coin (0) to Karandras1 (1) and advanced one space for free',
    )

    const undone = undoByVote(done, 'teresa-1')
    expect(me(undone).stats.coinSources.sheet).toBe(1)
    expect(me(undone, KARANDRAS1).stats.coinSources.sheet).toBe(0)
    expect(cultureMarkerLevelOf(undone, CASH1981)).toBe(0)
    expect(me(undone).items.some((item) => item.id === card.itemId)).toBe(true)

    // The once-per-turn use is freed by the undo, so she can give again.
    const again = unwrap(
      play(undone, 'teresa-again', card.itemId, { targets: [KARANDRAS1], coinSource: 'sheet' }),
    )
    expect(me(again).stats.coinSources.sheet).toBe(0)
  })

  it('is used once per turn', () => {
    const card = teresaTurn()
    const done = unwrap(play(card.state, 'teresa-2', card.itemId, { targets: [KARANDRAS1], coinSource: 'sheet' }))
    expect(assistedAvailability(done, CASH1981, 'playCard').status).toBe('ready')
    const again = play(done, 'teresa-3', card.itemId, { targets: [KARANDRAS1], coinSource: 'sheet' })
    expect(again.ok).toBe(false)
  })
})

describe('Marie Curie', () => {
  it('arms a Uranium substitution, spends the substitute instead, and restores it on a returned token', () => {
    const card = withCardInHand(startOfTurn(), 'Marie Curie')
    const armed = unwrap(play(card.state, 'curie-1', card.itemId, { substitute: 'Wheat' }))
    expect(me(armed).curieSubstitute).toBe('Wheat')
    expect(armed.log.at(-1)?.publicLog).toContain('their next Uranium spend may use the resource they chose instead')
    expect(armed.log.at(-1)?.publicLog).not.toContain('Wheat')

    const wheat = withHutInHand(armed, 'Wheat')
    const spent = unwrap(spendResource(wheat.state, CASH1981, 'Uranium'))
    expect(spent.spent.resource).toBe('Wheat')
    expect(spent.spent.curieSubstitute).toBe('Wheat')
    expect(me(spent.state).curieSubstitute).toBeNull()

    const returned = unwrap(returnResource(spent.state, me(spent.state), spent.spent, null))
    expect(me(returned).curieSubstitute).toBe('Wheat')
  })

  it('restores the substitution when returning a board resource token', () => {
    const card = withCardInHand(startOfTurn(), 'Marie Curie')
    const armed = unwrap(play(card.state, 'curie-board', card.itemId, { substitute: 'Wheat' }))
    const wheat = withPieceInArea(armed, 'resources/wheat')
    const spent = unwrap(spendResource(wheat.state, CASH1981, 'Uranium'))
    const returned = unwrap(returnResource(spent.state, me(spent.state), spent.spent, null))

    expect(me(returned).curieSubstitute).toBe('Wheat')
    expect(returned.board.pieces.some((piece) => piece.id === wheat.piece.id)).toBe(true)
  })
})

describe('hidden information', () => {
  it('keeps the new hand fields and the Edison tech list out of opponent and spectator views', () => {
    let state = firstCivGame()
    state = chooseAnyway(state, KARANDRAS1, 'Code of Laws')
    state = unwrap(revealTech(state, { playerId: KARANDRAS1, techName: 'Code of Laws' }))
    const card = withCardInHand(state, 'Thomas Edison')
    const played = unwrap(play(card.state, 'edison-hidden', card.itemId, { targets: [KARANDRAS1] }))
    const armed: GameState = {
      ...played,
      players: played.players.map((candidate) =>
        candidate.playerId === CASH1981
          ? {
              ...candidate,
              archimedesCulture: { 'Code of Laws': 3 },
              wonderDiscount: 5,
              curieSubstitute: 'Wheat',
            }
          : candidate,
      ),
    }
    for (const viewerId of [KARANDRAS1, 'spectator']) {
      const view = toPlayerView(armed, viewerId)
      // A player's own view carries their own fields; what matters is the other player's projection.
      const json = viewerId === 'spectator' ? JSON.stringify(view) : JSON.stringify(view.opponents)
      for (const secret of ['archimedesCulture', 'wonderDiscount', 'curieSubstitute', 'allowedTechNames']) {
        expect(json).not.toContain(secret)
      }
    }
  })
})
