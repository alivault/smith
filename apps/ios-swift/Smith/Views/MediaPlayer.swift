import AVKit
import SwiftUI
import os

private let log = Logger(subsystem: "net.aliabbas.smith", category: "media")

struct MediaFileView: View {
  let url: URL
  let media: FileContent.MediaInfo
  let name: String
  var sharing = false
  var onShare: () -> Void = {}

  @State private var player: AVPlayer?
  @State private var failure: Failure?

  private struct Failure: Equatable {
    var title: String
    var detail: String
  }

  var body: some View {
    Group {
      if let failure {
        GeometryReader { geometry in
          ScrollView {
            ContentUnavailableView {
              Label(failure.title, icon: media.isVideo ? .videoFile : .audioFile)
            } description: {
              Text(failure.detail)
            } actions: {
              Button(action: onShare) {
                if sharing {
                  SmithSpinner(size: .md, label: "Preparing the file")
                } else {
                  Text("Share…")
                }
              }
              .buttonStyle(.borderedProminent)
              .disabled(sharing)
              .accessibilityIdentifier("media-share")
            }
            .frame(maxWidth: .infinity, minHeight: geometry.size.height)
            .accessibilityIdentifier("media-failure")
          }
        }
      } else if let player {
        MediaPlayerController(player: player, isVideo: media.isVideo)
          .ignoresSafeArea(edges: [.bottom, .horizontal])
          .accessibilityIdentifier("media-player")
      } else {
        SmithLoader()
      }
    }
    .task(id: url) { await prepare() }
    .onDisappear {
      if let player, MediaPiP.active?.player !== player { player.pause() }
    }
  }

  private func prepare() async {
    failure = nil
    if let player, MediaPiP.active?.player !== player { player.pause() }
    player = nil
    let asset = AVURLAsset(url: url)
    let start = ContinuousClock.now
    log.info("prepare \(name, privacy: .public)")
    do {
      guard try await asset.load(.isPlayable) else {
        failure = formatFailure()
        return
      }
    } catch {
      log.error("not playable: \(error.localizedDescription, privacy: .public)")
      failure = failure(for: error)
      return
    }
    log.info("playable after \(ContinuousClock.now - start, privacy: .public)")
    let item = AVPlayerItem(asset: asset)
    let player = AVPlayer(playerItem: item)
    let status = await ItemStatus.settled(item)
    log.info("status \(status.rawValue) after \(ContinuousClock.now - start, privacy: .public)")
    if Task.isCancelled { return }
    if status == .failed {
      failure = item.error.map { failure(for: $0) } ?? formatFailure()
      return
    }
    let session = AVAudioSession.sharedInstance()
    try? session.setCategory(.playback, mode: media.isVideo ? .moviePlayback : .default)
    try? session.setActive(true)
    self.player = player
    player.play()
  }

  private static let playable: Set<String> = ["mp4", "m4v", "mov", "mp3", "m4a", "aac", "wav", "flac"]

  private func formatFailure() -> Failure {
    let kind = media.isVideo ? "video" : "audio"
    let device = UIDevice.current.model
    let format = FilePaths.ext(name)
    if Self.playable.contains(format) {
      return Failure(
        title: "This \(kind) cannot play",
        detail:
          "It may be damaged, or use a codec that \(device) cannot play. Share the file to open it in another app, or save it to Files."
      )
    }
    return Failure(
      title: "This \(kind) format cannot play on \(device)",
      detail: format.isEmpty
        ? "Share the file to open it in another app, or save it to Files."
        : "\(format.uppercased()) files need another app. Share the file to open it in one, or save it to Files.")
  }

  private func failure(for error: Error) -> Failure {
    let error = error as NSError
    if error.domain == NSURLErrorDomain {
      return Failure(title: "Can't Load This File", detail: error.localizedDescription)
    }
    return formatFailure()
  }
}

private final class ItemStatus: @unchecked Sendable {
  private let lock = NSLock()
  private var continuation: CheckedContinuation<AVPlayerItem.Status, Never>?
  private var observation: NSKeyValueObservation?

  static func settled(_ item: AVPlayerItem) async -> AVPlayerItem.Status {
    let waiter = ItemStatus()
    return await withCheckedContinuation { continuation in
      waiter.lock.withLock { waiter.continuation = continuation }
      let observation = item.observe(\.status, options: [.initial, .new]) { item, _ in
        let status = item.status
        if status != .unknown { waiter.finish(status) }
      }
      waiter.lock.withLock { waiter.observation = observation }
    }
  }

  private func finish(_ status: AVPlayerItem.Status) {
    let continuation = lock.withLock {
      defer { self.continuation = nil }
      return self.continuation
    }
    continuation?.resume(returning: status)
    lock.withLock { observation }?.invalidate()
  }
}

@MainActor enum MediaPiP {
  static var active: AVPlayerViewController?
}

struct MediaPlayerController: UIViewControllerRepresentable {
  let player: AVPlayer
  let isVideo: Bool

  func makeUIViewController(context: Context) -> AVPlayerViewController {
    let controller = AVPlayerViewController()
    controller.player = player
    controller.delegate = context.coordinator
    controller.allowsPictureInPicturePlayback = isVideo
    controller.entersFullScreenWhenPlaybackBegins = false
    controller.exitsFullScreenWhenPlaybackEnds = true
    return controller
  }

  func updateUIViewController(_ controller: AVPlayerViewController, context: Context) {
    if controller.player !== player { controller.player = player }
  }

  func makeCoordinator() -> Coordinator { Coordinator() }

  @MainActor final class Coordinator: NSObject, AVPlayerViewControllerDelegate {
    func playerViewControllerWillStartPictureInPicture(_ controller: AVPlayerViewController) {
      MediaPiP.active = controller
    }

    func playerViewControllerDidStopPictureInPicture(_ controller: AVPlayerViewController) {
      if MediaPiP.active === controller { MediaPiP.active = nil }
    }

    func playerViewController(
      _ controller: AVPlayerViewController,
      restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completion: @escaping (Bool) -> Void
    ) {
      completion(controller.viewIfLoaded?.window != nil)
    }
  }
}

@MainActor enum FileShare {
  static func share(_ url: URL, name: String) async throws {
    let (download, response) = try await URLSession.shared.download(from: url)
    if let response = response as? HTTPURLResponse, !(200..<300).contains(response.statusCode) {
      throw APIError(status: response.statusCode, message: "The file did not download (\(response.statusCode)).")
    }
    let folder = FileManager.default.temporaryDirectory.appending(path: "Share/\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let file = folder.appending(path: name)
    try FileManager.default.moveItem(at: download, to: file)
    present(file)
  }

  private static func present(_ file: URL) {
    let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
      .first { $0.activationState == .foregroundActive }
    guard var top = scene?.keyWindow?.rootViewController else { return }
    while let next = top.presentedViewController { top = next }
    let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
    sheet.completionWithItemsHandler = { _, _, _, _ in
      try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
    }
    if let popover = sheet.popoverPresentationController {
      popover.sourceView = top.view
      popover.sourceRect = CGRect(x: top.view.bounds.maxX - 44, y: top.view.safeAreaInsets.top, width: 1, height: 1)
      popover.permittedArrowDirections = .up
    }
    top.present(sheet, animated: true)
  }
}
