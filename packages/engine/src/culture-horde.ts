/**
 * Roaming Horde (culture event, level II, Movement): "Choose an army figure or city token within four squares (no
 * diagonals) of a village token or revealed village icon. That figure or city is immediately attacked by rank II
 * barbarians." Rulings (human, 2026-12-11): the player who plays the card plays the barbarians; a revealed village is a
 * village token or a village icon with no marker (building, wonder, Great Person) on it, and a figure standing on it
 * does not matter; a scout or a group of scouts is never a target; the card is played in the player's own Movement phase.
 *
 * Like Defection the card is played from the map: the engine lists the legal targets (`hordeSquaresOf`), the player clicks
 * one, and the engine works them out again from the game as it stands (`applyHorde`). The attacked "figure" is every army
 * of the chosen owner on the square, and a city is attacked on one of its centre squares.
 *
 * The play opens a battle in which the barbarians ATTACK (`initiateBarbarianAttack`): the player of the card draws three
 * barbarians and plays them, the target defends and places first, except against a walled city, where the barbarians open
 * (ruling 292). There is no loot, Code of Laws is the target's only, and the result is settled by hand as in any battle.
 *
 * Undo: while the battle is exactly as the card opened it and the three barbarians are still unplaced in the hand, an undo
 * vote takes the card back, calls the battle off and returns the barbarians to their decks.
 */

import { cityCentredAt, figureKindOf } from './disband.js'
import { mapCellOf, pieceColorOf } from './blockade.js'
import type { Cell } from './blockade.js'
import type { Battle } from './battle.js'
import { isMapCell, mapTop } from './board.js'
import type { Board, BoardPiece } from './board.js'
import { blockingCells } from './empty-square.js'
import { squareLabel } from './build-options.js'
import { isWalled } from './city-defence.js'
import { shuffleSheetTwice } from './assisted-culture.js'
import { playerOf, withPlayerHand } from './assisted-core.js'
import { initiateBarbarianAttack } from './actions/arena.js'
import { tileOnMap } from './actions/tile-tokens.js'
import { drawBarbarians } from './actions/draw.js'
import { describeError } from './errors.js'
import type { EngineError } from './errors.js'
import { deckWith } from './item-number.js'
import { figureBelongsTo } from './movement.js'
import { displayedSquare, tileSquareAt } from './terrain.js'
import { tileTokenSquares } from './tile-icons.js'
import { err, ok } from './result.js'
import type { Result } from './result.js'
import type { EndedBattle, GameState, Playerhand } from './state.js'

export const HORDE_CARD = 'Roaming Horde'

/** Squares from a village token or revealed village icon (no diagonals) within which a figure or city can be attacked. */
export const HORDE_RANGE = 4

/** What a square offers the card: the army of one owner, or the city of one owner. */
export interface HordeTarget {
  readonly kind: 'army' | 'city'
  readonly ownerId: string
  readonly ownerName: string
  /** What the popup names, for example "Red's army" or "Red's city". */
  readonly label: string
  /** A walled city only: the barbarians open the battle against it, so the popup says so. */
  readonly walled?: true
}

/** A map square holding something the card can attack. */
export interface HordeSquare {
  readonly column: number
  readonly row: number
  readonly label: string
  /** Squares from the nearest revealed village, without diagonals. */
  readonly distance: number
  /** One entry per owner and kind: a square can hold armies of several players, or an army in a city. */
  readonly targets: readonly HordeTarget[]
}

/** What the player chose: a square, whose it is and whether the army or the city is attacked. */
export interface HordeChoice {
  readonly column: number
  readonly row: number
  readonly ownerId: string
  readonly kind: 'army' | 'city'
}

/** What is kept on the record of the card. */
export interface HordeEffect {
  /** The battle the card opened. */
  readonly battleId: string
  readonly targetId: string
  readonly square: { readonly column: number; readonly row: number; readonly label: string }
  readonly kind: 'army' | 'city'
  /** The three barbarian cards the player drew, in their hand until placed: an undo returns exactly these. */
  readonly barbarianIds: readonly string[]
  /** The battle as the card opened it, so an undo can tell that nothing has happened in it since. */
  readonly opened: Battle
  /**
   * The battlehands of the controller and the target as the card opened the battle (`battlehandKey`): drawing or revealing a
   * battle force afterwards closes the undo, since calling the fight off would leave those cards behind. Absent on a record
   * made before this was kept.
   */
  readonly battlehands?: readonly { readonly playerId: string; readonly key: string }[]
  /** The battle that had just ended when the card was played (the card clears it, as any new battle does). */
  readonly endedBefore?: EndedBattle
}

