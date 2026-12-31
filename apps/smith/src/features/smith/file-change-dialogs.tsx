import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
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
import { Spinner } from "@/components/ui/spinner"
import { emitSmithEvent } from "@/features/smith/agent/events"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  isMovedFile,
  nameWithoutExtensionLength,
  type FileMove,
} from "@/features/smith/file-tree-menu-model"
import { getDirtyProjectFilePaths } from "@/features/smith/project-file-edits"
import { smithQueryKeys } from "@/features/smith/query-keys"
import { invalidateGitQueries } from "@/features/smith/right-sidebar-git-data"
import { getErrorMessage } from "@/features/smith/right-sidebar-shared"
import { fileTabPath } from "@/lib/smith/file-paths"
import { useMachineId } from "@/lib/smith/machine-context"
import { toast } from "@/lib/smith/toast"

export type FileChangeRequest =
  | {
      kind: "create-file" | "create-folder"
      folder: string
      onCreated?: () => void
    }
  | { kind: "rename"; path: string; isFolder: boolean }
  | { kind: "delete"; path: string; isFolder: boolean }

type FileChangeResponse = { ok: true; path: string; trashFailed?: true }

type FileChangeScope = {
  viewerContextId: string
  cwd: string
  onOpenFile: (path: string) => void
}

function nameOf(path: string) {
  return path.split("/").filter(Boolean).at(-1) ?? path
}

function folderLabel(folder: string, cwd: string) {
  return folder === cwd ? nameOf(cwd) : fileTabPath(folder, cwd)
}

function useFileChange({ viewerContextId, cwd }: FileChangeScope) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()

  const post = async (body: Record<string, unknown>) => {
    const response = await fetchJson<FileChangeResponse>(
      buildRequestUrl("/api/files/change", {
        machineId,
        contextId: viewerContextId,
      }),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd, ...body }),
      }
    )
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: smithQueryKeys.projectFileTree(viewerContextId, cwd),
      }),
      queryClient.invalidateQueries({
        queryKey: smithQueryKeys.projectFileLists(viewerContextId),
      }),
      invalidateGitQueries({ queryClient, viewerContextId, cwd }),
    ])
    return response
  }

  const unsavedFiles = (from: string) =>
    getDirtyProjectFilePaths(machineId, cwd).filter((path) =>
      isMovedFile(path, { from }, cwd)
    )

  const tellTabs = (move: FileMove) =>
    emitSmithEvent("smith:project-file-moved", { machineId, cwd, ...move })

  return { post, unsavedFiles, tellTabs }
}

export function useFileChangeDialogs(scope: FileChangeScope) {
  const [{ request, count }, setAsked] = React.useState<{
    request: FileChangeRequest | null
    count: number
  }>({ request: null, count: 0 })
  const [open, setOpen] = React.useState(false)
  const askFileChange = React.useCallback((next: FileChangeRequest) => {
    setAsked((asked) => ({ request: next, count: asked.count + 1 }))
    setOpen(true)
  }, [])
  const dialogs = !request ? null : request.kind === "delete" ? (
    <DeleteFileDialog
      key={count}
      scope={scope}
      path={request.path}
      isFolder={request.isFolder}
      open={open}
      onOpenChange={setOpen}
    />
  ) : (
    <FileNameDialog
      key={count}
      scope={scope}
      request={request}
      open={open}
      onOpenChange={setOpen}
    />
  )
  return { askFileChange, dialogs }
}

const NAME_DIALOG_TEXT = {
  "create-file": { title: "New File", submit: "Create" },
  "create-folder": { title: "New Folder", submit: "Create" },
  rename: { title: "Rename", submit: "Rename" },
} as const

