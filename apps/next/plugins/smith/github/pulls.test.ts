import assert from "node:assert/strict"
import test from "node:test"
import type { PullAct } from "./contract.ts"
import {
  actOnPull,
  explainGitHub,
  localBranch,
  parsePull,
  readableLog,
  reviewMutation,
} from "./pulls.ts"
import type { Run } from "./run.ts"

const oid = "a".repeat(40)
const other = "b".repeat(40)
function data(pr: object = {}, repo: object = {}) {
  return {
    viewer: { login: "me" },
    repository: {
      id: "repo1",
      squashMergeAllowed: true,
      mergeCommitAllowed: false,
      rebaseMergeAllowed: true,
      viewerDefaultMergeMethod: "MERGE",
      viewerPermission: "WRITE",
      defaultBranchRef: { name: "main" },
      ...repo,
      pullRequest: {
        id: "PR_1",
        state: "OPEN",
        mergeable: "MERGEABLE",
        mergeStateStatus: "CLEAN",
        title: "One",
        headRefName: "topic",
        isCrossRepository: false,
        headRef: { name: "topic", target: { oid } },
        headRefOid: oid,
        baseRefName: "main",
        ...pr,
      },
    },
  }
}
/** Answers reads, and keeps every command that would change something. */
function fake(pull = data(), account = "me") {
  const wrote: string[][] = []
  const run: Run = async (argv) => {
    const line = argv.join(" ")
    const ok = (out: string) => ({ ok: true, out, said: "" })
    if (argv[0] === "git") {
      if (line.includes("remote.origin.url"))
        return ok("https://github.com/one/two.git\n")
      return ok("")
    }
    if (line.includes(" user --jq")) return ok(`${account}\n`)
    if (line.includes("query=query")) return ok(JSON.stringify({ data: pull }))
    wrote.push(argv)
    if (line.includes("/merge ")) {
      pull.repository.pullRequest.state = "MERGED"
      return ok('{"merged":true}')
    }
    if (line.includes("updateRefs(")) return ok('{"data":{"updateRefs":{}}}')
    if (line.includes("enablePullRequestAutoMerge("))
      return ok(
        '{"data":{"enablePullRequestAutoMerge":{"pullRequest":{"id":"PR_1"}}}}'
      )
    return ok('{"data":{}}')
  }
  let asked = 0
  const act = (next: PullAct, actor = "me", repo = "one/two") =>
    actOnPull(run, repo, actor, next, {
      may: async () => void asked++,
      push: async () => {},
    })
  return { wrote, act, asked: () => asked }
}
const merge = {
  kind: "merge",
  number: 4,
  oid,
  method: "squash",
  title: "One (#4)",
  body: "@file {owner} true",
  force: false,
  remove: false,
} as const

