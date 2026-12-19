import SwiftUI
import UIKit

extension ToolBlock {
  /// Only include images the tool can actually show. Screenshot results
  /// sometimes store the sole image in details rather than in images.
  @MainActor var chatImages: [ConversationImage] {
    if name == "show" || (images?.isEmpty != false && ["browser", "preview", "preview_screenshot", "browser_screenshot"].contains(name)) {
      guard details?["kind"]?.string == "image", let path = details?["data"]?.string else { return [] }
      return [ConversationImage(url: path)]
    }
    if name != "ask_user", ToolRenderers.renderer(name)?.showImages == false { return [] }
    return images ?? []
  }
}

/// Opens the images of a conversation full screen. The conversation puts
/// one in the environment; a thumbnail calls `open(_:)` and marks itself as
/// the source of the zoom transition (`lightboxSource(_:)`).
@MainActor
@Observable
final class Lightbox {
  /// The open viewer.
  var request: Request?
  struct Reveal {
    let id = UUID()
    let url: URL
  }
  var reveal: Reveal?
  /// The namespace of the zoom transition (set by the conversation).
  @ObservationIgnored var namespace: Namespace.ID?
  /// All images of the conversation, in order, when the viewer opens.
  @ObservationIgnored var collect: () -> [URL] = { [] }
  /// The URL of an image path from the server (relative or absolute).
  @ObservationIgnored var resolve: (String) -> URL? = { URL(string: $0) }

  struct Request: Identifiable {
    let id = UUID()
    var images: [URL]
    var start: URL
  }

  func open(_ url: URL) {
    var images = collect()
    if !images.contains(url) { images = [url] }
    request = Request(images: images, start: url)
  }
}

extension View {
  /// A thumbnail that opens the image in the lightbox, zooming from here.
  func lightboxSource(_ url: URL?, label: String = "Image") -> some View {
    modifier(LightboxSource(url: url, label: label))
  }
}

private struct LightboxSource: ViewModifier {
  @Environment(Lightbox.self) private var lightbox: Lightbox?
  let url: URL?
  let label: String

  func body(content: Content) -> some View {
    if let lightbox, let url, let namespace = lightbox.namespace {
      content
        .matchedTransitionSource(id: url, in: namespace)
        .contentShape(.rect)
        .onTapGesture { lightbox.open(url) }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityAddTraits([.isButton, .isImage])
        .accessibilityHint("Opens the image")
    } else {
      content
    }
  }
}

/// The full-screen viewer: black, pinch and double-tap zoom (a UIKit scroll
/// view per image), swipes between the images of the conversation, a top
/// bar with Done, "n of m", and Share; a tap hides or shows the bar. The
/// zoom transition gives the drag down to close.
struct LightboxView: View {
  let images: [URL]
  let namespace: Namespace.ID?
  @State var current: URL
  let showInChat: (URL) -> Void
  @State private var barHidden = false
  @State private var loaded: [URL: UIImage] = [:]
  @Environment(\.dismiss) private var dismiss
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  private var index: Int { images.firstIndex(of: current) ?? 0 }

  var body: some View {
    TabView(selection: $current) {
      ForEach(images, id: \.self) { url in
        LightboxPage(url: url, onTap: { withAnimation(.easeInOut(duration: 0.2)) { barHidden.toggle() } }) {
          loaded[url] = $0
        }
        .tag(url)
        .accessibilityLabel("Image \((images.firstIndex(of: url) ?? 0) + 1) of \(images.count)")
        .accessibilityAddTraits(.isImage)
      }
    }
    .tabViewStyle(.page(indexDisplayMode: .never))
    .background(Color.black)
    .ignoresSafeArea()
    .overlay(alignment: .top) {
      if !barHidden { bar.transition(.opacity) }
    }
    // Hidden: its style follows the conversation (dark text in light
    // mode), unreadable on black.
    .statusBarHidden(true)
    .environment(\.colorScheme, .dark)
    .accessibilityAction(.escape) { dismiss() }
    .modifier(ZoomTransition(sourceID: current, namespace: reduceMotion ? nil : namespace))
  }

