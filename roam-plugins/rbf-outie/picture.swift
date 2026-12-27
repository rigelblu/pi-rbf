// Draws one page in WebKit, the Mac app's engine, where nobody sees it. One JSON question a line on stdin, one answer a line on stdout.
import AppKit
import WebKit

@MainActor final class Picture: NSObject, WKNavigationDelegate {
	let view: WKWebView
	let window: NSWindow
	var home: URL?
	var opened: ((String?) -> Void)?

	override init() {
		let config = WKWebViewConfiguration()
		config.websiteDataStore = .nonPersistent()
		config.mediaTypesRequiringUserActionForPlayback = .audio
		view = WKWebView(frame: .zero, configuration: config)
		window = NSWindow(contentRect: NSRect(x: -20000, y: -20000, width: 480, height: 800), styleMask: [.borderless], backing: .buffered, defer: false)
		super.init()
		// Turn off the check for a hidden window: WebKit stops drawing a page nobody can see, and this one never is.
		if view.responds(to: NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")) { view.setValue(false, forKey: "windowOcclusionDetectionEnabled") }
		view.navigationDelegate = self
		window.contentView = view
		window.orderBack(nil)
	}
	/// As in the outie: no new windows, and the post itself can't go to another site.
	func webView(_ v: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
		let to = action.request.url
		guard let frame = action.targetFrame, !frame.isMainFrame || (to?.scheme == home?.scheme && to?.host == home?.host && to?.port == home?.port) else { return decisionHandler(.cancel) }
		decisionHandler(.allow)
	}
	func webView(_ v: WKWebView, didFinish n: WKNavigation!) { opened?(nil); opened = nil }
	func webView(_ v: WKWebView, didFail n: WKNavigation!, withError e: Error) { opened?("\(e)"); opened = nil }
	func webView(_ v: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { opened?("\(e)"); opened = nil }

	func look(_ ask: [String: Any]) {
		window.setContentSize(NSSize(width: ask["width"] as? Double ?? 480, height: ask["height"] as? Double ?? 800))
		view.appearance = NSAppearance(named: ask["dark"] as? Bool == true ? .darkAqua : .aqua)
	}

	func answer(_ ask: [String: Any], _ done: @escaping (Any?, String?) -> Void) {
		switch ask["op"] as? String {
		case "look": look(ask); done(true, nil)
		case "open":
			look(ask)
			guard let url = URL(string: ask["url"] as? String ?? "") else { return done(nil, "no address") }
			home = url
			opened = { done(true, $0) }
			view.load(URLRequest(url: url))
		case "eval":
			view.callAsyncJavaScript("return JSON.stringify(await (\(ask["code"] as? String ?? "null")))", arguments: [:], in: nil, in: .page) { result in
				switch result {
				case .success(let value): done(value, nil)
				case .failure(let error): done(nil, "\((error as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? error)")
				}
			}
		case "shot":
			view.takeSnapshot(with: nil) { image, error in
				guard let tiff = image?.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else { return done(nil, "no picture: \(String(describing: error))") }
				done(png.base64EncodedString(), nil)
			}
		default: done(nil, "no such question")
		}
	}
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let picture = MainActor.assumeIsolated { Picture() }
Thread.detachNewThread {
	while let line = readLine() {
		DispatchQueue.main.async {
			MainActor.assumeIsolated {
				guard let ask = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any], let id = ask["id"] as? Int else { return }
				picture.answer(ask) { value, error in
					var said: [String: Any] = ["id": id]
					if let error { said["error"] = error } else if let value { said["value"] = value }
					FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: said) + Data([10]))
				}
			}
		}
	}
	exit(0)
}
app.run()
