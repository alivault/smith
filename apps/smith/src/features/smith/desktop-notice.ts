export type DesktopNotice = {
  title: string
  body?: string
  tag: string
  url: string
  onClick: () => void
}

const NOTICE_MS = 4_000
const FRONT_CHANNEL = "smith-in-front"
const FRONT_ANSWER_MS = 200

export function isPageInFront() {
  return document.visibilityState === "visible" && document.hasFocus()
}

export function answerWhenInFront() {
  if (typeof BroadcastChannel === "undefined") return
  const channel = new BroadcastChannel(FRONT_CHANNEL)
  channel.onmessage = (event) => {
    if (event.data === "ask" && isPageInFront()) channel.postMessage("here")
  }
  return () => channel.close()
}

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
  } catch {}
}
