/** The newest post of the news, as a short teaser on the front page. Nothing is shown when there is none. */

import { useEffect, useState } from 'react'

import { api } from '../lib/api.js'
import type { NewsPostDto } from '../lib/api.js'

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
const MAX_LENGTH = 220

/** The first words of a post as plain text: the Markdown marks are taken out, the words of a link are kept. */
export function excerpt(markdown: string): string {
  const text = markdown
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(#{1,6}|[-*+]|>)\s+/gm, '')
    .replace(/[*_`~]|\\$/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length <= MAX_LENGTH) return text
  return `${text.slice(0, text.lastIndexOf(' ', MAX_LENGTH))} …`
}

export function LatestNews({ onNavigate }: { readonly onNavigate: (path: string) => void }): React.JSX.Element | null {
  const [post, setPost] = useState<NewsPostDto | null>(null)

  useEffect(() => {
    let current = true
    api.news().then(
      (posts) => { if (current) setPost(posts[0] ?? null) },
      // The front page does without it
      () => undefined,
    )
    return () => { current = false }
  }, [])

  if (post === null) return null

  return (
    <section className="panel latest-news">
      <h2>Latest news</h2>
      <h3>{post.title}</h3>
      <time className="muted" dateTime={post.publishedAt}>{DATE.format(new Date(post.publishedAt))}</time>
      <p>{excerpt(post.markdown)}</p>
      <a
        href="/news"
        onClick={(event) => {
          // A new tab or window is left to the browser
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          onNavigate('/news')
        }}
      >
        Read more
      </a>
    </section>
  )
}
