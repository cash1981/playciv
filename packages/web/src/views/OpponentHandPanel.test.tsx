// @vitest-environment jsdom

import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpaquePlayerhand, PublicHandCounts, UnitItem } from '@civ/engine'

import { OpponentHandPanel } from './OpponentHandPanel.js'

beforeEach(() => localStorage.setItem('civ.panel.opponent-hands', 'true'))
afterEach(() => {
  cleanup()
  localStorage.removeItem('civ.panel.opponent-hands')
})

function opponent(playerId: string, username: string, publicHand: PublicHandCounts): OpaquePlayerhand {
  return { playerId, username, publicHand } as OpaquePlayerhand
}

describe('OpponentHandPanel', () => {
  it('shows one generic face-down card per item, grouped by player and category', () => {
    render(<OpponentHandPanel opponents={[
      opponent('one', 'Alice', { cultureCards: 2, huts: 1, villages: 0, greatPersons: 1, units: 3 }),
      opponent('two', 'Bob', { cultureCards: 0, huts: 0, villages: 2, greatPersons: 0, units: 1 }),
    ]} />)

    const alice = screen.getByRole('region', { name: "Alice's hand" })
    const bob = screen.getByRole('region', { name: "Bob's hand" })
    expect(within(alice).getAllByRole('listitem')).toHaveLength(7)
    expect(within(alice).getByRole('list', { name: 'Culture cards' }).children).toHaveLength(2)
    expect(within(bob).getAllByRole('listitem')).toHaveLength(3)
    expect(within(bob).getByRole('list', { name: 'Villages' }).children).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /discard|reveal|trade/i })).toBeNull()
    expect(document.querySelector('.opponent-hand img')).toBeNull()
  })

  it('updates from the selected view and never renders private item fields', () => {
    const { rerender } = render(<OpponentHandPanel opponents={[
      opponent('one', 'Alice', { cultureCards: 1, huts: 0, villages: 0, greatPersons: 0, units: 0 }),
    ]} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(1)

    rerender(<OpponentHandPanel opponents={[
      opponent('one', 'Alice', { cultureCards: 0, huts: 1, villages: 1, greatPersons: 0, units: 0 }),
    ]} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.queryByRole('heading', { name: 'Culture cards (1)' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Villages (1)' })).toBeTruthy()
    expect(document.querySelector('.opponent-hand img')).toBeNull()
  })

  it('shows the unit types in the Units heading', () => {
    render(<OpponentHandPanel opponents={[
      { ...opponent('one', 'Alice', { cultureCards: 0, huts: 0, villages: 0, greatPersons: 0, units: 3 }), unitTypes: { infantry: 2, artillery: 0, mounted: 1, aircraft: 0 } },
    ]} />)
    expect(screen.getByRole('heading', { name: 'Units (3): 2 infantry, 1 mounted' })).toBeTruthy()
  })

  it('lists the battle hand only when The Oracle names it', () => {
    const base = opponent('one', 'Alice', { cultureCards: 0, huts: 0, villages: 0, greatPersons: 0, units: 0 })
    const { rerender } = render(<OpponentHandPanel opponents={[base]} />)
    expect(screen.queryByRole('list', { name: 'Battle hand' })).toBeNull()

    const units = [
      { id: 'a', kind: 'infantry', attack: 3, health: 4 },
      { id: 'b', kind: 'mounted', attack: 2, health: 2 },
    ] as unknown as readonly UnitItem[]
    rerender(<OpponentHandPanel opponents={[{ ...base, oracleBattlehand: units }]} />)
    expect(screen.getByRole('heading', { name: 'Battle hand, shown by The Oracle (2)' })).toBeTruthy()
    const list = screen.getByRole('list', { name: 'Battle hand' })
    expect(within(list).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Infantry 3/4', 'Mounted 2/2'])
  })
})
