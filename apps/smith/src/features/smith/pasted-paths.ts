const FILE_PATH = /^(?:file:\/\/|~?\/|[a-z]:[\\/]).*\.[a-z0-9]{1,8}$/i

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

export function keepOutPastedPaths(
  field: HTMLElement,
  files: ReadonlyArray<Pick<File, "name">>
) {
  const onInput = (event: InputEvent) => {
    if (event.inputType !== "insertFromPaste") return
    if (isPastedPath(event.data ?? "", files)) event.preventDefault()
  }
  field.addEventListener("beforeinput", onInput)
  window.setTimeout(() => field.removeEventListener("beforeinput", onInput))
}
