/**
 * A Mermaid diagram or a Vega(-Lite) chart, drawn by the same libraries as
 * the web app (mermaid 12, vega 6, vega-lite 6, vega-embed 7) in a
 * WebView. The app does not bundle them (several MB); the WebView loads
 * them from jsDelivr. Without a network, the card shows the source.
 *
 * The page posts its height, so the view is as tall as the drawing.
 */
import { useMemo, useState } from "react"
import { StyleSheet, Text, useColorScheme, View } from "react-native"
import { WebView } from "react-native-webview"

import { colors, type } from "./theme"

const CDN = "https://cdn.jsdelivr.net/npm"

/** JSON in a <script>: no "</script>" can end it early. */
function scriptJson(value: unknown) {
  return JSON.stringify(value).replace(/</g, "\\u003c")
}

function page(kind: "mermaid" | "vega", source: unknown, dark: boolean) {
  const scripts =
    kind === "mermaid"
      ? [`${CDN}/mermaid@12/dist/mermaid.min.js`]
      : [`${CDN}/vega@6`, `${CDN}/vega-lite@6`, `${CDN}/vega-embed@7`]
  const draw =
    kind === "mermaid"
      ? `mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: DARK ? "dark" : "default" });
         mermaid.render("smith-diagram", SOURCE).then((result) => { out.innerHTML = result.svg; done(); }, fail);`
      : `vegaEmbed(out, SOURCE, { actions: false, renderer: "svg", ...(DARK ? { theme: "dark" } : {}) }).then(done, fail);`
  return `<!doctype html>
<html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<style>
  html, body { margin: 0; padding: 0; background: transparent; }
  body { color: ${dark ? "#fff" : "#000"}; font: 13px -apple-system, system-ui; }
  #out { overflow-x: auto; }
  #out svg { display: block; margin: 0 auto; max-width: 100%; height: auto; }
</style>
</head><body><div id="out"></div>
<script>
  const DARK = ${dark};
  const SOURCE = ${scriptJson(source)};
  const post = (message) => window.ReactNativeWebView.postMessage(JSON.stringify(message));
  const done = () => requestAnimationFrame(() => post({ height: Math.ceil(document.body.scrollHeight) }));
  const fail = (error) => post({ error: String((error && error.message) || error) });
  let missing = false;
  window.addEventListener("error", (event) => {
    if (event.target && event.target.tagName === "SCRIPT") missing = true;
  }, true);
</script>
${scripts.map((src) => `<script src="${src}"></script>`).join("\n")}
<script>
  if (missing) post({ offline: true });
  else { try { ${draw} } catch (error) { fail(error); } }
</script>
</body></html>`
}

export function DiagramView({
  kind,
  source,
}: {
  kind: "mermaid" | "vega"
  source: unknown
}) {
  const dark = useColorScheme() === "dark"
  const html = useMemo(() => page(kind, source, dark), [kind, source, dark])
  const [height, setHeight] = useState(0)
  const [problem, setProblem] = useState<string>()

  if (problem)
    return (
      <View style={styles.problem}>
        <Text style={styles.problemText}>{problem}</Text>
        <Text style={styles.source} selectable>
          {typeof source === "string"
            ? source
            : JSON.stringify(source, null, 2)}
        </Text>
      </View>
    )

  return (
    <WebView
      originWhitelist={["*"]}
      source={{ html }}
      style={[styles.web, { height: height || 120 }]}
      scrollEnabled={false}
      // The drawing comes from the agent: no links out of the card.
      onShouldStartLoadWithRequest={(request) =>
        request.url === "about:blank" || request.url.startsWith(CDN)
      }
      onMessage={(event) => {
        try {
          const message = JSON.parse(event.nativeEvent.data) as {
            height?: number
            error?: string
            offline?: boolean
          }
          if (message.height) setHeight(message.height)
          if (message.offline)
            setProblem(
              `Could not load the ${kind === "mermaid" ? "diagram" : "chart"} library. Is the device online?`
            )
          if (message.error) setProblem(message.error)
        } catch {
          // Not a message of the page.
        }
      }}
      accessibilityLabel={kind === "mermaid" ? "Diagram" : "Chart"}
    />
  )
}

const styles = StyleSheet.create({
  web: { backgroundColor: "transparent", width: "100%" },
  problem: { gap: 6 },
  problemText: { ...type.footnote, color: colors.red },
  source: { ...type.mono, fontSize: 12, color: colors.secondaryLabel },
})
