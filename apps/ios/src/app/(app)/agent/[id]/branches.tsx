/**
 * The branches of the agent's repository: switch to a local branch, check
 * out a remote branch (a local branch that tracks it), or make a new one.
 */
import * as Haptics from "@/lib/haptics"
import { router, Stack } from "expo-router"
import { useMemo, useState } from "react"
import {
  ActivityIndicator,
  Alert,
  FlatList,
  StyleSheet,
  Text,
  View,
} from "react-native"

import { useLoad, useWorkspace, type GitBranch } from "@/lib/workspace"
import { GroupListRow, GroupRow } from "@/ui/grouped"
import { colors, type } from "@/ui/theme"

type Row =
  | { type: "header"; title: string }
  | {
      type: "branch"
      branch: GitBranch
      remote: boolean
      first: boolean
      last: boolean
    }

export default function BranchesScreen() {
  const { api } = useWorkspace()
  const [query, setQuery] = useState("")
  const [busy, setBusy] = useState(false)
  const changes = useLoad(() => api.changes("branches"), [api])

  const local = changes.data?.localBranches ?? []
  const remote = changes.data?.remoteBranches ?? []
  const localNames = new Set(local.map((branch) => branch.name))

  const rows = useMemo(() => {
    const match = (branch: GitBranch) =>
      branch.name.toLowerCase().includes(query.toLowerCase())
    const section = (
      title: string,
      branches: GitBranch[],
      isRemote: boolean
    ) => {
      const shown = branches.filter(match)
      if (shown.length === 0) return []
      return [
        { type: "header" as const, title },
        ...shown.map((branch, index) => ({
          type: "branch" as const,
          branch,
          remote: isRemote,
          first: index === 0,
          last: index === shown.length - 1,
        })),
      ]
    }
    return [
      ...section("Local", local, false),
      ...section("Remote", remote, true),
    ] as Row[]
  }, [local, remote, query])

  const checkout = async (
    branch: string,
    options: { create?: boolean; startPoint?: string; track?: boolean } = {}
  ) => {
    setBusy(true)
    try {
      await api.checkout(branch, options)
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      router.back()
    } catch (reason) {
      Alert.alert(
        "Could not switch the branch",
        reason instanceof Error ? reason.message : String(reason)
      )
    } finally {
      setBusy(false)
    }
  }

  const choose = (branch: GitBranch, isRemote: boolean) => {
    if (branch.current) return
    if (!isRemote) {
      void checkout(branch.name)
      return
    }
    // origin/feature → a local "feature" that tracks it.
    const localName = branch.name.split("/").slice(1).join("/") || branch.name
    if (localNames.has(localName)) void checkout(localName)
    else
      void checkout(localName, {
        create: true,
        startPoint: branch.name,
        track: true,
      })
  }

  const create = () =>
    Alert.prompt("New Branch", "From the current commit.", (name) => {
      if (name?.trim()) void checkout(name.trim(), { create: true })
    })

  return (
    <>
      <Stack.Screen options={{ title: "Branches" }} />
      <Stack.SearchBar
        autoCapitalize="none"
        placeholder="Search Branches"
        onChangeText={(event) => setQuery(event.nativeEvent.text)}
        onCancelButtonPress={() => setQuery("")}
      />
      <Stack.Toolbar placement="right">
        {busy ? (
          <Stack.Toolbar.View>
            <ActivityIndicator />
          </Stack.Toolbar.View>
        ) : null}
        <Stack.Toolbar.Button
          icon="plus"
          accessibilityLabel="New Branch"
          onPress={create}
        />
      </Stack.Toolbar>
      {!changes.data ? (
        <View style={styles.center}>
          {changes.error ? (
            <Text style={styles.error}>{changes.error}</Text>
          ) : (
            <ActivityIndicator />
          )}
        </View>
      ) : (
        <FlatList
          style={styles.list}
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          data={rows}
          keyExtractor={(row) =>
            row.type === "header"
              ? `h:${row.title}`
              : `${row.remote}:${row.branch.name}`
          }
          renderItem={({ item }) =>
            item.type === "header" ? (
              <Text style={styles.header}>{item.title.toUpperCase()}</Text>
            ) : (
              <GroupListRow first={item.first} last={item.last}>
                <GroupRow
                  icon={
                    item.branch.current
                      ? "checkmark"
                      : item.remote
                        ? "cloud"
                        : "arrow.triangle.branch"
                  }
                  iconColor={
                    item.branch.current ? colors.tint : colors.secondaryLabel
                  }
                  title={item.branch.name}
                  subtitle={[item.branch.subject, item.branch.relativeDate]
                    .filter(Boolean)
                    .join(" · ")}
                  subtitleLines={1}
                  {...(item.branch.ahead || item.branch.behind
                    ? {
                        detail: [
                          item.branch.ahead ? `↑${item.branch.ahead}` : "",
                          item.branch.behind ? `↓${item.branch.behind}` : "",
                        ]
                          .filter(Boolean)
                          .join(" "),
                      }
                    : {})}
                  onPress={() => choose(item.branch, item.remote)}
                  accessibilityLabel={`${item.branch.name}${item.branch.current ? ", current" : ""}`}
                />
              </GroupListRow>
            )
          }
        />
      )}
    </>
  )
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.groupedBackground },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.groupedBackground,
  },
  header: {
    ...type.footnote,
    color: colors.secondaryLabel,
    marginHorizontal: 36,
    marginTop: 22,
    marginBottom: -10,
  },
  error: {
    ...type.footnote,
    color: colors.red,
    marginHorizontal: 32,
    textAlign: "center",
  },
})
