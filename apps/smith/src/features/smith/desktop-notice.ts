/**
 * A desktop notification from the page itself. The hub sends no push while
 * the user is at a computer (`server/src/services/notify.ts`), also not to
 * the browsers of that computer, so the page shows these notices itself,
 * with and without Web Push.
 */
export type DesktopNotice = {
  title: string
  body?: string
  /** The tag of the hub's push for the same event: the two become one. */
  tag: string
  /** What a click opens. */
  url: string
  onClick: () => void
}

const NOTICE_MS = 4_000
const FRONT_CHANNEL = "smith-in-front"
/** How long the other pages have to say that they are in front. */
const FRONT_ANSWER_MS = 200

export function isPageInFront() {
  return document.visibilityState === "visible" && document.hasFocus()
}

/** Lets the other pages of this browser know when this page is in front. */
export function answerWhenInFront() {
  if (typeof BroadcastChannel === "undefined") return
  const channel = new BroadcastChannel(FRONT_CHANNEL)
  channel.onmessage = (event) => {
    if (event.data === "ask" && isPageInFront()) channel.postMessage("here")
  }
  return () => channel.close()
}

/**
 * Whether the user has a page of Smith in front in this browser: this one or
 * another. That page shows the notice, so the desktop must not.
 */
export function isSmithInFront() {
  if (isPageInFront()) return Promise.resolve(true)
  if (typeof BroadcastChannel === "undefined") return Promise.resolve(false)
  return new Promise<boolean>((resolve) => {
    const channel = new BroadcastChannel(FRONT_CHANNEL)
    const finish = (inFront: boolean) => {
      window.clearTimeout(timer)
      channel.close()
      resolve(inFront)
    }
    const timer = window.setTimeout(() => finish(false), FRONT_ANSWER_MS)
    channel.onmessage = (event) => {
      if (event.data === "here") finish(true)
    }
    channel.postMessage("ask")
  })
}

export async function showDesktopNotice(notice: DesktopNotice) {
  if (typeof Notification === "undefined") return
  if (Notification.permission !== "granted") return
  if (await isSmithInFront()) return
  const { title, body, tag, url, onClick } = notice
  try {
    // With Web Push, the service worker shows it, as it shows a push, so a
    // push with the same tag replaces it. `sw.js` opens the URL on a click.
    const worker = await navigator.serviceWorker?.getRegistration()
    if (worker?.active) {
      await worker.showNotification(title, {
        body,
        tag,
        data: { url },
        icon: "/icon-192.png",
        badge: "/badge.png",
        silent: true,
      })
      return
    }
    const notification = new Notification(title, { body, tag, silent: true })
    notification.onclick = () => {
      window.focus()
      notification.close()
      onClick()
    }
    window.setTimeout(() => notification.close(), NOTICE_MS)
  } catch {
    // The browser refuses it: the toast and the inbox still tell the user.
  }
}
