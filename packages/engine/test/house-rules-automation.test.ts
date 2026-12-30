/**
 * The house rules the game enforces (issue #477). Each block names its rule; without the automation a game behaves
 * as before, which is what a game created before the rules were automated keeps doing.
 */

import { describe, expect, it } from 'vitest'

import { placePiece } from '../src/actions/board.js'
import { exploreSquare } from '../src/actions/explore.js'
import { chooseTech, removeTech, revealItem, revealTech } from '../src/actions/player.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { performAssistedAction } from '../src/assisted.js'
import { spanishChoicesOf } from '../src/assisted-spanish.js'
import { mapCellOf } from '../src/blockade.js'
import { mapTop } from '../src/board.js'
import { foundCityCheck } from '../src/city-founding.js'
import { createGame } from '../src/create-game.js'
import { FREE_BUILDING_TECHS, houseFreeBuildKind } from '../src/house-free-building.js'
import { AUTOMATED_CATALOG_RULES } from '../src/house-rules.js'
import type { CatalogAutomation } from '../src/house-rules.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { findPlayer, toPlayerView } from '../src/state.js'
import type { AssistedActionKind, GameState } from '../src/state.js'

import { withCivilization } from './culture-advance-fixture.js'
import { CASH1981, CHUL, ITCHI, KARANDRAS1, TEST_SEED, firstCivGame } from './fixture.js'
import { AT, me, put, sotTurn, withAmerica } from './sot-fixture.js'
import type { SotOptions } from './sot-fixture.js'

const OTHERS = [KARANDRAS1, ITCHI, CHUL]

const ruleOf = (automation: CatalogAutomation) => {
  const [catalogId, rule] = Object.entries(AUTOMATED_CATALOG_RULES).find(([, entry]) => entry.automation === automation)!
  return { id: `rule-${automation}`, catalogId, ...rule }
}

const withRule = (state: GameState, ...automations: CatalogAutomation[]): GameState => ({
  ...state,
  houseRules: automations.map(ruleOf),
})

const created = (...automations: CatalogAutomation[]): GameState =>
  createGame({
    name: 'House rules',
    numOfPlayers: 4,
    seed: TEST_SEED,
    players: [{ playerId: CASH1981, username: 'cash1981', color: 'Red', gameCreator: true, yourTurn: true }],
    houseRules: automations.map(ruleOf),
  })

const namesOf = (state: GameState, kind: string): string[] =>
  state.items.flatMap((item) => (item.kind === kind && 'name' in item ? [item.name] : []))

function undoByVote(state: GameState, logId: string): GameState {
  let next = unwrap(initiateUndo(state, { logId, playerId: CASH1981 }))
  for (const playerId of OTHERS) next = unwrap(vote(next, { logId, playerId, vote: true, at: AT }))
  return next
}

const lineOf = (state: GameState, requestId: string): string => {
  const entry = state.log.find((candidate) => candidate.assistedActionId === requestId)
  if (entry === undefined) throw new Error('no log line for the action')
  return entry.id
}

/** A civilization put in the hand and revealed, as the reveal tests do. */
function revealed(state: GameState, name: string): GameState {
  const civ = state.items.find((item) => item.kind === 'civ' && item.name === name)
  if (civ === undefined) throw new Error(`no ${name} civ in the deck`)
  const inHand: GameState = {
    ...state,
    items: state.items.filter((item) => item.id !== civ.id),
    players: state.players.map((player) =>
      player.playerId === CASH1981 ? { ...player, items: [...player.items, { ...civ, ownerId: CASH1981 }] } : player,
    ),
  }
  return unwrap(revealItem(inHand, { playerId: CASH1981, sheetName: 'CIV', itemNumber: civ.itemNumber }))
}

