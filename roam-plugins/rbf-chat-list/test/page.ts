// One page of a test, in Chrome's engine or in Apple's, and what every scenario does with the list on it.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { Browser } from "@earendil-works/pi-roam/v1/testing";
import { context, pause, type TestChat, type World } from "./roam.ts";

export type EngineName = "chrome" | "webkit";
const only = process.env.ENGINE;
export const ENGINES: readonly EngineName[] = (["chrome", "webkit"] as const).filter((name) => !only || only === name);

type Mods = { readonly option?: boolean; readonly shift?: boolean; readonly command?: boolean; readonly control?: boolean };

/** What both engines can do. */
type Raw = {
	readonly name: EngineName;
	open(url: string): Promise<void>;
	eval<T>(code: string): Promise<T>;
	letter(letter: string): Promise<void>;
	key(name: string, mods?: Mods): Promise<void>;
	click(x: number, y: number): Promise<void>;
	point(x: number, y: number): Promise<void>;
	size(width: number, height: number): Promise<void>;
	dark(on: boolean): Promise<void>;
	shot(file: string): Promise<void>;
	/** What went wrong on the page since it opened, in Roam's own words. Only Chrome's page is asked. */
	errors(): Promise<readonly string[]>;
	close(): Promise<void>;
};

async function startChrome(): Promise<Raw> {
	const browser = await Browser.start();
	await browser.call("Page.addScriptToEvaluateOnNewDocument", {
		source: `(() => {
			// Roam counts this one as no error either (src/web/page-errors.ts).
			const note = "ResizeObserver loop completed with undelivered notifications.";
			const say = (e) => { const said = e?.message ?? e?.error?.message ?? e?.error ?? e; return said !== null && typeof said === "object" ? JSON.stringify(said, (key, value) => (value instanceof Error ? value.stack : value)) : String(said); };
			window.testErrors = [];
			const log = console.error;
			console.error = (...all) => { window.testErrors.push(all.map(say).join(" ")); log.apply(console, all); };
			addEventListener("error", (e) => { if (e.message !== note) window.testErrors.push(say(e)); });
			addEventListener("unhandledrejection", (e) => window.testErrors.push(say(e.reason)));
		})()`,
	});
	const codes: Record<string, number> = { Enter: 13, Escape: 27, Backspace: 8, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Tab: 9, F10: 121, t: 84, u: 85, z: 90, b: 66, i: 73, w: 87, f: 70, a: 65, c: 67, v: 86, x: 88, " ": 32, "1": 49, ",": 188 };
	return {
		name: "chrome",
		open: (url) => browser.open(url),
		eval: (code) => browser.evaluate(code),
		letter: async (letter) => void (await browser.call("Input.insertText", { text: letter })),
		key: async (name, { option, shift, command, control } = {}) => {
			const modifiers = (option ? 1 : 0) | (control ? 2 : 0) | (command ? 4 : 0) | (shift ? 8 : 0);
			const types = name === "Enter" ? "\r" : name.length === 1 && modifiers === 0 ? name : "";
			const text = types === "" ? {} : { text: types, unmodifiedText: types };
			const key = { key: name, code: name === "," ? "Comma" : name === " " ? "Space" : name === "1" ? "Digit1" : name.length === 1 ? `Key${name.toUpperCase()}` : name, windowsVirtualKeyCode: codes[name], modifiers };
			await browser.call("Input.dispatchKeyEvent", { type: types === "" ? "rawKeyDown" : "keyDown", ...key, ...text });
			await browser.call("Input.dispatchKeyEvent", { type: "keyUp", ...key });
		},
		click: async (x, y) => {
			for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await browser.call("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : 1 });
		},
		point: async (x, y) => void (await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y })),
		size: async (width, height) => void (await browser.call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false })),
		dark: (on) => browser.colorScheme(on ? "dark" : "light"),
		shot: async (file) => {
			const { data } = (await browser.call("Page.captureScreenshot", { format: "png" })) as { data: string };
			await writeFile(file, Buffer.from(data, "base64"));
		},
		errors: () => browser.evaluate("window.testErrors"),
		close: () => browser.close(),
	};
}