const keyOf = (cell: Cell): string => `${cell.column},${cell.row}`

/** Markers that cover a village icon: it is revealed only while none of them stands on its square. */
const COVERS_VILLAGE: ReadonlySet<string> = new Set(['building', 'wonder', 'greatperson'])

/**
 * The map squares of the village icons printed on the faceup tiles that lie on the map, whether or not a token still lies on them
 * (a collected token leaves the printed icon). A facedown tile has no icon, an empty slot no tile, and a tile covered by another
 * tile shows nothing on that square. The geometry is that of `seedTileTokens`.
 */
function printedVillageCells(board: Board): readonly Cell[] {
  const size = board.squareSize
  const cells: Cell[] = []
  for (const tile of board.pieces) {
    if (tile.category !== 'tile' || !tileOnMap(board, tile)) continue
    for (const icon of tileTokenSquares(tile.assetId)) {
      if (icon.assetId !== 'resources/village') continue
      const [row, column] = displayedSquare(icon.row, icon.column, tile.rotation)
      const x = tile.x + (column + 0.5) * size
      const y = tile.y + (row + 0.5) * size
      // The topmost tile under the square is the one whose icon shows
      if (tileSquareAt(board, x, y)?.assetId !== tile.assetId) continue
      const cell = { column: Math.floor(x / size), row: Math.floor((y - mapTop(board)) / size) }
      if (isMapCell(board, cell.column, cell.row)) cells.push(cell)
    }
  }
  return cells
}

/**
 * The squares of every village token and revealed village icon on the map: a village token on a map square, and the printed village
 * icon of a faceup tile, one entry per square. A building, wonder or Great Person on the square covers either.
 */
export function hordeVillageCells(state: GameState): readonly Cell[] {
  const covered = new Set(
    state.board.pieces.filter((piece) => COVERS_VILLAGE.has(piece.category)).flatMap((piece) => blockingCells(state.board, piece).map(keyOf)),
  )
  const cells = new Map<string, Cell>()
  const add = (cell: Cell | null): void => {
    if (cell !== null && !covered.has(keyOf(cell))) cells.set(keyOf(cell), cell)
  }
  for (const piece of state.board.pieces) {
    if (piece.assetId === 'resources/village') add(mapCellOf(state.board, piece))
  }
  for (const cell of printedVillageCells(state.board)) add(cell)
  return [...cells.values()]
}

/** The squares holding an army or a city of another player within the card's range of a village, in map order. */
export function hordeSquaresOf(state: GameState, player: Playerhand): readonly HordeSquare[] {
  const villages = hordeVillageCells(state)
  if (villages.length === 0) return []
  const bySquare = new Map<string, { cell: Cell; targets: HordeTarget[] }>()
  const add = (cell: Cell, target: HordeTarget): void => {
    const found = bySquare.get(keyOf(cell)) ?? { cell, targets: [] }
    if (!found.targets.some((entry) => entry.ownerId === target.ownerId && entry.kind === target.kind)) found.targets.push(target)
    bySquare.set(keyOf(cell), found)
  }
  for (const owner of state.players) {
    if (owner.playerId === player.playerId) continue
    const colour = owner.color?.toLowerCase()
    for (const piece of state.board.pieces) {
      if (piece.category === 'figure' && figureKindOf(piece) === 'army' && figureBelongsTo(owner, piece)) {
        const cell = mapCellOf(state.board, piece)
        if (cell !== null) add(cell, { kind: 'army', ownerId: owner.playerId, ownerName: owner.username, label: `${owner.username}'s army` })
      } else if (piece.category === 'city' && colour !== undefined && pieceColorOf(piece) === colour) {
        for (const cell of blockingCells(state.board, piece)) {
          add(cell, { kind: 'city', ownerId: owner.playerId, ownerName: owner.username, label: `${owner.username}'s city`, ...(isWalled(piece) ? { walled: true as const } : {}) })
        }
      }
    }
  }
  return [...bySquare.values()]
    .map(({ cell, targets }): HordeSquare => ({
      column: cell.column,
      row: cell.row,
      label: squareLabel(cell),
      distance: Math.min(...villages.map((village) => Math.abs(village.column - cell.column) + Math.abs(village.row - cell.row))),
      targets,
    }))
    .filter((square) => square.distance <= HORDE_RANGE)
    .sort((a, b) => a.row - b.row || a.column - b.column)
}

