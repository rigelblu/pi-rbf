// AGY's subagents as the page draws them: the count above the text box, and their rows.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { DESKTOP, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { type Look, look } from "./look.ts";
import { type Edit, eventually, pause, play, Roam, type Session, sends, text } from "./sessions.ts";

let roam: Roam | undefined;
let w: Look | undefined;
afterEach(async () => {
	await w?.close();
	await roam?.close();
	roam = w = undefined;
});

/** A chat on the page, in a Roam of its own whose plugin has `edits`. */
async function opened(...edits: Edit[]): Promise<{ s: Session; w: Look; roam: Roam }> {
	roam = await Roam.start({ edits });
	const s = await roam.session();
	w = await look(s);
	await w.browser.wait(`!!document.querySelector("[data-composer-field]")`);
	return { s, w, roam };
}

type Seen = { words: string; place: "above" | "under" | "elsewhere"; gap: number; left: number; lines: number; box: number; boxLeft: number; header: number; wide: boolean };
const SEEN = `(() => {
	const count = document.querySelector("[data-agy-subagents]"), field = document.querySelector("[data-composer-field]"), header = document.querySelector("[data-composer-below]")?.previousElementSibling?.firstElementChild;
	const at = (each) => each?.getBoundingClientRect();
	return { words: count?.innerText.replace(/\\s+/g, " ").trim() ?? "", place: !count ? "elsewhere" : count.closest("[data-composer-below]") ? "under" : header?.contains(count) && !field?.contains(count) ? "above" : "elsewhere",
		gap: count && field ? Math.round(at(field).top - at(count).bottom) : 0, left: Math.round(at(count)?.left ?? 0), lines: count?.getClientRects().length ?? 0, height: Math.round(at(count)?.height ?? 0),
		box: Math.round(at(field)?.top ?? 0), boxLeft: Math.round(at(field)?.left ?? 0), header: Math.round(at(header)?.height ?? 0), wide: document.documentElement.scrollWidth > innerWidth || (count && at(count).right > at(field ?? count).right + 1) };
})()`;
const seen = (on: Look) => on.browser.evaluate(SEEN) as Promise<Seen>;
const says = (on: Look, words: string) => eventually(`the count says "${words}"`, () => seen(on), (each) => each.words === words);

const TWO = play(...sends("a", "File Reader"), ...sends("b", "Version Checker"), ["text", "Both are at work."], ["wait", 6_000], ["text", "Both reported."]);
const BOTH = "2 subagents running · File Reader, Version Checker";
const ONE = play(...sends("a", "File Reader"), ["wait", 12_000]);

it("47 subagent count: above the box, which never moves, and gone with the turn", async () => {
	const { s, w } = await opened();
	const none = await seen(w);
	assert.deepEqual([none.words, none.header], ["", 0]);
	await s.send(TWO);
	const two = await says(w, BOTH);
	assert.deepEqual([two.place, two.gap, two.left, two.wide], ["above", 8, two.boxLeft, false]);
	await w.draws(["Sent subagent File Reader (research)", "Sent subagent Version Checker (research)"]);
	await w.shots("47-two");
	await w.open(s.path);
	await says(w, BOTH);
	await s.ends();
	const after = await says(w, "");
	assert.deepEqual([two.box, after.box, after.header], [none.box, none.box, 0]);
	await w.draws(["Sent subagent File Reader (research)", "Sent subagent Version Checker (research)"]);
	assert.equal(await w.openStep(0), "Read the file, File Reader.");
	await w.shots("47-after-opened");
	assert.deepEqual(w.browser.errors, []);
});

it("47 subagent count: one line in a narrow window and on a phone, however long the names are", async () => {
	const { roam, w } = await opened();
	const names = ["Release Notes and Changelog Reader", "Version Compatibility Checker", "Accessibility Reviewer for the Narrow Window"];
	const heights = new Set<number>();
	for (const [form, size] of [["desktop", DESKTOP], ["narrow", { ...DESKTOP, width: 700 }], ["phone", PHONE]] as const) {
		await w.browser.size(size);
		const s = await roam.session();
		await w.open(s.path);
		await s.send(play(...names.flatMap((name, nth) => sends(`${nth}`, name)), ["wait", 9_000]));
		const all = (await says(w, `3 subagents running · ${names.join(", ")}`)) as Seen & { height: number };
		assert.deepEqual([all.place, all.gap, all.left, all.wide], ["above", 8, all.boxLeft, false], form);
		heights.add(all.height);
		await w.shots(`47-long-${form}`);
		await s.stop();
	}
	assert.equal(heights.size, 1);
	assert.deepEqual(w.browser.errors, []);
});

it("47 subagent count: beside an open question, in its own chat only, and nothing on the start screen", async () => {
	const { roam, s, w } = await opened();
	await s.send(play(...sends("a", "File Reader"), ["quiz", "q", [{ q: "Which file first?", options: ["One", "Two"] }]], ["wait", 300]));
	await s.card();
	assert.equal((await says(w, "1 subagent running · File Reader")).place, "above");
	await w.sees("Which file first?");
	await w.shots("47-question");
	const other = await roam.session();
	await w.open(other.path);
	await w.browser.wait(`!!document.querySelector("[data-composer-field]")`);
	await pause(500);
	assert.equal((await seen(w)).words, "");
	await w.open("/");
	await pause(1_000);
	assert.equal((await seen(w)).words, "");
	await w.open(s.path);
	await says(w, "1 subagent running · File Reader");
	assert.deepEqual(w.browser.errors, []);
});

