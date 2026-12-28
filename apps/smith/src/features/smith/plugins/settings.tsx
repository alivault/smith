import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import {
  registerSettingsPage,
  SettingsEditPage,
  SettingsListPage,
  useOpenSettingsPage,
  type SettingsItemGroup,
  type SettingsPageProps,
} from "@/features/smith/settings-pages"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { useMachineId } from "@/lib/smith/machine-context"
import { toast } from "@/lib/smith/toast"

type PluginConfigField = {
  key: string
  title: string
  description?: string
  type: "boolean" | "number" | "string" | "text"
  default: unknown
  minimum?: number
  maximum?: number
  pattern?: string
  patternMessage?: string
}

type PluginInfo = {
  id: string
  title: string
  version: string
  source?: string
  enabled: boolean
  active: boolean
  /** Why the plugin did not load. */
  error?: string
  configuration?: Array<PluginConfigField>
  config?: Record<string, unknown>
}

type PluginsResponse = {
  ok: true
  plugins: Array<PluginInfo>
  restartRequired: boolean
}

function pluginsQueryKey(machineId: string) {
  return ["smith", "plugins", machineId] as const
}

function usePlugins(viewerContextId: string) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: pluginsQueryKey(machineId),
    queryFn: () =>
      fetchJson<PluginsResponse>(
        buildRequestUrl("/api/plugins", {
          machineId,
          contextId: viewerContextId,
        })
      ),
  })
  const post = async (path: string, body: Record<string, unknown>) => {
    const data = await fetchJson<PluginsResponse>(
      buildRequestUrl(path, { machineId, contextId: viewerContextId }),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }
    )
    queryClient.setQueryData(pluginsQueryKey(machineId), data)
    return data
  }
  return {
    query,
    save: (id: string, values: Record<string, unknown>) =>
      post(`/api/plugins/${id}/config`, { values }),
    enable: (plugin: PluginInfo) =>
      post(`/api/plugins/${plugin.id}/enabled`, { enabled: !plugin.enabled }),
  }
}

function pluginValue(plugin: PluginInfo, field: PluginConfigField) {
  return plugin.config?.[field.key] ?? field.default
}

function displayValue(value: unknown) {
  if (typeof value === "string") return value || "(empty)"
  if (typeof value === "boolean") return value ? "On" : "Off"
  if (typeof value === "number") return String(value)
  return ""
}

function PluginsSettingsPage({ viewerContextId }: SettingsPageProps) {
  const open = useOpenSettingsPage()
  const { query, enable } = usePlugins(viewerContextId)
  const mutation = useMutation({
    mutationFn: enable,
    onError: (error: unknown) => {
      toast.error(error instanceof Error ? error.message : String(error))
    },
  })
  const plugins = query.data?.plugins ?? []
  const groups: Array<SettingsItemGroup> = [
    {
      heading: "Smith plugins",
      items: plugins.map((plugin) => ({
        id: plugin.id,
        title: plugin.title,
        description: [
          plugin.source === "external" ? "External" : undefined,
          `Version ${plugin.version}`,
          plugin.error
            ? `Could not start: ${plugin.error}`
            : plugin.enabled === plugin.active
              ? undefined
              : plugin.enabled
                ? "Enabled after restart"
                : "Disabled after restart",
        ]
          .filter(Boolean)
          .join(" · "),
        keywords: ["plugin", "extension", plugin.id],
        checked: plugin.enabled,
        busy: mutation.isPending && mutation.variables?.id === plugin.id,
        onSelect: () => mutation.mutate(plugin),
      })),
    },
  ]
  const configurable = plugins.filter(
    (plugin) => (plugin.configuration?.length ?? 0) > 0
  )
  if (configurable.length > 0)
    groups.push({
      heading: "Plugin configuration",
      items: configurable.map((plugin) => ({
        id: `config:${plugin.id}`,
        title: `Configure ${plugin.title}`,
        description: `${plugin.configuration!.length} ${
          plugin.configuration!.length === 1 ? "setting" : "settings"
        }`,
        keywords: ["plugin", "configuration", plugin.id],
        submenu: true,
        onSelect: () =>
          open({ key: "plugin-config", params: { id: plugin.id } }),
      })),
    })

  return (
    <SettingsListPage
      title="Plugins"
      subtitle="Turn Smith's plugins on or off, and configure them."
      groups={groups}
      loading={query.isPending}
      emptyText="No plugins found."
      note={
        query.data?.restartRequired
          ? "Restart Smith on this machine to apply the change."
          : "Enable and disable changes apply when Smith on this machine starts again. Configuration applies at once."
      }
    />
  )
}

