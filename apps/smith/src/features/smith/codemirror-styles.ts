/**
 * Mount the styles of CodeMirror without making WebKit compute the style
 * of the whole page again.
 *
 * CodeMirror mounts its rules through style-mod: one `<style>` element that
 * style-mod puts first in `<head>` when the first editor opens. WebKit
 * computes the style of every element again when a style sheet comes
 * before other sheets, and when a new sheet has a `@keyframes` rule. With a
 * long conversation on the page, that took about 600 ms in the frame where
 * a file first showed. A sheet that comes last and has no `@keyframes` only
 * updates the elements that its rules match (a few ms).
 *
 * So this module:
 * - takes the two `@keyframes` rules of CodeMirror's base theme (the blink
 *   of the cursor) out of its modules; `styles.css` has the same rules and
 *   loads with the page;
 * - moves style-mod's `<style>` element to the end of `<head>`. CodeMirror's
 *   rules then come after the app's CSS. The app's CSS has no rules for
 *   CodeMirror's elements; the editor's look is in its own themes, which are
 *   in the same sheet in the same order.
 *
 * A later mount with new modules (a new theme) rewrites the element, which
 * WebKit still handles as a new sheet. That is rare: the themes are made
 * once.
 *
 * Import this module before the first editor is created.
 */
import { StyleModule } from "style-mod"

/** The `@keyframes` rules that `styles.css` has. */
const GLOBAL_KEYFRAMES = new Set(["cm-blink", "cm-blink2"])

const KEYFRAMES_NAME = /^@keyframes\s+([\w-]+)/

/** Whether a rule of a module is a `@keyframes` rule of `styles.css`. */
export function isGlobalKeyframesRule(rule: string) {
  const name = KEYFRAMES_NAME.exec(rule.trim())?.[1]
  return name !== undefined && GLOBAL_KEYFRAMES.has(name)
}

type ModuleWithRules = StyleModule & { rules?: Array<string> }

const cleaned = new WeakSet<StyleModule>()

function withoutGlobalKeyframes(module: StyleModule) {
  if (cleaned.has(module)) return
  cleaned.add(module)
  // `rules` is the list that style-mod mounts (style-mod 4).
  const rules = (module as ModuleWithRules).rules
  if (!Array.isArray(rules)) return
  const kept = rules.filter((rule) => !isGlobalKeyframesRule(rule))
  if (kept.length !== rules.length) rules.splice(0, rules.length, ...kept)
}

/** style-mod's `<style>` element in the document, after the first mount. */
let styleElement: HTMLStyleElement | null = null

const mount = StyleModule.mount.bind(StyleModule)

StyleModule.mount = (root, modules, options) => {
  const list: ReadonlyArray<StyleModule> = Array.isArray(modules)
    ? modules
    : [modules as StyleModule]
  for (const module of list) withoutGlobalKeyframes(module)
  const head = "head" in root ? root.head : null
  if (!head) {
    mount(root, modules, options)
    return
  }
  const first = head.firstChild
  mount(root, modules, options)
  // style-mod inserts its element as the first child of <head>, one time.
  // Move it to the end at once, before the browser computes styles. Do not
  // move it again later: a move is a new sheet too.
  if (!styleElement && head.firstChild !== first) {
    const inserted = head.firstChild
    if (inserted?.nodeName === "STYLE") {
      styleElement = inserted as HTMLStyleElement
      head.append(inserted)
    }
  }
}
