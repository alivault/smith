import AVFoundation

/// Checks of the camera tile on a device: `-logCamera YES` prints its
/// steps (read them with `devicectl device process launch --console`).
nonisolated func cameraLog(_ text: @autoclosure () -> String) {
  #if DEBUG
    if UserDefaults.standard.bool(forKey: "logCamera") {
      print("[camera]", Date().formatted(.dateTime.minute().second().secondFraction(.fractional(2))), text())
    }
  #endif
}
import Photos
import SwiftUI

/// What the attach panel asks the composer to do. The composer runs it
/// when the panel has closed (a sheet cannot show over a closing sheet).
enum AttachAction: Equatable {
  case camera, allPhotos, files, paste
}

/// The composer's attach panel, as in Messages: a live camera tile and the
/// latest photos (tap to select, then Add), All Photos (the system
/// picker), Files, and Paste Image. A sheet over the composer: the
/// composer's interactive glass took the taps of a menu that opened over
/// it.
///
/// Compared as always equal: the composer builds it again while the agent
/// streams, and its own state keeps it (the photos, the selection).
struct AttachPanel: View, Equatable {
  /// The image data of the chosen photos.
  let onAdd: ([Data]) -> Void
  let onAction: (AttachAction) -> Void

  nonisolated static func == (left: AttachPanel, right: AttachPanel) -> Bool { true }

  @State private var library = PhotoStrip()
  @State private var selected: [String] = []
  @State private var adding = false
  @Environment(\.openURL) private var openURL

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      HStack {
        Text("Photos")
          .font(.headline)
        Spacer()
        Button {
          onAction(.allPhotos)
        } label: {
          HStack(spacing: 3) {
            Text("All Photos")
            Image(icon: .chevronRight).font(.footnote.weight(.semibold))
          }
        }
        .accessibilityLabel("All Photos")
      }
      .padding(.horizontal, 20)
      strip
      VStack(spacing: 10) {
        if !selected.isEmpty {
          Button {
            add()
          } label: {
            HStack {
              if adding { SmithSpinner(size: .md, color: .white) }
              Text(selected.count == 1 ? "Add 1 Photo" : "Add \(selected.count) Photos")
            }
            .frame(maxWidth: .infinity, minHeight: 30)
          }
          .buttonStyle(.glassProminent)
          .disabled(adding)
          .accessibilityIdentifier("attach-add")
        }
        HStack(spacing: 10) {
          actionButton("Upload Files", icon: .files, .files)
            .accessibilityHint("Attach images or upload files to this agent’s machine and insert their paths.")
          if PastingTextView.pasteboardHasImages {
            actionButton("Paste Image", icon: .pasteImage, .paste)
          }
        }
      }
      .padding(.horizontal, 20)
      Spacer(minLength: 0)
    }
    .padding(.top, 22)
    .animation(.snappy, value: selected)
    .task { await library.load() }
  }

  private func actionButton(_ title: String, icon: Icon, _ action: AttachAction) -> some View {
    Button {
      onAction(action)
    } label: {
      Label(title, icon: icon)
        .frame(maxWidth: .infinity, minHeight: 30)
    }
    .buttonStyle(.glass)
  }

  // MARK: - The strip

  private static let tile: CGFloat = 96

  @ViewBuilder private var strip: some View {
    ScrollView(.horizontal) {
      LazyHStack(spacing: 8) {
        CameraTile(size: Self.tile) { onAction(.camera) }
        switch library.access {
        case .denied:
          deniedTile
        case .unknown:
          SmithSpinner(size: .md).frame(width: Self.tile, height: Self.tile)
        case .full, .limited:
          ForEach(library.assets, id: \.localIdentifier) { asset in
            PhotoTile(
              asset: asset, manager: library.manager, size: Self.tile,
              order: selected.firstIndex(of: asset.localIdentifier).map { $0 + 1 }
            ) {
              toggle(asset.localIdentifier)
            }
          }
          if library.access == .limited {
            manageTile
          }
        }
      }
      .padding(.horizontal, 20)
    }
    .scrollIndicators(.hidden)
    .frame(height: Self.tile)
  }

  private var deniedTile: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text("Allow access to Photos to pick from your latest photos here.")
        .font(.footnote)
        .foregroundStyle(.secondary)
      Button("Open Settings") {
        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
      }
      .font(.footnote.weight(.semibold))
    }
    .frame(width: 220, height: Self.tile, alignment: .leading)
  }

  private var manageTile: some View {
    Button {
      library.manageLimited()
    } label: {
      VStack(spacing: 6) {
        Image(icon: .add)
          .font(.title2)
        Text("Manage")
          .font(.footnote)
      }
      .frame(width: Self.tile, height: Self.tile)
      .background(Color(.tertiarySystemFill), in: .rect(cornerRadius: 14, style: .continuous))
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Choose More Photos")
  }

  private func toggle(_ id: String) {
    if let index = selected.firstIndex(of: id) {
      selected.remove(at: index)
    } else if selected.count < ImageProcessing.maxImages {
      selected.append(id)
    }
  }

  private func add() {
    adding = true
    let ids = selected
    Task {
      let datas = await library.data(for: ids)
      adding = false
      onAdd(datas)
    }
  }
}

