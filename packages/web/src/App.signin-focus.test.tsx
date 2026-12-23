// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { App } from './App.js'

vi.mock('./lib/api.js', () => ({
  ApiError: class extends Error {
    readonly status = 0
  },
  api: { me: vi.fn(), login: vi.fn(), register: vi.fn(), forgotPassword: vi.fn(), news: vi.fn(async () => []) },
  storeToken: vi.fn(),
  storedToken: vi.fn(() => null),
}))

vi.mock('./views/LandingView.js', () => ({ LandingView: () => <div>Lobby screen</div> }))
vi.mock('./views/Footer.js', () => ({ Footer: () => null }))

beforeEach(() => {
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

// The real LoginView (a ReferenceDialog) opened from the menu: closing it must
// hand focus back to the Menu button, not drop it to document.body.
describe('Sign in dialog opened from the menu', () => {
  it('returns focus to the Menu button when it is closed', () => {
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.getByRole('dialog', { name: 'Sign in' })).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    expect(screen.queryByRole('dialog', { name: 'Sign in' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Menu' }))
  })
})
