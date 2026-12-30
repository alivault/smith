import * as React from "react"

import type { ComposerFileLineComment } from "@/features/smith/app-shell-composer-state"

export type NewFileLineComment = Omit<ComposerFileLineComment, "id" | "kind">

export type FileLineCommentsValue = {
  comments: Array<ComposerFileLineComment>
  add: (comment: NewFileLineComment) => void
  remove: (id: string) => void
}

const FileLineCommentsContext =
  React.createContext<FileLineCommentsValue | null>(null)

export const FileLineCommentsProvider = FileLineCommentsContext.Provider

export function useFileLineComments() {
  return React.useContext(FileLineCommentsContext)
}
