// The agent's steps where they happened, each a line that opens in place, and
// a finished turn's work as one line. The steps themselves are Roam's.
// lib/steps-patch.mjs puts this file in Roam's plugins/transcript.
import { Collapsible } from "@base-ui/react/collapsible"
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness"
import type { EpochMs } from "@earendil-works/pi-roam/v1"
import {
  type AssistantMessage,
  type EntryRecord,
  ExpandMoreIcon,
  useMessages,
  useRegistry,
} from "@earendil-works/pi-roam/v1/web"
import {
  memo,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { AnswerMarkdown } from "./answer-markdown.tsx"
import { answerOf, entryTime } from "./content.ts"
import { type NestedCall, ToolCards, WorkingMark } from "./contract.web.ts"
import { messages } from "./messages.ts"
import { RowView } from "./rows/row-view.tsx"
import { type CallRef, type RunState, type Step, stepId } from "./rows.ts"
import { NestedStep } from "./script-detail.tsx"
import type { WorkRowOf } from "./smith-turns.ts"
import * as Timeline from "./stand-ins/timeline.tsx"
import { CallStep, NoteStep, StreamingCallStep } from "./steps-view.tsx"
import {
  type StreamingStep,
  streamingId,
  useStreamingSteps,
} from "./streaming-steps.ts"
import { useLiveSlice, useTranscript } from "./transcript-context.ts"

/** What stands open, for rows that leave the page and come back. */
const opened = new Set<string>()
const most = 500
function remember(key: string, open: boolean) {
  opened.delete(key)
  if (open) opened.add(key)
  if (opened.size > most) opened.delete(opened.values().next().value!)
}

/** Steps under each other, several open at once. `unfolded`: open at first. */
function Steps({
  ids,
  unfolded = false,
  children,
}: {
  readonly ids: readonly string[]
  readonly unfolded?: boolean
  readonly children: ReactNode
}) {
  const { session, conversation } = useTranscript()
  const [, redraw] = useState(0)
  // Only what differs from how it starts is remembered.
  const of = (id: string) =>
    `${session}/${conversation}/${unfolded ? "closed/" : ""}${id}`
  const isOpen = (id: string) => opened.has(of(id)) !== unfolded
  return (
    <div data-smith-steps="">
      <Timeline.Root
        value={ids.filter(isOpen)}
        onValueChange={(value) => {
          const now = new Set(value.map(String))
          for (const id of ids)
            if (isOpen(id) !== now.has(id))
              remember(of(id), now.has(id) !== unfolded)
          redraw((n) => n + 1)
        }}
      >
        {children}
      </Timeline.Root>
    </div>
  )
}

type Span = readonly [part: number, from: number, to?: number]
/**
 * How long a message's thinking took, and since when it goes on. The worker
 * keeps that with the message (lib/steps-patch.mjs). Older ones have none.
 */
function timeOf(message: unknown) {
  const { content, thinkingTimes } = message as {
    content: readonly { type: string }[]
    thinkingTimes?: readonly Span[]
  }
  let took = 0
  let since: number | undefined
  let known = false
  for (const [part, from, to] of thinkingTimes ?? []) {
    // One that turned out to be text is not thinking.
    if (content[part]?.type !== "thinking") continue
    known = true
    if (to === undefined) since = from
    else took += to - from
  }
  return known ? { took, since } : undefined
}

/** Thinking, formatted as an answer is: one quiet line until it is opened. */
const Thought = memo(function Thought(props: {
  readonly id: string
  readonly text: string
  readonly streaming: boolean
  readonly took?: number | undefined
  readonly since?: number | undefined
  /** It is always shown: the detail levels that open it at first. */
  readonly shown?: boolean
}) {
  const { id, text, streaming, took, since, shown = false } = props
  const { t } = useMessages(messages)
  const time = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (since === undefined) return
    const write = () => {
      if (time.current)
        time.current.textContent = t(
          "elapsed",
          Math.max(0, Math.floor((Date.now() - since + (took ?? 0)) / 1000))
        )
    }
    write()
    const timer = setInterval(write, 1000)
    return () => clearInterval(timer)
  }, [since, took, t])
  return (
    <Timeline.Item
      value={id}
      data-step={id}
      data-transcript-step="thought"
      status={streaming ? "running" : "done"}
    >
      <Timeline.Trigger
        icon={null}
        end={
          since !== undefined ? (
            <span key="now" ref={time} data-step-time="" aria-hidden="true" />
          ) : took !== undefined ? (
            <span key="took" data-step-time="">
              {t("stepTime", took)}
            </span>
          ) : undefined
        }
      >
        <Timeline.Title>Thinking</Timeline.Title>
      </Timeline.Trigger>
      <Timeline.Panel>
        <div data-smith-thinking={shown ? "shown" : ""}>
          <AnswerMarkdown text={text.trim()} writing={streaming} />
        </div>
      </Timeline.Panel>
    </Timeline.Item>
  )
})
function StreamingThought({
  step,
}: {
  readonly step: Extract<StreamingStep, { kind: "thought" }>
}) {
  const answer = useLiveSlice("answer")
  const mine = answer?.timestamp === step.at ? answer : undefined
  const time = mine && timeOf(mine)
  return (
    <Thought
      id={streamingId(step)}
      text={mine ? answerOf(mine as unknown as AssistantMessage).thinking : ""}
      streaming={step.streaming}
      took={time?.took}
      since={step.streaming ? time?.since : undefined}
    />
  )
}

