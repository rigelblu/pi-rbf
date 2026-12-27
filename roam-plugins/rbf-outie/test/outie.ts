// What the scenarios share: a throwaway Roam with this plugin, agents that post with the skill pi-agent-outie, and both engines.
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { eventually, pause, Roam, type Session } from "../../rbf-agy/test/sessions.ts";
import { chrome, type Engine, type Eyes, stopWebKit, webkit } from "./eyes.ts";

export { assert, eventually, pause, Roam, type Session };
export type { Engine, Eyes };
export const PLUGIN = fileURLToPath(new URL("../", import.meta.url));
export const FIXTURES = fileURLToPath(new URL("./", import.meta.url));
/** Copies of the two skills, side by side as in the owner's own folder, and the command an agent in Roam runs. */
export const SKILLS = process.env.OUTIE_SKILLS!;
export const PANE = join(SKILLS, "pi-agent-outie/scripts/outie.py");
/** A web font for a page to load: one of Roam's own. */
export const FACE = join(process.env.AGY_ROAM_APP!, "Contents/Resources/runtime/pi-roam/node_modules/@earendil-works/elanor-fonts/files/NiphraMono-latin.woff2");

export type Edit = readonly [file: string, from: string, to: string];
type Options = Omit<NonNullable<Parameters<typeof Roam.start>[0]>, "edits" | "plugins">;

/**
 * A throwaway Roam with a copy of this plugin. `edits` go into that copy, each a file, its words and the new ones: that's how a control breaks the plugin on
 * purpose. macOS's `open` is always swapped for one that only writes down what it's asked, so no test can open anything on this Mac.
 */
export async function startRoam(edits: readonly Edit[] = [], options: Options = {}): Promise<Roam> {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "posts-")));
	process.env.CM126_DIR = root;
	const open = join(root, "open");
	writeFileSync(open, `#!/bin/sh\nprintf '%s\\n' "$*" >>'${join(root, "opened.txt")}'\n[ ! -e '${join(root, "open-fails")}' ]\n`);
	chmodSync(open, 0o755);
	const copy = join(mkdtempSync(join(tmpdir(), "outie-")), "rbf-outie");
	cpSync(PLUGIN, copy, { recursive: true, filter: (file) => file !== join(PLUGIN, "test") && file !== join(PLUGIN, "tsconfig.json") });
	const swapped: Edit = ["server.ts", '"/usr/bin/open"', JSON.stringify(open)];
	for (const [file, from, to] of [swapped, ...edits]) {
		const path = join(copy, file);
		const words = readFileSync(path, "utf8");
		if (words.split(from).length !== 2) throw new Error(`${file} doesn't have this once: ${from}`);
		writeFileSync(path, words.replace(from, () => to));
	}
	return Roam.start({ ...options, plugins: [copy] });
}
/** What macOS was asked to open so far. */
export const opened = (): string[] => {
	const file = join(process.env.CM126_DIR!, "opened.txt");
	return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
};

// --- Roam's page ---
export const BOX = `document.querySelector("[data-composer] [contenteditable=true]")`;
/** The frame in sight. */
export const FRAME = `document.querySelector("[data-outie-layer] iframe:not([inert])")`;
/** The number of the post the outie shows, "none", or null without an outie. */
export const SHOWN = `(document.querySelector("[data-outie]")?.dataset.outie ?? null)`;
/** The outie's own words, when it shows no post. */
export const WORDS = `(document.querySelector("[data-outie]")?.innerText.trim().replace(/\\s+/g, " ") ?? null)`;
export const DRAFT = `${BOX}.innerText.trim()`;
export const KEYBOARD = `(() => { const at = document.activeElement; return at === null || at === document.body ? "nowhere" : at.tagName === "IFRAME" ? "the outie" : at.isContentEditable ? "the message box" : at.tagName.toLowerCase(); })()`;

export const typeIn = async (w: Eyes, words: string, gap = 40): Promise<void> => {
	for (const letter of words) {
		await w.key(letter);
		await pause(gap);
	}
};
/** Empties the message box, and puts the keyboard there. */
export const emptyBox = async (w: Eyes): Promise<void> => {
	await w.evaluate(`void (() => { const box = ${BOX}; box.focus(); const all = document.createRange(); all.selectNodeContents(box); getSelection().removeAllRanges(); getSelection().addRange(all); document.execCommand("insertText", false, ""); })()`);
	await pause(150);
	assert.equal(await w.evaluate(DRAFT), "", "the message box is empty");
};
export const middleOf = (w: Eyes, code: string) =>
	w.evaluate<{ x: number; y: number }>(`(() => { const { x, y, width, height } = ${code}.getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2 }; })()`);
export const clickOn = async (w: Eyes, code: string): Promise<void> => {
	const { x, y } = await middleOf(w, code);
	await w.click(x, y);
};
/** A point in the post, from its top left corner. */
export const inPost = (w: Eyes, x: number, y: number) =>
	w.evaluate<{ x: number; y: number }>(`(() => { const at = ${FRAME}.getBoundingClientRect(); return { x: at.x + ${x}, y: at.y + ${y} }; })()`);
