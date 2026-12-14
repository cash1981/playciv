// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { TechItem } from '@civ/engine'

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import { FreeTechPicker } from './FreeTechPicker.js'
import type { Run } from './GameView.js'
import { TECH_TEXT } from './techText.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const tech = (name: string, level: 1 | 2 | 3 | 4 | 5 = 1, hidden = false): TechItem => ({
  id: `tech-${name}`,
  name,
  level,
  hidden,
  itemNumber: 1,
  description: null,
  used: false,
  ownerId: 'me',
  sheetName: `LEVEL_${level}_TECH`,
  kind: 'tech',
  type: null,
})

type Grant = Parameters<typeof FreeTechPicker>[0]['grant']
const grant = (overrides: Partial<Grant> = {}): Grant => ({ id: 'g1', source: 'Exchange of Ideas', level: null, ...overrides }) as Grant

const viewWith = (techsChosen: readonly TechItem[] = []): PlayerView =>
  ({ rev: 1, you: { playerId: 'me', username: 'Alice', techsChosen, pyramidPlacements: [] }, opponents: [] }) as unknown as PlayerView

const run: Run = async (action) => {
  await action()
}

function open(props: { grant?: Grant; available?: readonly TechItem[]; techsChosen?: readonly TechItem[]; busy?: boolean; onClose?: () => void } = {}) {
  vi.spyOn(api, 'availableTechs').mockResolvedValue([...(props.available ?? [tech('Agriculture'), tech('Code of Laws'), tech('Navigation'), tech('Pottery'), tech('Bronze Working', 2)])])
  return render(
    <FreeTechPicker
      gameId="g1"
      view={viewWith(props.techsChosen)}
      grant={props.grant ?? grant({ allowedTechNames: ['Agriculture', 'Code of Laws', 'Navigation'] })}
      busy={props.busy ?? false}
      run={run}
      onClose={props.onClose ?? (() => undefined)}
    />,
  )
}

/** The card of a tech (not its ? button, whose name also holds the tech's name). */
const cardNamed = (name: string): HTMLElement => {
  const found = Array.from(screen.getByRole('radiogroup', { name: 'Techs you may learn' }).querySelectorAll<HTMLElement>('li.card')).find((card) => card.querySelector('strong')?.textContent === name)
  if (found === undefined) throw new Error(`no card for ${name}`)
  return found
}

const cardNames = (): string[] => within(screen.getByRole('radiogroup', { name: 'Techs you may learn' })).getAllByRole('radio').map((card) => card.querySelector('strong')?.textContent ?? '')

