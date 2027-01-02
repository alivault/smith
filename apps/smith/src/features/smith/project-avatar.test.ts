import { expect, test } from "vite-plus/test"

import { avatarSeed, projectAvatar } from "@/features/smith/project-avatar"

const projects = Array.from({ length: 300 }, (_, index) => `/code/app-${index}`)

test("a project always gets the same face, and another project another one", () => {
  expect(projectAvatar("/code/app")).toEqual(projectAvatar("/code/app"))
  const faces = new Set(
    projects.map((project) => JSON.stringify(projectAvatar(project)))
  )
  expect(faces.size).toBe(projects.length)
})

test("faces use every palette, and every path of a quilt is its own", () => {
  const drawings = projects.map(projectAvatar)
  expect(new Set(drawings.map(({ field }) => field)).size).toBe(13)
  for (const { quilt } of drawings) {
    const paths = quilt.map(({ d }) => d)
    expect(new Set(paths).size).toBe(paths.length)
  }
})

test("a face has two eyes with the same space on both sides", () => {
  for (const { eyes } of projects.map(projectAvatar)) {
    const [left, right] = eyes.d
      .split("z")
      .filter(Boolean)
      .map((eye) => Number.parseFloat(eye.slice(1)))
    expect([10, 11, 12]).toContain(Math.round((right! - left!) / 2))
  }
})

test("each agent has its own face, which a new name, folder or edit keeps", () => {
  const seed = avatarSeed("local", "/work", { id: "s1", family: "s1" })
  expect(avatarSeed("local", "/other", { id: "s9", family: "s1" })).toBe(seed)
  expect(avatarSeed("local", "/work", { id: "s1" })).toBe(seed)
  expect(avatarSeed("local", "/work", { id: "s2" })).not.toBe(seed)
  expect(avatarSeed("m_1", "/work", { id: "s1" })).not.toBe(seed)
})

test("a new agent has no face until the server gives it an ID", () => {
  expect(avatarSeed("local", "/work", { id: "optimistic:1" })).toBeUndefined()
  expect(avatarSeed("local", "/work", { id: "draft:/work" })).toBeUndefined()
  expect(avatarSeed("local", "/work", {})).toBeUndefined()
})

test("a project without an agent has a face for each machine", () => {
  expect(avatarSeed("local", "/work/")).toBe(avatarSeed("local", "/work"))
  expect(avatarSeed("m_1", "/work")).not.toBe(avatarSeed("local", "/work"))
})
