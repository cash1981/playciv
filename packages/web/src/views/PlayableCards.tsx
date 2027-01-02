/**
 * Playing a culture event or Great Person card (assisted play, part 13).
 *
 * Two places use the same {@link PlayCardControl}: the phase tabs, which list the
 * ready cards of the hand that can be played in that phase, and the hand itself, where
 * each card that can ever be played has a Play button. Whether it is enabled is the
 * engine's answer in `view.you.playableCards`; nothing here knows a card's timing. A
 * listed card's name goes to the same card in the hand.
 *
 * Playing asks first, because it takes the card out of the hand: who the card names
 * (the log says it), the resource a gift is played as, then Confirm. The game only
 * logs the play and discards the card. Except for the few cards the engine carries out
 * (`automatic`), it does not apply the effect, because another player may cancel the
 * card, so the control says so.
 */

import { useEffect, useId, useState } from 'react'

import {
  brandenburgForbiddenCells,
  CARD_TIMING_TEXT,
  GALILEO_NAME,
  cardMoveDestinations,
  cardMoveFigureChoices,
  cardMoveSources,
  cardWaterRulesOf,
  figuresAt,
  figureSources,
  galileoDestinations,
  galileoSources,
  isMapCell,
  planCardRoute,
  squareLabel,
} from '@civ/engine'
import type { CardTiming, Cell, DefectionSquare, HordeSquare, PlayableCard, SabotageSquare, TurnPhase } from '@civ/engine'

import { useT } from '../i18n/index.js'
import { api } from '../lib/api.js'
import { isCancellationCard } from '@civ/engine'
import { CancellationCardControl } from './CancellationCardControl.js'
import type { PlayerView } from '../lib/api.js'
import { pressOnce } from './AssistedActions.js'
import type { Run } from './GameView.js'
import { NEWTON, PlaceGreatPersonControl } from './PlaceGreatPersonControl.js'
import { ChoiceDialog } from './ChoiceDialog.js'
import { ActionCardThumb } from './ActionCardThumb.js'
import { cultureLevelOf } from './ItemCard.js'
import { HelpHint } from './HelpHint.js'
import { useMapPicker } from './mapPick.js'
import type { CardRoutePreview, MapPicker } from './mapPick.js'
import { goToHandItem } from './PhaseSummary.js'
import './PlayableCards.css'

/** What a Defection card kills when the player has not chosen: the first figures of the first owner, else the Great Person. */
const defaultStrike = (square: DefectionSquare, kills: number): readonly string[] => {
  const all = square.figures.filter((figure) => figure.kind === 'figure')
  // A figure whose strike takes moves back is ticked only when there is no other
  const standing = all.filter((figure) => figure.undoes !== true)
  const figures = standing.length > 0 ? standing : all
  const first = figures[0]
  if (first === undefined) return square.figures.slice(0, 1).map((figure) => figure.id)
  return figures.filter((figure) => figure.ownerId === first.ownerId).slice(0, kills).map((figure) => figure.id)
}

/** Ticks or unticks one figure: a Great Person stands alone, figures are of one player, and no more than the card kills. */
const toggleStrike = (square: DefectionSquare, picked: readonly string[], id: string, kills: number): readonly string[] => {
  if (picked.includes(id)) return picked.filter((other) => other !== id)
  const figure = square.figures.find((candidate) => candidate.id === id)
  if (figure === undefined) return picked
  if (figure.kind === 'greatperson') return [id]
  const kept = picked.filter((other) => {
    const held = square.figures.find((candidate) => candidate.id === other)
    return held?.kind === 'figure' && held.ownerId === figure.ownerId
  })
  return [...kept, id].slice(-kills)
}

/** Ticks or unticks one building: no more than the card destroys, the newest ticks kept. */
const toggleBuilding = (picked: readonly string[], id: string, destroys: number): readonly string[] =>
  picked.includes(id) ? picked.filter((other) => other !== id) : [...picked, id].slice(-destroys)

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** "Start of turn", "Start of turn or city management": where the card is played. */
export const timingLabel = (timings: readonly CardTiming[]): string =>
  capitalized(timings.map((timing) => CARD_TIMING_TEXT[timing]).join(' or '))

/** The most players a card can name that the picker must keep inside its limit. */
const targetLimit = (card: PlayableCard): { readonly min: number; readonly max: number } =>
  card.targets.kind === 'players' ? card.targets : { min: 0, max: 0 }

const moveDestinationEmptyNote = (count: number): React.JSX.Element | null =>
  count === 0 ? <p className="muted">No empty destination square is left.</p> : null

interface ControlProps {
  readonly card: PlayableCard
  readonly gameId: string
  readonly view: PlayerView
  readonly busy: boolean
  readonly readOnly?: boolean
  readonly run: Run
}

/** A square offered for a waypoint of a card's route. */
type PickableWaypoint = Cell & { readonly label: string }

const harborKeyOf = (choice: { readonly cityPieceId: string; readonly column: number; readonly row: number }): string =>
  `${choice.cityPieceId}:${choice.column},${choice.row}`

/**
 * Draws a movement card's route on the map while it is mounted (the form is open) and clears it when it changes
 * away or unmounts: the card form closing, being cancelled or the card being played all remove it.
 */
function CardRouteOverlay({
  picker,
  preview,
}: {
  readonly picker: MapPicker
  readonly preview: CardRoutePreview | null
}): null {
  const key = preview === null ? '' : `${preview.route.map((cell) => `${cell.column},${cell.row}`).join('|')}/${preview.via.map((cell) => `${cell.column},${cell.row}`).join('|')}`
  useEffect(() => {
    picker.showRoute?.(preview)
    return () => picker.showRoute?.(null)
    // The key stands for the content of `preview`
  }, [picker, key])
  return null
}

/** The route being chosen for a movement culture card: where it starts and ends, and the waypoints between. */
interface CardRouteDraft {
  readonly from: Cell
  readonly to: Cell
  readonly via: readonly Cell[]
  /** The figure a one-figure card moves; `null` for a group card. */
  readonly figureId: string | null
  /**
   * The group a group card moves, as picked: whose figures stand on the source square (`groupKeyAt`). A live refresh that puts
   * another group there makes the draft stale: the route was drawn for other figures. `null` for a one-figure card.
   */
  readonly group: string | null
}

/**
 * The Play button of one card, with its form while it is open. Disabled, with the
 * reason as text, when the card cannot be played now.
 */
