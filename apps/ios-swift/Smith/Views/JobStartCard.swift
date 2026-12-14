import SwiftUI

/// An interactive `job_start` call while it runs, as the web's
/// `JobStartCard` (`features/smith/agent/jobs.tsx`): a sky box with the
/// job's name and what the agent asks, the job's output, and a field to
/// type into the job (a secure field when the job waits for a password).
///
/// The web shows a live xterm here. The app shows the job's plain-text
/// log (read each second, as the Agent tab's output page) and sends each
/// line with Return; Output opens the full output in the Agent tab.
/// The output box has a fixed height (the web's `h-56`), so new output
/// does not change the row's height.
struct JobStartCard: View {
  let block: ToolBlock
  @Environment(ConversationStore.self) private var store
  @State private var log = ""
  @State private var input = ""
  @State private var terminalId: String?
  @State private var sending = false
  @State private var error: String?

  /// The card shows for an interactive call that runs; else the row.
  static func isLive(_ block: ToolBlock) -> Bool {
    block.running && ToolText.args(block)?["interactive"]?.bool == true
  }

  private var job: AgentJob? {
    guard let callId = block.callId else { return nil }
    return store.panel?.jobs.first { $0.callId == callId }
  }

  private var name: String {
    if let name = job?.name, !name.isEmpty { return name }
    let name = ToolText.text(ToolText.args(block), "name")
    return name.isEmpty ? "Terminal" : name
  }

  private var prompt: String? {
    let prompt = job?.focus?.prompt ?? ToolText.args(block)?["prompt"]?.string
    return prompt?.isEmpty == false ? prompt : nil
  }

  var body: some View {
    let job = job
    let running = job?.isRunning == true
    VStack(alignment: .leading, spacing: 8) {
      header(job)
      if let job, running {
        output
        inputRow(job)
        if let error {
          Text(error).font(.caption).foregroundStyle(.red)
        }
      } else {
        Text("Starting…").font(.caption).foregroundStyle(.secondary)
      }
    }
    .font(.subheadline)
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Self.sky.opacity(0.05), in: .rect(cornerRadius: 12))
    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Self.sky.opacity(0.3)))
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("job-start-card")
    .task(id: job?.id) {
      guard let id = job?.id else { return }
      // Read the log each second while the job runs.
      while !Task.isCancelled {
        if let text = try? await store.api.jobLog(id, tail: 200), text != log { log = text }
        if self.job?.isRunning != true { break }
        try? await Task.sleep(for: .seconds(1))
      }
    }
  }

  /// Tailwind's sky-600, and sky-400 in dark mode.
  static let sky = Color(
    uiColor: UIColor { traits in
      traits.userInterfaceStyle == .dark
        ? UIColor(red: 0.22, green: 0.74, blue: 0.97, alpha: 1) : UIColor(red: 0.01, green: 0.52, blue: 0.78, alpha: 1)
    })

  private func header(_ job: AgentJob?) -> some View {
    HStack(spacing: 8) {
      Image(icon: .job).foregroundStyle(Self.sky).accessibilityHidden(true)
      Text(name).fontWeight(.medium).lineLimit(1)
      if let prompt {
        Text("· \(prompt)").foregroundStyle(.secondary).lineLimit(1)
      }
      Spacer(minLength: 0)
      if let job {
        Button {
          store.revealJob = job.id
        } label: {
          Text("Output")
            .font(.footnote.weight(.medium))
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
            .overlay { RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Color(.separator)) }
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Show the output of \(name)")
      }
    }
  }

  private var output: some View {
    ScrollView(.vertical) {
      Text(log.isEmpty ? " " : log)
        .font(.caption.monospaced())
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(8)
    }
    .defaultScrollAnchor(.bottom)
    .frame(height: 224)
    .background(Color(.systemBackground), in: .rect(cornerRadius: 6))
    .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Color(.separator)))
    .accessibilityLabel("Output of \(name)")
    .accessibilityValue(String(log.suffix(400)))
  }

  @ViewBuilder private func inputRow(_ job: AgentJob) -> some View {
    let secret = job.waiting?.secret == true
    HStack(spacing: 8) {
      Group {
        if secret {
          SecureField(job.waiting?.prompt?.isEmpty == false ? job.waiting!.prompt! : "Password", text: $input)
        } else {
          TextField("Type to \(name)", text: $input)
            .autocorrectionDisabled()
            .textInputAutocapitalization(.never)
        }
      }
      .font(.callout.monospaced())
      .submitLabel(.send)
      .onSubmit { send() }
      .padding(.horizontal, 10)
      .frame(minHeight: 44)
      .background(Color(.systemBackground), in: .rect(cornerRadius: 8))
      .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color(.separator)))
      Button {
        send()
      } label: {
        Image(icon: .send)
          .font(.body.weight(.semibold))
          .frame(width: 44, height: 44)
          .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .foregroundStyle(Self.sky)
      .disabled(sending)
      .accessibilityLabel(secret ? "Send the password" : "Send to \(name)")
    }
  }

  /// Send the line and Return to the job's terminal.
  private func send() {
    guard let job, !sending else { return }
    let data = input + "\r"
    sending = true
    error = nil
    Task {
      do {
        let id: String
        if let terminalId {
          id = terminalId
        } else {
          id = try await store.api.jobTerminal(job.id)
          terminalId = id
        }
        try await store.api.terminalInput(id, data: data)
        input = ""
      } catch {
        self.error = error.localizedDescription
      }
      sending = false
    }
  }
}
