export const REPOSITORY_URL = "https://github.com/alivault/smith"

function previousPatch(version: string) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  if (!match || match[3] === "0") return undefined
  return `${match[1]}.${match[2]}.${Number(match[3]) - 1}`
}

export function whatsNewUrl(version: string, from = previousPatch(version)) {
  const isNewMajor = from?.split(".")[0] !== version.split(".")[0]
  return from && from !== version && !isNewMajor
    ? `${REPOSITORY_URL}/compare/v${from}...v${version}`
    : `${REPOSITORY_URL}/releases/tag/v${version}`
}