export function PlayCardControl({
  card,
  gameId,
  view,
  busy,
  readOnly = false,
  run,
}: ControlProps): React.JSX.Element | null {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [chosen, setChosen] = useState<readonly string[]>([])
  // The United Nations owners the player has asked and who agreed to a culture event against them
  const [agreed, setAgreed] = useState<readonly string[]>([])
  const [resource, setResource] = useState('')
  const [coinSource, setCoinSource] = useState('')
  const [substitute, setSubstitute] = useState('')
  const [teslaTech, setTeslaTech] = useState('')
  const [cityId, setCityId] = useState('')
  const [convertFrom, setConvertFrom] = useState<'trade' | 'culture'>('trade')
  const [convertAmount, setConvertAmount] = useState('')
  const [harborKeys, setHarborKeys] = useState<readonly string[]>([])
  const [discardIds, setDiscardIds] = useState<readonly string[]>([])
  const [unitChoices, setUnitChoices] = useState<readonly string[]>([])
  const [unitCount, setUnitCount] = useState<number | null>(null)
  const [moveFrom, setMoveFrom] = useState<{ readonly column: number; readonly row: number } | null>(null)
  const [moveTo, setMoveTo] = useState<{ readonly column: number; readonly row: number } | null>(null)
  const [moveHint, setMoveHint] = useState<string | null>(null)
  // Migrants and its kin: the route from the source to the destination, steered through waypoints, drawn on the map
  const [storedRouteDraft, setRouteDraft] = useState<CardRouteDraft | null>(null)
  const [moveFigureId, setMoveFigureId] = useState<string | null>(null)
  const [hannibalSelected, setHannibalSelected] = useState<readonly string[]>([])
  // Counterfeiters, Depression, Bank Scandal: the counter each target loses a coin from, by player
  const [coinPickBy, setCoinPickBy] = useState<Readonly<Record<string, string>>>({})
  // Drought, Deforestation, Flooding: the square chosen for the disaster token
  const [disasterCell, setDisasterCell] = useState<{ readonly column: number; readonly row: number } | null>(null)
  const [disasterHint, setDisasterHint] = useState<string | null>(null)
  // The square just clicked on the map, waiting for the player to confirm it in a popup
  const [disasterAsk, setDisasterAsk] = useState<{ readonly column: number; readonly row: number; readonly label: string } | null>(null)
  // Defection, Mass Defection, Wholesale Defection: the square just clicked on the map and the figures ticked to die, in a popup
  const [defectionAsk, setDefectionAsk] = useState<{ readonly square: DefectionSquare; readonly picked: readonly string[] } | null>(null)
  // Roaming Horde: the square just clicked on the map and which of the army or city on it (by owner and kind) is attacked, in a popup
  const [hordeAsk, setHordeAsk] = useState<{ readonly square: HordeSquare; readonly target: string } | null>(null)
  // Sabotage, Catastrophe, Disaster: the squares clicked on the map (Disaster may take a second) and the buildings ticked to be destroyed
  const [sabotageAsk, setSabotageAsk] = useState<{ readonly squares: readonly SabotageSquare[]; readonly picked: readonly string[] } | null>(null)
  // Migrants, Colonists, Immigrants in City Management: the open dialog and, for each policy ticked, what it becomes
  const [policyAsk, setPolicyAsk] = useState<Readonly<Record<string, string>> | null>(null)
  const mapPicker = useMapPicker()
  const formId = useId()
  if (view.you === null) return null
  const viewer = view.you

  const ready = card.status === 'ready'
  // A kept Great Person that has been used stays faceup: it is shown as in effect, with no button
  if (card.inEffect) {
    return (
      <div className="play-card">
        <span className="tag revealed" title={card.reason}>
          In effect
        </span>
      </div>
    )
  }
  const others = view.opponents
  const { min, max } = targetLimit(card)
  const needsResource = card.resources.length > 0
  const needsCoin = card.coinSources.length > 0
  const needsSubstitute = card.substituteResources.length > 0
  const conversion = card.conversion ?? null
  const convertHeld = conversion === null ? 0 : conversion[convertFrom]
  const convertWhole = Number(convertAmount)
  const convertValid = conversion === null || (Number.isInteger(convertWhole) && convertWhole >= 1 && convertWhole <= convertHeld)
  // Nikola Tesla: the techs just added in Research that can go one row lower; a refresh can take one away
  const tesla = card.tesla ?? null
  const chosenTesla =
    tesla === null ? '' : (tesla.find((choice) => choice.name === teslaTech)?.name ?? (tesla.length === 1 ? (tesla[0]?.name ?? '') : ''))
  const cityChoices = card.cities ?? null
  const chosenCity = cityChoices === null ? '' : (cityChoices.find((choice) => choice.cityPieceId === cityId) ?? (cityChoices.length === 1 ? cityChoices[0] : undefined))?.cityPieceId ?? ''
  const harborChoices = card.harbors ?? null
  // A live refresh can take a square away: only the ticked squares still on offer count
  const chosenHarborKeys =
    harborChoices === null ? [] : harborKeys.filter((key) => harborChoices.some((choice) => harborKeyOf(choice) === key))
  const harborsValid = harborChoices === null || (chosenHarborKeys.length >= 1 && chosenHarborKeys.length <= 3)
  const cultureHand = card.cultureHand ?? null
  // A refresh can take a card out of the hand: only the ticked cards still there count
  const chosenDiscards =
    cultureHand === null ? [] : discardIds.filter((id) => cultureHand.some((held) => held.itemId === id))
  // Gustavus Adolphus: one deck for each unit of the battle force, the first deck until another is chosen
  const gustavus = card.gustavus ?? null
  // Duty and Honor, Nationalism and Patriotism: up to the card's number of units, as many as the player chooses
  const freeUnits = card.freeUnits ?? null
  const freeCount = freeUnits === null ? 0 : Math.min(freeUnits.max, Math.max(1, unitCount ?? freeUnits.max))
  const unitPlan = gustavus !== null ? gustavus : freeUnits === null ? null : { count: freeCount, sheets: freeUnits.sheets }
  const chosenUnits =
    unitPlan === null
      ? []
      : Array.from({ length: unitPlan.count }, (_, index) => {
          const picked = unitChoices[index]
          return picked !== undefined && unitPlan.sheets.includes(picked) ? picked : (unitPlan.sheets[0] ?? '')
        })
  const isGalileo = card.name === GALILEO_NAME
  const cardMove = card.mapMove ?? null
  const isMapMove = isGalileo || cardMove !== null
  const turnNumber = view.activeTurn?.turnNumber ?? 0
  // A card that must name exactly one player, in a game with one other player, has no choice to make
  const effective =
    card.targets.kind === 'players' && min >= 1 && others.length === 1 && chosen.length === 0
      ? others.map((opponent) => opponent.playerId)
      : chosen
  // The coin cards: every named player who holds a coin token is hit, and the player of the card picks the counter
  const coinTargets = card.coinTargets ?? null
  const coinAffected =
    coinTargets === null
      ? []
      : coinTargets.filter((target) => card.targets.kind === 'allOthers' || effective.includes(target.playerId))
  const coinPickOf = (target: { readonly playerId: string; readonly counters: readonly { readonly key: string }[] }): string => {
    const picked = coinPickBy[target.playerId]
    if (picked !== undefined && target.counters.some((counter) => counter.key === picked)) return picked
    return target.counters.length === 1 ? (target.counters[0]?.key ?? '') : ''
  }
  const coinValid = coinTargets === null || (coinAffected.length >= 1 && coinAffected.every((target) => coinPickOf(target) !== ''))
  // The disaster cards: the engine lists the legal squares, and a refresh can take the chosen one away
  const disasterSquares = card.squares ?? null
  const chosenDisaster =
    disasterSquares === null || disasterCell === null
      ? null
      : (disasterSquares.find((square) => square.column === disasterCell.column && square.row === disasterCell.row) ?? null)
  const disasterValid = disasterSquares === null || chosenDisaster !== null
  // Defection and its kin: the engine lists the squares in reach that hold figures of other players, shown on the map
  const defection = card.defection ?? null
  const defectionSquares = defection?.squares ?? null
  // Roaming Horde: the engine lists the squares with an army or city of another player near a village, shown on the map
  const horde = card.horde ?? null
  // The policy switch: the engine lists what each held policy may become; a refresh can take a policy or a replacement away
  const policySwitch = card.policySwitch ?? null
  const policyPicks =
    policySwitch === null || policyAsk === null
      ? []
      : policySwitch.held.flatMap((held) => {
          const to = policyAsk[held.name]
          return to !== undefined && held.replacements.includes(to) ? [{ from: held.name, to }] : []
        })
  const policyTicked = policySwitch === null || policyAsk === null ? [] : policySwitch.held.filter((held) => policyAsk[held.name] !== undefined)
  const policyDuplicate = new Set(policyPicks.map((pick) => pick.to)).size !== policyPicks.length
  const policyValid =
    policySwitch !== null &&
    policyTicked.length >= 1 &&
    policyTicked.length <= policySwitch.max &&
    policyPicks.length === policyTicked.length &&
    !policyDuplicate
  // Sabotage and its kin: the engine lists the squares in reach that hold buildings of other players, shown on the map
  const sabotage = card.sabotage ?? null
  const sabotageSquares = sabotage?.squares ?? null
  const viewerForbidden = brandenburgForbiddenCells(view.brandenburgZones, viewer.playerId)
  const isLockedSquare = (cell: { readonly column: number; readonly row: number }): boolean =>
    view.communismLocks.some((locked) => locked.column === cell.column && locked.row === cell.row)
  const groupHoldersAt = (from: { readonly column: number; readonly row: number }) =>
    others.filter((opponent) => figuresAt(view.board, opponent, from).length > 0)
  // How many figures a group card moves together from the square: they all stand on a square of the owner's own they pass
  const groupMovingAt = (from: { readonly column: number; readonly row: number }): number => {
    const holder = groupHoldersAt(from)[0]
    return holder === undefined ? 1 : figuresAt(view.board, holder, from).length
  }
  /** Whose figures stand on the square, and which: what a group card would move from it, to tell a changed group from the one picked. */
  const groupKeyAt = (from: { readonly column: number; readonly row: number }): string =>
    groupHoldersAt(from)
      .map((holder) => `${holder.playerId}:${figuresAt(view.board, holder, from).map((piece) => piece.id).sort().join(',')}`)
      .join(';')
  const groupSourceCells = (() => {
    if (cardMove?.kind !== 'group') return []
    const cells = new Map<string, { column: number; row: number }>()
    for (const opponent of others) {
      for (const cell of cardMoveSources(view.board, opponent, turnNumber, 'group')) {
        cells.set(`${cell.column},${cell.row}`, cell)
      }
    }
    return [...cells.values()].filter((cell) => groupHoldersAt(cell).length === 1)
  })()
  const moveSourceCells = (
    isGalileo
      ? galileoSources(view.board, viewer, turnNumber)
      : cardMove?.kind === 'one'
        ? cardMoveSources(view.board, viewer, turnNumber, 'one')
        : cardMove?.kind === 'hannibal'
          ? cardMoveSources(view.board, viewer, turnNumber, 'hannibal')
          : groupSourceCells
  ).filter((cell) => !isLockedSquare(cell))
  const moveFigureChoices =
    cardMove?.kind === 'one' && moveFrom !== null
      ? cardMoveFigureChoices(view.board, viewer, moveFrom, turnNumber, 'one')
      : []
  const hannibalSourceFigures =
    cardMove?.kind === 'hannibal' && moveFrom !== null
      ? cardMoveFigureChoices(view.board, viewer, moveFrom, turnNumber, 'hannibal')
      : []
  const hannibalDestinationCount =
    cardMove?.kind === 'hannibal' && moveTo !== null
      ? figuresAt(view.board, viewer, moveTo).length
      : 0
  const hannibalRoom = Math.max(0, viewer.stackingLimit - hannibalDestinationCount)
  const hannibalNeedsChoice =
    cardMove?.kind === 'hannibal' &&
    moveTo !== null &&
    hannibalSourceFigures.length > 1
  // The rules of a movement culture card's travel, for the search for destinations and for the planned route alike
  const cardRulesFor = (from: Cell) => {
    const one = cardMove?.kind === 'one'
    const holder = groupHoldersAt(from)[0]
    return {
      water: one ? cardWaterRulesOf(viewer) : { cross: false, end: false },
      flight: one
        ? viewer.techsChosen.some((tech) => tech.name === 'Flight' && !tech.hidden)
        : holder?.revealedTechs.some((tech) => tech.name === 'Flight') === true,
      locks: view.communismLocks,
      forbidden: one ? viewerForbidden : brandenburgForbiddenCells(view.brandenburgZones, holder?.playerId ?? ''),
      crossing: one
        ? { owner: viewer, stackingLimit: viewer.stackingLimit }
        : {
            owner: holder ?? viewer,
            stackingLimit: holder?.stackingLimit ?? viewer.stackingLimit,
            moving: groupMovingAt(from),
          },
    }
  }
  const destinationCellsFor = (from: { readonly column: number; readonly row: number }) => {
    if (isGalileo) return galileoDestinations(view.board, from, viewerForbidden)
    if (cardMove?.kind === 'hannibal') {
      return figureSources(view.board, viewer)
        .filter((cell) => cell.column !== from.column || cell.row !== from.row)
        .filter((cell) => figuresAt(view.board, viewer, cell).length < viewer.stackingLimit)
        .filter((cell) => !viewerForbidden.some((blocked) => blocked.column === cell.column && blocked.row === cell.row))
        .map((cell) => ({ ...cell, label: squareLabel(cell), distance: 0 }))
    }
    if (cardMove === null) return []
    const rules = cardRulesFor(from)
    return cardMoveDestinations(view.board, from, cardMove.allowance, rules.water, rules.flight, rules.locks, rules.forbidden, rules.crossing)
  }
  /** The route of a one-figure or group card from `from` through `via` to `to`, by the same rules as the destinations. */
  const planCardRouteFor = (from: Cell, via: readonly Cell[], to: Cell) => {
    if (cardMove?.kind !== 'one' && cardMove?.kind !== 'group') return null
    const rules = cardRulesFor(from)
    return planCardRoute(view.board, from, cardMove.allowance, rules.water, rules.flight, rules.locks, rules.forbidden, rules.crossing, via, to)
  }
  // A group draft whose group changed on the source square is dropped from sight: its route was drawn for other figures
  const routeStale = storedRouteDraft !== null && storedRouteDraft.group !== null && storedRouteDraft.group !== groupKeyAt(storedRouteDraft.from)
  const routeDraft = routeStale ? null : storedRouteDraft
  const routePlan = routeDraft === null ? null : planCardRouteFor(routeDraft.from, routeDraft.via, routeDraft.to)
  /** The squares a waypoint may go on: any square the route could still reach its destination through. */
  const waypointCells = (draft: CardRouteDraft, firstOnly = false): readonly PickableWaypoint[] => {
    if (cardMove === null) return []
    const cells: PickableWaypoint[] = []
    const range = cardMove.allowance - 1
    for (let row = draft.from.row - range; row <= draft.from.row + range; row += 1) {
      for (let column = draft.from.column - range; column <= draft.from.column + range; column += 1) {
        if (Math.abs(column - draft.from.column) + Math.abs(row - draft.from.row) > range) continue
        if (!isMapCell(view.board, column, row)) continue
        const onEnds = (draft.to.column === column && draft.to.row === row) || (draft.from.column === column && draft.from.row === row)
        if (onEnds) continue
        const cell = { column, row }
        if (planCardRouteFor(draft.from, [...draft.via, cell], draft.to)?.ok !== true) continue
        cells.push({ ...cell, label: squareLabel(cell) })
        if (firstOnly) return cells
      }
    }
    return cells
  }
  const moveDestinationCells = moveFrom === null ? [] : destinationCellsFor(moveFrom)
  // A culture event cannot name the owner of the United Nations against their will: the player confirms each owner agreed
  // A figure-moving event names no player but moves the figures of whoever stands on the chosen square
  const unitedNationsFor = (source: { readonly column: number; readonly row: number } | null): readonly string[] => {
    const movedFrom = cardMove?.kind === 'group' && source !== null ? groupHoldersAt(source).map((holder) => holder.playerId) : []
    return (card.unitedNations ?? []).filter((id) => card.targets.kind === 'allOthers' || effective.includes(id) || movedFrom.includes(id))
  }
  const unitedNations = unitedNationsFor(moveFrom)
  // `baseValid` is read by the send of a pick made in an older render, so it must not depend on the stored square: the
  // agreement is checked for the square that is sent (`sendPlay`) and for the Confirm button (`valid`)
  const baseValid =
    effective.length >= min &&
    effective.length <= max &&
    (!needsResource || resource !== '') &&
    (!needsCoin || coinSource !== '') &&
    (!needsSubstitute || substitute !== '') &&
    convertValid &&
    (tesla === null || chosenTesla !== '') &&
    (cityChoices === null || chosenCity !== '') &&
    harborsValid &&
    coinValid &&
    disasterValid
  const valid = baseValid && unitedNations.every((id) => agreed.includes(id))
  const disabled = busy || readOnly

  const pickDisasterSquare = async (): Promise<void> => {
    if (mapPicker === null || disasterSquares === null) return
    if (disasterSquares.length === 0) {
      setDisasterHint(`No square on the map can take the ${card.name} token now.`)
      return
    }
    setDisasterHint(null)
    const picked = await mapPicker.begin({
      title: `the ${card.name} token square`,
      cells: disasterSquares,
      describeCell: (cell) => `Place the ${card.name} token on ${cell.label}`,
    })
    if (picked !== null) {
      setDisasterCell({ column: picked.column, row: picked.row })
      setDisasterAsk({ column: picked.column, row: picked.row, label: picked.label })
    }
  }

  const pickDefectionSquare = async (): Promise<void> => {
    if (mapPicker === null || defection === null || defection.squares.length === 0) return
    const squares = defection.squares
    const picked = await mapPicker.begin({
      title: `the ${card.name} square`,
      cells: squares.map(({ column, row, label }) => ({ column, row, label })),
      describeCell: (cell) => {
        const found = squares.find((square) => square.column === cell.column && square.row === cell.row)
        return `${card.name} on ${cell.label}: ${found?.figures.map((figure) => `${figure.ownerName}'s ${figure.label}${figure.passed === true ? ' (walked through)' : ''}`).join(', ') ?? 'figures'}`
      },
    })
    const square = picked === null ? undefined : squares.find((candidate) => candidate.column === picked.column && candidate.row === picked.row)
    if (square === undefined) return
    setDefectionAsk({ square, picked: defaultStrike(square, defection.kills) })
  }

  const pickHordeSquare = async (): Promise<void> => {
    if (mapPicker === null || horde === null || horde.squares.length === 0) return
    const squares = horde.squares
    const picked = await mapPicker.begin({
      title: `the ${card.name} target`,
      cells: squares.map(({ column, row, label }) => ({ column, row, label })),
      describeCell: (cell) => {
        const found = squares.find((square) => square.column === cell.column && square.row === cell.row)
        return `${card.name} on ${cell.label}: ${found?.targets.map((target) => target.label).join(', ') ?? 'an army or city'}`
      },
    })
    const square = picked === null ? undefined : squares.find((candidate) => candidate.column === picked.column && candidate.row === picked.row)
    const first = square?.targets[0]
    if (square === undefined || first === undefined) return
    setHordeAsk({ square, target: `${first.ownerId}:${first.kind}` })
  }

  const sendHorde = (square: HordeSquare, ownerId: string, kind: 'army' | 'city'): void => {
    // The owner of the United Nations must have agreed to be named
    const needsConsent = (card.unitedNations ?? []).includes(ownerId)
    if (needsConsent && !agreed.includes(ownerId)) return
    const key = `${gameId}:${viewer.playerId}:playCard:${card.itemId}:horde:${square.column},${square.row}:${ownerId}:${kind}:${needsConsent}`
    void pressOnce(
      key,
      run,
      (requestId) =>
        api.actionWithArgs(gameId, 'playCard', requestId, view.rev, {
          itemId: card.itemId,
          // The target is named by the square: the engine reads its owner from the choice
          targets: [],
          ...(needsConsent ? { consents: [ownerId] } : {}),
          horde: { column: square.column, row: square.row, ownerId, kind },
        }),
      view,
    ).then((succeeded) => {
      if (succeeded) {
        resetMove()
        setAgreed([])
        setOpen(false)
      }
    })
  }

  /** The player clicks a square that holds a building in reach, other than those already chosen. `undefined` when nothing was picked. */
  const pickSabotageSquare = async (taken: readonly SabotageSquare[]): Promise<SabotageSquare | undefined> => {
    if (mapPicker === null || sabotage === null) return undefined
    const squares = sabotage.squares.filter((square) => !taken.some((other) => other.column === square.column && other.row === square.row))
    if (squares.length === 0) return undefined
    const picked = await mapPicker.begin({
      title: `the ${card.name} building`,
      cells: squares.map(({ column, row, label }) => ({ column, row, label })),
      describeCell: (cell) => {
        const found = squares.find((square) => square.column === cell.column && square.row === cell.row)
        return `${card.name} on ${cell.label}: ${found?.buildings.map((building) => `${building.ownerName}'s ${building.label}`).join(', ') ?? 'buildings'}`
      },
    })
    return picked === null ? undefined : squares.find((candidate) => candidate.column === picked.column && candidate.row === picked.row)
  }

  /** Plays from the map: the first building, or one more for a card that destroys two. */
  const chooseSabotage = async (): Promise<void> => {
    const before = sabotageAsk
    // The dialog is out of the way while the map is clicked
    setSabotageAsk(null)
    const square = await pickSabotageSquare(before?.squares ?? [])
    if (square === undefined) {
      setSabotageAsk(before)
      return
    }
    const destroys = sabotage?.destroys ?? 1
    const first = square.buildings[0]
    setSabotageAsk({
      squares: [...(before?.squares ?? []), square],
      picked: first === undefined ? (before?.picked ?? []) : [...(before?.picked ?? []), first.id].slice(-destroys),
    })
  }

  const sendSabotage = (owners: readonly string[], pieceIds: readonly string[]): void => {
    if (owners.length === 0 || pieceIds.length === 0) return
    // The owner of the United Nations must have agreed to be named
    const needed = owners.filter((id) => (card.unitedNations ?? []).includes(id))
    if (needed.some((id) => !agreed.includes(id))) return
    const key = `${gameId}:${viewer.playerId}:playCard:${card.itemId}:sabotage:${[...pieceIds].sort().join(',')}:${needed.join(',')}`
    void pressOnce(
      key,
      run,
      (requestId) =>
        api.actionWithArgs(gameId, 'playCard', requestId, view.rev, {
          itemId: card.itemId,
          targets: owners,
          ...(needed.length > 0 ? { consents: needed } : {}),
          sabotage: { pieceIds },
        }),
      view,
    ).then((succeeded) => {
      if (succeeded) {
        resetMove()
        setAgreed([])
        setUnitCount(null)
        setUnitChoices([])
        setOpen(false)
      }
    })
  }

  const sendPolicySwitch = (): void => {
    if (!policyValid) return
    const key = `${gameId}:${viewer.playerId}:playCard:${card.itemId}:policySwitch:${policyPicks.map((pick) => `${pick.from}>${pick.to}`).join('|')}`
    void pressOnce(
      key,
      run,
      (requestId) =>
        api.actionWithArgs(gameId, 'playCard', requestId, view.rev, {
          itemId: card.itemId,
          targets: [],
          policySwitches: policyPicks,
        }),
      view,
    ).then((succeeded) => {
      if (succeeded) {
        setPolicyAsk(null)
        setOpen(false)
      }
    })
  }

  const sendDefection = (square: DefectionSquare, pieceIds: readonly string[]): void => {
    const owner = square.figures.find((figure) => figure.id === pieceIds[0])?.ownerId
    if (owner === undefined || pieceIds.length === 0) return
    // The owner of the United Nations must have agreed to be named
    const needsConsent = (card.unitedNations ?? []).includes(owner)
    if (needsConsent && !agreed.includes(owner)) return
    const key = `${gameId}:${viewer.playerId}:playCard:${card.itemId}:defection:${square.column},${square.row}:${[...pieceIds].sort().join(',')}:${needsConsent}`
    void pressOnce(
      key,
      run,
      (requestId) =>
        api.actionWithArgs(gameId, 'playCard', requestId, view.rev, {
          itemId: card.itemId,
          targets: [owner],
          ...(needsConsent ? { consents: [owner] } : {}),
          defection: { column: square.column, row: square.row, pieceIds },
        }),
      view,
    ).then((succeeded) => {
      if (succeeded) {
        resetMove()
        setAgreed([])
        setOpen(false)
      }
    })
  }

  const resetMove = (): void => {
    setCoinPickBy({})
    setDisasterCell(null)
    setDisasterAsk(null)
    setDisasterHint(null)
    setDefectionAsk(null)
    setHordeAsk(null)
    setSabotageAsk(null)
    setMoveFrom(null)
    setMoveTo(null)
    setRouteDraft(null)
    setMoveFigureId(null)
    setHannibalSelected([])
    setMoveHint(null)
  }

  const toggle = (playerId: string): void => {
    resetMove()
    setChosen(
      effective.includes(playerId)
        ? effective.filter((id) => id !== playerId)
        : effective.length >= max
          ? effective
          : [...effective, playerId],
    )
  }

  const sendPlay = (
    from: { readonly column: number; readonly row: number } | null = moveFrom,
    to: { readonly column: number; readonly row: number } | null = moveTo,
    figureId: string | null = moveFigureId,
    figureIds: readonly string[] = hannibalSelected,
    route: readonly Cell[] | null = null,
  ): void => {
    if (!baseValid) return
    if (isMapMove && (from === null || to === null)) return
    if (cardMove?.kind === 'one' && figureId === null) return
    // The square passed in is the one sent, not the render's `moveFrom`: a pick made in this render has not been stored yet
    const needed = unitedNationsFor(from)
    const consents = needed.filter((id) => agreed.includes(id))
    if (consents.length !== needed.length) {
      setMoveHint('Ask the owner of the United Nations and tick that they agreed, then choose the destination square again.')
      return
    }
    const playerId = viewer.playerId
    const key = `${gameId}:${playerId}:playCard:${card.itemId}:${[...effective].sort().join(',')}:${[...consents].sort().join(',')}:${resource}:${coinSource}:${substitute}:${conversion === null ? '' : `${convertFrom}${convertWhole}`}:${[...chosenHarborKeys].sort().join('|')}:${[...chosenDiscards].sort().join(',')}:${chosenUnits.join(',')}:${chosenTesla}:${chosenCity}:${coinAffected.map((target) => `${target.playerId}=${coinPickOf(target)}`).join('|')}:${chosenDisaster === null ? '' : `${chosenDisaster.column},${chosenDisaster.row}`}:${from?.column ?? ''},${from?.row ?? ''}:${to?.column ?? ''},${to?.row ?? ''}:${figureId ?? ''}:${[...figureIds].sort().join(',')}:${route === null ? '' : route.map((cell) => `${cell.column},${cell.row}`).join('>')}`
    void pressOnce(
      key,
      run,
      (requestId) =>
        api.actionWithArgs(gameId, 'playCard', requestId, view.rev, {
          itemId: card.itemId,
          targets: card.targets.kind === 'players' ? effective : [],
          ...(consents.length === 0 ? {} : { consents }),
          ...(needsResource ? { resource } : {}),
          ...(needsCoin ? { coinSource } : {}),
          ...(needsSubstitute ? { substitute } : {}),
          ...(conversion === null ? {} : { convert: { from: convertFrom, amount: convertWhole } }),
          ...(harborChoices === null
            ? {}
            : {
                harbors: harborChoices
                  .filter((choice) => chosenHarborKeys.includes(harborKeyOf(choice)))
                  .map((choice) => ({ cityPieceId: choice.cityPieceId, column: choice.column, row: choice.row })),
              }),
          ...(cultureHand === null ? {} : { discard: cultureHand.filter((held) => chosenDiscards.includes(held.itemId)).map((held) => held.itemId) }),
          ...(unitPlan === null ? {} : { units: chosenUnits }),
          ...(tesla === null ? {} : { tech: chosenTesla }),
          ...(cityChoices === null ? {} : { hammerCityId: chosenCity }),
          ...(coinTargets === null ? {} : { coinPicks: coinAffected.map((target) => ({ targetId: target.playerId, source: coinPickOf(target) })) }),
          ...(chosenDisaster === null ? {} : { disasterSquare: { column: chosenDisaster.column, row: chosenDisaster.row } }),
          ...(isMapMove && from !== null && to !== null ? { from, to } : {}),
          ...(route === null ? {} : { route: route.map((cell) => ({ column: cell.column, row: cell.row })) }),
          ...(cardMove?.kind === 'one' && figureId !== null ? { figureId } : {}),
          ...(cardMove?.kind === 'hannibal' ? { figureIds } : {}),
        }),
      view,
    ).then((succeeded) => {
      if (succeeded) {
        resetMove()
        setAgreed([])
        setOpen(false)
      }
    })
  }

  const confirm = (): void => {
    if (!valid) return
    sendPlay()
  }

  const pickMapMoveDestination = async (
    from: { readonly column: number; readonly row: number },
    figureId: string | null = moveFigureId,
  ): Promise<void> => {
    if (mapPicker === null) return
    const waiting = unitedNationsFor(from).filter((id) => !agreed.includes(id))
    if (waiting.length > 0) {
      const names = waiting.map((id) => others.find((opponent) => opponent.playerId === id)?.username ?? 'The owner').join(', ')
      setMoveHint(`${names} owns the United Nations. Ask, and tick that they agreed, before you choose the destination square.`)
      return
    }
    const cells = destinationCellsFor(from)
    if (cells.length === 0) {
      setMoveHint(
        cardMove?.kind === 'hannibal'
          ? 'No other square with your figures has room for another figure.'
          : 'No empty square is reachable with this card.',
      )
      return
    }
    const picked = await mapPicker.begin({
      title: isGalileo ? 'the Galileo destination square' : `the ${card.name} destination square`,
      cells,
      describeCell: isGalileo
        ? (cell) => `Move ${GALILEO_NAME}'s figures to ${cell.label}`
        : (cell) =>
            cardMove?.kind === 'group'
              ? `Move the other player's figures to ${cell.label}`
              : cardMove?.kind === 'hannibal'
                ? `Move ${card.name}'s figures to ${cell.label}`
                : `Move ${card.name}'s figure to ${cell.label}`,
    })
    if (picked === null) return
    const to = { column: picked.column, row: picked.row }
    setMoveTo(to)
    setMoveHint(null)
    if (cardMove?.kind === 'one' || cardMove?.kind === 'group') {
      // The player sees the route on the map, steers it through waypoints and plays it from the form: nothing is asked here
      setRouteDraft({ from, to, via: [], figureId: cardMove.kind === 'one' ? figureId : null, group: cardMove.kind === 'group' ? groupKeyAt(from) : null })
      return
    }
    if (cardMove?.kind === 'hannibal') {
      const sourceFigures = cardMoveFigureChoices(view.board, viewer, from, turnNumber, 'hannibal')
      const room = Math.max(0, viewer.stackingLimit - figuresAt(view.board, viewer, to).length)
      const selected = sourceFigures.slice(0, room)
      if (selected.length === 0) {
        setMoveHint(`${squareLabel(to)} has no room for another of your figures.`)
        return
      }
      setHannibalSelected(selected.map((piece) => piece.id))
      if (sourceFigures.length > 1) return
      if (
        window.confirm(
          `Move ${selected.length} ${selected.length === 1 ? 'figure' : 'figures'} from ` +
            `${squareLabel(from)} to ${squareLabel(to)} with ${card.name}?`,
        )
      ) {
        sendPlay(from, to, null, selected.map((piece) => piece.id))
      }
      return
    }
    if (isGalileo && window.confirm(`Move every figure in ${squareLabel(from)} to ${squareLabel(to)} with ${GALILEO_NAME}?`)) {
      sendPlay(from, to, figureId)
    }
  }

  const pickMapMoveSource = async (): Promise<void> => {
    if (mapPicker === null) return
    const cells = moveSourceCells.map((cell) => ({ ...cell, label: squareLabel(cell) }))
    if (cells.length === 0) {
      setMoveHint(
        cardMove?.kind === 'group'
          ? 'No square with another player\'s figures is available.'
          : 'None of your figures is on the map.',
      )
      return
    }
    setMoveHint(null)
    const picked = await mapPicker.begin({
      title: isGalileo ? 'the Galileo source square' : `the ${card.name} source square`,
      cells,
      describeCell: isGalileo
        ? (cell) => `Choose ${cell.label} as the source square for ${GALILEO_NAME}`
        : (cell) =>
            cardMove?.kind === 'group'
              ? `Choose ${cell.label} for the other player's figures`
              : `Choose ${cell.label} as the source square for ${card.name}`,
    })
    if (picked === null) return
    const from = { column: picked.column, row: picked.row }
    if (cardMove?.kind === 'group' && groupHoldersAt(from).length !== 1) {
      setMoveHint('Choose a square holding figures of exactly one other player.')
      return
    }
    setMoveFrom(from)
    setMoveTo(null)
    setRouteDraft(null)
    setMoveHint(null)
    // The owner of the United Nations must have agreed before the destination is asked: the checkbox shows now
    const unasked = unitedNationsFor(from).filter((id) => !agreed.includes(id))
    if (unasked.length > 0) {
      const names = unasked.map((id) => others.find((opponent) => opponent.playerId === id)?.username ?? 'The owner').join(', ')
      setMoveHint(`${names} owns the United Nations. Ask, tick that they agreed, then choose the destination square.`)
      return
    }
    if (cardMove?.kind === 'one') {
      const choices = cardMoveFigureChoices(view.board, viewer, from, turnNumber, 'one')
      if (choices.length === 0) {
        setMoveHint('No figure there may be moved by this card.')
        return
      }
      const first = choices[0]?.id ?? null
      setMoveFigureId(first)
      if (choices.length === 1) await pickMapMoveDestination(from, first)
      return
    }
    setMoveFigureId(null)
    await pickMapMoveDestination(from)
  }

  const repickMapMoveDestination = (): void => {
    if (moveFrom !== null) void pickMapMoveDestination(moveFrom, moveFigureId)
  }

  const changeMoveFigure = (figureId: string): void => {
    setMoveFigureId(figureId)
    // A route drawn for the figure before is not this figure's: the destination is asked again
    setRouteDraft(null)
    if (moveFrom !== null) void pickMapMoveDestination(moveFrom, figureId)
  }

  const toggleHannibalFigure = (figureId: string): void => {
    setHannibalSelected((current) =>
      current.includes(figureId)
        ? current.filter((id) => id !== figureId)
        : current.length >= hannibalRoom
          ? current
          : [...current, figureId],
    )
  }

  const confirmHannibal = (): void => {
    if (moveFrom === null || moveTo === null || hannibalSelected.length === 0) return
    if (
      window.confirm(
        `Move ${hannibalSelected.length} ${hannibalSelected.length === 1 ? 'figure' : 'figures'} from ` +
          `${squareLabel(moveFrom)} to ${squareLabel(moveTo)} with ${card.name}?`,
      )
    ) {
      sendPlay(moveFrom, moveTo, null, hannibalSelected)
    }
  }

  const addWaypoint = async (draft: CardRouteDraft): Promise<void> => {
    if (mapPicker === null) return
    const cells = waypointCells(draft)
    if (cells.length === 0) return
    const picked = await mapPicker.begin({
      title: `a waypoint for ${card.name}`,
      cells,
      describeCell: (cell) => `Route ${card.name} through ${cell.label}`,
    })
    if (picked === null) return
    // Ignore a pick for a route that has changed since the squares were offered
    setRouteDraft((current) => (current === draft ? { ...draft, via: [...draft.via, { column: picked.column, row: picked.row }] } : current))
  }

  const removeLastStop = (draft: CardRouteDraft): void => {
    const previous = draft.via[draft.via.length - 1]
    if (previous === undefined) return
    mapPicker?.cancel()
    setRouteDraft({ ...draft, via: draft.via.slice(0, -1), to: previous })
    setMoveTo(previous)
  }

  const playRoute = (draft: CardRouteDraft): void => {
    if (routePlan?.ok !== true) return
    // A waypoint or destination pick still open on the map would outlive the form
    mapPicker?.cancel()
    sendPlay(draft.from, draft.to, draft.figureId, [], routePlan.route)
  }

  const closeForm = (): void => {
    mapPicker?.cancel()
    resetMove()
    setAgreed([])
    setUnitCount(null)
    setUnitChoices([])
    setOpen(false)
  }

  if (isCancellationCard(card.name)) {
    return <CancellationCardControl view={view} busy={busy} readOnly={readOnly} itemId={card.itemId} name={card.name} />
  }

  // Sabotage, Defection and Roaming Horde are played by clicking the map: with no map to click on there is no way to play them
  const needsMap = (sabotage !== null || defection !== null || horde !== null) && mapPicker === null

  return (
    <div className="play-card">
      <div className="play-card-row">
        <button
          type="button"
          className="small"
          aria-label={`${card.kind === 'greatPerson' && !card.discards ? 'Use' : 'Play'} ${card.name}`}
          aria-expanded={ready ? open : undefined}
          aria-controls={ready && open ? formId : undefined}
          disabled={disabled || !ready || needsMap}
          title={ready ? (needsMap ? `${card.name} is played on the map, which is not shown here.` : undefined) : card.reason}
          onClick={() => {
            if (open) closeForm()
            else if (policySwitch !== null) {
              // The switch is chosen in a dialog: which policies, and what each becomes
              setPolicyAsk({})
            } else if (defectionSquares !== null && defectionSquares.length > 0 && mapPicker !== null) {
              // Defection goes straight to the map: the squares in reach are highlighted for the click
              void pickDefectionSquare()
            } else if (horde !== null && horde.squares.length > 0 && mapPicker !== null) {
              // Roaming Horde goes to the map too: the armies and cities near a village are highlighted for the click
              void pickHordeSquare()
            } else if (sabotageSquares !== null && sabotageSquares.length > 0 && mapPicker !== null) {
              // Sabotage, Catastrophe and Disaster go to the map too: the buildings in reach are highlighted for the click
              void chooseSabotage()
            } else {
              setOpen(true)
              // A disaster card goes straight to the map: the legal squares are highlighted for the click
              if (disasterSquares !== null) void pickDisasterSquare()
            }
          }}
        >
          {card.kind === 'greatPerson' && !card.discards ? 'Use' : 'Play'}
        </button>
        {!ready && <HelpHint label={card.name}>{card.reason}</HelpHint>}
      </div>

      {policyAsk !== null && policySwitch !== null && (
        <ChoiceDialog
          title={`Play ${card.name}: switch social policies`}
          okLabel="Switch"
          okDisabled={disabled || !ready || !policyValid}
          onOk={sendPolicySwitch}
          onCancel={() => setPolicyAsk(null)}
        >
          <fieldset className="policy-switch">
            <legend>
              {policySwitch.max === 1
                ? 'Switch one of your social policies.'
                : `Switch up to ${policySwitch.max} of your social policies.`}
            </legend>
            {policySwitch.held.map((held) => {
              const ticked = policyAsk[held.name]
              const shown = ticked !== undefined && held.replacements.includes(ticked) ? ticked : (held.replacements[0] ?? '')
              return (
                <div key={held.name} className="policy-switch-row">
                  <label>
                    <input
                      type="checkbox"
                      checked={ticked !== undefined}
                      disabled={disabled || (ticked === undefined && (held.replacements.length === 0 || policyTicked.length >= policySwitch.max))}
                      onChange={() => {
                        const { [held.name]: removed, ...rest } = policyAsk
                        setPolicyAsk(removed === undefined ? { ...policyAsk, [held.name]: held.replacements[0] ?? '' } : rest)
                      }}
                    />{' '}
                    Switch {held.name}
                    {held.hidden ? ' (hidden)' : ''}
                  </label>{' '}
                  <label>
                    {held.name} becomes{' '}
                    <select
                      value={shown}
                      disabled={disabled || ticked === undefined}
                      onChange={(event) => setPolicyAsk({ ...policyAsk, [held.name]: event.target.value })}
                    >
                      {held.replacements.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )
            })}
          </fieldset>
          <p className="muted">
            A policy is flipped to its reverse side, or swapped for a card you do not use. The new policies are revealed at once, and the switch is
            public. The card is played and discarded.
          </p>
          {policyDuplicate && <p role="alert">Choose a different policy for each switch.</p>}
        </ChoiceDialog>
      )}

      {defectionAsk !== null && defection !== null && (() => {
        // The square as the engine lists it now: a refresh can have moved a figure away or brought another onto it
        const live = defection.squares.find((candidate) => candidate.column === defectionAsk.square.column && candidate.row === defectionAsk.square.row)
        const square = live ?? defectionAsk.square
        const picked = defectionAsk.picked.filter((id) => square.figures.some((figure) => figure.id === id))
        const chosenFigures = picked.flatMap((id) => square.figures.filter((figure) => figure.id === id))
        const owner = chosenFigures[0]
        const needsConsent = owner !== undefined && (card.unitedNations ?? []).includes(owner.ownerId)
        const names = chosenFigures.map((figure) => `${figure.ownerName}'s ${figure.label}`).join(' and ')
        const choosing = square.figures.length > 1
        return (
          <ChoiceDialog
            title={`Play ${card.name} on ${square.label}?`}
            okLabel={t('General.Button.Confirm')}
            okDisabled={disabled || !ready || live === undefined || chosenFigures.length === 0 || (needsConsent && owner !== undefined && !agreed.includes(owner.ownerId))}
            onOk={() => {
              setDefectionAsk(null)
              sendDefection(square, picked)
            }}
            onCancel={() => setDefectionAsk(null)}
          >
            {choosing ? (
              <fieldset className="defection-figures">
                <legend>
                  {defection.kills === 1
                    ? 'Which figure is killed?'
                    : `Which are killed? A Great Person, or up to ${defection.kills} figures of one player.`}
                </legend>
                {square.figures.map((figure) => (
                  <label key={figure.id}>
                    <input
                      type="checkbox"
                      checked={picked.includes(figure.id)}
                      disabled={disabled}
                      onChange={() => setDefectionAsk({ square, picked: toggleStrike(square, picked, figure.id, defection.kills) })}
                    />{' '}
                    {figure.ownerName}'s {figure.label}{figure.passed === true ? ' (walked through)' : ''}
                  </label>
                ))}
              </fieldset>
            ) : null}
            <p>
              {live === undefined
                ? `Nothing of another player that ${card.name} reaches stands on ${square.label} any more. Cancel and choose again.`
                : `${chosenFigures.length === 0 ? 'Choose what to kill.' : `${names} will be taken off the board${chosenFigures.some((figure) => figure.passed === true) ? ` on ${square.label}, and everything done since that walk is undone, by every player` : ''}.${chosenFigures.every((figure) => figure.passed !== true) && chosenFigures.some((figure) => figure.undoes === true) ? ' If you held the card when it walked there, everything done since that walk is undone too, by every player.' : ''}`} The card is played and discarded.`}
            </p>
            {needsConsent && owner !== undefined && (
              <label className="play-card-target">
                <input
                  type="checkbox"
                  checked={agreed.includes(owner.ownerId)}
                  disabled={disabled}
                  onChange={() => setAgreed(agreed.includes(owner.ownerId) ? agreed.filter((other) => other !== owner.ownerId) : [...agreed, owner.ownerId])}
                />{' '}
                {owner.ownerName} owns the United Nations and has agreed
              </label>
            )}
          </ChoiceDialog>
        )
      })()}

      {hordeAsk !== null && horde !== null && (() => {
        // The square as the engine lists it now: a refresh can have moved the army away or changed who stands on it
        const live = horde.squares.find((candidate) => candidate.column === hordeAsk.square.column && candidate.row === hordeAsk.square.row)
        const square = live ?? hordeAsk.square
        // No fallback to another target: if the chosen owner is gone from the square, Confirm is disabled
        const chosen = square.targets.find((target) => `${target.ownerId}:${target.kind}` === hordeAsk.target)
        const needsConsent = chosen !== undefined && (card.unitedNations ?? []).includes(chosen.ownerId)
        const choosing = square.targets.length > 1
        return (
          <ChoiceDialog
            title={`Play ${card.name} on ${square.label}?`}
            okLabel={t('General.Button.Confirm')}
            okDisabled={disabled || !ready || live === undefined || chosen === undefined || (needsConsent && chosen !== undefined && !agreed.includes(chosen.ownerId))}
            onOk={() => {
              setHordeAsk(null)
              if (chosen !== undefined) sendHorde(square, chosen.ownerId, chosen.kind)
            }}
            onCancel={() => {
              setHordeAsk(null)
              setAgreed([])
            }}
          >
            {choosing ? (
              <fieldset className="defection-figures">
                <legend>Which is attacked?</legend>
                {square.targets.map((target) => {
                  const key = `${target.ownerId}:${target.kind}`
                  return (
                    <label key={key}>
                      <input
                        type="radio"
                        name={`${formId}-horde`}
                        checked={chosen !== undefined && `${chosen.ownerId}:${chosen.kind}` === key}
                        disabled={disabled}
                        onChange={() => setHordeAsk({ square, target: key })}
                      />{' '}
                      {target.label}
                    </label>
                  )
                })}
              </fieldset>
            ) : null}
            <p>
              {live === undefined
                ? `Nothing that ${card.name} reaches stands on ${square.label} any more. Cancel and choose again.`
                : chosen === undefined
                  ? `The target you chose is no longer on ${square.label}. Cancel and choose again.`
                  : `Rank II barbarians attack ${chosen.label} on ${square.label}: you control them, ${chosen.walled === true ? 'and you place first against the city walls' : 'the opponent places first'}. Killing the army or razing the city is done by hand after the battle. The card is played and discarded.`}
            </p>
            {needsConsent && chosen !== undefined && (
              <label className="play-card-target">
                <input
                  type="checkbox"
                  checked={agreed.includes(chosen.ownerId)}
                  disabled={disabled}
                  onChange={() => setAgreed(agreed.includes(chosen.ownerId) ? agreed.filter((other) => other !== chosen.ownerId) : [...agreed, chosen.ownerId])}
                />{' '}
                {chosen.ownerName} owns the United Nations and has agreed
              </label>
            )}
          </ChoiceDialog>
        )
      })()}

      {sabotageAsk !== null && sabotage !== null && (() => {
        // The squares as the engine lists them now: a refresh can have destroyed a building or brought another into reach
        const live = sabotageAsk.squares.flatMap((asked) => sabotage.squares.filter((candidate) => candidate.column === asked.column && candidate.row === asked.row))
        const buildings = live.flatMap((square) => square.buildings.map((building) => ({ building, square })))
        const picked = sabotageAsk.picked.filter((id) => buildings.some((entry) => entry.building.id === id))
        const chosen = picked.flatMap((id) => buildings.filter((entry) => entry.building.id === id))
        const owners = [...new Map(chosen.map((entry) => [entry.building.ownerId, entry.building.ownerName])).entries()]
        const consent = owners.filter(([id]) => (card.unitedNations ?? []).includes(id))
        const names = chosen.map((entry) => `${entry.building.ownerName}'s ${entry.building.label} on ${entry.square.label}`).join(' and ')
        const gone = live.length < sabotageAsk.squares.length
        const more = picked.length < sabotage.destroys && sabotage.squares.some((square) => !sabotageAsk.squares.some((asked) => asked.column === square.column && asked.row === square.row))
        return (
          <ChoiceDialog
            title={`Play ${card.name} on ${chosen.length === 0 ? (sabotageAsk.squares[0]?.label ?? 'a building') : [...new Set(chosen.map((entry) => entry.square.label))].join(' and ')}?`}
            okLabel={t('General.Button.Confirm')}
            okDisabled={disabled || !ready || gone || chosen.length === 0 || consent.some(([id]) => !agreed.includes(id))}
            onOk={() => {
              setSabotageAsk(null)
              sendSabotage(owners.map(([id]) => id), picked)
            }}
            onCancel={() => setSabotageAsk(null)}
          >
            {buildings.length > 1 ? (
              <fieldset className="defection-figures">
                <legend>
                  {sabotage.destroys === 1 ? 'Which building is destroyed?' : `Which are destroyed? Up to ${sabotage.destroys} buildings.`}
                </legend>
                {buildings.map(({ building, square }) => (
                  <label key={building.id}>
                    <input
                      type="checkbox"
                      checked={picked.includes(building.id)}
                      disabled={disabled}
                      onChange={() => setSabotageAsk({ squares: sabotageAsk.squares, picked: toggleBuilding(picked, building.id, sabotage.destroys) })}
                    />{' '}
                    {building.ownerName}'s {building.label} on {square.label}
                  </label>
                ))}
              </fieldset>
            ) : null}
            <p>
              {gone
                ? `A building that ${card.name} reaches has gone from the square you chose. Cancel and choose again.`
                : `${chosen.length === 0 ? 'Choose what to destroy.' : `${names} will be destroyed and returned to the market.`} The card is played and discarded.`}
            </p>
            {more && (
              <button type="button" className="small" disabled={disabled} onClick={() => void chooseSabotage()}>
                Add a second building
              </button>
            )}
            {consent.map(([id, name]) => (
              <label key={id} className="play-card-target">
                <input
                  type="checkbox"
                  checked={agreed.includes(id)}
                  disabled={disabled}
                  onChange={() => setAgreed(agreed.includes(id) ? agreed.filter((other) => other !== id) : [...agreed, id])}
                />{' '}
                {name} owns the United Nations and has agreed
              </label>
            ))}
          </ChoiceDialog>
        )
      })()}

      {disasterAsk !== null && (
        <ChoiceDialog
          title={`Place the ${card.name} token on ${disasterAsk.label}?`}
          okLabel={t('General.Button.Confirm')}
          okDisabled={disabled || !valid}
          onOk={() => {
            setDisasterAsk(null)
            sendPlay()
          }}
          onCancel={() => {
            setDisasterAsk(null)
            setDisasterCell(null)
          }}
        >
          <p>
            {card.name} puts a {card.name === 'Barbarian Encampment' ? 'village' : 'disaster'} token on {disasterAsk.label}. The card is played and discarded.
          </p>
        </ChoiceDialog>
      )}
      {ready && open && (
        <form
          id={formId}
          className="play-card-form"
          aria-label={`Play ${card.name}`}
          onSubmit={(event) => {
            event.preventDefault()
            if (!isMapMove) confirm()
          }}
        >
          {card.targets.kind === 'players' && (
            <fieldset className="play-card-targets">
              <legend>{card.prompt}</legend>
              {others.length === 0 && <p className="muted">There is no other player.</p>}
              {others.map((opponent) => (
                <label key={opponent.playerId} className="play-card-target">
                  <input
                    type="checkbox"
                    checked={effective.includes(opponent.playerId)}
                    disabled={disabled || (!effective.includes(opponent.playerId) && effective.length >= max)}
                    onChange={() => toggle(opponent.playerId)}
                  />{' '}
                  {opponent.username}
                </label>
              ))}
              <p className="muted">
                {min === max
                  ? `Choose ${min}.`
                  : min === 0
                    ? max === 1
                      ? 'Choose one, or nobody.'
                      : `Choose up to ${max}, or nobody.`
                    : `Choose ${min} to ${max}.`}
              </p>
            </fieldset>
          )}
          {card.targets.kind === 'allOthers' && (
            <p className="play-card-all">This card names every other player.</p>
          )}
          {unitedNations.length > 0 && (
            <fieldset className="play-card-targets">
              <legend>United Nations</legend>
              <p className="muted">Culture events cannot target the owner of the United Nations against their will. Ask them first.</p>
              {unitedNations.map((id) => {
                const owner = others.find((opponent) => opponent.playerId === id)
                return (
                  <label key={id} className="play-card-target">
                    <input
                      type="checkbox"
                      checked={agreed.includes(id)}
                      disabled={disabled}
                      onChange={() => setAgreed(agreed.includes(id) ? agreed.filter((other) => other !== id) : [...agreed, id])}
                    />{' '}
                    {owner?.username ?? 'The owner'} has agreed
                  </label>
                )
              })}
            </fieldset>
          )}
          {isMapMove && (
            <fieldset className="play-card-targets">
              <legend>
                {isGalileo
                  ? 'Move figures to the outer edge'
                  : cardMove?.kind === 'group'
                    ? `${card.name}: move another player's figures`
                    : cardMove?.kind === 'hannibal'
                      ? `${card.name}: move figures to another group`
                      : `${card.name}: move one figure`}
              </legend>
              <p className="muted">
                {isGalileo
                  ? 'Every one of your figures in the source square moves together to an empty outer-edge square.'
                  : cardMove?.kind === 'group'
                    ? "Choose a square with exactly one other player's figures, then an empty destination with no water on the way."
                    : cardMove?.kind === 'hannibal'
                      ? `Choose a square with your figures, then another square with your figures. You may move any or all that fit the stacking limit (${viewer.stackingLimit}).`
                      : `Choose one of your figures, then an empty square up to ${cardMove?.allowance ?? 0} squares away.`}
              </p>
              <div className="play-card-buttons">
                <button
                  type="button"
                  className="small"
                  disabled={disabled || mapPicker === null}
                  onClick={() => void pickMapMoveSource()}
                >
                  Choose source square
                </button>
                <span>{moveFrom === null ? 'No source chosen' : squareLabel(moveFrom)}</span>
              </div>
              {moveHint !== null && (
                <p role="status" className="muted">{moveHint}</p>
              )}
              {moveHint === null && moveSourceCells.length === 0 && (
                <p className="muted">
                  {cardMove?.kind === 'group'
                    ? "No square with another player's figures is available."
                    : 'None of your figures is on the map.'}
                </p>
              )}
              {cardMove?.kind === 'one' && moveFrom !== null && moveFigureChoices.length > 1 && (
                <label className="play-card-resource">
                  Figure{' '}
                  <select
                    value={moveFigureId ?? ''}
                    disabled={disabled}
                    onChange={(event) => changeMoveFigure(event.target.value)}
                  >
                    {moveFigureChoices.map((figure, index) => (
                      <option key={figure.id} value={figure.id}>
                        {figure.label} {index + 1}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="play-card-buttons">
                <button
                  type="button"
                  className="small"
                  disabled={disabled || mapPicker === null || moveFrom === null || moveDestinationCells.length === 0}
                  onClick={repickMapMoveDestination}
                >
                  Choose destination square
                </button>
                <span>{moveTo === null ? 'No destination chosen' : squareLabel(moveTo)}</span>
              </div>
              {cardMove?.kind !== 'hannibal' && moveDestinationEmptyNote(moveDestinationCells.length)}
              {routeStale && (
                <p className="muted" role="status">
                  The figures on the source square have changed since you picked it. Choose the source square again.
                </p>
              )}
              {routeDraft !== null && routePlan !== null && mapPicker !== null && (
                <div className="play-card-route" role="group" aria-label="Route">
                  <CardRouteOverlay
                    picker={mapPicker}
                    preview={routePlan.ok ? { route: routePlan.route, via: routeDraft.via } : null}
                  />
                  <p role="status">
                    {routePlan.ok
                      ? `Route: ${[squareLabel(routeDraft.from), ...routePlan.route.map((cell) => squareLabel(cell))].join(' → ')} (${routePlan.route.length} of ${cardMove?.allowance ?? 0} squares)`
                      : `Route: ${routePlan.reason}`}
                  </p>
                  <p className="muted">The numbered squares on the map show the route. Add a waypoint to steer it.</p>
                  <div className="play-card-buttons">
                    <button
                      type="button"
                      className="small primary"
                      aria-label={`Play ${card.name} on this route`}
                      disabled={disabled || !valid || routePlan.ok !== true}
                      onClick={() => playRoute(routeDraft)}
                    >
                      Play {card.name}
                    </button>
                    {(() => {
                      const canAddWaypoint = waypointCells(routeDraft, true).length > 0
                      return (
                        <button
                          type="button"
                          className="small"
                          disabled={disabled || !canAddWaypoint}
                          title={canAddWaypoint ? undefined : 'No square left to route through within the movement'}
                          onClick={() => void addWaypoint(routeDraft)}
                        >
                          Add waypoint
                        </button>
                      )
                    })()}
                    {(() => {
                      const lastStop = routeDraft.via[routeDraft.via.length - 1]
                      const canStepBack =
                        lastStop !== undefined && planCardRouteFor(routeDraft.from, routeDraft.via.slice(0, -1), lastStop)?.ok === true
                      return (
                        <button
                          type="button"
                          className="small"
                          aria-label={t('Game.Action.RemoveLastStop')}
                          disabled={disabled || !canStepBack}
                          title={lastStop !== undefined && !canStepBack ? 'The stop before cannot be a destination' : undefined}
                          onClick={() => removeLastStop(routeDraft)}
                        >
                          {t('Game.Action.RemoveLastStop')}
                        </button>
                      )
                    })()}
                    <button
                      type="button"
                      className="small"
                      aria-label="Reset route"
                      disabled={disabled || routeDraft.via.length === 0}
                      onClick={() => {
                        mapPicker.cancel()
                        setRouteDraft({ ...routeDraft, via: [] })
                      }}
                    >
                      {t('General.Button.Reset')}
                    </button>
                    <button
                      type="button"
                      className="small"
                      aria-label="Cancel route"
                      onClick={() => {
                        mapPicker.cancel()
                        setRouteDraft(null)
                        setMoveTo(null)
                      }}
                    >
                      {t('General.Button.Cancel')}
                    </button>
                  </div>
                </div>
              )}
              {cardMove?.kind === 'hannibal' && moveTo !== null && hannibalNeedsChoice && (
                <fieldset className="play-card-targets">
                  <legend>Figures to move (up to {hannibalRoom})</legend>
                  {hannibalSourceFigures.map((figure, index) => (
                    <label key={figure.id} className="play-card-target">
                      <input
                        type="checkbox"
                        checked={hannibalSelected.includes(figure.id)}
                        disabled={
                          disabled ||
                          (!hannibalSelected.includes(figure.id) && hannibalSelected.length >= hannibalRoom)
                        }
                        onChange={() => toggleHannibalFigure(figure.id)}
                      />{' '}
                      {figure.label} {index + 1}
                    </label>
                  ))}
                  <div className="play-card-buttons">
                    <button
                      type="button"
                      className="small"
                      disabled={disabled || hannibalSelected.length === 0}
                      onClick={confirmHannibal}
                    >
                      Move selected figures
                    </button>
                  </div>
                </fieldset>
              )}
              <div className="play-card-buttons">
                <button type="button" className="small" onClick={closeForm}>
                  {t('General.Button.Cancel')}
                </button>
              </div>
            </fieldset>
          )}
          {coinTargets !== null && (
            <fieldset className="play-card-targets">
              <legend>Which coin token does each player discard?</legend>
              {coinAffected.length === 0 && (
                <p className="muted">
                  {card.targets.kind === 'allOthers' ? 'No other player holds a coin token.' : 'Choose a player who holds a coin token.'}
                </p>
              )}
              {coinAffected.map((target) =>
                target.counters.length === 1 ? (
                  <p key={target.playerId} className="play-card-target">
                    {target.username} discards a coin from {target.counters[0]?.label} ({target.counters[0]?.coins})
                  </p>
                ) : (
                  <fieldset key={target.playerId} className="play-card-targets">
                    <legend>{target.username} discards a coin from</legend>
                    {target.counters.map((counter) => (
                      <label key={counter.key} className="play-card-target">
                        <input
                          type="radio"
                          name={`${formId}-coin-${target.playerId}`}
                          checked={coinPickOf(target) === counter.key}
                          disabled={disabled}
                          onChange={() => setCoinPickBy({ ...coinPickBy, [target.playerId]: counter.key })}
                        />{' '}
                        {counter.label} ({counter.coins})
                      </label>
                    ))}
                  </fieldset>
                ),
              )}
            </fieldset>
          )}
          {disasterSquares !== null && (
            <fieldset className="play-card-targets">
              <legend>Where does the {card.name} token go?</legend>
              <div className="play-card-buttons">
                <button
                  type="button"
                  className="small"
                  disabled={disabled || mapPicker === null || disasterSquares.length === 0}
                  onClick={() => void pickDisasterSquare()}
                >
                  Choose square on the map
                </button>
                <span>{chosenDisaster === null ? 'No square chosen' : chosenDisaster.label}</span>
              </div>
              {disasterSquares.length === 0 && <p className="muted">No square on the map can take this token now.</p>}
              {disasterHint !== null && <p role="status" className="muted">{disasterHint}</p>}
            </fieldset>
          )}
          {needsResource && (
            <label className="play-card-resource">
              Play it as{' '}
              <select
                value={resource}
                disabled={disabled}
                onChange={(event) => setResource(event.target.value)}
              >
                <option value="">Choose a resource</option>
                {card.resources.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {needsCoin && (
            <label className="play-card-resource">
              Give from{' '}
              <select
                value={coinSource}
                disabled={disabled}
                onChange={(event) => setCoinSource(event.target.value)}
              >
                <option value="">Choose a coin token</option>
                {card.coinSources.map((source) => (
                  <option key={source.key} value={source.key}>
                    {source.label} ({source.coins})
                  </option>
                ))}
              </select>
            </label>
          )}
          {needsSubstitute && (
            <label className="play-card-resource">
              Spend instead of Uranium{' '}
              <select
                value={substitute}
                disabled={disabled}
                onChange={(event) => setSubstitute(event.target.value)}
              >
                <option value="">Choose a resource</option>
                {card.substituteResources.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {cityChoices !== null && (
            <fieldset className="play-card-targets">
              <legend>Which city produces the extra hammers?</legend>
              {cityChoices.length === 0 && <p className="muted">You have no city on the map.</p>}
              {cityChoices.map((choice) => (
                <label key={choice.cityPieceId} className="play-card-target">
                  <input
                    type="radio"
                    name={`${formId}-city`}
                    checked={chosenCity === choice.cityPieceId}
                    disabled={disabled}
                    onChange={() => setCityId(choice.cityPieceId)}
                  />{' '}
                  {choice.cityLabel}
                </label>
              ))}
            </fieldset>
          )}
          {tesla !== null && (
            <fieldset className="play-card-targets">
              <legend>Which tech do you place one level lower?</legend>
              {tesla.length === 0 && <p className="muted">{card.reason}</p>}
              {tesla.map((choice) => (
                <label key={choice.name} className="play-card-target">
                  <input
                    type="radio"
                    name={`${formId}-tesla`}
                    checked={chosenTesla === choice.name}
                    disabled={disabled}
                    onChange={() => setTeslaTech(choice.name)}
                  />{' '}
                  {choice.name} (level {choice.level}, {choice.trade} trade) goes to level {choice.to}
                </label>
              ))}
              <p className="muted">The tech still costs the trade of its own level. It is only shown one row lower in your pyramid.</p>
            </fieldset>
          )}
          {conversion !== null && (
            <label className="play-card-resource">
              Turn{' '}
              <select
                value={convertFrom}
                disabled={disabled}
                onChange={(event) => setConvertFrom(event.target.value === 'culture' ? 'culture' : 'trade')}
              >
                <option value="trade">trade into culture ({conversion.trade})</option>
                <option value="culture">culture into trade ({conversion.culture})</option>
              </select>{' '}
              <input
                type="number"
                min={1}
                max={convertHeld}
                value={convertAmount}
                disabled={disabled}
                aria-label="Amount to turn"
                onChange={(event) => setConvertAmount(event.target.value)}
              />
            </label>
          )}
          {harborChoices !== null && (
            <fieldset className="play-card-targets">
              <legend>Where do the free Harbors go? (up to 3)</legend>
              {harborChoices.length === 0 && (
                <p className="muted">No water square in the outskirts of your cities can take a Harbor.</p>
              )}
              {harborChoices.map((choice) => {
                const key = harborKeyOf(choice)
                const checked = chosenHarborKeys.includes(key)
                return (
                  <label key={key} className="play-card-target">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled || (!checked && chosenHarborKeys.length >= 3)}
                      onChange={() =>
                        setHarborKeys(checked ? chosenHarborKeys.filter((other) => other !== key) : [...chosenHarborKeys, key])
                      }
                    />{' '}
                    {choice.label} ({choice.cityLabel})
                  </label>
                )
              })}
            </fieldset>
          )}
          {cultureHand !== null && (
            <fieldset className="play-card-targets">
              <legend>Which culture cards do you want to discard?</legend>
              {cultureHand.length === 0 && <p className="muted">You hold no culture cards to discard.</p>}
              {cultureHand.map((held) => {
                const checked = chosenDiscards.includes(held.itemId)
                return (
                  <label key={held.itemId} className="play-card-target">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={() =>
                        setDiscardIds(checked ? chosenDiscards.filter((id) => id !== held.itemId) : [...chosenDiscards, held.itemId])
                      }
                    />{' '}
                    Discard {held.name}
                  </label>
                )
              })}
              <p className="muted">You then draw back up to your culture hand size from the deck for the area your culture marker is in.</p>
            </fieldset>
          )}
          {gustavus !== null && (
            <fieldset className="play-card-targets">
              <legend>Which units do you build in their place?</legend>
              {gustavus.count === 0 && <p className="muted">You have no units drawn for a battle.</p>}
              {chosenUnits.map((choice, index) => (
                <label key={index} className="play-card-target">
                  Unit {index + 1}{' '}
                  <select
                    value={choice}
                    disabled={disabled}
                    onChange={(event) =>
                      setUnitChoices(chosenUnits.map((current, at) => (at === index ? event.target.value : current)))
                    }
                  >
                    {gustavus.sheets.map((sheet) => (
                      <option key={sheet} value={sheet}>
                        {capitalized(sheet.toLowerCase())}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <p className="muted">
                The units you have drawn for the battle and not placed are discarded, and the same number of new units of these types are drawn into your battlehand. Do it before the battle starts.
              </p>
            </fieldset>
          )}
          {freeUnits !== null && (
            <fieldset className="play-card-targets">
              <legend>Which units do you build?</legend>
              {freeUnits.max > 1 && (
                <label className="play-card-target">
                  Number of units{' '}
                  <select
                    value={freeCount}
                    disabled={disabled}
                    onChange={(event) => setUnitCount(Number(event.target.value))}
                  >
                    {Array.from({ length: freeUnits.max }, (_, index) => index + 1).map((count) => (
                      <option key={count} value={count}>
                        {count}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {chosenUnits.map((choice, index) => (
                <label key={index} className="play-card-target">
                  Unit {index + 1}{' '}
                  <select
                    value={choice}
                    disabled={disabled}
                    onChange={(event) =>
                      setUnitChoices(chosenUnits.map((current, at) => (at === index ? event.target.value : current)))
                    }
                  >
                    {freeUnits.sheets.map((sheet) => (
                      <option key={sheet} value={sheet}>
                        {capitalized(sheet.toLowerCase())}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <p className="muted">
                A unit card of each type is drawn into your hand. Play it before you draw your battle force.
              </p>
            </fieldset>
          )}
          <p className="muted play-card-note">
            The game logs this and {card.discards ? 'discards the card' : 'turns the card faceup'}.{' '}
            {card.passive
              ? `The passive effect is active while it stays faceup: ${card.automatic}.`
              : card.automatic === null
                ? 'It does not apply the effect: do that yourself unless another player cancels the card.'
                : `It also ${card.automatic}. Undo it with a vote if another player cancels the card.`}
          </p>
          {!isMapMove && (
            <div className="play-card-buttons">
              <button type="submit" className="small" disabled={disabled || !valid}>
                {card.kind === 'greatPerson' && !card.discards ? 'Confirm use' : 'Confirm play'}
              </button>
              <button type="button" className="small" onClick={closeForm}>
                {t('General.Button.Cancel')}
              </button>
            </div>
          )}
        </form>
      )}
    </div>
  )
}

interface ListProps {
  readonly gameId: string
  readonly view: PlayerView
  readonly phase: TurnPhase
  readonly busy: boolean
  readonly readOnly: boolean
  readonly run: Run
  /** For cards that are legal out of turn (`anyPlayersMovement`): `run` without the "not your turn" question. */
  readonly offTurnRun?: Run
}

/**
 * The ready cards of the hand that belong to a phase tab: the ones played in that phase
 * and the ones that can be played at any time, which are listed in every tab. Nothing
 * when no such card is ready, and nothing for a spectator.
 */
export function PlayableCardList({
  gameId,
  view,
  phase,
  busy,
  readOnly,
  run,
  offTurnRun = run,
}: ListProps): React.JSX.Element | null {
  if (view.you === null) return null
  const cards = (view.you.playableCards ?? []).filter(
    (card) =>
      card.status === 'ready' &&
      (card.timings.includes(phase) ||
        card.timings.includes('ANY') ||
        // Defection cards are ready in any player's movement, whichever phase this player is in
        card.anyPlayersMovement === true ||
        // A battle card is ready while a battle is on (or, for Gustavus, before one), in every phase tab
        card.timings.includes('BATTLE')),
  )
  if (cards.length === 0) return null

  return (
    <section className="phase-group" aria-label="Cards you can play">
      <h3 className="phase-group-title">Cards you can play</h3>
      <ul className="playable-cards">
        {cards.map((card) => {
          const thumb = view.you?.items?.find((item) => item.id === card.itemId)
          const level = thumb === undefined ? null : cultureLevelOf(thumb)
          return (
          <li key={card.itemId} className={`playable-card${thumb === undefined ? '' : ' has-card'}`}>
            <ActionCardThumb item={thumb} decorative help={card.description} />
            <div className="playable-card-body">
            <button
              type="button"
              className="link playable-card-name"
              title={`Show ${card.name} in your hand`}
              aria-label={`Show ${card.name} in your hand`}
              onClick={() => goToHandItem(card.itemId)}
            >
              {card.name}
            </button>{' '}
            <span className="tag">{timingLabel(card.timings)}</span>
            {level !== null && <> <span className="tag">Level {level}</span></>}
            {card.name === NEWTON ? (
              <PlaceGreatPersonControl itemId={card.itemId} name={card.name} gameId={gameId} busy={busy || readOnly} run={run} />
            ) : (
              <PlayCardControl
                card={card}
                gameId={gameId}
                view={view}
                busy={busy}
                readOnly={readOnly}
                run={card.anyPlayersMovement === true ? offTurnRun : run}
              />
            )}
            </div>
          </li>
          )
        })}
      </ul>
    </section>
  )
}
