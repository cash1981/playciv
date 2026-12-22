// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { ReputationBadge } from './ReputationBadge.js'

afterEach(cleanup)

const counts = { finished: 2, overtime: 1, missedReady: 0, left: 1, kicked: 0 }

describe('ReputationBadge', () => {
  it('shows the percentage, its level and what it is made of', () => {
    render(<ReputationBadge name="anna" reputation={{ score: 78, counts }} />)
    expect(screen.getByLabelText('Reputation of anna: 78%, Good').textContent).toBe('78%')
    expect(screen.getByText('Good.').parentElement?.textContent)
      .toBe('Good. 3 finished, 1 over time, 1 left, 0 kicked, 0 missed ready')
  })

  it('says New for a player nothing is known about, and nothing before it has been asked', () => {
    const { container, rerender } = render(<ReputationBadge name="bo" reputation={undefined} />)
    expect(container.textContent).toBe('')
    rerender(<ReputationBadge name="bo" reputation={{ score: null, counts }} />)
    expect(screen.getByLabelText('Reputation of bo: new player').textContent).toBe('New')
  })
})
