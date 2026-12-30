/**
 * Some apps put a file on the clipboard together with its path or name as
 * text (a clipboard history, a file manager). The file is an attachment then,
 * and the text is only noise.
 */

const FILE_PATH = /^(?:file:\/\/|~?\/|[a-z]:[\\/]).*\.[a-z0-9]{1,8}$/i

/** Whether the text has nothing but the paths or names of files. */
export function isPastedPath(
  text: string,
  files: ReadonlyArray<Pick<File, "name">>
) {
  const lines = text
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter(Boolean)
  return (
    lines.length > 0 &&
    lines.every(
      (line) => FILE_PATH.test(line) || files.some(({ name }) => name === line)
    )
  )
}

/**
 * Call it in the paste event. It looks at the text that the browser is about
 * to insert: Safari does not tell a page the text of a clipboard with files.
 */
export function keepOutPastedPaths(
  field: HTMLElement,
  files: ReadonlyArray<Pick<File, "name">>
) {
  const onInput = (event: InputEvent) => {
    if (event.inputType !== "insertFromPaste") return
    if (isPastedPath(event.data ?? "", files)) event.preventDefault()
  }
  field.addEventListener("beforeinput", onInput)
  // The browser inserts the text before it runs anything else.
  window.setTimeout(() => field.removeEventListener("beforeinput", onInput))
}
