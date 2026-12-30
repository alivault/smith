import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import {
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  RefreshCwIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { TitleTooltip } from "@/components/ui/tooltip"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  copyTextToClipboard,
  MarkdownBlock,
} from "@/features/smith/markdown-renderer"
import { cn } from "@/lib/utils"
import { useMachineId } from "@/lib/smith/machine-context"

/** Hidden until hover or focus, except on touch screens. */
export const REVEAL_ON_HOVER =
  "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"

/**
 * The buttons that float over the messages, above the composer: secondary and
 * default size, with an outline and a shadow (both stronger on a dark page,
 * else nobody sees them in some themes). The outline lies on the fill and the color
 * of the pointer is solid, so no text shows through.
 */
export const FLOATING_BUTTON_CLASS =
  "max-w-full border-border bg-clip-border shadow-lg dark:border-foreground/20 dark:shadow-black/60 hover:bg-[color-mix(in_oklab,var(--secondary),var(--foreground)_7%)]"

/**
 * Fades the right end of a row's text where hover actions overlay it. Set the
 * width of the actions in the `--actions-width` CSS variable.
 */
export const FADE_UNDER_ACTIONS =
  "group-focus-within/row:mask-[linear-gradient(to_left,transparent_var(--actions-width),black_calc(var(--actions-width)+1.75rem))] group-hover/row:mask-[linear-gradient(to_left,transparent_var(--actions-width),black_calc(var(--actions-width)+1.75rem))] [@media(hover:none)]:mask-[linear-gradient(to_left,transparent_var(--actions-width),black_calc(var(--actions-width)+1.75rem))]"

/**
 * An icon-only action with a tooltip and an accessible name. The default size
 * gives a 28 px hit target, the smallest that the Apple HIG suggests for
 * controls on a Mac.
 */
export function IconAction({
  className,
  disabled,
  icon,
  label,
  onClick,
  pressed,
  size = "icon-sm",
  tone = "default",
}: {
  className?: string
  disabled?: boolean
  icon: React.ReactNode
  label: string
  onClick: () => void
  /** For an action that switches something on and off. */
  pressed?: boolean
  size?: "icon-xs" | "icon-sm"
  tone?: "default" | "destructive"
}) {
  return (
    <TitleTooltip title={label}>
      <Button
        type="button"
        size={size}
        variant="ghost"
        aria-label={label}
        aria-pressed={pressed}
        disabled={disabled}
        className={cn(
          "text-muted-foreground hover:text-foreground",
          tone === "destructive" && "hover:text-destructive",
          className
        )}
        onClick={onClick}
      >
        {icon}
      </Button>
    </TitleTooltip>
  )
}

/** A short hint that clarifies a control, with a tooltip on hover. */
export function HintText({
  children,
  hint,
  className,
}: {
  children: React.ReactNode
  hint?: string
  className?: string
}) {
  const text = (
    <span className={cn("min-w-0 truncate", className)}>{children}</span>
  )
  return hint ? <TitleTooltip title={hint}>{text}</TitleTooltip> : text
}

/** "in 5m", "3h ago": a short time relative to now. */
export function relativeTime(time: number | undefined, now = Date.now()) {
  if (!time) return ""
  const delta = time - now
  const abs = Math.abs(delta)
  const unit =
    abs < 60_000
      ? `${Math.max(1, Math.round(abs / 1000))}s`
      : abs < 3_600_000
        ? `${Math.round(abs / 60_000)}m`
        : abs < 172_800_000
          ? `${Math.round(abs / 3_600_000)}h`
          : `${Math.round(abs / 86_400_000)}d`
  return delta >= 0 ? `in ${unit}` : `${unit} ago`
}

