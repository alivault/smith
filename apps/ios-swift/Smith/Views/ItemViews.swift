import SwiftUI

struct ConversationItemView: View {
  let item: ConversationItem
  let hideThinking: Bool

  var body: some View {
    switch item {
    case .user(let user):
      if let notice = AgentNotice.parse(user.text) {
        NoticeView(notice: notice, text: user.text)
      } else {
        UserMessageView(item: user)
      }
    case .assistant(let assistant):
      AssistantMessageView(item: assistant, hideThinking: hideThinking)
    case .other:
      EmptyView()
    }
  }
}

struct UserMessageView: View {
  @Environment(ConversationStore.self) private var store
  let item: UserItem

  var body: some View {
    VStack(alignment: .trailing, spacing: 6) {
      if let images = item.images, !images.isEmpty {
        HStack {
          ForEach(images, id: \.url) { image in
            AsyncImage(url: store.client.resource(image.url)) { phase in
              if let picture = phase.image {
                picture.resizable().scaledToFill()
              } else {
                Color(.secondarySystemBackground)
              }
            }
            .frame(width: 96, height: 96)
            .clipShape(.rect(cornerRadius: 12))
          }
        }
      }
      if !item.text.isEmpty {
        Text(item.text)
          .textSelection(.enabled)
          .padding(.horizontal, 14)
          .padding(.vertical, 9)
          .foregroundStyle(.white)
          .background(Color.accentColor, in: .rect(cornerRadius: 18))
          .opacity(item.queued == true ? 0.6 : 1)
      }
    }
    .frame(maxWidth: .infinity, alignment: .trailing)
    .padding(.leading, 48)
  }
}

struct AssistantMessageView: View {
  let item: AssistantItem
  let hideThinking: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      ForEach(Array(item.blocks.enumerated()), id: \.offset) { _, block in
        switch block {
        case .text(let text):
          MarkdownView(text: text.text)
            .foregroundStyle(text.isError == true ? AnyShapeStyle(.red) : AnyShapeStyle(.primary))
            .textSelection(.enabled)
        case .thinking(let thinking):
          if !hideThinking && !thinking.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            ThinkingView(block: thinking, streaming: item.isStreaming)
          }
        case .tool(let tool):
          if tool.name == "ask_user" {
            QuestionCard(block: tool)
          } else {
            ToolRow(block: tool)
          }
        case .compaction:
          Label("Context compacted", systemImage: "rectangle.compress.vertical")
            .font(.footnote)
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity)
        case .other:
          EmptyView()
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

struct ThinkingView: View {
  let block: ThinkingBlock
  let streaming: Bool
  @State private var expanded = false

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Button {
        withAnimation(.snappy) { expanded.toggle() }
      } label: {
        HStack(spacing: 6) {
          Image(systemName: "brain")
          Text(block.summaryLabel ?? "Thinking")
          Image(systemName: "chevron.right")
            .font(.caption2.weight(.semibold))
            .rotationEffect(.degrees(expanded ? 90 : 0))
        }
        .font(.subheadline)
        .foregroundStyle(.secondary)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityHint(expanded ? "Hides the thinking" : "Shows the thinking")
      if expanded {
        Text(block.text.trimmingCharacters(in: .whitespacesAndNewlines))
          .font(.subheadline)
          .foregroundStyle(.secondary)
          .textSelection(.enabled)
          .padding(.leading, 10)
          .overlay(alignment: .leading) {
            Rectangle().fill(.quaternary).frame(width: 2)
          }
      }
    }
  }
}

/// A tool call as one compact line; a tap shows the arguments and output.
struct ToolRow: View {
  let block: ToolBlock
  @State private var expanded = false

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Button {
        withAnimation(.snappy) { expanded.toggle() }
      } label: {
        HStack(spacing: 8) {
          Image(systemName: Format.toolSymbol(block.name))
            .foregroundStyle(block.isError ? AnyShapeStyle(.red) : AnyShapeStyle(.secondary))
            .frame(width: 18)
          Text(block.name ?? "tool")
            .fontWeight(.medium)
          Text(Format.toolSummary(block))
            .font(.system(.subheadline, design: .monospaced))
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .truncationMode(.middle)
          Spacer(minLength: 4)
          if block.running {
            ProgressView().controlSize(.small)
          } else if block.isError {
            Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.red)
          }
          Image(systemName: "chevron.right")
            .font(.caption2.weight(.semibold))
            .foregroundStyle(.tertiary)
            .rotationEffect(.degrees(expanded ? 90 : 0))
        }
        .font(.subheadline)
        .padding(.vertical, 8)
        .padding(.horizontal, 10)
        .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 10))
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("\(block.name ?? "Tool"): \(Format.toolSummary(block))")
      .accessibilityValue(block.running ? "Running" : block.isError ? "Failed" : "Done")

      if expanded {
        if let args = block.args {
          DetailBox(title: "Arguments", text: args.pretty)
        }
        if !block.output.isEmpty {
          DetailBox(title: block.isError ? "Error" : "Output", text: Self.clip(block.output))
        } else if block.running {
          Text("Running…").font(.footnote).foregroundStyle(.secondary)
        }
      }
    }
  }

  /// The end of a long output: big texts make Text slow.
  static func clip(_ text: String, limit: Int = 12_000) -> String {
    guard text.count > limit else { return text }
    return "…\n" + text.suffix(limit)
  }
}

private struct DetailBox: View {
  let title: String
  let text: String

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(title)
        .font(.caption.weight(.medium))
        .foregroundStyle(.secondary)
      ScrollView(.horizontal, showsIndicators: false) {
        Text(text)
          .font(.system(.caption, design: .monospaced))
          .textSelection(.enabled)
          .fixedSize(horizontal: true, vertical: true)
          .padding(10)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(Color(.tertiarySystemBackground), in: .rect(cornerRadius: 8))
      .overlay(RoundedRectangle(cornerRadius: 8).stroke(.separator, lineWidth: 0.5))
    }
    .padding(.leading, 26)
  }
}

/// A notice from another agent, a job, a watch, or a timer: a compact card
/// that expands to the full text.
struct NoticeView: View {
  let notice: AgentNotice
  let text: String
  @State private var expanded = false

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Button {
        withAnimation(.snappy) { expanded.toggle() }
      } label: {
        HStack(spacing: 8) {
          Image(systemName: notice.symbol).foregroundStyle(.secondary)
          Text(notice.title)
            .lineLimit(1)
            .foregroundStyle(.secondary)
          Spacer(minLength: 4)
          Image(systemName: "chevron.right")
            .font(.caption2.weight(.semibold))
            .foregroundStyle(.tertiary)
            .rotationEffect(.degrees(expanded ? 90 : 0))
        }
        .font(.subheadline)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      if expanded {
        Text(text)
          .font(.footnote)
          .foregroundStyle(.secondary)
          .textSelection(.enabled)
      }
    }
    .padding(10)
    .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 12))
  }
}
