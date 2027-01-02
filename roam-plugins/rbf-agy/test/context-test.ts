// How full AGY's context is, under the text box: AGY's own count in the place of Roam's guess.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { clampMaxTokensToContext } from "@earendil-works/pi-ai/api/simple-options";
import { DESKTOP, PHONE } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationId, EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import type { Roam as Worker } from "../chat.ts";
import { AGY_API, LineEntry, OutcomeEntry, RefusedEntry, type RefusalReason, SentEntry } from "../contract.ts";
import { limitOf } from "../models.ts";
import { Alone, Stored } from "./alone.ts";
import { type Look, look } from "./look.ts";
import { context } from "./roam.ts";
import { type Edit, eventually, pause, play, Roam, type Session, sends } from "./sessions.ts";

const T = { timeout: 150_000 };
const PROMPT_BOX = join(process.env.AGY_REPO!, "roam-plugins/rbf-agent-prompt-box");
/** The prompt box's own stand-in for the chat list, which offers the card that says where a chat works. Copied: Roam refuses a plugin inside another. */
function standInList(): string {
	const list = join(mkdtempSync(join(tmpdir(), "list-")), "rbf-chat-list");
	cpSync(join(PROMPT_BOX, "test/list"), list, { recursive: true });
	return list;
}

let roam: Roam | undefined;
let w: Look | undefined;
afterEach(async () => {
	await w?.close();
	await roam?.close();
	roam = w = undefined;
	delete process.env.PI_CODING_AGENT_DIR;
});

/** Pi's settings, as Tom has them. */
function settings(agyCompactAt: unknown = { "agy-harness": "512k" }) {
	process.env.PI_CODING_AGENT_DIR ??= mkdtempSync(join(tmpdir(), "pi-agent-"));
	writeFileSync(join(process.env.PI_CODING_AGENT_DIR, "settings.json"), JSON.stringify({ agyCompactAt }));
}

const drawn = (on: Look) => on.browser.wait(`!!document.querySelector("[data-composer-figures]")`);
async function opened({ promptBox = false, list = false, edits = [] as Edit[] } = {}): Promise<{ s: Session; w: Look; roam: Roam }> {
	settings();
	roam = await Roam.start({ edits, plugins: [...(promptBox ? [PROMPT_BOX] : []), ...(list ? [standInList()] : [])] });
	const s = await roam.session();
	w = await look(s);
	await drawn(w);
	return { s, w, roam };
}

type Seen = { bars: string[]; agys: boolean; fill: string; first: boolean; wide: boolean };
/** The context figures one can see. `first`: AGY's stands left of the cost, on its line. */
const SEEN = `(() => {
	const at = (each) => each.getBoundingClientRect(), middle = (each) => (at(each).top + at(each).bottom) / 2;
	const shown = [...document.querySelectorAll('[data-figure="context"]')].filter((each) => each.checkVisibility());
	const agys = document.querySelector("[data-agy-context]"), cost = document.querySelector('[data-figure="cost"]');
	return { bars: shown.map((each) => each.querySelector("[data-figure-value]")?.textContent ?? ""), agys: !!agys && shown.includes(agys), fill: shown[0]?.querySelector("[data-semantic]")?.dataset.semantic ?? "",
		first: !!agys && at(agys).right <= at(cost).left + 1 && Math.abs(middle(agys) - middle(cost)) <= 1, wide: document.documentElement.scrollWidth > innerWidth };
})()`;
const seen = (on: Look) => on.browser.evaluate(SEEN) as Promise<Seen>;
const shows = (on: Look, words: string) => eventually(`the bar says ${words}`, () => seen(on), ({ bars, agys }) => agys && bars.join() === words);
const roams = (on: Look, why: string) => eventually(`Roam's own figure, ${why}`, () => seen(on), ({ bars, agys }) => !agys && bars.length === 1);
const holding = (tokens: number, words = "Ok.") => play(["text", words], ["count", tokens], ["wait", 200]);

