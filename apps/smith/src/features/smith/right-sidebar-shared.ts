export {
  formatDisplayPath,
  formatFolderName,
} from "@/features/smith/app-shell-common"

export function normalizeCwd(cwd: string | undefined) {
  return cwd?.trim() || ""
}

export function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}
