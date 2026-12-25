// What a person does with pull requests, through `gh` on the agent's machine.
import { explain as explainGit } from "../history/status.ts"
import type { Pull, PullAct, PullDraft } from "./contract.ts"
import { account, origin, repository } from "./issues.ts"
import type { Run } from "./run.ts"

/** Something GitHub or the working copy does not allow, in words. */
export class Refused extends Error {}
function refuse(why: string): never {
  throw new Refused(why)
}

const said: [RegExp, string][] = [
  [
    /auth login|HTTP 401|Bad credentials/i,
    "GitHub CLI is not signed in on this machine. Run gh auth login in a terminal there.",
  ],
  [
    /Head branch was modified|expected head|HTTP 409/i,
    "The pull request has new commits. Look at them, then try again.",
  ],
  [
    /Can not approve your own|cannot approve your own/i,
    "You can't approve your own pull request.",
  ],
  [
    /Can not request changes on your own/i,
    "You can't request changes on your own pull request.",
  ],
  [/No commits between/i, "The branch has no commits the base doesn't have."],
  [/already exists for/i, "This branch already has a pull request."],
  [
    /rate limit/i,
    "GitHub's rate limit is reached. Try again in a few minutes.",
  ],
  [
    /Resource not accessible|must have (admin|write|push)|HTTP 403/i,
    "Your GitHub account may not do that in this repository.",
  ],
]
/** Why GitHub refused. Its own words where these don't know them. */
export function explainGitHub(output: string) {
  for (const [pattern, words] of said) if (pattern.test(output)) return words
  const found = [
    ...output.matchAll(/"message":\s*"((?:[^"\\]|\\.)*)"/g),
  ].flatMap(([, text]) => {
    try {
      return [String(JSON.parse(`"${text}"`))]
    } catch {
      return []
    }
  })
  const line =
    // The general message is first, what is wrong after it.
    found.filter((text) => text !== "Validation Failed").join(" ") ||
    /^gh: (.+)$/m.exec(output)?.[1] ||
    ""
  const clean = line
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .trim()
    .slice(0, 300)
  return clean
    ? `GitHub: ${clean}`
    : "GitHub did not confirm this. Look at it on GitHub before trying again."
}

const gh = ["gh", "api", "--hostname", "github.com"]
async function api(
  run: Run,
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  fields: Record<string, string | boolean> = {},
  timeout = 60_000
): Promise<Record<string, unknown>> {
  const argv = [...gh, "--method", method, path]
  // `--raw-field` is literal. `--field` would read files and placeholders.
  for (const [key, value] of Object.entries(fields))
    argv.push(
      typeof value === "boolean" ? "--field" : "--raw-field",
      `${key}=${value}`
    )
  const answer = await run(argv, timeout)
  if (!answer.ok) refuse(explainGitHub(answer.said))
  if (!answer.out.trim()) return {}
  return JSON.parse(answer.out)
}
async function graphql(
  run: Run,
  query: string,
  fields: Record<string, string | number> = {},
  timeout = 30_000
): Promise<Record<string, any>> {
  const argv = [...gh, "graphql", "--raw-field", `query=${query.trim()}`]
  for (const [key, value] of Object.entries(fields))
    argv.push(
      typeof value === "number" ? "--field" : "--raw-field",
      `${key}=${value}`
    )
  const answer = await run(argv, timeout)
  if (!answer.ok) refuse(explainGitHub(answer.said))
  const parsed = JSON.parse(answer.out)
  if (parsed.errors?.length) refuse(explainGitHub(answer.out))
  return parsed.data ?? {}
}
/**
 * Text inside a GraphQL document. `gh` can't pass a list of comments as
 * fields: it puts numbers after all text, on another comment. JSON's escapes
 * are GraphQL's.
 */
const literal = (text: string) => JSON.stringify(text.toWellFormed())

