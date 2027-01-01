/** Download the site for offline play, and install it (issue #506). */

import { useEffect, useState, useSyncExternalStore } from 'react'

import { download, downloaded, downloading, installOffer, offlineList, offlineSupported, onInstallOffer, removeDownload } from '../lib/offline.js'
import { CollapsiblePanel } from './CollapsiblePanel.js'

type State =
  | { readonly name: 'hidden' }
  | { readonly name: 'none'; readonly bytes: number; readonly error?: string }
  | { readonly name: 'downloading'; readonly done: number; readonly total: number }
  | { readonly name: 'ready' }

const megabytes = (bytes: number): string => `${Math.round(bytes / 1_000_000)} MB`

export function OfflinePanel(): React.JSX.Element | null {
  const [state, setState] = useState<State>({ name: 'hidden' })
  const install = useSyncExternalStore(onInstallOffer, installOffer, () => null)

  const start = async (bytes: number): Promise<void> => {
    setState({ name: 'downloading', done: 0, total: 0 })
    try {
      await download((done, total) => setState({ name: 'downloading', done, total }))
      void navigator.storage?.persist?.().catch(() => undefined)
      setState({ name: 'ready' })
    } catch {
      // An update that did not finish leaves the earlier download, which still works
      if ((await downloaded().catch(() => null)) !== null) return setState({ name: 'ready' })
      setState({ name: 'none', bytes, error: 'The download did not finish. Check the connection and the room on the device, and try again.' })
    }
  }

  const remove = async (): Promise<void> => {
    await removeDownload()
    setState({ name: 'none', bytes: 0 })
    // Without a connection the size is not known, and the button says nothing about it
    const list = await offlineList().catch(() => null)
    if (list !== null) setState({ name: 'none', bytes: list.bytes })
  }

  useEffect(() => {
    if (!offlineSupported()) return
    void (async () => {
      // One was left running by an earlier visit to the page
      if (downloading()) return start(0)
      if ((await downloaded()) !== null) return setState({ name: 'ready' })
      // The development server has no list of files, and offers no download
      setState({ name: 'none', bytes: (await offlineList()).bytes })
    })().catch(() => undefined)
  }, [])

  if (state.name === 'hidden') return null
  return (
    <CollapsiblePanel id="offline" title="Offline play" defaultOpen>
      {state.name === 'none' && (
        <>
          {state.error !== undefined && <div className="error">{state.error}</div>}
          <p className="muted">
            Download the site and the pictures of the board and cards, and the games on this device can be played without a
            connection. Start one from here; you have to be signed in already.
          </p>
          <button type="button" onClick={() => void start(state.bytes)}>Download for offline play{state.bytes > 0 && ` (${megabytes(state.bytes)})`}</button>
        </>
      )}
      {state.name === 'downloading' && (
        <p role="status">
          Downloading… <progress value={state.done} max={state.total || 1} /> {state.done} of {state.total}
        </p>
      )}
      {state.name === 'ready' && (
        <div className="row">
          <span role="status">Ready for offline play.</span>
          <button type="button" className="small" onClick={() => void remove()}>
            Remove the download
          </button>
        </div>
      )}
      <div className="row">
        {install !== null && <button type="button" className="info" onClick={() => void install.prompt()}>Install app</button>}
        <span className="muted">On iPhone and iPad: press Share, then Add to Home Screen.</span>
      </div>
    </CollapsiblePanel>
  )
}
