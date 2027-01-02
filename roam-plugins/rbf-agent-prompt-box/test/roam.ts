// A throwaway Pi Roam with stand-in agents, and one way to drive it in Chrome's engine and in Apple's.
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, SIGN_IN_STORAGE, sessionOf, until } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeThing, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { Browser, ids, person, testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { SHORT, StandIn } from "./standin/contract.ts";

export { context };
export const HERE = dirname(fileURLToPath(import.meta.url));
export const PLUGIN = dirname(HERE);
export const FILES = ["plugin.json", "plugin.ts", "enter.ts", "icons.tsx", "stop.tsx", "working.ts", "command-color.tsx", "command-rules.ts", "figures.tsx", "figure-rules.ts", "figure-settings.tsx", "login.ts", "use-login.ts", "server.ts", "pictures.tsx", "picture-rules.ts", "small-picture.ts", "where.tsx", "fit.ts", "safe.tsx", "web.tsx", "web.module.css", "LICENSE-hugeicons.md"];
export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export type EngineName = "chrome" | "webkit";
const only = process.env.ENGINE;
export const ENGINES: readonly EngineName[] = (["chrome", "webkit"] as const).filter((name) => !only || only === name);

/** Skills in the test's project: a name, what it does, and its text. */
const SKILLS: readonly (readonly [string, string, string])[] = [
	["check-prices", "Check the price table numbers", "Always verify SENTINEL_PRICE_4291."],
	["use-external-tmp", "Put throwaway output on the external drive", "Do it."],
	["design-feat-comms", "Write a release, a post, etc. for the people who use it", "Do it."],
	["eng-test-cases", "Name the cases a test misses", "Do it."],
	["docs-changelog", "Log what shipped", "Do it."],
	["session-pick-up", "Pick up the last session", "Do it."],
	["verify-scope", "Measure a draft against its need", "Do it."],
];

/** Copies the plugin into a folder of its own, named as given, with `edit` over its files. */
export async function copyPlugin(folder = "ahead-rbf-agent-prompt-box", edit: (file: string, text: string) => string = (_file, text) => text) {
	const to = join(await mkdtemp(join(tmpdir(), "plugin-")), folder);
	await mkdir(to);
	for (const file of FILES) await writeFile(join(to, file), edit(file, await readFile(join(PLUGIN, file), "utf8")));
	return to;
}

/** `text` with `from` replaced by `to`, which must be there once. */
export function swap(text: string, from: string, to: string): string {
	assert.equal(text.split(from).length, 2, `"${from}" is in the file once`);
	return text.replace(from, () => to);
}

export type World = Awaited<ReturnType<typeof startWorld>>;

/** A Pi Roam with `plugins` (their folders), a project with skills, and Alex, who may do everything there. */
export async function startWorld({ plugins, sharedRoot, slowSkills = false, model = true }: { plugins: readonly string[]; model?: boolean; sharedRoot?: string; slowSkills?: boolean }) {
	const folder = join(await realpath(await mkdtemp(join(await realpath(homedir()), "shop-"))), "shop");
	const addSkill = async (name: string, says: string, body = "Do it.") => {
		await mkdir(join(folder, ".agents", "skills", name), { recursive: true });
		await writeFile(join(folder, ".agents", "skills", name, "SKILL.md"), `---\nname: ${name}\ndescription: ${says}\n---\n\n${body}\n`);
	};
	for (const skill of SKILLS) await addSkill(...skill);
	if (slowSkills) for (let i = 0; i < 400; i++) await addSkill(`filler-${i}`, `Filler ${i}`);
	await writeFile(join(folder, "readme.md"), "# Shop\n");
	await mkdir(join(folder, ".pi", "prompts"), { recursive: true });
	await writeFile(join(folder, ".pi", "prompts", "greet.md"), "Say hello, TEMPLATE_5510.\n");
	const server = await testServer({ plugins: [join(HERE, "standin"), ...plugins], ...(sharedRoot === undefined ? {} : { sharedRoot }) }, context);
	const pi = await server.host.root((ctx) => thingsStore(server.host, ctx).then((store) => store.pi), context);
	const alex = await person(server, { name: "Alex", in: [pi], role: "admin" }, context);
	const by = { kind: "person", person: alex.person } as const;
	const made = await server.host.root(async (ctx) => {
		const store = await thingsStore(server.host, ctx);
		const device = await until((await ctx.get(OneThing, { kind: ThisDevice.name })).thing, (thing) => thing !== "", within("This device", ctx));
		for (let i = 0; i < 200; i++) {
			const opens = (await store.workspace(pi, ctx))?.opensWith;
			if (opens?.kind === "app" && opens.app === "pi.coding.app") break;
			await pause(50);
		}
		const provider = model ? (await makeThing(await ctx.get(Things, {}), StandIn, { workspace: pi, name: "Stand-in", input: {}, by }, ctx)).thing : ("" as never);
		const project = await store.makeWorkspace({ kind: Project.name, workspace: pi, name: "Shop", input: { folder }, by }, ctx);
		return { device, provider, project };
	}, context);

	const chat = async (name: string, model = SHORT) => {
		const workspace = await server.host.root(
			async (ctx) =>
				(await thingsStore(server.host, ctx)).makeWorkspace(
					{
						kind: SessionWorkspace.name,
						workspace: made.project,
						name,
						input: { model: { provider: made.provider, model: model.id, thinking: "off" }, location: { kind: "folder", location: { machine: made.device, folder } } },
						by,
					} as never,
					ctx,
				),
			context,
		);
		const session = sessionOf(workspace);
		return { session, path: `/w/${pi}/${made.project}/${session}` };
	};
	/** The session's agent, with everything Roam's server may do to it. */
	const withAgent = <T>(session: string, act: (agent: any, ctx: any) => Promise<T>) =>
		server.host.root(async (ctx) => {
			const rows = await (await thingsStore(server.host, ctx)).placesIn(session as never, ctx);
			const row = rows.find(({ kind }) => kind === AgentKind.name);
			assert.ok(row, "the session has an agent");
			return act(await ctx.get(AgentKind.contract, { workspace: session, thing: row.thing } as never), ctx);
		}, context);
	const signIn = (who: { person: string; name: string }) =>
		server.host.root(
			async (ctx) => (await ctx.get(SignIns, {})).issue({ person: who.person, name: who.name, provider: "test", subject: who.person, label: "test", kind: "browser" } as never, ctx),
			context,
		).then(({ token }) => token);
	return {
		server,
		folder,
		alex,
		chat,
		withAgent,
		addSkill,
		signIn,
		projectPath: `/w/${pi}/${made.project}`,
		pi,
		provider: made.provider,
		/** Runs `act` on the server with the rights of `who`, and no others. */
		as: <T>(who: { readonly person: string; readonly name: string }, act: (ctx: any) => Promise<T>) =>
			server.host.root(act, context, { principal: { kind: "person", person: who.person, name: who.name, signIn: ids.signIn("test") } as never }),
		/** Someone signed in who was never let in anywhere. */
		stranger: (name: string) => person(server, { name, in: [] as never, role: "viewer" } as never, context),
		/** A second person in Pi. With one who may send, Alex's chats count as shared. */
		join: (name: string, role: "participant" | "viewer") => person(server, { name, in: [pi], role }, context),
		origin: `http://127.0.0.1:${server.port}`,
		close: () => server.close(context),
		drafts: [] as unknown[],
		takenOut: undefined as Promise<void> | undefined,
	};
}

type Mods = { readonly option?: boolean; readonly shift?: boolean; readonly command?: boolean };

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
	/** Answers the page's next file pickers with `paths`, and counts them from now. */
	giveFiles(paths: readonly string[]): Promise<void>;
	picks(): Promise<number>;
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
			const say = (e) => String(e?.message ?? e?.error?.message ?? e?.error ?? e);
			window.testErrors = [];
			const log = console.error;
			console.error = (...all) => { window.testErrors.push(all.map(say).join(" ")); log.apply(console, all); };
			addEventListener("error", (e) => { if (e.message !== note) window.testErrors.push(say(e)); });
			addEventListener("unhandledrejection", (e) => window.testErrors.push(say(e.reason)));
		})()`,
	});
	const codes: Record<string, number> = { Enter: 13, Escape: 27, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowRight: 39, ArrowDown: 40, ArrowUp: 38, Tab: 9, Space: 32, i: 73, k: 75, u: 85, z: 90 };
	return {
		name: "chrome",
		open: (url) => browser.open(url),
		eval: (code) => browser.evaluate(code),
		letter: async (letter) => void (await browser.call("Input.insertText", { text: letter })),
		key: async (name, { option, shift, command } = {}) => {
			const modifiers = (option ? 1 : 0) | (command ? 4 : 0) | (shift ? 8 : 0);
			const text = name === "Enter" ? { text: "\r", unmodifiedText: "\r" } : name === "Space" ? { text: " ", unmodifiedText: " " } : {};
			const commands = command && name === "z" ? { commands: [shift ? "redo" : "undo"] } : {};
			const key = { key: name === "Space" ? " " : name, code: name.length === 1 ? `Key${name.toUpperCase()}` : name, windowsVirtualKeyCode: codes[name], modifiers };
			await browser.call("Input.dispatchKeyEvent", { type: name === "Enter" || name === "Space" ? "keyDown" : "rawKeyDown", ...key, ...text, ...commands });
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
		// Chrome's own picker can't be answered here, so the page gets the file as if it had. Apple's engine has the real one.
		giveFiles: async (paths) => {
			const files = await Promise.all(paths.map(async (path) => ({ name: basename(path), bytes: [...(await readFile(path))] })));
			await browser.evaluate(`(() => {
				window.testPicks = 0;
				HTMLInputElement.prototype.click = function () {
					if (this.type !== "file") return HTMLElement.prototype.click.call(this);
					window.testPicks++;
					const files = ${JSON.stringify(files)};
					if (files.length === 0) return;
					const data = new DataTransfer();
					for (const { name, bytes } of files) data.items.add(new File([new Uint8Array(bytes)], name, { type: name.endsWith(".png") ? "image/png" : "text/plain" }));
					// Later, as a person picks.
					setTimeout(() => {
						this.files = data.files;
						this.dispatchEvent(new Event("change", { bubbles: true }));
					}, 300);
				};
			})()`);
		},
		picks: () => browser.evaluate("window.testPicks ?? 0"),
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
	const keys: Record<string, readonly [string, number]> = { Enter: ["\r", 36], Escape: ["\u001b", 53], Backspace: ["\u007f", 51], Delete: ["\uf728", 117], ArrowLeft: ["\uf702", 123], ArrowRight: ["\uf703", 124], ArrowDown: ["\uf701", 125], ArrowUp: ["\uf700", 126], Tab: ["\t", 48], Space: [" ", 49], i: ["i", 34], k: ["k", 40], u: ["u", 32], z: ["z", 6] };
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
			// The hidden window has no Edit menu, which is where ⌘Z lives on a Mac.
			if (name === "z" && mods.command) {
				return void (await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", metaKey: true, shiftKey: ${mods.shift === true}, bubbles: true, cancelable: true, composed: true }))`));
			}
			await send("key", { text: keys[name]![0], ignoring: keys[name]![0], code: keys[name]![1], ...mods });
		},
		click: async (x, y) => void (await send("click", { x, y })),
		point: async () => {},
		size: async (width, height) => void (await send("size", { w: width, h: height })),
		dark: async (on) => void (await send("dark", { on })),
		shot: async (file) => void (await send("shot", { file })),
		giveFiles: async (paths) => void (await send("files", { set: paths })),
		picks: async () => (await send<{ picks: number }>("files")).picks,
		errors: async () => [],
		close: async () => {
			proc.stdin!.end();
			await pause(150);
			if (proc.exitCode === null) proc.kill("SIGKILL");
		},
	};
}

