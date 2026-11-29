// Hardware keyboard commands for Smith on iPad.
//
// JS gives the commands that apply now (`setCommands`). They go into the
// app's main menu as UIKeyCommands, one menu for each group, so iPadOS
// shows them in the menu bar and in the shortcut overlay (hold ⌘), with
// their titles. A command runs through the responder chain and comes back
// to JS as an `onCommand` event with its ID.
//
// The menu comes from `UIApplication.buildMenu(with:)`, which this module
// swizzles: the app delegate belongs to Expo, and a config plugin would
// have to rewrite it. A key that a system command already uses is left to
// the system, because two commands with one key make UIKit throw.

import ExpoModulesCore
import UIKit

struct KeyCommandRecord: Record {
  @Field var id: String = ""
  @Field var title: String = ""
  /// A character, or escape, return, delete, up, down, left, right, tab.
  /// Empty: no key (a command of the Commands palette only).
  @Field var input: String = ""
  /// command, shift, alternate (option), control.
  @Field var modifiers: [String] = []
  /// The menu of the command in the menu bar.
  @Field var group: String = "Smith"
}

public class SmithKeyCommandsModule: Module {
  static weak var shared: SmithKeyCommandsModule?
  /// Read and written on the main thread only.
  static var commands: [KeyCommandRecord] = []

  public func definition() -> ModuleDefinition {
    Name("SmithKeyCommands")
    Events("onCommand")

    OnCreate {
      SmithKeyCommandsModule.shared = self
      DispatchQueue.main.async { SmithMenu.install() }
    }

    Function("setCommands") { (commands: [KeyCommandRecord]) in
      DispatchQueue.main.async {
        SmithKeyCommandsModule.commands = commands
        UIMenuSystem.main.setNeedsRebuild()
      }
    }
  }

  func fire(_ id: String) {
    sendEvent("onCommand", ["id": id])
  }
}

enum SmithMenu {
  private static var installed = false

  static func install() {
    guard !installed else { return }
    installed = true
    let original = #selector(UIResponder.buildMenu(with:))
    let replacement = #selector(UIApplication.smith_buildMenu(with:))
    guard
      let originalMethod = class_getInstanceMethod(UIApplication.self, original),
      let replacementMethod = class_getInstanceMethod(UIApplication.self, replacement)
    else { return }
    // UIApplication inherits buildMenu from UIResponder: add it to
    // UIApplication first, so the swap does not change all responders.
    if class_addMethod(
      UIApplication.self, original,
      method_getImplementation(replacementMethod),
      method_getTypeEncoding(replacementMethod))
    {
      class_replaceMethod(
        UIApplication.self, replacement,
        method_getImplementation(originalMethod),
        method_getTypeEncoding(originalMethod))
    } else {
      method_exchangeImplementations(originalMethod, replacementMethod)
    }
    UIMenuSystem.main.setNeedsRebuild()
  }

  static func flags(_ names: [String]) -> UIKeyModifierFlags {
    var flags: UIKeyModifierFlags = []
    for name in names {
      switch name {
      case "command": flags.insert(.command)
      case "shift": flags.insert(.shift)
      case "alternate", "option": flags.insert(.alternate)
      case "control": flags.insert(.control)
      default: break
      }
    }
    return flags
  }

  static func input(_ name: String) -> String {
    switch name {
    case "escape": return UIKeyCommand.inputEscape
    case "return": return "\r"
    case "tab": return "\t"
    case "delete": return UIKeyCommand.inputDelete
    case "up": return UIKeyCommand.inputUpArrow
    case "down": return UIKeyCommand.inputDownArrow
    case "left": return UIKeyCommand.inputLeftArrow
    case "right": return UIKeyCommand.inputRightArrow
    default: return name.lowercased()
    }
  }

  private static func key(_ input: String, _ flags: UIKeyModifierFlags) -> String {
    "\(flags.rawValue):\(input.lowercased())"
  }

  /// The keys of the commands in the menu now (the system's).
  private static func usedKeys(_ builder: UIMenuBuilder) -> Set<String> {
    var keys = Set<String>()
    func walk(_ element: UIMenuElement) {
      if let command = element as? UIKeyCommand, let input = command.input {
        keys.insert(key(input, command.modifierFlags))
      } else if let menu = element as? UIMenu {
        menu.children.forEach(walk)
      }
    }
    let roots: [UIMenu.Identifier] = [
      .application, .file, .edit, .format, .view, .window, .help,
    ]
    for identifier in roots {
      if let menu = builder.menu(for: identifier) { walk(menu) }
    }
    return keys
  }

  static func build(_ builder: UIMenuBuilder) {
    guard builder.system == .main else { return }
    let commands = SmithKeyCommandsModule.commands
    guard !commands.isEmpty else { return }
    // Smith's own commands replace these system menus: Find (⌘F), New
    // Window (⌘N), and Settings (⌘,, which opens the app's page in the
    // Settings app).
    for identifier: UIMenu.Identifier in [.find, .newScene, .preferences] {
      if builder.menu(for: identifier) != nil { builder.remove(menu: identifier) }
    }
    var used = usedKeys(builder)
    var groups: [String] = []
    var items: [String: [UIMenuElement]] = [:]
    for record in commands where !record.input.isEmpty {
      let input = input(record.input)
      let flags = flags(record.modifiers)
      let id = key(input, flags)
      // A key that is taken stays with its first command.
      guard !used.contains(id) else { continue }
      used.insert(id)
      let command = UIKeyCommand(
        title: record.title,
        action: #selector(UIResponder.smith_performKeyCommand(_:)),
        input: input,
        modifierFlags: flags,
        propertyList: record.id)
      command.wantsPriorityOverSystemBehavior = true
      if items[record.group] == nil {
        groups.append(record.group)
        items[record.group] = []
      }
      items[record.group]?.append(command)
    }
    let menus = groups.map { group in
      UIMenu(title: group, identifier: UIMenu.Identifier("net.aliabbas.smith.\(group)"), children: items[group] ?? [])
    }
    for menu in menus {
      if builder.menu(for: .window) != nil {
        builder.insertSibling(menu, beforeMenu: .window)
      } else if builder.menu(for: .help) != nil {
        builder.insertSibling(menu, beforeMenu: .help)
      } else {
        builder.insertChild(menu, atEndOfMenu: .root)
      }
    }
  }
}

extension UIApplication {
  @objc func smith_buildMenu(with builder: UIMenuBuilder) {
    // After the swap, this calls the original buildMenu.
    smith_buildMenu(with: builder)
    SmithMenu.build(builder)
  }
}

extension UIResponder {
  /// The action of every Smith key command. The first responder in the
  /// chain runs it, so it works with the focus anywhere.
  @objc func smith_performKeyCommand(_ sender: UIKeyCommand) {
    guard let id = sender.propertyList as? String else { return }
    SmithKeyCommandsModule.shared?.fire(id)
  }
}
