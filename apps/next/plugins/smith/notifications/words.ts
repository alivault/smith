// What a notice says and where it leads, on the page and on a phone.

export const words = {
  finished: { title: "Agent finished", tone: "success" },
  failed: { title: "Agent stopped with an error", tone: "error" },
  question: { title: "Agent needs your answer", tone: "warning" },
} as const
export type Kind = keyof typeof words

/** What a service worker sends the page when a push was pressed. */
export const openMessage = "smith:open"
const path = /^\/at\/w\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/
export const pathOf = (session: string) => `/at/w/${session}`
export const sessionOfPath = (value: unknown) =>
  typeof value === "string" ? path.exec(value)?.[1] : undefined
export const tagOf = (kind: "turn" | "ask", session: string) =>
  `${kind}:${session}`
