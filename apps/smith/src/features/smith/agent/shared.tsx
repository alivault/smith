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

export const REVEAL_ON_HOVER =
  "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"

export const FLOATING_BUTTON_CLASS =
  "bg-secondary text-secondary-foreground hover:bg-accent dark:bg-secondary dark:hover:bg-accent"

export const FADE_UNDER_ACTIONS =
  "group-focus-within/row:mask-[linear-gradient(to_left,transparent_var(--actions-width),black_calc(var(--actions-width)+1.75rem))] group-hover/row:mask-[linear-gradient(to_left,transparent_var(--actions-width),black_calc(var(--actions-width)+1.75rem))] [@media(hover:none)]:mask-[linear-gradient(to_left,transparent_var(--actions-width),black_calc(var(--actions-width)+1.75rem))]"

export function IconAction({
  className,
  disabled,
  icon,
  label,
  onClick,
  pressed,
  size = "icon-sm",
  tone = "default",
  tooltipSide,
}: {
  className?: string
  disabled?: boolean
  icon: React.ReactNode
  label: string
  onClick: () => void
  pressed?: boolean
  size?: "icon-xs" | "icon-sm"
  tone?: "default" | "destructive"
  tooltipSide?: "top" | "right" | "bottom" | "left"
}) {
  return (
    <TitleTooltip title={label} side={tooltipSide}>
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

export { relativeTime, timeAgo } from "@/features/smith/agent/relative-time"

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
  scrollToEnd?: boolean
  markdown?: boolean
  prepareMarkdown?: (text: string) => string
  copy?: boolean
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
  const textRef = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const element = textRef.current
    if (element && scrollToEnd) element.scrollTop = element.scrollHeight
  }, [query.data?.text, scrollToEnd])
  const [raw, setRaw] = React.useState(false)
  const formatted = markdown && !raw ? query.data?.text : undefined
  const [copied, setCopied] = React.useState(false)
  React.useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1400)
    return () => window.clearTimeout(timer)
  }, [copied])
  return (
    <Dialog open={open} loading={query.isPending} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl" initialFocus={textRef}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="truncate leading-normal">{title}</span>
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
        <div
          ref={textRef}
          role="region"
          aria-label={title}
          tabIndex={0}
          className={cn(
            "max-h-[60vh] min-h-24 overflow-auto rounded-md border outline-none",
            formatted ? "p-4" : "bg-muted/30 p-3"
          )}
        >
          {formatted ? (
            <MarkdownBlock
              text={prepareMarkdown ? prepareMarkdown(formatted) : formatted}
            />
          ) : (
            <pre className="font-mono text-xs leading-5 whitespace-pre-wrap">
              {query.isError
                ? errorText(query.error)
                : (query.data?.text ?? "Loading…") || "(empty)"}
            </pre>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function FinishedGroup({
  children,
  count,
  open,
  onOpenChange,
}: {
  children: React.ReactNode
  count: number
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
