/**
 * Move a project of a machine: after the user moved the folder, the machine
 * rewrites its stored paths and repairs the worktrees, like
 * `smith move-project <old> <new>`. Its server restarts for that, so the
 * dialog waits for the result after the restart.
 *
 * Window level: `MoveProjectController` opens it on `smith:move-project`,
 * which names the machine of the project.
 */
import * as React from "react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { useSmithEvent } from "@/features/smith/agent/events"
import { errorText } from "@/features/smith/agent/shared"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  useMachines,
  viewerContextIdForSummaries,
} from "@/features/smith/machine-store"
import {
  moveResultText,
  projectName,
  type ProjectMoveResult,
} from "@/features/smith/move-project"
import type { CompletionItem } from "@/lib/smith/api"
import { toast } from "@/lib/smith/toast"
import { cn } from "@/lib/utils"

/** Mounted once in the window: the dialog that moves a project. */
export function MoveProjectController() {
  const [target, setTarget] = React.useState<{
    machineId: string
    project: string
    key: number
  }>()
  useSmithEvent("smith:move-project", ({ machineId, project }) =>
    setTarget({ machineId, project, key: Date.now() })
  )
  if (!target) return null
  return (
    <MoveProjectDialog
      key={target.key}
      machineId={target.machineId}
      project={target.project}
      onClose={() => setTarget(undefined)}
    />
  )
}

const POLL_MS = 1000
const WAIT_MS = 120_000

function MoveProjectDialog({
  machineId,
  project,
  onClose,
}: {
  machineId: string
  project: string
  onClose: () => void
}) {
  const { machines } = useMachines()
  const machineLabel =
    machines.find((machine) => machine.id === machineId)?.label ?? "the machine"
  const [path, setPath] = React.useState(project)
  const [items, setItems] = React.useState<Array<CompletionItem>>([])
  const [error, setError] = React.useState<string>()
  const [moving, setMoving] = React.useState(false)
  const url = (route: string) =>
    buildRequestUrl(route, {
      machineId,
      contextId: viewerContextIdForSummaries(),
    })

  // Folder completions for the typed path, from the machine.
  React.useEffect(() => {
    const prefix = path.trim()
    if (!prefix || moving) {
      setItems([])
      return
    }
    let current = true
    const timer = window.setTimeout(() => {
      void fetchJson<{ items?: Array<CompletionItem> }>(
        url("/api/path-completions"),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ prefix }),
        }
      )
        .then((result) => {
          if (!current) return
          setItems(
            (result.items ?? [])
              .filter((item) => item.isDirectory && item.value !== prefix)
              .slice(0, 6)
          )
        })
        .catch(() => {
          if (current) setItems([])
        })
    }, 150)
    return () => {
      current = false
      window.clearTimeout(timer)
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [path, moving, machineId])

  const unchanged = path.trim().replace(/\/+$/, "") === project
  const submit = async () => {
    const to = path.trim().replace(/(.)\/+$/, "$1")
    if (!to || unchanged || moving) return
    setError(undefined)
    setMoving(true)
    try {
      const started = await fetchJson<{ id: string; to: string }>(
        url("/api/projects/move"),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ from: project, to }),
        }
      )
      // The server restarts now; read the result when it is back.
      const deadline = Date.now() + WAIT_MS
      for (;;) {
        await new Promise((done) => window.setTimeout(done, POLL_MS))
        const result = await fetchJson<{
          done: boolean
          result?: ProjectMoveResult
        }>(url(`/api/projects/move/${encodeURIComponent(started.id)}`)).catch(
          () => undefined
        )
        if (result?.done && result.result) {
          toast.success(moveResultText(result.result))
          onClose()
          return
        }
        if (Date.now() > deadline)
          throw new Error(
            `${machineLabel} did not finish the move in time. Look at its server log.`
          )
      }
    } catch (failure) {
      setError(errorText(failure))
      setMoving(false)
    }
  }

  return (
    <Dialog
      open
      focusPromptOnClose={false}
      onOpenChange={(open) => {
        if (!open && !moving) onClose()
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={!moving}>
        <DialogHeader>
          <DialogTitle>Move {projectName(project)}</DialogTitle>
          <DialogDescription>
            Move the folder first, for example in Finder or a terminal. Then
            enter its new path. Smith on {machineLabel} restarts to change the
            paths of its agents and to repair their worktrees. Agents continue
            after the restart.
          </DialogDescription>
        </DialogHeader>
        <form
          id="move-project-form"
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <div className="grid gap-1.5">
            <span className="text-xs text-muted-foreground">Old path</span>
            <code className="truncate rounded bg-muted px-2 py-1 text-xs">
              {project}
            </code>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="move-project-path">New path</Label>
            <Input
              id="move-project-path"
              autoFocus
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              disabled={moving}
              value={path}
              onChange={(event) => setPath(event.target.value)}
              onKeyDown={(event) => {
                // Tab completes the first folder.
                if (event.key === "Tab" && !event.shiftKey && items[0]) {
                  event.preventDefault()
                  setPath(items[0].value)
                }
              }}
            />
            {items.length > 0 ? (
              <ul
                aria-label="Folders"
                className="grid max-h-40 overflow-auto rounded-md border text-sm"
              >
                {items.map((item, index) => (
                  <li key={item.value}>
                    <button
                      type="button"
                      className={cn(
                        "flex w-full items-center justify-between gap-2 px-2 py-1 text-left hover:bg-muted",
                        index === 0 && "bg-muted/50"
                      )}
                      onClick={() => setPath(item.value)}
                    >
                      <span className="truncate font-mono text-xs">
                        {item.label}
                      </span>
                      {index === 0 ? (
                        <span className="shrink-0 text-xs text-muted-foreground">
                          Tab
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          {moving ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner size="xs" /> Smith on {machineLabel} restarts to change
              the paths…
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={moving} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="move-project-form"
            disabled={moving || unchanged || !path.trim()}
          >
            {moving ? <Spinner size="xs" /> : null}
            Move Project
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