const entryOf = (step: Step): EntryRecord =>
  step.kind === "call" ? step.call.entry : step.entry

/** A run of steps between two texts (Roam's `ActivityRow` takes the same). */
export function WorkSteps(props: {
  readonly line: string
  readonly steps: readonly Step[]
  readonly state: RunState
  readonly after: boolean
  readonly answeredAt: EpochMs | undefined
}) {
  const { line, steps, state, after, answeredAt } = props
  const { model, shown, waiting } = useTranscript()
  const going = state === "going"
  const committedAt = useMemo(
    () => new Set(steps.map((step) => entryTime(entryOf(step)))),
    [steps]
  )
  const streaming = useStreamingSteps(
    model.live,
    state !== "settled",
    after,
    committedAt
  )
  const ids = [...steps.map(stepId), ...streaming.map(streamingId)]
  const root = useRef<HTMLDivElement>(null)
  useEffect(
    () =>
      answeredAt === undefined || !root.current
        ? undefined
        : shown.watch(root.current, answeredAt),
    [shown, answeredAt]
  )
  // An answer that comes first fades in over this line.
  const waits = going && ids.length === 0
  useLayoutEffect(
    () =>
      waits && root.current ? waiting.show(line, root.current) : undefined,
    [waiting, waits, line]
  )
  return (
    <div
      ref={root}
      data-transcript-activity=""
      data-active={going ? "" : undefined}
    >
      {ids.length > 0 && (
        <Steps ids={ids}>
          {steps.map((step) => {
            const id = stepId(step)
            if (step.kind === "call")
              return <CallStep key={id} call={step.call} />
            const message = step.entry.model![0] as AssistantMessage
            const { text, thinking } = answerOf(message)
            return step.kind === "thought" ? (
              <Thought
                key={id}
                id={id}
                text={thinking}
                streaming={false}
                took={timeOf(message)?.took}
              />
            ) : (
              <NoteStep key={id} id={id} text={text} />
            )
          })}
          {streaming.map((step) =>
            step.kind === "call" ? (
              <StreamingCallStep key={streamingId(step)} step={step} />
            ) : (
              <StreamingThought key={streamingId(step)} step={step} />
            )
          )}
        </Steps>
      )}
      {going && <Working />}
    </div>
  )
}

