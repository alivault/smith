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

/// Draws an SVG to a bitmap with an offscreen web view, one time (the
/// result goes to `ImageCache`).
@MainActor
enum SVGSnapshot {
  static func isSVG(_ data: Data, response: URLResponse) -> Bool {
    if response.mimeType?.contains("svg") == true { return true }
    return String(decoding: data.prefix(1024), as: UTF8.self).contains("<svg")
  }

  static func render(_ data: Data, side: CGFloat = 64) async -> UIImage? {
    let view = WKWebView(frame: CGRect(x: 0, y: 0, width: side, height: side))
    view.isOpaque = false
    view.backgroundColor = .clear
    view.scrollView.backgroundColor = .clear
    // In the window, it would get the window's safe area as an inset (the
    // image moved down, out of the snapshot).
    view.scrollView.contentInsetAdjustmentBehavior = .never
    view.isUserInteractionEnabled = false
    // A web view out of a window does not draw: put it, nearly
    // transparent, behind the app's views while it draws.
    view.alpha = 0.01
    let window = UIApplication.shared.connectedScenes
      .compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
    window?.insertSubview(view, at: 0)
    defer { view.removeFromSuperview() }
    let html = """
      <html><head><meta name="viewport" content="width=\(Int(side)),initial-scale=1">
      <style>html,body{margin:0;background:transparent}img{position:fixed;left:0;top:0;width:\(Int(side))px;height:\(Int(side))px;object-fit:contain}</style>
      </head><body><img src="data:image/svg+xml;base64,\(data.base64EncodedString())"></body></html>
      """
    let waiter = LoadWaiter()
    view.navigationDelegate = waiter
    view.loadHTMLString(html, baseURL: nil)
    guard await waiter.finished() else { return nil }
    // The image decodes after the page loads.
    let decoded = try? await view.evaluateJavaScript(
      "new Promise(r => { const i = document.images[0]; if (i.complete) r(i.naturalWidth > 0); else { i.onload = () => r(true); i.onerror = () => r(false) } })"
    )
    guard (decoded as? Bool) != false else { return nil }
    let configuration = WKSnapshotConfiguration()
    configuration.afterScreenUpdates = true
    view.alpha = 1
    return try? await view.takeSnapshot(configuration: configuration)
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
