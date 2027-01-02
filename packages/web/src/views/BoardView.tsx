/**
 * The board.
 *
 * Replaces the Google Presentation slide that `PBF.mapLink` pointed at.
 * The geometry follows `4v4 Map Template.pptx`: 16 x 16 squares labelled A-P
 * and 1-16, with a band of player areas below.
 *
 * Pieces sit at free pixel coordinates rather than snapping to squares, the way
 * the template was used. The order of `board.pieces` is the stacking order, so
 * "bring to front" is a move to the end of the list.
 *
 * Interaction:
 *   palette to board   tap/select/place on touch, plus HTML5 drag and drop
 *                      (the palette sits below the board at every width)
 *   piece on board     tap to select and arm (map tiles are selected only), then tap
 *                      the board to move; or drag; or the Move button, then tap
 *   pick a square      while a Build is waiting for its square (`pickSquares`), the
 *                      legal squares are buttons on the board and everything else
 *                      on it is left alone until the pick is made or cancelled: taps,
 *                      drops, and arming a piece from the palette are all ignored
 *
 * Global replay is owned by GameView; this component only renders the supplied
 * live or historical board. Live board undo and redo remain available.
 */

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'

import { TileChoiceDialog } from './TileChoiceDialog.js'
import { MoveChoiceDialog } from './MoveChoiceDialog.js'
import type { MoveAnswer, MoveQuestion } from './MoveChoiceDialog.js'

import {
  AREA_LABEL_HEIGHT,
  CULTURE_TRACK,
  CULTURE_TRACK_CELLS,
  ROTATIONS,
  TILE_SQUARES,
  WONDERS_AREA_ID,
  areaBandTop,
  arrangeWithinSquare,
  boardHeight,
  boardUndoBlocked,
  boardUndoTarget,
  boardWidth,
  clampToBoard,
  columnLabel,
  compareWonderNames,
  cultureCellCenter,
  cultureTrackHeight,
  CARAVAN_ASSET_ID,
  disbandOfferAt,
  enemyCityCentredAt,
  exploreTargetsFrom,
  figuresAt,
  groupMovementOptions,
  mapTokensOf,
  scoutForbiddenSquares,
  figureMovementOptions,
  findBoardAsset,
  isMapCell,
  locationOf,
  mapCellOf,
  mapHeight,
  mapTop,
  nearestSlotOrigin,
  occupancyOf,
  pieceColorOf,
  piecesReplacedByGreatPerson,
  planGroupRoute,
  planRoute,
  remainingBoardAssetCount,
  slotOrigin,
  terrainAt,
  terrainWarning,
  whiteFigureCivilization,
} from '@civ/engine'
import type { Board, BoardArea, BoardAsset, BoardPiece, Cell, MovementPlayer, RepositionableFigure } from '@civ/engine'