for (const promptBox of [false, true])
	it(`94 context: after each of AGY's steps, and when the chat is opened again, in ${promptBox ? "the agent prompt box" : "Roam's text box"}`, T, async () => {
		const { s, w } = await opened({ promptBox });
		const heights = () => w.browser.evaluate(`[...document.querySelectorAll("[data-composer-below], [data-composer-footer], [data-composer-field]")].map((each) => Math.round(each.getBoundingClientRect().height))`) as Promise<number[]>;
		const before = await heights();
		await s.send(play(["count", 29_000], ["start", "a", "ls"], ["wait", 1_200], ["done", "a", "a.txt"], ["count", 35_000], ["wait", 1_200], ["count", 41_000], ["text", "Done."], ["wait", 1_500]));
		const all = new Set<string>();
		await eventually("the bar follows AGY", async () => (all.add((await seen(w)).bars.join("|")), [...all]), (bars) => bars.includes("41K/512K"));
		// The scripted AGY adds 150 with its step, milliseconds after the first count, so the page shows 29K only now and then.
		assert.deepEqual([...all].filter((each) => each.endsWith("/512K") && each !== "29K/512K"), ["29.2K/512K", "35K/512K", "41K/512K"]);
		await s.ends();
		const { first, wide, fill } = await seen(w);
		// The prompt box hides the figures this one stands before.
		assert.deepEqual([promptBox || first, wide, fill, await heights()], [true, false, "neutral", before]);
		const name = `94-context-${promptBox ? "prompt-box" : "roam"}`;
		for (const [form, size] of [["desktop", DESKTOP], ["phone", PHONE]] as const) {
			await w.browser.size(size);
			await w.open(s.path);
			await shows(w, "41K/512K");
			assert.equal((await seen(w)).wide, false);
			await w.browser.evaluate(`document.querySelector("[data-agy-context]").click()`);
			await w.browser.wait(`!!document.querySelector("[data-agy-context-detail]")`);
			assert.deepEqual(await w.browser.evaluate(`[...document.querySelector("[data-agy-context-detail]").children].map((each) => each.innerText)`), ["AGY's context", "41K of 512K tokens", "AGY shortens the chat by itself at 512K."]);
			assert.equal(await w.browser.evaluate(`!!document.querySelector("[data-agy-context][data-agy-compacts]")`), true);
			await w.shots(`${name}-${form}`);
		}
		// The prompt box takes "/" over from Roam's prompt templates, and Roam says so twice at each load.
		assert.deepEqual(w.browser.errors.map((each) => each.replace(/^.*?chord page: /, "")), Array(promptBox ? 6 : 0).fill("Object { kind: host, error: Object }"));
	});

it("95 context: yellow, red and past the limit, and AGY still gets every message", T, async () => {
	const { s, w } = await opened({ promptBox: true });
	let ends = 0;
	for (const [tokens, words, fill] of [[440_000, "440K/512K", "warning"], [500_000, "500K/512K", "negative"], [530_000, "530K/512K", "negative"]] as const) {
		await s.send(holding(tokens));
		await s.ends(++ends);
		await shows(w, words);
		assert.equal((await seen(w)).fill, fill);
		await w.shots(`95-context-${tokens / 1_000}K`);
	}
	assert.equal(s.got().length, 3);
	assert.equal((await s.entries()).filter(({ head }) => head !== undefined).length, 0, "Roam shortened the chat");
});

it("96 context: the same after a restart, and when AGY says nothing or nonsense", T, async () => {
	const { s, roam } = await opened();
	await s.send(holding(40_000));
	await s.ends();
	await w!.close();
	w = undefined;
	await roam.restart();
	w = await look(s);
	await shows(w, "40K/512K");
	let ends = 1;
	for (const odd of [0, -5, 1.5, "many", null]) {
		await s.send(play(["count", odd as never], ["text", "Ok."]));
		await s.ends(++ends);
		await shows(w, "40K/512K");
	}
});

