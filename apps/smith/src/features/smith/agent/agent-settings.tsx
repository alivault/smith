/**
 * The agent settings of a machine, as pages of the settings dialog:
 * notifications, context and subagents, and tools.
 */
import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/smith/toast"

import {
  apnsStatus,
  browserLabel,
  currentPushEndpoint,
  disablePush,
  enablePush,
  listPushDevices,
  presenceStatus,
  pushEnabled,
  pushSupported,
  removeApnsDevice,
  removePushDevice,
  sendTestPush,
  type PresenceStatus,
  type PushTestResult,
} from "@/features/smith/agent/push"
import { errorText } from "@/features/smith/agent/shared"
import {
  useAgentSettings,
  type AgentSettings,
} from "@/features/smith/agent/use-agent-settings"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { shortModelLabel, thinkingLabel } from "@/features/smith/model-label"
import { modelCatalog, providerLabel } from "@/features/smith/model-picker"
import {
  registerSettingsPage,
  SettingsEditPage,
  SettingsListPage,
  useCloseSettingsPage,
  useOpenSettingsPage,
  type SettingsPageProps,
} from "@/features/smith/settings-pages"
import { LOCAL_MACHINE_ID } from "@/lib/smith/machine"
import { useMachineId } from "@/lib/smith/machine-context"
import type { ModelOption } from "@/lib/smith"

/** "200k" or "1.5M" as tokens; empty is 0. Undefined when it is not a count. */
function parseTokenCount(value: string) {
  const match = /^(\d+(?:\.\d+)?)\s*([km]?)$/i.exec(value.trim())
  if (!value.trim()) return 0
  if (!match) return undefined
  const unit = match[2]?.toLowerCase()
  const factor = unit === "m" ? 1_000_000 : unit === "k" ? 1_000 : 1
  return Math.round(Number(match[1]) * factor)
}

function formatTokenCount(value: number) {
  if (value <= 0) return ""
  if (value % 1_000_000 === 0) return `${value / 1_000_000}M`
  if (value % 1_000 === 0) return `${value / 1_000}k`
  return String(value)
}

/** A setting that the edit page changes. */
type TextField = {
  title: string
  description: string
  placeholder?: string
  numeric?: boolean
  format: (settings: AgentSettings) => string
  /** The change to save, or an error text. */
  parse: (value: string) => Partial<AgentSettings> | string
}

function wholeNumber(
  value: string,
  key: "maxSubagents" | "maxSubagentDepth" | "scratchSpillKb",
  min: number
) {
  const number = Number(value.trim())
  if (!value.trim() || !Number.isInteger(number) || number < min)
    return `Type a whole number of ${min} or more.`
  return { [key]: number }
}

const TEXT_FIELDS: Record<string, TextField> = {
  ntfyUrl: {
    title: "ntfy topic URL",
    description:
      "Also send notifications to an ntfy topic. Leave empty to send none.",
    placeholder: "https://ntfy.sh/my-topic",
    format: (settings) => settings.ntfyUrl,
    parse: (value) => ({ ntfyUrl: value.trim() }),
  },
  publicUrl: {
    title: "Smith address for links",
    description:
      "A notification opens this address, for example your Tailscale URL.",
    placeholder: "https://…",
    format: (settings) => settings.publicUrl,
    parse: (value) => ({ publicUrl: value.trim() }),
  },
  compactAtTokens: {
    title: "Compact at",
    description:
      "Summarize old messages when the context of an agent gets to this many tokens, for example 200k. A summary starts in the background about 33k before. Leave empty to compact near the full context window.",
    placeholder: "Full context window",
    format: (settings) => formatTokenCount(settings.compactAtTokens),
    parse: (value) => {
      const tokens = parseTokenCount(value)
      return tokens === undefined
        ? "Type a token count, for example 200k."
        : { compactAtTokens: tokens }
    },
  },
  maxSubagents: {
    title: "Subagents at the same time",
    description: "How many subagents can run at the same time.",
    numeric: true,
    format: (settings) => String(settings.maxSubagents),
    parse: (value) => wholeNumber(value, "maxSubagents", 1),
  },
  maxSubagentDepth: {
    title: "Subagent depth",
    description: "How many levels of subagents can start subagents.",
    numeric: true,
    format: (settings) => String(settings.maxSubagentDepth),
    parse: (value) => wholeNumber(value, "maxSubagentDepth", 1),
  },
  worktreeCopy: {
    title: "Files to copy into new worktrees",
    description:
      "Files that git ignores, such as .env, as patterns. Use commas between them.",
    placeholder: ".env, .env.local",
    format: (settings) => settings.worktreeCopy.join(", "),
    parse: (value) => ({
      worktreeCopy: value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    }),
  },
  scratchSpillKb: {
    title: "Large tool output",
    description:
      "Tool output larger than this many KB goes to a file in the scratchpad. The agent sees the start and reads the rest. 0 is off.",
    numeric: true,
    format: (settings) => String(settings.scratchSpillKb),
    parse: (value) => wholeNumber(value, "scratchSpillKb", 0),
  },
}

