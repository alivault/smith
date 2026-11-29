/**
 * The agent settings of the shown machine (`/api/settings/agent`), as the
 * web's pages: Notifications, Context and Subagents, and Tools
 * (`page`). A text setting opens a prompt with its description.
 */
import { Stack, useLocalSearchParams } from "expo-router"
import { useCallback, useState } from "react"
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  type KeyboardTypeOptions,
} from "react-native"

import * as Haptics from "@/lib/haptics"
import {
  formatTokenCount,
  parseTokenCount,
  useAgentSettings,
  useServerValue,
  useSettingsApi,
  type AgentSettings,
} from "@/lib/settings"
import { GroupRow, GroupSection } from "@/ui/grouped"
import { colors } from "@/ui/theme"

type Field = {
  title: string
  description: string
  placeholder?: string
  keyboard?: KeyboardTypeOptions
  /** The value for the row, when it is not set. */
  empty: string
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

/** The same fields and texts as the web (`agent-settings.tsx`). */
const FIELDS = {
  ntfyUrl: {
    title: "ntfy Topic URL",
    description:
      "Also send notifications to an ntfy topic. Leave empty to send none.",
    placeholder: "https://ntfy.sh/my-topic",
    keyboard: "url",
    empty: "Off",
    format: (settings) => settings.ntfyUrl,
    parse: (value) => ({ ntfyUrl: value.trim() }),
  },
  publicUrl: {
    title: "Smith Address for Links",
    description:
      "A notification opens this address, for example your Tailscale URL.",
    placeholder: "https://…",
    keyboard: "url",
    empty: "Not Set",
    format: (settings) => settings.publicUrl,
    parse: (value) => ({ publicUrl: value.trim() }),
  },
  compactAtTokens: {
    title: "Compact At",
    description:
      "Summarize old messages when the context of an agent gets to this many tokens, for example 200k. A summary starts in the background about 33k before. Leave empty to compact near the full context window.",
    placeholder: "Full context window",
    empty: "Auto",
    format: (settings) => formatTokenCount(settings.compactAtTokens),
    parse: (value) => {
      const tokens = parseTokenCount(value)
      return tokens === undefined
        ? "Type a token count, for example 200k."
        : { compactAtTokens: tokens }
    },
  },
  maxSubagents: {
    title: "Subagents at the Same Time",
    description: "How many subagents can run at the same time.",
    keyboard: "number-pad",
    empty: "",
    format: (settings) => String(settings.maxSubagents),
    parse: (value) => wholeNumber(value, "maxSubagents", 1),
  },
  maxSubagentDepth: {
    title: "Subagent Depth",
    description: "How many levels of subagents can start subagents.",
    keyboard: "number-pad",
    empty: "",
    format: (settings) => String(settings.maxSubagentDepth),
    parse: (value) => wholeNumber(value, "maxSubagentDepth", 1),
  },
  worktreeCopy: {
    title: "Files to Copy into New Worktrees",
    description:
      "Files that git ignores, such as .env, as patterns. Use commas between them.",
    placeholder: ".env, .env.local",
    empty: "None",
    format: (settings) => settings.worktreeCopy.join(", "),
    parse: (value) => ({
      worktreeCopy: value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    }),
  },
  scratchSpillKb: {
    title: "Large Tool Output",
    description:
      "Tool output larger than this many KB goes to a file in the scratchpad. The agent sees the start and reads the rest. 0 is off.",
    keyboard: "number-pad",
    empty: "Off",
    format: (settings) =>
      settings.scratchSpillKb > 0 ? String(settings.scratchSpillKb) : "",
    parse: (value) => wholeNumber(value || "0", "scratchSpillKb", 0),
  },
  jobMemoryHigh: {
    title: "Job Memory Soft Limit",
    description:
      'MemoryHigh of the systemd scope of each background job, on Linux. Leave empty for 60% of the memory. Type "off", or a size such as 8G or 50%.',
    placeholder: "60%",
    empty: "60%",
    format: (settings) => settings.jobMemoryHigh,
    parse: (value) => ({ jobMemoryHigh: value.trim() }),
  },
  jobMemoryMax: {
    title: "Job Memory Hard Limit",
    description:
      'MemoryMax of the systemd scope of each background job, on Linux. Leave empty for 85% of the memory. Type "off", or a size such as 12G or 90%.',
    placeholder: "85%",
    empty: "85%",
    format: (settings) => settings.jobMemoryMax,
    parse: (value) => ({ jobMemoryMax: value.trim() }),
  },
} satisfies Record<string, Field>

type FieldKey = keyof typeof FIELDS

const TITLES = {
  notifications: "Notifications",
  context: "Context and Subagents",
  tools: "Tools",
} as const

export default function AgentSettingsScreen() {
  const { page = "notifications" } = useLocalSearchParams<{
    page?: keyof typeof TITLES
  }>()
  const { settings, error, save } = useAgentSettings()

  const edit = (key: FieldKey) => {
    if (!settings) return
    const field: Field = FIELDS[key]
    const ask = (initial: string) =>
      Alert.prompt(
        field.title,
        field.description,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Save",
            onPress: (value?: string) => {
              const change = field.parse(value ?? "")
              if (typeof change === "string") {
                Alert.alert(field.title, change, [
                  { text: "OK", onPress: () => ask(value ?? "") },
                ])
                return
              }
              void save(change).then((saved) => {
                if (saved)
                  void Haptics.notificationAsync(
                    Haptics.NotificationFeedbackType.Success
                  )
              })
            },
          },
        ],
        "plain-text",
        initial,
        field.keyboard ?? "default"
      )
    ask(field.format(settings))
  }

  const textRow = (
    key: FieldKey,
    icon: Parameters<typeof GroupRow>[0]["icon"]
  ) => {
    const field: Field = FIELDS[key]
    const value = settings ? field.format(settings) : ""
    return (
      <GroupRow
        key={key}
        icon={icon}
        title={field.title}
        detail={
          value
            ? key === "scratchSpillKb"
              ? `${value} KB`
              : value
            : field.empty
        }
        chevron
        onPress={() => edit(key)}
      />
    )
  }

  return (
    <ScrollView
      style={styles.screen}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Stack.Screen options={{ title: TITLES[page] }} />
      {!settings ? (
        error ? (
          <GroupSection>
            <GroupRow
              icon="exclamationmark.triangle"
              iconColor={colors.orange}
              title="Could not load the settings"
              subtitle={error}
            />
          </GroupSection>
        ) : (
          <ActivityIndicator style={styles.loading} />
        )
      ) : page === "notifications" ? (
        <>
          <GroupSection
            header="Notify When"
            footer="Smith notifies the browsers that turned on push notifications in the web app, and the ntfy topic."
          >
            <GroupRow
              icon="checkmark.circle"
              title="An Agent Finishes Its Turn"
              accessory={
                <Switch
                  value={settings.notifyTurnDone}
                  onValueChange={(notifyTurnDone) =>
                    void save({ notifyTurnDone })
                  }
                />
              }
            />
            <GroupRow
              icon="questionmark.bubble"
              title="An Agent Asks a Question"
              accessory={
                <Switch
                  value={settings.notifyNeedsInput}
                  onValueChange={(notifyNeedsInput) =>
                    void save({ notifyNeedsInput })
                  }
                />
              }
            />
          </GroupSection>
          <GroupSection
            header="Delivery"
            footer="With an ntfy topic, the ntfy app shows the notifications on this device also when Smith is closed."
          >
            {textRow("ntfyUrl", "paperplane")}
            {textRow("publicUrl", "link")}
          </GroupSection>
          <PushDevices />
        </>
      ) : page === "context" ? (
        <>
          <GroupSection header="Context">
            {textRow("compactAtTokens", "rectangle.compress.vertical")}
          </GroupSection>
          <GroupSection header="Subagents">
            {textRow("maxSubagents", "person.2")}
            {textRow("maxSubagentDepth", "arrow.turn.down.right")}
            {textRow("worktreeCopy", "doc.on.doc")}
          </GroupSection>
        </>
      ) : (
        <>
          <GroupSection header="Output">
            {textRow("scratchSpillKb", "doc.text")}
          </GroupSection>
          <GroupSection
            header="Browser"
            footer="Turn off to watch the browser of the agent on the screen of the server."
          >
            <GroupRow
              icon="safari"
              title="Browser Without a Window"
              accessory={
                <Switch
                  value={settings.browserHeadless}
                  onValueChange={(browserHeadless) =>
                    void save({ browserHeadless })
                  }
                />
              }
            />
          </GroupSection>
          <GroupSection header="Background Jobs">
            {textRow("jobMemoryHigh", "gauge.with.dots.needle.33percent")}
            {textRow("jobMemoryMax", "gauge.with.dots.needle.100percent")}
          </GroupSection>
        </>
      )}
    </ScrollView>
  )
}

