import { ChevronDownIcon } from "lucide-react"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { createStoredChoice } from "@/features/smith/stored-choice"
import type { GitBranchBase } from "@/lib/smith/api"
import { CHANGES_SCOPE_STORAGE_KEY } from "@/lib/smith/storage"

/**
 * What the Changes tab lists: what is not committed, or all that the branch
 * changes since it left its base (also what is not committed).
 */
const changesScope = createStoredChoice(CHANGES_SCOPE_STORAGE_KEY, [
  "uncommitted",
  "branch",
])
export const useChangesScope = changesScope.useChoice
export const chooseChangesScope = changesScope.choose

const LABELS = { uncommitted: "Uncommitted", branch: "Branch" }

export const changesHeadingClassName =
  "text-xs font-bold tracking-[0.04em] text-muted-foreground uppercase"

/** The heading of the list of changes, with the menu that chooses it. */
export function ChangesScopeMenu({
  base,
}: {
  /** The base of the branch, when it is known. */
  base: GitBranchBase | null | undefined
}) {
  const scope = useChangesScope()
  return (
    <div className="flex min-w-0 flex-1 basis-32 items-center gap-1.5">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label={`Show changes: ${LABELS[scope]}`}
              className={`${changesHeadingClassName} -ml-1 flex h-7 shrink-0 items-center gap-1 rounded-md px-1 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-expanded:text-foreground`}
            />
          }
        >
          {LABELS[scope]}
          <ChevronDownIcon className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuRadioGroup
            value={scope}
            onValueChange={changesScope.choose}
          >
            <DropdownMenuRadioItem value="uncommitted" closeOnClick>
              <ScopeChoice
                label={LABELS.uncommitted}
                description="Not committed yet"
              />
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="branch" closeOnClick>
              <ScopeChoice
                label={LABELS.branch}
                description="Everything on the branch"
              />
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {scope === "branch" && base ? (
        <span
          className="min-w-0 truncate text-xs text-muted-foreground"
          title={`Since ${base.name} (${base.commit.slice(0, 7)})`}
        >
          since {base.name}
        </span>
      ) : null}
    </div>
  )
}

function ScopeChoice({
  label,
  description,
}: {
  label: string
  description: string
}) {
  return (
    <span className="flex min-w-0 flex-col">
      <span>{label}</span>
      <span className="text-xs text-muted-foreground">{description}</span>
    </span>
  )
}
