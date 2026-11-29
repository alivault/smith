import Foundation
import Testing

@testable import Smith

private typealias Kind = SyntaxHighlighter.Kind

/// The non-plain tokens as "kind:text".
private func marks(_ code: String, _ language: String) -> [String] {
  SyntaxHighlighter.tokens(code, language: language).filter { $0.kind != .plain }.map { "\($0.kind.rawValue):\($0.text)" }
}

@Suite("Syntax highlighter")
struct SyntaxHighlighterTests {
  @Test func tokensKeepTheTextExactly() {
    let samples: [(String, String)] = [
      ("ts", "const a = `x ${y}`\n// note\nfoo(1.5)"), ("swift", "@MainActor func f() -> Int { 42 }"),
      ("py", "def f(x):\n    return \"\"\"doc\"\"\" # c"), ("bash", "echo \"$HOME\" ${PATH} # c"),
      ("json", "{\"a\": [1, true]}"), ("yaml", "name: smith\n- item: 2 # c"), ("html", "<a href=\"x\">&amp;</a>"),
      ("css", ".a { color: #fff; margin: 4px }"), ("go", "func main() { fmt.Println(`hi`) }"),
      ("rust", "fn main() { let x: u8 = 1; }"), ("diff", "@@ -1 +1 @@\n-a\n+b"), ("md", "# T\n- **b** `c`"),
      ("unknown", "plain text"), ("ts", "\"unclosed"), ("swift", "/* open"),
    ]
    for (language, code) in samples {
      let joined = SyntaxHighlighter.tokens(code, language: language).map(\.text).joined()
      #expect(joined == code, "\(language)")
    }
  }

  @Test func typescript() {
    #expect(
      marks("export const greet = (name: string) => `Hi ${name}` // say hi", "ts") == [
        "keyword:export", "keyword:const", "type:string", "string:`Hi ${name}`", "comment:// say hi",
      ])
    #expect(marks("await fetch(url).then(Response)", "tsx") == ["keyword:await", "function:fetch", "function:then", "type:Response"])
    #expect(marks("obj.default = 1", "js") == ["number:1"], "a property named like a keyword is plain")
  }

  @Test func swift() {
    #expect(
      marks("@MainActor final class A: View { let x = nil; func f() {} }", "swift") == [
        "attribute:@MainActor", "keyword:final", "keyword:class", "type:A", "type:View", "keyword:let", "keyword:nil",
        "keyword:func", "function:f",
      ])
    #expect(marks("let s = \"\"\"\nline \"q\"\n\"\"\"", "swift") == ["keyword:let", "string:\"\"\"\nline \"q\"\n\"\"\""])
  }

  @Test func pythonAndShell() {
    #expect(marks("def f(x=None):  # c", "python") == ["keyword:def", "function:f", "keyword:None", "comment:# c"])
    #expect(
      marks("export PATH=\"$HOME/bin\" && echo ${USER} $1 # done", "sh") == [
        "keyword:export", "string:\"$HOME/bin\"", "keyword:echo", "variable:${USER}", "variable:$1", "comment:# done",
      ])
    #expect(marks("a#b", "bash").isEmpty, "a # inside a word is not a comment")
  }

  @Test func jsonKeysAndValues() {
    #expect(
      marks("{\"name\": \"smith\", \"port\": 3141, \"ok\": true, \"x\": null}", "json") == [
        "attribute:\"name\"", "string:\"smith\"", "attribute:\"port\"", "number:3141", "attribute:\"ok\"", "keyword:true",
        "attribute:\"x\"", "keyword:null",
      ])
  }

  @Test func yaml() {
    #expect(
      marks("name: smith\nports:\n  - 3141 # web\nenabled: true", "yaml") == [
        "attribute:name", "attribute:ports", "number:3141", "comment:# web", "attribute:enabled", "keyword:true",
      ])
  }

  @Test func htmlAndCss() {
    #expect(
      marks("<div class=\"a\"><!-- c --></div>", "html") == [
        "tag:<div", "attribute:class", "string:\"a\"", "tag:>", "comment:<!-- c -->", "tag:</div", "tag:>",
      ])
    #expect(
      marks(".card:hover { color: #ff0; margin: 4px; } /* c */", "css") == [
        "type:.card", "type::hover", "attribute:color", "number:#ff0", "attribute:margin", "number:4px", "comment:/* c */",
      ])
  }

  @Test func goAndRust() {
    #expect(
      marks("func main() { var x int = 1 }", "go") == ["keyword:func", "function:main", "keyword:var", "type:int", "number:1"])
    #expect(
      marks("#[derive(Debug)] fn f(x: &mut u8) -> Option<String> { None }", "rust") == [
        "function:derive", "type:Debug", "keyword:fn", "function:f", "keyword:mut", "type:u8",
        "type:Option", "type:String", "keyword:None",
      ])
  }

  @Test func diffLines() {
    let tokens = SyntaxHighlighter.tokens("--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-old\n+new\n same", language: "diff")
    #expect(
      tokens.filter { $0.kind != .plain }.map(\.kind) == [Kind.heading, .heading, .hunk, .deleted, .inserted])
  }

  @Test func markdown() {
    #expect(
      marks("# Title\n- **bold** and `code` [link](https://x.y)", "md") == [
        "heading:# Title", "keyword:-", "emphasis:**bold**", "string:`code`", "function:[link]", "attribute:(https://x.y)",
      ])
  }

  @Test func unknownLanguageIsPlain() {
    #expect(SyntaxHighlighter.tokens("let x = 1", language: "") == [.init(text: "let x = 1", kind: .plain)])
    #expect(SyntaxHighlighter.language("TypeScript") == .javascript)
    #expect(SyntaxHighlighter.language("yml") == .yaml)
  }

  @Test func largeBlockIsFast() {
    let code = Array(repeating: "export function f(a: number) { return a * 2 } // x", count: 2000).joined(separator: "\n")
    let start = Date()
    let tokens = SyntaxHighlighter.tokens(code, language: "ts")
    #expect(tokens.map(\.text).joined() == code)
    #expect(Date().timeIntervalSince(start) < 1.5)
  }
}
