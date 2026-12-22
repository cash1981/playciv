/**
 * A Great Person killed by Mass or Wholesale Defection (issue #470): the marker dies and its owner discards a card (Fame
 * and Fortune p. 12), but only once every opponent who was asked has declined to cancel. Also the marker a drawn Great
 * Person brings and the squares it may be placed on (issue #474).
 */

import { describe, expect, it } from 'vitest'

import { movePiece, placePiece, undoLastBoardChange } from '../src/actions/board.js'
import { draw } from '../src/actions/draw.js'
import { discardItem } from '../src/actions/player.js'
import { withdrawFromGame, revealedFeed } from '../src/actions/game.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { performAssistedAction } from '../src/assisted.js'
import { defectionSquaresOf } from '../src/culture-defection.js'
import { findBoardAsset, mapTop, slotOrigin, SQUARE_SIZE } from '../src/board.js'
import { applyCancellation } from '../src/cancellation.js'
import { greatPersonMarkerAssetId } from '../src/great-person-effects.js'
import { discardKilledCard, passKillCancel } from '../src/great-person-kill.js'
import { unwrap, unwrapErr } from '../src/result.js'
import { toPlayerView, toPublicLog } from '../src/state.js'
import type { GreatPersonItem } from '../src/item.js'
import type { GameState, Playerhand } from '../src/state.js'

import { withCardInHand } from './assisted-fixture.js'
import { coverMap } from './cover-map.js'
import { CASH1981 as RED, CHUL, ITCHI, KARANDRAS1 as BLUE, firstCivGame } from './fixture.js'

const AT = '2026-12-22T10:00:00.000Z'

function game(): GameState {
  const base = firstCivGame()
  const colours = ['Red', 'Blue', 'Green', 'Purple']
  return { ...base, players: base.players.map((p, i) => ({ ...p, color: colours[i] ?? 'Yellow', stats: { ...p.stats, mvmt: '8', stacking: 4 } })) }
}

