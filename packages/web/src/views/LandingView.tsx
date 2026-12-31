/**
 * The lobby of one kind of play (issue #473): its games, a form for a new one and the lobby chat. Live and turn-based
 * games are never mixed in one list.
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import { COMPUTER_LEVELS, REPUTATION_MINIMUMS, GAME_PACE_INFO, GAME_PACES, PLAYER_COLORS, isComputerLevel, isGamePace } from '@civ/engine'
import type { ComputerLevel, GamePace, TimeControl } from '@civ/engine'
import { errorMessage, isUnauthorized } from '../App.js'
import { useT } from '../i18n/index.js'
import { useActivity } from '../lib/activity.js'
import { NetworkError, api } from '../lib/api.js'
import { whenVisible } from '../lib/polling.js'
import type { ChatMessageDto, PlayerDto, PublicGameSummary } from '../lib/api.js'
import { GameList } from './GameList.js'
import { HouseRulesDialog, NO_HOUSE_RULES, houseRuleCount, houseRulesSummary, toHouseRuleInputs } from './HouseRulesDialog.js'
import type { HouseRulesSelection } from './HouseRulesDialog.js'
import { HighscoreView } from './HighscoreView.js'
import { InvitePicker } from './InvitePicker.js'
import { HelpHint } from './HelpHint.js'
import { LobbyChat } from './LobbyChat.js'
import { PaceIcon } from './PaceBadge.js'
import { TIME_PRESETS, timeControlLabel } from './timeControl.js'
import './LandingView.css'
import { DeviceGames } from './DeviceGames.js'
import { OfflinePanel } from './OfflinePanel.js'

interface Props {
  readonly player: PlayerDto | null
  readonly onOpenGame: (gameId: string) => void
  readonly onSignIn: () => void
  readonly mode?: 'live' | 'turn'
}

/** The limits the server enforces; it is asked before the button is pressed so that the reason is visible. */
const isWholeTimeControl = (control: TimeControl | undefined): boolean =>
  control !== undefined && Number.isInteger(control.bankSeconds) && Number.isInteger(control.incrementSeconds) &&
  control.bankSeconds >= 60 && control.bankSeconds <= 36_000 &&
  control.incrementSeconds >= 0 && control.incrementSeconds <= 600

/** How often the live lobby looks for new tables and seats. */
export const LIVE_LOBBY_REFRESH_MS = 10_000