import { errorMessage } from '../App.js'
import { useT } from '../i18n/index.js'
import { PHONE_QUERY, STACKED_QUERY } from '../lib/displaySettings.js'
import { useMoveReplay } from '../lib/moveReplay.js'
import { ACTION_CANCELLED, ApiError, api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import { HAND_PLACED_EVENT } from './greatPersonPlacement.js'
import type { PlacedPreview, CardRoutePreview } from './mapPick.js'
import { DisplaySettings, formatZoom, useDisplaySettings } from './DisplaySettings.js'
import { revealPanel } from '../lib/reveal.js'
import { BOARD_PANEL_ID, SELECT_PIECE_EVENT } from './PhaseSummary.js'

/** A map square the player may pick, as the engine lists it for a Build. */
export interface PickableSquare {
  readonly column: number
  readonly row: number
  /** For example "D5". */
  readonly label: string
  /** Something to know before picking it: an army on a square where an enemy figure stands (a battle may start there, and its loot is taken by the winner), or the building, wonder or Great Person of the player's that the item replaces. */
  readonly note?: string
  /** The building, wonder or Great Person of the player's own that the item takes the place of; set with `note`. */
  readonly replaces?: { readonly assetId: string; readonly label: string; readonly kind: 'building' | 'wonder' | 'greatperson' }
}

/**
 * Square picking mode (assisted Build): one button per candidate square, laid
 * over the map. The caller owns the selection, so the board forgets nothing it
 * should not and a refresh cannot lose the player's choice.
 */
export interface PickSquares {
  /** What is being placed, for the buttons' names: "Place Library on D5", "Place Army figure on D5". */
  readonly itemLabel: string
  readonly cells: readonly PickableSquare[]
  readonly selected: { readonly column: number; readonly row: number } | null
  readonly onPick: (cell: PickableSquare) => void
  /** Escape. The board never leaves pick mode by itself. */
  readonly onCancel: () => void
  /** A sentence for one cell's button, when this is not a Build placement. */
  readonly describeCell?: (cell: PickableSquare) => string
  /** What an earlier step of the same choice already put down (Agriculture's metropolis). */
  readonly placed?: PlacedPreview
}

/** How many squares lie from the first to the last of these columns or rows. */
const spanOf = (indexes: readonly number[]): number => Math.max(...indexes) - Math.min(...indexes) + 1

/** A press on a figure of the selected stack, as it stood before the press selected that figure. */
interface StackTap {
  /** The movable figures standing together, in the board's order. */
  order: readonly string[]
  selectedId: string | null
  /** The round in progress, or null while the whole group is selected. */
  solo: { anchorId: string; figureId: string } | null
  tappedId: string
}

interface Props {
  readonly gameId: string
  readonly board: PlayerView['board']
  readonly numOfPlayers: number
  readonly areas: readonly BoardArea[]
  readonly busy: boolean
  readonly readOnly?: boolean
  /** Draw the replay dashed outline around a read-only board. Off for a spectator, who is not replaying history. */
  readonly showReadOnlyOutline?: boolean
  /** Why the palette is read-only, when it is not a replay. */
  readonly readOnlyReason?: string | undefined
  /** Whose Undo button this is — only enabled when they made the last change. */
  readonly youId?: string | null
  /** The viewer's civ: Russia is offered the white army (issue #204), Spain the white scout. */
  readonly viewerCivilization?: string | null
  /** The viewer's colour, which decides whose cities a Great Person placed in their outskirts replaces what stands there. */
  readonly viewerColor?: string | null
  /** Buildings and Great Persons an enemy figure stands on (issue #241); drawn greyed and struck through. */
  readonly blockadedPieceIds?: readonly string[]
  /** Set while a Build waits for the player to pick a square. */
  readonly pickSquares?: PickSquares
  /**
   * The route a movement culture card would take, drawn like a travel preview. A travel route being drawn wins: the
   * two are never shown together.
   */
  readonly cardRoute?: CardRoutePreview
  /** The viewer's own seat, for enforcing figure movement (issue #302). Absent for a spectator or a test. */
  readonly movementPlayer?: MovementPlayer | null
  /** The current turn number, so a figure's movement allowance is fresh each turn. */
  readonly movementTurn?: number | null
  /** The id of the battle that is on now, if any: a move that starts a battle brings the Battle panel into view, one that finds it on does not. */
  readonly battleId?: string | null
  /** For a Russian viewer in Movement who has not sacrificed yet: the techs each other colour's city owner has that they may steal (lowercase colour). Empty or absent: no steal. */
  readonly stealableByColour?: Readonly<Record<string, readonly string[]>>
  /** Squares locked by Communism for this turn. */
  readonly movementLocks?: readonly { readonly column: number; readonly row: number }[]
  /** Squares the viewer's figures may not end a move on: the outskirts of another player's Brandenburg Gate. */
  readonly movementForbidden?: readonly { readonly column: number; readonly row: number }[]
  /**
   * Whether the movement-range squares are drawn for a selected figure: only while the viewer is in the
   * Movement phase (human, 2026-11-24). Defaults to on. The figure still moves only by the Movement rules.
   */
  readonly movementOverlay?: boolean
  /** The figures a Build placed in the City Management that is open, each with the squares it can be put on instead. */
  readonly repositionFigures?: readonly RepositionableFigure[]
  /** Asked before a figure moves or explores when it is not the viewer's turn; `null` when it is. */
  readonly outOfTurnQuestion?: string | null
  /** Set when the tile choice house rule is on: whether the viewer may explore right now (#497). */
  readonly tileChoice?: { readonly mayExplore: boolean }
  /** The player status sidebar, drawn to the right of the map (below it on a narrow screen). */
  readonly statusSidebar?: ReactNode
  /** Pieces the computer just moved or put down, ringed so they are seen. */
  readonly computerPieceIds?: ReadonlySet<string>
  readonly run: (action: () => Promise<PlayerView | unknown>) => Promise<void>
}

const CATEGORY_LABEL: Readonly<Record<BoardAsset['category'], string>> = {
  figure: 'Figures',
  resource: 'Resources',
  marker: 'Markers',
  city: 'Cities',
  citystate: 'City-states',
  building: 'Buildings',
  relic: 'Relics',
  disaster: 'Disasters',
  greatperson: 'Great People',
  civtile: 'Starting tiles',
  tile: 'Map tiles',
  leader: 'Leaders',
  wonder: 'Wonders',
}

const CATEGORY_ORDER: readonly BoardAsset['category'][] = [
  'figure',
  'resource',
  'marker',
  'city',
  'citystate',
  'building',
  'relic',
  'disaster',
  'greatperson',
  'civtile',
  'tile',
  'leader',
  'wonder',
]

/**
 * How the Buildings tab is grouped and ordered: one box per group on the physical
 * supply sheet, the base building first, then the buildings that stand alone. It follows the
 * physical supply sheet rather than the manifest, which is alphabetical. A
 * building missing here still shows, after these groups, so a new asset is never
 * hidden. Only the display is grouped; supplies are counted in `board.ts`.
 */
const BUILDING_GROUPS: readonly (readonly string[])[] = [
  ['buildings/library', 'buildings/university'],
  ['buildings/market', 'buildings/bank'],
  ['buildings/temple', 'buildings/cathedral'],
  ['buildings/barracks', 'buildings/academy'],
  ['buildings/workshop', 'buildings/ironmine'],
  ['buildings/shipyard', 'buildings/militarydock'],
  ['buildings/granary', 'buildings/aqueduct'],
  ['buildings/tradingpost'],
  ['buildings/harbor'],
]

/** Splits building assets into the display groups above; others follow, one each. */
export function groupBuildings(assets: readonly BoardAsset[]): readonly (readonly BoardAsset[])[] {
  const byId = new Map(assets.map((asset) => [asset.id, asset]))
  const placed = new Set<string>()
  const groups: BoardAsset[][] = []
  for (const ids of BUILDING_GROUPS) {
    const group = ids.flatMap((id) => byId.get(id) ?? [])
    if (group.length === 0) continue
    group.forEach((asset) => placed.add(asset.id))
    groups.push(group)
  }
  for (const asset of assets) {
    if (!placed.has(asset.id)) groups.push([asset])
  }
  return groups
}

/** File names may contain spaces, for example "Building Program.png". */
const assetUrl = (path: string): string =>
  `/board/${path.split('/').map(encodeURIComponent).join('/')}`

const ZOOM_STEPS = [0.3, 0.4, 0.5, 0.65, 0.8, 1] as const
/** The smallest comfortable size of a tap target, in CSS pixels. */
const TOUCH_TARGET_PX = 44

/**
 * Arrow-key nudge distance, in screen pixels rather than board coordinates, so
 * a press looks the same size on screen regardless of zoom (issue #193). A
 * handful of pixels reads as a nudge — well under one grid square even at the
 * smallest zoom step.
 */
const NUDGE_STEP_PX = 6

const isMapTile = (piece: BoardPiece): boolean => piece.category === 'tile' || piece.category === 'civtile'

export function fittingBoardZoom(boardWidth: number, availableWidth: number): number {
  return [...ZOOM_STEPS].reverse().find((step) => boardWidth * step <= availableWidth) ?? ZOOM_STEPS[0]
}

/**
 * The zoom that fits the whole board in a box, for Auto zoom with "Fit height too" and for focus mode: the
 * largest 5 % step at which both the width and the height fit, never above 100 % or below the smallest step.
 * Finer than {@link fittingBoardZoom}, because the height rarely lands on one of its steps.
 */
export function fittingBoardZoomToBox(
  boardWidth: number,
  boardHeight: number,
  availableWidth: number,
  availableHeight: number,
): number {
  const fit = Math.min(availableWidth / boardWidth, availableHeight / boardHeight)
  // The small epsilon keeps an exact fit (a fit of 0.55 is 0.5500000000000002 or 0.5499999999999999) on its step.
  const snapped = Math.floor(fit * 20 + 1e-9) / 20
  return Math.min(1, Math.max(ZOOM_STEPS[0], snapped))
}

/**
 * The height the board may use inside its scroll box, or `null` when the box has no height limit (it is
 * `none` once the page scrolls instead) and so there is nothing to fit. A browser reports `max-height` in
 * pixels; anything else is treated as no limit.
 */
function boxHeightBudget(scrollStyle: CSSStyleDeclaration, frameStyle: CSSStyleDeclaration): number | null {
  if (!scrollStyle.maxHeight.endsWith('px')) return null
  const max = parseFloat(scrollStyle.maxHeight)
  if (!Number.isFinite(max)) return null
  const px = (value: string): number => parseFloat(value) || 0
  // `max-height` includes border and padding (`box-sizing: border-box`), and the frame has its own padding.
  return (
    max -
    px(scrollStyle.borderTopWidth) - px(scrollStyle.borderBottomWidth) -
    px(scrollStyle.paddingTop) - px(scrollStyle.paddingBottom) -
    px(frameStyle.paddingTop) - px(frameStyle.paddingBottom)
  )
}

export interface BoardPaletteProps {
  readonly assets: readonly BoardAsset[]
  readonly category: BoardAsset['category']
  readonly onCategoryChange: (category: BoardAsset['category']) => void
  readonly replaying: boolean
  readonly pieces: readonly BoardPiece[]
  readonly numOfPlayers: number
  /** Hides a white figure from everyone but its civ; the engine enforces it too. */
  readonly viewerCivilization?: string | null
  /** Why the pieces cannot be used right now (for example a Build is waiting for its square); they are disabled and this is shown. */
  readonly blockedReason?: string | undefined
  readonly onSelectAsset?: (asset: BoardAsset) => void
  /** Say why a read-only palette cannot be used, when "Replaying" is not the reason. */
  readonly readOnlyReason?: string | undefined
}

/** The palette is separate so its finite-supply UI can be tested without a browser. */
export function BoardPalette({
  assets,
  category,
  onCategoryChange,
  replaying,
  pieces,
  numOfPlayers,
  viewerCivilization = null,
  blockedReason,
  onSelectAsset,
  readOnlyReason,
}: BoardPaletteProps): React.JSX.Element {
  const t = useT()
  const available = assets.filter((asset) => {
    if (asset.category !== category) return false
    const owner = whiteFigureCivilization(asset.id)
    return owner === undefined || owner === viewerCivilization
  })
  const inCategory =
    category === 'wonder'
      ? [...available].sort((a, b) => compareWonderNames(a.label, b.label))
      : available
  const draggedAssetRef = useRef(false)
  const blocked = blockedReason !== undefined

  const renderAsset = (asset: BoardAsset): React.JSX.Element => {
    const remaining = remainingBoardAssetCount(asset, pieces, numOfPlayers)
    const exhausted = remaining === 0
    return (
      <button
        type="button"
        key={asset.id}
        className={`palette-item${exhausted ? ' unavailable' : ''}`}
        disabled={replaying || exhausted || blocked}
        title={exhausted ? `${asset.label} (none available)` : asset.label}
        draggable={!replaying && !exhausted && !blocked}
        onDragStart={(event) => {
          if (exhausted) return
          draggedAssetRef.current = true
          event.dataTransfer.setData('text/civ-asset', asset.id)
          event.dataTransfer.effectAllowed = 'copy'
        }}
        onDragEnd={() => {
          window.setTimeout(() => { draggedAssetRef.current = false }, 0)
        }}
        onClick={() => {
          if (draggedAssetRef.current) {
            draggedAssetRef.current = false
            return
          }
          if (!exhausted && !replaying && !blocked) onSelectAsset?.(asset)
        }}
      >
        <img src={assetUrl(asset.path)} alt={asset.label} draggable={false} />
        <span>
          {asset.label}
          {remaining !== undefined && ` (${remaining})`}
        </span>
      </button>
    )
  }

  return (
    <>
      <h3>Pieces</h3>
      <div className="row" style={{ marginBottom: '0.5rem' }}>
        {CATEGORY_ORDER.map((name) => (
          <button
            key={name}
            className="small"
            disabled={category === name}
            onClick={() => onCategoryChange(name)}
          >
            {CATEGORY_LABEL[name]}
          </button>
        ))}
      </div>

      <p className="muted" style={{ margin: '0 0 0.5rem' }}>
        {readOnlyReason ??
          (replaying
            ? 'Replaying — return to now to make changes.'
            : blocked
              ? blockedReason
              : 'Tap a piece, then tap the board, or drag it there. New pieces tidy into a row in a player area, and moved pieces stay where you drop them.')}
      </p>

      <div className="palette-grid">
        {category === 'building'
          ? groupBuildings(inCategory).map((group) => (
              <div
                key={group[0]?.id}
                role="group"
                aria-label={group.map((asset) => asset.label).join(' and ')}
                className={`palette-group${group.length > 1 ? ' palette-group-pair' : ''}`}
              >
                {group.map(renderAsset)}
              </div>
            ))
          : inCategory.map(renderAsset)}
        {inCategory.length === 0 && <p className="muted">{t('General.Status.Loading')}</p>}
      </div>
    </>
  )
}

export function BoardView({
  gameId,
  board,
  numOfPlayers,
  areas,
  busy,
  readOnly = false,
  showReadOnlyOutline = true,
  readOnlyReason,
  youId = null,
  viewerCivilization = null,
  viewerColor = null,
  blockadedPieceIds = [],
  pickSquares,
  cardRoute,
  movementPlayer = null,
  movementTurn = null,
  battleId = null,
  stealableByColour,
  movementLocks = [],
  movementForbidden = [],
  movementOverlay = true,
  repositionFigures = [],
  outOfTurnQuestion = null,
  tileChoice,
  statusSidebar,
  computerPieceIds,
  run,
}: Props): React.JSX.Element {
  const t = useT()
  const [assets, setAssets] = useState<readonly BoardAsset[]>([])
  const [category, setCategory] = useState<BoardAsset['category']>('figure')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [pendingAssetId, setPendingAssetId] = useState<string | null>(null)
  const [moveModeId, setMoveModeId] = useState<string | null>(null)
  /** The piece armed with the Move button. Unlike a tap-armed piece, any tap on the board is its destination. */
  const [explicitMoveId, setExplicitMoveId] = useState<string | null>(null)
  useEffect(() => {
    if (explicitMoveId !== null && moveModeId !== explicitMoveId) setExplicitMoveId(null)
  }, [explicitMoveId, moveModeId])
  /**
   * The route being previewed for a figure (issue #362): the destination tapped, the waypoints chosen and whether
   * the next tap picks another one. Nothing is sent until Move; Cancel just drops it.
   */
  // The question a move asks in a dialog (a Russian in an enemy city, an army on a village): its answer resolves the promise
  const [moveQuestion, setMoveQuestion] = useState<(MoveQuestion & { readonly resolve: (answer: MoveAnswer) => void }) | null>(null)
  // The board as the question saw it: a change to it while the question is open (another player moved) cancels the question, so a
  // route planned on the old board is never sent
  const boardStamp = `${board.history.length}:${board.history.at(-1)?.id ?? ''}`
  const boardStampRef = useRef(boardStamp)
  boardStampRef.current = boardStamp
  const pendingMoveRef = useRef<((answer: MoveAnswer) => void) | null>(null)
  const askMove = (question: MoveQuestion): Promise<MoveAnswer> => {
    const asked = boardStampRef.current
    // A question still open is answered Cancel: it is replaced, never left hanging
    pendingMoveRef.current?.('cancel')
    return new Promise((resolve) => {
      const settle = (answer: MoveAnswer): void => {
        pendingMoveRef.current = null
        resolve(boardStampRef.current === asked ? answer : 'cancel')
      }
      pendingMoveRef.current = settle
      setMoveQuestion({ ...question, resolve: settle })
    })
  }
  useEffect(() => {
    if (pendingMoveRef.current === null) return
    pendingMoveRef.current('cancel')
    setMoveQuestion(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the stamp is the change
  }, [boardStamp])
  const [routeDraft, setRouteDraft] = useState<{
    readonly pieceId: string
    readonly via: readonly Cell[]
    readonly to: Cell
    readonly addingWaypoint: boolean
    /** Fog next to `to`: the figure explores it once it has arrived, for 1 more movement. */
    readonly exploreAfter?: Cell
  } | null>(null)
  /** The square last tapped that the drawn route could not take. It holds for that draft only: any change makes a new one. */
  const [refused, setRefused] = useState<{ readonly draft: object; readonly cell: Cell } | null>(null)
  useEffect(() => {
    setRouteDraft((current) => (current !== null && current.pieceId !== selectedId ? null : current))
  }, [selectedId])
  // Under the house rule nobody explores outside their own Movement phase, so no walk towards it is kept either
  const mayExplore = tileChoice?.mayExplore ?? true
  useEffect(() => {
    if (!mayExplore) setRouteDraft((current) => (current?.exploreAfter === undefined ? current : null))
  }, [mayExplore])
  /**
   * A stack of the viewer's figures is selected as a group first. Each further tap on it (or the Moving button) picks
   * one figure alone, then the next, and after the last the group again. `anchorId` is the figure the round started
   * with, `figureId` the one that goes alone now; it only counts while that figure is the selected one.
   */
  const [solo, setSolo] = useState<{ anchorId: string; figureId: string } | null>(null)
  const { settings: displaySettings, setSettings: setDisplaySettings, reset: resetDisplaySettings } = useDisplaySettings()
  const [autoZoom, setAutoZoom] = useState<number>(ZOOM_STEPS[0])
  /** Focus mode: the board panel fills the window. Transient, so every visit starts without it. */
  const [focus, setFocus] = useState(false)
  /** Where the page was scrolled when focus mode began, to put it back when it ends. */
  const scrollBeforeFocusRef = useRef<number | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const surfaceRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  /**
   * The piece being dragged: the grab offset inside it, and its latest position.
   *
   * The position lives in a ref rather than only in state because pointerdown,
   * move and up can arrive in the same tick. React does not re-render between
   * them, so a state value read in pointerup would be the one from the previous
   * render.
   */
  const dragRef = useRef<{
    id: string
    offsetX: number
    offsetY: number
    x: number
    y: number
    startClientX: number
    startClientY: number
    moved: boolean
    /** The press landed on a figure of the selected stack: a plain tap then moves on to the next figure or the group. */
    stackTap?: StackTap
    /**
     * A mouse press on a map tile while another piece was selected. If it turns
     * out to be a click rather than a drag, it is handled as a board tap for
     * that other piece.
     */
    previous?: { id: string; armed: boolean }
  } | null>(null)
  /** Mirrors dragRef, purely to trigger a render while the piece follows the mouse. */
  const [dragPosition, setDragPosition] = useState<{ x: number; y: number } | null>(null)
  const surfaceGestureRef = useRef<{
    pointerId: number
    clientX: number
    clientY: number
    moved: boolean
  } | null>(null)

  useEffect(() => {
    api
      .boardAssets()
      .then(setAssets)
      .catch((caught: unknown) => setLoadError(errorMessage(caught)))
  }, [])

  // A unit is a private card with no square: its plan arrives with no cells, and
  // there is nothing to pick, so the board stays as it is (no scroll, no lock).
  // Escape still cancels it through `onCancel` below.
  const picking = pickSquares !== undefined && pickSquares.cells.length > 0
  const onCancelPick = pickSquares?.onCancel
  const pickFirstCell = pickSquares?.cells[0]

  useEffect(() => {
    if (!picking) return
    // A piece that was selected or armed would answer the arrow keys and the next tap.
    setSelectedId(null)
    setMoveModeId(null)
    setPendingAssetId(null)
  }, [picking])

  useEffect(() => {
    if (onCancelPick === undefined) return
    const cancelOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const focused = document.activeElement
      // Escape in a text field belongs to the field.
      if (
        focused instanceof HTMLInputElement ||
        focused instanceof HTMLTextAreaElement ||
        focused instanceof HTMLSelectElement ||
        (focused instanceof HTMLElement && focused.isContentEditable)
      ) return
      event.preventDefault()
      onCancelPick()
    }
    document.addEventListener('keydown', cancelOnEscape)
    return () => document.removeEventListener('keydown', cancelOnEscape)
  }, [onCancelPick])

  useEffect(() => {
    if (selectedId === null && moveModeId === null) return
    const clearSelectionOutsideBoard = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      // The route bar and floating chat sit outside the board: interacting with them must not clear the selection
      if (
        target.closest('.board-surface') !== null ||
        target.closest('.board-palette') !== null ||
        target.closest('.route-bar') !== null ||
        target.closest('.chat-floating') !== null
      ) {
        return
      }
      setSelectedId(null)
      setMoveModeId(null)
    }
    document.addEventListener('pointerdown', clearSelectionOutsideBoard)
    return () => document.removeEventListener('pointerdown', clearSelectionOutsideBoard)
  }, [moveModeId, selectedId])

  const pieces = board.pieces

  /**
   * Asks before a building, wonder or Great Person goes onto terrain its rule
   * does not allow (issue #255; the rules are in the engine's `terrain.ts`). The server never refuses it; this is the only place the rule shows.
   * `from` is the piece being moved: staying on the terrain it already stands
   * on is not worth a second question. Terrain that is unknown, such as a
   * player area, never asks.
   */
  const terrainAllows = useCallback(
    (assetId: string, centreX: number, centreY: number, from?: BoardPiece, quiet = false): boolean => {
      const warning = terrainWarning(board, assetId, centreX, centreY)
      if (warning !== null && !(from !== undefined && terrainAt(board, from.x + from.width / 2, from.y + from.height / 2) === warning.terrain)) {
        // `quiet` is a held key repeating: the first press already asked, so say no without asking again.
        if (quiet) return false
        if (!window.confirm(`${warning.message} Place it anyway?`)) return false
      }

      // A Great Person placed on a wonder of its owner destroys it for good (base rules p. 18, as on p. 17):
      // the engine does it on the drop, so the player is asked first. Buildings and Great People are replaced
      // without a question, and a marker that stays on its square replaces nothing. The manifest is read
      // directly, not the palette list, which is fetched later and may have failed.
      const asset = findBoardAsset(assetId)
      if (asset === undefined || asset.category !== 'greatperson' || youId === null || viewerColor === null) return true
      const width = from?.width ?? asset.width
      const height = from?.height ?? asset.height
      // Where the server will put it: clamped to the board and rounded, so a drag past the edge is judged on the square it lands in
      const [x, y] = clampToBoard(board, centreX - width / 2, centreY - height / 2, width, height)
      const marker: BoardPiece = {
        id: from?.id ?? '',
        assetId,
        path: asset.path,
        label: asset.label,
        category: asset.category,
        x,
        y,
        width,
        height,
        rotation: 0,
        placedBy: youId,
      }
      const cell = (piece: BoardPiece) => ({
        column: Math.floor((piece.x + piece.width / 2) / board.squareSize),
        row: Math.floor((piece.y + piece.height / 2 - mapTop(board)) / board.squareSize),
      })
      if (from !== undefined) {
        const before = cell(from)
        const after = cell(marker)
        if (before.column === after.column && before.row === after.row) return true
      }
      const wonders = piecesReplacedByGreatPerson(
        { board, players: [] },
        { playerId: youId, colour: viewerColor.toLowerCase() },
        marker,
      ).filter((piece) => piece.category === 'wonder')
      if (wonders.length === 0) return true
      if (quiet) return false
      const names = wonders.map((piece) => piece.label).join(' and ')
      return window.confirm(
        `Placing ${asset.label} here destroys ${names}, which cannot be built again for the rest of the game. Place it anyway?`,
      )
    },
    [board, youId, viewerColor],
  )

  /** What a move onto another player's figures does, said so that it is true whether or not a battle can start (one may be on already). */
  const contactNote = (cell: { readonly column: number; readonly row: number }): string =>
    viewerColor !== null && enemyCityCentredAt(board, viewerColor, cell) !== undefined
      ? 'enemy city: the move ends and the city is attacked (no attack while a battle is on)'
      : 'onto another player’s figures: the move ends there'

  /**
   * The figure movement options for one piece, or `null` when it is not the
   * viewer's own army or scout on the map. The engine derives the speed, water
   * allowance and reachable squares, so the client and the move route cannot
   * disagree about the rules.
   */
  const movementOptionsFor = useCallback(
    (piece: BoardPiece) =>
      movementPlayer === null || movementTurn === null
        ? null
        : figureMovementOptions(board, movementPlayer, piece, movementTurn, movementLocks, movementForbidden),
    [board, movementForbidden, movementLocks, movementPlayer, movementTurn],
  )

  const width = boardWidth(board)
  const height = boardHeight(board)
  const zoom = displaySettings.mapZoom === 'auto' ? autoZoom : displaySettings.mapZoom
  // The status sidebar reads its icon size, width and (unless Auto) icons per row from these (and whether to show its
  // labels from `data-pss-labels` below); the stylesheet decides where they apply (the width
  // not at all once the sidebar is stacked under the map).
  // `--board-max-height` is the board box height setting; Auto leaves the stylesheet's own 80vh (and the
  // smaller heights of a phone, which do not read it).
  const layoutStyle = {
    '--pss-scale': displaySettings.iconScale,
    '--pss-width': `${displaySettings.sidebarWidth}rem`,
    ...(displaySettings.sidebarColumns === 'auto' ? {} : { '--pss-columns': displaySettings.sidebarColumns }),
    ...(displaySettings.boardHeight === 'auto' ? {} : { '--board-max-height': `${displaySettings.boardHeight}vh` }),
  } as CSSProperties
  // Auto zoom fits the height too when asked to, and always in focus mode, where the point is to see it all.
  const fitHeight = displaySettings.fitHeight || focus

  // The board scrolls inside its own box, so entering pick mode brings the
  // candidate squares into that box. Only on entering, never on a refresh.
  useEffect(() => {
    const scroll = scrollRef.current
    if (!picking || scroll === null || typeof scroll.scrollTo !== 'function') return
    const firstRow = pickFirstCell?.row ?? 0
    const firstColumn = pickFirstCell?.column ?? 0
    const reduced =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    scroll.scrollTo({
      top: Math.max(0, (mapTop(board) + firstRow * board.squareSize) * zoom - scroll.clientHeight / 3),
      left: Math.max(0, firstColumn * board.squareSize * zoom - scroll.clientWidth / 3),
      behavior: reduced ? 'auto' : 'smooth',
    })
    // Zoom and the board are read at entry; the squares themselves may change later.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picking])

  // The Build picker sits in Your actions, under the board. Entering pick mode
  // closes it and brings the board panel into the page, under the sticky confirm bar.
  // Only on entering: a refresh that keeps the plan, or leaving, does not scroll.
  useEffect(() => {
    const panel = panelRef.current
    if (!picking || panel === null || typeof panel.scrollIntoView !== 'function') return
    const reduced =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    // The bar wraps onto several lines on a phone, so its real height is the margin
    // when it can be measured; the stylesheet has a fallback. The scroll position is
    // worked out inside the call, so the inline value is removed straight after.
    const barHeight = document.querySelector('.build-bar')?.getBoundingClientRect().height ?? 0
    if (barHeight > 0) panel.style.scrollMarginTop = `${Math.ceil(barHeight) + 12}px`
    panel.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
    panel.style.removeProperty('scroll-margin-top')
  }, [picking])

  const replaySteps = useMoveReplay(board, gameId)

  // The floating chat sheet stands on the route bar (FloatingChat.css), whose height follows its text and buttons
  const publishRouteBarHeight = useCallback((bar: HTMLDivElement | null) => {
    if (bar === null) return
    const publish = () =>
      document.body.style.setProperty('--route-bar-height', `${Math.ceil(bar.getBoundingClientRect().height)}px`)
    publish()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish)
    observer?.observe(bar)
    return () => {
      observer?.disconnect()
      document.body.style.removeProperty('--route-bar-height')
    }
  }, [])

  useEffect(() => {
    if (selectedId === null) return

    const nudgeSelectedPiece = (event: KeyboardEvent) => {
      // An arrow key something else already used (a tab list, say) is not a nudge
      if (busy || readOnly || event.defaultPrevented) return

      const focused = document.activeElement
      if (
        focused instanceof HTMLInputElement ||
        focused instanceof HTMLTextAreaElement ||
        focused instanceof HTMLSelectElement ||
        (focused instanceof HTMLElement && focused.isContentEditable) ||
        // Floating chat keeps the selection (clearSelectionOutsideBoard), so its arrow keys must not reach the piece
        focused?.closest('.chat-floating') != null
      ) return

      let dx = 0
      let dy = 0
      switch (event.key) {
        case 'ArrowUp':
          dy = -1
          break
        case 'ArrowDown':
          dy = 1
          break
        case 'ArrowLeft':
          dx = -1
          break
        case 'ArrowRight':
          dx = 1
          break
        default:
          return
      }

      const piece = pieces.find((candidate) => candidate.id === selectedId)
      if (piece === undefined) return

      event.preventDefault()
      // A figure played back along its route is drawn away from its real square: a nudge would start from the real one
      if (replaySteps.has(piece.id)) return
      const step = NUDGE_STEP_PX / zoom
      // A map figure moves to another square by the Movement rules (issue #302); a nudge only arranges
      // it inside its own square, which spends no movement.
      if (isMapFigure(piece)) {
        const spot = arrangeWithinSquare(board, piece, piece.x + dx * step, piece.y + dy * step)
        if (spot === undefined || (spot[0] === piece.x && spot[1] === piece.y)) return
        void run(() => api.movePiece(gameId, piece.id, spot[0], spot[1], false))
        return
      }
      const [x, y] = clampToBoard(board, piece.x + dx * step, piece.y + dy * step, piece.width, piece.height)
      // A nudge already at the board's edge should not fire a request, the
      // same as the drag path's own no-op-click guard (`onPiecePointerUp`).
      if (x === piece.x && y === piece.y) return
      // `snap: false` bypasses the map-tile snap in `movePiece`: a nudge always
      // moves the piece by exactly the requested step, not to the nearest map
      // tile the way a mouse drop is (issue #193). A player-area move already
      // keeps the exact spot (issue #100).
      if (!terrainAllows(piece.assetId, x + piece.width / 2, y + piece.height / 2, piece, event.repeat)) return
      void run(() => api.movePiece(gameId, piece.id, x, y, false))
    }

    document.addEventListener('keydown', nudgeSelectedPiece)
    return () => document.removeEventListener('keydown', nudgeSelectedPiece)
  }, [selectedId, busy, readOnly, pieces, zoom, run, gameId, board, terrainAllows, movementOptionsFor, replaySteps])

  useEffect(() => {
    const scroll = scrollRef.current
    const frame = frameRef.current
    if (scroll === null || frame === null) return

    const updateZoom = () => {
      if (scroll.clientWidth === 0) return
      const scrollStyle = getComputedStyle(scroll)
      const frameStyle = getComputedStyle(frame)
      const inset =
        (parseFloat(scrollStyle.paddingLeft) || 0) + (parseFloat(scrollStyle.paddingRight) || 0) +
        (parseFloat(frameStyle.paddingLeft) || 0) + (parseFloat(frameStyle.paddingRight) || 0)
      const availableWidth = scroll.clientWidth - inset
      // Stacked under the map the page scrolls, and a phone's box has its own small height, so neither is a limit
      // worth fitting to; focus mode is the exception, where the box is as tall as the window at every width.
      const matches = (query: string): boolean => typeof window.matchMedia === 'function' && window.matchMedia(query).matches
      const limited = matches(STACKED_QUERY) || matches(PHONE_QUERY)
      const availableHeight = fitHeight && (focus || !limited) ? boxHeightBudget(scrollStyle, frameStyle) : null
      setAutoZoom(
        availableHeight === null
          ? fittingBoardZoom(width, availableWidth)
          : fittingBoardZoomToBox(width, height, availableWidth, availableHeight),
      )
    }
    updateZoom()
    // The height of the box follows the window height, which a ResizeObserver on the box does not see.
    window.addEventListener('resize', updateZoom)
    if (typeof ResizeObserver === 'undefined') {
      return () => window.removeEventListener('resize', updateZoom)
    }
    const observer = new ResizeObserver(updateZoom)
    observer.observe(scroll)
    return () => {
      window.removeEventListener('resize', updateZoom)
      observer.disconnect()
    }
    // The box height changes with the board height setting and with focus mode, neither of which resizes the
    // box by itself (its height follows its content, up to the limit), so they run this again.
  }, [width, height, fitHeight, displaySettings.boardHeight, focus])
  const trackHeight = cultureTrackHeight(board)
  const mapStart = mapTop(board)
  const mapBottom = mapStart + mapHeight(board)
  const bandTop = areaBandTop(board)

  const selected = pieces.find((piece) => piece.id === selectedId) ?? null
  const pendingAsset = assets.find((asset) => asset.id === pendingAssetId) ?? null
  // The viewer's own army or scout on the map moves only by the Movement rules, in any phase
  const movementFigure =
    selected !== null && !readOnly && !picking ? movementOptionsFor(selected) : null
  // The figure is drawn on an earlier route square while a recorded move plays back: its targets would cover it
  // and a drag would start from the real square, so both wait until playback ends.
  const selectedPlaying = selected !== null && replaySteps.has(selected.id)
  // A figure still to be put next to a new city: the free placement is offered, not the movement range (both would draw on the
  // same squares). Once it is on an outskirts square it moves by Movement as any other figure.
  const placingNewCity =
    selected !== null && !readOnly && repositionFigures.some((entry) => entry.pieceId === selected.id && entry.required === true && entry.squares.length > 0)
  // The viewer's figures that stand with the selected one and still have movement: they can go together, the
  // selected one first. Everything is shown in the Movement phase only.
  const stackMates = useMemo((): readonly BoardPiece[] => {
    if (placingNewCity) return []
    if (!movementOverlay || selectedPlaying || selected === null || movementFigure === null || movementPlayer === null) return []
    // A selected figure that cannot move (spent, locked) goes with nobody: tap one that can
    if (movementFigure.locked || movementFigure.squareLocked === true || movementFigure.remaining <= 0) return []
    const cell = mapCellOf(board, selected)
    if (cell === null) return []
    const mates = figuresAt(board, movementPlayer, cell).filter((piece) => {
      if (piece.id === selected.id) return false
      const options = movementOptionsFor(piece)
      return options !== null && !options.locked && options.squareLocked !== true && options.remaining > 0
    })
    return [selected, ...mates]
  }, [board, movementFigure, movementOptionsFor, movementOverlay, movementPlayer, placingNewCity, selected, selectedPlaying])
  /** The stack in a fixed order (the board's), whichever of its figures is selected, so the taps go round the same way. */
  const stackOrder = useMemo(() => {
    const index = (piece: BoardPiece): number => pieces.findIndex((candidate) => candidate.id === piece.id)
    return [...stackMates].sort((a, b) => index(a) - index(b)).map((piece) => piece.id)
  }, [pieces, stackMates])
  // The round also ends when its anchor has left the stack (moved or undone from elsewhere): it could never come back to the group
  const soloActive = solo !== null && solo.figureId === selectedId && stackOrder.includes(solo.anchorId) && stackMates.length >= 2
  const groupMembers = useMemo(
    () => (stackMates.length >= 2 && !soloActive && !selectedPlaying ? stackMates : []),
    [soloActive, selectedPlaying, stackMates],
  )
  const grouped = groupMembers.length >= 2
  const selectedCellKey = selected === null ? null : (() => { const cell = mapCellOf(board, selected); return cell === null ? null : `${cell.column},${cell.row}` })()
  useEffect(() => setSolo(null), [selectedCellKey])
  // Another piece on the same square was selected meanwhile: coming back to the figure that was alone starts afresh
  useEffect(() => {
    if (solo !== null && (solo.figureId !== selectedId || (stackOrder.length >= 2 && !stackOrder.includes(solo.anchorId)))) setSolo(null)
  }, [selectedId, solo, stackOrder])
  /** What a press needs to remember to move a stack on: the state when it began (the press itself selects the figure). */
  const stackTapFor = (piece: BoardPiece): StackTap | undefined =>
    stackMates.length >= 2 && !selectedPlaying && stackOrder.includes(piece.id)
      ? { order: stackOrder, selectedId, solo: soloActive ? solo : null, tappedId: piece.id }
      : undefined
  /**
   * One step round the stack: the whole group, then each figure alone (the tapped one first, then the others in
   * the board's order), then the whole group again.
   */
  const stepStackFromButton = (): void => {
    if (selectedId !== null) stepStack({ order: stackOrder, selectedId, solo: soloActive ? solo : null, tappedId: selectedId })
  }
  /** What the stack button says: the whole group, or the one figure that goes alone and its place in the round. */
  const stackButtonLabel = soloActive
    ? `Moving ${selected?.label ?? 'figure'} only (${stackOrder.indexOf(selectedId ?? '') + 1} of ${stackOrder.length})`
    : `Moving all ${stackMates.length}`
  const stepStack = (tap: StackTap): void => {
    if (tap.order.length < 2) return
    // A preview planned for the old mover (its walk-to square, its explore) is dropped with it
    setRouteDraft(null)
    if (tap.solo === null) {
      setSelectedId(tap.tappedId)
      setSolo({ anchorId: tap.tappedId, figureId: tap.tappedId })
      return
    }
    const here = tap.order.indexOf(tap.solo.figureId)
    const next = tap.order[(here + 1) % tap.order.length]
    if (next === undefined || next === tap.solo.anchorId) {
      setSelectedId(tap.solo.anchorId)
      setSolo(null)
      return
    }
    setSelectedId(next)
    setSolo({ anchorId: tap.solo.anchorId, figureId: next })
  }
  // A scout never enters a hut or village, so a group with one cannot end its move there. The armies can: they go on
  // alone and the scouts stay where they are, still free to move on their own. Only huts and villages count, so a
  // slower army never leaves a scout behind.
  const armiesOfGroup = useMemo(
    () => (grouped ? groupMembers.filter((member) => member.assetId.endsWith('army')) : []),
    [grouped, groupMembers],
  )
  const scoutsStay = armiesOfGroup.length >= 1 && armiesOfGroup.length < groupMembers.length
  const groupOptions = useMemo(
    () =>
      grouped && movementPlayer !== null && movementTurn !== null
        ? groupMovementOptions(board, movementPlayer, groupMembers, movementTurn, movementLocks, movementForbidden)
        : null,
    [board, grouped, groupMembers, movementForbidden, movementLocks, movementPlayer, movementTurn],
  )
  const armiesOptions = useMemo(() => {
    if (!scoutsStay || groupOptions === null || movementPlayer === null || movementTurn === null) return null
    const armies =
      armiesOfGroup.length >= 2
        ? groupMovementOptions(board, movementPlayer, armiesOfGroup, movementTurn, movementLocks, movementForbidden)
        : movementOptionsFor(armiesOfGroup[0] as BoardPiece)
    return armies === null || armies.locked || armies.squareLocked === true ? null : armies
  }, [armiesOfGroup, board, groupOptions, movementForbidden, movementLocks, movementOptionsFor, movementPlayer, movementTurn, scoutsStay])
  // Only the squares the engine bars scouts from (a hut, a village; a hut is open to scouts under Pacifism) with a token
  // on them, so a scout that is merely short of movement never makes the armies leave it behind.
  const armiesOnlyDestinations = useMemo(() => {
    if (armiesOptions === null || movementPlayer === null) return []
    const barred = scoutForbiddenSquares(board, movementPlayer)
    const tokens = mapTokensOf(board)
    return armiesOptions.destinations.filter(
      (cell) =>
        barred.has(`${cell.column},${cell.row}`) &&
        tokens.some((token) => token.cell.column === cell.column && token.cell.row === cell.row) &&
        !(groupOptions?.destinations ?? []).some((other) => other.column === cell.column && other.row === cell.row),
    )
  }, [armiesOptions, board, groupOptions, movementPlayer])
  const scoutsStayAt = useCallback(
    (cell: Cell): boolean => armiesOnlyDestinations.some((other) => other.column === cell.column && other.row === cell.row),
    [armiesOnlyDestinations],
  )
  const selectedMovement = useMemo(() => {
    if (!movementOverlay || placingNewCity) return null
    const base = groupOptions ?? movementFigure
    return base === null || armiesOnlyDestinations.length === 0
      ? base
      : { ...base, destinations: [...base.destinations, ...armiesOnlyDestinations] }
  }, [armiesOnlyDestinations, groupOptions, movementFigure, movementOverlay, placingNewCity])
  /** What the board's labels call the figure(s) that would move. */
  const moverName = grouped ? `${groupMembers.length} figures` : (selected?.label ?? 'figure')
  const moveSquares = selectedPlaying ? [] : (selectedMovement?.destinations ?? [])
  const draft =
    routeDraft !== null && selected !== null && routeDraft.pieceId === selected.id && selectedMovement !== null
      ? routeDraft
      : null
  /** A route with something drawn in it, or a waypoint being picked: a stray tap on the map does not throw it away. */
  const keepsRoute = draft !== null && (draft.addingWaypoint || draft.via.length > 0)
  /** What the figures that walk the previewed route have left: the armies alone when the scouts stay behind. */
  const routeMovement = draft !== null && armiesOptions !== null && scoutsStayAt(draft.to) ? armiesOptions : selectedMovement
  /** What the board's labels call the figure(s) that would walk to `cell`. */
  const moverNameAt = (cell: Cell): string =>
    scoutsStayAt(cell) ? (armiesOfGroup.length >= 2 ? `${armiesOfGroup.length} armies` : (armiesOfGroup[0]?.label ?? moverName)) : moverName
  /** The route for the selected figure, or one every figure of the group can follow. */
  const planDraft = useCallback(
    (via: readonly Cell[], to: Cell) => {
      if (selected === null || movementPlayer === null || movementTurn === null) return null
      // A hut or village the scouts cannot enter: the armies of the group go there alone
      const carriers = scoutsStayAt(to) ? armiesOfGroup : groupMembers
      return carriers.length >= 2
        ? planGroupRoute(board, movementPlayer, carriers, movementTurn, via, to, movementLocks, movementForbidden)
        : planRoute(board, movementPlayer, carriers[0] ?? selected, movementTurn, via, to, movementLocks, movementForbidden)
    },
    [armiesOfGroup, board, groupMembers, movementForbidden, movementLocks, movementPlayer, movementTurn, scoutsStayAt, selected],
  )
  const routePlan = useMemo(
    () => (draft === null ? null : planDraft(draft.via, draft.to)),
    [draft, planDraft],
  )
  // While adding a waypoint, every square the route could still pass through is a target, not only the
  // squares the figure could end on: a crossing-only square (England on water) is a fine waypoint.
  const scanWaypoints = useCallback(
    (firstOnly: boolean): readonly Cell[] => {
      if (draft === null || selectedPlaying || selected === null || routeMovement === null) return []
      if (movementPlayer === null || movementTurn === null) return []
      const start = mapCellOf(board, selected)
      if (start === null) return []
      const range = routeMovement.remaining - 1
      const cells: Cell[] = []
      for (let row = start.row - range; row <= start.row + range; row += 1) {
        for (let column = start.column - range; column <= start.column + range; column += 1) {
          if (Math.abs(column - start.column) + Math.abs(row - start.row) > range) continue
          if (!isMapCell(board, column, row)) continue
          const cell = { column, row }
          if (planDraft([...draft.via, cell], draft.to)?.ok !== true) continue
          cells.push(cell)
          if (firstOnly) return cells
        }
      }
      return cells
    },
    [board, draft, movementPlayer, movementTurn, planDraft, routeMovement, selected, selectedPlaying],
  )
  const waypointSquares = useMemo(() => (draft?.addingWaypoint === true ? scanWaypoints(false) : []), [draft, scanWaypoints])
  const canAddWaypoint = useMemo(() => draft?.addingWaypoint === true || scanWaypoints(true).length > 0, [draft, scanWaypoints])
  /** The waypoints of the route after tapping `cell` as the next destination, or `null` when the tap starts a new route. */
  const continuationVia = useCallback(
    (cell: Cell): readonly Cell[] | null => {
      if (draft === null || draft.exploreAfter !== undefined || routePlan?.ok !== true) return null
      const onRoute = [...routePlan.route, draft.to].some((step) => step.column === cell.column && step.row === cell.row)
      if (onRoute) return null
      const via = [...draft.via, draft.to]
      return planDraft(via, cell)?.ok === true ? via : null
    },
    [draft, planDraft, routePlan],
  )
  const continuingKeys = useMemo(
    () => new Set(draft === null ? [] : moveSquares.filter((cell) => continuationVia(cell) !== null).map((cell) => `${cell.column},${cell.row}`)),
    [continuationVia, draft, moveSquares],
  )
  // While a waypoint is being added, a square that cannot be walked through on the way can still be the stop after the
  // destination (a hut, or a square Communism has locked): it is offered as that
  const shownMoveSquares = useMemo(() => {
    if (draft?.addingWaypoint !== true) return moveSquares
    const through = new Set(waypointSquares.map((cell) => `${cell.column},${cell.row}`))
    return moveSquares.filter((cell) => !through.has(`${cell.column},${cell.row}`) && continuingKeys.has(`${cell.column},${cell.row}`))
  }, [continuingKeys, draft, moveSquares, waypointSquares])
  /** Whether Remove last stop leaves a route that can end where it now ends (a crossing-only waypoint cannot). */
  const canStepBack = useMemo(() => {
    if (draft === null || draft.via.length === 0) return false
    if (draft.exploreAfter !== undefined) return true
    return planDraft(draft.via.slice(0, -1), draft.via[draft.via.length - 1] as Cell)?.ok === true
  }, [draft, planDraft])
  // Fog the figure cannot explore from where it stands but can reach: it walks to the nearest square next to it, then
  // explores. Never through a square that ends the move (hut, village, enemy), and only with 1 movement to spare.
  const exploreAhead = useMemo(() => {
    if (!mayExplore || selectedPlaying || selectedMovement === null) return []
    const adjacentNow = new Set(selectedMovement.explore.map((cell) => `${cell.column},${cell.row}`))
    const found = new Map<string, { readonly fog: Cell; readonly from: Cell; readonly distance: number }>()
    for (const destination of selectedMovement.destinations) {
      if (destination.ends === true || destination.contact === true) continue
      // The walk is for every figure; the exploring after it only for the one with the most left
      if (destination.distance + 1 > (selectedMovement.payerRemaining ?? selectedMovement.remaining)) continue
      // An army on a relic is asked whether to take it: that question belongs to a move that stops there, not to a walk past
      if (board.pieces.some((piece) => {
        if (piece.category !== 'relic') return false
        const at = mapCellOf(board, piece)
        return at !== null && at.column === destination.column && at.row === destination.row
      })) continue
      for (const fog of exploreTargetsFrom(board, destination)) {
        const key = `${fog.column},${fog.row}`
        if (adjacentNow.has(key) || found.has(key)) continue
        found.set(key, { fog, from: { column: destination.column, row: destination.row }, distance: destination.distance })
      }
    }
    return [...found.values()]
  }, [mayExplore, board, selectedMovement, selectedPlaying])
  const routeOpen = draft !== null
  useEffect(() => {
    if (!routeOpen) return
    const cancelOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      setRouteDraft(null)
    }
    document.addEventListener('keydown', cancelOnEscape)
    return () => document.removeEventListener('keydown', cancelOnEscape)
  }, [routeOpen])

  /**
   * Enters or leaves focus mode, keeping the page where it was: the board panel leaves the page flow while it fills the
   * window. A pick is not started from focus mode: the Build bar (Confirm, Cancel) sits outside the panel, under it.
   */
  const changeFocus = useCallback(
    (next: boolean) => {
      if (next && picking) return
      if (next) scrollBeforeFocusRef.current = document.scrollingElement?.scrollTop ?? null
      setFocus(next)
    },
    [picking],
  )
  // A pick that starts anyway (from the board or elsewhere) takes the player back to the page with its Build bar.
  useEffect(() => {
    if (picking) setFocus(false)
  }, [picking])
  useLayoutEffect(() => {
    if (focus) return
    const before = scrollBeforeFocusRef.current
    scrollBeforeFocusRef.current = null
    if (before !== null && document.scrollingElement) document.scrollingElement.scrollTop = before
  }, [focus])
  useEffect(() => {
    if (!focus) return
    // The page behind the panel must not scroll under a finger or the wheel.
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [focus])
  useEffect(() => {
    // The page around the panel is covered, so it is also taken out of the tab order and away from screen readers.
    const panel = panelRef.current
    const app = panel?.closest('.app') ?? null
    if (!focus || panel === null || app === null) return
    const made: Element[] = []
    for (let node: Element = panel; node !== app && node.parentElement !== null; node = node.parentElement) {
      for (const sibling of Array.from(node.parentElement.children)) {
        if (sibling === node || sibling.hasAttribute('inert')) continue
        sibling.setAttribute('inert', '')
        made.push(sibling)
      }
    }
    return () => {
      for (const element of made) element.removeAttribute('inert')
    }
  }, [focus])
  useEffect(() => {
    if (!focus) return
    const leaveOnEscape = (event: KeyboardEvent) => {
      // Escape that closed Display settings, cancelled a pick or a route, or belongs to a field is not for focus mode.
      // Neither is one that closes a dialog: some dialogs handle it after this listener has run, so `defaultPrevented`
      // is not set yet, and the open dialog itself is what shows it.
      if (event.key !== 'Escape' || event.defaultPrevented || picking || routeOpen) return
      if (document.querySelector('[aria-modal="true"]') !== null) return
      const focused = document.activeElement
      if (
        focused instanceof HTMLInputElement ||
        focused instanceof HTMLTextAreaElement ||
        focused instanceof HTMLSelectElement ||
        (focused instanceof HTMLElement && focused.isContentEditable)
      ) return
      event.preventDefault()
      changeFocus(false)
    }
    document.addEventListener('keydown', leaveOnEscape)
    return () => document.removeEventListener('keydown', leaveOnEscape)
  }, [focus, picking, routeOpen, changeFocus])
  // Bring a newly chosen destination into the middle of the window, clear of the bar that opens under it.
  const draftTargetKey = draft === null ? null : `${draft.pieceId}:${draft.to.column},${draft.to.row}`
  useEffect(() => {
    if (draftTargetKey === null) return
    const [, square] = draftTargetKey.split(':')
    const [column, row] = (square ?? '').split(',')
    const target = surfaceRef.current?.querySelector(`[data-move-column="${column}"][data-move-row="${row}"]`)
    if (!(target instanceof HTMLElement) || typeof target.scrollIntoView !== 'function') return
    const reduced =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center', inline: 'center' })
  }, [draftTargetKey])
  /**
   * The draft after tapping destination `cell`. A route already previewed is continued: its old destination becomes
   * the last waypoint, so the way the player drew stays. A square the route already passes, a walk-and-explore
   * preview, or a route of one stop with no legal way on, starts over with the shortest way to `cell`. A route with
   * waypoints that cannot go on to `cell` is kept (`null`), and the bar says why.
   */
  const extendedDraft = (pieceId: string, cell: Cell): NonNullable<typeof routeDraft> | null => {
    const via = continuationVia(cell)
    if (draft !== null && via !== null) return { pieceId, via: [...via], to: cell, addingWaypoint: false }
    return refuses(cell) ? null : { pieceId, via: [], to: cell, addingWaypoint: false }
  }
  /** Whether a tap on `cell` leaves the route as it is: it has waypoints, and can neither go on there nor passes it. */
  const refuses = (cell: Cell): boolean =>
    draft !== null && draft.via.length > 0 && draft.exploreAfter === undefined && routePlan?.ok === true &&
    ![...routePlan.route, draft.to].some((step) => step.column === cell.column && step.row === cell.row) &&
    continuationVia(cell) === null
  /** Why the route drawn cannot go on to `cell`. */
  const noWayOn = (cell: Cell): string => {
    const name = (at: Cell) => `${columnLabel(at.column)}${at.row + 1}`
    const why = (): string => {
      if (draft === null || routePlan?.ok !== true) return 'there is no legal way on to it'
      const end = draft.to
      if (movementLocks.some((lock) => lock.column === end.column && lock.row === end.row)) return `${name(end)} is locked by Communism, so the move ends there`
      if (routeMovement !== null && routePlan.route.length >= routeMovement.remaining) return 'all the movement is used'
      // A hut, village, relic or enemy square may end the walk: the engine says whether any square can follow it
      const goesOn = [[0, -1], [-1, 0], [1, 0], [0, 1]].some(([column, row]) =>
        planDraft([...draft.via, end], { column: end.column + (column ?? 0), row: end.row + (row ?? 0) })?.ok === true)
      return goesOn ? 'there is no legal way on to it with the movement left' : `the route cannot go on from ${name(end)}`
    }
    return `${name(cell)} cannot be added: ${why()}.`
  }
  /** Sends the previewed route: the Move button, or a second tap on the chosen destination. */
  const confirmRoute = async (): Promise<void> => {
    if (routePlan?.ok !== true || selected === null) return
    // Waypoints can lengthen the walk past what leaves 1 movement to explore with: the button says so, and so does a second tap
    if (draft?.exploreAfter !== undefined && selectedMovement !== null && routePlan.route.length + 1 > (selectedMovement.payerRemaining ?? selectedMovement.remaining)) return
    const cell = routePlan.destination
    if (outOfTurnQuestion !== null && !window.confirm(outOfTurnQuestion)) return
    // Figures that stand together go along one route and answer the questions once; the group's army (or its first
    // figure) is the one the token, the relic and the fight for a village are about.
    const carriers = scoutsStayAt(cell) ? armiesOfGroup : groupMembers
    const moving = carriers.length >= 2
    const mover = moving ? (carriers.find((member) => member.assetId.endsWith('army')) ?? carriers[0] ?? selected) : (carriers[0] ?? selected)
    const who = moving ? 'The group' : mover.label
    const ids = carriers.map((member) => member.id)
    const fog = draft?.exploreAfter
    if (fog !== undefined) {
      // Walk to the square next to the fog, then uncover it. The walk is sent first and reloaded, so a refused
      // exploration leaves the figure where it stands with its Undo, never half way.
      const route = routePlan.route
      const figureId = mover.id
      setMoveModeId(null)
      setRouteDraft(null)
      void (async () => {
        let travelled = false
        await run(async () => {
          const result = moving
            ? await api.travelGroup(gameId, ids, cell.column, cell.row, route)
            : await api.travelFigure(gameId, figureId, cell.column, cell.row, false, false, false, route)
          travelled = true
          return result
        })
        if (travelled) {
          await run(() => (moving ? api.exploreGroup(gameId, ids, fog.column, fog.row) : api.exploreSquare(gameId, figureId, fog.column, fog.row)))
        }
      })()
      return
    }
    // The Russians in another player's city: attack as any army does, or sacrifice the figure for a free tech of the owner's
    const enemyCity =
      viewerCivilization === 'Russians' && !moving && viewerColor !== null && battleId === null
        ? enemyCityCentredAt(board, viewerColor, cell)
        : undefined
    let sacrifice = false
    let attacks = false
    if (enemyCity !== undefined) {
      const owner = pieceColorOf(enemyCity)
      const techs = owner === undefined ? [] : (stealableByColour?.[owner] ?? [])
      const isArmy = mover.assetId.endsWith('army')
      if (techs.length === 0 && !isArmy) {
        // A scout enters the city only to be sacrificed: with nothing to steal, it does not move
        void run(() => Promise.reject(new Error('Nothing to steal there now: a scout enters an enemy city only to be sacrificed, in the Movement phase, once per turn, for a tech you have not revealed.')))
        return
      }
      if (techs.length > 0) {
        const answer = await askMove({
          title: 'Enter an enemy city',
          text:
            `${who} enters an enemy city on ${cell.label}. Steal a tech: the figure is sacrificed there for a free tech of the city owner (${techs.join(', ')}), learned now in Movement; once per turn, and it does not attack. ` +
            (isArmy ? 'Attack: the army fights if armies defend the city. ' : '') +
            'Cancel: nothing moves.',
          okLabel: 'Steal a tech',
          ...(isArmy ? { otherLabel: 'Attack' } : {}),
        })
        if (answer === 'cancel') return
        sacrifice = answer === 'ok'
        attacks = answer === 'other'
      }
    }
    if (cell.contact === true && !sacrifice && !attacks) {
      if (viewerColor !== null && enemyCityCentredAt(board, viewerColor, cell) !== undefined) {
        // Any civ is asked before a city is attacked: the move ends there and a battle starts against the owner
        const answer = await askMove({
          title: 'Attack the city',
          text: `${cell.label} is another player's city. Attack it with ${who}? The move ends there and a battle starts against the city's owner; when it ends the loser's figures there are removed. If you win, the city is destroyed (a capital that falls is a military victory instead) and you take the loot (2 loot). If you lose, your figures there are removed and the defender takes 1 loot. Cancel: nothing moves.`,
          okLabel: 'Attack the city',
        })
        if (answer !== 'ok') return
      } else if (
        !window.confirm(
          `Another player's figures stand on ${cell.label}. Moving there ends the move${mover.assetId.endsWith('army') ? ' and starts a battle against their armies there, unless a battle is already on. The loser\'s figures there are removed when it ends, and the winner takes 1 loot (the Mongols 1 more when they attack)' : ''}. Continue?`,
        )
      ) {
        return
      }
    } else if (
      !sacrifice &&
      cell.contact !== true &&
      mover.assetId.endsWith('army') &&
      viewerColor !== null &&
      occupancyOf(board, { playerId: youId ?? '', color: viewerColor, civilization: viewerCivilization === null ? null : { name: viewerCivilization } }).foreign.has(`${cell.column},${cell.row}`) &&
      !window.confirm(
        `Another player's scouts stand alone on ${cell.label}. Moving there ends the move: the scouts are killed at once, with no battle, and you get 1 loot from their owner to take (the Mongols 1 more) if they have anything to take. Continue?`,
      )
    ) {
      return
    }
    // Fame and Fortune p. 7: arriving on a centre of an own city, the figure may be disbanded there
    const offer = cell.contact === true ? undefined : disbandOfferAt(board, viewerColor, mover, cell)
    // Nobody stands on the centre of a city: a figure that arrives on its own city's centre is disbanded there, or does not go
    let disband = false
    if (offer !== undefined) {
      const answer = await askMove({
        title: 'Disband in the city',
        text:
          offer.existing === undefined
            ? `${moving ? 'The group' : who} cannot stand in ${offer.cityLabel}: it is disbanded there for a ${offer.marker} marker${moving ? ' (a city holds one marker, so the others add none)' : ''}. ` +
              (offer.marker === 'caravan'
                ? 'The caravan adds 2 production to the next Build there. '
                : 'The fortification adds 2 to the combat bonus when the city is defended. ') +
              'Cancel: nothing moves.'
            : `${offer.cityLabel} already has a ${offer.existing.assetId === CARAVAN_ASSET_ID ? 'caravan' : 'fortification'}, so disbanding ${moving ? 'the group' : who} there gains nothing. ` +
              'A figure cannot stand in the city. Cancel: nothing moves.',
        okLabel: 'Disband',
      })
      if (answer !== 'ok') return
      disband = true
    }
    // A hut or village on the square: the figure's move ends there, and the token can be drawn at once
    const token =
      cell.contact === true || disband || sacrifice
        ? undefined
        : mapTokensOf(board).find((candidate) => candidate.cell.column === cell.column && candidate.cell.row === cell.row)
    const relic =
      cell.contact === true || disband || !mover.assetId.endsWith('army')
        ? undefined
        : board.pieces.find(
            (piece) =>
              piece.category === 'relic' &&
              Math.floor((piece.x + piece.width / 2) / board.squareSize) === cell.column &&
              Math.floor((piece.y + piece.height / 2 - mapStart) / board.squareSize) === cell.row,
          )
    // An army on a village (not Zulu: they draw it on the move) fights the barbarians for it instead of drawing it
    let fightsForVillage = false
    if (token !== undefined && token.sheet === 'VILLAGES' && mover.assetId.endsWith('army') && viewerCivilization !== 'Zulu') {
      const answer = await askMove({
        title: 'Village',
        text:
          `${who} ends its move on a village on ${cell.label}, so the barbarians must be fought for it: the battle starts at once, and if you win ` +
          'you are offered the village with the army still on the square. Cancel: nothing moves.',
        okLabel: 'Fight the barbarians',
      })
      if (answer !== 'ok') return
      fightsForVillage = true
    }
    const collectToken =
      !fightsForVillage &&
      ((token !== undefined &&
        !(token.sheet === 'VILLAGES' && mover.assetId.endsWith('army') && viewerCivilization !== 'Zulu') &&
        window.confirm(
          `${who} ends its move on a ${token.sheet === 'VILLAGES' ? 'village' : 'hut'} on ${cell.label}. ` +
            `Draw the ${token.sheet === 'VILLAGES' ? 'village' : 'hut'} now? OK takes the token into your area and the card into your hand; ` +
            'Cancel just moves there and leaves the token.',
        )) ||
        // An army ending its move on a relic removes the marker and gains its one-time ability (Fame and Fortune p. 9)
        (relic !== undefined &&
          window.confirm(
            `${who} ends its move on the ${relic.label} relic on ${cell.label}. ` +
              'OK removes the marker and ends the move; the Ark and the School of Confucius take effect at once, and the other abilities are buttons under Possible actions. Cancel just moves there and leaves the marker.',
          )))
    setMoveModeId(null)
    setRouteDraft(null)
    const travel = (fight: boolean, collect: boolean) =>
      moving
        ? api.travelGroup(gameId, ids, cell.column, cell.row, routePlan.route, { disband, collectToken: collect, fightVillage: fight })
        : sacrifice
          ? api.travelFigure(gameId, mover.id, cell.column, cell.row, false, false, false, routePlan.route, true)
          : api.travelFigure(gameId, mover.id, cell.column, cell.row, disband, collect, fight, routePlan.route)
    if (fightsForVillage) {
      // The battle exists once the move is done: bring the Battle panel (the arena) into view. The engine
      // ignores the fight on a contested square, so only a started battle scrolls.
      void run(async () => {
        const result = await travel(true, false)
        if (result.battle != null && result.battle.id !== battleId) revealPanel('battle')
        return result
      })
      return
    }
    // An army that meets another player's figures is in a battle at once: bring the Battle panel (the arena) into view
    void run(async () => {
      const result = await travel(false, collectToken)
      if (cell.contact === true && result.battle != null && result.battle.id !== battleId) revealPanel('battle')
      return result
    })
  }
  // Squares smaller than a comfortable touch target make taps ambiguous: offer to zoom in rather than overlap targets.
  const cellPixels = board.squareSize * zoom
  const tooSmallToTap = draft !== null && cellPixels < TOUCH_TARGET_PX
  const zoomForTouch = (): void => {
    const step = ZOOM_STEPS.find((candidate) => board.squareSize * candidate >= TOUCH_TARGET_PX) ?? 1
    setDisplaySettings({ ...displaySettings, mapZoom: step })
  }
  // A figure the viewer's Build placed this City Management: the squares it can be put on instead, without Undo
  const reposition =
    selected !== null && !readOnly && !picking ? repositionFigures.find((entry) => entry.pieceId === selected.id) : undefined
  const repositionSquares = reposition?.squares ?? []
  // The Start of Turn card's "Show on the board" selects the figure it names
  useEffect(() => {
    const select = (event: Event): void => {
      if (readOnly || !(event instanceof CustomEvent) || typeof event.detail !== 'string') return
      setSelectedId(event.detail)
    }
    window.addEventListener(SELECT_PIECE_EVENT, select)
    return () => window.removeEventListener(SELECT_PIECE_EVENT, select)
  }, [readOnly])
  // A figure that has to be put next to a new city is selected for the viewer, once, so the blue squares are already there
  const autoSelected = useRef('')
  useEffect(() => {
    const waiting = repositionFigures.find((entry) => entry.required === true && entry.squares.length > 0)
    if (waiting === undefined) {
      autoSelected.current = ''
      return
    }
    if (autoSelected.current === waiting.pieceId || readOnly) return
    autoSelected.current = waiting.pieceId
    setSelectedId(waiting.pieceId)
  }, [repositionFigures, readOnly])

  /**
   * Empty map slots are unknown territory until a tile is placed there. Only
   * the board's own slots fog: the hole and the outside of a stepped board are
   * not slots, so nothing is drawn there.
   */
  const fogSlots = useMemo(() => {
    const occupied = new Set<string>()
    for (const piece of pieces) {
      if (!isMapTile(piece)) continue
      const origin = nearestSlotOrigin(board, piece.x, piece.y)
      if (origin !== undefined) occupied.add(`${origin[0]},${origin[1]}`)
    }

    return board.slots.filter((slot) => {
      const [x, y] = slotOrigin(board, slot)
      return !occupied.has(`${x},${y}`)
    })
  }, [board, pieces])

  /** Mouse coordinates into board coordinates, with the zoom taken out. */
  const toBoard = useCallback(
    (clientX: number, clientY: number): readonly [number, number] => {
      const rect = surfaceRef.current?.getBoundingClientRect()
      if (rect === undefined) return [0, 0]
      return [(clientX - rect.left) / zoom, (clientY - rect.top) / zoom]
    },
    [zoom],
  )

  // --- palette to board -----------------------------------------------------

  // A piece the player puts out themselves is not offered for placement again (`greatPersonPlacement.ts`)
  function placeFromPalette(assetId: string, x: number, y: number): void {
    void run(async () => {
      const placed = await api.placePiece(gameId, assetId, x, y)
      // Only once the server has taken it, and before the new view is shown
      const ids = placed?.board?.pieces.filter((piece) => piece.assetId === assetId).map((piece) => piece.id) ?? []
      window.dispatchEvent(new CustomEvent(HAND_PLACED_EVENT, { detail: ids }))
      return placed
    })
  }

  function onDrop(event: React.DragEvent): void {
    event.preventDefault()
    // A Build waiting for its square owns the board: nothing is dropped onto it.
    if (busy || readOnly || picking) return

    const assetId = event.dataTransfer.getData('text/civ-asset')
    if (assetId === '') return

    const asset = assets.find((candidate) => candidate.id === assetId)
    if (asset === undefined) return

    const [x, y] = toBoard(event.clientX, event.clientY)
    // Drop the piece centred under the mouse, so (x, y) is its centre
    if (!terrainAllows(asset.id, x, y)) return
    placeFromPalette(assetId, x - asset.width / 2, y - asset.height / 2)
  }

  function onSurfacePointerDown(event: React.PointerEvent<HTMLDivElement>): void {
    if (surfaceGestureRef.current !== null && surfaceGestureRef.current.pointerId !== event.pointerId) {
      surfaceGestureRef.current = null
    }
    if (event.isPrimary && event.button === 0) {
      surfaceGestureRef.current = {
        pointerId: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
        moved: false,
      }
    }
  }

  function onSurfacePointerMove(event: React.PointerEvent<HTMLDivElement>): void {
    const gesture = surfaceGestureRef.current
    if (gesture === null || gesture.pointerId !== event.pointerId) return
    if (Math.hypot(event.clientX - gesture.clientX, event.clientY - gesture.clientY) > 8) {
      gesture.moved = true
    }
  }

  function onSurfacePointerCancel(event: React.PointerEvent<HTMLDivElement>): void {
    if (surfaceGestureRef.current?.pointerId === event.pointerId) surfaceGestureRef.current = null
  }

  function onSurfacePointerUp(event: React.PointerEvent<HTMLDivElement>): void {
    const gesture = surfaceGestureRef.current
    surfaceGestureRef.current = null
    if (
      gesture === null || gesture.pointerId !== event.pointerId || gesture.moved ||
      !event.isPrimary || event.button !== 0 || busy || readOnly
    ) return
    // Picking a square is the only thing a tap on the board means now, and the
    // candidate squares are buttons of their own.
    if (picking) return
    // A movement square is its own button; its click sends the figure there.
    if (event.target instanceof Element && event.target.closest('.board-move-cell') !== null) return

    const [x, y] = toBoard(event.clientX, event.clientY)
    if (pendingAsset !== null) {
      // Cancelling the question leaves the asset armed, so another square can be tapped.
      if (!terrainAllows(pendingAsset.id, x, y)) return
      setPendingAssetId(null)
      placeFromPalette(pendingAsset.id, x - pendingAsset.width / 2, y - pendingAsset.height / 2)
      return
    }

    const moving = pieces.find((piece) => piece.id === moveModeId)
    if (moving !== undefined) {
      if (!terrainAllows(moving.assetId, x, y, moving)) return
      setMoveModeId(null)
      void run(() => api.movePiece(gameId, moving.id, x - moving.width / 2, y - moving.height / 2))
      return
    }

    if (selected === null) return
    // A route being drawn is not thrown away by a tap on a map square that is no target: Cancel and Escape drop it
    const onMap = isMapCell(board, Math.floor(x / board.squareSize), Math.floor((y - mapStart) / board.squareSize))
    if (keepsRoute && onMap) return
    if (!isMapTile(selected)) {
      // Not armed (it was just dragged): a tap elsewhere only clears it.
      setSelectedId(null)
      return
    }

    // A selected map tile moves only into an empty map slot. A tap on another
    // tile, or anywhere else, just clears the selection.
    const size = TILE_SQUARES * board.squareSize
    const tappedPiece = event.target instanceof Element && event.target.closest('[data-piece-id]') !== null
    const slot = tappedPiece
      ? undefined
      : fogSlots.map((candidate) => slotOrigin(board, candidate)).find(([sx, sy]) => x >= sx && x < sx + size && y >= sy && y < sy + size)
    if (slot === undefined) {
      setSelectedId(null)
      return
    }
    void run(() => api.movePiece(gameId, selected.id, slot[0], slot[1]))
  }

  // --- moving a piece on the board -----------------------------------------

  /**
   * A figure standing on the map, anyone's. It travels with Movement (the highlighted squares and the route preview).
   * Arranging it inside its own square stays free, and outside the Movement phase the viewer can drag their own figure
   * to another square by hand. A tap or the arrow keys never change its square.
   */
  function isMapFigure(piece: BoardPiece): boolean {
    return piece.category === 'figure' && mapCellOf(board, piece) !== null
  }

  /**
   * With a piece selected, a tap on a map tile is a board tap, not a new
   * selection: an armed figure is sent there, and a selected tile is cleared.
   * A tap on any other piece selects that piece instead.
   */
  function tileTapsSurface(piece: BoardPiece): boolean {
    return selectedId !== null && piece.id !== selectedId && isMapTile(piece)
  }

  /**
   * Whether the board surface, not this piece, handles a press on it. A piece
   * armed with the Move button treats every tap as its destination. A mouse
   * press on a map tile still starts a tile drag; if it ends as a plain click
   * it is treated as a board tap (`onPiecePointerUp`).
   */
  function surfaceOwnsTap(piece: BoardPiece, pointerType: string): boolean {
    if (explicitMoveId !== null && piece.id !== explicitMoveId) return true
    // While a route is worth keeping, a tap beside the targets must not select what lies there and drop it: a tile, a hut,
    // a city or a marker. A figure is still picked, that being how another one is moved
    if (keepsRoute && (tileTapsSurface(piece) || (piece.category !== 'figure' && mapCellOf(board, piece) !== null))) return true
    return pointerType !== 'mouse' && tileTapsSurface(piece)
  }

  /**
   * Puts a figure the viewer's Build placed this City Management on another square of its city, with no Undo. Tapping a blue
   * square and dropping the figure on it both come here, so both ask the same questions first: it is not the viewer's turn, or
   * the square carries a warning (an enemy figure stands there, which is not automated).
   */
  function putBuiltFigureOn(figure: BoardPiece, cell: { readonly column: number; readonly row: number; readonly label: string; readonly note?: string }): void {
    if (outOfTurnQuestion !== null && !window.confirm(outOfTurnQuestion)) return
    if (cell.note !== undefined && !window.confirm(`${cell.note} Put ${figure.label} on ${cell.label} anyway?`)) return
    setMoveModeId(null)
    void run(() => api.repositionBuiltFigure(gameId, figure.id, cell.column, cell.row))
  }

  function onPiecePointerDown(event: React.PointerEvent, piece: BoardPiece): void {
    // While a palette asset is armed, the board surface owns the tap—even if
    // the user taps an existing piece such as a starting tile.
    if (pendingAsset !== null || picking || surfaceOwnsTap(piece, event.pointerType)) return
    if (busy || readOnly) return
    // A figure being played back is drawn away from its real square: it cannot be grabbed until it arrives
    if (replaySteps.has(piece.id)) return
    if (!event.isPrimary) {
      // A second finger may land on a piece, whose pointerdown does not bubble
      // to the surface. Cancel any pending surface tap before returning.
      surfaceGestureRef.current = null
      return
    }
    if (event.button !== 0) return
    // A figure of the selected stack: the press is a step round the stack, not a new selection
    const stackTap = stackTapFor(piece)
    setSelectedId(piece.id)
    // A map figure (anyone's) is never armed by a tap: it travels through Movement, or is dragged (see the drop).
    const movementPiece = isMapFigure(piece)
    if (event.pointerType !== 'mouse' && selectedId !== piece.id && stackTap === undefined) {
      // The first touch marks the piece and, for anything but a map tile, arms
      // destination mode in the same tap, so the next tap on the board moves it
      // there (the same flow as a palette asset). A map tile is never armed by
      // a tap: it moves only into an empty map slot, so a tap elsewhere can
      // safely mean "deselect". Returning here, before the pointer is captured,
      // keeps an untouched piece pannable; the next touch-drag on the marked
      // piece still becomes a drag.
      setMoveModeId(isMapTile(piece) || movementPiece ? null : piece.id)
      surfaceGestureRef.current = null
      return
    }
    if (movementPiece) {
      setMoveModeId(null)
      setExplicitMoveId(null)
    }
    const previous = event.pointerType === 'mouse' && tileTapsSurface(piece) && selectedId !== null
      ? { id: selectedId, armed: moveModeId === selectedId }
      : undefined
    if (event.pointerType === 'mouse') setMoveModeId(null)
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)

    const [x, y] = toBoard(event.clientX, event.clientY)
    dragRef.current = {
      id: piece.id,
      offsetX: x - piece.x,
      offsetY: y - piece.y,
      x: piece.x,
      y: piece.y,
      startClientX: event.clientX,
      startClientY: event.clientY,
      moved: false,
      ...(stackTap !== undefined ? { stackTap } : {}),
      ...(previous !== undefined ? { previous } : {}),
    }
    setDragPosition({ x: piece.x, y: piece.y })
  }

  function onPiecePointerMove(event: React.PointerEvent): void {
    const drag = dragRef.current
    if (drag === null) return

    if (!drag.moved && Math.hypot(event.clientX - drag.startClientX, event.clientY - drag.startClientY) <= 6) {
      return
    }
    drag.moved = true
    const [x, y] = toBoard(event.clientX, event.clientY)
    drag.x = x - drag.offsetX
    drag.y = y - drag.offsetY
    setDragPosition({ x: drag.x, y: drag.y })
  }

  function onPiecePointerUp(event: React.PointerEvent): void {
    const drag = dragRef.current
    dragRef.current = null
    setDragPosition(null)
    if (drag === null) return

    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId)
    }

    const piece = pieces.find((candidate) => candidate.id === drag.id)
    // A plain click without movement should only select, not send a request
    if (!drag.moved || (piece !== undefined && piece.x === Math.round(drag.x) && piece.y === Math.round(drag.y))) {
      if (drag.previous !== undefined) {
        // A click on a map tile while another piece was selected is a board
        // tap for that piece: an armed one moves there, anything else is cleared.
        const previous = pieces.find((candidate) => candidate.id === drag.previous?.id)
        if (previous !== undefined && !isMapTile(previous) && drag.previous.armed) {
          const [x, y] = toBoard(event.clientX, event.clientY)
          if (!terrainAllows(previous.assetId, x, y, previous)) {
            // Cancelled: the press on the tile changed the selection, so give it back, still armed.
            setSelectedId(previous.id)
            setMoveModeId(previous.id)
            return
          }
          setSelectedId(previous.id)
          setMoveModeId(null)
          void run(() => api.movePiece(gameId, previous.id, x - previous.width / 2, y - previous.height / 2))
        } else {
          setSelectedId(null)
          setMoveModeId(null)
        }
        return
      }
      // A tap on a figure of the selected stack: the group, then each figure alone, then the group again
      if (drag.stackTap !== undefined && piece !== undefined) stepStack(drag.stackTap)
      setMoveModeId(piece !== undefined && (isMapTile(piece) || isMapFigure(piece)) ? null : drag.id)
      return
    }
    // The drag itself already moved the piece; disarm so an unrelated later
    // tap on the board does not move it a second time.
    setMoveModeId(null)
    if (piece !== undefined && isMapFigure(piece)) {
      // A figure the viewer's Build placed this City Management, dropped on one of the squares it may be put on instead:
      // the same call as tapping the blue square, with no movement spent and no Undo.
      const placedHere = repositionFigures.find((entry) => entry.pieceId === piece.id)
      const droppedOn = placedHere === undefined ? null : mapCellOf(board, { ...piece, x: drag.x, y: drag.y })
      const target = droppedOn === null ? undefined : placedHere?.squares.find((cell) => cell.column === droppedOn.column && cell.row === droppedOn.row)
      if (target !== undefined) {
        putBuiltFigureOn(piece, target)
        return
      }
      // Arranged inside its own square, with no movement spent.
      const spot = arrangeWithinSquare(board, piece, drag.x, drag.y)
      if (spot !== undefined) {
        void run(() => api.movePiece(gameId, piece.id, spot[0], spot[1], false))
        return
      }
      // Outside the Movement phase the viewer's own figure can be put on another square by hand, with no movement spent
      // (human 2026-12-23). In the Movement phase, for anyone else's figure, and for one that still has to be put next to a
      // new city, the drop springs back.
      if (placedHere?.required === true && placedHere.squares.length > 0) return
      const centreX = drag.x + piece.width / 2
      const centreY = drag.y + piece.height / 2
      if (movementOverlay || movementOptionsFor(piece) === null) return
      if (mapCellOf(board, { ...piece, x: drag.x, y: drag.y }) === null || !terrainAllows(piece.assetId, centreX, centreY, piece)) return
      if (outOfTurnQuestion !== null && !window.confirm(outOfTurnQuestion)) return
      void run(() => api.movePiece(gameId, piece.id, drag.x, drag.y, false))
      return
    }
    // Cancelled, the piece springs back: the board is unchanged and the drag is already cleared.
    if (piece !== undefined && !terrainAllows(piece.assetId, drag.x + piece.width / 2, drag.y + piece.height / 2, piece)) return
    void run(() => api.movePiece(gameId, drag.id, drag.x, drag.y))
  }

  function onPiecePointerCancel(event: React.PointerEvent): void {
    if (dragRef.current === null) return
    dragRef.current = null
    setDragPosition(null)
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId)
    }
  }

  return (
    <section
      ref={panelRef}
      id={BOARD_PANEL_ID}
      className={`panel board-panel${focus ? ' board-focus' : ''}${picking ? ' build-picking' : ''}${draft !== null ? ' route-previewing' : ''}`}
      tabIndex={-1}
      aria-labelledby={`${BOARD_PANEL_ID}-heading`}
    >
      {!readOnly && board.tileOffer && (
        <TileChoiceDialog key={board.tileOffer.offerId} offer={board.tileOffer} busy={busy}
          onChoose={(offerId, choice) => void run(() => api.chooseTile(gameId, offerId, choice))} />
      )}
      <div className="row">
        <h2 id={`${BOARD_PANEL_ID}-heading`} style={{ margin: 0 }}>Civilization Boardgame</h2>
        <span style={{ flex: 1 }} />
        <span className="muted ds-readout" data-testid="zoom-readout">
          Zoom {formatZoom(zoom)}
          {displaySettings.mapZoom === 'auto' ? ' (auto)' : ''}
        </span>
        <button
          type="button"
          className="small board-focus-toggle"
          disabled={picking && !focus}
          title={
            focus
              ? 'Leave focus mode (Esc)'
              : picking
                ? 'Not while you pick a square'
                : 'Fill the window with the board and the status panel'
          }
          onClick={() => changeFocus(!focus)}
        >
          {focus ? 'Leave focus' : 'Focus'}
        </button>
        <DisplaySettings
          settings={displaySettings}
          autoZoom={autoZoom}
          focus={focus}
          focusBlocked={picking && !focus}
          onFocusChange={changeFocus}
          onChange={setDisplaySettings}
          onReset={resetDisplaySettings}
        />
        <button
          className="small"
          disabled={busy || readOnly || boardUndoTarget(board.history)?.playerId !== youId || boardUndoTarget(board.history)?.phaseEnded === true || boardUndoTarget(board.history)?.battleEnd === true || boardUndoBlocked(board)}
          title="Take back your last change to the board, as long as it was made in the phase you are in"
          onClick={() =>
            void run(async () => {
              try {
                return await api.undoBoard(gameId)
              } catch (caught) {
                // An Undo that draws or gives back something from the system is written in the log: ask first (#406)
                if (caught instanceof ApiError && caught.code === 'BOARD_UNDO_LOGGED') {
                  return window.confirm(`${caught.message}. Undo anyway?`) ? api.undoBoard(gameId, true) : ACTION_CANCELLED
                }
                throw caught
              }
            })
          }
        >
          {t('General.Button.Undo')}
        </button>
        <button
          className="small"
          disabled={busy || readOnly || board.redo.length === 0}
          title="Bring back the last undone change"
          onClick={() => void run(() => api.redoBoard(gameId))}
        >
          Redo
        </button>
      </div>

      {loadError !== null && <div className="error">{loadError}</div>}

      <div className="board-layout">
        <div
          className="board-main"
          style={layoutStyle}
          data-pss-labels={displaySettings.showLabels ? 'on' : 'off'}
          data-pss-columns={displaySettings.sidebarColumns === 'auto' ? 'auto' : 'fixed'}
        >
          <div className="board-scroll" ref={scrollRef}>
            <div
              ref={frameRef}
              className={`board-frame${readOnly && showReadOnlyOutline ? ' replaying' : ''}`}
              style={{ width: width * zoom + 28, height: height * zoom + 28 }}
            >
              <ColumnLabels board={board} zoom={zoom} edge="top" offset={mapStart * zoom} />
              <ColumnLabels board={board} zoom={zoom} edge="bottom" offset={mapBottom * zoom} />
              <RowLabels board={board} zoom={zoom} edge="left" offset={mapStart * zoom} />
              <RowLabels board={board} zoom={zoom} edge="right" offset={mapStart * zoom} />

              <div
                ref={surfaceRef}
                className={`board-surface${picking ? ' picking' : ''}`}
                style={{ width: width * zoom, height: height * zoom }}
                onDragOver={(event) => event.preventDefault()}
                onDrop={onDrop}
                onPointerDown={onSurfacePointerDown}
                onPointerMove={onSurfacePointerMove}
                onPointerUp={onSurfacePointerUp}
                onPointerCancel={onSurfacePointerCancel}
              >
                {/* The culture track runs across the top, above the map */}
                <div
                  className="board-track"
                  style={{
                    width: width * zoom,
                    height: trackHeight * zoom,
                    backgroundImage: `url(/board/${CULTURE_TRACK.path})`,
                  }}
                  title="Culture track"
                >
                  {Array.from({ length: CULTURE_TRACK_CELLS }, (_, index) => {
                    const step = index + 1
                    return (
                      <span
                        key={step}
                        className="board-track-cell"
                        style={{
                          left: cultureCellCenter(board, step).x * zoom,
                          height: trackHeight * zoom,
                        }}
                        title={`Culture ${step}`}
                      />
                    )
                  })}
                </div>

                {/* The grid covers the map only, not the track or the areas.
                    A rectangle keeps one mat with an outline; a stepped board
                    gets one mat per slot, because there is no rectangle to
                    outline any more. */}
                {board.slotStep === TILE_SQUARES ? (
                  <div
                    className="board-map"
                    style={{
                      width: width * zoom,
                      top: mapStart * zoom,
                      height: mapHeight(board) * zoom,
                      backgroundSize: `${board.squareSize * zoom}px ${board.squareSize * zoom}px`,
                    }}
                  />
                ) : (
                  board.slots.map((slot) => {
                    const [x, y] = slotOrigin(board, slot)
                    const size = TILE_SQUARES * board.squareSize * zoom
                    return (
                      <div
                        key={`mat-${slot.x}-${slot.y}`}
                        className="board-map-slot"
                        style={{
                          left: x * zoom,
                          top: y * zoom,
                          width: size,
                          height: size,
                          backgroundSize: `${board.squareSize * zoom}px ${board.squareSize * zoom}px`,
                        }}
                      />
                    )
                  })
                )}

                {fogSlots.map((slot) => {
                  const [x, y] = slotOrigin(board, slot)
                  const size = TILE_SQUARES * board.squareSize * zoom
                  return (
                    <img
                      key={`fog-${slot.x}-${slot.y}`}
                      className="board-fog-tile"
                      src="/board/tiles/tileback.png"
                      alt=""
                      aria-hidden="true"
                      draggable={false}
                      style={{ left: x * zoom, top: y * zoom, width: size, height: size }}
                    />
                  )
                })}

                {areas.map((area) => {
                  const isWonders = area.playerId === WONDERS_AREA_ID
                  return (
                    <div
                      key={area.playerId}
                      className={`board-area${isWonders ? ' board-area-wonders' : ''}`}
                      style={{
                        left: area.x * zoom,
                        top: area.y * zoom,
                        width: area.width * zoom,
                        height: area.height * zoom,
                        borderColor: isWonders
                          ? 'var(--wonder-accent)'
                          : (area.color?.toLowerCase() ?? 'var(--line)'),
                        // The whole box takes the player's colour (issue #347), not just its border and name.
                        ...(isWonders
                          ? { background: 'var(--wonder-accent)' }
                          : area.color
                            ? { background: area.color.toLowerCase() }
                            : {}),
                      }}
                    >
                      <span
                        className="board-area-name"
                        style={{
                          height: AREA_LABEL_HEIGHT * zoom,
                          background: isWonders
                            ? 'var(--wonder-accent)'
                            : (area.color?.toLowerCase() ?? 'var(--panel-2)'),
                          fontSize: Math.max(8, 13 * zoom),
                        }}
                      >
                        {area.username}
                      </span>
                    </div>
                  )
                })}

                {pieces.map((piece) => {
                  const dragging = dragRef.current?.id === piece.id && dragPosition !== null
                  // A recorded route is played back square by square; the board itself already has the end position.
                  const stepping = dragging ? undefined : replaySteps.get(piece.id)
                  const x = dragging ? (dragPosition as { x: number }).x : (stepping ?? piece).x
                  const y = dragging ? (dragPosition as { y: number }).y : (stepping ?? piece).y

                  const blockaded = blockadedPieceIds.includes(piece.id)
                  const disabledWonder = piece.disabled === true
                  const crossed = blockaded || disabledWonder

                  return (
                    <Fragment key={piece.id}>
                      <img
                        data-piece-id={piece.id}
                        className={`board-piece${piece.category === 'relic' ? ' board-piece-relic' : ''}${crossed ? ' board-piece-blockaded' : ''}${piece.id === selectedId ? ' selected' : ''}${grouped && piece.id !== selectedId && groupMembers.some((member) => member.id === piece.id) ? ' board-piece-grouped' : ''}${stepping?.glide === true ? ' board-piece-stepping' : ''}${computerPieceIds?.has(piece.id) === true ? ' board-piece-computer' : ''}`}
                        src={assetUrl(piece.path)}
                        alt={blockaded ? `${piece.label}, blockaded` : disabledWonder ? `${piece.label}, disabled` : piece.label}
                        title={`${piece.label} · ${locationOf(board, areas, piece)}${blockaded ? ' · Blockaded by an enemy figure' : disabledWonder ? ' · Disabled' : ''}`}
                        draggable={false}
                        style={{
                          left: x * zoom,
                          top: y * zoom,
                          width: piece.width * zoom,
                          height: piece.height * zoom,
                          ...(piece.rotation !== 0
                            ? { transform: `rotate(${piece.rotation}deg)` }
                            : {}),
                          ...(readOnly ? { cursor: 'default' } : {}),
                        }}
                        onPointerDown={(event) => {
                          if (pendingAsset === null && !picking && !surfaceOwnsTap(piece, event.pointerType)) {
                            event.stopPropagation()
                          }
                          onPiecePointerDown(event, piece)
                        }}
                        onPointerMove={onPiecePointerMove}
                        onPointerUp={onPiecePointerUp}
                        onPointerCancel={onPiecePointerCancel}
                        onLostPointerCapture={onPiecePointerCancel}
                      />
                      {crossed && (
                        // The strike-through is a picture of the same fact the alt text and title state.
                        <span
                          aria-hidden="true"
                          className="board-piece-strike"
                          style={{
                            left: x * zoom,
                            top: y * zoom,
                            width: piece.width * zoom,
                            height: piece.height * zoom,
                          }}
                        />
                      )}
                    </Fragment>
                  )
                })}

                {(routePlan?.ok === true || (draft === null && cardRoute !== undefined)) && (
                  <RouteSteps
                    route={routePlan?.ok === true ? routePlan.route : (cardRoute?.route ?? [])}
                    via={routePlan?.ok === true ? (draft?.via ?? []) : (cardRoute?.via ?? [])}
                    squareSize={board.squareSize * zoom}
                    top={mapStart * zoom}
                  />
                )}

                {draft?.addingWaypoint === true &&
                  waypointSquares.map((cell) => (
                      <button
                        key={`waypoint-${cell.column}-${cell.row}`}
                        type="button"
                        className="board-move-cell board-waypoint-cell"
                        aria-label={`Route through ${columnLabel(cell.column)}${cell.row + 1}`}
                        title={`Route through ${columnLabel(cell.column)}${cell.row + 1}`}
                        disabled={busy || readOnly}
                        style={{
                          left: cell.column * board.squareSize * zoom,
                          top: (mapStart + cell.row * board.squareSize) * zoom,
                          width: board.squareSize * zoom,
                          height: board.squareSize * zoom,
                        }}
                        onClick={(event) => {
                          event.stopPropagation()
                          setRouteDraft({ ...draft, via: [...draft.via, cell], addingWaypoint: false })
                        }}
                        onPointerDown={(event) => event.stopPropagation()}
                      >
                        <span aria-hidden="true">{columnLabel(cell.column)}{cell.row + 1}</span>
                      </button>
                    ))}
                {shownMoveSquares.map((cell) => {
                      // While a walk-and-explore is previewed, its walk-to square is not the chosen move: tapping it asks for the plain move
                      const chosen = draft?.to.column === cell.column && draft.to.row === cell.row && draft.exploreAfter === undefined
                      const continuing = !chosen && continuingKeys.has(`${cell.column},${cell.row}`)
                      return (
                        <button
                          key={`move-${cell.column}-${cell.row}`}
                          type="button"
                          className={`board-move-cell${cell.contact === true ? ' board-contact-cell' : ''}${chosen ? ' chosen' : ''}`}
                          data-move-column={cell.column}
                          data-move-row={cell.row}
                          aria-label={
                            !chosen && refuses(cell)
                              ? `${cell.label} cannot be added to the route`
                              : continuing
                              ? `Continue the route with ${moverNameAt(cell)} to ${cell.label}${cell.contact === true ? ', onto another player’s figures' : ''}`
                              : `Route ${moverNameAt(cell)} to ${cell.label}, ${cell.distance} ${
                                  cell.distance === 1 ? 'square' : 'squares'
                                }${cell.contact === true ? ', onto another player’s figures' : ''}`
                          }
                          aria-pressed={chosen}
                          title={`${cell.label} · ${
                            !chosen && refuses(cell)
                              ? 'cannot be added to the route'
                              : continuing ? 'continues the route' : `${cell.distance} ${cell.distance === 1 ? 'square' : 'squares'}`
                          }${cell.contact === true ? ` · ${contactNote(cell)}` : ''}`}
                          disabled={busy || readOnly}
                          style={{
                            left: cell.column * board.squareSize * zoom,
                            top: (mapStart + cell.row * board.squareSize) * zoom,
                            width: board.squareSize * zoom,
                            height: board.squareSize * zoom,
                          }}
                          onClick={(event) => {
                            event.stopPropagation()
                            if (selected === null) return
                            // A first tap previews the route; tapping the chosen square again sends it
                            if (chosen && routePlan?.ok === true) {
                              void confirmRoute()
                              return
                            }
                            const next = extendedDraft(selected.id, cell)
                            if (next !== null) setRouteDraft(next)
                            else if (routeDraft !== null) setRefused({ draft: routeDraft, cell })
                          }}
                          onPointerDown={(event) => event.stopPropagation()}
                        >
                          <span aria-hidden="true">{cell.label}</span>
                        </button>
                      )
                    })}

                {repositionSquares.map((cell) => (
                  <button
                    key={`reposition-${cell.column}-${cell.row}`}
                    type="button"
                    className="board-move-cell board-reposition-cell"
                    data-reposition-column={cell.column}
                    data-reposition-row={cell.row}
                    aria-label={`Put ${selected?.label ?? 'figure'} on ${cell.label} instead`}
                    title={`${cell.label} · put it here instead, no undo and no movement used${cell.note === undefined ? '' : ` · ${cell.note}`}`}
                    disabled={busy || readOnly}
                    style={{
                      left: cell.column * board.squareSize * zoom,
                      top: (mapStart + cell.row * board.squareSize) * zoom,
                      width: board.squareSize * zoom,
                      height: board.squareSize * zoom,
                    }}
                    onClick={(event) => {
                      event.stopPropagation()
                      if (selected === null) return
                      putBuiltFigureOn(selected, cell)
                    }}
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    <span aria-hidden="true">{cell.label}</span>
                  </button>
                ))}

                {(selectedPlaying || !mayExplore ? [] : (selectedMovement?.explore ?? [])).map((cell) => (
                  <button
                    key={`explore-${cell.column}-${cell.row}`}
                    type="button"
                    className="board-move-cell board-explore-cell"
                    data-explore-column={cell.column}
                    data-explore-row={cell.row}
                    aria-label={`Explore ${cell.label} with ${moverName} for 1 movement`}
                    title={`Explore ${cell.label} · 1 movement`}
                    disabled={busy || readOnly}
                    style={{
                      left: cell.column * board.squareSize * zoom,
                      top: (mapStart + cell.row * board.squareSize) * zoom,
                      width: board.squareSize * zoom,
                      height: board.squareSize * zoom,
                    }}
                    onClick={(event) => {
                      event.stopPropagation()
                      if (selected === null) return
                      if (outOfTurnQuestion !== null && !window.confirm(outOfTurnQuestion)) return
                      if (
                        !window.confirm(
                          `Spend 1 movement${grouped ? ' of one figure (the army if it can)' : ''} to explore ${cell.label}?${tileChoice === undefined ? ' The next map tile is drawn and placed there.' : ''}`,
                        )
                      ) {
                        return
                      }
                      void run(() =>
                        grouped
                          ? api.exploreGroup(gameId, groupMembers.map((member) => member.id), cell.column, cell.row)
                          : api.exploreSquare(gameId, selected.id, cell.column, cell.row),
                      )
                    }}
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    <span aria-hidden="true">Explore</span>
                  </button>
                ))}

                {draft?.addingWaypoint === true
                  ? null
                  : exploreAhead.map(({ fog, from, distance }) => {
                      const chosen = draft?.exploreAfter?.column === fog.column && draft.exploreAfter.row === fog.row
                      const label = `${columnLabel(fog.column)}${fog.row + 1}`
                      return (
                        <button
                          key={`explore-ahead-${fog.column}-${fog.row}`}
                          type="button"
                          className={`board-move-cell board-explore-cell${chosen ? ' chosen' : ''}`}
                          data-explore-ahead-column={fog.column}
                          data-explore-ahead-row={fog.row}
                          aria-label={`Move ${moverName} next to ${label} and explore it, ${distance + 1} movement`}
                          aria-pressed={chosen}
                          title={`Explore ${label} · ${distance} to walk next to it and 1 to uncover it, ${distance + 1} movement`}
                          disabled={busy || readOnly}
                          style={{
                            left: fog.column * board.squareSize * zoom,
                            top: (mapStart + fog.row * board.squareSize) * zoom,
                            width: board.squareSize * zoom,
                            height: board.squareSize * zoom,
                          }}
                          onClick={(event) => {
                            event.stopPropagation()
                            if (selected === null) return
                            // A first tap previews the walk; tapping the chosen fog again sends it
                            if (chosen && routePlan?.ok === true) {
                              void confirmRoute()
                              return
                            }
                            setRouteDraft({ pieceId: selected.id, via: [], to: from, addingWaypoint: false, exploreAfter: fog })
                          }}
                          onPointerDown={(event) => event.stopPropagation()}
                        >
                          <span aria-hidden="true">Explore</span>
                        </button>
                      )
                    })}

                {pickSquares?.placed !== undefined && (
                  <div
                    // A north or south metropolis is one square wide: its name runs along it
                    className={`board-pick-placed${
                      spanOf(pickSquares.placed.cells.map((cell) => cell.row)) > spanOf(pickSquares.placed.cells.map((cell) => cell.column)) ? ' tall' : ''
                    }`}
                    role="img"
                    aria-label={`${pickSquares.placed.label} on ${pickSquares.placed.cells.map((cell) => `${columnLabel(cell.column)}${cell.row + 1}`).join(' and ')}`}
                    style={{
                      left: Math.min(...pickSquares.placed.cells.map((cell) => cell.column)) * board.squareSize * zoom,
                      top: (mapStart + Math.min(...pickSquares.placed.cells.map((cell) => cell.row)) * board.squareSize) * zoom,
                      width: spanOf(pickSquares.placed.cells.map((cell) => cell.column)) * board.squareSize * zoom,
                      height: spanOf(pickSquares.placed.cells.map((cell) => cell.row)) * board.squareSize * zoom,
                    }}
                  >
                    <span aria-hidden="true">{pickSquares.placed.label}</span>
                  </div>
                )}
                {pickSquares?.cells.map((cell) => {
                  const chosen = pickSquares.selected?.column === cell.column && pickSquares.selected.row === cell.row
                  return (
                    <button
                      key={`pick-${cell.column}-${cell.row}`}
                      type="button"
                      className={`board-pick-cell${chosen ? ' chosen' : ''}${cell.note === undefined ? '' : cell.replaces === undefined ? ' noted' : ' replacing'}`}
                      // A square note is the enemy figure on a square an army is placed on, or what the item replaces; the bar spells it out once the square is picked.
                      aria-label={
                        pickSquares.describeCell?.(cell) ??
                        `Place ${pickSquares.itemLabel} on ${cell.label}${
                          cell.note === undefined
                            ? ''
                            : cell.replaces === undefined
                              ? ', enemy figure there, resolve by hand'
                              : `, replaces ${cell.replaces.label}`
                        }`
                      }
                      aria-pressed={chosen}
                      disabled={busy || readOnly}
                      style={{
                        left: cell.column * board.squareSize * zoom,
                        top: (mapStart + cell.row * board.squareSize) * zoom,
                        width: board.squareSize * zoom,
                        height: board.squareSize * zoom,
                      }}
                      onClick={() => pickSquares.onPick(cell)}
                    >
                      <span aria-hidden="true">{cell.label}</span>
                      {cell.note !== undefined && (
                        <span className="board-pick-flag" aria-hidden="true">
                          {cell.replaces === undefined ? 'Enemy' : 'Replace'}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
              <span className="board-band-label" style={{ top: 1 }}>
                Culture track
              </span>
              <span className="board-band-label" style={{ top: bandTop * zoom + 14 - 13 }}>
                Player areas
              </span>
            </div>
          </div>
          {statusSidebar}
        </div>
        {moveQuestion !== null && (
          <MoveChoiceDialog
            {...moveQuestion}
            onAnswer={(answer) => {
              setMoveQuestion(null)
              moveQuestion.resolve(answer)
            }}
          />
        )}

        {draft !== null && selected !== null && selectedMovement !== null && (
          <div ref={publishRouteBarHeight} className="route-bar" role="group" aria-label={`Route for ${moverName}`}>
            <p className="route-bar-summary" role="status" aria-live="polite">
              {routePlan?.ok === true ? (
                <>
                  <strong>
                    {scoutsStayAt(routePlan.destination)
                      ? armiesOfGroup.length >= 2
                        ? `${armiesOfGroup.length} armies`
                        : (armiesOfGroup[0]?.label ?? selected.label)
                      : grouped
                        ? `${groupMembers.length} figures`
                        : selected.label}{' '}
                    to {routePlan.destination.label}
                  </strong>
                  {': '}
                  {[locationOf(board, areas, selected), ...routePlan.route.map((cell) => `${columnLabel(cell.column)}${cell.row + 1}`)].join(' → ')}
                  {scoutsStayAt(routePlan.destination) && ' (the scouts stay: they cannot enter a hut or village)'}
                  {draft.exploreAfter !== undefined && ` → explore ${columnLabel(draft.exploreAfter.column)}${draft.exploreAfter.row + 1}`}
                  {' · '}
                  {routePlan.route.length + (draft.exploreAfter === undefined ? 0 : 1)} movement,{' '}
                  {(routeMovement ?? selectedMovement).remaining - routePlan.route.length - (draft.exploreAfter === undefined ? 0 : 1)} left
                  {routePlan.destination.contact === true && ` · ${contactNote(routePlan.destination)}`}
                </>
              ) : (
                <>{routePlan?.ok === false ? routePlan.reason : 'No route.'}</>
              )}
              {draft.addingWaypoint && ' Tap a square to route through it.'}
              {draft.addingWaypoint && shownMoveSquares.length > 0 && ' Any other marked square becomes the next stop.'}
              {refused?.draft === draft && refuses(refused.cell) && ` ${noWayOn(refused.cell)}`}
            </p>
            {tooSmallToTap && (
              <p className="route-bar-hint">
                The squares are smaller than {TOUCH_TARGET_PX} px.{' '}
                <button type="button" className="small" onClick={zoomForTouch}>
                  Zoom in
                </button>
              </p>
            )}
            <div className="route-bar-buttons">
              <button
                type="button"
                className="primary"
                disabled={
                  busy ||
                  readOnly ||
                  routePlan?.ok !== true ||
                  (draft.exploreAfter !== undefined && routePlan.route.length + 1 > (selectedMovement.payerRemaining ?? selectedMovement.remaining))
                }
                onClick={() => void confirmRoute()}
              >
                {draft.exploreAfter === undefined ? 'Move' : 'Move and explore'}
              </button>
              <button type="button" disabled={busy} onClick={() => setRouteDraft(null)}>
                {t('General.Button.Cancel')}
              </button>
              {stackMates.length >= 2 && (
                <button type="button" disabled={busy || readOnly} onClick={stepStackFromButton}>
                  {stackButtonLabel}
                </button>
              )}
              <button
                type="button"
                aria-pressed={draft.addingWaypoint}
                // Nothing to pick when the route already uses all the movement: say so instead of a button that does nothing
                disabled={busy || readOnly || !canAddWaypoint}
                title={canAddWaypoint ? undefined : 'No square left to route through within the movement'}
                onClick={() => setRouteDraft({ ...draft, addingWaypoint: !draft.addingWaypoint })}
              >
                Add waypoint
              </button>
              <button
                type="button"
                aria-label={t('Game.Action.RemoveLastStop')}
                disabled={busy || readOnly || !canStepBack}
                title={draft.via.length > 0 && !canStepBack ? 'The stop before cannot be a destination' : undefined}
                // The last stop is the destination: dropping it ends the route at the stop before it
                onClick={() => {
                  const previous = draft.via[draft.via.length - 1]
                  if (previous === undefined) return
                  setRouteDraft(
                    draft.exploreAfter === undefined
                      ? { ...draft, via: draft.via.slice(0, -1), to: previous, addingWaypoint: false }
                      : { ...draft, via: draft.via.slice(0, -1), addingWaypoint: false },
                  )
                }}
              >
                {t('Game.Action.RemoveLastStop')}
              </button>
              <button
                type="button"
                aria-label="Reset route"
                disabled={busy || readOnly || draft.via.length === 0}
                onClick={() => setRouteDraft({ ...draft, via: [], addingWaypoint: false })}
              >
                {t('General.Button.Reset')}
              </button>
            </div>
          </div>
        )}

        <aside className="board-palette">
          <BoardPalette
            assets={assets}
            category={category}
            onCategoryChange={setCategory}
            replaying={readOnly}
            readOnlyReason={readOnlyReason}
            pieces={pieces}
            numOfPlayers={numOfPlayers}
            viewerCivilization={viewerCivilization}
            blockedReason={picking ? 'Finish or cancel the build first.' : undefined}
            onSelectAsset={(asset) => {
              if (picking) return
              setPendingAssetId(asset.id)
              setMoveModeId(null)
              setSelectedId(null)
            }}
          />

          {pendingAsset !== null && (
            <div className="board-placement-status" role="status" aria-live="polite">
              <strong>Placing {pendingAsset.label}</strong>
              <span>Tap the board where it should go.</span>
              <button type="button" className="small" onClick={() => setPendingAssetId(null)}>
                {t('General.Button.Cancel')}
              </button>
            </div>
          )}

          <h3 style={{ marginTop: '1rem' }}>Selected piece</h3>
          {selected === null ? (
            <p className="muted">Click a piece on the board.</p>
          ) : (
            <>
              {moveModeId === selected.id && movementFigure === null && (
                <div className="board-placement-status" role="status" aria-live="polite">
                  <strong>Moving {selected.label}</strong>
                  <span>Tap a destination on the board.</span>
                  <button type="button" className="small" onClick={() => setMoveModeId(null)}>
                    {t('General.Button.Cancel')}
                  </button>
                </div>
              )}
              {selectedMovement !== null && (
                <div className="board-placement-status" role="status" aria-live="polite">
                  {selectedMovement.squareLocked === true ? (
                    <span>{selected.label} is locked by Communism this turn and may not leave its square.</span>
                  ) : selectedMovement.locked ? (
                    <span>
                      {selected.movement?.reason === 'barbarian'
                        ? `${selected.label} came from Friendly Barbarians this turn and cannot move until the next turn.`
                        : `${selected.label} has no movement left this turn. Undo a move on the board to move it again.`}
                      {selectedMovement.explore.length > 0 && ' It can still explore the squares marked Explore.'}
                    </span>
                  ) : selectedMovement.remaining === 0 ? (
                    <span>
                      Travel speed {selectedMovement.speed}. {grouped ? 'These figures cannot move together.' : 'This figure cannot move.'}
                      {selectedMovement.explore.length > 0 && ' It can still explore the squares marked Explore.'}
                    </span>
                  ) : (
                    <span>
                      Travel speed {selectedMovement.speed}
                      {selectedMovement.used > 0 && `, ${selectedMovement.remaining} left`}. Tap a yellow square to preview the route, then Move.
                      {selectedMovement.explore.length > 0 &&
                        ' A square marked Explore is unexplored: it costs 1 movement to uncover, plus the walk to a square next to it when it is farther away.'}
                    </span>
                  )}
                  {stackMates.length >= 2 && (
                    <span>
                      <button type="button" className="small" disabled={busy || readOnly} onClick={stepStackFromButton}>
                        {stackButtonLabel}
                      </button>{' '}
                      {grouped ? `${groupMembers.map((member) => member.label).join(', ')} go together.` : `${selected.label} goes alone.`}{' '}
                      Tap the stack again to change.
                    </span>
                  )}
                  <span className="muted">Drag it or use the arrow keys to shift it inside its square, at no movement cost. Another square always costs movement, one per square.</span>
                </div>
              )}
              {movementFigure !== null && selectedMovement === null && (
                <div className="board-placement-status" role="status" aria-live="polite">
                  {reposition !== undefined && reposition.required === true && (
                    <span>
                      A city was founded on this square: click a blue square to put {selected.label} next to it. No movement is spent,
                      and Start of Turn cannot be marked done before it is placed.
                    </span>
                  )}
                  {reposition !== undefined && reposition.required !== true && (
                    <span>
                      {reposition.afterFounding === true
                        ? `Next to the new city: click a blue square to put ${selected.label} somewhere else around it. No Undo and no movement is spent, as long as it has not moved.`
                        : `Built this turn: click a blue square to put ${selected.label} somewhere else around its city. No Undo, no trade and no movement is spent, until you end City Management.`}
                    </span>
                  )}
                  {reposition?.required !== true && <span className="muted">
                    {movementOverlay
                      ? `${selected.label} moves by the Movement rules in the Movement phase, where its range is shown. Drag it or use the arrow keys to shift it inside its square.`
                      : `Drag ${selected.label} to another square to place it there by hand: no movement is used, and the log says so. The arrow keys shift it inside its square.`}
                  </span>}
                </div>
              )}
              <p style={{ margin: '0 0 0.5rem' }}>
                <strong>{selected.label}</strong>{' '}
                <span className="muted">
                  {locationOf(board, areas, selected)}
                  {selected.rotation !== 0 && ` · ${selected.rotation}°`}
                </span>
              </p>
              <div className="row" style={{ marginBottom: '0.4rem' }}>
                {movementFigure === null && !isMapFigure(selected) && (
                  <button
                    className="small"
                    disabled={busy || readOnly}
                    onClick={() => {
                      setMoveModeId(selected.id)
                      setExplicitMoveId(selected.id)
                      setPendingAssetId(null)
                    }}
                  >
                    Move
                  </button>
                )}
                <button
                  className="small"
                  disabled={busy || readOnly}
                  title="Turn a quarter step clockwise"
                  onClick={() => void run(() => api.rotatePiece(gameId, selected.id))}
                >
                  Turn ↻
                </button>
                {/* Map tiles carry an arrow showing which way the tile goes */}
                {ROTATIONS.map((rotation) => (
                  <button
                    key={rotation}
                    className="small"
                    disabled={busy || readOnly || selected.rotation === rotation}
                    onClick={() => void run(() => api.rotatePiece(gameId, selected.id, rotation))}
                  >
                    {rotation}°
                  </button>
                ))}
              </div>
              <div className="row">
                <button
                  className="small"
                  disabled={busy || readOnly}
                  onClick={() => void run(() => api.pieceToFront(gameId, selected.id))}
                >
                  To front
                </button>
                <button
                  className="small"
                  disabled={busy || readOnly}
                  onClick={() => void run(() => api.pieceToBack(gameId, selected.id))}
                >
                  To back
                </button>
                <button
                  className="small danger"
                  disabled={busy || readOnly}
                  onClick={() => {
                    setSelectedId(null)
                    setMoveModeId(null)
                    void run(() => api.removePiece(gameId, selected.id))
                  }}
                >
                  {t('General.Button.Remove')}
                </button>
              </div>
            </>
          )}

        </aside>
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Coordinate labels around the map, as in the template
// ---------------------------------------------------------------------------

/**
 * The numbered squares of a route preview: 1..n, ◆ on a waypoint, ⚑ on the last. Shared by a travel draft and the
 * route of a movement culture card, so both look the same.
 */
function RouteSteps({
  route,
  via,
  squareSize,
  top,
}: {
  readonly route: readonly Cell[]
  readonly via: readonly Cell[]
  /** One square's side, in pixels at the current zoom. */
  readonly squareSize: number
  /** Where the map starts under the board's top edge, in pixels at the current zoom. */
  readonly top: number
}): React.JSX.Element {
  return (
    <>
      {route.map((cell, index) => {
        const last = index === route.length - 1
        const waypoint = via.some((stop) => stop.column === cell.column && stop.row === cell.row)
        return (
          <div
            key={`route-${cell.column}-${cell.row}`}
            aria-hidden="true"
            className={`board-route-step${last ? ' end' : ''}${waypoint ? ' via' : ''}`}
            style={{ left: cell.column * squareSize, top: top + cell.row * squareSize, width: squareSize, height: squareSize }}
          >
            <span>{waypoint ? `◆${index + 1}` : last ? `${index + 1} ⚑` : index + 1}</span>
          </div>
        )
      })}
    </>
  )
}

function ColumnLabels({
  board,
  zoom,
  edge,
  offset,
}: {
  readonly board: Board
  readonly zoom: number
  readonly edge: 'top' | 'bottom'
  readonly offset: number
}): React.JSX.Element {
  return (
    <div
      className={`board-labels columns ${edge}`}
      style={{ top: edge === 'bottom' ? offset + 14 : offset }}
    >
      {Array.from({ length: board.columns }, (_, index) => (
        <span key={index} style={{ width: board.squareSize * zoom }}>
          {columnLabel(index)}
        </span>
      ))}
    </div>
  )
}

function RowLabels({
  board,
  zoom,
  edge,
  offset,
}: {
  readonly board: Board
  readonly zoom: number
  readonly edge: 'left' | 'right'
  readonly offset: number
}): React.JSX.Element {
  return (
    <div className={`board-labels rows ${edge}`} style={{ top: offset + 14 }}>
      {Array.from({ length: board.rows }, (_, index) => (
        <span key={index} style={{ height: board.squareSize * zoom }}>
          {index + 1}
        </span>
      ))}
    </div>
  )
}
