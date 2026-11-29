/**
 * GitHub for the agent's repository (the web's GitHub tab): pull requests,
 * issues, and Actions runs. A row opens its detail.
 */
import { router, Stack } from "expo-router"
import { SymbolView, type SFSymbol } from "expo-symbols"
import { useEffect, useState } from "react"
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Linking,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native"

import { relativeTime } from "@/lib/format"
import {
  resultIcon,
  useGithub,
  type GhIssueSummary,
  type GhPrSummary,
  type GhRun,
} from "@/lib/github"
import { useLoad } from "@/lib/workspace"
import { GroupListRow, GroupRow } from "@/ui/grouped"
import { Segmented } from "@/ui/segmented"
import { colors, type } from "@/ui/theme"

type Tab = "prs" | "issues" | "runs"
type PrFilter = "open" | "mine" | "review"
type IssueState = "open" | "closed" | "all"

const PR_FILTERS: Record<PrFilter, string> = {
  open: "Open",
  mine: "Mine",
  review: "Review Requested",
}

const ISSUE_STATES: Record<IssueState, string> = {
  open: "Open",
  closed: "Closed",
  all: "All",
}

function prIcon(pr: GhPrSummary): { icon: SFSymbol; color: unknown } {
  if (pr.state === "MERGED")
    return { icon: "arrow.triangle.merge", color: colors.indigo }
  if (pr.state === "CLOSED") return { icon: "xmark.circle", color: colors.red }
  if (pr.isDraft) return { icon: "arrow.triangle.pull", color: colors.gray }
  return { icon: "arrow.triangle.pull", color: colors.green }
}

function checksText(pr: GhPrSummary) {
  const checks = pr.checks
  if (!checks || checks.state === "none") return ""
  if (checks.failed) return `✕ ${checks.failed} failed`
  if (checks.pending) return `◷ ${checks.pending} running`
  return `✓ ${checks.passed}`
}

function useDebounced<T>(value: T, ms = 350) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return debounced
}

