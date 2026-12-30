import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import {
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import test from "node:test";
import { markdownComponents as base } from "@earendil-works/elanor-markdown/react";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	SIGN_IN_STORAGE,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	Browser,
	callAnswer,
	DESKTOP,
	ids,
	owner,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { createElement } from "react";
import {
	type PollReadResult,
	splitFrontmatter,
	startFilePolling,
	transformBlock,
	utf8ByteLength,
	YmdErrorBoundary,
} from "../ymd.ts";

const SHARED = process.env.SHARED!;
const WK_BIN = process.env.WK_BIN!;
const PLUGIN_SRC = process.env.YMD_PLUGIN_SRC!;
const ROAM_APP = process.env.PI_ROAM_APP!;

const LIGHT_HEADINGS: Record<string, string> = {
	red: "rgb(183, 28, 28)",
	orange: "rgb(230, 81, 0)",
	yellow: "rgb(249, 168, 37)",
	green: "rgb(45, 164, 78)",
	blue: "rgb(13, 71, 161)",
	purple: "rgb(74, 20, 140)",
	black: "rgb(33, 33, 33)",
};

const DARK_HEADINGS: Record<string, string> = {
	red: "rgb(255, 205, 210)",
	orange: "rgb(255, 224, 178)",
	yellow: "rgb(255, 245, 157)",
	green: "rgb(200, 230, 201)",
	blue: "rgb(187, 222, 251)",
	purple: "rgb(225, 190, 231)",
	black: "rgb(224, 224, 224)",
};

const LIGHT_WORDS: Record<string, string> = {
	red: "rgb(255, 205, 210)",
	orange: "rgb(255, 224, 178)",
	yellow: "rgb(255, 245, 157)",
	green: "rgb(200, 230, 201)",
	blue: "rgb(187, 222, 251)",
	purple: "rgb(225, 190, 231)",
	black: "rgb(224, 224, 224)",
};

const DARK_WORDS: Record<string, string> = {
	red: "rgb(92, 58, 58)",
	orange: "rgb(92, 74, 55)",
	yellow: "rgb(92, 86, 55)",
	green: "rgb(58, 92, 58)",
	blue: "rgb(58, 74, 92)",
	purple: "rgb(74, 58, 92)",
	black: "rgb(58, 58, 58)",
};

const LIGHT_WORD_FG = "rgb(26, 26, 26)";
const DARK_WORD_FG = "rgb(224, 222, 244)";

const CSP_MONITOR_SCRIPT = `
	window.__cspViolations = [];
	document.addEventListener("securitypolicyviolation", (e) => {
		window.__cspViolations.push({ directive: e.violatedDirective, uri: e.blockedURI });
	});
`;

type Engine = {
	readonly name: "chromium" | "webkit";
	readonly browser?: Browser;
	open(url: string): Promise<void>;
	evaluate<T>(expr: string): Promise<T>;
	wait(expr: string, timeoutMs?: number): Promise<void>;
	colorScheme(scheme: "light" | "dark"): Promise<void>;
	close(): Promise<void>;
};

async function startChromium(origin: string, token: string): Promise<Engine> {
	const browser = await Browser.start();
	await browser.size(DESKTOP);
	await browser.call("Page.addScriptToEvaluateOnNewDocument", { source: CSP_MONITOR_SCRIPT });
	await browser.open(`${origin}/_pi-roam/signed-in`);
	await browser.evaluate(`localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)}, ${JSON.stringify(token)})`);
	return {
		name: "chromium",
		browser,
		open: (url) => browser.open(url),
		evaluate: <T>(expr: string) => browser.evaluate<T>(expr),
		wait: async (expr, timeoutMs = 15_000) => {
			const end = Date.now() + timeoutMs;
			while (Date.now() < end) {
				if (await browser.evaluate<boolean>(`Boolean(${expr})`)) return;
				await new Promise((r) => setTimeout(r, 40));
			}
			throw new Error(`chromium wait timed out (${timeoutMs}ms): ${expr}`);
		},
		colorScheme: (scheme) => browser.colorScheme(scheme),
		close: () => browser.close(),
	};
}

class WebKitClient {
	readonly #proc: ChildProcess;
	#nextId = 1;
	readonly #pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

	constructor() {
		// Pass TMPDIR (inside test.sh's $T) so test.sh's pkill/pgrep -f "$T" matches orphaned WebKit helpers.
		this.#proc = spawn(WK_BIN, [tmpdir()], { stdio: ["pipe", "pipe", "pipe"] });
		const rl = createInterface({ input: this.#proc.stdout! });
		rl.on("line", (line) => {
			if (!line) return;
			const msg = JSON.parse(line) as { id: number; value?: unknown; error?: string };
			const p = this.#pending.get(msg.id);
			if (!p) return;
			this.#pending.delete(msg.id);
			if (msg.error !== undefined) p.reject(new Error(msg.error));
			else p.resolve(msg.value);
		});
		this.#proc.on("exit", () => {
			for (const [, p] of this.#pending) p.reject(new Error("webkit exited"));
			this.#pending.clear();
		});
	}

	send<T>(op: string, extra: Record<string, unknown> = {}): Promise<T> {
		const id = this.#nextId++;
		return new Promise<T>((resolve, reject) => {
			this.#pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
			this.#proc.stdin!.write(`${JSON.stringify({ id, op, ...extra })}\n`);
		});
	}

	async close(): Promise<void> {
		if (this.#proc.exitCode !== null) return;
		this.#proc.stdin!.end();
		await new Promise<void>((resolve) => {
			const timer = setTimeout(() => {
				this.#proc.kill("SIGKILL");
				resolve();
			}, 3_000);
			this.#proc.once("exit", () => {
				clearTimeout(timer);
				resolve();
			});
		});
	}
}

async function startWebKit(origin: string, token: string): Promise<Engine> {
	const wk = new WebKitClient();
	await wk.send("dark", { on: false });
	await wk.send("open", { url: `${origin}/_pi-roam/signed-in` });
	await wk.send("eval", { code: `localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)}, ${JSON.stringify(token)})` });
	return {
		name: "webkit",
		open: (url) => wk.send("open", { url }),
		evaluate: <T>(expr: string) => wk.send<T>("eval", { code: expr }),
		wait: async (expr, timeoutMs = 15_000) => {
			const end = Date.now() + timeoutMs;
			while (Date.now() < end) {
				if (await wk.send<boolean>("eval", { code: `Boolean(${expr})` })) return;
				await new Promise((r) => setTimeout(r, 40));
			}
			throw new Error(`webkit wait timed out (${timeoutMs}ms): ${expr}`);
		},
		colorScheme: (scheme) => wk.send("dark", { on: scheme === "dark" }),
		close: () => wk.close(),
	};
}

type Harness = {
	readonly server: TestServer;
	readonly dir: string;
	readonly origin: string;
	readonly token: string;
	readonly sessionId: string;
	readonly device: string;
	readonly sessionUrl: string;
	fileUrl(filename: string): string;
	uploadUrl(filename: string): string;
	close(): Promise<void>;
};

async function startRoam(sharedRoot: string): Promise<Harness> {
	const dir = mkdtempSync(join(tmpdir(), "ymd-files-"));
	const server = await testServer({ plugins: [TEST_MODEL_PROVIDER], sharedRoot }, context);
	const { person, name } = await owner(server, context);
	const info = await server.host.root(async (ctx) => {
		const store = await thingsStore(server.host, ctx);
		const pi = store.pi;
		const one = await ctx.get(OneThing, { kind: ThisDevice.name });
		const device = await until(one.thing, (t) => t !== "", within("This device", ctx));
		const deadline = Date.now() + 15_000;
		for (;;) {
			const opens = (await store.workspace(pi, ctx))?.opensWith;
			if (opens?.kind === "app" && opens.app === "pi.coding.app") break;
			if (Date.now() > deadline) throw new Error("Timed out waiting for coding app");
			await new Promise((r) => setTimeout(r, 50));
		}
		const things = await ctx.get(Things, {});
		const { workspace: project } = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "YMD Test", input: { folder: ids.folder(dir) }, by: { kind: "person", person } },
			ctx,
		);
		const { workspace: session } = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: project, name: "YMD Session", input: {}, by: { kind: "person", person } },
			ctx,
		);
		const { token } = await (await ctx.get(SignIns, {})).issue(
			{ person, name, provider: "test", subject: person, label: "browser test", kind: "browser" },
			ctx,
		);
		return { pi, device, project, session, token };
	}, context);

	const origin = `http://127.0.0.1:${server.port}`;
	const sid = sessionOf(info.session);
	const sessionBase = `${origin}/w/${info.pi}/${info.project}/${sid}`;
	return {
		server,
		dir,
		origin,
		token: info.token,
		sessionId: sid,
		device: info.device,
		sessionUrl: `${sessionBase}?app=pi.coding.app`,
		fileUrl: (filename) =>
			`${sessionBase}/-/~side/pi.files.file/${info.device}${dir}/${filename}?app=pi.coding.app`,
		uploadUrl: (filename) => `${origin}/x/pi.files/upload/${sid}/${info.device}${dir}/${filename}`,
		close: async () => {
			await server.close(context);
			rmSync(dir, { recursive: true, force: true });
		},
	};
}

type SharedPool = {
	readonly harness: Harness;
	readonly chromium: Engine;
	readonly webkit: Engine;
};

let sharedPool: Promise<SharedPool> | undefined;

function getPool(): Promise<SharedPool> {
	sharedPool ??= (async () => {
		const harness = await startRoam(SHARED);
		const [chromium, webkit] = await Promise.all([
			startChromium(harness.origin, harness.token),
			startWebKit(harness.origin, harness.token),
		]);
		return { harness, chromium, webkit };
	})();
	return sharedPool;
}

test.after(async () => {
	if (!sharedPool) return;
	const pool = await sharedPool;
	await Promise.all([pool.chromium.close(), pool.webkit.close()]);
	await pool.harness.close();
});

async function onPoolParallel(run: (engine: Engine, harness: Harness) => Promise<void>): Promise<void> {
	const pool = await getPool();
	await Promise.all([run(pool.chromium, pool.harness), run(pool.webkit, pool.harness)]);
}

async function openYmd(engine: Engine, url: string, mode: "on" | "over-limit" = "on"): Promise<void> {
	await engine.open(url);
	await engine.wait(
		`(() => { const el = document.querySelector('[data-ymd=${JSON.stringify(mode)}]'); return Boolean(el && !el.closest('[hidden]')); })()`,
	);
}

function writeAtomic(filePath: string, content: string): void {
	const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
	writeFileSync(tmp, content);
	renameSync(tmp, filePath);
}

function runInstall(home: string, args: readonly string[], extraEnv: Record<string, string> = {}, umaskVal?: string) {
	const script = umaskVal
		? `umask ${umaskVal} && bash ${JSON.stringify(join(PLUGIN_SRC, "install.sh"))} ${args.map((a) => JSON.stringify(a)).join(" ")}`
		: `bash ${JSON.stringify(join(PLUGIN_SRC, "install.sh"))} ${args.map((a) => JSON.stringify(a)).join(" ")}`;
	return spawnSync("/bin/bash", ["-c", script], {
		env: {
			PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
			HOME: home,
			PI_ROAM_APP: ROAM_APP,
			...extraEnv,
		},
		encoding: "utf8",
	});
}

