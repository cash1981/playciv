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
  it('marks only built-in automation before joining, even when someone copies its wording', () => {
    const text = { title: 'First exploration', description: 'Choose one tile.' }
    render(<HouseRulesView rules={[rule({ id: 'a', ...text }), rule({ id: 'b', ...text, automation: 'firstTileChoice' })]} />)
    const [manual, automatic] = screen.getAllByRole('listitem')
    expect(manual?.textContent).not.toContain('Automated by the game')
    expect(automatic?.textContent).toContain('Automated by the game')
  })

  it('lists the title and the description of every rule in order', () => {
    render(<HouseRulesView rules={[rule({ id: 'a', title: 'No Relics', description: 'Not used.' }), rule({ id: 'b' })]} />)
    const items = within(screen.getByRole('list', { name: 'House rules' })).getAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual(['No RelicsNot used.', 'Title bDescription b'])
  })

  it('turns an http(s) address into a link that opens safely in a new tab', () => {
    render(
      <HouseRulesView
        rules={[rule({ id: 'a', catalogId: 'c1', description: 'See https://playciv.app/help/Civilization%20FAQ_v2.0.pdf, then play.' })]}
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

  it("shows a player's own rule as plain text, even when it holds an address", () => {
    render(<HouseRulesView rules={[rule({ id: 'a', description: 'Rules: https://phish.example/login' })]} />)
    expect(screen.queryByRole('link')).toBeNull()
    expect(document.querySelector('.house-rule-item p')?.textContent).toBe('Rules: https://phish.example/login')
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
    render(<HouseRulesView rules={[rule({ id: 'a', catalogId: 'c1', description: text })]} />)
    expect(screen.queryByRole('link')).toBeNull()
    expect(document.querySelector('a')).toBeNull()
    // It is shown as the plain text it is
    expect(document.querySelector('.house-rule-item p')?.textContent).toBe(text)
  })

  it('removes bidirectional control characters from the title and the description', () => {
    render(
      <HouseRulesView
        rules={[rule({ id: 'a', title: 'No\u202E Relics\u2066', description: 'Read\u202D this\u2069 \u202Aplain\u202C' })]}
      />,
    )
    const item = document.querySelector('.house-rule-item') as HTMLElement
    expect(item.querySelector('h3')?.textContent).toBe('No Relics')
    expect(item.querySelector('p')?.textContent).toBe('Read this plain')
  })

  it('shows the address the browser will open, so the text and the target cannot differ', () => {
    render(<HouseRulesView rules={[rule({ id: 'a', catalogId: 'c1', description: 'Go to HTTPS://Example.COM and \u202Ehttps://evil.example/gnp.txt' })]} />)
    const links = screen.getAllByRole('link')
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['https://example.com/', 'https://evil.example/gnp.txt'])
    for (const link of links) expect(link.textContent).toBe(link.getAttribute('href'))
  })

  it('puts the rule titles at the requested heading level', () => {
    render(<HouseRulesView rules={[rule({ id: 'a' })]} headingLevel={4} />)
    expect(screen.getByRole('heading', { level: 4, name: 'Title a' })).toBeTruthy()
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
