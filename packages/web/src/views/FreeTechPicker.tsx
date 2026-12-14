/**
 * The popup for a free tech waiting in the Start of Turn (Rationalism, Thomas Edison, the tech exchange cards, ...): the techs
 * that fit are shown as cards, as in the Research tab; `?` on a card says what the tech does; one card is picked and Learn
 * chooses it and reveals it, which uses up a free tech that fits. A tech the player already holds hidden is offered as it is (Learn then
 * only reveals it). Nothing is sent by opening the popup; the engine decides which free tech a reveal uses up.
 */

import { useEffect, useRef, useState } from 'react'

import { RUSSIAN_SACRIFICE_SOURCE } from '@civ/engine'
import type { TechItem } from '@civ/engine'

import { errorMessage } from '../App.js'
import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import { ChoiceDialog } from './ChoiceDialog.js'
import type { Run } from './GameView.js'
import { ItemCard } from './ItemCard.js'
import { noRoomQuestion } from './techRoom.js'
import { TECH_TEXT } from './techText.js'

type Grant = NonNullable<NonNullable<NonNullable<PlayerView['you']>['startOfTurn']>['techGrants']>[number]

/** Whether a free tech can be spent on this tech: the name the grant allows, if it names any, and its level, if it has one. */
const fits = (grant: Grant, tech: Pick<TechItem, 'name' | 'level'>): boolean =>
  (grant.allowedTechNames === undefined || grant.allowedTechNames.includes(tech.name)) && (grant.level === null || grant.level === tech.level)

interface Props {
  readonly gameId: string
  readonly view: PlayerView
  readonly grant: Grant
  readonly busy: boolean
  readonly run: Run
  readonly onClose: () => void
}

export function FreeTechPicker({ gameId, view, grant, busy, run, onClose }: Props): React.JSX.Element {
  const [available, setAvailable] = useState<readonly TechItem[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [helpFor, setHelpFor] = useState<ReadonlySet<string>>(new Set())
  const groupRef = useRef<HTMLDivElement | null>(null)
  // Techs this popup has chosen: when the reveal that follows fails, a retry must reveal and not choose again
  const chosenHere = useRef<Set<string>>(new Set())

  useEffect(() => {
    let current = true
    api.availableTechs(gameId).then(
      (techs) => {
        if (current) setAvailable(techs)
      },
      (caught: unknown) => {
        if (current) setLoadError(errorMessage(caught))
      },
    )
    return () => {
      current = false
    }
  }, [gameId])

  // The dialog opened with nothing to focus (the techs were still loading): once the cards are there, the first one takes focus
  useEffect(() => {
    if (available === null) return
    const first = groupRef.current?.querySelector<HTMLElement>('[role="radio"]')
    const dialog = groupRef.current?.closest('[role="dialog"]')
    if (first !== undefined && first !== null && (document.activeElement === dialog || document.activeElement === document.body)) first.focus({ preventScroll: true })
  }, [available])

  // The player's own hidden techs that fit come first (their card is already in the tree), then the ones still to be chosen
  const held = (view.you?.techsChosen ?? []).filter((tech) => tech.hidden && fits(grant, tech))
  const heldNames = new Set(held.map((tech) => tech.name))
  // The catalogue is fetched once, so a tech chosen since (from another tab) is left out by the techs the player has now
  const chosenNames = new Set((view.you?.techsChosen ?? []).map((tech) => tech.name))
  const candidates = [...held, ...(available ?? []).filter((tech) => fits(grant, tech) && !chosenNames.has(tech.name))].sort(
    (a, b) => a.level - b.level || a.name.localeCompare(b.name),
  )
  const choice = candidates.find((tech) => tech.name === selected)

  const learn = (): void => {
    if (choice === undefined) return
    const name = choice.name
    const alreadyChosen = heldNames.has(name) || chosenHere.current.has(name)
    // A tech the player already holds is on the pyramid; a new one with no room there is a warning the player may override
    const question = alreadyChosen ? undefined : noRoomQuestion(view.you, choice)
    if (question !== undefined && !window.confirm(question)) return
    // Choosing the tech and revealing it are two requests: the reveal is what uses up the free tech.
    // The popup stays open when one is refused (the error is shown by `run`), so the player can pick again.
    let done = false
    void run(async () => {
      if (!alreadyChosen) {
        await api.chooseTech(gameId, name)
        chosenHere.current.add(name)
      }
      const revealed = await api.revealTech(gameId, name)
      done = true
      return revealed
    }).then(() => {
      if (done) onClose()
    })
  }

  /**
   * Cancel. For the Russian sacrifice it is an Undo on the map, one step back: the figure that was sacrificed returns, then goes
   * back to where it stood before the move, and the free tech is gone, so the player can choose again (steal, attack or cancel).
   * Another free tech just closes the popup and stays on the list.
   */
  const cancel = (): void => {
    if (grant.source !== RUSSIAN_SACRIFICE_SOURCE) {
      onClose()
      return
    }
    void run(async () => {
      // A tech chosen by an earlier Learn that failed to reveal is taken off again, so the undo leaves nothing behind
      for (const name of chosenHere.current) await api.removeTech(gameId, name)
      chosenHere.current.clear()
      // Confirmed: the player has just chosen this, and both steps write to the log
      await api.undoBoard(gameId, true)
      return api.undoBoard(gameId, true)
    }).then(onClose)
  }

  const toggleHelp = (name: string): void => {
    const next = new Set(helpFor)
    if (next.has(name)) next.delete(name)
    else next.add(name)
    setHelpFor(next)
  }

  return (
    <ChoiceDialog title={`Learn a free tech (${grant.source})`} okLabel="Learn" okDisabled={busy || choice === undefined || grant.usableNow === false} onOk={learn} onCancel={cancel}>
      {loadError !== null && <div className="error">{loadError}</div>}
      {available === null && loadError === null && <p className="muted">Loading the techs…</p>}
      {available !== null && candidates.length === 0 && <p className="muted">No tech fits this free tech now.</p>}
      {candidates.length > 0 && (
        <>
          <p className="muted">Choose a tech, then press Learn. It is added to your techs and revealed, and a free tech that fits is used up.</p>
          <div ref={groupRef} role="radiogroup" aria-label="Techs you may learn" className="card-grid small free-tech-grid">
            {candidates.map((tech) => (
              <div key={tech.name} className="free-tech-option">
                {/* The card is the radio; the ? button and its text sit beside it, not inside it */}
                <ul className="card-grid small">
                  <ItemCard
                    item={tech}
                    role="radio"
                    tabIndex={0}
                    ariaChecked={selected === tech.name}
                    {...(selected === tech.name ? { className: 'selected' } : {})}
                    onClick={() => setSelected(tech.name)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return
                      event.preventDefault()
                      setSelected(tech.name)
                    }}
                  />
                </ul>
                <div className="free-tech-help-row">
                  <button
                    type="button"
                    className="help-button"
                    aria-label={`Help: ${tech.name}`}
                    aria-expanded={helpFor.has(tech.name)}
                    onClick={() => toggleHelp(tech.name)}
                  >
                    ?
                  </button>
                  {helpFor.has(tech.name) && (
                    <span className="card-text free-tech-help">
                      {TECH_TEXT[tech.name] ?? 'No card text is shown for this tech; read the card.'}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </ChoiceDialog>
  )
}