  private var bar: some View {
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
      if images.count > 1 {
        Text("\(index + 1) of \(images.count)")
          .font(.subheadline.weight(.semibold))
          .monospacedDigit()
          .foregroundStyle(.white)
      }
      Spacer()
      Button {
        showInChat(current)
        dismiss()
      } label: {
        Image(systemName: "text.bubble").frame(width: 44, height: 44)
      }
      .buttonStyle(.glass)
      .buttonBorderShape(.circle)
      .accessibilityLabel("Show in Chat")
      if let image = loaded[current] {
        let picture = Image(uiImage: image)
        ShareLink(item: picture, preview: SharePreview("Image", image: picture)) {
          Image(icon: .share)
            .font(.body.weight(.semibold))
            .frame(width: 44, height: 44)
        }
        .buttonStyle(.glass)
        .buttonBorderShape(.circle)
        .accessibilityLabel("Share")
      } else {
        Color.clear.frame(width: 60, height: 44)
      }
    }
    .padding(.horizontal, 16)
    .padding(.top, 8)
  }
}

/// The zoom from the thumbnail; with Reduce Motion, the cover's own
/// transition (the system fades it).
private struct ZoomTransition: ViewModifier {
  let sourceID: URL
  let namespace: Namespace.ID?

  func body(content: Content) -> some View {
    if let namespace {
      content.navigationTransition(.zoom(sourceID: sourceID, in: namespace))
    } else {
      content
    }
  }
}

/// Images from the server, kept in memory: thumbnails and the viewer share
/// them, so the viewer shows the full image at once.
@MainActor
enum ImageCache {
  private static let cache: NSCache<NSURL, UIImage> = {
    let cache = NSCache<NSURL, UIImage>()
    cache.totalCostLimit = 120 * 1024 * 1024
    return cache
  }()

  /// The SVG files, so that the other appearance draws without a fetch.
  private static var svgs: [URL: Data] = [:]

  /// An SVG has one image for each appearance (its own style can follow
  /// `prefers-color-scheme`); other images have one.
  private static func svgKey(_ url: URL, dark: Bool) -> NSURL {
    URL(string: url.absoluteString + (dark ? "#smith-svg-dark" : "#smith-svg-light"))! as NSURL
  }

  static func cached(_ url: URL, dark: Bool = false) -> UIImage? {
    cache.object(forKey: url as NSURL) ?? cache.object(forKey: svgKey(url, dark: dark))
  }

  static func load(_ url: URL, dark: Bool = false) async throws -> UIImage {
    if let image = cached(url, dark: dark) { return image }
    if let svg = svgs[url] { return try await renderSVG(svg, url: url, dark: dark) }
    let (data, response) = try await URLSession.shared.data(from: url)
    if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
      throw URLError(.badServerResponse)
    }
    if let image = UIImage(data: data) {
      // The cost in decoded bytes (what the image holds in memory), not
      // the compressed file's.
      cache.setObject(image, forKey: url as NSURL, cost: image.cgImage.map { $0.bytesPerRow * $0.height } ?? data.count)
      return image
    }
    // A project's favicon is often an SVG, which UIImage cannot draw.
    guard SVGSnapshot.isSVG(data, response: response) else { throw URLError(.cannotDecodeContentData) }
    svgs[url] = data
    return try await renderSVG(data, url: url, dark: dark)
  }

  private static func renderSVG(_ data: Data, url: URL, dark: Bool) async throws -> UIImage {
    guard let image = await SVGSnapshot.render(data, dark: dark) else { throw URLError(.cannotDecodeContentData) }
    let pixels = Int(image.size.width * image.scale * image.size.height * image.scale) * 4
    cache.setObject(image, forKey: svgKey(url, dark: dark), cost: pixels)
    return image
  }
}

/// An image from the server: a placeholder until it loads (`AsyncImage`
/// did not load the images of your messages in the conversation).
struct RemoteImage<Placeholder: View>: View {
  let url: URL?
  var fill = true
  @ViewBuilder var placeholder: (_ failed: Bool) -> Placeholder
  @Environment(\.colorScheme) private var colorScheme
  @State private var image: UIImage?
  /// The appearance that `image` was drawn for (an SVG differs).
  @State private var imageDark = false
  @State private var failed = false

  private struct Load: Equatable {
    var url: URL?
    var dark: Bool
  }

  var body: some View {
    let dark = colorScheme == .dark
    Group {
      if let image = (imageDark == dark ? image : nil) ?? url.flatMap({ ImageCache.cached($0, dark: dark) }) {
        if fill {
          Image(uiImage: image).resizable().scaledToFill()
        } else {
          Image(uiImage: image).resizable().scaledToFit()
        }
      } else {
        placeholder(failed)
      }
    }
    .task(id: Load(url: url, dark: dark)) {
      guard let url, image == nil || imageDark != dark else { return }
      do {
        image = try await ImageCache.load(url, dark: dark)
        imageDark = dark
      } catch {
        if !Task.isCancelled { failed = true }
      }
    }
  }
}