test("a merge names the commit that was looked at, and passes text as it is", async () => {
  const { act, wrote, asked } = fake()
  assert.deepEqual(await act(merge), { text: "Merged #4 into main." })
  assert.equal(wrote.length, 1)
  assert.equal(asked(), 1)
  const [argv] = wrote
  assert.ok(argv!.includes("repos/one/two/pulls/4/merge"))
  assert.ok(argv!.includes(`sha=${oid}`))
  assert.equal(
    argv![argv!.indexOf("commit_message=@file {owner} true") - 1],
    "--raw-field"
  )
})
test("nothing is merged that shouldn't be", async () => {
  for (const [pull, act, why] of [
    [data({ headRefOid: other }), merge, /new commits/],
    [data({ state: "MERGED" }), merge, /not open/],
    [data({ isDraft: true }), merge, /draft/],
    [data({ mergeable: "CONFLICTING" }), merge, /conflicts/],
    [data({ mergeStateStatus: "BLOCKED" }), merge, /missing/],
    [
      data({ mergeStateStatus: "BLOCKED" }),
      { ...merge, force: true },
      /missing/,
    ],
    [data(), { ...merge, method: "merge" as const }, /does not allow/],
  ] as const) {
    const { act: run, wrote } = fake(pull)
    await assert.rejects(run(act), why)
    assert.deepEqual(wrote, [])
  }
  // Allowed, and the person said so.
  const { act, wrote } = fake(
    data({ mergeStateStatus: "BLOCKED", viewerCanMergeAsAdmin: true })
  )
  await assert.rejects(act(merge), /missing/)
  await act({ ...merge, force: true })
  assert.equal(wrote.length, 1)
})
test("another account or origin stops everything before it starts", async () => {
  const comment = { kind: "comment", number: 4, body: "x" } as const
  const { act, wrote } = fake(data(), "someone")
  await assert.rejects(act(comment), /someone else/)
  await assert.rejects(act(comment, "someone", "one/other"), /another repo/)
  assert.deepEqual(wrote, [])
})
test("only the pull request's own branch is deleted", async () => {
  const own = fake()
  await own.act({ ...merge, remove: true })
  assert.ok(own.wrote[1]!.includes("ref=refs/heads/topic"))
  assert.ok(own.wrote[1]!.includes(`oid=${oid}`))
  assert.match(own.wrote[1]!.join(" "), /beforeOid:\s*\$oid/)
  for (const pull of [
    data({ isCrossRepository: true }),
    data({ headRefName: "main" }),
  ]) {
    const { act, wrote } = fake(pull)
    await act({ ...merge, remove: true })
    assert.equal(wrote.length, 1)
  }
})
test("a review keeps each comment on its line, whatever it says", async () => {
  const review = {
    kind: "review",
    number: 4,
    id: "PR_1",
    oid,
    event: "COMMENT",
    body: 'A "quote"\n\\ and }',
    comments: [
      { path: "a b.ts", line: 4, side: "RIGHT", body: "one" },
      { path: "c.ts", line: 9, from: 7, side: "LEFT", body: 'x", line: 1' },
    ],
  } as const
  const text = reviewMutation({ ...review, comments: [...review.comments] })
  assert.ok(
    text.includes('{path: "a b.ts", line: 4, side: RIGHT, body: "one"}')
  )
  assert.ok(
    text.includes(
      '{path: "c.ts", line: 9, side: LEFT, startLine: 7, startSide: LEFT, body: "x\\", line: 1"}'
    )
  )
  assert.ok(text.includes('body: "A \\"quote\\"\\n\\\\ and }"'))
  const { act, wrote } = fake(data({ headRefOid: other }))
  await assert.rejects(
    act({ ...review, comments: [...review.comments] }),
    /new commits/
  )
  await assert.rejects(
    act({ ...review, body: " ", comments: [] }),
    /Write something/
  )
  assert.deepEqual(wrote, [])
})
test("a pull request as the page gets it", () => {
  const pull = parsePull(
    data({
      viewerDidAuthor: true,
      reviewThreads: {
        nodes: [
          {
            id: "T1",
            path: "a.ts",
            line: null,
            originalLine: 5,
            comments: {
              nodes: [
                {
                  author: null,
                  body: "Hi\u202e",
                  diffHunk: "@@\n 1\n 2\n 3\n+4",
                },
              ],
            },
          },
        ],
      },
      commits: {
        nodes: [
          {
            commit: {
              statusCheckRollup: {
                contexts: {
                  nodes: [
                    {},
                    ...["FAILURE", "TIMED_OUT", "SUCCESS"].map(
                      (conclusion) => ({
                        conclusion,
                        checkSuite: { workflowRun: { databaseId: 8 } },
                      })
                    ),
                  ],
                },
              },
            },
          },
        ],
      },
    })
  )
  // The preferred method is not allowed here.
  assert.deepEqual(
    [pull.method, pull.methods],
    ["squash", ["squash", "rebase"]]
  )
  assert.deepEqual(pull.failedRuns, [8])
  assert.equal(pull.threads[0]!.line, 5)
  assert.equal(pull.threads[0]!.hunk, " 1\n 2\n 3\n+4")
  assert.equal(pull.threads[0]!.comments[0]!.body, "Hi")
  assert.equal(localBranch(4, pull), "topic")
  assert.equal(
    localBranch(
      4,
      parsePull(data({ headRefName: "main", isCrossRepository: true }))
    ),
    "pr-4-main"
  )
  assert.throws(() => parsePull({ repository: {} }), /can't find/)
})
test("GitHub's refusals in words", () => {
  for (const [said, words] of [
    [
      '{"message":"Head branch was modified. Review and try the merge again."}',
      /new commits/,
    ],
    ["gh: Bad credentials (HTTP 401)", /gh auth login/],
    [
      '{"message":"Validation Failed","errors":[{"message":"No commits between main and x"}]}',
      /no commits/,
    ],
    ['{"message":"Something \\"else\\""}', /^GitHub: Something "else"$/],
    ["", /did not confirm/],
  ] as const)
    assert.match(explainGitHub(said), words)
})
test("a job's log reads as it was printed", () => {
  const time = "2026-01-02T03:04:05.1234567Z "
  const log = readableLog(
    `build\tTest\t\ufeff${time}##[group]Run\nbuild\tTest\t${time}\u001b[31mError:\u001b[0m no\tgood\n`
  )
  assert.deepEqual(log, { text: "Run\nError: no\tgood", cut: false })
  const long = readableLog("x\n".repeat(900))
  assert.ok(long.cut)
})

test("merged branch cleanup refuses forks, default, base, changed and unmerged refs", async () => {
  const remove = {
    kind: "deleteBranch",
    number: 4,
    oid,
    head: "topic",
  } as const
  for (const change of [
    { isCrossRepository: true },
    { state: "OPEN" },
    { baseRefName: "topic" },
    { headRef: { name: "topic", target: { oid: other } } },
    { headRef: null },
    { headRefOid: other },
  ]) {
    const test = fake(data({ state: "MERGED", ...change }))
    await assert.rejects(test.act(remove), /unavailable/)
    assert.deepEqual(test.wrote, [])
  }
  const test = fake(
    data({ state: "MERGED" }, { defaultBranchRef: { name: "topic" } })
  )
  await assert.rejects(test.act(remove), /unavailable/)
  assert.deepEqual(test.wrote, [])
})
test("auto-merge pins the head and checks viewer capability", async () => {
  const auto = {
    kind: "auto",
    number: 4,
    oid,
    enable: true,
    method: "squash",
  } as const
  await assert.rejects(fake().act(auto), /not available/)
  const test = fake(data({ viewerCanEnableAutoMerge: true }))
  await assert.rejects(test.act({ ...auto, oid: other }), /new commits/)
  await test.act(auto)
  assert.equal(test.wrote.length, 1)
  assert.ok(test.wrote[0]!.includes(`oid=${oid}`))
  assert.ok(test.wrote[0]!.includes("method=SQUASH"))
})
test("reviewers and labels are single literal values in the chosen repository", async () => {
  const edit = {
    kind: "edit",
    number: 4,
    field: "reviewer",
    value: "one/web",
    remove: false,
  } as const
  const test = fake(data({ viewerCanLabel: true }))
  await assert.rejects(test.act({ ...edit, value: "two/web" }), /organization/)
  await assert.rejects(test.act({ ...edit, value: "a,b" }), /one name/)
  await test.act(edit)
  await test.act({ ...edit, field: "label", remove: true, value: "--help" })
  assert.deepEqual(
    test.wrote.map((argv) => argv.at(-1)),
    ["--add-reviewer=one/web", "--remove-label=--help"]
  )
})
