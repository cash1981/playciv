// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SocialPolicyItem } from '@civ/engine'

import { api } from '../lib/api.js'
import type { PlayerView } from '../lib/api.js'
import { itemImageUrl } from './ItemCard.js'
import { goToPanel } from './PhaseSummary.js'
import { SocialPolicyPanel } from './SocialPolicyPanel.js'

vi.mock('./PhaseSummary.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./PhaseSummary.js')>()),
  goToPanel: vi.fn(),
}))

beforeEach(() => localStorage.setItem('civ.panel.social-policy', 'true'))
afterEach(() => {
  vi.mocked(goToPanel).mockClear()
  cleanup()
  localStorage.removeItem('civ.panel.social-policy')
  vi.restoreAllMocks()
})

/** A social policy as the deck catalogue serves it (issue #101). */
const policy = (
  name: string,
  flipside: string | null,
  hidden = false,
): SocialPolicyItem => ({
  id: `policy-${name}`,
  name,
  flipside,
  description: `${name} card text`,
  hidden,
  itemNumber: 1,
  used: false,
  ownerId: hidden ? 'me' : null,
  sheetName: 'SOCIAL_POLICY',
  kind: 'socialpolicy',
  type: null,
})

/**
 * The real `SOCIAL_POLICY` sheet, all eight, in its four flipside pairs
 * (issue #175: `Military Tradition` used to point at `Patronage` instead of
 * back at `Pacifism`, a data typo corrected at parse time in `gamedata.ts`
 * rather than in the generated `gamedata-faf-waw.json` itself).
 */
const CATALOGUE: readonly SocialPolicyItem[] = [
  policy('Rationalism', 'Patronage'),
  policy('Natural Religion', 'Organized Religion'),
  policy('Expansionsim', 'Urban Development'),
  policy('Pacifism', 'Military Tradition'),
  policy('Patronage', 'Rationalism'),
  policy('Organized Religion', 'Natural Religion'),
  policy('Urban Development', 'Expansionsim'),
  policy('Military Tradition', 'Pacifism'),
]

/** One opponent exactly as `toPlayerView` sends them: revealed policies only. */
const opponent = (
  playerId: string,
  username: string,
  options: {
    readonly color?: string
    readonly civilization?: string | null
    readonly revealedPolicies?: readonly SocialPolicyItem[]
    readonly numberOfSocialPolicies?: number
  } = {},
) => ({
  playerId,
  username,
  color: options.color ?? 'Blue',
  civilization:
    options.civilization === null
      ? null
      : { name: options.civilization ?? `${username}land` },
  revealedSocialPolicies: options.revealedPolicies ?? [],
  numberOfSocialPolicies:
    options.numberOfSocialPolicies ?? options.revealedPolicies?.length ?? 0,
})

const view = (
  policiesChosen: readonly SocialPolicyItem[],
  opponents: readonly unknown[] = [],
): PlayerView =>
  ({
    activeTurn: { turnNumber: 1, waitingFor: [] },
    you: {
      playerId: 'me',
      username: 'cash1981',
      color: 'Red',
      civilization: { name: 'Rome' },
      socialPolicies: policiesChosen,
    },
    opponents,
  }) as unknown as PlayerView

/** A signed-out spectator: no `you`, so no tab of their own. */
const spectatorView = (opponents: readonly unknown[] = []): PlayerView =>
  ({ you: null, opponents }) as unknown as PlayerView

const run = async (action: () => Promise<unknown>): Promise<void> => {
  await action()
}

interface PanelOptions {
  /** The fetched catalogue (`api.socialPolicies`), what the reference lists. */
  readonly catalogue?: readonly SocialPolicyItem[]
  /** The viewer's own chosen policies (`view.you.socialPolicies`). */
  readonly policiesChosen?: readonly SocialPolicyItem[]
  readonly opponents?: readonly unknown[]
  readonly spectator?: boolean
  readonly readOnly?: boolean
}

