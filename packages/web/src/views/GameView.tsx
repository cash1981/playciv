/**
 * The game itself. Replaces the game page in old-civ-web.
 *
 * All state arrives as a `PlayerView`, that is the player's own view. The
 * contents of other hands are not in the response, so the client cannot leak
 * them by accident.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { ASSISTED_TECH_ACTIONS, greatPersonCardBlockaded, NIGHTINGALE, SUN_TZU, SUN_TZU_COST, TECH_WOUNDS, ZHUKOV, arenaUnitTier, barbarianSideControlledBy, battleWinner, brandenburgForbiddenCells, isCapital, isGamePace, isTradable, stealableTechNames, usedSacrificeIn, usesTileChoice, isUnit, itemName, itemType, healOwed, techWoundsOwed, zhukovOwed } from '@civ/engine'
import type { ArenaUnit, BattleSideId, BattleSideSummary, CityDefence, Item, LastBattleView, PlayableCard, SheetName, UnitItem } from '@civ/engine'

import { errorMessage, isUnauthorized } from '../App.js'
import { confirmationText } from '../lib/confirmation.js'
import { followLiveSocket } from '../lib/liveSocket.js'
import { clearToasts, showToast } from '../lib/toasts.js'
import { retryOnConflict } from '../lib/retryOnConflict.js'
import { useActivity } from '../lib/activity.js'
import { ACTION_CANCELLED, ApiError, api } from '../lib/api.js'
import { useInLiveLobby } from '../lib/presence.js'
import { followLiveGame, isUrgent, LIVE_CONNECTED_MS, whenVisible } from '../lib/polling.js'
import { computerGameLabel, useComputerOpponent } from '../lib/computerOpponent.js'
import { useComputerSpeed } from '../lib/computerSpeed.js'
import { useComputerTurn } from '../lib/computerTurn.js'
import { useTakeover } from '../lib/takeover.js'
import { ComputerSpeedSelect } from './ComputerSpeedSelect.js'
import { isLocalGame } from '../lib/localGames.js'
import { useLiveAlerts } from '../lib/liveAlerts.js'
import { LivePanel } from './LivePanel.js'
import type { DrawToken, GameRevisionSummary, GameRevisionView, PlayerDto, PlayerView } from '../lib/api.js'

import { AssistedActionButton, hasActionsPanel } from './AssistedActions.js'
import { LootPanel } from './LootPanel.js'
import { BoardView } from './BoardView.js'
import type { PickableSquare, PickSquares } from './BoardView.js'
import { BuildBar } from './BuildPicker.js'
import { WoundAssignDialog } from './WoundAssignDialog.js'
import { useBuildFlow } from './buildFlow.js'
import { ChatOrdersPanel, turnTitle, outOfTurnQuestion, TurnStatusStrip } from './ChatOrdersPanel.js'
import type { ChatAuthor } from './ChatOrdersPanel.js'
import { CoinsPanel } from './CoinsPanel.js'
import { ChineseSavePrompt } from './ChineseSavePrompt.js'
import { ConquestPrompt } from './ConquestPrompt.js'
import { useGreatPersonPlacement } from './greatPersonPlacement.js'
import { LATER_UNDO_WARNING } from './LaterUndoPrompt.js'
import { ItemCard } from './ItemCard.js'
import { LogPanel } from './LogPanel.js'
import type { GameMenuActions } from './Navigation.js'
import { OpponentHandPanel } from './OpponentHandPanel.js'
import { PageShortcuts, PhaseSummary, handItemId, showPanel } from './PhaseSummary.js'
import { PhaseActionsPanel, currentPhaseOf, notYourTurnQuestion } from './PhaseTabs.js'
import { PlayerStatusSidebar } from './PlayerStatusSidebar.js'
import { MapPickerContext } from './mapPick.js'
import { useAgricultureAutoOpen } from './useAgricultureAutoOpen.js'
import { useOpenCivChoice } from './useOpenCivChoice.js'
import type { CardRoutePreview, MapPicker, MapPickRequest } from './mapPick.js'
import { PlayCardControl } from './PlayableCards.js'
import { RevealedPanel } from './RevealedPanel.js'
import { SocialPolicyPanel } from './SocialPolicyPanel.js'
import { WondersPanel } from './WondersPanel.js'
import { TechPanel } from './TechPanel.js'
import { focusPlayer } from './turnFocus.js'
import { AutoRefreshSwitch } from './AutoRefresh.js'
import { SaveGameButton } from './SaveGameButton.js'
import { HelpHint } from './HelpHint.js'
import { AlertSoundSwitch } from './AlertSoundSwitch.js'
import { EndGameDialog } from './EndGameDialog.js'
import { JoinGameDialog } from './JoinGameDialog.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'
import { HouseRulesPanel } from './HouseRulesView.js'
import { PaceBadge } from './PaceBadge.js'
import { PanelStack } from './PanelStack.js'
import { DigitInput } from './DigitInput.js'
import { groupByOldClientBucket } from './itemBuckets.js'
import './BattleMobile.css'

type Seat = NonNullable<PlayerView['you']> | PlayerView['opponents'][number]

/**
 * The player the header puts in focus, from `you` and the opponents: the one
 * furthest behind (see `focusPlayer`), found by username. `undefined` when
 * nobody is waited for, or the player has left.
 */
export function activePlayerOf(view: PlayerView): Seat | undefined {
  const seats: readonly Seat[] = view.you === null ? view.opponents : [view.you, ...view.opponents]
  const focus = focusPlayer(view.activeTurn)
  if (focus === null) return undefined
  return seats.find((seat) => seat.username === focus.username)
}

/**
 * Civilization and colour by username, for the chat. Both are already public
 * in the view, and a civilization that has not been revealed is `null` there.
 */
export function chatAuthorsOf(view: PlayerView): ReadonlyMap<string, ChatAuthor> {
  const seats: readonly Seat[] = view.you === null ? view.opponents : [view.you, ...view.opponents]
  return new Map(
    seats.map((seat) => [
      seat.username,
      { civilization: seat.civilization?.name ?? null, color: seat.color },
    ]),
  )
}

/**
 * Usernames offered in the End game dialog, in seat order. Only public seat
 * data, so it is the same list for every viewer.
 */
export function winnerCandidatesOf(view: Pick<PlayerView, 'you' | 'opponents'>): readonly string[] {
  const seats: readonly Seat[] = view.you === null ? view.opponents : [view.you, ...view.opponents]
  return [...seats].sort((a, b) => a.playernumber - b.playernumber).map((seat) => seat.username)
}

/** The title of an ended game: who won, or that it ended without a winner. */
export function gameEndedTitle(winner: string | null): string {
  return winner === null ? 'Game ended' : `${winner} won the game`
}

/** Civilization, then colour, each only when there is something to show. */
function PlayerChips({ player }: { readonly player: Seat }): React.JSX.Element | null {
  const civilization = player.civilization?.name
  if (civilization === undefined && player.color == null) return null
  return (
    <span className="header-chips">
      {civilization !== undefined && <span className="tag revealed">{civilization}</span>}
      {player.color != null && (
        <span className="tag">
          <span className="swatch" style={{ background: player.color.toLowerCase() }} />{' '}
          {player.color}
        </span>
      )}
    </span>
  )
}

/** One array for a game that is not loaded, so nothing looks as if it changed. */
const NO_PIECES: PlayerView['board']['pieces'] = []

interface Props {
  readonly gameId: string
  /** `null` for a spectator watching without an account (issue #81). */
  readonly player: PlayerDto | null
  readonly onUnauthorized: () => void
  readonly onSignIn?: () => void
  readonly onDeleted: () => void
  readonly onWithdrawn: () => void
  /** The game was ended by this viewer; leave the now read-only game. */
  readonly onEnded: () => void
  /** Goes to another game: the one the computer plays on in after somebody left this one. */
  readonly onOpenGame?: (gameId: string) => void
  /**
   * Reports Withdraw/Delete/End game for the site menu's "Game" section (issue #177);
   * `null` while there is nothing to offer yet (spectator who is not an
   * admin, or still loading). Optional so tests that do not care about the
   * menu can omit it. Must be referentially stable (e.g. a `useState`
   * setter, as `App.tsx` passes) — it sits in this effect's dependency
   * array and is called with a fresh object each run, so an inline arrow
   * here would re-run the effect every render.
   */
  readonly onGameActions?: (actions: GameMenuActions | null) => void
}

/**
 * How often the live game checks for changes while auto-refresh is on. The human asked for
 * 10 s specifically; the toggle was introduced at 30 s (issue #63).
 */
export const AUTO_REFRESH_MS = 10_000

/** What can be drawn. Techs are chosen, so they are not listed here. */
const DRAWABLE: readonly { readonly sheet: SheetName; readonly label: string }[] = [
  { sheet: 'CIV', label: 'Civ' },
  { sheet: 'CULTURE_1', label: 'Culture I' },
  { sheet: 'CULTURE_2', label: 'Culture II' },
  { sheet: 'CULTURE_3', label: 'Culture III' },
  { sheet: 'GREAT_PERSON', label: 'Great Person' },
  { sheet: 'INFANTRY', label: 'Infantry' },
  { sheet: 'ARTILLERY', label: 'Artillery' },
  { sheet: 'MOUNTED', label: 'Mounted' },
  { sheet: 'AIRCRAFT', label: 'Aircraft' },
  { sheet: 'HUTS', label: 'Huts' },
  { sheet: 'VILLAGES', label: 'Villages' },
  { sheet: 'TILES', label: 'Tiles' },
  { sheet: 'CITY_STATES', label: 'City-states' },
  { sheet: 'ANCIENT_WONDERS', label: 'Ancient wonder' },
  { sheet: 'MEDIEVAL_WONDERS', label: 'Medieval wonder' },
  { sheet: 'MODERN_WONDERS', label: 'Modern wonder' },
]

export async function refreshBeforeLive(
  reload: () => Promise<boolean | void>,
  showLive: () => void,
): Promise<void> {
  if (await reload() === true) showLive()
}

export async function loadConsistentLive(
  loadRevisions: () => Promise<readonly GameRevisionSummary[]>,
  loadView: () => Promise<PlayerView>,
): Promise<{ readonly view: PlayerView; readonly revisions: readonly GameRevisionSummary[] }> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    // Read history first. A later game read is either at that revision or
    // newer, whereas parallel reads could knowingly pair revision 4 with game 3.
    const revisions = await loadRevisions()
    const view = await loadView()
    if (view.rev >= (revisions.at(-1)?.revision ?? -1)) return { view, revisions }
  }
  throw new Error('Could not load a consistent live game snapshot')
}

/**
 * A reload that skips the history when the live game has not moved at all.
 *
 * `rev` is the server's optimistic-concurrency token: every write advances it,
 * including a private note, which writes no revision. It therefore cannot be
 * compared with the newest revision number. Comparing it with the revision of
 * the view we already have is enough: an unchanged `rev` means nothing was
 * written, so no revision can have appeared, while a private note still arrives
 * through the view.
 *
 * Asking the view first costs one request instead of two in the common poll.
 * When the revision did move, the consistent pair is read history-first as
 * before (issue #70), which costs one extra view read on that path.
 *
 * A `null` list means "keep the list you already have".
 */
export async function loadAfterKnownRevision(
  loadRevisions: () => Promise<readonly GameRevisionSummary[]>,
  loadView: () => Promise<PlayerView>,
  knownRevision: number,
): Promise<{
  readonly view: PlayerView
  readonly revisions: readonly GameRevisionSummary[] | null
}> {
  const view = await loadView()
  if (view.rev === knownRevision) return { view, revisions: null }
  return loadConsistentLive(loadRevisions, loadView)
}

export async function reloadIfRevisionChanged(
  readRevision: () => Promise<number>,
  knownRevision: () => number,
  reload: () => Promise<boolean | void>,
): Promise<boolean> {
  const revision = await readRevision()
  return revision === knownRevision() ? false : Boolean(await reload())
}

export async function loadHistoricalIfCurrent(
  load: () => Promise<GameRevisionView>,
  isCurrent: () => boolean,
): Promise<GameRevisionView | null> {
  const revision = await load()
  return isCurrent() ? revision : null
}

export interface GameMenuGate {
  readonly canWithdraw: boolean
  readonly withdrawDisabled: boolean
  readonly canDelete: boolean
  readonly deleteDisabled: boolean
  readonly canEnd: boolean
  readonly endDisabled: boolean
  /** A started live game: ending it asks the other players first (issue #473). */
  readonly endByVote?: boolean
  /** Withdraw is leaving a running live game, which loses it (issue #473). */
  readonly leaves?: boolean
}

/**
 * The booleans behind the site menu's "Game" section (issue #177), pulled
 * out as a pure function so the one real risk in that wiring — who gets
 * Delete and who gets Withdraw — is testable without rendering the whole
 * page. `null` means nothing to offer: the game has not loaded yet, or the
 * viewer is a plain spectator (no hand in this game, not an admin). An
 * admin who never joined still needs Delete, matching old-civ-web's
 * `nav.html`, whose "Admin settings" → "Delete game" was gated only on the
 * admin flag, membership-independent (`GameOption.setShowAdminValue` in
 * `GameController.js`) — `you === null` alone must not suppress it.
 *
 * End game follows the same rule as Delete (creator or admin; the server
 * checks it again), but is only offered while the game is still active.
 */
export function gameMenuGate(
  currentView: (Pick<PlayerView, 'you' | 'active'> & Partial<Pick<PlayerView, 'live' | 'started' | 'endVote'>>) | null,
  isAdmin: boolean,
  busyNow: boolean,
): GameMenuGate | null {
  if (currentView === null || (currentView.you === null && !isAdmin)) return null
  const currentYou = currentView.you
  // Once a live game has started nobody leaves, deletes or ends it alone: any player may ask for a vote (issue #473)
  const liveStarted = currentView.live === true && currentView.started === true
  // Leaving a running live game is allowed, but it is a loss: the menu says so
  const leaves = liveStarted && currentView.active && currentYou !== null
  return {
    canWithdraw: currentYou !== null && (!liveStarted || leaves),
    withdrawDisabled: busyNow || !currentView.active,
    canDelete: liveStarted ? isAdmin && currentYou === null : currentYou?.gameCreator === true || isAdmin,
    deleteDisabled: busyNow,
    // One vote at a time: while one is open it is answered in the live panel
    canEnd: (liveStarted
      ? (currentYou !== null && currentView.endVote == null) || (isAdmin && currentYou === null)
      : currentYou?.gameCreator === true || isAdmin) && currentView.active,
    endDisabled: busyNow,
    ...(liveStarted && currentYou !== null ? { endByVote: true } : {}),
    ...(leaves ? { leaves: true } : {}),
  }
}

export function canJoinLiveGame(
  view: Pick<PlayerView, 'active' | 'you' | 'opponents' | 'numOfPlayers' | 'private' | 'mayJoin' | 'availableColors'> | null,
): boolean {
  return (
    view !== null &&
    view.active &&
    view.you === null &&
    view.opponents.length < view.numOfPlayers &&
    view.mayJoin === true &&
    (view.availableColors?.length ?? 0) > 0
  )
}