export function LandingView({ player, onOpenGame, onSignIn, mode = 'turn' }: Props): React.JSX.Element {
  const t = useT()
  const live = mode === 'live'

  const [games, setGames] = useState<readonly PublicGameSummary[]>([])
  const [chat, setChat] = useState<readonly ChatMessageDto[]>([])
  const [name, setName] = useState('')
  const [numOfPlayers, setNumOfPlayers] = useState(4)
  const [color, setColor] = useState('Green')
  const [level, setLevel] = useState<ComputerLevel>('normal')
  const [isPrivate, setIsPrivate] = useState(false)
  const [invited, setInvited] = useState<readonly string[]>([])
  const [houseRules, setHouseRules] = useState<HouseRulesSelection>(NO_HOUSE_RULES)
  const [pace, setPace] = useState<GamePace | null>(null)
  const [unrated, setUnrated] = useState(false)
  // A live game's clock: one of the presets, or the two numbers typed for a custom one
  const [timeChoice, setTimeChoice] = useState('0')
  const [bankMinutes, setBankMinutes] = useState('60')
  const [extraSeconds, setExtraSeconds] = useState('60')
  const timeControl = timeChoice === 'custom'
    ? { bankSeconds: Number(bankMinutes) * 60, incrementSeconds: Number(extraSeconds) }
    : TIME_PRESETS[Number(timeChoice)]
  const badTime = live && !isWholeTimeControl(timeControl)
  // The reputation a live table asks of who joins it; anybody may join without one
  const [minReputation, setMinReputation] = useState<number | undefined>(undefined)
  const [rulesOpen, setRulesOpen] = useState(false)
  const rulesButtonRef = useRef<HTMLButtonElement | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Covers the write and the reload after it, which `request()` alone would not.
  useActivity(busy)

  // The lobby list depends on who is looking (private games, issue #348). A response that was asked for as another
  // viewer must not land after the viewer changed, e.g. on sign-out.
  const viewerId = player?.id ?? null
  const viewerRef = useRef(viewerId)
  viewerRef.current = viewerId
  const gamesRef = useRef(games)
  gamesRef.current = games

  const reload = useCallback(async () => {
    const askedAs = viewerRef.current
    try {
      const [nextGames, nextChat] = await Promise.all([api.publicGames(), api.lobbyChat()])
      if (viewerRef.current !== askedAs) return
      setGames(nextGames)
      setChat(nextChat)
      setError(null)
    } catch (caught) {
      if (viewerRef.current !== askedAs) return
      // A lost connection, and not a fault of the page's own that happens to be a TypeError
      setError(caught instanceof NetworkError ? 'No connection. Games on this device can still be played.' : errorMessage(caught))
    }
  }, [])

  useEffect(() => {
    // Drop the previous viewer's rows at once, then fetch the new viewer's.
    setGames([])
    void reload()
  }, [reload, viewerId])

  // Only the running live games and the chat are fetched again, so watching the lobby does not load every game each time
  useEffect(() => {
    if (!live) return undefined
    const refresh = async (): Promise<void> => {
      if (document.visibilityState === 'hidden') return
      const askedAs = viewerRef.current
      try {
        // The chat goes with it, so those waiting see each other. It failing does not hold the tables back
        const [status, nextChat] = await Promise.all([api.status(), api.lobbyChat().catch(() => null)])
        if (viewerRef.current !== askedAs) return
        if (nextChat !== null) setChat(nextChat)
        const running = new Set(status.liveGames.map((game) => game.id))
        // A table no longer running has finished or been called off: only the whole list says which, and how it went
        if (gamesRef.current.some((game) => game.live === true && game.active && !running.has(game.id))) await reload()
        else setGames((current) => [...status.liveGames, ...current.filter((game) => game.live === true && !game.active)])
        // A table whose ready check ran out with nobody watching it is opened again
        const stale = viewerId === null ? [] : status.liveGames.filter((game) =>
          game.readyDeadline != null && Date.parse(game.readyDeadline) < Date.parse(status.serverNow))
        for (const game of stale) await api.expireReady(game.id)
        // And a kick that ran out with everybody gone is completed
        const kicked = viewerId === null ? [] : status.liveGames.filter((game) =>
          game.kickDeadline != null && Date.parse(game.kickDeadline) < Date.parse(status.serverNow))
        for (const game of kicked) await api.completeKick(game.id)
      } catch {
        // The next round tries again; the page keeps what it has
      }
    }
    const timer = setInterval(() => { void refresh() }, LIVE_LOBBY_REFRESH_MS)
    const unsubscribe = whenVisible(() => { void refresh() })
    return () => {
      clearInterval(timer)
      unsubscribe()
    }
  }, [live, viewerId, reload])

  const run = useCallback(
    async (action: () => Promise<unknown>): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        await action()
        await reload()
      } catch (caught) {
        if (isUnauthorized(caught)) onSignIn()
        else setError(errorMessage(caught))
        // Re-throw so a caller that owns its own input (the chat box) knows the
        // action failed and can keep the text instead of clearing it.
        throw caught
      } finally {
        setBusy(false)
      }
    },
    [reload, onSignIn],
  )

  // Stable identity so `GameList`'s memoised column arrays (and through them
  // `SortableTable`'s sort memo) survive a re-render.
  const joinGame = useCallback(
    (gameId: string, color: string): void => {
      void run(async () => {
        await api.join(gameId, color)
        onOpenGame(gameId)
      }).catch(() => undefined)
    },
    [run, onOpenGame],
  )

  const sendChat = useCallback(
    (text: string): Promise<void> =>
      run(async () => {
        await api.sendLobbyChat(text)
      }),
    [run],
  )

  return (
    <>
      <section className="landing-intro">
        <h1>{live ? 'Live games' : 'Turn-based games'}</h1>
        <p className="muted">
          {live
            ? 'Everybody plays in one sitting, each with a clock. A game starts when the table is full and everybody is ready. It ends when everybody agrees, at a military victory, or when somebody leaves or is kicked.'
            : 'Play your turn when it suits you. Browse active and finished games, compare the highscore and follow the lobby chat.'}
        </p>
      </section>

      {error !== null && <div className="error">{error}</div>}

      {/* Full width, not in `.grid`: the seven-column game table is wider than a
          grid column's share and used to draw over the chat panel. */}
      <section className="panel">
        <h2>Active and finished games</h2>
        <GameList
          games={games.filter((game) => (game.live === true) === live)}
          player={player}
          busy={busy}
          onOpenGame={onOpenGame}
          onJoin={joinGame}
          live={live}
        />
      </section>

      {player !== null && !live && <DeviceGames playerId={player.id} onOpenGame={onOpenGame} />}
      {player !== null && !live && <OfflinePanel />}

      {player !== null && (
        <section className="panel">
          <h2>New game</h2>
          {!live && (
            <div className="row play-computer">
              <label className="inline-label">
                Difficulty
                <select
                  aria-label="Difficulty of the computer"
                  value={level}
                  onChange={(event) => { if (isComputerLevel(event.target.value)) setLevel(event.target.value) }}
                >
                  {COMPUTER_LEVELS.map((choice) => (
                    <option key={choice} value={choice}>{choice[0]!.toUpperCase() + choice.slice(1)}</option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  void run(async () => {
                    const rules = houseRuleCount(houseRules) > 0 ? toHouseRuleInputs(houseRules) : undefined
                    const created = await api.createComputerGame(name, color, rules, level)
                    setName('')
                    setHouseRules(NO_HOUSE_RULES)
                    onOpenGame(created.id)
                  }).catch(() => undefined)
                }}
              >
                Play against the computer
              </button>
              <button
                type="button"
                className="info"
                disabled={busy}
                onClick={() => {
                  void run(async () => {
                    const rules = houseRuleCount(houseRules) > 0 ? toHouseRuleInputs(houseRules) : undefined
                    const created = await api.createLocalGame(name, color, rules, level)
                    setName('')
                    setHouseRules(NO_HOUSE_RULES)
                    onOpenGame(created.id)
                  }).catch(() => undefined)
                }}
              >
                Play on this device
              </button>
              <span className="muted">
                Either starts at once, in the colour and with the house rules chosen below, and does not count in the highscore.
                On this device the computer thinks in your browser and the game is saved only here: clearing the site data
                removes it.
              </span>
            </div>
          )}
          <form
            className="new-game-form"
            onSubmit={(event) => {
              event.preventDefault()
              void run(async () => {
                // A live table has no name of its own: the server names it after the host
                const gameName = live ? '' : name
                // The rules and pace are the last arguments, so a game without them is requested exactly as before
                const hasRules = houseRuleCount(houseRules) > 0
                const invitedArg = isPrivate ? invited : undefined
                const rulesArg = hasRules ? toHouseRuleInputs(houseRules) : undefined
                const created =
                  // A table with a minimum, or an unrated game, passes every argument; the others are requested as before
                  live && minReputation !== undefined
                    ? await api.createGame(gameName, numOfPlayers, color, invitedArg, rulesArg, null, true, timeControl,
                      unrated, minReputation)
                    : unrated
                    ? await api.createGame(gameName, numOfPlayers, color, invitedArg, rulesArg, live ? null : pace, live,
                      live ? timeControl : undefined, true)
                    : live
                    ? await api.createGame(gameName, numOfPlayers, color, invitedArg, rulesArg, null, true, timeControl)
                    : pace !== null
                    ? await api.createGame(gameName, numOfPlayers, color, invitedArg, rulesArg, pace)
                    : hasRules
                      ? await api.createGame(gameName, numOfPlayers, color, invitedArg, rulesArg)
                      : isPrivate
                        ? await api.createGame(gameName, numOfPlayers, color, invited)
                        : await api.createGame(gameName, numOfPlayers, color)
                setName('')
                setInvited([])
                setHouseRules(NO_HOUSE_RULES)
                setPace(null)
                setUnrated(false)
                setMinReputation(undefined)
                onOpenGame(created.id)
              }).catch(() => undefined)
            }}
          >
            <div className="row">
              {!live && (
                <input
                  aria-label="Game name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Game name"
                  required
                />
              )}
              <select
                aria-label="Player color"
                value={color}
                onChange={(event) => setColor(event.target.value)}
              >
                {PLAYER_COLORS.map((choice) => (
                  <option key={choice} value={choice}>{choice}</option>
                ))}
              </select>
              <select
                aria-label="Number of players"
                value={numOfPlayers}
                onChange={(event) => {
                  const next = Number(event.target.value)
                  setNumOfPlayers(next)
                  // A private game has one invitee per other seat; drop any beyond the new count.
                  setInvited((current) => current.slice(0, next - 1))
                }}
              >
                {[2, 3, 4, 5].map((count) => <option key={count} value={count}>{count} players</option>)}
              </select>
              <label
                className="inline-label private-game-label"
                title="The game counts nowhere in the highscore or the rating. Good for trying things out."
              >
                Unrated game
                <input type="checkbox" checked={unrated} onChange={(event) => setUnrated(event.target.checked)} />
              </label>
              <label className="inline-label private-game-label">
                Private game
                <input
                  type="checkbox"
                  checked={isPrivate}
                  onChange={(event) => setIsPrivate(event.target.checked)}
                />
              </label>
              <div className="invite-slot">
                {isPrivate && (
                  <InvitePicker selected={invited} onChange={setInvited} max={numOfPlayers - 1} />
                )}
              </div>
            </div>
            <div className="row">
              {live && (
                <span className="time-control">
                  <label className="inline-label">
                    Time per player
                    <select
                      aria-label="Time per player"
                      value={timeChoice}
                      onChange={(event) => setTimeChoice(event.target.value)}
                    >
                      {TIME_PRESETS.map((preset, index) => (
                        <option key={preset.bankSeconds} value={String(index)}>{timeControlLabel(preset)}</option>
                      ))}
                      <option value="custom">Custom</option>
                    </select>
                  </label>
                  <label className="inline-label">
                    Reputation needed
                    <select
                      aria-label="Reputation needed"
                      value={minReputation ?? ''}
                      onChange={(event) =>
                        setMinReputation(event.target.value === '' ? undefined : Number(event.target.value))}
                    >
                      <option value="">Anyone</option>
                      {REPUTATION_MINIMUMS.map((minimum) => (
                        <option key={minimum} value={minimum}>{minimum}% or more</option>
                      ))}
                    </select>
                  </label>
                  {timeChoice === 'custom' && (
                    <>
                      <label className="inline-label">
                        Minutes
                        <input type="number" inputMode="numeric" min={1} max={600} value={bankMinutes}
                          onChange={(event) => setBankMinutes(event.target.value)} />
                      </label>
                      <label className="inline-label">
                        Extra seconds per phase
                        <input type="number" inputMode="numeric" min={0} max={600} value={extraSeconds}
                          onChange={(event) => setExtraSeconds(event.target.value)} />
                      </label>
                    </>
                  )}
                </span>
              )}
              {!live && <span className="pace-control">
                <label className="inline-label pace-select-label">
                  Expected pace
                  <select
                    aria-label="Expected pace"
                    value={pace ?? ''}
                    onChange={(event) => {
                      const value = event.target.value
                      setPace(isGamePace(value) ? value : null)
                    }}
                  >
                    <option value="">Not specified</option>
                    {GAME_PACES.map((tier) => (
                      <option key={tier} value={tier}>
                        {GAME_PACE_INFO[tier].label}
                      </option>
                    ))}
                  </select>
                </label>
                <HelpHint label="Expected pace">
                  <p>Optional hint telling players how quickly this table plans to play. It does not enforce timers or clocks.</p>
                  <ul className="pace-help-list">
                    {GAME_PACES.map((tier) => (
                      <li key={tier}>
                        <PaceIcon pace={tier} size={22} decorative />
                        <strong>{GAME_PACE_INFO[tier].label}</strong>
                        <span className="muted"> — {GAME_PACE_INFO[tier].description}</span>
                      </li>
                    ))}
                    <li>
                      <strong>Not specified</strong>
                      <span className="muted"> — No pace expectation shown.</span>
                    </li>
                  </ul>
                </HelpHint>
              </span>}
              <button
                ref={rulesButtonRef}
                type="button"
                className="house-rules-button"
                onClick={() => setRulesOpen(true)}
              >
                House rules: <strong>{houseRulesSummary(houseRules)}</strong>
              </button>
            </div>
            <div className="row">
              <button
                className="primary"
                type="submit"
                disabled={busy || (!live && name.trim() === '') || badTime || (isPrivate && invited.length !== numOfPlayers - 1)}
              >
                {t('General.Button.Create')}
              </button>
            </div>
          </form>
          {rulesOpen && (
            <HouseRulesDialog
              live={live}
              value={houseRules}
              returnFocusTo={rulesButtonRef}
              onCancel={() => setRulesOpen(false)}
              onDone={(selection) => {
                setHouseRules(selection)
                setRulesOpen(false)
              }}
            />
          )}
        </section>
      )}

      {!live && <HighscoreView />}

      <section className="panel">
        <h2>Lobby chat</h2>
        <LobbyChat messages={chat} player={player} busy={busy} onSend={sendChat} />
      </section>
    </>
  )
}
