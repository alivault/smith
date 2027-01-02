import SwiftUI

extension View {
  func composerSheet() -> some View {
    presentationDetents([.medium, .large])
      .presentationDragIndicator(.visible)
  }
}

struct ModelSheet: View {
  @Environment(ConversationStore.self) private var store
  @Environment(\.dismiss) private var dismiss
  @State private var search = ""
  @State private var searching = false
  @State private var feedback = 0
  @State private var refresh = 0
  @State private var refreshing = false
  @State private var refreshError: String?
  @State private var path: [String] = []
  @State private var height = PresentationDetent.large

  var body: some View {
    let state = store.state
    let models = state.availableModels
    let current = state.model.map { model in
      models.first { $0.id == model.id && (model.provider == nil || $0.provider == model.provider) } ?? model
    }
    let recent = store.recentModelKeys.filter { $0 != current?.choiceKey }.compactMap { key in
      models.first { $0.choiceKey == key }
    }.prefix(5)
    let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
    let matches = query.isEmpty ? models : models.filter { model in
      [model.label, model.id, model.group, model.providerName].contains { $0.localizedCaseInsensitiveContains(query) }
    }
    let groups = Dictionary(grouping: matches, by: \.group)
    let providers = groups.values.compactMap(\.first).sorted { $0.providerName < $1.providerName }
    NavigationStack(path: $path) {
      List {
        if query.isEmpty {
          if !state.availableThinkingLevels.isEmpty {
            Section("Effort") {
              EffortPicker(levels: state.availableThinkingLevels, level: state.thinkingLevel) { level in
                feedback += 1
                Task { await store.setThinking(level) }
              }
            }
          }
          if let current {
            Section("Current") { row(current, in: models, current: current) }
          }
          if !recent.isEmpty {
            Section("Recent") {
              ForEach(recent, id: \.choiceKey) { row($0, in: models, current: current) }
            }
          }
          Section("Providers") {
            ForEach(providers, id: \.group) { provider in
              NavigationLink(provider.providerName, value: provider.group)
            }
          }
        } else if matches.isEmpty {
          ContentUnavailableView.search(text: search)
        } else {
          ForEach(providers, id: \.group) { provider in
            Section(provider.providerName) {
              rows(groups[provider.group] ?? [], in: models.filter { $0.group == provider.group }, current: current)
            }
          }
        }
      }
      .listStyle(.insetGrouped)
      .scrollEdgeEffectStyle(.soft, for: .all)
      .navigationTitle("Model")
      .navigationBarTitleDisplayMode(.inline)
      .safeAreaInset(edge: .top) {
        if let refreshError {
          Text(refreshError)
            .font(.footnote)
            .padding(.horizontal)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity)
            .background(.regularMaterial)
        }
      }
      .toolbar {
        ToolbarItem(placement: .topBarLeading) {
          if refreshing {
            ProgressView().accessibilityLabel("Refreshing models")
          } else {
            Button("Refresh Models", systemImage: "arrow.clockwise") { refresh += 1 }
          }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") { dismiss() }
        }
      }
      .searchable(
        text: $search, isPresented: $searching, placement: .navigationBarDrawer(displayMode: .always),
        prompt: "Search Models")
      .navigationDestination(for: String.self) { group in
        let options = models.filter { $0.group == group }
        List { rows(options, in: options, current: current) }
          .navigationTitle(options.first?.providerName ?? group)
          .navigationBarTitleDisplayMode(.inline)
      }
    }
    .task(id: refresh) { await refreshModels(force: refresh > 0) }
    .sensoryFeedback(.selection, trigger: feedback)
    .presentationDetents([.medium, .large], selection: $height)
    .presentationDragIndicator(.visible)
  }

  private func refreshModels(force: Bool) async {
    refreshing = true
    refreshError = nil
    defer { refreshing = false }
    do {
      let failures = try await store.refreshModels(force: force)
      if force, !failures.isEmpty {
        refreshError = "Could not refresh models for \(failures.formatted())."
      }
    } catch {
      guard force, !Task.isCancelled else { return }
      if let error = error as? APIError, [404, 405].contains(error.status) {
        refreshError = "Update the Smith server to refresh models."
      } else {
        refreshError = "Could not refresh models. Try again."
      }
    }
  }

  private func rows(_ options: [ModelOption], in catalog: [ModelOption], current: ModelOption?) -> some View {
    ForEach(options.sorted(by: ModelOption.pickerOrder), id: \.choiceKey) { option in
      row(option, in: catalog, current: current)
    }
  }

  private func row(_ option: ModelOption, in options: [ModelOption], current: ModelOption?) -> some View {
    let selected = option.choiceKey == current?.choiceKey
    return ModelRow(name: option.pickerName(in: options), selected: selected) {
      path = []
      searching = false
      search = ""
      guard !selected else { return }
      feedback += 1
      Task { await store.setModel(option) }
    }
  }
}

private struct EffortPicker: View {
  let levels: [String]
  let level: String?
  let select: (String) -> Void
  @ScaledMetric(relativeTo: .body) private var control = ComposerView.controlHeight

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
          .padding(.vertical, reach)
          .padding(.horizontal, reach)
        }
        .padding(.horizontal, -reach)
        .padding(.vertical, -reach / 2)
        .scrollClipDisabled()
        .onAppear {
          if let level { reader.scrollTo(level) }
        }
        .onChange(of: level) { _, level in
          if let level { withAnimation(.smooth(duration: 0.25)) { reader.scrollTo(level) } }
        }
      }
    }
  }
}

private struct ModelRow: View {
  @Environment(\.dynamicTypeSize) private var typeSize
  let name: String
  let selected: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      HStack(spacing: 12) {
        Text(name)
          .foregroundStyle(.primary)
          .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
          .truncationMode(.middle)
        Spacer(minLength: 8)
        if selected {
          Image(icon: .check)
            .accessibilityHidden(true)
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
