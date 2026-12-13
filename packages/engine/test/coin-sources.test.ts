/**
 * The coin sources on the status board — one counter per source per player.
 *
 * There is no old-system counterpart: neither `old-civ-rest` nor `old-civ-web`
 * modelled coin sources, and the old spreadsheet kept a single coin number. The
 * specification is the human's `Civ_Tech_FF-WW.-1.jpg` reference sheet, so
 * these tests are written against the brief rather than a Java test.
 */

import { describe, expect, it } from 'vitest'

import {
  chooseSocialPolicy,
  chooseTech,
  removeSocialPolicy,
  removeTech,
  purchaseCoin,
  revealSocialPolicy,
  revealTech,
  setCoinSource,
  setPlayerGovernment,
} from '../src/actions/player.js'
import { movePiece, placePiece, redoLastBoardChange, setWonderOwner, undoLastBoardChange } from '../src/actions/board.js'
import { markPhasesDone } from '../src/actions/turn.js'
import {
  ALWAYS_AVAILABLE_COIN_SOURCES,
  COIN_SOURCES,
  coinOnReveal,
  EMPTY_COIN_SOURCES,
  findCoinSource,
  coinSourcesOf,
  socialPolicyCoinSource,
  techCoinSource,
  totalCoins,
} from '../src/coins.js'
import { migrateGameState } from '../src/migrate.js'
import { findBoardAsset, isInWondersArea, mapTop, SQUARE_SIZE, wondersArea } from '../src/board.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { findPlayer, toPlayerView } from '../src/state.js'
import type { GameState } from '../src/state.js'

import { CASH1981, ITCHI, KARANDRAS1, firstCivGame } from './fixture.js'

describe('COIN_SOURCES', () => {
  it('includes every tracked row, in order, with the printed limits', () => {
    expect(COIN_SOURCES.map((source) => source.label)).toEqual([
      'Code of Laws (I)',
      'Pottery (I)',
      'Civil Service (II)',
      'Democracy (II)',
      'Printing Press (II)',
      'Bureaucracy (II)',
      'Railroad (III)',
      'Education (III)',
      'Computers (IV)',
      'Bank (Building)',
      'Adam Smith',
      'Democracy (Govt)',
      'Great People',
      'Terrain',
      'Panama Canal',
      'Organized Religion',
      'Sheet',
    ])
    // The four "Up to 4" coin-token techs, the "1 coin" printed sources, and
    // the two the human said are unlimited (Sheet and Panama Canal).
    expect(COIN_SOURCES.map((source) => source.max)).toEqual([
      // Great People is derived from the board (issue #241) and has no limit.
      4, 4, 1, 4, 4, 1, 1, 4, 1, null, 1, 1, null, null, null, 1, null,
    ])
  })

  it('gives every source a helper text from the sheet’s second column', () => {
    for (const source of COIN_SOURCES) {
      expect(source.help.length).toBeGreaterThan(0)
    }
    // Issue #158 removed "50% chance of providing 1 coin"; issue #241 made the
    // row derived and says where the coins come from.
    expect(findCoinSource('greatPeople')?.help).toBe(
      "Builder, Merchant and Humanitarian on the map in your cities' outskirts",
    )
    expect(findCoinSource('codeOfLaws')?.help).toBe('Up to 4 for winning battles')
    expect(findCoinSource('sheet')?.help).toBe('Coins from culture cards, loot or village etc.')
  })

  it('has one zeroed entry per source, and none it does not know', () => {
    expect(Object.keys(EMPTY_COIN_SOURCES).sort()).toEqual(
      COIN_SOURCES.map((source) => source.key).sort(),
    )
    expect(Object.values(EMPTY_COIN_SOURCES).every((value) => value === 0)).toBe(true)
  })

  it('findCoinSource returns undefined for a key that is not in the table', () => {
    expect(findCoinSource('fame')).toBeUndefined()
  })
})

/** Issue #158: which sources are real for a player, and what clears them. */
describe('coin source availability', () => {
  it('maps each coin-token tech name to its source, and no other tech', () => {
    expect(techCoinSource('Code of Laws')).toBe('codeOfLaws')
    expect(techCoinSource('Pottery')).toBe('pottery')
    expect(techCoinSource('Civil Service')).toBe('civilService')
    expect(techCoinSource('Democracy')).toBe('democracy')
    expect(techCoinSource('Printing Press')).toBe('printingPress')
    expect(techCoinSource('Bureaucracy')).toBe('bureaucracy')
    expect(techCoinSource('Railroad')).toBe('railroad')
    expect(techCoinSource('Computers')).toBe('computers')
    expect(techCoinSource('Navy')).toBeUndefined()
  })

  it('maps Organized Religion to its source but not its flipside', () => {
    expect(socialPolicyCoinSource('Organized Religion')).toBe('organizedReligion')
    // Natural Religion is the printed flipside and carries a different effect.
    expect(socialPolicyCoinSource('Natural Religion')).toBeUndefined()
    expect(socialPolicyCoinSource('Urban Development')).toBeUndefined()
  })

  it('leaves no source without an availability rule', () => {
    // If a row is ever added to COIN_SOURCES without being wired into one of
    // the four rules, this test fails rather than the row silently vanishing
    // from the Coins tab.
    const reachable = new Set<string>(ALWAYS_AVAILABLE_COIN_SOURCES)
    for (const techName of [
      'Code of Laws',
      'Pottery',
      'Civil Service',
      'Democracy',
      'Printing Press',
      'Bureaucracy',
      'Railroad',
      'Computers',
      'Education',
    ]) {
      const key = techCoinSource(techName)
      if (key !== undefined) reachable.add(key)
    }
    const policy = socialPolicyCoinSource('Organized Religion')
    if (policy !== undefined) reachable.add(policy)
    reachable.add('democracyGovernment')
    reachable.add('adamSmith')
    reachable.add('panamaCanal')

    expect([...reachable].sort()).toEqual(COIN_SOURCES.map((source) => source.key).sort())
  })
})

describe('totalCoins', () => {
  it('adds every counter up', () => {
    expect(totalCoins(EMPTY_COIN_SOURCES)).toBe(0)
    expect(totalCoins({ ...EMPTY_COIN_SOURCES, codeOfLaws: 4, sheet: 3, terrain: 1 })).toBe(8)
  })
})

