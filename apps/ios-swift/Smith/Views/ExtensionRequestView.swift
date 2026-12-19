import SwiftUI

nonisolated struct ExtensionRequest: Decodable, Identifiable, Sendable {
  let type, id: String
  let method, title, message, placeholder, prefill, authUrl: String?
  let authManualAllowed: Bool?
  let notifyType: String?
  let options: [JSONValue]?

  var supported: Bool {
    ["confirm", "input", "editor", "select", "auth", "auth_input", "auth_select"].contains(
      method ?? "")
  }
}

struct ExtensionNotice: View {
  let store: ConversationStore

  var body: some View {
    if let notice = store.extensionNotice {
      HStack {
        Image(systemName: notice.notifyType == "error" ? "exclamationmark.octagon" : "info.circle")
        Text(notice.message ?? "Notification").font(.subheadline).lineLimit(5)
        Button("Dismiss", systemImage: "xmark") { store.extensionNotice = nil }.labelStyle(
          .iconOnly)
      }
      .padding().background(.regularMaterial, in: .rect(cornerRadius: 16)).padding(.horizontal)
      .task(id: notice.id) {
        try? await Task.sleep(for: .seconds(6))
        if !Task.isCancelled { store.extensionNotice = nil }
      }
    }
  }
}

struct ExtensionRequestView: View {
  let store: ConversationStore
  let request: ExtensionRequest
  @State private var input = ""
  @State private var sending = false
  @State private var failure: String?

  var body: some View {
    NavigationStack {
      Form {
        if let message = request.message { Text(message).textSelection(.enabled) }
        if request.method == "auth", let path = request.authUrl, let url = URL(string: path),
          ["https", "http"].contains(url.scheme)
        {
          Link("Open Sign-In Page", destination: url)
        }
        switch request.method {
        case "confirm":
          Button("Confirm") { send(["confirmed": .bool(true)]) }
        case "select", "auth_select":
          ForEach(Array((request.options ?? []).enumerated()), id: \.offset) { _, option in
            if let value = option.string ?? option["value"]?.string {
              Button(option["label"]?.string ?? value) { send(["value": .string(value)]) }
            }
          }
        case "auth" where request.authManualAllowed != true:
          ProgressView("Waiting for sign-in…")
        default:
          let label =
            request.placeholder ?? (request.method == "auth" ? "Redirect URL" : "Response")
          if request.method == "auth_input" || request.method == "auth" {
            SecureField(label, text: $input).textInputAutocapitalization(.never)
              .autocorrectionDisabled()
          } else {
            TextField(
              label, text: $input, axis: request.method == "editor" ? .vertical : .horizontal
            )
            .lineLimit(request.method == "editor" ? 6...20 : 1...1)
          }
          Button("Submit Response") { send(["value": .string(input)]) }
        }
        if sending { ProgressView("Sending…") }
        if let failure { Text(failure).foregroundStyle(.red) }
      }
      .navigationTitle(request.title ?? "Smith Request")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { send(["cancelled": .bool(true)]) }
        }
      }
      .disabled(sending)
    }
    .interactiveDismissDisabled()
    .onAppear { input = request.prefill ?? "" }
  }

  private func send(_ body: [String: JSONValue]) {
    sending = true
    failure = nil
    Task {
      defer { sending = false }
      do {
        try await store.client.post("/api/ui/\(request.id)", body)
        store.extensionRequests.removeAll { $0.id == request.id }
      } catch {
        failure = error.localizedDescription
      }
    }
  }
}
