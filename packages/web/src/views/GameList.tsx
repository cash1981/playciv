/**
 * The front page's game list: old-civ-web's `list.html` split into an
 * **Active games** and a **Finished games** tab, each a sortable, paged table.
 *
 * The old Active Games tab was a `dir-paginate` list (30 per page) with a
 * search box and a "Show my games" checkbox; the Finished Games tab was an
 * ng-table (10 per page) sortable by Created / Name / Number of players. Both
 * tabs are sortable here and both page 10 at a time, per the human's request.
 *
 * Deliberate differences from the old client (see `decisions.md`):
 * - "Show my games" is a real filter on membership (`youAreIn`), not the old
 *   trick of typing the username into the free-text search.
 * - The search and "Show my games" apply to both tabs (old: the active tab
 *   only), and the search matches name / house rule titles / usernames (the
 *   old filter matched every property on the game).
 * - Both tables default to Name ascending, the order the server returns, not
 *   the old finished table's no-op `totalWins desc`.
 * - A numeric column opens descending on the first click (old ng-table:
 *   ascending).
 * - The `Type` column is gone (issue #402; every game is Wisdom and Warfare).
 *   `Rules` takes its place: an icon and a chip that opens the game's house
 *   rules, or "Standard". On a phone the chip sits under the name instead.
 * - `#` is the game's own number: its place in the order the games were created
 *   (the oldest is 1), the same in every filter and sort. It is sortable, so the
 *   newest game is one click away. The old client showed the row position.
 * - The Finished table has a `Finished` column, the time the game ended, that
 *   is sortable too (newest first on the first click).
 * - The Active games table puts its **Action** column first, so the Open / Join
 *   buttons are reachable on a narrow screen without scrolling sideways; the
 *   old client had Action last. The Finished table has no Action column.
 * - The `Open` / `Full` actions come from the rewrite, not the old client.
 *   `Join` is the green `success` variant; `Open` is the old `btn-info` teal
 *   (`info` in `styles.css`); `Full` stays the plain, disabled default.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { GAME_PACE_INFO, isGamePace } from '@civ/engine'
import type { GamePace, HouseRule, PlayerDto, PublicGameSummary } from '../lib/api.js'
import { formatTimestamp } from '../lib/formatTimestamp.js'
import { TimeAgo } from './TimeAgo.js'
import { JoinGameDialog } from './JoinGameDialog.js'
import { PaceIcon } from './PaceBadge.js'
import { SortableTable } from './SortableTable.js'
import type { SortableColumn } from './SortableTable.js'
import { HouseRulesReadDialog } from './HouseRulesView.js'
import { LivePlanner } from './LivePlanner.js'
import { Tabs } from './Tabs.js'
import './HouseRules.css'
import { REPUTATION_START } from '@civ/engine'
import type { Reputation } from '@civ/engine'

import { useReputations } from '../lib/reputation.js'
import { ReputationBadge } from './ReputationBadge.js'
import { timeControlLabel } from './timeControl.js'

/** The width at which the table's Rules column gives way to a chip under the name (the site's phone breakpoint). */
const NARROW_QUERY = '(max-width: 600px)'

/** Without `matchMedia` (a test DOM) the screen counts as wide. */
function useNarrowScreen(): boolean {
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NARROW_QUERY).matches,
  )
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(NARROW_QUERY)
    const onChange = (): void => setNarrow(query.matches)
    onChange()
    query.addEventListener?.('change', onChange)
    return () => query.removeEventListener?.('change', onChange)
  }, [])
  return narrow
}

/**
 * The "scroll-text" icon of Lucide (https://lucide.dev, ISC licence; the notice is in `THIRD_PARTY_NOTICES.md`):
 * the game has house rules.
 */
function RulesIcon(): React.JSX.Element {
  return (
    <span className="rules-icon" role="img" aria-label="This game has house rules">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <path d="M15 12h-5" />
        <path d="M15 8h-5" />
        <path d="M19 17V5a2 2 0 0 0-2-2H4" />
        <path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3" />
      </svg>
    </span>
  )
}

/** Each game's number: 1 for the oldest, counted over every game so it does not change with the filter or the sort. */
function gameNumbers(games: readonly PublicGameSummary[]): ReadonlyMap<string, number> {
  const oldestFirst = [...games].sort(
    (a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id),
  )
  return new Map(oldestFirst.map((game, index) => [game.id, index + 1]))
}

const NO_RULES: readonly HouseRule[] = []

