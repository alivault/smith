import { useLayoutEffect, useRef } from "react"

// A wide composer is one row until its text needs a second line. Then the text
// goes above the buttons, and stays there until the draft is empty, so nothing
// moves while a person types. A phone always has the two rows.
const wide = "(width >= 48rem)"

/**
 * After a press outside, Safari takes the focus from the field but leaves the
 * caret in it, so a person goes on typing there. The first letter then brings
 * the focus back after it is written, and the editor puts the caret where it
 * was before that letter: "xamplee". Give the focus back first. A key goes to
 * what has the focus, so Enter is handed on, to send as it does in the field.
 */
function keepTyping(composer: Element, prompt: () => HTMLElement | null) {
  const stop = new AbortController()
  const { signal } = stop
  const left = () => {
    const field = prompt()
    const caret = getSelection()?.anchorNode
    return field && caret && field.contains(caret) && !field.matches(":focus")
      ? field
      : undefined
  }
  composer.addEventListener(
    "beforeinput",
    () => left()?.focus({ preventScroll: true }),
    { capture: true, signal }
  )
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Enter" || event.defaultPrevented) return
      const field = left()
      // A button or a link that has the focus takes its own Enter.
      const at = document.activeElement
      if (!field || at?.closest("a, button, input, textarea, select")) return
      field.focus({ preventScroll: true })
      if (!field.dispatchEvent(new KeyboardEvent("keydown", event)))
        event.preventDefault()
    },
    { signal }
  )
  return () => stop.abort()
}

/** Follows the message field of the composer that this is drawn in. */
export function FieldRows() {
  const anchor = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const composer = anchor.current?.closest("[data-composer]")
    if (!composer) return
    const media = matchMedia(wide)
    let opened = false
    let pictures = false
    let field: HTMLElement | null = null
    let prompt: HTMLElement | null = null
    function measure() {
      if (!field || !prompt) return
      const text = prompt.innerText.replace(/\n$/, "")
      if (!text) opened = false
      else if (!opened) {
        const style = getComputedStyle(prompt)
        const line = parseFloat(style.lineHeight) || 20
        const inside =
          prompt.scrollHeight -
          parseFloat(style.paddingTop) -
          parseFloat(style.paddingBottom)
        opened = text.includes("\n") || inside > line * 1.5
      }
      // Files and quotes stand in the text, and need the width.
      const chips =
        !!prompt.querySelector("[data-chip-id]") ||
        !!field.querySelector("[data-smith-pictures]")
      field.toggleAttribute(
        "data-smith-row",
        media.matches && !opened && !chips
      )
    }
    const sizes = new ResizeObserver(measure)
    const edits = new MutationObserver(measure)
    // The host draws the field anew when its buttons change.
    function find() {
      const found = composer!.querySelector<HTMLElement>(
        "[data-composer-field]"
      )
      const text = found?.querySelector<HTMLElement>("[data-message]") ?? null
      if (found === field && text === prompt) {
        // Pictures came or went above the text.
        const now = !!found?.querySelector("[data-smith-pictures]")
        if (now !== pictures) {
          pictures = now
          measure()
        }
        return
      }
      field = found
      prompt = text
      sizes.disconnect()
      edits.disconnect()
      if (prompt) {
        sizes.observe(prompt)
        edits.observe(prompt, {
          childList: true,
          characterData: true,
          subtree: true,
        })
      }
      measure()
    }
    const drawn = new MutationObserver(find)
    drawn.observe(composer, { childList: true, subtree: true })
    media.addEventListener("change", measure)
    find()
    const stopTyping = keepTyping(composer, () => prompt)
    return () => {
      stopTyping()
      drawn.disconnect()
      sizes.disconnect()
      edits.disconnect()
      media.removeEventListener("change", measure)
      field?.removeAttribute("data-smith-row")
    }
  }, [])
  return <span ref={anchor} hidden data-smith-field-rows="" />
}
