import type { FacetSelf } from "@earendil-works/pi-roam/v1"
import {
  ChatBubbleIcon,
  CheckRow,
  requestForm,
  type RequestFormProps,
} from "@earendil-works/pi-roam/v1/web"
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness"
import { useId } from "react"
import {
  type Answer,
  Ask,
  type Input,
  labels,
  optionsFor,
  QuestionTools,
  switches,
  valid,
} from "./contract.ts"
import { Button } from "../ui/button.tsx"
import { Textarea } from "../ui/textarea.tsx"

export function registerQuestions(self: FacetSelf) {
  requestForm(self, Ask, QuestionForm, { icon: ChatBubbleIcon })
  switchesPage(self, QuestionTools, {
    title: labels.message("title"),
    icon: ChatBubbleIcon,
    makeRow: CheckRow,
    note: labels.message("note"),
    hiddenLine: labels.message("hidden"),
    switches,
    labels: { ask: { label: labels.message("ask") } },
  })
  return labels.translations
}

// Roam owns the prompt, recipient checks, draft and status in the transcript
// and Inbox. Never carry an answer between visits or show stale request data.
function QuestionForm({
  input,
  mine,
  canAnswer,
  refreshing,
  pending,
  failed,
  draft,
  setDraft,
  answer,
  decline,
  status,
}: RequestFormProps<Input, Answer>) {
  const group = useId()
  if (refreshing) return null
  if (status === "resolved" && mine)
    return (
      <div
        data-smith-question=""
        data-smith-ui=""
        className="min-w-0 font-sans text-sm leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap text-foreground"
      >
        {[...mine.choices, mine.text].filter(Boolean).join(", ")}
      </div>
    )
  if (!canAnswer) return null
  const options = optionsFor(input)
  const multiple = input.kind === "multi"
  const free = options.length === 0 || input.allow_other
  const value = draft ?? { choices: [], text: "" }
  const enabled = !pending && valid(input, value)
  const placeholder = options.length ? "Another answer" : "Your answer"
  function choose(label: string, checked: boolean) {
    if (!multiple) return setDraft({ choices: [label], text: "" })
    const choices = checked
      ? [...value.choices, label]
      : value.choices.filter((item) => item !== label)
    setDraft({ ...value, choices })
  }
  return (
    <form
      data-smith-question=""
      data-smith-ui=""
      className="grid min-w-0 gap-1.5 font-sans text-sm [overflow-wrap:anywhere] text-foreground"
      onSubmit={(event) => {
        event.preventDefault()
        if (enabled) void answer(value)
      }}
    >
      {options.map(({ label, description }) => (
        <label
          key={label}
          className="flex cursor-pointer items-start gap-2 rounded-lg border border-solid border-border bg-card px-2.5 py-2 font-medium whitespace-pre-wrap hover:bg-muted has-checked:border-primary has-checked:bg-primary/5"
        >
          <input
            className="m-0 mt-1 shrink-0 accent-primary"
            type={multiple ? "checkbox" : "radio"}
            name={group}
            value={label}
            disabled={pending}
            checked={value.choices.includes(label)}
            onChange={(event) => choose(label, event.target.checked)}
          />
          <span>
            {label}
            {description && (
              <small className="block text-xs font-normal text-muted-foreground">
                {description}
              </small>
            )}
          </span>
        </label>
      ))}
      {free && (
        <Textarea
          className="resize-y"
          rows={options.length ? 2 : 3}
          aria-label={placeholder}
          maxLength={4000}
          disabled={pending}
          placeholder={
            input.placeholder ??
            (options.length ? "Or type another answer" : placeholder)
          }
          value={value.text}
          onChange={(event) =>
            setDraft({
              choices: multiple ? value.choices : [],
              text: event.target.value,
            })
          }
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              (event.metaKey || event.ctrlKey) &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault()
              event.stopPropagation()
              event.currentTarget.form?.requestSubmit()
            }
          }}
        />
      )}
      {failed && (
        <div role="alert">Could not send your response. Try again.</div>
      )}
      <div className="mt-1 flex flex-wrap justify-end gap-1.5">
        <Button
          variant="ghost"
          size="sm"
          type="button"
          disabled={pending}
          onClick={() => void decline()}
        >
          Decline
        </Button>
        <Button size="sm" type="submit" disabled={!enabled}>
          Submit
        </Button>
      </div>
    </form>
  )
}
