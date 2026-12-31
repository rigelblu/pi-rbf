// One way to look at a chat's page and to press things on it, in Chrome and in WebKit, the Mac app's engine.
import { type ChildProcess, spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { BACKGROUND_CONTEXT as context, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { look } from "../../rbf-agy/test/look.ts";
import { pause, type Session } from "../../rbf-agy/test/sessions.ts";

export type Engine = "Chrome" | "WebKit";
/** `menu` is a right-click whose release goes to the menu that opens, and never to the page: that's how it is on a Mac. */
export type How = "command" | "middle" | "right" | "menu";
export type Eyes = {
	readonly engine: Engine;
	/** The value of `code` in Roam's page. A promise is waited for. */
	evaluate<T>(code: string): Promise<T>;
	/** Whether `code` came true within `ms`. */
	wait(code: string, ms?: number): Promise<boolean>;
	/** One letter, or a named key. */
	key(key: string): Promise<void>;
	/** Return held down: once, and that many repeats. */
	holdReturn(times: number): Promise<void>;
	/** ⌘[ or ⌘]. */
	command(key: "[" | "]"): Promise<void>;
	/** Tab, or ⇧Tab to go back. In WebKit with ⌥, which also reaches links and buttons there. */
	tab(back?: boolean): Promise<void>;
	/** ⌥⇧O. */
	browse(): Promise<void>;
	/** ⌘C. */
	copy(): Promise<void>;
	click(x: number, y: number, how?: How): Promise<void>;
	/** `last` is a move that's still on its way when you let go: WebKit then already says that no button is down. */
	mouse(type: "down" | "drag" | "last" | "up", x: number, y: number, count?: number, shift?: boolean): Promise<void>;
	move(x: number, y: number): Promise<void>;
	pinch(x: number, y: number, by: number): Promise<void>;
	/** Two fingers over the page. */
	wheel(x: number, y: number, dx: number, dy: number, times?: number): Promise<void>;
	size(width: number, height: number): Promise<void>;
	/** Chrome only: from now on it's a phone or a tablet of this size, pressed with fingers. */
	hand?(width: number, height: number): Promise<void>;
	/** Chrome only: from now on it takes any certificate. WebKit's window does for this Mac's own names. */
	trust?(): Promise<void>;
	/** Chrome only: where your fingers are now. None ends the touch. */
	fingers?(type: "touchStart" | "touchMove" | "touchEnd", at: readonly { x: number; y: number }[]): Promise<void>;
	dark(on: boolean): Promise<void>;
	shot(name: string): Promise<void>;
	/** What the browser was asked to open or load so far, one line each. */
	asked(): Promise<string[]>;
	/** The clipboard. In WebKit it's one of this program's own, and in Chrome the throwaway browser's. The Mac's is never touched. */
	clip(set?: string): Promise<{ text: string; types: string[] }>;
	/**
	 * The Paste menus WebKit has asked with since the last call, each by its items. It asks before a page may read the clipboard. They're answered and never
	 * shown: `press` says whether from now on Paste is pressed in them. Chrome has none.
	 */
	menus(press?: boolean): Promise<string[]>;
	/** In WebKit, you go to another app (false) or come back to Roam (true). */
	inFront(on: boolean): Promise<void>;
	/** Roam's own Back (-1) and Forward (1). */
	past(way: -1 | 1): Promise<void>;
	/** This page in front again, after a link opened another. */
	front(): Promise<void>;
	reload(): Promise<void>;
	go(url: string): Promise<void>;
	close(): Promise<void>;
};

/** Each named key by its code in Chrome and in WebKit, and the text it types. */
const KEYS: Readonly<Record<string, readonly [chrome: number, webkit: number, text: string]>> = {
	Enter: [13, 36, "\r"],
	Tab: [9, 48, "\t"],
	Escape: [27, 53, String.fromCharCode(27)],
	" ": [32, 49, " "],
	ArrowDown: [40, 125, String.fromCharCode(0xf701)],
	ArrowUp: [38, 126, String.fromCharCode(0xf700)],
};

const until = async (evaluate: (code: string) => Promise<unknown>, code: string, ms = 9000) => {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		if (await evaluate(`!!(${code})`).catch(() => false)) return true;
		await pause(40);
	}
	return false;
};
const shotOf = (name: string) => join(process.env.OUTIE_SHOTS!, `${name}.png`);

type Browser = {
	evaluate<T>(code: string): Promise<T>;
	call(method: string, params: object): Promise<any>;
	screenshot(file: string): Promise<unknown>;
	colorScheme(scheme: "dark" | "light"): Promise<unknown>;
	reload(): Promise<unknown>;
};

export async function chrome(s: Session): Promise<Eyes> {
	const opened = await look(s);
	const b = opened.browser as unknown as Browser;
	const press = async (key: object, more: object = {}) => {
		await b.call("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key, ...more });
		await b.call("Input.dispatchKeyEvent", { type: "keyUp", ...key });
	};
	const mouseEvent = (event: object) => b.call("Input.dispatchMouseEvent", event);
	// At a factor of 2, this override lays a frame from another address out at half its size. Chrome's own 2x doesn't.
	const size = async (width: number, height: number) => void (await b.call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }));
	await size(1280, 900);
	return {
		engine: "Chrome",
		evaluate: (code) => b.evaluate(code),
		wait: (code, ms) => until((each) => b.evaluate(each), code, ms),
		key: async (key) => {
			const [code, , text] = KEYS[key] ?? [key.toUpperCase().charCodeAt(0), 0, key];
			await b.call("Input.dispatchKeyEvent", { type: "keyDown", key, ...(key.length > 1 ? { code: key } : {}), text, windowsVirtualKeyCode: code });
			await b.call("Input.dispatchKeyEvent", { type: "keyUp", key, windowsVirtualKeyCode: code });
		},
		holdReturn: async (times) => {
			const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
			for (let i = 0; i <= times; i++) await b.call("Input.dispatchKeyEvent", { type: "keyDown", ...enter, text: "\r", autoRepeat: i > 0 });
			await b.call("Input.dispatchKeyEvent", { type: "keyUp", ...enter });
		},
		command: (key) => press({ key, code: key === "[" ? "BracketLeft" : "BracketRight", modifiers: 4, windowsVirtualKeyCode: key === "[" ? 219 : 221 }),
		tab: (back = false) => press({ key: "Tab", code: "Tab", modifiers: back ? 8 : 0, windowsVirtualKeyCode: 9 }),
		browse: () => press({ key: "Ø", code: "KeyO", modifiers: 9, windowsVirtualKeyCode: 79 }),
		copy: () => press({ key: "c", code: "KeyC", modifiers: 4, windowsVirtualKeyCode: 67 }, { commands: ["copy"] }),
		click: async (x, y, how) => {
			const button = how === "middle" || how === "right" ? how : how === "menu" ? "right" : "left";
			for (const type of how === "menu" ? ["mousePressed"] : ["mousePressed", "mouseReleased"]) await mouseEvent({ type, x, y, button, clickCount: 1, modifiers: how === "command" ? 4 : 0 });
		},
		mouse: async (which, x, y, count = 1, shift = false) => {
			const type = { down: "mousePressed", drag: "mouseMoved", last: "mouseMoved", up: "mouseReleased" }[which];
			await mouseEvent({ type, x, y, button: "left", buttons: which === "up" ? 0 : 1, clickCount: count, modifiers: shift ? 8 : 0 });
		},
		move: async (x, y) => void (await mouseEvent({ type: "mouseMoved", x, y, button: "none", buttons: 0 })),
		pinch: async (x, y, by) => {
			for (let i = 0; i < 8; i++) await mouseEvent({ type: "mouseWheel", x, y, deltaX: 0, deltaY: (-100 * Math.log(1 + by)) / 8, modifiers: 2 });
		},
		wheel: async (x, y, dx, dy, times = 1) => {
			for (let i = 0; i < times; i++) await mouseEvent({ type: "mouseWheel", x, y, deltaX: dx, deltaY: dy });
		},
		size,
		hand: async (width, height) => {
			await b.call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
			await b.call("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
		},
		trust: async () => void (await b.call("Security.setIgnoreCertificateErrors", { ignore: true })),
		fingers: async (type, touchPoints) => void (await b.call("Input.dispatchTouchEvent", { type, touchPoints })),
		dark: async (on) => void (await b.colorScheme(on ? "dark" : "light")),
		shot: async (name) => void (await b.screenshot(shotOf(name))),
		asked: async () => {
			const { targetInfos } = await b.call("Target.getTargets", {});
			return targetInfos.filter((each: { type: string }) => each.type === "page").map((each: { url: string }) => `new window ${each.url}`);
		},
		clip: async (set) => {
			const { targetInfo } = await b.call("Target.getTargetInfo", {});
			await b.call("Browser.grantPermissions", { browserContextId: targetInfo.browserContextId, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
			if (set !== undefined) await b.evaluate(`navigator.clipboard.writeText(${JSON.stringify(set)})`);
			return b.evaluate(
				`(async () => { const items = await navigator.clipboard.read(); return { text: await navigator.clipboard.readText(), types: items.flatMap((each) => each.types) }; })()`,
			);
		},
		menus: async () => [],
		inFront: async () => {},
		past: async (way) => {
			const { currentIndex, entries } = await b.call("Page.getNavigationHistory", {});
			const to = entries[currentIndex + way];
			if (to) await b.call("Page.navigateToHistoryEntry", { entryId: to.id });
		},
		front: async () => void (await b.call("Page.bringToFront", {})),
		reload: async () => void (await b.reload()),
		go: async (url) => void (await b.call("Page.navigate", { url })),
		close: () => opened.close(),
	};
}

const running = new Set<ChildProcess>();
/** Ends the WebKit windows that a failed test left open. */
export const stopWebKit = () => {
	for (const child of running) child.kill();
};

export type WebKitOptions = {
	/** Roam's name in the address: one of this Mac's two. */
	readonly name?: string;
	/** As in Roam's Mac app: the page has the app's channel. */
	readonly app?: boolean;
	/** The browser's storage, kept over a restart under this id. */
	readonly store?: string;
};

export async function webkit(s: Session, { name = "127.0.0.1", app = true, store }: WebKitOptions = {}): Promise<Eyes> {
	const env = { ...process.env, ...(app ? { WK_APP: "1" } : {}), ...(store === undefined ? {} : { WK_STORE: store }) };
	const child = spawn(process.env.OUTIE_WEBKIT!, { stdio: ["pipe", "pipe", "ignore"], env });
	running.add(child);
	const waiting = new Map<number, { done: (value: any) => void; fail: (error: Error) => void }>();
	createInterface({ input: child.stdout! }).on("line", (line) => {
		const { id, value, error } = JSON.parse(line);
		const call = waiting.get(id);
		waiting.delete(id);
		if (error) call?.fail(new Error(error));
		else call?.done(value);
	});
	let next = 0;
	const call = (op: string, more: object = {}) =>
		new Promise<any>((done, fail) => {
			const id = ++next;
			waiting.set(id, { done, fail });
			child.stdin!.write(`${JSON.stringify({ id, op, ...more })}\n`);
		});
	const evaluate = async <T>(code: string): Promise<T> => {
		const text = await call("eval", { code });
		return (typeof text === "string" ? JSON.parse(text) : undefined) as T;
	};
	const origin = `http://${name}:${s.roam.server.port}`;
	const { person, name: who } = s.roam.me;
	const { token } = await s.roam.server.host.root(
		async (ctx) => (await ctx.get(SignIns, {})).issue({ person, name: who, provider: "test", subject: person, label: "webkit test", kind: "browser" } as never, ctx),
		context,
	);
	await call("open", { url: `${origin}/_pi-roam/signed-in` });
	await evaluate(`localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)}, ${JSON.stringify(token)})`);
	await call("open", { url: `${origin}${s.path}` });
	return {
		engine: "WebKit",
		evaluate,
		wait: (code, ms) => until(evaluate, code, ms),
		key: (key) => {
			const [, code, text] = KEYS[key] ?? [0, 0, key];
			return call("key", { text, code });
		},
		holdReturn: (times) => call("hold", { text: "\r", code: 36, times }),
		command: (key) => call("key", { text: key, code: key === "[" ? 33 : 30, command: true }),
		tab: (back = false) => call("key", { text: back ? String.fromCharCode(25) : "\t", code: 48, option: true, shift: back }),
		browse: () => call("key", { text: "Ø", code: 31, option: true, shift: true }),
		copy: () => call("copy"),
		click: (x, y, how) => call("click", { x, y, how }),
		mouse: (type, x, y, count = 1, shift = false) => call("mouse", { type, x, y, count, shift }),
		move: (x, y) => call("move", { x, y }),
		pinch: (x, y, by) => call("pinch", { x, y, by }),
		wheel: (x, y, dx, dy, times = 1) => call("wheel", { x, y, dx, dy, times }),
		size: (w, h) => call("size", { w, h }),
		dark: (on) => call("dark", { on }),
		shot: (shot) => call("shot", { file: shotOf(shot) }),
		asked: () => call("asked"),
		clip: (set) => call("clip", set === undefined ? {} : { set }),
		inFront: (on) => call("front", { on }),
		menus: (press) => call("menus", press === undefined ? {} : { press }),
		past: async (way) => void (way < 0 ? await call("back") : await evaluate("void history.forward()")),
		front: async () => {},
		reload: async () => void (await call("open", { url: await evaluate<string>("location.href") })),
		go: async (url) => void (await call("open", { url })),
		close: async () => {
			running.delete(child);
			const ended = new Promise<void>((done) => (child.exitCode !== null || child.signalCode !== null ? done() : child.once("exit", () => done())));
			child.kill();
			await ended;
		},
	};
}
