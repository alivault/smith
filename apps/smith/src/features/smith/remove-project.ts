import { formatFolderName } from "@/features/smith/app-shell-common"
import { toast } from "@/lib/smith/toast"

export function removeProjectWithUndo(
  project: string,
  {
    onAddProject,
    onRemoveProject,
  }: {
    onAddProject?: (project: string) => void
    onRemoveProject?: (project: string) => void
  }
) {
  onRemoveProject?.(project)
  toast.success(`Removed ${formatFolderName(project)} from the sidebar`, {
    description: "Its files and agents are not deleted.",
    action: { label: "Undo", onClick: () => onAddProject?.(project) },
  })
}
