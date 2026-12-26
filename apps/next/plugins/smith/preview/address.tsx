import { useState } from "react"
import { Input } from "../ui/input.tsx"

/** Shows where the pane is, and takes where to go. */
export function AddressField({
  value,
  invalid,
  onOpen,
  onDraft,
}: {
  value: string
  invalid: boolean
  /** False when it is no address: then it stays to be corrected. */
  onOpen: (address: string) => boolean
  onDraft: () => void
}) {
  const [draft, setDraft] = useState<string>()
  // The host has more room without its beginning, while nobody edits it.
  const shown =
    draft ?? value.replace(/^https?:\/\/(?:www\.)?/, "").replace(/\/$/, "")
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (!onOpen(draft ?? value)) return
        setDraft(undefined)
        event.currentTarget.querySelector("input")?.blur()
      }}
    >
      <Input
        className="h-8 truncate border-transparent bg-muted/60 text-sm pointer-coarse:h-9 pointer-coarse:text-base"
        aria-label="Address"
        aria-invalid={invalid}
        name="address"
        inputMode="url"
        placeholder="Port or URL"
        value={shown}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="none"
        autoComplete="off"
        onFocus={(event) => {
          const field = event.currentTarget
          setDraft((now) => now ?? value)
          requestAnimationFrame(() => field.select())
        }}
        onBlur={() => {
          if (!invalid) setDraft(undefined)
        }}
        onChange={(event) => {
          setDraft(event.target.value)
          onDraft()
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return
          event.stopPropagation()
          setDraft(undefined)
          onDraft()
          event.currentTarget.blur()
        }}
      />
    </form>
  )
}