/** A summary from before house rules existed (a stale cache, an older server) has none. */
function rulesOf(game: PublicGameSummary): readonly HouseRule[] {
  return game.houseRules ?? NO_RULES
}

/** A summary from before expected pace existed (or with an unknown pace) has none. */
function paceOf(game: PublicGameSummary): GamePace | null {
  return isGamePace(game.pace) ? game.pace : null
}

/** The medallion with its tier named beside it: a touch screen never shows the tooltip. */
function ListPace({ pace }: { readonly pace: GamePace }): React.JSX.Element {
  return (
    <span className="list-pace">
      <PaceIcon pace={pace} />
      <span aria-hidden="true">{GAME_PACE_INFO[pace].label}</span>
    </span>
  )
}

function ruleCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'rule' : 'rules'}`
}

function RulesChip({
  game,
  onView,
}: {
  readonly game: PublicGameSummary
  readonly onView: (game: PublicGameSummary, button: HTMLButtonElement) => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className="small rules-chip"
      aria-label={`${ruleCountLabel(rulesOf(game).length)}, view the house rules of ${game.name}`}
      onClick={(event) => onView(game, event.currentTarget)}
    >
      {ruleCountLabel(rulesOf(game).length)}
    </button>
  )
}

type Tab = 'active' | 'plan' | 'finished'

const TABS: readonly { readonly key: Tab; readonly label: string }[] = [
  { key: 'active', label: 'Active games' },
  { key: 'plan', label: 'Plan a game' },
  { key: 'finished', label: 'Finished games' },
]

interface Props {
  readonly games: readonly PublicGameSummary[]
  readonly player: PlayerDto | null
  readonly busy: boolean
  readonly onOpenGame: (gameId: string) => void
  readonly onJoin: (gameId: string, color: string) => void
  readonly onInvite?: (username: string) => void
  readonly onSignIn?: () => void
  /** Live tables: shown as cards on a phone (issue #473). */
  readonly live?: boolean
}

/** Case-insensitive substring over the name, the titles of the house rules and every player. */
function matchesQuery(game: PublicGameSummary, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (needle === '') return true
  return (
    game.name.toLowerCase().includes(needle) ||
    rulesOf(game).some((rule) => rule.title.toLowerCase().includes(needle)) ||
    game.players.some((player) => player.username.toLowerCase().includes(needle))
  )
}

function actionCell(
  game: PublicGameSummary,
  myScore: number | null,
  player: PlayerDto | null,
  busy: boolean,
  onOpenGame: (gameId: string) => void,
  onRequestJoin: (game: PublicGameSummary, button: HTMLButtonElement) => void,
  onViewRules: (game: PublicGameSummary, button: HTMLButtonElement) => void,
): React.ReactNode {
  // BGA style: with rules, a View button beside Join shows them before the player commits to a colour
  const viewButton =
    rulesOf(game).length === 0 ? null : (
      <button
        type="button"
        className="small"
        aria-label={`View the house rules of ${game.name}`}
        onClick={(event) => onViewRules(game, event.currentTarget)}
      >
        View
      </button>
    )
  const withView = (main: React.ReactNode): React.ReactNode =>
    viewButton === null ? main : (
      <span className="game-actions">
        {main}
        {viewButton}
      </span>
    )
  const full = game.players.length >= game.numOfPlayers
  // A private game (issue #348) takes only the invited, and a live table not those its host has refused: no Join.
  const closed = game.mayJoin === false

  if (player !== null) {
    if (game.youAreIn) {
      return (
        <button type="button" className="small info" onClick={() => onOpenGame(game.id)}>
          Open
        </button>
      )
    }
    // Listed, but nothing to press: this viewer may not take a seat.
    if (game.active && !full && closed) return null
    if (game.active && !full) {
      return withView(
        <button
          type="button"
          className="small success"
          disabled={busy || game.availableColors.length === 0 ||
            (game.minReputation !== undefined && myScore !== null && myScore < game.minReputation)}
          onClick={(event) => onRequestJoin(game, event.currentTarget)}
        >
          Join
        </button>,
      )
    }
    if (game.active) {
      return (
        <button type="button" className="small" disabled>
          Full
        </button>
      )
    }
    return null
  }

  // The old client only offered Join to a signed-in user; keep the current
  // "sign in to join" hint rather than a button that cannot work.
  if (game.active && !full && closed) return null
  return game.active && !full ? withView(<span className="muted">Sign in to join</span>) : null
}

interface ColumnOptions {
  readonly withAction: boolean
  readonly player: PlayerDto | null
  readonly busy: boolean
  readonly onRequestJoin: (game: PublicGameSummary, button: HTMLButtonElement) => void
  readonly onOpenGame: (gameId: string) => void
  readonly onViewRules: (game: PublicGameSummary, button: HTMLButtonElement) => void
  /** Each game's number: its place in the order the games were created. */
  readonly numbers: ReadonlyMap<string, number>
  /** A phone has no room for the Rules column: the chip goes under the name. */
  readonly narrow: boolean
  /** By username; empty outside the live lobby. */
  readonly reputations: Readonly<Record<string, Reputation>>
  /** The viewer's score where a table asks for one; `null` while it is not known. */
  readonly myScore: number | null
}

/**
 * The Active table's column order puts **Action** first — the human moved it
 * there so the buttons are reachable on a narrow screen without scrolling
 * sideways — then the old client's #, Created, Name, Rules, Number of players,
 * Players. The Finished table has no Action column, so it keeps that order.
 */
function columnsFor(options: ColumnOptions): readonly SortableColumn<PublicGameSummary>[] {
  const columns: SortableColumn<PublicGameSummary>[] = []

  if (options.withAction) {
    columns.push({
      key: 'action',
      header: 'Action',
      render: (game) => actionCell(
        game,
        options.myScore,
        options.player,
        options.busy,
        options.onOpenGame,
        options.onRequestJoin,
        options.onViewRules,
      ),
    })
  }

  columns.push(
    {
      key: 'index',
      header: '#',
      sortValue: (game) => options.numbers.get(game.id) ?? 0,
      // Numeric, so the newest game (the highest number) comes first on the first click
      initialDirection: 'desc',
      render: (game) => options.numbers.get(game.id) ?? '',
    },
    {
      key: 'created',
      header: 'Created',
      // A migrated game has no timestamp, so it sorts under the empty string
      // and renders a blank cell (`formatTimestamp` returns '').
      sortValue: (game) => game.createdAt ?? '',
      // A running game shows its age; a finished one keeps the date, next to when it ended
      render: (game) => options.withAction ? <TimeAgo value={game.createdAt} /> : formatTimestamp(game.createdAt),
    },
    ...(options.withAction
      ? []
      : [
          {
            key: 'finished',
            header: 'Finished',
            // A game that ended before times were kept has none; it sorts as the oldest and shows a blank cell
            sortValue: (game: PublicGameSummary) => game.finishedAt ?? '',
            initialDirection: 'desc' as const,
            render: (game: PublicGameSummary) => formatTimestamp(game.finishedAt ?? null),
          },
        ]),
    {
      key: 'name',
      header: 'Name',
      sortValue: (game) => game.name,
      render: (game) => {
        const rules = rulesOf(game)
        const pace = paceOf(game)
        return (
          <>
          <a
            href={`/game/${encodeURIComponent(game.id)}`}
            onClick={(event) => {
              if (
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
              ) {
                return
              }
              event.preventDefault()
              options.onOpenGame(game.id)
            }}
          >
            {game.name}
          </a>
          {game.timeControl != null && <div className="muted list-time-control">{timeControlLabel(game.timeControl)}</div>}
          {game.unrated === true && <div className="muted">Unrated</div>}
          {game.active && game.minReputation !== undefined && (
            <div className="muted">
              Needs {game.minReputation}% reputation
              {options.myScore !== null && options.myScore < game.minReputation && !game.youAreIn && ` (yours: ${options.myScore}%)`}
            </div>
          )}
          {options.narrow && (rules.length > 0 || pace !== null) && (
            <div className="rules-under-name">
              {rules.length > 0 && (
                <>
                  <RulesIcon />
                  <RulesChip game={game} onView={options.onViewRules} />
                </>
              )}
              {pace !== null && <ListPace pace={pace} />}
            </div>
          )}
          </>
        )
      },
    },
    ...(options.narrow
      ? []
      : [
          {
            key: 'rules',
            header: 'Rules',
            // Most rules first on the first click, like the other numeric column
            sortValue: (game: PublicGameSummary) => rulesOf(game).length,
            initialDirection: 'desc' as const,
            render: (game: PublicGameSummary) => {
              const rules = rulesOf(game)
              const pace = paceOf(game)
              if (rules.length === 0 && pace === null) {
                return <span className="muted">Standard</span>
              }
              if (rules.length === 0 && pace !== null) {
                return (
                  <span className="rules-cell">
                    <span className="muted">Standard</span>
                    <ListPace pace={pace} />
                  </span>
                )
              }
              return (
                <span className="rules-cell">
                  <RulesIcon />
                  <RulesChip game={game} onView={options.onViewRules} />
                  {pace !== null && <ListPace pace={pace} />}
                </span>
              )
            },
          },
        ]),
    {
      key: 'players-count',
      header: 'Number of players',
      sortValue: (game) => game.numOfPlayers,
      render: (game) => game.numOfPlayers,
      // Numeric, so it opens descending on the first click.
      initialDirection: 'desc',
    },
    {
      key: 'players',
      header: 'Players',
      // No trailing `<br />`: the separator goes between a username and the
      // next one, so the cell has no blank last line. A live table's players are
      // blocks instead: an opened reputation is a block of its own, and a
      // `<br />` after it would leave a blank line.
      render: (game) =>
        game.players.map((entry, index) =>
          game.live === true && game.active ? (
            <div key={entry.username}>
              {entry.username}
              <ReputationBadge name={entry.username} reputation={options.reputations[entry.username]} />
            </div>
          ) : (
            <span key={entry.username}>
              {index > 0 && <br />}
              {entry.username}
            </span>
          ),
        ),
    },
  )

  if (!options.withAction) {
    columns.push({
      key: 'placements',
      header: 'Winner and placements',
      // Tied players share a rank, so the number is shown, not the row order.
      render: (game) =>
        game.placements.length === 0
          ? (game.winner ?? '')
          : game.placements.map((entry, index) => (
              <span key={entry.username}>
                {index > 0 && <br />}
                {entry.rank}. {entry.username}
              </span>
            )),
    })
  }

  return columns
}

export function GameList({ games, player, busy, onOpenGame, onJoin, live = false, onInvite, onSignIn }: Props): React.JSX.Element {
  const [tab, setTab] = useState<Tab>(() => live && window.location.hash === '#plan' ? 'plan' : 'active')
  const [query, setQuery] = useState('')
  const [onlyMine, setOnlyMine] = useState(false)
  const [selectedColors, setSelectedColors] = useState<Readonly<Record<string, string>>>({})
  const [joiningGameId, setJoiningGameId] = useState<string | null>(null)
  const [joiningColor, setJoiningColor] = useState('')
  const joinButtonRef = useRef<HTMLElement | null>(null)
  const [viewingRulesGameId, setViewingRulesGameId] = useState<string | null>(null)
  const viewRulesButtonRef = useRef<HTMLElement | null>(null)
  const narrow = useNarrowScreen()
  // The viewer's own is asked for too: a table may want more than they have
  const reputations = useReputations(live
    ? [...(player === null ? [] : [player.username]),
        ...games.filter((game) => game.active).flatMap((game) => game.players.map((seat) => seat.username))]
    : [])
  const mine = player === null ? undefined : reputations[player.username]
  const myScore = mine === undefined ? null : mine.score ?? REPUTATION_START
  const numbers = useMemo(() => gameNumbers(games), [games])
  const viewingRulesGame = viewingRulesGameId === null
    ? null
    : games.find((game) => game.id === viewingRulesGameId) ?? null
  const joiningGame = joiningGameId === null
    ? null
    : games.find((game) => game.id === joiningGameId) ?? null
  const canJoinSelectedGame =
    joiningGame !== null &&
    joiningGame.active &&
    joiningGame.players.length < joiningGame.numOfPlayers &&
    joiningGame.availableColors.length > 0
  const availableJoiningColors = canJoinSelectedGame ? joiningGame.availableColors : []
  const selectedJoiningColor = availableJoiningColors.includes(joiningColor)
    ? joiningColor
    : availableJoiningColors[0] ?? ''

  const requestJoin = useCallback(
    (game: PublicGameSummary, button: HTMLButtonElement): void => {
      const saved = selectedColors[game.id]
      const color = game.availableColors.includes(saved ?? '')
        ? saved ?? ''
        : game.availableColors[0] ?? ''
      if (color === '') return
      joinButtonRef.current = button
      setJoiningColor(color)
      setJoiningGameId(game.id)
    },
    [selectedColors],
  )

  const viewRules = useCallback((game: PublicGameSummary, button: HTMLButtonElement): void => {
    viewRulesButtonRef.current = button
    setViewingRulesGameId(game.id)
  }, [])

  const chooseJoinColor = useCallback((color: string): void => {
    if (!availableJoiningColors.includes(color) || joiningGameId === null) return
    setJoiningColor(color)
    setSelectedColors((previous) => ({ ...previous, [joiningGameId]: color }))
  }, [availableJoiningColors, joiningGameId])

  const confirmJoin = useCallback((): void => {
    if (joiningGame === null || !availableJoiningColors.includes(selectedJoiningColor)) return
    onJoin(joiningGame.id, selectedJoiningColor)
    setJoiningGameId(null)
  }, [joiningGame, availableJoiningColors, selectedJoiningColor, onJoin])

  // Signing out hides the checkbox, so the filter it set has to go with it —
  // otherwise a signed-out visitor is left with a filtered (often empty) list
  // and no control to clear it. `query` stays: the search box is still shown.
  useEffect(() => {
    if (player === null) setOnlyMine(false)
  }, [player])

  const matching = games.filter(
    (game) => matchesQuery(game, query) && (!onlyMine || game.youAreIn),
  )
  const active = matching.filter((game) => game.active)
  const finished = matching.filter((game) => !game.active)
  // The old caption's total did not react to the free-text filter; keep it a
  // fixed count of the finished games.
  const finishedTotal = games.reduce((count, game) => (game.active ? count : count + 1), 0)

  // Stable between renders so `SortableTable`'s sort memo is not invalidated
  // every time this panel renders.
  const activeColumns = useMemo(
    () => columnsFor({
      withAction: true,
      player,
      busy,
      onRequestJoin: requestJoin,
      onOpenGame,
      onViewRules: viewRules,
      numbers,
      narrow,
      reputations,
      myScore,
    }),
    [player, busy, requestJoin, onOpenGame, onJoin, viewRules, numbers, narrow, reputations, myScore],
  )
  const finishedColumns = useMemo(
    () => columnsFor({
      withAction: false,
      player,
      busy,
      onRequestJoin: requestJoin,
      onOpenGame,
      onViewRules: viewRules,
      numbers,
      narrow,
      reputations,
      myScore,
    }),
    [player, busy, requestJoin, onOpenGame, onJoin, viewRules, numbers, narrow, reputations, myScore],
  )

  const switchTab = (next: Tab): void => {
    setTab(next)
    if (!live) return
    const url = new URL(window.location.href)
    url.hash = next === 'plan' ? 'plan' : ''
    window.history.replaceState(window.history.state, '', url)
  }
  const tabs = <Tabs tabs={live ? TABS : TABS.filter((t) => t.key !== 'plan')} active={tab} onSelect={switchTab} />
  if (live && tab === 'plan') {
    return (
      <div className="game-list live-tables">
        {tabs}
        {player === null
          ? <button className="primary" onClick={onSignIn}>Sign in to see available times</button>
          : <LivePlanner key={player.id} onInvite={onInvite} onUnauthorized={onSignIn} onShowTables={() => switchTab('active')} />}
      </div>
    )
  }

  return (
    <div className={live ? 'game-list live-tables' : 'game-list'}>
      {live && tabs}
      <div className="games-filter">
        <input
          type="search"
          aria-label="Search games"
          placeholder="Search games"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {player !== null && (
          <label className="inline-label">
            Show my games
            <input
              type="checkbox"
              checked={onlyMine}
              onChange={(event) => setOnlyMine(event.target.checked)}
            />
          </label>
        )}
      </div>

      {!live && tabs}

      {tab === 'active' ? (
        <SortableTable
          rows={active}
          columns={activeColumns}
          rowKey={(game) => game.id}
          initialSortKey="name"
          emptyMessage="No active games."
        />
      ) : (
        <>
          <p className="games-caption">Total number of games finished: {finishedTotal}</p>
          <SortableTable
            rows={finished}
            columns={finishedColumns}
            rowKey={(game) => game.id}
            initialSortKey="name"
            emptyMessage="No finished games."
          />
        </>
      )}

      {joiningGame !== null && canJoinSelectedGame && (
        <JoinGameDialog
          gameName={joiningGame.name}
          houseRules={rulesOf(joiningGame)}
          pace={paceOf(joiningGame)}
          unrated={joiningGame.unrated === true}
          availableColors={joiningGame.availableColors}
          selectedColor={selectedJoiningColor}
          busy={busy}
          returnFocusTo={joinButtonRef}
          onSelectColor={chooseJoinColor}
          onClose={() => setJoiningGameId(null)}
          onConfirm={confirmJoin}
        />
      )}

      {viewingRulesGame !== null && rulesOf(viewingRulesGame).length > 0 && (
        <HouseRulesReadDialog
          gameName={viewingRulesGame.name}
          rules={rulesOf(viewingRulesGame)}
          onClose={() => setViewingRulesGameId(null)}
          returnFocusTo={viewRulesButtonRef}
        />
      )}
    </div>
  )
}
