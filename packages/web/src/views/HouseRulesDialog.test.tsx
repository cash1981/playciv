// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { NO_HOUSE_RULES, HouseRulesDialog, houseRulesSummary, toHouseRuleInputs } from './HouseRulesDialog.js'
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

  it('allows at most ten rules in total, catalog and own together', async () => {
    const catalog = Array.from({ length: 12 }, (_unused, index) => ({ id: `c${index}`, title: `Rule ${index}`, description: `d${index}` }))
    apiMocks.houseRuleCatalog.mockResolvedValue(catalog)
    open()
    for (let index = 0; index < 8; index += 1) {
      fireEvent.click(await screen.findByRole('checkbox', { name: new RegExp(`^Rule ${index}\\b`) }))
    }
    fireEvent.click(screen.getByRole('button', { name: 'Add your own rule' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add your own rule' }))
    for (const number of [1, 2]) {
      fireEvent.change(screen.getByLabelText(`Title for rule ${number}`), { target: { value: `Own ${number}` } })
      fireEvent.change(screen.getByLabelText(`Description for rule ${number}`), { target: { value: `Text ${number}` } })
    }

    // Ten in total: no further own rule, and the unchecked cards are locked
    expect((screen.getByRole('button', { name: 'Add your own rule' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('checkbox', { name: /^Rule 9\b/ }) as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText('A game can have at most 10 rules.')).toBeTruthy()
    // A chosen card can still be unchecked, which frees a place
    fireEvent.click(screen.getByRole('checkbox', { name: /^Rule 0\b/ }))
    expect((screen.getByRole('button', { name: 'Add your own rule' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('does not let an empty row use up a place: only rules that would be sent count', async () => {
    const catalog = Array.from({ length: 12 }, (_unused, index) => ({ id: `c${index}`, title: `Rule ${index}`, description: `d${index}` }))
    apiMocks.houseRuleCatalog.mockResolvedValue(catalog)
    open()
    for (let index = 0; index < 9; index += 1) {
      fireEvent.click(await screen.findByRole('checkbox', { name: new RegExp(`^Rule ${index}\\b`) }))
    }
    fireEvent.click(screen.getByRole('button', { name: 'Add your own rule' }))

    // Nine rules and an empty row: no more rows, but the tenth place is still free on the list
    expect((screen.getByRole('button', { name: 'Add your own rule' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Remove an empty row to add another rule.')).toBeTruthy()
    expect((screen.getByRole('checkbox', { name: /^Rule 9\b/ }) as HTMLInputElement).disabled).toBe(false)
    expect(screen.queryByText('A game can have at most 10 rules.')).toBeNull()
  })

  it('warns when the list goes past ten and blocks Done until some are removed', async () => {
    const catalog = Array.from({ length: 10 }, (_unused, index) => ({ id: `c${index}`, title: `Rule ${index}`, description: `d${index}` }))
    apiMocks.houseRuleCatalog.mockResolvedValue(catalog)
    const { onDone } = open()
    for (let index = 0; index < 9; index += 1) {
      fireEvent.click(await screen.findByRole('checkbox', { name: new RegExp(`^Rule ${index}\\b`) }))
    }
    fireEvent.click(screen.getByRole('button', { name: 'Add your own rule' }))
    // The empty row held a place, so the tenth card is still open: ticking it and then filling the row makes eleven
    fireEvent.click(screen.getByRole('checkbox', { name: /^Rule 9\b/ }))
    fireEvent.change(screen.getByLabelText('Title for rule 1'), { target: { value: 'Extra' } })
    fireEvent.change(screen.getByLabelText('Description for rule 1'), { target: { value: 'Extra text.' } })

    expect(screen.getByText(/That is more than 10 rules/)).toBeTruthy()
    const done = screen.getByRole('button', { name: /^Done/ }) as HTMLButtonElement
    expect(done.disabled).toBe(true)
    fireEvent.click(done)
    expect(onDone).not.toHaveBeenCalled()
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
