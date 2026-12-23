/**
 * Tests for the game part of `GameAction`.
 *
 * Java tested this through `GameResourceTest` over HTTP. These go straight at
 * the domain logic, naming the Java method each time.
 */

import { describe, expect, it } from 'vitest'

import { draw } from '../src/actions/draw.js'
import {
  allRevealedItems,
  endGame,
  joinGame,
  nextAvailableColor,
  startIfAllPlayers,
  withdrawFromGame,
} from '../src/actions/game.js'
import { discardItem, revealItem } from '../src/actions/player.js'
import { markPhasesDone, unmarkPhaseDone } from '../src/actions/turn.js'
import { START_PLAYER_ID, areaAt, mapTop, playerAreas, squareOf } from '../src/board.js'
import { createGame } from '../src/create-game.js'
import { itemName } from '../src/item.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState } from '../src/state.js'
import { availablePlayerColors, findPlayer, findPlayerByUsername, toPlayerView } from '../src/state.js'
import { startPlayerName, startPlayerOf, turnStatus } from '../src/turn.js'

import { CASH1981, KARANDRAS1, firstCivGame } from './fixture.js'

/** A game only the creator has joined, so it has not started. */
function newGameWithCreator(): GameState {
  return createGame({
    name: 'Fourth civ game',
    numOfPlayers: 4,
    seed: 'join',
    players: [
      { playerId: CASH1981, username: 'cash1981', color: 'Green', gameCreator: true },
    ],
  })
}

describe('createGame board geometry', () => {
  it('gives two-player games a 16 by 8 board, labelled A1 through P8', () => {
    // A two-player game is full width but half height: 16 columns, 8 rows.
    const state = createGame({ name: 'two-player', numOfPlayers: 2, seed: 'two-player' })

    expect(state.board.columns).toBe(16)
    expect(state.board.rows).toBe(8)

    const topLeft = {
      id: 'top-left',
      assetId: 'test',
      path: 'test.png',
      label: 'Test',
      category: 'marker' as const,
      x: 0,
      y: mapTop(state.board),
      width: 1,
      height: 1,
      rotation: 0 as const,
      placedBy: null,
    }
    const bottomRight = {
      ...topLeft,
      id: 'bottom-right',
      x: 15 * 94,
      y: mapTop(state.board) + 7 * 94,
    }

    expect(squareOf(state.board, topLeft)).toBe('A1')
    expect(squareOf(state.board, bottomRight)).toBe('P8')
  })

  it('gives four players the full 16 by 16 board', () => {
    const state = createGame({ name: 'standard-map', numOfPlayers: 4, seed: 'players-4' })

    expect(state.board.columns).toBe(16)
    expect(state.board.rows).toBe(16)
    expect(state.board.slots).toHaveLength(16)
  })

  // Three and five players get the stepped and holed maps the rulebooks draw;
  // their slots are pinned in `create-game.test.ts`.
})

