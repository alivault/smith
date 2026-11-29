/**
 * The agent's system prompt: its sections with their token counts, and the
 * tools with theirs. A section opens as text.
 */
import { router, Stack, useLocalSearchParams } from "expo-router"
import { useEffect, useState } from "react"
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native"

import { useAgentApi } from "@/lib/use-panel"
import { GroupRow, GroupSection } from "@/ui/grouped"
import { colors, type } from "@/ui/theme"

type Prompt = Awaited<
  ReturnType<ReturnType<typeof useAgentApi>["systemPrompt"]>
>

function tokens(value: number | undefined) {
  if (value === undefined) return undefined
  return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value)
}

export default function PromptScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const agentPath = String(id)
  const api = useAgentApi(agentPath)
  const [prompt, setPrompt] = useState<Prompt>()
  const [error, setError] = useState<string>()

  useEffect(() => {
    api
      .systemPrompt()
      .then(setPrompt)
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : String(reason))
      )
  }, [api])

  if (!prompt)
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: "System Prompt" }} />
        {error ? (
          <Text style={styles.error}>{error}</Text>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    )

  const total = prompt.tokens?.prompt?.tokens
  const toolsTotal = prompt.tokens?.tools?.total?.tokens
  const tools = [...(prompt.tokens?.tools?.items ?? [])].sort(
    (a, b) => b.tokens - a.tokens
  )

  return (
    <>
      <Stack.Screen options={{ title: "System Prompt" }} />
      <ScrollView
        style={styles.screen}
        contentInsetAdjustmentBehavior="automatic"
      >
        <GroupSection
          header="Sections"
          footer={
            total !== undefined
              ? `${tokens(total)} tokens in the prompt, ${tokens(toolsTotal) ?? "?"} in the tools.`
              : undefined
          }
        >
          {prompt.sections.map((section) => (
            <GroupRow
              key={section.id}
              title={section.title || section.id}
              detail={tokens(prompt.tokens?.parts?.[section.id]?.tokens)}
              chevron
              onPress={() =>
                router.push({
                  pathname: "/agent/[id]/doc",
                  params: {
                    id: agentPath,
                    kind: "section",
                    key: section.id,
                    title: section.title || section.id,
                  },
                })
              }
            />
          ))}
        </GroupSection>
        {tools.length > 0 ? (
          <GroupSection header="Tools">
            {tools.map((tool) => (
              <GroupRow
                key={tool.name}
                title={tool.name}
                mono
                detail={tokens(tool.tokens)}
              />
            ))}
          </GroupSection>
        ) : null}
        <View style={{ height: 40 }} />
      </ScrollView>
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.groupedBackground,
  },
  error: { ...type.footnote, color: colors.red, marginHorizontal: 32 },
})