/** Thinking that is a row of its own (the levels above "Standard"). */
export function WorkThought(props: {
  readonly entry: EntryRecord
  readonly open: boolean
  readonly answeredAt: EpochMs | undefined
}) {
  const { entry, open, answeredAt } = props
  const { shown } = useTranscript()
  const root = useRef<HTMLDivElement>(null)
  useEffect(
    () =>
      answeredAt === undefined || !root.current
        ? undefined
        : shown.watch(root.current, answeredAt),
    [shown, answeredAt]
  )
  const id = `t:${entryTime(entry)}`
  const message = entry.model![0] as AssistantMessage
  const { thinking } = answerOf(message)
  return (
    <div ref={root}>
      <Steps ids={[id]} unfolded={open}>
        <Thought
          id={id}
          text={thinking}
          streaming={false}
          took={timeOf(message)?.took}
          shown={open}
        />
      </Steps>
    </div>
  )
}

/** One call that is a row of its own. */
export function WorkCall({ call }: { readonly call: CallRef }) {
  return (
    <Steps ids={[call.toolCall]}>
      <CallStep call={call} />
    </Steps>
  )
}
/** One call of a script that is a row of its own. */
export function WorkNested({ call }: { readonly call: NestedCall }) {
  const card = useRegistry(ToolCards)?.get(call.name)?.value.card
  return (
    <Steps ids={[call.toolCall]}>
      <NestedStep call={call} card={card} />
    </Steps>
  )
}

const seconds = (ms: number) => Math.max(1, Math.round(ms / 1000))

/** The agent works: how long, since the message it works on. */
function Working() {
  const { t } = useMessages(messages)
  const { model } = useTranscript()
  const time = useRef<HTMLSpanElement>(null)
  const [came] = useState(() => Date.now())
  const from = useSyncExternalStore(model.subscribe, () => {
    const last = model
      .items()
      .findLast(
        (item) =>
          item.kind === "entry" &&
          (item.entry.kind === "pi.user" ||
            inputAuthor(item.entry) !== undefined)
      )
    return last?.kind === "entry" ? entryTime(last.entry) || came : came
  })
  useEffect(() => {
    const write = () => {
      if (time.current)
        time.current.textContent = t("elapsed", seconds(Date.now() - from))
    }
    write()
    const timer = setInterval(write, 1000)
    return () => clearInterval(timer)
  }, [from, t])
  return (
    <div data-smith-working="" role="status">
      <span data-transcript-working="">
        <WorkingMark working className="text-primary" />
      </span>
      {t("working")}
      <span ref={time} aria-hidden="true" />
    </div>
  )
}

/** The work of a turn that is over: closed until the reader opens it. */
export function WorkRow({ row }: { readonly row: WorkRowOf }) {
  const { t } = useMessages(messages)
  const { session, conversation, shown } = useTranscript()
  const key = `${session}/${conversation}/${row.key}`
  const [open, setOpen] = useState(() => opened.has(key))
  const root = useRef<HTMLDivElement>(null)
  const { from, to, answeredAt } = row
  useEffect(
    () =>
      answeredAt === undefined || !root.current
        ? undefined
        : shown.watch(root.current, answeredAt as EpochMs),
    [shown, answeredAt]
  )
  const timed =
    from !== undefined &&
    to !== undefined &&
    Number.isFinite(to - from) &&
    to >= from
  return (
    <Collapsible.Root
      ref={root}
      data-smith-work=""
      open={open}
      onOpenChange={(open) => {
        remember(key, open)
        setOpen(open)
      }}
    >
      <Collapsible.Trigger data-smith-work-trigger="">
        {timed ? `Worked for ${t("elapsed", seconds(to - from))}` : "Worked"}
        <ExpandMoreIcon aria-hidden="true" />
      </Collapsible.Trigger>
      <Collapsible.Panel data-smith-work-panel="">
        <div data-smith-work-rows="">
          {row.rows.map((each) => (
            <RowView key={each.key} row={each} />
          ))}
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  )
}