const methods = { SQUASH: "squash", MERGE: "merge", REBASE: "rebase" } as const
const readQuery = `query($owner: String!, $repo: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $repo) {
    id mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed
    labels(first:100) { nodes { name } }
    viewerDefaultMergeMethod viewerPermission isArchived
    defaultBranchRef { name }
    pullRequest(number: $number) {
      id state isDraft mergeable mergeStateStatus viewerCanMergeAsAdmin
      viewerDidAuthor viewerCanUpdate title body headRefName headRefOid
      baseRefName isCrossRepository headRef { name target { oid } }
      autoMergeRequest { mergeMethod } viewerCanEnableAutoMerge viewerCanDisableAutoMerge
      viewerCanLabel labels(first:100) { nodes { name } }
      suggestedReviewers { reviewer { login } }
      reviewRequests(first:100) { nodes { requestedReviewer {
        ... on User { login } ... on Team { slug organization { login } }
      } } }
      viewerMergeHeadlineText(mergeType: SQUASH)
      viewerMergeBodyText(mergeType: SQUASH)
      reviewThreads(last: 50) { nodes {
        id isResolved isOutdated path line originalLine
        comments(first: 30) { nodes { author { login } body createdAt diffHunk } }
      } }
      commits(last: 1) { nodes { commit { statusCheckRollup {
        contexts(first: 100) { nodes { ... on CheckRun {
          conclusion checkSuite { workflowRun { databaseId } }
        } } }
      } } } }
    }
  }
}`
const nodes = (value: any): any[] =>
  Array.isArray(value?.nodes) ? value.nodes.filter(Boolean) : []
const text = (value: unknown, max = 256) => {
  const clean =
    typeof value === "string"
      ? value.replace(/[\p{Cc}\p{Cf}]/gu, (c) =>
          c === "\n" || c === "\t" ? c : ""
        )
      : ""
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}
const failed = new Set(["FAILURE", "CANCELLED", "TIMED_OUT", "STARTUP_FAILURE"])

export function parsePull(data: Record<string, any>): Pull {
  const repo = data.repository
  const pr = repo?.pullRequest
  if (!pr) refuse("GitHub can't find this pull request.")
  const allowed = [
    ...(repo.squashMergeAllowed ? (["squash"] as const) : []),
    ...(repo.mergeCommitAllowed ? (["merge"] as const) : []),
    ...(repo.rebaseMergeAllowed ? (["rebase"] as const) : []),
  ]
  const preferred =
    methods[repo.viewerDefaultMergeMethod as keyof typeof methods]
  const contexts = nodes(
    nodes(pr.commits)[0]?.commit?.statusCheckRollup?.contexts
  )
  const runs = contexts
    .filter((check) => failed.has(check.conclusion))
    .map((check) => check.checkSuite?.workflowRun?.databaseId)
    .filter((id) => Number.isSafeInteger(id) && id > 0)
  return {
    account: text(data.viewer?.login, 100),
    id: text(pr.id, 200),
    state:
      pr.state === "MERGED"
        ? "merged"
        : pr.state === "OPEN"
          ? "open"
          : "closed",
    draft: pr.isDraft === true,
    mine: pr.viewerDidAuthor === true,
    canUpdate: pr.viewerCanUpdate === true && repo.isArchived !== true,
    canWrite:
      ["ADMIN", "MAINTAIN", "WRITE"].includes(repo.viewerPermission) &&
      repo.isArchived !== true,
    canForce: pr.viewerCanMergeAsAdmin === true,
    canLabel: pr.viewerCanLabel === true && !repo.isArchived,
    labels: nodes(pr.labels)
      .map((item) => text(item.name, 100))
      .filter(Boolean),
    available: nodes(repo.labels)
      .map((item) => text(item.name, 100))
      .filter(Boolean),
    reviewers: nodes(pr.reviewRequests)
      .map((item) => item.requestedReviewer)
      .map((item) =>
        item?.slug && item.organization?.login
          ? `${item.organization.login}/${item.slug}`
          : text(item?.login, 100)
      )
      .filter(Boolean),
    suggested: (Array.isArray(pr.suggestedReviewers)
      ? pr.suggestedReviewers
      : []
    )
      .map((item: any) => text(item?.reviewer?.login, 100))
      .filter(Boolean),
    ...(pr.autoMergeRequest
      ? {
          auto: methods[
            pr.autoMergeRequest.mergeMethod as keyof typeof methods
          ],
        }
      : {}),
    canEnable: pr.viewerCanEnableAutoMerge === true && !repo.isArchived,
    canDisable: pr.viewerCanDisableAutoMerge === true && !repo.isArchived,
    repositoryId: text(repo.id, 200),
    removable:
      !!repo.id &&
      !!repo.defaultBranchRef?.name &&
      pr.isCrossRepository === false &&
      !!pr.headRefName &&
      pr.headRefName === text(pr.headRefName, 250) &&
      pr.headRefName !== pr.baseRefName &&
      pr.headRefName !== repo.defaultBranchRef.name &&
      pr.headRef?.name === pr.headRefName &&
      pr.headRef.target?.oid === pr.headRefOid &&
      /^[0-9a-f]{40}$/.test(pr.headRefOid),
    title: text(pr.title),
    body: text(pr.body, 60_000),
    head: text(pr.headRefName),
    oid: /^[0-9a-f]{40}$/.test(pr.headRefOid) ? pr.headRefOid : "",
    base: text(pr.baseRefName),
    fork: pr.isCrossRepository === true,
    local:
      pr.isCrossRepository || pr.headRefName === repo.defaultBranchRef?.name
        ? "fork"
        : "same",
    conflicts: pr.mergeable === "CONFLICTING",
    merge: text(pr.mergeStateStatus, 32) || "UNKNOWN",
    methods: allowed,
    method: allowed.includes(preferred) ? preferred : (allowed[0] ?? "merge"),
    squash: {
      title: text(pr.viewerMergeHeadlineText),
      body: text(pr.viewerMergeBodyText, 20_000),
    },
    failedRuns: [...new Set<number>(runs)].slice(0, 20),
    threads: nodes(pr.reviewThreads).map((thread) => ({
      id: text(thread.id, 200),
      resolved: thread.isResolved === true,
      outdated: thread.isOutdated === true,
      path: text(thread.path, 1024),
      line: Number(thread.line ?? thread.originalLine) || 0,
      hunk: text(nodes(thread.comments)[0]?.diffHunk, 100_000)
        .split("\n")
        .slice(-4)
        .join("\n")
        .slice(-2000),
      comments: nodes(thread.comments).map((comment) => ({
        author: text(comment.author?.login, 100),
        at: text(comment.createdAt, 64),
        body: text(comment.body, 8000),
      })),
    })),
  }
}