it("97 context: another model gets Roam's own figure, the whole chat and its full length to answer", T, async () => {
	const { s, w } = await opened();
	await s.send(holding(200_000, "An older answer with quite a few words in it. ".repeat(2_400)));
	await s.ends();
	await shows(w, "200K/512K");
	await s.pickOther();
	await roams(w, "with another model picked");
	await s.pickAgy();
	await shows(w, "200K/512K");
	await s.pickOther();
	for (const words of ["and you?", "and again?"]) {
		await s.send(words);
		await eventually(words, s.requests, (all) => JSON.stringify(all.at(-1)?.messages ?? "").includes(words));
		await s.rests();
	}
	assert.equal((await s.entries()).filter(({ head }) => head !== undefined).length, 0, "Roam shortened the chat");
	const messages = s.requests().at(-1)!.messages as unknown as { role: string; api?: string; usage: { totalTokens: number } }[];
	assert.ok(JSON.stringify(messages).includes("An older answer"));
	const may = (all: unknown) => clampMaxTokensToContext({ contextWindow: 200_000 } as never, { messages: all } as never, 64_000);
	const withCount = messages.map((each) => (each.api === AGY_API ? { ...each, usage: { ...each.usage, totalTokens: 200_000 } } : each));
	assert.deepEqual([may(messages), may(withCount.filter(({ role, api }) => role !== "assistant" || api === AGY_API))], [64_000, 1]);
	await s.pickAgy();
	await pause(800);
	await roams(w, "where AGY can't go on");
	await s.send("hello AGY?");
	await eventually("AGY refuses", s.rows, (rows) => rows.at(-1)!.startsWith("line:"));
	await s.rests();
	await w.open(s.path);
	await drawn(w);
	await pause(800);
	await roams(w, "after AGY refused");
	assert.deepEqual(w.browser.errors, []);
});

it("98 context: no count where AGY couldn't start, isn't signed in, or was lost", T, async () => {
	const { s, roam } = await opened();
	const again = async () => {
		await w!.close();
		w = undefined;
		await roam.restart();
		w = await look(s);
	};
	await s.send(holding(40_000));
	await s.ends();
	await again();
	await shows(w!, "40K/512K");
	s.set("broken");
	await s.send("hello?");
	await roams(w!, "after AGY couldn't start");
	s.unset("broken");
	await s.send(holding(42_000));
	await s.ends(2);
	await shows(w!, "42K/512K");
	await again();
	s.set("mode", "signin-fails");
	await s.send("hello?");
	await roams(w!, "after AGY wasn't signed in");
	s.set("mode");
	await s.send(holding(43_000));
	await s.ends(3);
	await shows(w!, "43K/512K");
	await s.send("[exit]");
	await s.ends(4);
	await roams(w!, "after AGY was lost");
	assert.deepEqual(w!.browser.errors, []);
});

/** What a chat with these rows holds. The newest row comes last. */
async function heldIn(...rows: readonly object[]) {
	const all = rows.map((row, nth) => ({ conversationId: 1, id: nth + 1, ...row }) as unknown as EntryRecord).toReversed();
	let reads = 0;
	const entries = async (_query: unknown, size: number, from = 0) => (reads++, { items: all.slice(from, from + size), next: from + size < all.length ? from + size : undefined });
	const durable = { conversation: async () => ({ entries }), snapshot: async () => undefined };
	const holds = await new Stored(1 as ConversationId, { harness: () => ({ durable }) } as unknown as Worker, () => []).holds(context);
	return { used: holds?.used, reads };
}
const SENT = { kind: SentEntry.kind, data: { turn: "t", messages: [], model: "m", effort: null, own: false } };
const ended = (used?: number, state = "finished") => ({ kind: OutcomeEntry.kind, data: { turn: "t", state, reason: null, ...(used === undefined ? {} : { holds: { used, size: 1_048_576, model: "m", provider: "p" } }) } });
const refusal = (reason: RefusalReason) => ({ kind: RefusedEntry.kind, data: { messages: [], submissions: [], reason, about: [] } });
const answer = (api: string) => ({ kind: "pi.message", model: [{ role: "assistant", api, content: [] }] });
const MINE = { kind: "pi.message", model: [{ role: "user", content: "hello" }] };

