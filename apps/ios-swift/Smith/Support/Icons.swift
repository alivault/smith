import SwiftUI

/// The app's icons: Lucide (https://lucide.dev), as on the web
/// (`lucide-react`), each one the icon the web shows for the same thing.
/// Each case names what the icon means; its value is a custom symbol in
/// `Assets.xcassets/Lucide`, made by `scripts/lucide-symbols.mjs` from this
/// table (run it again after you add a case). They work as SF Symbols:
/// tint, Dynamic Type, the text baseline, menus, and the tab bar.
///
/// System glyphs stay where the system draws them: the navigation bar's
/// Back chevron, list disclosure chevrons, the search field, the share
/// sheet, and the keyboard.
struct Icon: Hashable, Sendable {
  /// The symbol's name in the asset catalog.
  let name: String
  private init(_ name: String) { self.name = name }

  // Tabs of an agent.
  static let conversation = Icon("lucide.messages-square")
  static let changes = Icon("lucide.diff")
  static let filesTab = Icon("lucide.folder")
  static let history = Icon("lucide.history")
  static let agent = Icon("lucide.bot")

  // Agent actions (the list and the More menu).
  static let newAgent = Icon("lucide.square-pen")
  static let rename = Icon("lucide.pencil")
  static let pin = Icon("lucide.pin")
  static let unpin = Icon("lucide.pin-off")
  static let markUnread = Icon("lucide.mail")
  static let markRead = Icon("lucide.mail-open")
  static let archive = Icon("lucide.archive")
  static let restore = Icon("lucide.archive-restore")
  static let restoreAndOpen = Icon("lucide.square-arrow-out-up-right")
  static let more = Icon("lucide.ellipsis")
  static let reorder = Icon("lucide.arrow-up-down")
  static let moveToTop = Icon("lucide.arrow-up-to-line")
  static let removeFromList = Icon("lucide.list-x")
  static let settings = Icon("lucide.settings")

  // The agent list.
  static let folder = Icon("lucide.folder")
  static let addInProject = Icon("lucide.circle-plus")
  static let subagentArrow = Icon("lucide.corner-down-right")
  static let parentLink = Icon("lucide.corner-left-up")
  static let waitingForYou = Icon("lucide.message-circle-question")
  static let pending = Icon("lucide.clock")
  static let laptop = Icon("lucide.laptop")
  static let server = Icon("lucide.server")
  static let serverRemoved = Icon("lucide.server-off")
  static let computer = Icon("lucide.monitor")

  // Status.
  static let done = Icon("lucide.circle-check")
  static let failed = Icon("lucide.circle-x")
  static let warning = Icon("lucide.triangle-alert")
  static let blocked = Icon("lucide.circle-alert")
  static let skipped = Icon("lucide.circle-minus")
  static let paused = Icon("lucide.circle-pause")
  static let stopped = Icon("lucide.circle-stop")
  static let connecting = Icon("lucide.refresh-cw")
  static let offline = Icon("lucide.wifi-off")
  static let approved = Icon("lucide.shield-check")
  static let notStarted = Icon("lucide.circle")
  static let active = Icon("lucide.circle-dot")

  // Choices of a question.
  static let radio = Icon("lucide.circle")
  static let radioOn = Icon("lucide.circle-dot")
  static let checkbox = Icon("lucide.square")
  static let checkboxOn = Icon("lucide.square-check")

  // The composer and the conversation.
  static let send = Icon("lucide.arrow-up")
  static let sendAnswer = Icon("lucide.circle-arrow-up")
  static let stop = Icon("lucide.square.fill")
  static let attach = Icon("lucide.plus")
  static let camera = Icon("lucide.camera")
  static let files = Icon("lucide.folder-open")
  static let pasteImage = Icon("lucide.clipboard-paste")
  static let image = Icon("lucide.image")
  static let imageError = Icon("lucide.image-off")
  static let question = Icon("lucide.message-circle-question")
  static let noMessages = Icon("lucide.message-square")
  static let steer = Icon("lucide.list-start")
  static let followUp = Icon("lucide.list-end")
  static let resume = Icon("lucide.play")
  static let queueEmpty = Icon("lucide.inbox")
  static let jumpFirst = Icon("lucide.arrow-up")
  static let jumpPrevious = Icon("lucide.arrow-up-to-line")
  static let jumpNext = Icon("lucide.arrow-down-to-line")
  static let jumpEnd = Icon("lucide.arrow-down")

  // The Agent tab.
  static let job = Icon("lucide.square-terminal")
  static let stopJob = Icon("lucide.square")
  static let timer = Icon("lucide.alarm-clock")
  static let watch = Icon("lucide.eye")
  static let subagent = Icon("lucide.bot-message-square")
  static let add = Icon("lucide.plus")
  static let markNotDone = Icon("lucide.undo-2")
  static let emptyPanel = Icon("lucide.panel-right")
  static let usage = Icon("lucide.gauge")

