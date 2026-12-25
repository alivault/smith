import { componentOf } from "@earendil-works/pi-roam/v1/web"
import {
  AnswerFoot,
  type AnswerFootProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { useEffect, useState } from "react"
import { Button } from "../ui/button.tsx"
import { TitleTooltip } from "../ui/tooltip.tsx"
import { CheckIcon, CopyIcon, ReplyIcon } from "../ui/icons.ts"

// Use the host's exact answer Markdown and quote action. No DOM scraping,
// and no duplicate conversation state or mutation of the composer's draft.
function AnswerActions({ answer, time, quote, copy }: AnswerFootProps) {
  const [feedback, setFeedback] = useState<"copied" | "failed">()
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(undefined), 1800)
    return () => clearTimeout(timer)
  }, [feedback])
  const label =
    feedback === "copied"
      ? "Copied"
      : feedback === "failed"
        ? "Copy failed"
        : "Copy answer"
  const size =
    "size-6 pointer-coarse:size-9 rounded-md text-muted-foreground/80 hover:text-foreground [&_svg]:size-3.5"
  return (
    <div
      data-smith-ui=""
      data-transcript-answer-foot=""
      className="mt-1 -ml-1 flex items-center gap-0.5 font-sans text-xs text-muted-foreground"
    >
      {navigator.clipboard?.writeText ? (
        <TitleTooltip title={label}>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            className={size}
            aria-label={label}
            onPointerDown={(e) => e.preventDefault()}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(answer.markdown)
                setFeedback("copied")
              } catch {
                setFeedback("failed")
              }
            }}
          >
            {feedback === "copied" ? <CheckIcon /> : <CopyIcon />}
          </Button>
        </TitleTooltip>
      ) : (
        copy
      )}
      {quote && (
        <TitleTooltip title="Quote">
          <Button
            type="button"
            data-transcript-quote=""
            size="icon-xs"
            variant="ghost"
            aria-label="Quote"
            className={size}
            onPointerDown={(e) => e.preventDefault()}
            onClick={quote}
          >
            <ReplyIcon />
          </Button>
        </TitleTooltip>
      )}
      {feedback && (
        <span
          role="status"
          className={feedback === "copied" ? "sr-only" : "text-destructive"}
        >
          {label}
        </span>
      )}
      {time && (
        <time
          className="ml-1 text-[11px] tabular-nums"
          dateTime={time.dateTime}
        >
          {time.label}
        </time>
      )}
    </div>
  )
}
export const answerFoot = componentOf(AnswerFoot, AnswerActions, {
  replaces: true,
})
