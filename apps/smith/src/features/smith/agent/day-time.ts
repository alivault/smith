// Kept, because a list can show more than a thousand times.
const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
})
const dayFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
})
const yearFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
})

/** The day and the time, as “Today, 2:05 PM”. */
export function dayTime(at: number, now = Date.now()) {
  const date = new Date(at)
  const today = new Date(now)
  const yesterday = new Date(now)
  yesterday.setDate(today.getDate() - 1)
  const day =
    date.toDateString() === today.toDateString()
      ? "Today"
      : date.toDateString() === yesterday.toDateString()
        ? "Yesterday"
        : (date.getFullYear() === today.getFullYear()
            ? dayFormat
            : yearFormat
          ).format(date)
  return `${day}, ${timeFormat.format(date)}`
}
