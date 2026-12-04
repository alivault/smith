/**
 * Find where a job's shell command sends its output, so an empty job
 * terminal can tell the user where to look. The parser is small and
 * careful: when it is not sure, it gives no file. A wrong file is worse
 * than none.
 */

type Word = {
  kind: "word"
  text: string
  /** The word has an expansion (`$x`, `$( … )`, a glob): its text is not known. */
  dynamic: boolean
}

type Token =
  | Word
  | { kind: "op"; op: "&&" | "||" | ";" | "&" | "|" }
  | { kind: "redirect"; fd: string; op: string }
  /** A `( … )` subshell: its redirects are not read. */
  | { kind: "subshell" }

type Redirect = { fd: string; op: string; target: Word }

type SimpleCommand = {
  words: Array<Word>
  redirects: Array<Redirect>
  complex: boolean
}

const REDIRECT = /^(\d*)(>>|>\||>&|>|<<<|<<-|<<|<&|<>|<)/
const WORD_END = new Set([" ", "\t", "\n", ";", "&", "|", "(", ")", "<", ">"])

/** The index after the `)` that closes the `(` at `start`, or -1. */
function skipParens(text: string, start: number) {
  let depth = 0
  for (let i = start; i < text.length; i += 1) {
    const char = text[i]
    if (char === "\\") i += 1
    else if (char === "'") {
      i = text.indexOf("'", i + 1)
      if (i < 0) return -1
    } else if (char === '"') {
      i = skipDoubleQuotes(text, i)
      if (i < 0) return -1
    } else if (char === "(") depth += 1
    else if (char === ")") {
      depth -= 1
      if (depth === 0) return i + 1
    }
  }
  return -1
}

/** The index of the `"` that closes the one at `start`, or -1. */
function skipDoubleQuotes(text: string, start: number) {
  for (let i = start + 1; i < text.length; i += 1) {
    if (text[i] === "\\") i += 1
    else if (text[i] === '"') return i
  }
  return -1
}

/** Read the word at `start`. Returns the word and the index after it. */
function readWord(text: string, start: number): [Word, number] | undefined {
  let value = ""
  let dynamic = false
  let i = start
  while (i < text.length && !WORD_END.has(text[i]!)) {
    const char = text[i]!
    if (char === "\\") {
      value += text[i + 1] ?? ""
      i += 2
    } else if (char === "'") {
      const end = text.indexOf("'", i + 1)
      if (end < 0) return undefined
      value += text.slice(i + 1, end)
      i = end + 1
    } else if (char === '"') {
      const end = skipDoubleQuotes(text, i)
      if (end < 0) return undefined
      const inner = text.slice(i + 1, end)
      if (/[$`]/.test(inner)) dynamic = true
      value += inner.replace(/\\(["\\$`])/g, "$1")
      i = end + 1
    } else if (char === "$" && text[i + 1] === "(") {
      const end = skipParens(text, i + 1)
      if (end < 0) return undefined
      dynamic = true
      i = end
    } else if (char === "`") {
      const end = text.indexOf("`", i + 1)
      if (end < 0) return undefined
      dynamic = true
      i = end + 1
    } else {
      if (char === "$" || char === "*" || char === "?" || char === "[")
        dynamic = true
      value += char
      i += 1
    }
  }
  return [{ kind: "word", text: value, dynamic }, i]
}

function tokenize(text: string): Array<Token> | undefined {
  const tokens: Array<Token> = []
  let i = 0
  while (i < text.length) {
    const char = text[i]!
    const next = text[i + 1]
    if (char === " " || char === "\t") {
      i += 1
    } else if (char === "\\" && next === "\n") {
      i += 2
    } else if (char === "\n" || char === ";") {
      tokens.push({ kind: "op", op: ";" })
      i += 1
    } else if (char === "#") {
      const end = text.indexOf("\n", i)
      i = end < 0 ? text.length : end
    } else if (char === "&") {
      if (next === "&") {
        tokens.push({ kind: "op", op: "&&" })
        i += 2
      } else if (next === ">") {
        const append = text[i + 2] === ">"
        tokens.push({ kind: "redirect", fd: "&", op: append ? ">>" : ">" })
        i += append ? 3 : 2
      } else {
        tokens.push({ kind: "op", op: "&" })
        i += 1
      }
    } else if (char === "|") {
      tokens.push({ kind: "op", op: next === "|" ? "||" : "|" })
      i += next === "|" || next === "&" ? 2 : 1
    } else if (char === "(") {
      const end = skipParens(text, i)
      if (end < 0) return undefined
      tokens.push({ kind: "subshell" })
      i = end
    } else if (char === ")") {
      return undefined
    } else {
      const redirect = REDIRECT.exec(text.slice(i))
      if (redirect) {
        tokens.push({ kind: "redirect", fd: redirect[1]!, op: redirect[2]! })
        i += redirect[0].length
        continue
      }
      const word = readWord(text, i)
      if (!word) return undefined
      tokens.push(word[0])
      i = word[1]
    }
  }
  return tokens
}

