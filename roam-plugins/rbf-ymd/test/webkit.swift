import AppKit
import Foundation
import WebKit

final class Runner: NSObject, WKNavigationDelegate {
    let window: NSWindow
    let web: WKWebView
    private var pendingNav: ((String?) -> Void)?

    override init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()

        let monitorSource = """
        window.__wkCspViolations = [];
        window.__wkConsoleErrors = [];
        document.addEventListener("securitypolicyviolation", (e) => {
            window.__wkCspViolations.push({
                directive: e.violatedDirective,
                uri: e.blockedURI
            });
        });
        const __origError = console.error.bind(console);
        console.error = (...args) => {
            window.__wkConsoleErrors.push(args.map((a) => String(a)).join(" "));
            __origError(...args);
        };
        """
        let script = WKUserScript(source: monitorSource, injectionTime: .atDocumentStart, forMainFrameOnly: false)
        config.userContentController.addUserScript(script)

        let frame = NSRect(x: -20000, y: -20000, width: 1280, height: 900)
        window = NSWindow(
            contentRect: frame,
            styleMask: [.borderless],
            backing: .buffered,
            defer: false
        )
        web = WKWebView(frame: NSRect(origin: .zero, size: frame.size), configuration: config)
        super.init()
        web.navigationDelegate = self

        // Keep occlusion detection off (leading underscore required): an off-screen WKWebView otherwise stays document.hidden === true.
        if web.responds(to: NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")) {
            web.setValue(false, forKey: "windowOcclusionDetectionEnabled")
        }

        window.contentView = web
        window.orderBack(nil)
    }

    func reply(_ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let line = String(data: data, encoding: .utf8) else { return }
        FileHandle.standardOutput.write(Data((line + "\n").utf8))
    }

    func handle(_ req: [String: Any]) {
        guard let id = req["id"] as? Int, let op = req["op"] as? String else { return }
        switch op {
        case "open":
            guard let raw = req["url"] as? String, let url = URL(string: raw) else {
                reply(["id": id, "error": "invalid url"])
                return
            }
            pendingNav = { [weak self] err in
                if let err = err {
                    self?.reply(["id": id, "error": err])
                } else {
                    self?.reply(["id": id, "value": true])
                }
            }
            web.load(URLRequest(url: url))

        case "eval":
            guard let code = req["code"] as? String else {
                reply(["id": id, "error": "missing code"])
                return
            }
            let wrapped = "const __v = await (async () => (\n\(code)\n))(); return __v === undefined ? null : JSON.stringify(__v);"
            web.callAsyncJavaScript(wrapped, arguments: [:], in: nil, in: .page) { [weak self] result in
                switch result {
                case .success(let val):
                    if let json = val as? String,
                       let data = json.data(using: .utf8),
                       let parsed = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) {
                        self?.reply(["id": id, "value": parsed])
                    } else {
                        self?.reply(["id": id, "value": NSNull()])
                    }
                case .failure(let error):
                    self?.reply(["id": id, "error": error.localizedDescription])
                }
            }

        case "dark":
            let on = (req["on"] as? Bool) ?? false
            let appearance = NSAppearance(named: on ? .darkAqua : .aqua)
            NSApplication.shared.appearance = appearance
            window.appearance = appearance
            reply(["id": id, "value": true])

        default:
            reply(["id": id, "error": "unknown op: \(op)"])
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let cb = pendingNav
        pendingNav = nil
        cb?(nil)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        let cb = pendingNav
        pendingNav = nil
        cb?(error.localizedDescription)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let cb = pendingNav
        pendingNav = nil
        cb?(error.localizedDescription)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let runner = Runner()

DispatchQueue.global(qos: .userInitiated).async {
    while let line = readLine(strippingNewline: true) {
        if line.isEmpty { continue }
        guard let data = line.data(using: .utf8),
              let req = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
        DispatchQueue.main.async {
            runner.handle(req)
        }
    }
    DispatchQueue.main.async {
        NSApp.terminate(nil)
    }
}

app.run()
