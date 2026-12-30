import * as React from "react"
import { CheckIcon, MessageCircleQuestionIcon, XIcon } from "lucide-react"
import { toast } from "@/lib/smith/toast"

import { ImageAttachment } from "@/components/ai-elements/image-attachment"
import { Confirmation } from "@/components/ai-elements/confirmation"
import { Button } from "@/components/ui/button"
import {
  Questionnaire,
  QuestionnaireActions,
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireInput,
  QuestionnaireItem,
  QuestionnaireSubmit,
} from "@/components/ui/questionnaire"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Kbd } from "@/components/ui/kbd"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { postAgentJson } from "@/features/smith/agent/agent-extensions"
import {
  getClipboardImageFiles,
  readFileAsPromptImage,
} from "@/features/smith/app-shell-utils"
import { ToolResultImages } from "@/features/smith/tool-result-images"
import {
  OptionImage,
  QuestionGallery,
  questionImages,
  QuestionPictures,
  useImageOptionsClass,
  useOptionImage,
  type QuestionImage,
  type QuestionImageFile,
} from "@/features/smith/agent/ask-images"
import { useChatAnswer } from "@/features/smith/agent/chat-answer"
import {
  useTrackWaitingCard,
  waitingCardKey,
} from "@/features/smith/agent/waiting-cards"
import {
  useAskShortcuts,
  useHasFinePointer,
  type AskShortcutHandler,
} from "@/features/smith/agent/ask-shortcuts"
import {
  askFocusShortcut,
  askNoShortcut,
  askOptionShortcut,
  askSendShortcut,
  askYesShortcut,
  formatShortcutLabel,
} from "@/features/smith/keyboard-shortcuts"
import { MarkdownBlock } from "@/features/smith/markdown-renderer"
import {
  registerToolRenderer,
  toolArgs,
  toolDetails,
  useToolRenderContext,
  type ToolRendererProps,
} from "@/features/smith/tool-renderers/registry"
import { cn } from "@/lib/utils"
import type { PromptImage } from "@/lib/smith"
import { useMachineId } from "@/lib/smith/machine-context"

type QuestionOption = { label: string; description?: string; image?: string }
type QuestionField = {
  name: string
  label?: string
  type?: "text" | "textarea" | "number" | "boolean" | "select"
  options?: Array<string>
  required?: boolean
  placeholder?: string
}
type AnswerValue = string | Array<string> | Record<string, string>

const MAX_ANSWER_IMAGES = 8

export type Question = {
  id: string
  prompt: string
  kind: "choice" | "multi" | "text" | "form" | "confirm"
  options?: Array<QuestionOption>
  fields?: Array<QuestionField>
  allowOther?: boolean
  placeholder?: string
  /** The paths of images that show with the question. */
  images?: Array<string>
  /** The server's copies of the images, by the path that the agent gave. */
  imageFiles?: Record<string, QuestionImageFile>
}

type AskDetails = {
  questionId: string
  status: "waiting" | "answered" | "cancelled"
  /** `agent`: another agent answered with a message (`agents send`). */
  answer?: { text: string; via: "ui" | "chat" | "agent"; value?: AnswerValue }
  imageFiles?: Question["imageFiles"]
}

/** The chosen labels of an answer, and the typed answer that no option has. */
export function answeredChoices(
  options: Array<QuestionOption>,
  value: AnswerValue | undefined
) {
  const values =
    typeof value === "string" ? [value] : Array.isArray(value) ? value : []
  const labels = new Set(options.map((option) => option.label))
  return {
    chosen: new Set(values.filter((item) => labels.has(item))),
    other: values.filter((item) => item && !labels.has(item)),
  }
}

/**
 * The choices of an answered question, as they looked, but done: the
 * chosen ones checked, the others dimmed. A typed answer shows as one more
 * checked row.
 */
