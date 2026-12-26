import { useLayoutEffect, useRef } from "react"

// A wide composer is one row until its text needs a second line. Then the text
// goes above the buttons, and stays there until the draft is empty, so nothing
// moves while a person types. A phone always has the two rows.
const wide = "(width >= 48rem)"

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
    return () => {
      drawn.disconnect()
      sizes.disconnect()
      edits.disconnect()
      media.removeEventListener("change", measure)
      field?.removeAttribute("data-smith-row")
    }
  }, [])
  return <span ref={anchor} hidden data-smith-field-rows="" />
}