async function sameRepo(run: Run, repo: string) {
  if (repository((await run(origin)).out) !== repo)
    refuse("This folder's origin is another repository now. Refresh.")
}
export async function readPull(run: Run, repo: string, number: number) {
  await sameRepo(run, repo)
  const [owner, name] = repo.split("/") as [string, string]
  return parsePull(await graphql(run, readQuery, { owner, repo: name, number }))
}

const lines = (value: string) => value.split(/\r?\n/).filter(Boolean)
/** What a new pull request of the branch checked out here would be. */
export async function draftPull(run: Run): Promise<PullDraft> {
  const repo = repository((await run(origin)).out)
  if (!repo) refuse("This folder's origin is not a github.com repository.")
  const [owner, name] = repo.split("/") as [string, string]
  const branch = (
    await run(["git", "symbolic-ref", "--quiet", "--short", "HEAD"])
  ).out.trim()
  const [upstream, refs, data] = await Promise.all([
    run(["git", "rev-list", "--left-right", "--count", "@{upstream}...HEAD"]),
    run([
      "git",
      "for-each-ref",
      "--sort=-committerdate",
      "--count=300",
      "--format=%(refname:strip=3)",
      "refs/remotes/origin/",
    ]),
    graphql(
      run,
      `
        query ($owner: String!, $repo: String!, $branch: String!) {
          viewer {
            login
          }
          repository(owner: $owner, name: $repo) {
            isArchived
            defaultBranchRef {
              name
            }
            pullRequests(headRefName: $branch, states: OPEN, first: 5) {
              nodes {
                number
                title
                isDraft
                isCrossRepository
              }
            }
          }
        }
      `,
      { owner, repo: name, branch }
    ),
  ])
  const base = text(data.repository?.defaultBranchRef?.name)
  const [behind, ahead] = upstream.out.trim().split(/\s+/).map(Number)
  const open = nodes(data.repository?.pullRequests).find(
    (pr) => !pr.isCrossRepository
  )
  const push = !upstream.ok ? "publish" : ahead ? "push" : "none"
  const reason = !branch
    ? "No branch is checked out."
    : branch === base
      ? `${branch} is the default branch. Create a branch first.`
      : data.repository?.isArchived
        ? "This repository is archived."
        : upstream.ok && behind
          ? "The remote has commits that are not here yet. Pull first."
          : ""
  return {
    repo,
    account: text(data.viewer?.login, 100),
    branch,
    base,
    bases: [
      ...new Set(
        [base, ...lines(refs.out)].filter(
          (ref) => ref && ref !== "HEAD" && ref !== branch
        )
      ),
    ],
    push,
    ...(open
      ? {
          open: {
            number: Number(open.number),
            title: text(open.title),
            draft: open.isDraft === true,
          },
        }
      : {}),
    reason,
  }
}