it("98 context: what the stored chat says AGY holds", async () => {
	const turn = [MINE, SENT, answer(AGY_API), ended(40_000)];
	const line = { kind: LineEntry.kind, data: { turn: "t", reason: "stop" } };
	const cases: [string, number | undefined, readonly object[]][] = [
		["nothing yet", undefined, [MINE]],
		["its last turn", 40_000, turn],
		["the newest of two", 50_000, [...turn, MINE, SENT, answer(AGY_API), ended(50_000)]],
		["a turn he stopped", 45_000, [...turn, MINE, SENT, ended(45_000, "stopped")]],
		["a message it refused, and a new one", 40_000, [...turn, line, refusal("command"), MINE]],
		["more than a page of messages since", 40_000, [...turn, ...Array(250).fill(MINE)]],
		["a turn from before counts were stored", undefined, [...turn, MINE, SENT, ended()]],
		["cut off: sent, and no outcome", undefined, [...turn, MINE, SENT]],
		["lost", undefined, [...turn, MINE, SENT, ended(45_000, "unknown")]],
		...(["noStart", "signIn", "machine"] as const).map((reason): [string, undefined, readonly object[]] => [reason, undefined, [...turn, MINE, refusal(reason)]]),
		["another model answered", undefined, [...turn, MINE, answer("faux")]],
		["a fork shows its parent's turn", undefined, [...turn.map((row) => ({ ...row, conversationId: 2 })), MINE]],
	];
	for (const [what, expected, rows] of cases) assert.equal((await heldIn(...rows)).used, expected, what);
	assert.equal((await heldIn(...Array(1_000).fill({ ...MINE, conversationId: 2 }), MINE)).reads, 2, "a fork of a long chat reads on through its parent");
});

/** The newest outcome stores this count. */
const saved = (chat: Alone) => chat.last(OutcomeEntry.kind)?.holds?.used;

it("98 context: another model's run keeps the old count away until it's over", T, async () => {
	const chat = new Alone();
	await chat.agy(holding(40_000));
	assert.deepEqual([chat.used, saved(chat)], [40_000, 40_000]);
	await chat.restart();
	let go = () => {};
	chat.held = new Promise((done) => {
		go = done;
	});
	const reads = chat.chat.remember();
	chat.picked = "other";
	assert.equal(await chat.asks("and you?"), true);
	go();
	await reads;
	assert.equal(chat.used, undefined, "a read that was out came back with it");
	await chat.chat.remember();
	assert.equal(chat.used, undefined, "a page opened meanwhile");
	chat.ends();
	await pause(50);
	assert.equal(chat.used, 40_000, "the other model gave no answer, so AGY can go on");
	await chat.asks("and now?");
	assert.equal(chat.used, undefined, "at once, when another model is asked");
	chat.ends("faux");
	await pause(50);
	assert.equal(chat.used, undefined, "once another model has answered");
	await chat.chat.end();
});

it("99 context: a model that holds less than his compact point, also after a restart", T, async () => {
	settings();
	const chat = new Alone();
	await chat.agy(play(["text", "Ok."], ["count", 40_000, 200_000], ["wait", 200]));
	const expected = { used: 40_000, limit: 200_000, size: 200_000, provider: "agy" };
	assert.deepEqual(chat.chat.context, expected);
	await chat.restart();
	await chat.chat.remember();
	assert.deepEqual(chat.chat.context, expected);
	await chat.chat.end();
});

