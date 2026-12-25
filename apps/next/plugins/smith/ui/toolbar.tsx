import type { ComponentProps } from "react"
import { Button } from "./button.tsx"
import { Input } from "./input.tsx"
import { SearchIcon } from "./icons.ts"
import { TitleTooltip } from "./tooltip.tsx"

export function ToolButton({
  label,
  ...props
}: { label: string } & ComponentProps<"button">) {
  return (
    <TitleTooltip title={label} side="bottom">
      <Button
        type="button"
        aria-label={label}
        variant="ghost"
        size="icon-sm"
        className="pointer-coarse:size-9"
        {...props}
      />
    </TitleTooltip>
  )
}
export function PaneSearch(props: ComponentProps<"input">) {
  return (
    <div className="relative flex min-w-0 flex-1 items-center">
      <SearchIcon
        aria-hidden
        className="pointer-events-none absolute start-2.5 size-3.5 text-muted-foreground"
      />
      <Input
        type="search"
        className="h-8 min-w-0 border-transparent bg-muted/60 ps-8 text-sm shadow-none pointer-coarse:h-9 pointer-coarse:text-base"
        {...props}
      />
    </div>
  )
}