test("1 default order — opens YMD first on all 4 extensions and planted rbf-ymd fault loses", async () => {
	const pool = await getPool();
	const sample = "# 🔵⋯ Default order\n\n- **🟢`PASS`** works\n";
	for (const ext of ["md", "markdown", "mdown", "mkd"]) {
		writeFileSync(join(pool.harness.dir, `doc.${ext}`), sample);
	}
	await onPoolParallel(async (engine, harness) => {
		for (const ext of ["md", "markdown", "mdown", "mkd"]) {
			await openYmd(engine, harness.fileUrl(`doc.${ext}`));
			const state = await engine.evaluate<{ ymd: boolean; roam: boolean; trigger: string }>(`(() => {
				const ymdEl = document.querySelector('[data-ymd="on"]');
				const roamEl = document.querySelector('[data-files-markdown]');
				const trigger = document.querySelector('[data-files-viewers]')?.textContent?.trim() ?? "";
				return {
					ymd: Boolean(ymdEl && !ymdEl.closest('[hidden]')),
					roam: Boolean(roamEl && !roamEl.closest('[hidden]')),
					trigger,
				};
			})()`);
			assert.deepEqual(state, { ymd: true, roam: false, trigger: "YMD" }, `${engine.name} .${ext}`);
		}

		await engine.evaluate(`document.querySelector('[data-files-viewers]').click()`);
		await engine.wait(`document.querySelector('[data-files-viewer-menu]')`);
		const items = await engine.evaluate<string[]>(
			`[...document.querySelectorAll('[data-files-viewer-menu] [data-files-viewer]')].map((el) => el.textContent.trim())`,
		);
		assert.deepEqual(items, ["YMD", "Rendered", "Source"], `${engine.name} viewer order`);

		await engine.evaluate(`document.querySelector('[data-files-viewer="pi.files.markdown"]').click()`);
		await engine.wait(
			`(() => { const el = document.querySelector('[data-files-markdown]'); return Boolean(el && !el.closest('[hidden]')); })()`,
		);

		await engine.evaluate(`document.querySelector('[data-files-viewers]').click()`);
		await engine.wait(`document.querySelector('[data-files-viewer-menu]')`);
		await engine.evaluate(`document.querySelector('[data-files-viewer="pi.files.text"]').click()`);
		await engine.wait(
			`(() => { const el = document.querySelector('[data-files-text]'); return Boolean(el && !el.closest('[hidden]') && el.textContent.includes('🔵⋯')); })()`,
		);
	});

	// Planted sort-order fault control: folder name "rbf-ymd" sorts after built-in "files".
	const faultRoot = mkdtempSync(join(tmpdir(), "ymd-fault-order-"));
	try {
		mkdirSync(join(faultRoot, "rbf-ymd"), { mode: 0o700 });
		for (const f of ["plugin.json", "plugin.ts", "ymd.ts", "web.tsx", "web.module.css"]) {
			cpSync(join(SHARED, "ahead-rbf-ymd", f), join(faultRoot, "rbf-ymd", f));
		}
		const faultHarness = await startRoam(faultRoot);
		try {
			writeFileSync(join(faultHarness.dir, "fault.md"), "# 🔵⋯ Fault check\n");
			const [c, w] = await Promise.all([
				startChromium(faultHarness.origin, faultHarness.token),
				startWebKit(faultHarness.origin, faultHarness.token),
			]);
			try {
				await Promise.all(
					[c, w].map(async (engine) => {
						await engine.open(faultHarness.fileUrl("fault.md"));
						await engine.wait(`document.querySelector('[data-files-shown]')?.getAttribute('data-files-status') === 'shown'`);
						const state = await engine.evaluate<{ ymd: boolean; roam: boolean }>(`(() => {
							const ymdEl = document.querySelector('[data-ymd]');
							const roamEl = document.querySelector('[data-files-markdown]');
							return {
								ymd: Boolean(ymdEl && !ymdEl.closest('[hidden]')),
								roam: Boolean(roamEl && !roamEl.closest('[hidden]')),
							};
						})()`);
						assert.deepEqual(state, { ymd: false, roam: true }, `${engine.name} planted rbf-ymd fault must lose`);
					}),
				);
			} finally {
				await Promise.all([c.close(), w.close()]);
			}
		} finally {
			await faultHarness.close();
		}
	} finally {
		rmSync(faultRoot, { recursive: true, force: true });
	}
});

test("2 headings — marked headings, plain level defaults, and explicit overrides", async () => {
	const pool = await getPool();
	const md = [
		"# Plain H1",
		"## Plain H2",
		"### Plain H3",
		"#### Plain H4",
		"##### Plain H5",
		"###### Plain H6",
		"## 🔴⋯ Override",
		"## 🟠 `CODE` title",
		"# 🔵 Spaced H1",
	].join("\n\n");
	writeFileSync(join(pool.harness.dir, "headings.md"), `${md}\n`);

	await onPoolParallel(async (engine, harness) => {
		await engine.colorScheme("light");
		await openYmd(engine, harness.fileUrl("headings.md"));
		const read = () =>
			engine.evaluate<
				Array<{ tag: string; headAttr: string; text: string; color: string; wordCount: number }>
			>(`(() => {
				return [...document.querySelectorAll('[data-ymd="on"] [data-ymd-head]')].map((wrap) => {
					const h = wrap.querySelector('h1,h2,h3,h4,h5,h6');
					return {
						tag: h.tagName.toLowerCase(),
						headAttr: wrap.getAttribute('data-ymd-head'),
						text: h.textContent,
						color: getComputedStyle(h).color,
						wordCount: wrap.querySelectorAll('[data-ymd-word]').length,
					};
				});
			})()`);

		const light = await read();
		assert.deepEqual(
			light.map((r) => [r.tag, r.headAttr, r.text, r.wordCount]),
			[
				["h1", "blue", "Plain H1", 0],
				["h2", "orange", "Plain H2", 0],
				["h3", "purple", "Plain H3", 0],
				["h4", "yellow", "Plain H4", 0],
				["h5", "green", "Plain H5", 0],
				["h6", "black", "Plain H6", 0],
				["h2", "red", "⋯ Override", 0],
				["h2", "orange", "CODE title", 0],
				["h1", "blue", "Spaced H1", 0],
			],
			`${engine.name} heading structure`,
		);
		assert.equal(light[6]!.color, LIGHT_HEADINGS.red, `${engine.name} override light red`);
		for (let i = 0; i < 6; i++) {
			const row = light[i]!;
			assert.equal(row.color, LIGHT_HEADINGS[row.headAttr], `${engine.name} plain ${row.tag} light`);
		}

		await engine.colorScheme("dark");
		await engine.wait(
			`getComputedStyle(document.querySelectorAll('[data-ymd="on"] [data-ymd-head="red"] h2')[0]).color === ${JSON.stringify(DARK_HEADINGS.red)}`,
		);
		const dark = await read();
		assert.equal(dark[6]!.color, DARK_HEADINGS.red, `${engine.name} override dark red`);
		await engine.colorScheme("light");
	});
});

test("3 highlights and immunity — all 7 colours, variation selector, unsupported emojis, links, block isolation, kbd and code immunity", async () => {
	const pool = await getPool();
	const md = [
		"- **🟢`PASS`** green item",
		"- **🔴`FAIL`** red item",
		"- **🟡`PARTIAL`** yellow item",
		"- **🟠`WARN`** orange item",
		"- **🔵`NOTE`** blue item",
		"- **🟣`DRAFT`** purple item",
		"- **⚫️`LEGACY`** black with FE0F",
		"",
		"🟢 `ONE` and `TWO` and 🔴 `THREE`",
		"",
		"See `PRE_CODE` — 🟢 `POST_CODE`",
		"",
		"- 🟢 Parent without code",
		"  - **🔴`NESTED`** nested child",
		"  - `PLAIN_CHILD` untinted child",
		"",
		"- 🟢 Tight parent",
		"  > `BQ_IN_LIST`",
		"",
		"- 🟢 Loose para one",
		"",
		"  `LOOSE_PARA_TWO` second paragraph in same item",
		"",
		"- `LOOSE_TWO` second loose item",
		"",
		"[🔵 docs](https://example.com)",
		"",
		"🔵 [`README.md`](https://example.com) and `later`",
		"",
		"- 🟢 [`local.ts`](local.ts) and `AFTER_LOCAL`",
		"",
		"![🔵 pic](https://example.com/p.png) `AFTER_IMG`",
		"",
		"<kbd>🔴</kbd> `KBD_CODE`",
		"",
		"**⚪`PENDING`** and 🚀 `ROCKET`",
		"",
		"Inline `🔴 literal` stays verbatim.",
		"",
		"```md",
		"# 🔴 Fenced heading",
		"🟢 `FENCED_CODE`",
		"```",
	].join("\n");
	writeFileSync(join(pool.harness.dir, "highlights.md"), `${md}\n`);

	await onPoolParallel(async (engine, harness) => {
		await engine.colorScheme("light");
		await openYmd(engine, harness.fileUrl("highlights.md"));

		const res = await engine.evaluate<{
			words: Array<{ color: string; text: string; bg: string; fg: string }>;
			pageText: string;
			linkDocsText: string;
			picLinkText: string;
			kbdText: string;
			fencedText: string;
			fencedStyled: number;
		}>(`(() => {
			const page = document.querySelector('[data-ymd="on"]');
			const words = [...page.querySelectorAll('[data-ymd-word]')].map((el) => {
				const code = el.querySelector('code');
				const cs = getComputedStyle(code);
				return {
					color: el.getAttribute('data-ymd-word'),
					text: code.textContent,
					bg: cs.backgroundColor,
					fg: cs.color,
				};
			});
			const links = [...page.querySelectorAll('a')];
			const linkDocs = links.find((a) => a.getAttribute('href') === 'https://example.com');
			const picLink = links.find((a) => a.getAttribute('href') === 'https://example.com/p.png');
			const kbd = page.querySelector('kbd');
			const pre = page.querySelector('pre');
			return {
				words,
				pageText: page.textContent,
				linkDocsText: linkDocs?.textContent ?? "",
				picLinkText: picLink?.textContent ?? "",
				kbdText: kbd?.textContent ?? "",
				fencedText: pre?.textContent ?? "",
				fencedStyled: pre ? pre.querySelectorAll('[data-ymd-head], [data-ymd-word]').length : -1,
			};
		})()`);

		assert.deepEqual(
			res.words.map((w) => [w.color, w.text]),
			[
				["green", "PASS"],
				["red", "FAIL"],
				["yellow", "PARTIAL"],
				["orange", "WARN"],
				["blue", "NOTE"],
				["purple", "DRAFT"],
				["black", "LEGACY"],
				["green", "ONE"],
				["green", "POST_CODE"],
				["red", "NESTED"],
			],
			`${engine.name} exact highlighted words`,
		);
		for (const w of res.words.slice(0, 7)) {
			assert.equal(w.bg, LIGHT_WORDS[w.color], `${engine.name} light bg ${w.color}`);
			assert.equal(w.fg, LIGHT_WORD_FG, `${engine.name} light fg ${w.color}`);
		}
		assert.equal(res.linkDocsText, "docs", `${engine.name} [🔵 docs] conceals emoji`);
		assert.equal(res.picLinkText, "🔵 pic", `${engine.name} image alt untouched`);
		assert.equal(res.kbdText, "🔴", `${engine.name} kbd keeps marker literal`);
		assert.ok(res.pageText.includes("and 🔴 THREE"), `${engine.name} second marker visible`);
		assert.ok(res.pageText.includes("⚪PENDING"), `${engine.name} ⚪ stays visible`);
		assert.ok(res.pageText.includes("🚀 ROCKET"), `${engine.name} 🚀 stays visible`);
		assert.ok(res.pageText.includes("🔴 literal"), `${engine.name} inline code immune`);
		assert.ok(res.fencedText.includes("# 🔴 Fenced heading"), `${engine.name} fenced code immune`);
		assert.equal(res.fencedStyled, 0, `${engine.name} zero YMD elements in fenced code`);
	});
});

