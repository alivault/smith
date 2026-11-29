import Testing

@testable import Smith

private func model(_ provider: String?, _ id: String, _ name: String?) -> ModelOption {
  ModelOption(id: id, provider: provider, name: name)
}

/// The cases of the web's `model-label.ts`.
@Suite("Model label")
struct ModelLabelTests {
  let claude = [
    model("anthropic", "claude-opus-5-5", "Claude Opus 5.5"),
    model("anthropic", "claude-sonnet-5", "Claude Sonnet 5"),
  ]

  @Test func dropsTheFamilyWordThatAllNamesOfTheProviderShare() {
    #expect(ModelOption.shortLabel(claude[0], in: claude) == "Opus 5.5")
    #expect(ModelOption.shortLabel(claude[1], in: claude) == "Sonnet 5")
  }

  @Test func aProviderWithOneModelKeepsTheFullName() {
    let models = claude + [model("openai", "gpt-6", "GPT 6")]
    #expect(ModelOption.shortLabel(models[2], in: models) == "GPT 6")
    #expect(ModelOption.shortLabel(models[0], in: models) == "Opus 5.5")
  }

  @Test func keepsTheNameWhenNotAllNamesShareTheWord() {
    let models = claude + [model("anthropic", "haiku", "Haiku 4")]
    #expect(ModelOption.shortLabel(models[0], in: models) == "Claude Opus 5.5")
    #expect(ModelOption.sharedFirstWord(["Claude Opus", "Claude Sonnet", "Haiku"]) == "")
  }

  @Test func keepsANameThatIsOnlyTheWord() {
    #expect(ModelOption.sharedFirstWord(["Claude", "Claude Opus"]) == "")
    #expect(ModelOption.sharedFirstWord(["Claude Opus", "Claude Sonnet"]) == "Claude ")
  }

  @Test func usesTheCatalogNameOrTheID() {
    #expect(ModelOption.shortLabel(model("anthropic", "claude-opus-5-5", nil), in: claude) == "Opus 5.5")
    #expect(ModelOption.shortLabel(model("anthropic", "custom", nil), in: claude) == "custom")
    #expect(ModelOption.shortLabel(nil, in: claude) == "Select model")
  }

  @Test func modelsWithoutAProviderGroupTogether() {
    let models = [model(nil, "a", "Local A"), model("", "b", "Local B")]
    #expect(ModelOption.familyPrefixes(models) == ["Models": "Local "])
    #expect(ModelOption.shortLabel(models[1], in: models) == "B")
  }
}
