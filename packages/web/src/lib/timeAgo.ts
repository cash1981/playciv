/** How long ago something happened, as "2 min ago". Empty for a missing or unreadable time. */
export function timeAgo(value: string | null | undefined, now: number): string {
  const then = value == null ? NaN : Date.parse(value)
  if (Number.isNaN(then)) return ''
  // A device clock behind the server's must not give a time in the future
  const minutes = Math.floor(Math.max(0, now - then) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.floor(hours / 24)
  return days === 1 ? '1 day ago' : `${days} days ago`
}