describe('joinGame', () => {
  it('adds the player with the next free colour and logs it', () => {
    const state = unwrap(
      joinGame(newGameWithCreator(), { playerId: KARANDRAS1, username: 'Karandras1' }),
    )

    expect(state.players).toHaveLength(2)
    expect(findPlayer(state, KARANDRAS1)?.color).toBe('Yellow')
    expect(state.log.at(-1)?.publicLog).toBe(
      'System: Karandras1 joined the game and is playing color Yellow',
    )
  })

  it('respects a requested colour', () => {
    const state = unwrap(
      joinGame(newGameWithCreator(), {
        playerId: KARANDRAS1,
        username: 'Karandras1',
        color: 'Blue',
      }),
    )
    expect(findPlayer(state, KARANDRAS1)?.color).toBe('Blue')
  })

  it('rejects unsupported and occupied requested colours without changing state', () => {
    const before = newGameWithCreator()
    expect(unwrapErr(joinGame(before, {
      playerId: 'p-invalid', username: 'Invalid', color: 'Orange',
    }))).toEqual({ kind: 'INVALID_PLAYER_COLOR', color: 'Orange' })
    expect(unwrapErr(joinGame(before, {
      playerId: 'p-taken', username: 'Taken', color: 'Green',
    }))).toEqual({ kind: 'PLAYER_COLOR_TAKEN', color: 'Green' })
    expect(before.players).toHaveLength(1)
  })

  it('the same player cannot join twice', () => {
    const error = unwrapErr(
      joinGame(newGameWithCreator(), { playerId: CASH1981, username: 'cash1981' }),
    )
    expect(error).toEqual({ kind: 'ALREADY_JOINED', playerId: CASH1981 })
  })

  it('a full game turns further players away', () => {
    const error = unwrapErr(joinGame(firstCivGame(), { playerId: 'newcomer', username: 'Newcomer' }))
    expect(error).toEqual({ kind: 'GAME_IS_FULL', numOfPlayers: 4 })
  })

  it('the last player starts the game', () => {
    let state = newGameWithCreator()
    for (const [index, username] of ['Karandras1', 'Itchi', 'Chul'].entries()) {
      state = unwrap(joinGame(state, { playerId: `p${index}`, username }))
    }

    expect(state.players).toHaveLength(4)
    expect(state.players.filter((player) => player.yourTurn)).toHaveLength(1)
    expect(state.players.map((player) => player.playernumber).sort()).toEqual([1, 2, 3, 4])
    expect(state.log.some((e) => e.publicLog.includes('Game has now started'))).toBe(true)
    expect(state.log.some((e) => e.publicLog.includes('player is'))).toBe(true)
  })

  it('a new player takes over the hand of someone who withdrew', () => {
    // Java: joinGame took withdrawnPlayers.remove(0) and rewrote the log
    let state = unwrap(draw(firstCivGame(), { playerId: CASH1981, sheetName: 'HUTS' }))
    const handSize = findPlayer(state, CASH1981)?.items.length

    state = unwrap(withdrawFromGame(state, KARANDRAS1))
    expect(state.withdrawnPlayers).toHaveLength(1)

    state = unwrap(joinGame(state, { playerId: 'newcomer', username: 'Newcomer' }))

    expect(state.withdrawnPlayers).toHaveLength(0)
    expect(findPlayer(state, 'newcomer')?.username).toBe('Newcomer')
    // Karandras1 held no items, so the hand is empty, but the colour follows
    expect(findPlayer(state, 'newcomer')?.color).toBe('Red')
    // The log entries of whoever withdrew are rewritten
    expect(state.log.some((entry) => entry.username === 'Karandras1')).toBe(false)
    // cash1981's hand is untouched
    expect(findPlayer(state, CASH1981)?.items).toHaveLength(handSize ?? 0)
  })

  it('keeps the withdrawn hand color and rejects a different requested color', () => {
    const state = unwrap(withdrawFromGame(firstCivGame(), KARANDRAS1))
    expect(unwrapErr(joinGame(state, {
      playerId: 'replacement', username: 'Replacement', color: 'Blue',
    }))).toEqual({ kind: 'WITHDRAWN_PLAYER_COLOR_MISMATCH', color: 'Red' })
    expect(state.withdrawnPlayers).toHaveLength(1)
    const replacement = unwrap(joinGame(state, {
      playerId: 'replacement', username: 'Replacement', color: 'Red',
    }))
    expect(findPlayer(replacement, 'replacement')?.color).toBe('Red')
  })

  it('allows picking any untaken color when taking a withdrawn seat before the game starts', () => {
    const waiting = unwrap(joinGame(newGameWithCreator(), {
      playerId: KARANDRAS1, username: 'Karandras1', color: 'Blue',
    }))
    const numOfPlayers3 = { ...waiting, numOfPlayers: 3 }
    const withdrawn = unwrap(withdrawFromGame(numOfPlayers3, KARANDRAS1))
    expect(unwrapErr(joinGame(withdrawn, {
      playerId: 'taken', username: 'Taken', color: 'Green',
    }))).toEqual({ kind: 'PLAYER_COLOR_TAKEN', color: 'Green' })
    const replacement = unwrap(joinGame(withdrawn, {
      playerId: 'replacement', username: 'Replacement', color: 'Red',
    }))
    expect(findPlayer(replacement, 'replacement')?.color).toBe('Red')
  })

  it('does not hand the withdrawn player\'s private note to the replacement', () => {
    const noted = (state: GameState, playerId: string): GameState => ({
      ...state,
      players: state.players.map((player) =>
        player.playerId === playerId ? { ...player, gamenote: 'my secret plan' } : player,
      ),
    })

    // After the start, where the colour is locked
    const started = unwrap(withdrawFromGame(noted(firstCivGame(), KARANDRAS1), KARANDRAS1))
    expect(started.withdrawnPlayers[0]?.gamenote).toBe('my secret plan')
    const startedReplacement = unwrap(joinGame(started, { playerId: 'replacement', username: 'Replacement' }))
    expect(findPlayer(startedReplacement, 'replacement')?.gamenote).toBeNull()
    expect(JSON.stringify(toPlayerView(startedReplacement, 'replacement'))).not.toContain('my secret plan')

    // Before the start, where the colour may change
    const waiting = createGame({
      name: 'Waiting note',
      numOfPlayers: 3,
      seed: 'waiting-note',
      players: [
        { playerId: CASH1981, username: 'cash1981', color: 'Green', gameCreator: true },
        { playerId: KARANDRAS1, username: 'Karandras1', color: 'Blue' },
      ],
    })
    const left = unwrap(withdrawFromGame(noted(waiting, KARANDRAS1), KARANDRAS1))
    const waitingReplacement = unwrap(joinGame(left, { playerId: 'replacement', username: 'Replacement', color: 'Red' }))
    expect(findPlayer(waitingReplacement, 'replacement')?.gamenote).toBeNull()
  })

  describe('taking a withdrawn seat before the game starts', () => {
    /** Three of four seats filled, so the game is still waiting for its last player. */
    function waitingGame(): GameState {
      return createGame({
        name: 'Waiting game',
        numOfPlayers: 4,
        seed: 'waiting-withdraw',
        players: [
          { playerId: CASH1981, username: 'cash1981', color: 'Green', gameCreator: true },
          { playerId: KARANDRAS1, username: 'Karandras1', color: 'Blue' },
          { playerId: 'third', username: 'Third', color: 'Yellow' },
        ],
      })
    }

    it('keeps the withdrawn color when no color is asked for and it is still free', () => {
      const withdrawn = unwrap(withdrawFromGame(waitingGame(), KARANDRAS1))
      const replacement = unwrap(joinGame(withdrawn, { playerId: 'replacement', username: 'Replacement' }))
      expect(findPlayer(replacement, 'replacement')?.color).toBe('Blue')
    })

    it('falls back to the next available color when the withdrawn color was taken meanwhile', () => {
      let state = unwrap(withdrawFromGame(waitingGame(), KARANDRAS1))
      state = unwrap(withdrawFromGame(state, 'third'))
      // The first replacement fills Karandras1's seat but picks the color Third left behind
      state = unwrap(joinGame(state, { playerId: 'first', username: 'First', color: 'Yellow' }))
      const second = unwrap(joinGame(state, { playerId: 'second', username: 'Second' }))
      const color = findPlayer(second, 'second')?.color
      expect(color).not.toBe('Yellow')
      expect(color).toBe(nextAvailableColor(state))
    })

    it('offers exactly the colors joinGame accepts', () => {
      const withdrawn = unwrap(withdrawFromGame(waitingGame(), KARANDRAS1))
      const offered = availablePlayerColors(withdrawn)
      expect(offered).toEqual(expect.arrayContaining(['Blue', 'Red', 'Purple']))
      expect(offered).not.toContain('Green')
      expect(offered).not.toContain('Yellow')
      for (const color of offered) {
        expect(joinGame(withdrawn, { playerId: 'replacement', username: 'Replacement', color }).ok).toBe(true)
      }
    })

    it('keeps the withdrawn color once a civilization was revealed, so its leader marker is still found', () => {
      const drawn = unwrap(draw(waitingGame(), { playerId: KARANDRAS1, sheetName: 'CIV', confirmedOutOfTurn: true }))
      const civ = findPlayer(drawn, KARANDRAS1)?.items.find((item) => item.kind === 'civ')
      if (civ?.kind !== 'civ') throw new Error('no civ in the hand')
      const revealed = unwrap(
        revealItem(drawn, { playerId: KARANDRAS1, sheetName: 'CIV', itemNumber: civ.itemNumber }),
      )
      const withdrawn = unwrap(withdrawFromGame(revealed, KARANDRAS1))

      expect(availablePlayerColors(withdrawn)).toEqual(['Blue'])
      expect(unwrapErr(joinGame(withdrawn, {
        playerId: 'replacement', username: 'Replacement', color: 'Red',
      }))).toEqual({ kind: 'WITHDRAWN_PLAYER_COLOR_MISMATCH', color: 'Blue' })
      const replacement = unwrap(joinGame(withdrawn, { playerId: 'replacement', username: 'Replacement' }))
      expect(findPlayer(replacement, 'replacement')?.color).toBe('Blue')
    })

    it('keeps the withdrawn color when the withdrawn player placed a piece on the board', () => {
      const withdrawn = unwrap(withdrawFromGame(waitingGame(), KARANDRAS1))
      const withPiece = {
        ...withdrawn,
        board: {
          ...withdrawn.board,
          pieces: [
            ...withdrawn.board.pieces,
            {
              id: 'placed-by-withdrawn', assetId: 'test', path: 'test.png', label: 'Test',
              category: 'marker' as const, x: 0, y: 0, width: 1, height: 1, rotation: 0 as const,
              placedBy: KARANDRAS1,
            },
          ],
        },
      }
      expect(availablePlayerColors(withPiece)).toEqual(['Blue'])
      expect(unwrapErr(joinGame(withPiece, {
        playerId: 'replacement', username: 'Replacement', color: 'Red',
      }))).toEqual({ kind: 'WITHDRAWN_PLAYER_COLOR_MISMATCH', color: 'Blue' })
    })
  })
})