// MARK: - Photos

/// The latest photos of the library, newest first, with their access.
@MainActor @Observable final class PhotoStrip {
  enum Access { case unknown, denied, limited, full }

  private(set) var access = Access.unknown
  private(set) var assets: [PHAsset] = []
  let manager = PHCachingImageManager()
  @ObservationIgnored private var observer: LibraryObserver?

  static let count = 30

  func load() async {
    var status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    if status == .notDetermined {
      // Reading the library has no read-only level: `.readWrite` is the one
      // that lists photos.
      status = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
    }
    switch status {
    case .authorized: access = .full
    case .limited: access = .limited
    default:
      access = .denied
      return
    }
    fetch()
    if observer == nil {
      let observer = LibraryObserver { [weak self] in Task { @MainActor in self?.fetch() } }
      PHPhotoLibrary.shared().register(observer)
      self.observer = observer
    }
  }

  func fetch() {
    let options = PHFetchOptions()
    options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
    options.fetchLimit = Self.count
    let result = PHAsset.fetchAssets(with: .image, options: options)
    var list: [PHAsset] = []
    result.enumerateObjects { asset, _, _ in list.append(asset) }
    assets = list
  }

  /// Limited access: the system's picker of the photos that Smith sees.
  func manageLimited() {
    guard
      let root = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first?.keyWindow?
        .rootViewController
    else { return }
    var top = root
    while let presented = top.presentedViewController { top = presented }
    PHPhotoLibrary.shared().presentLimitedLibraryPicker(from: top)
  }

  /// The image data of these photos, in this order (also from iCloud).
  func data(for ids: [String]) async -> [Data] {
    let result = PHAsset.fetchAssets(withLocalIdentifiers: ids, options: nil)
    var byID: [String: PHAsset] = [:]
    result.enumerateObjects { asset, _, _ in byID[asset.localIdentifier] = asset }
    var datas: [Data] = []
    for id in ids {
      guard let asset = byID[id] else { continue }
      let options = PHImageRequestOptions()
      options.isNetworkAccessAllowed = true
      options.version = .current
      let data: Data? = await withCheckedContinuation { continuation in
        PHImageManager.default().requestImageDataAndOrientation(for: asset, options: options) { data, _, _, _ in
          continuation.resume(returning: data)
        }
      }
      if let data { datas.append(data) }
    }
    return datas
  }

  deinit {
    if let observer { PHPhotoLibrary.shared().unregisterChangeObserver(observer) }
  }
}

/// Tells when the library changes (a photo taken, or the limited choice).
private final class LibraryObserver: NSObject, PHPhotoLibraryChangeObserver, @unchecked Sendable {
  let changed: @Sendable () -> Void
  init(_ changed: @escaping @Sendable () -> Void) { self.changed = changed }
  func photoLibraryDidChange(_ changeInstance: PHChange) { changed() }
}

/// A photo of the strip: a square thumbnail; selected, it has a numbered
/// check, as in Messages.
private struct PhotoTile: View {
  let asset: PHAsset
  let manager: PHCachingImageManager
  let size: CGFloat
  /// Its place in the selection, from 1.
  let order: Int?
  let toggle: () -> Void
  @State private var image: UIImage?
  @Environment(\.displayScale) private var scale

