/**
 * Saves a game on this device to a file, for feedback on how the computer played it. The file is the whole game, with every
 * earlier turn and also what is hidden from the player. It is far too long to paste: a new game is 200 000 characters.
 */

import { useState } from 'react'

import { api } from '../lib/api.js'

function saveFile(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  // Some browsers start the download only after this returns, and want the link on the page
  document.body.append(link)
  link.click()
  setTimeout(() => {
    link.remove()
    URL.revokeObjectURL(url)
  }, 1000)
}

export function SaveGameButton({ gameId }: { readonly gameId: string }): React.JSX.Element {
  const [result, setResult] = useState<'Saved' | 'Could not save' | null>(null)

  const save = async (): Promise<void> => {
    try {
      saveFile(`playciv-${gameId}.json`, await api.exportLocalGame(gameId))
      setResult('Saved')
    } catch {
      setResult('Could not save')
    }
    setTimeout(() => setResult(null), 3000)
  }

  return (
    <button type="button" className="small" title="The whole game, also what is hidden from you" onClick={() => void save()}>
      <span role="status">{result ?? 'Save game for feedback'}</span>
    </button>
  )
}