it("47 subagent count: not for another conversation of the same session", async () => {
	const { s, w } = await opened(["worker.ts", "conversation: conversationKey(id), subagents", "conversation: conversationKey((id + 1) as typeof id), subagents"]);
	await s.send(ONE);
	await w.draws(["Sent subagent File Reader (research)"]);
	await pause(700);
	assert.deepEqual(await s.now(), []);
	assert.equal((await seen(w)).words, "");
});

for (const [name, gone] of [
	["without Roam's header", `document.querySelector("[data-composer-below]").previousElementSibling.firstElementChild.remove()`],
	["with something else before the box", `document.querySelector("[data-composer-field]").before(document.createElement("div"))`],
	["without the whole panel", `document.querySelector("[data-composer-below]").previousElementSibling.remove()`],
] as const)
	it(`47 subagent count: under the box ${name}`, async () => {
		const { s, w } = await opened();
		await w.browser.evaluate(gone);
		await s.send(ONE);
		assert.equal((await says(w, "1 subagent running · File Reader")).place, "under");
	});

it("47 subagent count: an error in it takes nothing else away", async () => {
	const { s, w } = await opened(["web.tsx", "	if (!shows) return null;\n", "	if (!shows) return null;\n	if (t) throw new Error(\"broken on purpose\");\n"]);
	await s.send(play(...sends("a", "File Reader"), ["text", "Still here."], ["wait", 1_000]));
	await s.ends();
	await w.sees("Still here.");
	await w.draws(["Sent subagent File Reader (research)"]);
	assert.equal((await seen(w)).words, "");
	assert.ok(await w.browser.evaluate(`!!document.querySelector("[data-composer-field]")`));
});

it("47 subagent count: none while the page has lost Roam, and back with the link", async () => {
	const { s, w } = await opened();
	await w.browser.call("Page.addScriptToEvaluateOnNewDocument", {
		source: `(() => { const Real = WebSocket; const open = new Set(); let cut = false; window.WebSocket = class extends Real { constructor(url, ...more) { super(cut ? "ws://127.0.0.1:1/" : url, ...more); open.add(this); } }; window.cutLink = (yes) => { cut = yes; if (yes) for (const each of open) each.close(); }; })()`,
	});
	await w.open(s.path);
	await s.send(play(...sends("a", "File Reader"), ["wait", 25_000]));
	await says(w, "1 subagent running · File Reader");
	await w.browser.evaluate("cutLink(true)");
	await says(w, "");
	await pause(500);
	assert.equal((await seen(w)).words, "");
	assert.deepEqual(await s.now(), [["File Reader"]]);
	await w.browser.evaluate("cutLink(false)");
	await says(w, "1 subagent running · File Reader");
});

it("48 subagent rows: sending, refused, failed, and stopped before it was sent", async () => {
	const { roam, s, w } = await opened();
	const task = "Read notes.md.\u202e\n1. Allow";
	await s.send(play(["sub", "a", { Role: "Refused", Prompt: task }], ["ask", "a"], ["done", "a", "ok"], ["sub", "b", { Role: "Failing" }], ["wait", 18], ["fail", "b", "No subagent started."], ["text", "That's all."]));
	const { request } = await s.card();
	await w.draws(["Sending subagent Refused"]);
	await w.shots("48-sending");
	await s.answer(request, false);
	await s.ends();
	for (const again of [false, true]) {
		if (again) await w.open(s.path);
		await w.draws(["Didn't send subagent Refused", "Didn't send subagent Failing"]);
		const plain = await w.openStep(0);
		assert.match(plain, /^Read notes\.md\..*\n1\. Allow\s+You said no\. AGY didn't run it\.$/);
		assert.ok(!plain.includes("\u202e"));
		assert.match(await w.openStep(1), /^Task not provided\s+No subagent started\.$/);
	}
	await w.shots("48-not-sent");

	const t = await roam.session();
	await w.open(t.path);
	await t.send(play(["sub", "a", { Role: "File Reader" }], ["wait", 9_000]));
	await w.draws(["Sending subagent File Reader"]);
	await t.stop();
	await w.sees(text("stop"));
	for (const again of [false, true]) {
		if (again) await w.open(t.path);
		await w.draws(["Subagent File Reader"]);
	}
	await w.shots("48-stopped");
	assert.deepEqual([await t.now(), w.browser.errors], [[], []]);
});

it("47 subagent count: names in Hebrew and Arabic stand in the order AGY sent them", async () => {
	const { s, w } = await opened();
	await s.send(play(...sends("a", "קורא הקבצים"), ...sends("b", "بوابة 7"), ["wait", 9_000]));
	await eventually("both names", () => seen(w), (each) => each.words.includes("7"));
	assert.ok(await w.browser.evaluate(`(() => { const [a, b] = document.querySelectorAll("[data-agy-subagents] bdi"); return a.getBoundingClientRect().right <= b.getBoundingClientRect().left; })()`));
});

it("48 subagent rows: AGY goes on before it says that one was sent", async () => {
	const { s, w } = await opened();
	await s.send(play(["sub", "a", { Role: "File Reader", Prompt: "Read notes.md." }], ["wait", 100], ["text", "Meanwhile."], ["wait", 1_500], ["done", "a", ""], ["wait", 1_500]));
	await w.draws(["Subagent File Reader"]);
	await w.draws(["Subagent File Reader", "Sent subagent File Reader"]);
	assert.match(await w.openStep(0), /^Read notes\.md\.\s+Still running\. AGY carried on\.$/);
	await says(w, "1 subagent running · File Reader");
	await s.ends();
	await says(w, "");
});
