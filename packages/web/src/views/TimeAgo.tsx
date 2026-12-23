import { useEffect, useState } from 'react'

import { formatTimestamp } from '../lib/formatTimestamp.js'
import { serverNow } from '../lib/serverClock.js'
import { timeAgo } from '../lib/timeAgo.js'

const TICK_MS = 30_000

/** "2 min ago", kept current; the date and time are in the tooltip. */
export function TimeAgo({ value }: { readonly value: string | null | undefined }): React.JSX.Element | null {
  const [now, setNow] = useState(serverNow)

  useEffect(() => {
    const timer = setInterval(() => setNow(serverNow()), TICK_MS)
    return () => clearInterval(timer)
  }, [])

  // A refreshed list may hold a table newer than the last tick
  const text = timeAgo(value, Math.max(now, serverNow()))
  if (text === '' || value == null) return null

  return <time dateTime={value} title={formatTimestamp(value)}>{text}</time>
}