describe('nextAvailableColor', () => {
  it('follows the order Green, Yellow, Purple, Red, Blue', () => {
    let state = createGame({ name: 'colors', numOfPlayers: 5, seed: 'colors', players: [] })
    const picked: string[] = []

    for (let i = 0; i < 5; i++) {
      const color = nextAvailableColor(state)
      if (color === undefined) throw new Error('no color')
      picked.push(color)
      state = unwrap(joinGame(state, { playerId: `p${i}`, username: `P${i}`, color }))
    }

    expect(picked).toEqual(['Green', 'Yellow', 'Purple', 'Red', 'Blue'])
  })

  it('gives undefined once all five are taken', () => {
    let state = createGame({ name: 'colors', numOfPlayers: 6, seed: 'colors', players: [] })
    for (let i = 0; i < 5; i++) {
      state = unwrap(joinGame(state, { playerId: `p${i}`, username: `P${i}` }))
    }
    expect(nextAvailableColor(state)).toBeUndefined()
  })
})

describe('startIfAllPlayers', () => {
  it('does nothing when the game is already under way', () => {
    const before = firstCivGame()
    expect(startIfAllPlayers(before)).toBe(before)
  })

  it('does nothing while players are still missing', () => {
    const before = newGameWithCreator()
    expect(startIfAllPlayers(before)).toBe(before)
  })

  describe('the start player marker in turn 1', () => {
    const fullGame = (): GameState => {
      let state = createGame({
        name: 'Two player game',
        numOfPlayers: 2,
        seed: 'start-marker',
        players: [{ playerId: CASH1981, username: 'cash1981', color: 'Green', gameCreator: true }],
      })
      expect(state.board.pieces.some((piece) => piece.assetId === START_PLAYER_ID)).toBe(false)
      state = unwrap(joinGame(state, { playerId: KARANDRAS1, username: 'Karandras1' }))
      return state
    }

    it('puts it in the first player\'s area when the last seat is filled', () => {
      const state = fullGame()
      const first = state.players.find((player) => player.playernumber === 1)
      const markers = state.board.pieces.filter((piece) => piece.assetId === START_PLAYER_ID)

      expect(markers).toHaveLength(1)
      const [piece] = markers
      if (piece === undefined || first === undefined) throw new Error('no marker or first player')
      const area = areaAt(
        playerAreas(state.board, state.players),
        piece.x + piece.width / 2,
        piece.y + piece.height / 2,
      )
      expect(area?.playerId).toBe(first.playerId)
      expect(startPlayerOf(state)?.playerId).toBe(first.playerId)
      expect(state.startPlayerId).toBe(first.playerId)
      expect(state.turnStarters).toEqual({ 1: first.username })
      // A board history entry in the System's name, like the civilization tile seating at start
      const entry = state.board.history.at(-1)
      expect(entry?.change.kind).toBe('place')
      expect(entry?.playerId).toBe('System')
    })

    it('places nothing while a seat is still open', () => {
      const state = newGameWithCreator()
      expect(state.board.pieces.some((piece) => piece.assetId === START_PLAYER_ID)).toBe(false)
      expect(state.startPlayerId).toBeNull()
    })

    it('leaves turn 2 to rotate it to the second seat, as before', () => {
      const state = fullGame()
      const second = state.players.find((player) => player.playernumber === 2)
      const turn2 = unwrap(
        markPhasesDone(
          unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'RESEARCH', at: 't' })),
          { playerId: KARANDRAS1, turnNumber: 1, upToPhase: 'RESEARCH', at: 't' },
        ),
      )
      expect(startPlayerOf(turn2)?.playerId).toBe(second?.playerId)
      expect(turn2.board.pieces.filter((piece) => piece.assetId === START_PLAYER_ID)).toHaveLength(1)
    })

    it('keeps naming the first player as the starter of turn 1 after turn 2 has started and Research is reopened', () => {
      const state = fullGame()
      const first = state.players.find((player) => player.playernumber === 1)
      let next = unwrap(markPhasesDone(state, { playerId: CASH1981, turnNumber: 1, upToPhase: 'RESEARCH', at: 't' }))
      next = unwrap(markPhasesDone(next, { playerId: KARANDRAS1, turnNumber: 1, upToPhase: 'RESEARCH', at: 't' }))
      expect(turnStatus(next).currentTurn).toBe(2)

      next = unwrap(unmarkPhaseDone(next, { playerId: KARANDRAS1, turnNumber: 1, phase: 'RESEARCH' }))

      expect(turnStatus(next).currentTurn).toBe(1)
      expect(startPlayerName(next, 1)).toBe(first?.username)
      expect(startPlayerName(next, 1)).not.toBe(startPlayerOf(next)?.username)
    })
  })
})

