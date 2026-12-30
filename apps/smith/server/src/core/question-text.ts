export type QuestionView = {
  id?: string
  prompt: string
  kind: string
  options?: Array<{ label: string; description?: string; image?: string }>
  fields?: Array<{
    name: string
    label?: string
    type?: string
    options?: string[]
    required?: boolean
  }>
  allowOther?: boolean
  images?: string[]
}

function clipText(text: string, max: number) {
  return text.length <= max ? text : `${text.slice(0, max)}…`
}

export function questionView(
  question: QuestionView & { imageFiles?: Record<string, { path: string }> }
): QuestionView {
  const pathOf = (image: string) => question.imageFiles?.[image]?.path ?? image
  return {
    ...(question.id ? { id: question.id } : {}),
    prompt: question.prompt,
    kind: question.kind,
    ...(question.options?.length
      ? {
          options: question.options.map((option) =>
            option.image ? { ...option, image: pathOf(option.image) } : option
          ),
        }
      : {}),
    ...(question.images?.length ? { images: question.images.map(pathOf) } : {}),
    ...(question.fields?.length ? { fields: question.fields } : {}),
    ...(question.allowOther ? { allowOther: true } : {}),
  }
}

export function questionText(questions: readonly QuestionView[], max = 6000) {
  const shown = questions.slice(0, 3)
  const each = Math.max(500, Math.floor(max / Math.max(1, shown.length)))
  const blocks = shown.map((question, index) => {
    const lines = [
      `${questions.length > 1 ? `Open question ${index + 1} of ${questions.length}` : "Open question"} (ask_user, ${question.kind}):`,
      clipText(question.prompt.trim(), Math.floor(each / 2)),
    ]
    if (question.images?.length)
      lines.push(`Images: ${clipText(question.images.join(", "), 1000)}`)
    if (question.kind === "confirm") lines.push("Answer yes or no.")
    if (question.options?.length) {
      lines.push(
        question.kind === "multi" ? "Options (one or more):" : "Options:"
      )
      for (const option of question.options.slice(0, 20))
        lines.push(
          `- ${clipText(option.label, 200)}${option.description ? ` — ${clipText(option.description, 300)}` : ""}${option.image ? ` (image: ${option.image})` : ""}`
        )
      if (question.options.length > 20)
        lines.push(`- (${question.options.length - 20} more)`)
    }
    if (question.fields?.length) {
      lines.push("Fields:")
      for (const field of question.fields.slice(0, 20)) {
        const notes = [
          field.label && field.label !== field.name ? field.label : "",
          field.type && field.type !== "text" ? field.type : "",
          field.options?.length
            ? `one of: ${field.options.slice(0, 12).join(" | ")}`
            : "",
          field.required ? "required" : "",
        ].filter(Boolean)
        lines.push(
          `- ${field.name}${notes.length ? ` (${clipText(notes.join(", "), 300)})` : ""}`
        )
      }
    }
    if (question.allowOther) lines.push("Another answer is also allowed.")
    return lines.join("\n")
  })
  if (questions.length > shown.length)
    blocks.push(`(${questions.length - shown.length} more open questions)`)
  return clipText(blocks.join("\n\n"), max + 200)
}