  // The Files tab.
  static let agentFolder = Icon("lucide.house")
  static let up = Icon("lucide.corner-left-up")
  static let codeFile = Icon("lucide.file-code")
  static let openedFile = Icon("lucide.file-symlink")
  static let search = Icon("lucide.search")
  static let browser = Icon("lucide.globe")
  static let browserBack = Icon("lucide.arrow-left")
  static let browserForward = Icon("lucide.arrow-right")
  static let browserTabs = Icon("lucide.app-window")
  static let keyboard = Icon("lucide.keyboard")
  static let keyboardOff = Icon("lucide.keyboard-off")
  static let keyTab = Icon("lucide.arrow-right-to-line")
  static let viewOnly = Icon("lucide.eye")

  // Dev servers and their Preview.
  static let devServer = Icon("lucide.app-window")
  static let forwardedPort = Icon("lucide.arrow-left-right")
  static let reload = Icon("lucide.rotate-cw")

  // Git.
  static let branch = Icon("lucide.git-branch")
  /// A subagent's worktree (the web's spawn card).
  static let worktree = Icon("lucide.git-fork")
  /// A subagent that waits on a job (the web's hourglass).
  static let waitingOnJob = Icon("lucide.hourglass")
  static let noChanges = Icon("lucide.circle-check")
  // Git actions (the web's git toolbar, review and history menus).
  static let stage = Icon("lucide.plus")
  static let unstage = Icon("lucide.minus")
  static let discard = Icon("lucide.undo-2")
  static let commit = Icon("lucide.git-commit-horizontal")
  static let push = Icon("lucide.upload")
  static let forcePush = Icon("lucide.chevrons-up")
  static let fetch = Icon("lucide.refresh-cw")
  static let pull = Icon("lucide.download")
  static let generate = Icon("lucide.wand-sparkles")
  static let tag = Icon("lucide.tag")
  // GitHub (the web's GitHub tab; Lucide has no GitHub mark).
  static let github = Icon("lucide.git-pull-request-arrow")
  static let rerun = Icon("lucide.rotate-ccw")
  static let cancelRun = Icon("lucide.circle-slash")
  static let runQueued = Icon("lucide.circle-dashed")
  static let runSkipped = Icon("lucide.circle-minus")
  static let notARepository = Icon("lucide.folder-x")
  static let file = Icon("lucide.file")
  static let textFile = Icon("lucide.file-text")
  static let videoFile = Icon("lucide.file-video-camera")
  static let audioFile = Icon("lucide.file-music")
  static let showLines = Icon("lucide.chevrons-up-down")

  // Machines and settings.
  static let machines = Icon("lucide.server")
  static let notifications = Icon("lucide.bell")
  static let reconnect = Icon("lucide.refresh-cw")
  static let update = Icon("lucide.circle-arrow-down")
  static let approve = Icon("lucide.shield-check")
  static let repair = Icon("lucide.wrench")
  static let connection = Icon("lucide.network")
  static let enable = Icon("lucide.circle-play")
  static let disable = Icon("lucide.circle-pause")
  static let manage = Icon("lucide.settings")
  static let openWeb = Icon("lucide.globe")
  static let externalLink = Icon("lucide.external-link")

  // Generic.
  static let copy = Icon("lucide.copy")
  static let check = Icon("lucide.check")
  static let close = Icon("lucide.x")
  static let delete = Icon("lucide.trash-2")
  static let edit = Icon("lucide.pencil")
  static let share = Icon("lucide.share")
  static let back = Icon("lucide.chevron-left")
  static let chevronRight = Icon("lucide.chevron-right")
  static let chevronDown = Icon("lucide.chevron-down")
  static let chevronUp = Icon("lucide.chevron-up")
}

/// `Icon`, for the views below: in `Label`, `Icon` is its generic parameter.
typealias AppIcon = Icon

extension Image {
  init(icon: AppIcon) {
    self.init(icon.name)
  }
}

extension Label where Title == Text, Icon == Image {
  init(_ title: some StringProtocol, icon: AppIcon) {
    self.init(title, image: icon.name)
  }
}

extension Button where Label == SwiftUI.Label<Text, Image> {
  init(_ title: some StringProtocol, icon: AppIcon, role: ButtonRole? = nil, action: @escaping () -> Void) {
    self.init(role: role, action: action) { SwiftUI.Label(title, icon: icon) }
  }
}

extension Menu where Label == SwiftUI.Label<Text, Image> {
  init(_ title: some StringProtocol, icon: AppIcon, @ViewBuilder content: () -> Content) {
    self.init(content: content) { SwiftUI.Label(title, icon: icon) }
  }
}

extension ContentUnavailableView where Label == SwiftUI.Label<Text, Image>, Description == Text?, Actions == EmptyView {
  init(_ title: some StringProtocol, icon: AppIcon, description: Text? = nil) {
    self.init(String(title), image: icon.name, description: description)
  }
}
