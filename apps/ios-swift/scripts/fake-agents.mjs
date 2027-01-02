import { writeFileSync } from "node:fs"
import { join } from "node:path"

const TASKS = [
  "Fix the flaky login test",
  "Add dark mode to the settings page",
  "Explain why the import of large CSV files from the old billing system stops after ten thousand rows",
  "Update the release notes",
  "Move the queue to Redis",
  "Write a migration guide",
  "Speed up the first load of the dashboard",
]

export function writeAgents(folder, projects, count) {
  for (let index = 0; index < count; index += 1) {
    const isOld = index >= 12
    const age = isOld ? index * 9 * 3_600_000 : (index + 1) * 11 * 60_000
    const at = new Date(Date.now() - age)
    const id = `fake-agent-${index}`
    const entry = (number, message) => ({
      type: "message",
      id: `${id}-${number}`,
      parentId: number > 1 ? `${id}-${number - 1}` : null,
      timestamp: at.toISOString(),
      message: { ...message, timestamp: at.getTime() },
    })
    const lines = [
      {
        type: "session",
        version: 3,
        id,
        timestamp: at.toISOString(),
        cwd: projects[index % projects.length],
      },
      entry(1, {
        role: "user",
        content: `${TASKS[index % TASKS.length]} (${index + 1})`,
      }),
      entry(2, {
        role: "assistant",
        content: [{ type: "text", text: "**Done.** The tests pass." }],
        api: "openai-completions",
        provider: "fake",
        model: "fake",
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "stop",
      }),
    ]
    writeFileSync(
      join(folder, `${id}.jsonl`),
      lines.map((line) => JSON.stringify(line)).join("\n") + "\n"
    )
  }
}
