import { FileSymlinkIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace"
import { openFileInViewer, useFileLinkScope } from "@/features/smith/file-links"
import {
  registerToolRenderer,
  toolArgs,
  toolDetails,
  type ToolRendererProps,
} from "@/features/smith/tool-renderers/registry"
import { displayFilePath, isOutsideFilePath } from "@/lib/smith/file-paths"
import { formatFileReference } from "@/lib/smith/file-references"

type OpenFileDetails = {
  cwd: string
  path: string
  line: number
  endLine: number
  note: string
}

function OpenFileCard({ block, fallback }: ToolRendererProps) {
  const scope = useFileLinkScope()
  const details = toolDetails<OpenFileDetails>(block)
  if (block.isError || !details.path) return <>{fallback}</>
  const reference = {
    path:
      details.cwd &&
      scope &&
      details.cwd !== scope.cwd &&
      !isOutsideFilePath(details.path)
        ? `${details.cwd.replace(/\/+$/, "")}/${details.path}`
        : details.path,
    ...(details.line ? { line: details.line } : {}),
    ...(details.endLine ? { endLine: details.endLine } : {}),
  }
  const label = formatFileReference({
    ...reference,
    path: displayFilePath(details.path),
  })
  const note = details.note ?? toolArgs(block).note
  return (
    <TraceLine data-conversation-row="true" className="gap-1.5">
      <TraceIcon>
        <FileSymlinkIcon />
      </TraceIcon>
      <TraceTitle className="shrink-0 overflow-visible font-medium whitespace-nowrap">
        Opened
      </TraceTitle>
      <span className="min-w-0 truncate font-mono text-[0.92em] text-foreground">
        {label}
      </span>
      {typeof note === "string" && note ? (
        <span className="min-w-0 truncate">· {note}</span>
      ) : null}
      <Button
        type="button"
        size="xs"
        variant="outline"
        className="ml-1 shrink-0"
        disabled={!scope}
        onClick={(event) => {
          if (scope)
            openFileInViewer(scope, reference, {
              pin: event.metaKey || event.ctrlKey,
            })
        }}
      >
        Open
      </Button>
    </TraceLine>
  )
}

registerToolRenderer("open_file", {
  Card: OpenFileCard,
  summary: (block) => {
    const details = toolDetails<OpenFileDetails>(block)
    const args = toolArgs(block)
    const path =
      details.path ?? (typeof args.path === "string" ? args.path : "")
    return path
      ? formatFileReference({
          path,
          line:
            details.line ??
            (typeof args.line === "number" ? args.line : undefined),
          endLine:
            details.endLine ??
            (typeof args.end_line === "number" ? args.end_line : undefined),
        })
      : ""
  },
})