function putOnMap(
  state: GameState,
  playerId: string,
  assetId: string,
  column: number,
  row: number,
  rotation: 0 | 90 | 180 | 270 = 0,
): GameState {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`Missing board asset ${assetId}`)
  return unwrap(placePiece(state, {
    playerId,
    assetId,
    x: column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2,
    y: mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2,
    rotation,
  }))
}

/** Places a metropolis with its image centre on the boundary between its two city squares. */
function putMetropolisOnMap(
  state: GameState,
  playerId: string,
  column: number,
  row: number,
  rotation: 0 | 90 | 180 | 270,
  centerOffsetAlongLongAxis = 0,
): GameState {
  const assetId = 'cities/redmetropolis2'
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`Missing board asset ${assetId}`)
  const horizontal = rotation === 0 || rotation === 180
  const centerX = (column + (horizontal ? 0 : 0.5)) * SQUARE_SIZE
  const centerY = mapTop(state.board) + (row + (horizontal ? 0.5 : 0)) * SQUARE_SIZE
  return unwrap(placePiece(state, {
    playerId,
    assetId,
    x: centerX - asset.width / 2 + (horizontal ? centerOffsetAlongLongAxis : 0),
    y: centerY - asset.height / 2 + (horizontal ? 0 : centerOffsetAlongLongAxis),
    rotation,
  }))
}

function fixturePlayer(state: GameState, playerId: string) {
  const player = findPlayer(state, playerId)
  if (player === undefined) throw new Error(`Fixture player ${playerId} is missing`)
  return player
}

describe('derived Bank and Adam Smith coins (issue #253 A3)', () => {
  it('counts each unblocked Bank by its city footprint, not by who placed it', () => {
    let state = firstCivGame()
    state = {
      ...state,
      players: state.players.map((p) => p.playerId === CASH1981
        ? { ...p, color: 'Red' }
        : p.playerId === KARANDRAS1 ? { ...p, color: 'Blue' } : p),
    }
    state = putOnMap(state, CASH1981, 'cities/redcity2', 5, 5)
    state = putOnMap(state, KARANDRAS1, 'buildings/bank', 4, 5)
    state = putOnMap(state, KARANDRAS1, 'buildings/bank', 6, 6)
    const owner = findPlayer(state, CASH1981)
    const placer = findPlayer(state, KARANDRAS1)
    if (owner === undefined || placer === undefined) throw new Error('fixture players missing')
    expect(coinSourcesOf(state, owner).bank).toBe(2)
    expect(coinSourcesOf(state, placer).bank).toBe(0)
    state = putOnMap(state, KARANDRAS1, 'figures/bluearmy', 4, 5)
    expect(coinSourcesOf(state, fixturePlayer(state, CASH1981)).bank).toBe(1)
  })

  it('does not infer a Bank coin from its placer when it has no unique city owner', () => {
    const state = putOnMap(firstCivGame(), CASH1981, 'buildings/bank', 5, 5)
    const owner = findPlayer(state, CASH1981)
    if (owner === undefined) throw new Error('fixture player missing')
    expect(coinSourcesOf(state, owner).bank).toBe(0)
  })

  it('does not count a Bank placed in a city center instead of its outskirts', () => {
    let state = firstCivGame()
    state = {
      ...state,
      players: state.players.map((p) => p.playerId === CASH1981 ? { ...p, color: 'Red' } : p),
    }
    state = putOnMap(state, CASH1981, 'cities/redcity2', 5, 5)
    state = putOnMap(state, CASH1981, 'buildings/bank', 5, 5)
    expect(coinSourcesOf(state, fixturePlayer(state, CASH1981)).bank).toBe(0)
  })

  it.each([
    [0, 3, 5, 7, 5],
    [180, 3, 5, 7, 5],
    [90, 5, 3, 5, 7],
    [270, 5, 3, 5, 7],
  ] as const)(
    'uses the two-square metropolis footprint at rotation %s for Bank coins',
    (rotation, outskirtsColumn, outskirtsRow, outsideColumn, outsideRow) => {
      let state = firstCivGame()
      state = {
        ...state,
        players: state.players.map((p) => p.playerId === CASH1981
          ? { ...p, color: 'Red' }
          : p.playerId === KARANDRAS1 ? { ...p, color: 'Blue' } : p),
      }
      state = putMetropolisOnMap(state, CASH1981, 5, 5, rotation)
      state = putOnMap(state, KARANDRAS1, 'buildings/bank', outskirtsColumn, outskirtsRow)
      state = putOnMap(state, KARANDRAS1, 'buildings/bank', outsideColumn, outsideRow)

      expect(coinSourcesOf(state, fixturePlayer(state, CASH1981)).bank).toBe(1)
      state = putOnMap(state, KARANDRAS1, 'figures/bluearmy', outskirtsColumn, outskirtsRow)
      expect(coinSourcesOf(state, fixturePlayer(state, CASH1981)).bank).toBe(0)
    },
  )

  it.each([
    [0, 4, 5],
    [180, 4, 5],
    [90, 5, 4],
    [270, 5, 4],
  ] as const)('excludes both metropolis center squares from Bank coins at rotation %s', (rotation, centerColumn, centerRow) => {
    let state = firstCivGame()
    state = {
      ...state,
      players: state.players.map((p) => p.playerId === CASH1981 ? { ...p, color: 'Red' } : p),
    }
    state = putMetropolisOnMap(state, CASH1981, 5, 5, rotation)
    state = putOnMap(state, CASH1981, 'buildings/bank', 5, 5)
    state = putOnMap(state, CASH1981, 'buildings/bank', centerColumn, centerRow)

    expect(coinSourcesOf(state, fixturePlayer(state, CASH1981)).bank).toBe(0)
  })

  it.each([
    [0, 2, 1, [3, 0], [3, 1]],
    [180, 2, 1, [3, 0], [3, 1]],
    [90, 1, 2, [1, 0], [2, 0]],
    [270, 1, 2, [1, 0], [2, 0]],
  ] as const)(
    'counts both Great Person markers on the outskirts of an offset metropolis at rotation %s',
    (rotation, column, row, first, second) => {
      let state = firstCivGame()
      state = {
        ...state,
        players: state.players.map((p) => p.playerId === CASH1981
          ? { ...p, color: 'Red' }
          : p),
      }
      // The -8 px offset reproduces the live metropolis center sitting just before the grid line.
      state = putMetropolisOnMap(state, CASH1981, column, row, rotation, -8)
      state = putOnMap(state, CASH1981, 'great people/humanitarian', first[0], first[1])
      state = putOnMap(state, CASH1981, 'great people/merchant', second[0], second[1])

      expect(coinSourcesOf(state, fixturePlayer(state, CASH1981)).greatPeople).toBe(2)
    },
  )

  it('adds Adam Smith as a distinct coin and suppresses it while hidden or unusable', () => {
    let state = firstCivGame()
    state = {
      ...state,
      players: state.players.map((p) => p.playerId === CASH1981
        ? { ...p, color: 'Red' }
        : p.playerId === KARANDRAS1 ? { ...p, color: 'Blue' } : p),
    }
    state = putOnMap(state, CASH1981, 'cities/redcity2', 5, 5)
    state = putOnMap(state, CASH1981, 'great people/humanitarian', 6, 6)
    const base = findPlayer(state, CASH1981)
    if (base === undefined) throw new Error('fixture player missing')
    const adam = {
      id: 'adam-smith-test', itemNumber: 600, sheetName: 'GREAT_PERSON' as const,
      description: null, used: false, hidden: true, ownerId: CASH1981,
      kind: 'greatperson' as const, name: 'Adam Smith', type: 'Merchant or Explorer',
    }
    const withHidden = { ...state, players: state.players.map((p) => p.playerId === CASH1981 ? { ...p, items: [...p.items, adam] } : p) }
    expect(coinSourcesOf(withHidden, fixturePlayer(withHidden, CASH1981)).adamSmith).toBe(0)
    const opponentView = toPlayerView(withHidden, KARANDRAS1)
    expect(opponentView.opponents.find((opponent) => opponent.playerId === CASH1981)?.stats.coinSources.adamSmith).toBe(0)
    expect(JSON.stringify(opponentView)).not.toContain('Adam Smith')
    const revealed = { ...adam, hidden: false }
    const withSmith = { ...withHidden, players: withHidden.players.map((p) => p.playerId === CASH1981 ? { ...p, items: [...p.items.filter((i) => i.id !== adam.id), revealed] } : p) }
    expect(coinSourcesOf(withSmith, fixturePlayer(withSmith, CASH1981)).adamSmith).toBe(1)
    expect(totalCoins(coinSourcesOf(withSmith, fixturePlayer(withSmith, CASH1981))) - totalCoins(coinSourcesOf(withHidden, fixturePlayer(withHidden, CASH1981)))).toBe(1)

    const withToken = putOnMap(withSmith, CASH1981, 'great people/merchant', 6, 5)
    expect(coinSourcesOf(withToken, fixturePlayer(withToken, CASH1981)).greatPeople).toBe(2)
    expect(coinSourcesOf(withToken, fixturePlayer(withToken, CASH1981)).adamSmith).toBe(1)

    const withEnemy = putOnMap(withToken, KARANDRAS1, 'figures/bluearmy', 6, 5)
    expect(coinSourcesOf(withEnemy, fixturePlayer(withEnemy, CASH1981)).adamSmith).toBe(0)
    expect(coinSourcesOf(withEnemy, fixturePlayer(withEnemy, CASH1981)).greatPeople).toBe(1)
  })
})