describe('the decks', () => {
  const plain = created()

  it('No Tile 13 leaves out tile 13 and nothing else', () => {
    const tiles = namesOf(created('noTile13'), 'tile')
    expect(tiles).not.toContain('13')
    expect(tiles).toEqual(namesOf(plain, 'tile').filter((name) => name !== '13'))
  })

  it('No Relics leaves out the five tiles with a relic', () => {
    const relicTiles = ['15', '16', '17', '22', '23']
    expect(namesOf(created('noRelics'), 'tile')).toEqual(namesOf(plain, 'tile').filter((name) => !relicTiles.includes(name)))
  })

  it('No Marie Curie removes only her', () => {
    expect(namesOf(plain, 'greatperson')).toContain('Marie Curie')
    expect(namesOf(created('noMarieCurie'), 'greatperson')).toEqual(
      namesOf(plain, 'greatperson').filter((name) => name !== 'Marie Curie'),
    )
  })

  it('leaves the other cards with the numbers and order the seed gives without the rule', () => {
    const ruled = created('noTile13', 'noMarieCurie')
    const kept = new Set(ruled.items.map((item) => item.id))
    expect(ruled.items).toEqual(plain.items.filter((item) => kept.has(item.id)))
    expect(plain.items.length - ruled.items.length).toBe(2)
  })
})

describe('Indian starting tech', () => {
  it('gives India Mysticism instead of Agriculture, and others keep theirs', () => {
    const player = findPlayer(revealed(created('indiaMysticism'), 'Indians'), CASH1981)
    expect(player?.techsChosen.map((tech) => tech.name)).toEqual(['Mysticism'])
    expect(player?.civilization?.startingTech.name).toBe('Mysticism')
    expect(findPlayer(revealed(created('indiaMysticism'), 'Romans'), CASH1981)?.techsChosen.map((tech) => tech.name)).toEqual([
      'Code of Laws',
    ])
    expect(findPlayer(revealed(created(), 'Indians'), CASH1981)?.techsChosen.map((tech) => tech.name)).toEqual(['Agriculture'])
  })
})

describe('Nerf Arabs', () => {
  const resources = (state: GameState) =>
    state.board.pieces.filter((piece) => /^resources\/(wheat|silk|incense|iron)$/.test(piece.assetId)).map((piece) => piece.assetId)

  it('gives two different random resources instead of all four, the same two on a new reveal', () => {
    const state = withRule(firstCivGame(), 'nerfArabs')
    const after = revealed(state, 'Arabs')
    expect(new Set(resources(after)).size).toBe(2)
    expect(resources(after)).toHaveLength(2)
    expect(after.log.some((entry) => entry.publicLog.startsWith('cash1981 starts with two random resources from the market as the Arabs ('))).toBe(true)
    expect(resources(revealed(state, 'Arabs'))).toEqual(resources(after))
  })

  it('gives all four without the rule', () => {
    expect(resources(revealed(firstCivGame(), 'Arabs'))).toHaveLength(4)
  })
})

