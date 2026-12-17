// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { HouseRule } from '../lib/api.js'
import { HouseRulesPanel, HouseRulesReadDialog, HouseRulesView } from './HouseRulesView.js'

const rule = (overrides: Partial<HouseRule> & { readonly id: string }): HouseRule => ({
  title: `Title ${overrides.id}`,
  description: `Description ${overrides.id}`,
  catalogId: null,
  ...overrides,
})

afterEach(cleanup)

describe('HouseRulesView', () => {
  it('lists the title and the description of every rule in order', () => {
    render(<HouseRulesView rules={[rule({ id: 'a', title: 'No Relics', description: 'Not used.' }), rule({ id: 'b' })]} />)
    const items = within(screen.getByRole('list', { name: 'House rules' })).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual(['No RelicsNot used.', 'Title bDescription b'])
  })

  it('turns an http(s) address into a link that opens safely in a new tab', () => {
    render(
      <HouseRulesView
        rules={[rule({ id: 'a', description: 'See https://playciv.app/help/Civilization%20FAQ_v2.0.pdf, then play.' })]}
      />,
    )
    const link = screen.getByRole('link')
    expect(link.getAttribute('href')).toBe('https://playciv.app/help/Civilization%20FAQ_v2.0.pdf')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    // The comma belongs to the sentence, not to the address
    expect(link.textContent).toBe('https://playciv.app/help/Civilization%20FAQ_v2.0.pdf')
    expect(link.parentElement?.textContent).toBe('See https://playciv.app/help/Civilization%20FAQ_v2.0.pdf, then play.')
  })

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(document.cookie)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'ftp://example.com/file',
    '//evil.example/path',
    '<a href="javascript:alert(1)">click</a>',
  ])('does not make a link of %s', (text) => {
    render(<HouseRulesView rules={[rule({ id: 'a', description: text })]} />)
    expect(screen.queryByRole('link')).toBeNull()
    expect(document.querySelector('a')).toBeNull()
    // It is shown as the plain text it is
    expect(document.querySelector('.house-rule-item p')?.textContent).toBe(text)
  })

  it('never inserts the text of a rule as markup', () => {
    render(<HouseRulesView rules={[rule({ id: 'a', title: '<img src=x onerror=alert(1)>', description: '<b>bold</b>' })]} />)
    expect(document.querySelector('img')).toBeNull()
    expect(document.querySelector('b')).toBeNull()
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy()
  })
})

describe('HouseRulesPanel', () => {
  it('is absent for a standard game', () => {
    const { container } = render(<HouseRulesPanel rules={[]} />)
    expect(container.textContent).toBe('')
  })

  it('shows the rules of the game, open, with their count in the heading', () => {
    render(<HouseRulesPanel rules={[rule({ id: 'a', title: 'No Relics' }), rule({ id: 'b' })]} />)
    expect(screen.getByRole('button', { name: /House rules \(2\)/ }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('No Relics')).toBeTruthy()
  })
})

describe('HouseRulesReadDialog', () => {
  it('names the game, lists the rules and closes', () => {
    const onClose = vi.fn()
    render(<HouseRulesReadDialog gameName="Friday game" rules={[rule({ id: 'a', title: 'No Relics' })]} onClose={onClose} />)
    const dialog = screen.getByRole('dialog', { name: 'House rules' })
    expect(within(dialog).getByText('Friday game')).toBeTruthy()
    expect(within(dialog).getByText('No Relics')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
