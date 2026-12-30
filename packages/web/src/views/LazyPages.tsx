/**
 * The pages that are downloaded only when they are opened, so the front page does not wait for them. The game page, with
 * the board and everything on it, is by far the largest.
 */

import { Component, Suspense, lazy } from 'react'
import type { ReactNode } from 'react'

export const GameView = lazy(() => import('./GameView.js').then((module) => ({ default: module.GameView })))
export const AdminView = lazy(() => import('./AdminView.js').then((module) => ({ default: module.AdminView })))
export const FaqView = lazy(() => import('./FaqView.js').then((module) => ({ default: module.FaqView })))
export const MessagesView = lazy(() => import('./MessagesView.js').then((module) => ({ default: module.MessagesView })))
export const NewsView = lazy(() => import('./NewsView.js').then((module) => ({ default: module.NewsView })))

/**
 * A page that did not arrive (a new build removes the old files) or that failed while being drawn. A failed download
 * stays failed, so the way out is a reload.
 */
class PageFailure extends Component<{ readonly children: ReactNode }, { readonly failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children
    return (
      <section className="panel" role="alert">
        <p>This page could not be shown. Reloading it usually helps.</p>
        <button type="button" className="primary" onClick={() => window.location.reload()}>Reload the page</button>
      </section>
    )
  }
}

/** Around a page from this file. Give it a key that changes with the page, so a failure does not follow along. */
export function LazyPage({ children }: { readonly children: ReactNode }): React.JSX.Element {
  return (
    <PageFailure>
      <Suspense fallback={<p className="muted">Loading …</p>}>{children}</Suspense>
    </PageFailure>
  )
}
