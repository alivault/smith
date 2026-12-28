import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { FolderIcon } from "lucide-react"

import { formatFolderName } from "@/features/smith/app-shell-common"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { viewerContextIdForSummaries } from "@/features/smith/machine-store"
import { useMachineId } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

type ProjectFaviconResponse = {
  ok: true
  cwd: string
  favicon: { path: string; version: string } | null
}

// A favicon changes seldom. The server keeps its answer for a minute too.
const FAVICON_STALE_MS = 5 * 60_000

/** The first letter or digit: "C" for ".config". */
function firstLetter(name: string) {
  return (/[\p{L}\p{N}]/u.exec(name)?.[0] ?? name.charAt(0)).toUpperCase()
}

/**
 * The icon of a project in the sidebar: its favicon when the project has
 * one (see `projectFavicon` on the server), or a folder. Where the name of
 * the project does not show, `letter` gives its first letter in place of the
 * folder.
 */
export function ProjectIcon({
  project,
  className,
  letter = false,
}: {
  project: string
  letter?: boolean
  className?: string
}) {
  const machineId = useMachineId()
  const contextId = viewerContextIdForSummaries()
  const [failedSrc, setFailedSrc] = React.useState("")
  const { data, isLoading } = useQuery({
    queryKey: ["smith", "project-favicon", machineId, project] as const,
    queryFn: () =>
      fetchJson<ProjectFaviconResponse>(
        buildRequestUrl("/api/files/favicon", {
          machineId,
          contextId,
          searchParams: { cwd: project },
        })
      ),
    enabled: Boolean(project),
    staleTime: FAVICON_STALE_MS,
    retry: false,
  })
  const favicon = data?.favicon
  const src = favicon
    ? buildRequestUrl("/api/files/raw", {
        machineId,
        contextId,
        searchParams: {
          cwd: project,
          path: favicon.path,
          v: favicon.version,
        },
      })
    : ""

  if (letter && (!src || src === failedSrc))
    return (
      <span
        aria-hidden="true"
        className={cn(
          "flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-sidebar-foreground/10 text-[11px] leading-none font-semibold text-sidebar-foreground",
          // The letter does not flash before a favicon.
          isLoading && "invisible",
          className
        )}
      >
        {firstLetter(formatFolderName(project))}
      </span>
    )
  if (!src || src === failedSrc)
    return (
      <FolderIcon
        className={cn("size-4 shrink-0 text-sidebar-foreground/50", className)}
      />
    )
  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={cn("size-4 shrink-0 rounded-[3px] object-contain", className)}
      onError={() => setFailedSrc(src)}
    />
  )
}
