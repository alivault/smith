const COLOR_SCHEME_QUERY = /\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi

export function followsColorScheme(svg: string) {
  return svg.search(COLOR_SCHEME_QUERY) >= 0
}

export function svgForColorScheme(svg: string, scheme: "dark" | "light") {
  return svg.replace(COLOR_SCHEME_QUERY, (_query, asked: string) =>
    asked.toLowerCase() === scheme ? "(min-width: 0)" : "(max-width: -1px)"
  )
}
