import CryptoKit
import OSLog
import SwiftUI
import WebKit

/// A diagram to draw: a Mermaid diagram or a Vega-Lite (or Vega) chart, in
/// one appearance.
nonisolated struct DiagramKey: Hashable, Sendable {
  enum Kind: String, Sendable { case mermaid, chart }
  var kind: Kind
  /// The Mermaid text, or the chart's spec as JSON.
  var source: String
  var dark: Bool
}

enum DiagramResult {
  case image(UIImage)
  case error(String)
}

/// Draws diagrams with the web's libraries (Mermaid, Vega, Vega-Lite,
/// vega-embed: the same versions, in `Resources/Diagrams`, copied by
/// `scripts/diagram-libs.mjs`) in one hidden web view, and keeps the
/// images. The list's cells show plain images: no web view lives in the
/// list, and a drawn diagram has its height at once (the list measures it
/// the first time).
///
/// The web view loads on the first diagram and goes away 60 s after the
/// last one, with its memory (Mermaid alone is 5.5 MB of script).
@MainActor
final class Diagrams {
  static let shared = Diagrams()
  private static let log = Logger(subsystem: "net.aliabbas.smith", category: "diagrams")

  private let cache = NSCache<Box, Entry>()
  private var waiting: [DiagramKey: [CheckedContinuation<DiagramResult, Never>]] = [:]
  private var queue: [DiagramKey] = []
  private var drawing = false
  /// Diagrams not on disk: not looked for again until they are drawn.
  private var missing = Set<DiagramKey>()
  private var view: WKWebView?
  private var idle: Task<Void, Never>?

  private final class Box: NSObject {
    let key: DiagramKey
    init(_ key: DiagramKey) { self.key = key }
    override var hash: Int { key.hashValue }
    override func isEqual(_ object: Any?) -> Bool { (object as? Box)?.key == key }
  }

  private final class Entry {
    let result: DiagramResult
    init(_ result: DiagramResult) { self.result = result }
  }

  private init() {
    cache.totalCostLimit = 60 * 1024 * 1024
  }

  /// A drawn diagram: from memory, else from the disk cache (a PNG in
  /// Caches, from an earlier launch), so a diagram seen before has its
  /// size when the list measures it.
  func cached(_ key: DiagramKey) -> DiagramResult? {
    if let hit = cache.object(forKey: Box(key))?.result { return hit }
    guard !missing.contains(key) else { return nil }
    guard let file = Self.file(key), let data = try? Data(contentsOf: file),
      let image = UIImage(data: data, scale: Self.scale)
    else {
      missing.insert(key)
      return nil
    }
    let result = DiagramResult.image(image)
    remember(result, for: key)
    return result
  }

  private func remember(_ result: DiagramResult, for key: DiagramKey) {
    var cost = 1024
    if case .image(let image) = result, let cg = image.cgImage { cost = cg.bytesPerRow * cg.height }
    cache.setObject(Entry(result), forKey: Box(key), cost: cost)
  }

  /// The screen's scale: the images are drawn for it.
  private static var scale: CGFloat {
    UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first?
      .traitCollection.displayScale ?? 3
  }

  /// The disk cache's file of a diagram: a hash of what draws it.
  private static func file(_ key: DiagramKey) -> URL? {
    guard let folder = folder else { return nil }
    let text = "\(key.kind.rawValue)|\(key.dark)|\(scale)|\(key.source)"
    let hash = SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    return folder.appendingPathComponent(hash.prefix(40) + ".png")
  }

