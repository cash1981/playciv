/** The news: every email the admin has sent to all players, newest first, as a blog. Public. */

import { useEffect, useState } from 'react'

import { api } from '../lib/api.js'
import type { NewsPostDto } from '../lib/api.js'
import { SafeMarkdown } from './SafeMarkdown.js'
import './NewsView.css'

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })

export function NewsView(): React.JSX.Element {
  const [posts, setPosts] = useState<readonly NewsPostDto[] | null>(null)
  const [failed, setFailed] = useState(false)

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
      {!failed && posts === null && <p className="muted">Loading …</p>}
      {posts !== null && posts.length === 0 && <p className="muted">No news yet.</p>}
      {posts?.map((post) => (
        <article key={post.id} className="panel news-post">
          <h2>{post.title}</h2>
          <time className="muted" dateTime={post.publishedAt}>{DATE.format(new Date(post.publishedAt))}</time>
          <SafeMarkdown markdown={post.markdown} />
        </article>
      ))}
    </div>
  )
}
