import { describe, expect, it } from "vite-plus/test"

import { formatDuration } from "./duration"

describe("formatDuration", () => {
  it("shows tenths of a second under one second", () => {
    expect(formatDuration(0)).toBe("0.0s")
    expect(formatDuration(400)).toBe("0.4s")
    expect(formatDuration(940)).toBe("0.9s")
  })

  it("shows whole seconds under one minute", () => {
    expect(formatDuration(950)).toBe("1s")
    expect(formatDuration(12_000)).toBe("12s")
    expect(formatDuration(12_499)).toBe("12s")
    expect(formatDuration(59_000)).toBe("59s")
  })

  it("shows minutes and seconds under one hour", () => {
    expect(formatDuration(59_600)).toBe("1m 0s")
    expect(formatDuration(64_000)).toBe("1m 4s")
    expect(formatDuration(3_599_000)).toBe("59m 59s")
  })

  it("shows hours and minutes from one hour", () => {
    expect(formatDuration(3_600_000)).toBe("1h 0m")
    expect(formatDuration(3_720_000)).toBe("1h 2m")
  })

  it("shows a negative duration as zero", () => {
    expect(formatDuration(-5_000)).toBe("0.0s")
  })
})