type TextFieldKey = keyof typeof TEXT_FIELDS

/** A settings item that shows a text setting and opens its edit page. */
function useTextItem(settings: AgentSettings | undefined) {
  const open = useOpenSettingsPage()
  return (key: TextFieldKey, empty = "Not set") => {
    const field = TEXT_FIELDS[key]!
    const value = settings ? field.format(settings) : ""
    return {
      id: key,
      title: field.title,
      value: value || empty,
      submenu: true,
      keywords: [field.description],
      onSelect: () => open({ key: "agent-edit", params: { field: key } }),
    }
  }
}

function EditFieldPage({ viewerContextId, params }: SettingsPageProps) {
  const { settings, saveAsync } = useAgentSettings(viewerContextId)
  const field = TEXT_FIELDS[params.field ?? ""]
  if (!field || !settings) return null
  return (
    <SettingsEditPage
      title={field.title}
      description={field.description}
      initial={field.format(settings)}
      placeholder={field.placeholder}
      inputMode={field.numeric ? "numeric" : undefined}
      onSave={async (value) => {
        const change = field.parse(value)
        if (typeof change === "string") return change
        try {
          await saveAsync(change)
          return undefined
        } catch (error) {
          return errorText(error)
        }
      }}
    />
  )
}

function usePushState(viewerContextId: string) {
  const queryClient = useQueryClient()
  const status = useQuery({
    queryKey: ["smith", "push-enabled", viewerContextId],
    queryFn: () => pushEnabled(viewerContextId),
  })
  const devices = useQuery({
    queryKey: ["smith", "push-devices", viewerContextId],
    queryFn: async () => ({
      ...(await listPushDevices(viewerContextId)),
      current: await currentPushEndpoint(),
    }),
  })
  const apns = useQuery({
    queryKey: ["smith", "push-apns", viewerContextId],
    queryFn: () => apnsStatus(viewerContextId),
  })
  const refresh = () =>
    Promise.all(
      ["push-enabled", "push-devices", "push-apns"].map((key) =>
        queryClient.invalidateQueries({
          queryKey: ["smith", key, viewerContextId],
        })
      )
    )
  return { status, devices, apns, refresh }
}

/** A toast text for a test notification: how many devices got it. */
function testResultText(result: PushTestResult) {
  const parts = [
    `${result.delivered} ${result.delivered === 1 ? "device" : "devices"} got it`,
  ]
  const failed = (result.webPush.failed ?? 0) + (result.apns?.failed ?? 0)
  if (failed) parts.push(`${failed} failed`)
  return `Sent a test notification: ${parts.join(", ")}`
}

/** The status line of the presence setting. */
function presenceText(status: PresenceStatus | undefined) {
  if (!status) return "Checking for an active computer…"
  if (status.active > 0)
    return "Smith was used on a computer in the last 10 minutes."
  if (!status.lastActiveAt) return "No computer active."
  const at = new Date(status.lastActiveAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  })
  return `No computer active. Last active at ${at}.`
}

/** A short name for a device. Older entries keep the user agent as label. */
function deviceLabel(label: string | undefined) {
  if (!label) return "Unknown browser"
  return label.startsWith("Mozilla/") ? browserLabel(label) : label
}

