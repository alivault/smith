/**
 * Settings → Browser extension: pair the Smith Chrome extension with this
 * hub, see the paired extensions and the shared tabs, and remove one.
 * The data is the hub's (`server/src/services/browser-extension.ts`).
 */
import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { errorText } from "@/features/smith/agent/shared"
import { buildHubRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  registerSettingsPage,
  SettingsListPage,
  type SettingsPageProps,
} from "@/features/smith/settings-pages"
import { copyTextToClipboard } from "@/lib/clipboard"
import { toast } from "@/lib/smith/toast"

type ExtensionStatus = {
  ok: true
  extensions: Array<{
    id: string
    name: string
    createdAt: number
    lastSeenAt?: number
    connected: boolean
  }>
  shares: Array<{
    extensionName: string
    tab: { title: string; url: string }
    agent?: { machineLabel: string; title: string }
  }>
  requests: Array<{ machineLabel: string; title: string; reason: string }>
}

type PairingCode = { ok: true; code: string; expiresAt: number }

/** The folder to load unpacked, in a checkout of Smith. */
const UNPACKED_FOLDER = "apps/chrome-extension/dist"

function seen(entry: ExtensionStatus["extensions"][number]) {
  if (entry.connected) return "Connected"
  if (!entry.lastSeenAt) return "Not connected yet"
  return `Last seen ${new Date(entry.lastSeenAt).toLocaleString()}`
}

function BrowserExtensionPage({ viewerContextId }: SettingsPageProps) {
  const queryClient = useQueryClient()
  const queryKey = ["smith", "browser-extensions", viewerContextId]
  const url = buildHubRequestUrl("/api/browser/extensions", {
    contextId: viewerContextId,
  })
  const status = useQuery({
    queryKey,
    queryFn: () => fetchJson<ExtensionStatus>(url),
    refetchInterval: 3000,
  })
  const [code, setCode] = React.useState<PairingCode>()
  const [confirm, setConfirm] = React.useState<string>()
  const pair = useMutation({
    mutationFn: () =>
      fetchJson<PairingCode>(
        buildHubRequestUrl("/api/browser/extensions/code", {
          contextId: viewerContextId,
        }),
        { method: "POST" }
      ),
    onSuccess: setCode,
    onError: (error) => toast.error(errorText(error)),
  })
  const remove = useMutation({
    mutationFn: (id: string) =>
      fetchJson<ExtensionStatus>(
        buildHubRequestUrl(
          `/api/browser/extensions/${encodeURIComponent(id)}`,
          {
            contextId: viewerContextId,
          }
        ),
        { method: "DELETE" }
      ),
    onSuccess: (data) => {
      setConfirm(undefined)
      queryClient.setQueryData(queryKey, data)
    },
    onError: (error) => toast.error(errorText(error)),
  })
  const hub = window.location.origin
  const data = status.data
  const expired = code && code.expiresAt < Date.now()

  return (
    <SettingsListPage
      title="Browser extension"
      subtitle="Let an agent use a tab of your own Chrome, with your logins"
      loading={status.isLoading}
      groups={[
        {
          heading: "Pair",
          items: [
            {
              id: "pair",
              title:
                code && !expired
                  ? `Pairing code: ${code.code}`
                  : "Pair a new extension",
              description:
                code && !expired
                  ? `Type it in the extension's options, with the hub URL. It works one time, until ${new Date(code.expiresAt).toLocaleTimeString()}.`
                  : "Show a code to type in the Smith extension.",
              ...(code && !expired ? { value: "Copy" } : {}),
              busy: pair.isPending,
              keywords: ["pair", "code", "token", "copy"],
              // A shown code copies; without one, a new code shows.
              onSelect: () => {
                if (!code || expired) {
                  pair.mutate()
                  return
                }
                void copyTextToClipboard(code.code).then(
                  () => toast.success("Copied the pairing code"),
                  () => toast.error("Could not copy the pairing code")
                )
              },
            },
            ...(code && !expired
              ? [
                  {
                    id: "pair-new",
                    title: "New pairing code",
                    description:
                      "For another extension, or when this code was used.",
                    busy: pair.isPending,
                    keywords: ["pair", "code", "new"],
                    onSelect: () => pair.mutate(),
                  },
                ]
              : []),
            {
              id: "hub-url",
              title: "Hub URL to paste",
              description: hub,
              value: "Copy",
              keywords: ["url", "address", "hub"],
              onSelect: () =>
                void copyTextToClipboard(hub).then(
                  () => toast.success("Copied the hub URL"),
                  () => toast.error("Could not copy the hub URL")
                ),
            },
          ],
        },
        {
          heading: "Paired extensions",
          items: (data?.extensions ?? []).map((entry) => ({
            id: `extension-${entry.id}`,
            title: confirm === entry.id ? `Remove ${entry.name}?` : entry.name,
            description:
              confirm === entry.id
                ? "Select again to remove it. It must pair again to connect."
                : `${seen(entry)}. Paired ${new Date(entry.createdAt).toLocaleDateString()}. Select to remove.`,
            destructive: confirm === entry.id,
            busy: remove.isPending && remove.variables === entry.id,
            keywords: ["remove", "extension", "paired"],
            onSelect: () =>
              confirm === entry.id
                ? remove.mutate(entry.id)
                : setConfirm(entry.id),
          })),
        },
        {
          heading: "Shared tabs",
          items: (data?.shares ?? []).map((share, index) => ({
            id: `share-${index}`,
            title: share.tab.title || share.tab.url,
            description: share.agent
              ? `${share.agent.title} on ${share.agent.machineLabel} drives it`
              : "Waits for an agent that asks",
            value: share.extensionName,
          })),
        },
        {
          heading: "Agents that ask for a tab",
          items: (data?.requests ?? []).map((request, index) => ({
            id: `request-${index}`,
            title: request.title,
            description: request.reason,
            value: request.machineLabel,
          })),
        },
      ]}
      note={
        <>
          Install: build the extension with{" "}
          <code>pnpm --filter @smith/chrome-extension build</code>, then open{" "}
          <code>chrome://extensions</code>, turn on Developer mode, click Load
          unpacked, and choose <code>{UNPACKED_FOLDER}</code> in your Smith
          checkout. Then open the extension's options, paste the hub URL, and
          type the pairing code. An agent asks before it uses a tab, and you
          choose the tab with the Smith icon in Chrome's toolbar.
        </>
      }
    />
  )
}

registerSettingsPage({
  key: "browser-extension",
  Component: BrowserExtensionPage,
  entry: {
    group: "Agent",
    title: "Browser extension",
    description: "Pair the Smith extension for Chrome, to share your own tabs.",
    keywords: ["chrome", "extension", "browser", "tab", "pair", "login"],
    order: 36,
    feature: "user-tab",
  },
})