/** Re-render every `ms`, for times relative to now. */
export function useNow(ms = 15_000) {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(timer)
  }, [ms])
  return now
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/** A dialog that shows text from an agent route, with a refresh button. */
export function TextDialog({
  open,
  onOpenChange,
  title,
  path,
  searchParams,
  agentId,
  viewerContextId,
  refreshMs,
  scrollToEnd = true,
  markdown = false,
  prepareMarkdown,
  copy = false,
  details,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  path: string
  searchParams: Record<string, string | number>
  agentId: string
  viewerContextId: string
  refreshMs?: number
  /** Show the end of the text first, as for a log. */
  scrollToEnd?: boolean
  /** Render the text as Markdown, with a switch to the raw text. */
  markdown?: boolean
  /** Change the text before it renders as Markdown (not the raw view). */
  prepareMarkdown?: (text: string) => string
  /** Show a button that copies the text. */
  copy?: boolean
  /** Lines under the title, such as what the text is and where it comes from. */
  details?: React.ReactNode
}) {
  const machineId = useMachineId()
  const query = useQuery({
    queryKey: [
      "smith",
      "text-dialog",
      viewerContextId,
      agentId,
      path,
      searchParams,
    ],
    queryFn: () =>
      fetchJson<{ text: string }>(
        buildRequestUrl(path, {
          machineId,
          contextId: viewerContextId,
          agentId,
          searchParams,
        })
      ),
    enabled: open,
    refetchInterval: open ? refreshMs : false,
  })
  const preRef = React.useRef<HTMLPreElement>(null)
  React.useEffect(() => {
    const element = preRef.current
    if (element && scrollToEnd) element.scrollTop = element.scrollHeight
  }, [query.data?.text, scrollToEnd])
  const [raw, setRaw] = React.useState(false)
  const [copied, setCopied] = React.useState(false)
  React.useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1400)
    return () => window.clearTimeout(timer)
  }, [copied])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="truncate">{title}</span>
            <IconAction
              label="Refresh"
              icon={
                query.isFetching ? <Spinner size="xs" /> : <RefreshCwIcon />
              }
              onClick={() => void query.refetch()}
            />
            {copy ? (
              <IconAction
                label={copied ? "Copied" : "Copy"}
                disabled={!query.data?.text}
                icon={copied ? <CheckIcon /> : <CopyIcon />}
                onClick={() => {
                  const text = query.data?.text
                  if (text)
                    void copyTextToClipboard(text).then(() => setCopied(true))
                }}
              />
            ) : null}
          </DialogTitle>
          {details}
        </DialogHeader>
        {markdown ? (
          <ToggleGroup
            variant="outline"
            size="sm"
            className="justify-self-start"
            value={[raw ? "raw" : "formatted"]}
            onValueChange={(values) => {
              const value = values[0]
              if (value) setRaw(value === "raw")
            }}
          >
            <ToggleGroupItem value="formatted">Formatted</ToggleGroupItem>
            <ToggleGroupItem value="raw">Raw</ToggleGroupItem>
          </ToggleGroup>
        ) : null}
        {markdown && !raw && query.data?.text ? (
          <div className="max-h-[60vh] min-h-24 overflow-auto rounded-md border p-4">
            <MarkdownBlock
              text={
                prepareMarkdown
                  ? prepareMarkdown(query.data.text)
                  : query.data.text
              }
            />
          </div>
        ) : (
          <pre
            ref={preRef}
            className="max-h-[60vh] min-h-24 overflow-auto rounded-md border bg-muted/30 p-3 font-mono text-xs leading-5 whitespace-pre-wrap"
          >
            {query.isError
              ? errorText(query.error)
              : (query.data?.text ?? "Loading…") || "(empty)"}
          </pre>
        )}
      </DialogContent>
    </Dialog>
  )
}

/**
 * Finished items under a "Show N finished" line, closed at first, so active
 * items stay at the top of a section.
 */
export function FinishedGroup({
  children,
  count,
  open,
  onOpenChange,
}: {
  children: React.ReactNode
  count: number
  /** Controls the group, for example to show a row in it. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  if (count === 0) return null
  return (
    <Collapsible
      className="group/finished"
      {...(open !== undefined ? { open } : {})}
      {...(onOpenChange ? { onOpenChange } : {})}
    >
      <CollapsibleTrigger
        render={
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="-ml-1 text-muted-foreground"
          />
        }
      >
        <ChevronRightIcon className="transition-transform group-data-[open]/finished:rotate-90" />
        {count} finished
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-1.5">{children}</CollapsibleContent>
    </Collapsible>
  )
}
