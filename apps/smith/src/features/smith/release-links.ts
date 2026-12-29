export const REPOSITORY_URL = "https://github.com/alivault/smith"

/** The version before a patch release: the last number less one. */
function previousPatch(version: string) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  if (!match || match[3] === "0") return undefined
  return `${match[1]}.${match[2]}.${Number(match[3]) - 1}`
}

/**
 * What changed in a version: the commits since `from`, or since the release
 * before it. A minor or major release does not say which one that was, so
 * it opens its release page, which links the same comparison.
 */
export function whatsNewUrl(version: string, from = previousPatch(version)) {
  return from && from !== version
    ? `${REPOSITORY_URL}/compare/v${from}...v${version}`
    : `${REPOSITORY_URL}/releases/tag/v${version}`
}