function NotificationsPage({ viewerContextId }: SettingsPageProps) {
  const open = useOpenSettingsPage()
  const { settings, save } = useAgentSettings(viewerContextId)
  // The hub sends the notifications, so the presence setting is the hub's.
  const hub = useAgentSettings(viewerContextId, LOCAL_MACHINE_ID)
  const presence = useQuery({
    queryKey: ["smith", "presence", viewerContextId],
    queryFn: () => presenceStatus(viewerContextId),
    refetchInterval: 5_000,
  })
  const textItem = useTextItem(settings)
  const { status, devices, apns, refresh } = usePushState(viewerContextId)
  const [busy, setBusy] = React.useState<"push" | "test">()
  const supported = pushSupported()
  const enabled = Boolean(status.data)
  const deviceCount = devices.data?.devices.length ?? 0
  const apnsCount = devices.data?.apnsDevices.length ?? 0

  const run = <T,>(
    kind: "push" | "test",
    work: () => Promise<T>,
    success: string | ((result: T) => string)
  ) => {
    if (busy) return
    setBusy(kind)
    void work()
      .then((result) => {
        toast.success(typeof success === "string" ? success : success(result))
        const errors =
          (result as Partial<PushTestResult> | undefined)?.apns?.errors ?? []
        if (errors.length) toast.error(`iOS: ${errors[0]}`)
        return refresh()
      })
      .catch((error: unknown) => toast.error(errorText(error)))
      .finally(() => setBusy(undefined))
  }

  return (
    <SettingsListPage
      title="Notifications"
      subtitle="Tell you when an agent stops, also when Smith is closed."
      loading={!settings}
      groups={
        settings
          ? [
              {
                heading: "This device",
                items: [
                  {
                    id: "push",
                    title: "Push notifications",
                    description: supported
                      ? "Show notifications on this device."
                      : "Needs HTTPS (for example Tailscale Serve) or localhost. On iOS, add Smith to the home screen first.",
                    checked: enabled,
                    disabled: !supported || status.isPending,
                    busy: busy === "push",
                    onSelect: () =>
                      enabled
                        ? run(
                            "push",
                            () => disablePush(viewerContextId),
                            "Push notifications are off"
                          )
                        : run(
                            "push",
                            () => enablePush(viewerContextId),
                            "Push notifications are on"
                          ),
                  },
                  ...(enabled || apnsCount
                    ? [
                        {
                          id: "test",
                          title: "Send a test notification",
                          description: "To all browsers and iOS devices.",
                          busy: busy === "test",
                          onSelect: () =>
                            run(
                              "test",
                              () => sendTestPush(viewerContextId),
                              testResultText
                            ),
                        },
                      ]
                    : []),
                  {
                    id: "devices",
                    title: "Devices",
                    description: "The browsers that get push notifications.",
                    value: String(deviceCount),
                    submenu: true,
                    onSelect: () => open({ key: "agent-push-devices" }),
                  },
                ],
              },
              {
                heading: "iOS app",
                items: [
                  {
                    id: "apns-key",
                    title: "APNs key",
                    description: apns.data?.configured
                      ? `Team ${apns.data.teamId} · ${apns.data.bundleId}`
                      : `${apns.data?.error ? `${apns.data.error}. ` : ""}On the hub, run: smith push apns --key-id <id> --key <AuthKey_<id>.p8>`,
                    value: apns.isPending
                      ? undefined
                      : apns.data?.configured
                        ? `Key ${apns.data.keyId}`
                        : "Not set",
                  },
                  {
                    id: "apns-devices",
                    title: "iOS devices",
                    description: "The iPhones and iPads with the Smith app.",
                    value: String(apnsCount),
                    submenu: true,
                    onSelect: () => open({ key: "agent-apns-devices" }),
                  },
                ],
              },
              {
                heading: "Notify when",
                items: [
                  {
                    id: "turn-done",
                    title: "An agent finishes its turn",
                    checked: settings.notifyTurnDone,
                    onSelect: () =>
                      save({ notifyTurnDone: !settings.notifyTurnDone }),
                  },
                  {
                    id: "needs-input",
                    title: "An agent asks a question",
                    checked: settings.notifyNeedsInput,
                    onSelect: () =>
                      save({ notifyNeedsInput: !settings.notifyNeedsInput }),
                  },
                ],
              },
              {
                heading: "Delivery",
                items: [
                  ...(hub.settings
                    ? [
                        {
                          id: "silence-phone",
                          title:
                            "Silence phone notifications for 10 minutes after I use Smith on a computer",
                          description: presenceText(presence.data),
                          keywords: ["presence", "desktop", "iPhone", "focus"],
                          checked: hub.settings.silencePhoneAtComputer,
                          onSelect: () =>
                            hub.save({
                              silencePhoneAtComputer:
                                !hub.settings!.silencePhoneAtComputer,
                            }),
                        },
                      ]
                    : []),
                  textItem("ntfyUrl", "Off"),
                  textItem("publicUrl"),
                ],
              },
            ]
          : []
      }
    />
  )
}

