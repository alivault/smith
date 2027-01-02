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
