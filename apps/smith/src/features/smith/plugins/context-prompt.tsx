/** The text of the system prompt, or of one section, as the agent gets it. */
import { DialogDescription } from "@/components/ui/dialog"
import { promptMarkdown } from "@/features/smith/agent/prompt-markdown"
import { TextDialog } from "@/features/smith/agent/shared"

/** The dialog of a section; without `section`, that of the full prompt. */
export type PromptText = { title: string; section?: string }

/** What a section is, for a title that does not say it. */
const DESCRIPTIONS: Record<string, string> = {
  preamble: "From Smith, or your SYSTEM.md.",
  rules: "Guidelines of the tools that are on.",
  addendum: "Your APPEND_SYSTEM.md.",
  skills: "Skills that the agent can load when a task matches.",
  instructions: "For this agent only, from its profile or its parent.",
  codemode: "Tools that scripts can call.",
  deferred_tools: "Tools that load when the agent needs them.",
  todo: "The open items of the agent's todo list.",
  project_jobs: "Background jobs of other agents in this project.",
}

export function PromptTextDialog({
  agentId,
  draft,
  onClose,
  prompt: { section, title },
  viewerContextId,
}: {
  agentId: string | undefined
  /** The query of a new agent: its folder, profile and model. */
  draft: Record<string, string> | undefined
  onClose: () => void
  prompt: PromptText
  viewerContextId: string
}) {
  const description = section
    ? DESCRIPTIONS[section]
    : "The agent gets it before the conversation. When a part changes, it gets that part again."
  return (
    <TextDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={title}
      path={
        draft ? "/api/agent/system-prompt/preview" : "/api/agent/system-prompt"
      }
      searchParams={{ ...draft, ...(section ? { section } : {}) }}
      agentId={agentId ?? ""}
      viewerContextId={viewerContextId}
      scrollToEnd={false}
      markdown
      prepareMarkdown={promptMarkdown}
      copy
      details={
        description ? (
          <DialogDescription>{description}</DialogDescription>
        ) : null
      }
    />
  )
}