describe('City next to city state', () => {
  const B2 = { column: 1, row: 1 }
  const scene = (rule: boolean, states: readonly (readonly [number, number])[]): GameState => {
    let state = put(withAmerica(sotTurn({ culture: 4 })), CASH1981, 'figures/redscout', B2.column, B2.row)
    states.forEach(([column, row], index) => {
      state = put(state, CASH1981, `city-states/cs${index + 1}`, column, row)
    })
    return rule ? withRule(state, 'cityNextToCityState') : state
  }
  const scout = (state: GameState) => state.board.pieces.find((piece) => piece.assetId === 'figures/redscout')!
  const found = (state: GameState) =>
    performAssistedAction(state, { playerId: CASH1981, action: 'foundCity', requestId: 'f-1', at: AT, payload: { figurePieceId: scout(state).id } })
  const cityStates = (state: GameState) => state.board.pieces.filter((piece) => piece.category === 'citystate')

  it('is refused without the rule', () => {
    const state = scene(false, [[2, 1]])
    expect(foundCityCheck(state, me(state), scout(state)).reasons).toEqual([
      'A city-state is next to B2. No city may be built next to a city-state.',
    ])
    expect(found(state).ok).toBe(false)
  })

  it('disbands each city-state around the city for 3 culture, and an undo stands them up again', () => {
    const state = scene(true, [[2, 1], [0, 0]])
    expect(foundCityCheck(state, me(state), scout(state))).toMatchObject({ ok: true })
    const after = unwrap(found(state))
    expect(cityStates(after)).toHaveLength(0)
    expect(me(after).stats.culture).toBe(10)
    expect(after.log.at(-1)?.publicLog).toMatch(/founded a city on B2 with a scout, disbanding the city-states on (A1 and C2|C2 and A1) \(\+6 \(10\) culture\)/)

    const undone = undoByVote(after, lineOf(after, 'f-1'))
    expect(cityStates(undone)).toHaveLength(2)
    expect(me(undone).stats.culture).toBe(4)
    expect(undone.log.at(-1)?.publicLog).toContain('the city-states stand again')
  })

  it('counts one on the square and one beside it, and the board Undo cannot take them off again after a vote', () => {
    const state = scene(true, [[1, 1], [2, 1]])
    const after = unwrap(found(state))
    expect(me(after).stats.culture).toBe(10)
    expect(after.log.at(-1)?.publicLog).toContain('destroying the city-state there and disbanding the city-state on C2 (+6 (10) culture)')

    const undone = undoByVote(after, lineOf(after, 'f-1'))
    expect(cityStates(undone)).toHaveLength(2)
    expect(undone.board.undoFloor).toBe(undone.board.history.length)
  })

  it('names the city-state to the player before founding', () => {
    const view = toPlayerView(scene(true, [[2, 1]]), CASH1981)
    expect(view.you?.startOfTurn?.scouts[0]?.found.cityStates).toEqual(['C2'])
  })
})

describe('Nerf Spain', () => {
  const figure = (state: GameState) => state.board.pieces.find((piece) => piece.assetId === 'figures/redarmy')!

  /** Spain with a capital on B2, a second city on F2, and one free building from the tile explored. */
  function scene(): { state: GameState; capitalId: string; cityId: string } {
    let state = withCivilization(firstCivGame(), 'Spanish')
    state = {
      ...state,
      players: state.players.map((player, index) => ({
        ...player,
        color: ['Red', 'Blue', 'Green', 'Purple'][index] ?? 'Yellow',
        stats: { ...player.stats, mvmt: '3', stacking: 2 },
      })),
    }
    state = unwrap(placePiece(state, { playerId: CASH1981, assetId: 'tiles/tile05', x: 0, y: mapTop(state.board) }))
    state = put(state, CASH1981, 'cities/redcapital2', 1, 1)
    state = put(state, CASH1981, 'figures/redarmy', 3, 1)
    state = unwrap(exploreSquare(state, { playerId: CASH1981, pieceId: figure(state).id, column: 4, row: 1, at: AT }))
    state = put(state, CASH1981, 'cities/redcity2', 5, 1)
    const idOf = (assetId: string) => state.board.pieces.find((piece) => piece.assetId === assetId)!.id
    return { state, capitalId: idOf('cities/redcapital2'), cityId: idOf('cities/redcity2') }
  }

  const citiesOffered = (state: GameState) =>
    new Set(spanishChoicesOf(state, me(state)).flatMap((choice) => choice.squares.map((square) => square.cityPieceId)))

  it('offers the free building in any city without the rule, and only in the capital with it', () => {
    const { state, capitalId, cityId } = scene()
    expect(citiesOffered(state)).toEqual(new Set([capitalId, cityId]))
    expect(citiesOffered(withRule(state, 'nerfSpain'))).toEqual(new Set([capitalId]))
  })

  it('refuses a square of another city, and says capital', () => {
    const { state, cityId } = scene()
    const choice = spanishChoicesOf(state, me(state))[0]!
    const square = choice.squares.find((candidate) => candidate.cityPieceId === cityId)!
    const ruled = withRule(state, 'nerfSpain')
    const error = unwrapErr(
      performAssistedAction(ruled, {
        playerId: CASH1981,
        action: 'spanishBuild',
        requestId: 'sp-1',
        at: AT,
        payload: { cityPieceId: cityId, assetId: choice.assetId, column: square.column, row: square.row },
      }),
    )
    expect(error.kind).toBe('ASSISTED_ACTION_REJECTED')
    expect(toPlayerView(ruled, CASH1981).you?.startOfTurn?.spanish?.reason).toContain('in your capital')
  })
})