export function GameView({
  gameId,
  player,
  onUnauthorized,
  onSignIn,
  onDeleted,
  onWithdrawn,
  onOpenGame,
  onEnded,
  onGameActions,
}: Props): React.JSX.Element {
  const [view, setView] = useState<PlayerView | null>(null)
  const [revisions, setRevisions] = useState<readonly GameRevisionSummary[]>([])
  const [selectedRevision, setSelectedRevision] = useState<number | null>(null)
  // The same actions the site menu gets, so End game can also sit in the header.
  const [menuActions, setMenuActions] = useState<GameMenuActions | null>(null)
  const [showEndGame, setShowEndGame] = useState(false)
  const [showJoin, setShowJoin] = useState(false)
  const [joinColor, setJoinColor] = useState('')
  const joinButtonRef = useRef<HTMLButtonElement | null>(null)
  const [historical, setHistorical] = useState<GameRevisionView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // An error is a red toast over the page, wherever the player has scrolled to. The
  // box in the loading state below stays, because a page that has not loaded has no toast host in view.
  useEffect(() => {
    if (error !== null) showToast('error', error)
  }, [error])
  // Covers a write plus the reload after it, which `request()` alone would not.
  useActivity(busy)
  const [reloadCount, setReloadCount] = useState(0)
  const [autoRefresh, setAutoRefresh] = useState<boolean>(() => {
    try { return localStorage.getItem('civ.autoRefresh') === 'true' } catch { return false }
  })
  const liveRevisionRef = useRef(-1)
  // The live game's socket: whether it is open, how to ask at once, and whether a change was announced mid-poll
  const socketUpRef = useRef(false)
  // The chat timeline is not part of the game's revision: it hears of its own news
  const [socketUp, setSocketUp] = useState(false)
  const [chatNews, setChatNews] = useState(0)
  const askNowRef = useRef<() => void>(() => undefined)
  const pollAgainRef = useRef(false)
  // The newest revision announced, a failed poll, and this page's own actions still on their way
  const announcedRevRef = useRef(-1)
  const pollFailedRef = useRef(false)
  const ownActionsRef = useRef(0)
  const latestStoredRevisionRef = useRef(-1)
  // Whether the viewer has an open question about what was played after their cancelled action (`LaterUndoPrompt`)
  const laterUndoOpenRef = useRef(false)
  const revisionRequestEpochRef = useRef(0)
  const pollPendingRef = useRef(false)
  const viewerId = player?.id ?? null
  const sessionKey = `${gameId}:${viewerId ?? ''}`
  const activeSessionRef = useRef<string | null>(sessionKey)
  activeSessionRef.current = sessionKey

  useEffect(() => {
    activeSessionRef.current = sessionKey
    return () => {
      activeSessionRef.current = null
    }
  }, [sessionKey])

  // How far the server's clock is ahead of the device's, measured as a live view arrives
  const serverSkewRef = useRef(0)

  /** A live table still waiting can be deleted under the feet of whoever has it open. */
  const waitingTableRef = useRef(false)
  const [tableClosed, setTableClosed] = useState(false)
  /** The same, for code that is already waiting on a request when the table turns out to be gone. */
  const tableClosedRef = useRef(false)

  /** Whether this failure is the waiting table having been deleted; every request that can find that out asks here. */
  const tableGone = useCallback((caught: unknown): boolean => {
    if (!waitingTableRef.current || !(caught instanceof ApiError) || caught.code !== 'GAME_NOT_FOUND') return false
    tableClosedRef.current = true
    setTableClosed(true)
    setError(null)
    return true
  }, [])

  const applyLiveView = useCallback((nextView: PlayerView & { readonly serverNow?: string }) => {
    if (nextView.rev < liveRevisionRef.current) return
    if (nextView.serverNow !== undefined) serverSkewRef.current = Date.parse(nextView.serverNow) - Date.now()
    liveRevisionRef.current = nextView.rev
    waitingTableRef.current = nextView.live === true && nextView.active && nextView.started !== true
    setView(nextView)
  }, [])

  const applyRevisionList = useCallback((nextRevisions: readonly GameRevisionSummary[]) => {
    const latest = nextRevisions.at(-1)?.revision ?? -1
    if (latest < latestStoredRevisionRef.current) return
    latestStoredRevisionRef.current = latest
    setRevisions(nextRevisions)
  }, [])

  const reload = useCallback(async (background = false) => {
    try {
      const { view: nextView, revisions: nextRevisions } = await loadAfterKnownRevision(
        () => api.revisions(gameId),
        () => api.game(gameId, background),
        liveRevisionRef.current,
      )
      if (activeSessionRef.current !== sessionKey) return false
      applyLiveView(nextView)
      if (nextRevisions !== null) applyRevisionList(nextRevisions)
      setReloadCount((count) => count + 1)
      setError(null)
      return true
    } catch (caught) {
      if (activeSessionRef.current !== sessionKey) return false
      // A spectator has no session to lose; an unauthorized response there
      // just means an anonymous read hit a route that still requires an
      // account, not that they were signed out.
      if (isUnauthorized(caught) && player !== null) return onUnauthorized()
      if (!tableGone(caught)) setError(errorMessage(caught))
      return false
    }
  }, [applyLiveView, applyRevisionList, gameId, onUnauthorized, player, sessionKey, tableGone])

  const showRevision = useCallback(async (revision: number) => {
    const requestEpoch = ++revisionRequestEpochRef.current
    setBusy(true)
    setError(null)
    try {
      const nextHistorical = await loadHistoricalIfCurrent(
        () => api.revision(gameId, revision),
        () => activeSessionRef.current === sessionKey && revisionRequestEpochRef.current === requestEpoch,
      )
      if (nextHistorical === null) return
      setHistorical(nextHistorical)
      setSelectedRevision(revision)
    } catch (caught) {
      if (activeSessionRef.current !== sessionKey || revisionRequestEpochRef.current !== requestEpoch) return
      if (isUnauthorized(caught) && player !== null) return onUnauthorized()
      setError(errorMessage(caught))
    } finally {
      if (activeSessionRef.current === sessionKey && revisionRequestEpochRef.current === requestEpoch) {
        setBusy(false)
      }
    }
  }, [gameId, onUnauthorized, player, sessionKey])

  useEffect(() => {
    revisionRequestEpochRef.current += 1
    liveRevisionRef.current = -1
    latestStoredRevisionRef.current = -1
    announcedRevRef.current = -1
    pollFailedRef.current = false
    waitingTableRef.current = false
    tableClosedRef.current = false
    setTableClosed(false)
    setView(null)
    setRevisions([])
    setSelectedRevision(null)
    setShowJoin(false)
    setJoinColor('')
    setHistorical(null)
    setBusy(false)
    setError(null)
  }, [gameId, viewerId])

  // A live game is watched without the switch: players wait on each other in real time
  // A deleted table is not followed any more
  const livePolling = !tableClosed && view?.live === true && view.active
  const liveRev = livePolling ? view.rev : null
  const viewRef = useRef<PlayerView | null>(view)
  viewRef.current = view
  useInLiveLobby(livePolling && view.started !== true)
  useLiveAlerts(view)

  // Opened once for the game, not for each change: the polling below restarts with every revision
  useEffect(() => {
    if (!livePolling) return
    const stop = followLiveSocket(gameId, {
      changed: (rev) => {
        // The game is gone: ask, and find that out
        if (rev < 0) return askNowRef.current()
        announcedRevRef.current = Math.max(announcedRevRef.current, rev)
        // While this page's own action is out, its reload is about to fetch the change
        if (ownActionsRef.current === 0 && rev > liveRevisionRef.current) askNowRef.current()
      },
      chat: () => setChatNews((count) => count + 1),
      connected: (up) => {
        socketUpRef.current = up
        setSocketUp(up)
        if (up) setChatNews((count) => count + 1)
        // What happened while there was no socket is asked for, and the pace follows
        askNowRef.current()
      },
    })
    return () => {
      stop()
      socketUpRef.current = false
      setSocketUp(false)
    }
  }, [gameId, livePolling])

  useEffect(() => {
    try { localStorage.setItem('civ.autoRefresh', String(autoRefresh)) } catch {}
    if (tableClosed || (!autoRefresh && !livePolling)) return
    const poll = async (): Promise<boolean> => {
      if (pollPendingRef.current) {
        pollAgainRef.current = true
        return false
      }
      pollPendingRef.current = true
      try {
        let failed = false
        const changed = await reloadIfRevisionChanged(
          async () => (await api.gameRev(gameId)).rev,
          () => activeSessionRef.current === sessionKey ? liveRevisionRef.current : -1,
          async () => {
            const loaded = activeSessionRef.current === sessionKey && await reload(true) === true
            failed = !loaded
            return loaded
          },
        )
        pollFailedRef.current = failed
        return changed
      } catch (caught) {
        pollFailedRef.current = true
        if (activeSessionRef.current === sessionKey) {
          if (isUnauthorized(caught) && player !== null) onUnauthorized()
          else if (!tableGone(caught)) setError(errorMessage(caught))
        }
        return false
      } finally {
        pollPendingRef.current = false
        // Asked by the follower of an earlier revision while its poll was still out
        if (pollAgainRef.current) {
          pollAgainRef.current = false
          setTimeout(() => askNowRef.current(), 0)
        }
      }
    }
    // A live game is paced by what is going on (issue #473); a change restarts this effect, so it is fast again
    if (livePolling) {
      return followLiveGame(
        poll,
        () => viewRef.current !== null && isUrgent(viewRef.current, Date.now() + serverSkewRef.current),
        {
          connected: () => socketUpRef.current,
          behind: () => pollFailedRef.current || announcedRevRef.current > liveRevisionRef.current,
          onNudge: (askNow) => { askNowRef.current = askNow },
        },
      )
    }
    // A hidden turn-based game is not asked about, and is checked at once when the page is shown again
    const tick = () => {
      if (document.visibilityState !== 'hidden') void poll()
    }
    const id = setInterval(tick, AUTO_REFRESH_MS)
    const unsubscribe = whenVisible(tick)
    return () => {
      clearInterval(id)
      unsubscribe()
    }
  }, [autoRefresh, livePolling, liveRev, gameId, onUnauthorized, player, reload, sessionKey, tableClosed])

  useEffect(() => {
    void reload()
  }, [reload])

  // What a toast says belongs to this game and this player: leaving, or signing out,
  // takes it away so the next page or the next person on the device does not see it.
  useEffect(() => clearToasts, [gameId, viewerId])

  useEffect(() => {
    laterUndoOpenRef.current = view?.cancellations?.laterUndo != null
  }, [view])

  /** Runs an action, then reloads a consistent live game/history pair. */
  const run = useCallback(
    async (action: () => Promise<PlayerView | unknown>, options?: RunOptions) => {
      // A cancellation of the player's action left a question: playing on answers it as "keep", so it is asked first
      if (options?.playsOn !== false && laterUndoOpenRef.current && !window.confirm(LATER_UNDO_WARNING)) return
      setBusy(true)
      setError(null)
      const revisionBefore = latestStoredRevisionRef.current
      ownActionsRef.current += 1
      try {
        const outcome = await action()
        if (outcome === ACTION_CANCELLED) return
        if (activeSessionRef.current !== sessionKey) return
        const reloaded = await reload()
        if (activeSessionRef.current !== sessionKey) return
        // A failed reload has set its own error; do not also say "Done".
        if (reloaded) {
          const text = await confirmationFor(gameId, revisionBefore, player?.username ?? null)
          // The player may have gone to another game while this was asked
          if (activeSessionRef.current !== sessionKey) return
          showToast('ok', text)
        }
      } catch (caught) {
        if (activeSessionRef.current !== sessionKey) return
        if (isUnauthorized(caught) && player !== null) return onUnauthorized()
        // On conflict: reload so rev is fresh before the next action
        if (caught instanceof ApiError && caught.status === 409) {
          const atTheTime = liveRevisionRef.current
          await reload()
          // The table turning out to be gone is all there is to say
          if (activeSessionRef.current !== sessionKey || tableClosedRef.current) return
          if (viewRef.current?.vsComputer === true && liveRevisionRef.current > atTheTime) {
            return setError('The computer moved at the same moment. Please do that again.')
          }
        }
        if (!tableGone(caught)) setError(errorMessage(caught))
      } finally {
        ownActionsRef.current -= 1
        if (activeSessionRef.current === sessionKey) {
          setBusy(false)
          // Somebody else's change, held back while this action was out
          if (ownActionsRef.current === 0 && announcedRevRef.current > liveRevisionRef.current) askNowRef.current()
        }
      }
    },
    [gameId, reload, onUnauthorized, player, sessionKey, tableGone],
  )

  // A game against the computer goes on for as long as this page is open (issue #195)
  const moveComputer = useCallback(async (tooMuch: number) => (await api.moveComputer(gameId, tooMuch)).rev, [gameId])
  const reloadQuietly = useCallback(() => reload(true), [reload])
  const speed = useComputerSpeed()
  const computer = useComputerOpponent(view, { paused: busy, move: moveComputer, reload: reloadQuietly, pauseMs: speed.pauseMs })
  useTakeover(view, onOpenGame)

  const computerPieceIds = useComputerTurn({
    gameId,
    rev: view?.rev ?? -1,
    pieces: view?.board.pieces ?? NO_PIECES,
    revisions,
    playing: computer.playing,
    toastMs: speed.toastMs,
  })

  const onLiveReady = useCallback(() => {
    void run(() => retryOnConflict(() => api.readyUp(gameId)), { playsOn: false })
  }, [run, gameId])
  const onLiveRefuse = useCallback((username: string) => {
    void run(() => api.refusePlayer(gameId, username), { playsOn: false })
  }, [run, gameId])
  const onLiveExpired = useCallback(() => {
    void api.expireReady(gameId).then(() => reload(true)).catch(() => undefined)
  }, [reload, gameId])
  const onLiveKick = useCallback(() => {
    void run(() => api.startKick(gameId), { playsOn: false })
  }, [run, gameId])
  const onLiveKickExpired = useCallback(() => {
    void api.completeKick(gameId).then(() => reload(true)).catch(() => undefined)
  }, [reload, gameId])
  const onLiveAnswer = useCallback(
    (agree: boolean, winner: string | null) => { void run(() => retryOnConflict(() => api.answerEnd(gameId, agree, winner)), { playsOn: false }) },
    [run, gameId],
  )

  // Exposes Withdraw/Delete/End game to the site menu's "Game" section (issue #177).
  // Recomputed from `view`/`historical` directly, rather than the
  // `displayedView`/`you` consts below, which only exist after the loading
  // guard: hooks must run unconditionally, before any conditional return.
  useEffect(() => {
    if (onGameActions === undefined) return
    const currentView = selectedRevision !== null && historical !== null ? historical.view : view
    const busyNow = busy || (selectedRevision !== null && historical !== null)
    // A deleted table has nothing left to leave, delete or end
    const gate = tableClosed ? null : gameMenuGate(currentView, player?.role === 'admin', busyNow)
    if (gate === null) {
      setMenuActions(null)
      onGameActions(null)
      return
    }
    const actions: GameMenuActions = {
      ...gate,
      // A replayed revision of an ended game was still active at that point,
      // so End game follows the live game, not the revision on screen.
      canEnd: gate.canEnd && view?.active === true,
      onWithdraw: () => {
        setBusy(true)
        setError(null)
        // Leaving a running live game ends it, so the player stays to see the result
        if (gate.leaves === true) {
          void run(() => api.leaveGame(gameId), { playsOn: false })
          return
        }
        void api.withdraw(gameId).then(
          () => {
            if (activeSessionRef.current !== sessionKey) return
            onWithdrawn()
            // Withdrawing already succeeded; if `onWithdrawn` (e.g.
            // navigating away) got vetoed by an unsaved private log, this view
            // stays mounted and must not stay stuck busy.
            setBusy(false)
          },
          (caught: unknown) => {
            if (activeSessionRef.current !== sessionKey) return
            if (isUnauthorized(caught)) return onUnauthorized()
            setError(errorMessage(caught))
            setBusy(false)
          },
        )
      },
      onDelete: () => {
        void run(async () => {
          await api.deleteGame(gameId)
          onDeleted()
        })
      },
      // A live table that has not started is only called off: there is no winner to name
      endPlayers: currentView === null || (currentView.live === true && currentView.started !== true)
        ? []
        : winnerCandidatesOf(currentView),
      onEnd: (winner) => {
        void (async () => {
          setBusy(true)
          setError(null)
          try {
            if (gate.endByVote === true) {
              await api.proposeEnd(gameId, winner)
              if (activeSessionRef.current !== sessionKey) return
              // The game goes on until the others have answered
              await reload()
              return
            }
            await (winner === undefined ? api.endGame(gameId) : api.endGame(gameId, winner))
            if (activeSessionRef.current !== sessionKey) return
            // Reload first: if leaving is vetoed by an unsaved private log, the
            // view that stays must already be the locked, ended one.
            await reload()
            if (activeSessionRef.current !== sessionKey) return
            onEnded()
          } catch (caught) {
            if (activeSessionRef.current !== sessionKey) return
            if (isUnauthorized(caught)) return onUnauthorized()
            setError(errorMessage(caught))
          } finally {
            if (activeSessionRef.current === sessionKey) setBusy(false)
          }
        })()
      },
    }
    setMenuActions(actions)
    onGameActions(actions)
    return () => onGameActions(null)
  }, [onGameActions, view, historical, selectedRevision, busy, gameId, sessionKey, player, onWithdrawn, onDeleted, onEnded, onUnauthorized, reload, run, tableClosed])

  // Building is for a player in the live game: nothing of it survives a replay,
  // a locked game or a spectator, and it is cleared the moment one of them applies.
  // Before the loading guard, because hooks run unconditionally.
  const buildAllowed =
    view !== null && !(selectedRevision !== null && historical !== null) && (view.active || player?.role === 'admin')
  const buildFlow = useBuildFlow(buildAllowed ? (view.you?.buildOptions ?? null) : null)
  type PendingMapPick = MapPickRequest & {
    readonly gameId: string
    readonly resolve: (cell: PickableSquare | null) => void
  }
  const [mapPick, setMapPick] = useState<PendingMapPick | null>(null)
  const mapPickRef = useRef<PendingMapPick | null>(null)
  const settleMapPick = useCallback((cell: PickableSquare | null) => {
    const pending = mapPickRef.current
    if (pending === null) return
    mapPickRef.current = null
    setMapPick(null)
    pending.resolve(cell)
  }, [])
  // The route a movement culture card would take, drawn on the map while its form is open
  const [cardRoute, setCardRoute] = useState<(CardRoutePreview & { readonly gameId: string }) | null>(null)
  const mapPicker = useMemo<MapPicker>(
    () => ({
      begin: (request) =>
        new Promise((resolve) => {
          mapPickRef.current?.resolve(null)
          const pending: PendingMapPick = { ...request, gameId, resolve }
          mapPickRef.current = pending
          setMapPick(pending)
        }),
      cancel: () => settleMapPick(null),
      showRoute: (preview) => setCardRoute(preview === null ? null : { ...preview, gameId }),
    }),
    [gameId, settleMapPick],
  )
  useEffect(
    () => () => {
      settleMapPick(null)
      setCardRoute(null)
    },
    [gameId, viewerId, settleMapPick],
  )
  // A pick belongs to the live board: looking at an older revision drops it
  useEffect(() => {
    if (selectedRevision !== null) settleMapPick(null)
  }, [selectedRevision, settleMapPick])
  useOpenCivChoice(gameId, view, selectedRevision === null)
  // Revealing Agriculture opens the capital's side pick on the map, as the button does (not on a replayed revision)
  useAgricultureAutoOpen(gameId, view, { enabled: selectedRevision === null, busy, picking: mapPick !== null || buildFlow.plan !== null })
  const placingGreatPerson = useGreatPersonPlacement({
    gameId,
    view,
    mapPicker,
    idle: selectedRevision === null && !busy && mapPick === null && buildFlow.plan === null,
    interrupted: selectedRevision !== null || buildFlow.plan !== null,
    run,
  })

  const joinable = canJoinLiveGame(view)
  const availableJoinColors = useMemo(
    () => (joinable ? (view?.availableColors ?? []) : []),
    [joinable, view?.availableColors],
  )
  const selectedJoinColor = availableJoinColors.includes(joinColor)
    ? joinColor
    : availableJoinColors[0] ?? ''

  useEffect(() => {
    if (!joinable || selectedRevision !== null) setShowJoin(false)
  }, [joinable, selectedRevision])

  const confirmJoin = useCallback(() => {
    if (!joinable || !availableJoinColors.includes(selectedJoinColor)) return
    setShowJoin(false)
    const color = selectedJoinColor
    void run(async () => {
      try {
        return await api.join(gameId, color)
      } catch (caught) {
        // 409 already reloads in run(); also refresh on 400 (e.g. GAME_IS_FULL or WITHDRAWN_PLAYER_COLOR_MISMATCH).
        if (caught instanceof ApiError && caught.status !== 409 && caught.status !== 401) await reload()
        throw caught
      }
    })
  }, [availableJoinColors, gameId, joinable, reload, run, selectedJoinColor])

  if (tableClosed) {
    return (
      <>
        <p role="alert">This table is gone. It was deleted, or nothing happened at it for an hour.</p>
        <p><a href="/live">Back to the live games</a></p>
      </>
    )
  }

  if (view === null) {
    return (
      <>
        {error !== null && <div className="error">{error}</div>}
        <p className="muted">Loading the game …</p>
      </>
    )
  }

  const replaying = selectedRevision !== null && historical !== null
  const displayedView = replaying ? historical.view : view
  // An ended game is read-only for everyone except the admin role, which the
  // server also enforces. Judged on the live game: a replayed revision of an
  // ended game was still active when it was recorded.
  const locked = !view.active && player?.role !== 'admin'
  const interactionBusy = busy || replaying || locked
  const you = displayedView.you
  const movementPlayer = you
  const movementForbidden = you === null ? [] : brandenburgForbiddenCells(displayedView.brandenburgZones, you.playerId)
  // The Russians' sacrifice: what each other player's city offers, while the viewer is in Movement and has not used it this turn
  const stealableByColour: Record<string, readonly string[]> = {}
  if (you !== null && you.civilization?.name === 'Russians' && currentPhaseOf(displayedView) === 'MOVEMENT' && !usedSacrificeIn(you, displayedView.activeTurn?.turnNumber ?? 0)) {
    for (const other of displayedView.opponents) {
      const techs = other.color === null ? [] : stealableTechNames(other.revealedTechs, you)
      if (techs.length > 0 && other.color !== null) stealableByColour[other.color.toLowerCase()] = techs
    }
  }
  const activePlayer = activePlayerOf(displayedView)
  const chatAuthors = chatAuthorsOf(displayedView)
  const buildPlan = buildFlow.plan
  const buildPickSquares: PickSquares | undefined =
    buildPlan === null
      ? undefined
      : {
          itemLabel: buildPlan.label,
          cells: buildPlan.squares,
          selected: buildPlan.target,
          onPick: buildFlow.pick,
          onCancel: buildFlow.clear,
        }
  const cardPickSquares: PickSquares | undefined =
    mapPick === null || mapPick.gameId !== gameId
      ? undefined
      : {
          itemLabel: mapPick.title,
          cells: mapPick.cells,
          selected: null,
          onPick: (cell) => settleMapPick(cell),
          onCancel: () => settleMapPick(null),
          ...(mapPick.describeCell === undefined ? {} : { describeCell: mapPick.describeCell }),
          ...(mapPick.placed === undefined ? {} : { placed: mapPick.placed }),
        }
  const pickSquares = cardPickSquares ?? buildPickSquares

  // An ended game has nobody on turn: the title names the winner, and the
  // turn chips and the progress strip, which describe whose move it is, go.
  const ended = !displayedView.active

  return (
    <MapPickerContext.Provider value={mapPicker}>
      <>
      {showEndGame && menuActions !== null && menuActions.canEnd && (
        <EndGameDialog
          players={menuActions.endPlayers}
          busy={menuActions.endDisabled}
          vote={menuActions.endByVote === true}
          onClose={() => setShowEndGame(false)}
          onConfirm={(winner) => {
            setShowEndGame(false)
            menuActions.onEnd(winner)
          }}
        />
      )}
      {showJoin && joinable && player !== null && !replaying && (
        <JoinGameDialog
          gameName={view.name}
          houseRules={view.houseRules ?? []}
          pace={isGamePace(view.pace) ? view.pace : null}
          unrated={view.unrated === true}
          availableColors={availableJoinColors}
          selectedColor={selectedJoinColor}
          busy={busy}
          returnFocusTo={joinButtonRef}
          onSelectColor={setJoinColor}
          onClose={() => setShowJoin(false)}
          onConfirm={confirmJoin}
        />
      )}
      <div className="panel">
        <div className="row" style={{ alignItems: 'baseline' }}>
          {/* Civ, then colour, then the name in the title: who is up (the
              player furthest behind, the turn holder in a tie), not who is
              looking. They wrap above the title on a phone. */}
          {!ended && activePlayer !== undefined && <PlayerChips player={activePlayer} />}
          <h1 style={{ margin: 0 }}>
            {ended
              ? gameEndedTitle(displayedView.winner)
              : turnTitle(displayedView.activeTurn, you?.username)}
          </h1>
          <span className="muted" style={{ fontSize: '0.9rem' }}>{displayedView.name}</span>
          {isGamePace(displayedView.pace) && <PaceBadge pace={displayedView.pace} />}
          {displayedView.vsComputer === true
            ? <span className="tag" role="status">{computer.playing ? 'The computer is playing …' : (isLocalGame(gameId) ? 'On this device · ' : '') + computerGameLabel(displayedView.computerLevel)}</span>
            : displayedView.unrated === true && <span className="tag">Unrated</span>}
          {displayedView.vsComputer === true && isLocalGame(gameId) && (
            <HelpHint label="Where this game is saved">
              <p>This game runs in your browser and is saved only on this device.</p>
              <p>
                You will not find it on another device or in another browser, also when you sign in with the same account.
                Clearing the site data removes it.
              </p>
            </HelpHint>
          )}
          {computer.stopped && (
            <button type="button" className="small info" onClick={computer.retry}>Let the computer try again</button>
          )}
          {ended && displayedView.winner !== null && <span className="tag">ended</span>}
          <span style={{ flex: 1 }} />
          {view?.live === true && view.active && view.you !== null && <AlertSoundSwitch />}
          {displayedView.live === true ? <span className="tag">Live game</span> : (
            <AutoRefreshSwitch
              on={autoRefresh}
              seconds={AUTO_REFRESH_MS / 1000}
              onToggle={() => setAutoRefresh((v) => !v)}
            />
          )}
          {joinable && player !== null && (
            <button
              ref={joinButtonRef}
              type="button"
              className="small good"
              disabled={busy || replaying}
              onClick={() => {
                setJoinColor(selectedJoinColor)
                setShowJoin(true)
              }}
            >
              Join
            </button>
          )}
          {joinable && player === null && onSignIn !== undefined && (
            <button
              type="button"
              className="small good"
              disabled={busy || replaying}
              onClick={onSignIn}
            >
              Sign in to join
            </button>
          )}
          {isLocalGame(gameId) && <SaveGameButton gameId={gameId} />}
          {displayedView.vsComputer === true && !ended && <ComputerSpeedSelect />}
          {/* A shortcut to the menu's End game: players missed it in the hamburger menu. */}
          {menuActions !== null && menuActions.canEnd && (
            <button
              type="button"
              className="small danger"
              disabled={menuActions.endDisabled}
              onClick={() => setShowEndGame(true)}
            >
              End game
            </button>
          )}
        </div>

        {!ended && <PhaseSummary view={displayedView} />}
        {/* Before the first turn nobody has anything to have done */}
        {!ended && displayedView.activeTurn !== null && <TurnStatusStrip view={displayedView} />}
        <MilitaryVictoryBanner view={displayedView} />
        {(() => {
          const waiting = (displayedView.you?.lootClaims ?? []).filter((claim) => claim.open)
          return waiting.length === 0 ? null : (
            <p role="status" className="assisted-warning loot-waiting">
              You have loot to take from {waiting.map((claim) => claim.loser).join(' and ')}: it is in Your cards.
            </p>
          )
        })()}

        {you === null && (
          <div className="row" style={{ marginTop: '0.6rem' }}>
            <span className="muted">Watching (not a player)</span>
          </div>
        )}

        <PageShortcuts actions={hasActionsPanel(displayedView)} />
      </div>

      {!replaying && (
        <LivePanel
          view={view}
          skewMs={serverSkewRef.current}
          signedIn={player !== null}
          busy={busy}
          onReady={onLiveReady}
          onRefuse={onLiveRefuse}
          onExpired={onLiveExpired}
          onAnswer={onLiveAnswer}
          onKick={onLiveKick}
          {...(onOpenGame === undefined ? {} : { onOpenGame })}
          onKickExpired={onLiveKickExpired}
        />
      )}

      {/* A game against the computer has its log here, with the replay buttons in it (issue #512) */}
      {(() => {
        const bar = (
      <GlobalReplayBar
        inLog={displayedView.vsComputer === true}
        revisions={revisions}
        selectedRevision={selectedRevision}
        busy={busy}
        onRevision={(revision) => void showRevision(revision)}
        onLive={() => {
          void (async () => {
            setBusy(true)
            await refreshBeforeLive(reload, () => {
              setSelectedRevision(null)
              setHistorical(null)
            })
            setBusy(false)
          })()
        }}
      />)
        return displayedView.vsComputer !== true ? bar : (
          <LogPanel
            gameId={gameId}
            busy={busy || locked}
            readOnly={replaying || locked}
            run={run}
            reloadCount={reloadCount}
            historical={historical}
            view={displayedView}
            controls={bar}
          />
        )
      })()}

      {/* The page runs: header and summary, the board, Your actions (End turn, the card
          buttons, a waiting choice and the viewer's own cities), Your cards, then the
          rest. The board has the whole content width at every size. */}
      {/* One bar at a time: a refused Build's note would otherwise lie under the card's question */}
      {cardPickSquares === undefined && (
        <BuildBar gameId={gameId} view={displayedView} flow={buildFlow} busy={interactionBusy} run={run} />
      )}

      {/* A card waiting for a square says so: a second question (where the figures go) otherwise looks like nothing happened */}
      {placingGreatPerson === null && cardPickSquares !== undefined && cardPickSquares.cells.length > 0 && (
        <div className="build-bar" role="group" aria-label="Pick a square">
          <p className="build-bar-title" role="status">Tap a marked square: {cardPickSquares.itemLabel}</p>
          <div className="build-bar-buttons">
            <button type="button" onClick={() => settleMapPick(null)}>Cancel selection</button>
          </div>
        </div>
      )}
      {placingGreatPerson !== null && mapPick !== null && (
        <div className="build-bar" role="group" aria-label="Place great person">
          <p>Place your {placingGreatPerson.label} great person: tap a highlighted square.</p>
          <div className="build-bar-buttons">
            <button type="button" onClick={() => mapPicker.cancel()}>
              Keep in player area
            </button>
          </div>
        </div>
      )}

      <BoardView
        gameId={gameId}
        board={displayedView.board}
        numOfPlayers={displayedView.numOfPlayers}
        areas={displayedView.boardAreas}
        blockadedPieceIds={displayedView.blockadedPieceIds}
        busy={interactionBusy}
        readOnly={displayedView.you === null || replaying || locked}
        showReadOnlyOutline={replaying || locked}
        readOnlyReason={displayedView.you === null ? 'Viewing — only players can change the board.' : undefined}
        youId={you?.playerId ?? null}
        viewerCivilization={you?.civilization?.name ?? null}
        viewerColor={you?.color ?? null}
        movementPlayer={movementPlayer}
        movementTurn={displayedView.activeTurn?.turnNumber ?? null}
        battleId={displayedView.battle?.id ?? null}
        stealableByColour={stealableByColour}
        movementLocks={displayedView.communismLocks}
        movementForbidden={movementForbidden}
        movementOverlay={currentPhaseOf(displayedView) === 'MOVEMENT'}
        {...(cardRoute !== null && cardRoute.gameId === gameId && !replaying ? { cardRoute } : {})}
        repositionFigures={you?.repositionableFigures ?? []}
        outOfTurnQuestion={notYourTurnQuestion(displayedView)}
        {...(usesTileChoice({ ...displayedView, houseRules: displayedView.houseRules ?? [] }) ? { tileChoice: { mayExplore: isOwnMovement(displayedView) } } : {})}
        {...(pickSquares === undefined ? {} : { pickSquares })}
        {...(replaying ? {} : { computerPieceIds })}
        statusSidebar={
          <PlayerStatusSidebar
            gameId={gameId}
            view={displayedView}
            busy={interactionBusy}
            readOnly={displayedView.you === null || replaying || locked}
            run={run}
          />
        }
        run={run}
      />

      <PhaseActionsPanel
        gameId={gameId}
        view={displayedView}
        busy={interactionBusy}
        readOnly={displayedView.you === null || replaying || locked}
        run={run}
        build={buildFlow}
        reloadCount={reloadCount}
        historical={historical}
      />

      <PanelStack>
        {/* Your cards sit directly under Your actions; the log and the revealed feed are last. */}
        <HandPanel gameId={gameId} busy={interactionBusy} run={run} view={displayedView} replaying={replaying} />
        <DrawPanel gameId={gameId} busy={interactionBusy} run={run} view={displayedView} />
        {/* The pyramids to read, without going to Research; research itself stays there */}
        {hasActionsPanel(displayedView) && (
          <TechPanel gameId={gameId} busy={interactionBusy} run={run} view={displayedView} reloadCount={reloadCount} historical={historical} copy />
        )}
        {/* The tech content lives in the Research tab of Your actions. A viewer without
            that panel (a spectator, or a player with nothing to act on) still gets the
            public tech pyramids here, as a panel with its own heading. */}
        {!hasActionsPanel(displayedView) && (
          <TechPanel gameId={gameId} busy={interactionBusy} run={run} view={displayedView} reloadCount={reloadCount} historical={historical} standalone />
        )}
        {/* The chat routes need a signed-in player */}
        {player !== null && (
          <ChatOrdersPanel
            gameId={gameId}
            view={displayedView}
            busy={busy}
            readOnly={replaying || locked}
            replaying={replaying}
            run={run}
            reloadCount={reloadCount}
            autoRefresh={autoRefresh || livePolling}
            announced={chatNews}
            {...(livePolling && socketUp ? { refreshMs: LIVE_CONNECTED_MS } : {})}
            isAdmin={player?.role === 'admin'}
            authors={chatAuthors}
          />
        )}
        {/* Public to everyone, spectators included; absent for a standard game */}
        <HouseRulesPanel rules={displayedView.houseRules ?? []} />
        <OpponentHandPanel opponents={displayedView.opponents} />
        <BattlePanel
          gameId={gameId}
          busy={interactionBusy}
          run={run}
          view={displayedView}
          readOnly={displayedView.you === null || replaying || locked}
        />
        <SocialPolicyPanel
          gameId={gameId}
          busy={interactionBusy}
          run={run}
          view={displayedView}
          reloadCount={reloadCount}
          historical={historical}
          readOnly={displayedView.you === null || replaying || locked}
        />
        <CoinsPanel
          gameId={gameId}
          view={displayedView}
          busy={interactionBusy}
          readOnly={displayedView.you === null || replaying || locked}
          run={run}
        />
        <WondersPanel
          gameId={gameId}
          view={displayedView}
          busy={interactionBusy}
          readOnly={displayedView.you === null || replaying || locked}
          run={run}
        />
        {displayedView.vsComputer !== true && (
          <LogPanel
            gameId={gameId}
            busy={busy || locked}
            readOnly={replaying || locked}
            run={run}
            reloadCount={reloadCount}
            historical={historical}
            view={displayedView}
          />
        )}
        <RevealedPanel gameId={gameId} reloadCount={reloadCount} historical={historical} />
      </PanelStack>
      </>
    </MapPickerContext.Provider>
  )
}

