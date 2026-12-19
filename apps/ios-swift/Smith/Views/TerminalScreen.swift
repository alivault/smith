import SwiftUI
import WebKit

/// A local renderer only. Networking, credentials, pasteboard and navigation
/// are not available to the document. Output is an argument, never source.
struct TerminalScreen: UIViewRepresentable {
  let session: TerminalSession

  func makeCoordinator() -> Bridge { Bridge(session) }

  func makeUIView(context: Context) -> WKWebView {
    let bridge = context.coordinator
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    let controller = configuration.userContentController
    controller.add(bridge, contentWorld: .defaultClient, name: "pty")
    let web = WKWebView(frame: .zero, configuration: configuration)
    web.navigationDelegate = bridge
    web.scrollView.isScrollEnabled = false
    web.scrollView.contentInsetAdjustmentBehavior = .never
    web.isOpaque = false
    web.backgroundColor = .systemBackground
    session.web = web
    do {
      func resource(_ name: String, _ ext: String) throws -> String {
        guard let url = Bundle.main.url(forResource: name, withExtension: ext) else {
          throw CocoaError(.fileNoSuchFile)
        }
        return try String(contentsOf: url, encoding: .utf8)
      }
      for name in ["xterm", "addon-fit", "terminal-view"] {
        let source = try resource(name, "js")
        controller.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentEnd,
                                              forMainFrameOnly: true, in: .defaultClient))
      }
      let html = """
        <!doctype html><meta charset="UTF-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
        <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
        <style>\(try resource("xterm", "css"))
        html,body,#screen { margin:0; height:100%; overflow:hidden; color-scheme:light dark; }
        .xterm textarea { font-size:16px !important; }
        </style><div id="screen"></div>
        """
      web.loadHTMLString(html, baseURL: nil)
    } catch {
      Task { session.rendererFailed() }
    }
    return web
  }

  func updateUIView(_ view: WKWebView, context: Context) {}

  static func dismantleUIView(_ view: WKWebView, coordinator: Bridge) {
    view.configuration.userContentController.removeAllScriptMessageHandlers()
    view.navigationDelegate = nil
    if coordinator.session.web === view { coordinator.session.detach() }
  }

  final class Bridge: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    let session: TerminalSession
    init(_ session: TerminalSession) { self.session = session }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
      action.request.url?.absoluteString == "about:blank" && action.targetFrame?.isMainFrame == true ? .allow : .cancel
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
      Task {
        let ready = try? await webView.callAsyncJavaScript("return !!window.pty", in: nil,
                                                           contentWorld: .defaultClient) as? Bool
        if session.web === webView && ready != true { session.rendererFailed() }
      }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
      if session.web === webView { session.rendererFailed() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
      if session.web === webView { session.rendererFailed() }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
      if session.web === webView { session.rendererFailed() }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
      guard message.frameInfo.isMainFrame, message.webView === session.web,
            let event = message.body as? [String: Any] else { return }
      switch event["type"] as? String {
      case "resize":
        if let cols = event["cols"] as? Int, let rows = event["rows"] as? Int,
           (1...2048).contains(cols), (1...2048).contains(rows) { session.resize(cols, rows) }
      case "input":
        if let data = event["data"] as? String { session.input(data) }
      case "focus": session.focus()
      default: break
      }
    }
  }
}
