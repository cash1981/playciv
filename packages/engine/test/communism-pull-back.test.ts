/** Communism played after a figure has walked on: it goes back to the square, and what was done since is undone. */
import { describe, expect, it } from 'vitest'

import { initiateBattle } from '../src/actions/arena.js'
import { placePiece, travelFigure, undoLastBoardChange } from '../src/actions/board.js'
import { draw } from '../src/actions/draw.js'
import { travelFigureCollecting } from '../src/actions/token-collection.js'
import { travelGroup } from '../src/actions/travel-group.js'
import { initiateUndo, vote } from '../src/actions/undo.js'
import { chooseTech, revealTech } from '../src/actions/player.js'
import { markPhasesDone } from '../src/actions/turn.js'
import { assistedAvailability, availableActionsFor, performAssistedAction } from '../src/assisted.js'
import { SQUARE_SIZE, findBoardAsset, mapTop } from '../src/board.js'
import { applyCancellation } from '../src/cancellation.js'
import { communismPullBackOf, communismRewindRevision, otherPlayersOf } from '../src/pull-back.js'
import { communismLocksOf } from '../src/communism.js'
import { unwrap, unwrapErr } from '../src/result.js'
import type { GameState } from '../src/state.js'

import { player, withCardInHand } from './assisted-fixture.js'
import { coverMap } from './cover-map.js'
import { CASH1981 as A, CHUL as D, ITCHI as C, KARANDRAS1 as B, firstCivGame } from './fixture.js'

interface Square { readonly column: number; readonly row: number }
const at = (column: number, row: number): Square => ({ column, row })

/** A holds Communism and is in Movement; A, B and C each have a colour of their own. */
function movementGame(): GameState {
  let state = firstCivGame()
  const colours = ['Red', 'Blue', 'Green', 'Purple']
  state = { ...state, players: state.players.map((p, index) => ({ ...p, color: colours[index] ?? 'Yellow' })) }
  state = unwrap(revealTech(unwrap(chooseTech(state, { playerId: A, techName: 'Communism' })), { playerId: A, techName: 'Communism' }))
  state = unwrap(markPhasesDone(state, { playerId: A, turnNumber: 1, upToPhase: 'CM' }))
  // A Spy to pay with
  return coverMap(withCardInHand(state, 'A Generous Gift').state)
}