function AnsweredChoices({
  multi,
  options,
  value,
}: {
  multi: boolean
  options: Array<QuestionOption>
  value: AnswerValue | undefined
}) {
  const { chosen, other } = answeredChoices(options, value)
  const optionImage = useOptionImage()
  const gridClass = useImageOptionsClass()
  const row = (
    key: string,
    checked: boolean,
    body: React.ReactNode,
    image?: QuestionImage
  ) => (
    <li
      key={key}
      // A radio hides what is in it from a screen reader, also its image.
      {...(image
        ? { "aria-current": checked || undefined }
        : {
            "aria-checked": checked,
            role: multi ? "checkbox" : "radio",
            "aria-disabled": true,
          })}
      className={cn(
        "flex min-h-11 items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm",
        checked
          ? "border-primary/40 bg-muted"
          : "border-input text-muted-foreground opacity-60",
        image && "flex-wrap content-start p-2.5",
        gridClass && !image && "col-span-full"
      )}
    >
      {image ? <OptionImage image={image} /> : null}
      <span
        aria-hidden="true"
        className={cn(
          "flex size-4 shrink-0 translate-y-[--spacing(0.45)] items-center justify-center border",
          multi ? "rounded-[4px]" : "rounded-full",
          checked
            ? "border-primary bg-primary text-primary-foreground"
            : "border-input"
        )}
      >
        {checked ? (
          multi ? (
            <CheckIcon className="size-3.5" />
          ) : (
            <span className="size-2 rounded-full bg-primary-foreground" />
          )
        ) : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 leading-snug">
        {body}
      </span>
    </li>
  )
  return (
    <ul
      className={cn("gap-2", gridClass ?? "flex flex-col")}
      aria-label="Choices"
    >
      {options.map((option, index) =>
        row(
          option.label,
          chosen.has(option.label),
          <>
            <span className="font-medium">{option.label}</span>
            {option.description ? (
              <span className="text-xs text-muted-foreground">
                {option.description}
              </span>
            ) : null}
          </>,
          optionImage(index)
        )
      )}
      {other.map((text) =>
        row(
          `other:${text}`,
          true,
          <span className="whitespace-pre-wrap">{text}</span>
        )
      )}
    </ul>
  )
}

/** The question from the tool call's arguments, as the server stores it. */
function questionFromArgs(args: Record<string, unknown>, id: string): Question {
  const options = Array.isArray(args.options)
    ? (args.options as Array<unknown>).map((option) =>
        typeof option === "string"
          ? { label: option }
          : (option as QuestionOption)
      )
    : []
  const fields = Array.isArray(args.fields)
    ? (args.fields as Array<QuestionField>)
    : []
  const kind =
    (args.kind as Question["kind"] | undefined) ??
    (fields.length ? "form" : options.length ? "choice" : "text")
  return {
    id,
    prompt: typeof args.question === "string" ? args.question : "",
    kind,
    options,
    fields,
    allowOther: Boolean(args.allow_other),
    images: Array.isArray(args.images) ? (args.images as Array<string>) : [],
    ...(typeof args.placeholder === "string"
      ? { placeholder: args.placeholder }
      : {}),
  }
}

function SendHint() {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <Kbd>⌘</Kbd>
      <Kbd>↩</Kbd>
      to send
    </span>
  )
}

/** Images that the user pastes into an answer. */
function usePastedImages() {
  const [images, setImages] = React.useState<Array<PromptImage>>([])
  const onPaste = (event: React.ClipboardEvent) => {
    const files = getClipboardImageFiles(event.clipboardData)
    if (files.length === 0) return
    event.preventDefault()
    void Promise.all(
      files.slice(0, MAX_ANSWER_IMAGES).map(readFileAsPromptImage)
    ).then((added) =>
      setImages((current) => [...current, ...added].slice(0, MAX_ANSWER_IMAGES))
    )
  }
  const remove = (index: number) =>
    setImages((current) => current.filter((_, at) => at !== index))
  return { images, onPaste, remove }
}

