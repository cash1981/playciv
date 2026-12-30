// @vitest-environment jsdom

import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpaqueHandCard, OpaquePlayerhand, PublicHandCounts } from '@civ/engine'

import { OpponentHandPanel } from './OpponentHandPanel.js'

const ALLOWED_IMAGE_URLS = new Set([
  '/items/culture1_back.png',
  '/items/culture2_back.png',
  '/items/culture3_back.png',
  '/board/resources/hut.png',
  '/board/resources/village.png',
  '/status-icons/infantry.png',
  '/status-icons/artillery.png',
  '/status-icons/mounted.png',
  '/status-icons/aircraft.png',
  '/board/great%20people/artist.png',
  '/board/great%20people/builder.png',
  '/board/great%20people/general.png',
  '/board/great%20people/humanitarian.png',
  '/board/great%20people/merchant.png',
  '/board/great%20people/scientist.png',
  '/items/greatperson_back.jpg',
])

beforeEach(() => localStorage.setItem('civ.panel.opponent-hands', 'true'))
afterEach(() => {
  cleanup()
  localStorage.removeItem('civ.panel.opponent-hands')
})

function opponent(
  playerId: string,
  username: string,
  publicHand: PublicHandCounts,
  handCardsOverride?: readonly OpaqueHandCard[],
): OpaquePlayerhand {
  let number = 0
  const handCards = handCardsOverride ?? (Object.keys(publicHand) as (keyof PublicHandCounts)[]).flatMap((category) =>
    Array.from({ length: publicHand[category] }, (): OpaqueHandCard => {
      number += 1
      if (category === 'cultureCards') return { category, itemNumber: number, cultureLevel: 2 }
      if (category === 'units') return { category, itemNumber: number, unitType: 'infantry' }
      if (category === 'greatPersons') return { category, itemNumber: number, greatPersonType: 'scientist' }
      return { category, itemNumber: number }
    }),
  )
  return { playerId, username, publicHand, handCards } as unknown as OpaquePlayerhand
}

function expectOnlyAllowedGenericImages(): void {
  const images = [...document.querySelectorAll('.opponent-hand img')]
  for (const img of images) {
    expect(ALLOWED_IMAGE_URLS.has(img.getAttribute('src') ?? '')).toBe(true)
  }
}

