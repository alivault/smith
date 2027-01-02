import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  BotIcon,
  CheckIcon,
  EyeIcon,
  HammerIcon,
  ScanSearchIcon,
  SlidersHorizontalIcon,
  TelescopeIcon,
  type LucideIcon,
} from "lucide-react"
import { toast } from "@/lib/smith/toast"

import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu"
import { agentExtensionsQueryKey } from "@/features/smith/agent/agent-extensions"
import { errorText } from "@/features/smith/agent/shared"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { useMachineFeature } from "@/features/smith/machine-store"
import {
  registerSettingsPage,
  SettingsEditPage,
  SettingsListPage,
  useOpenSettingsPage,
  type SettingsPageProps,
} from "@/features/smith/settings-pages"
import { cn } from "@/lib/utils"
import { useMachineId } from "@/lib/smith/machine-context"
import { settle, settleSync } from "@/lib/settle"

type Profile = {
  name: string
  description: string
  extensions?: Array<string>
  removeTools?: Array<string>
  instructions?: string
  bash?: "sandbox" | "sandbox-net"
}

export function profileLabel(name: string) {
  return name ? name[0]!.toUpperCase() + name.slice(1) : name
}

const PROFILE_ICONS: Record<string, LucideIcon> = {
  full: BotIcon,
  builder: HammerIcon,
  researcher: TelescopeIcon,
  reviewer: ScanSearchIcon,
  "read-only": EyeIcon,
}

function ProfileIcon({
  name,
  className,
}: {
  name: string
  className?: string
}) {
  const Icon = PROFILE_ICONS[name] ?? SlidersHorizontalIcon
  return (
    <Icon className={cn("size-4 shrink-0", className)} aria-hidden="true" />
  )
}

type ProfilesResponse = {
  ok: true
  profiles: Array<Profile>
  current: string
  custom?: Record<string, Omit<Profile, "name">>
}

export function useProfiles(
  viewerContextId: string,
  agentId?: string,
  enabled = true
) {
  const machineId = useMachineId()
  return useQuery({
    queryKey: ["smith", "profiles", viewerContextId, agentId ?? "draft"],
    queryFn: () =>
      fetchJson<ProfilesResponse>(
        buildRequestUrl("/api/profiles", {
          machineId,
          contextId: viewerContextId,
          agentId,
        })
      ),
    enabled: enabled && Boolean(viewerContextId),
  })
}

type ProfileTarget = {
  cwd?: string
  agentId?: string
  viewerContextId: string
}

function useProfileSelection({ cwd, agentId, viewerContextId }: ProfileTarget) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()
  const query = useProfiles(viewerContextId, agentId)
  const mutation = useMutation({
    mutationFn: (profile: string) =>
      fetchJson<{ profile: string }>(
        buildRequestUrl("/api/agent/profile", {
          machineId,
          contextId: viewerContextId,
          agentId,
        }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ profile, ...(cwd ? { cwd } : {}) }),
        }
      ),
    onSuccess: (data) => {
      queryClient.setQueryData(
        ["smith", "profiles", viewerContextId, agentId ?? "draft"],
        (current: ProfilesResponse | undefined) =>
          current ? { ...current, current: data.profile } : current
      )
      if (agentId)
        void queryClient.invalidateQueries({
          queryKey: agentExtensionsQueryKey(viewerContextId, agentId),
        })
    },
    onError: (error) => toast.error(errorText(error)),
  })
  return { data: query.data, mutation }
}

function ProfileMenuItems({
  data,
  onSelect,
}: {
  data: ProfilesResponse
  onSelect: (name: string) => void
}) {
  return data.profiles.map((profile) => (
    <DropdownMenuItem key={profile.name} onClick={() => onSelect(profile.name)}>
      <ProfileIcon
        name={profile.name}
        className="mt-0.5 self-start text-muted-foreground"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-medium">{profileLabel(profile.name)}</span>
        <span className="text-xs text-muted-foreground">
          {profile.description}
        </span>
      </div>
      {profile.name === data.current ? (
        <CheckIcon className="ml-2 size-4 shrink-0" />
      ) : null}
    </DropdownMenuItem>
  ))
}