function PastedImages({
  images,
  onRemove,
}: {
  images: Array<PromptImage>
  onRemove: (index: number) => void
}) {
  if (images.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {images.map((image, index) => (
        <ImageAttachment
          key={`${index}:${image.data.length}`}
          size="md"
          alt="Pasted image"
          src={image.previewUrl}
          onRemove={() => onRemove(index)}
        />
      ))}
    </div>
  )
}

function submitOnCommandEnter(event: React.KeyboardEvent, send: () => void) {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault()
    send()
  }
}

/** A key hint, for example "⌥⇧1" on a Mac and "Alt+Shift+1" elsewhere. */
function KeyHint({
  className,
  shortcut,
}: {
  className?: string
  shortcut: string
}) {
  return (
    <Kbd
      data-slot="ask-key-hint"
      className={cn("pointer-events-none px-1 py-0 font-normal", className)}
    >
      {formatShortcutLabel(shortcut)}
    </Kbd>
  )
}

function ConfirmButtons({
  disabled,
  hints,
  onAnswer,
}: {
  disabled?: boolean
  hints?: boolean
  onAnswer: (value: AnswerValue, images: Array<PromptImage>) => void
}) {
  return (
    <>
      <Button
        size="sm"
        data-ask-yes="true"
        disabled={disabled}
        onClick={() => onAnswer("yes", [])}
      >
        <CheckIcon /> Yes
        {hints ? (
          <KeyHint
            shortcut={askYesShortcut}
            className="border-primary-foreground/30 bg-primary-foreground/15 text-primary-foreground"
          />
        ) : null}
      </Button>
      <Button
        size="sm"
        disabled={disabled}
        onClick={() => onAnswer("no", [])}
        variant="outline"
      >
        <XIcon /> No
        {hints ? <KeyHint shortcut={askNoShortcut} /> : null}
      </Button>
    </>
  )
}

/**
 * A choice question as a Questionnaire
 * (https://ui.shadcn.com/docs/components/base/questionnaire): one choice
 * answers at once; several choices, or another answer, send with Send.
 * Alt+Shift+1…9 choose and Alt+Shift+Enter sends from the whole page (see
 * `ask-shortcuts.ts`); with `hints`, each choice shows its key.
 */
function ChoiceQuestionForm({
  allowOther,
  disabled,
  hints,
  multi,
  onAnswer,
  options,
  pasted,
}: {
  allowOther: boolean
  disabled?: boolean
  hints?: boolean
  multi: boolean
  onAnswer: (value: AnswerValue, images: Array<PromptImage>) => void
  options: Array<QuestionOption>
  pasted: ReturnType<typeof usePastedImages>
}) {
  const name = "answer"
  const optionImage = useOptionImage()
  const gridClass = useImageOptionsClass()
  return (
    <Questionnaire
      className="gap-3"
      onChange={(event) => {
        // One choice answers at once, as a button would.
        const target = event.target
        if (
          !multi &&
          target instanceof HTMLInputElement &&
          target.type === "radio" &&
          target.checked
        ) {
          // After the Questionnaire stores the choice, so that it is valid.
          const form = event.currentTarget
          window.setTimeout(() => form.requestSubmit(), 0)
        }
      }}
      onSubmit={(event) => {
        event.preventDefault()
        if (disabled) return
        const values = new FormData(event.currentTarget)
          .getAll(name)
          .map((value) => (typeof value === "string" ? value.trim() : ""))
          .filter(Boolean)
        if (values.length === 0 && pasted.images.length === 0) return
        onAnswer(multi ? values : (values[0] ?? ""), pasted.images)
      }}
    >
      <QuestionnaireItem name={name} multiple={multi} required>
        <fieldset disabled={disabled} className="contents">
          <QuestionnaireChoices aria-label="Choices" className={gridClass}>
            {options.map((option, index) => {
              const image = optionImage(index)
              return (
                <QuestionnaireChoice
                  key={option.label}
                  value={option.label}
                  media={image ? <OptionImage image={image} /> : undefined}
                  className={gridClass && !image ? "col-span-full" : undefined}
                  hint={
                    hints && index < 9 ? (
                      <KeyHint shortcut={askOptionShortcut(index + 1)} />
                    ) : undefined
                  }
                >
                  <span className="font-medium">{option.label}</span>
                  {option.description ? (
                    <QuestionnaireChoiceDescription>
                      {option.description}
                    </QuestionnaireChoiceDescription>
                  ) : null}
                </QuestionnaireChoice>
              )
            })}
            {allowOther ? (
              <div className="col-span-full">
                <QuestionnaireInput
                  aria-label="Another answer"
                  placeholder="Or type another answer"
                  onPaste={pasted.onPaste}
                />
              </div>
            ) : null}
          </QuestionnaireChoices>
        </fieldset>
      </QuestionnaireItem>
      <PastedImages images={pasted.images} onRemove={pasted.remove} />
      {multi || allowOther ? (
        <QuestionnaireActions>
          <QuestionnaireSubmit size="sm" disabled={disabled}>
            Send
            {hints ? (
              <KeyHint
                shortcut={askSendShortcut}
                className="border-primary-foreground/30 bg-primary-foreground/15 text-primary-foreground"
              />
            ) : null}
          </QuestionnaireSubmit>
        </QuestionnaireActions>
      ) : null}
    </Questionnaire>
  )
}