function army(state: GameState, playerId: string, square: Square): { readonly state: GameState; readonly id: string } {
  const colour = player(state, playerId).color?.toLowerCase() ?? ''
  const assetId = `figures/${colour}army`
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`missing asset ${assetId}`)
  const next = unwrap(placePiece(state, {
    playerId, assetId,
    x: Math.round(square.column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
    y: Math.round(mapTop(state.board) + square.row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
  }))
  const piece = next.board.pieces.at(-1)
  if (piece === undefined) throw new Error('no army placed')
  return { state: next, id: piece.id }
}

const squareOf = (state: GameState, pieceId: string): Square => {
  const piece = state.board.pieces.find((p) => p.id === pieceId)
  if (piece === undefined) throw new Error('figure not on the board')
  return at(Math.floor((piece.x + piece.width / 2) / SQUARE_SIZE), Math.floor((piece.y + piece.height / 2 - mapTop(state.board)) / SQUARE_SIZE))
}

/** The server stamps a new `rev` after every action; a walk records the one it was made from. */
const saved = (state: GameState): GameState => ({ ...state, rev: state.rev + 1 })

const walk = (state: GameState, playerId: string, pieceId: string, ...route: Square[]): GameState => {
  const end = route.at(-1) as Square
  return saved(unwrap(travelFigure(state, { playerId, pieceId, column: end.column, row: end.row, route })))
}

const lock = (state: GameState, square: Square, baseline?: GameState, requestId = 'communism') =>
  performAssistedAction(state, { playerId: A, action: 'communism', requestId, payload: { square } }, baseline)

/** B's army at 1,1 walks two squares south, then C draws a culture card. */
function walked() {
  const placed = army(movementGame(), B, at(1, 1))
  const baseline = saved(placed.state)
  const afterWalk = walk(baseline, B, placed.id, at(1, 2), at(1, 3))
  const later = saved(unwrap(draw(afterWalk, { playerId: C, sheetName: 'CULTURE_1', confirmedOutOfTurn: true })))
  return { baseline, afterWalk, later, id: placed.id }
}

describe('Communism on a square a figure has walked on from', () => {
  it('walks the figure back to that square, locks it and undoes what was done since', () => {
    const { baseline, later, id } = walked()
    expect(communismRewindRevision(later, A, at(1, 2))).toBe(baseline.rev)

    const done = unwrap(lock(later, at(1, 2), baseline))

    expect(squareOf(done, id)).toEqual(at(1, 2))
    expect(done.board.pieces.find((p) => p.id === id)?.movement).toMatchObject({ used: 1, locked: false })
    expect(communismLocksOf(done)).toEqual([at(1, 2)])
    expect(player(done, C).items).toHaveLength(player(baseline, C).items.length)
    expect(done.assistedActions.at(-1)?.effect).toMatchObject({ kind: 'communism', pulledBack: [id] })
    expect(done.log.at(-1)?.publicLog).toMatch(/Karandras1.s .+ went back to B3, and everything done since it walked on is undone/i)
    expect(done.log.some((line) => line.publicLog.startsWith('Undone: '))).toBe(true)
    expect(done.rev).toBe(later.rev)
    expect(done.cancellations).toEqual(later.cancellations)
  })

  it('leaves no board Undo that would let the figure walk another way', () => {
    const { baseline, later } = walked()
    const done = unwrap(lock(later, at(1, 2), baseline))
    expect(undoLastBoardChange(done, B).ok).toBe(false)
  })

  it('puts a figure that started there back on it', () => {
    const { baseline, later, id } = walked()
    const done = unwrap(lock(later, at(1, 1), baseline))
    expect(squareOf(done, id)).toEqual(at(1, 1))
  })

  it('goes back only to the walk that left the square, when the figure walked twice', () => {
    const placed = army(movementGame(), B, at(1, 1))
    const first = walk(saved(placed.state), B, placed.id, at(1, 2))
    const second = walk(first, B, placed.id, at(1, 3))

    expect(communismRewindRevision(second, A, at(1, 2))).toBe(first.rev)
    const done = unwrap(lock(second, at(1, 2), first))
    expect(squareOf(done, placed.id)).toEqual(at(1, 2))
    expect(done.board.pieces.find((p) => p.id === placed.id)?.movement).toMatchObject({ used: 1 })
  })

  it('moves every figure that walked through, each only as far as the square', () => {
    const one = army(movementGame(), B, at(1, 1))
    const two = army(one.state, C, at(2, 2))
    const baseline = saved(two.state)
    const after = walk(walk(baseline, B, one.id, at(1, 2), at(1, 3)), C, two.id, at(1, 2), at(0, 2))

    const done = unwrap(lock(after, at(1, 2), baseline))
    expect(squareOf(done, one.id)).toEqual(at(1, 2))
    expect(squareOf(done, two.id)).toEqual(at(1, 2))
  })

  it('refuses a Spy the player did not yet have when the figure walked', () => {
    const { baseline, later } = walked()
    const without = (state: GameState): GameState => ({
      ...state, players: state.players.map((p) => p.playerId === A ? { ...p, items: p.items.filter((item) => !('name' in item) || item.name !== 'A Generous Gift') } : p),
    })
    expect(unwrapErr(lock(later, at(1, 2), without(baseline)))).toMatchObject({ reason: expect.stringContaining('already yours when it walked') })
  })

  it('keeps Communism revealed when it was revealed to answer the walk', () => {
    const { baseline, later } = walked()
    const hidden: GameState = {
      ...baseline, players: baseline.players.map((p) => ({ ...p, techsChosen: p.techsChosen.map((tech) => ({ ...tech, hidden: true })) })),
    }
    const { Communism: _later, ...earlier } = player(hidden).techRevealTurns
    void _later
    const unrevealed: GameState = { ...hidden, players: hidden.players.map((p) => p.playerId === A ? { ...p, techRevealTurns: earlier } : p) }
    const done = unwrap(lock(later, at(1, 2), unrevealed))
    expect(player(done).techsChosen.find((tech) => tech.name === 'Communism')?.hidden).toBe(false)
    expect(player(done).techRevealTurns['Communism']).toBe(1)
    expect(done.log.filter((line) => !line.publicLog.startsWith('Undone: ')).some((line) => /has revealed\s+-\s+Communism/.test(line.publicLog))).toBe(true)
  })

  it('refuses when Communism was learnt after the figure walked', () => {
    const { baseline, later } = walked()
    const before: GameState = { ...baseline, players: baseline.players.map((p) => ({ ...p, techsChosen: [] })) }
    expect(unwrapErr(lock(later, at(1, 2), before))).toMatchObject({ reason: expect.stringContaining('learnt Communism after') })
  })

  it('refuses without the saved game, and with a saved game of another moment', () => {
    const { later, baseline } = walked()
    expect(unwrapErr(lock(later, at(1, 2)))).toMatchObject({ reason: expect.stringContaining('not saved') })
    expect(unwrapErr(lock(later, at(1, 2), { ...baseline, rev: baseline.rev + 5 }))).toMatchObject({ reason: expect.stringContaining('not saved') })
  })
})

describe('Communism that moves nothing', () => {
  it('only locks a square the figure ended on or never crossed', () => {
    const { later, id } = walked()
    for (const square of [at(1, 3), at(3, 3)]) {
      expect(communismRewindRevision(later, A, square)).toBeUndefined()
      const done = unwrap(lock(later, square))
      expect(squareOf(done, id)).toEqual(at(1, 3))
      expect(player(done, C).items).toHaveLength(player(later, C).items.length)
    }
  })

  it('leaves the player’s own figure where it walked', () => {
    const placed = army(movementGame(), A, at(1, 1))
    const after = walk(saved(placed.state), A, placed.id, at(1, 2), at(1, 3))
    expect(communismPullBackOf(after.board, otherPlayersOf(after, A), 1, at(1, 2))).toBeNull()
    expect(squareOf(unwrap(lock(after, at(1, 2))), placed.id)).toEqual(at(1, 3))
  })
})

describe('when Communism can be played', () => {
  it('is ready while any player is in movement, and listed in every phase tab', () => {
    const own = movementGame()
    const finished = unwrap(markPhasesDone(own, { playerId: A, turnNumber: 1, upToPhase: 'MOVEMENT' }))
    const other = unwrap(markPhasesDone(finished, { playerId: B, turnNumber: 1, upToPhase: 'CM' }))

    expect(assistedAvailability(finished, A, 'communism')).toMatchObject({ status: 'wrong-phase' })
    expect(assistedAvailability(other, A, 'communism')).toMatchObject({ anyPlayersMovement: true })
    expect(availableActionsFor(other, A).find((a) => a.action === 'communism')).toMatchObject({ anyPlayersMovement: true })
  })
})

describe('taking a Communism that moved figures back', () => {
  it('can be cancelled, which gives the walks and what was done since back', () => {
    // B holds the card from before the walk: a card drawn afterwards goes back with everything else
    const card = withCardInHand(movementGame(), 'Primetime TV', B)
    const placed = army(card.state, B, at(1, 1))
    const baseline = saved(placed.state)
    const later = saved(unwrap(draw(walk(baseline, B, placed.id, at(1, 2), at(1, 3)), { playerId: C, sheetName: 'CULTURE_1', confirmedOutOfTurn: true })))
    const done = unwrap(lock(later, at(1, 2), baseline))
    const logId = done.assistedActions.at(-1)?.logId ?? ''

    const cancelled = unwrap(applyCancellation(saved(done), { playerId: B, requestId: 'tv', command: { logId, itemId: card.itemId } }, later))

    expect(squareOf(cancelled, placed.id)).toEqual(at(1, 3))
    expect(communismLocksOf(cancelled)).toEqual([])
    expect(player(cancelled, C).items).toHaveLength(player(later, C).items.length)
  })

  it('can be voted undone, which frees the square and leaves the figure there', () => {
    const { baseline, later, id } = walked()
    const done = unwrap(lock(later, at(1, 2), baseline))
    const logId = done.assistedActions.at(-1)?.logId ?? ''
    let next = unwrap(initiateUndo(done, { logId, playerId: A }))
    for (const playerId of [B, C, D]) next = unwrap(vote(next, { logId, playerId, vote: true }))

    expect(communismLocksOf(next)).toEqual([])
    expect(squareOf(next, id)).toEqual(at(1, 2))
    expect(next.log.some((line) => line.publicLog.includes('the figures moved back stay where they are'))).toBe(true)
  })
})

/** Puts any piece on a square of the map. */
function put(state: GameState, playerId: string, assetId: string, square: Square): GameState {
  const asset = findBoardAsset(assetId)
  if (asset === undefined) throw new Error(`missing asset ${assetId}`)
  return unwrap(placePiece(state, {
    playerId, assetId,
    x: Math.round(square.column * SQUARE_SIZE + (SQUARE_SIZE - asset.width) / 2),
    y: Math.round(mapTop(state.board) + square.row * SQUARE_SIZE + (SQUARE_SIZE - asset.height) / 2),
  }))
}

describe('what the figure did after the square is undone', () => {
  it('a disbanded figure comes back, and the marker it left goes', () => {
    const placed = army(put(movementGame(), B, 'cities/bluecity2', at(1, 3)), B, at(1, 1))
    const baseline = saved(placed.state)
    const gone = saved(unwrap(travelFigure(baseline, { playerId: B, pieceId: placed.id, column: 1, row: 3, route: [at(1, 2), at(1, 3)], disband: true })))
    expect(gone.board.pieces.some((p) => p.id === placed.id)).toBe(false)

    expect(communismRewindRevision(gone, A, at(1, 2))).toBe(baseline.rev)
    const done = unwrap(lock(gone, at(1, 2), baseline))
    expect(squareOf(done, placed.id)).toEqual(at(1, 2))
    expect(done.board.pieces).toHaveLength(baseline.board.pieces.length)
  })

  it('a hut taken at the end of the walk goes back on the map and out of the hand', () => {
    const placed = army(put(movementGame(), A, 'resources/hut', at(1, 3)), B, at(1, 1))
    const baseline = saved(placed.state)
    const taken = saved(unwrap(travelFigureCollecting(baseline, { playerId: B, pieceId: placed.id, column: 1, row: 3, route: [at(1, 2), at(1, 3)], collectToken: true })))
    expect(player(taken, B).items.length).toBe(player(baseline, B).items.length + 1)

    const done = unwrap(lock(taken, at(1, 2), baseline))
    expect(player(done, B).items).toHaveLength(player(baseline, B).items.length)
    expect(done.board.pieces.filter((p) => p.assetId === 'resources/hut')).toHaveLength(1)
  })

  it('a battle started further on is gone', () => {
    const own = army(movementGame(), C, at(1, 3))
    const placed = army(own.state, B, at(1, 1))
    const baseline = saved(placed.state)
    const fought = saved(unwrap(travelFigureCollecting(baseline, { playerId: B, pieceId: placed.id, column: 1, row: 3, route: [at(1, 2), at(1, 3)] })))
    expect(fought.battle).not.toEqual(baseline.battle)

    const done = unwrap(lock(fought, at(1, 2), baseline))
    expect(done.battle).toEqual(baseline.battle)
    expect(squareOf(done, placed.id)).toEqual(at(1, 2))
  })

  it('figures that walked as a group are each left on the square', () => {
    const one = army(movementGame(), B, at(1, 1))
    const two = army(one.state, B, at(1, 1))
    const baseline = saved(two.state)
    const walkedOn = saved(unwrap(travelGroup(baseline, { playerId: B, pieceIds: [one.id, two.id], column: 1, row: 3, route: [at(1, 2), at(1, 3)] })))

    const done = unwrap(lock(walkedOn, at(1, 2), baseline))
    expect(squareOf(done, one.id)).toEqual(at(1, 2))
    expect(squareOf(done, two.id)).toEqual(at(1, 2))
  })

  it('a figure built after the first walk is gone again and does not block the rest', () => {
    const one = army(movementGame(), B, at(1, 1))
    const baseline = saved(one.state)
    const two = army(walk(baseline, B, one.id, at(1, 2), at(1, 3)), C, at(2, 2))
    const after = walk(saved(two.state), C, two.id, at(1, 2), at(0, 2))

    const done = unwrap(lock(after, at(1, 2), baseline))
    expect(squareOf(done, one.id)).toEqual(at(1, 2))
    expect(done.board.pieces.some((p) => p.id === two.id)).toBe(false)
    expect(done.assistedActions.at(-1)?.effect).toMatchObject({ pulledBack: [one.id] })
    expect(done.log.at(-1)?.publicLog).toContain('could not be put there')
  })
})

describe('a figure forced to stop on a hut or relic', () => {
  /** B's army, with Flight, flies over what lies on 1,2. */
  function flownOverToken(assetId: string) {
    const lying = put(flying(movementGame(), B), A, assetId, at(1, 2))
    const placed = army(lying, B, at(1, 1))
    const baseline = saved(placed.state)
    const later = walk(baseline, B, placed.id, at(1, 2), at(1, 3))
    return { baseline, later, id: placed.id }
  }

  it('takes the hut it was flying over', () => {
    const { baseline, later, id } = flownOverToken('resources/hut')
    const done = unwrap(lock(later, at(1, 2), baseline))
    expect(squareOf(done, id)).toEqual(at(1, 2))
    expect(player(done, B).items).toHaveLength(player(baseline, B).items.length + 1)
    expect(done.board.pieces.filter((p) => p.assetId === 'resources/hut' && squareOf(done, p.id).column === 1 && squareOf(done, p.id).row === 2)).toHaveLength(0)
  })

  it('takes the relic it was flying over', () => {
    const { baseline, later, id } = flownOverToken('relics/ark_of_the_covenant')
    const done = unwrap(lock(later, at(1, 2), baseline))
    expect(squareOf(done, id)).toEqual(at(1, 2))
    expect(done.board.pieces.some((p) => p.assetId === 'relics/ark_of_the_covenant')).toBe(false)
  })

  it('leaves a village where it is', () => {
    const { baseline, later, id } = flownOverToken('resources/village')
    const done = unwrap(lock(later, at(1, 2), baseline))
    expect(squareOf(done, id)).toEqual(at(1, 2))
    expect(done.battle).toBeNull()
    expect(player(done, B).items).toHaveLength(player(baseline, B).items.length)
  })
})

describe('a figure that came back to the square', () => {
  function wentAndCameBack() {
    const placed = army(movementGame(), B, at(1, 1))
    const baseline = saved(placed.state)
    const away = walk(baseline, B, placed.id, at(1, 2))
    return { baseline, back: walk(away, B, placed.id, at(1, 1)), id: placed.id }
  }

  it('is only locked there, with nothing undone', () => {
    const { back, id } = wentAndCameBack()
    expect(communismRewindRevision(back, A, at(1, 1))).toBeUndefined()

    const done = unwrap(lock(back, at(1, 1)))
    expect(done.board.pieces).toEqual(back.board.pieces)
    expect(squareOf(done, id)).toEqual(at(1, 1))
    expect(done.log.some((line) => line.publicLog.startsWith('Undone: '))).toBe(false)
  })

  it('walks all its walks again when another figure has to go back', () => {
    // B leaves 1,1; C walks through the empty square; B comes back after it
    const one = army(movementGame(), B, at(1, 1))
    const two = army(one.state, C, at(0, 1))
    const away = walk(saved(two.state), B, one.id, at(1, 2))
    const passed = walk(away, C, two.id, at(1, 1), at(2, 1))
    const back = walk(passed, B, one.id, at(1, 1))
    expect(communismRewindRevision(back, A, at(1, 1))).toBe(away.rev)

    const done = unwrap(lock(back, at(1, 1), away))
    expect(squareOf(done, one.id)).toEqual(at(1, 1))
    expect(squareOf(done, two.id)).toEqual(at(1, 1))
    // B now arrives where C is stopped, so B attacks
    expect(battleOf(done)).toEqual({ attacker: B, defender: C })
    // Only C was moved back: the line and the record do not name B's
    expect(done.assistedActions.at(-1)?.effect).toMatchObject({ pulledBack: [two.id] })
    expect(done.log.map((line) => line.publicLog).find((line) => line.includes('used Communism'))).not.toContain(`${player(done, B).username}'s`)
  })

  it('refuses, with nothing changed, when the one that had to go back cannot be put there', () => {
    const one = army(flying(movementGame(), B), C, at(1, 1))
    const two = put(one.state, B, 'figures/bluescout', at(0, 1))
    const scout = two.board.pieces.at(-1)?.id ?? ''
    const baseline = saved(two)
    // C's army goes and comes back; B's scout then flies over it, where it may not stop
    const back = walk(walk(baseline, C, one.id, at(1, 2)), C, one.id, at(1, 1))
    const flown = walk(back, B, scout, at(1, 1), at(2, 1))

    expect(unwrapErr(lock(flown, at(1, 1), back))).toMatchObject({ reason: expect.stringContaining('cannot be left on B2') })
  })
})

it('says why a Spy that was spent does not help', () => {
  const state = movementGame()
  const without = { ...state, players: state.players.map((p) => p.playerId === A ? { ...p, items: [] } : p) }
  expect(assistedAvailability(without, A, 'communism')?.reason).toContain('A Spy already spent cannot move a figure back.')
})

describe('a Communism that moved figures back, cancelled later', () => {
  it('rewinds in full also after others have played on, and is not then silently replayed', () => {
    const card = withCardInHand(movementGame(), 'Primetime TV', B)
    const placed = army(card.state, B, at(1, 1))
    const baseline = saved(placed.state)
    const later = saved(walk(baseline, B, placed.id, at(1, 2), at(1, 3)))
    const done = saved(unwrap(lock(later, at(1, 2), baseline)))
    const playedOn = saved(unwrap(draw(done, { playerId: D, sheetName: 'CULTURE_1', confirmedOutOfTurn: true })))
    const logId = done.assistedActions.at(-1)?.logId ?? ''

    const cancelled = saved(unwrap(applyCancellation(playedOn, { playerId: B, requestId: 'tv', command: { logId, itemId: card.itemId } }, later)))
    expect(squareOf(cancelled, placed.id)).toEqual(at(1, 3))
    expect(cancelled.cancellations?.pending).toBeUndefined()

    // The walk is on the board again, so it is found; what came in between refuses, and nothing is spent
    expect(communismRewindRevision(cancelled, A, at(1, 2))).toBe(baseline.rev)
    expect(unwrapErr(performAssistedAction(cancelled, { playerId: A, action: 'communism', requestId: 'again', payload: { square: at(1, 2) }, confirmedRepeat: true }, baseline)))
      .toMatchObject({ reason: expect.stringContaining('cancelled since') })
  })

  it('leaves a second use listed under every phase tab', () => {
    const done = unwrap(lock(movementGame(), at(3, 3)))
    expect(assistedAvailability(done, A, 'communism')).toMatchObject({ status: 'used', anyPlayersMovement: true })
  })
})

const flying = (state: GameState, playerId: string): GameState =>
  unwrap(revealTech(unwrap(chooseTech(state, { playerId, techName: 'Flight' })), { playerId, techName: 'Flight' }))

/** `owner` has an army on 1,2; B's army, with Flight, passes over it from 1,1 to 1,3 without a battle. */
function flownOver(owner: string) {
  const under = army(flying(movementGame(), B), owner, at(1, 2))
  const placed = army(under.state, B, at(1, 1))
  const baseline = saved(placed.state)
  const later = walk(baseline, B, placed.id, at(1, 2), at(1, 3))
  expect(later.battle).toBeNull()
  return { baseline, later, id: placed.id }
}

const battleOf = (state: GameState) => state.battle && {
  attacker: state.battle.attacker.kind === 'player' ? state.battle.attacker.playerId : 'barbarians',
  defender: state.battle.defender.kind === 'player' ? state.battle.defender.playerId : 'barbarians',
}

describe('a figure brought back onto other players', () => {
  it('starts a battle with the army it flew over, attacker the mover', () => {
    for (const owner of [A, C]) {
      const { baseline, later, id } = flownOver(owner)
      const done = unwrap(lock(later, at(1, 2), baseline))
      expect(squareOf(done, id)).toEqual(at(1, 2))
      expect(battleOf(done)).toEqual({ attacker: B, defender: owner })
      expect(done.log.some((line) => line.publicLog.includes('has initiated a battle'))).toBe(true)
    }
  })

  it('says to start the battle by hand when one is already on', () => {
    const { baseline, later } = flownOver(C)
    const busy = (state: GameState): GameState => unwrap(initiateBattle(state, { initiatorId: D, opponentId: A }))
    const done = unwrap(lock(busy(later), at(1, 2), busy(baseline)))
    expect(battleOf(done)).toEqual({ attacker: D, defender: A })
    expect(done.log.at(-1)?.publicLog).toContain('start their battle by hand')
  })
})

describe('what arriving on the square starts', () => {
  it('leaves the board Undo alone when nothing is brought back', () => {
    const placed = army(movementGame(), B, at(1, 1))
    const after = walk(saved(placed.state), B, placed.id, at(1, 2))
    const done = unwrap(lock(after, at(3, 3)))
    expect(done.board.undoFloor).toBe(after.board.undoFloor)
    expect(undoLastBoardChange(done, B).ok).toBe(true)
  })

  it('makes the one who came later the attacker, of two who walked through', () => {
    const one = army(movementGame(), B, at(1, 1))
    const two = army(one.state, C, at(2, 2))
    const baseline = saved(two.state)
    const after = walk(walk(baseline, B, one.id, at(1, 2), at(1, 3)), C, two.id, at(1, 2), at(0, 2))

    const done = unwrap(lock(after, at(1, 2), baseline))
    expect(battleOf(done)).toEqual({ attacker: C, defender: B })
  })

  it('starts the first one’s battle when two fly over the same army', () => {
    const under = army(flying(flying(movementGame(), B), C), A, at(1, 2))
    const one = army(under.state, B, at(1, 1))
    const two = army(one.state, C, at(2, 2))
    const baseline = saved(two.state)
    const after = walk(walk(baseline, B, one.id, at(1, 2), at(1, 3)), C, two.id, at(1, 2), at(0, 2))

    const done = unwrap(lock(after, at(1, 2), baseline))
    expect(battleOf(done)).toEqual({ attacker: B, defender: A })
    expect(squareOf(done, two.id)).toEqual(at(1, 2))
  })

  it('writes the by-hand line once for a group', () => {
    const under = army(flying(movementGame(), B), C, at(1, 2))
    const one = army(under.state, B, at(1, 1))
    const two = army(one.state, B, at(1, 1))
    const busy = unwrap(initiateBattle(two.state, { initiatorId: D, opponentId: A }))
    const baseline = saved(busy)
    const after = saved(unwrap(travelGroup(baseline, { playerId: B, pieceIds: [one.id, two.id], column: 1, row: 3, route: [at(1, 2), at(1, 3)] })))

    const done = unwrap(lock(after, at(1, 2), baseline))
    expect(done.log.filter((line) => line.publicLog.includes('start their battle by hand'))).toHaveLength(1)
  })

  it('kills lone scouts it flew over', () => {
    const under = put(flying(movementGame(), B), C, 'figures/greenscout', at(1, 2))
    const scoutId = under.board.pieces.at(-1)?.id ?? ''
    const placed = army(under, B, at(1, 1))
    const baseline = saved(placed.state)
    const after = walk(baseline, B, placed.id, at(1, 2), at(1, 3))

    const done = unwrap(lock(after, at(1, 2), baseline))
    expect(done.board.pieces.some((p) => p.id === scoutId)).toBe(false)
    expect(done.battle).toBeNull()
  })

  it('attacks a city it flew over', () => {
    const under = put(flying(movementGame(), B), C, 'cities/greencity2', at(1, 2))
    const placed = army(under, B, at(1, 1))
    const baseline = saved(placed.state)
    const after = walk(baseline, B, placed.id, at(1, 2), at(1, 3))

    const done = unwrap(lock(after, at(1, 2), baseline))
    expect(battleOf(done)).toEqual({ attacker: B, defender: C })
  })
})

describe('a rewind and a figure stopped by another one moving', () => {
  it('keeps it stopped when the walk that stopped it is made again', () => {
    const first = army(movementGame(), B, at(3, 1))
    const second = army(first.state, B, at(1, 1))
    const baseline = walk(saved(second.state), B, first.id, at(3, 2))
    const later = walk(baseline, B, second.id, at(1, 2), at(1, 3))
    const movement = (state: GameState) => state.board.pieces.find((piece) => piece.id === first.id)?.movement
    expect(movement(later)).toMatchObject({ used: 1, locked: true, endedByAnother: true })

    const done = unwrap(lock(later, at(1, 2), baseline))

    expect(squareOf(done, second.id)).toEqual(at(1, 2))
    expect(movement(done)).toMatchObject({ used: 1, locked: true, endedByAnother: true })
  })
})
