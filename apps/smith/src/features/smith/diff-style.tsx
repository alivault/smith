import {
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  Columns2Icon,
  Rows2Icon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { TitleTooltip } from "@/components/ui/tooltip"
import { useIsMobile } from "@/hooks/use-mobile"
import { createStoredChoice } from "@/features/smith/stored-choice"
import { DIFF_STYLE_STORAGE_KEY } from "@/lib/smith/storage"

export type DiffStyle = "unified" | "split"

const STYLES = [
  { value: "unified", label: "Unified", Icon: Rows2Icon },
  { value: "split", label: "Split", Icon: Columns2Icon },
] as const

/** How diffs show: one choice for the changes and all commit diffs. */
const diffStyle = createStoredChoice<DiffStyle>(DIFF_STYLE_STORAGE_KEY, [
  "unified",
  "split",
])
export const useDiffStyle = diffStyle.useChoice

export function DiffStyleToggle() {
  const style = useDiffStyle()
  const isMobile = useIsMobile()
  return (
    <ToggleGroup
      variant="outline"
      size={isMobile ? "default" : "sm"}
      aria-label="Diff layout"
      value={[style]}
      onValueChange={([value]) => diffStyle.choose(value)}
    >
      {STYLES.map(({ value, label, Icon }) => (
        <TitleTooltip key={value} title={label}>
          <ToggleGroupItem
            value={value}
            aria-label={label}
            className="text-muted-foreground hover:bg-muted/50 aria-pressed:text-foreground aria-pressed:hover:bg-muted"
          >
            <Icon />
          </ToggleGroupItem>
        </TitleTooltip>
      ))}
    </ToggleGroup>
  )
}

/** Opens or closes all files of a list of diffs, as an Option-click on one. */
export function ToggleAllDiffsButton({
  anyOpen,
  onToggle,
}: {
  anyOpen: boolean
  onToggle: () => void
}) {
  const isMobile = useIsMobile()
  const label = anyOpen ? "Collapse all" : "Expand all"
  return (
    <TitleTooltip title={label}>
      <Button
        variant="ghost"
        size={isMobile ? "icon" : "icon-sm"}
        aria-label={label}
        onClick={onToggle}
      >
        {anyOpen ? <ChevronsDownUpIcon /> : <ChevronsUpDownIcon />}
      </Button>
    </TitleTooltip>
  )
}
