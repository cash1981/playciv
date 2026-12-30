// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CARDS_PER_PAGE, NO_HOUSE_RULES, HouseRulesDialog, houseRulesSummary, toHouseRuleInputs } from './HouseRulesDialog.js'
import type { HouseRulesSelection } from './HouseRulesDialog.js'

const apiMocks = vi.hoisted(() => ({ houseRuleCatalog: vi.fn() }))
vi.mock('../lib/api.js', () => ({ api: apiMocks }))

const CATALOG = [
  { id: 'c1', title: 'No Relics', description: 'Map tiles with relics are not used.' },
  { id: 'c2', title: 'Nerf Spain', description: 'Spain only gets its free buildings in its capital.' },
]

function open(value: HouseRulesSelection = NO_HOUSE_RULES) {
  const onDone = vi.fn()
  const onCancel = vi.fn()
  render(<HouseRulesDialog value={value} onDone={onDone} onCancel={onCancel} />)
  return { onDone, onCancel }
}

const dialog = (): HTMLElement => screen.getByRole('dialog', { name: 'House rules' })
const doneButton = (): HTMLButtonElement => within(dialog()).getByRole('button', { name: /^Done/ })

beforeEach(() => {
  apiMocks.houseRuleCatalog.mockResolvedValue(CATALOG)
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('HouseRulesDialog', () => {
  it('has one dialog with the list section and the own rules section', async () => {
    open()
    expect(await screen.findByRole('checkbox', { name: /No Relics/ })).toBeTruthy()
    expect(within(dialog()).getByRole('heading', { name: 'Choose from the list' })).toBeTruthy()
    expect(within(dialog()).getByRole('heading', { name: 'Your own rules' })).toBeTruthy()
    expect(screen.getByText('Map tiles with relics are not used.')).toBeTruthy()
    expect(doneButton().textContent).toBe('Done (0)')
  })

  it('returns the chosen catalog rules and counts them in the Done button', async () => {
    const { onDone } = open()
    fireEvent.click(await screen.findByRole('checkbox', { name: /No Relics/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Nerf Spain/ }))
    expect(doneButton().textContent).toBe('Done (2)')
    fireEvent.click(screen.getByRole('checkbox', { name: /No Relics/ }))
    expect(doneButton().textContent).toBe('Done (1)')

    fireEvent.click(doneButton())
    expect(onDone).toHaveBeenCalledWith({ catalogIds: ['c2'], own: [] })
  })

  it('keeps focus on a rule when ticking it moves the card to the Chosen list', async () => {
    open()
    const box = await screen.findByRole('checkbox', { name: /No Relics/ })
    box.focus()
    fireEvent.click(box)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: /No Relics/ })))
    fireEvent.click(screen.getByRole('checkbox', { name: /No Relics/ }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: /No Relics/ })))
  })

  it('adds an own rule with a title and a description, labelled and with remaining-character hints', async () => {
    const { onDone } = open()
    await screen.findByRole('checkbox', { name: /No Relics/ })
    fireEvent.click(screen.getByRole('button', { name: 'Add your own rule' }))

    const title = screen.getByLabelText('Title for rule 1')
    const description = screen.getByLabelText('Description for rule 1')
    // The new rule's title takes focus, so typing can start at once
    expect(document.activeElement).toBe(title)
    expect(title.getAttribute('maxlength')).toBe('60')
    expect(description.getAttribute('maxlength')).toBe('500')
    fireEvent.change(title, { target: { value: 'Ban Tile 7 ' } })
    fireEvent.change(description, { target: { value: 'Tile 7 is not used.' } })
    expect(screen.getByText('49 characters left')).toBeTruthy()
    expect(screen.getByText('481 characters left')).toBeTruthy()
    fireEvent.change(title, { target: { value: 'a'.repeat(59) } })
    expect(screen.getByText('1 character left')).toBeTruthy()
    fireEvent.change(title, { target: { value: 'Ban Tile 7 ' } })

    fireEvent.click(doneButton())
    expect(onDone).toHaveBeenCalledWith({ catalogIds: [], own: [{ title: 'Ban Tile 7', description: 'Tile 7 is not used.' }] })
  })

  it('removes an own rule', async () => {
    open({ catalogIds: [], own: [{ title: 'A', description: 'a' }, { title: 'B', description: 'b' }] })
    await screen.findByRole('checkbox', { name: /No Relics/ })
    fireEvent.click(screen.getByRole('button', { name: 'Remove rule 1' }))
    expect((screen.getByLabelText('Title for rule 1') as HTMLInputElement).value).toBe('B')
    expect(doneButton().textContent).toBe('Done (1)')
  })

  it('drops a blank own rule on Done', async () => {
    const { onDone } = open()
    await screen.findByRole('checkbox', { name: /No Relics/ })
    fireEvent.click(screen.getByRole('button', { name: 'Add your own rule' }))
    fireEvent.change(screen.getByLabelText('Title for rule 1'), { target: { value: '   ' } })
    expect(doneButton().textContent).toBe('Done (0)')
    fireEvent.click(doneButton())
    expect(onDone).toHaveBeenCalledWith({ catalogIds: [], own: [] })
  })

  it.each([
    ['a title without a description', 'Only a title', '', 'Add a description, or remove this rule.'],
    ['a description without a title', '', 'Only text', 'Add a title, or remove this rule.'],
  ])('blocks Done for %s, with a message', async (_name, title, description, message) => {
    const { onDone } = open()
    await screen.findByRole('checkbox', { name: /No Relics/ })
    fireEvent.click(screen.getByRole('button', { name: 'Add your own rule' }))
    fireEvent.change(screen.getByLabelText('Title for rule 1'), { target: { value: title } })
    fireEvent.change(screen.getByLabelText('Description for rule 1'), { target: { value: description } })
    // Nothing is shouted while the player is still typing
    expect(screen.queryByRole('alert')).toBeNull()

    fireEvent.click(doneButton())

    expect(screen.getByRole('alert').textContent).toBe(message)
    expect(onDone).not.toHaveBeenCalled()
    // Fixing it lets Done through
    fireEvent.change(screen.getByLabelText('Title for rule 1'), { target: { value: 'T' } })
    fireEvent.change(screen.getByLabelText('Description for rule 1'), { target: { value: 'D' } })
    fireEvent.click(doneButton())
    expect(onDone).toHaveBeenCalledWith({ catalogIds: [], own: [{ title: 'T', description: 'D' }] })
  })

  it('blocks Done for two own rules with the same text, as the server would refuse them', async () => {
    const { onDone } = open({
      catalogIds: [],
      own: [{ title: 'No relics', description: 'None  here' }, { title: ' NO RELICS ', description: 'none here' }],
    })
    await screen.findByRole('checkbox', { name: /No Relics/ })
    fireEvent.click(doneButton())
    expect(screen.getByRole('alert').textContent).toBe('This rule is already in your list.')
    expect(onDone).not.toHaveBeenCalled()
  })

  it('blocks an own rule that is the same as a rule chosen from the list, whatever the case and spacing', async () => {
    const { onDone } = open()
    fireEvent.click(await screen.findByRole('checkbox', { name: /No Relics/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Add your own rule' }))
    fireEvent.change(screen.getByLabelText('Title for rule 1'), { target: { value: ' no  RELICS ' } })
    fireEvent.change(screen.getByLabelText('Description for rule 1'), { target: { value: 'Map tiles with relics  are not used.' } })
    fireEvent.click(doneButton())

    expect(screen.getByRole('alert').textContent).toContain('same as a rule you chose from the list')
    expect(onDone).not.toHaveBeenCalled()
    // Untick the list rule and the typed one is fine
    fireEvent.click(screen.getByRole('checkbox', { name: /No Relics/ }))
    fireEvent.click(doneButton())
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('allows an own rule that is not chosen from the list even if it matches an unchosen list rule', async () => {
    const { onDone } = open()
    await screen.findByRole('checkbox', { name: /No Relics/ })
    fireEvent.click(screen.getByRole('button', { name: 'Add your own rule' }))
    fireEvent.change(screen.getByLabelText('Title for rule 1'), { target: { value: 'No Relics' } })
    fireEvent.change(screen.getByLabelText('Description for rule 1'), { target: { value: 'Map tiles with relics are not used.' } })
    fireEvent.click(doneButton())
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('shows rules kept from the list as removable when the list could not be loaded', async () => {
    apiMocks.houseRuleCatalog.mockRejectedValue(new Error('Network down'))
    const { onDone } = open({ catalogIds: ['c1', 'c2'], own: [] })
    await screen.findByRole('alert')
    expect(screen.getByText('Kept from the list: c1')).toBeTruthy()
    expect(doneButton().textContent).toBe('Done (2)')

    fireEvent.click(screen.getByRole('button', { name: 'Remove c1' }))
    expect(screen.queryByText('Kept from the list: c1')).toBeNull()
    expect(doneButton().textContent).toBe('Done (1)')
    fireEvent.click(screen.getByRole('button', { name: 'Remove c2' }))
    fireEvent.click(doneButton())
    expect(onDone).toHaveBeenCalledWith({ catalogIds: [], own: [] })
  })

  it('shows no kept rules when the list loaded', async () => {
    open({ catalogIds: ['c1'], own: [] })
    await screen.findByRole('checkbox', { name: /No Relics/ })
    expect(screen.queryByText(/Kept from the list/)).toBeNull()
  })

  const manyRules = (count: number) =>
    Array.from({ length: count }, (_unused, index) => ({ id: `c${index}`, title: `Rule ${index}`, description: `d${index}` }))
  const cardTitles = (): string[] =>
    screen.getAllByRole('checkbox').map((box) => box.closest('label')?.querySelector('strong')?.textContent ?? '')

  it('has no limit on the number of rules: every catalog rule and any number of own rules can be picked', async () => {
    const total = CARDS_PER_PAGE * 2 + 1
    const ownCount = 12
    apiMocks.houseRuleCatalog.mockResolvedValue(manyRules(total))
    const { onDone } = open()
    await screen.findAllByRole('checkbox')
    // Each tick moves the card up under Chosen, so the next unticked card is always on the first page
    for (let index = 0; index < total; index += 1) {
      const next = screen.getAllByRole('checkbox').find((box) => !(box as HTMLInputElement).checked)
      fireEvent.click(next ?? document.body)
    }
    for (let number = 1; number <= ownCount; number += 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Add your own rule' }))
      fireEvent.change(screen.getByLabelText(`Title for rule ${number}`), { target: { value: `Own ${number}` } })
      fireEvent.change(screen.getByLabelText(`Description for rule ${number}`), { target: { value: `Text ${number}` } })
    }
    expect((screen.getByRole('button', { name: 'Add your own rule' }) as HTMLButtonElement).disabled).toBe(false)
    expect(doneButton().textContent).toBe(`Done (${total + ownCount})`)
    fireEvent.click(doneButton())
    expect(onDone).toHaveBeenCalledTimes(1)
  }, 20000)

  it('shows the unticked rules a page at a time, with Previous and Next', async () => {
    apiMocks.houseRuleCatalog.mockResolvedValue(manyRules(CARDS_PER_PAGE + 3))
    open()
    await screen.findAllByRole('checkbox')
    expect(cardTitles()).toEqual(Array.from({ length: CARDS_PER_PAGE }, (_u, i) => `Rule ${i}`))
    expect(screen.getByText(`Page 1 of 2`)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(cardTitles()).toEqual(['Rule 6', 'Rule 7', 'Rule 8'])
    expect(screen.getByText('Page 2 of 2')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('has no pager when everything fits on one page', async () => {
    open()
    await screen.findByRole('checkbox', { name: /No Relics/ })
    expect(screen.queryByRole('navigation', { name: 'Pages of rules' })).toBeNull()
  })

  it('puts the ticked rules first, outside the pages, so one picked on page 2 does not disappear', async () => {
    apiMocks.houseRuleCatalog.mockResolvedValue(manyRules(CARDS_PER_PAGE + 3))
    open()
    await screen.findAllByRole('checkbox')
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('checkbox', { name: /^Rule 7\b/ }))

    // Rule 7 is now the first card, under Chosen, and the pages hold the rest
    expect(within(dialog()).getByRole('heading', { name: 'Chosen (1)' })).toBeTruthy()
    expect(cardTitles()[0]).toBe('Rule 7')
    expect((screen.getByRole('checkbox', { name: /^Rule 7\b/ }) as HTMLInputElement).checked).toBe(true)
    // The page is still valid (the last page shrank to two cards) and Rule 7 is not repeated below
    expect(cardTitles().filter((title) => title === 'Rule 7')).toHaveLength(1)

    // Unticking sends it back among the others
    fireEvent.click(screen.getByRole('checkbox', { name: /^Rule 7\b/ }))
    expect(screen.queryByRole('heading', { name: /^Chosen/ })).toBeNull()
    expect(cardTitles()).toContain('Rule 7')
  })

  it('Cancel throws the changes away and does not call Done', async () => {
    const { onDone, onCancel } = open()
    fireEvent.click(await screen.findByRole('checkbox', { name: /No Relics/ }))
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onDone).not.toHaveBeenCalled()
  })

  it('asks before Escape discards changes, and closes at once when nothing changed', async () => {
    const { onCancel } = open()
    await screen.findByRole('checkbox', { name: /No Relics/ })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(1)

    cleanup()
    const second = open()
    fireEvent.click(await screen.findByRole('checkbox', { name: /No Relics/ }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(second.onCancel).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(screen.getByRole('checkbox', { name: /No Relics/ })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(second.onCancel).toHaveBeenCalledTimes(1)
  })

  it('does not treat a pick the list no longer offers as an edit when it drops the pick', async () => {
    const { onCancel } = open({ catalogIds: ['c1', 'gone'], own: [] })
    await screen.findByRole('checkbox', { name: /No Relics/ })
    await waitFor(() => expect(doneButton().textContent).toBe('Done (1)'))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('names two ticked catalog rules that say the same thing, and blocks Done', async () => {
    apiMocks.houseRuleCatalog.mockResolvedValue([
      { id: 'c1', title: 'No Relics', description: 'Map tiles with relics are not used.' },
      { id: 'c9', title: 'no  relics', description: 'Map tiles with relics are  not used.' },
    ])
    const { onDone } = open()
    fireEvent.click(await screen.findByRole('checkbox', { name: /^No Relics/ }))
    expect(screen.queryByText(/are the same rule/)).toBeNull()
    fireEvent.click(screen.getAllByRole('checkbox')[1] as HTMLElement)
    expect(screen.getByText(/are the same rule/).textContent).toContain('No Relics')
    expect(doneButton().disabled).toBe(true)
    fireEvent.click(doneButton())
    expect(onDone).not.toHaveBeenCalled()
  })

  it('keeps the earlier selection when the dialog is opened again', async () => {
    open({ catalogIds: ['c2'], own: [{ title: 'Mine', description: 'Text' }] })
    expect(((await screen.findByRole('checkbox', { name: /Nerf Spain/ })) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('Title for rule 1') as HTMLInputElement).value).toBe('Mine')
    expect(doneButton().textContent).toBe('Done (2)')
  })

  it('forgets a selected rule the catalog no longer offers', async () => {
    const { onDone } = open({ catalogIds: ['gone', 'c1'], own: [] })
    await screen.findByRole('checkbox', { name: /No Relics/ })
    await waitFor(() => expect(doneButton().textContent).toBe('Done (1)'))
    fireEvent.click(doneButton())
    expect(onDone).toHaveBeenCalledWith({ catalogIds: ['c1'], own: [] })
  })

  it('says when the list could not be loaded, and still takes your own rules', async () => {
    apiMocks.houseRuleCatalog.mockRejectedValue(new Error('Network down'))
    const { onDone } = open()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Network down')
    expect(alert.textContent).toContain('You can still write your own')

    fireEvent.click(screen.getByRole('button', { name: 'Add your own rule' }))
    fireEvent.change(screen.getByLabelText('Title for rule 1'), { target: { value: 'T' } })
    fireEvent.change(screen.getByLabelText('Description for rule 1'), { target: { value: 'D' } })
    fireEvent.click(doneButton())
    expect(onDone).toHaveBeenCalledWith({ catalogIds: [], own: [{ title: 'T', description: 'D' }] })
  })

  it('keeps Tab inside the dialog', async () => {
    open()
    await screen.findByRole('checkbox', { name: /No Relics/ })
    doneButton().focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(dialog().contains(document.activeElement)).toBe(true)
    expect(document.activeElement).not.toBe(doneButton())
  })
})

describe('house rule selection helpers', () => {
  it('turns a selection into the create request, catalog rules first, own rules trimmed', () => {
    expect(
      toHouseRuleInputs({ catalogIds: ['c1'], own: [{ title: ' A ', description: ' B ' }] }),
    ).toEqual([{ catalogId: 'c1' }, { title: 'A', description: 'B' }])
  })

  it('summarises a selection for the button in the form', () => {
    expect(houseRulesSummary(NO_HOUSE_RULES)).toBe('None')
    expect(houseRulesSummary({ catalogIds: ['c1'], own: [] })).toBe('1 rule selected')
    expect(houseRulesSummary({ catalogIds: ['c1'], own: [{ title: 'a', description: 'b' }] })).toBe('2 rules selected')
  })
})

describe('rules the game enforces (issue #477)', () => {
  const ENFORCED = { id: 'e1', title: 'Nerf Arabs', description: 'Two random resources.', automation: 'nerfArabs' }

  it('stand under Automated by the game in a turn-based game too, and are chosen like any catalog rule', async () => {
    apiMocks.houseRuleCatalog.mockResolvedValue([...CATALOG, ENFORCED])
    const { onDone } = open()
    const box = await screen.findByRole('checkbox', { name: /Nerf Arabs/ })
    const automated = screen.getByRole('region', { name: 'Automated by the game' })
    expect(within(automated).getByRole('checkbox', { name: /Nerf Arabs/ })).toBe(box)
    expect(within(automated).queryByRole('checkbox', { name: /No Relics/ })).toBeNull()

    fireEvent.click(box)
    // It stays in its section: no second copy under "Chosen"
    expect(screen.getAllByRole('checkbox', { name: /Nerf Arabs/ })).toHaveLength(1)
    expect(screen.queryByRole('heading', { name: /^Chosen/ })).toBeNull()
    fireEvent.click(doneButton())
    expect(onDone).toHaveBeenCalledWith({ catalogIds: ['e1'], own: [] })
  })
})