// ---------------------------------------------------------------------------

/**
 * The line a revision shows when a game ended with a named winner: only the
 * winner, without a `System: ` prefix and without the actor (the admin who
 * pressed End game). Two forms are recognised, both anchored on the whole
 * description:
 *
 * - `<winner> won the game! Congratulations!`, what the server writes now;
 * - `System: <winner> won the game! Congratulations! · System: <admin> Ended
 *   this game`, what revisions stored earlier hold (the two log lines joined).
 *
 * `null` for any other description, so one that merely ends with the winner
 * text (`Ended this game · cash won the game! Congratulations!`) keeps its actor.
 */
export const winnerOnlyLine = (description: string): string | null => {
  // The winner name may not contain the joining " · ", or a description that
  // starts with another line would be read as a winner name.
  const match = /^(?:System: )?([^·]+? won the game! Congratulations!)(?: · System: [^·]+ Ended this game)?$/.exec(description)
  return match?.[1] ?? null
}

export function GlobalReplayBar({
  revisions,
  selectedRevision,
  busy,
  onRevision,
  onLive,
  inLog = false,
}: {
  /** Inside the log, which shows the lines itself: only the buttons. */
  readonly inLog?: boolean
  readonly revisions: readonly GameRevisionSummary[]
  readonly selectedRevision: number | null
  readonly busy: boolean
  readonly onRevision: (revision: number) => void
  readonly onLive: () => void
}): React.JSX.Element | null {
  if (revisions.length === 0) return null
  const selectedIndex = selectedRevision === null
    ? revisions.length - 1
    : revisions.findIndex((entry) => entry.revision === selectedRevision)
  const current = revisions[Math.max(0, selectedIndex)]
  const winnerLine = current === undefined ? null : winnerOnlyLine(current.publicDescription)
  const hasNewer = selectedRevision !== null && selectedIndex < revisions.length - 1
  const canGoBack = selectedIndex > 0
  const canGoForward = selectedRevision !== null && selectedIndex >= 0 && selectedIndex < revisions.length - 1

  return (
    <div className={inLog ? 'replay-bar' : 'panel replay-bar global-replay-bar'} aria-label="Game revision history">
      <button
        className="small"
        disabled={busy || !canGoBack}
        onClick={() => {
          const previous = revisions[selectedIndex - 1]
          if (previous !== undefined) onRevision(previous.revision)
        }}
      >
        ◀ Back
      </button>
      <button
        className="small"
        disabled={busy || !canGoForward}
        onClick={() => {
          const next = revisions[selectedIndex + 1]
          if (next !== undefined) onRevision(next.revision)
        }}
      >
        Forward ▶
      </button>
      {/* At the present there is nowhere to go back to, so the word is there once, as where you are */}
      {selectedRevision === null
        ? <span className="tag turn">Live</span>
        : (
          <>
            <button className="small primary" disabled={busy} onClick={onLive}>
              Live
            </button>
            <span className="tag">{`Revision ${selectedRevision}`}</span>
          </>
        )}
      {hasNewer && <span className="tag revealed">Newer revisions available</span>}
      {!inLog && (
        <span className="muted replay-what">
          {winnerLine ?? current?.publicDescription ?? ''}
          {current !== undefined && winnerLine === null && ` — ${current.actor.username}`}
        </span>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------

/**
 * The green toast's text: the player's own log line for what they just did, with
 * their username spoken as "you". Asking can fail (the connection, a spectator);
 * the action itself went through, so then it is "Done".
 */
async function confirmationFor(gameId: string, revisionBefore: number, viewerName: string | null): Promise<string> {
  if (viewerName === null || revisionBefore < 0) return confirmationText([])
  try {
    return confirmationText((await api.confirmation(gameId, revisionBefore)).lines, viewerName)
  } catch {
    return confirmationText([])
  }
}

/**
 * `playsOn: false` marks a request that is not play (an answer to the cancellation question, a vote or a request to undo, a
 * cancellation, a trade offer or the typed trade total): it never triggers the warning that playing on, without answering, counts as keeping what was played.
 */
export interface RunOptions {
  readonly playsOn?: boolean
}
export type Run = (action: () => Promise<PlayerView | unknown>, options?: RunOptions) => Promise<void>

interface PanelProps {
  readonly gameId: string
  readonly busy: boolean
  readonly run: Run
  readonly view: PlayerView
}

const CULTURE_SHEETS: ReadonlySet<SheetName> = new Set<SheetName>(['CULTURE_1', 'CULTURE_2', 'CULTURE_3'])

/** 1, 2 or 3 for a culture deck, `null` for any other. */
function cultureLevelOf(sheet: SheetName): 1 | 2 | 3 | null {
  return sheet === 'CULTURE_1' ? 1 : sheet === 'CULTURE_2' ? 2 : sheet === 'CULTURE_3' ? 3 : null
}

/** The culture level of the space the viewer's leader marker stands on (Start counts as 1), or `null` with no marker. */
function cultureMarkerSheetLevel(view: PlayerView): 1 | 2 | 3 | null {
  const step = view.you?.cultureMarkerLevel
  if (step === null || step === undefined) return null
  return step <= 7 ? 1 : step <= 14 ? 2 : 3
}

export const cultureLevelQuestion = (drawn: number, marker: number): string =>
  `Your leader marker is on culture level ${marker}, but you are drawing a culture ${'I'.repeat(drawn)} card. Are you sure?`

function cultureHandQuestion(view: PlayerView): string {
  const size = view.you?.stats?.cultureHandSize ?? 0
  return `Your culture hand is over its size of ${size}. You should discard down or increase your culture hand size before you receive another culture card. Draw anyway?`
}

/** The viewer holds more culture cards than the culture hand size. */
function cultureHandIsOver(view: PlayerView): boolean {
  const size = view.you?.stats?.cultureHandSize
  if (size === undefined) return false
  const held = (view.you?.items ?? []).filter((item) => CULTURE_SHEETS.has(item.sheetName)).length
  return held > size
}

/** Discard only moves a card to the discard pile: it does not use it, and a Great Person that was killed is not used either. */
export const greatPersonDiscardQuestion = (name: string): string =>
  `Discard does not use ${name}'s effect. To use the card, press Play in Your actions. Discard it anyway (for example because it was killed)?`

/** Whether the viewer holds the turn in their Movement phase: the only time the tile choice rule lets them explore. */
function isOwnMovement(view: PlayerView): boolean {
  const turn = view.activeTurn
  return view.you !== null && turn?.playerId === view.you.playerId && turn.phase === 'MOVEMENT' && turn.stage !== 'setup'
}

function DrawPanel({ gameId, busy, run, view }: PanelProps): React.JSX.Element {
  // There is no baton, so the panel is never disabled for turn reasons. Out of
  // turn the player is asked first, and the server hears `confirmedOutOfTurn`
  // only after a yes. It still refuses without it.
  const question = outOfTurnQuestion(view)
  const canDraw = view.you !== null
  const handOver = cultureHandIsOver(view)
  // A hut or village: when tokens lie on the board the player says which one the draw is from
  const [choosing, setChoosing] = useState<SheetName | null>(null)
  const tokensOf = (sheet: SheetName) =>
    sheet === 'HUTS' || sheet === 'VILLAGES' ? (view.drawTokens ?? []).filter((token) => token.sheet === sheet) : []
  const request = (sheet: SheetName): void => {
    if (tokensOf(sheet).length > 0) setChoosing(sheet)
    else draw(sheet)
  }
  const draw = (sheet: SheetName, token?: DrawToken): void => {
    setChoosing(null)
    // Each warning is its own question; a no to any of them draws nothing.
    if (question !== null && !window.confirm(question)) return
    const level = cultureLevelOf(sheet)
    const markerLevel = cultureMarkerSheetLevel(view)
    if (level !== null && handOver && !window.confirm(cultureHandQuestion(view))) return
    if (
      level !== null &&
      markerLevel !== null &&
      level !== markerLevel &&
      !window.confirm(cultureLevelQuestion(level, markerLevel))
    ) {
      return
    }
    if (token !== undefined) {
      void run(() => api.draw(gameId, sheet, question !== null, undefined, token))
      return
    }
    const confirmedOverLimit = level !== null && handOver
    if (confirmedOverLimit) {
      void run(() => api.draw(gameId, sheet, question !== null, true))
    } else if (question === null) {
      void run(() => api.draw(gameId, sheet))
    } else {
      void run(() => api.draw(gameId, sheet, true))
    }
  }
  return (
    <CollapsiblePanel id="draw" title="Draw" defaultOpen>
      <p className="muted" style={{ marginTop: 0 }}>
        {view.you === null
          ? 'Only players can draw.'
          : question === null
            ? 'It is your turn.'
            : 'It is not your turn. You will be asked before you draw.'}
      </p>
      {handOver && (
        <p role="status" className="assisted-warning">
          Your culture hand is over its size. Drawing a culture card asks first.
        </p>
      )}
      <div className="row">
        {DRAWABLE.map(({ sheet, label }) => (
          <button
            key={sheet}
            className="small"
            disabled={busy || !canDraw}
            onClick={() => request(sheet)}
          >
            {label}
          </button>
        ))}
      </div>
      {choosing !== null && (
        <div role="group" aria-label={`Draw a ${choosing === 'VILLAGES' ? 'village' : 'hut'} from`} className="row" style={{ marginTop: '0.5rem' }}>
          <span className="muted">{choosing === 'VILLAGES' ? 'Village' : 'Hut'} from:</span>
          {tokensOf(choosing).map((token) => (
            <button
              key={token.pieceId}
              className="small"
              disabled={busy}
              title="You get what lies under this token. The token stays where it is: move it yourself"
              onClick={() => draw(choosing, { fromPieceId: token.pieceId })}
            >
              {token.label}
            </button>
          ))}
          <button className="small" disabled={busy} onClick={() => draw(choosing)}>
            Random {choosing === 'VILLAGES' ? 'village' : 'hut'} (not from a token)
          </button>
          <button className="small" onClick={() => setChoosing(null)}>
            Cancel
          </button>
        </div>
      )}
    </CollapsiblePanel>
  )
}

/**
 * Ordered by kind (Civilizations, Items, Great Persons, Units, Tiles, Culture
 * Cards, Huts, Villages), matching old-civ-web's `UserItemController` — see
 * `itemBuckets.ts`. The cards flow as one continuous grid with no heading per
 * kind, so a short group (one Civ card) does not leave a row of empty space
 * beside it. Issue #190 grouped the Revealed/Discarded panel instead of this
 * one; the human asked for that to be reverted and the grouping moved here.
 */
function HandPanel({ gameId, busy, run, view, replaying }: PanelProps & { readonly replaying: boolean }): React.JSX.Element {
  const items = view.you?.items ?? []
  const opponents = view.opponents
  const blockadedTypes = view.you?.blockadedGreatPersonTypes ?? []
  const cultureHeld = items.filter(
    (item) => item.kind === 'cultureI' || item.kind === 'cultureII' || item.kind === 'cultureIII',
  ).length
  const cultureSize = view.you?.stats?.cultureHandSize
  // A civilization to choose is in the hand: show it, whatever tab or collapsed state was left from an earlier game.
  // Not for an earlier revision being looked at, where nothing can be chosen
  const choosingCiv = !replaying && items.some((item) => item.kind === 'civ')
  useEffect(() => {
    if (!choosingCiv) return undefined
    // The tabs register after the first render
    const timer = window.setTimeout(() => showPanel('hand'), 0)
    return () => window.clearTimeout(timer)
  }, [choosingCiv])

  return (
    <CollapsiblePanel id="hand" title={`Your hand (${items.length})`} defaultOpen>
      {cultureSize !== undefined && cultureHeld > cultureSize && (
        <p role="status" className="assisted-warning culture-hand-warning">
          Culture hand limit: you hold {cultureHeld} culture cards, over your culture hand size
          of {cultureSize}. Discard down to {cultureSize} or increase your culture hand size
          before you can advance, draw or receive another culture card.
        </p>
      )}
      {/* The winner takes loot in Your actions; only a page without that panel (a spectator) reads the public line here */}
      {!hasActionsPanel(view) && <LootPanel gameId={gameId} view={view} busy={busy} run={run} noticesOnly />}
      <GreatPersonDiscardControls
        items={items}
        busy={busy}
        onDiscard={(type) => void run(() => api.discardGreatPerson(gameId, type))}
      />
      {items.length === 0 && <p className="muted">Empty.</p>}
      <ul className="card-grid scroll">
        {groupByOldClientBucket(items, (item) => item).flatMap((group) =>
          group.entries.map((item) => (
            <HandItem
              key={item.id}
              item={item}
              gameId={gameId}
              busy={busy}
              run={run}
              opponents={opponents}
              blockaded={item.kind === 'greatperson' && greatPersonCardBlockaded(item, blockadedTypes)}
              view={view}
              playable={view.you?.playableCards?.find((card) => card.itemId === item.id)}
            />
          )),
        )}
      </ul>
    </CollapsiblePanel>
  )
}

/** The name the banner gives a player: the viewer's own, an opponent's, or the id when neither is known. */
const nameOfPlayer = (view: PlayerView, playerId: string): string =>
  view.you?.playerId === playerId ? view.you.username : (view.opponents.find((opponent) => opponent.playerId === playerId)?.username ?? playerId)

/**
 * What End battle asks first. When the totals as they stand take a capital it says so, as that ends the game for everybody and
 * nobody but an admin can take it back.
 */
export function endBattleQuestion(
  summaries: readonly BattleSideSummary[],
  pieces: readonly { readonly id: string; readonly assetId: string }[],
): string {
  const both = summaries.filter((side) => side.kind === 'player').length === 2
  const barbarians = summaries.some((side) => side.kind === 'barbarians')
  const cards = `${both ? 'Both battlehands, killed units included, are' : 'The battlehand, killed units included, is'} revealed in the log, and the killed units' cards${barbarians ? ' and the barbarians' : ''} are discarded.`
  const winner = battleWinner(summaries)
  const defence = summaries.find((side) => side.side === 'defender')?.cityDefence ?? null
  const city = defence === null ? undefined : pieces.find((piece) => piece.id === defence.cityPieceId)
  if (!both || winner?.side !== 'attacker' || city === undefined || !isCapital(city)) return `End the battle? ${cards}`
  return `End the battle and the game? As it stands, ${winner.label} takes ${defence?.cityLabel ?? 'the capital'} and wins by a military victory. The game ends for everybody, and this cannot be undone. ${cards}`
}

/**
 * The attacker who beat a defended capital has won the game by a military victory, which ends it. A game from before that rule
 * (2026-12-25) can still be on after one: then the line says that the players end it. Nothing is shown otherwise.
 */
export function MilitaryVictoryBanner({ view }: { readonly view: PlayerView }): React.JSX.Element | null {
  const winnerId = view.lastBattle?.militaryVictory
  if (winnerId === undefined) return null
  return (
    <p role="status" className="assisted-warning military-victory" style={{ fontWeight: 600 }}>
      {nameOfPlayer(view, winnerId)} won by a military victory: the capital was taken. There is no loot{view.active ? '; end the game from the game menu' : ''}.
    </p>
  )
}

/**
 * Offers a random discard only for a Great Person type the viewer holds two or
 * more of; with exactly one there is no choice to make, so the ordinary
 * per-card discard covers it (the human's rule — see the task brief). Built
 * from the viewer's own hand only.
 */
export function GreatPersonDiscardControls({
  items,
  busy,
  onDiscard,
}: {
  readonly items: readonly Item[]
  readonly busy: boolean
  readonly onDiscard: (type: string) => void
}): React.JSX.Element | null {
  const counts = new Map<string, number>()
  for (const item of items) {
    if (item.kind === 'greatperson' && item.type !== null) {
      counts.set(item.type, (counts.get(item.type) ?? 0) + 1)
    }
  }
  const duplicates = [...counts]
    .filter(([, count]) => count >= 2)
    .map(([type]) => type)

  if (duplicates.length === 0) return null

  return (
    <section aria-label="Discard a great person" style={{ marginBottom: '1rem' }}>
      <h3 style={{ marginTop: 0 }}>Discard a great person</h3>
      <p className="muted">
        You hold more than one of a type, so which card is lost is random. Discard one:
      </p>
      <div className="row">
        {duplicates.map((type) => (
          <button
            key={type}
            className="small danger"
            disabled={busy}
            onClick={() => onDiscard(type)}
          >
            Discard random {type}
          </button>
        ))}
      </div>
    </section>
  )
}

export function HandItem({
  item,
  gameId,
  busy,
  run,
  opponents,
  blockaded = false,
  view,
  playable,
}: {
  readonly item: Item
  readonly gameId: string
  readonly busy: boolean
  readonly run: Run
  readonly opponents: PlayerView['opponents']
  /** The viewer's view, for the revision of a card play. Without it the card has no Play button. */
  readonly view?: PlayerView | undefined
  /** The engine's answer for this card when it can be played at some time. */
  readonly playable?: PlayableCard | undefined
  /**
   * Every token of this Great Person type that you have on the map is
   * blockaded (issue #241). A marker only: the card stays usable here, since
   * the game does not track what it does.
   */
  readonly blockaded?: boolean
}): React.JSX.Element {
  // A culture card with a Play button is played, not shown: revealing it is never needed (human, 2026-12-09)
  const culture = item.kind === 'cultureI' || item.kind === 'cultureII' || item.kind === 'cultureIII'
  const playsFromHand = playable !== undefined && view !== undefined
  return (
    <ItemCard
      item={item}
      id={handItemId(item.id)}
      tabIndex={-1}
      {...(blockaded ? { className: 'card-blockaded' } : {})}
    >
      <span className={item.hidden ? 'tag hidden' : 'tag revealed'}>
        {item.hidden ? 'only you' : 'published'}
      </span>
      {blockaded && (
        <span
          className="tag blockaded"
          title="Every token of this type you have on the map is blockaded by an enemy figure"
        >
          Blockaded
        </span>
      )}
      {item.hidden && !(culture && playsFromHand) && (
        <button
          className={item.kind === 'civ' ? 'small success' : 'small'}
          disabled={busy}
          onClick={() => void run(() => api.revealItem(gameId, item.sheetName, item.itemNumber))}
        >
          {item.kind === 'civ' ? 'Choose civ' : 'Reveal'}
        </button>
      )}
      <button
        className="small"
        disabled={busy}
        onClick={() => {
          if (item.kind === 'greatperson' && !window.confirm(greatPersonDiscardQuestion(itemName(item)))) return
          void run(() => api.discardItem(gameId, item.sheetName, item.itemNumber, itemName(item)))
        }}
      >
        Discard
      </button>
      <button
        className="small"
        disabled={busy}
        onClick={() => void run(() => api.itemBackToDeck(gameId, item.sheetName, itemName(item)))}
      >
        Back to deck
      </button>
      <GiveControl
        item={item}
        gameId={gameId}
        busy={busy}
        run={run}
        opponents={opponents}
      />
      {item.kind === 'greatperson' && item.name === 'Sir Isaac Newton' && (
        <PlaceGreatPersonControl item={item} gameId={gameId} busy={busy} run={run} />
      )}
      {playable !== undefined && view !== undefined && (
        <PlayCardControl card={playable} gameId={gameId} view={view} busy={busy} run={run} />
      )}
    </ItemCard>
  )
}

/**
 * "Place in tech pyramid" — Sir Isaac Newton's printed effect: *"Before
 * researching, you may place this card facedown in your tech pyramid as a
 * blank tech card of level IV or less. It remains in your tech pyramid for
 * the rest of the game, even if Newton dies."* New in this port, no
 * old-system equivalent — see the pyramid-reposition task brief. Deliberately
 * unvalidated: any pyramid row 1-5 is accepted, not just "level IV or less".
 */
function PlaceGreatPersonControl({
  item,
  gameId,
  busy,
  run,
}: {
  readonly item: Item
  readonly gameId: string
  readonly busy: boolean
  readonly run: Run
}): React.JSX.Element {
  const [slot, setSlot] = useState<1 | 2 | 3 | 4 | 5>(1)

  return (
    <span className="row">
      <select
        aria-label={`Pyramid row for ${itemName(item)}`}
        value={slot}
        disabled={busy}
        onChange={(event) => setSlot(Number(event.target.value) as 1 | 2 | 3 | 4 | 5)}
      >
        {[1, 2, 3, 4, 5].map((level) => (
          <option key={level} value={level}>
            Row {level}
          </option>
        ))}
      </select>
      <button
        className="small"
        disabled={busy}
        onClick={() => void run(() => api.placeGreatPersonInPyramid(gameId, item.id, slot))}
      >
        Place in tech pyramid
      </button>
    </span>
  )
}

/**
 * The "give to …" selector and Give button, shown only for the old `Tradable`
 * cards (Culture I/II/III, Hut, Village). The engine rejects every other kind
 * with `ITEM_NOT_FOUND`, so drawing the control for them only invited a failed
 * click — Great Person, Civ, City-state and the rest get no Give control.
 */
export function GiveControl({
  item,
  gameId,
  busy,
  run,
  opponents,
}: {
  readonly item: Item
  readonly gameId: string
  readonly busy: boolean
  readonly run: Run
  readonly opponents: PlayerView['opponents']
}): React.JSX.Element | null {
  const [target, setTarget] = useState('')

  if (!isTradable(item)) return null

  return (
    <>
      <select
        value={target}
        onChange={(event) => setTarget(event.target.value)}
        style={{ width: 'auto' }}
      >
        <option value="">give to …</option>
        {opponents.map((opponent) => (
          <option key={opponent.playerId} value={opponent.playerId}>
            {opponent.username}
          </option>
        ))}
      </select>
      <button
        className="small"
        disabled={busy || target === ''}
        onClick={() =>
          void run(() =>
            api.tradeItem(gameId, item.sheetName, item.itemNumber, itemName(item), target),
          )
        }
      >
        Give
      </button>
    </>
  )
}

interface BattlePanelProps extends PanelProps {
  /** A spectator, a replay or a locked game: show the battle but do not mutate it. */
  readonly readOnly?: boolean
}

/** The picker's value for "Save none": nothing is sent, so the engine saves no unit. */

export function BattlePanel({ gameId, busy, run, view, readOnly = false }: BattlePanelProps): React.JSX.Element {
  const [count, setCount] = useState(3)
  const battlehand = view.you?.battlehand ?? []
  const barbarians = view.you?.barbarians ?? []
  // A unit already placed in the arena is shown there, not in the hand — once
  // it is on the field it should disappear from the source list so it is
  // clear which units are still available to place (issue #68).
  const availableBattlehand = battlehand.filter((u) => !u.inBattle)
  const availableBarbarians = barbarians.filter((u) => !u.inBattle)
  // Whether the standalone (non-arena) "end battle" clean-up has anything to
  // do — clearing inBattle can only matter if a unit somehow still has it set
  // outside of an active arena (issue #68: this button stayed enabled with
  // nothing to end).
  const hasStandaloneInBattleUnit = (view.you?.items ?? []).some((item) => isUnit(item) && item.inBattle)
  const battle = view.battle
  const battleSummary = view.battleSummary ?? []
  /** A viewer without a seat has no battle of their own to act on. */
  const noMutations = readOnly || view.you === null
  // HP typed into a unit's field but not yet confirmed by the server. The
  // summary adds the difference so it follows the keystrokes (issue #216).
  const [healthDrafts, setHealthDrafts] = useState<Readonly<Record<string, number>>>({})
  const setHealthDraft = useCallback((unitId: string, value: number | null): void => {
    setHealthDrafts((current) => {
      if (value === null) {
        if (!(unitId in current)) return current
        const { [unitId]: _removed, ...rest } = current
        return rest
      }
      return current[unitId] === value ? current : { ...current, [unitId]: value }
    })
  }, [])
  const rev = view.rev ?? 0
  const myId = view.you?.playerId ?? ''
  // The side whose barbarians I move for: the defender of a village fight, the attacker of Roaming Horde. Those units come from the
  // barbarians list, not the battlehand, and are placed on that side
  const myBarbarianSide: BattleSideId | null = battle === null ? null : barbarianSideControlledBy(battle, myId)
  // Only who ended the last battle is sent, and only while it can be undone.
  const battleUndo = view.battleUndo ?? null
  const battleEnderName =
    view.opponents.find((o) => o.playerId === battleUndo?.endedBy)?.username ?? 'another player'
  // The ended battle's final arena stays on show until the next battle starts,
  // so the player who did not press End battle can still see how it ended.
  const lastBattle = view.lastBattle ?? null
  const [lastArenaHidden, setLastArenaHidden] = useState(false)
  useEffect(() => { if (battle !== null) setLastArenaHidden(false) }, [battle])

  const [opponentId, setOpponentId] = useState('')
  const [draggingUnitId, setDraggingUnitId] = useState<string | null>(null)
  // Mathematics, Ballistics and Animal Husbandry: the one assignment dialog that is open, for the battle it was opened in
  const [assigning, setAssigning] = useState<{ readonly tech: string; readonly battleId: string } | null>(null)
  const [draggingArenaUnitId, setDraggingArenaUnitId] = useState<string | null>(null)
  const [selectedBattlePiece, setSelectedBattlePiece] = useState<{
    readonly kind: 'hand' | 'arena'
    readonly id: string
  } | null>(null)
  const battleActionInFlightRef = useRef(false)
  const touchDragRef = useRef<{
    readonly unitId: string
    readonly pointerId: number
    readonly startX: number
    readonly startY: number
    moved: boolean
  } | null>(null)

  useEffect(() => {
    if (selectedBattlePiece === null) return
    const stillAvailable = selectedBattlePiece.kind === 'hand'
      ? battle !== null && (
          battle.attacker.playerId === myId || battle.defender.playerId === myId
        ) && (
          battlehand.some((unit) => unit.id === selectedBattlePiece.id && !unit.inBattle && myBarbarianSide === null) ||
          barbarians.some((unit) => unit.id === selectedBattlePiece.id && !unit.inBattle && myBarbarianSide !== null)
        )
      : battle !== null && battle.arena.some((unit) => unit.id === selectedBattlePiece.id && (
          unit.side === 'attacker' ? battle.attacker.playerId === myId : battle.defender.playerId === myId
        ))
    if (!stillAvailable) setSelectedBattlePiece(null)
  }, [battle, battlehand, barbarians, selectedBattlePiece])

  function handleDragStart(unitId: string): void {
    if (noMutations) return
    setDraggingArenaUnitId(null)
    setDraggingUnitId(unitId)
  }

  function handleArenaDragStart(e: React.DragEvent<HTMLLIElement>, arenaUnitId: string): void {
    if (noMutations) return
    e.dataTransfer.setData('text/plain', arenaUnitId)
    setDraggingUnitId(null)
    setDraggingArenaUnitId(arenaUnitId)
  }

  // A drop is the only place either state gets cleared on success; if the
  // browser drops the drag outside any slot (or the user hits Escape), no
  // drop event fires at all, so a dangling id would silently hijack the next
  // unrelated drag. Clear both on dragend regardless of where the drag ended.
  function handleDragEnd(): void {
    setDraggingUnitId(null)
    setDraggingArenaUnitId(null)
  }

  /** The only side a unit from my hand may be placed on: the barbarians' side for a barbarian unit, mine for the rest (#409). */
  const handPieceId = draggingUnitId ?? (selectedBattlePiece?.kind === 'hand' ? selectedBattlePiece.id : null)
  function sideForPlacing(unitId: string): BattleSideId | null {
    return barbarians.some((unit) => unit.id === unitId) ? myBarbarianSide : mySideInBattle
  }

  function placeInArena(unitId: string, side: BattleSideId, position: number): void {
    if (noMutations) return
    if (sideForPlacing(unitId) !== side) return
    const unit = battlehand.find((u) => u.id === unitId) ?? barbarians.find((u) => u.id === unitId)
    if (unit === undefined) return
    setSelectedBattlePiece(null)
    runBattleAction(() => api.placeUnitInArena(gameId, unitId, side, position, unit.attack, unit.health, rev))
  }

  function selectBattlePiece(kind: 'hand' | 'arena', id: string): void {
    if (noMutations || busy || battleActionInFlightRef.current) return
    setDraggingUnitId(null)
    setDraggingArenaUnitId(null)
    setSelectedBattlePiece({ kind, id })
  }

  function handleSlotClick(side: BattleSideId, position: number): void {
    if (noMutations || busy || battleActionInFlightRef.current || selectedBattlePiece === null) return
    if (selectedBattlePiece.kind === 'hand') {
      placeInArena(selectedBattlePiece.id, side, position)
      return
    }
    const arenaUnit = battle?.arena.find((unit) => unit.id === selectedBattlePiece.id)
    if (arenaUnit === undefined || !mySideInBattle || arenaUnit.side !== side || arenaUnit.side !== mySideInBattle) return
    setSelectedBattlePiece(null)
    runBattleAction(() => api.moveArenaUnit(gameId, arenaUnit.id, position, rev))
  }

  function runBattleAction(action: () => Promise<PlayerView | unknown>): Promise<void> {
    if (noMutations || busy || battleActionInFlightRef.current) return Promise.resolve()
    battleActionInFlightRef.current = true
    return run(async () => {
      try { return await action() } finally { battleActionInFlightRef.current = false }
    })
  }

  function handleArenaPointerDown(unitId: string, event: React.PointerEvent<HTMLLIElement>): void {
    if (noMutations || event.isPrimary === false || (event.button !== undefined && event.button !== 0) || event.pointerType === 'mouse' || busy || battleActionInFlightRef.current) return
    if (touchDragRef.current !== null) return
    if (selectedBattlePiece?.kind !== 'arena' || selectedBattlePiece.id !== unitId) return
    if ((event.target as HTMLElement).closest('button, input, select, textarea') !== null) return
    event.currentTarget.setPointerCapture(event.pointerId)
    touchDragRef.current = {
      unitId,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    }
  }

  function handleArenaPointerMove(event: React.PointerEvent<HTMLLIElement>): void {
    const drag = touchDragRef.current
    if (drag === null || drag.pointerId !== event.pointerId) return
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) <= 6) return
    drag.moved = true
    event.preventDefault()
  }

  function finishArenaPointerDrag(event: React.PointerEvent<HTMLLIElement>, cancelled: boolean): void {
    const drag = touchDragRef.current
    if (drag === null || drag.pointerId !== event.pointerId) return
    touchDragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    if (cancelled || !drag.moved) return
    event.preventDefault()
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-arena-slot]')
    const side = target?.dataset['arenaSide']
    const position = target?.dataset['arenaPosition']
    if ((side !== 'attacker' && side !== 'defender') || position === undefined) return
    handleSlotClick(side, Number(position))
  }

  function handleDropOnArena(side: BattleSideId, position: number): void {
    if (noMutations) return
    if (draggingArenaUnitId !== null) {
      const arenaUnitId = draggingArenaUnitId
      setDraggingArenaUnitId(null)
      // Dropping on the other side's row is not a legal move — a unit can
      // only be repositioned within its own side.
      const draggedUnit = battle?.arena.find((u) => u.id === arenaUnitId)
      if (draggedUnit === undefined || draggedUnit.side !== side) return
      runBattleAction(() => api.moveArenaUnit(gameId, arenaUnitId, position, rev))
      return
    }
    if (draggingUnitId === null) return
    if (sideForPlacing(draggingUnitId) !== side) { setDraggingUnitId(null); return }
    placeInArena(draggingUnitId, side, position)
    setDraggingUnitId(null)
  }

  const attackerUnits = battle?.arena.filter((u) => u.side === 'attacker') ?? []
  const defenderUnits = battle?.arena.filter((u) => u.side === 'defender') ?? []
  const maxPositions = Math.max(
    attackerUnits.reduce((m, u) => Math.max(m, u.position), -1),
    defenderUnits.reduce((m, u) => Math.max(m, u.position), -1),
    -1,
  )

  // Which side am I on?
  const mySideInBattle: BattleSideId | null = battle
    ? battle.attacker.playerId === myId
      ? 'attacker'
      : battle.defender.playerId === myId
        ? 'defender'
        : null
    : null

  // Battle Great Persons I can play now, and Sun Tzu's pass once per battle (a barbarian controller is no combatant)
  const myCombatant = battle !== null && mySideInBattle !== null && battle[mySideInBattle].kind === 'player'
  // Gustavus Adolphus is played before the battle, on the units drawn for it, and Florence Nightingale also right after one (the
  // ended battle's final arena), so both are listed with no battle on too. The free-unit culture cards (Duty and Honor, Nationalism,
  // Patriotism) are ready only in a battle the player fights, so they come with the others
  const battleCards = (view.you?.playableCards ?? []).filter(
    (card) =>
      card.timings.includes('BATTLE') &&
      card.status === 'ready' &&
      (myCombatant || (battle === null && (card.gustavus != null || card.name === NIGHTINGALE))),
  )
  const zhukovOwedNow = battle !== null && myCombatant ? zhukovOwed(battle, myId) : 0
  const zhukovCard = (view.you?.items ?? []).find((item) => item.kind === 'greatperson' && item.name === ZHUKOV)
  const generalsBlockaded =
    zhukovCard?.kind === 'greatperson'
      ? greatPersonCardBlockaded(zhukovCard, view.you?.blockadedGreatPersonTypes ?? [])
      : (view.you?.blockadedGreatPersonTypes ?? []).includes('General')
  const zhukovTargets =
    battle !== null && mySideInBattle !== null
      ? battle.arena.filter((unit) => unit.side !== mySideInBattle && !unit.killed)
      : []
  // Mathematics and Ballistics: the button that pays the Iron, and the wounds it owes, dealt to one enemy unit at a time in the number the player chooses.
  // Metalworking sits in the same list: its button pays the Iron and asks which of the player's own units gets +3 attack, and owes nothing.
  // Listed once the tech is revealed and a battle is on, so the player sees why it is not pressable (no Iron, used this turn).
  const woundTechs =
    battle !== null && myCombatant
      ? [...Object.keys(TECH_WOUNDS), 'Metalworking'].flatMap((tech) => {
          const action = ASSISTED_TECH_ACTIONS.get(tech)
          const status = view.you?.availableActions?.find((candidate) => candidate.action === action)?.status
          const owed = techWoundsOwed(battle, myId, tech)
          const listed = status === 'ready' || status === 'used' || status === 'needs-resource'
          return action !== undefined && (owed > 0 || listed) ? [{ tech, action, owed, listed }] : []
        })
      : []
  // Animal Husbandry and Biology: free, once per battle, on the player's own living units. Each has its own button (listed once the tech is
  // revealed and a battle is on and the heal is ready or used); Animal Husbandry then owes wounds, healed one unit at a time
  const healableUnits =
    battle !== null && mySideInBattle !== null
      ? battle.arena.filter((unit) => unit.side === mySideInBattle && !unit.killed && arenaUnitTier(unit).health > unit.health)
      : []
  const healTechs =
    battle !== null && myCombatant
      ? ([['Animal Husbandry', 'animalHusbandryHeal'], ['Biology', 'biologyHeal']] as const).flatMap(([tech, action]) => {
          const status = view.you?.availableActions?.find((candidate) => candidate.action === action)?.status
          const owed = healOwed(battle, myId, tech)
          const listed = status === 'ready' || status === 'used'
          return owed > 0 || listed ? [{ tech, action, owed }] : []
        })
      : []
  const assigningTech = battle !== null && assigning !== null && assigning.battleId === battle.id ? assigning.tech : null
  const assigningHeal = assigningTech === 'Animal Husbandry'
  const sunTzuCard = (view.you?.items ?? []).find((item) => item.kind === 'greatperson' && item.name === SUN_TZU)
  const sunTzuAvailable = myCombatant && sunTzuCard !== undefined && !(battle?.sunTzu ?? []).includes(myId)
  // The engine refuses the pass while every figure of the card's type is blockaded
  const sunTzuBlockaded =
    sunTzuCard?.kind === 'greatperson' && greatPersonCardBlockaded(sunTzuCard, view.you?.blockadedGreatPersonTypes ?? [])

  // Next free position on my side (for click-to-place fallback). A front
  // held only by a killed unit is reinforceable — offer it first, rather
  // than always opening a new front, so the click path (not just drag) can
  // reinforce a fallen unit's position.
  function nextPositionFor(units: readonly ArenaUnit[]): number {
    const livePositions = new Set(units.filter((u) => !u.killed).map((u) => u.position))
    const reinforceable = units.find((u) => u.killed && !livePositions.has(u.position))
    if (reinforceable !== undefined) return reinforceable.position
    return units.reduce((m, u) => Math.max(m, u.position), -1) + 1
  }
  const myNextPosition = mySideInBattle === 'attacker'
    ? nextPositionFor(attackerUnits)
    : nextPositionFor(defenderUnits)

  const attackerSummary: BattleSideSummary | undefined = battleSummary.find((s) => s.side === 'attacker')
  const defenderSummary: BattleSideSummary | undefined = battleSummary.find((s) => s.side === 'defender')

  const allOpponents = [
    { id: 'barbarians', username: 'Barbarians' },
    ...view.opponents.map((o) => ({ id: o.playerId, username: o.username })),
  ]

  return (
    <CollapsiblePanel id="battle" title="Battle" defaultOpen={false}>
      {/* The conquest offer a won battle makes and the Chinese save, here where the arena is (they are also in "Your actions", far from it) */}
      {battle === null && (
        <>
          <ConquestPrompt gameId={gameId} view={view} busy={busy} readOnly={noMutations} run={run} label="Conquest (battle)" />
          <ChineseSavePrompt gameId={gameId} view={view} busy={busy} readOnly={noMutations} run={run} label="Chinese save (battle)" />
        </>
      )}

      {/* — Hand management — */}
      <div className="row">
        <DigitInput
          value={count}
          min={1}
          max={20}
          disabled={noMutations}
          onValueChange={setCount}
          style={{ width: '5rem' }}
        />
        <button
          disabled={busy || noMutations}
          onClick={() => void run(() => api.drawBattlehand(gameId, Math.min(20, Math.max(1, count))))}
        >
          Draw battlehand
        </button>
        <button
          disabled={busy || noMutations || battlehand.length === 0}
          onClick={() => void run(() => api.revealBattlehand(gameId))}
        >
          Reveal
        </button>
        {battle === null && hasStandaloneInBattleUnit && (
          <button disabled={busy || noMutations} onClick={() => void run(() => api.endBattle(gameId))}>
            End battle
          </button>
        )}
      </div>

      <h3 style={{ marginTop: '0.8rem' }}>Battlehand ({availableBattlehand.length})</h3>
      {selectedBattlePiece !== null && (
        <div className="battle-selection" role="status">
          Selected unit. Tap a destination front to place or move it.
          <button className="small" type="button" onClick={() => setSelectedBattlePiece(null)}>Cancel</button>
        </div>
      )}
      {availableBattlehand.length === 0 && <p className="muted">Empty.</p>}
      <ul className="card-grid small">
        {availableBattlehand.map((unit) => (
          <ItemCard
            key={unit.id}
            item={unit}
            {...(selectedBattlePiece?.id === unit.id
              ? { className: 'battle-piece-selected' }
              : battle !== null && mySideInBattle !== null && myBarbarianSide === null
                ? { className: 'battle-piece-selectable' } : {})}
            draggable={battle !== null && !noMutations}
            {...(battle !== null && !noMutations && mySideInBattle !== null && myBarbarianSide === null
              ? {
                  onClick: () => selectBattlePiece('hand', unit.id), role: 'button' as const, tabIndex: 0,
                  onKeyDown: (event: React.KeyboardEvent<HTMLLIElement>) => {
                    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectBattlePiece('hand', unit.id) }
                  },
                }
              : {})}
            onDragStart={(e) => { e.dataTransfer.setData('text/plain', unit.id); handleDragStart(unit.id) }}
            onDragEnd={handleDragEnd}
          >
            {battle !== null && mySideInBattle !== null &&
              myBarbarianSide === null && (
              <button
                className="small"
                disabled={busy || noMutations}
                onClick={(event) => { event.stopPropagation(); placeInArena(unit.id, mySideInBattle, myNextPosition) }}
              >
                Place →
              </button>
            )}
          </ItemCard>
        ))}
      </ul>

      {battleCards.length > 0 && (
        <>
        <h3 style={{ marginTop: '0.8rem' }}>Battle cards</h3>
        <ul className="playable-cards battle-cards" aria-label="Battle cards">
          {battleCards.map((card) => (
            <li key={card.itemId} className="playable-card">
              <strong>{card.name}</strong>
              <PlayCardControl card={card} gameId={gameId} view={view} busy={busy} readOnly={noMutations} run={run} />
            </li>
          ))}
        </ul>
        </>
      )}

      {/* — Barbarians — */}
      <h3 style={{ marginTop: '0.8rem' }}>Barbarians ({availableBarbarians.length})</h3>
      <div className="row">
        <button
          disabled={busy || noMutations || barbarians.length > 0 || battle !== null}
          onClick={() => void run(() => api.drawBarbarians(gameId, rev))}
        >
          Draw barbarians
        </button>
        <button
          disabled={busy || noMutations || barbarians.length === 0}
          onClick={() => void run(() => api.discardBarbarians(gameId))}
        >
          Discard
        </button>
        {view.you?.canUndoBarbarianDiscard === true && (
          <button
            disabled={busy || noMutations}
            title="Take back the barbarian units you discarded"
            onClick={() => void run(() => api.undoDiscardBarbarians(gameId))}
          >
            Undo discard
          </button>
        )}
      </div>
      <ul className="card-grid small">
        {availableBarbarians.map((unit) => (
          <ItemCard
            key={unit.id}
            item={unit}
            {...(selectedBattlePiece?.id === unit.id
              ? { className: 'battle-piece-selected' }
              : myBarbarianSide !== null
                ? { className: 'battle-piece-selectable' } : {})}
            draggable={battle !== null && !noMutations}
            {...(battle !== null && !noMutations && myBarbarianSide !== null
              ? {
                  onClick: () => selectBattlePiece('hand', unit.id), role: 'button' as const, tabIndex: 0,
                  onKeyDown: (event: React.KeyboardEvent<HTMLLIElement>) => {
                    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectBattlePiece('hand', unit.id) }
                  },
                }
              : {})}
            onDragStart={(e) => { e.dataTransfer.setData('text/plain', unit.id); handleDragStart(unit.id) }}
            onDragEnd={handleDragEnd}
          >
            {battle !== null && myBarbarianSide !== null && (
              <button
                className="small"
                disabled={busy || noMutations}
                onClick={(event) => { event.stopPropagation(); placeInArena(unit.id, myBarbarianSide, myNextPosition) }}
              >
                Place →
              </button>
            )}
          </ItemCard>
        ))}
      </ul>

      {/* — Initiate battle — */}
      {battle === null && (
        <div style={{ marginTop: '1rem' }}>
          <h3 style={{ marginTop: 0 }}>Start a battle</h3>
          <div className="row">
            <select
              value={opponentId}
              onChange={(e) => setOpponentId(e.target.value)}
              disabled={noMutations}
              style={{ width: 'auto' }}
            >
              <option value="">Opponent …</option>
              {allOpponents.map((o) => (
                <option key={o.id} value={o.id}>{o.username}</option>
              ))}
            </select>
            <button
              disabled={busy || noMutations || opponentId === ''}
              onClick={() => void run(() => api.initiateBattle(gameId, opponentId, rev))}
            >
              Start battle
            </button>
          </div>
        </div>
      )}

      {/* — Ended battle: the place where the arena was — */}
      {battle === null && battleUndo !== null && (
        <div
          className="row battle-ended-banner"
          role="status"
          style={{ marginTop: '1rem', alignItems: 'center', gap: '1rem' }}
        >
          <span>
            Battle ended{battleUndo.endedBy === myId ? '' : ` by ${battleEnderName}`}
            {lastBattle !== null && <> — {lastBattleResult(lastBattle)}</>}
          </span>
          <span style={{ flex: 1 }} />
          {lastBattle !== null && (
            <button className="small" onClick={() => setLastArenaHidden((hidden) => !hidden)}>
              {lastArenaHidden ? 'Show final arena' : 'Hide final arena'}
            </button>
          )}
          {myId !== '' && battleUndo.endedBy === myId && (
            <button
              className="small"
              disabled={busy || noMutations}
              onClick={() => runBattleAction(() => api.undoEndBattle(gameId, rev))}
            >
              Undo
            </button>
          )}
        </div>
      )}
      {battle === null && lastBattle !== null && !lastArenaHidden && (
        <EndedBattleArena lastBattle={lastBattle} gameId={gameId} rev={rev} run={run} />
      )}

      {/* — Arena — */}
      {battle !== null && (
        <div style={{ marginTop: '1rem' }}>
          <div className="row" style={{ alignItems: 'center', gap: '1rem' }}>
            <h3 style={{ margin: 0 }}>Arena</h3>
            <span className={`tag${battle.turn === 'attacker' ? ' turn' : ''}`}>
              {attackerSummary?.label ?? 'Attacker'} {battle.turn === 'attacker' ? '← turn' : ''}
            </span>
            <span className={`tag${battle.turn === 'defender' ? ' turn' : ''}`}>
              {defenderSummary?.label ?? 'Defender'} {battle.turn === 'defender' ? '← turn' : ''}
            </span>
            <span style={{ flex: 1 }} />
            {mySideInBattle !== null && (
              <button
                className="small"
                disabled={busy || noMutations}
                onClick={() => runBattleAction(() => api.endBattleTurn(gameId, rev))}
              >
                End turn
              </button>
            )}
            {sunTzuAvailable && (
              <button
                className="small"
                disabled={busy || noMutations || sunTzuBlockaded || (view.you?.stats.trade ?? 0) < SUN_TZU_COST || battle.turn !== mySideInBattle}
                title={
                  sunTzuBlockaded
                    ? 'Sun Tzu: your General Great Person tokens are blockaded'
                    : battle.turn === mySideInBattle
                    ? `Sun Tzu: spend ${SUN_TZU_COST} trade to pass your turn instead of playing a unit, once per battle`
                    : 'Sun Tzu: pass on your own battle turn'
                }
                onClick={() => runBattleAction(() => api.sunTzuPass(gameId, rev))}
              >
                Pass with Sun Tzu ({SUN_TZU_COST} trade)
              </button>
            )}
            {mySideInBattle !== null && (
              <button
                className="small danger"
                disabled={busy || noMutations}
                title="Ends the battle, shows the battlehands in the log and discards the killed units' cards and any barbarians"
                onClick={() => {
                  if (!window.confirm(endBattleQuestion(battleSummary, view.board.pieces))) return
                  void runBattleAction(() => api.endBattleArena(gameId, rev))
                }}
              >
                End battle
              </button>
            )}
          </div>

          {zhukovOwedNow > 0 && (
            <div className="row battle-zhukov" role="group" aria-label={`${ZHUKOV} wounds`}>
              <strong>
                {ZHUKOV}: deal {zhukovOwedNow} wound{zhukovOwedNow === 1 ? '' : 's'} to an enemy unit
              </strong>
              {zhukovTargets.length === 0 && <span className="muted">No living enemy unit is left.</span>}
              {zhukovTargets.map((unit) => (
                <button
                  key={unit.id}
                  className="small"
                  disabled={busy || noMutations || generalsBlockaded}
                  title={generalsBlockaded ? `${ZHUKOV}: your General Great Person tokens are blockaded` : undefined}
                  onClick={() => runBattleAction(() => api.zhukovWound(gameId, unit.id, rev))}
                >
                  Wound {itemName(unit.unit)} (front {unit.position + 1}, {unit.health} HP)
                </button>
              ))}
            </div>
          )}

          {healTechs.map(({ tech, action, owed }) => (
            <div key={tech} className="row battle-heal" role="group" aria-label={`${tech} heal`}>
              <AssistedActionButton action={action} gameId={gameId} view={view} busy={busy} readOnly={noMutations} run={run} />
              {owed > 0 && (
                <>
                  <strong>
                    {tech}: heal up to {owed} wound{owed === 1 ? '' : 's'}, in one go
                  </strong>
                  {healableUnits.length === 0 ? (
                    <span className="muted">None of your units in the arena is wounded.</span>
                  ) : (
                    <button className="small" disabled={busy || noMutations} onClick={() => setAssigning({ tech, battleId: battle.id })}>
                      Assign {tech} healing
                    </button>
                  )}
                </>
              )}
            </div>
          ))}

          {assigningTech !== null && (
            <WoundAssignDialog
              key={assigningTech}
              title={`${assigningTech}: ${assigningHeal ? 'heal' : 'wound'}`}
              verb={assigningHeal ? 'heal' : 'deal'}
              owed={assigningHeal ? healOwed(battle, myId, assigningTech) : techWoundsOwed(battle, myId, assigningTech)}
              units={(assigningHeal ? healableUnits : zhukovTargets).map((unit) => ({
                id: unit.id,
                name: `${itemName(unit.unit)} (front ${unit.position + 1})`,
                health: unit.health,
                max: assigningHeal ? arenaUnitTier(unit).health - unit.health : Math.max(1, unit.health),
              }))}
              disabled={busy || noMutations}
              onOk={(targets) => {
                setAssigning(null)
                runBattleAction(() =>
                  assigningHeal ? api.healUnits(gameId, assigningTech, targets, rev) : api.techWound(gameId, assigningTech, targets, rev),
                )
              }}
              onCancel={() => setAssigning(null)}
            />
          )}

          {woundTechs.map(({ tech, action, owed, listed }) => (
            <div key={tech} className="row battle-tech-wounds" role="group" aria-label={tech in TECH_WOUNDS ? `${tech} wounds` : tech}>
              {listed && (
                <AssistedActionButton
                  action={action}
                  gameId={gameId}
                  view={view}
                  busy={busy}
                  readOnly={noMutations}
                  run={run}
                />
              )}
              {owed > 0 && (
                <>
                  <strong>
                    {tech}: deal up to {owed} wound{owed === 1 ? '' : 's'}, in one go
                  </strong>
                  {zhukovTargets.length === 0 ? (
                    <span className="muted">No living enemy unit is left.</span>
                  ) : (
                    <button className="small" disabled={busy || noMutations} onClick={() => setAssigning({ tech, battleId: battle.id })}>
                      Assign {tech} wounds
                    </button>
                  )}
                </>
              )}
            </div>
          ))}


          <SavedCasualties units={(battle?.departedUnits ?? []).filter((u) => u.killed && u.saved === true)} />

          {/* Summary bar */}
          {battleSummary.length > 0 && (
            <div className="row battle-summary">
              {battleSummary.map((s) => (
                <div key={s.side} className="battle-summary-side">
                  <strong>{s.label}</strong>
                  <span>{s.unitCount} unit{s.unitCount !== 1 ? 's' : ''}</span>
                  <span>HP {s.totalHealth + draftHealthDelta(battle?.arena ?? [], s.side, healthDrafts)}{s.combatBonus !== 0 ? ` (${s.combatBonus > 0 ? '+' : ''}${s.combatBonus})` : ''}</span>
                  {s.cityDefence != null && (
                    <span className="battle-city-defence">
                      {cityDefenceText(s.cityDefence)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {view.opponents.map(
            (opponent) =>
              opponent.oracleBattlehand !== undefined && (
                <OracleUnits
                  key={opponent.playerId}
                  username={opponent.username}
                  barbarians={opponent.oracleBarbarians === true}
                  rankTwo={battle.barbarianRank === 2}
                  units={opponent.oracleBattlehand}
                />
              ),
          )}

          {/* Arena: one shared frame, two rows */}
          <div className="arena-frame mobile-arena-frame">
            <ArenaRow
              label={attackerSummary?.label ?? 'Attacker'}
              side="attacker"
              units={attackerUnits}
              maxPositions={maxPositions}
              onHealthDraft={setHealthDraft}
              gameId={gameId}
              busy={busy}
              readOnly={noMutations}
              rev={rev}
              run={runBattleAction}
              draggingUnitId={draggingUnitId}
              draggingArenaUnitId={draggingArenaUnitId}
              onArenaDragStart={handleArenaDragStart}
              onArenaDragEnd={handleDragEnd}
              onDropUnit={handleDropOnArena}
              onSlotClick={handleSlotClick}
              onArenaPointerDown={handleArenaPointerDown}
              onArenaPointerMove={handleArenaPointerMove}
              onArenaPointerUp={finishArenaPointerDrag}
              selectedBattlePiece={selectedBattlePiece}
              onSelectPiece={selectBattlePiece}
              canManage={mySideInBattle !== null}
              isOwnSide={mySideInBattle === 'attacker'}
              dragPlacementSide={handPieceId === null ? null : sideForPlacing(handPieceId)}
            />
            <ArenaRow
              label={defenderSummary?.label ?? 'Defender'}
              side="defender"
              units={defenderUnits}
              maxPositions={maxPositions}
              onHealthDraft={setHealthDraft}
              gameId={gameId}
              busy={busy}
              readOnly={noMutations}
              rev={rev}
              run={runBattleAction}
              draggingUnitId={draggingUnitId}
              draggingArenaUnitId={draggingArenaUnitId}
              onArenaDragStart={handleArenaDragStart}
              onArenaDragEnd={handleDragEnd}
              onDropUnit={handleDropOnArena}
              onSlotClick={handleSlotClick}
              onArenaPointerDown={handleArenaPointerDown}
              onArenaPointerMove={handleArenaPointerMove}
              onArenaPointerUp={finishArenaPointerDrag}
              selectedBattlePiece={selectedBattlePiece}
              onSelectPiece={selectBattlePiece}
              canManage={mySideInBattle !== null}
              isOwnSide={mySideInBattle === 'defender'}
              dragPlacementSide={handPieceId === null ? null : sideForPlacing(handPieceId)}
            />
          </div>
        </div>
      )}
    </CollapsiblePanel>
  )
}

/** The Oracle: the opponent's units still to be placed, shown where they are played (`oracleBattlehand`). */
function OracleUnits({ username, barbarians, rankTwo, units }: {
  readonly username: string
  readonly barbarians: boolean
  /** Roaming Horde: the barbarians are placed one level above the printed card. */
  readonly rankTwo: boolean
  readonly units: readonly UnitItem[]
}): React.JSX.Element {
  const title = barbarians ? `Barbarians played by ${username}` : `${username}'s battle hand`
  return (
    <div className="battle-oracle" role="group" aria-label={title}>
      <strong>The Oracle: {title}</strong>
      {barbarians && rankTwo && <span className="muted">Rank II: each unit is placed one level above the printed card.</span>}
      {units.length === 0 ? (
        <span className="muted">No unit left to place.</span>
      ) : (
        // For looking only: the units are the opponent's, so nothing here can be dragged, selected or placed
        <ul className="card-grid small" onDragStart={(event) => event.preventDefault()}>
          {units.map((unit) => (
            <ItemCard key={unit.id} item={unit} draggable={false} />
          ))}
        </ul>
      )}
    </div>
  )
}

/** "Karandras1 won with 7 HP vs 5 HP", the same scores the log line gives. */
/** The units Florence Nightingale saved that no longer stand in the arena, since another unit took their front. */
function SavedCasualties({ units }: { readonly units: readonly ArenaUnit[] }): React.JSX.Element | null {
  if (units.length === 0) return null
  return (
    <p className="saved-casualties" aria-label="Saved casualties">
      <span className="tag revealed">SAVED</span> Replaced on their front: {units.map((u) => `${itemName(u.unit)} (${u.side})`).join(', ')}
    </p>
  )
}

function lastBattleResult(lastBattle: LastBattleView): string {
  const winner = lastBattle.summary.find((s) => s.side === lastBattle.winner)
  const loser = lastBattle.summary.find((s) => s.side !== lastBattle.winner)
  if (winner === undefined || loser === undefined) return 'no result'
  const score = (s: BattleSideSummary): number => s.totalHealth + s.combatBonus
  return `${winner.label} won with ${score(winner)} HP vs ${score(loser)} HP`
}

const noop = (): void => undefined

interface EndedBattleArenaProps {
  readonly lastBattle: LastBattleView
  readonly gameId: string
  readonly rev: number
  readonly run: Run
}

/**
 * The final arena of the ended battle, as it stood when it ended. Nothing in
 * it can be changed: the battle is over, and its units are back in hand.
 */
function EndedBattleArena({ lastBattle, gameId, rev, run }: EndedBattleArenaProps): React.JSX.Element {
  const label = (side: BattleSideId): string =>
    lastBattle.summary.find((s) => s.side === side)?.label ?? (side === 'attacker' ? 'Attacker' : 'Defender')
  const maxPositions = lastBattle.arena.reduce((max, unit) => Math.max(max, unit.position), -1)
  const row = (side: BattleSideId): React.JSX.Element => (
    <ArenaRow
      label={label(side)}
      side={side}
      units={lastBattle.arena.filter((u) => u.side === side)}
      maxPositions={maxPositions}
      onHealthDraft={noop}
      gameId={gameId}
      busy={false}
      readOnly
      rev={rev}
      run={run}
      draggingUnitId={null}
      draggingArenaUnitId={null}
      onArenaDragStart={noop}
      onArenaDragEnd={noop}
      onDropUnit={noop}
      onSlotClick={noop}
      onArenaPointerDown={noop}
      onArenaPointerMove={noop}
      onArenaPointerUp={noop}
      selectedBattlePiece={null}
      onSelectPiece={noop}
      canManage={false}
      isOwnSide={false}
    />
  )
  return (
    <div className="ended-battle-arena" aria-label="Final arena">
      {lastBattle.summary.length > 0 && (
        <div className="row battle-summary">
          {lastBattle.summary.map((s) => (
            <div key={s.side} className="battle-summary-side">
              <strong>{s.label}{s.side === lastBattle.winner ? ' (won)' : ''}</strong>
              <span>{s.unitCount} unit{s.unitCount !== 1 ? 's' : ''} left</span>
              <span>HP {s.totalHealth}{s.combatBonus !== 0 ? ` (${s.combatBonus > 0 ? '+' : ''}${s.combatBonus})` : ''}</span>
            </div>
          ))}
        </div>
      )}
      <div className="arena-frame mobile-arena-frame">
        {row('attacker')}
        {row('defender')}
      </div>
      <SavedCasualties units={lastBattle.savedDeparted ?? []} />
    </div>
  )
}

/** "Defending City D4: +8 (Defending a city +6, Fortification +2)", and what ending the battle does to a fortification. */
function cityDefenceText(defence: CityDefence): string {
  const parts = defence.parts.map((part) => `${part.label} +${part.amount}`).join(', ')
  return (
    `Defending ${defence.cityLabel}: +${defence.total} (${parts}).` +
    (defence.fortificationPieceId !== null ? ' Ending the battle removes the fortification.' : '')
  )
}

/**
 * How far the HP typed into the unit fields is from what the server has, for
 * the living units of one side. Added to the server's total so the summary
 * follows the typing (issue #216). A killed unit never counts.
 */
function draftHealthDelta(
  arena: readonly ArenaUnit[],
  side: BattleSideId,
  drafts: Readonly<Record<string, number>>,
): number {
  return arena.reduce((sum, unit) => {
    const draft = drafts[unit.id]
    return unit.side === side && !unit.killed && draft !== undefined ? sum + draft - unit.health : sum
  }, 0)
}

interface ArenaRowProps {
  readonly label: string
  readonly side: BattleSideId
  readonly units: readonly ArenaUnit[]
  readonly maxPositions: number
  readonly onHealthDraft: (unitId: string, value: number | null) => void
  readonly gameId: string
  readonly busy: boolean
  /** A spectator, a replay or a locked game: do not offer arena edits. */
  readonly readOnly: boolean
  readonly rev: number
  readonly run: Run
  readonly draggingUnitId: string | null
  readonly draggingArenaUnitId: string | null
  readonly onArenaDragStart: (e: React.DragEvent<HTMLLIElement>, arenaUnitId: string) => void
  readonly onArenaDragEnd: () => void
  readonly onDropUnit: (side: BattleSideId, position: number) => void
  readonly onSlotClick: (side: BattleSideId, position: number) => void
  readonly onArenaPointerDown: (unitId: string, event: React.PointerEvent<HTMLLIElement>) => void
  readonly onArenaPointerMove: (event: React.PointerEvent<HTMLLIElement>) => void
  readonly onArenaPointerUp: (event: React.PointerEvent<HTMLLIElement>, cancelled: boolean) => void
  readonly selectedBattlePiece: { readonly kind: 'hand' | 'arena'; readonly id: string } | null
  readonly onSelectPiece: (kind: 'hand' | 'arena', id: string) => void
  readonly canManage: boolean
  /** Whether the viewer controls this side — gates moving/returning units. */
  readonly isOwnSide: boolean
  /** The side a unit from the hand being dragged may go to, or null when none is being dragged (#409). */
  readonly dragPlacementSide?: BattleSideId | null
}

function ArenaRow({
  label, side, units, maxPositions, onHealthDraft, gameId, busy, readOnly, rev, run,
  draggingUnitId, draggingArenaUnitId, onArenaDragStart, onArenaDragEnd, onDropUnit, onSlotClick,
  onArenaPointerDown, onArenaPointerMove, onArenaPointerUp, selectedBattlePiece, onSelectPiece, canManage, isOwnSide, dragPlacementSide = null,
}: ArenaRowProps): React.JSX.Element {
  const [dragOver, setDragOver] = useState<number | null>(null)

  const positions = Array.from({ length: maxPositions + 2 }, (_, i) => i)

  return (
    <div className="arena-row">
      <h4 className="arena-row-label">{label}</h4>
      <div className="arena-row-slots">
        {positions.map((pos) => {
          const unit = units.find((u) => u.position === pos) ?? null
          // Only the side the dragged piece may go to takes a drop: the opponent's row never lights up
          const dropAllowed = draggingArenaUnitId !== null ? isOwnSide : draggingUnitId !== null ? dragPlacementSide === side : false
          const isDragOver = dragOver === pos && dropAllowed
          const validDestination = selectedBattlePiece !== null && (unit === null || unit.killed) && (
            selectedBattlePiece.kind === 'hand' ? dragPlacementSide === side : isOwnSide && units.some((candidate) => candidate.id === selectedBattlePiece.id && candidate.side === side)
          )
          return (
            <div
              key={pos}
              className={`arena-slot${isDragOver ? ' drag-over' : ''}${validDestination ? ' valid-destination' : ''}`}
              data-arena-slot="true"
              data-arena-side={side}
              data-arena-position={pos}
              aria-disabled={selectedBattlePiece !== null && !validDestination}
              onClick={() => { if (validDestination) onSlotClick(side, pos) }}
              role="button"
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return
                if ((event.key === 'Enter' || event.key === ' ') && validDestination) { event.preventDefault(); onSlotClick(side, pos) }
              }}
              onDragOver={(e) => { if (!dropAllowed) return; e.preventDefault(); setDragOver(pos) }}
              onDragLeave={() => setDragOver(null)}
              onDrop={() => { setDragOver(null); if (dropAllowed) onDropUnit(side, pos) }}
            >
              {unit !== null ? (
                <ArenaUnitCard
                  unit={unit}
                  gameId={gameId}
                  busy={busy}
                  readOnly={readOnly}
                  rev={rev}
                  run={run}
                  canManage={canManage}
                  canMove={isOwnSide}
                  onHealthDraft={onHealthDraft}
                  selected={selectedBattlePiece?.id === unit.id}
                  {...(isOwnSide ? {
                    onSelect: selectedBattlePiece !== null && unit.killed
                      ? () => onSlotClick(side, pos)
                      : () => onSelectPiece('arena', unit.id),
                  } : {})}
                  onPointerDown={(event) => onArenaPointerDown(unit.id, event)}
                  onPointerMove={onArenaPointerMove}
                  onPointerUp={(event) => onArenaPointerUp(event, false)}
                  onPointerCancel={(event) => onArenaPointerUp(event, true)}
                  onDragStart={(e) => onArenaDragStart(e, unit.id)}
                  onDragEnd={onArenaDragEnd}
                />
              ) : (
                <div className="arena-slot-empty">
                  {isDragOver ? 'Drop here' : `#${pos}`}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

interface ArenaUnitCardProps {
  readonly unit: ArenaUnit
  readonly gameId: string
  readonly busy: boolean
  /** A spectator, a replay or a locked game: the card is shown, not edited. */
  readonly readOnly?: boolean
  readonly rev: number
  readonly run: Run
  readonly canManage: boolean
  /** Whether the viewer controls this unit's side — gates move/return. */
  readonly canMove: boolean
  /** Reports the HP typed in the field, or null once the server has the value. */
  readonly onHealthDraft?: (unitId: string, value: number | null) => void
  readonly selected?: boolean
  readonly onSelect?: () => void
  readonly onPointerDown?: React.PointerEventHandler<HTMLLIElement>
  readonly onPointerMove?: React.PointerEventHandler<HTMLLIElement>
  readonly onPointerUp?: React.PointerEventHandler<HTMLLIElement>
  readonly onPointerCancel?: React.PointerEventHandler<HTMLLIElement>
  readonly onDragStart: (e: React.DragEvent<HTMLLIElement>) => void
  readonly onDragEnd: () => void
}

export function ArenaUnitCard({
  unit, gameId, busy, readOnly = false, rev, run, canManage, canMove, onHealthDraft, selected = false, onSelect,
  onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onDragStart, onDragEnd,
}: ArenaUnitCardProps): React.JSX.Element {
  const [attack, setAttack] = useState(unit.attack)
  const [health, setHealth] = useState(unit.health)
  const attackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const healthTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Sync when the server sends a fresh value
  useEffect(() => { setAttack(unit.attack) }, [unit.attack])
  useEffect(() => {
    setHealth(unit.health)
    onHealthDraft?.(unit.id, null)
  }, [unit.health, unit.id, onHealthDraft])

  // A removed card must not leave a stale draft in the summary.
  useEffect(() => () => onHealthDraft?.(unit.id, null), [unit.id, onHealthDraft])

  // Cancel pending timers on unmount
  useEffect(() => {
    return () => {
      if (attackTimerRef.current !== null) clearTimeout(attackTimerRef.current)
      if (healthTimerRef.current !== null) clearTimeout(healthTimerRef.current)
    }
  }, [])

  function commitStat(key: 'attack' | 'health', value: number): void {
    if (readOnly) return
    const timerRef = key === 'attack' ? attackTimerRef : healthTimerRef
    if (timerRef.current !== null) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      void run(() => api.setArenaUnitStat(gameId, unit.id, key, value, rev))
    }, 600)
  }

  // The card's own name/number label is otherwise frozen at the printed
  // values from the moment it was placed — show the live attack/health
  // tier instead (printed values + rotation level), so rotating visibly changes
  // what the card says it is (issue #71) while damage and hand edits only move
  // the ATK/HP fields below it. This must stay a label-only override:
  // the art itself (`item`) has to stay the pristine snapshot, because
  // `itemImage()` builds the filename from the item's own attack/health —
  // passing a mutated item points it at a card image that does not exist
  // and the art goes blank (issue #71 follow-up).
  const tier = arenaUnitTier(unit)
  const displayLabel = `${itemType(unit.unit)} ${tier.attack}.${tier.health}`

  // The two sides sit face to face across the arena, like a real tabletop
  // battle — the attacker's row is on top, so its cards are shown upside
  // down (base +180°) to face the defender's row below, on top of whatever
  // rotation the player has cycled to for that unit's own printed level.
  const baseOrientation = unit.side === 'attacker' ? 180 : 0
  const displayRotation = (unit.rotation + baseOrientation) % 360

  return (
    <div className={`arena-unit-card${unit.killed ? ' killed' : ''}`} onClick={(event) => event.stopPropagation()}>
      <ItemCard
        item={unit.unit}
        {...(selected
          ? { className: 'battle-piece-selected' }
          : onSelect === undefined ? {} : { className: 'battle-piece-selectable' })}
        {...(onSelect === undefined ? {} : {
          onClick: (event: React.MouseEvent<HTMLLIElement>) => { event.stopPropagation(); onSelect() },
          role: 'button' as const,
          tabIndex: 0,
          onKeyDown: (event: React.KeyboardEvent<HTMLLIElement>) => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect() }
          },
        })}
        {...(onPointerDown === undefined ? {} : { onPointerDown })}
        {...(onPointerMove === undefined ? {} : { onPointerMove })}
        {...(onPointerUp === undefined ? {} : { onPointerUp })}
        {...(onPointerCancel === undefined ? {} : { onPointerCancel })}
        labelOverride={displayLabel}
        rotation={displayRotation}
        draggable={canMove && !readOnly}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
      />
      {unit.killed && <span className="tag discarded">DEAD</span>}
      {unit.killed && unit.saved === true && <span className="tag revealed" title="Saved (Florence Nightingale or the Chinese): its card is not discarded">SAVED</span>}
      <button
        className="small"
        disabled={busy || readOnly}
        style={{ width: '100%' }}
        title="Rotate — cycle which unit level reads right-side up"
        onClick={() => void run(() => api.rotateArenaUnit(gameId, unit.id, rev))}
      >
        ⟲ Rotate
      </button>
      <label>
        ATK
        <DigitInput
          value={attack}
          disabled={readOnly}
          onValueChange={(v) => { setAttack(v); commitStat('attack', v) }}
        />
      </label>
      <label>
        HP
        <DigitInput
          value={health}
          disabled={readOnly}
          onValueChange={(v) => { setHealth(v); onHealthDraft?.(unit.id, v); commitStat('health', v) }}
        />
      </label>
      {canManage && (
        <button
          className="small danger"
          disabled={busy || readOnly}
          style={{ marginTop: '0.2rem', width: '100%' }}
          onClick={() => void run(() => api.killArenaUnit(gameId, unit.id, rev))}
        >
          {unit.killed ? 'Undo kill' : 'Kill'}
        </button>
      )}
      {canMove && (
        <button
          className="small"
          disabled={busy || readOnly}
          style={{ marginTop: '0.2rem', width: '100%' }}
          title="Return to hand — undoes placing this unit"
          onClick={() => void run(() => api.returnArenaUnitToHand(gameId, unit.id, rev))}
        >
          × Return to hand
        </button>
      )}
    </div>
  )
}
