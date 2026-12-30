/** The news: every email the admin has sent to all players, newest first, as a blog. Public. */

import { useEffect, useState } from 'react'

import { useT } from '../i18n/index.js'
import { api } from '../lib/api.js'
import type { NewsPostDto } from '../lib/api.js'
import { excerpt } from './LatestNews.js'
import { SafeMarkdown } from './SafeMarkdown.js'
import './NewsView.css'

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })

/** At 200 words a minute, and never less than one. */
function readingMinutes(markdown: string): number {
  return Math.max(1, Math.round(markdown.split(/\s+/).length / 200))
}

export function NewsView(): React.JSX.Element {
  const t = useT()
  const [posts, setPosts] = useState<readonly NewsPostDto[] | null>(null)
  const [failed, setFailed] = useState(false)
  // The older posts the reader has unfolded; the newest is always shown in full
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())

  const unfold = (id: string, shown: boolean): void =>
    setOpen((before) => {
      const after = new Set(before)
      if (shown) after.add(id)
      else after.delete(id)
      return after
    })

  // An object, so choosing the same post again scrolls again
  const [target, setTarget] = useState<{ readonly id: string } | null>(null)
  const jumpTo = (id: string): void => {
    unfold(id, true)
    setTarget({ id })
  }

  // After the render, so the post has its full height when the page scrolls to it
  useEffect(() => {
    if (target !== null) document.getElementById(`news-${target.id}`)?.scrollIntoView?.({ block: 'start' })
  }, [target])

  useEffect(() => {
    let current = true
    api.news().then(
      (found) => { if (current) setPosts(found) },
      () => { if (current) setFailed(true) },
    )
    return () => { current = false }
  }, [])

  return (
    <div className="news-page">
      <h1>News</h1>
      {failed && <p className="error" role="alert">The news could not be loaded. Try again later.</p>}
      {!failed && posts === null && <p className="muted">{t('General.Status.Loading')}</p>}
      {posts !== null && posts.length === 0 && <p className="muted">No news yet.</p>}
      {posts !== null && posts.length > 0 && (
        <div className="news-layout">
          <div className="news-posts">
            {posts.map((post, index) => {
              const full = index === 0 || open.has(post.id)
              return (
                <article key={post.id} id={`news-${post.id}`} className="panel news-post">
                  <p className="news-meta muted">
                    {index === 0 && <span className="news-latest">Latest</span>}
                    <time dateTime={post.publishedAt}>{DATE.format(new Date(post.publishedAt))}</time>
                    <span>{readingMinutes(post.markdown)} min read</span>
                  </p>
                  <h2>{post.title}</h2>
                  {full ? <SafeMarkdown markdown={post.markdown} /> : <p>{excerpt(post.markdown)}</p>}
                  {index > 0 && (
                    <button type="button" aria-expanded={full} onClick={() => unfold(post.id, !full)}>
                      {full ? 'Show less' : 'Read more'}
                    </button>
                  )}
                </article>
              )
            })}
          </div>
          {posts.length > 1 && (
            <nav className="panel news-index" aria-label="All posts">
              <h2>All posts</h2>
              <ul>
                {posts.map((post) => (
                  <li key={post.id}>
                    <button type="button" onClick={() => jumpTo(post.id)}>{post.title}</button>
                    <span className="muted">{DATE.format(new Date(post.publishedAt))}</span>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>
      )}
    </div>
  )
}
