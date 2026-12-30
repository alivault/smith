const COLOR_SCHEME_QUERY = /\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi

/** Whether an SVG has other colors in dark mode. */
export function followsColorScheme(svg: string) {
  return svg.search(COLOR_SCHEME_QUERY) >= 0
}

/**
 * An SVG that shows as in this color scheme, whatever the system has. In an
 * `<img>`, `prefers-color-scheme` must follow the `color-scheme` of the page,
 * but Safari takes the setting of the system. So the answer goes in place of
 * the question: a condition that is always true, or never.
 */
export function svgForColorScheme(svg: string, scheme: "dark" | "light") {
  return svg.replace(COLOR_SCHEME_QUERY, (_query, asked: string) =>
    asked.toLowerCase() === scheme ? "(min-width: 0)" : "(max-width: -1px)"
  )
}
