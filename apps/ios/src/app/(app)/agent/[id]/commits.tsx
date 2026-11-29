/**
 * Search the commits of the agent's repository, like the web's commit
 * search (`/api/git-commits-search`): by message, code (`git log -S`),
 * author, or file. A result opens the commit.
 */
import { router, Stack } from "expo-router"
import { useEffect, useState } from "react"
import { ActivityIndicator, ScrollView, StyleSheet, Text } from "react-native"

import { useWorkspace, type GitCommit } from "@/lib/workspace"
import { GroupRow, GroupSection } from "@/ui/grouped"
import { Segmented } from "@/ui/segmented"
import { colors, type } from "@/ui/theme"

type Mode = "message" | "code" | "author" | "file"

const MODES: Array<{ value: Mode; label: string }> = [
  { value: "message", label: "Message" },
  { value: "code", label: "Code" },
  { value: "author", label: "Author" },
  { value: "file", label: "File" },
]

export default function CommitSearchScreen() {
  const { agentPath, cwd, api } = useWorkspace()
  const [query, setQuery] = useState("")
  const [mode, setMode] = useState<Mode>("message")
  const [results, setResults] = useState<GitCommit[]>()
  const [error, setError] = useState<string>()
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const text = query.trim()
    if (!text) {
      setResults(undefined)
      setError(undefined)
      return
    }
    let cancelled = false
    setLoading(true)
    // Wait for a pause in typing: a code search reads the whole history.
    const timer = setTimeout(() => {
      api
        .searchCommits(mode, text)
        .then((commits) => {
          if (cancelled) return
          setResults(commits)
          setError(undefined)
        })
        .catch((reason: unknown) => {
          if (cancelled) return
          setError(reason instanceof Error ? reason.message : String(reason))
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }, 350)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [api, mode, query])

  return (
    <>
      <Stack.Screen options={{ title: "Search Commits" }} />
      <Stack.SearchBar
        autoCapitalize="none"
        autoFocus
        placeholder={
          mode === "code"
            ? "Text added or removed"
            : mode === "author"
              ? "Name or email"
              : mode === "file"
                ? "Path"
                : "Commit message"
        }
        onChangeText={(event) => setQuery(event.nativeEvent.text)}
        onCancelButtonPress={() => setQuery("")}
      />
      <ScrollView
        style={styles.screen}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
      >
        <Segmented
          options={MODES}
          value={mode}
          onChange={setMode}
          style={styles.modes}
        />
        {error ? <Text style={styles.message}>{error}</Text> : null}
        {loading && !results ? (
          <ActivityIndicator style={{ marginTop: 32 }} />
        ) : null}
        {!query.trim() ? (
          <Text style={styles.message}>
            Search the history of {cwd.split("/").pop() || "the project"}.
          </Text>
        ) : results && results.length === 0 && !loading ? (
          <Text style={styles.message}>No commits found.</Text>
        ) : null}
        {results && results.length > 0 ? (
          <GroupSection
            header={`${results.length === 50 ? "First 50" : results.length} ${
              results.length === 1 ? "Commit" : "Commits"
            }`}
          >
            {results.map((commit) => (
              <GroupRow
                key={commit.fullHash || commit.hash}
                icon="smallcircle.filled.circle"
                iconColor={colors.tertiaryLabel}
                title={commit.subject || commit.hash}
                subtitle={[commit.hash, commit.author, commit.relativeDate]
                  .filter(Boolean)
                  .join(" · ")}
                subtitleLines={1}
                chevron
                onPress={() =>
                  router.push({
                    pathname: "/agent/[id]/commit",
                    params: {
                      id: agentPath,
                      cwd,
                      commit: commit.fullHash || commit.hash,
                      subject: commit.subject,
                      author: commit.author,
                      date: commit.relativeDate,
                    },
                  })
                }
              />
            ))}
          </GroupSection>
        ) : null}
      </ScrollView>
    </>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  modes: { marginHorizontal: 16, marginTop: 8, marginBottom: 4 },
  message: {
    ...type.footnote,
    color: colors.secondaryLabel,
    textAlign: "center",
    marginTop: 24,
    marginHorizontal: 24,
  },
})