function PushDevicesPage({ viewerContextId }: SettingsPageProps) {
  const open = useOpenSettingsPage()
  const { devices } = usePushState(viewerContextId)
  const list = devices.data?.devices ?? []
  return (
    <SettingsListPage
      title="Devices"
      subtitle="Select a device to stop its notifications."
      loading={devices.isPending}
      emptyText="No devices get push notifications."
      groups={[
        {
          items: list.map((device) => {
            const current = device.endpoint === devices.data?.current
            return {
              id: device.endpoint,
              title: deviceLabel(device.label),
              description: [
                device.origin,
                `Added ${new Date(device.addedAt).toLocaleDateString()}`,
              ]
                .filter(Boolean)
                .join(" · "),
              value: current ? "This browser" : undefined,
              submenu: true,
              onSelect: () =>
                open({
                  key: "agent-push-device",
                  params: { endpoint: device.endpoint },
                }),
            }
          }),
        },
      ]}
    />
  )
}

function PushDevicePage({ viewerContextId, params }: SettingsPageProps) {
  const close = useCloseSettingsPage()
  const { devices, refresh } = usePushState(viewerContextId)
  const [busy, setBusy] = React.useState(false)
  const device = devices.data?.devices.find(
    (item) => item.endpoint === params.endpoint
  )
  const label = deviceLabel(device?.label)
  return (
    <SettingsListPage
      title={label}
      subtitle={device?.origin}
      loading={devices.isPending}
      groups={[
        {
          items: [
            {
              id: "remove",
              title: "Remove device",
              description: "This device gets no more push notifications.",
              destructive: true,
              busy,
              disabled: !device || busy,
              onSelect: () => {
                if (!device) return
                setBusy(true)
                void removePushDevice(viewerContextId, device.endpoint)
                  .then(() => refresh())
                  .then(() => {
                    toast.success(`Removed ${label}`)
                    close()
                  })
                  .catch((error: unknown) => toast.error(errorText(error)))
                  .finally(() => setBusy(false))
              },
            },
            { id: "cancel", title: "Cancel", onSelect: close },
          ],
        },
      ]}
    />
  )
}

function ApnsDevicesPage({ viewerContextId }: SettingsPageProps) {
  const open = useOpenSettingsPage()
  const { devices } = usePushState(viewerContextId)
  const list = devices.data?.apnsDevices ?? []
  return (
    <SettingsListPage
      title="iOS devices"
      subtitle="Select a device to stop its notifications."
      loading={devices.isPending}
      emptyText="No iOS devices get push notifications. Turn on notifications in the Smith app."
      groups={[
        {
          items: list.map((device) => ({
            id: device.id,
            title: device.label ?? "iOS device",
            description: [
              device.environment === "development" ? "Development" : undefined,
              `Token …${device.tokenSuffix}`,
              `Added ${new Date(device.addedAt).toLocaleDateString()}`,
            ]
              .filter(Boolean)
              .join(" · "),
            submenu: true,
            onSelect: () =>
              open({ key: "agent-apns-device", params: { id: device.id } }),
          })),
        },
      ]}
    />
  )
}

function ApnsDevicePage({ viewerContextId, params }: SettingsPageProps) {
  const close = useCloseSettingsPage()
  const { devices, refresh } = usePushState(viewerContextId)
  const [busy, setBusy] = React.useState(false)
  const device = devices.data?.apnsDevices.find((item) => item.id === params.id)
  const label = device?.label ?? "iOS device"
  return (
    <SettingsListPage
      title={label}
      subtitle={device ? `Token …${device.tokenSuffix}` : undefined}
      loading={devices.isPending}
      groups={[
        {
          items: [
            {
              id: "remove",
              title: "Remove device",
              description:
                "This device gets no more push notifications, until the app registers again.",
              destructive: true,
              busy,
              disabled: !device || busy,
              onSelect: () => {
                if (!device) return
                setBusy(true)
                void removeApnsDevice(viewerContextId, device.id)
                  .then(() => refresh())
                  .then(() => {
                    toast.success(`Removed ${label}`)
                    close()
                  })
                  .catch((error: unknown) => toast.error(errorText(error)))
                  .finally(() => setBusy(false))
              },
            },
            { id: "cancel", title: "Cancel", onSelect: close },
          ],
        },
      ]}
    />
  )
}

