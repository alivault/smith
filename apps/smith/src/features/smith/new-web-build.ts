import { hasDirtyProjectFiles } from "@/features/smith/project-file-edits"
import { PRIMARY_ACTION_TOAST, toast } from "@/lib/smith/toast"

const CHECK_INTERVAL_MS = 60_000
const BACKGROUND_MS = 60_000
const TOAST_ID = "new-web-build"
const RELOADED_KEY = "smith:reloaded-for-build"

export function buildFiles(html: string) {
  return [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(
    ([, file]) => file
  )
}

export function pageHasFiles(page: Document, files: ReadonlyArray<string>) {
  const own = new Set(
    [...page.querySelectorAll("script[src], link[href]")].map(
      (element) => element.getAttribute("src") ?? element.getAttribute("href")
    )
  )
  return files.every((file) => own.has(file))
}

export function pageHasUnsavedState(page: Document) {
  const has = (selector: string) => page.querySelector(selector) !== null
  const fields = page.querySelectorAll<HTMLElement>(
    'textarea, input:not([type="checkbox"], [type="radio"], [type="hidden"]), [contenteditable="true"]'
  )
  return (
    has("[data-unsent]") ||
    has(
      ':is([role="dialog"], [role="alertdialog"], [role="menu"]):not([hidden])'
    ) ||
    has("iframe") ||
    has(
      '[data-ask-shortcuts="true"] :is(:checked, [aria-checked="true"], [aria-pressed="true"])'
    ) ||
    has('button[aria-label="Remove image"]') ||
    [...fields].some((field) =>
      "value" in field ? field.value !== "" : field.textContent !== ""
    ) ||
    [...page.querySelectorAll<HTMLMediaElement>("video, audio")].some(
      (media) => !media.paused
    ) ||
    [...page.querySelectorAll("[data-conversation-viewport]")].some(
      ({ clientHeight, scrollHeight, scrollTop }) =>
        clientHeight > 0 &&
        scrollHeight - clientHeight - scrollTop > clientHeight / 2
    )
  )
}

async function findNewBuild() {
  const response = await fetch("/", { cache: "no-store" })
  if (!response.ok) return null
  const files = buildFiles(await response.text())
  if (files.length === 0 || pageHasFiles(document, files)) return null
  const found = await Promise.all(
    files.map((file) => fetch(file, { method: "HEAD", cache: "no-store" }))
  )
  return found.every(({ ok }) => ok) ? files.join() : null
}

export function watchForNewWebBuild(isBusy: () => boolean) {
  let hiddenAt = document.hidden ? Date.now() : null
  let shown = ""
  const check = async () => {
    const build = await findNewBuild().catch(() => null)
    if (!build) return
    if (
      document.hidden &&
      hiddenAt !== null &&
      Date.now() - hiddenAt >= BACKGROUND_MS &&
      sessionStorage.getItem(RELOADED_KEY) !== build &&
      !isBusy() &&
      !hasDirtyProjectFiles() &&
      !pageHasUnsavedState(document)
    ) {
      sessionStorage.setItem(RELOADED_KEY, build)
      window.location.reload()
      return
    }
    if (shown === build) return
    shown = build
    toast("A new version of Smith is ready", {
      id: TOAST_ID,
      className: PRIMARY_ACTION_TOAST,
      duration: Number.POSITIVE_INFINITY,
      action: { label: "Reload", onClick: () => window.location.reload() },
    })
  }
  window.setInterval(() => void check(), CHECK_INTERVAL_MS)
  document.addEventListener("visibilitychange", () => {
    hiddenAt = document.hidden ? Date.now() : null
    if (!document.hidden) void check()
  })
}
