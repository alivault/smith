/** As long as the `message-sent` animation in `styles.css`. */
const SENT_MS = 320

let sent: { text: string; at: number } | undefined

/** The user sent a message: its row comes in with an animation. */
export function noteSentMessage(text: string, now = performance.now()) {
  sent = { text, at: now }
}

/**
 * How long ago a message was sent, or undefined when its animation is over. A
 * row that takes the place of another one (the first message of a new agent
 * gets a new row from the server) goes on from there. All other rows that come
 * into the page, for example older messages, do not animate.
 */
export function sentMessageAge(text: string, now = performance.now()) {
  if (sent?.text !== text) return undefined
  const age = now - sent.at
  return age < SENT_MS ? age : undefined
}
