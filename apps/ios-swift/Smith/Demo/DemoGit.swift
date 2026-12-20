import Foundation

/// The demo's git and GitHub: the branch line, the changed files (staged or
/// not), the branches, and the writes (stage, discard, commit, push, pull,
/// checkout, the commit actions), on the demo's own state; History's
/// search; and a repository on GitHub with a few Actions runs. Nothing
/// leaves the phone.
extension DemoWorld {
  func gitRoute(method: String, path: String, q: (String) -> String?, body: [String: Any]) -> Answer? {
    let cwd = (body["cwd"] as? String) ?? q("cwd") ?? ""
    switch (method, path) {
    case ("GET", "/api/git-status"):
      guard let project = projects[cwd] else { return json(["gitStatus": NSNull()]) }
      let count = project.base.count
      return json([
        "cwd": cwd,
        "gitStatus": [
          "branch": project.branch, "detached": false, "revision": String(project.commits.first?.hash.prefix(7) ?? ""),
          "dirty": count > 0, "changedFileCount": count, "ahead": project.ahead, "behind": project.behind,
          "inline": count > 0 ? "\(project.branch) · \(count) changes" : project.branch, "label": project.branch,
          "title": project.branch,
        ],
      ])
    case ("GET", "/api/git-changes"):
      guard let project = projects[cwd] else { return missing("Not a Git repository.") }
      let scope = q("gitScope") ?? "all"
      let files: [[String: Any]] =
        scope == "all" || scope == "files"
        ? project.base.keys.sorted().map { path in
          let new = project.base[path]! == nil
          let staged = project.staged.contains(path)
          return ["status": staged ? (new ? "A " : "M ") : (new ? "??" : " M"), "path": path]
        } : []
      let commits = scope == "all" || scope == "commits" ? project.commits.map(commitLine) : []
      let local: [[String: Any]] = project.branches.map { name in
        let current = name == project.branch
        return [
          "name": name, "current": current, "upstream": "origin/\(name)", "ahead": current ? project.ahead : 0,
          "behind": current ? project.behind : 0, "upstreamGone": false,
          "subject": current ? project.commits.first?.subject ?? "" : "Apply coupons before tax",
          "relativeDate": current ? "2 hours ago" : "3 days ago",
        ]
      }
      let remote: [[String: Any]] = project.remoteBranches.map {
        ["name": $0, "subject": $0.hasSuffix("tax-rounding") ? "Round tax per line" : "Show the order total with tax"]
      }
      return json([
        "cwd": cwd, "files": files, "commits": commits, "commitsHasMore": false, "commitsTotal": commits.count,
        "commitsLimit": 50, "unpushedCommitHashes": project.commits.prefix(project.ahead).map(\.hash),
        "localBranches": scope == "all" || scope == "branches" ? local : [],
        "remoteBranches": scope == "all" || scope == "branches" ? remote : [],
      ])
    case ("POST", "/api/git-stage"):
      guard var project = projects[cwd] else { return missing() }
      let action = body["action"] as? String ?? "stage"
      let file = body["path"] as? String
      switch action {
      case "stage-all": project.staged = Set(project.base.keys)
      case "unstage-all": project.staged = []
      case "unstage": if let file { project.staged.remove(file) }
      default: if let file { project.staged.insert(file) }
      }
      projects[cwd] = project
      return done(cwd)
    case ("POST", "/api/git-discard"):
      guard var project = projects[cwd] else { return missing() }
      let action = body["action"] as? String ?? "discard"
      let paths = action == "discard" ? [body["path"] as? String].compactMap { $0 } : Array(project.base.keys)
      for path in paths {
        guard let old = project.base[path] else { continue }
        if let old { project.files[path] = old } else { project.files[path] = nil }
        project.base[path] = nil
        project.staged.remove(path)
      }
      projects[cwd] = project
      return done(cwd)
    case ("POST", "/api/git-commit-message"):
      guard let project = projects[cwd], !project.base.isEmpty else { return json(["error": "No changes to commit"], status: 400) }
      let message =
        project.base.keys.contains("src/lib/theme.ts")
        ? "Add a dark mode that follows the system\n\nAdd \"dark\" to the theme type, a ThemeToggle in Settings, and save the choice."
        : project.base.count == 1 ? "Update \(project.base.keys.first!)" : "Update \(project.base.count) files"
      return json(["cwd": cwd, "message": message, "source": "ai"])
    case ("POST", "/api/git-commit"):
      guard var project = projects[cwd] else { return missing() }
      let message = (body["message"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      guard !message.isEmpty else { return json(["error": "commit message is required"], status: 400) }
      let include = body["includeUnstaged"] as? Bool ?? true
      let paths = include ? Array(project.base.keys) : Array(project.staged)
      guard !paths.isEmpty else {
        return json(["error": "nothing added to commit but untracked files present"], status: 400)
      }
      let subject = message.components(separatedBy: "\n").first ?? message
      let hash = (0..<40).map { _ in String("0123456789abcdef".randomElement()!) }.joined()
      project.commits.insert(
        DemoContent.Commit(
          hash: hash, author: "You", email: "you@example.com", daysAgo: 0, subject: subject,
          body: message.components(separatedBy: "\n").dropFirst().joined(separator: "\n")
            .trimmingCharacters(in: .whitespacesAndNewlines),
          files: paths.sorted().map { ($0, project.base[$0].flatMap { $0 } ?? "", project.files[$0] ?? "") }), at: 0)
      for path in paths {
        project.base[path] = nil
        project.staged.remove(path)
      }
      project.ahead += 1
      var pushed: [String]?
      if body["push"] as? Bool == true {
        pushed = project.commits.prefix(project.ahead).map(\.subject)
        project.ahead = 0
      }
      projects[cwd] = project
      return done(cwd, pushed: pushed)
    case ("POST", "/api/git-push"):
      guard var project = projects[cwd] else { return missing() }
      let pushed = project.commits.prefix(project.ahead).map(\.subject)
      project.ahead = 0
      projects[cwd] = project
      return done(cwd, pushed: pushed)
    case ("POST", "/api/git-fetch"):
      guard let project = projects[cwd] else { return missing() }
      let count = project.behind
      let message = count == 0 ? "Already up to date" : "\(count) \(count == 1 ? "commit" : "commits") to pull"
      return done(cwd, message: message)
    case ("POST", "/api/git-pull"):
      guard var project = projects[cwd] else { return missing() }
      project.behind = 0
      projects[cwd] = project
      return done(cwd)
    case ("POST", "/api/git-checkout"):
      guard var project = projects[cwd], let branch = body["branch"] as? String, !branch.isEmpty else {
        return json(["error": "branch is required"], status: 400)
      }
      if body["create"] as? Bool == true {
        guard !project.branches.contains(branch) else {
          return json(["error": "fatal: a branch named '\(branch)' already exists"], status: 400)
        }
        project.branches.append(branch)
      } else if !project.branches.contains(branch) {
        return json(["error": "fatal: invalid reference: \(branch)"], status: 400)
      }
      project.branch = branch
      project.ahead = 0
      projects[cwd] = project
      return done(cwd)
    case ("POST", "/api/git-commit-action"):
      guard var project = projects[cwd], let target = body["commit"] as? String,
        let commit = project.commits.first(where: { $0.hash.hasPrefix(target) })
      else { return missing("No such commit.") }
      switch body["action"] as? String {
      case "revert":
        project.commits.insert(
          DemoContent.Commit(
            hash: String(commit.hash.reversed()), author: "You", email: "you@example.com", daysAgo: 0,
            subject: "Revert \"\(commit.subject)\"", body: "This reverts commit \(commit.hash).",
            files: commit.files.map { ($0.0, $0.2, $0.1) }), at: 0)
        project.ahead += 1
      case "tag", "checkout", "cherry-pick", "reset", "rebase", "drop", "squash": break
      default: return json(["error": "unsupported commit action"], status: 400)
      }
      projects[cwd] = project
      return done(cwd)
    case ("GET", "/api/git-commits-search"):
      guard let project = projects[cwd] else { return missing() }
      let needle = (q("q") ?? "").lowercased()
      let found = project.commits.filter { commit in
        switch q("mode") {
        case "author": return commit.author.lowercased().contains(needle) || commit.email.contains(needle)
        case "file": return commit.files.contains { $0.0.lowercased().contains(needle) }
        case "code": return commit.files.contains { $0.2.lowercased().contains(needle) }
        default: return commit.subject.lowercased().contains(needle) || commit.body.lowercased().contains(needle)
        }
      }
      return json([
        "cwd": cwd, "mode": q("mode") ?? "message", "query": q("q") ?? "", "commits": found.map(commitLine),
        "commitsHasMore": false, "commitsTotal": found.count, "commitsLimit": 50,
        "unpushedCommitHashes": [Any](),
      ])
    case ("GET", "/api/git-commit-remote-url"):
      guard let commit = q("commit") else { return missing() }
      return json(["cwd": cwd, "commit": commit, "remoteUrl": "https://github.com/example/storefront/commit/\(commit)"])
    case ("GET", "/api/git-commit-diff") where q("path") == nil:
      // Compare with HEAD or with the parent: the commit's files.
      guard let project = projects[cwd], let target = q("commit"),
        let index = project.commits.firstIndex(where: { $0.hash.hasPrefix(target) })
      else { return missing("No such commit.") }
      let commits = q("mode") == "head" ? Array(project.commits[..<index]) : [project.commits[index]]
      let patch = commits.flatMap(\.files).map { DemoDiff.patch(path: $0.0, old: $0.1, new: $0.2) }
        .joined(separator: "\n")
      let short = project.commits[index].hash.prefix(7)
      return json([
        "cwd": cwd, "commit": target, "mode": q("mode") ?? "commit",
        "title": q("mode") == "head" ? "Changes since \(short)" : "Changes in \(short)", "patch": patch,
      ])
    case ("GET", "/api/gh-repo"):
      guard cwd == DemoContent.storefront else {
        return json(["cwd": cwd, "repo": ["available": false, "reason": "This folder's remote is not on GitHub."]])
      }
      return json([
        "cwd": cwd,
        "repo": [
          "available": true, "nameWithOwner": "example/storefront", "url": "https://github.com/example/storefront",
          "viewerLogin": "you", "viewerCanWrite": true, "defaultBranch": "main", "openIssues": 3,
          "openPullRequests": 2,
        ],
      ])
    case ("GET", "/api/github/runs"):
      let branch = q("branch")
      return json(["cwd": cwd, "runs": DemoRuns.runs.filter { branch == nil || $0["headBranch"] as? String == branch }])
    case ("POST", _) where path.hasPrefix("/api/github/runs/"):
      return json(["cwd": cwd])
    case ("GET", _) where path.hasPrefix("/api/github/runs/"):
      let parts = path.split(separator: "/")
      guard parts.count >= 4, let id = Int(parts[3]), var run = DemoRuns.runs.first(where: { $0["databaseId"] as? Int == id })
      else { return missing("No such run.") }
      if parts.count == 5 {
        return json([
          "cwd": cwd,
          "check": [
            "kind": "actions", "name": "test", "link": "https://github.com/example/storefront/actions", "runId": "\(id)",
            "jobId": q("job") ?? "", "log": DemoRuns.failedLog, "truncated": false,
          ],
        ])
      }
      run["attempt"] = 1
      run["jobs"] = DemoRuns.jobs(for: run)
      return json(["cwd": cwd, "run": run])
    default:
      return nil
    }
  }

  private func done(_ cwd: String, pushed: [String]? = nil, message: String? = nil) -> Answer {
    var object: [String: Any] = ["cwd": cwd, "stdout": "", "stderr": ""]
    if let pushed { object["pushedCommitMessages"] = pushed }
    if let message { object["message"] = message }
    return json(object)
  }
}

/// The demo's GitHub Actions runs.
enum DemoRuns {
  private static func iso(_ minutesAgo: Double) -> String {
    ISO8601DateFormatter().string(from: Date().addingTimeInterval(-minutesAgo * 60))
  }

  static var runs: [[String: Any]] {
    [
      run(101, "Add a dark mode that follows the system", "in_progress", "", "main", "push", 3),
      run(100, "Show the order total with tax on the cart page", "completed", "failure", "main", "push", 290),
      run(99, "Apply coupons before tax", "completed", "success", "feature/coupons", "pull_request", 1500),
      run(98, "Add a test for coupons in the checkout", "completed", "success", "main", "push", 2000),
      run(97, "Nightly", "completed", "cancelled", "main", "schedule", 3000),
    ]
  }

  private static func run(
    _ id: Int, _ title: String, _ status: String, _ conclusion: String, _ branch: String, _ event: String,
    _ minutesAgo: Double
  ) -> [String: Any] {
    [
      "databaseId": id, "name": "CI", "displayTitle": title, "status": status, "conclusion": conclusion,
      "event": event, "headBranch": branch, "headSha": "8f2c1d9", "createdAt": iso(minutesAgo),
      "updatedAt": iso(max(0, minutesAgo - 4)), "url": "https://github.com/example/storefront/actions/runs/\(id)",
      "workflowName": event == "schedule" ? "Nightly" : "CI",
    ]
  }

  static func jobs(for run: [String: Any]) -> [[String: Any]] {
    let status = run["status"] as? String ?? "completed"
    let conclusion = run["conclusion"] as? String ?? ""
    let created = (run["createdAt"] as? String).flatMap { try? Date($0, strategy: .iso8601) } ?? .now
    func at(_ seconds: Double) -> String { ISO8601DateFormatter().string(from: created.addingTimeInterval(seconds)) }
    func step(_ number: Int, _ name: String, _ state: String, _ result: String, _ from: Double, _ to: Double?) -> [String: Any] {
      ["number": number, "name": name, "status": state, "conclusion": result, "startedAt": at(from),
       "completedAt": to.map(at) ?? ""]
    }
    let running = status != "completed"
    let failed = conclusion == "failure"
    return [
      [
        "databaseId": 1, "name": "lint", "status": "completed", "conclusion": "success", "startedAt": at(5),
        "completedAt": at(52), "url": "https://github.com/example/storefront/actions/runs/1/job/1",
        "steps": [
          step(1, "Set up job", "completed", "success", 5, 8), step(2, "Install", "completed", "success", 8, 40),
          step(3, "Lint", "completed", "success", 40, 52),
        ],
      ],
      [
        "databaseId": 2, "name": "test", "status": running ? "in_progress" : "completed",
        "conclusion": running ? "" : failed ? "failure" : conclusion, "startedAt": at(6),
        "completedAt": running ? "" : at(131), "url": "https://github.com/example/storefront/actions/runs/1/job/2",
        "steps": [
          step(1, "Set up job", "completed", "success", 6, 9), step(2, "Install", "completed", "success", 9, 44),
          step(3, "Test", running ? "in_progress" : "completed", running ? "" : failed ? "failure" : "success", 44, running ? nil : 131),
          step(4, "Upload coverage", running ? "queued" : "completed", running ? "" : failed ? "skipped" : "success", 131, running ? nil : 133),
        ],
      ],
    ]
  }

  static let failedLog = """
    > storefront@1.4.0 test
    > vitest run

     ✓ tests/cart.test.ts (6 tests) 41ms
     × tests/checkout.test.ts > applies a coupon 18ms
       → expected 45 to be 40.5

     Test Files  1 failed | 1 passed (2)
          Tests  1 failed | 6 passed (7)
    Error: Process completed with exit code 1.
    """
}