describe('withdrawFromGame', () => {
  it('moves the player to withdrawnPlayers and logs it', () => {
    const state = unwrap(withdrawFromGame(firstCivGame(), KARANDRAS1))

    expect(state.players).toHaveLength(3)
    expect(state.withdrawnPlayers.map((player) => player.username)).toEqual(['Karandras1'])
    expect(state.log.at(-1)?.publicLog).toBe('Karandras1 withdrew from game')
  })

  it('the game creator passes the role on and does not leave it on the withdrawn seat', () => {
    const withdrawn = unwrap(withdrawFromGame(firstCivGame(), CASH1981))

    expect(withdrawn.players.filter((player) => player.gameCreator)).toHaveLength(1)
    expect(withdrawn.withdrawnPlayers[0]?.gameCreator).toBe(false)
    expect(withdrawn.log.some((entry) => entry.publicLog.includes('Is now game creator'))).toBe(true)

    const rejoined = unwrap(joinGame(withdrawn, { playerId: 'newcomer', username: 'Newcomer' }))
    expect(findPlayer(rejoined, 'newcomer')?.gameCreator).toBe(false)
    expect(rejoined.players.filter((player) => player.gameCreator)).toHaveLength(1)

    // Even a saved game whose withdrawnPlayers entry still carried gameCreator: true clears it on join
    const legacyWithdrawn = {
      ...withdrawn,
      withdrawnPlayers: withdrawn.withdrawnPlayers.map((entry) => ({ ...entry, gameCreator: true })),
    }
    const legacyRejoined = unwrap(joinGame(legacyWithdrawn, { playerId: 'newcomer', username: 'Newcomer' }))
    expect(findPlayer(legacyRejoined, 'newcomer')?.gameCreator).toBe(false)
    expect(legacyRejoined.players.filter((player) => player.gameCreator)).toHaveLength(1)
  })

  it('the last player, being the creator, has to end the game instead', () => {
    const error = unwrapErr(withdrawFromGame(newGameWithCreator(), CASH1981))
    expect(error).toEqual({ kind: 'GAME_CREATOR_MUST_END_GAME', playerId: CASH1981 })
  })

  it('a player outside the game is refused', () => {
    const error = unwrapErr(withdrawFromGame(firstCivGame(), 'outsider'))
    expect(error).toEqual({ kind: 'NO_ACCESS', playerId: 'outsider' })
  })
})

