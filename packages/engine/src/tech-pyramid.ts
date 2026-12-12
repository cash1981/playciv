/**
 * The tech pyramid's room (rulebook, "The Tech Pyramid"): a level I tech can always be placed, a level II tech must be placed above two
 * level I techs already in the pyramid, a level III tech above two level II techs, and so on, so there are never more level N techs
 * than the level below has, less one (3 level I allow 2 level II, which allow 1 level III). The rows have 5, 4, 3, 2 and 1 places.
 * A civ's starting tech sits in the bottom row whatever its level, as it is listed in the tree. Placement is bookkeeping, so nothing
 * refuses a tech that does not fit; this says whether one does, for the lists of free techs and for a warning the player can override.
 *
 * Which techs count is the caller's: a card face down is in the pyramid too, so the player's own view passes everything they hold, but
 * the public lists (what a tech exchange may offer another player) pass only the revealed techs, so a hidden tech never changes what is
 * offered.
 */

/** The places in each row of the pyramid, by level. */
export const PYRAMID_PLACES: Readonly<Record<number, number>> = { 1: 5, 2: 4, 3: 3, 4: 2, 5: 1 }

/** A tech (or a blank occupant such as Sir Isaac Newton's) on the pyramid: the row it sits in is `slot`, else its `level`. */
export interface PyramidOccupant {
  readonly level?: number
  readonly slot?: number
}

const rowOf = (occupant: PyramidOccupant): number => occupant.slot ?? occupant.level ?? 0

/**
 * Why a tech of `level` has no room on the pyramid of `occupants`, or `undefined` when it has: its row is full, or the row below does
 * not have two more techs than this row. A level I tech always has room.
 */
export function pyramidNoRoomReason(occupants: readonly PyramidOccupant[], level: number): string | undefined {
  const places = PYRAMID_PLACES[level]
  if (places === undefined || level === 1) return undefined
  const inRow = occupants.filter((occupant) => rowOf(occupant) === level).length
  if (inRow >= places) return `The level ${level} row of the pyramid is full (${places} places).`
  const below = occupants.filter((occupant) => rowOf(occupant) === level - 1).length
  if (below >= inRow + 2) return undefined
  return `The pyramid has no room for a level ${level} tech: a level ${level} tech goes above two level ${level - 1} techs, so it needs two more level ${level - 1} techs than level ${level} techs (there are ${below} and ${inRow}).`
}