/// One image: loaded at full size, in a zooming UIKit scroll view.
private struct LightboxPage: View {
  let url: URL
  let onTap: () -> Void
  let onLoad: (UIImage) -> Void
  @State private var image: UIImage?
  @State private var failed = false

  var body: some View {
    ZStack {
      if let image {
        ZoomingImage(image: image, onTap: onTap)
      } else if failed {
        ContentUnavailableView("Could Not Load the Image", icon: .imageError)
      } else {
        SmithSpinner(size: .large, color: .white)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .task(id: url) {
      failed = false
      // Show the model image while the original loads. The server can also
      // answer with the model image if the original has expired.
      if image == nil, let preview = try? await ImageCache.load(url, dark: true), !Task.isCancelled {
        image = preview
        onLoad(preview)
      }
      if url.path.contains("/api/agent-image/"), url.query == nil, !Task.isCancelled,
        let original = try? await ImageCache.load(url.appending(queryItems: [.init(name: "size", value: "full")]), dark: true),
        !Task.isCancelled {
        image = original
        onLoad(original)
      }
      if !Task.isCancelled { failed = image == nil }
    }
  }
}

/// A UIKit scroll view with the image: SwiftUI's gestures gave no smooth
/// pinch with pan and rubber-banding. Pinch up to 4×; a double tap zooms to
/// the tapped point and back; one tap (after the double tap fails) calls
/// `onTap`.
struct ZoomingImage: UIViewRepresentable {
  let image: UIImage
  let onTap: () -> Void

  func makeUIView(context: Context) -> ZoomScrollView {
    let view = ZoomScrollView(image: image)
    view.onTap = onTap
    return view
  }

  func updateUIView(_ view: ZoomScrollView, context: Context) {
    view.replaceImage(image)
    view.onTap = onTap
  }
}

final class ZoomScrollView: UIScrollView, UIScrollViewDelegate {
  private let imageView: UIImageView
  var onTap: () -> Void = {}
  private var lastSize: CGSize = .zero

  init(image: UIImage) {
    imageView = UIImageView(image: image)
    super.init(frame: .zero)
    delegate = self
    minimumZoomScale = 1
    maximumZoomScale = 4
    showsVerticalScrollIndicator = false
    showsHorizontalScrollIndicator = false
    contentInsetAdjustmentBehavior = .never
    decelerationRate = .fast
    imageView.contentMode = .scaleAspectFit
    imageView.isAccessibilityElement = false
    addSubview(imageView)
    let double = UITapGestureRecognizer(target: self, action: #selector(doubleTapped(_:)))
    double.numberOfTapsRequired = 2
    addGestureRecognizer(double)
    let single = UITapGestureRecognizer(target: self, action: #selector(singleTapped))
    single.require(toFail: double)
    addGestureRecognizer(single)
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard bounds.size != lastSize, bounds.width > 0 else { return }
    lastSize = bounds.size
    // The image fits the view at zoom 1.
    zoomScale = 1
    let size = image.map { fit($0.size, in: bounds.size) } ?? bounds.size
    imageView.frame = CGRect(origin: .zero, size: size)
    contentSize = size
    center()
  }

  // Keep the current pan and zoom as the sharper version arrives.
  func replaceImage(_ image: UIImage) {
    if imageView.image !== image { imageView.image = image }
  }

  private var image: UIImage? { imageView.image }

  private func fit(_ size: CGSize, in box: CGSize) -> CGSize {
    guard size.width > 0, size.height > 0 else { return box }
    let scale = min(box.width / size.width, box.height / size.height)
    return CGSize(width: size.width * scale, height: size.height * scale)
  }

  /// Keep the image in the middle while it is smaller than the view.
  private func center() {
    let x = max(0, (bounds.width - contentSize.width) / 2)
    let y = max(0, (bounds.height - contentSize.height) / 2)
    contentInset = UIEdgeInsets(top: y, left: x, bottom: y, right: x)
  }

  func viewForZooming(in scrollView: UIScrollView) -> UIView? { imageView }

  func scrollViewDidZoom(_ scrollView: UIScrollView) { center() }

  @objc private func singleTapped() { onTap() }

  @objc private func doubleTapped(_ recognizer: UITapGestureRecognizer) {
    if zoomScale > minimumZoomScale + 0.01 {
      setZoomScale(minimumZoomScale, animated: true)
    } else {
      let point = recognizer.location(in: imageView)
      let scale = min(maximumZoomScale, 2.5)
      let size = CGSize(width: bounds.width / scale, height: bounds.height / scale)
      zoom(to: CGRect(x: point.x - size.width / 2, y: point.y - size.height / 2, width: size.width, height: size.height), animated: true)
    }
  }
}