export function QuestionForm({
  disabled,
  hints,
  onAnswer,
  question,
}: {
  disabled?: boolean
  /** Show the keys of the question shortcuts. */
  hints?: boolean
  onAnswer: (value: AnswerValue, images: Array<PromptImage>) => void
  question: Question
}) {
  const [text, setText] = React.useState("")
  const pasted = usePastedImages()
  const hasImages = pasted.images.length > 0
  const [form, setForm] = React.useState<Record<string, string>>({})
  const options = question.options ?? []
  const id = React.useId()

  if (question.kind === "confirm") {
    return (
      <div className="flex gap-2">
        <ConfirmButtons disabled={disabled} hints={hints} onAnswer={onAnswer} />
      </div>
    )
  }

  if (question.kind === "choice" || question.kind === "multi") {
    const multi = question.kind === "multi"
    return (
      <ChoiceQuestionForm
        allowOther={Boolean(question.allowOther)}
        disabled={disabled}
        hints={hints}
        multi={multi}
        options={options}
        pasted={pasted}
        onAnswer={onAnswer}
      />
    )
  }

  if (question.kind === "form") {
    const fields = question.fields ?? []
    const missing = fields.some(
      (field) =>
        field.required && field.type !== "boolean" && !form[field.name]?.trim()
    )
    const sendForm = () => {
      if (!disabled && !missing) onAnswer(form, pasted.images)
    }
    return (
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault()
          sendForm()
        }}
        onKeyDown={(event) => submitOnCommandEnter(event, sendForm)}
        onPaste={pasted.onPaste}
      >
        <FieldGroup className="gap-4">
          {fields.map((field) => {
            const fieldId = `${id}-${field.name}`
            const value = form[field.name] ?? ""
            const set = (next: string) =>
              setForm((current) => ({ ...current, [field.name]: next }))
            const label = (
              <FieldLabel htmlFor={fieldId}>
                {field.label ?? field.name}
                {field.required ? (
                  <span className="text-muted-foreground"> (required)</span>
                ) : null}
              </FieldLabel>
            )
            if (field.type === "boolean")
              return (
                <Field key={field.name} orientation="horizontal">
                  <Switch
                    id={fieldId}
                    disabled={disabled}
                    checked={value === "true"}
                    onCheckedChange={(checked) =>
                      set(checked ? "true" : "false")
                    }
                  />
                  {label}
                </Field>
              )
            return (
              <Field key={field.name}>
                {label}
                {field.type === "textarea" ? (
                  <Textarea
                    id={fieldId}
                    disabled={disabled}
                    value={value}
                    placeholder={field.placeholder}
                    onChange={(event) => set(event.target.value)}
                  />
                ) : field.type === "select" ? (
                  <Select
                    value={value || null}
                    onValueChange={(next) => set(String(next ?? ""))}
                    disabled={disabled}
                  >
                    <SelectTrigger
                      id={fieldId}
                      className="h-auto! min-h-8 w-full text-left whitespace-normal *:data-[slot=select-value]:line-clamp-none"
                    >
                      <SelectValue
                        placeholder={`Choose ${(field.label ?? field.name).toLowerCase()}`}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {(field.options ?? []).map((option) => (
                        <SelectItem key={option} value={option}>
                          {option}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id={fieldId}
                    disabled={disabled}
                    type={field.type === "number" ? "number" : "text"}
                    value={value}
                    placeholder={field.placeholder}
                    onChange={(event) => set(event.target.value)}
                  />
                )}
              </Field>
            )
          })}
        </FieldGroup>
        <PastedImages images={pasted.images} onRemove={pasted.remove} />
        <div className="flex items-center gap-3">
          <Button disabled={disabled || missing} type="submit">
            Send
          </Button>
          <SendHint />
        </div>
      </form>
    )
  }

  const send = () => {
    if (text.trim() || hasImages) onAnswer(text.trim(), pasted.images)
  }
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <Textarea
        disabled={disabled}
        value={text}
        aria-label="Your answer"
        placeholder={question.placeholder ?? "Your answer"}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => submitOnCommandEnter(event, send)}
        onPaste={pasted.onPaste}
      />
      <PastedImages images={pasted.images} onRemove={pasted.remove} />
      <div className="flex items-center gap-3">
        <Button
          disabled={disabled || (!text.trim() && !hasImages)}
          type="submit"
        >
          Send
        </Button>
        <SendHint />
      </div>
    </form>
  )
}

