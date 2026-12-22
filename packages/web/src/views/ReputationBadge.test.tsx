// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { ReputationBadge } from './ReputationBadge.js'

afterEach(cleanup)

const counts = { finished: 2, overtime: 1, missedReady: 0, left: 1, kicked: 0 }

describe('ReputationBadge', () => {
  it('shows the percentage and its level, and what it is made of when tapped', () => {
    const { container } = render(<ReputationBadge name="anna" reputation={{ score: 78, counts }} />)
    const badge = screen.getByRole('button', { name: 'Reputation of anna: 78%, Good' })
    expect(badge.textContent).toBe('78% Good')
    expect(badge.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('.reputation-details')).toBeNull()

    fireEvent.click(badge)
    expect(badge.getAttribute('aria-expanded')).toBe('true')
    // Beside the badge, not inside it, so it can take a line of its own
    expect(badge.nextElementSibling?.textContent).toBe('3 finished, 1 over time, 1 left, 0 kicked, 0 missed ready')

    fireEvent.click(badge)
    expect(container.querySelector('.reputation-details')).toBeNull()
  })

  it('says New for a player nothing is known about, and nothing before it has been asked', () => {
    const { container, rerender } = render(<ReputationBadge name="bo" reputation={undefined} />)
    expect(container.textContent).toBe('')
    rerender(<ReputationBadge name="bo" reputation={{ score: null, counts }} />)
    expect(screen.getByLabelText('Reputation of bo: new player').textContent).toBe('New')
  })
})
