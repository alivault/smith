/**
 * The card of an `ask_user` tool call: the agent waits for an answer. Kinds:
 * choice (one option), multi (some options), confirm (yes or no), text, and
 * form (named fields). The answer goes to `/api/agent/answer`.
 */
import * as Haptics from "@/lib/haptics"
import { router, useLocalSearchParams } from "expo-router"
import { SymbolView } from "expo-symbols"
import { useState } from "react"
import {
  ActionSheetIOS,
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native"

import type { ToolBlock } from "@/lib/types"

import { useConversationContext } from "./conversation-context"
import { Markdown } from "./markdown"
import { colors, type } from "./theme"

type Option = { label: string; description?: string }
type Field = {
  name: string
  label?: string
  type?: "text" | "textarea" | "number" | "boolean" | "select"
  options?: string[]
  required?: boolean
  placeholder?: string
}
type Question = {
  id: string
  prompt: string
  kind: "choice" | "multi" | "text" | "form" | "confirm"
  options: Option[]
  fields: Field[]
  allowOther: boolean
  placeholder?: string
}
type Details = {
  questionId?: string
  status?: "waiting" | "answered" | "cancelled"
  answer?: { text: string; via: "ui" | "chat" }
}

function argsOf(block: ToolBlock): Record<string, unknown> {
  if (block.args && typeof block.args === "object")
    return block.args as Record<string, unknown>
  if (typeof block.args === "string") {
    try {
      return JSON.parse(block.args) as Record<string, unknown>
    } catch {
      return {}
    }
  }
  return {}
}

function questionOf(block: ToolBlock): Question {
  const args = argsOf(block)
  const details = (block.details ?? {}) as Details
  const options = Array.isArray(args.options)
    ? (args.options as unknown[]).map((option) =>
        typeof option === "string" ? { label: option } : (option as Option)
      )
    : []
  const fields = Array.isArray(args.fields) ? (args.fields as Field[]) : []
  const kind =
    (args.kind as Question["kind"] | undefined) ??
    (fields.length ? "form" : options.length ? "choice" : "text")
  return {
    id: details.questionId ?? block.callId ?? "",
    prompt: typeof args.question === "string" ? args.question : "",
    kind,
    options,
    fields,
    allowOther: Boolean(args.allow_other),
    ...(typeof args.placeholder === "string"
      ? { placeholder: args.placeholder }
      : {}),
  }
}

export function QuestionCard({ block }: { block: ToolBlock }) {
  const { api } = useConversationContext()
  const question = questionOf(block)
  const details = (block.details ?? {}) as Details
  const waiting = block.running && details.status !== "answered"
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string>()

  const answer = async (value: string | string[] | Record<string, string>) => {
    if (!question.id) return
    setSending(true)
    setError(undefined)
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    try {
      await api.answer(question.id, value)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setSending(false)
    }
  }

  const answerText =
    details.answer?.text ??
    block.output.replace(/^The user answered[^:]*: /, "")

  return (
    <View style={[styles.card, waiting && styles.cardWaiting]}>
      <View style={styles.heading}>
        <SymbolView
          name="questionmark.bubble"
          size={16}
          tintColor={waiting ? colors.tint : colors.secondaryLabel}
        />
        <Text
          style={[
            styles.headingText,
            { color: waiting ? colors.tint : colors.secondaryLabel },
          ]}
        >
          {waiting ? "The agent waits for your answer" : "Question"}
        </Text>
        {sending ? <ActivityIndicator size="small" /> : null}
      </View>
      {question.prompt ? <Markdown text={question.prompt} /> : null}
      {waiting && question.id ? (
        <QuestionForm
          question={question}
          disabled={sending}
          onAnswer={(value) => void answer(value)}
        />
      ) : details.status === "answered" ||
        (!block.running && !block.isError) ? (
        <View style={styles.answer}>
          <Text style={styles.answerLabel}>
            {details.answer?.via === "chat"
              ? "You answered in chat"
              : "Your answer"}
          </Text>
          <Text style={styles.answerText} selectable>
            {answerText}
          </Text>
        </View>
      ) : block.isError ? (
        <Text style={styles.muted}>
          The question was closed without an answer.
        </Text>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  )
}

function QuestionForm({
  question,
  disabled,
  onAnswer,
}: {
  question: Question
  disabled: boolean
  onAnswer: (value: string | string[] | Record<string, string>) => void
}) {
  const [selected, setSelected] = useState<string[]>([])
  const [other, setOther] = useState("")
  const [text, setText] = useState("")
  const [form, setForm] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      question.fields.map((field) => [
        field.name,
        field.type === "boolean" ? "false" : "",
      ])
    )
  )

  if (question.kind === "confirm") {
    return (
      <View style={styles.buttonRow}>
        <ChoiceButton
          label="No"
          disabled={disabled}
          onPress={() => onAnswer("no")}
        />
        <ChoiceButton
          label="Yes"
          prominent
          disabled={disabled}
          onPress={() => onAnswer("yes")}
        />
      </View>
    )
  }

  if (question.kind === "choice" || question.kind === "multi") {
    const multi = question.kind === "multi"
    return (
      <View style={styles.options}>
        {question.options.map((option) => {
          const on = selected.includes(option.label)
          return (
            <Pressable
              key={option.label}
              disabled={disabled}
              onPress={() => {
                if (!multi) {
                  onAnswer(option.label)
                  return
                }
                void Haptics.selectionAsync()
                setSelected((current) =>
                  on
                    ? current.filter((value) => value !== option.label)
                    : [...current, option.label]
                )
              }}
              style={({ pressed }) => [
                styles.option,
                pressed && styles.pressed,
              ]}
              accessibilityRole={multi ? "checkbox" : "button"}
              accessibilityState={multi ? { checked: on } : {}}
            >
              {multi ? (
                <SymbolView
                  name={on ? "checkmark.circle.fill" : "circle"}
                  size={20}
                  tintColor={on ? colors.tint : colors.tertiaryLabel}
                />
              ) : null}
              <View style={styles.optionText}>
                <Text style={styles.optionLabel}>{option.label}</Text>
                {option.description ? (
                  <Text style={styles.muted}>{option.description}</Text>
                ) : null}
              </View>
            </Pressable>
          )
        })}
        {question.allowOther ? (
          <View style={styles.otherRow}>
            <TextInput
              style={styles.input}
              value={other}
              onChangeText={setOther}
              placeholder="Other answer"
              placeholderTextColor={colors.tertiaryLabel}
              editable={!disabled}
              onSubmitEditing={() =>
                other.trim() &&
                onAnswer(multi ? [...selected, other.trim()] : other.trim())
              }
            />
          </View>
        ) : null}
        {multi || (question.allowOther && other.trim()) ? (
          <ChoiceButton
            label="Send"
            prominent
            disabled={
              disabled || (selected.length === 0 && other.trim() === "")
            }
            onPress={() =>
              onAnswer(
                multi
                  ? [...selected, ...(other.trim() ? [other.trim()] : [])]
                  : other.trim()
              )
            }
          />
        ) : null}
      </View>
    )
  }

  if (question.kind === "form") {
    const missing = question.fields.some(
      (field) => field.required && !form[field.name]?.trim()
    )
    return (
      <View style={styles.options}>
        {question.fields.map((field) => (
          <View key={field.name} style={styles.field}>
            <Text style={styles.fieldLabel}>
              {field.label ?? field.name}
              {field.required ? " *" : ""}
            </Text>
            {field.type === "boolean" ? (
              <Switch
                value={form[field.name] === "true"}
                disabled={disabled}
                onValueChange={(value) =>
                  setForm({ ...form, [field.name]: String(value) })
                }
              />
            ) : field.type === "select" ? (
              <Pressable
                disabled={disabled}
                style={styles.input}
                onPress={() => {
                  const options = field.options ?? []
                  ActionSheetIOS.showActionSheetWithOptions(
                    {
                      title: field.label ?? field.name,
                      options: [...options, "Cancel"],
                      cancelButtonIndex: options.length,
                    },
                    (index) => {
                      const value = options[index]
                      if (value !== undefined)
                        setForm({ ...form, [field.name]: value })
                    }
                  )
                }}
              >
                <Text
                  style={[
                    styles.optionLabel,
                    !form[field.name] && { color: colors.tertiaryLabel },
                  ]}
                >
                  {form[field.name] || "Choose"}
                </Text>
              </Pressable>
            ) : (
              <TextInput
                style={[
                  styles.input,
                  field.type === "textarea" && styles.textarea,
                ]}
                value={form[field.name] ?? ""}
                onChangeText={(value) =>
                  setForm({ ...form, [field.name]: value })
                }
                placeholder={field.placeholder}
                placeholderTextColor={colors.tertiaryLabel}
                keyboardType={
                  field.type === "number" ? "decimal-pad" : "default"
                }
                autoCapitalize={
                  field.type === "textarea" ? "sentences" : "none"
                }
                autoCorrect={field.type === "textarea"}
                multiline={field.type === "textarea"}
                editable={!disabled}
              />
            )}
          </View>
        ))}
        <ChoiceButton
          label="Send"
          prominent
          disabled={disabled || missing}
          onPress={() => onAnswer(form)}
        />
      </View>
    )
  }

  return (
    <View style={styles.options}>
      <TextInput
        style={[styles.input, styles.textarea]}
        value={text}
        onChangeText={setText}
        placeholder={question.placeholder ?? "Your answer"}
        placeholderTextColor={colors.tertiaryLabel}
        multiline
        editable={!disabled}
      />
      <ChoiceButton
        label="Send"
        prominent
        disabled={disabled || !text.trim()}
        onPress={() => onAnswer(text.trim())}
      />
    </View>
  )
}

/** A `browser` handoff call: the agent waits for the user in its browser. */
export function isHandoff(block: ToolBlock) {
  return block.name === "browser" && argsOf(block).action === "handoff"
}

/**
 * The card of a browser handoff: what the agent asks the user to do, a
 * button that opens the agent's browser, and the answers.
 */
export function HandoffCard({ block }: { block: ToolBlock }) {
  const { api } = useConversationContext()
  const { id } = useLocalSearchParams<{ id: string }>()
  const details = (block.details ?? {}) as Details
  const waiting = block.running && details.status !== "answered"
  const reason = String(argsOf(block).text ?? "")
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string>()

  const questionId = details.questionId ?? block.callId
  const answer = async (value: string) => {
    if (!questionId) return
    setSending(true)
    setError(undefined)
    try {
      await api.answer(questionId, value)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setSending(false)
    }
  }

  return (
    <View style={[styles.card, waiting && styles.cardWaiting]}>
      <View style={styles.heading}>
        <SymbolView
          name="hand.raised"
          size={16}
          tintColor={waiting ? colors.tint : colors.secondaryLabel}
        />
        <Text
          style={[
            styles.headingText,
            { color: waiting ? colors.tint : colors.secondaryLabel },
          ]}
        >
          {waiting ? "The agent needs you in its browser" : "Browser handoff"}
        </Text>
      </View>
      <Text style={styles.optionLabel}>{reason}</Text>
      {waiting ? (
        <>
          <ChoiceButton
            label="Open Browser"
            prominent
            onPress={() =>
              router.push({
                pathname: "/agent/[id]/browser",
                params: { id: String(id) },
              })
            }
          />
          <View style={styles.buttonRow}>
            <ChoiceButton
              label="I Can't"
              disabled={sending}
              onPress={() => void answer("I can't do it")}
            />
            <ChoiceButton
              label="Done"
              disabled={sending}
              onPress={() => void answer("Done")}
            />
          </View>
        </>
      ) : details.answer ? (
        <View style={styles.answer}>
          <Text style={styles.answerLabel}>Your answer</Text>
          <Text style={styles.answerText}>{details.answer.text}</Text>
        </View>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  )
}

function ChoiceButton({
  label,
  prominent,
  disabled,
  onPress,
}: {
  label: string
  prominent?: boolean
  disabled?: boolean
  onPress: () => void
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.button,
        prominent ? styles.buttonProminent : styles.buttonPlain,
        (pressed || disabled) && { opacity: disabled ? 0.4 : 0.7 },
      ]}
    >
      <Text
        style={[styles.buttonText, { color: prominent ? "#fff" : colors.tint }]}
      >
        {label}
      </Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.separator,
    backgroundColor: colors.secondaryBackground,
    padding: 14,
    gap: 12,
  },
  cardWaiting: { borderColor: colors.tint, borderWidth: 1 },
  heading: { flexDirection: "row", alignItems: "center", gap: 8 },
  headingText: { ...type.footnote, fontWeight: "600", flex: 1 },
  options: { gap: 8 },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: colors.tertiaryBackground,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  pressed: { opacity: 0.6 },
  optionText: { flex: 1, gap: 2 },
  optionLabel: { ...type.body, color: colors.label },
  otherRow: { flexDirection: "row" },
  input: {
    ...type.body,
    flex: 1,
    color: colors.label,
    backgroundColor: colors.tertiaryBackground,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: "center",
  },
  textarea: { minHeight: 88, textAlignVertical: "top" },
  field: { gap: 6 },
  fieldLabel: { ...type.footnote, color: colors.secondaryLabel },
  buttonRow: { flexDirection: "row", gap: 10 },
  button: {
    flex: 1,
    minHeight: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  buttonProminent: { backgroundColor: colors.tint },
  buttonPlain: { backgroundColor: colors.tertiaryFill },
  buttonText: { ...type.headline },
  answer: {
    backgroundColor: colors.tertiaryBackground,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  answerLabel: { ...type.caption, color: colors.secondaryLabel },
  answerText: { ...type.body, color: colors.label },
  muted: { ...type.footnote, color: colors.secondaryLabel },
  error: { ...type.footnote, color: colors.red },
})
