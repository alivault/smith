// Adapted from Smith core/profiles.ts. Guard against mistakes, not hostile shell
// input. No branch lookups on the host for a different machine: implicit and
// ambiguous push targets are rejected conservatively for delegated commands.
/** Words before a verb that turn its clause into a negation. */
const NEGATION =
  /\b(?:not|never|no|don'?t|doesn'?t|won'?t|shouldn'?t|mustn'?t|cannot|can'?t|without|avoid|instead of)\b/i

/** A place where an order starts: the clause start, or a joining word. */
const ORDER_START = String.raw`(?:^|\b(?:and|then|also|please|finally|you(?:\s+(?:must|should|will|need\s+to|can))?)\s+)`

const EXTENSIONS =
  "ts|tsx|js|jsx|mjs|cjs|json|md|mdx|txt|py|rs|go|rb|java|kt|swift|c|cc|cpp|h|hpp|cs|sh|yaml|yml|toml|ini|cfg|conf|env|css|scss|html|sql|xml|csv|lock"

/**
 * A file path: absolute or relative (`/a`, `./a`, `~/a`), with two or more
 * slashes (`apps/smith/src`), or a file name with a known extension.
 */
const PATH = String.raw`["'\x60]?(?:(?:~|\.{1,2})?\/[\w.@-]+[\w.@/-]*|[\w.@-]+(?:\/[\w.@-]+){2,}\/?|(?:[\w.@-]+\/)*[\w-][\w.-]*\.(?:${EXTENSIONS})\b)`

const GOAL_PATTERNS = [
  // Git: commit, push, merge as orders.
  new RegExp(
    String.raw`${ORDER_START}(git\s+)?(?:commit|push|merge)\b(?!\s+(?:messages?|hash(?:es)?|sha|log|history|notifications?|conflicts?|requests?|base|commits?|access|rights|permissions?)\b)(?![-'])`,
    "i"
  ),
  // Open a pull request.
  new RegExp(
    String.raw`${ORDER_START}(?:(?:open|create|file|submit|raise|make|send)\s+(?:an?\s+|the\s+)?(?:new\s+|draft\s+)?(?:PR|pull\s+request)s?\b|(?:run\s+)?gh\s+pr\s+(?:create|merge)\b)`,
    "i"
  ),
  // A change verb, a short object, and a path.
  new RegExp(
    String.raw`${ORDER_START}(?:create|write|edit|modify|update|save|append|fix|delete|remove|rename|refactor|implement|add|change|apply|move|overwrite|patch|replace)\b(?:\s+(?!(?:for|of|about|on|like|with|than|whether|if|how|what|why)\b)[\w'-]+){0,4}?\s+(?:${PATH})`,
    "i"
  ),
]

/**
 * The words of `goal` that ask to change files or the repository (commit,
 * push, merge, open a PR, or a change verb with a file path), or undefined.
 * It is careful: a verb must be an order (at the start of a clause or after
 * "and", "then", "you must"), and a clause with a negation before the verb
 * ("do not commit") does not count. It does not see a change without a path
 * ("fix the bug").
 */
export function goalChangeIntent(goal: string) {
  // Clauses: sentences, lines, list items, and parts after ";", ":", ",",
  // or "but". A period inside a path does not end a sentence.
  const clauses = goal
    .split(/[.!?](?=\s|$)|[;\n]|[:,](?=\s)|\s[-*]\s|\bbut\b|\(|\)/i)
    .map((clause) => clause.replace(/^\s*(?:[-*]|\d+[.)])\s+/, "").trim())
    .filter(Boolean)
  for (const clause of clauses)
    for (const pattern of GOAL_PATTERNS) {
      const match = pattern.exec(clause)
      if (!match) continue
      if (NEGATION.test(clause.slice(0, match.index + match[0].length)))
        continue
      return match[0].trim()
    }
  return undefined
}