describe('the free tech popup', () => {
  it('shows only the techs the free tech allows, as cards', async () => {
    open()
    await screen.findByRole('radiogroup', { name: 'Techs you may learn' })
    expect(cardNames().sort()).toEqual(['Agriculture', 'Code of Laws', 'Navigation'])
    expect(screen.getByRole('dialog', { name: 'Learn a free tech (Exchange of Ideas)' })).toBeTruthy()
  })

  it('shows the techs of a level when the free tech names no tech', async () => {
    open({ grant: grant({ source: 'Rationalism', level: 2 }) })
    await screen.findByRole('radiogroup', { name: 'Techs you may learn' })
    expect(cardNames()).toEqual(['Bronze Working'])
  })

  it('opens what a tech does under its card with the ? button, without picking the card', async () => {
    open()
    await screen.findByRole('radiogroup', { name: 'Techs you may learn' })
    expect(screen.queryByText(TECH_TEXT['Agriculture'] as string)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Help: Agriculture' }))
    expect(screen.getByText(TECH_TEXT['Agriculture'] as string)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Learn' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Help: Agriculture' }))
    expect(screen.queryByText(TECH_TEXT['Agriculture'] as string)).toBeNull()
  })

  it('keeps Learn disabled until a card is picked, then chooses and reveals that tech', async () => {
    const choose = vi.spyOn(api, 'chooseTech').mockResolvedValue({} as PlayerView)
    const reveal = vi.spyOn(api, 'revealTech').mockResolvedValue({} as PlayerView)
    const onClose = vi.fn()
    open({ onClose })
    await screen.findByRole('radiogroup', { name: 'Techs you may learn' })
    const learn = screen.getByRole('button', { name: 'Learn' }) as HTMLButtonElement
    expect(learn.disabled).toBe(true)
    fireEvent.click(cardNamed('Code of Laws'))
    expect(learn.disabled).toBe(false)
    expect(screen.getAllByRole('radio', { checked: true })).toHaveLength(1)
    expect(cardNamed('Code of Laws').getAttribute('aria-checked')).toBe('true')
    fireEvent.click(learn)
    await waitFor(() => expect(reveal).toHaveBeenCalledWith('g1', 'Code of Laws'))
    expect(choose).toHaveBeenCalledWith('g1', 'Code of Laws')
    expect(choose.mock.invocationCallOrder[0]).toBeLessThan(reveal.mock.invocationCallOrder[0] as number)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('stays open when the tech cannot be learned, so another can be picked', async () => {
    vi.spyOn(api, 'chooseTech').mockResolvedValue({} as PlayerView)
    const reveal = vi.spyOn(api, 'revealTech').mockRejectedValue(new Error('refused'))
    const onClose = vi.fn()
    // The page's run shows the error and does not throw
    const quietRun: Run = async (action) => {
      await action().catch(() => undefined)
    }
    vi.spyOn(api, 'availableTechs').mockResolvedValue([tech('Agriculture')])
    render(<FreeTechPicker gameId="g1" view={viewWith()} grant={grant({ allowedTechNames: ['Agriculture'] })} busy={false} run={quietRun} onClose={onClose} />)
    await screen.findByRole('radiogroup', { name: 'Techs you may learn' })
    fireEvent.click(cardNamed('Agriculture'))
    fireEvent.click(screen.getByRole('button', { name: 'Learn' }))
    await waitFor(() => expect(reveal).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('asks before learning a tech the pyramid has no room for, and learns it only on a yes', async () => {
    const choose = vi.spyOn(api, 'chooseTech').mockResolvedValue({} as PlayerView)
    const reveal = vi.spyOn(api, 'revealTech').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    // No level I techs below: a level II tech has no room
    open({ grant: grant({ source: 'Rationalism', level: 2 }) })
    await screen.findByRole('radiogroup', { name: 'Techs you may learn' })
    fireEvent.click(cardNamed('Bronze Working'))
    fireEvent.click(screen.getByRole('button', { name: 'Learn' }))
    expect(confirm.mock.calls[0]?.[0]).toContain('no room for a level 2 tech')
    expect(choose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Learn' }))
    await waitFor(() => expect(reveal).toHaveBeenCalledWith('g1', 'Bronze Working'))
    expect(choose).toHaveBeenCalledWith('g1', 'Bronze Working')
  })

  it('does not ask when there is room, or when the tech is already on the pyramid hidden', async () => {
    vi.spyOn(api, 'chooseTech').mockResolvedValue({} as PlayerView)
    const reveal = vi.spyOn(api, 'revealTech').mockResolvedValue({} as PlayerView)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    open({ grant: grant({ source: 'Rationalism', level: 2 }), techsChosen: [tech('Agriculture'), tech('Pottery')] })
    await screen.findByRole('radiogroup', { name: 'Techs you may learn' })
    fireEvent.click(cardNamed('Bronze Working'))
    fireEvent.click(screen.getByRole('button', { name: 'Learn' }))
    await waitFor(() => expect(reveal).toHaveBeenCalledWith('g1', 'Bronze Working'))
    cleanup()
    reveal.mockClear()
    open({ grant: grant({ source: 'Rationalism', level: 2 }), techsChosen: [tech('Bronze Working', 2, true)] })
    await screen.findByRole('radiogroup', { name: 'Techs you may learn' })
    fireEvent.click(cardNamed('Bronze Working'))
    fireEvent.click(screen.getByRole('button', { name: 'Learn' }))
    await waitFor(() => expect(reveal).toHaveBeenCalledWith('g1', 'Bronze Working'))
    expect(confirm).not.toHaveBeenCalled()
  })

  it('retries only the reveal when the reveal failed after the tech was chosen', async () => {
    const choose = vi.spyOn(api, 'chooseTech').mockResolvedValue({} as PlayerView)
    const reveal = vi.spyOn(api, 'revealTech').mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({} as PlayerView)
    const onClose = vi.fn()
    const quietRun: Run = async (action) => {
      await action().catch(() => undefined)
    }
    vi.spyOn(api, 'availableTechs').mockResolvedValue([tech('Agriculture')])
    render(<FreeTechPicker gameId="g1" view={viewWith()} grant={grant({ allowedTechNames: ['Agriculture'] })} busy={false} run={quietRun} onClose={onClose} />)
    await screen.findByRole('radiogroup', { name: 'Techs you may learn' })
    fireEvent.click(cardNamed('Agriculture'))
    fireEvent.click(screen.getByRole('button', { name: 'Learn' }))
    await waitFor(() => expect(reveal).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(onClose).not.toHaveBeenCalled()
    // The tech is already saved hidden: choosing it again would be refused, so only the reveal is sent
    fireEvent.click(screen.getByRole('button', { name: 'Learn' }))
    await waitFor(() => expect(reveal).toHaveBeenCalledTimes(2))
    expect(choose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('leaves out a tech the player has chosen since the techs were fetched', async () => {
    open({ techsChosen: [tech('Agriculture')], available: [tech('Agriculture'), tech('Code of Laws')] })
    await screen.findByRole('radiogroup', { name: 'Techs you may learn' })
    expect(cardNames()).toEqual(['Code of Laws'])
  })

  it('only reveals a tech the player already holds hidden', async () => {
    const choose = vi.spyOn(api, 'chooseTech').mockResolvedValue({} as PlayerView)
    const reveal = vi.spyOn(api, 'revealTech').mockResolvedValue({} as PlayerView)
    open({ techsChosen: [tech('Navigation', 1, true)], available: [tech('Agriculture'), tech('Code of Laws')] })
    await screen.findByRole('radiogroup', { name: 'Techs you may learn' })
    expect(cardNames().sort()).toEqual(['Agriculture', 'Code of Laws', 'Navigation'])
    fireEvent.click(cardNamed('Navigation'))
    fireEvent.click(screen.getByRole('button', { name: 'Learn' }))
    await waitFor(() => expect(reveal).toHaveBeenCalledWith('g1', 'Navigation'))
    expect(choose).not.toHaveBeenCalled()
  })

  it('sends nothing on Cancel and says so when no tech fits', async () => {
    const choose = vi.spyOn(api, 'chooseTech').mockResolvedValue({} as PlayerView)
    const onClose = vi.fn()
    open({ onClose, grant: grant({ allowedTechNames: ['Mathematics'] }) })
    await screen.findByText('No tech fits this free tech now.')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
    expect(choose).not.toHaveBeenCalled()
  })

  it('keeps Learn disabled when the free tech can no longer be used up', async () => {
    open({ grant: grant({ allowedTechNames: ['Agriculture', 'Code of Laws'], usableNow: false }) })
    await screen.findByRole('radiogroup', { name: 'Techs you may learn' })
    fireEvent.click(cardNamed('Code of Laws'))
    expect((screen.getByRole('button', { name: 'Learn' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('moves Shift+Tab from the first card to the last control inside the dialog, so focus does not leave it', async () => {
    open()
    await screen.findByRole('radiogroup', { name: 'Techs you may learn' })
    await waitFor(() => expect(document.activeElement).toBe(cardNamed('Agriculture')))
    fireEvent.keyDown(document.activeElement as Element, { key: 'Tab', shiftKey: true })
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
  })

  it('keeps Learn disabled while busy', async () => {
    open({ busy: true })
    await screen.findByRole('radiogroup', { name: 'Techs you may learn' })
    fireEvent.click(cardNamed('Code of Laws'))
    expect((screen.getByRole('button', { name: 'Learn' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('Cancel on a Russian sacrifice undoes the sacrifice and the move on the map, and closes', async () => {
    const undo = vi.spyOn(api, 'undoBoard').mockResolvedValue({} as PlayerView)
    const onClose = vi.fn()
    open({ grant: grant({ source: 'Russian sacrifice', allowedTechNames: ['Agriculture'] }), onClose })
    await screen.findByRole('radiogroup', { name: 'Techs you may learn' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(undo).toHaveBeenCalledTimes(2)
    expect(undo).toHaveBeenCalledWith('g1', true)
  })

  it('Cancel on any other free tech only closes the popup', async () => {
    const undo = vi.spyOn(api, 'undoBoard').mockResolvedValue({} as PlayerView)
    const onClose = vi.fn()
    open({ onClose })
    await screen.findByRole('radiogroup', { name: 'Techs you may learn' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
    expect(undo).not.toHaveBeenCalled()
  })
})
