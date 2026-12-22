// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react'
import { Suspense, lazy } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { LazyPage } from './LazyPages.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('LazyPage', () => {
  it('says it is loading, then shows the page', async () => {
    const Page = lazy(() => Promise.resolve({ default: () => <p>The page</p> }))
    render(<LazyPage><Page /></LazyPage>)
    expect(screen.getByText('Loading …')).toBeTruthy()
    expect(await screen.findByText('The page')).toBeTruthy()
  })

  it('offers a reload when the page cannot be downloaded, instead of going blank', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const Page = lazy<() => null>(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')))
    render(<Suspense><LazyPage><Page /></LazyPage></Suspense>)
    expect((await screen.findByRole('alert')).textContent).toContain('could not be shown')
    expect(screen.getByRole('button', { name: 'Reload the page' })).toBeTruthy()
  })
})
