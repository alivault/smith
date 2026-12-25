import {
  arr,
  bool,
  invalid,
  obj,
  oneOf,
  opt,
  participant,
  str,
  union,
  type Static,
} from "@earendil-works/pi-roam/v1"
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness"
import { smith } from "../plugin.ts"

export const switches = ["ask"] as const
export const seed = "Smith questions"
export const QuestionTools = smith.thing(
  "questions",
  toolSwitches(switches, seed)
)
export const labels = smith.messages(
  {
    en: {
      title: seed,
      note: "Agents can pause to ask for a decision in the conversation.",
      hidden: "Agents here and below cannot use ask_user.",
      ask: "Ask a question",
    },
  },
  "questions"
)

const Label = str({ min: 1, max: 400 })
export const Input = obj({
  question: str({ min: 1, max: 4000 }),
  kind: opt(oneOf("choice", "multi", "confirm", "text")),
  options: opt(
    arr(
      union([
        Label,
        obj({ label: Label, description: opt(str({ max: 800 })) }),
      ]),
      { min: 1, max: 10 }
    )
  ),
  allow_other: opt(bool()),
  placeholder: opt(str({ max: 200 })),
})
export const Answer = obj({
  choices: arr(Label, { max: 10 }),
  text: str({ max: 4000 }),
})
export type Input = Static<typeof Input>
export type Answer = Static<typeof Answer>

export function optionsFor(input: Input) {
  const options =
    input.kind === "confirm"
      ? ["Yes", "No"]
      : input.kind === "text"
        ? []
        : (input.options ?? [])
  return options.map((option) =>
    typeof option === "string"
      ? { label: option, description: undefined }
      : option
  )
}

export function valid(input: Input, answer: Answer) {
  const labels = optionsFor(input).map((option) => option.label)
  const { choices, text } = answer
  const typed = text.trim() !== ""
  if (text && (!typed || (labels.length && !input.allow_other))) return false
  if (!choices.length) return typed
  if (input.kind !== "multi" && (choices.length !== 1 || typed)) return false
  return (
    new Set(choices).size === choices.length &&
    choices.every((choice) => labels.includes(choice))
  )
}

// Only an authenticated session worker can raise this. The session, conversation,
// recipients and task to wake are Roam's, not arguments supplied by the model.
export const Ask = smith.request("ask", {
  version: 1,
  input: Input,
  answer: Answer,
  raisedBy: "agents",
  workerRaise: true,
  answeredBy: { atLeast: participant },
  notice: false,
  title: "Question",
  waiting: "Waiting for an answer",
  describe: (input) => input.question,
  validateAnswer(input, answer) {
    if (!valid(input, answer))
      throw invalid(
        "args",
        "Choose an offered answer or enter an allowed reply."
      )
  },
})