it("98 context: AGY opened while the saved count is read", T, async () => {
	const chat = new Alone();
	await chat.agy(holding(40_000));
	await chat.restart();
	let go = () => {};
	chat.held = new Promise((done) => {
		go = done;
	});
	const reads = chat.chat.remember();
	await chat.agy(holding(50_000));
	go();
	await reads;
	assert.equal(chat.used, 50_000);
	await chat.chat.end();
});

it("98 context: another machine, a message stopped at once, and AGY's own work that nobody sees", T, async () => {
	const chat = new Alone();
	await chat.agy(holding(40_000));
	chat.machine = "build box";
	await chat.agy("hello?");
	assert.deepEqual([chat.last(RefusedEntry.kind)?.reason, chat.used], ["machine", undefined]);
	chat.machine = "node:local";
	await chat.agy(holding(41_000));
	const stop = new AbortController();
	chat.onSent = () => stop.abort();
	await chat.agy(holding(99_000), stop.signal);
	chat.onSent = () => {};
	assert.deepEqual([chat.last(OutcomeEntry.kind)?.state, saved(chat)], ["stopped", 41_000]);
	await chat.restart();
	await chat.chat.remember();
	assert.equal(chat.used, 41_000);
	chat.deaf = true;
	await chat.agy(play(["text", "Ok."], ["count", 42_000], ["wait", 50], ["end"], ["wait", 300], ["text", "On my own."], ["wait", 500]));
	assert.equal(chat.used, 42_000);
	await eventually("the lost work is stored", () => chat.last(OutcomeEntry.kind), (end) => end?.state === "unknown");
	await eventually("no count after it", () => chat.used ?? "none", (used) => used === "none");
	await chat.chat.end();
});

it("99 context: the limit is Tom's compact point, and no project's", async () => {
	mkdirSync(join(process.cwd(), ".pi"), { recursive: true });
	writeFileSync(join(process.cwd(), ".pi/settings.json"), JSON.stringify({ agyCompactAt: { "agy-harness": "7k" } }));
	const SIZE = 1_048_576;
	const cases: [unknown, number, number][] = [
		[{ "agy-harness": "512k" }, 512_000, 512_000],
		[{ "agy-harness": "512k", "agy-harness/gemini-helium": "300k" }, 512_000, 300_000],
		[{}, SIZE, SIZE],
		[{ "agy-harness": "soon" }, SIZE, SIZE],
		[{ "agy-harness": "2m" }, SIZE, SIZE],
		["512k", SIZE, SIZE],
	];
	for (const [set, neon, helium] of cases) {
		settings(set);
		assert.deepEqual([limitOf("gemini-4-neon", SIZE), limitOf("gemini-helium", SIZE)], [neon, helium], JSON.stringify(set));
	}
	settings();
	assert.equal(limitOf("claude-sonnet", 200_000), 200_000, "a model that holds less than his point");
});

it("99 context: without his compact point it doesn't say where AGY shortens a chat, and a changed one shows with the next count", T, async () => {
	const { s, w } = await opened();
	settings({});
	await s.send(holding(40_000));
	await s.ends();
	await shows(w, "40K/1M");
	await w.browser.evaluate(`document.querySelector("[data-agy-context]").click()`);
	await w.browser.wait(`!!document.querySelector("[data-agy-context-detail]")`);
	assert.deepEqual(await w.browser.evaluate(`[...document.querySelector("[data-agy-context-detail]").children].map((each) => each.innerText)`), ["AGY's context", "40K of 1M tokens"]);
	assert.equal(await w.browser.evaluate(`!!document.querySelector("[data-agy-context][data-agy-compacts]")`), false);
	settings({ "agy-harness": "256k" });
	await s.send(holding(41_000));
	await s.ends(2);
	await shows(w, "41K/256K");
});