/** The models of the shown machine that an agent can use. */
function useAvailableModels(viewerContextId: string) {
  const machineId = useMachineId()
  return useQuery({
    queryKey: ["smith", "available-models", machineId, viewerContextId],
    queryFn: async () =>
      (
        await fetchJson<{ availableModels: Array<ModelOption> }>(
          buildRequestUrl("/api/models/refresh", {
            machineId,
            contextId: viewerContextId,
          }),
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            // Only when the list is old.
            body: JSON.stringify({ force: false }),
          }
        )
      ).availableModels,
  })
}

function DefaultModelPage({ viewerContextId }: SettingsPageProps) {
  const open = useOpenSettingsPage()
  const { settings } = useAgentSettings(viewerContextId)
  const models = useAvailableModels(viewerContextId)
  const model = settings?.defaultModel
  return (
    <SettingsListPage
      title="Default model"
      subtitle="What new agents start with. Your open agents keep their model."
      loading={!settings || models.isPending}
      groups={[
        {
          items: [
            {
              id: "model",
              title: "Model",
              value: model
                ? shortModelLabel(
                    { id: model.modelId, provider: model.provider },
                    models.data ?? []
                  )
                : "None",
              submenu: true,
              onSelect: () => open({ key: "agent-default-model-list" }),
            },
            ...(settings && settings.defaultThinkingLevels.length > 1
              ? [
                  {
                    id: "reasoning",
                    title: "Effort",
                    value: thinkingLabel(settings.defaultThinkingLevel),
                    submenu: true,
                    onSelect: () => open({ key: "agent-default-reasoning" }),
                  },
                ]
              : []),
          ],
        },
      ]}
      note="Pi in the terminal uses the same default. Each machine has its own."
    />
  )
}

function DefaultModelListPage({ viewerContextId }: SettingsPageProps) {
  const close = useCloseSettingsPage()
  const { settings, save } = useAgentSettings(viewerContextId)
  const models = useAvailableModels(viewerContextId)
  const chosen = settings?.defaultModel
  const rows = modelCatalog(models.data ?? [])
  return (
    <SettingsListPage
      title="Models"
      subtitle="The model of new agents."
      loading={!settings || models.isPending}
      emptyText="No models found."
      groups={[...new Set(rows.map((row) => row.provider))].map((provider) => ({
        heading: providerLabel(provider),
        items: rows
          .filter((row) => row.provider === provider)
          .map((row) => ({
            id: row.key,
            title: row.label,
            keywords: [row.search],
            chosen:
              row.provider === chosen?.provider && row.id === chosen.modelId,
            onSelect: () => {
              save({ defaultModel: { provider, modelId: row.id } })
              close()
            },
          })),
      }))}
    />
  )
}

function DefaultReasoningPage({ viewerContextId }: SettingsPageProps) {
  const close = useCloseSettingsPage()
  const { settings, save } = useAgentSettings(viewerContextId)
  return (
    <SettingsListPage
      title="Effort"
      subtitle="How long new agents think."
      loading={!settings}
      groups={[
        {
          items: (settings?.defaultThinkingLevels ?? []).map((level) => ({
            id: level,
            title: thinkingLabel(level),
            chosen: level === settings?.defaultThinkingLevel,
            onSelect: () => {
              save({ defaultThinkingLevel: level })
              close()
            },
          })),
        },
      ]}
    />
  )
}

function ContextPage({ viewerContextId }: SettingsPageProps) {
  const { settings } = useAgentSettings(viewerContextId)
  const textItem = useTextItem(settings)
  return (
    <SettingsListPage
      title="Context"
      subtitle="When agents summarize their old messages."
      loading={!settings}
      groups={[{ items: [textItem("compactAtTokens", "Auto")] }]}
    />
  )
}