/** Local branch for a pull request, never over the default branch. */
export const localBranch = (
  number: number,
  pull: Pick<Pull, "head" | "local">
) =>
  pull.local === "same"
    ? pull.head
    : `pr-${number}-${pull.head}`.replace(/[^A-Za-z0-9._/-]+/g, "-")

export function reviewMutation(act: Extract<PullAct, { kind: "review" }>) {
  const threads = act.comments
    .map(({ path, line, side, from, body }) =>
      [
        `{path: ${literal(path)}, line: ${line}, side: ${side}`,
        ...(from !== undefined && from < line
          ? [`startLine: ${from}, startSide: ${side}`]
          : []),
        `body: ${literal(body)}}`,
      ].join(", ")
    )
    .join(", ")
  return `mutation { addPullRequestReview(input: {pullRequestId: ${literal(act.id)}, commitOID: ${literal(act.oid)}, event: ${act.event}, body: ${literal(act.body)}, threads: [${threads}]}) { pullRequestReview { id } } }`
}

// A branch may have received new work since the merge. A REST DELETE by
// name cannot check that; updateRefs compares the old oid in the same write.
async function deleteBranch(run: Run, pull: Pull) {
  const result = await graphql(
    run,
    `
      mutation ($repo: ID!, $ref: GitRefname!, $oid: GitObjectID!) {
        updateRefs(
          input: {
            repositoryId: $repo
            refUpdates: [
              {
                name: $ref
                beforeOid: $oid
                afterOid: "0000000000000000000000000000000000000000"
              }
            ]
          }
        ) {
          clientMutationId
        }
      }
    `,
    { repo: pull.repositoryId, ref: `refs/heads/${pull.head}`, oid: pull.oid }
  )
  if (!result.updateRefs) refuse(explainGitHub(""))
  return `Deleted ${pull.head} on GitHub.`
}