for (const [name, ...edit] of [
	["with an error in AGY's", "	const { used, limit, size } = context;\n", "	const { used, limit, size } = context;\n	if (t) throw new Error(\"broken on purpose\");\n"],
	["when the row under the box has another name", '?.closest("[data-composer-below]")?.previousElementSibling?.querySelector("[data-composer-figures]")', '?.closest("[data-gone]")?.previousElementSibling?.querySelector("[data-composer-figures]")'],
	["when the figures have another name", 'querySelector("[data-composer-figures]")', 'querySelector("[data-gone]")'],
	["when the context figure has another name", `querySelector('[data-figure="context"]:not([data-agy-context])')`, `querySelector("[data-gone]")`],
] as const)
	it(`100 context: Roam's own figure ${name}`, T, async () => {
		const { s, w } = await opened({ edits: [["web.tsx", ...edit]] });
		await s.send(holding(50_000, "Still here."));
		await s.ends();
		await w.sees("Still here.");
		await pause(500);
		await roams(w, name);
	});

it("101 context: a page that asks for another version of the feed shows neither count, and the chat works", T, async () => {
	const { s, w } = await opened({ edits: [["contract.ts", "	version: 3,\n", '	version: typeof document === "undefined" ? 3 : 2,\n']] });
	await s.send(play(...sends("a", "File Reader"), ["text", "Still here."], ["count", 50_000], ["wait", 1_500]));
	await w.sees("Still here.");
	await pause(500);
	await roams(w, "on an old page");
	assert.equal(await w.browser.evaluate(`document.querySelectorAll("[data-agy-subagents]").length`), 0);
	await s.ends();
});

it("101 context: each chat its own, and a new one Roam's", T, async () => {
	const { s, w, roam } = await opened();
	await roams(w, "before AGY answered");
	await s.send(holding(50_000));
	await s.ends();
	await shows(w, "50K/512K");
	const other = await roam.session();
	await w.open(other.path);
	await drawn(w);
	await pause(700);
	await roams(w, "in a new chat");
	await other.send(holding(90_000));
	await other.ends();
	await shows(w, "90K/512K");
	await w.open(s.path);
	await shows(w, "50K/512K");
	assert.deepEqual(w.browser.errors, []);
});

const NAMED = `(() => { const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true }); const named = { "gray, light": [92, 92, 92], "gray, dark": [176, 176, 176], "violet, light": [129, 91, 210], "violet, dark": [152, 125, 222] }; return (color) => { pen.fillStyle = color; pen.fillRect(0, 0, 1, 1); const got = [...pen.getImageData(0, 0, 1, 1).data]; return Object.keys(named).find((name) => named[name].every((part, i) => Math.abs(part - got[i]) <= 3)) ?? got.join(" "); }; })()`;
// The prompt box measures what has room on that line.
it("119 where: AGY's count has its place beside the button that says where the chat works", T, async () => {
	const { s, w } = await opened({ promptBox: true, list: true });
	await w.browser.wait(`!!document.querySelector("[data-rbf-where]")`);
	const at = async (width: number) => {
		await w.browser.evaluate(`(document.querySelector("[data-composer]").style.cssText += ";inline-size:${width}px;max-inline-size:none;min-inline-size:0;box-sizing:border-box", 1)`);
		await pause(150);
		return (await w.browser.evaluate(`(() => {
			const line = document.querySelector("[data-composer-footer]"), edge = line.getBoundingClientRect();
			const seen = (at) => [...line.querySelectorAll(at)].find((e) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 0);
			const parts = { where: seen("[data-rbf-where]"), ring: seen("[data-agy-context]"), roams: seen('[data-figure="context"]:not([data-agy-context])'), model: seen("[data-providers-model-trigger]"), keys: seen("[data-rbf-keys]") };
			const places = Object.values(parts).filter((e) => e !== undefined).map((e) => e.getBoundingClientRect()).sort((a, b) => a.left - b.left);
			return { has: Object.keys(parts).filter((name) => parts[name]).join(" "), fits: places.every((r, i) => r.left >= edge.left - 1 && r.right <= edge.right + 1 && (i === 0 || r.left >= places[i - 1].right - 0.5)) };
		})()`)) as { has: string; fits: boolean };
	};
	await w.browser.evaluate(`(window.testWhere = { words: [{ text: "a-shop-with-a-long-name · ", drops: true }, { text: "a-worktree-with-a-name-as-long" }], machine: false }, dispatchEvent(new Event("test-where")), 1)`);
	let ends = 0;
	for (const [tokens, narrow] of [[200_000, "where model"], [440_000, "where ring"]] as const) {
		await s.send(holding(tokens));
		await s.ends(++ends);
		await eventually("AGY's ring", () => w.browser.evaluate(`document.querySelector("[data-agy-context]")?.getAttribute("data-rbf-ring")`), (ring) => ring === (tokens < 409_600 ? "far" : "near"));
		const seen: string[] = [];
		for (const width of [900, 600, 400, 280]) {
			const { has, fits } = await at(width);
			assert.ok(fits, `${tokens} tokens, ${width} px: ${has}`);
			seen.push(has);
			await w.shots(`119-where-${tokens / 1_000}K-${width}`);
		}
		assert.deepEqual([seen[0], seen[3]], ["where ring model", "where"]);
		assert.ok(seen.every((has) => ["where ring model", narrow, "where"].includes(has)), seen.join(" · "));
	}
	await s.send(play(["wait", 20_000], ["text", "Ok."]));
	await w.browser.type("[data-composer-field] [data-message]", "more");
	await w.browser.wait(`!!document.querySelector("[data-rbf-keys]")`);
	for (const width of [900, 600, 400]) assert.deepEqual(await at(width), { has: "where keys", fits: true }, `beside the send keys, ${width} px`);
});