  var body: some View {
    Button(action: toggle) {
      ZStack(alignment: .topTrailing) {
        Group {
          if let image {
            Image(uiImage: image).resizable().scaledToFill()
          } else {
            Color(.tertiarySystemFill)
          }
        }
        .frame(width: size, height: size)
        .clipShape(.rect(cornerRadius: 14, style: .continuous))
        .overlay {
          if order != nil {
            RoundedRectangle(cornerRadius: 14, style: .continuous)
              .strokeBorder(Color.accentColor, lineWidth: 3)
          }
        }
        ZStack {
          Circle()
            .fill(order != nil ? AnyShapeStyle(Color.accentColor) : AnyShapeStyle(.black.opacity(0.25)))
          Circle().strokeBorder(.white, lineWidth: 1.5)
          if let order {
            Text("\(order)").font(.caption.weight(.bold)).foregroundStyle(.white)
          }
        }
        .frame(width: 24, height: 24)
        .padding(6)
      }
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
    .accessibilityAddTraits(order != nil ? .isSelected : [])
    .task(id: asset.localIdentifier) { await loadImage() }
  }

  private var label: String {
    guard let date = asset.creationDate else { return "Photo" }
    return "Photo, \(date.formatted(.dateTime.month(.abbreviated).day().hour().minute()))"
  }

  private func loadImage() async {
    let options = PHImageRequestOptions()
    options.deliveryMode = .opportunistic
    options.isNetworkAccessAllowed = true
    let pixels = size * scale
    let stream = AsyncStream<UIImage> { continuation in
      let id = manager.requestImage(
        for: asset, targetSize: CGSize(width: pixels, height: pixels), contentMode: .aspectFill, options: options
      ) { image, info in
        if let image { continuation.yield(image) }
        let degraded = (info?[PHImageResultIsDegradedKey] as? Bool) ?? false
        if !degraded { continuation.finish() }
      }
      continuation.onTermination = { [manager] _ in manager.cancelImageRequest(id) }
    }
    for await next in stream { image = next }
  }
}

// MARK: - Camera

/// The first tile: the back camera live (muted, no capture), while the
/// panel shows. A tap opens the full camera. Without a camera (the
/// simulator) or without access, a plain tile that explains or asks.
private struct CameraTile: View {
  let size: CGFloat
  let open: () -> Void
  @State private var status = AVCaptureDevice.authorizationStatus(for: .video)
  @Environment(\.openURL) private var openURL

  private var hasCamera: Bool {
    UIImagePickerController.isSourceTypeAvailable(.camera) && AVCaptureDevice.default(for: .video) != nil
  }

  var body: some View {
    Button(action: tap) {
      ZStack(alignment: .bottomLeading) {
        if hasCamera && status == .authorized {
          // Dark until the first frame, then the preview fades in.
          Color(white: 0.12)
          CameraPreview()
        } else {
          Color(.tertiarySystemFill)
        }
        VStack(spacing: 4) {
          Image(icon: .camera)
            .font(.title3)
          if let note {
            Text(note)
              .font(.caption2)
              .multilineTextAlignment(.center)
          }
        }
        .foregroundStyle(hasCamera && status == .authorized ? AnyShapeStyle(.white) : AnyShapeStyle(.secondary))
        .shadow(color: .black.opacity(hasCamera && status == .authorized ? 0.4 : 0), radius: 3)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
      }
      .frame(width: size, height: size)
      .clipShape(.rect(cornerRadius: 14, style: .continuous))
    }
    .buttonStyle(.plain)
    .disabled(!hasCamera)
    .task {
      // Asked when the panel opens, so the tile shows the camera at once.
      status = AVCaptureDevice.authorizationStatus(for: .video)
      cameraLog("tile: camera \(hasCamera), access \(status.rawValue)")
      if hasCamera && status == .notDetermined {
        _ = await AVCaptureDevice.requestAccess(for: .video)
        status = AVCaptureDevice.authorizationStatus(for: .video)
        cameraLog("tile: access now \(status.rawValue)")
      }
    }
    .accessibilityLabel("Camera")
    .accessibilityValue(note ?? "")
    .accessibilityHint(hasCamera ? "Takes a photo to attach" : "")
  }

