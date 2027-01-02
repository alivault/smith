import * as React from "react"
import { FolderIcon, MessageCircleIcon } from "lucide-react"
import { useQuery } from "@tanstack/react-query"

import {
  formatDisplayPath,
  formatFolderName,
} from "@/features/smith/app-shell-common"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  avatarSeed,
  projectAvatar,
  type AvatarOwner,
} from "@/features/smith/project-avatar"
import { initials, projectHue } from "@/features/smith/sidebar-strip-model"
import { viewerContextIdForSummaries } from "@/features/smith/machine-store"
import {
  followsColorScheme,
  svgForColorScheme,
} from "@/features/smith/svg-color-scheme"
import { useThemeColorScheme } from "@/features/smith/use-smith-theme"
import { useMachineId } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"
import { isNoProject } from "@/lib/smith/no-project"

type FaviconFile = { path: string; version: string }

type ProjectFaviconResponse = {
  ok: true
  cwd: string
  favicon: (FaviconFile & { dark?: FaviconFile }) | null
}

const FAVICON_STALE_MS = 5 * 60_000

const EYE_GLOW = [
  { width: 10, opacity: 0.035 },
  { width: 8.4, opacity: 0.048 },
  { width: 6.8, opacity: 0.061 },
  { width: 5.2, opacity: 0.074 },
  { width: 3.8, opacity: 0.087 },
  { width: 2.4, opacity: 0.1 },
  { width: 1.2, opacity: 0.113 },
]

const SCAN_LINES = [24, 27, 30, 33, 36, 39]
  .map((y) => `M12 ${y}h40v.9h-40z`)
  .join("")

function ProjectAvatar({
  seed,
  className,
}: {
  seed: string
  className?: string
}) {
  const gradientId = React.useId()
  const { field, quilt, screen, eyes } = React.useMemo(
    () => projectAvatar(seed),
    [seed]
  )
  const [glow, middle, edge] = screen.colors
  return (
    <span
      aria-hidden="true"
      data-project-avatar=""
      className={cn(
        "@container relative block size-4 shrink-0 overflow-hidden rounded-[22%] after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-foreground/10 after:ring-inset",
        className
      )}
    >
      <svg viewBox="0 0 64 64" className="block size-full">
        <radialGradient id={gradientId} cx="0.5" cy="0.45" r="0.62">
          <stop offset="0" stopColor={glow} />
          <stop offset="0.6" stopColor={middle} />
          <stop offset="1" stopColor={edge} />
        </radialGradient>
        <rect width="64" height="64" fill={field} />
        {quilt.map(({ d, fill }) => (
          <path key={d} d={d} fill={fill} />
        ))}
        <path d={screen.d} fill={`url(#${gradientId})`} />
        <g fill="none" stroke={eyes.fill} strokeLinejoin="round">
          {EYE_GLOW.map(({ width, opacity }) => (
            <path
              key={width}
              d={eyes.d}
              strokeWidth={width}
              strokeOpacity={opacity}
            />
          ))}
        </g>
        <path d={eyes.d} fill={eyes.fill} />
        <path
          d={SCAN_LINES}
          fill={edge}
          opacity="0.1"
          className="hidden @min-[2rem]:block"
        />
      </svg>
    </span>
  )
}

function ProjectInitials({
  machineId,
  project,
  className,
}: {
  machineId: string
  project: string
  className?: string
}) {
  return (
    <span
      aria-hidden="true"
      data-project-initials=""
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-[oklch(0.89_0.075_var(--hue))] text-[10px] leading-none font-semibold text-[oklch(0.4_0.12_var(--hue))] dark:bg-[oklch(0.4_0.09_var(--hue))] dark:text-[oklch(0.93_0.06_var(--hue))]",
        className
      )}
      style={{ "--hue": projectHue(machineId, project) } as React.CSSProperties}
    >
      {initials(formatFolderName(project))}
    </span>
  )
}

function NoProjectIcon({
  isPlain,
  className,
}: {
  isPlain: boolean
  className?: string
}) {
  if (isPlain)
    return (
      <MessageCircleIcon
        aria-hidden="true"
        data-no-project=""
        className={cn("size-4 shrink-0 text-muted-foreground", className)}
      />
    )
  return (
    <span
      aria-hidden="true"
      data-no-project=""
      className={cn(
        "@container block size-4 shrink-0 text-muted-foreground",
        className
      )}
    >
      <span className="flex size-full items-center justify-center rounded-[inherit] @min-[1.25rem]:bg-foreground/10">
        <MessageCircleIcon className="size-full @min-[1.25rem]:size-[60%]" />
      </span>
    </span>
  )
}

type ProjectIconProps = {
  project: string
  agent?: AvatarOwner
  fallback?: "avatar" | "initials" | "folder"
  className?: string
}

export function ProjectIcon(props: ProjectIconProps) {
  const { project, agent, fallback = "avatar", className } = props
  const machineId = useMachineId()
  if (!isNoProject(project)) return <ProjectFolderIcon {...props} />
  const seed =
    agent && fallback === "avatar" && avatarSeed(machineId, project, agent)
  return seed ? (
    <ProjectAvatar seed={seed} className={className} />
  ) : (
    <NoProjectIcon isPlain={fallback === "folder"} className={className} />
  )
}

function ProjectFolderIcon({
  project,
  agent,
  fallback = "avatar",
  className,
}: ProjectIconProps) {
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

  if (!src || src === failedSrc) {
    if (fallback === "folder")
      return (
        <FolderIcon
          data-project-folder=""
          className={cn(
            "size-4 shrink-0 text-muted-foreground",
            className,
            isLoading && "invisible"
          )}
        />
      )
    if (fallback === "initials")
      return (
        <ProjectInitials
          machineId={machineId}
          project={project}
          className={cn(className, isLoading && "invisible")}
        />
      )
    const seed = avatarSeed(machineId, project, agent)
    return (
      <ProjectAvatar
        seed={seed ?? ""}
        className={cn(className, (isLoading || !seed) && "invisible")}
      />
    )
  }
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