describe('atomic Democracy and Printing Press coin purchases (issue #253 A4)', () => {
  function ready(source: 'democracy' | 'printingPress'): GameState {
    let state = firstCivGame()
    state = unwrap(chooseTech(state, { playerId: CASH1981, techName: source === 'democracy' ? 'Democracy' : 'Printing Press' }))
    state = unwrap(revealTech(state, { playerId: CASH1981, techName: source === 'democracy' ? 'Democracy' : 'Printing Press' }))
    state = unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'TRADE' }))
    return {
      ...state,
      players: state.players.map((p) => p.playerId === CASH1981
        ? { ...p, stats: { ...p.stats, trade: 6, culture: 5 } }
        : p),
    }
  }

  it.each([
    ['democracy', 6, 0, 1, 0],
    ['printingPress', 0, 5, 0, 1],
  ] as const)('pays and grants %s exactly once', (source, tradeSpent, cultureSpent, democracyCoins, printingCoins) => {
    let state = ready(source)
    state = unwrap(purchaseCoin(state, { playerId: CASH1981, source }))
    const after = findPlayer(state, CASH1981)
    if (after === undefined) throw new Error('fixture player missing')
    expect(after.stats.trade).toBe(6 - tradeSpent)
    expect(after.stats.culture).toBe(5 - cultureSpent)
    expect(after.stats.coinSources.democracy).toBe(democracyCoins)
    expect(after.stats.coinSources.printingPress).toBe(printingCoins)
    expect(after.playerTurns[0]?.usedActions).toContain(`coin-purchase:${source}`)
    expect(unwrapErr(purchaseCoin(state, { playerId: CASH1981, source })).kind).toBe('COIN_PURCHASE_REJECTED')
    expect(findPlayer(state, CASH1981)?.stats.trade).toBe(6 - tradeSpent)
  })

  it('rejects an unavailable phase or insufficient funds without changing state', () => {
    const notReady = ready('democracy')
    const player = findPlayer(notReady, CASH1981)
    if (player === undefined) throw new Error('fixture player missing')
    const closed = {
      ...notReady,
      players: notReady.players.map((p) => p.playerId === CASH1981
        ? { ...p, playerTurns: p.playerTurns.map((turn) => ({ ...turn, done: { ...turn.done, CM: true } })) }
        : p),
    }
    expect(unwrapErr(purchaseCoin(closed, { playerId: CASH1981, source: 'democracy' }))).toMatchObject({ kind: 'COIN_PURCHASE_REJECTED', reason: 'PHASE_CLOSED' })
    const poor = {
      ...notReady,
      players: notReady.players.map((p) => p.playerId === CASH1981
        ? { ...p, stats: { ...p.stats, trade: 5 } }
        : p),
    }
    expect(unwrapErr(purchaseCoin(poor, { playerId: CASH1981, source: 'democracy' }))).toMatchObject({ kind: 'COIN_PURCHASE_REJECTED', reason: 'INSUFFICIENT_RESOURCES' })
    expect(findPlayer(poor, CASH1981)?.stats.trade).toBe(5)
  })

  it('checks the coin capacity and uses Internet’s two extra spaces', () => {
    let state = ready('democracy')
    state = unwrap(setCoinSource(state, {
      editorPlayerId: CASH1981, targetPlayerId: CASH1981, source: 'democracy', value: 4,
    }))
    expect(unwrapErr(purchaseCoin(state, { playerId: CASH1981, source: 'democracy' }))).toMatchObject({
      kind: 'COIN_PURCHASE_REJECTED', reason: 'AT_CAPACITY',
    })

    const area = wondersArea(state.board)
    state = unwrap(placePiece(state, {
      playerId: CASH1981,
      assetId: 'wonders/internet',
      x: area.x + 20,
      y: area.y + 40,
    }))
    const internet = state.board.pieces.at(-1)
    if (internet === undefined) throw new Error('The Internet should be on the board')
    state = unwrap(setWonderOwner(state, {
      playerId: CASH1981, pieceId: internet.id, ownerId: CASH1981,
    }))
    const purchased = unwrap(purchaseCoin(state, { playerId: CASH1981, source: 'democracy' }))
    expect(findPlayer(purchased, CASH1981)?.stats.coinSources.democracy).toBe(5)
    expect(findPlayer(purchased, CASH1981)?.stats.trade).toBe(0)
  })
})

