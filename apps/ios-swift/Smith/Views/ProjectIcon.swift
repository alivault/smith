import SwiftUI
import WebKit

enum IconFallback { case avatar, initials }

struct AgentIcon: View {
  @Environment(AgentsStore.self) private var agents
  let agent: AgentSummary
  var fallback = IconFallback.avatar
  var size: CGFloat = 32

  var body: some View {
    FaviconOrAvatar(
      project: agent.cwd ?? "",
      seed: ProjectAvatar.seed(machine: agents.machine, agent: agent.id, family: agent.family), fallback: fallback,
      size: size)
  }
}

struct ProjectIcon: View {
  @Environment(AgentsStore.self) private var agents
  let project: String
  var size: CGFloat = 32

  var body: some View {
    FaviconOrAvatar(project: project, seed: ProjectAvatar.seed(machine: agents.machine, project: project), size: size)
  }
}

private struct FaviconOrAvatar: View {
  @Environment(AgentsStore.self) private var agents
  @Environment(\.colorScheme) private var colorScheme
  let project: String
  let seed: String?
  var fallback = IconFallback.avatar
  let size: CGFloat
  @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1

  var body: some View {
    let side = size * min(scale, 1.6)
    let favicon = agents.favicons[project]
    Group {
      if let url = (colorScheme == .dark ? favicon?.darkURL : nil) ?? favicon?.url {
        RemoteImage(url: url, fill: false) { failed in
          if failed { drawn(side) } else { Color.clear }
        }
        .id(url)
        .clipShape(.rect(cornerRadius: side * 0.19))
      } else if favicon != nil {
        drawn(side)
      } else {
        Color.clear
      }
    }
    .frame(width: side, height: side)
    .accessibilityHidden(true)
    .task(id: project) { await agents.loadFavicon(project) }
  }

  @ViewBuilder private func drawn(_ side: CGFloat) -> some View {
    switch fallback {
    case .avatar: avatar
    case .initials: InitialsTile(machine: agents.machine, project: project, side: side)
    }
  }

  @ViewBuilder private var avatar: some View {
    if let seed {
      Image(uiImage: AvatarImages.image(seed))
        .resizable()
        .clipShape(.rect(cornerRadius: size * 0.22))
        .overlay { RoundedRectangle(cornerRadius: size * 0.22).strokeBorder(.primary.opacity(0.1)) }
    }
  }
}

private struct InitialsTile: View {
  @Environment(\.colorScheme) private var colorScheme
  let machine: String
  let project: String
  let side: CGFloat

  var body: some View {
    let hue = Double(ProjectInitials.hue(machine: machine, project: project))
    let isDark = colorScheme == .dark
    Text(ProjectInitials.letters(Format.projectName(project)))
      .font(.system(size: side / 2, weight: .semibold))
      .minimumScaleFactor(0.6)
      .lineLimit(1)
      .padding(.horizontal, side / 10)
      .foregroundStyle(isDark ? Self.color(0.93, 0.06, hue) : Self.color(0.4, 0.12, hue))
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(isDark ? Self.color(0.4, 0.09, hue) : Self.color(0.89, 0.075, hue))
      .clipShape(.rect(cornerRadius: side / 4))
  }

  private static func color(_ lightness: Double, _ chroma: Double, _ hue: Double) -> Color {
    let rgb = OKLCH(lightness: lightness, chroma: chroma, hue: hue).rgb
    return Color(.sRGB, red: rgb.red, green: rgb.green, blue: rgb.blue)
  }
}

@MainActor
private enum AvatarImages {
  private static let cache = NSCache<NSString, UIImage>()

  static func image(_ seed: String) -> UIImage {
    if let image = cache.object(forKey: seed as NSString) { return image }
    let size = CGSize(width: ProjectAvatar.side, height: ProjectAvatar.side)
    let image = UIGraphicsImageRenderer(size: size).image { ProjectAvatar(seed: seed).draw(in: $0.cgContext) }
    cache.setObject(image, forKey: seed as NSString)
    return image
  }
}

@MainActor
enum SVGSnapshot {
  static func isSVG(_ data: Data, response: URLResponse) -> Bool {
    if response.mimeType?.contains("svg") == true { return true }
    return String(decoding: data.prefix(1024), as: UTF8.self).contains("<svg")
  }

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
      result.replaceSubrange(whole, with: matches ? "(min-width: 0px)" : "(max-width: 0px)")
    }
    return result
  }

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