export default function GithubScreen() {
  const { agentPath, cwd, api } = useGithub()
  const [tab, setTab] = useState<Tab>("prs")
  const [prFilter, setPrFilter] = useState<PrFilter>("open")
  const [issueState, setIssueState] = useState<IssueState>("open")
  const [search, setSearch] = useState("")
  const query = useDebounced(search.trim())
  const [refreshing, setRefreshing] = useState(false)

  const repo = useLoad(() => api.repo(), [api])
  const prs = useLoad(
    () => (tab === "prs" ? api.prs(prFilter, query) : Promise.resolve([])),
    [api, tab, prFilter, query]
  )
  const issues = useLoad(
    () =>
      tab === "issues" ? api.issues(issueState, query) : Promise.resolve([]),
    [api, tab, issueState, query]
  )
  const runs = useLoad(
    () => (tab === "runs" ? api.runs() : Promise.resolve([])),
    [api, tab]
  )
  const current = tab === "prs" ? prs : tab === "issues" ? issues : runs

  const open = (pathname: "pr" | "issue" | "run", id: number, title: string) =>
    router.push({
      pathname: `/agent/[id]/${pathname}`,
      params: { id: agentPath, cwd, number: String(id), title },
    })

  const newIssue = () =>
    Alert.prompt("New Issue", "The title of the issue.", (title) => {
      if (!title?.trim()) return
      void api
        .createIssue(title.trim(), "")
        .then((result) => {
          issues.reload()
          open("issue", result.issue.number, title.trim())
        })
        .catch((reason: unknown) =>
          Alert.alert(
            "Could not create the issue",
            reason instanceof Error ? reason.message : String(reason)
          )
        )
    })

  if (repo.data && !repo.data.available)
    return (
      <View style={styles.center}>
        <Stack.Screen options={{ title: "GitHub" }} />
        <SymbolView
          name="network.slash"
          size={44}
          tintColor={colors.tertiaryLabel}
        />
        <Text style={styles.empty}>
          {repo.data.reason ??
            "This folder has no GitHub repository, or gh is not signed in on the Mac."}
        </Text>
      </View>
    )

  const header = (
    <View style={styles.header}>
      <Segmented
        options={[
          { value: "prs", label: "Pull Requests" },
          { value: "issues", label: "Issues" },
          { value: "runs", label: "Actions" },
        ]}
        value={tab}
        onChange={(value) => {
          setTab(value)
          setSearch("")
        }}
      />
      {tab === "prs" ? (
        <Text style={styles.filterNote}>{PR_FILTERS[prFilter]}</Text>
      ) : tab === "issues" ? (
        <Text style={styles.filterNote}>{ISSUE_STATES[issueState]}</Text>
      ) : null}
    </View>
  )

  const prRow = (pr: GhPrSummary, index: number, count: number) => {
    const icon = prIcon(pr)
    return (
      <GroupListRow
        key={pr.number}
        first={index === 0}
        last={index === count - 1}
      >
        <GroupRow
          icon={icon.icon}
          iconColor={icon.color as never}
          title={pr.title}
          titleLines={2}
          subtitle={[
            `#${pr.number}`,
            pr.author,
            relativeTime(pr.updatedAt),
            checksText(pr),
            pr.reviewDecision === "APPROVED"
              ? "Approved"
              : pr.reviewDecision === "CHANGES_REQUESTED"
                ? "Changes requested"
                : "",
          ]
            .filter(Boolean)
            .join(" · ")}
          {...(pr.commentCount ? { detail: `💬 ${pr.commentCount}` } : {})}
          chevron
          onPress={() => open("pr", pr.number, pr.title)}
        />
      </GroupListRow>
    )
  }

  const issueRow = (issue: GhIssueSummary, index: number, count: number) => (
    <GroupListRow
      key={issue.number}
      first={index === 0}
      last={index === count - 1}
    >
      <GroupRow
        icon={
          issue.state === "OPEN" ? "smallcircle.circle" : "checkmark.circle"
        }
        iconColor={issue.state === "OPEN" ? colors.green : colors.indigo}
        title={issue.title}
        titleLines={2}
        subtitle={[
          `#${issue.number}`,
          issue.author,
          relativeTime(issue.updatedAt),
          issue.labels.map((label) => label.name).join(", "),
        ]
          .filter(Boolean)
          .join(" · ")}
        {...(issue.commentCount ? { detail: `💬 ${issue.commentCount}` } : {})}
        chevron
        onPress={() => open("issue", issue.number, issue.title)}
      />
    </GroupListRow>
  )

  const runRow = (run: GhRun, index: number, count: number) => {
    const result = resultIcon(run.status, run.conclusion)
    return (
      <GroupListRow
        key={run.databaseId}
        first={index === 0}
        last={index === count - 1}
      >
        <GroupRow
          icon={result.icon}
          iconColor={result.color}
          title={run.displayTitle || run.name}
          titleLines={2}
          subtitle={[
            run.workflowName,
            run.headBranch,
            run.event,
            relativeTime(run.createdAt),
          ]
            .filter(Boolean)
            .join(" · ")}
          chevron
          onPress={() =>
            open("run", run.databaseId, run.displayTitle || run.name)
          }
        />
      </GroupListRow>
    )
  }

  const data = (current.data ?? []) as Array<
    GhPrSummary | GhIssueSummary | GhRun
  >

  return (
    <>
      <Stack.Screen
        options={{ title: repo.data?.nameWithOwner?.split("/")[1] ?? "GitHub" }}
      />
      {tab !== "runs" ? (
        <Stack.SearchBar
          autoCapitalize="none"
          placeholder={tab === "prs" ? "Search Pull Requests" : "Search Issues"}
          onChangeText={(event) => setSearch(event.nativeEvent.text)}
          onCancelButtonPress={() => setSearch("")}
        />
      ) : null}
      <Stack.Toolbar placement="right">
        {tab === "prs" ? (
          <Stack.Toolbar.Menu
            icon="line.3.horizontal.decrease.circle"
            accessibilityLabel="Filter"
          >
            {(Object.keys(PR_FILTERS) as PrFilter[]).map((filter) => (
              <Stack.Toolbar.MenuAction
                key={filter}
                isOn={prFilter === filter}
                onPress={() => setPrFilter(filter)}
              >
                {PR_FILTERS[filter]}
              </Stack.Toolbar.MenuAction>
            ))}
          </Stack.Toolbar.Menu>
        ) : tab === "issues" ? (
          <Stack.Toolbar.Menu
            icon="line.3.horizontal.decrease.circle"
            accessibilityLabel="Filter"
          >
            {(Object.keys(ISSUE_STATES) as IssueState[]).map((state) => (
              <Stack.Toolbar.MenuAction
                key={state}
                isOn={issueState === state}
                onPress={() => setIssueState(state)}
              >
                {ISSUE_STATES[state]}
              </Stack.Toolbar.MenuAction>
            ))}
          </Stack.Toolbar.Menu>
        ) : null}
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More">
          {tab === "prs" && repo.data?.viewerCanWrite !== false ? (
            <Stack.Toolbar.MenuAction
              icon="plus"
              onPress={() =>
                router.push({
                  pathname: "/agent/[id]/create-pr",
                  params: { id: agentPath, cwd },
                })
              }
            >
              Create Pull Request…
            </Stack.Toolbar.MenuAction>
          ) : null}
          {tab === "issues" && repo.data?.viewerCanWrite !== false ? (
            <Stack.Toolbar.MenuAction icon="plus" onPress={newIssue}>
              New Issue
            </Stack.Toolbar.MenuAction>
          ) : null}
          <Stack.Toolbar.MenuAction
            icon="safari"
            onPress={() => {
              if (repo.data?.url)
                void Linking.openURL(
                  `${repo.data.url}${tab === "prs" ? "/pulls" : tab === "issues" ? "/issues" : "/actions"}`
                )
            }}
          >
            Open on GitHub
          </Stack.Toolbar.MenuAction>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <FlatList
        style={styles.list}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        data={data}
        keyExtractor={(item) =>
          String("databaseId" in item ? item.databaseId : item.number)
        }
        ListHeaderComponent={header}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true)
              current.reload()
              setTimeout(() => setRefreshing(false), 600)
            }}
          />
        }
        ListEmptyComponent={
          current.loading ? (
            <ActivityIndicator style={{ marginTop: 40 }} />
          ) : current.error ? (
            <Text style={styles.error}>{current.error}</Text>
          ) : (
            <Text style={styles.empty}>
              {tab === "prs"
                ? "No pull requests."
                : tab === "issues"
                  ? "No issues."
                  : "No workflow runs."}
            </Text>
          )
        }
        renderItem={({ item, index }) =>
          tab === "prs"
            ? prRow(item as GhPrSummary, index, data.length)
            : tab === "issues"
              ? issueRow(item as GhIssueSummary, index, data.length)
              : runRow(item as GhRun, index, data.length)
        }
        ListFooterComponent={<View style={{ height: 40 }} />}
      />
    </>
  )
}

const styles = StyleSheet.create({
  list: { flex: 1, backgroundColor: colors.groupedBackground },
  header: { paddingHorizontal: 16, paddingTop: 8, gap: 6 },
  filterNote: {
    ...type.footnote,
    color: colors.secondaryLabel,
    marginHorizontal: 20,
    marginTop: 8,
    marginBottom: -8,
    textTransform: "uppercase",
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    paddingHorizontal: 32,
    backgroundColor: colors.groupedBackground,
  },
  empty: {
    ...type.subheadline,
    color: colors.secondaryLabel,
    textAlign: "center",
    marginTop: 40,
  },
  error: {
    ...type.footnote,
    color: colors.red,
    textAlign: "center",
    marginTop: 40,
    marginHorizontal: 32,
  },
})