  private static let folder: URL? = {
    guard let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return nil }
    let folder = caches.appendingPathComponent("Diagrams", isDirectory: true)
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    return folder
  }()

  func draw(_ key: DiagramKey) async -> DiagramResult {
    if let hit = cached(key) { return hit }
    return await withCheckedContinuation { continuation in
      if waiting[key] != nil {
        waiting[key]?.append(continuation)
        return
      }
      waiting[key] = [continuation]
      queue.append(key)
      pump()
    }
  }

  /// Draw the diagrams of a conversation before they show, so that the
  /// list measures their final height. The last ones first: a
  /// conversation opens at its end.
  func prefetch(_ keys: [DiagramKey]) {
    for key in keys where cached(key) == nil && waiting[key] == nil {
      waiting[key] = []
      queue.insert(key, at: 0)
    }
    pump()
  }

  /// The diagrams of a turn's blocks: `show` calls with a diagram or a
  /// chart, and closed ```mermaid fences, in the app's appearance now.
  func prefetch(_ entries: [AssistantTurnView.Entry]) {
    let window = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
    let dark = window?.traitCollection.userInterfaceStyle == .dark
    var keys: [DiagramKey] = []
    for entry in entries {
      switch entry.block {
      case .tool(let tool) where tool.name == "show" && !tool.isError && !tool.running:
        let details = tool.details?.object
        if details?["kind"]?.string == "mermaid", let source = details?["data"]?.string {
          keys.append(DiagramKey(kind: .mermaid, source: source, dark: dark))
        } else if details?["kind"]?.string == "chart", let data = details?["data"] {
          keys.append(DiagramKey(kind: .chart, source: ShowCard.json(data), dark: dark))
        }
      case .text(let text) where !entry.streaming && text.text.contains("```mermaid"):
        for case .diagram(let code) in MarkdownBlock.blocks(text.text) {
          keys.append(DiagramKey(kind: .mermaid, source: code, dark: dark))
        }
      default:
        break
      }
    }
    if !keys.isEmpty { prefetch(keys) }
  }

  private func pump() {
    guard !drawing, !queue.isEmpty else { return }
    drawing = true
    idle?.cancel()
    let key = queue.removeFirst()
    Task { [self] in
      let start = ContinuousClock.now
      let result = await render(key)
      let elapsed = start.duration(to: .now)
      Self.log.info(
        "drew \(key.kind.rawValue, privacy: .public) in \(elapsed.formatted(.units(allowed: [.milliseconds])), privacy: .public)"
      )
      remember(result, for: key)
      missing.remove(key)
      if case .image(let image) = result, let png = image.pngData(), let file = Self.file(key) {
        try? png.write(to: file, options: .atomic)
      }
      for continuation in waiting.removeValue(forKey: key) ?? [] { continuation.resume(returning: result) }
      drawing = false
      if queue.isEmpty {
        idle = Task { [weak self] in
          try? await Task.sleep(for: .seconds(60))
          guard !Task.isCancelled else { return }
          self?.view?.removeFromSuperview()
          self?.view = nil
        }
      }
      pump()
    }
  }

  private func render(_ key: DiagramKey) async -> DiagramResult {
    guard let view = await webView() else { return .error("The diagram view did not load.") }
    let scale = view.window?.traitCollection.displayScale ?? 3
    do {
      let value = try await view.callAsyncJavaScript(
        "return await window.smithDraw(kind, source, dark, scale)",
        arguments: ["kind": key.kind.rawValue, "source": key.source, "dark": key.dark, "scale": scale],
        contentWorld: .page)
      guard let result = value as? [String: Any] else { return .error("The diagram could not be drawn.") }
      if let error = result["error"] as? String { return .error(error) }
      guard let url = result["png"] as? String, let comma = url.firstIndex(of: ","),
        let png = Data(base64Encoded: String(url[url.index(after: comma)...])),
        let image = UIImage(data: png, scale: scale)
      else { return .error("The diagram could not be drawn.") }
      return .image(image)
    } catch {
      return .error(error.localizedDescription)
    }
  }

  /// The hidden web view with the libraries, loaded on first use.
  private func webView() async -> WKWebView? {
    if let view { return view }
    guard let page = Bundle.main.url(forResource: "diagrams", withExtension: "html") else { return nil }
    let window = UIApplication.shared.connectedScenes
      .compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 1200, height: 800), configuration: configuration)
    view.isOpaque = false
    view.backgroundColor = .clear
    view.isUserInteractionEnabled = false
    view.accessibilityElementsHidden = true
    // A web view out of a window may not run its page; this one is in the
    // window, transparent, behind the app's views (as `SVGSnapshot`).
    view.alpha = 0.01
    window?.insertSubview(view, at: 0)
    let waiter = PageWaiter()
    view.navigationDelegate = waiter
    let start = ContinuousClock.now
    view.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
    guard await waiter.finished() else {
      view.removeFromSuperview()
      return nil
    }
    Self.log.info(
      "loaded the libraries in \(start.duration(to: .now).formatted(.units(allowed: [.milliseconds])), privacy: .public)"
    )
    self.view = view
    return view
  }

  private final class PageWaiter: NSObject, WKNavigationDelegate {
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

/// A drawn diagram: as wide as it is drawn, smaller when the row is
/// narrower (the web's `max-w-full`, `h-auto`), centered. A tap opens it
/// full screen to zoom. Until it is drawn, a 64 pt place (the web's
/// `min-h-16`).
struct DiagramView: View {
  let kind: DiagramKey.Kind
  let source: String
  var label = "Diagram"
  /// Called with Mermaid's message when it cannot read the source; then
  /// this view shows nothing (the caller shows the code).
  var onError: ((String) -> Void)?
  @Environment(\.colorScheme) private var colorScheme
  @State private var result: (key: DiagramKey, value: DiagramResult)?
  @State private var zoomed = false

  private var key: DiagramKey { DiagramKey(kind: kind, source: source, dark: colorScheme == .dark) }

  var body: some View {
    let key = key
    let current = Diagrams.shared.cached(key) ?? (result?.key == key ? result?.value : nil)
    Group {
      switch current {
      case .image(let image):
        Image(uiImage: image)
          .resizable()
          .aspectRatio(image.size, contentMode: .fit)
          .frame(maxWidth: image.size.width)
          .frame(maxWidth: .infinity)
          .contentShape(.rect)
          .onTapGesture { zoomed = true }
          .accessibilityElement(children: .ignore)
          .accessibilityLabel(label)
          .accessibilityAddTraits([.isImage, .isButton])
          .accessibilityHint("Opens the diagram full screen")
          .fullScreenCover(isPresented: $zoomed) {
            DiagramViewer(image: image, label: label)
          }
      case .error(let message):
        if onError == nil {
          Text(message)
            .font(.caption.monospaced())
            .foregroundStyle(.red)
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
      case nil:
        HStack(spacing: 8) {
          SmithSpinner(size: .xs, label: "Loading")
          Text("Loading…")
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .frame(maxWidth: .infinity, minHeight: 64, alignment: .leading)
      }
    }
    .task(id: key) {
      guard Diagrams.shared.cached(key) == nil else { return }
      let value = await Diagrams.shared.draw(key)
      guard !Task.isCancelled else { return }
      result = (key, value)
      if case .error(let message) = value { onError?(message) }
    }
    .onAppear {
      if case .error(let message) = Diagrams.shared.cached(key) { onError?(message) }
    }
  }
}

/// A diagram full screen: pinch and double tap to zoom, Close and Share.
private struct DiagramViewer: View {
  let image: UIImage
  let label: String
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    ZoomingImage(image: image, onTap: {})
      .ignoresSafeArea()
      .background(Color(.systemBackground))
      .overlay(alignment: .top) {
        HStack {
          Button {
            dismiss()
          } label: {
            Image(icon: .close)
              .font(.body.weight(.semibold))
              .frame(width: 44, height: 44)
          }
          .buttonStyle(.glass)
          .buttonBorderShape(.circle)
          .accessibilityLabel("Close")
          Spacer()
          let picture = Image(uiImage: image)
          ShareLink(item: picture, preview: SharePreview(label, image: picture)) {
            Image(icon: .share)
              .font(.body.weight(.semibold))
              .frame(width: 44, height: 44)
          }
          .buttonStyle(.glass)
          .buttonBorderShape(.circle)
          .accessibilityLabel("Share")
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
      }
      .accessibilityAction(.escape) { dismiss() }
  }
}

/// A complete ```mermaid block in a message, as the web's
/// `MermaidCodeBlock`: the code block's box with "MERMAID", a switch to
/// the code, and Copy; the diagram, or the code with Mermaid's error when
/// it cannot read it. While the reply streams, the block is code (the
/// parser makes this block only for a closed fence).
struct MermaidCodeBlock: View {
  let code: String
  @State private var showCode = false
  @State private var error: String?
  @State private var copied = 0

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 12) {
        Text("MERMAID")
          .font(.caption.weight(.medium))
          .tracking(0.6)
          .foregroundStyle(.secondary)
        Spacer()
        if error == nil {
          Button(showCode ? "Diagram" : "Code") { showCode.toggle() }
            .font(.caption)
            .foregroundStyle(.secondary)
            .buttonStyle(.borderless)
            .frame(minHeight: 44)
        }
        Button {
          UIPasteboard.general.string = code
          copied += 1
        } label: {
          Image(icon: copied > 0 ? .check : .copy)
            .font(.caption)
            .contentTransition(.symbolEffect(.replace))
            .frame(minWidth: 44, minHeight: 44)
        }
        .buttonStyle(.borderless)
        .accessibilityLabel("Copy Code")
      }
      .padding(.leading, 12)
      .padding(.trailing, 4)
      if showCode || error != nil {
        ScrollView(.horizontal, showsIndicators: false) {
          Text(code)
            .font(.system(.footnote, design: .monospaced))
            .fixedSize(horizontal: true, vertical: true)
            .textSelection(.enabled)
            .padding([.horizontal, .bottom], 12)
        }
      } else {
        DiagramView(kind: .mermaid, source: code, label: "Mermaid diagram") { error = $0 }
          .padding(12)
          .background(Color(.systemBackground))
      }
      if let error {
        Divider()
        Text("Mermaid could not draw this: \(error.components(separatedBy: "\n").first ?? error)")
          .font(.caption)
          .foregroundStyle(.red)
          .padding(.horizontal, 12)
          .padding(.vertical, 6)
      }
    }
    .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 12))
    .clipShape(.rect(cornerRadius: 12))
    .sensoryFeedback(.success, trigger: copied)
    .task(id: copied) {
      guard copied > 0 else { return }
      try? await Task.sleep(for: .seconds(1.5))
      copied = 0
    }
    .onChange(of: code) { error = nil }
  }
}
