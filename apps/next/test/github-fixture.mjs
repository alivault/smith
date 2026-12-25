// Test-only GitHub responses. Replace the command boundary in a disposable
// copy, rather than configuring a remote, relying on PATH, or shipping a
// developer bypass in the real plugin. Never spawn gh or open an external link.
import assert from "node:assert/strict"
import {
  cpSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

export function githubFixture(root) {
  const src = fileURLToPath(new URL("../", import.meta.url))
  const copy = join(root, "fixture")
  mkdirSync(copy)
  for (const part of ["package.json", "lib", "bin", "plugins"])
    cpSync(join(src, part), join(copy, part), { recursive: true })
  symlinkSync(join(src, "node_modules"), join(copy, "node_modules"), "junction")
  // Every command goes through this one function, in the copy only.
  const path = join(copy, "plugins/smith/github/run.ts")
  assert.match(readFileSync(path, "utf8"), /export function machineRun\(/)
  writeFileSync(
    path,
    `export type Answer = { ok: boolean; out: string; said: string }
export type Run = (argv: string[], timeout?: number) => Promise<Answer>
const wrote: string[] = []
${response.toString()}
export function machineRun(..._: unknown[]): Run {
  return async (argv: string[]) => {
    try {
      return { ok: true, out: await response(argv, wrote), said: "" }
    } catch (error) {
      return { ok: false, out: "", said: String(error) }
    }
  }
}
`
  )
  return join(copy, "bin/smith.mjs")
}
// `wrote` holds what the person did, and the answers follow it.
async function response(argv, wrote) {
  const [tool, section, action] = argv
  const repo = "example/gallery"
  const line = argv.join(" ")
  const did = (name) => wrote.includes(name)
  if (tool === "git") {
    if (section === "config") return `https://github.com/${repo}.git`
    if (section === "symbolic-ref") return "topic/wide"
    if (section === "rev-list") return "0\t0"
    if (section === "for-each-ref") return "HEAD\nmain\nrelease\ntopic/wide"
    return ""
  }
  if (tool !== "gh") throw Error("Unexpected command")
  if (section === "pr" && action === "edit") {
    if (argv.includes("--add-reviewer=sam")) wrote.push("requested")
    else if (argv.includes("--add-label=mobile")) wrote.push("labeled")
    else throw Error("Unexpected edit")
    return ""
  }
  const now = new Date(Date.now() - 300000).toISOString()
  const author = { login: "alex" }
  const issue = {
    title: "Keep long project names readable in a narrow split",
    number: 42,
    author,
    labels: [{ name: "design" }, { name: "mobile" }],
    state: "OPEN",
    createdAt: now,
    updatedAt: now,
    body: "The last word disappears at 320px. Let the title wrap to two lines before truncating.",
    comments: [
      {
        author: { login: "sam" },
        body: "I can reproduce this on a phone in landscape, too.",
        createdAt: now,
      },
    ],
  }
  const base = "a".repeat(40),
    head = "b".repeat(40)
  const pr = {
    number: 43,
    title: "Adapt the project grid to its container",
    author,
    headRefName: "fix/gallery-layout",
    baseRefName: "main",
    state: did("merge") ? "MERGED" : "OPEN",
    updatedAt: now,
    body: "Stack cards on **small screens** and keep three columns on desktop.\n\n- Container queries, no breakpoints\n- `gap` grows with the pane",
    baseRefOid: base,
    headRefOid: head,
    changedFiles: 2,
    additions: 3,
    deletions: 1,
    reviewDecision: "APPROVED",
    mergeStateStatus: "UNSTABLE",
    statusCheckRollup: [
      { name: "Types and lint", conclusion: "SUCCESS" },
      { name: "Visual regression · WebKit / mobile", conclusion: "FAILURE" },
    ],
    comments: did("comment")
      ? [{ author: { login: "ali" }, createdAt: now, body: "Merging today." }]
      : [],
    reviews: [
      ...(did("review")
        ? [{ author: { login: "ali" }, state: "APPROVED", submittedAt: now }]
        : []),
      {
        author: { login: "sam" },
        state: "APPROVED",
        submittedAt: now,
        body: "Looks good at 320px and 390px.",
      },
    ],
  }
  const run = {
    databaseId: 50,
    number: 16,
    displayTitle: "Verify responsive layouts",
    workflowName: "Checks",
    headBranch: pr.headRefName,
    headSha: head,
    updatedAt: now,
    startedAt: now,
    event: "pull_request",
    conclusion: "FAILURE",
    jobs: [
      {
        databaseId: 52,
        name: "WebKit / iPhone",
        startedAt: now,
        completedAt: now,
        conclusion: "FAILURE",
        steps: [
          { name: "Install dependencies", conclusion: "SUCCESS" },
          { name: "Open the narrowest project grid", conclusion: "FAILURE" },
        ],
      },
      {
        databaseId: 51,
        name: "Chrome / desktop",
        completedAt: now,
        conclusion: "SUCCESS",
      },
    ],
  }
  if (section === "api") {
    if (argv[4] === "user") return "ali"
    const field = (name) =>
      argv.find((each) => each.startsWith(`${name}=`))?.slice(name.length + 1)
    const query = field("query") ?? ""
    if (query.startsWith("mutation")) {
      if (
        query.includes("updateRefs(") &&
        field("oid") === head &&
        field("ref") === "refs/heads/fix/gallery-layout"
      ) {
        wrote.push("deleted")
        return '{"data":{"updateRefs":{}}}'
      }
      for (const name of [
        "enablePullRequestAutoMerge",
        "disablePullRequestAutoMerge",
      ])
        if (query.includes(name + "(") && field("id") === "PR_43") {
          wrote.push(name)
          return JSON.stringify({
            data: { [name]: { pullRequest: { id: "PR_43" } } },
          })
        }
      if (query.includes("addPullRequestReview("))
        wrote.push(
          query.includes('path: "src/gallery/gallery.css", line: 3') &&
            query.includes(`commitOID: "${head}"`)
            ? "review"
            : "wrong review"
        )
      else if (query.includes("ThreadReply")) wrote.push("reply")
      else if (query.includes(" resolveReviewThread")) wrote.push("resolve")
      return '{"data":{}}'
    }
    if (query.includes("headRefName: $branch"))
      return JSON.stringify({
        data: {
          viewer: { login: "ali" },
          repository: {
            defaultBranchRef: { name: "main" },
            pullRequests: {
              nodes: did("create")
                ? [{ number: 43, title: "Adapt the project grid" }]
                : [],
            },
          },
        },
      })
    if (query)
      return JSON.stringify({
        data: {
          viewer: { login: "ali" },
          repository: {
            id: "repo1",
            labels: {
              nodes: [{ name: "mobile" }, { name: "design" }, { name: "bug" }],
            },
            mergeCommitAllowed: true,
            squashMergeAllowed: true,
            rebaseMergeAllowed: false,
            viewerDefaultMergeMethod: "SQUASH",
            viewerPermission: "ADMIN",
            defaultBranchRef: { name: "main" },
            pullRequest: {
              ...pr,
              id: "PR_43",
              isCrossRepository: false,
              headRef: did("deleted")
                ? null
                : { name: pr.headRefName, target: { oid: head } },
              viewerCanEnableAutoMerge: true,
              viewerCanDisableAutoMerge: true,
              autoMergeRequest:
                did("enablePullRequestAutoMerge") &&
                !did("disablePullRequestAutoMerge")
                  ? { mergeMethod: "SQUASH" }
                  : null,
              viewerCanLabel: true,
              labels: { nodes: did("labeled") ? [{ name: "mobile" }] : [] },
              reviewRequests: {
                nodes: did("requested")
                  ? [{ requestedReviewer: { login: "sam" } }]
                  : [],
              },
              suggestedReviewers: [
                { reviewer: { login: "sam" } },
                { reviewer: { login: "casey" } },
              ],
              state: did("merge") ? "MERGED" : "OPEN",
              mergeable: "MERGEABLE",
              mergeStateStatus: "UNSTABLE",
              viewerCanUpdate: true,
              viewerMergeHeadlineText: `${pr.title} (#43)`,
              viewerMergeBodyText: "",
              commits: {
                nodes: [
                  {
                    commit: {
                      statusCheckRollup: {
                        contexts: {
                          nodes: [
                            {
                              conclusion: "FAILURE",
                              checkSuite: { workflowRun: { databaseId: 50 } },
                            },
                          ],
                        },
                      },
                    },
                  },
                ],
              },
              reviewThreads: {
                nodes: [
                  {
                    id: "THREAD_1",
                    isResolved: did("resolve"),
                    path: "src/gallery/gallery.css",
                    line: 4,
                    comments: {
                      nodes: [
                        {
                          author: { login: "sam" },
                          createdAt: now,
                          body: "Does `start` still **stretch** the images?",
                          diffHunk:
                            "@@ -1,4 +1,5 @@\n .grid {\n   display: grid;\n+  gap: 16px;\n+  align-items: start;",
                        },
                        ...(did("reply")
                          ? [
                              {
                                author: { login: "ali" },
                                createdAt: now,
                                body: "Yes, they have their own height.",
                              },
                            ]
                          : []),
                      ],
                    },
                  },
                ],
              },
            },
          },
        },
      })
    if (argv[4] === "--method" && argv[5] !== "GET") {
      if (argv[6].endsWith("/pulls/43/merge") && field("sha") === head) {
        wrote.push("merge")
        return '{"merged":true}'
      }
      if (argv[6].endsWith("/pulls") && field("base") === "main") {
        wrote.push("create")
        return '{"number":43}'
      }
      if (argv[6].endsWith("/issues/43/comments")) {
        wrote.push("comment")
        return '{"id":1}'
      }
      if (argv[6].endsWith("/actions/runs/50/rerun-failed-jobs")) {
        wrote.push("rerun")
        return ""
      }
      throw Error("Unexpected write: " + line)
    }
    if (argv[4] !== "--method" || argv[5] !== "GET")
      throw Error("Fixture does not allow writes")
    const endpoint = "repos/" + repo + "/pulls/43"
    if (argv[6] === endpoint)
      return JSON.stringify({
        number: 43,
        base: { sha: base, repo: { full_name: repo } },
        head: { sha: head },
        changed_files: 2,
        additions: 3,
        deletions: 1,
      })
    if (argv[6]?.startsWith(endpoint + "/files?"))
      return JSON.stringify([
        {
          filename: "src/gallery/gallery.css",
          status: "modified",
          additions: 2,
          deletions: 1,
          patch:
            "@@ -1,4 +1,5 @@\n .grid {\n   display: grid;\n-  gap: 8px;\n+  gap: 16px;\n+  align-items: start;\n }",
        },
        {
          filename: "test/gallery.layout.ts",
          status: "modified",
          additions: 1,
          deletions: 0,
          patch: "@@ -3,1 +3,2 @@\n testWidth(390)\n+testWidth(320)",
        },
      ])
  }
  if (line.includes("--log-failed"))
    return `WebKit / iPhone\tOpen the narrowest project grid\t${now} Error: expected 320, was 344\n`
  const value = { issue, pr, run }[section]
  if (value && action === "view") return JSON.stringify(value)
  if (value && action === "list")
    return JSON.stringify(
      section === "issue"
        ? [
            issue,
            {
              ...issue,
              number: 41,
              title: "Restore the selected project after refresh",
              labels: [{ name: "bug" }],
            },
          ]
        : [value]
    )
  throw Error("Unexpected GitHub read")
}
export async function githubReview({ page, role, capture, size, show, git }) {
  const button = (name) => role("button", name)
  await button("New issue").waitFor()
  const item = (pattern) =>
    page
      .locator("[data-github-item]:visible")
      .filter({ hasText: pattern })
      .first()
  const issue = item("Keep long project names")
  await capture("issues")
  await issue.press("Enter")
  await role("textbox", "Comment").waitFor()
  await capture("issue")
  await button("Back to Issues").click()
  assert.ok(await issue.evaluate((el) => el === document.activeElement))
  await button("New issue").click()
  const title = role("textbox", "Issue title")
  await title.fill("Test the wider split layout")
  await capture("new-issue")
  let discard
  page.once("dialog", (dialog) => {
    discard = dialog.message()
    return dialog.dismiss()
  })
  await button("Actions").click()
  assert.equal(discard, "Discard the unsent draft?")
  assert.equal(await title.inputValue(), "Test the wider split layout")
  await title.fill("")
  await button("Back to Issues").click()
  // Made from the branch in the Git bar, which then leads to it.
  git("remote", "add", "origin", "https://github.com/example/gallery.git")
  git("switch", "-qc", "topic/wide")
  await show("Changes")
  await button("Create a pull request…").click()
  const making = page.locator("[data-smith-git-dialog]")
  await role("textbox", "Title").fill("Adapt the project grid")
  await role("textbox", "Description").fill("Stack cards on small screens.")
  await capture("pr-create")
  await button("Create").click()
  await making.waitFor({ state: "hidden" })
  await button("Files changed (2)").waitFor()
  await page.getByText("Mergeable, but not all checks passed").waitFor()
  await capture("pr")
  const status = (text) =>
    page.getByRole("status").getByText(text, { exact: true }).waitFor()
  await button("Reviewers…").click()
  await button("sam").click()
  await capture("pr-reviewers")
  await button("Request review").click()
  await button("Reviewers (1)…").waitFor()
  await button("Labels…").click()
  await button("mobile").click()
  await capture("pr-labels")
  await button("Add label").click()
  await button("Labels (1)…").waitFor()
  await button("Enable auto-merge…").click()
  await button("Enable auto-merge").waitFor()
  await capture("pr-auto")
  await button("Enable auto-merge").click()
  await button("Disable auto-merge…").click()
  await button("Disable auto-merge").click()
  await button("Enable auto-merge…").waitFor()
  await button("Rerun failed checks").click()
  await status("Running the failed jobs again.")
  await button("Reply").click()
  await role("textbox", "Reply on src/gallery/gallery.css").fill(
    "Yes, they have their own height."
  )
  await button("Post reply").click()
  await page
    .locator("[data-smith-thread]:visible")
    .getByText("Yes, they have their own height.")
    .waitFor()
  await button("Resolve").click()
  await page.locator("summary:visible", { hasText: "1 resolved" }).waitFor()
  await role("textbox", "Comment").fill("Merging today.")
  await button("Comment").click()
  await page.getByText("Merging today.", { exact: true }).waitFor()
  await button("Files changed (2)").click()
  const diff = page.locator('[aria-label="Unified diff preview"]:visible')
  await diff.waitFor()
  // A comment on a line goes with the review, on that line.
  await diff.focus()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await role("textbox", "Comment on line 3").fill("Is 16 the token?")
  await capture("pr-line")
  await button("Add to review").click()
  await button("Review (1)…").click()
  const dialog = page.locator("[data-smith-git-dialog]")
  await dialog.getByText("Approve", { exact: true }).click()
  await dialog.getByText("Is 16 the token?").waitFor()
  await capture("pr-review")
  await button("Submit review").click()
  await dialog.waitFor({ state: "hidden" })
  await button("Review…").waitFor()
  await capture("pr-files")
  await role("combobox", "Changed file").selectOption({ index: 1 })
  await page.getByText(/testWidth\(320\)/).waitFor()
  await button("Merge…").click()
  await dialog.waitFor()
  assert.equal(
    await role("textbox", "Commit title").inputValue(),
    "Adapt the project grid to its container (#43)"
  )
  await capture("pr-merge")
  await button("Close").click()
  await dialog.waitFor({ state: "hidden" })
  await button("Actions").click()
  await item("Verify responsive layouts").click()
  await page.locator("summary:visible").filter({ hasText: "Steps (2)" }).click()
  await page.locator("summary:visible", { hasText: "Log of the" }).click()
  await page.getByText("Error: expected 320, was 344").waitFor()
  await button("Rerun failed jobs").click()
  await status("Running the failed jobs again.")
  await capture("workflow")
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" })
  const debug =
    page.context().browser().browserType().name() === "chromium"
      ? await page.context().newCDPSession(page)
      : undefined
  await debug?.send("Emulation.setTouchEmulationEnabled", {
    enabled: true,
    maxTouchPoints: 5,
  })
  await size(320, 690)
  await role("tab", "GitHub").click()
  await button("Issues").click()
  await button("New issue").waitFor()
  await capture("issues-320")
  await issue.click()
  await role("textbox", "Comment").waitFor()
  await capture("issue-320")
  const comment = role("textbox", "Comment")
  await comment.fill("What about a wider split?")
  let warning
  page.once("dialog", (dialog) => {
    warning = dialog.message()
    return dialog.dismiss()
  })
  await button("Back to Issues").click()
  assert.equal(warning, "Discard the unsent draft?")
  assert.equal(await comment.inputValue(), "What about a wider split?")
  await comment.fill("")
  await button("Pull Requests").click()
  await item("Adapt the project grid").click()
  await button("Files changed (2)").click()
  await page.locator('[aria-label="Unified diff preview"]').waitFor()
  const panel = role("group", "GitHub").locator("..")
  assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await capture("pr-files-320")
  await button("Overview").click()
  assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await capture("pr-320")
  await button("Merge…").click()
  await capture("pr-merge-320")
  await button("Squash and merge").click()
  await page.getByText("Merged into main", { exact: true }).waitFor()
  assert.equal(await button("Merge…").count(), 0)
  await button("Delete branch…").click()
  await button("Delete branch").waitFor()
  await capture("pr-branch-320")
  await button("Delete branch").click()
  await status("Deleted fix/gallery-layout on GitHub.")
  await button("Delete branch…").waitFor({ state: "hidden" })
  await button("Actions").click()
  await item("Verify responsive layouts").click()
  await page.locator("summary:visible").filter({ hasText: "Steps (2)" }).click()
  await capture("workflow-320")
  await debug?.detach()
}