describe('Free building', () => {
  /** The fixture's civilization is a stub, so the real civ card (with its starting tech) takes its place. */
  const town = (options: SotOptions): GameState => {
    const state = put(withAmerica(sotTurn(options)), CASH1981, 'cities/redcapital2', 1, 1)
    const civ = state.items.find((item) => item.kind === 'civ' && item.name === (options.civ ?? 'Japanese'))
    if (civ?.kind !== 'civ') throw new Error('no civ card')
    return { ...state, players: state.players.map((player) => (player.playerId === CASH1981 ? { ...player, civilization: civ } : player)) }
  }
  const scene = (options: SotOptions): GameState => withRule(town(options), 'freeBuilding')
  const owed = (state: GameState) => toPlayerView(state, CASH1981).you?.startOfTurn?.houseFreeBuildings ?? []
  const offered = (state: GameState) => owed(state).flatMap((free) => free.choices.map((choice) => `${free.techName}: ${choice.label}`))

  function build(state: GameState, techName: string, requestId = 'free-1') {
    const free = owed(state).find((candidate) => candidate.techName === techName)!
    const choice = free.choices[0]!
    const square = choice.squares[0]!
    return performAssistedAction(state, {
      playerId: CASH1981,
      action: `houseFreeBuild:${techName}` as AssistedActionKind,
      requestId,
      at: AT,
      payload: { cityPieceId: square.cityPieceId, assetId: choice.assetId, column: square.column, row: square.row },
    })
  }

  it('gives the building a tech unlocks, once, for no production', () => {
    const state = scene({ techs: ['Pottery'] })
    expect(offered(state)).toEqual(['Pottery: Granary'])
    const after = unwrap(build(state, 'Pottery'))
    expect(after.board.pieces.filter((piece) => piece.assetId === 'buildings/granary')).toHaveLength(1)
    const granary = after.board.pieces.find((piece) => piece.assetId === 'buildings/granary')!
    expect(mapCellOf(after.board, granary)).not.toBeNull()
    expect(after.log.at(-1)?.publicLog).toMatch(/^cash1981 built a Granary on [A-D][1-4] for free from Pottery \(house rule\)$/)
    expect(owed(after)).toEqual([])
  })

  it('gives the building back when the line is undone by vote', () => {
    const after = unwrap(build(scene({ techs: ['Pottery'] }), 'Pottery'))
    const undone = undoByVote(after, lineOf(after, 'free-1'))
    expect(undone.board.pieces.some((piece) => piece.assetId === 'buildings/granary')).toBe(false)
    expect(offered(undone)).toEqual(['Pottery: Granary'])
  })

  it('keeps the tech while its free building stands', () => {
    const after = unwrap(build(scene({ techs: ['Pottery'] }), 'Pottery'))
    const error = unwrapErr(removeTech(after, { playerId: CASH1981, techName: 'Pottery' }))
    expect(error).toMatchObject({ kind: 'RESEARCH_REFUSED' })
    const undone = undoByVote(after, lineOf(after, 'free-1'))
    expect(removeTech(undone, { playerId: CASH1981, techName: 'Pottery' }).ok).toBe(true)
  })

  it('keeps the tech from a vote on its own lines too, until the build is undone', () => {
    const after = unwrap(build(scene({ techs: ['Pottery'] }), 'Pottery'))
    const techLine = after.log.find((entry) => entry.logType === 'TECH' && entry.playerId === CASH1981)!.id
    const vetoed = unwrap(initiateUndo(after, { logId: techLine, playerId: CASH1981 }))
    const allYes = (state: GameState) =>
      OTHERS.reduce(
        (result, playerId) => (result.ok ? vote(result.value, { logId: techLine, playerId, vote: true, at: AT }) : result),
        { ok: true, value: state } as ReturnType<typeof vote>,
      )
    expect(unwrapErr(allYes(vetoed))).toMatchObject({ kind: 'RESEARCH_REFUSED' })

    const undone = undoByVote(after, lineOf(after, 'free-1'))
    const removed = unwrap(allYes(unwrap(initiateUndo(undone, { logId: techLine, playerId: CASH1981 }))))
    expect(me(removed).techsChosen.some((tech) => tech.name === 'Pottery')).toBe(false)
  })

  it('grants only the eight unstarred buildings, including their upgraded forms', () => {
    expect([...FREE_BUILDING_TECHS].sort()).toEqual([
      'Code of Laws', 'Construction', 'Engineering', 'Navigation', 'Pottery', 'Printing Press', 'Railroad', 'Writing',
    ])
    expect(owed(scene({ techs: ['Currency', 'Metalworking', 'Philosophy', 'Banking', 'Theology', 'Navy', 'Military Science'] }))).toEqual([])
  })

  it.each(['Navy', 'Military Science'])('can undo an old %s build without issuing a new credit', (techName) => {
    // A Harbor supplies the same water-square placement and vote history as a pre-fix naval build.
    const after = unwrap(build(scene({ techs: ['Navigation', techName] }), 'Navigation'))
    const saved = {
      ...after,
      assistedActions: after.assistedActions.map((record) =>
        record.id === 'free-1' ? { ...record, kind: houseFreeBuildKind(techName) } : record,
      ),
    }
    expect(removeTech(saved, { playerId: CASH1981, techName }).ok).toBe(false)
    const undone = undoByVote(saved, lineOf(saved, 'free-1'))
    expect(removeTech(undone, { playerId: CASH1981, techName }).ok).toBe(true)
    expect(owed(undone).map((credit) => credit.techName)).toEqual(['Navigation'])
    expect(undone.log.some((entry) => entry.publicLog?.includes('no new free building is due'))).toBe(true)
  })

  it('gives the upgraded building once its upgrade is known', () => {
    const state = scene({ techs: ['Engineering', 'Pottery'] })
    expect(offered(state)).toEqual(['Engineering: Aqueduct', 'Pottery: Aqueduct'])
  })

  it('gives nothing for a starting tech or a tech still hidden', () => {
    expect(owed(scene({ civ: 'Egyptians', techs: ['Construction'] }))).toEqual([])
    const hidden = unwrap(chooseTech(scene({}), { playerId: CASH1981, techName: 'Pottery' }))
    expect(owed(hidden)).toEqual([])
    expect(owed(unwrap(revealTech(hidden, { playerId: CASH1981, techName: 'Pottery' })))).toHaveLength(1)
  })

  it('shows the choices to nobody else', () => {
    const state = scene({ techs: ['Pottery'] })
    expect(toPlayerView(state, KARANDRAS1).you?.startOfTurn?.houseFreeBuildings).toEqual([])
    expect(toPlayerView(state, 'spectator').you).toBeNull()
  })

  it('is absent without the rule', () => {
    const state = town({ techs: ['Pottery'] })
    expect(toPlayerView(state, CASH1981).you?.startOfTurn?.houseFreeBuildings).toBeUndefined()
    const error = unwrapErr(
      performAssistedAction(state, {
        playerId: CASH1981,
        action: 'houseFreeBuild:Pottery' as AssistedActionKind,
        requestId: 'free-1',
        at: AT,
        payload: { cityPieceId: 'x', assetId: 'buildings/granary', column: 0, row: 0 },
      }),
    )
    expect(error.kind).toBe('ASSISTED_ACTION_REJECTED')
  })
})

it('every automated catalog rule fits the limits of a house rule', () => {
  for (const rule of Object.values(AUTOMATED_CATALOG_RULES)) {
    expect(rule.title.length).toBeLessThanOrEqual(60)
    expect(rule.description.length).toBeLessThanOrEqual(500)
  }
})