describe('setCoinSource', () => {
  it('raises the four technology limits by two only for The Internet owner', () => {
    const state = firstCivGame()
    const area = wondersArea(state.board)
    const placed = unwrap(placePiece(state, {
      playerId: CASH1981, assetId: 'wonders/internet', x: area.x + 20, y: area.y + 40,
    }))
    const wonder = placed.board.pieces.at(-1)
    if (wonder === undefined) throw new Error('The Internet should be on the board')
    expect(isInWondersArea(placed.board, wonder)).toBe(true)
    const owned = unwrap(setWonderOwner(placed, {
      playerId: CASH1981, pieceId: wonder.id, ownerId: KARANDRAS1,
    }))
    for (const source of ['codeOfLaws', 'pottery', 'democracy', 'printingPress']) {
      expect(unwrap(setCoinSource(owned, {
        editorPlayerId: CASH1981, targetPlayerId: KARANDRAS1, source, value: 6,
      }))).toBeDefined()
      expect(unwrapErr(setCoinSource(owned, {
        editorPlayerId: CASH1981, targetPlayerId: KARANDRAS1, source, value: 7,
      }))).toEqual({ kind: 'INVALID_COIN_VALUE', value: 7, max: 6 })
      expect(unwrapErr(setCoinSource(owned, {
        editorPlayerId: CASH1981, targetPlayerId: CASH1981, source, value: 5,
      }))).toEqual({ kind: 'INVALID_COIN_VALUE', value: 5, max: 4 })
    }
  })

  it('lets a player lower a counter after losing The Internet even while it is over the new cap', () => {
    const state = firstCivGame()
    const area = wondersArea(state.board)
    const placed = unwrap(placePiece(state, {
      playerId: CASH1981, assetId: 'wonders/internet', x: area.x + 20, y: area.y + 40,
    }))
    const wonder = placed.board.pieces.at(-1)
    if (wonder === undefined) throw new Error('The Internet should be on the board')
    const owned = unwrap(setWonderOwner(placed, {
      playerId: CASH1981, pieceId: wonder.id, ownerId: CASH1981,
    }))
    const six = unwrap(setCoinSource(owned, {
      editorPlayerId: CASH1981, targetPlayerId: CASH1981, source: 'pottery', value: 6,
    }))
    const unowned = unwrap(setWonderOwner(six, {
      playerId: CASH1981, pieceId: wonder.id, ownerId: null,
    }))
    const five = unwrap(setCoinSource(unowned, {
      editorPlayerId: CASH1981, targetPlayerId: CASH1981, source: 'pottery', value: 5,
    }))
    expect(findPlayer(five, CASH1981)?.stats.coinSources.pottery).toBe(5)
    expect(unwrapErr(setCoinSource(five, {
      editorPlayerId: CASH1981, targetPlayerId: CASH1981, source: 'pottery', value: 6,
    }))).toEqual({ kind: 'INVALID_COIN_VALUE', value: 6, max: 4 })
  })

  it('keeps The Internet bonus when the owned wonder moves out of the shared Wonders area', () => {
    const state = firstCivGame()
    const area = wondersArea(state.board)
    const placed = unwrap(placePiece(state, {
      playerId: CASH1981, assetId: 'wonders/internet', x: area.x + 20, y: area.y + 40,
    }))
    const wonder = placed.board.pieces.at(-1)
    if (wonder === undefined) throw new Error('The Internet should be on the board')
    const owned = unwrap(setWonderOwner(placed, {
      playerId: CASH1981, pieceId: wonder.id, ownerId: CASH1981,
    }))
    const moved = unwrap(movePiece(owned, {
      playerId: CASH1981, pieceId: wonder.id, x: 300, y: 300,
    }))
    expect(unwrap(setCoinSource(moved, {
      editorPlayerId: CASH1981, targetPlayerId: CASH1981, source: 'pottery', value: 5,
    }))).toBeDefined()
  })

  it('sets one counter and writes a public log entry', () => {
    let state = unwrap(
      setCoinSource(firstCivGame(), {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'pottery',
        value: 3,
      }),
    )

    expect(findPlayer(state, CASH1981)?.stats.coinSources.pottery).toBe(3)
    const entry = state.log.at(-1)
    expect(entry?.publicLog).toBe('cash1981 set their coins on Pottery (I) to 3')
    expect(entry?.privateLog).toBe('')
  })

  it('has no limit on the Terrain counter: several printed coin squares each give 1', () => {
    const state = unwrap(
      setCoinSource(firstCivGame(), {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'terrain',
        value: 3,
      }),
    )
    expect(findPlayer(state, CASH1981)?.stats.coinSources.terrain).toBe(3)
  })

  it('lets one member set another member’s counter — shared bookkeeping', () => {
    const state = unwrap(
      setCoinSource(firstCivGame(), {
        editorPlayerId: CASH1981,
        targetPlayerId: KARANDRAS1,
        source: 'railroad',
        value: 1,
      }),
    )

    expect(findPlayer(state, KARANDRAS1)?.stats.coinSources.railroad).toBe(1)
    expect(findPlayer(state, CASH1981)?.stats.coinSources.railroad).toBe(0)
    expect(state.log.at(-1)?.publicLog).toBe(
      "cash1981 set Karandras1's coins on Railroad (III) to 1",
    )
  })

  it('accepts a source at its printed limit and refuses one above it', () => {
    const atLimit = unwrap(
      setCoinSource(firstCivGame(), {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'codeOfLaws',
        value: 4,
      }),
    )
    expect(findPlayer(atLimit, CASH1981)?.stats.coinSources.codeOfLaws).toBe(4)

    const error = unwrapErr(
      setCoinSource(firstCivGame(), {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'codeOfLaws',
        value: 5,
      }),
    )
    expect(error).toEqual({ kind: 'INVALID_COIN_VALUE', value: 5, max: 4 })
  })

  it('refuses a second coin on a one-coin source', () => {
    const error = unwrapErr(
      setCoinSource(firstCivGame(), {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'bank',
        value: 2,
      }),
    )
    expect(error).toEqual({ kind: 'COIN_SOURCE_NOT_EDITABLE', source: 'bank' })
  })

  it('has no limit on the Sheet pile or Panama Canal', () => {
    const base = firstCivGame()
    const area = wondersArea(base.board)
    const placed = unwrap(placePiece(base, {
      playerId: CASH1981, assetId: 'wonders/panamacanal', x: area.x + 20, y: area.y + 40,
    }))
    const piece = placed.board.pieces.at(-1)
    if (piece === undefined) throw new Error('Panama Canal should be on the board')
    const owned = unwrap(setWonderOwner(placed, { playerId: CASH1981, pieceId: piece.id, ownerId: CASH1981 }))
    let state = unwrap(
      setCoinSource(owned, {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'sheet',
        value: 12,
      }),
    )
    state = unwrap(
      setCoinSource(state, {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'panamaCanal',
        value: 9,
      }),
    )

    expect(findPlayer(state, CASH1981)?.stats.coinSources.sheet).toBe(12)
    expect(state.board.pieces.find((candidate) => candidate.id === piece.id)?.coinTokens).toBe(9)
    const owner = findPlayer(state, CASH1981)
    if (owner === undefined) throw new Error('Cash should be a player')
    expect(totalCoins(coinSourcesOf(state, owner))).toBe(21)
  })

  it('adds Education as a zero-starting technology coin source with Internet capacity', () => {
    const selected = unwrap(chooseTech(firstCivGame(), { playerId: CASH1981, techName: 'Education' }))
    expect(findPlayer(selected, CASH1981)?.stats.coinSources.education).toBe(0)
    expect(unwrapErr(setCoinSource(selected, {
      editorPlayerId: CASH1981, targetPlayerId: CASH1981, source: 'education', value: 1,
    }))).toEqual({ kind: 'COIN_SOURCE_NOT_EDITABLE', source: 'education' })
    const revealed = unwrap(revealTech(selected, { playerId: CASH1981, techName: 'Education' }))
    expect(unwrapErr(setCoinSource(revealed, {
      editorPlayerId: CASH1981, targetPlayerId: CASH1981, source: 'education', value: 5,
    }))).toMatchObject({ kind: 'INVALID_COIN_VALUE', max: 4 })
    const area = wondersArea(revealed.board)
    const placed = unwrap(placePiece(revealed, {
      playerId: CASH1981, assetId: 'wonders/internet', x: area.x + 20, y: area.y + 40,
    }))
    const internet = placed.board.pieces.at(-1)
    if (internet === undefined) throw new Error('The Internet should be on the board')
    const owned = unwrap(setWonderOwner(placed, { playerId: CASH1981, pieceId: internet.id, ownerId: CASH1981 }))
    expect(unwrap(setCoinSource(owned, {
      editorPlayerId: CASH1981, targetPlayerId: CASH1981, source: 'education', value: 6,
    }))).toBeDefined()
  })

  it('clears Education coins when the technology is removed', () => {
    let state = unwrap(chooseTech(firstCivGame(), { playerId: CASH1981, techName: 'Education' }))
    state = unwrap(revealTech(state, { playerId: CASH1981, techName: 'Education' }))
    state = unwrap(setCoinSource(state, {
      editorPlayerId: CASH1981, targetPlayerId: CASH1981, source: 'education', value: 4,
    }))
    state = unwrap(removeTech(state, { playerId: CASH1981, techName: 'Education' }))
    expect(findPlayer(state, CASH1981)?.stats.coinSources.education).toBe(0)
  })

  it('does not project a hidden Education coin counter', () => {
    const chosen = unwrap(chooseTech(firstCivGame(), { playerId: CASH1981, techName: 'Education' }))
    const tampered = {
      ...chosen,
      players: chosen.players.map((player) =>
        player.playerId === CASH1981
          ? { ...player, stats: { ...player.stats, coinSources: { ...player.stats.coinSources, education: 3 } } }
          : player,
      ),
    }
    const projected = toPlayerView(tampered, CASH1981).you
    expect(projected?.stats.coinSources.education).toBe(0)
    if (projected === null) throw new Error('Cash should see their own status')
    expect(totalCoins(projected.stats.coinSources)).toBe(0)
    const opponentView = toPlayerView(tampered, KARANDRAS1).opponents.find(
      (opponent) => opponent.playerId === CASH1981,
    )
    if (opponentView === undefined) throw new Error('Karandras should see Cash as an opponent')
    expect(opponentView.stats.coinSources.education).toBe(0)
    expect(totalCoins(opponentView.stats.coinSources)).toBe(0)
  })

  it('moves a legacy Panama balance onto the currently owned wonder once', () => {
    const state = firstCivGame()
    const area = wondersArea(state.board)
    const placed = unwrap(placePiece(state, {
      playerId: CASH1981, assetId: 'wonders/panamacanal', x: area.x + 20, y: area.y + 40,
    }))
    const canal = placed.board.pieces.at(-1)
    if (canal === undefined) throw new Error('Panama Canal should be on the board')
    const owned = unwrap(setWonderOwner(placed, { playerId: CASH1981, pieceId: canal.id, ownerId: CASH1981 }))
    const legacy = {
      ...owned,
      players: owned.players.map((player) =>
        player.playerId === CASH1981
          ? { ...player, stats: { ...player.stats, coinSources: { ...player.stats.coinSources, panamaCanal: 3 } } }
          : player,
      ),
    }

    const migrated = migrateGameState(legacy)
    expect(migrated.board.pieces.find((piece) => piece.id === canal.id)?.coinTokens).toBe(3)
    expect(migrateGameState(migrated)).toEqual(migrated)
  })

  it('does not copy legacy Panama coins onto another marker when scoped coins already exist', () => {
    const base = firstCivGame()
    const area = wondersArea(base.board)
    const first = unwrap(placePiece(base, {
      playerId: CASH1981, assetId: 'wonders/panamacanal', x: area.x + 20, y: area.y + 40,
    }))
    const firstCanal = first.board.pieces.at(-1)
    if (firstCanal === undefined) throw new Error('Panama Canal should be on the board')
    const second = unwrap(placePiece(first, {
      playerId: CASH1981, assetId: 'wonders/panamacanal', x: area.x + 120, y: area.y + 40,
    }))
    const secondCanal = second.board.pieces.at(-1)
    if (secondCanal === undefined) throw new Error('second Panama marker should be on the board')
    const owned = unwrap(setWonderOwner(second, { playerId: CASH1981, pieceId: firstCanal.id, ownerId: CASH1981 }))
    const legacy = {
      ...owned,
      board: {
        ...owned.board,
        pieces: owned.board.pieces.map((piece) =>
          piece.id === firstCanal.id ? { ...piece, coinTokens: 2 } : piece,
        ),
      },
      players: owned.players.map((player) =>
        player.playerId === CASH1981
          ? { ...player, stats: { ...player.stats, coinSources: { ...player.stats.coinSources, panamaCanal: 3 } } }
          : player,
      ),
    }

    const migrated = migrateGameState(legacy)
    expect(migrated.board.pieces.find((piece) => piece.id === firstCanal.id)?.coinTokens).toBe(2)
    expect(migrated.board.pieces.find((piece) => piece.id === secondCanal.id)?.coinTokens).toBe(0)
  })

  it('undoes and replays Panama token edits with the wonder history', () => {
    const base = firstCivGame()
    const area = wondersArea(base.board)
    const placed = unwrap(placePiece(base, {
      playerId: CASH1981, assetId: 'wonders/panamacanal', x: area.x + 20, y: area.y + 40,
    }))
    const canal = placed.board.pieces.at(-1)
    if (canal === undefined) throw new Error('Panama Canal should be on the board')
    const owned = unwrap(setWonderOwner(placed, { playerId: CASH1981, pieceId: canal.id, ownerId: CASH1981 }))
    const counted = unwrap(setCoinSource(owned, {
      editorPlayerId: CASH1981, targetPlayerId: CASH1981, source: 'panamaCanal', value: 2,
    }))

    const undone = unwrap(undoLastBoardChange(counted, CASH1981))
    expect(undone.board.pieces.find((piece) => piece.id === canal.id)?.coinTokens ?? 0).toBe(0)
    const redone = unwrap(redoLastBoardChange(undone, CASH1981))
    expect(redone.board.pieces.find((piece) => piece.id === canal.id)?.coinTokens).toBe(2)
  })

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses an invalid count: %s',
    (value) => {
      const error = unwrapErr(
        setCoinSource(firstCivGame(), {
          editorPlayerId: CASH1981,
          targetPlayerId: CASH1981,
          source: 'sheet',
          value,
        }),
      )
      expect(error).toEqual({ kind: 'INVALID_COIN_VALUE', value, max: null })
    },
  )

  it('refuses a source outside the reference sheet', () => {
    const error = unwrapErr(
      setCoinSource(firstCivGame(), {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'fame',
        value: 1,
      }),
    )
    expect(error).toEqual({ kind: 'UNKNOWN_COIN_SOURCE', source: 'fame' })
  })

  it('refuses an editor or a target who is not a member of the game', () => {
    const editor = unwrapErr(
      setCoinSource(firstCivGame(), {
        editorPlayerId: 'not-a-player',
        targetPlayerId: CASH1981,
        source: 'sheet',
        value: 1,
      }),
    )
    expect(editor.kind).toBe('NO_ACCESS')

    const target = unwrapErr(
      setCoinSource(firstCivGame(), {
        editorPlayerId: CASH1981,
        targetPlayerId: 'not-a-player',
        source: 'sheet',
        value: 1,
      }),
    )
    expect(target.kind).toBe('NO_ACCESS')
  })

  it('changes only the named counter', () => {
    let state = unwrap(
      setCoinSource(firstCivGame(), {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'codeOfLaws',
        value: 2,
      }),
    )
    state = unwrap(
      setCoinSource(state, {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'sheet',
        value: 1,
      }),
    )

    expect(findPlayer(state, CASH1981)?.stats.coinSources).toEqual({
      ...EMPTY_COIN_SOURCES,
      codeOfLaws: 2,
      sheet: 1,
    })
  })
})

