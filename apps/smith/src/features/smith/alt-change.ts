export function isAltChange(details: { event?: Event }) {
  const event = details.event
  return Boolean(event && "altKey" in event && event.altKey)
}