function PluginConfigPage({ viewerContextId, params }: SettingsPageProps) {
  const open = useOpenSettingsPage()
  const { query, save } = usePlugins(viewerContextId)
  const plugin = query.data?.plugins.find((entry) => entry.id === params.id)
  const mutation = useMutation({
    mutationFn: (change: { key: string; value: unknown }) =>
      save(plugin!.id, { [change.key]: change.value }),
    onError: (error: unknown) => {
      toast.error(error instanceof Error ? error.message : String(error))
    },
  })
  if (!plugin) return null
  const fields = plugin.configuration ?? []
  const groups: Array<SettingsItemGroup> = [
    {
      heading: "Configuration",
      items: fields.map((field) => {
        const value = pluginValue(plugin, field)
        if (field.type === "boolean")
          return {
            id: field.key,
            title: field.title,
            description: field.description,
            keywords: ["plugin", plugin.id],
            checked: Boolean(value),
            busy: mutation.isPending && mutation.variables?.key === field.key,
            onSelect: () => mutation.mutate({ key: field.key, value: !value }),
          }
        return {
          id: field.key,
          title: field.title,
          description: field.description,
          keywords: ["plugin", plugin.id],
          value: displayValue(value),
          submenu: true,
          onSelect: () =>
            open({
              key: "plugin-config-edit",
              params: { id: plugin.id, key: field.key },
            }),
        }
      }),
    },
  ]
  return (
    <SettingsListPage
      title={plugin.title}
      subtitle="Plugin configuration"
      groups={groups}
      loading={query.isPending}
      emptyText="This plugin has no configuration."
      note="Configuration applies to the plugin on its next call."
    />
  )
}

function PluginConfigEditPage({ viewerContextId, params }: SettingsPageProps) {
  const { query, save } = usePlugins(viewerContextId)
  const plugin = query.data?.plugins.find((entry) => entry.id === params.id)
  const field = plugin?.configuration?.find((entry) => entry.key === params.key)
  if (!plugin || !field) return null
  const current = pluginValue(plugin, field)
  return (
    <SettingsEditPage
      title={field.title}
      description={field.description}
      initial={
        typeof current === "string" || typeof current === "number"
          ? String(current)
          : ""
      }
      multiline={field.type === "text"}
      inputMode={field.type === "number" ? "decimal" : undefined}
      onSave={async (text) => {
        let value: unknown = text
        if (field.type === "number") {
          const number = Number(text)
          if (!Number.isFinite(number)) return "Enter a number."
          if (field.minimum !== undefined && number < field.minimum)
            return `Enter at least ${field.minimum}.`
          if (field.maximum !== undefined && number > field.maximum)
            return `Enter at most ${field.maximum}.`
          value = number
        }
        if (
          field.pattern !== undefined &&
          !new RegExp(`^(?:${field.pattern})$`).test(text)
        ) {
          return field.patternMessage ?? "Enter a valid value."
        }
        try {
          await save(plugin.id, { [field.key]: value })
          return undefined
        } catch (error) {
          return error instanceof Error ? error.message : String(error)
        }
      }}
    />
  )
}

registerSettingsPage({
  key: "plugins",
  Component: PluginsSettingsPage,
  entry: {
    group: "Agent",
    title: "Plugins",
    description: "Turn Smith's plugins on or off, and configure them.",
    keywords: [
      "plugins",
      "extensions",
      "todo",
      "scratchpad",
      "timers",
      "configuration",
    ],
    order: 55,
    feature: "plugin-settings",
  },
})
registerSettingsPage({ key: "plugin-config", Component: PluginConfigPage })
registerSettingsPage({
  key: "plugin-config-edit",
  Component: PluginConfigEditPage,
})