/**
 * Why the card cannot be played now, or `undefined`: a battle is on, the player still holds barbarians, or the barbarian
 * decks cannot give three units. Written for the player. The phase and the targets are checked by the caller.
 */
export function hordeBlock(state: GameState, player: Playerhand): string | undefined {
  if (state.battle !== null) return 'A battle is already being fought. End it before playing Roaming Horde.'
  if (player.barbarians.length > 0) return 'You still hold barbarian units. Discard your barbarians first.'
  // The draw is tried on a copy, so it answers exactly what the play will meet (reshuffles and fallbacks included)
  if (!drawBarbarians(state, player.playerId).ok) return 'No barbarian units are left in the decks or the discard piles to attack with.'
  return undefined
}

/** Why the card has nothing to attack: no village on the map, or nobody of another player within reach of one. */
export function hordeNoTargetText(state: GameState): string {
  return hordeVillageCells(state).length === 0
    ? 'No village token or revealed village icon is on the map, so Roaming Horde has nothing to attack. A village icon under a building, wonder or Great Person is not revealed.'
    : `No army or city of another player is within ${HORDE_RANGE} squares (no diagonals) of a village token or revealed village icon, so Roaming Horde has nothing to attack.`
}

export interface AppliedHorde {
  readonly state: GameState
  readonly effect: HordeEffect
  readonly said: string
}

/** The sentence for a refusal of the arena. */
function arenaRefusal(error: EngineError): string {
  switch (error.kind) {
    case 'BATTLE_ALREADY_ACTIVE':
      return 'A battle is already being fought. End it before playing Roaming Horde.'
    case 'BARBARIANS_NOT_DISCARDED':
      return 'You still hold barbarian units. Discard your barbarians first.'
    case 'NO_MORE_ITEMS':
      return 'No barbarian units are left in the decks or the discard piles to attack with.'
    default:
      return describeError(error)
  }
}

/**
 * Checks the chosen target against the game as it stands and opens the battle. `Err` is a sentence for the player, and
 * then nothing has changed. The line of the arena is left out: the card's own line tells the table.
 */
export function applyHorde(
  state: GameState,
  player: Playerhand,
  choice: HordeChoice | undefined,
  targets: readonly Playerhand[],
): Result<AppliedHorde, string> {
  if (choice === undefined) return err('Choose the army or city on the map that Roaming Horde attacks.')
  const label = squareLabel(choice)
  const square = hordeSquaresOf(state, player).find((candidate) => candidate.column === choice.column && candidate.row === choice.row)
  const target = square?.targets.find((entry) => entry.ownerId === choice.ownerId && entry.kind === choice.kind)
  if (square === undefined || target === undefined) {
    return err(
      `${label} is not a target of Roaming Horde: it attacks an army or a city of another player within ${HORDE_RANGE} squares (no diagonals) ` +
        'of a village token or a revealed village icon (one with no building, wonder or Great Person on it).',
    )
  }
  if (targets.length !== 1 || targets[0]?.playerId !== target.ownerId) {
    return err(`Name ${target.ownerName}, whose ${choice.kind} is attacked, and nobody else.`)
  }
  const owner = playerOf(state, target.ownerId)
  if (owner === undefined) return err(`${target.ownerName} is no longer in the game.`)

  const colour = owner.color?.toLowerCase()
  const city = choice.kind === 'city' && colour !== undefined ? cityCentredAt(state.board, colour, choice) : undefined
  if (choice.kind === 'city' && city === undefined) return err(`${target.ownerName} has no city on ${label}.`)
  const armies = choice.kind === 'army' ? armiesOf(state, owner, choice) : []
  // The barbarians open against a walled city (ruling 292); against anything else the target places first
  const openingTurn = city !== undefined && isWalled(city) ? 'attacker' : 'defender'
  const what = choice.kind === 'city' ? 'city' : armies.length === 1 ? 'army' : 'armies'
  const sentence = `${target.ownerName}'s ${what} on ${label} ${what === 'armies' ? 'are' : 'is'} attacked by rank II barbarians`

  const opened = initiateBarbarianAttack(state, {
    controllerId: player.playerId,
    targetId: owner.playerId,
    rank: 2,
    openingTurn,
    ...(city === undefined ? {} : { defendedCityId: city.id }),
    publicLine: `plays Roaming Horde: ${sentence}`,
  })
  if (!opened.ok) return err(arenaRefusal(opened.error))
  const battle = opened.value.battle
  const holder = playerOf(opened.value, player.playerId)
  if (battle === null || holder === undefined) return err('The battle could not be opened.')
  // The arena's own line is the last one; the card's line replaces it (a reshuffle line before it stays, it is a public event)
  const next: GameState = { ...opened.value, log: opened.value.log.slice(0, -1) }
  return ok({
    state: next,
    effect: {
      battleId: battle.id,
      targetId: owner.playerId,
      square: { column: choice.column, row: choice.row, label },
      kind: choice.kind,
      barbarianIds: holder.barbarians.map((unit) => unit.id),
      battlehands: [player.playerId, owner.playerId].map((playerId) => ({ playerId, key: battlehandKey(next, playerId) })),
      opened: battle,
      ...(state.endedBattle == null ? {} : { endedBefore: state.endedBattle }),
    },
    said: `: ${sentence}; ${openingTurn === 'attacker' ? 'the barbarians place first against the walls' : `${target.ownerName} places first`}`,
  })
}

