/** Fork: pick an earlier user message; a new agent starts from it. */
import { router, useLocalSearchParams } from "expo-router"
import { useEffect, useMemo, useState } from "react"
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
} from "react-native"

import { agentApi, type ForkMessage } from "@/lib/agent-api"
import { agentContext, useServer } from "@/lib/server"
import { colors, type } from "@/ui/theme"

export default function ForkScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { server, installId } = useServer()
  const api = useMemo(
    () => agentApi(server, agentContext(installId, String(id)), String(id)),
    [server, installId, id]
  )
  const [messages, setMessages] = useState<ForkMessage[]>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api
      .forkMessages()
      .then((result) => setMessages([...result.messages].reverse()))
      .catch((reason: unknown) => {
        Alert.alert("Could not load the messages", String(reason))
        setMessages([])
      })
  }, [api])

  const fork = async (message: ForkMessage) => {
    setBusy(true)
    try {
      const result = await api.fork(message.entryId)
      router.dismiss()
      router.push({
        pathname: "/agent/[id]",
        params: { id: result.agentFile, draft: message.text },
      })
    } catch (reason) {
      Alert.alert(
        "Could not fork",
        reason instanceof Error ? reason.message : String(reason)
      )
      setBusy(false)
    }
  }

  return messages === undefined || busy ? (
    <ActivityIndicator style={{ marginTop: 80 }} />
  ) : (
    <FlatList
      contentInsetAdjustmentBehavior="automatic"
      style={styles.screen}
      ListHeaderComponent={
        <Text style={styles.intro}>
          The new agent has the conversation up to the message you pick, and the
          message is in its composer to edit.
        </Text>
      }
      data={messages}
      keyExtractor={(message) => message.entryId}
      contentContainerStyle={styles.list}
      renderItem={({ item, index }) => (
        <Pressable
          onPress={() => void fork(item)}
          style={({ pressed }) => [
            styles.row,
            index === 0 && styles.first,
            index === messages.length - 1 && styles.last,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.text} numberOfLines={3}>
            {item.text}
          </Text>
        </Pressable>
      )}
      ListEmptyComponent={
        <Text style={styles.intro}>No messages to fork from.</Text>
      }
    />
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  intro: {
    ...type.footnote,
    color: colors.secondaryLabel,
    marginHorizontal: 32,
    marginTop: 16,
    marginBottom: 8,
  },
  list: { paddingBottom: 32 },
  row: {
    backgroundColor: colors.secondaryGroupedBackground,
    marginHorizontal: 16,
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.separator,
  },
  first: { borderTopLeftRadius: 26, borderTopRightRadius: 26 },
  last: {
    borderBottomLeftRadius: 26,
    borderBottomRightRadius: 26,
    borderBottomWidth: 0,
  },
  pressed: { backgroundColor: colors.fill },
  text: { ...type.body, color: colors.label },
})