  private var note: String? {
    if !hasCamera { return "No camera" }
    switch status {
    case .denied, .restricted: return "Allow in Settings"
    default: return nil
    }
  }

  private func tap() {
    switch status {
    case .authorized:
      open()
    case .notDetermined:
      Task {
        _ = await AVCaptureDevice.requestAccess(for: .video)
        status = AVCaptureDevice.authorizationStatus(for: .video)
      }
    default:
      if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
    }
  }
}

/// The live view of the back camera. The shared session runs while a
/// preview is in a window. The view fades in at the first frame.
private struct CameraPreview: UIViewRepresentable {
  final class PreviewView: UIView {
    override static var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
    var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    private var previewing: NSKeyValueObservation?
    private var inWindow = false

    override init(frame: CGRect) {
      super.init(frame: frame)
      alpha = 0
      previewLayer.videoGravity = .resizeAspectFill
      previewLayer.masksToBounds = true
      previewing = previewLayer.observe(\.isPreviewing, options: [.initial, .new]) { [weak self] layer, _ in
        let on = layer.isPreviewing
        DispatchQueue.main.async {
          cameraLog("preview \(on ? "shows frames" : "has no frames"), frame \(self?.bounds.size ?? .zero)")
          UIView.animate(withDuration: on ? 0.25 : 0) { self?.alpha = on ? 1 : 0 }
        }
      }
    }

    required init?(coder: NSCoder) { fatalError() }

    override func didMoveToWindow() {
      super.didMoveToWindow()
      let now = window != nil
      guard now != inWindow else { return }
      inWindow = now
      cameraLog("preview in window: \(now)")
      if now {
        previewLayer.session = CameraSession.shared.session
        CameraSession.shared.retain()
      } else {
        CameraSession.shared.release()
      }
    }
  }

  func makeUIView(context: Context) -> PreviewView {
    let view = PreviewView()
    view.isUserInteractionEnabled = false
    view.isAccessibilityElement = false
    return view
  }

  func updateUIView(_ view: PreviewView, context: Context) {}
}

/// The one capture session of the camera tiles, with the back camera as
/// its only input. It runs while a preview is in a window, and stops a
/// second after the last one leaves (a tile built again does not stop it).
/// All its work is on its own queue (`startRunning` blocks).
final class CameraSession: @unchecked Sendable {
  static let shared = CameraSession()
  let session = AVCaptureSession()
  private let queue = DispatchQueue(label: "net.aliabbas.smith.camera-tile")
  private var configured = false
  private var users = 0
  private var observers: [NSObjectProtocol] = []

  private init() {
    #if DEBUG
      let names: [Notification.Name] = [
        AVCaptureSession.didStartRunningNotification, AVCaptureSession.didStopRunningNotification,
        AVCaptureSession.wasInterruptedNotification, AVCaptureSession.interruptionEndedNotification,
        AVCaptureSession.runtimeErrorNotification,
      ]
      observers = names.map { name in
        NotificationCenter.default.addObserver(forName: name, object: session, queue: nil) { note in
          cameraLog("session: \(name.rawValue) \(note.userInfo ?? [:])")
        }
      }
    #endif
  }

  func retain() {
    queue.async { [self] in
      users += 1
      guard AVCaptureDevice.authorizationStatus(for: .video) == .authorized else { return }
      if !configured {
        configured = true
        session.beginConfiguration()
        session.sessionPreset = .medium
        if let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
          let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input)
        {
          session.addInput(input)
        }
        session.commitConfiguration()
        cameraLog("session configured: inputs \(session.inputs.count)")
      }
      if !session.isRunning { session.startRunning() }
      cameraLog("session running: \(session.isRunning), users \(users)")
    }
  }

  func release() {
    queue.async { [self] in
      users -= 1
      queue.asyncAfter(deadline: .now() + 1) { [self] in
        guard users == 0, session.isRunning else { return }
        session.stopRunning()
        cameraLog("session stopped")
      }
    }
  }
}