function SubagentsPage({ viewerContextId }: SettingsPageProps) {
  const { settings } = useAgentSettings(viewerContextId)
  const textItem = useTextItem(settings)
  return (
    <SettingsListPage
      title="Subagents"
      subtitle="How many can work, and how deep."
      loading={!settings}
      groups={[
        { items: [textItem("maxSubagents"), textItem("maxSubagentDepth")] },
      ]}
    />
  )
}

function WorktreesPage({ viewerContextId }: SettingsPageProps) {
  const { settings } = useAgentSettings(viewerContextId)
  const textItem = useTextItem(settings)
  return (
    <SettingsListPage
      title="Worktrees"
      subtitle="What a new worktree of an agent gets."
      loading={!settings}
      groups={[{ items: [textItem("worktreeCopy", "None")] }]}
    />
  )
}

function ToolsPage({ viewerContextId }: SettingsPageProps) {
  const { settings, save } = useAgentSettings(viewerContextId)
  const textItem = useTextItem(settings)
  return (
    <SettingsListPage
      title="Tools"
      subtitle="Tools run without approval."
      loading={!settings}
      groups={
        settings
          ? [
              {
                heading: "Output",
                items: [
                  {
                    ...textItem("scratchSpillKb"),
                    value:
                      settings.scratchSpillKb > 0
                        ? `${settings.scratchSpillKb} KB`
                        : "Off",
                  },
                ],
              },
              {
                heading: "Browser",
                items: [
                  {
                    id: "browser-headless",
                    title: "Browser without a window",
                    description:
                      "Turn off to watch the browser of the agent on the screen of the server.",
                    checked: settings.browserHeadless,
                    onSelect: () =>
                      save({ browserHeadless: !settings.browserHeadless }),
                  },
                ],
              },
            ]
          : []
      }
    />
  )
}

registerSettingsPage({
  key: "agent-notifications",
  Component: NotificationsPage,
  entry: {
    group: "Agent",
    title: "Notifications",
    description: "Push notifications and ntfy, when an agent stops.",
    keywords: [
      "push",
      "notifications",
      "ntfy",
      "devices",
      "turn",
      "question",
      "address",
      "tailscale",
      "ios",
      "iphone",
      "apns",
    ],
    order: 10,
  },
})
registerSettingsPage({
  key: "agent-default-model",
  Component: DefaultModelPage,
  entry: {
    group: "Agent",
    title: "Default model",
    description: "The model and reasoning of new agents.",
    keywords: [
      "model",
      "default",
      "effort",
      "reasoning",
      "thinking",
      "new agent",
    ],
    order: 5,
    feature: "default-model",
  },
})
registerSettingsPage({
  key: "agent-default-model-list",
  Component: DefaultModelListPage,
})
registerSettingsPage({
  key: "agent-default-reasoning",
  Component: DefaultReasoningPage,
})
registerSettingsPage({ key: "agent-push-devices", Component: PushDevicesPage })
registerSettingsPage({ key: "agent-push-device", Component: PushDevicePage })
registerSettingsPage({ key: "agent-apns-devices", Component: ApnsDevicesPage })
registerSettingsPage({ key: "agent-apns-device", Component: ApnsDevicePage })
registerSettingsPage({
  key: "agent-context",
  Component: ContextPage,
  entry: {
    group: "Agent",
    title: "Context",
    description: "When agents compact.",
    keywords: ["context", "compact", "compaction", "tokens", "summary"],
    order: 20,
  },
})
registerSettingsPage({
  key: "agent-subagents",
  Component: SubagentsPage,
  entry: {
    group: "Agent",
    title: "Subagents",
    description: "How many can work at the same time, and how deep.",
    keywords: ["subagents", "depth", "limit", "parallel"],
    order: 21,
  },
})
registerSettingsPage({
  key: "agent-worktrees",
  Component: WorktreesPage,
  entry: {
    group: "Agent",
    title: "Worktrees",
    description: "The files that a new worktree gets, such as .env.",
    keywords: ["worktree", "copy", "env", "git"],
    order: 22,
  },
})
registerSettingsPage({
  key: "agent-tools",
  Component: ToolsPage,
  entry: {
    group: "Agent",
    title: "Tools",
    description: "Large tool output and the agent browser.",
    keywords: [
      "tools",
      "scratchpad",
      "output",
      "browser",
      "headless",
      "jobs",
      "memory",
      "systemd",
    ],
    order: 30,
  },
})
registerSettingsPage({ key: "agent-edit", Component: EditFieldPage })
