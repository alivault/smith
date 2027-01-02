import * as React from "react"
import { useQuery } from "@tanstack/react-query"

import {
  formatDisplayPath,
  formatFolderName,
} from "@/features/smith/app-shell-common"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { projectAvatar } from "@/features/smith/project-avatar"
import { viewerContextIdForSummaries } from "@/features/smith/machine-store"
import {
  followsColorScheme,
  svgForColorScheme,
} from "@/features/smith/svg-color-scheme"
import { useThemeColorScheme } from "@/features/smith/use-smith-theme"
import { useMachineId } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

type FaviconFile = { path: string; version: string }

type ProjectFaviconResponse = {
  ok: true
  cwd: string
  favicon: (FaviconFile & { dark?: FaviconFile }) | null
}

const FAVICON_STALE_MS = 5 * 60_000

function ProjectAvatar({
  project,
  className,
}: {
  project: string
  className?: string
}) {
  const { field, layers } = projectAvatar(project.replace(/[\\/]+$/, ""))
  return (
    <span
      aria-hidden="true"
      data-project-avatar=""
      className={cn(
        "relative block size-4 shrink-0 overflow-hidden rounded-[22%] after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-foreground/10 after:ring-inset",
        className
      )}
    >
      <svg viewBox="0 0 64 64" className="block size-full">
        <rect width="64" height="64" fill={field} />
        {layers.map(({ d, fill }) => (
          <path key={d} d={d} fill={fill} />
        ))}
      </svg>
    </span>
  )
}

export function ProjectIcon({
  project,
  className,
}: {
  project: string
  className?: string
}) {
  const machineId = useMachineId()
  const contextId = viewerContextIdForSummaries()
  const [failedSrc, setFailedSrc] = React.useState("")
  const { data, isLoading: findsFile } = useQuery({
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
  const isDark = useThemeColorScheme() === "dark"
  const favicon = (isDark && data?.favicon?.dark) || data?.favicon
  const fileSrc = favicon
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
  const { data: svg, isLoading: readsFile } = useQuery({
    queryKey: ["smith", "project-favicon-svg", fileSrc] as const,
    queryFn: async () => {
      const response = await fetch(fileSrc)
      const text = response.ok ? await response.text() : ""
      return followsColorScheme(text) ? text : ""
    },
    enabled: /\.svg$/i.test(favicon?.path ?? ""),
    staleTime: Infinity,
    retry: false,
  })
  const isLoading = findsFile || readsFile
  const src = readsFile
    ? ""
    : svg
      ? `data:image/svg+xml,${encodeURIComponent(
          svgForColorScheme(svg, isDark ? "dark" : "light")
        )}`
      : fileSrc

  if (!src || src === failedSrc)
    return (
      <ProjectAvatar
        project={project}
        className={cn(className, isLoading && "invisible")}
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

export function ProjectLabel({ project }: { project: string }) {
  return (
    <>
      <ProjectIcon project={project} />
      <span className="max-w-[60%] shrink-0 truncate">
        {formatFolderName(project)}
      </span>
      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
        {formatDisplayPath(project.replace(/[\\/][^\\/]+[\\/]?$/, ""))}
      </span>
    </>
  )
}
