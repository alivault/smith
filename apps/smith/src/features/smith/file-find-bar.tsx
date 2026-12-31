import * as React from "react"
import { closeSearchPanel, findNext, findPrevious } from "@codemirror/search"
import { runScopeHandlers } from "@codemirror/view"
import { ChevronDownIcon, ChevronUpIcon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { TitleTooltip } from "@/components/ui/tooltip"
import { findText, type FileFind } from "@/features/smith/file-find-panel"
import { useIsMobile } from "@/hooks/use-mobile"

export function FileFindBar({
  find: { view, text, status, hasMatches },
}: {
  find: FileFind
}) {
  const isMobile = useIsMobile()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const buttonSize = isMobile ? "icon" : "icon-sm"

  React.useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const close = () => {
    if (isMobile) inputRef.current?.blur()
    closeSearchPanel(view)
  }

  return (
    <div
      role="search"
      className="flex h-10 items-center gap-1 px-2 font-sans"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === "Escape") close()
        else if (event.key === "Enter" && event.target === inputRef.current)
          (event.shiftKey ? findPrevious : findNext)(view)
        else if (!runScopeHandlers(view, event.nativeEvent, "search-panel"))
          return
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      <Input
        ref={inputRef}
        main-field="true"
        value={text}
        aria-label="Find in this file"
        placeholder="Find in this file"
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        enterKeyHint="search"
        spellCheck={false}
        className="h-7 min-w-0 flex-1 border-transparent bg-transparent px-1 shadow-none focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent"
        onChange={(event) => findText(view, event.target.value)}
      />
      <span
        role="status"
        className="shrink-0 px-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
      >
        {status}
      </span>
      <TitleTooltip title="Previous match" kbd="⇧Enter">
        <Button
          type="button"
          variant="ghost"
          size={buttonSize}
          aria-label="Previous match"
          disabled={!hasMatches}
          onClick={() => findPrevious(view)}
        >
          <ChevronUpIcon />
        </Button>
      </TitleTooltip>
      <TitleTooltip title="Next match" kbd="Enter">
        <Button
          type="button"
          variant="ghost"
          size={buttonSize}
          aria-label="Next match"
          disabled={!hasMatches}
          onClick={() => findNext(view)}
        >
          <ChevronDownIcon />
        </Button>
      </TitleTooltip>
      <TitleTooltip title="Close" kbd="Esc">
        <Button
          type="button"
          variant="ghost"
          size={buttonSize}
          aria-label="Close search"
          onClick={close}
        >
          <XIcon />
        </Button>
      </TitleTooltip>
    </div>
  )
}
