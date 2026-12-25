import type { Context, WorkspaceId } from "@earendil-works/pi-roam/v1"
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness"
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments"
import {
  componentOf,
  plugin,
  useHeld,
  useAction,
  useThings,
} from "@earendil-works/pi-roam/v1/web"
import { useEffect, useLayoutEffect, useState, type RefObject } from "react"
import { FieldRows } from "../composer/field.tsx"
import { smith } from "../plugin.ts"
import { Options } from "./contract.ts"
import { Button } from "../ui/button.tsx"
import {
  CheckIcon,
  ChevronDownIcon,
  EyeIcon,
  GitBranchIcon,
  HammerIcon,
  ScanSearchIcon,
  SlidersHorizontalIcon,
  TelescopeIcon,
  WrenchIcon,
  type LucideIcon,
} from "../ui/icons.ts"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../ui/tooltip.tsx"
import { cn } from "../ui/utils.ts"

const builtins: {
  name: string
  label: string
  detail: string
  icon: LucideIcon
}[] = [
  {
    name: "full",
    label: "Full access",
    detail: "Full access",
    icon: WrenchIcon,
  },
  {
    name: "builder",
    label: "Builder",
    detail: "Builder · files and shell",
    icon: HammerIcon,
  },
  { name: "read-only", label: "Read-only", detail: "Read-only", icon: EyeIcon },
  {
    name: "reviewer",
    label: "Reviewer",
    detail: "Reviewer · offline",
    icon: ScanSearchIcon,
  },
  {
    name: "researcher",
    label: "Researcher",
    detail: "Researcher · offline",
    icon: TelescopeIcon,
  },
  {
    name: "researcher-web",
    label: "Researcher · web",
    detail: "Researcher · approved HTTPS sites",
    icon: TelescopeIcon,
  },
]

type Start = (
  model: ModelChoice,
  privateSession: boolean,
  ctx: Context
) => Promise<{ workspace: WorkspaceId }>
type Props = {
  where: WorkspaceId
  location: Location | null | undefined
  start: RefObject<Start | undefined>
}
const token = plugin(smith.name).component<Props>("start-options")
export const startOptions = componentOf(token, Controls)
function Controls({ where, location, start }: Props) {
  const hold = useHeld(Options, { workspace: where }, [] as const)
  const machines = useThings(where, { kind: ThisDevice })
  const api = hold.kind === "ready" ? hold.held.plain : undefined
  const local =
    location &&
    machines.kind === "ready" &&
    machines.rows.some((row) => row.thing === location.machine)
  const [worktree, setWorktree] = useState(false)
  const [profile, setProfile] = useState("full")
  const [web, setWeb] = useState(false)
  const [presets, setPresets] = useState<{ name: string; base: string }[]>([])
  const held = hold.kind === "ready" ? hold.held : undefined
  const { overlap } = useAction(held)
  useEffect(() => {
    if (!held || !local) return
    let live = true
    void overlap((ctx) => held.plain.presets({}, ctx)).then((result) => {
      if (live) {
        setWeb(result.kind === "done" && result.value.web)
        setPresets(result.kind === "done" ? result.value.presets : [])
      }
    })
    return () => {
      live = false
    }
  }, [held, local, overlap])
  const custom = worktree || profile !== "full"
  useLayoutEffect(() => {
    start.current = custom
      ? async (model, privateSession, ctx) => {
          if (!api || !local || !location)
            throw new Error("Select a local folder to use this agent setup.")
          return api.create(
            { profile, worktree, private: privateSession, location, model },
            ctx
          )
        }
      : undefined
    return () => {
      start.current = undefined
    }
  }, [api, custom, location, local, profile, start, worktree])
  if (!custom && (!api || !local)) return <FieldRows />
  const profiles = [
    ...builtins.filter(
      (p) => p.name !== "researcher-web" || web || profile === p.name
    ),
    ...presets.map((p) => ({
      name: "preset:" + p.name,
      label: p.name,
      detail: `${p.name} · ${p.base}`,
      icon: SlidersHorizontalIcon,
    })),
  ]
  const selected = profiles.find((p) => p.name === profile)
  const Icon = selected?.icon ?? SlidersHorizontalIcon
  return (
    <div
      data-smith-ui=""
      data-smith-start-options=""
      className="ms-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-0.5 overflow-visible font-sans text-sm text-muted-foreground"
    >
      <FieldRows />
      {/* A real select handles focus, native mobile pickers and keyboard
          navigation. Its short face does not squeeze the model picker to
          the width of the longest custom preset. */}
      <label
        className={cn(
          "relative box-border inline-flex h-8 max-w-full min-w-0 items-center gap-1 rounded-lg px-2 font-medium hover:bg-muted hover:text-foreground has-focus-visible:outline-2 has-focus-visible:outline-ring",
          profile !== "full" && "text-foreground"
        )}
        title={selected?.detail}
      >
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        <span aria-hidden="true" className="max-w-40 truncate">
          {selected?.label ?? profile}
        </span>
        <ChevronDownIcon className="size-3.5 shrink-0" aria-hidden="true" />
        <select
          aria-label="Tool profile"
          className="absolute inset-0 box-border size-full cursor-pointer text-base opacity-0"
          value={profile}
          onChange={(e) => setProfile(e.target.value)}
        >
          {!selected && (
            <option disabled value={profile}>
              {profile} · unavailable
            </option>
          )}
          {profiles.map((p) => (
            <option key={p.name} value={p.name}>
              {p.detail}
            </option>
          ))}
        </select>
      </label>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                aria-pressed={worktree}
                aria-label={worktree ? "Worktree ✓" : "Worktree"}
                className={cn(
                  "box-border cursor-pointer gap-1 px-2",
                  worktree && "bg-muted text-foreground"
                )}
                onClick={() => setWorktree(!worktree)}
              />
            }
          >
            <GitBranchIcon className="size-4" aria-hidden="true" />
            Worktree
            {worktree && (
              <CheckIcon className="size-3.5 text-primary" aria-hidden="true" />
            )}
          </TooltipTrigger>
          <TooltipContent>
            {worktree
              ? "The agent will use a new Git worktree at committed HEAD."
              : "Use a new Git worktree at committed HEAD."}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
      {custom && (!api || !local) && (
        <span
          role="status"
          className="basis-full px-2 text-end text-xs text-destructive"
        >
          Choose a local folder
        </span>
      )}
    </div>
  )
}