async function startWebKit(): Promise<Raw> {
	// The folder is only there so that test.sh finds a window left behind.
	const proc: ChildProcess = spawn(process.env.WK_BIN!, [tmpdir()], { stdio: ["pipe", "pipe", "inherit"] });
	const waiting = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
	let next = 1;
	createInterface({ input: proc.stdout! }).on("line", (line) => {
		const { id, value, error } = JSON.parse(line);
		const call = waiting.get(id);
		waiting.delete(id);
		if (error === undefined) call?.resolve(value);
		else call?.reject(new Error(error));
	});
	proc.on("exit", () => {
		for (const { reject } of waiting.values()) reject(new Error("the WebKit window is gone"));
	});
	const send = <T = unknown>(op: string, args: object = {}) =>
		new Promise<T>((resolve, reject) => {
			const id = next++;
			waiting.set(id, { resolve, reject });
			proc.stdin!.write(`${JSON.stringify({ id, op, ...args })}\n`);
		});
	const keys: Record<string, readonly [string, number]> = { Enter: ["\r", 36], Escape: ["\u001b", 53], Backspace: ["\u007f", 51], ArrowDown: ["\uf701", 125], ArrowUp: ["\uf700", 126], ArrowLeft: ["\uf702", 123], ArrowRight: ["\uf703", 124], F10: ["\uf70d", 109], Tab: ["\t", 48], t: ["t", 17], u: ["u", 32], z: ["z", 6], ",": [",", 43], b: ["b", 11], i: ["i", 34], w: ["w", 13], f: ["f", 3], a: ["a", 0], c: ["c", 8], v: ["v", 9], x: ["x", 7], " ": [" ", 49], "1": ["1", 18] };
	const evaluate = async <T>(code: string): Promise<T> => {
		const raw = await send<string | undefined>("eval", { code });
		return raw === undefined || raw === null ? (undefined as T) : (JSON.parse(raw) as T);
	};
	await send("size", { w: 1280, h: 900 });
	return {
		name: "webkit",
		open: async (url) => void (await send("open", { url })),
		eval: evaluate,
		letter: async (letter) => void (await send("key", { text: letter })),
		key: async (name, mods = {}) => {
			await send("key", { text: keys[name]![0], ignoring: keys[name]![0], code: keys[name]![1], ...mods });
		},
		click: async (x, y) => void (await send("click", { x, y })),
		point: async () => {},
		size: async (width, height) => void (await send("size", { w: width, h: height })),
		dark: async (on) => void (await send("dark", { on })),
		shot: async (file) => void (await send("shot", { file })),
		errors: async () => [],
		close: async () => {
			proc.stdin!.end();
			await pause(150);
			if (proc.exitCode === null) proc.kill("SIGKILL");
		},
	};
}

export const LIST = "[data-rbf-chats]";
const rowOf = (chat: TestChat) => `[data-rbf-chat="${chat.session}"]`;

/** What a row shows, read from the page. */
export type ShownRow = { readonly name: string; readonly group: string; readonly status: string; readonly depth: number; readonly sign: string; readonly place: string; readonly wakes: string; readonly open: boolean };
export type Shown = { readonly headings: readonly { readonly id: string; readonly count: string; readonly folded: boolean; readonly sign: string; readonly place: string }[]; readonly rows: readonly ShownRow[] };

export type Page = Awaited<ReturnType<typeof openPage>>;