describe('OpponentHandPanel', () => {
  it('shows one generic face-down item per card, grouped by player and category, using only allowlisted art', () => {
    render(<OpponentHandPanel opponents={[
      opponent('one', 'Alice', { cultureCards: 2, huts: 1, villages: 0, greatPersons: 1, units: 3 }),
      opponent('two', 'Bob', { cultureCards: 0, huts: 0, villages: 2, greatPersons: 0, units: 1 }),
    ]} />)

    const alice = screen.getByRole('region', { name: "Alice's hand" })
    const bob = screen.getByRole('region', { name: "Bob's hand" })
    expect(within(alice).getAllByRole('listitem')).toHaveLength(7)
    const cultureList = within(alice).getByRole('list', { name: 'Culture cards' })
    expect(cultureList.children).toHaveLength(2)
    expect([...cultureList.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual([
      '/items/culture2_back.png',
      '/items/culture2_back.png',
    ])
    expect(within(bob).getAllByRole('listitem')).toHaveLength(3)
    expect(within(bob).getByRole('list', { name: 'Huts & villages' }).children).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /discard|reveal|trade/i })).toBeNull()
    expectOnlyAllowedGenericImages()
  })

  it('updates from the selected view and never renders private item fields', () => {
    const { rerender } = render(<OpponentHandPanel opponents={[
      opponent('one', 'Alice', { cultureCards: 1, huts: 0, villages: 0, greatPersons: 0, units: 0 }),
    ]} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByRole('listitem', { name: 'Face-down card, level 2, item number 1' }).querySelector('img')?.getAttribute('src')).toBe('/items/culture2_back.png')
    expectOnlyAllowedGenericImages()

    rerender(<OpponentHandPanel opponents={[
      opponent('one', 'Alice', { cultureCards: 0, huts: 1, villages: 1, greatPersons: 0, units: 0 }),
    ]} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.queryByRole('heading', { name: 'Culture cards (1)' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Huts & villages (2)' })).toBeTruthy()
    const tokens = within(screen.getByRole('list', { name: 'Huts & villages' })).getAllByRole('listitem')
    expect(tokens.map((el) => el.getAttribute('aria-label'))).toEqual([
      'Face-down hut token, item number 1',
      'Face-down village token, item number 2',
    ])
    expect(tokens[0]?.querySelector('img')?.getAttribute('src')).toBe('/board/resources/hut.png')
    expect(tokens[1]?.querySelector('img')?.getAttribute('src')).toBe('/board/resources/village.png')
    expectOnlyAllowedGenericImages()
  })

  it('merges huts and villages under one heading, sorted huts first then by item number', () => {
    render(<OpponentHandPanel opponents={[
      opponent('one', 'Alice', { cultureCards: 0, huts: 2, villages: 2, greatPersons: 0, units: 0 }, [
        { category: 'villages', itemNumber: 12 },
        { category: 'huts', itemNumber: 30 },
        { category: 'villages', itemNumber: 5 },
        { category: 'huts', itemNumber: 9 },
      ]),
    ]} />)

    expect(screen.getByRole('heading', { name: 'Huts & villages (4)' })).toBeTruthy()
    const items = within(screen.getByRole('list', { name: 'Huts & villages' })).getAllByRole('listitem')
    expect(items.map((el) => el.getAttribute('aria-label'))).toEqual([
      'Face-down hut token, item number 9',
      'Face-down hut token, item number 30',
      'Face-down village token, item number 5',
      'Face-down village token, item number 12',
    ])
    expect(items.map((el) => el.querySelector('img')?.getAttribute('src'))).toEqual([
      '/board/resources/hut.png',
      '/board/resources/hut.png',
      '/board/resources/village.png',
      '/board/resources/village.png',
    ])
    expectOnlyAllowedGenericImages()
  })

  it('writes each card\'s item number under its image, and keeps Level N on culture cards', () => {
    render(<OpponentHandPanel opponents={[opponent('one', 'Alice', { cultureCards: 1, huts: 1, villages: 0, greatPersons: 0, units: 0 })]} />)

    const culture = screen.getByRole('listitem', { name: 'Face-down card, level 2, item number 1' })
    expect(culture.textContent).toBe('Level 2#1')
    expect(culture.querySelector('img')?.getAttribute('src')).toBe('/items/culture2_back.png')

    const hut = screen.getByRole('listitem', { name: 'Face-down hut token, item number 2' })
    expect(hut.textContent).toBe('#2')
    expect(hut.querySelector('img')?.getAttribute('src')).toBe('/board/resources/hut.png')
  })

  it('shows culture card images sorted by level then item number, and leaves untyped culture cards blank', () => {
    render(<OpponentHandPanel opponents={[
      opponent('one', 'Alice', { cultureCards: 5, huts: 0, villages: 0, greatPersons: 0, units: 0 }, [
        { category: 'cultureCards', itemNumber: 11, cultureLevel: 3 },
        { category: 'cultureCards', itemNumber: 9, cultureLevel: 1 },
        { category: 'cultureCards', itemNumber: 15 },
        { category: 'cultureCards', itemNumber: 4, cultureLevel: 1 },
        { category: 'cultureCards', itemNumber: 7, cultureLevel: 2 },
      ]),
    ]} />)

    const items = within(screen.getByRole('list', { name: 'Culture cards' })).getAllByRole('listitem')
    expect(items.map((el) => el.getAttribute('aria-label'))).toEqual([
      'Face-down card, level 1, item number 4',
      'Face-down card, level 1, item number 9',
      'Face-down card, level 2, item number 7',
      'Face-down card, level 3, item number 11',
      'Face-down card, item number 15',
    ])
    expect(items.slice(0, 4).map((el) => el.querySelector('img')?.getAttribute('src'))).toEqual([
      '/items/culture1_back.png',
      '/items/culture1_back.png',
      '/items/culture2_back.png',
      '/items/culture3_back.png',
    ])
    expect(items[4]?.querySelector('img')).toBeNull()
    expectOnlyAllowedGenericImages()
  })

  it('shows unit type images sorted by unit type then item number, and leaves untyped units blank', () => {
    render(<OpponentHandPanel opponents={[
      opponent('one', 'Alice', { cultureCards: 0, huts: 0, villages: 0, greatPersons: 0, units: 6 }, [
        { category: 'units', itemNumber: 3, unitType: 'aircraft' },
        { category: 'units', itemNumber: 9, unitType: 'infantry' },
        { category: 'units', itemNumber: 12 },
        { category: 'units', itemNumber: 2, unitType: 'infantry' },
        { category: 'units', itemNumber: 7, unitType: 'mounted' },
        { category: 'units', itemNumber: 5, unitType: 'artillery' },
      ]),
    ]} />)

    const items = within(screen.getByRole('list', { name: 'Units' })).getAllByRole('listitem')
    expect(items.map((el) => el.getAttribute('aria-label'))).toEqual([
      'Face-down infantry card, item number 2',
      'Face-down infantry card, item number 9',
      'Face-down artillery card, item number 5',
      'Face-down mounted card, item number 7',
      'Face-down aircraft card, item number 3',
      'Face-down card, item number 12',
    ])
    expect(items.slice(0, 5).map((el) => el.querySelector('img')?.getAttribute('src'))).toEqual([
      '/status-icons/infantry.png',
      '/status-icons/infantry.png',
      '/status-icons/artillery.png',
      '/status-icons/mounted.png',
      '/status-icons/aircraft.png',
    ])
    expect(items[5]?.querySelector('img')).toBeNull()
    expectOnlyAllowedGenericImages()
  })

  it('shows Great Person marker images sorted by type then item number, with card-back fallback', () => {
    render(<OpponentHandPanel opponents={[
      opponent('one', 'Alice', { cultureCards: 0, huts: 0, villages: 0, greatPersons: 4, units: 0 }, [
        { category: 'greatPersons', itemNumber: 8, greatPersonType: 'scientist' },
        { category: 'greatPersons', itemNumber: 4 },
        { category: 'greatPersons', itemNumber: 6, greatPersonType: 'artist' },
        { category: 'greatPersons', itemNumber: 1, greatPersonType: 'artist' },
      ]),
    ]} />)

    const items = within(screen.getByRole('list', { name: 'Great people' })).getAllByRole('listitem')
    expect(items.map((el) => el.getAttribute('aria-label'))).toEqual([
      'Face-down Artist or Thinker Great Person card, item number 1',
      'Face-down Artist or Thinker Great Person card, item number 6',
      'Face-down Scientist Great Person card, item number 8',
      'Face-down Great Person card, item number 4',
    ])
    expect(items.map((el) => el.querySelector('img')?.getAttribute('src'))).toEqual([
      '/board/great%20people/artist.png',
      '/board/great%20people/artist.png',
      '/board/great%20people/scientist.png',
      '/items/greatperson_back.jpg',
    ])
    expect(items[3]?.classList.contains('opponent-hand-card--cover')).toBe(true)
    expectOnlyAllowedGenericImages()
  })

  it('shows revealed Great Persons face-up with name and tooltip before hidden ones of the same type', () => {
    render(<OpponentHandPanel opponents={[
      opponent('one', 'Alice', { cultureCards: 0, huts: 0, villages: 0, greatPersons: 2, units: 0 }, [
        { category: 'greatPersons', itemNumber: 260, greatPersonType: 'builder' },
        {
          category: 'greatPersons',
          itemNumber: 282,
          greatPersonType: 'builder',
          revealedName: 'Henry Ford',
          revealedImage: 'kleinHenryFord.png',
          revealedDescription: 'Your travel speed is increased by 1.',
        },
      ]),
    ]} />)

    const items = within(screen.getByRole('list', { name: 'Great people' })).getAllByRole('listitem')
    expect(items.map((el) => el.getAttribute('aria-label'))).toEqual([
      'Henry Ford, Builder or Inventor, item number 282',
      'Face-down Builder or Inventor Great Person card, item number 260',
    ])
    const revealed = items[0]
    expect(revealed?.classList.contains('opponent-hand-card--revealed')).toBe(true)
    expect(revealed?.querySelector('img')?.getAttribute('src')).toBe('/items/kleinHenryFord.png')
    expect(revealed?.textContent).toBe('Henry Ford#282')
    expect(revealed?.getAttribute('title')).toBe('Henry Ford, Builder or Inventor, item number 282 — Your travel speed is increased by 1.')
    expect(items[1]?.querySelector('img')?.getAttribute('src')).toBe('/board/great%20people/builder.png')
  })

  it('falls back to marker art and plain title when a revealed Great Person lacks image or description', () => {
    render(<OpponentHandPanel opponents={[
      opponent('one', 'Alice', { cultureCards: 0, huts: 0, villages: 0, greatPersons: 1, units: 0 }, [
        {
          category: 'greatPersons',
          itemNumber: 91,
          greatPersonType: 'scientist',
          revealedName: 'Marie Curie',
        },
      ]),
    ]} />)

    const item = screen.getByRole('listitem', { name: 'Marie Curie, Scientist, item number 91' })
    expect(item.querySelector('img')?.getAttribute('src')).toBe('/board/great%20people/scientist.png')
    expect(item.getAttribute('title')).toBe('Marie Curie, Scientist, item number 91')
    expect(item.textContent).toBe('Marie Curie#91')
  })

  it('shows the level alone when the game sends no item numbers', () => {
    const old = opponent('one', 'Alice', { cultureCards: 1, huts: 0, villages: 0, greatPersons: 0, units: 0 }, [
      { category: 'cultureCards', cultureLevel: 2 },
    ])
    render(<OpponentHandPanel opponents={[old]} />)

    expect(screen.getByRole('listitem', { name: 'Face-down card, level 2' }).textContent).toBe('Level 2')
  })

  it('falls back to category artwork or blank cards when the server sends counts only', () => {
    render(<OpponentHandPanel opponents={[{
      playerId: 'one',
      username: 'Alice',
      publicHand: { cultureCards: 1, huts: 2, villages: 1, greatPersons: 1, units: 1 },
    } as OpaquePlayerhand]} />)
    const huts = screen.getAllByRole('listitem', { name: 'Face-down hut token' })
    expect(huts).toHaveLength(2)
    expect(huts.map((el) => el.querySelector('img')?.getAttribute('src'))).toEqual([
      '/board/resources/hut.png',
      '/board/resources/hut.png',
    ])
    expect(screen.getByRole('listitem', { name: 'Face-down village token' }).querySelector('img')?.getAttribute('src')).toBe('/board/resources/village.png')
    expect(screen.getByRole('listitem', { name: 'Face-down Great Person card' }).querySelector('img')?.getAttribute('src')).toBe('/items/greatperson_back.jpg')
    expect(screen.getAllByRole('listitem', { name: 'Face-down card' })).toHaveLength(2)
    expectOnlyAllowedGenericImages()
  })

  it('shows the unit types in the Units heading', () => {
    render(<OpponentHandPanel opponents={[
      { ...opponent('one', 'Alice', { cultureCards: 0, huts: 0, villages: 0, greatPersons: 0, units: 3 }), unitTypes: { infantry: 2, artillery: 0, mounted: 1, aircraft: 0 } },
    ]} />)
    expect(screen.getByRole('heading', { name: 'Units (3): 2 infantry, 1 mounted' })).toBeTruthy()
  })

})
