import { describe, expect, test } from "vite-plus/test"

import {
  featuresOf,
  GIT_FEATURE,
  GIT_FEATURE_MARKER,
  hasServerFeature,
} from "@/features/smith/machine-store"
import { LOCAL_MACHINE_ID } from "@/lib/smith/machine"

/** Whether the views show: Git, and a plugin that always was one. */
const shows = (features: Array<string> | undefined) => ({
  git: hasServerFeature(features, GIT_FEATURE, GIT_FEATURE_MARKER),
  todo: hasServerFeature(features, "todo"),
})

describe("hasServerFeature", () => {
  test("a server with the Git plugin on, and off", () => {
    expect(shows(["git-plugin", "git", "todo"])).toEqual({
      git: true,
      todo: true,
    })
    expect(shows(["git-plugin"])).toEqual({ git: false, todo: false })
  })

  test("a server before the plugin has the git views", () => {
    // 3.2.16: git features without a plugin. Before that: no plugins.
    expect(shows(["git-status", "git-history", "todo"])).toEqual({
      git: true,
      todo: true,
    })
    expect(shows(["git-status"])).toEqual({ git: true, todo: false })
  })

  test("all views show while the features are not known", () => {
    expect(shows(undefined)).toEqual({ git: true, todo: true })
    expect(hasServerFeature([], undefined)).toBe(true)
  })
})

describe("featuresOf", () => {
  const machine = (id: string, features?: Array<string>) =>
    ({ id, ...(features ? { features } : {}) }) as never

  test("the local machine is no exception", () => {
    const features = ["git-plugin"]
    const snapshot = {
      loaded: true,
      machines: [machine(LOCAL_MACHINE_ID, features)],
    }
    expect(featuresOf(snapshot, {}, LOCAL_MACHINE_ID)).toBe(features)
  })

  test("before the hub answers, the last known features count", () => {
    const last = { [LOCAL_MACHINE_ID]: ["git-plugin"], far: ["git"] }
    const start = { loaded: false, machines: [] }
    expect(featuresOf(start, last, LOCAL_MACHINE_ID)).toEqual(["git-plugin"])
    expect(featuresOf(start, {}, LOCAL_MACHINE_ID)).toBeUndefined()
    // A remote machine that connects does not know its features yet.
    const connecting = { loaded: true, machines: [machine("far")] }
    expect(featuresOf(connecting, last, "far")).toEqual(["git"])
  })

  test("a hub that names no features of its own is older: all shows", () => {
    const snapshot = { loaded: true, machines: [machine(LOCAL_MACHINE_ID)] }
    const last = { [LOCAL_MACHINE_ID]: ["git-plugin"] }
    expect(featuresOf(snapshot, last, LOCAL_MACHINE_ID)).toBeUndefined()
  })
})
