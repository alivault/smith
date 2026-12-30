import { expect, test } from "vite-plus/test"

import { followsColorScheme, svgForColorScheme } from "./svg-color-scheme"

const svg = `<svg><style>@media (prefers-color-scheme: dark){path{fill:#fff}}
@media screen and (prefers-color-scheme:light) {path{fill:#000}}</style></svg>`

test("an SVG shows as in the given color scheme", () => {
  expect(followsColorScheme(svg)).toBe(true)
  expect(followsColorScheme("<svg><path/></svg>")).toBe(false)
  const dark = svgForColorScheme(svg, "dark")
  expect(dark).toContain("@media (min-width: 0){path{fill:#fff}}")
  expect(dark).toContain(
    "@media screen and (max-width: -1px) {path{fill:#000}}"
  )
  expect(svgForColorScheme(svg, "light")).toContain("@media (max-width: -1px){")
  expect(followsColorScheme(dark)).toBe(false)
})