const BOX = "[data-composer-field]";
const TEXT = `${BOX} [data-message]`;
const NO_MARKS = `.replace(/[\\u200b\\u2060\\ufeff]/g, "")`;

export type Page = Awaited<ReturnType<typeof openPage>>;

/** A page signed in as `who`, with what every scenario does to the box. */
export async function openPage(engine: EngineName, world: World, who = world.alex) {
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
	await raw.size(1280, 900);
	// Or Apple's engine takes the Mac's own, which can change at night.
	await raw.dark(false);
	await raw.open(`${world.origin}/_pi-roam/signed-in`);
	await ev(`localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)}, ${JSON.stringify(await world.signIn(who))})`);
	const at = async (selector: string) => {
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
		press: async (selector: string) => {
			const { x, y } = await at(selector);
			await raw.click(x, y);
		},
		/** Opens a chat, and waits for its box. */
		chat: async ({ path }: { readonly path: string }) => {
			await raw.open(`${world.origin}${path}`);
			await wait(`document.querySelector(${JSON.stringify(TEXT)})`, "the box");
			// Roam draws the line under the box, and its lists' sources, a moment later.
			await wait(`document.querySelector('[data-composer-footer] [data-figure="cost"]')`, "the line under the box");
			await pause(300);
			await page.focus();
		},
		focus: async () => void (await ev(`document.querySelector(${JSON.stringify(TEXT)}).focus()`)),
		type: async (text: string, gap = 12) => {
			for (const letter of text) {
				await raw.letter(letter);
				if (gap > 0) await pause(gap);
			}
		},
		text: () => ev<string>(`document.querySelector(${JSON.stringify(TEXT)}).innerText${NO_MARKS}.replace(/\\n$/, "")`),
		clear: async () => {
			await raw.key("Escape");
			for (let i = 0; i < 5; i++) {
				await ev(`(() => { document.querySelector(${JSON.stringify(TEXT)}).focus(); document.execCommand("selectAll"); })()`);
				await pause(60);
				await raw.key("Backspace");
				await pause(120);
				if (await ev<boolean>(`document.querySelector(${JSON.stringify(TEXT)}).hasAttribute("data-empty")`)) return;
			}
			throw new Error("the box won't empty");
		},
		/** The list over the box: its rows, and its words when it has none. */
		list: () =>
			ev<{ open: boolean; rows: string[]; says: string }>(
				`(() => { const e = document.querySelector("[data-suggestions]"); const rows = [...(e?.querySelectorAll("[role=option]") ?? [])].map((o) => o.getAttribute("data-suggestion")); return { open: !!e, rows, says: e && rows.length === 0 ? e.innerText.trim() : "" }; })()`,
			),
		rows: async (what: string, ...names: string[]) => {
			await wait(`(() => { const rows = [...document.querySelectorAll("[data-suggestions] [role=option]:not([data-disabled], [data-stale])")].map((o) => o.getAttribute("data-suggestion")); return ${JSON.stringify(names)}.every((n) => rows.includes(n)); })()`, what);
		},
		says: (words: string) => wait(`document.querySelector("[data-suggestions]")?.innerText.includes(${JSON.stringify(words)})`, `a list that says "${words}"`),
		skill: () => ev<string | null>(`document.querySelector('${BOX} [data-mention-type="pi.prompt.skill"]')?.textContent${NO_MARKS}.replace(/^@/, "") ?? null`),
		answers: () => ev<string[]>(`[...document.querySelectorAll("[data-transcript-answer]")].map((e) => e.textContent)`),
		/** Waits for an answer that holds `words`. */
		answer: (words: string, ms = 20_000) => wait(`[...document.querySelectorAll("[data-transcript-answer]")].some((e) => e.textContent.includes(${JSON.stringify(words)}))`, `an answer with "${words}"`, ms),
		working: () => wait(`document.querySelector("[data-composer-stop]")`, "an agent at work"),
		idle: () => wait(`!document.querySelector("[data-composer-stop]") && !document.querySelector("[data-transcript-note]") && document.querySelector("[data-composer-send]")`, "an agent that's done", 40_000),
		waitingWords: () => ev<string[]>(`[...document.querySelectorAll("[data-transcript-note]")].map((e) => e.textContent.trim())`),
		/** Makes the window as wide as it takes for the box to be `width` px. */
		boxWidth: async (width: number, height = 900) => {
			let window = width + 40;
			for (let i = 0; i < 12; i++) {
				await raw.size(window, height);
				await pause(250);
				const now = await ev<number>(`document.querySelector(${JSON.stringify(BOX)}).getBoundingClientRect().width`);
				// Roam draws a phone's page anew, and the cursor is gone.
				if (Math.abs(now - width) < 0.6) return void (await page.focus());
				window += Math.round(width - now);
			}
			throw new Error(`no window makes the box ${width} px wide`);
		},
		css: <T extends string>(selector: string, names: readonly T[], pseudo?: string) =>
			ev<Record<T, string>>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw new Error(${JSON.stringify(`no ${selector}`)}); const s = getComputedStyle(e, ${JSON.stringify(pseudo ?? null)}); return Object.fromEntries(${JSON.stringify(names)}.map((n) => [n, s.getPropertyValue(n)])); })()`),
		rect: (selector: string) => ev<{ x: number; y: number; width: number; height: number; right: number; bottom: number }>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw new Error(${JSON.stringify(`no ${selector}`)}); return e.getBoundingClientRect().toJSON(); })()`),
		seen: (selector: string) => ev<boolean>(`document.querySelector(${JSON.stringify(selector)})?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ?? false`),
		snap: async (name: string) => {
			if (process.env.SHOTS) await raw.shot(join(process.env.SHOTS, `${engine}-${name}.png`));
		},
	};
	return page;
}
