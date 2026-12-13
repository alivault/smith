import SwiftUI

extension View {
  /// The style of the composer's sheets (model, usage): medium and large,
  /// with a drag indicator, on the system's sheet background (Liquid Glass
  /// at the medium height on iOS 26).
  func composerSheet() -> some View {
    presentationDetents([.medium, .large])
      .presentationDragIndicator(.visible)
  }
}

/// The model and the effort of the agent: the effort at the top (the
/// levels of the current model), then the models by provider. A change
/// applies at once; choosing a model keeps the sheet open, so the effort
/// can be set after it.
struct ModelSheet: View {
  @Environment(ConversationStore.self) private var store
  @Environment(\.dismiss) private var dismiss
  @State private var search = ""
  @State private var feedback = 0

  /// A search field shows with more models than this.
  private static let searchFrom = 8

  var body: some View {
    let state = store.state
    let models = state.availableModels
    let prefixes = ModelOption.familyPrefixes(models)
    NavigationStack {
      List {
        if !state.availableThinkingLevels.isEmpty && search.isEmpty {
          Section("Effort") {
            EffortPicker(levels: state.availableThinkingLevels, level: state.thinkingLevel) { level in
              feedback += 1
              Task { await store.setThinking(level) }
            }
          }
        }
        ForEach(ComposerView.providerGroups(filtered(models)), id: \.provider) { group in
          Section(group.provider) {
            ForEach(group.models, id: \.self) { option in
              ModelRow(
                name: ModelOption.withoutPrefix(option.label, prefixes[group.provider] ?? ""), option: option,
                selected: state.model.map { ComposerView.same(option, $0) } ?? false
              ) {
                feedback += 1
                Task { await store.setModel(option) }
              }
            }
          }
        }
        if !search.isEmpty && filtered(models).isEmpty {
          ContentUnavailableView.search(text: search)
        }
      }
      .listStyle(.insetGrouped)
      .scrollEdgeEffectStyle(.soft, for: .all)
      .navigationTitle("Model")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") { dismiss() }
        }
      }
      .modifier(SearchIf(active: models.count > Self.searchFrom, text: $search))
    }
    .sensoryFeedback(.selection, trigger: feedback)
  }

  private func filtered(_ models: [ModelOption]) -> [ModelOption] {
    let needle = search.trimmingCharacters(in: .whitespaces).lowercased()
    guard !needle.isEmpty else { return models }
    return models.filter {
      $0.label.lowercased().contains(needle) || $0.id.lowercased().contains(needle)
        || $0.group.lowercased().contains(needle)
    }
  }
}

/// `.searchable` only when there are many models.
private struct SearchIf: ViewModifier {
  let active: Bool
  @Binding var text: String

  func body(content: Content) -> some View {
    if active {
      content.searchable(text: $text, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search Models")
    } else {
      content
    }
  }
}

/// The effort levels: a segmented control, or a row of capsules when there
/// are too many for one.
private struct EffortPicker: View {
  let levels: [String]
  let level: String?
  let select: (String) -> Void
  /// The composer controls' height (`ComposerView.controlHeight`).
  @ScaledMetric(relativeTo: .body) private var control = ComposerView.controlHeight

  /// The room around a pill for a 44 pt tap area.
  private var reach: CGFloat { max(0, (44 - control) / 2) }

  var body: some View {
    if levels.count <= 4 {
      Picker("Effort", selection: Binding(get: { level ?? "" }, set: { select($0) })) {
        ForEach(levels, id: \.self) { level in
          Text(ComposerView.effortLabel(level)).tag(level)
        }
      }
      .pickerStyle(.segmented)
      .labelsHidden()
    } else {
      ScrollViewReader { reader in
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 8) {
            ForEach(levels, id: \.self) { item in
              let selected = item == level
              Button {
                select(item)
              } label: {
                Text(ComposerView.effortLabel(item))
                  .font(.subheadline.weight(selected ? .semibold : .regular))
                  .foregroundStyle(selected ? Color.white : .primary)
                  .padding(.horizontal, 14)
                  .frame(minHeight: control)
                  .background(selected ? Color.accentColor : Color(.tertiarySystemFill), in: .capsule)
                  .contentShape(.capsule.inset(by: -reach))
              }
              .buttonStyle(.plain)
              .accessibilityAddTraits(selected ? .isSelected : [])
              .id(item)
            }
          }
          // Room for the tap areas inside the scroll view (a touch outside
          // it does not reach a pill).
          .padding(.vertical, reach)
          .padding(.horizontal, reach)
        }
        // The pills reach the card's edges as before; the room above and
        // below is part of the row's height.
        .padding(.horizontal, -reach)
        .padding(.vertical, -reach / 2)
        .scrollClipDisabled()
        // The selected level shows whole when the sheet opens (the row
        // moves only as far as it must).
        .onAppear {
          if let level { reader.scrollTo(level) }
        }
        // A tapped level that was cut at the edge comes in whole.
        .onChange(of: level) { _, level in
          if let level { withAnimation(.smooth(duration: 0.25)) { reader.scrollTo(level) } }
        }
      }
    }
  }
}

/// A model: the short name, the model ID and its tags, and a checkmark on
/// the current one.
private struct ModelRow: View {
  let name: String
  let option: ModelOption
  let selected: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 2) {
          Text(name)
            .foregroundStyle(.primary)
          HStack(spacing: 6) {
            Text(option.id)
              .font(.footnote.monospaced())
              .foregroundStyle(.secondary)
              .lineLimit(1)
              .truncationMode(.middle)
            if option.reasoning == true {
              Text("Reasoning")
                .font(.caption2.weight(.medium))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 6)
                .padding(.vertical, 1)
                .background(Color(.tertiarySystemFill), in: .capsule)
            }
          }
        }
        Spacer(minLength: 8)
        if selected {
          Image(icon: .check)
            .font(.body.weight(.semibold))
            .foregroundStyle(.tint)
        }
      }
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(selected ? .isSelected : [])
  }
}
