/** The front page (issue #473): choose between live and turn-based play, and see who is around right now. */

import { useCallback, useEffect, useState } from 'react'

import { errorMessage, isUnauthorized } from '../App.js'
import { api } from '../lib/api.js'
import type { ChatMessageDto, PlayerDto, PublicGameSummary, SiteStatusDto } from '../lib/api.js'
import { LatestNews } from './LatestNews.js'
import { LobbyChat } from './LobbyChat.js'
import { liveStatusLabel } from './liveStatus.js'
import './HomeView.css'
import { TimeAgo } from './TimeAgo.js'
import { timeControlLabel } from './timeControl.js'

export const STATUS_REFRESH_MS = 20_000

interface Props {
  readonly player: PlayerDto | null
  readonly onOpenGame: (gameId: string) => void
  readonly onNavigate: (path: string) => void
  readonly onSignIn: () => void
}

const count = (value: number, one: string, many: string): string => `${value} ${value === 1 ? one : many}`

export function HomeView({ player, onOpenGame, onNavigate, onSignIn }: Props): React.JSX.Element {
  const [status, setStatus] = useState<SiteStatusDto | null>(null)
  const [chat, setChat] = useState<readonly ChatMessageDto[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const reload = useCallback(async () => {
    try {
      const [nextStatus, nextChat] = await Promise.all([api.status(), api.lobbyChat()])
      setStatus(nextStatus)
      setChat(nextChat)
      setError(null)
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }, [])

  useEffect(() => {
    void reload()
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') void reload()
    }, STATUS_REFRESH_MS)
    return () => clearInterval(timer)
  }, [reload, player?.id])

  const sendChat = useCallback(async (text: string): Promise<void> => {
    setBusy(true)
    try {
      await api.sendLobbyChat(text)
      await reload()
    } catch (caught) {
      if (isUnauthorized(caught)) onSignIn()
      else setError(errorMessage(caught))
      // The chat box keeps the text when sending failed
      throw caught
    } finally {
      setBusy(false)
    }
  }, [reload, onSignIn])

  const liveGames = status?.liveGames ?? []
  const openTables = liveGames.filter((game) => !game.started && game.players.length < game.numOfPlayers).length
  const playing = liveGames.filter((game) => game.started).length

  const action = (game: PublicGameSummary): string => {
    if (game.youAreIn) return 'Open'
    return !game.started && game.players.length < game.numOfPlayers && game.mayJoin !== false ? 'Join' : 'Watch'
  }

  return (
    <>
      <section className="landing-intro">
        <h1>
          Play Civilization <span className="beta-badge">Beta</span>
        </h1>
        <p className="home-online" role="status">
          {status?.online == null
            ? ' '
            : <><span className="online-dot" aria-hidden="true" />{count(status.online, 'player', 'players')} online now</>}
        </p>
        {player === null && (
          <button className="primary" onClick={onSignIn}>
            Sign in to create, join or chat
          </button>
        )}
      </section>

      {error !== null && <div className="error">{error}</div>}

      <div className="home-choices">
        <button type="button" className="home-choice" onClick={() => onNavigate('/live')}>
          <span className="home-choice-title">Live games</span>
          <span className="muted">Everybody plays in one sitting.</span>
          {status !== null && (
            <span className="home-choice-numbers">
              {status.inLiveLobby !== null && <span>{count(status.inLiveLobby, 'player', 'players')} in the lobby</span>}
              {status.planningPlayers != null && (
                <span>{count(status.planningPlayers, 'player', 'players')} planning a game</span>
              )}
              <span>{count(openTables, 'open table', 'open tables')}</span>
              <span>{count(playing, 'game being played', 'games being played')}</span>
            </span>
          )}
        </button>
        <button type="button" className="home-choice" onClick={() => onNavigate('/turn-based')}>
          <span className="home-choice-title">Turn-based games</span>
          <span className="muted">Play your turn when it suits you, over days or weeks.</span>
          {status !== null && (
            <span className="home-choice-numbers">
              <span>{count(status.turnBasedGames, 'game running', 'games running')}</span>
            </span>
          )}
        </button>
      </div>

      <section className="panel">
        <div className="row">
          <h2>Live games right now</h2>
          <button type="button" className="small" onClick={() => onNavigate('/live#plan')}>Plan a game</button>
        </div>
        {liveGames.length === 0 ? (
          <p className="muted">
            {status === null ? 'Loading …' : 'No live games at the moment. Open a table in the live lobby.'}
          </p>
        ) : (
          <ul className="home-live-list">
            {liveGames.map((game) => (
              <li key={game.id}>
                <span className="home-live-name">{game.name}</span>
                <span className="muted home-live-details">
                  {game.players.length}/{game.numOfPlayers} · {game.players.map((seat) => seat.username).join(', ')}
                  {game.timeControl != null && <> · {timeControlLabel(game.timeControl)}</>}
                  {game.unrated === true && ' · Unrated'}
                  {game.createdAt != null && <> · Created <TimeAgo value={game.createdAt} /></>}
                </span>
                <span className="tag">{liveStatusLabel(game)}</span>
                <button type="button" className="small info" aria-label={`${action(game)} ${game.name}`} onClick={() => onOpenGame(game.id)}>
                  {action(game)}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel">
        <h2>Lobby chat</h2>
        <LobbyChat messages={chat} player={player} busy={busy} onSend={sendChat} />
      </section>

      <LatestNews onNavigate={onNavigate} />
    </>
  )
}