describe('endGame', () => {
  it('the game creator ends the game with a winner', () => {
    const state = unwrap(
      endGame(firstCivGame(), { playerId: CASH1981, username: 'cash1981', winner: 'Itchi' }),
    )

    expect(state.active).toBe(false)
    expect(state.winner).toBe('Itchi')
    expect(state.log.some((e) => e.publicLog.includes('Itchi won the game'))).toBe(true)
    expect(state.log.at(-1)?.publicLog).toBe('System: cash1981 Ended this game')
  })

  it('can be ended without a winner', () => {
    const state = unwrap(endGame(firstCivGame(), { playerId: CASH1981, username: 'cash1981' }))
    expect(state.active).toBe(false)
    expect(state.winner).toBeNull()
  })

  it('only the game creator can end it', () => {
    const error = unwrapErr(
      endGame(firstCivGame(), { playerId: KARANDRAS1, username: 'Karandras1' }),
    )
    expect(error).toEqual({ kind: 'ONLY_GAME_CREATOR_CAN_END_GAME', playerId: KARANDRAS1 })
  })

  it('admin can end a game without being in it', () => {
    const state = unwrap(endGame(firstCivGame(), { playerId: 'admin-id', username: 'admin', admin: true }))
    expect(state.active).toBe(false)
  })

  it('a winner who is not in the game is refused', () => {
    const error = unwrapErr(
      endGame(firstCivGame(), { playerId: CASH1981, username: 'cash1981', winner: 'Unknown' }),
    )
    expect(error).toEqual({ kind: 'PLAYER_NOT_FOUND', playerId: 'Unknown' })
    expect(findPlayerByUsername(firstCivGame(), 'Unknown')).toBeUndefined()
  })
})