/** Shell words of a command, split into simple commands at `;`, `&`, `|`, newlines, and `(`. */
export function simpleCommands(command: string, depth = 0): string[][] {
  const segments: string[][] = []
  let words: string[] = []
  let word = ""
  let quote: string | undefined
  const endWord = () => {
    if (word) words.push(word)
    word = ""
  }
  const endSegment = () => {
    endWord()
    if (words.length > 0) segments.push(words)
    words = []
  }
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]!
    if (quote) {
      if (char === quote) quote = undefined
      else if (char === "\\" && quote === '"' && index + 1 < command.length)
        word += command[++index]
      else word += char
      continue
    }
    if (char === "'" || char === '"') {
      quote = char
      continue
    }
    if (char === "\\" && index + 1 < command.length) {
      word += command[++index]
      continue
    }
    if (/\s/.test(char)) {
      if (char === "\n") endSegment()
      else endWord()
      continue
    }
    if (";&|()`{}".includes(char)) {
      endSegment()
      continue
    }
    if (char === "$" && command[index + 1] === "(") {
      endSegment()
      index += 1
      continue
    }
    word += char
  }
  endSegment()
  const result: string[][] = []
  for (const segment of segments) {
    result.push(segment)
    // `bash -c "…"` and `sh -c '…'`: check the inner command too.
    const shell = segment.findIndex((item) =>
      /^(?:.*\/)?(?:ba|z|da|k)?sh$/.test(item)
    )
    const flag = shell >= 0 ? segment.indexOf("-c", shell) : -1
    if (flag >= 0 && segment[flag + 1]) {
      if (depth >= 8) throw new Error("Too many nested shells")
      result.push(...simpleCommands(segment[flag + 1]!, depth + 1))
    }
  }
  return result
}

/** The words of a simple command without leading `VAR=value`, `env`, `command`, `exec`, or `time`. */
export function commandWords(words: string[]) {
  let index = 0
  while (index < words.length) {
    const word = words[index]!
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) index += 1
    else if (["env", "command", "exec", "time", "nohup", "!"].includes(word))
      index += 1
    else break
  }
  return words.slice(index)
}

const PROTECTED_BRANCHES = new Set(["main", "master"])

/** The branch that a refspec writes to, for example `HEAD:main` gives `main`. */
function destination(refspec: string) {
  const target = refspec.replace(/^\+/, "").split(":").at(-1) ?? ""
  return target.replace(/^refs\/heads\//, "")
}

export function guardedShell(command: unknown) {
  if (typeof command !== "string" || command.length > 65536) return true
  try {
    for (const segment of simpleCommands(command)) {
      const [program, ...args] = commandWords(segment)
      const commandName = program?.split("/").at(-1)
      if (commandName === "sudo" || commandName === "doas") return true
      if (commandName !== "git") continue
      while (args[0]?.startsWith("-")) {
        const flag = args.shift()
        if (flag === "-C" || flag === "-c") args.shift()
      }
      if (args.shift() !== "push") continue
      const targets: string[] = []
      for (let i = 0; i < args.length; i++) {
        const arg = args[i]!
        if (["--all", "--mirror", "--branches"].includes(arg)) return true
        if (["-o", "--push-option", "--repo", "--receive-pack"].includes(arg)) {
          i++
          continue
        }
        if (!arg.startsWith("-")) targets.push(arg)
      }
      if (targets.length < 2) return true
      if (
        targets.slice(1).some((target) => {
          const branch = destination(target)
          return (
            !branch ||
            branch === "HEAD" ||
            PROTECTED_BRANCHES.has(branch) ||
            /[$*`]/.test(branch)
          )
        })
      )
        return true
    }
    return false
  } catch {
    return true
  }
}

export function mismatchedTask(input: Record<string, unknown>) {
  if (!Array.isArray(input.tools) || typeof input.task !== "string")
    return false
  if (
    input.tools.some((tool) =>
      ["write", "edit", "bash", "job_start", "pi__terminals__tools"].includes(
        tool
      )
    )
  )
    return false
  return !!goalChangeIntent(input.task)
}
