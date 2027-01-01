/** The games saved in this browser (issue #506): open one, or delete it. Nothing of them is on the server. */

import { useCallback, useEffect, useState } from 'react'

import { api } from '../lib/api.js'
import type { GameSummary } from '../lib/api.js'
import { computerGameLabel } from '../lib/computerOpponent.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'

interface Props {
  readonly playerId: string
  readonly onOpenGame: (gameId: string) => void
}

export function DeviceGames({ playerId, onOpenGame }: Props): React.JSX.Element | null {
  const [games, setGames] = useState<readonly GameSummary[]>([])
  const [error, setError] = useState<string | null>(null)
  /** The game whose Delete was pressed once. */
  const [deleting, setDeleting] = useState<string | null>(null)

  const load = useCallback(async (): Promise<void> => {
    // A browser without workers or storage has no games to show, and nothing to complain about until one is started
    if (typeof Worker === 'undefined' || typeof indexedDB === 'undefined') return
    try {
      setGames(await api.localGames())
      setError(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The games on this device could not be read')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load, playerId])

  if (games.length === 0 && error === null) return null
  return (
    <CollapsiblePanel id="device-games" title="On this device" defaultOpen>
      {error !== null && <div className="error">{error}</div>}
      <ul className="device-games">
        {games.map((game) => (
          <li key={game.id} className="row">
            <button type="button" className="small info" onClick={() => onOpenGame(game.id)}>Open</button>
            <span>{game.name}</span>
            <span className="muted">{game.active ? computerGameLabel(game.computerLevel) : 'Finished'}</span>
            <button
              type="button"
              className="small"
              onClick={() => {
                if (deleting !== game.id) return setDeleting(game.id)
                setDeleting(null)
                void api.deleteGame(game.id).then(load, () => setError('The game could not be deleted'))
              }}
              onBlur={() => setDeleting(null)}
              aria-label={`${deleting === game.id ? 'Really delete' : 'Delete'} ${game.name}`}
            >
              {deleting === game.id ? 'Really delete?' : 'Delete'}
            </button>
          </li>
        ))}
      </ul>
    </CollapsiblePanel>
  )
}