export async function actOnPull(
  run: Run,
  repo: string,
  actor: string,
  act: PullAct,
  hooks: {
    /** Whether the person still may, asked right before anything changes. */
    may: () => Promise<void>
    push: () => Promise<unknown>
  }
): Promise<{ text: string; number?: number }> {
  await sameRepo(run, repo)
  const capture = async (argv: string[]) => (await run(argv)).out
  if (!actor || (await account(capture)) !== actor)
    refuse(
      "GitHub CLI is signed in as someone else now. Refresh, then try again."
    )
  await hooks.may()
  const pulls = `repos/${repo}/pulls`
  switch (act.kind) {
    case "create": {
      const now = await draftPull(run)
      if (now.reason) refuse(now.reason)
      if (now.open) refuse(`This branch already has #${now.open.number}.`)
      if (now.branch !== act.branch)
        refuse("Another branch is checked out now. Look again.")
      if (now.push !== "none") await hooks.push()
      const made = await api(run, "POST", pulls, {
        title: act.title.trim(),
        body: act.body,
        head: act.branch,
        base: act.base,
        draft: act.draft,
      })
      const number = Number(made.number)
      if (!Number.isSafeInteger(number) || number < 1) refuse(explainGitHub(""))
      return { text: `Created #${number}.`, number }
    }
    case "comment":
      await api(run, "POST", `repos/${repo}/issues/${act.number}/comments`, {
        body: act.body,
      })
      return { text: "Comment posted." }
    case "review": {
      if (act.event !== "APPROVE" && !act.body.trim() && !act.comments.length)
        refuse("Write something, or comment on a line first.")
      const pull = await readPull(run, repo, act.number)
      if (pull.id !== act.id) refuse("This is another pull request now.")
      if (pull.oid !== act.oid)
        refuse(
          "The pull request has new commits. Look at them, then try again."
        )
      await graphql(run, reviewMutation(act), {}, 60_000)
      return {
        text:
          act.event === "APPROVE"
            ? "Approved."
            : act.event === "REQUEST_CHANGES"
              ? "Changes requested."
              : "Review posted.",
      }
    }
    case "reply":
      await graphql(
        run,
        `
          mutation ($thread: ID!, $body: String!) {
            addPullRequestReviewThreadReply(
              input: { pullRequestReviewThreadId: $thread, body: $body }
            ) {
              comment {
                id
              }
            }
          }
        `,
        { thread: act.thread, body: act.body }
      )
      return { text: "Reply posted." }
    case "resolve": {
      const name = act.resolved
        ? "resolveReviewThread"
        : "unresolveReviewThread"
      await graphql(
        run,
        `mutation($thread: ID!) { ${name}(input: {threadId: $thread}) { thread { isResolved } } }`,
        { thread: act.thread }
      )
      return { text: act.resolved ? "Resolved." : "Open again." }
    }
    case "edit": {
      const pull = await readPull(run, repo, act.number)
      const reviewer = act.field === "reviewer"
      if (
        reviewer
          ? pull.state !== "open" || !(pull.canWrite || pull.canUpdate)
          : !pull.canLabel
      )
        refuse("You can't change that on this pull request.")
      const value = act.value.trim()
      if (!value || /[,\p{Cc}\p{Cf}]/u.test(value))
        refuse("Enter one name without commas.")
      if (
        reviewer &&
        !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)?$/.test(
          value
        )
      )
        refuse("Use a GitHub login or organization/team.")
      if (
        reviewer &&
        value.includes("/") &&
        value.split("/")[0]!.toLowerCase() !== repo.split("/")[0]!.toLowerCase()
      )
        refuse("Use a team from this repository’s organization.")
      await hooks.may()
      const flag = `--${act.remove ? "remove" : "add"}-${act.field}`
      const answer = await run(
        [
          "gh",
          "pr",
          "edit",
          String(act.number),
          "--repo",
          `github.com/${repo}`,
          `${flag}=${value}`,
        ],
        60000
      )
      if (!answer.ok) refuse(explainGitHub(answer.said))
      return {
        text: reviewer
          ? act.remove
            ? "Review request removed."
            : "Review requested."
          : act.remove
            ? "Label removed."
            : "Label added.",
      }
    }
    case "auto": {
      const pull = await readPull(run, repo, act.number)
      if (pull.oid !== act.oid)
        refuse("The pull request has new commits. Look again.")
      if (
        pull.state !== "open" ||
        (act.enable
          ? !pull.canEnable ||
            pull.auto ||
            pull.draft ||
            !pull.methods.includes(act.method)
          : !pull.canDisable || !pull.auto)
      )
        refuse("Auto-merge is not available now. Refresh the pull request.")
      await hooks.may()
      const name = act.enable
        ? "enablePullRequestAutoMerge"
        : "disablePullRequestAutoMerge"
      const result = await graphql(
        run,
        act.enable
          ? `mutation($id:ID!,$oid:GitObjectID!,$method:PullRequestMergeMethod!){enablePullRequestAutoMerge(input:{pullRequestId:$id,expectedHeadOid:$oid,mergeMethod:$method}){pullRequest{id}}}`
          : `mutation($id:ID!){disablePullRequestAutoMerge(input:{pullRequestId:$id}){pullRequest{id}}}`,
        act.enable
          ? { id: pull.id, oid: pull.oid, method: act.method.toUpperCase() }
          : { id: pull.id }
      )
      if (result[name]?.pullRequest?.id !== pull.id) refuse(explainGitHub(""))
      return {
        text: act.enable ? "Auto-merge enabled." : "Auto-merge disabled.",
      }
    }
    case "deleteBranch": {
      const pull = await readPull(run, repo, act.number)
      if (
        pull.state !== "merged" ||
        !pull.canWrite ||
        !pull.removable ||
        pull.head !== act.head ||
        pull.oid !== act.oid
      )
        refuse(
          "The merged branch is unavailable or has changed. Refresh the pull request."
        )
      await hooks.may()
      return { text: await deleteBranch(run, pull) }
    }
    case "merge": {
      const pull = await readPull(run, repo, act.number)
      if (pull.state !== "open") refuse("This pull request is not open.")
      if (pull.draft) refuse("This is still a draft.")
      if (pull.conflicts) refuse("It has conflicts with the base branch.")
      if (pull.oid !== act.oid)
        refuse(
          "The pull request has new commits. Look at them, then try again."
        )
      if (!pull.methods.includes(act.method))
        refuse(`This repository does not allow a ${act.method} merge.`)
      if (pull.merge === "BLOCKED" && !(act.force && pull.canForce))
        refuse("Reviews or checks this repository requires are missing.")
      const done = await api(
        run,
        "PUT",
        `${pulls}/${act.number}/merge`,
        {
          merge_method: act.method,
          sha: act.oid,
          ...(act.method === "rebase"
            ? {}
            : {
                ...(act.title.trim() ? { commit_title: act.title.trim() } : {}),
                commit_message: act.body,
              }),
        },
        120_000
      )
      if (done.merged !== true) refuse(explainGitHub(""))
      const merged = `Merged #${act.number} into ${pull.base}.`
      if (!act.remove || !pull.removable) return { text: merged }
      try {
        const current = await readPull(run, repo, act.number)
        if (
          !current.removable ||
          current.state !== "merged" ||
          !current.canWrite ||
          current.head !== pull.head ||
          current.oid !== pull.oid ||
          current.repositoryId !== pull.repositoryId
        )
          return {
            text: `${merged} Check the branch on GitHub before deleting it.`,
          }
        await hooks.may()
        return { text: `${merged} ${await deleteBranch(run, current)}` }
      } catch {
        return {
          text: `${merged} Could not confirm branch deletion. Check GitHub.`,
        }
      }
    }
    case "draft":
      await graphql(
        run,
        act.draft
          ? `mutation($id: ID!) { convertPullRequestToDraft(input: {pullRequestId: $id}) { pullRequest { id } } }`
          : `mutation($id: ID!) { markPullRequestReadyForReview(input: {pullRequestId: $id}) { pullRequest { id } } }`,
        { id: act.id }
      )
      return { text: act.draft ? "Now a draft." : "Ready for review." }
    case "state":
      await api(run, "PATCH", `${pulls}/${act.number}`, {
        state: act.open ? "open" : "closed",
      })
      return { text: act.open ? "Opened again." : "Closed." }
    case "update":
      await api(run, "PUT", `${pulls}/${act.number}/update-branch`, {
        expected_head_sha: act.oid,
      })
      return { text: "GitHub is updating the branch." }
    case "rerun": {
      for (const id of act.runs)
        await api(
          run,
          "POST",
          `repos/${repo}/actions/runs/${id}/${act.all ? "rerun" : "rerun-failed-jobs"}`
        )
      return {
        text: act.all ? "Running again." : "Running the failed jobs again.",
      }
    }
    case "cancel":
      await api(run, "POST", `repos/${repo}/actions/runs/${act.run}/cancel`)
      return { text: "Cancelling." }
    case "checkout": {
      const status = await run([
        "git",
        "status",
        "--porcelain",
        "--untracked-files=no",
      ])
      if (!status.ok) refuse(explainGit(status.said))
      if (status.out.trim())
        refuse("There are changes here. Commit or discard them first.")
      const pull = await readPull(run, repo, act.number)
      const branch = localBranch(act.number, pull)
      const done = await run(
        [
          "gh",
          "pr",
          "checkout",
          String(act.number),
          "--repo",
          `github.com/${repo}`,
          "--branch",
          branch,
        ],
        120_000
      )
      if (!done.ok) refuse(explainGit(done.said))
      return { text: `Now on ${branch}.` }
    }
  }
}

const logLimit = 60_000
/** The end of a job's log, without the job, step and time before each line. */
export function readableLog(output: string) {
  const lines = output
    .replace(/\u001b\[[0-9;]*m/g, "")
    .replace(/^\ufeff/gm, "")
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^[^\t]*\t[^\t]*\t/, "")
        .replace(/^\ufeff?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, "")
        .replace(/^##\[(?:group|endgroup|command|debug)\]/, "")
    )
  const text = lines.slice(-400).join("\n").trim()
  const kept = text.slice(-logLimit)
  return { text: kept, cut: lines.length > 400 || kept.length < text.length }
}
export async function jobLog(
  run: Run,
  repo: string,
  job: number,
  failed: boolean
) {
  await sameRepo(run, repo)
  const answer = await run(
    [
      "gh",
      "run",
      "view",
      "--job",
      String(job),
      "--repo",
      `github.com/${repo}`,
      failed ? "--log-failed" : "--log",
    ],
    60_000
  )
  if (!answer.ok)
    refuse(
      /still in progress/i.test(answer.said)
        ? "The log is there once the run is done."
        : explainGitHub(answer.said)
    )
  return readableLog(answer.out)
}