function useAnswer(viewerContextId: string, agentId: string | undefined) {
  const machineId = useMachineId()
  const [sending, setSending] = React.useState(false)
  const answer = (
    questionId: string,
    value: AnswerValue,
    images: Array<PromptImage>
  ) => {
    setSending(true)
    void postAgentJson(
      machineId,
      viewerContextId,
      agentId,
      "/api/agent/answer",
      {
        questionId,
        value,
        images: images.map(({ mimeType, data }) => ({ mimeType, data })),
      }
    )
      .catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : String(error))
      )
      .finally(() => setSending(false))
  }
  return { sending, answer }
}

function QuestionCard({ block }: ToolRendererProps) {
  const details = toolDetails<AskDetails>(block)
  const questionId = details.questionId ?? block.callId ?? ""
  return (
    <QuestionCardView
      block={block}
      question={{
        ...questionFromArgs(toolArgs(block), questionId),
        imageFiles: details.imageFiles,
      }}
    />
  )
}

/**
 * The card of a question that waits for the user's answer, then shows the
 * answer. `title` and `icon` replace the heading, and `actions` shows below
 * the question while it waits.
 */
export function QuestionCardView({
  block,
  question,
  title,
  icon,
  actions,
}: {
  block: ToolRendererProps["block"]
  question: Question
  title?: string
  icon?: React.ReactNode
  actions?: React.ReactNode
}) {
  const { viewerContextId, agentId } = useToolRenderContext()
  const details = toolDetails<AskDetails>(block)
  const questionId = question.id
  const { sending, answer } = useAnswer(viewerContextId, agentId)
  const open = block.running && details.status !== "answered"
  const openKey =
    open && questionId
      ? waitingCardKey(viewerContextId, agentId, questionId)
      : undefined
  // The answer that the user typed in the composer and that is on its way.
  const chatAnswer = useChatAnswer(openKey)
  const waiting = open && chatAnswer === undefined
  const answered =
    chatAnswer !== undefined ||
    details.status === "answered" ||
    (!block.running && !block.isError)
  const given: AskDetails["answer"] =
    chatAnswer === undefined
      ? details.answer
      : { text: chatAnswer, via: "chat" }
  // An answered question keeps its choices (yes and no for a confirm). The
  // chosen ones are checked when the answer came from the card.
  const answeredOptions: Array<QuestionOption> =
    question.kind === "confirm"
      ? [{ label: "Yes" }, { label: "No" }]
      : question.kind === "choice" || question.kind === "multi"
        ? (question.options ?? [])
        : []
  const rawValue =
    given?.via === "chat" || given?.via === "agent" ? undefined : given?.value
  const answeredValue =
    question.kind === "confirm" && typeof rawValue === "string"
      ? rawValue === "yes"
        ? "Yes"
        : rawValue === "no"
          ? "No"
          : undefined
      : rawValue
  // A yes or no question that waits shows as a Confirmation.
  const confirming =
    waiting && Boolean(questionId) && question.kind === "confirm"
  const cardKey = waiting ? openKey : undefined
  const trackRef = useTrackWaitingCard(cardKey, "question")
  const [card, setCard] = React.useState<HTMLDivElement | null>(null)
  const setCardRef = React.useCallback(
    (element: HTMLDivElement | null) => {
      setCard(element)
      trackRef(element)
    },
    [trackRef]
  )
  // A new question does not take the focus, so the user can also answer in
  // chat. The keys of `ask-shortcuts.ts` answer it from the composer.
  const takesShortcuts =
    cardKey !== undefined &&
    (question.kind === "choice" ||
      question.kind === "multi" ||
      question.kind === "confirm")
  const optionInput = (index: number) =>
    card?.querySelectorAll<HTMLInputElement>(
      "input[data-slot=questionnaire-choice-input]"
    )[index]
  const chooseOption = (index: number) => {
    const input = optionInput(index)
    if (!input || input.disabled || sending) return
    // A click, as with the mouse: one choice answers at once.
    if (question.kind !== "multi" && input.checked) input.form?.requestSubmit()
    else input.click()
  }
  const onShortcut: AskShortcutHandler = (action, { target }) => {
    if (!card) return false
    if (action.type === "focus") {
      const first = card.querySelector<HTMLElement>(
        "input[type=radio]:not(:disabled),input[type=checkbox]:not(:disabled),[data-ask-yes]:not(:disabled)"
      )
      if (!first) return false
      first.focus({ preventScroll: true })
      first.scrollIntoView({ block: "nearest" })
      return true
    }
    if (question.kind === "confirm") {
      const value =
        action.type === "yes" ||
        (action.type === "option" && action.index === 0)
          ? "yes"
          : action.type === "no" ||
              (action.type === "option" && action.index === 1)
            ? "no"
            : undefined
      // Alt+Shift+3…9 do nothing here.
      if (action.type === "send") return false
      if (value && !sending) answer(questionId, value, [])
      return true
    }
    const multi = question.kind === "multi"
    if (action.type === "option") {
      chooseOption(action.index)
      return true
    }
    if (action.type === "send") {
      if (!multi && !question.allowOther) return false
      // With text in the composer, Alt+Enter queues it as a follow-up.
      if (
        target === "composer" &&
        document.activeElement instanceof HTMLTextAreaElement &&
        document.activeElement.value.trim() !== ""
      )
        return false
      const form = card.querySelector<HTMLFormElement>(
        "form[data-slot=questionnaire]"
      )
      const other = card.querySelector<HTMLInputElement>(
        "input[data-slot=questionnaire-input]"
      )
      const hasAnswer =
        (multi && card.querySelector("input[type=checkbox]:checked")) ||
        Boolean(other?.value.trim())
      if (!form || !hasAnswer) return false
      if (!sending) form.requestSubmit()
      return true
    }
    return false
  }
  const isNewest = useAskShortcuts(card, takesShortcuts, onShortcut)
  const hasFinePointer = useHasFinePointer()
  // Only the newest waiting question shows its keys, and not on a phone.
  const hints = isNewest && hasFinePointer

  return (
    <div
      ref={setCardRef}
      data-ask-shortcuts={takesShortcuts ? "true" : undefined}
      aria-keyshortcuts={takesShortcuts ? askFocusShortcut : undefined}
      onKeyDown={
        takesShortcuts
          ? (event) => {
              // Esc goes back to the composer.
              if (
                event.key !== "Escape" ||
                event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                event.shiftKey
              )
                return
              const composer = event.currentTarget
                .closest("[data-smith-agent-content]")
                ?.querySelector<HTMLTextAreaElement>("textarea[name=prompt]")
              if (!composer) return
              event.preventDefault()
              event.stopPropagation()
              composer.focus()
            }
          : undefined
      }
      className={cn(
        "space-y-3 rounded-xl border p-3 text-sm",
        waiting ? "border-primary/40 bg-primary/5" : "bg-muted/20"
      )}
    >
      <div
        className={cn(
          "flex items-center gap-2 text-xs font-medium",
          waiting ? "text-primary" : "text-muted-foreground"
        )}
      >
        {icon ?? <MessageCircleQuestionIcon className="size-4" />}
        {title ?? (waiting ? "The agent waits for your answer" : "Question")}
        {sending || chatAnswer !== undefined ? <Spinner size="xs" /> : null}
      </div>
      <QuestionGallery
        images={questionImages(question)}
        chosen={(index) => Boolean(optionInput(index)?.checked)}
        onChoose={
          waiting && !sending
            ? (index) => {
                chooseOption(index)
                return question.kind !== "multi"
              }
            : undefined
        }
      >
        {confirming ? (
          <Confirmation
            title={
              <div className="space-y-2">
                <MarkdownBlock text={question.prompt} />
                <QuestionPictures />
              </div>
            }
            actions={
              <ConfirmButtons
                disabled={sending}
                hints={hints}
                onAnswer={(value, images) => answer(questionId, value, images)}
              />
            }
          />
        ) : (
          <>
            {question.prompt ? <MarkdownBlock text={question.prompt} /> : null}
            <QuestionPictures />
          </>
        )}
        {waiting && actions ? actions : null}
        {confirming ? null : waiting && questionId ? (
          <QuestionForm
            disabled={sending}
            hints={hints}
            question={question}
            onAnswer={(value, images) => answer(questionId, value, images)}
          />
        ) : answered ? (
          <div className="space-y-2">
            {/* The choices stay, also after an answer in chat, so the user
              can look them up later. */}
            {answeredOptions.length > 0 ? (
              <AnsweredChoices
                multi={question.kind === "multi"}
                options={answeredOptions}
                value={answeredValue}
              />
            ) : null}
            {answeredValue === undefined || answeredOptions.length === 0 ? (
              <div className="rounded-lg bg-muted/60 px-3 py-2">
                <span className="block text-xs text-muted-foreground">
                  {given?.via === "chat"
                    ? "You answered in chat"
                    : given?.via === "agent"
                      ? "Another agent answered"
                      : "Your answer"}
                </span>
                <span className="whitespace-pre-wrap">
                  {given?.text ??
                    block.output.replace(
                      /^(?:The user answered[^:]*|Another agent answered[^:]*): /,
                      ""
                    )}
                </span>
              </div>
            ) : null}
            {block.images?.length ? (
              <ToolResultImages
                callId={block.callId}
                images={block.images}
                toolName={block.name}
              />
            ) : null}
          </div>
        ) : (
          <div className="text-xs text-muted-foreground">
            {block.isError
              ? "The question was closed without an answer."
              : null}
          </div>
        )}
      </QuestionGallery>
    </div>
  )
}

registerToolRenderer("ask_user", { Card: QuestionCard })
