/** The public lobby: games, highscore and the read-only lobby chat. */

import { useCallback, useEffect, useRef, useState } from 'react'

import { PLAYER_COLORS } from '@civ/engine'
import { errorMessage, isUnauthorized } from '../App.js'
import { useActivity } from '../lib/activity.js'
import { api } from '../lib/api.js'
import type { ChatMessageDto, PlayerDto, PublicGameSummary } from '../lib/api.js'
import { GameList } from './GameList.js'
import { HouseRulesDialog, NO_HOUSE_RULES, houseRuleCount, houseRulesSummary, toHouseRuleInputs } from './HouseRulesDialog.js'
import type { HouseRulesSelection } from './HouseRulesDialog.js'
import { HighscoreView } from './HighscoreView.js'
import { InvitePicker } from './InvitePicker.js'
import { LobbyChat } from './LobbyChat.js'

interface Props {
  readonly player: PlayerDto | null
  readonly onOpenGame: (gameId: string) => void
  readonly onSignIn: () => void
}

export function LandingView({ player, onOpenGame, onSignIn }: Props): React.JSX.Element {
  const [games, setGames] = useState<readonly PublicGameSummary[]>([])
  const [chat, setChat] = useState<readonly ChatMessageDto[]>([])
  const [name, setName] = useState('')
  const [numOfPlayers, setNumOfPlayers] = useState(4)
  const [color, setColor] = useState('Green')
  const [isPrivate, setIsPrivate] = useState(false)
  const [invited, setInvited] = useState<readonly string[]>([])
  const [houseRules, setHouseRules] = useState<HouseRulesSelection>(NO_HOUSE_RULES)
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
      setError(errorMessage(caught))
    }
  }, [])

  useEffect(() => {
    // Drop the previous viewer's rows at once, then fetch the new viewer's.
    setGames([])
    void reload()
  }, [reload, viewerId])

  const run = useCallback(
    async (action: () => Promise<unknown>): Promise<void> => {
      setBusy(true)
      setError(null)
      try {
        await action()
        await reload()
      } catch (caught) {
        if (isUnauthorized(caught)) return onSignIn()
        setError(errorMessage(caught))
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
        <h1>
          Play Civilization <span className="beta-badge">Beta</span>
        </h1>
        <p className="muted">
          Browse active and finished games, compare the highscore and follow the lobby chat.
        </p>
        {player === null && (
          <button className="primary" onClick={onSignIn}>
            Sign in to create, join or chat
          </button>
        )}
      </section>

      {error !== null && <div className="error">{error}</div>}

      {/* Full width, not in `.grid`: the seven-column game table is wider than a
          grid column's share and used to draw over the chat panel. */}
      <section className="panel">
        <h2>Active and finished games</h2>
        <GameList
          games={games}
          player={player}
          busy={busy}
          onOpenGame={onOpenGame}
          onJoin={joinGame}
        />
      </section>

      {player !== null && (
        <section className="panel">
          <h2>New game</h2>
          <form
            className="row new-game-form"
            onSubmit={(event) => {
              event.preventDefault()
              void run(async () => {
                // The rules are the last argument, so a game without any is requested exactly as before
                const created =
                  houseRuleCount(houseRules) > 0
                    ? await api.createGame(
                        name,
                        numOfPlayers,
                        color,
                        isPrivate ? invited : undefined,
                        toHouseRuleInputs(houseRules),
                      )
                    : isPrivate
                      ? await api.createGame(name, numOfPlayers, color, invited)
                      : await api.createGame(name, numOfPlayers, color)
                setName('')
                setInvited([])
                setHouseRules(NO_HOUSE_RULES)
                onOpenGame(created.id)
              }).catch(() => undefined)
            }}
          >
            <input
              aria-label="Game name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Game name"
              required
            />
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
            <label>
              <input
                type="checkbox"
                checked={isPrivate}
                onChange={(event) => setIsPrivate(event.target.checked)}
              />{' '}
              Private game
            </label>
            {isPrivate && (
              <InvitePicker selected={invited} onChange={setInvited} max={numOfPlayers - 1} />
            )}
            <button
              ref={rulesButtonRef}
              type="button"
              className="house-rules-button"
              onClick={() => setRulesOpen(true)}
            >
              House rules: <strong>{houseRulesSummary(houseRules)}</strong>
            </button>
            <button
              className="primary"
              type="submit"
              disabled={busy || name.trim() === '' || (isPrivate && invited.length !== numOfPlayers - 1)}
            >
              Create
            </button>
          </form>
          {rulesOpen && (
            <HouseRulesDialog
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

      <HighscoreView />

      <section className="panel">
        <h2>Lobby chat</h2>
        <LobbyChat messages={chat} player={player} busy={busy} onSend={sendChat} />
      </section>
    </>
  )
}
