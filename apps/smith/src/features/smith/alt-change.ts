/** True when the user held Option (Alt) for the click or key press. */
export function isAltChange(details: { event?: Event }) {
  const event = details.event
  return Boolean(event && "altKey" in event && event.altKey)
}