function FileNameDialog({
  scope,
  request,
  open,
  onOpenChange,
}: {
  scope: FileChangeScope
  request: Exclude<FileChangeRequest, { kind: "delete" }>
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { title, submit } = NAME_DIALOG_TEXT[request.kind]
  const place =
    request.kind === "rename"
      ? nameOf(request.path)
      : `In ${folderLabel(request.folder, scope.cwd)}`
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="break-all">{place}</DialogDescription>
        </DialogHeader>
        <FileNameForm
          scope={scope}
          request={request}
          submitLabel={submit}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function FileNameForm({
  scope,
  request,
  submitLabel,
  onClose,
}: {
  scope: FileChangeScope
  request: Exclude<FileChangeRequest, { kind: "delete" }>
  submitLabel: string
  onClose: () => void
}) {
  const { post, unsavedFiles, tellTabs } = useFileChange(scope)
  const oldName = request.kind === "rename" ? nameOf(request.path) : ""
  const [name, setName] = React.useState(oldName)
  const [error, setError] = React.useState("")
  const [pending, setPending] = React.useState(false)
  const errorId = React.useId()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const nextName = name.trim()

  const selectName = React.useEffectEvent(() => {
    const input = inputRef.current
    if (!input) return
    input.focus()
    const isFolder = request.kind === "rename" && request.isFolder
    input.setSelectionRange(
      0,
      isFolder ? oldName.length : nameWithoutExtensionLength(oldName)
    )
  })
  React.useEffect(() => {
    const frame = window.requestAnimationFrame(() => selectName())
    return () => window.cancelAnimationFrame(frame)
  }, [])

  const change = async () => {
    if (request.kind === "rename") {
      if (unsavedFiles(request.path).length > 0)
        throw new Error("Save or discard your unsaved changes first")
      const from = request.path
      const { path } = await post({
        action: "rename",
        path: from,
        name: nextName,
      })
      tellTabs({ from, to: path })
      return
    }
    const { path } = await post({
      action: request.kind,
      path: request.folder,
      name: nextName,
    })
    request.onCreated?.()
    if (request.kind === "create-file")
      scope.onOpenFile(fileTabPath(path, scope.cwd))
  }

  const submit = async () => {
    if (!nextName || pending) return
    if (nextName === oldName) {
      onClose()
      return
    }
    setPending(true)
    try {
      await change()
      onClose()
    } catch (failure) {
      setError(getErrorMessage(failure, "Could not change the file"))
      inputRef.current?.focus()
    }
    setPending(false)
  }

  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <div className="flex flex-col gap-2">
        <Input
          ref={inputRef}
          value={name}
          aria-label="Name"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          placeholder="Name"
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) => {
            setName(event.target.value)
            setError("")
          }}
        />
        {error ? (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!nextName || pending}>
          {pending ? <Spinner /> : null}
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  )
}

function DeleteFileDialog({
  scope,
  path,
  isFolder,
  open,
  onOpenChange,
}: {
  scope: FileChangeScope
  path: string
  isFolder: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { post, unsavedFiles, tellTabs } = useFileChange(scope)
  const [permanent, setPermanent] = React.useState(false)
  const [pending, setPending] = React.useState(false)
  const what = isFolder ? "The folder and everything in it" : "The file"
  const hasUnsaved = open && unsavedFiles(path).length > 0

  const changeOpen = (next: boolean) => {
    if (!pending) onOpenChange(next)
  }

  const remove = async () => {
    setPending(true)
    try {
      const { trashFailed } = await post({ action: "delete", path, permanent })
      if (trashFailed) setPermanent(true)
      else {
        tellTabs({ from: path })
        onOpenChange(false)
        toast.success(permanent ? "Deleted" : "Moved to the Trash", {
          description: nameOf(path),
        })
      }
    } catch (failure) {
      onOpenChange(false)
      toast.error(getErrorMessage(failure, "Could not delete the file"))
    }
    setPending(false)
  }

  return (
    <AlertDialog open={open} onOpenChange={changeOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="break-all">
            {permanent
              ? `Delete ${nameOf(path)} forever?`
              : `Delete ${nameOf(path)}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {permanent
              ? `This machine could not move it to the Trash. ${what} cannot be restored.`
              : `${what} will go to the Trash of this machine.`}
            {hasUnsaved ? " Your unsaved changes will be lost." : ""}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={() => void remove()}
          >
            {pending ? <Spinner /> : null}
            {permanent ? "Delete Forever" : "Delete"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
