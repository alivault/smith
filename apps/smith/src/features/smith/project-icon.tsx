import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { FolderIcon } from "lucide-react"

import {
  formatDisplayPath,
  formatFolderName,
} from "@/features/smith/app-shell-common"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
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

function firstLetter(name: string) {
  return (/[\p{L}\p{N}]/u.exec(name)?.[0] ?? name.charAt(0)).toUpperCase()
}

export function ProjectIcon({
  project,
  className,
  letterHue,
  letters = firstLetter(formatFolderName(project)),
}: {
  project: string
  letterHue?: number
  letters?: string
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

  if (letterHue !== undefined && (!src || src === failedSrc))
    return (
      <span
        aria-hidden="true"
        className={cn(
          "flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-[oklch(0.89_0.075_var(--hue))] text-[11px] leading-none font-semibold text-[oklch(0.4_0.12_var(--hue))] dark:bg-[oklch(0.4_0.09_var(--hue))] dark:text-[oklch(0.93_0.06_var(--hue))]",
          isLoading && "invisible",
          className
        )}
        style={{ "--hue": letterHue } as React.CSSProperties}
      >
        {letters}
      </span>
    )
  if (!src || src === failedSrc)
    return (
      <FolderIcon
        className={cn("size-4 shrink-0 text-muted-foreground", className)}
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