/** Java: `GameAction.getAllRevealedItems` — what the iframe spreadsheet showed. */
describe('allRevealedItems', () => {
  it('is empty in a freshly started game', () => {
    expect(allRevealedItems(firstCivGame())).toHaveLength(0)
  })

  it('holds discarded and revealed items, but not hidden ones', () => {
    let state = firstCivGame()
    state = unwrap(draw(state, { playerId: CASH1981, sheetName: 'HUTS' }))
    state = unwrap(draw(state, { playerId: CASH1981, sheetName: 'CULTURE_1' }))

    const hut = findPlayer(state, CASH1981)?.items.find((item) => item.sheetName === 'HUTS')
    const card = findPlayer(state, CASH1981)?.items.find(
      (item) => item.sheetName === 'CULTURE_1',
    )
    if (hut === undefined || card === undefined) throw new Error('missing items')

    state = unwrap(
      revealItem(state, { playerId: CASH1981, sheetName: 'HUTS', itemNumber: hut.itemNumber }),
    )
    state = unwrap(
      discardItem(state, {
        playerId: CASH1981,
        sheetName: 'CULTURE_1',
        itemNumber: card.itemNumber,
        name: itemName(card),
      }),
    )

    const revealed = allRevealedItems(state)
    expect(revealed.map((item) => item.id).sort()).toEqual([hut.id, card.id].sort())
  })
})