function renderPanel({
  catalogue = [],
  policiesChosen = [],
  opponents = [],
  spectator = false,
  readOnly = false,
}: PanelOptions = {}): HTMLElement {
  vi.spyOn(api, 'socialPolicies').mockResolvedValue([...catalogue])
  const { container } = render(
    <SocialPolicyPanel
      gameId="game-1"
      busy={false}
      run={run}
      view={spectator ? spectatorView(opponents) : view(policiesChosen, opponents)}
      reloadCount={0}
      readOnly={readOnly}
    />,
  )
  return container
}

function tabNames(): (string | null)[] {
  return screen.getAllByRole('tab').map((tab) => tab.textContent)
}

function activePanel(container: HTMLElement): HTMLElement {
  const panel = container.querySelector<HTMLElement>('[role="tabpanel"]')
  if (panel === null) throw new Error('the tab panel is not rendered')
  return panel
}

describe('SocialPolicyPanel tabs', () => {
  it('opens on the viewer\'s own tab and shows the cards with their controls', () => {
    const container = renderPanel({
      policiesChosen: [policy('Rationalism', 'Patronage', true), policy('Pacifism', null)],
    })

    expect(tabNames()).toEqual(['cash1981'])
    const panel = activePanel(container)
    expect(panel.querySelectorAll('.card')).toHaveLength(2)
    expect(panel.textContent).toContain('Rationalism')
    expect(panel.textContent).toContain('flipside: Patronage')
    expect(panel.textContent).toContain('hidden')
    expect(panel.textContent).toContain('revealed')
    expect(screen.getAllByRole('button', { name: 'Reveal' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(2)
  })

  it('reveals the viewer\'s own hidden policy through the shared runner', async () => {
    const reveal = vi
      .spyOn(api, 'revealSocialPolicy')
      .mockResolvedValue({} as PlayerView)
    renderPanel({ policiesChosen: [policy('Rationalism', 'Patronage', true)] })

    fireEvent.click(screen.getByRole('button', { name: 'Reveal' }))

    await waitFor(() => expect(reveal).toHaveBeenCalledWith('game-1', 'Rationalism'))
  })

  it('shows one tab per player and swaps to the revealed cards of another', () => {
    const container = renderPanel({
      policiesChosen: [policy('Rationalism', 'Patronage', true)],
      opponents: [
        opponent('p2', 'Egil', {
          color: 'Blue',
          revealedPolicies: [policy('Organized Religion', 'Natural Religion')],
        }),
        opponent('p3', 'Kari', { color: 'Green' }),
      ],
    })

    expect(tabNames()).toEqual(['cash1981', 'Egil', 'Kari'])
    expect(activePanel(container).textContent).toContain('Rationalism')

    fireEvent.click(screen.getByRole('tab', { name: 'Egil' }))

    const panel = activePanel(container)
    expect(panel.textContent).toContain('Organized Religion')
    expect(panel.textContent).toContain('Natural Religion')
    // The viewer's own cards are not stacked below any more (issue #140).
    expect(panel.textContent).not.toContain('Rationalism')
    // Another player's cards are read-only.
    expect(screen.queryByRole('button', { name: 'Reveal' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
  })

  it('says none chosen on the own tab and uses the public count on another player\'s', () => {
    const container = renderPanel({
      opponents: [
        opponent('p2', 'Egil'),
        opponent('p3', 'Kari', { numberOfSocialPolicies: 2 }),
      ],
    })

    expect(activePanel(container).textContent).toContain('None chosen.')

    fireEvent.click(screen.getByRole('tab', { name: 'Egil' }))

    expect(activePanel(container).textContent).toContain('Has not chosen any social policies.')

    fireEvent.click(screen.getByRole('tab', { name: 'Kari' }))

    expect(activePanel(container).textContent).toContain(
      'Has chosen social policies, but not revealed any.',
    )
  })

  it('gives a spectator a tab per player, no own tab, and the reference', async () => {
    renderPanel({
      spectator: true,
      catalogue: CATALOGUE,
      opponents: [opponent('p2', 'Egil'), opponent('p3', 'Kari')],
    })

    expect(tabNames()).toEqual(['Egil', 'Kari'])
    await screen.findByRole('option', { name: 'Rationalism' })
    expect((screen.getByLabelText('Choose a social policy') as HTMLSelectElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Choose' }) as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Show social policy card reference' }))

    expect(document.querySelectorAll('.reference-card')).toHaveLength(CATALOGUE.length)
  })
})

describe('SocialPolicyPanel card reference', () => {
  it('opens a reference with every policy, its picture, text and flipside', async () => {
    renderPanel({ catalogue: CATALOGUE })
    await screen.findByRole('option', { name: 'Rationalism' })

    fireEvent.click(screen.getByRole('button', { name: 'Show social policy card reference' }))

    expect(document.querySelectorAll('.reference-card')).toHaveLength(CATALOGUE.length)
    for (const card of CATALOGUE) {
      const heading = screen.getByRole('heading', { name: card.name })
      const article = heading.closest('.reference-card')
      expect(article).not.toBeNull()
      expect(article?.querySelector('img')?.getAttribute('src')).toBe(itemImageUrl(card))
      expect(article?.textContent).toContain(`${card.name} card text`)
      expect(article?.textContent).toContain(`Flipside: ${card.flipside}`)
    }
  })

  it('closes on Escape and returns focus to the ? button', () => {
    renderPanel({ catalogue: CATALOGUE })
    const help = screen.getByRole('button', { name: 'Show social policy card reference' })

    fireEvent.click(help)
    expect(screen.getByRole('dialog')).toBeTruthy()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(help)
  })
})

describe('SocialPolicyPanel availability', () => {
  it('greys out the chosen policy and one whose flipside is chosen, naming the reason', async () => {
    renderPanel({ catalogue: CATALOGUE, policiesChosen: [policy('Rationalism', 'Patronage')] })
    await screen.findByRole('option', { name: 'Rationalism — already chosen' })

    const select = screen.getByRole('combobox', {
      name: 'Choose a social policy',
    }) as HTMLSelectElement
    expect([...select.options].map((option) => [option.textContent, option.disabled])).toEqual([
      ['choose a card …', false],
      ['Rationalism — already chosen', true],
      ['Natural Religion', false],
      ['Expansionsim', false],
      ['Pacifism', false],
      ['Patronage — flipside of Rationalism', true],
      ['Organized Religion', false],
      ['Urban Development', false],
      ['Military Tradition', false],
    ])
    const message = screen.getByRole('status').textContent ?? ''
    expect(message).toContain('Rationalism (already chosen)')
    expect(message).toContain('Patronage (flipside of Rationalism)')
  })

  it('blocks Military Tradition once Pacifism is chosen (issue #175)', async () => {
    renderPanel({
      catalogue: CATALOGUE,
      policiesChosen: [policy('Pacifism', 'Military Tradition')],
    })
    await screen.findByRole('option', { name: 'Pacifism — already chosen' })

    const select = screen.getByRole('combobox', {
      name: 'Choose a social policy',
    }) as HTMLSelectElement
    const byLabel = new Map([...select.options].map((option) => [option.textContent, option.disabled]))
    expect(byLabel.get('Pacifism — already chosen')).toBe(true)
    expect(byLabel.get('Military Tradition — flipside of Pacifism')).toBe(true)
    // Unrelated pairs stay unaffected.
    expect(byLabel.get('Patronage')).toBe(false)
  })

  it('blocks Pacifism once Military Tradition is chosen (the other direction of the same pair)', async () => {
    renderPanel({
      catalogue: CATALOGUE,
      policiesChosen: [policy('Military Tradition', 'Pacifism')],
    })
    await screen.findByRole('option', { name: 'Military Tradition — already chosen' })

    const select = screen.getByRole('combobox', {
      name: 'Choose a social policy',
    }) as HTMLSelectElement
    const byLabel = new Map([...select.options].map((option) => [option.textContent, option.disabled]))
    expect(byLabel.get('Military Tradition — already chosen')).toBe(true)
    expect(byLabel.get('Pacifism — flipside of Military Tradition')).toBe(true)
  })

  it('chooses an available policy through the shared runner', async () => {
    const choose = vi.spyOn(api, 'chooseSocialPolicy').mockResolvedValue(view([], []))
    renderPanel({ catalogue: CATALOGUE })
    await screen.findByRole('option', { name: 'Rationalism' })

    fireEvent.change(screen.getByRole('combobox', { name: 'Choose a social policy' }), {
      target: { value: 'Rationalism' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Choose' }))

    await waitFor(() => expect(choose).toHaveBeenCalledWith('game-1', 'Rationalism'))
  })
})


describe('SocialPolicyPanel read-only', () => {
  it('disables the picker and the own-card controls for a player in a read-only view', async () => {
    renderPanel({ catalogue: CATALOGUE, policiesChosen: [policy('Rationalism', 'Patronage', true)], readOnly: true })
    await screen.findByRole('option', { name: 'Natural Religion' })

    expect((screen.getByLabelText('Choose a social policy') as HTMLSelectElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Choose' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Reveal' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Remove' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

/** The own view with the slots of issue #378; `null` is a replayed revision. */
type Slots = { readonly maximum: number; readonly held: number; readonly free: number } | null
const slotsView = (slots: Slots, civilization = 'Rome'): PlayerView =>
  ({
    activeTurn: { turnNumber: 1, waitingFor: [] },
    you: { playerId: 'me', username: 'cash1981', color: 'Red', civilization: { name: civilization }, socialPolicies: [], socialPolicySlots: slots },
    opponents: [],
  }) as unknown as PlayerView

const panelWith = (viewed: PlayerView) => (
  <SocialPolicyPanel gameId="game-1" busy={false} run={run} view={viewed} reloadCount={0} />
)

describe('SocialPolicyPanel before a policy can be chosen', () => {
  const free = { maximum: 1, held: 0, free: 1 }

  it.each([
    ['the game has not started', { activeTurn: null }, 'You choose a social policy once the game has started'],
    ['no civilization is chosen', { you: { ...slotsView(free).you, civilization: null } }, 'You choose a social policy once you have chosen your civilization'],
  ])('offers nothing while %s', async (_, change, message) => {
    vi.spyOn(api, 'socialPolicies').mockResolvedValue([policy('Rationalism', 'Natural Religion')])
    const { rerender } = render(panelWith(slotsView(free)))
    await screen.findByRole('option', { name: 'Rationalism' })
    // A policy picked while it was allowed, so only the block keeps Choose disabled
    fireEvent.change(screen.getByRole('combobox', { name: 'Choose a social policy' }), { target: { value: 'Rationalism' } })
    expect((screen.getByRole('button', { name: 'Choose' }) as HTMLButtonElement).disabled).toBe(false)
    rerender(panelWith({ ...slotsView(free), ...change } as unknown as PlayerView))
    expect(screen.getByText(message)).toBeTruthy()
    expect(screen.queryByText(/You may adopt/)).toBeNull()
    expect((screen.getByRole('combobox', { name: 'Choose a social policy' }) as HTMLSelectElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Choose' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('SocialPolicyPanel held policies while blocked', () => {
  it('can still be revealed and removed', async () => {
    const held = { ...policy('Rationalism', 'Natural Religion'), hidden: true }
    vi.spyOn(api, 'socialPolicies').mockResolvedValue([held])
    render(panelWith({ ...view([held]), activeTurn: null } as PlayerView))
    expect(((await screen.findByRole('button', { name: /Reveal/ })) as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByRole('button', { name: /Remove/ }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('SocialPolicyPanel slots (issue #378)', () => {
  const choose = () => screen.getByRole('button', { name: 'Choose' }) as HTMLButtonElement
  const pick = async () => {
    await screen.findByRole('option', { name: 'Rationalism' })
    fireEvent.change(screen.getByRole('combobox', { name: 'Choose a social policy' }), { target: { value: 'Rationalism' } })
  }
  const slotsStatus = () => screen.queryAllByRole('status').map((node) => node.textContent ?? '').find((text) => text.startsWith('You ')) ?? ''

  beforeEach(() => {
    vi.spyOn(api, 'socialPolicies').mockResolvedValue([...CATALOGUE])
  })

  it('says how many more policies may be adopted and lets Choose through', async () => {
    render(panelWith(slotsView({ maximum: 2, held: 1, free: 1 })))
    await pick()
    expect(slotsStatus()).toBe('You may adopt 1 more social policy')
    expect(choose().disabled).toBe(false)
  })

  it('uses the plural for several free slots', () => {
    render(panelWith(slotsView({ maximum: 3, held: 0, free: 3 })))
    expect(slotsStatus()).toBe('You may adopt 3 more social policies')
  })

  it('disables Choose with the reason at the maximum, and names the French extra policy', async () => {
    const { unmount } = render(panelWith(slotsView({ maximum: 1, held: 1, free: 0 })))
    await pick()
    expect(slotsStatus()).toBe('You hold the most social policies you may (1): one per built city')
    expect(choose().disabled).toBe(true)
    expect(choose().title).toBe('You hold the most social policies you may (1): one per built city')
    unmount()
    render(panelWith(slotsView({ maximum: 3, held: 3, free: 0 }, 'French')))
    expect(slotsStatus()).toBe('You hold the most social policies you may (3): one per built city, one more for the French')
  })

  it('tells the player to remove one when over the maximum', async () => {
    render(panelWith(slotsView({ maximum: 1, held: 2, free: 0 })))
    await pick()
    expect(slotsStatus()).toBe('You hold 2, more than the 1 you may: remove one')
    expect(choose().disabled).toBe(true)
  })

  it('shows no line and does not block Choose without slots (a replayed revision or a spectator)', async () => {
    render(panelWith(slotsView(null)))
    await pick()
    expect(slotsStatus()).toBe('')
    expect(choose().disabled).toBe(false)
  })

  it('scrolls to the panel once when a slot is gained, not on the first render and not when it drops', () => {
    const { rerender } = render(panelWith(slotsView({ maximum: 1, held: 0, free: 1 })))
    expect(goToPanel).not.toHaveBeenCalled()
    rerender(panelWith(slotsView({ maximum: 1, held: 1, free: 0 })))
    expect(goToPanel).not.toHaveBeenCalled()
    rerender(panelWith(slotsView({ maximum: 2, held: 1, free: 1 })))
    expect(goToPanel).toHaveBeenCalledExactlyOnceWith('social-policy', true, true)
    // The same value again, and a replayed revision (null), change nothing
    rerender(panelWith(slotsView({ maximum: 2, held: 1, free: 1 })))
    rerender(panelWith(slotsView(null)))
    rerender(panelWith(slotsView({ maximum: 2, held: 1, free: 1 })))
    expect(goToPanel).toHaveBeenCalledTimes(1)
  })

  it('does not scroll when a policy is taken back at the maximum (a switch or an undo), only when the maximum rises', () => {
    const { rerender } = render(panelWith(slotsView({ maximum: 1, held: 1, free: 0 })))
    rerender(panelWith(slotsView({ maximum: 1, held: 0, free: 1 })))
    expect(goToPanel).not.toHaveBeenCalled()
  })

  it('does not scroll when the first view with slots already has a free one', () => {
    render(panelWith(slotsView({ maximum: 2, held: 0, free: 2 })))
    expect(goToPanel).not.toHaveBeenCalled()
  })
})
