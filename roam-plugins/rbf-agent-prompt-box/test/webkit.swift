// A hidden window in Apple's engine, as Roam's Mac app has it, for agent-prompt-box-test.ts. One JSON command a line on stdin,
// one JSON answer a line on stdout. It never shows, never takes the focus, the mouse or the clipboard.
import AppKit
import WebKit

let ownClipboard = NSPasteboard(name: NSPasteboard.Name("rbf-agent-prompt-box-test-\(ProcessInfo.processInfo.processIdentifier)"))
extension NSPasteboard {
	@objc class func ownGeneral() -> NSPasteboard { ownClipboard }
	@objc class func ownNamed(_ name: NSString) -> NSPasteboard {
		name as String == NSPasteboard.Name.general.rawValue ? ownClipboard : ownNamed(name)
	}
}
func keepOffTheClipboard() {
	_ = ownClipboard
	for (theirs, mine) in [("generalPasteboard", "ownGeneral"), ("pasteboardWithName:", "ownNamed:")] {
		method_exchangeImplementations(
			class_getClassMethod(NSPasteboard.self, NSSelectorFromString(theirs))!,
			class_getClassMethod(NSPasteboard.self, NSSelectorFromString(mine))!
		)
	}
}

nonisolated(unsafe) var held = 0
extension NSEvent { @objc class func ownButtons() -> Int { held } }
func pressNoRealButton() {
	method_exchangeImplementations(
		class_getClassMethod(NSEvent.self, NSSelectorFromString("pressedMouseButtons"))!,
		class_getClassMethod(NSEvent.self, #selector(NSEvent.ownButtons))!
	)
}

nonisolated(unsafe) var inFront = true
final class QuietWindow: NSWindow {
	override var isKeyWindow: Bool { inFront }
	override var isMainWindow: Bool { inFront }
	override var canBecomeKey: Bool { true }
}

@MainActor final class Page: NSObject, WKNavigationDelegate, WKUIDelegate {
	let view: WKWebView
	let window: QuietWindow
	var opened: ((String?) -> Void)?
	/// What the page's file picker is answered with, and how often it opened.
	var files: [URL] = []
	var picks = 0

	override init() {
		let config = WKWebViewConfiguration()
		config.websiteDataStore = .nonPersistent()
		let size = NSRect(x: 0, y: 0, width: 1280, height: 900)
		view = WKWebView(frame: size, configuration: config)
		window = QuietWindow(
			contentRect: NSRect(x: -20000, y: -20000, width: 1280, height: 900),
			styleMask: [.borderless],
			backing: .buffered,
			defer: false
		)
		super.init()
		if view.responds(to: NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")) {
			view.setValue(false, forKey: "windowOcclusionDetectionEnabled")
		}
		view.navigationDelegate = self
		view.uiDelegate = self
		window.contentView = view
		window.orderBack(nil)
		window.makeFirstResponder(view)
	}

	func webView(_ v: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler done: @escaping ([URL]?) -> Void) {
		picks += 1
		// As a person does, a moment after the window opened.
		let picked = files.isEmpty ? nil : files
		DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { done(picked) }
	}
	func webView(_ v: WKWebView, didFinish n: WKNavigation!) { opened?(nil); opened = nil }
	func webView(_ v: WKWebView, didFail n: WKNavigation!, withError e: Error) { opened?("\(e)"); opened = nil }
	func webView(_ v: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { opened?("\(e)"); opened = nil }

	func sendKey(_ text: String, ignoring: String, code: UInt16, option: Bool = false, shift: Bool = false, command: Bool = false, control: Bool = false) {
		var flags: NSEvent.ModifierFlags = []
		if option { flags.insert(.option) }
		if shift { flags.insert(.shift) }
		if command { flags.insert(.command) }
		if control { flags.insert(.control) }
		for type in [NSEvent.EventType.keyDown, .keyUp] {
			let e = NSEvent.keyEvent(
				with: type,
				location: .zero,
				modifierFlags: flags,
				timestamp: ProcessInfo.processInfo.systemUptime,
				windowNumber: window.windowNumber,
				context: nil,
				characters: text,
				charactersIgnoringModifiers: ignoring,
				isARepeat: false,
				keyCode: code
			)!
			if type == .keyDown {
				if !command || !view.performKeyEquivalent(with: e) {
					view.keyDown(with: e)
				}
			} else {
				view.keyUp(with: e)
			}
		}
	}

	func run(_ c: [String: Any], _ done: @escaping (Any?, String?) -> Void) {
		switch c["op"] as? String {
		case "open":
			opened = { done(true, $0) }
			view.load(URLRequest(url: URL(string: c["url"] as! String)!))
		case "eval":
			view.callAsyncJavaScript("return JSON.stringify(await (\(c["code"] as! String)))", arguments: [:], in: nil, in: .page) { r in
				switch r {
				case .success(let v): done(v, nil)
				case .failure(let e): done(nil, "\((e as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? e)")
				}
			}
		case "size":
			window.setContentSize(NSSize(width: c["w"] as! Double, height: c["h"] as! Double))
			done(true, nil)
		case "dark":
			view.appearance = NSAppearance(named: c["on"] as! Bool ? .darkAqua : .aqua)
			done(true, nil)
		case "key":
			let text = c["text"] as! String
			let ignoring = (c["ignoring"] as? String) ?? text
			sendKey(
				text,
				ignoring: ignoring,
				code: UInt16(c["code"] as? Int ?? 0),
				option: c["option"] as? Bool ?? false,
				shift: c["shift"] as? Bool ?? false,
				command: c["command"] as? Bool ?? false,
				control: c["control"] as? Bool ?? false
			)
			done(true, nil)
		case "click":
			let at = NSPoint(x: c["x"] as! Double, y: Double(view.frame.height) - (c["y"] as! Double))
			for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
				let e = NSEvent.mouseEvent(
					with: type,
					location: at,
					modifierFlags: [],
					timestamp: ProcessInfo.processInfo.systemUptime,
					windowNumber: window.windowNumber,
					context: nil,
					eventNumber: 0,
					clickCount: 1,
					pressure: 1
				)!
				held = type == .leftMouseDown ? 1 : 0
				if type == .leftMouseDown { view.mouseDown(with: e) } else { view.mouseUp(with: e) }
			}
			done(true, nil)
		case "shot":
			view.takeSnapshot(with: nil) { image, error in
				guard let tiff = image?.tiffRepresentation,
					let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else {
					return done(nil, "\(String(describing: error))")
				}
				do { try png.write(to: URL(fileURLWithPath: c["file"] as! String)); done(true, nil) } catch { done(nil, "\(error)") }
			}
		case "files":
			if let paths = c["set"] as? [String] { files = paths.map { URL(fileURLWithPath: $0) }; picks = 0 }
			done(["picks": picks], nil)
		default:
			done(nil, "no such op")
		}
	}
}

keepOffTheClipboard()
pressNoRealButton()
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let page = MainActor.assumeIsolated { Page() }
nonisolated(unsafe) var open = 0
nonisolated(unsafe) var ended = false
func reply(_ id: Any, _ value: Any?, _ error: String?) {
	var out: [String: Any] = ["id": id]
	if let value { out["value"] = value }
	if let error { out["error"] = error }
	FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: out) + Data([10]))
	open -= 1
	if ended && open == 0 { exit(0) }
}
Thread.detachNewThread {
	while let line = readLine() {
		DispatchQueue.main.async {
			MainActor.assumeIsolated {
				guard let c = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] else { return }
				open += 1
				page.run(c) { reply(c["id"]!, $0, $1) }
			}
		}
	}
	DispatchQueue.main.async {
		ended = true
		if open == 0 { exit(0) }
		DispatchQueue.main.asyncAfter(deadline: .now() + 5) { exit(0) }
	}
}
app.run()
