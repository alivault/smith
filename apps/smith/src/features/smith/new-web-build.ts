/**
 * An open page keeps the code that it loaded. This looks for a new web build
 * on the server (from `pnpm build:web`, or an update), and shows a notice
 * with a Reload button. A page in the background reloads by itself when the
 * user would lose nothing.
 */
import { hasDirtyProjectFiles } from "@/features/smith/project-file-edits"
import { PRIMARY_ACTION_TOAST, toast } from "@/lib/smith/toast"

const CHECK_INTERVAL_MS = 60_000
/** The page reloads by itself after this time in the background. */
const BACKGROUND_MS = 60_000
const TOAST_ID = "new-web-build"
const RELOADED_KEY = "smith:reloaded-for-build"

/** The code and style files that an index page names. */
export function buildFiles(html: string) {
  return [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(
    ([, file]) => file
  )
}

/**
 * Whether the page has all these files. Files that it loaded later do not
 * matter. Each build with other code has other names.
 */
export function pageHasFiles(page: Document, files: ReadonlyArray<string>) {
  const own = new Set(
    [...page.querySelectorAll("script[src], link[href]")].map(
      (element) => element.getAttribute("src") ?? element.getAttribute("href")
    )
  )
  return files.every((file) => own.has(file))
}

/**
 * Whether the page has something that a reload would lose. When in doubt,
 * yes: the notice stays, and the user chooses.
 */
export function pageHasUnsavedState(page: Document) {
  const has = (selector: string) => page.querySelector(selector) !== null
  const fields = page.querySelectorAll<HTMLElement>(
    'textarea, input:not([type="checkbox"], [type="radio"], [type="hidden"]), [contenteditable="true"]'
  )
  return (
    // The composer has text, images or comments.
    has("[data-unsent]") ||
    // A closed sheet of a phone stays in the page, hidden.
    has(
      ':is([role="dialog"], [role="alertdialog"], [role="menu"]):not([hidden])'
    ) ||
    // A page in the Preview has a state of its own.
    has("iframe") ||
    // An answer that is not sent.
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
        // The user reads older messages. A running turn can also rest a
        // little above the end.
        scrollHeight - clientHeight - scrollTop > clientHeight / 2
    )
  )
}

/** The files of a new build, or null. */
async function findNewBuild() {
  const response = await fetch("/", { cache: "no-store" })
  if (!response.ok) return null
  const files = buildFiles(await response.text())
  if (files.length === 0 || pageHasFiles(document, files)) return null
  // While a build runs, some of its files can be missing.
  const found = await Promise.all(
    files.map((file) => fetch(file, { method: "HEAD", cache: "no-store" }))
  )
  return found.every(({ ok }) => ok) ? files.join() : null
}

/** `isBusy`: whether the page sends a change to the server now. */
export function watchForNewWebBuild(isBusy: () => boolean) {
  let hiddenAt = document.hidden ? Date.now() : null
  let shown = ""
  const check = async () => {
    // Offline, or the server restarts: the next check looks again.
    const build = await findNewBuild().catch(() => null)
    if (!build) return
    if (
      document.hidden &&
      hiddenAt !== null &&
      Date.now() - hiddenAt >= BACKGROUND_MS &&
      // Not again when the reload did not bring this build.
      sessionStorage.getItem(RELOADED_KEY) !== build &&
      !isBusy() &&
      !hasDirtyProjectFiles() &&
      !pageHasUnsavedState(document)
    ) {
      sessionStorage.setItem(RELOADED_KEY, build)
      window.location.reload()
      return
    }
    // One notice for each build, also when the user closes it.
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
