// A WebKit page driven over stdin, one JSON command a line. It never shows a window or takes the focus.
import AppKit
import WebKit

// What WebKit copies goes to a clipboard of this program's own. The Mac's clipboard is never touched.
let ownClipboard = NSPasteboard(name: NSPasteboard.Name("rbf-outie-test-\(ProcessInfo.processInfo.processIdentifier)"))
extension NSPasteboard {
	@objc class func ownGeneral() -> NSPasteboard { ownClipboard }
	@objc class func ownNamed(_ name: NSString) -> NSPasteboard { name as String == NSPasteboard.Name.general.rawValue ? ownClipboard : ownNamed(name) } // after the swap, this calls the real one
}
func keepOffTheClipboard() {
	_ = ownClipboard
	for (theirs, mine) in [("generalPasteboard", "ownGeneral"), ("pasteboardWithName:", "ownNamed:")] {
		method_exchangeImplementations(class_getClassMethod(NSPasteboard.self, NSSelectorFromString(theirs))!, class_getClassMethod(NSPasteboard.self, NSSelectorFromString(mine))!)
	}
}

// WebKit asks the Mac which buttons are down now, and not the event. No real button is down here, so it hears of this program's own.
nonisolated(unsafe) var held = 0
extension NSEvent { @objc class func ownButtons() -> Int { held } }
func pressNoRealButton() {
	method_exchangeImplementations(class_getClassMethod(NSEvent.self, NSSelectorFromString("pressedMouseButtons"))!, class_getClassMethod(NSEvent.self, #selector(NSEvent.ownButtons))!)
}

// Before a page may read the clipboard, WebKit asks with a Paste menu at the mouse. Here that menu is noted and answered, and never shown.
nonisolated(unsafe) var menus: [String] = []
nonisolated(unsafe) var pressPaste = false
extension NSMenu {
	func answer() {
		menus.append(items.map(\.title).joined(separator: ", "))
		if pressPaste, let item = items.first, let action = item.action { _ = (item.target as? NSObject)?.perform(action, with: item) }
		delegate?.menuDidClose?(self)
	}
	@objc class func notShown(_ menu: NSMenu, withEvent: NSEvent, forView: NSView) { menu.answer() }
	@objc class func notShown(_ menu: NSMenu, withEvent: NSEvent, forView: NSView, withFont: NSFont?) { menu.answer() }
	@objc func notPopped(_ item: NSMenuItem?, atLocation: NSPoint, inView: NSView?) -> Bool { answer(); return false }
}
func showNoMenu() {
	for (theirs, mine) in [("popUpContextMenu:withEvent:forView:", #selector(NSMenu.notShown(_:withEvent:forView:))), ("popUpContextMenu:withEvent:forView:withFont:", #selector(NSMenu.notShown(_:withEvent:forView:withFont:)))] {
		method_exchangeImplementations(class_getClassMethod(NSMenu.self, NSSelectorFromString(theirs))!, class_getClassMethod(NSMenu.self, mine)!)
	}
	method_exchangeImplementations(class_getInstanceMethod(NSMenu.self, NSSelectorFromString("popUpMenuPositioningItem:atLocation:inView:"))!, class_getInstanceMethod(NSMenu.self, #selector(NSMenu.notPopped(_:atLocation:inView:)))!)
}

/// Stands in for Roam's own Mac app: the page finds the app by this channel.
final class Host: NSObject, WKScriptMessageHandler {
	func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { heard.append("\(m.frameInfo.isMainFrame ? "page" : "frame") \((m.body as? [String: Any])?["kind"] ?? "?")") }
	var heard: [String] = []
}
let host = Host()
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
	var asked: [String] = []

	override init() {
		let config = WKWebViewConfiguration()
		let own = ProcessInfo.processInfo.environment["WK_STORE"].flatMap(UUID.init(uuidString:))
		config.websiteDataStore = own.map { WKWebsiteDataStore(forIdentifier: $0) } ?? .nonPersistent()
		if ProcessInfo.processInfo.environment["WK_APP"] == "1" { config.userContentController.add(host, name: "piHost") }
		let size = NSRect(x: 0, y: 0, width: 1280, height: 900)
		view = WKWebView(frame: size, configuration: config)
		window = QuietWindow(contentRect: NSRect(x: -20000, y: -20000, width: 1280, height: 900), styleMask: [.borderless], backing: .buffered, defer: false)
		super.init()
		if view.responds(to: NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")) { view.setValue(false, forKey: "windowOcclusionDetectionEnabled") }
		view.navigationDelegate = self
		view.uiDelegate = self
		window.contentView = view
		window.orderBack(nil)
		window.makeFirstResponder(view)
	}
	/// Takes any certificate, for a test's own https server. This window opens nothing but what a test gives it.
	func webView(_ v: WKWebView, didReceive challenge: URLAuthenticationChallenge, completionHandler: @escaping @MainActor (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
		guard ["localhost", "127.0.0.1"].contains(challenge.protectionSpace.host), let trust = challenge.protectionSpace.serverTrust else { return completionHandler(.performDefaultHandling, nil) }
		completionHandler(.useCredential, URLCredential(trust: trust))
	}
	func webView(_ v: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
		let url = action.request.url
		asked.append("\(action.targetFrame == nil ? "new window" : action.targetFrame!.isMainFrame ? "page" : "frame") \(url?.absoluteString ?? "")")
		if action.targetFrame == nil { return decisionHandler(.cancel) }
		decisionHandler(.allow)
	}
	func webView(_ v: WKWebView, didFinish n: WKNavigation!) { opened?(nil); opened = nil }
	func webView(_ v: WKWebView, didFail n: WKNavigation!, withError e: Error) { opened?("\(e)"); opened = nil }
	func webView(_ v: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { opened?("\(e)"); opened = nil }

	func key(_ text: String, code: UInt16, option: Bool = false, shift: Bool = false, command: Bool = false) {
		for type in [NSEvent.EventType.keyDown, .keyUp] {
			let e = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: (option ? NSEvent.ModifierFlags.option : []).union(shift ? .shift : []).union(command ? .command : []), timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, characters: text, charactersIgnoringModifiers: text, isARepeat: false, keyCode: code)!
			if type == .keyDown { if !command || !view.performKeyEquivalent(with: e) { view.keyDown(with: e) } } else { view.keyUp(with: e) }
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
			done(["w": Double(view.frame.width), "h": Double(view.frame.height)] as [String: Any], nil)
		case "front": // you go to another app, or come back
			inFront = c["on"] as! Bool
			NotificationCenter.default.post(name: inFront ? NSWindow.didBecomeKeyNotification : NSWindow.didResignKeyNotification, object: window)
			done(true, nil)
		case "dark":
			view.appearance = NSAppearance(named: c["on"] as! Bool ? .darkAqua : .aqua)
			done(true, nil)
		case "key":
			let text = c["text"] as! String
			key(text, code: UInt16(c["code"] as? Int ?? 0), option: c["option"] as? Bool ?? false, shift: c["shift"] as? Bool ?? false, command: c["command"] as? Bool ?? false)
			done(true, nil)
		case "hold": // a key held down: it goes down once, repeats, and comes up
			let text = c["text"] as! String, times = c["times"] as! Int
			for i in 0...(times + 1) {
				let up = i == times + 1
				let e = NSEvent.keyEvent(with: up ? .keyUp : .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, characters: text, charactersIgnoringModifiers: text, isARepeat: !up && i > 0, keyCode: UInt16(c["code"] as! Int))!
				if up { view.keyUp(with: e) } else { view.keyDown(with: e) }
			}
			done(true, nil)
		case "click":
			let at = NSPoint(x: c["x"] as! Double, y: Double(view.frame.height) - (c["y"] as! Double))
			let middle = c["how"] as? String == "middle"
			if let how = c["how"] as? String, how == "right" || how == "menu" {
				defer { held = 0 }
				for type in [NSEvent.EventType.rightMouseDown, .rightMouseUp] where how == "right" || type == .rightMouseDown {
					let e = NSEvent.mouseEvent(with: type, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
					held = type == .rightMouseDown ? 2 : 0
					if type == .rightMouseDown { view.rightMouseDown(with: e) } else { view.rightMouseUp(with: e) }
				}
				return done(true, nil)
			}
			if middle {
				for type in [NSEvent.EventType.otherMouseDown, .otherMouseUp] {
					let e = NSEvent.mouseEvent(with: type, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
					held = type == .otherMouseDown ? 4 : 0
					if type == .otherMouseDown { view.otherMouseDown(with: e) } else { view.otherMouseUp(with: e) }
				}
				return done(true, nil)
			}
			for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
				let e = NSEvent.mouseEvent(with: type, location: at, modifierFlags: c["how"] as? String == "command" ? .command : [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
				held = type == .leftMouseDown ? 1 : 0
				if type == .leftMouseDown { view.mouseDown(with: e) } else { view.mouseUp(with: e) }
			}
			done(true, nil)
		case "mouse":
			let at = NSPoint(x: c["x"] as! Double, y: Double(view.frame.height) - (c["y"] as! Double))
			let types: [String: NSEvent.EventType] = ["down": .leftMouseDown, "drag": .leftMouseDragged, "last": .leftMouseDragged, "up": .leftMouseUp]
			let type = types[c["type"] as! String]!
			let e = NSEvent.mouseEvent(with: type, location: at, modifierFlags: c["shift"] as? Bool == true ? .shift : [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: c["count"] as? Int ?? 1, pressure: type == .leftMouseUp ? 0 : 1)!
			held = ["down", "drag"].contains(c["type"] as! String) ? 1 : 0
			switch type { case .leftMouseDown: view.mouseDown(with: e); case .leftMouseDragged: view.mouseDragged(with: e); default: view.mouseUp(with: e) }
			done(true, nil)
		case "move": // the pointer goes there, with no button down. WebKit drops a plain move in a window nobody sees, and passes this one on just the same.
			let at = NSPoint(x: c["x"] as! Double, y: Double(view.frame.height) - (c["y"] as! Double))
			held = 0
			view.mouseDragged(with: NSEvent.mouseEvent(with: .leftMouseDragged, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 0, pressure: 0)!)
			done(true, nil)
		case "clip":
			if let text = c["set"] as? String { ownClipboard.clearContents(); ownClipboard.setString(text, forType: .string) }
			done(["text": ownClipboard.string(forType: .string) ?? "", "types": (ownClipboard.types ?? []).map(\.rawValue)] as [String: Any], nil)
		case "copy": // what ⌘C does, through the menu
			view.perform(NSSelectorFromString("copy:"), with: nil)
			done(true, nil)
		case "menus": pressPaste = c["press"] as? Bool ?? pressPaste; done(menus, nil); menus = []
		case "asked": done(asked, nil)
		case "pinch": // a trackpad pinch over the page: it starts, grows in steps, and ends. No event of it leaves this program.
			let x = c["x"] as! Double, y = c["y"] as! Double, by = c["by"] as! Double, steps = 8
			let tall = Double(NSScreen.screens.first?.frame.height ?? 0)
			func one(_ phase: Int64, _ amount: Double) -> NSEvent? {
				guard let g = CGEvent(source: nil), let kind = CGEventType(rawValue: 29) else { return nil }
				g.flags = []
				g.type = kind
				g.setIntegerValueField(CGEventField(rawValue: 55)!, value: 29)
				g.setIntegerValueField(CGEventField(rawValue: 110)!, value: 8)
				g.setIntegerValueField(CGEventField(rawValue: 132)!, value: phase)
				g.setDoubleValueField(CGEventField(rawValue: 113)!, value: amount)
				g.location = CGPoint(x: x, y: tall - (Double(view.frame.height) - y))
				return NSEvent(cgEvent: g)
			}
			var said: [String] = []
			var left = [(Int64(1), 0.0)] + Array(repeating: (Int64(2), by / Double(steps)), count: steps) + [(Int64(4), 0.0)]
			@MainActor func next() { // one a frame, as a trackpad sends them: WebKit takes the newest and drops the rest while a page is busy
				guard !left.isEmpty else { return done(said, nil) }
				let (phase, amount) = left.removeFirst()
				guard let e = one(phase, amount) else { return done(nil, "no gesture event") }
				if said.count < 3 { said.append("\(e.type.rawValue) \(e.magnification) \(e.phase.rawValue) \(e.locationInWindow)") }
				view.magnify(with: e)
				DispatchQueue.main.asyncAfter(deadline: .now() + 0.02) { MainActor.assumeIsolated { next() } }
			}
			next()
		case "wheel":
			let x = c["x"] as! Double, y = c["y"] as! Double
			let tall = Double(NSScreen.screens.first?.frame.height ?? 0)
			for _ in 0..<(c["times"] as? Int ?? 1) {
				guard let g = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: Int32(-(c["dy"] as? Double ?? 0)), wheel2: Int32(-(c["dx"] as? Double ?? 0)), wheel3: 0) else { return done(nil, "no wheel event") }
				g.location = CGPoint(x: x, y: tall - (Double(view.frame.height) - y))
				g.flags = [] // else it has the keys held on the Mac's own keyboard now: with Control, a swipe is a zoom
				g.timestamp = clock_gettime_nsec_np(CLOCK_UPTIME_RAW) // as a trackpad's own events have: without it a page sees them all at time 0
				if let e = NSEvent(cgEvent: g) { view.scrollWheel(with: e) }
			}
			done(true, nil)
		case "back": view.goBack(); done(true, nil)
		case "forget": WKWebsiteDataStore.remove(forIdentifier: UUID(uuidString: c["store"] as! String)!) { done(true, $0.map { "\($0)" }) }
		case "shot":
			view.takeSnapshot(with: nil) { image, error in
				guard let tiff = image?.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else { return done(nil, "\(String(describing: error))") }
				do { try png.write(to: URL(fileURLWithPath: c["file"] as! String)); done(true, nil) } catch { done(nil, "\(error)") }
			}
		default: done(nil, "no such op")
		}
	}
}

keepOffTheClipboard()
pressNoRealButton()
showNoMenu()
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let page = MainActor.assumeIsolated { Page() }
nonisolated(unsafe) var open = 0       // questions without an answer yet
nonisolated(unsafe) var ended = false  // no more questions will come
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
	// What was asked last still gets done: forgetting a store takes a moment, and a store that's left stays in the home folder for good.
	DispatchQueue.main.async {
		ended = true
		if open == 0 { exit(0) }
		DispatchQueue.main.asyncAfter(deadline: .now() + 5) { exit(0) }
	}
}
app.run()
