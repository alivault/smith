/**
 * Create a pull request for the branch of the agent's project, as the web's
 * Create PR dialog (`features/smith/create-pr-dialog.tsx`): the base
 * branch, a title and description that Smith writes from the commits, and
 * Draft. The server says when the branch cannot have one (not pushed, the
 * default branch, a pull request is open).
 */
import { router, Stack } from "expo-router"
import { useEffect, useState } from "react"
import {
  ActivityIndicator,
  Alert,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native"
import { KeyboardAwareScrollView } from "react-native-keyboard-controller"

import * as Haptics from "@/lib/haptics"
import { useGithub, type CreatePrInfo } from "@/lib/github"
import { GroupRow, GroupSection } from "@/ui/grouped"
import { ContextMenuRow } from "@/ui/menu"
import { colors, type } from "@/ui/theme"

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason)
}

export default function CreatePullRequestScreen() {
  const { agentPath, cwd, api } = useGithub()
  const [info, setInfo] = useState<CreatePrInfo>()
  const [error, setError] = useState<string>()
  const [base, setBase] = useState("")
  const [title, setTitle] = useState("")
  const [body, setBody] = useState("")
  const [draft, setDraft] = useState(false)
  const [writing, setWriting] = useState(false)
  const [creating, setCreating] = useState(false)

  const write = (forBase: string) => {
    setWriting(true)
    api
      .prText(forBase)
      .then((text) => {
        setTitle(text.title)
        setBody(text.body)
      })
      .catch((reason: unknown) =>
        Alert.alert("Could not write the text", errorText(reason))
      )
      .finally(() => setWriting(false))
  }

  useEffect(() => {
    api
      .createPrInfo()
      .then((loaded) => {
        setInfo(loaded)
        setBase(loaded.defaultBranch)
        if (!loaded.reason && loaded.defaultBranch) write(loaded.defaultBranch)
      })
      .catch((reason: unknown) => setError(errorText(reason)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api])

  const create = async () => {
    if (!title.trim() || creating) return
    setCreating(true)
    try {
      const created = await api.createPr({ base, title, body, draft })
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      router.dismiss()
      if (created.number)
        router.push({
          pathname: "/agent/[id]/pr",
          params: { id: agentPath, cwd, number: String(created.number) },
        })
    } catch (reason) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
      Alert.alert("Could not create the pull request", errorText(reason))
    } finally {
      setCreating(false)
    }
  }

  const ready = Boolean(info && !info.reason)

  return (
    <>
      <Stack.Screen options={{ title: "Create Pull Request" }} />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button
          icon="xmark"
          accessibilityLabel="Cancel"
          onPress={() => router.dismiss()}
        />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        {creating ? (
          <Stack.Toolbar.View>
            <ActivityIndicator />
          </Stack.Toolbar.View>
        ) : (
          <Stack.Toolbar.Button
            variant="done"
            disabled={!ready || !title.trim() || writing}
            onPress={() => void create()}
          >
            Create
          </Stack.Toolbar.Button>
        )}
      </Stack.Toolbar>
      <KeyboardAwareScrollView
        style={styles.screen}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        bottomOffset={24}
      >
        {!info ? (
          error ? (
            <Text style={styles.error}>{error}</Text>
          ) : (
            <View style={styles.center}>
              <ActivityIndicator />
              <Text style={styles.note}>Looking at the branch…</Text>
            </View>
          )
        ) : info.reason ? (
          <GroupSection header={info.branch || "Branch"}>
            <GroupRow
              icon="exclamationmark.triangle"
              iconColor={colors.orange}
              title={info.reason}
              titleLines={4}
              {...(info.openPr
                ? {
                    chevron: true,
                    onPress: () => {
                      router.dismiss()
                      router.push({
                        pathname: "/agent/[id]/pr",
                        params: {
                          id: agentPath,
                          cwd,
                          number: String(info.openPr),
                        },
                      })
                    },
                  }
                : {})}
            />
          </GroupSection>
        ) : (
          <>
            <GroupSection
              header="Branches"
              footer={`From ${info.branch} into ${base}.`}
            >
              <GroupRow
                icon="arrow.triangle.branch"
                title="From"
                detail={info.branch}
              />
              <ContextMenuRow
                tap
                title="Base Branch"
                items={info.bases.map((name) => ({
                  title: name,
                  checked: name === base,
                  onPress: () => {
                    if (name === base) return
                    setBase(name)
                    write(name)
                  },
                }))}
              >
                <GroupRow
                  icon="arrow.triangle.merge"
                  title="Into"
                  detail={base}
                  chevron
                />
              </ContextMenuRow>
            </GroupSection>

            <GroupSection
              header="Title and Description"
              trailing={
                writing ? (
                  <ActivityIndicator size="small" />
                ) : (
                  <Text
                    style={styles.headerAction}
                    onPress={() => write(base)}
                    accessibilityRole="button"
                  >
                    Write Again
                  </Text>
                )
              }
              footer="Smith writes them from the commits. Edit them before you create."
            >
              <TextInput
                value={title}
                onChangeText={setTitle}
                placeholder="Title"
                placeholderTextColor={colors.tertiaryLabel}
                style={styles.title}
                editable={!writing}
                accessibilityLabel="Title"
              />
              <View style={styles.separator} />
              <TextInput
                value={body}
                onChangeText={setBody}
                placeholder="Description"
                placeholderTextColor={colors.tertiaryLabel}
                multiline
                style={styles.body}
                editable={!writing}
                accessibilityLabel="Description"
              />
            </GroupSection>

            <GroupSection>
              <GroupRow
                icon="pencil.circle"
                title="Draft"
                accessory={<Switch value={draft} onValueChange={setDraft} />}
              />
            </GroupSection>
          </>
        )}
      </KeyboardAwareScrollView>
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  center: { alignItems: "center", gap: 10, marginTop: 60 },
  note: { ...type.footnote, color: colors.secondaryLabel },
  error: {
    ...type.footnote,
    color: colors.red,
    textAlign: "center",
    margin: 32,
  },
  headerAction: { ...type.footnote, color: colors.tint, fontWeight: "600" },
  title: {
    ...type.body,
    fontWeight: "600",
    color: colors.label,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.separator,
    marginLeft: 16,
  },
  body: {
    ...type.body,
    color: colors.label,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    minHeight: 180,
    textAlignVertical: "top",
  },
})
