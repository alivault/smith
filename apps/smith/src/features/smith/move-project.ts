/** The result of a project move (see the server's `moveProjectPaths`). */
export type ProjectMoveResult = {
  from: string
  to: string
  documents: number
  tasks: number
  files: Array<string>
  worktrees: Array<{ path: string; ok: boolean; error?: string }>
}

/** The last part of a path: `/a/b/smith/` gives `smith`. */
export function projectName(path: string) {
  const parts = path.replace(/\/+$/, "").split("/")
  return parts.at(-1) || path
}

/** One line for the toast after a move. */
export function moveResultText(result: ProjectMoveResult) {
  const failed = result.worktrees.filter((worktree) => !worktree.ok)
  const repaired = result.worktrees.length - failed.length
  const parts = [`Moved ${projectName(result.from)} to ${result.to}.`]
  if (repaired)
    parts.push(`Repaired ${repaired} worktree${repaired === 1 ? "" : "s"}.`)
  if (failed.length)
    parts.push(
      `Could not repair ${failed.length} worktree${failed.length === 1 ? "" : "s"}: ${failed[0]!.error ?? "unknown error"}`
    )
  return parts.join(" ")
}
