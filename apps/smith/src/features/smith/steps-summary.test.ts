import { expect, test } from "vite-plus/test"

import {
  isSearchCommand,
  stepsSummary,
  withoutLeadingCd,
} from "./steps-summary"

const call = (name: string, args: unknown = {}) =>
  ({ type: "tool", name, args, callId: "c", output: "" }) as never

test("counts files one time, and each search and command", () => {
  expect(
    stepsSummary(
      [
        call("read", { path: "a.ts" }),
        call("bash", { command: 'cd app && rg "a|b; c" src | head -3' }),
        call("read", { path: "a.ts" }),
        call("read", { path: "b.ts" }),
        { type: "thinking", text: "Hm" },
        call("bash", { command: "pnpm test" }),
        call("grep"),
        call("edit", '{"path":"a.ts"}'),
        call("todo"),
        call("todo"),
        call("mcp__linear"),
      ],
      (name) => name.replace("mcp__", "")
    )
  ).toBe(
    "Read 2 files, ran 2 searches and 1 command, edited 1 file, updated the todo list, used linear"
  )
  expect(stepsSummary([{ type: "thinking", text: "Hm" }], String)).toBe("")
})

test("a command is a search only when all its parts are", () => {
  for (const command of [
    "rg foo",
    "cd a; grep -rn 'x > y' . 2>/dev/null | sort | uniq",
    "git grep foo",
    "find . -name '*.ts'",
  ])
    expect(isSearchCommand(command), command).toBe(true)
  for (const command of [
    "pnpm test | grep fail",
    "cat a.ts",
    "rg foo > out.txt",
    "rg -l foo | xargs rm",
    "find . -name x -delete",
    "grep foo a && sed -i '' s/a/b/ a",
    "echo $(rm x) | grep y",
  ])
    expect(isSearchCommand(command), command).toBe(false)
})

test("the line of a command starts after its cd", () => {
  expect(withoutLeadingCd("cd ~/code/a && pnpm test")).toBe("pnpm test")
  expect(withoutLeadingCd("cd 'my app'\ngit status")).toBe("git status")
  expect(withoutLeadingCd("cd app; ls")).toBe("ls")
  expect(withoutLeadingCd("cd app")).toBe("cd app")
  expect(withoutLeadingCd("set -e; cd ~/a; ls")).toBe("ls")
  expect(withoutLeadingCd("set -euo pipefail\ncd ~/a\nls")).toBe("ls")
  expect(withoutLeadingCd("cdk deploy; ls")).toBe("cdk deploy; ls")
})