/** A page signed in as the Pi's owner. */
export async function openPage(engine: EngineName, world: World, who: { readonly person: string; readonly name: string } = world.me) {
	const raw = await (engine === "chrome" ? startChrome() : startWebKit());
	const ev = raw.eval;
	const wait = async (code: string, what: string, ms = 15_000) => {
		const end = Date.now() + ms;
		while (Date.now() < end) {
			if (await ev<boolean>(`Boolean(${code})`)) return;
			await pause(50);
		}
		throw new Error(`waited ${ms} ms for ${what}`);
	};
	const signIn = async () => {
		const { token } = await world.asServer(async (ctx) => (await ctx.get(SignIns, {})).issue({ person: who.person, name: who.name, provider: "test", subject: who.person, label: "test", kind: "browser" } as never, ctx));
		await raw.open(`${world.origin}/_pi-roam/signed-in`);
		await ev(`localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)}, ${JSON.stringify(token)})`);
	};
	await raw.size(1280, 900);
	await signIn();
	const at = async (selector: string) => {
		const scrolled = await ev<boolean>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return false; const y = e.getBoundingClientRect().y; if (e.closest("[role=tree]")) e.scrollIntoView({ block: "center" }); return e.getBoundingClientRect().y !== y; })()`);
		// A press lands where the page was painted last.
		if (scrolled) await pause(150);
		const place = await ev<{ x: number; y: number } | null>(
			`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
		);
		assert.ok(place, `${selector} is on the page`);
		return place;
	};
	const page = {
		...raw,
		world,
		ev,
		wait,
		at,
		signIn,
		/** Points at something and stays there. The hidden window of WebKit has no mouse, so there it's only told. */
		rest: async (selector: string) => {
			const { x, y } = await at(selector);
			if (engine === "chrome") return raw.point(x, y);
			await ev(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); for (const type of ["pointerover", "pointermove"]) e.dispatchEvent(new PointerEvent(type, { bubbles: true, composed: true, pointerType: "mouse", clientX: ${x}, clientY: ${y} })); })()`);
		},
		/** Takes the mouse away from everything of ours. */
		leaves: async (selector: string) => {
			if (engine === "chrome") return raw.point(1000, 500);
			await ev(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); document.querySelector(${JSON.stringify(LIST)})?.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" })); e?.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, composed: true, pointerType: "mouse", relatedTarget: document.body })); })()`);
		},
		press: async (selector: string) => {
			const { x, y } = await at(selector);
			await raw.click(x, y);
		},
		/** Opens a chat's page, and waits for the whole list. */
		chat: async ({ path }: { readonly path: string }) => {
			await raw.open(`${world.origin}${path}?app=pi.coding.app`);
			await page.whole();
		},
		whole: () => wait(`document.querySelector('[data-rbf-chats="whole"]')`, "the whole list"),
		row: rowOf,
		/** Everything the list shows, from top to bottom. */
		shown: () =>
			ev<Shown>(`(() => {
				const text = (e, s) => e.querySelector(s)?.textContent ?? "";
				const sign = (e) => e.querySelector("[data-rbf-sign]")?.dataset.rbfSign ?? "";
				return {
					headings: [...document.querySelectorAll("[data-rbf-heading]")].map((e) => ({ id: e.dataset.rbfHeading, count: text(e, "[data-rbf-count]"), folded: e.hasAttribute("data-folded"), sign: sign(e), place: text(e, "[data-rbf-place]") })),
					rows: [...document.querySelectorAll("[data-rbf-chat]")].map((e) => ({ name: text(e, "a"), group: e.dataset.group, status: e.dataset.status, depth: Number(e.dataset.depth), sign: sign(e), place: text(e, "[data-rbf-place]"), wakes: text(e, "[data-rbf-wakes]"), open: e.hasAttribute("data-open") })),
				};
			})()`),
		/** Waits until `holds` is true of what the list shows, and says what it showed when it never was. */
		shows: async (what: string, holds: (shown: Shown) => boolean, ms = 15_000): Promise<Shown> => {
			const end = Date.now() + ms;
			for (;;) {
				const shown = await page.shown();
				if (holds(shown)) return shown;
				if (Date.now() > end) throw new Error(`waited ${ms} ms for ${what}. The list shows ${JSON.stringify(shown)}`);
				await pause(50);
			}
		},
		menu: (name: string) => wait(`document.querySelector('[data-rbf-menu="${name}"]')`, `the menu "${name}"`),
		/** The menu is there, and takes the keys. No hand is as fast as a test. */
		menuForKeys: async (name: string) => {
			await page.menu(name);
			await wait(`document.activeElement?.closest("[data-rbf-menu]")`, "the menu to take the keys");
		},
		item: (name: string) => page.press(`[data-rbf-menu] [data-rbf-item="${name}"]`),
		items: () => ev<string[]>(`[...document.querySelectorAll("[data-rbf-menu] [data-rbf-item]:not(button)")].map((e) => e.dataset.rbfItem)`),
		noMenu: () => wait(`!document.querySelector("[data-rbf-menu]")`, "no menu"),
		/** The chat the page is at, also one that isn't in the list. */
		openChat: () => ev<string>(`location.pathname.replace(/\\/-.*$/, "").split("/").filter(Boolean).at(-1) ?? ""`),
		/** New, and the chat it opened. `from`: the one he was in. */
		pressNew: async (button = "[data-rbf-new]") => {
			const from = await page.openChat();
			await ev(`document.querySelector(${JSON.stringify(button)}).click()`);
			await wait(`location.pathname.replace(/\\/-.*$/, "").split("/").filter(Boolean).at(-1) !== ${JSON.stringify(from)}`, "the new chat open");
			await wait(`document.querySelector("[data-composer-field] [data-message]")`, "its text box");
			return page.openChat();
		},
		/** Puts the cursor in the text box, once it's there. */
		write: async () => {
			await wait(`(() => { const box = document.querySelector("[data-composer-field] [data-message]"); box?.focus(); return box !== null && document.activeElement === box; })()`, "the cursor in the text box");
		},
		circle: async (chat: TestChat) => {
			await page.press(`${rowOf(chat)} [data-rbf-do="circle"]`);
			await page.menu("status");
		},
		/** Archive, from the circle's menu, up to its question. */
		asksToArchive: async (chat: TestChat) => {
			await page.circle(chat);
			await page.item("archive");
			await page.menu("archive");
		},
		/** A right click, which the hidden windows can't make as a real one. */
		rightClick: async (chat: TestChat) => {
			await at(rowOf(chat));
			await ev(`(() => { const a = document.querySelector('${rowOf(chat)} a'); const r = a.getBoundingClientRect(); a.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: r.left + 20, clientY: r.top + 10 })); })()`);
			await page.menu("chat");
		},
		css: <T extends string>(selector: string, names: readonly T[]) =>
			ev<Record<T, string>>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw new Error(${JSON.stringify(`no ${selector}`)}); const s = getComputedStyle(e); return Object.fromEntries(${JSON.stringify(names)}.map((n) => [n, s.getPropertyValue(n)])); })()`),
		rect: (selector: string) => ev<{ x: number; y: number; width: number; height: number; right: number; bottom: number }>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw new Error(${JSON.stringify(`no ${selector}`)}); return e.getBoundingClientRect().toJSON(); })()`),
		snap: async (name: string) => {
			if (process.env.SHOTS) await raw.shot(join(process.env.SHOTS, `${engine}-${name}.png`));
		},
	};
	return page;
}