/** Goes to another chat without loading the page: by its row in Roam's list, or by its address when a folded project hides the row. */
export const goTo = async (w: Eyes, s: Session): Promise<void> => {
	await w.evaluate(`void (() => {
		const row = [...document.querySelectorAll("a[href]")].find((each) => each.getAttribute("href").includes(${JSON.stringify(s.id)}));
		if (row) return row.click();
		history.pushState(null, "", ${JSON.stringify(s.path)});
		dispatchEvent(new PopStateEvent("popstate"));
	})()`);
	assert.ok(await w.wait(`location.pathname.includes(${JSON.stringify(s.id)}) && ${BOX}`), "the chat opens");
	await pause(400);
};
/** Fails unless the outie shows this post within `ms`. */
export const shows = async (w: Eyes, n: number, ms = 9000): Promise<void> => {
	if (!(await w.wait(`${SHOWN} === "${n}" && ${FRAME}`, ms))) assert.fail(`${w.engine}: the outie shows ${await w.evaluate(SHOWN)} and not post ${n}: ${await w.evaluate(WORDS)}`);
};

// --- An agent ---
export type Said = { readonly run: string; readonly code: number; readonly out: string; readonly err: string };
/** The agent runs a command, and hears what it said. */
export async function run(s: Session, command: string): Promise<Said> {
	const log = () => {
		const file = join(s.folder, "run.log");
		return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
	};
	const before = log().length;
	await s.send(`[run] ${command}`);
	const lines = await eventually(`the agent's command ends: ${command}`, log, (all) => all.length > before);
	await s.rests(); // not the turns that ended: the view they'd be counted in keeps only a chat's newest entries
	return JSON.parse(lines.at(-1)!) as Said;
}

let nth = 0;
const own = (s: Session, name: string) => join(s.folder, `${++nth}-${name}`);
/** Runs `pane.py` with these words. A script holds them, since a prompt to the scripted AGY can hold no quotes. */
export async function pane(s: Session, words: readonly string[], env: Readonly<Record<string, string>> = {}): Promise<Said> {
	const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;
	const set = Object.entries({ CM126_DIR: process.env.CM126_DIR!, ...env }).map(([name, value]) => `export ${name}=${quoted(value)}`);
	const command = [process.env.OUTIE_PYTHON!, "-B", "-I", PANE, ...words].map(quoted).join(" ");
	const file = own(s, "pane.sh");
	writeFileSync(file, `${set.join("\n")}\nexec ${command}\n`);
	return run(s, `/bin/sh ${file}`);
}
export const show = (s: Session, url: string): Promise<Said> => pane(s, ["show", url, "--agent", "agy", "--turn", "1"]);

export type Made = { readonly call?: string; readonly body?: string; readonly part?: string; readonly view?: string; readonly more?: readonly string[] };
/** Makes a page with `pane.py page` and shows it: an agent's own two commands. */
export async function post(s: Session, { call = "Are you good if I land it?", body = "<p>Some words.</p>", part = "the limit", view = "the change", more = [] }: Made = {}): Promise<Said> {
	const file = own(s, "body.html");
	writeFileSync(file, body);
	const made = await pane(s, ["page", "--call", call, "--part", part, "--view", view, "--body-file", file, "--agent", "agy", "--turn", "1", ...more]);
	assert.equal(made.code, 0, made.err);
	const said = await show(s, made.out.trim());
	assert.equal(said.code, 0, said.err);
	return said;
}
/** Writes a page of the agent's own into its folder, and shows it as it is. */
export async function showPage(s: Session, name: string, html: string): Promise<Said> {
	const file = join(s.folder, name);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, html);
	const said = await show(s, `file://${file}`);
	assert.equal(said.code, 0, said.err);
	return said;
}
/** `show`'s answer, as pane.py prints it: `how` is "opened" or "navigated". */
export const howOf = (said: Said): string => {
	const line = said.out.split("\n").find((each) => each.startsWith("{"));
	assert.ok(line, `show answered no line: ${said.out}${said.err}`);
	return JSON.parse(line).how;
};

// --- Scenarios ---
export type Stage = {
	readonly w: Eyes;
	readonly engine: Engine;
	readonly roam: Roam;
	/** The chat on screen. */
	readonly s: Session;
	/** Writes down what was seen, for whoever reads the run. It asserts nothing. */
	readonly saw: (what: string, seen: unknown) => void;
};

let running: Roam | undefined;
/** Starts the scenario's Roam, once the one before it has ended. */
export async function fresh(edits: readonly Edit[] = [], options: Options = {}): Promise<Roam> {
	await running?.close();
	running = undefined;
	running = await startRoam(edits, options);
	return running;
}
after(async () => {
	stopWebKit();
	await running?.close();
});

/** Keep the name the same as in the brief's `16_verification.md`, which runs it by that name. */
export const scenario = (name: string, steps: (t: TestContext) => Promise<void>): void => void it(name, steps);

/** The same steps in Chrome and in WebKit, each in a chat of its own. Both run, also when the first fails. */
export async function inBoth(t: TestContext, steps: (stage: Stage) => Promise<void>, { edits = [], engines = ["Chrome", "WebKit"] }: { edits?: readonly Edit[]; engines?: readonly Engine[] } = {}): Promise<void> {
	const roam = await fresh(edits);
	const failed: string[] = [];
	for (const engine of engines) {
		const s = await roam.session();
		const w = await (engine === "Chrome" ? chrome(s) : webkit(s));
		const saw = (what: string, seen: unknown) => t.diagnostic(`${engine}: ${what}: ${typeof seen === "string" ? seen : JSON.stringify(seen)}`);
		try {
			assert.ok(await w.wait(BOX, 15_000), "the chat opens");
			await steps({ w, engine, roam, s, saw });
		} catch (error) {
			await w.shot(`FAILED ${t.name.replaceAll("/", " ")} ${engine}`).catch(() => {});
			failed.push(`${engine}: ${(error as Error).stack ?? error}`);
		} finally {
			await w.close();
		}
	}
	assert.equal(failed.length, 0, failed.join("\n\n"));
}