describe('a counter does not outlive its source (issue #158)', () => {
  it('clears a tech’s counter when the tech is removed, and keeps the others', () => {
    let state = unwrap(
      chooseTech(firstCivGame(), { playerId: CASH1981, techName: 'Code of Laws' }),
    )
    state = unwrap(
      setCoinSource(state, {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'codeOfLaws',
        value: 3,
      }),
    )
    state = unwrap(
      setCoinSource(state, {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'sheet',
        value: 2,
      }),
    )

    state = unwrap(removeTech(state, { playerId: CASH1981, techName: 'Code of Laws' }))

    expect(findPlayer(state, CASH1981)?.stats.coinSources).toEqual({
      ...EMPTY_COIN_SOURCES,
      sheet: 2,
    })
  })

  it('leaves every counter alone when the removed tech has no coin source', () => {
    let state = unwrap(chooseTech(firstCivGame(), { playerId: CASH1981, techName: 'Navy' }))
    state = unwrap(
      setCoinSource(state, {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'bureaucracy',
        value: 1,
      }),
    )

    state = unwrap(removeTech(state, { playerId: CASH1981, techName: 'Navy' }))

    expect(findPlayer(state, CASH1981)?.stats.coinSources.bureaucracy).toBe(1)
  })

  it('clears the Organized Religion counter when the policy is removed', () => {
    const game = firstCivGame()
    const policy = game.socialPolicies.find(
      (candidate) => candidate.name === 'Organized Religion',
    )
    if (policy === undefined) throw new Error('Organized Religion is missing from the data set')

    let state = unwrap(chooseSocialPolicy(game, { playerId: CASH1981, name: policy.name }))
    state = unwrap(
      setCoinSource(state, {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'organizedReligion',
        value: 1,
      }),
    )
    state = unwrap(
      setCoinSource(state, {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'terrain',
        value: 1,
      }),
    )

    state = unwrap(removeSocialPolicy(state, { playerId: CASH1981, name: policy.name }))

    expect(findPlayer(state, CASH1981)?.stats.coinSources).toEqual({
      ...EMPTY_COIN_SOURCES,
      terrain: 1,
    })
  })

  it('clears the Democracy (Govt) counter when the government leaves Democracy', () => {
    let state = unwrap(
      setPlayerGovernment(firstCivGame(), {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        government: 'Democracy',
      }),
    )
    state = unwrap(
      setCoinSource(state, {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'democracyGovernment',
        value: 1,
      }),
    )
    state = unwrap(
      setCoinSource(state, {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'terrain',
        value: 1,
      }),
    )

    state = unwrap(
      setPlayerGovernment(state, {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        government: 'Monarchy',
      }),
    )

    expect(findPlayer(state, CASH1981)?.stats.coinSources).toEqual({
      ...EMPTY_COIN_SOURCES,
      terrain: 1,
    })
  })

  it('does not touch another player’s counters when a source is removed', () => {
    let state = unwrap(chooseTech(firstCivGame(), { playerId: CASH1981, techName: 'Pottery' }))
    state = unwrap(
      setCoinSource(state, {
        editorPlayerId: CASH1981,
        targetPlayerId: KARANDRAS1,
        source: 'pottery',
        value: 2,
      }),
    )

    state = unwrap(removeTech(state, { playerId: CASH1981, techName: 'Pottery' }))

    expect(findPlayer(state, CASH1981)?.stats.coinSources.pottery).toBe(0)
    expect(findPlayer(state, KARANDRAS1)?.stats.coinSources.pottery).toBe(2)
  })

  it('adds no log line of its own when a removal clears a counter', () => {
    let state = unwrap(chooseTech(firstCivGame(), { playerId: CASH1981, techName: 'Pottery' }))
    state = unwrap(
      setCoinSource(state, {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'pottery',
        value: 1,
      }),
    )
    const afterCoinLog = state.log.length

    state = unwrap(removeTech(state, { playerId: CASH1981, techName: 'Pottery' }))

    expect(state.log.length).toBe(afterCoinLog + 1)
  })
})

