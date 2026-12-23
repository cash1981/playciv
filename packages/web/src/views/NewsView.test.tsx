// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '../lib/api.js'
import { NewsView } from './NewsView.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('NewsView', () => {
  it('shows each mail as a post with its date and formatted text', async () => {
    vi.spyOn(api, 'news').mockResolvedValue([
      { id: 'a', title: 'Updates', markdown: '## Live games\n\n- **Clocks**', publishedAt: '2026-10-24T12:00:00.000Z' },
    ])
    render(<NewsView />)
    expect(await screen.findByRole('heading', { name: 'Updates' })).toBeTruthy()
    expect(screen.getByText('24 October 2026')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Live games' })).toBeTruthy()
    expect(screen.getByRole('listitem').textContent).toBe('Clocks')
  })

  it('shows the newest in full and unfolds an older one on demand', async () => {
    vi.spyOn(api, 'news').mockResolvedValue([
      { id: 'b', title: 'Newest', markdown: '**new** words', publishedAt: '2026-12-23T12:00:00.000Z' },
      { id: 'a', title: 'Older', markdown: '## Old heading\n\ntext', publishedAt: '2026-10-24T12:00:00.000Z' },
    ])
    render(<NewsView />)
    expect(await screen.findByText('new')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Old heading' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Read more' }))
    expect(screen.getByRole('heading', { name: 'Old heading' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show less' }))
    expect(screen.queryByRole('heading', { name: 'Old heading' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Older' }))
    expect(screen.getByRole('heading', { name: 'Old heading' })).toBeTruthy()
  })

  it('scrolls to a post chosen in the index only once it has unfolded', async () => {
    vi.spyOn(api, 'news').mockResolvedValue([
      { id: 'b', title: 'Newest', markdown: 'new', publishedAt: '2026-12-23T12:00:00.000Z' },
      { id: 'a', title: 'Older', markdown: '## Old heading', publishedAt: '2026-10-24T12:00:00.000Z' },
    ])
    let unfolded = false
    Element.prototype.scrollIntoView = () => { unfolded = screen.queryByRole('heading', { name: 'Old heading' }) !== null }
    render(<NewsView />)
    fireEvent.click(await screen.findByRole('button', { name: 'Older' }))
    expect(unfolded).toBe(true)
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })

  it('says so when there is none, and when it cannot be loaded', async () => {
    vi.spyOn(api, 'news').mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('down'))
    render(<NewsView />)
    expect(await screen.findByText('No news yet.')).toBeTruthy()
    cleanup()
    render(<NewsView />)
    expect((await screen.findByRole('alert')).textContent).toContain('could not be loaded')
  })
})