it("119 ring: AGY's count is the one ring, and Roam's after a switch", T, async () => {
	const { s, w } = await opened({ promptBox: true });
	const now = () => w.browser.evaluate(`(() => {
		const all = [...document.querySelectorAll('[data-composer-footer] [data-figure="context"]')].filter((e) => e.checkVisibility({ visibilityProperty: true }));
		return { agys: all.map((e) => e.hasAttribute("data-agy-context")), says: all.map((e) => e.getAttribute("data-rbf-tip")), ring: all.map((e) => e.getAttribute("data-rbf-ring")), color: all.map((e) => (${NAMED})(/conic-gradient\\((.*?\\)) [\\d.]+%/.exec(getComputedStyle(e.querySelector("[aria-valuenow] > span")).backgroundImage)?.[1])), cost: document.querySelector('[data-composer-footer] [data-figure="cost"]').checkVisibility() };
	})()`) as Promise<{ agys: boolean[]; says: string[]; ring: string[]; color: string[]; cost: boolean }>;
	let ends = 0;
	for (const [tokens, says] of [[200_000, "39% used, 200K"], [440_000, "85% used, 440K"], [500_000, "97% used, 500K"], [530_000, "100% used, 512K"]] as const) {
		await s.send(holding(tokens));
		await s.ends(++ends);
		const got = await eventually("the ring", now, (each) => each.says[0]?.startsWith(`Context: ${says}`) === true);
		assert.deepEqual([got.agys, got.ring, got.cost], [[true], [tokens < 409_600 ? "far" : "near"], false]);
		assert.ok(got.color[0]!.startsWith(tokens < 409_600 ? "gray" : "violet"), got.color[0]);
		await w.shots(`119-${tokens / 1_000}K`);
	}
	await w.browser.evaluate(`document.querySelector("[data-agy-context]").click()`);
	await w.browser.wait(`!!document.querySelector("[data-agy-context-detail]")`);
	assert.match((await now()).says[0]!, / before it compacts$/);
	await w.browser.evaluate(`document.querySelector("[data-agy-context]").click()`);
	await s.pickOther();
	const other = await eventually("Roam's own ring", now, (each) => each.agys.length === 1 && each.agys[0] === false);
	assert.deepEqual(other.agys, [false]);
	await w.shots("119-other");
});
