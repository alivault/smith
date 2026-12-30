import * as React from "react"
import { CheckIcon, ChevronDownIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  commonCompactLimits,
  formatCompactLimit,
  parseCompactLimit,
} from "@/features/smith/agent/compact-limit"
import { shortTokens } from "@/features/smith/agent/context-report"
import { useAgentSettings } from "@/features/smith/agent/use-agent-settings"

export function ContextLimitPicker({
  compactAt,
  contextWindow,
  viewerContextId,
}: {
  compactAt: number
  contextWindow: number
  viewerContextId: string
}) {
  const [open, setOpen] = React.useState(false)
  const { settings, save } = useAgentSettings(viewerContextId)
  const choose = (compactAtTokens: number) => {
    setOpen(false)
    if (compactAtTokens !== settings?.compactAtTokens) save({ compactAtTokens })
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-context-limit-button
            aria-label={`Compact at ${shortTokens(compactAt)}`}
            className="gap-0.5 px-1.5 font-semibold"
          />
        }
      >
        {shortTokens(compactAt)}
        <ChevronDownIcon className="size-3.5 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionAvoidance={{ align: "shift" }}
        className="w-60 gap-0 p-1.5"
      >
        {settings ? (
          <LimitChoices
            contextWindow={contextWindow}
            limit={settings.compactAtTokens}
            onChoose={choose}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

function LimitChoices({
  contextWindow,
  limit,
  onChoose,
}: {
  contextWindow: number
  limit: number
  onChoose: (limit: number) => void
}) {
  const common = commonCompactLimits(contextWindow)
  const isOther = limit > 0 && !common.includes(limit)
  const [text, setText] = React.useState(
    isOther ? formatCompactLimit(limit) : ""
  )
  const [error, setError] = React.useState("")
  const errorId = React.useId()
  return (
    <>
      <p className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">
        Compact at
      </p>
      {[...common, 0].map((choice) => (
        <Button
          key={choice}
          type="button"
          variant="ghost"
          aria-pressed={choice === limit}
          className="w-full justify-start px-2 font-normal tabular-nums"
          onClick={() => onChoose(choice)}
        >
          {choice > 0 ? shortTokens(choice) : "Full context"}
          <span className="ml-auto text-muted-foreground">
            {choice > 0 ? null : shortTokens(contextWindow)}
          </span>
          {choice === limit ? <CheckIcon /> : <span className="size-4" />}
        </Button>
      ))}
      <form
        className="px-1 pt-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          if (!text.trim()) return
          const parsed = parseCompactLimit(text)
          if (typeof parsed === "string") setError(parsed)
          else onChoose(parsed)
        }}
      >
        <Input
          value={text}
          aria-label="Other limit"
          aria-invalid={error !== ""}
          aria-describedby={error ? errorId : undefined}
          placeholder="Other, for example 350k"
          autoComplete="off"
          enterKeyHint="done"
          onChange={(event) => {
            setText(event.target.value)
            setError("")
          }}
        />
      </form>
      <p
        id={errorId}
        role={error ? "alert" : undefined}
        className={
          error
            ? "px-2 pt-2 pb-1 text-xs text-destructive"
            : "px-2 pt-2 pb-1 text-xs text-muted-foreground"
        }
      >
        {error || "For all agents on this machine"}
      </p>
    </>
  )
}
