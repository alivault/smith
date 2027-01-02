export const MODEL_PART_BASE = "smith-model:///"
const EMPTY_PART_URL = "data:,"

export function modelPartUrl(
  requested: string,
  folder: string,
  rawUrl: (path: string) => string
) {
  if (/^(blob|data):/i.test(requested)) return requested
  if (!requested.startsWith(MODEL_PART_BASE)) return EMPTY_PART_URL
  return rawUrl(modelPartPath(requested.slice(MODEL_PART_BASE.length), folder))
}

function modelPartPath(name: string, folder: string) {
  const parts = folder.split("/").filter(Boolean)
  for (const part of decodedName(name).replaceAll("\\", "/").split("/")) {
    if (part === "..") parts.pop()
    else if (part && part !== ".") parts.push(part)
  }
  return `/${parts.join("/")}`
}

function decodedName(name: string) {
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

export function materialFileOf(obj: string) {
  return /^mtllib[ \t]+(.+?)[ \t]*$/m.exec(obj)?.[1]
}
