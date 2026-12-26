import { appleDevice } from "@earendil-works/pi-roam/v1/web/kit"
import { useEffect } from "react"

const formats = /^[biu]$/i

/**
 * A message box takes Cmd+B, Cmd+I and Cmd+U so that the browser formats
 * nothing, and does nothing with them itself. This gives them to Roam's
 * dispatcher, on the window, so that commands can have them there too.
 */
export function useFormatKeys() {
  useEffect(() => {
    const apple = appleDevice()
    const pass = (event: KeyboardEvent) => {
      if (
        !event.isTrusted ||
        event.isComposing ||
        event.altKey ||
        // On macOS, Ctrl+B moves the caret.
        !(apple ? event.metaKey : event.ctrlKey) ||
        !formats.test(event.key) ||
        !(event.target instanceof Element) ||
        !event.target.closest("[data-composer-field]")
      )
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: event.key,
          code: event.code,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          shiftKey: event.shiftKey,
          repeat: event.repeat,
          cancelable: true,
        })
      )
    }
    document.addEventListener("keydown", pass, true)
    return () => document.removeEventListener("keydown", pass, true)
  }, [])
}