function ProfileMenuSubView({
  className,
  ...target
}: ProfileTarget & { className?: string }) {
  const { data, mutation } = useProfileSelection(target)
  if (!data) return null
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger
        className={className}
        disabled={mutation.isPending}
      >
        <span className="flex-1">Tool profile</span>
        <span className="text-muted-foreground">
          {profileLabel(data.current)}
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-72">
        <ProfileMenuItems
          data={data}
          onSelect={(name) => mutation.mutate(name)}
        />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

const EXAMPLE = `{
  "docs": {
    "description": "Write documentation only",
    "removeTools": ["bash"],
    "instructions": "Change only markdown files."
  }
}`

function customProfiles(profiles: Array<Profile>) {
  const builtIn = new Set(Object.keys(PROFILE_ICONS))
  return Object.fromEntries(
    profiles
      .filter((profile) => !builtIn.has(profile.name))
      .map(({ name, ...profile }) => [name, profile])
  )
}

function ProfilesPage({ viewerContextId }: SettingsPageProps) {
  const open = useOpenSettingsPage()
  const query = useProfiles(viewerContextId)
  const profiles = query.data?.profiles ?? []
  const custom = query.data?.custom ?? customProfiles(profiles)
  const edit = () => open({ key: "agent-profiles-edit" })
  return (
    <SettingsListPage
      title="Tool profiles"
      subtitle="Which tools an agent can use. Choose one in the composer."
      loading={query.isPending}
      groups={[
        {
          items: [
            {
              id: "edit",
              title: "Edit your profiles",
              description: "Add profiles, or change a built-in one, as JSON.",
              value: Object.keys(custom).length
                ? String(Object.keys(custom).length)
                : undefined,
              submenu: true,
              onSelect: edit,
            },
          ],
        },
        {
          heading: "Profiles",
          items: profiles.map((profile) => ({
            id: `profile:${profile.name}`,
            icon: <ProfileIcon name={profile.name} />,
            title: profileLabel(profile.name),
            description: profile.description,
            value: profile.name in custom ? "Yours" : "Built-in",
            onSelect: edit,
          })),
        },
      ]}
    />
  )
}

function EditProfilesPage({ viewerContextId }: SettingsPageProps) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()
  const query = useProfiles(viewerContextId)
  if (!query.data) return null
  const custom = query.data.custom ?? customProfiles(query.data.profiles)
  return (
    <SettingsEditPage
      multiline
      title="Edit your profiles"
      initial={
        Object.keys(custom).length ? JSON.stringify(custom, null, 2) : ""
      }
      placeholder={EXAMPLE}
      description={
        <>
          Each profile can have <code>description</code>,{" "}
          <code>extensions</code> (exactly these), <code>removeTools</code>,{" "}
          <code>instructions</code>, and <code>"bash": "sandbox"</code> (bash
          with a read-only file system and no network) or{" "}
          <code>"sandbox-net"</code> (the same, with the network). A profile
          with a built-in name replaces it.
        </>
      }
      onSave={async (value) => {
        const parsed = settleSync((): unknown =>
          JSON.parse(value.trim() || "{}")
        )
        if (!parsed.ok)
          return `The JSON is not valid: ${errorText(parsed.error)}`
        const saved = await settle(
          fetchJson(
            buildRequestUrl("/api/settings/profiles", {
              machineId,
              contextId: viewerContextId,
            }),
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ profiles: parsed.value }),
            }
          )
        )
        if (!saved.ok) return errorText(saved.error)
        toast.success("Saved the profiles")
        await queryClient.invalidateQueries({ queryKey: ["smith", "profiles"] })
        return undefined
      }}
    />
  )
}

registerSettingsPage({
  key: "agent-profiles",
  Component: ProfilesPage,
  entry: {
    group: "Agent",
    title: "Tool profiles",
    description: "Which tools an agent can use, and your own profiles.",
    keywords: ["profiles", "tools", "builder", "reviewer", "read-only"],
    order: 40,
    feature: "tool-profiles",
  },
})
registerSettingsPage({
  key: "agent-profiles-edit",
  Component: EditProfilesPage,
})

export function ProfileMenuSub(
  props: React.ComponentProps<typeof ProfileMenuSubView>
) {
  const available = useMachineFeature("tool-profiles")
  return available ? <ProfileMenuSubView {...props} /> : null
}
