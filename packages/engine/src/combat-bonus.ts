/**
 * The combat bonus (issue #197), derived from what a player has rather than
 * typed in. Like `cityCountOf` and `cultureMarkerLevelOf`, it is computed from
 * the board, the MIC stat, the government and the civilization each time it is read, so it recalculates by itself
 * whenever a building, general, wonder, figure, investment, government or
 * civilization changes and cannot drift out of step.
 *
 * Each source and its value come from the human (issue #197); there is no old
 * system behind them, since the old status sheet was typed in by hand.
 */

import { blockadeCheckFor, cityStateHolderColour, mapCellOf } from './blockade.js'
import type { BoardPiece } from './board.js'
import type { GameState, Playerhand } from './state.js'

/** Building asset ids that add to the combat bonus, and by how much. */
const BUILDING_BONUS: Readonly<Record<string, number>> = {
  'buildings/barracks': 2,
  // The Shipyard is the navy building on the board; there is no asset called Navy.
  'buildings/shipyard': 2,
  'buildings/militarydock': 4,
  'buildings/academy': 4,
}

const GENERAL_ASSET_ID = 'great people/general'
const GENERAL_BONUS = 4
/** Each pair of Military investments (MIC) is worth 4, up to 6 investments. */
const MIC_INVESTMENTS_PER_STEP = 2
const MIC_MAX_INVESTMENTS = 6
const MIC_STEP_BONUS = 4
/** The markers past which the card gives no more, and what each is worth of the bonus (for the computer). */
export const MIC_FULL = MIC_MAX_INVESTMENTS
export const MIC_BONUS_PER_MARKER = MIC_STEP_BONUS / MIC_INVESTMENTS_PER_STEP
const FUNDAMENTALISM_BONUS = 4
const FRENCH_BONUS = 2
const STATUE_OF_ZEUS_ASSET_ID = 'wonders/statueofzeus'
const STATUE_OF_ZEUS_BONUS = 6
/** City-state 4 ("1 Culture & +2 Combat bonus"): its card text, on the board piece. */
const CITY_STATE_4_ASSET_ID = 'city-states/cs4'
const CITY_STATE_4_BONUS = 2

/**
 * A player's combat bonus. Buildings and generals are attributed by `placedBy`
 * (see `buildingCountOf` in `state.ts` for why). A General counts only while
 * its token stands on a map square: one still in a player area gives nothing
 * (human, 2026-12-26). The Statue of Zeus counts only
 * for its explicit owner, wherever the piece sits (Egypt's starting wonder is
 * owned but lives in Egypt's own area, not the shared Wonders area). A building
 * or general adds nothing while a figure of another colour than the player's
 * own stands in its square (issue #241, the blockade rule; see `blockade.ts`),
 * and so does the Statue of Zeus. That is judged against the colour of the
 * player it is attributed to, so a player's own figure never switches off
 * their own piece. City-state 4 gives +2 once to the player whose army or scout
 * stood in its square first (the white army and scout are the Russian and
 * Spanish player's); a figure
 * of another colour that comes later, in a battle, does not get it, and it
 * passes on only when the holder's figures are gone. See `cityStateHolderColour`.
 */
export function combatBonusOf(state: GameState, player: Playerhand): number {
  let bonus = 0
  const colour = player.color?.toLowerCase()
  const check = colour === undefined ? undefined : blockadeCheckFor(state)
  const switchedOff = (piece: BoardPiece): boolean =>
    colour !== undefined && check !== undefined && check(piece, colour)

  for (const piece of state.board.pieces) {
    if (piece.placedBy === player.playerId) {
      const onMap = piece.assetId === GENERAL_ASSET_ID && mapCellOf(state.board, piece) !== null
      const value = (BUILDING_BONUS[piece.assetId] ?? 0) + (onMap ? GENERAL_BONUS : 0)
      if (value > 0 && !switchedOff(piece)) bonus += value
    }
    // A blockaded wonder's ability cannot be used (base rulebook p. 27).
    if (
      piece.assetId === STATUE_OF_ZEUS_ASSET_ID &&
      piece.ownerId === player.playerId &&
      !switchedOff(piece)
    ) {
      bonus += STATUE_OF_ZEUS_BONUS
    }
  }

  if (
    colour !== undefined &&
    state.board.pieces.some(
      (piece) => piece.assetId === CITY_STATE_4_ASSET_ID && cityStateHolderColour(state, piece) === colour,
    )
  ) {
    bonus += CITY_STATE_4_BONUS
  }

  const investments = Math.min(Math.max(player.stats.mic, 0), MIC_MAX_INVESTMENTS)
  bonus += Math.floor(investments / MIC_INVESTMENTS_PER_STEP) * MIC_STEP_BONUS

  if (player.government === 'Fundamentalism') bonus += FUNDAMENTALISM_BONUS
  if (player.civilization?.name === 'French') bonus += FRENCH_BONUS

  return bonus
}
