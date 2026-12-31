import { describe, expect, test } from "vite-plus/test"

import { REPOSITORY_URL, whatsNewUrl } from "./release-links"

describe("whatsNewUrl", () => {
  test("compares a patch release with the one before it", () => {
    expect(whatsNewUrl("3.2.16")).toBe(
      `${REPOSITORY_URL}/compare/v3.2.15...v3.2.16`
    )
    expect(whatsNewUrl("3.2.1")).toBe(
      `${REPOSITORY_URL}/compare/v3.2.0...v3.2.1`
    )
  })

  test("after an update, compares with the version from before", () => {
    expect(whatsNewUrl("4.1.0", "4.0.2")).toBe(
      `${REPOSITORY_URL}/compare/v4.0.2...v4.1.0`
    )
  })

  test("after an update to a new major version, opens its release notes", () => {
    expect(whatsNewUrl("4.0.0", "3.2.14")).toBe(
      `${REPOSITORY_URL}/releases/tag/v4.0.0`
    )
  })

  test("opens the release page without a version to compare with", () => {
    for (const version of ["4.0.0", "1.2.0-beta.1"])
      expect(whatsNewUrl(version)).toBe(
        `${REPOSITORY_URL}/releases/tag/v${version}`
      )
  })
})
