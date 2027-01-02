import SwiftUI
import UIKit

struct BrowserSection: View {
  let panel: AgentPanelState
  @Environment(ConversationStore.self) private var store
  @State private var thumbnail: BrowserSession?
  @Environment(\.scenePhase) private var scenePhase

  var body: some View {
    let browser = panel.browser ?? AgentBrowserState()
    let active = browser.activeTab?.id
    Section {
      if let handoff = panel.browserHandoff {
        BrowserHandoffRow(reason: handoff.prompt) {
          store.browserRequest = BrowserRequest(handoff: true)
        }
      }
      ForEach(browser.tabs) { tab in
        Button {
          store.browserRequest = BrowserRequest(tabId: tab.id)
        } label: {
          BrowserTabRow(tab: tab, active: tab.id == active, thumbnail: tab.id == active ? thumbnail?.frame : nil)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(tab.displayTitle)
        .accessibilityValue(tab.id == active ? "\(tab.host), shown page" : tab.host)
        .accessibilityHint("Shows the page live")
        .accessibilityIdentifier("browser-tab-\(tab.id)")
      }
    } header: {
      Text("Browser")
    }
    .task(id: "\(active ?? "")|\(scenePhase == .active)") {
      guard active != nil, scenePhase == .active else { return }
      let session = BrowserSession(client: store.client, context: store.api.context, agent: store.api.agentPath)
      session.minFrameInterval = 1
      thumbnail = session
      session.start()
      while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
      session.stop()
    }
  }
}

struct BrowserTabRow: View {
  let tab: BrowserTab
  let active: Bool
  let thumbnail: UIImage?
  @ScaledMetric(relativeTo: .body) private var iconSize: CGFloat = 20
  @Environment(\.dynamicTypeSize) private var typeSize

  var body: some View {
    let large = typeSize.isAccessibilitySize
    HStack(spacing: 12) {
      Group {
        if let data = tab.faviconData, let image = UIImage(data: data) {
          Image(uiImage: image).resizable().scaledToFit()
        } else {
          Image(icon: .browser).foregroundStyle(.secondary)
        }
      }
      .frame(width: iconSize, height: iconSize)
      VStack(alignment: .leading, spacing: 2) {
        Text(tab.displayTitle)
          .lineLimit(large ? 2 : 1)
          .fontWeight(active ? .semibold : .regular)
        if large {
          if active { Text("Shown").foregroundStyle(.tint).font(.footnote) }
          Text(tab.host).foregroundStyle(.secondary).lineLimit(1).font(.footnote)
        } else {
          HStack(spacing: 4) {
            if active {
              Text("Shown")
                .foregroundStyle(.tint)
                .fixedSize()
              Text("·").foregroundStyle(.tertiary)
            }
            Text(tab.host)
              .foregroundStyle(.secondary)
              .lineLimit(1)
          }
          .font(.footnote)
        }
      }
      Spacer(minLength: 8)
      if active && !large {
        Group {
          if let thumbnail {
            Image(uiImage: thumbnail).resizable().scaledToFill()
          } else {
            Color(.tertiarySystemFill)
          }
        }
        .frame(width: 72, height: 46)
        .clipShape(.rect(cornerRadius: 6))
        .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(.separator))
        .accessibilityHidden(true)
      }
      Image(icon: .chevronRight)
        .font(.footnote.weight(.semibold))
        .foregroundStyle(.tertiary)
        .accessibilityHidden(true)
    }
    .contentShape(.rect)
  }
}

private struct BrowserHandoffRow: View {
  let reason: String
  let open: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Label("The agent needs you", icon: .waitingForYou)
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(.tint)
      Text(reason)
      Button(action: open) {
        Label("Open Browser", icon: .browser)
      }
      .buttonStyle(.borderedProminent)
      .accessibilityIdentifier("browser-handoff-open")
    }
    .padding(.vertical, 4)
  }
}

struct BrowserHandoffCard: View {
  let block: ToolBlock
  @Environment(ConversationStore.self) private var store
  @State private var sending = false
  @State private var error: String?

  static func isHandoff(_ block: ToolBlock) -> Bool {
    block.name == "browser" && block.args?["action"]?.string == "handoff"
  }

  private var questionId: String { block.details?["questionId"]?.string ?? block.callId ?? "" }
  private var reason: String { block.args?["text"]?.string ?? "" }
  private var waiting: Bool {
    block.running || (store.panel?.questions.contains { $0.browser && $0.id == questionId } ?? false)
  }