/** The command lists of `text`: each pipeline is a list of commands. */
function parse(text: string): Array<Array<SimpleCommand>> | undefined {
  const tokens = tokenize(text)
  if (!tokens) return undefined
  const pipelines: Array<Array<SimpleCommand>> = []
  let pipeline: Array<SimpleCommand> = []
  let command: SimpleCommand = { words: [], redirects: [], complex: false }
  const endCommand = () => {
    if (command.words.length || command.redirects.length || command.complex)
      pipeline.push(command)
    command = { words: [], redirects: [], complex: false }
  }
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!
    if (token.kind === "word") command.words.push(token)
    else if (token.kind === "subshell") command.complex = true
    else if (token.kind === "redirect") {
      // A here-document's body is on the next lines: it is not commands.
      if (token.op === "<<" || token.op === "<<-") return undefined
      const target = tokens[i + 1]
      if (target?.kind !== "word") return undefined
      command.redirects.push({ fd: token.fd, op: token.op, target })
      i += 1
    } else if (token.op === "|") {
      endCommand()
    } else {
      endCommand()
      if (pipeline.length) pipelines.push(pipeline)
      pipeline = []
    }
  }
  endCommand()
  if (pipeline.length) pipelines.push(pipeline)
  return pipelines
}

type Target =
  | { kind: "terminal" }
  | { kind: "none" }
  | { kind: "file"; path: string }
  | { kind: "unknown" }

function fileTarget(word: Word): Target {
  if (word.dynamic || !word.text) return { kind: "unknown" }
  if (word.text === "/dev/null") return { kind: "none" }
  if (word.text.startsWith("/dev/")) return { kind: "terminal" }
  return { kind: "file", path: word.text }
}

/** Where the command's standard output goes after its redirects. */
function stdoutTarget(command: SimpleCommand): Target {
  let out: Target = { kind: "terminal" }
  let err: Target = { kind: "terminal" }
  for (const { fd, op, target } of command.redirects) {
    if (op.startsWith("<")) continue
    if (op === ">&") {
      if (/^\d+$/.test(target.text) && !target.dynamic) {
        if ((fd === "" || fd === "1") && target.text === "2") out = err
        else if (fd === "2" && target.text === "1") err = out
      } else if (target.text === "-") {
        if (fd === "" || fd === "1") out = { kind: "none" }
        else if (fd === "2") err = { kind: "none" }
      } else if (fd === "") {
        out = err = fileTarget(target)
      }
      continue
    }
    if (fd === "&") out = err = fileTarget(target)
    else if (fd === "" || fd === "1") out = fileTarget(target)
    else if (fd === "2") err = fileTarget(target)
  }
  // The redirects inside a subshell are not read.
  if (command.complex && out.kind === "terminal") return { kind: "unknown" }
  return out
}

/**
 * The file that a job's shell command sends its standard output to, for
 * example `/tmp/ai.log` in `make test > /tmp/ai.log 2>&1; echo done`.
 * With several commands (`&&`, `||`, `;`), it is the file of the first
 * command that sends its output to a file: that is usually the long one.
 * Only the last command of a pipeline counts. A relative path is relative
 * to the job's folder; it is undefined when a `cd` comes before it.
 */
export function redirectedOutputFile(command: string): string | undefined {
  const pipelines = parse(command)
  if (!pipelines) return undefined
  let changedFolder = false
  for (const pipeline of pipelines) {
    const last = pipeline.at(-1)
    const target = last ? stdoutTarget(last) : undefined
    if (target?.kind === "unknown") return undefined
    if (target?.kind === "file") {
      if (changedFolder && !/^[/~]/.test(target.path)) return undefined
      return target.path
    }
    if (
      pipeline.some((item) =>
        /^(cd|pushd|popd)$/.test(item.words[0]?.text ?? "")
      )
    )
      changedFolder = true
  }
  return undefined
}