describe('coin sources in old saves', () => {
  it('fills a source that did not exist when the game was saved', () => {
    const original = firstCivGame()
    const partial: Record<string, number> = { ...EMPTY_COIN_SOURCES }
    delete partial['sheet']
    const older = {
      ...original,
      players: original.players.map((player) => ({
        ...player,
        stats: { ...player.stats, coinSources: partial },
      })),
    } as unknown as GameState

    expect(findPlayer(migrateGameState(older), CASH1981)?.stats.coinSources).toEqual(
      EMPTY_COIN_SOURCES,
    )
  })
})

describe('coins given when a card is revealed', () => {
  const coinsOf = (state: GameState, playerId = CASH1981) =>
    findPlayer(state, playerId)?.stats.coinSources

  const chooseOrganizedReligion = (state: GameState): GameState =>
    unwrap(chooseSocialPolicy(state, { playerId: CASH1981, name: 'Organized Religion' }))

  const setGovernment = (
    state: GameState,
    government: 'Anarchy' | 'Democracy' | 'Monarchy',
  ): GameState =>
    unwrap(
      setPlayerGovernment(state, {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        government,
      }),
    )

  const setOrganizedReligion = (state: GameState, value: number): GameState =>
    unwrap(
      setCoinSource(state, {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'organizedReligion',
        value,
      }),
    )

  it('starts the flat 1-coin sources at 1 and every other source at 0', () => {
    const flat = [
      'civilService',
      'bureaucracy',
      'railroad',
      'computers',
      'democracyGovernment',
      'organizedReligion',
    ]
    for (const source of COIN_SOURCES) {
      expect(coinOnReveal(source.key), source.key).toBe(flat.includes(source.key) ? 1 : 0)
    }
  })

  it('sets Organized Religion to 1 when it is revealed, and not before', () => {
    let state = chooseOrganizedReligion(firstCivGame())
    expect(coinsOf(state)?.organizedReligion).toBe(0)

    state = unwrap(revealSocialPolicy(state, { playerId: CASH1981, name: 'Organized Religion' }))

    expect(coinsOf(state)).toEqual({ ...EMPTY_COIN_SOURCES, organizedReligion: 1 })
  })

  it('lets the player lower it to 0 and keeps it there when the policy is revealed again', () => {
    let state = chooseOrganizedReligion(firstCivGame())
    state = unwrap(revealSocialPolicy(state, { playerId: CASH1981, name: 'Organized Religion' }))
    state = setOrganizedReligion(state, 0)

    state = unwrap(revealSocialPolicy(state, { playerId: CASH1981, name: 'Organized Religion' }))

    expect(coinsOf(state)?.organizedReligion).toBe(0)
    expect(coinsOf(setOrganizedReligion(state, 1))?.organizedReligion).toBe(1)
  })

  it('does not give a coin to Natural Religion, its flipside', () => {
    let state = unwrap(
      chooseSocialPolicy(firstCivGame(), { playerId: CASH1981, name: 'Natural Religion' }),
    )
    state = unwrap(revealSocialPolicy(state, { playerId: CASH1981, name: 'Natural Religion' }))

    expect(coinsOf(state)).toEqual(EMPTY_COIN_SOURCES)
  })

  it('removes the Organized Religion coin completely with the policy', () => {
    let state = chooseOrganizedReligion(firstCivGame())
    state = unwrap(revealSocialPolicy(state, { playerId: CASH1981, name: 'Organized Religion' }))

    state = unwrap(removeSocialPolicy(state, { playerId: CASH1981, name: 'Organized Religion' }))

    expect(coinsOf(state)).toEqual(EMPTY_COIN_SOURCES)
  })

  it('starts a policy revealed under Anarchy at 0', () => {
    let state = setGovernment(chooseOrganizedReligion(firstCivGame()), 'Anarchy')

    state = unwrap(revealSocialPolicy(state, { playerId: CASH1981, name: 'Organized Religion' }))

    expect(coinsOf(state)?.organizedReligion).toBe(0)
  })

  it('sets Organized Religion to 0 under Anarchy and back to 1 when Anarchy ends', () => {
    let state = chooseOrganizedReligion(firstCivGame())
    state = unwrap(revealSocialPolicy(state, { playerId: CASH1981, name: 'Organized Religion' }))

    state = setGovernment(state, 'Anarchy')
    expect(coinsOf(state)?.organizedReligion).toBe(0)

    state = setGovernment(state, 'Monarchy')
    expect(coinsOf(state)?.organizedReligion).toBe(1)
  })

  it('does not give a hidden policy a coin when Anarchy ends', () => {
    let state = setGovernment(chooseOrganizedReligion(firstCivGame()), 'Anarchy')

    state = setGovernment(state, 'Monarchy')

    expect(coinsOf(state)).toEqual(EMPTY_COIN_SOURCES)
  })

  it('sets 1 when a policy chosen under Anarchy is revealed after Anarchy ends', () => {
    let state = setGovernment(chooseOrganizedReligion(firstCivGame()), 'Anarchy')
    state = setGovernment(state, 'Monarchy')
    expect(coinsOf(state)?.organizedReligion).toBe(0)

    state = unwrap(revealSocialPolicy(state, { playerId: CASH1981, name: 'Organized Religion' }))

    expect(coinsOf(state)?.organizedReligion).toBe(1)
  })

  it('does not give a coin without the policy when Anarchy ends', () => {
    let state = setGovernment(firstCivGame(), 'Anarchy')

    state = setGovernment(state, 'Monarchy')

    expect(coinsOf(state)).toEqual(EMPTY_COIN_SOURCES)
  })

  it('leaves the tech coins alone under Anarchy', () => {
    let state = unwrap(chooseTech(firstCivGame(), { playerId: CASH1981, techName: 'Bureaucracy' }))
    state = unwrap(revealTech(state, { playerId: CASH1981, techName: 'Bureaucracy' }))

    state = setGovernment(state, 'Anarchy')

    expect(coinsOf(state)?.bureaucracy).toBe(1)
  })

  it('sets Democracy (Govt) to 1 when the government becomes Democracy', () => {
    let state = setGovernment(firstCivGame(), 'Democracy')
    expect(coinsOf(state)?.democracyGovernment).toBe(1)

    state = unwrap(
      setCoinSource(state, {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'democracyGovernment',
        value: 0,
      }),
    )
    state = setGovernment(state, 'Democracy')
    expect(coinsOf(state)?.democracyGovernment).toBe(0)
  })

  it.each(['Civil Service', 'Bureaucracy', 'Railroad', 'Computers'])(
    'sets %s to 1 when the tech is revealed',
    (techName) => {
      const source = techCoinSource(techName)
      if (source === undefined) throw new Error(`${techName} has no coin source`)
      let state = unwrap(chooseTech(firstCivGame(), { playerId: CASH1981, techName }))
      expect(coinsOf(state)?.[source]).toBe(0)

      state = unwrap(revealTech(state, { playerId: CASH1981, techName }))

      expect(coinsOf(state)).toEqual({ ...EMPTY_COIN_SOURCES, [source]: 1 })
    },
  )

  it.each(['Code of Laws', 'Pottery', 'Democracy', 'Printing Press', 'Navy'])(
    'leaves %s at 0 when the tech is revealed',
    (techName) => {
      let state = unwrap(chooseTech(firstCivGame(), { playerId: CASH1981, techName }))
      state = unwrap(revealTech(state, { playerId: CASH1981, techName }))

      expect(coinsOf(state)).toEqual(EMPTY_COIN_SOURCES)
    },
  )

  it('removes a revealed tech coin completely with the tech', () => {
    let state = unwrap(chooseTech(firstCivGame(), { playerId: CASH1981, techName: 'Railroad' }))
    state = unwrap(revealTech(state, { playerId: CASH1981, techName: 'Railroad' }))

    state = unwrap(removeTech(state, { playerId: CASH1981, techName: 'Railroad' }))

    expect(coinsOf(state)).toEqual(EMPTY_COIN_SOURCES)
  })

  it('keeps a lowered tech counter when the tech is revealed a second time', () => {
    let state = unwrap(chooseTech(firstCivGame(), { playerId: CASH1981, techName: 'Computers' }))
    state = unwrap(revealTech(state, { playerId: CASH1981, techName: 'Computers' }))
    state = unwrap(
      setCoinSource(state, {
        editorPlayerId: CASH1981,
        targetPlayerId: CASH1981,
        source: 'computers',
        value: 0,
      }),
    )

    state = unwrap(revealTech(state, { playerId: CASH1981, techName: 'Computers' }))

    expect(coinsOf(state)?.computers).toBe(0)
  })

  it('only changes the counters of the player who reveals', () => {
    let state = chooseOrganizedReligion(firstCivGame())
    state = unwrap(revealSocialPolicy(state, { playerId: CASH1981, name: 'Organized Religion' }))
    state = setGovernment(state, 'Anarchy')

    expect(coinsOf(state, KARANDRAS1)).toEqual(EMPTY_COIN_SOURCES)
  })

  it('shows no coin for a hidden policy or tech in any other player’s view', () => {
    let state = chooseOrganizedReligion(firstCivGame())
    state = unwrap(chooseTech(state, { playerId: CASH1981, techName: 'Bureaucracy' }))

    const cash = toPlayerView(state, ITCHI).opponents.find(
      (opponent) => opponent.playerId === CASH1981,
    )

    expect(cash?.stats.coinSources).toEqual(EMPTY_COIN_SOURCES)
    expect(cash?.revealedSocialPolicies).toEqual([])
    expect(cash?.revealedTechs).toEqual([])
  })
})