test("4 tables links checkboxes — table conceal-only, display-only checkboxes out of Tab order, blockquotes, heading links", async () => {
	const baseMd = [
		"## 🔵 See [Docs](https://example.com)",
		"",
		"| 🔵 `COL` Header | 🟠 Status |",
		"| --- | --- |",
		"| 🟢 **Closed** — `cm-73` | 🔴 `OPEN` |",
		"",
		"- [ ] **⚪`PENDING`** waiting",
		"- [x] **🟢`DONE`** finished",
		"",
		"> **🟡`WARN`** inside blockquote",
		"",
		"Local [README](README.md) stays plain text.",
	].join("\n");

	await onPoolParallel(async (engine, harness) => {
		const file = join(harness.dir, `tables-${engine.name}.md`);
		writeFileSync(file, `${baseMd}\n`);
		const beforeBytes = readFileSync(file);

		await engine.colorScheme("light");
		await openYmd(engine, harness.fileUrl(`tables-${engine.name}.md`));

		const check = await engine.evaluate<{
			tableText: string;
			tableWords: number;
			checkboxCount: number;
			checkboxStates: Array<{
				checked: string | null;
				disabled: string | null;
				tabIndex: number;
				pointerEvents: string;
				opacity: number;
			}>;
			blockquoteWord: string | null;
			headingLink: { href: string | null; underline: boolean; linkColor: string; headColor: string };
			localLinkCount: number;
		}>(`(() => {
			const page = document.querySelector('[data-ymd="on"]');
			const table = page.querySelector('table');
			const cbs = [...page.querySelectorAll('[role="checkbox"]')];
			const bqWord = page.querySelector('blockquote [data-ymd-word]');
			const h2 = page.querySelector('[data-ymd-head="blue"] h2');
			const hLink = h2?.querySelector('a');
			const localLinks = [...page.querySelectorAll('a')].filter((a) => a.getAttribute('href')?.includes('README.md'));
			return {
				tableText: table.textContent,
				tableWords: table.querySelectorAll('[data-ymd-word]').length,
				checkboxCount: cbs.length,
				checkboxStates: cbs.map((cb) => ({
					checked: cb.getAttribute('aria-checked'),
					disabled: cb.getAttribute('aria-disabled'),
					tabIndex: cb.tabIndex,
					pointerEvents: getComputedStyle(cb).pointerEvents,
					opacity: parseFloat(getComputedStyle(cb).opacity),
				})),
				blockquoteWord: bqWord ? bqWord.getAttribute('data-ymd-word') + ':' + bqWord.textContent : null,
				headingLink: {
					href: hLink?.getAttribute('href') ?? null,
					underline: (hLink ? getComputedStyle(hLink).textDecorationLine : '').includes('underline'),
					linkColor: hLink ? getComputedStyle(hLink).color : '',
					headColor: h2 ? getComputedStyle(h2).color : '',
				},
				localLinkCount: localLinks.length,
			};
		})()`);

		assert.equal(check.tableWords, 0, `${engine.name} table has zero highlighted words`);
		assert.equal(check.tableText.includes("🔵"), false, `${engine.name} th conceals 🔵`);
		assert.equal(check.tableText.includes("🟠"), false, `${engine.name} th conceals 🟠`);
		assert.equal(check.tableText.includes("🟢"), false, `${engine.name} td conceals 🟢`);
		assert.equal(check.tableText.includes("🔴"), false, `${engine.name} td conceals 🔴`);

		assert.equal(check.checkboxCount, 2, `${engine.name} two checkboxes`);
		assert.equal(check.checkboxStates[0]!.checked, "false", `${engine.name} PENDING unchecked`);
		assert.equal(check.checkboxStates[1]!.checked, "true", `${engine.name} DONE checked`);
		for (const cb of check.checkboxStates) {
			assert.equal(cb.pointerEvents, "none", `${engine.name} checkbox pointer-events: none`);
			assert.equal(cb.tabIndex, -1, `${engine.name} checkbox out of Tab order`);
			assert.equal(cb.disabled, "true", `${engine.name} checkbox aria-disabled`);
			assert.ok(cb.opacity < 1, `${engine.name} checkbox muted opacity (${cb.opacity} < 1)`);
		}

		if (engine.browser !== undefined) {
			await engine.evaluate(`document.querySelector('[data-ymd-head="blue"] h2 a').focus()`);
			const roles: Array<string | null> = [];
			for (let i = 0; i < 6; i++) {
				await engine.browser.call("Input.dispatchKeyEvent", {
					type: "keyDown",
					key: "Tab",
					code: "Tab",
					windowsVirtualKeyCode: 9,
				});
				await engine.browser.call("Input.dispatchKeyEvent", {
					type: "keyUp",
					key: "Tab",
					code: "Tab",
					windowsVirtualKeyCode: 9,
				});
				roles.push(await engine.evaluate<string | null>(`document.activeElement?.getAttribute('role') ?? null`));
			}
			assert.equal(roles.includes("checkbox"), false, `Tab must never land on display-only checkbox (${JSON.stringify(roles)})`);
		}

		assert.equal(check.blockquoteWord, "yellow:WARN", `${engine.name} blockquote highlight`);
		assert.equal(check.headingLink.href, "https://example.com", `${engine.name} heading link href`);
		assert.equal(check.headingLink.underline, true, `${engine.name} heading link underline`);
		assert.notEqual(check.headingLink.linkColor, check.headingLink.headColor, `${engine.name} heading link distinct color`);
		assert.equal(check.localLinkCount, 0, `${engine.name} local link plain text`);

		const afterClick = await engine.evaluate<Array<string | null>>(`(() => {
			const cbs = [...document.querySelectorAll('[data-ymd="on"] [role="checkbox"]')];
			for (const cb of cbs) {
				cb.click();
				cb.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
			}
			return cbs.map((cb) => cb.getAttribute('aria-checked'));
		})()`);
		assert.deepEqual(afterClick, ["false", "true"], `${engine.name} checkboxes ignore click/Space`);
		assert.deepEqual(readFileSync(file), beforeBytes, `${engine.name} disk bytes untouched`);

		const updatedMd = baseMd.replace(
			"- [ ] **⚪`PENDING`** waiting",
			"- [ ] **⚪`URGENT`** new top task\n- [ ] **⚪`PENDING`** waiting",
		);
		writeFileSync(file, `${updatedMd}\n`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('URGENT')`, 4_000);
		const afterInsert = await engine.evaluate<Array<string | null>>(
			`[...document.querySelectorAll('[data-ymd="on"] [role="checkbox"]')].map((cb) => cb.getAttribute('aria-checked'))`,
		);
		assert.deepEqual(afterInsert, ["false", "false", "true"], `${engine.name} newly inserted task stays unchecked`);
	});
});

test("5 frontmatter — valid, BOM, YAML # comments, empty, and non-frontmatter prose/rule negative checks", async () => {
	assert.deepEqual(splitFrontmatter('---\r\ntitle: "Win"\r\n...\r\n# H1\r\n'), {
		frontmatter: 'title: "Win"',
		body: "# H1\r\n",
	});
	assert.deepEqual(splitFrontmatter("---\n# comment above key\ntitle: valid\ntags:\n- a\n- b\n---\nBody"), {
		frontmatter: "# comment above key\ntitle: valid\ntags:\n- a\n- b",
		body: "Body",
	});
	for (const nonFm of [
		"---\ntitle: a\n## H2 inside\n---\nBody",
		"---\ntitle: a\n```\ncode\n```\n---\nBody",
		"---\ntitle: a\n===\n---\nBody",
		"---\nhttps://example.com\n---\nBody",
		"---\n# only comment\n---\nBody",
		"---\n- item before key\ntitle: a\n---\nBody",
	]) {
		assert.deepEqual(splitFrontmatter(nonFm), { frontmatter: undefined, body: nonFm }, `must not fold: ${nonFm}`);
	}

	const pool = await getPool();
	const valid = '---\ntitle: "🔴 Plan"\nowner: "@owner"\n---\n\n# 🔵⋯ Body Title\n';
	const bom = '\uFEFF---\ntitle: "🔴 BOM"\n---\n\n# 🔵⋯ BOM Title\n';
	const commentHeader =
		"---\n# generated from agent-roles/verifier.md — edit there\nname: verifier-opus-xhigh\neffort: xhigh\n---\n\n# 🔵⋯ Role Body\n";
	const empty = "---\n---\n# Plain H1\n";
	const negativeRule = "---\n\n# 🔵⋯ Executive Plan\n\nCritical body.\n\n---\n\n## 🟠⋯ Next\n";
	const negativeHide =
		"---\nNote: Do not deploy Friday.\n\nCritical steps before release:\n- Back up production DB\n- Notify ops\n\n---\n\n## 🟠⋯ Visible section\n";

	writeFileSync(join(pool.harness.dir, "fm-valid.md"), valid);
	writeFileSync(join(pool.harness.dir, "fm-bom.md"), bom);
	writeFileSync(join(pool.harness.dir, "fm-comment.md"), commentHeader);
	writeFileSync(join(pool.harness.dir, "fm-empty.md"), empty);
	writeFileSync(join(pool.harness.dir, "fm-negative.md"), negativeRule);
	writeFileSync(join(pool.harness.dir, "fm-hide.md"), negativeHide);
	const validBytes = readFileSync(join(pool.harness.dir, "fm-valid.md"));

	await onPoolParallel(async (engine, harness) => {
		// (a) valid frontmatter
		await openYmd(engine, harness.fileUrl("fm-valid.md"));
		const v = await engine.evaluate<{ open: boolean; pre: string; h2Count: number; expanded: boolean }>(`(() => {
			const page = document.querySelector('[data-ymd="on"]');
			const fm = page.querySelector('[data-ymd-frontmatter]');
			const open = fm.open;
			const pre = fm.querySelector('pre').textContent;
			const h2Count = page.querySelectorAll('h2').length;
			fm.querySelector('summary').click();
			return { open, pre, h2Count, expanded: fm.open };
		})()`);
		assert.equal(v.open, false, `${engine.name} valid fm starts collapsed`);
		assert.ok(v.pre.includes('title: "🔴 Plan"'), `${engine.name} valid fm verbatim`);
		assert.equal(v.h2Count, 0, `${engine.name} valid fm creates no Setext h2`);
		assert.equal(v.expanded, true, `${engine.name} valid fm expands on click`);

		// (b) BOM frontmatter
		await openYmd(engine, harness.fileUrl("fm-bom.md"));
		const b = await engine.evaluate<{ open: boolean; pre: string; h2Count: number }>(`(() => {
			const page = document.querySelector('[data-ymd="on"]');
			const fm = page.querySelector('[data-ymd-frontmatter]');
			return { open: fm.open, pre: fm.querySelector('pre').textContent, h2Count: page.querySelectorAll('h2').length };
		})()`);
		assert.equal(b.open, false, `${engine.name} BOM fm starts collapsed`);
		assert.ok(b.pre.includes('title: "🔴 BOM"'), `${engine.name} BOM fm verbatim`);
		assert.equal(b.h2Count, 0, `${engine.name} BOM fm no Setext h2`);

		// (c) YAML # comment header frontmatter
		await openYmd(engine, harness.fileUrl("fm-comment.md"));
		const c = await engine.evaluate<{ open: boolean; pre: string; h2Count: number; h1: string }>(`(() => {
			const page = document.querySelector('[data-ymd="on"]');
			const fm = page.querySelector('[data-ymd-frontmatter]');
			return {
				open: fm.open,
				pre: fm.querySelector('pre').textContent,
				h2Count: page.querySelectorAll('h2').length,
				h1: page.querySelector('h1')?.textContent ?? "",
			};
		})()`);
		assert.equal(c.open, false, `${engine.name} comment-header fm collapses`);
		assert.ok(c.pre.includes("name: verifier-opus-xhigh"), `${engine.name} comment-header fm content`);
		assert.equal(c.h2Count, 0, `${engine.name} comment-header fm no Setext h2`);
		assert.equal(c.h1, "⋯ Role Body", `${engine.name} comment-header body H1`);

		// (d) empty frontmatter
		await openYmd(engine, harness.fileUrl("fm-empty.md"));
		const e = await engine.evaluate<{ fmCount: number; h1: string }>(`(() => {
			const page = document.querySelector('[data-ymd="on"]');
			return {
				fmCount: page.querySelectorAll('[data-ymd-frontmatter]').length,
				h1: page.querySelector('h1')?.textContent ?? "",
			};
		})()`);
		assert.equal(e.fmCount, 0, `${engine.name} empty fm stripped cleanly`);
		assert.equal(e.h1, "Plain H1", `${engine.name} empty fm keeps H1`);

		// (e) negative checks: thematic-break start and Note:/prose/list block (fm-hide.md) stay completely visible
		for (const [fname, snippet] of [
			["fm-negative.md", "Critical body."],
			["fm-hide.md", "Back up production DB"],
		] as const) {
			await openYmd(engine, harness.fileUrl(fname));
			const neg = await engine.evaluate<{ fmCount: number; text: string }>(`(() => {
				const page = document.querySelector('[data-ymd="on"]');
				return {
					fmCount: page.querySelectorAll('[data-ymd-frontmatter]').length,
					text: page.textContent,
				};
			})()`);
			assert.equal(neg.fmCount, 0, `${engine.name} ${fname} must not collapse body`);
			assert.ok(neg.text.includes(snippet), `${engine.name} ${fname} keeps "${snippet}" visible`);
		}
	});
	assert.deepEqual(readFileSync(join(pool.harness.dir, "fm-valid.md")), validBytes);
});

test("6 light and dark — all 14 cmux RGB values in light & dark plus data-color-scheme override", async () => {
	const pool = await getPool();
	const md = [
		"# 🔵⋯ Blue",
		"## 🟠⋯ Orange",
		"### 🟣⋯ Purple",
		"#### 🟡⋯ Yellow",
		"##### 🟢⋯ Green",
		"###### ⚫⋯ Black",
		"## 🔴⋯ Red",
		"",
		"- **🔴`RED`**",
		"- **🟠`ORANGE`**",
		"- **🟡`YELLOW`**",
		"- **🟢`GREEN`**",
		"- **🔵`BLUE`**",
		"- **🟣`PURPLE`**",
		"- **⚫`BLACK`**",
	].join("\n\n");
	writeFileSync(join(pool.harness.dir, "palette.md"), `${md}\n`);

	await onPoolParallel(async (engine, harness) => {
		const readPalette = () =>
			engine.evaluate<{ heads: Record<string, string>; words: Record<string, { bg: string; fg: string }> }>(`(() => {
				const heads = {};
				for (const el of document.querySelectorAll('[data-ymd="on"] [data-ymd-head]')) {
					const h = el.querySelector('h1,h2,h3,h4,h5,h6');
					heads[el.getAttribute('data-ymd-head')] = getComputedStyle(h).color;
				}
				const words = {};
				for (const el of document.querySelectorAll('[data-ymd="on"] [data-ymd-word]')) {
					const code = el.querySelector('code');
					const cs = getComputedStyle(code);
					words[el.getAttribute('data-ymd-word')] = { bg: cs.backgroundColor, fg: cs.color };
				}
				return { heads, words };
			})()`);

		await engine.colorScheme("light");
		await openYmd(engine, harness.fileUrl("palette.md"));
		await engine.evaluate(`delete document.documentElement.dataset.colorScheme`);
		await engine.wait(
			`getComputedStyle(document.querySelector('[data-ymd="on"] [data-ymd-head="blue"] h1')).color === ${JSON.stringify(LIGHT_HEADINGS.blue)}`,
		);
		const light = await readPalette();
		for (const c of Object.keys(LIGHT_HEADINGS)) {
			assert.equal(light.heads[c], LIGHT_HEADINGS[c], `${engine.name} light head ${c}`);
			assert.equal(light.words[c]?.bg, LIGHT_WORDS[c], `${engine.name} light word bg ${c}`);
			assert.equal(light.words[c]?.fg, LIGHT_WORD_FG, `${engine.name} light word fg ${c}`);
		}

		await engine.colorScheme("dark");
		await engine.wait(
			`getComputedStyle(document.querySelector('[data-ymd="on"] [data-ymd-head="blue"] h1')).color === ${JSON.stringify(DARK_HEADINGS.blue)}`,
		);
		const dark = await readPalette();
		for (const c of Object.keys(DARK_HEADINGS)) {
			assert.equal(dark.heads[c], DARK_HEADINGS[c], `${engine.name} dark head ${c}`);
			assert.equal(dark.words[c]?.bg, DARK_WORDS[c], `${engine.name} dark word bg ${c}`);
			assert.equal(dark.words[c]?.fg, DARK_WORD_FG, `${engine.name} dark word fg ${c}`);
		}

		await engine.evaluate(`document.documentElement.dataset.colorScheme = "light"`);
		await engine.wait(
			`getComputedStyle(document.querySelector('[data-ymd="on"] [data-ymd-head="blue"] h1')).color === ${JSON.stringify(LIGHT_HEADINGS.blue)}`,
		);
		const forcedLight = await engine.evaluate<string>(
			`getComputedStyle(document.querySelector('[data-ymd="on"] [data-ymd-head="blue"] h1')).color`,
		);
		assert.equal(forcedLight, LIGHT_HEADINGS.blue, `${engine.name} data-color-scheme override`);

		await engine.evaluate(`delete document.documentElement.dataset.colorScheme`);
		await engine.colorScheme("light");
	});
});

test("7 live reload and scroll — zero idle renders, WebKit scroll, uploads, short-write hold, wakes, 0-byte debounce, hidden pause, SPA switch", async () => {
	// Race check: clearEmptyTimer must clear pendingConfirmEmpty when non-empty text arrives.
	{
		const texts: string[] = [];
		let calls = 0;
		let holdResolve: ((r: PollReadResult) => void) | undefined;
		const queue: Array<() => Promise<PollReadResult>> = [
			async () => ({ kind: "done", value: "v1" }),
			async () => ({ kind: "done", value: "" }),
			() =>
				new Promise<PollReadResult>((resolve) => {
					holdResolve = resolve;
				}),
			async () => ({ kind: "done", value: "" }),
		];
		const handle = startFilePolling({
			read: async () => {
				const fn = queue[calls++];
				return fn ? fn() : { kind: "done", value: "" };
			},
			isVisible: () => true,
			onBeforeTextChange: () => {},
			onText: (t) => texts.push(t),
			onShown: () => {},
			onInitialFail: () => {},
			onStale: () => {},
			pollMs: 60_000,
			emptyDebounceMs: 40,
		});
		try {
			await new Promise((r) => setTimeout(r, 15));
			assert.deepEqual(texts, ["v1"]);
			handle.wake();
			await new Promise((r) => setTimeout(r, 15));
			handle.wake();
			await new Promise((r) => setTimeout(r, 60));
			holdResolve!({ kind: "done", value: "v2" });
			await new Promise((r) => setTimeout(r, 25));
			assert.equal(calls, 3, "non-empty read must clear pendingConfirmEmpty without extra read");
			assert.deepEqual(texts, ["v1", "v2"]);
			handle.wake();
			await new Promise((r) => setTimeout(r, 15));
			assert.deepEqual(texts, ["v1", "v2"], "subsequent empty read must still debounce");
		} finally {
			handle.stop();
		}
	}

	// Race check: stopping a poller while initial read hangs aborts signal and drops late result.
	{
		let capturedSignal: AbortSignal | undefined;
		let resolveHanging: ((r: PollReadResult) => void) | undefined;
		let shownCalled = false;
		const texts: string[] = [];
		const handle = startFilePolling({
			read: (signal) => {
				capturedSignal = signal;
				return new Promise<PollReadResult>((resolve) => {
					resolveHanging = resolve;
				});
			},
			isVisible: () => true,
			onBeforeTextChange: () => {},
			onText: (t) => texts.push(t),
			onShown: () => {
				shownCalled = true;
			},
			onInitialFail: () => {},
			onStale: () => {},
			pollMs: 60_000,
		});
		await new Promise((r) => setTimeout(r, 10));
		assert.equal(capturedSignal?.aborted, false);
		handle.stop();
		assert.equal(capturedSignal?.aborted, true, "stopping while read hangs aborts signal");
		resolveHanging!({ kind: "done", value: "STALE_A" });
		await new Promise((r) => setTimeout(r, 15));
		assert.equal(shownCalled, false, "late response after abort must not call onShown");
		assert.deepEqual(texts, [], "late response after abort must not commit stale text");
	}

	const makeLongDoc = (tag: string, sections = 40) => {
		const lines = ["---", 'title: "Live Scroll Test"', "---", "", `# 🔵⋯ Top ${tag}`, ""];
		for (let i = 1; i <= sections; i++) {
			lines.push(
				`## 🟠⋯ Section ${i}`,
				"",
				`- **🟢\`ITEM_${i}\`** Paragraph ${i} (${tag}) with enough words to create tall vertical scroll content.`,
				"",
			);
		}
		return lines.join("\n");
	};

	const readScrollAndState = (engine: Engine) =>
		engine.evaluate<{ scrollTop: number; open: boolean; hasRawEmoji: boolean; text: string }>(`(() => {
			const page = document.querySelector('[data-ymd="on"]');
			let cur = page.parentElement;
			while (cur) {
				const oy = getComputedStyle(cur).overflowY;
				if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight) break;
				cur = cur.parentElement;
			}
			if (!cur) {
				cur = page.parentElement;
				while (cur) {
					const oy = getComputedStyle(cur).overflowY;
					if (oy === 'auto' || oy === 'scroll') break;
					cur = cur.parentElement;
				}
			}
			return {
				scrollTop: cur.scrollTop,
				open: Boolean(page.querySelector('[data-ymd-frontmatter]')?.open),
				hasRawEmoji: page.querySelector('h1')?.textContent?.includes('🔵') ?? false,
				text: page.textContent,
			};
		})()`);

	await onPoolParallel(async (engine, harness) => {
		const name = `live-${engine.name}.md`;
		const otherName = `spa-other-${engine.name}.md`;
		const filePath = join(harness.dir, name);
		writeFileSync(filePath, makeLongDoc("v1"));
		writeFileSync(join(harness.dir, otherName), "# 🟣⋯ SPA Other File\n\nSecond file in Files pane.\n");

		await openYmd(engine, harness.fileUrl(name));
		await engine.wait(`document.querySelector('[data-ymd="on"] [data-ymd-frontmatter]')`);

		const setup = await engine.evaluate<{ scrollTop: number; open: boolean; hasRenderAttr: boolean; selText: string }>(`(() => {
			const page = document.querySelector('[data-ymd="on"]');
			const details = page.querySelector('[data-ymd-frontmatter]');
			details.querySelector('summary').click();
			let cur = page.parentElement;
			while (cur) {
				const oy = getComputedStyle(cur).overflowY;
				if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight) break;
				cur = cur.parentElement;
			}
			cur.scrollTop = 320;
			const h1 = page.querySelector('h1');
			const range = document.createRange();
			range.selectNodeContents(h1);
			const sel = window.getSelection();
			sel.removeAllRanges();
			sel.addRange(range);
			return {
				scrollTop: cur.scrollTop,
				open: details.open,
				hasRenderAttr: page.hasAttribute('data-ymd-renders'),
				selText: sel.toString(),
			};
		})()`);
		assert.equal(setup.scrollTop, 320, `${engine.name} initial scroll`);
		assert.equal(setup.open, true, `${engine.name} frontmatter expanded`);
		assert.equal(setup.hasRenderAttr, false, `${engine.name} shipped Viewer omits test-only data-ymd-renders`);
		assert.ok(setup.selText.includes("Top v1"), `${engine.name} initial selection`);

		// Idle polling keeps selection and expanded frontmatter intact.
		await new Promise((r) => setTimeout(r, 1_500));
		const afterIdle = await engine.evaluate<{ selText: string; open: boolean }>(`(() => {
			const page = document.querySelector('[data-ymd="on"]');
			return {
				selText: window.getSelection()?.toString() ?? "",
				open: Boolean(page.querySelector('[data-ymd-frontmatter]')?.open),
			};
		})()`);
		assert.equal(afterIdle.selText, setup.selText, `${engine.name} idle poll keeps selection`);
		assert.equal(afterIdle.open, true, `${engine.name} idle poll keeps frontmatter open`);

		// Atomic rename rewrite updates DOM cleanly and aligns us right after a 1s poll tick.
		writeAtomic(filePath, makeLongDoc("v2"));
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Top v2')`, 4_000);
		const afterV2 = await readScrollAndState(engine);
		assert.equal(afterV2.scrollTop, 320, `${engine.name} scrollTop preserved on live reload`);
		assert.equal(afterV2.open, true, `${engine.name} frontmatter stays open on live reload`);
		assert.equal(afterV2.hasRawEmoji, false, `${engine.name} YMD re-applied cleanly`);

		// Focus and visibilitychange wakes must land well under the 1,000ms poll interval (<450ms).
		writeAtomic(filePath, makeLongDoc("v2-focus"));
		const tFocus = Date.now();
		await engine.evaluate(`window.dispatchEvent(new Event('focus'))`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Top v2-focus')`, 450);
		assert.ok(Date.now() - tFocus < 450, `${engine.name} focus wake landed immediately`);

		writeAtomic(filePath, makeLongDoc("v2-vis"));
		const tVis = Date.now();
		await engine.evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Top v2-vis')`, 450);
		assert.ok(Date.now() - tVis < 450, `${engine.name} visibilitychange wake landed immediately`);

		// 300ms 0-byte debounce: force an immediate read while empty and verify content stays visible during the debounce window.
		writeFileSync(filePath, "");
		await engine.evaluate(`window.dispatchEvent(new Event('focus'))`);
		await new Promise((r) => setTimeout(r, 150));
		const midEmpty = await readScrollAndState(engine);
		assert.ok(midEmpty.text.includes("Top v2-vis"), `${engine.name} 0-byte debounce holds last content during 300ms window`);
		assert.equal(midEmpty.scrollTop, 320, `${engine.name} 0-byte debounce holds scrollTop`);
		assert.equal(midEmpty.open, true, `${engine.name} 0-byte debounce holds frontmatter open`);

		writeAtomic(filePath, makeLongDoc("v3"));
		await engine.evaluate(`window.dispatchEvent(new Event('focus'))`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Top v3')`, 1_500);
		const afterV3 = await readScrollAndState(engine);
		assert.equal(afterV3.scrollTop, 320, `${engine.name} scrollTop preserved after 0-byte recovery`);
		assert.equal(afterV3.open, true, `${engine.name} frontmatter open after 0-byte recovery`);

		// PUT upload (FileShown entry refresh) must keep scrollTop and Frontmatter open.
		const uploadResp = await fetch(harness.uploadUrl(name), {
			method: "PUT",
			headers: { Authorization: `Bearer ${harness.token}` },
			body: makeLongDoc("v4-uploaded"),
		});
		assert.equal(uploadResp.status, 200, `${engine.name} PUT upload status`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Top v4-uploaded')`, 3_000);
		const afterUpload = await readScrollAndState(engine);
		assert.equal(afterUpload.scrollTop, 320, `${engine.name} scrollTop preserved across FileShown upload refresh`);
		assert.equal(afterUpload.open, true, `${engine.name} frontmatter stays open across FileShown upload refresh`);

		// Half-written non-empty prefix (including two consecutive short writes) holds scrollTop and restores on full write.
		writeFileSync(filePath, "# 🔵⋯ Half-written prefix 1\n");
		await engine.evaluate(`window.dispatchEvent(new Event('focus'))`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Half-written prefix 1')`, 1_500);
		await new Promise((r) => setTimeout(r, 80));
		writeFileSync(filePath, "# 🔵⋯ Half-written prefix 2\n");
		await engine.evaluate(`window.dispatchEvent(new Event('focus'))`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Half-written prefix 2')`, 1_500);
		await new Promise((r) => setTimeout(r, 80));
		writeAtomic(filePath, makeLongDoc("v5-restored"));
		await engine.evaluate(`window.dispatchEvent(new Event('focus'))`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Top v5-restored')`, 1_500);
		const afterShortWrite = await readScrollAndState(engine);
		assert.equal(afterShortWrite.scrollTop, 320, `${engine.name} scrollTop restored after short non-empty write`);

		// Manual user scroll during a genuine partial shrink (maxScroll < 320) cancels the 2s hold.
		writeAtomic(filePath, makeLongDoc("v5-mid", 6));
		await engine.evaluate(`window.dispatchEvent(new Event('focus'))`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Top v5-mid')`, 1_500);
		const midMax = await engine.evaluate<number>(`(() => {
			const page = document.querySelector('[data-ymd="on"]');
			let cur = page.parentElement;
			while (cur) {
				const oy = getComputedStyle(cur).overflowY;
				if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight) break;
				cur = cur.parentElement;
			}
			const max = Math.max(0, cur.scrollHeight - cur.clientHeight);
			cur.scrollTop = 25;
			return max;
		})()`);
		assert.ok(midMax > 25 && midMax < 320, `${engine.name} partial shrink clamps below 320 (got maxScroll=${midMax})`);
		await new Promise((r) => setTimeout(r, 120));
		writeAtomic(filePath, makeLongDoc("v6-manual"));
		await engine.evaluate(`window.dispatchEvent(new Event('focus'))`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Top v6-manual')`, 1_500);
		const afterManual = await readScrollAndState(engine);
		assert.equal(afterManual.scrollTop, 25, `${engine.name} manual scroll cancels held target`);

		// Two consecutive short writes at identical maxScroll must not absorb a 1px manual scroll.
		await engine.evaluate(`(() => {
			const page = document.querySelector('[data-ymd="on"]');
			let cur = page.parentElement;
			while (cur) {
				const oy = getComputedStyle(cur).overflowY;
				if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight) break;
				cur = cur.parentElement;
			}
			cur.scrollTop = 320;
		})()`);
		await new Promise((r) => setTimeout(r, 80));
		writeAtomic(filePath, makeLongDoc("v6-dbl-1", 6));
		await engine.evaluate(`window.dispatchEvent(new Event('focus'))`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Top v6-dbl-1')`, 1_500);
		await new Promise((r) => setTimeout(r, 80));
		writeAtomic(filePath, makeLongDoc("v6-dbl-2", 6));
		await engine.evaluate(`window.dispatchEvent(new Event('focus'))`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Top v6-dbl-2')`, 1_500);
		await new Promise((r) => setTimeout(r, 80));
		const after1pxTarget = await engine.evaluate<number>(`(() => {
			const page = document.querySelector('[data-ymd="on"]');
			let cur = page.parentElement;
			while (cur) {
				const oy = getComputedStyle(cur).overflowY;
				if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight) break;
				cur = cur.parentElement;
			}
			const next = cur.scrollTop - 1;
			cur.scrollTop = next;
			return next;
		})()`);
		assert.ok(after1pxTarget > 0 && after1pxTarget < 319, `${engine.name} 1px step starts from clamped maxScroll`);
		await new Promise((r) => setTimeout(r, 120));
		writeAtomic(filePath, makeLongDoc("v6-dbl-full"));
		await engine.evaluate(`window.dispatchEvent(new Event('focus'))`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Top v6-dbl-full')`, 1_500);
		const after1px = await readScrollAndState(engine);
		assert.equal(after1px.scrollTop, after1pxTarget, `${engine.name} 1px manual scroll after duplicate short writes cancels hold`);

		// Waiting past the 2s hold window lets the held target expire so a late full write does not jump back.
		await engine.evaluate(`(() => {
			const page = document.querySelector('[data-ymd="on"]');
			let cur = page.parentElement;
			while (cur) {
				const oy = getComputedStyle(cur).overflowY;
				if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight) break;
				cur = cur.parentElement;
			}
			cur.scrollTop = 320;
		})()`);
		await new Promise((r) => setTimeout(r, 80));
		writeFileSync(filePath, "# 🔵⋯ Expired short prefix\n");
		await engine.evaluate(`window.dispatchEvent(new Event('focus'))`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Expired short prefix')`, 1_500);
		await new Promise((r) => setTimeout(r, 2_200));
		writeAtomic(filePath, makeLongDoc("v6-expired"));
		await engine.evaluate(`window.dispatchEvent(new Event('focus'))`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Top v6-expired')`, 1_500);
		const afterExpired = await readScrollAndState(engine);
		assert.equal(afterExpired.scrollTop, 0, `${engine.name} expired 2s scroll hold does not snap back`);

		// Genuine permanent empty file (>300ms) commits cleanly after debounce expires.
		writeFileSync(filePath, "");
		await engine.evaluate(`window.dispatchEvent(new Event('focus'))`);
		await engine.wait(`(document.querySelector('[data-ymd="on"]')?.textContent?.trim() ?? "x") === ""`, 1_500);
		writeAtomic(filePath, makeLongDoc("v7-after-empty"));
		await engine.evaluate(`window.dispatchEvent(new Event('focus'))`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Top v7-after-empty')`, 1_500);

		// Switching to Source pauses hidden YMD polling and leaves Source's scrollTop untouched.
		await engine.evaluate(`document.querySelector('[data-files-viewers]').click()`);
		await engine.wait(`document.querySelector('[data-files-viewer-menu]')`);
		await engine.evaluate(`document.querySelector('[data-files-viewer="pi.files.text"]').click()`);
		await engine.wait(
			`(() => { const el = document.querySelector('[data-files-text]'); return Boolean(el && !el.closest('[hidden]')); })()`,
		);
		await engine.evaluate(`(() => {
			const src = document.querySelector('[data-files-text]');
			let cur = src.parentElement;
			while (cur) {
				const oy = getComputedStyle(cur).overflowY;
				if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight) break;
				cur = cur.parentElement;
			}
			cur.scrollTop = 210;
		})()`);
		writeAtomic(filePath, makeLongDoc("v8-hidden"));
		await new Promise((r) => setTimeout(r, 1_500));
		const whileHidden = await engine.evaluate<{ ymdHasV8: boolean; sourceScroll: number }>(`(() => {
			const ymd = document.querySelector('[data-ymd="on"]');
			const src = document.querySelector('[data-files-text]');
			let cur = src.parentElement;
			while (cur) {
				const oy = getComputedStyle(cur).overflowY;
				if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight) break;
				cur = cur.parentElement;
			}
			return {
				ymdHasV8: Boolean(ymd?.textContent?.includes('Top v8-hidden')),
				sourceScroll: cur.scrollTop,
			};
		})()`);
		assert.equal(whileHidden.ymdHasV8, false, `${engine.name} hidden YMD pauses polling`);
		assert.equal(whileHidden.sourceScroll, 210, `${engine.name} hidden YMD leaves Source scrollTop alone`);

		// Switch back to YMD: picks up v8-hidden within ~1.5s.
		await engine.evaluate(`document.querySelector('[data-files-viewers]').click()`);
		await engine.wait(`document.querySelector('[data-files-viewer-menu]')`);
		await engine.evaluate(`document.querySelector('[data-files-viewer="rbf.ymd.rendered"]').click()`);
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Top v8-hidden')`, 3_000);

		// Burst edits settle on final state.
		for (let b = 1; b <= 5; b++) {
			writeAtomic(filePath, makeLongDoc(`burst-${b}`));
			await new Promise((r) => setTimeout(r, 60));
		}
		await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Top burst-5')`, 4_000);

		// In-app SPA file switch via Show in Files -> clicking another .md file without reloading page.
		await engine.evaluate(`document.querySelector('[data-files-file-menu-button]').click()`);
		await engine.wait(`document.querySelector('[data-files-show-in-files]')`);
		await engine.evaluate(`document.querySelector('[data-files-show-in-files]').click()`);
		await engine.wait(
			`[...document.querySelectorAll('[role="treeitem"]')].some((el) => el.textContent.includes(${JSON.stringify(otherName)}))`,
		);
		await engine.evaluate(`(() => {
			const row = [...document.querySelectorAll('[role="treeitem"]')].find((el) => el.textContent.includes(${JSON.stringify(otherName)}));
			row.click();
		})()`);
		await engine.wait(
			`(() => {
				const page = document.querySelector('[data-ymd="on"]');
				return Boolean(page && !page.closest('[hidden]') && page.textContent.includes('SPA Other File') && !page.textContent.includes('burst-5'));
			})()`,
		);
	});

	// Measure idle Viewer re-renders in a scratch copy so shipped web.tsx carries zero test-only instrumentation.
	const renderRoot = mkdtempSync(join(tmpdir(), "ymd-renders-"));
	try {
		const renderPlugin = join(renderRoot, "ahead-rbf-ymd");
		mkdirSync(renderPlugin, { mode: 0o700 });
		for (const f of ["plugin.json", "plugin.ts", "ymd.ts", "web.tsx", "web.module.css"]) {
			cpSync(join(SHARED, "ahead-rbf-ymd", f), join(renderPlugin, f));
		}
		const webPath = join(renderPlugin, "web.tsx");
		const webSrc = readFileSync(webPath, "utf8");
		const anchor = "function Viewer({ file, onStatus }: FileViewerProps) {";
		assert.ok(webSrc.includes(anchor), "Viewer anchor present");
		writeFileSync(
			webPath,
			webSrc.replace(
				anchor,
				`${anchor}\n\t(globalThis as { __ymdViewerRenders?: number }).__ymdViewerRenders = ((globalThis as { __ymdViewerRenders?: number }).__ymdViewerRenders ?? 0) + 1;`,
			),
		);

		const renderHarness = await startRoam(renderRoot);
		try {
			const [c, w] = await Promise.all([
				startChromium(renderHarness.origin, renderHarness.token),
				startWebKit(renderHarness.origin, renderHarness.token),
			]);
			try {
				await Promise.all(
					[c, w].map(async (engine) => {
						const name = `idle-${engine.name}.md`;
						const filePath = join(renderHarness.dir, name);
						writeFileSync(filePath, makeLongDoc("idle-v1", 6));
						await openYmd(engine, renderHarness.fileUrl(name));
						await engine.wait(`document.querySelector('[data-ymd="on"] [data-ymd-frontmatter]')`);
						await engine.evaluate(`document.querySelector('[data-ymd-frontmatter] summary').click()`);
						await new Promise((r) => setTimeout(r, 150));
						const before = await engine.evaluate<number>(`globalThis.__ymdViewerRenders ?? 0`);
						assert.ok(before > 0, `${engine.name} instrumented render counter wired`);
						await new Promise((r) => setTimeout(r, 2_500));
						const afterIdle = await engine.evaluate<number>(`globalThis.__ymdViewerRenders ?? 0`);
						assert.equal(afterIdle, before, `${engine.name} zero idle Viewer re-renders`);
						writeAtomic(filePath, makeLongDoc("idle-v2", 6));
						await engine.wait(`document.querySelector('[data-ymd="on"]')?.textContent?.includes('Top idle-v2')`, 3_000);
						const afterEdit = await engine.evaluate<number>(`globalThis.__ymdViewerRenders ?? 0`);
						assert.ok(afterEdit > before, `${engine.name} render counter increments on real edit`);
					}),
				);
			} finally {
				await Promise.all([c.close(), w.close()]);
			}
		} finally {
			await renderHarness.close();
		}
	} finally {
		rmSync(renderRoot, { recursive: true, force: true });
	}
});

test("8 large plan and ceiling — 110 KB plan under 1.5s and >250 KB over-limit bypass", async () => {
	const pool = await getPool();

	const multiByte = "🔵".repeat(70_000);
	assert.equal(multiByte.length, 140_000);
	assert.equal(utf8ByteLength(multiByte), 280_000);

	// ~115 KB plan with >1,000 highlights.
	const planParts = ["# 🔵⋯ Large Ship Plan\n"];
	for (let i = 1; i <= 1_450; i++) {
		planParts.push(`- **🟢\`ITEM_${i}\`** Verification row ${i} describing plan progress and status notes.\n`);
	}
	const planText = planParts.join("");
	const planBytes = utf8ByteLength(planText);
	assert.ok(planBytes >= 110_000 && planBytes <= 130_000, `plan bytes ${planBytes}`);
	writeFileSync(join(pool.harness.dir, "large-110k.md"), planText);

	// ~260 KB file (>250,000 UTF-8 bytes) with an image to verify imageLinks still applies.
	const bigParts = ["# 🔵⋯ Huge File\n\n![bigpic](https://example.com/big.png)\n\n"];
	while (utf8ByteLength(bigParts.join("")) < 260_000) {
		bigParts.push("- **🟢`SKIP`** Repeated line for over-limit file ceiling verification.\n");
	}
	bigParts.push("\nTAIL_MARKER_260K\n");
	writeFileSync(join(pool.harness.dir, "over-260k.md"), bigParts.join(""));

	await onPoolParallel(async (engine, harness) => {
		const start = Date.now();
		await openYmd(engine, harness.fileUrl("large-110k.md"), "on");
		const elapsed = Date.now() - start;
		const stats110 = await engine.evaluate<{ words: number }>(`({
			words: document.querySelectorAll('[data-ymd="on"] [data-ymd-word]').length,
		})`);
		assert.ok(stats110.words > 1_000, `${engine.name} 110 KB highlights (${stats110.words})`);
		assert.ok(elapsed < 1_500, `${engine.name} 110 KB render time ${elapsed}ms < 1500ms`);

		await openYmd(engine, harness.fileUrl("over-260k.md"), "over-limit");
		const stats260 = await engine.evaluate<{ heads: number; words: number; imgs: number; hasTail: boolean }>(`(() => {
			const page = document.querySelector('[data-ymd="over-limit"]');
			return {
				heads: page.querySelectorAll('[data-ymd-head]').length,
				words: page.querySelectorAll('[data-ymd-word]').length,
				imgs: page.querySelectorAll('img').length,
				hasTail: page.textContent.includes('TAIL_MARKER_260K'),
			};
		})()`);
		assert.deepEqual(stats260, { heads: 0, words: 0, imgs: 0, hasTail: true }, `${engine.name} >250 KB over-limit`);
	});
});

test("9 error resilience — binary, >1 MiB, stale-file banners with 5s backoff and recovery, live ErrorBoundary fallback", async () => {
	const sampleInput = ["🟢 ", createElement(base.inlineCode, { code: "BOOM" })];
	const safeResult = transformBlock(sampleInput, true, new Set(), () => {
		throw new Error("planted wrapCode error");
	});
	assert.equal(safeResult.color, undefined);
	assert.equal(safeResult.children, sampleInput);

	assert.deepEqual(YmdErrorBoundary.getDerivedStateFromError(), { failed: true });
	const boundary = new YmdErrorBoundary({ resetKey: "a", fallback: "plain", children: "ymd" });
	boundary.state = { failed: true };
	assert.equal(boundary.render(), "plain");
	let resetState: { readonly failed: boolean } | undefined;
	boundary.setState = ((next: { readonly failed: boolean }) => {
		resetState = next;
	}) as typeof boundary.setState;
	boundary.componentDidUpdate({ resetKey: "b", fallback: "plain", children: "ymd" });
	assert.deepEqual(resetState, { failed: false });

	const pool = await getPool();
	const binaryPath = join(pool.harness.dir, "binary.md");
	const bigPath = join(pool.harness.dir, "over-1mib.md");
	const binaryBuf = Buffer.alloc(100);
	binaryBuf[0] = 0x00;
	binaryBuf[1] = 0xff;
	binaryBuf[2] = 0xfe;
	writeFileSync(binaryPath, binaryBuf);
	writeFileSync(bigPath, `${"x".repeat(1_250_000)}\n`);

	await onPoolParallel(async (engine, harness) => {
		// (1) Binary 100-byte .md and >1.2 MiB .md both show exact Roam "This file can't be shown here."
		for (const fname of ["binary.md", "over-1mib.md"]) {
			await engine.open(harness.fileUrl(fname));
			await engine.wait(`document.querySelector('[role="alert"]')?.textContent?.includes("can't be shown here.")`);
			const alertText = await engine.evaluate<string>(`document.querySelector('[role="alert"]')?.textContent?.trim() ?? ""`);
			assert.equal(alertText, "This file can't be shown here.", `${engine.name} ${fname} exact copy`);
			assert.equal(alertText.toLowerCase().includes("too large"), false, `${engine.name} ${fname} never says too large`);
		}
	});

	// (2) Deleted file -> 5s stale backoff -> recovery; (3) Grown >1.2 MiB -> unreadable banner -> recovery.
	await onPoolParallel(async (engine, harness) => {
		const name = `stale-${engine.name}.md`;
		const path = join(harness.dir, name);
		writeFileSync(path, "# 🔵⋯ Initial Content\n\n- **🟢`OK`** alive\n");
		await openYmd(engine, harness.fileUrl(name));

		unlinkSync(path);
		await new Promise((r) => setTimeout(r, 1_400));
		const afterOnePoll = await engine.evaluate<{ hasBanner: boolean; hasInitial: boolean }>(`(() => ({
			hasBanner: Boolean(document.querySelector('[data-ymd-stale]')),
			hasInitial: Boolean(document.querySelector('[data-ymd="on"]')?.textContent?.includes('Initial Content')),
		}))()`);
		assert.deepEqual(afterOnePoll, { hasBanner: false, hasInitial: true }, `${engine.name} silent on first poll failure`);

		await engine.wait(`document.querySelector('[data-ymd-stale="missing"]')`, 6_000);
		const missingBanner = await engine.evaluate<{ role: string | null; text: string; keptBody: boolean }>(`(() => {
			const el = document.querySelector('[data-ymd-stale="missing"]');
			return {
				role: el.getAttribute('role'),
				text: el.textContent.trim(),
				keptBody: document.querySelector('[data-ymd="on"]').textContent.includes('Initial Content'),
			};
		})()`);
		assert.deepEqual(
			missingBanner,
			{
				role: "status",
				text: "This file was moved or deleted. Showing the last version.",
				keptBody: true,
			},
			`${engine.name} missing stale banner`,
		);

		// Recreate file right as 5s backoff starts: banner must stay present past 1.8s (proving 5s backoff), then clear by 8s.
		writeFileSync(path, "# 🔵⋯ Recovered Content\n");
		await new Promise((r) => setTimeout(r, 1_800));
		const stillBackedOff = await engine.evaluate<boolean>(`Boolean(document.querySelector('[data-ymd-stale="missing"]'))`);
		assert.equal(stillBackedOff, true, `${engine.name} 5s stale backoff prevents 1s poll recovery`);
		await engine.wait(
			`!document.querySelector('[data-ymd-stale]') && document.querySelector('[data-ymd="on"]')?.textContent?.includes('Recovered Content')`,
			8_000,
		);

		// Grow past 1.2 MiB: unreadable banner appears after 3 polls, then clears once shrunk back.
		writeFileSync(path, `${"a".repeat(1_250_000)}\n`);
		await engine.wait(`document.querySelector('[data-ymd-stale="unreadable"]')`, 6_000);
		const unreadableBanner = await engine.evaluate<{ role: string | null; text: string; keptBody: boolean }>(`(() => {
			const el = document.querySelector('[data-ymd-stale="unreadable"]');
			return {
				role: el.getAttribute('role'),
				text: el.textContent.trim(),
				keptBody: document.querySelector('[data-ymd="on"]').textContent.includes('Recovered Content'),
			};
		})()`);
		assert.deepEqual(
			unreadableBanner,
			{
				role: "status",
				text: "This file can't be shown here anymore (too large or not text). Showing the last version.",
				keptBody: true,
			},
			`${engine.name} unreadable stale banner`,
		);

		writeFileSync(path, "# 🔵⋯ Shrunk Back\n");
		await engine.wait(
			`!document.querySelector('[data-ymd-stale]') && document.querySelector('[data-ymd="on"]')?.textContent?.includes('Shrunk Back')`,
			8_000,
		);
	});

	// (4) Live Viewer ErrorBoundary check: inject a throw inside a temp copy of ymd.ts so deleting <YmdErrorBoundary> fails.
	const boomRoot = mkdtempSync(join(tmpdir(), "ymd-boom-"));
	try {
		const boomPlugin = join(boomRoot, "ahead-rbf-ymd");
		mkdirSync(boomPlugin, { mode: 0o700 });
		for (const f of ["plugin.json", "plugin.ts", "ymd.ts", "web.tsx", "web.module.css"]) {
			cpSync(join(SHARED, "ahead-rbf-ymd", f), join(boomPlugin, f));
		}
		const ymdPath = join(boomPlugin, "ymd.ts");
		const ymdSrc = readFileSync(ymdPath, "utf8");
		const anchor = "function YmdHeading({ depth, children, ...rest }: MarkdownHeadingProps) {";
		assert.ok(ymdSrc.includes(anchor), "YmdHeading anchor present");
		writeFileSync(
			ymdPath,
			ymdSrc.replace(
				anchor,
				`${anchor}\n\t\tif (JSON.stringify(children).includes("TRIGGER_BOOM")) throw new Error("simulated Elanor crash");`,
			),
		);

		const boomHarness = await startRoam(boomRoot);
		try {
			const boomFile = join(boomHarness.dir, "boom.md");
			writeFileSync(boomFile, "# 🔵⋯ TRIGGER_BOOM\n\nPlain fallback body survives.\n");
			const [c, w] = await Promise.all([
				startChromium(boomHarness.origin, boomHarness.token),
				startWebKit(boomHarness.origin, boomHarness.token),
			]);
			try {
				await Promise.all(
					[c, w].map(async (engine) => {
						await openYmd(engine, boomHarness.fileUrl("boom.md"), "on");
						const fb = await engine.evaluate<{ text: string; headCount: number }>(`(() => {
							const page = document.querySelector('[data-ymd="on"]');
							return {
								text: page.textContent,
								headCount: page.querySelectorAll('[data-ymd-head]').length,
							};
						})()`);
						assert.ok(fb.text.includes("Plain fallback body survives."), `${engine.name} ErrorBoundary fallback renders`);
						assert.equal(fb.headCount, 0, `${engine.name} fallback uses plain Elanor Markdown`);
					}),
				);
				writeAtomic(boomFile, "## 🟠⋯ Recovered Heading\n\nBack to YMD.\n");
				await Promise.all(
					[c, w].map(async (engine) => {
						await engine.evaluate(`window.dispatchEvent(new Event('focus'))`);
						await engine.wait(`document.querySelector('[data-ymd="on"] [data-ymd-head="orange"]')`, 3_000);
					}),
				);
			} finally {
				await Promise.all([c.close(), w.close()]);
			}
		} finally {
			await boomHarness.close();
		}
	} finally {
		rmSync(boomRoot, { recursive: true, force: true });
	}
});

test("10 hostile markdown — zero XSS, zero <img>, zero same-origin probes, zero CSP violations in active and over-limit modes", async () => {
	const pool = await getPool();
	const port = pool.harness.server.port;
	const hostilePayload = [
		"# 🔵⋯ Hostile Check",
		"",
		`![self](http://127.0.0.1:${port}/_pi-roam/signed-in)`,
		"",
		"![ext](https://example.com/badge.png)",
		"",
		"<script>window.__xss=1</script>",
		"",
		'<img src=x onerror="window.__xss=2">',
		"",
		"<style>body{background:red}</style>",
		"",
		"[bad](javascript:alert(1))",
		"",
		"[local](file:///etc/passwd)",
		"",
		"```mermaid",
		"graph TD",
		"  A[Node] --> B[Target]",
		'  click A "javascript:alert(1)"',
		"```",
		"",
		"$\\href{javascript:alert(1)}{x}$",
		"",
	].join("\n");

	writeFileSync(join(pool.harness.dir, "hostile-active.md"), hostilePayload);
	writeFileSync(
		join(pool.harness.dir, "hostile-big.md"),
		`${hostilePayload}\n${"Safe padding line for over-limit mode.\n".repeat(7_000)}`,
	);

	await onPoolParallel(async (engine, harness) => {
		for (const [fname, mode] of [
			["hostile-active.md", "on"],
			["hostile-big.md", "over-limit"],
		] as const) {
			await openYmd(engine, harness.fileUrl(fname), mode);
			await engine.wait(`document.querySelectorAll('[data-ymd=${JSON.stringify(mode)}] [data-state="loading"]').length === 0`);
			// Allow any async resource timing or securitypolicyviolation events to settle.
			await new Promise((r) => setTimeout(r, 200));
			const audit = await engine.evaluate<{
				xss: unknown;
				scripts: number;
				styles: number;
				imgs: number;
				badLinks: number;
				extHref: string | null;
				selfHref: string | null;
				sameOriginImgReqs: string[];
				cspViolations: Array<{ directive: string; uri: string }>;
			}>(`(() => {
				const page = document.querySelector('[data-ymd=${JSON.stringify(mode)}]');
				const links = [...page.querySelectorAll('a')];
				const ext = links.find((a) => a.textContent.trim() === 'ext');
				const self = links.find((a) => a.textContent.trim() === 'self');
				const badLinks = [...page.querySelectorAll('a, [href], [xlink\\\\:href]')].filter((el) => {
					const h = (el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '').trim().toLowerCase();
					return h.startsWith('javascript:') || h.startsWith('file:');
				}).length;
				const resources = performance.getEntriesByType('resource');
				const sameOriginImgReqs = resources
					.filter((r) => r.initiatorType === 'img' && r.name.includes('/_pi-roam/signed-in'))
					.map((r) => r.name);
				const csp = (window.__cspViolations || []).concat(window.__wkCspViolations || []);
				return {
					xss: window.__xss,
					scripts: page.querySelectorAll('script').length,
					styles: page.querySelectorAll('style').length,
					imgs: page.querySelectorAll('img').length,
					badLinks,
					extHref: ext?.getAttribute('href') ?? null,
					selfHref: self?.getAttribute('href') ?? null,
					sameOriginImgReqs,
					cspViolations: csp,
				};
			})()`);

			assert.equal(audit.xss, undefined, `${engine.name} ${fname} window.__xss`);
			assert.equal(audit.scripts, 0, `${engine.name} ${fname} zero <script>`);
			assert.equal(audit.styles, 0, `${engine.name} ${fname} zero <style>`);
			assert.equal(audit.imgs, 0, `${engine.name} ${fname} zero <img>`);
			assert.equal(audit.badLinks, 0, `${engine.name} ${fname} zero javascript:/file: links`);
			assert.equal(audit.extHref, "https://example.com/badge.png", `${engine.name} ${fname} ext picture as link`);
			assert.equal(audit.selfHref, `http://127.0.0.1:${port}/_pi-roam/signed-in`, `${engine.name} ${fname} self picture as link`);
			assert.deepEqual(audit.sameOriginImgReqs, [], `${engine.name} ${fname} zero same-origin img fetches`);
			assert.deepEqual(audit.cspViolations, [], `${engine.name} ${fname} zero CSP violations`);
		}
	});
});

test("11 file line link — clicking file:line opens Source at line 12 while plain open uses YMD", async () => {
	const dir = mkdtempSync(join(tmpdir(), "ymd-file-line-"));
	const lines = Array.from({ length: 25 }, (_, i) => (i + 1 === 12 ? "## 🟠⋯ Target line 12" : `Line ${i + 1} content`));
	writeFileSync(join(dir, "plan.md"), `${lines.join("\n")}\n`);

	const server = await testServer({ plugins: [TEST_MODEL_PROVIDER], sharedRoot: SHARED }, context);
	try {
		const me = await owner(server, context);
		const store = await server.host.root((ctx) => thingsStore(server.host, ctx), context);
		const pi = store.pi;
		const provider = await testModelProvider(
			server,
			{
				workspace: pi,
				by: me,
				script: [callAnswer("bash", { command: "printf 'plan.md:12\\n'" }), "Checked plan.md line 12."],
			},
			context,
		);
		const info = await server.host.root(async (ctx) => {
			const one = await ctx.get(OneThing, { kind: ThisDevice.name });
			const device = await until(one.thing, (t) => t !== "", within("This device", ctx));
			const deadline = Date.now() + 15_000;
			for (;;) {
				const opens = (await store.workspace(pi, ctx))?.opensWith;
				if (opens?.kind === "app" && opens.app === "pi.coding.app") break;
				if (Date.now() > deadline) throw new Error("Timed out waiting for coding app");
				await new Promise((r) => setTimeout(r, 50));
			}
			const things = await ctx.get(Things, {});
			const model = { provider, model: ids.model("faux-1"), thinking: "off" as const };
			const { workspace: project } = await makeWorkspace(
				things,
				Project,
				{ workspace: pi, name: "Line Link Project", input: { folder: ids.folder(dir), model }, by: { kind: "person", person: me.person } },
				ctx,
			);
			const { workspace: session } = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace: project, name: "Line Link Session", input: { model }, by: { kind: "person", person: me.person } },
				ctx,
			);
			const { token } = await (await ctx.get(SignIns, {})).issue(
				{ person: me.person, name: me.name, provider: "test", subject: me.person, label: "browser test", kind: "browser" },
				ctx,
			);
			return { device, project, session, token };
		}, context);

		// Run one turn via the faux model so a real bash tool step with "plan.md:12" exists in the transcript.
		const sessionId = sessionOf(info.session);
		const client = await server.client(me, context);
		await client.root(async (ctx) => {
			const list = await ctx.get(ThingsList, { workspace: sessionId, kind: AgentKind.name, from: "" });
			const [row] = (await until(list.list, (l) => l.rows.length > 0, within("agent", ctx))).rows;
			const agent = await ctx.get(AgentKind.contract, { workspace: sessionId, thing: idOf(AgentKind, row!)! });
			const conversation = (await until(agent.main, (k) => k !== null, within("main", ctx)))!;
			const conv = await ctx.get(AgentConversation, { session: sessionId, conversation });
			await withTicks(conv, "send")!.submit(
				{ parts: ["show line 12"], whenBusy: "steer", requestId: uuidv7() },
				ctx,
			);
			const view = withTicks(conv, "read")!.view;
			await until(
				view,
				(v) => {
					if (v === null) return false;
					const entries =
						(v as { entries?: Array<{ model?: Array<{ role?: string; content?: Array<{ text?: string }> }> }> }).entries ?? [];
					return entries.some((e) =>
						e.model?.some((m) => m.role === "assistant" && m.content?.some((p) => p.text?.includes("Checked plan.md line 12."))),
					);
				},
				within("turn complete", ctx),
			);
		}, context);

		const origin = `http://127.0.0.1:${server.port}`;
		const sessionUrl = `${origin}/w/${pi}/${info.project}/${sessionId}?app=pi.coding.app`;
		const plainFileUrl = `${origin}/w/${pi}/${info.project}/${sessionId}/-/~side/pi.files.file/${info.device}${dir}/plan.md?app=pi.coding.app`;

		const [c, w] = await Promise.all([startChromium(origin, info.token), startWebKit(origin, info.token)]);
		try {
			await Promise.all(
				[c, w].map(async (engine) => {
					await engine.open(sessionUrl);
					await engine.wait(`document.body.innerText.includes('Checked plan.md line 12.')`);
					await engine.wait(`document.querySelector('[data-transcript-activity], [data-transcript-step-row="bash"]')`);
					await engine.evaluate(`document.querySelector('[data-transcript-activity], [data-transcript-step-row="bash"]').click()`);
					await engine.wait(`document.querySelector('[data-transcript-step="bash"]')`);
					await engine.evaluate(`(() => {
						if (document.querySelector('[data-tools-path="plan.md"]')) return;
						document.querySelector('[data-transcript-step="bash"] button')?.click();
					})()`);
					await engine.wait(`document.querySelector('[data-tools-path="plan.md"]')`);
					await engine.evaluate(`document.querySelector('[data-tools-path="plan.md"]').click()`);
					await engine.wait(
						`(() => {
							const mark = document.querySelector('[data-files-shown="pi.files.text"] [data-files-line-mark="12"]');
							return Boolean(mark && !mark.closest('[hidden]'));
						})()`,
					);

					await openYmd(engine, plainFileUrl, "on");
				}),
			);
		} finally {
			await Promise.all([c.close(), w.close()]);
		}
	} finally {
		await server.close(context);
		rmSync(dir, { recursive: true, force: true });
	}
});

test("12 install lifecycle — umask 002 perms, --check, symlinks, duplicates, partial/dir safety, sibling safety, and uninstall revert", async () => {
	const fakeHome = mkdtempSync(join(tmpdir(), "ymd-install-home-"));
	try {
		const pluginsRoot = join(fakeHome, ".config", "pi", "plugins");
		mkdirSync(pluginsRoot, { recursive: true, mode: 0o700 });

		// Seed sibling plugins + foreign substring-name plugin + corrupt sibling plugin.json.
		const siblings: Record<string, string> = {
			"rbf-outie/plugin.json": '{"name": "rbf.outie", "version": "0.1.0"}\n',
			"rbf-agy/plugin.json": '{"name": "rbf.agy", "version": "0.1.0"}\n',
			"other-ymd/plugin.json": '{"name": "rbf.ymd-other", "version": "0.1.0"}\n',
			"broken-sibling/plugin.json": "{not valid json\n",
		};
		for (const [rel, body] of Object.entries(siblings)) {
			const full = join(pluginsRoot, rel);
			mkdirSync(join(full, ".."), { recursive: true });
			writeFileSync(full, body);
		}
		const assertSiblingsIntact = (stage: string) => {
			for (const [rel, body] of Object.entries(siblings)) {
				assert.equal(readFileSync(join(pluginsRoot, rel), "utf8"), body, `sibling ${rel} intact at ${stage}`);
			}
		};

		// (1) Install under umask 002 creates 0700 dir and 0600 files; --check exits 0.
		const inst = runInstall(fakeHome, [], {}, "002");
		assert.equal(inst.status, 0, inst.stderr || inst.stdout);
		const dest = join(pluginsRoot, "ahead-rbf-ymd");
		assert.equal(statSync(dest).mode & 0o777, 0o700, "dest dir mode 0700 under umask 002");
		for (const f of ["plugin.json", "plugin.ts", "ymd.ts", "web.tsx", "web.module.css"]) {
			assert.equal(statSync(join(dest, f)).mode & 0o777, 0o600, `${f} mode 0600 under umask 002`);
		}
		const chk1 = runInstall(fakeHome, ["--check"]);
		assert.equal(chk1.status, 0, chk1.stderr || chk1.stdout);
		assert.ok(chk1.stdout.includes("Everything matches:"), chk1.stdout);
		assertSiblingsIntact("after install");

		// (2) Modified file, loose perms, symlinked file inside $DEST, and dir at filename.
		writeFileSync(join(dest, "ymd.ts"), "// tampered\n");
		const chkDiff = runInstall(fakeHome, ["--check"]);
		assert.equal(chkDiff.status, 1);
		assert.ok(chkDiff.stdout.includes("DIFFERS  ymd.ts"), chkDiff.stdout);
		assert.equal(runInstall(fakeHome, []).status, 0);

		chmodSync(join(dest, "ymd.ts"), 0o664);
		const chkPerm = runInstall(fakeHome, ["--check"]);
		assert.equal(chkPerm.status, 1);
		assert.ok(chkPerm.stdout.includes("PERMS"), chkPerm.stdout);
		assert.equal(runInstall(fakeHome, []).status, 0);

		const victim = join(fakeHome, "victim.txt");
		writeFileSync(victim, "UNTOUCHED\n");
		unlinkSync(join(dest, "ymd.ts"));
		symlinkSync(victim, join(dest, "ymd.ts"));
		assert.equal(runInstall(fakeHome, ["--check"]).status, 1);
		assert.equal(runInstall(fakeHome, []).status, 0);
		assert.equal(readFileSync(victim, "utf8"), "UNTOUCHED\n");

		unlinkSync(join(dest, "ymd.ts"));
		mkdirSync(join(dest, "ymd.ts"));
		const chkDirFile = runInstall(fakeHome, ["--check"]);
		assert.equal(chkDirFile.status, 1);
		assert.ok(chkDirFile.stdout.includes("DIFFERS  ymd.ts (is a folder)"), chkDirFile.stdout);
		assert.equal(chkDirFile.stderr.includes("cmp:"), false, chkDirFile.stderr);
		const remDirFile = runInstall(fakeHome, ["--remove"]);
		assert.equal(remDirFile.status, 1);
		assert.equal(existsSync(join(dest, "plugin.ts")), true, "--remove must refuse before deleting any file when a path is a folder");
		rmSync(join(dest, "ymd.ts"), { recursive: true, force: true });
		assert.equal(runInstall(fakeHome, []).status, 0);
		assert.equal(runInstall(fakeHome, ["--check"]).status, 0);

		// (3) Duplicate sibling folder with {"name":"rbf.ymd"} refuses BOTH install and --check; "rbf.ymd-other" does not.
		const dupDir = join(pluginsRoot, "old-ymd");
		mkdirSync(dupDir);
		writeFileSync(join(dupDir, "plugin.json"), '{"name":"rbf.ymd"}\n');
		const dupInst = runInstall(fakeHome, []);
		assert.equal(dupInst.status, 1);
		assert.ok(dupInst.stdout.includes("DUPLICATE") && dupInst.stdout.includes(dupDir), dupInst.stdout + dupInst.stderr);
		const dupChk = runInstall(fakeHome, ["--check"]);
		assert.equal(dupChk.status, 1);
		assert.ok(dupChk.stdout.includes("DUPLICATE") && dupChk.stdout.includes(dupDir), dupChk.stdout + dupChk.stderr);
		rmSync(dupDir, { recursive: true, force: true });
		assert.equal(runInstall(fakeHome, ["--check"]).status, 0, "rbf.ymd-other must not trigger duplicate refusal");

		// (4) Space-joined filename and EXTRA file preserved on --remove (LEFT, exit 1).
		writeFileSync(join(dest, "notes.txt"), "keep me\n");
		writeFileSync(join(dest, "plugin.json plugin.ts"), "space extra\n");
		const chkExtra = runInstall(fakeHome, ["--check"]);
		assert.equal(chkExtra.status, 1);
		assert.ok(chkExtra.stdout.includes("EXTRA    notes.txt"), chkExtra.stdout);
		assert.ok(chkExtra.stdout.includes("EXTRA    plugin.json plugin.ts"), chkExtra.stdout);
		const remLeft = runInstall(fakeHome, ["--remove"]);
		assert.equal(remLeft.status, 1);
		assert.ok(remLeft.stdout.includes("LEFT     notes.txt"), remLeft.stdout);
		assert.ok(remLeft.stdout.includes("LEFT     plugin.json plugin.ts"), remLeft.stdout);
		assert.equal(readFileSync(join(dest, "notes.txt"), "utf8"), "keep me\n");
		assert.equal(readFileSync(join(dest, "plugin.json plugin.ts"), "utf8"), "space extra\n");
		assert.equal(existsSync(join(dest, "plugin.json")), false);

		const refLeft = runInstall(fakeHome, []);
		assert.equal(refLeft.status, 1);
		assert.ok(refLeft.stderr.includes("Inspect"), refLeft.stderr);
		rmSync(dest, { recursive: true, force: true });

		// (5) Foreign directory, symlink, and regular file at ahead-rbf-ymd are all refused (exit 1).
		mkdirSync(dest);
		writeFileSync(join(dest, "plugin.json"), '{"name":"someone.else"}\n');
		assert.equal(runInstall(fakeHome, []).status, 1);
		assert.equal(runInstall(fakeHome, ["--remove"]).status, 1);
		rmSync(dest, { recursive: true, force: true });

		symlinkSync("/tmp", dest);
		assert.equal(runInstall(fakeHome, []).status, 1);
		assert.equal(runInstall(fakeHome, ["--remove"]).status, 1);
		unlinkSync(dest);

		writeFileSync(dest, "regular file\n");
		assert.equal(runInstall(fakeHome, []).status, 1);
		assert.equal(runInstall(fakeHome, ["--remove"]).status, 1);
		unlinkSync(dest);

		// (6) Symlinked $ROOT (~/.config/pi/plugins -> real dir) is refused by install, --check, AND --remove.
		const symHome = mkdtempSync(join(tmpdir(), "ymd-sym-root-"));
		try {
			const realPlugins = join(symHome, "real-plugins");
			mkdirSync(join(realPlugins, "ahead-rbf-ymd"), { recursive: true, mode: 0o700 });
			for (const f of ["plugin.json", "plugin.ts", "ymd.ts", "web.tsx", "web.module.css"]) {
				cpSync(join(PLUGIN_SRC, f), join(realPlugins, "ahead-rbf-ymd", f));
			}
			mkdirSync(join(symHome, ".config", "pi"), { recursive: true });
			symlinkSync(realPlugins, join(symHome, ".config", "pi", "plugins"));
			assert.equal(runInstall(symHome, []).status, 1, "install refuses symlinked $ROOT");
			assert.equal(runInstall(symHome, ["--check"]).status, 1, "--check refuses symlinked $ROOT");
			assert.equal(runInstall(symHome, ["--remove"]).status, 1, "--remove refuses symlinked $ROOT");
			assert.equal(existsSync(join(realPlugins, "ahead-rbf-ymd", "plugin.json")), true, "symlink target untouched");
		} finally {
			rmSync(symHome, { recursive: true, force: true });
		}

		// (7) Interrupted upgrade (SIGINT) stages temp file outside $DEST and cleans it up.
		assert.equal(runInstall(fakeHome, []).status, 0);
		writeFileSync(join(dest, "ymd.ts"), "// trigger upgrade copy\n");
		const slowBin = mkdtempSync(join(tmpdir(), "ymd-slow-cp-"));
		try {
			const cpWrapper = join(slowBin, "cp");
			writeFileSync(cpWrapper, "#!/bin/sh\nexec /bin/sleep 5\n", { mode: 0o700 });
			const child = spawn("/bin/bash", [join(PLUGIN_SRC, "install.sh")], {
				detached: true,
				env: {
					PATH: `${slowBin}:/usr/bin:/bin:/usr/sbin:/sbin`,
					HOME: fakeHome,
					TMPDIR: tmpdir(),
				},
				stdio: "pipe",
			});
			const deadline = Date.now() + 3_000;
			let stagedOutside: string | undefined;
			while (Date.now() < deadline) {
				const destTemps = readdirSync(dest).filter((n) => n.includes(".tmp."));
				assert.deepEqual(destTemps, [], "upgrade must never stage temp files inside $DEST");
				stagedOutside = readdirSync(pluginsRoot).find((n) => n.startsWith(".ahead-rbf-ymd-") && n.includes(".tmp."));
				if (stagedOutside) break;
				await new Promise((r) => setTimeout(r, 25));
			}
			assert.ok(stagedOutside, "upgrade staged temp file under $ROOT");
			process.kill(-child.pid!, "SIGINT");
			const [exitCode, exitSignal] = await new Promise<[number | null, NodeJS.Signals | null]>((resolve) =>
				child.once("exit", (code, sig) => resolve([code, sig])),
			);
			assert.equal(exitCode, 130, "SIGINT trap runs cleanup and exits 130");
			assert.equal(exitSignal, null, "SIGINT caught by trap");
			const remainingTemps = readdirSync(pluginsRoot).filter((n) => n.startsWith(".ahead-rbf-ymd-") && n.includes(".tmp."));
			assert.deepEqual(remainingTemps, [], "SIGINT trap cleans up upgrade temp file");
			const chkAfterInt = runInstall(fakeHome, ["--check"]);
			assert.equal(chkAfterInt.status, 1);
			assert.equal(chkAfterInt.stdout.includes("EXTRA"), false, chkAfterInt.stdout);
		} finally {
			rmSync(slowBin, { recursive: true, force: true });
		}

		// (8) Clean install then clean --remove removes ahead-rbf-ymd and leaves siblings byte-identical.
		assert.equal(runInstall(fakeHome, []).status, 0);
		const remClean = runInstall(fakeHome, ["--remove"]);
		assert.equal(remClean.status, 0, remClean.stderr || remClean.stdout);
		assert.equal(existsSync(dest), false);
		assertSiblingsIntact("after clean remove");

		// (9) Install then --remove in a clean home, then boot throwaway Roam against THAT uninstalled plugins dir.
		const removedHome = mkdtempSync(join(tmpdir(), "ymd-removed-home-"));
		try {
			assert.equal(runInstall(removedHome, []).status, 0);
			assert.equal(runInstall(removedHome, ["--remove"]).status, 0);
			const removedRoot = join(removedHome, ".config", "pi", "plugins");
			const removedHarness = await startRoam(removedRoot);
			try {
				writeFileSync(join(removedHarness.dir, "after-remove.md"), "# 🔵⋯ Reverted\n\n- **🟢`PASS`** stock\n");
				const [c, w] = await Promise.all([
					startChromium(removedHarness.origin, removedHarness.token),
					startWebKit(removedHarness.origin, removedHarness.token),
				]);
				try {
					await Promise.all(
						[c, w].map(async (engine) => {
							await engine.open(removedHarness.fileUrl("after-remove.md"));
							await engine.wait(
								`(() => { const el = document.querySelector('[data-files-markdown]'); return Boolean(el && !el.closest('[hidden]')); })()`,
							);
							const state = await engine.evaluate<{ ymd: number; roam: boolean }>(`({
								ymd: document.querySelectorAll('[data-ymd]').length,
								roam: Boolean(document.querySelector('[data-files-markdown]') && !document.querySelector('[data-files-markdown]').closest('[hidden]')),
							})`);
							assert.deepEqual(state, { ymd: 0, roam: true }, `${engine.name} reverted to Roam built-in Rendered`);
						}),
					);
				} finally {
					await Promise.all([c.close(), w.close()]);
				}
			} finally {
				await removedHarness.close();
			}
		} finally {
			rmSync(removedHome, { recursive: true, force: true });
		}
	} finally {
		rmSync(fakeHome, { recursive: true, force: true });
	}
});