/** The browsers that get web push, and a test notification. */
function PushDevices() {
  const api = useSettingsApi()
  const load = useCallback(() => api.pushDevices(), [api])
  const { value, reload } = useServerValue(load)
  const [testing, setTesting] = useState(false)
  const devices = value?.devices ?? []
  return (
    <GroupSection
      header="Browsers with Push"
      footer="Turn push on in the web app of each browser. Touch and hold a browser to remove it."
    >
      {devices.map((device) => (
        <GroupRow
          key={device.endpoint}
          icon="globe"
          title={
            device.label?.startsWith("Mozilla/")
              ? "Browser"
              : (device.label ?? "Browser")
          }
          subtitle={[
            device.origin,
            `Added ${new Date(device.addedAt).toLocaleDateString()}`,
          ]
            .filter(Boolean)
            .join(" · ")}
          onLongPress={() =>
            Alert.alert(
              "Remove This Browser?",
              "It gets no more push notifications.",
              [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Remove",
                  style: "destructive",
                  onPress: () =>
                    void api
                      .removePushDevice(device.endpoint)
                      .then(reload)
                      .catch(() => undefined),
                },
              ]
            )
          }
        />
      ))}
      <GroupRow
        icon="paperplane"
        iconNode={testing ? <ActivityIndicator size="small" /> : undefined}
        title="Send a Test Notification"
        disabled={testing}
        onPress={() => {
          setTesting(true)
          void api
            .pushTest()
            .then((result) =>
              Alert.alert(
                "Sent a Test Notification",
                `${result.delivered ?? 0} browser${result.delivered === 1 ? "" : "s"} got it, and the ntfy topic when there is one.`
              )
            )
            .catch((reason: unknown) =>
              Alert.alert(
                "Could Not Send",
                reason instanceof Error ? reason.message : String(reason)
              )
            )
            .finally(() => setTesting(false))
        }}
      />
    </GroupSection>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  loading: { marginTop: 40 },
})