  var body: some View {
    let waiting = waiting
    VStack(alignment: .leading, spacing: 10) {
      Label(waiting ? "The agent needs you" : "Browser handoff", icon: .browser)
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(waiting ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
      Text(reason)
      if waiting {
        Button {
          store.browserRequest = BrowserRequest(handoff: true)
        } label: {
          Label("Open Browser", icon: .browser)
        }
        .buttonStyle(.borderedProminent)
        .accessibilityIdentifier("handoff-open-browser")
        HStack {
          Button("Done") { answer("Done") }
          Button("I Can't Do It") { answer("I can't do it") }
        }
        .buttonStyle(.bordered)
        .disabled(sending || questionId.isEmpty)
      } else if !block.output.isEmpty {
        Text(block.output.components(separatedBy: "\n").first ?? "")
          .font(.footnote)
          .foregroundStyle(.secondary)
      }
      if let error {
        Text(error).font(.footnote).foregroundStyle(.red)
      }
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(.background.secondary, in: .rect(cornerRadius: 12))
    .overlay {
      if waiting { RoundedRectangle(cornerRadius: 12).strokeBorder(.tint, lineWidth: 1) }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("browser-handoff-card")
  }

  private func answer(_ value: String) {
    sending = true
    Task {
      do {
        try await store.answer(questionId: questionId, value: .string(value))
      } catch {
        self.error = error.localizedDescription
      }
      sending = false
    }
  }
}

struct UserTabCard: View {
  let block: ToolBlock
  @Environment(ConversationStore.self) private var store
  @State private var sharing = false
  @State private var sending = false
  @State private var error: String?

  static func isRequest(_ block: ToolBlock) -> Bool {
    block.name == "browser" && block.args?["action"]?.string == "use_user_tab"
  }

  private var questionId: String { block.details?["questionId"]?.string ?? block.callId ?? "" }
  private var waiting: Bool { block.running && block.details?["status"]?.string != "answered" }

  var body: some View {
    let waiting = waiting
    VStack(alignment: .leading, spacing: 10) {
      Label(
        waiting ? "The agent asks to use a tab in your Chrome" : "A tab of your Chrome", icon: .browserTabs
      )
      .font(.subheadline.weight(.semibold))
      .foregroundStyle(waiting ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
      if let text = block.args?["text"]?.string, !text.isEmpty { Text(text) }
      if waiting {
        HStack {
          Button {
            sharing = true
          } label: {
            Label("Share a Tab", icon: .browserTabs)
          }
          .buttonStyle(.borderedProminent)
          Button("Deny") { answer("Deny") }
            .buttonStyle(.bordered)
            .disabled(sending || questionId.isEmpty)
        }
        .sheet(isPresented: $sharing) {
          RemoteTabSheet(api: RemoteTabs(client: store.client, agentId: store.state.agentId ?? ""))
            .id(store.state.agentId)
            .id(store.client)
        }
      } else if !block.output.isEmpty {
        Text(block.output.components(separatedBy: "\n").first ?? "")
          .font(.footnote)
          .foregroundStyle(.secondary)
      }
      if let error {
        Text(error).font(.footnote).foregroundStyle(.red)
      }
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(.background.secondary, in: .rect(cornerRadius: 12))
    .overlay {
      if waiting { RoundedRectangle(cornerRadius: 12).strokeBorder(.tint, lineWidth: 1) }
    }
    .accessibilityElement(children: .contain)
  }

  private func answer(_ value: String) {
    sending = true
    Task {
      do {
        try await store.answer(questionId: questionId, value: .string(value))
      } catch {
        self.error = error.localizedDescription
      }
      sending = false
    }
  }
}

struct BrowserToolRow: View {
  let block: ToolBlock
  let key: String
  @Environment(ConversationStore.self) private var store

  var body: some View {
    HStack(alignment: .top, spacing: 8) {
      ToolRow(block: block, key: key)
      Button("Open") { store.browserRequest = BrowserRequest() }
        .font(.footnote.weight(.medium))
        .buttonStyle(.bordered)
        .buttonBorderShape(.capsule)
        .controlSize(.mini)
        .accessibilityLabel("Open the agent's browser")
        .accessibilityIdentifier("browser-tool-open")
    }
  }
}

struct BrowserLiveView: View {
  let request: BrowserRequest
  @Environment(ConversationStore.self) private var store
  @Environment(MachinesStore.self) private var machines
  let dismiss: () -> Void
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.openURL) private var openURL
  @State private var session: BrowserSession?
  @State private var keyboard = false
  @State private var editingAddress = false
  @State private var address = ""
  @State private var answering = false
  @State private var answerError: String?
  @State private var sawHandoff = false
  @State private var panel: Panel?
  @State private var stopSharing = false
  @State private var rightClick = false

  private enum Panel: String, Identifiable {
    case settings, servers, cookies
    var id: String { rawValue }
  }

  private var readOnly: Bool {
    #if DEBUG
      if UserDefaults.standard.bool(forKey: "browserReadOnly") { return true }
    #endif
    let id = store.client.machine
    guard store.client.isRemote, machines.supported, let machine = machines.machine(id) else { return false }
    return machine.state != .online
  }

  private var state: BrowserViewState? { session?.state }
  private var activeTab: BrowserTab? { state?.activeTab }

  var body: some View {
    content
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(Color(.secondarySystemBackground))
      .overlay(alignment: .top) { banners }
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { toolbar }
      .sheet(item: $panel) { item in
        if item == .cookies {
          CookieImportView(client: store.client) { _ in }
        } else {
          NavigationStack {
            Group {
              if item == .servers { DevServersView(client: store.client) }
              else { BrowserSettingsView(client: store.client) }
            }
            .toolbar {
              ToolbarItem(placement: .cancellationAction) { Button("Done") { panel = nil } }
            }
          }
        }
      }
      .alert("Go to Address", isPresented: $editingAddress) {
        TextField("Address", text: $address)
          .keyboardType(.URL)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
        Button("Cancel", role: .cancel) {}
        Button("Go") { session?.navigate(address) }
      }
      .background {
        KeyCatcher(active: $keyboard, onText: { session?.text($0) }, onKey: { session?.key($0) })
          .frame(width: 1, height: 1)
          .accessibilityHidden(true)
      }
      .task(id: scenePhase == .active) {
        guard scenePhase == .active else {
          session?.stop()
          return
        }
        let value = session ?? BrowserSession(client: store.client, context: store.api.context, agent: store.api.agentPath)
        session = value
        if value.state == nil { value.wantedTab = request.tabId }
        value.start()
      }
      .onDisappear { session?.stop() }
      .onChange(of: state?.handoff) { _, handoff in
        if handoff != nil { sawHandoff = true }
        if request.handoff, sawHandoff, handoff == nil { dismiss() }
      }
      .onChange(of: readOnly) { _, now in if now { keyboard = false } }
  }

  @ViewBuilder private var content: some View {
    if let state {
      if let userTab = state.userTab {
        ContentUnavailableView {
          Label("The agent is using a tab in your Chrome", icon: .browserTabs)
        } description: {
          Text([userTab.title, userTab.url].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "\n"))
        } actions: {
          Button("Stop Sharing", role: .destructive) { stopSharing = true }
            .disabled(readOnly || session?.connected != true)
            .confirmationDialog("Stop sharing this Chrome tab?", isPresented: $stopSharing, titleVisibility: .visible) {
              Button("Stop Sharing", role: .destructive) { session?.send(["type": "stop_user_tab"]) }
            }
        }
      } else if !state.open {
        ContentUnavailableView {
          Label(state.tabs.isEmpty ? "No Browser Open" : "The Browser Is Closed", icon: .browser)
        } description: {
          Text(state.tabs.isEmpty ? "Enter an address to open one." : "The agent's pages are saved.")
        } actions: {
          Button("Enter Address") { address = ""; editingAddress = true }.disabled(readOnly)
          Button("Dev Servers") { panel = .servers }
          if !state.tabs.isEmpty {
            Button("Open Again") { session?.reopen() }
              .disabled(readOnly)
          }
        }
      } else if let frame = session?.frame, let size = session?.pageSize, size.width > 0 {
        BrowserFrameView(
          image: frame, pageSize: size, interactive: !readOnly, label: activeTab?.displayTitle ?? "The agent's browser",
          onTap: {
            session?.click($0, right: rightClick)
            rightClick = false
          },
          onScroll: { point, dx, dy in session?.wheel(at: point, dx: dx, dy: dy) })
      } else {
        SmithLoader()
      }
    } else {
      SmithLoader(text: "Connecting…")
    }
  }

  @ViewBuilder private var banners: some View {
    VStack(spacing: 8) {
      if let handoff = state?.handoff {
        VStack(alignment: .leading, spacing: 8) {
          Text("\(Text("The agent needs you:").fontWeight(.semibold).foregroundStyle(.tint)) \(handoff.reason)")
          HStack {
            Button("Done") { answer(handoff, "Done") }
              .buttonStyle(.borderedProminent)
              .accessibilityIdentifier("browser-handoff-done")
            Button("I Can't Do It") { answer(handoff, "I can't do it") }
              .buttonStyle(.bordered)
          }
          .disabled(answering || readOnly)
          if let answerError {
            Text(answerError).font(.footnote).foregroundStyle(.red)
          }
        }
        .font(.subheadline)
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .glassEffect(in: .rect(cornerRadius: 16))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("browser-handoff-banner")
      }
      if let chooser = state?.fileChooser, let session, !readOnly {
        BrowserFileChooser(session: session, multiple: chooser.multiple == true)
      } else if state?.handoff == nil, state?.userTab == nil, state?.open == true, !readOnly,
        machines.machine(store.client.machine)?.features?.contains("browser-cookie-import") == true {
        CookieOffer(client: store.client) { panel = .cookies }
      }
      if rightClick { Button("Right-click next tap · Cancel") { rightClick = false }.buttonStyle(.bordered) }
      if readOnly {
        Label("View only", icon: .viewOnly)
          .font(.footnote.weight(.medium))
          .padding(.horizontal, 10)
          .padding(.vertical, 5)
          .glassEffect(in: .capsule)
          .accessibilityIdentifier("browser-view-only")
      }
      if let error = session?.error {
        Text(error)
          .font(.footnote)
          .foregroundStyle(.red)
          .padding(8)
          .glassEffect(in: .rect(cornerRadius: 10))
      }
    }
    .padding(.horizontal, 12)
    .padding(.top, 8)
  }

  @ToolbarContentBuilder private var toolbar: some ToolbarContent {
    ToolbarItem(placement: .principal) {
      Button {
        address = activeTab?.url ?? ""
        editingAddress = true
      } label: {
        VStack(spacing: 0) {
          Text(activeTab?.host.isEmpty == false ? activeTab!.host : "Agent's Browser")
            .font(.headline)
            .lineLimit(1)
          if let title = activeTab?.title, !title.isEmpty {
            Text(title).font(.caption).foregroundStyle(.secondary).lineLimit(1)
          }
        }
      }
      .buttonStyle(.plain)
      .disabled(readOnly || state?.userTab != nil)
      .accessibilityLabel("Address, \(activeTab?.url ?? "none")")
      .accessibilityHint("Edits the address")
      .accessibilityIdentifier("browser-address")
    }
    ToolbarItem(placement: .topBarTrailing) {
      Menu {
        Button("Dev Servers", icon: .devServer) { panel = .servers }
        Button("Browser Settings", systemImage: "gearshape") { panel = .settings }
        if state?.open == true && state?.userTab == nil && !readOnly {
          Button("Right-Click Next Tap", systemImage: "cursorarrow.click") { rightClick = true }
          Button("Escape") { session?.key("Escape") }
        }
        Button("Copy URL", icon: .copy) { UIPasteboard.general.string = activeTab?.url }
          .disabled(activeTab?.url.isEmpty ?? true)
        if let tab = activeTab, tab.isPublicWeb, let url = URL(string: tab.url) {
          Button("Open in Safari", icon: .openWeb) { openURL(url) }
        }
        if let tab = activeTab {
          Button("Close Page", icon: .close, role: .destructive) { session?.closeTab(tab.id) }
            .disabled(readOnly)
        }
      } label: {
        Label("More", icon: .more)
      }
      .accessibilityIdentifier("browser-more")
    }
    ToolbarItemGroup(placement: .bottomBar) {
      Button("Back", icon: .browserBack) { session?.back() }
        .disabled(activeTab == nil || readOnly)
        .accessibilityIdentifier("browser-back")
      Button("Forward", icon: .browserForward) { session?.forward() }
        .disabled(activeTab == nil || readOnly)
        .accessibilityIdentifier("browser-forward")
      Button("Reload", icon: .reload) { session?.reload() }
        .disabled(activeTab == nil || readOnly)
        .accessibilityIdentifier("browser-reload")
    }
    ToolbarSpacer(.flexible, placement: .bottomBar)
    ToolbarItemGroup(placement: .bottomBar) {
      Menu {
        Section("Pages") {
          ForEach(state?.tabs ?? []) { tab in
            Button(tab.displayTitle, icon: tab.id == state?.active ? .check : .browser) { session?.switchTab(tab.id) }
          }
        }
        if let tab = activeTab {
          Button("Close This Page", icon: .close, role: .destructive) { session?.closeTab(tab.id) }
        }
      } label: {
        Label("\(state?.tabs.count ?? 0) Pages", icon: .browserTabs)
      }
      .disabled(readOnly || (state?.tabs.isEmpty ?? true))
      .accessibilityIdentifier("browser-tabs")
      Button(keyboard ? "Hide Keyboard" : "Keyboard", icon: keyboard ? .keyboardOff : .keyboard) { keyboard.toggle() }
        .disabled(readOnly || state?.open != true)
        .accessibilityIdentifier("browser-keyboard")
    }
  }

  private func answer(_ handoff: BrowserHandoff, _ value: String) {
    answering = true
    answerError = nil
    Task {
      do {
        try await store.answer(questionId: handoff.questionId, value: .string(value))
        dismiss()
      } catch {
        answerError = error.localizedDescription
      }
      answering = false
    }
  }
}

struct BrowserFrameView: UIViewRepresentable {
  let image: UIImage
  let pageSize: CGSize
  let interactive: Bool
  let label: String
  let onTap: (CGPoint) -> Void
  let onScroll: (CGPoint, CGFloat, CGFloat) -> Void

  func makeUIView(context: Context) -> FrameScrollView { FrameScrollView() }

  func updateUIView(_ view: FrameScrollView, context: Context) {
    view.onTap = onTap
    view.onScroll = onScroll
    view.interactive = interactive
    view.update(image: image, pageSize: pageSize, label: label)
  }

  final class FrameScrollView: UIScrollView, UIScrollViewDelegate {
    let imageView = UIImageView()
    var onTap: ((CGPoint) -> Void)?
    var onScroll: ((CGPoint, CGFloat, CGFloat) -> Void)?
    var interactive = true
    private var pageSize: CGSize = .zero
    private var lastPan: CGPoint = .zero
    private let scrollPan = UIPanGestureRecognizer()

    override init(frame: CGRect) {
      super.init(frame: frame)
      delegate = self
      minimumZoomScale = 1
      maximumZoomScale = 4
      showsHorizontalScrollIndicator = false
      showsVerticalScrollIndicator = false
      contentInsetAdjustmentBehavior = .never
      bouncesZoom = true
      imageView.contentMode = .scaleToFill
      imageView.isUserInteractionEnabled = true
      imageView.isAccessibilityElement = true
      imageView.accessibilityTraits = [.image, .allowsDirectInteraction]
      imageView.accessibilityIdentifier = "browser-frame"
      imageView.layer.cornerRadius = 4
      imageView.layer.masksToBounds = true
      addSubview(imageView)
      let tap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
      imageView.addGestureRecognizer(tap)
      scrollPan.addTarget(self, action: #selector(panned(_:)))
      scrollPan.maximumNumberOfTouches = 1
      addGestureRecognizer(scrollPan)
      updatePans()
    }

    required init?(coder: NSCoder) { fatalError() }

    func update(image: UIImage, pageSize: CGSize, label: String) {
      imageView.image = image
      imageView.accessibilityLabel = label
      if pageSize != self.pageSize {
        self.pageSize = pageSize
        zoomScale = 1
        setNeedsLayout()
      }
    }

    override func layoutSubviews() {
      super.layoutSubviews()
      guard zoomScale == 1, bounds.width > 0 else { return center() }
      let size = BrowserGeometry.fitted(width: bounds.width, pageSize: pageSize)
      if imageView.bounds.size != size {
        imageView.frame = CGRect(origin: .zero, size: size)
        contentSize = size
      }
      center()
    }

    private func center() {
      let size = imageView.frame.size
      let top = max(0, (bounds.height - size.height) / 2)
      let side = max(0, (bounds.width - size.width) / 2)
      let insets = UIEdgeInsets(top: top, left: side, bottom: top, right: side)
      if contentInset != insets { contentInset = insets }
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { imageView }

    func scrollViewDidZoom(_ scrollView: UIScrollView) {
      center()
      updatePans()
    }

    private func updatePans() {
      let zoomed = zoomScale > 1.01
      panGestureRecognizer.isEnabled = zoomed
      scrollPan.isEnabled = !zoomed
    }

    @objc private func tapped(_ gesture: UITapGestureRecognizer) {
      guard interactive else { return }
      let point = gesture.location(in: imageView)
      if let page = BrowserGeometry.pagePoint(point, imageSize: imageView.bounds.size, pageSize: pageSize) {
        onTap?(page)
      }
    }

    @objc private func panned(_ gesture: UIPanGestureRecognizer) {
      guard interactive, imageView.bounds.width > 0 else { return }
      let location = gesture.location(in: imageView)
      switch gesture.state {
      case .began:
        lastPan = location
      case .changed:
        let scale = pageSize.width / imageView.bounds.width
        let dx = (lastPan.x - location.x) * scale
        let dy = (lastPan.y - location.y) * scale
        lastPan = location
        let clamped = CGPoint(
          x: min(max(location.x, 0), imageView.bounds.width), y: min(max(location.y, 0), imageView.bounds.height))
        if let page = BrowserGeometry.pagePoint(clamped, imageSize: imageView.bounds.size, pageSize: pageSize) {
          onScroll?(page, dx, dy)
        }
      default:
        break
      }
    }
  }
}

struct KeyCatcher: UIViewRepresentable {
  @Binding var active: Bool
  let onText: (String) -> Void
  let onKey: (String) -> Void

  func makeUIView(context: Context) -> CatcherView {
    let view = CatcherView()
    view.onDismiss = { active = false }
    return view
  }

  func updateUIView(_ view: CatcherView, context: Context) {
    view.onText = onText
    view.onKey = onKey
    view.onDismiss = { active = false }
    if active, !view.isFirstResponder {
      DispatchQueue.main.async { view.becomeFirstResponder() }
    } else if !active, view.isFirstResponder {
      DispatchQueue.main.async { view.resignFirstResponder() }
    }
  }

  final class CatcherView: UIView, UIKeyInput {
    var onText: ((String) -> Void)?
    var onKey: ((String) -> Void)?
    var onDismiss: (() -> Void)?

    var autocorrectionType: UITextAutocorrectionType = .no
    var autocapitalizationType: UITextAutocapitalizationType = .none
    var spellCheckingType: UITextSpellCheckingType = .no
    var smartQuotesType: UITextSmartQuotesType = .no
    var smartDashesType: UITextSmartDashesType = .no
    var smartInsertDeleteType: UITextSmartInsertDeleteType = .no
    var keyboardType: UIKeyboardType = .default

    override var canBecomeFirstResponder: Bool { true }
    var hasText: Bool { true }

    func insertText(_ text: String) {
      if text == "\n" { onKey?("Enter") } else { onText?(text) }
    }

    func deleteBackward() { onKey?("Backspace") }

    override init(frame: CGRect) {
      super.init(frame: frame)
      isAccessibilityElement = true
      accessibilityLabel = String(localized: "Keys for the agent's browser")
      accessibilityIdentifier = "browser-keys"
    }

    required init?(coder: NSCoder) { fatalError() }

    private func key(_ symbol: String, _ label: String, _ name: String) -> UIBarButtonItem {
      let item = UIBarButtonItem(
        image: UIImage(named: symbol), primaryAction: UIAction { [weak self] _ in self?.onKey?(name) })
      item.accessibilityLabel = label
      return item
    }

    private lazy var bar: UIToolbar = {
      let bar = UIToolbar(frame: CGRect(x: 0, y: 0, width: 320, height: 44))
      let done = UIBarButtonItem(
        systemItem: .done, primaryAction: UIAction { [weak self] _ in
          self?.resignFirstResponder()
          self?.onDismiss?()
        })
      bar.items = [
        key("lucide.arrow-right-to-line", String(localized: "Tab"), "Tab"),
        key("lucide.arrow-left", String(localized: "Left Arrow"), "ArrowLeft"),
        key("lucide.arrow-up", String(localized: "Up Arrow"), "ArrowUp"),
        key("lucide.arrow-down", String(localized: "Down Arrow"), "ArrowDown"),
        key("lucide.arrow-right", String(localized: "Right Arrow"), "ArrowRight"),
        .flexibleSpace(), done,
      ]
      return bar
    }()

    override var inputAccessoryView: UIView? { bar }
  }
}