/** The armies of one owner on the square. */
function armiesOf(state: GameState, owner: Playerhand, cell: Cell): readonly BoardPiece[] {
  return state.board.pieces.filter((piece) => {
    if (figureKindOf(piece) !== 'army' || !figureBelongsTo(owner, piece)) return false
    const at = mapCellOf(state.board, piece)
    return at !== null && keyOf(at) === keyOf(cell)
  })
}

/** What a player's battlehand looks like for the undo check: the cards in it and whether each is hidden or already used. */
function battlehandKey(state: GameState, playerId: string): string {
  const hand = playerOf(state, playerId)?.battlehand ?? []
  return hand.map((unit) => `${unit.id}:${unit.hidden ? 1 : 0}:${unit.used ? 1 : 0}:${unit.inBattle ? 1 : 0}`).join('|')
}

/** Whether nothing has happened in the battle since the card opened it: no unit placed or gone, no card, wound or heal, the same turn. */
function untouched(battle: Battle, opened: Battle): boolean {
  return (
    battle.arena.length === 0 &&
    battle.departedUnits.length === 0 &&
    (battle.cardBonuses ?? []).length === 0 &&
    (battle.sunTzu ?? []).length === 0 &&
    (battle.zhukov ?? []).length === 0 &&
    (battle.techWounds ?? []).length === 0 &&
    (battle.heals ?? []).length === 0 &&
    battle.turn === opened.turn &&
    battle.attacker.kind === opened.attacker.kind &&
    battle.attacker.playerId === opened.attacker.playerId &&
    battle.defender.kind === opened.defender.kind &&
    battle.defender.playerId === opened.defender.playerId
  )
}

/**
 * Why the card cannot be taken back, or `undefined`: the battle it opened must still be on, exactly as it was opened, with
 * the three barbarians still unplaced in the player's hand.
 */
export function hordeUndoBlock(state: GameState, player: Playerhand, effect: HordeEffect): string | undefined {
  const battle = state.battle
  if (battle === null || battle.id !== effect.battleId) {
    return 'A battle against the barbarians has ended, so Roaming Horde cannot be undone.'
  }
  if (!untouched(battle, effect.opened)) {
    return 'A battle against the barbarians has begun, so Roaming Horde cannot be undone.'
  }
  const drawn = (effect.battlehands ?? []).find((entry) => battlehandKey(state, entry.playerId) !== entry.key)
  if (drawn !== undefined) {
    return `${playerOf(state, drawn.playerId)?.username ?? 'A player'} has drawn or revealed a battle force, so Roaming Horde cannot be undone.`
  }
  const held = player.barbarians.map((unit) => unit.id)
  if (held.length !== effect.barbarianIds.length || effect.barbarianIds.some((id) => !held.includes(id))) {
    return `The barbarians ${player.username} drew are no longer all in their hand, so Roaming Horde cannot be undone.`
  }
  return undefined
}

/** Calls the battle off and returns the barbarian cards to their decks, renumbered and shuffled. Call after `hordeUndoBlock`. */
export function undoHorde(state: GameState, player: Playerhand, effect: HordeEffect): GameState {
  const ids = new Set(effect.barbarianIds)
  const cards = player.barbarians.filter((unit) => ids.has(unit.id))
  // Back in the deck with a new item number, so the number the player saw cannot be matched to a later draw by someone else
  let current: GameState = {
    ...withPlayerHand(state, { ...player, barbarians: player.barbarians.filter((unit) => !ids.has(unit.id)) }),
    battle: null,
    endedBattle: effect.endedBefore ?? null,
  }
  current = { ...current, ...deckWith(current, cards) }
  for (const sheetName of new Set(cards.map((unit) => unit.sheetName))) current = shuffleSheetTwice(current, sheetName)
  return current
}