function place(state: GameState, assetId: string, column: number, row: number, playerId: string): GameState {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`missing asset ${assetId}`)
  return unwrap(placePiece(coverMap(state), {
    playerId,
    assetId,
    x: Math.round(column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
    y: Math.round(mapTop(state.board) + row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
  }))
}

const hand = (state: GameState, playerId: string): Playerhand => {
  const found = state.players.find((p) => p.playerId === playerId)
  if (found === undefined) throw new Error('no such player')
  return found
}
const holds = (state: GameState, playerId: string, itemId: string): boolean => hand(state, playerId).items.some((i) => i.id === itemId)
const onBoard = (state: GameState, assetId: string): number => state.board.pieces.filter((p) => p.assetId === assetId).length

interface Scene {
  readonly state: GameState
  readonly card: string
  readonly gp: string
  readonly play: string
}

/** Red has an artist on D2 and the card `name`; Blue, in Movement, holds Mass Defection. */
function scene(name = 'Valmiki', assetId = 'great people/artist', defection = 'Mass Defection'): Scene {
  let state = place(place(game(), assetId, 3, 1, RED), 'figures/bluearmy', 0, 1, BLUE)
  state = unwrap(markPhasesDone(state, { playerId: BLUE, turnNumber: 1, upToPhase: 'CM' }))
  const card = withCardInHand(state, name, RED)
  const attack = withCardInHand(card.state, defection, BLUE)
  return { state: attack.state, card: card.itemId, gp: assetId, play: attack.itemId }
}

function strike(at: Scene, state = at.state): GameState {
  const piece = state.board.pieces.find((p) => p.assetId === at.gp)
  return unwrap(performAssistedAction(state, {
    playerId: BLUE,
    action: 'playCard',
    requestId: 'strike',
    at: AT,
    payload: { itemId: at.play, targets: [RED], defection: { column: 3, row: 1, pieceIds: [piece?.id ?? ''] } },
  }))
}

const asked = (state: GameState): readonly string[] => {
  const effect = state.assistedActions.at(-1)?.effect
  return effect?.kind === 'playCard' ? (effect.defection?.waiting?.players ?? []) : []
}

/** Says no for the given players, or for everyone still asked. */
const passAll = (state: GameState, players = asked(state)): GameState =>
  players.reduce((s, playerId) => unwrap(passKillCancel(s, { recordId: 'strike', playerId, at: AT })), state)

const nameOfCard = (state: GameState, itemId: string): string => {
  const item = [...state.players.flatMap((p) => p.items), ...state.items].find((i) => i.id === itemId)
  return item !== undefined && 'name' in item ? String(item.name) : ''
}

describe('when nobody could cancel', () => {
  it('kills the marker at once and discards the owner\'s card faceup', () => {
    const at = scene('Albert Einstein', 'great people/scientist')
    const played = strike(at)
    expect(onBoard(played, at.gp)).toBe(0)
    expect(holds(played, RED, at.card)).toBe(false)
    // F&F "Killing Great People": faceup to the bottom of the great person deck, not to a discard pile
    expect(played.items.at(-1)?.id).toBe(at.card)
    expect(played.discardedItems.map((i) => i.id)).not.toContain(at.card)
    expect(played.log.at(-1)?.publicLog).toContain('cash1981 discarded the Great Person card Albert Einstein')
    expect(toPlayerView(played, BLUE).pendingKills).toEqual([])
    expect(revealedFeed(played).find((row) => row.item.id === at.card)).toMatchObject({ discarded: true })
  })

  it('keeps the card when the owner has a marker of that type to spare', () => {
    const at = scene('Albert Einstein', 'great people/scientist')
    const played = strike(at, place(at.state, 'great people/scientist', 5, 5, RED))
    expect(onBoard(played, at.gp)).toBe(1)
    expect(holds(played, RED, at.card)).toBe(true)
  })

  it('does not ask when the Defection player\'s Mass Media keeps the card from being canceled', () => {
    const at = scene()
    const shielded: GameState = {
      ...at.state,
      players: at.state.players.map((p) => p.playerId === BLUE
        ? { ...p, techsChosen: [...p.techsChosen, { ...p.techsChosen[0]!, name: 'Mass Media', hidden: false }] }
        : p),
    }
    expect(toPlayerView(strike(at, shielded), BLUE).pendingKills).toEqual([])
  })
})

describe('when an opponent could cancel', () => {
  it('asks only those who might, and touches neither the marker nor the card, which stays secret', () => {
    const at = scene()
    const played = strike(at)
    expect(onBoard(played, at.gp)).toBe(1)
    expect(holds(played, RED, at.card)).toBe(true)
    // The struck player holds an artist, so they are asked; the two others hold nothing
    expect(asked(played)).toEqual([RED])
    expect(toPlayerView(played, RED).pendingKills?.[0]).toMatchObject({ by: 'Karandras1', owner: 'cash1981', marker: 'artist', square: 'D2' })
    const name = nameOfCard(at.state, at.card)
    for (const viewer of [BLUE, ITCHI, CHUL]) {
      expect(JSON.stringify(toPlayerView(played, viewer))).not.toContain(name)
      expect(toPlayerView(played, viewer).pendingKills).toHaveLength(1)
    }
    expect(JSON.stringify(played.log.map((entry) => toPublicLog(entry)))).not.toContain(name)
  })

  it('counts a level I culture card only for the struck player, and a level II or III card for anyone', () => {
    const at = scene('Albert Einstein', 'great people/scientist')
    const given = (card: string, playerId: string) => asked(strike(at, withCardInHand(at.state, card, playerId).state))
    expect(given('Drought', RED)).toEqual([RED])
    expect(given('Drought', ITCHI)).toEqual([])
    expect(given('Flooding', ITCHI)).toEqual([ITCHI])
    expect(given('Mass Defection', CHUL)).toEqual([CHUL])
    expect(given('Gustavus Adolphus', ITCHI)).toEqual([])
  })

  it('counts Civil Service only for a player holding something a Spy can be on', () => {
    const at = scene('Albert Einstein', 'great people/scientist')
    const civil = (state: GameState): GameState => ({
      ...state,
      players: state.players.map((p) => p.playerId === ITCHI
        ? { ...p, techsChosen: [...p.techsChosen, { ...p.techsChosen[0]!, name: 'Civil Service', hidden: false }] }
        : p),
    })
    expect(asked(strike(at, civil(at.state)))).toEqual([])
    expect(asked(strike(at, civil(withCardInHand(at.state, 'Drought', ITCHI).state)))).toEqual([ITCHI])
  })

  it('kills the marker and discards the card once the last of them says no', () => {
    const at = scene()
    const two = strike(at, withCardInHand(at.state, 'Flooding', CHUL).state)
    expect(asked(two)).toEqual([RED, CHUL])
    const one = passAll(two, [RED])
    expect(onBoard(one, at.gp)).toBe(1)
    expect(toPlayerView(one, RED).pendingKills?.[0]?.yours).toBe(false)
    // Who is asked and who has said no are public
    expect(toPlayerView(two, BLUE).pendingKills?.[0]?.waitingFor).toEqual(['cash1981', hand(two, CHUL).username])
    expect(toPlayerView(one, BLUE).pendingKills?.[0]?.waitingFor).toEqual([hand(one, CHUL).username])
    expect(one.log.at(-1)?.publicLog).toContain('cash1981 will not cancel Mass Defection')
    const done = passAll(one, [CHUL])
    expect(onBoard(done, at.gp)).toBe(0)
    expect(holds(done, RED, at.card)).toBe(false)
    expect(done.log.at(-1)?.publicLog).toContain(`discarded the Great Person card ${nameOfCard(done, at.card)}`)
    expect(toPlayerView(done, CHUL).pendingKills).toEqual([])
    expect(unwrapErr(passKillCancel(done, { recordId: 'strike', playerId: CHUL })).kind).toBe('ASSISTED_ACTION_REJECTED')
  })

  it('refuses an answer from a player who is not asked and a second answer', () => {
    const at = scene()
    const played = strike(at, withCardInHand(at.state, 'Flooding', CHUL).state)
    for (const playerId of [BLUE, ITCHI]) expect(passKillCancel(played, { recordId: 'strike', playerId }).ok).toBe(false)
    expect(passKillCancel(passAll(played, [RED]), { recordId: 'strike', playerId: RED }).ok).toBe(false)
  })

  it('is carried out when the only player still to answer leaves the game', () => {
    const at = scene()
    const played = strike(at, withCardInHand(at.state, 'Flooding', CHUL).state)
    const left = unwrap(withdrawFromGame(passAll(played, [RED]), CHUL))
    expect(onBoard(left, at.gp)).toBe(0)
  })

  it('leaves marker and card as they were when the card is canceled, and reveals nothing', () => {
    const at = scene()
    const joust = withCardInHand(at.state, 'Jousting Tourney', ITCHI)
    const before = { ...at, state: joust.state }
    const played = strike(before)
    const logId = played.assistedActions.at(-1)?.logId ?? ''
    const cancelled = unwrap(applyCancellation(played, { playerId: ITCHI, requestId: 'cancel', command: { logId, itemId: joust.itemId } }, before.state))
    expect(onBoard(cancelled, at.gp)).toBe(1)
    expect(holds(cancelled, RED, at.card)).toBe(true)
    expect(toPlayerView(cancelled, RED).pendingKills).toEqual([])
    expect(JSON.stringify(cancelled.log.map((entry) => toPublicLog(entry)))).not.toContain(nameOfCard(at.state, at.card))
  })

  it('asks again when the cancel is itself countered, those who had said no not included', () => {
    const at = scene()
    const joust = withCardInHand(at.state, 'Jousting Tourney', ITCHI)
    const flood = withCardInHand(joust.state, 'Flooding', CHUL)
    const counter = withCardInHand(flood.state, 'Primetime TV', BLUE)
    const before = { ...at, state: counter.state }
    const played = passAll(strike(before), [CHUL])
    const logId = played.assistedActions.at(-1)?.logId ?? ''
    const cancelled = unwrap(applyCancellation(played, { playerId: ITCHI, requestId: 'cancel', command: { logId, itemId: joust.itemId } }, before.state))
    const countered = unwrap(applyCancellation(
      cancelled,
      { playerId: BLUE, requestId: 'counter', command: { logId: 'cancellation:cancel', itemId: counter.itemId } },
      played,
    ))
    expect(asked(countered)).toEqual([RED, ITCHI])
    expect(toPlayerView(countered, ITCHI).pendingKills?.[0]?.yours).toBe(true)
    expect(onBoard(passAll(countered), at.gp)).toBe(0)
  })

  it('cannot strike a marker that already waits for its kill', () => {
    const at = scene()
    const marker = at.state.board.pieces.find((piece) => piece.assetId === at.gp)?.id
    const reachable = (state: GameState): readonly string[] =>
      defectionSquaresOf(state, hand(state, BLUE), 'Wholesale Defection').flatMap((square) => square.figures.map((figure) => figure.id))
    expect(reachable(at.state)).toContain(marker)
    expect(reachable(strike(at))).not.toContain(marker)
  })

  it('does not answer the attacker\'s question about a later cancellation when the kill is carried out', () => {
    const state = place(place(game(), 'great people/artist', 3, 1, RED), 'figures/bluearmy', 0, 1, BLUE)
    const card = withCardInHand(state, 'Valmiki', RED)
    const attack = withCardInHand(card.state, 'Mass Defection', BLUE)
    const joust = withCardInHand(attack.state, 'Jousting Tourney', ITCHI)
    const feast = withCardInHand(joust.state, 'The Citizens are Revolting!', BLUE)
    const celebrated = unwrap(performAssistedAction(feast.state, { playerId: BLUE, action: 'playCard', requestId: 'feast', at: '2026-12-22T09:00:00.000Z', payload: { itemId: feast.itemId, targets: [RED] } }))
    const moving = unwrap(markPhasesDone(celebrated, { playerId: BLUE, turnNumber: 1, upToPhase: 'CM' }))
    const at: Scene = { state: moving, card: card.itemId, gp: 'great people/artist', play: attack.itemId }
    const logId = moving.assistedActions.at(-1)?.logId ?? ''
    const cancelled = unwrap(applyCancellation(strike(at), { playerId: ITCHI, requestId: 'cancel', command: { logId, itemId: joust.itemId } }, feast.state))
    expect(toPlayerView(cancelled, BLUE).cancellations?.laterUndo).not.toBeNull()
    const done = passAll(cancelled, [RED, ITCHI].filter((id) => toPlayerView(cancelled, id).pendingKills?.[0]?.yours))
    expect(onBoard(done, at.gp)).toBe(0)
    expect(toPlayerView(done, BLUE).cancellations?.laterUndo).not.toBeNull()
  })

  it('cancels only the card after it is carried out with nothing else played: nobody is asked about later play', () => {
    const at = scene()
    const joust = withCardInHand(at.state, 'Jousting Tourney', ITCHI)
    const before = { ...at, state: joust.state }
    const done = passAll(strike(before))
    const logId = done.assistedActions.at(-1)?.logId ?? ''
    const cancelled = unwrap(applyCancellation(done, { playerId: ITCHI, requestId: 'cancel', command: { logId, itemId: joust.itemId } }, before.state))
    expect(onBoard(cancelled, at.gp)).toBe(1)
    expect(holds(cancelled, RED, at.card)).toBe(true)
    expect(cancelled.cancellations?.pending ?? null).toBeNull()
  })

  it('gives back the marker and the card when the carried out card is undone by vote', () => {
    const at = scene()
    const done = passAll(strike(at))
    const logId = done.assistedActions.at(-1)?.logId ?? ''
    let state = unwrap(initiateUndo(done, { logId, playerId: BLUE }))
    for (const playerId of [RED, ITCHI, CHUL]) state = unwrap(vote(state, { logId, playerId, vote: true }))
    expect(onBoard(state, at.gp)).toBe(1)
    expect(holds(state, RED, at.card)).toBe(true)
    expect(state.items.map((i) => i.id)).not.toContain(at.card)
  })

  it('works the same for Wholesale Defection', () => {
    const at = scene('Valmiki', 'great people/artist', 'Wholesale Defection')
    expect(onBoard(passAll(strike(at)), at.gp)).toBe(0)
  })
})

/** A record of a Defection that made a player lose `card`, as `lostToKill` reads it. */
const strikeRecord = (state: GameState, card: GreatPersonItem): GameState => {
  const at = scene()
  const record = passAll(strike(at)).assistedActions.at(-1)!
  if (record.effect.kind !== 'playCard' || record.effect.defection === undefined) throw new Error('no defection')
  return { ...state, assistedActions: [{ ...record, effect: { ...record.effect, defection: { ...record.effect.defection, card } } }] }
}

describe('a Great Person drawn by hand (issue #474)', () => {
  const drawn = () => {
    const before = game()
    const after = unwrap(draw(before, { playerId: RED, sheetName: 'GREAT_PERSON', confirmedOutOfTurn: true, at: AT }))
    return { before, after }
  }

  it('brings its marker into the player\'s own area, and undoing the draw takes it off again', () => {
    const { before, after } = drawn()
    expect(after.board.pieces).toHaveLength(before.board.pieces.length + 1)
    expect(after.board.pieces.at(-1)?.category).toBe('greatperson')
    const logId = after.log.find((entry) => entry.item?.kind === 'greatperson')?.id ?? ''
    let state = unwrap(initiateUndo(after, { logId, playerId: RED }))
    for (const playerId of [BLUE, ITCHI, CHUL]) state = unwrap(vote(state, { logId, playerId, vote: true }))
    expect(state.board.pieces.map((p) => p.id)).toEqual(before.board.pieces.map((p) => p.id))
  })

  const withoutTiles = (state: GameState) => state.board.pieces.filter((piece) => piece.category !== 'tile')
  const undoDraw = (state: GameState): GameState => {
    const logId = state.log.find((entry) => entry.logType === 'ITEM' && entry.item?.kind === 'greatperson')?.id ?? ''
    let next = unwrap(initiateUndo(state, { logId, playerId: RED }))
    for (const playerId of [BLUE, ITCHI, CHUL]) next = unwrap(vote(next, { logId, playerId, vote: true }))
    return next
  }
  const cardOf = (state: GameState): GreatPersonItem => hand(state, RED).items.find((i): i is GreatPersonItem => i.kind === 'greatperson')!

  it('does not let the board Undo take the marker away from the card, though it takes back its later moves', () => {
    const before = place(game(), 'figures/redarmy', 4, 4, RED)
    const after = unwrap(draw(before, { playerId: RED, sheetName: 'GREAT_PERSON', confirmedOutOfTurn: true, at: AT }))
    const marker = after.board.pieces.at(-1)!
    // The Undo steps past the marker to what was done before it
    const undone = unwrap(undoLastBoardChange(after, RED))
    expect(withoutTiles(undone).map((p) => p.id)).toEqual([marker.id])
    const moved = unwrap(movePiece(after, { playerId: RED, pieceId: marker.id, x: 205, y: mapTop(after.board) + 205 }))
    expect(unwrap(undoLastBoardChange(moved, RED)).board.pieces).toEqual(after.board.pieces)
  })

  it('takes the marker off also when the drawn card was discarded before the draw was undone', () => {
    const { before, after } = drawn()
    const discarded = unwrap(discardItem(after, { playerId: RED, sheetName: 'GREAT_PERSON', name: cardOf(after).name }))
    const state = undoDraw(discarded)
    expect(state.items.map((i) => i.id)).toContain(cardOf(after).id)
    expect(state.board.pieces.map((p) => p.id)).toEqual(before.board.pieces.map((p) => p.id))
  })

  it('leaves an earlier board move open to Undo after a draw was undone by vote', () => {
    const before = place(game(), 'figures/redarmy', 4, 4, RED)
    const after = unwrap(draw(before, { playerId: RED, sheetName: 'GREAT_PERSON', confirmedOutOfTurn: true, at: AT }))
    const later = place(after, 'figures/bluearmy', 2, 2, BLUE)
    const state = undoDraw(later)
    expect(withoutTiles(unwrap(undoLastBoardChange(state, BLUE))).map((p) => p.assetId)).toEqual(['figures/redarmy'])
  })

  it('does not hand a killed card back when its draw is undone', () => {
    const { after } = drawn()
    const card = cardOf(after)
    const lost = discardKilledCard({ ...after, board: { ...after.board, pieces: [] } }, RED, greatPersonMarkerAssetId(card)!)!
    const killed = strikeRecord(lost.state, card)
    const state = undoDraw(killed)
    expect(holds(state, RED, card.id)).toBe(false)
    expect(state.items.filter((i) => i.id === card.id)).toHaveLength(1)
  })

  it('offers the outskirts of the player\'s own cities, in their own view only', () => {
    const base = game()
    const [x, y] = slotOrigin(base.board, base.board.slots[0]!)
    const tiled = unwrap(placePiece(base, { playerId: RED, assetId: 'tiles/america', x, y }))
    const asset = findBoardAsset('cities/redcapital2')!
    const state = unwrap(placePiece(tiled, { playerId: RED, assetId: asset.id, x: SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2, y: mapTop(tiled.board) + SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2 }))
    const squares = toPlayerView(state, RED).you?.greatPersonSquares ?? []
    expect(squares.length).toBeGreaterThan(0)
    expect(squares.every((s) => Math.abs(s.column - 1) <= 1 && Math.abs(s.row - 1) <= 1)).toBe(true)
    expect(toPlayerView(state, BLUE).you?.greatPersonSquares).toEqual([])
  })
})
