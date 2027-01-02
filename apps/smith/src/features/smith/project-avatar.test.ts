import { expect, test } from "vite-plus/test"

import { projectAvatar } from "@/features/smith/project-avatar"

const projects = Array.from({ length: 300 }, (_, index) => `/code/app-${index}`)

test("a project always gets the same face, and another project another one", () => {
  expect(projectAvatar("/code/app")).toEqual(projectAvatar("/code/app"))
  const faces = new Set(
    projects.map((project) => JSON.stringify(projectAvatar(project)))
  )
  expect(faces.size).toBe(projects.length)
})

test("faces use many colors, and every path of a face is its own", () => {
  const drawings = projects.map(projectAvatar)
  expect(new Set(drawings.map(({ field }) => field)).size).toBeGreaterThan(10)
  for (const { layers } of drawings) {
    const paths = layers.map(({ d }) => d)
    expect(new Set(paths).size).toBe(paths.length)
  }
})
