import SwiftUI
import WebKit

/// A project's icon, as the web's `ProjectIcon`: its favicon when it has
/// one, else a folder. On a load error, or an image the app cannot draw,
/// the folder.
struct ProjectIcon: View {
  @Environment(AgentsStore.self) private var agents
  let project: String
  /// The size of the icon, in points at the default text size.
  var size: CGFloat = 17
  @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1

  var body: some View {
    let side = size * scale
    Group {
      if let url = agents.favicons[project]?.url {
        RemoteImage(url: url, fill: false) { failed in
          if failed { folder } else { Color.clear }
        }
        .clipShape(.rect(cornerRadius: side * 0.2))
      } else {
        folder
      }
    }
    .frame(width: side, height: side)
    .accessibilityHidden(true)
    .task(id: project) { await agents.loadFavicon(project) }
  }

  private var folder: some View {
    Image(systemName: "folder")
      .resizable()
      .scaledToFit()
      .fontWeight(.medium)
      .foregroundStyle(.secondary)
      .padding(size * scale * 0.06)
  }
}

/// Draws an SVG to a bitmap with an offscreen web view, one time for each
/// appearance (the result goes to `ImageCache`).
///
/// The page draws the SVG into a `<canvas>` at the pixel size and returns
/// it as a PNG (`toDataURL`), with its transparency. A snapshot of the web
/// view (`takeSnapshot`) came back opaque black with the iOS 27 SDK, even
/// for a plain circle: a black square in light mode, a white blob on black
/// in dark mode. A favicon's own `prefers-color-scheme` style follows the
/// app's appearance, so the caller asks for light or dark. The image in the
/// canvas did not follow the web view's appearance, so `forAppearance`
/// decides the SVG's `prefers-color-scheme` queries before it draws.
@MainActor
enum SVGSnapshot {
  static func isSVG(_ data: Data, response: URLResponse) -> Bool {
    if response.mimeType?.contains("svg") == true { return true }
    return String(decoding: data.prefix(1024), as: UTF8.self).contains("<svg")
  }

  /// The SVG's text with its `prefers-color-scheme` queries decided: the
  /// one that matches `dark` becomes always true, the other never.
  nonisolated static func forAppearance(_ data: Data, dark: Bool) -> String {
    let text = String(decoding: data, as: UTF8.self)
    guard
      let query = try? NSRegularExpression(
        pattern: #"\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)"#, options: .caseInsensitive)
    else { return text }
    var result = text
    for match in query.matches(in: text, range: NSRange(text.startIndex..., in: text)).reversed() {
      guard let whole = Range(match.range, in: text), let scheme = Range(match.range(at: 1), in: text) else { continue }
      let matches = (text[scheme].lowercased() == "dark") == dark
      // A condition in parentheses, so that `screen and (…)` stays valid.
      result.replaceSubrange(whole, with: matches ? "(min-width: 0px)" : "(max-width: 0px)")
    }
    return result
  }

  /// The SVG as an image of `side` points (square, the SVG centered and
  /// fitted), at the screen's scale.
  static func render(_ data: Data, side: CGFloat = 64, dark: Bool) async -> UIImage? {
    let window = UIApplication.shared.connectedScenes
      .compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
    let scale = window?.traitCollection.displayScale ?? 3
    let pixels = Int((side * scale).rounded())
    let view = WKWebView(frame: CGRect(x: 0, y: 0, width: side, height: side))
    view.isOpaque = false
    view.backgroundColor = .clear
    view.overrideUserInterfaceStyle = dark ? .dark : .light
    view.isUserInteractionEnabled = false
    // A web view out of a window may not run its page; this one is in the
    // window, transparent, behind the app's views.
    view.alpha = 0.01
    window?.insertSubview(view, at: 0)
    defer { view.removeFromSuperview() }
    let html = """
      <html><head><meta name="viewport" content="width=\(Int(side)),initial-scale=1">
      <meta name="color-scheme" content="light dark">
      <style>html,body{margin:0;background:transparent}</style></head><body></body></html>
      """
    let waiter = LoadWaiter()
    view.navigationDelegate = waiter
    view.loadHTMLString(html, baseURL: nil)
    guard await waiter.finished() else { return nil }
    let script = """
      const image = new Image();
      await new Promise((done, fail) => { image.onload = done; image.onerror = fail; image.src = source; });
      const canvas = document.createElement("canvas");
      canvas.width = pixels;
      canvas.height = pixels;
      const width = image.naturalWidth || pixels, height = image.naturalHeight || pixels;
      const fit = Math.min(pixels / width, pixels / height);
      const w = width * fit, h = height * fit;
      canvas.getContext("2d").drawImage(image, (pixels - w) / 2, (pixels - h) / 2, w, h);
      return canvas.toDataURL("image/png");
      """
    let source = "data:image/svg+xml;base64," + Data(forAppearance(data, dark: dark).utf8).base64EncodedString()
    guard
      let result = try? await view.callAsyncJavaScript(
        script, arguments: ["source": source, "pixels": pixels], contentWorld: .page),
      let url = result as? String,
      let comma = url.firstIndex(of: ","),
      let png = Data(base64Encoded: String(url[url.index(after: comma)...]))
    else { return nil }
    return UIImage(data: png, scale: scale)
  }

  private final class LoadWaiter: NSObject, WKNavigationDelegate {
    private var continuation: CheckedContinuation<Bool, Never>?
    private var result: Bool?

    func finished() async -> Bool {
      if let result { return result }
      return await withCheckedContinuation { continuation = $0 }
    }

    private func finish(_ value: Bool) {
      guard result == nil else { return }
      result = value
      continuation?.resume(returning: value)
      continuation = nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finish(true) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
      finish(false)
    }
    func webView(
      _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error
    ) { finish(false) }
  }
}
