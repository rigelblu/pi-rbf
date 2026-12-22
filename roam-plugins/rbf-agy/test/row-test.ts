// AGY's steps as the page draws them, each way they can end.
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, it } from "node:test";
import { DESKTOP, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { type Look, look } from "./look.ts";
import { play, Roam, text } from "./sessions.ts";

let roam: Roam;
let w: Look;
// Not `before`: it also runs in a file where no test has the name asked for, and then nothing closes Roam.
beforeEach(async () => {
	roam ??= await Roam.start();
});
afterEach(async () => {
	await w?.close();
});
after(() => roam?.close());

/** Every state in one picture. */
const TALL = { ...DESKTOP, height: 1_700 };

it("11 steps: the page's words for each way a step ends, live and reopened", async () => {
	const s = await roam.session();
	w = await look(s);
	await w.browser.size(TALL);
	await s.send(
		play(
			["think", "They want every kind of step. I'll go one by one."],
			["text", "Here is one of each."],
			...[["start", "1", "npm test"], ["done", "1", "42 passed"], ["start", "2", "true"], ["done", "2", ""], ["start", "3", "npm run lint"], ["fail", "3", "2 problems\nexit 1"]] as const,
			...[["edit", "4", "/Users/someone/src/shop/notes.md"], ["done", "4", "ok"], ["edit", "5", "/etc/hosts"], ["fail", "5", "EACCES"]] as const,
			...[["other", "6", "Search the web for pnpm"], ["done", "6", "3 hits"], ["other", "7", "Open a page"], ["fail", "7", "404"]] as const,
			...[["start", "8", "rm -rf dist"], ["ask", "8"], ["fail", "8", "denied"], ["edit", "9", "/tmp/a.txt"], ["ask", "9"], ["fail", "9", "denied"], ["other", "10", "Read my mail"], ["ask", "10"], ["fail", "10", "denied"]] as const,
			["text", "That's all."],
		),
	);
	for (let nth = 0; nth < 3; nth++) await s.answer((await s.card()).request, false);
	await s.ends();
	const expected: [string, string][] = [
		["Ran npm test", "42 passed"],
		["Ran true", "No output"],
		["Ran npm run lint · Failed", "2 problems\nexit 1"],
		["Edited notes.md", "/Users/someone/src/shop/notes.md\nok"],
		["Edited hosts · Failed", "/etc/hosts\nEACCES"],
		["Search the web for pnpm", "3 hits"],
		["Open a page · Failed", "404"],
		["Didn't run rm -rf dist", "You said no. AGY didn't run it."],
		["Didn't edit a.txt", "/tmp/a.txt\nYou said no. AGY didn't change it."],
		["Didn't run Read my mail", "You said no. AGY didn't run it."],
	];
	for (const seen of ["live", "reopened"]) {
		await w.draws(expected.map(([line]) => line));
		await w.shots(`11-steps-closed-${seen}`);
		for (const [nth, [, output]] of expected.entries()) assert.equal((await w.openStep(nth)).replace(/\n+/g, "\n"), output);
		await w.shots(`11-steps-opened-${seen}`);
		assert.deepEqual(w.browser.errors, []);
		await w.open(s.path);
	}
});

it("11 steps: the page while a step runs, when AGY goes on without it, and when AGY goes away", async () => {
	const s = await roam.session();
	w = await look(s);
	await s.send(play(["think", "The build comes first."], ["start", "1", "make"], ["wait", 2_500], ["done", "1", "built"], ["edit", "2", "/tmp/notes.md"], ["wait", 2_500], ["done", "2", "ok"], ["other", "3", "Search the web"], ["wait", 2_500], ["text", "Meanwhile."], ["wait", 1_500], ["done", "3", "3 hits"], ["start", "4", "sleep 9"], ["wait", 9_000]));
	await w.draws(["Running make"]);
	await w.shots("11-steps-running-command");
	await w.draws(["Ran make", "Editing notes.md"]);
	await w.shots("11-steps-running-edit");
	await w.draws(["Ran make", "Edited notes.md", "Search the web"]);
	await w.shots("11-steps-running-other");
	await w.draws(["Ran make", "Edited notes.md", "Started Search the web", "Search the web", "Running sleep 9"]);
	process.kill(s.pids().at(-1)!);
	await w.sees(text("lost"));
	for (const seen of ["live", "reopened"]) {
		await w.draws(["Ran make", "Edited notes.md", "Started Search the web", "Search the web", "Started sleep 9"]);
		assert.equal(await w.openStep(2), "Still running. AGY carried on.");
		assert.equal(await w.openStep(4), "Not known if it finished.");
		await w.shots(`11-steps-started-${seen}`);
		assert.deepEqual(w.browser.errors, []);
		await w.open(s.path);
	}
});

it("11 steps: the page says how much of a long output is left out", async () => {
	const s = await roam.session();
	w = await look(s);
	await s.send("[big]");
	await s.ends();
	for (const seen of ["live", "reopened"]) {
		await w.draws(["Ran yes"]);
		assert.match(await w.openStep(0), /\[522 KB left out\]\s+x{100}/);
		await w.shots(`11-steps-left-out-${seen}`);
		await w.open(s.path);
	}
	assert.deepEqual(w.browser.errors, []);
});

it("11 steps: the page after Stop cut a step off", async () => {
	const s = await roam.session();
	w = await look(s);
	await s.send(play(["start", "a", "make"], ["wait", 9_000]));
	await w.draws(["Running make"]);
	await s.stop();
	await w.sees(text("stop"));
	for (const seen of ["live", "reopened"]) {
		await w.draws(["make"]);
		await w.shots(`11-steps-cut-off-${seen}`);
		assert.deepEqual(w.browser.errors, []);
		await w.open(s.path);
		await w.sees(text("stop"));
	}
});

it("26 left running: the first row says Started, and the output comes under AGY continued on its own", async () => {
	const s = await roam.session();
	w = await look(s);
	await s.send(play(["start", "a", "npm test"], ["text", "The tests take a while."], ["end", "end_turn"], ["wait", 1_500], ["done", "a", "42 passed"], ["text", "All passed."]));
	await w.draws(["Started npm test"]);
	await s.ends(2);
	for (const seen of ["live", "reopened"]) {
		await w.inOrder("Started npm test", "The tests take a while.", text("wake"), "Ran npm test", "All passed.");
		assert.deepEqual([await w.openStep(0), await w.openStep(1)], ["Still running. AGY carried on.", "42 passed"]);
		await w.shots(`26-left-running-${seen}`);
		assert.deepEqual(w.browser.errors, []);
		await w.open(s.path);
	}
});

const LONG = `cd web && npm ci --no-audit && ${"npx vitest run --no-color --reporter=verbose src/checkout/totals.test.ts && ".repeat(4)}echo "the last word"`;
it("11 steps: a long command is one line, whole when it's opened, also on a phone", async () => {
	const s = await roam.session();
	const output = [...Array(40).keys()].map((nth) => `${nth + 1} ✓ src/checkout/totals.test.ts > totals > adds the tax of each country the shop sells to, and rounds it once at the end`);
	const parts = (words: string) => words.split(/\n+/);

	await s.send(play(["think", "I'll build the shop."], ["text", "I'll build it, then run the tests."], ["start", "a", LONG], ["done", "a", output.join("\n")], ["start", "b", "cd web\nls"], ["done", "b", "src"], ["text", "All good."]));
	await s.ends();
	w = await look(s);
	const MORE = `[...${w.under(0)}.querySelectorAll("button")].at(-1)`;
	const FOLDED = `${MORE}.getAttribute("aria-expanded")`;
	for (const [form, viewport] of [["desktop", DESKTOP], ["narrow", { ...DESKTOP, width: 700 }], ["phone", PHONE]] as const) {
		await w.browser.size(viewport);
		await w.open(s.path);
		await w.sees("All good.");
		await w.shots(`11-long-closed-${form}`);
		assert.ok(((await w.browser.evaluate(`${w.line(0)}.getBoundingClientRect().left + parseFloat(getComputedStyle(${w.line(0)}, "::before").left)`)) as number) >= 0, "a step's fill leaves the window");
		const height = (nth: number) => w.browser.evaluate(`${w.line(nth)}.getBoundingClientRect().height`);
		assert.equal(await height(0), await height(1));
		assert.equal(await w.openStep(1), "cd web\nls\n\nsrc");
		assert.deepEqual(parts(await w.openStep(0)), [LONG, ...output.slice(-12), "Show more"]);
		assert.equal(await w.browser.evaluate(FOLDED), "false");
		assert.equal(await w.browser.evaluate(`[...document.querySelectorAll("*")].filter((each) => ${w.under(0)}.contains(each) && each.scrollWidth > each.clientWidth + 1 && getComputedStyle(each).display !== "inline").length`), 0);
		await w.browser.evaluate(`${w.line(0)}.scrollIntoView()`);
		await w.shots(`11-long-opened-${form}`);
		await w.browser.evaluate(`${MORE}.focus({ focusVisible: true })`);
		await w.browser.enter();
		assert.deepEqual(parts(await w.opened(0)), [LONG, ...output, "Show less"]);
		assert.equal(await w.browser.evaluate(FOLDED), "true");
		await w.browser.evaluate(`${MORE}.scrollIntoView({ block: "center" })`);
		await w.shots(`11-long-all-${form}`);
		await w.browser.enter();
		assert.equal(parts(await w.opened(0)).length, 14);
	}
	assert.deepEqual(w.browser.errors, []);
});

it("11 steps: an output of 12 lines shows whole", async () => {
	const s = await roam.session();
	const output = [...Array(12).keys()].map((nth) => `line ${nth + 1}`).join("\n");
	await s.send(play(["start", "a", "ls"], ["done", "a", `${output}\n`]));
	await s.ends();
	w = await look(s);
	await w.draws(["Ran ls"]);
	assert.equal(await w.openStep(0), output);
});

it("11 steps: a step opens and closes from the keyboard", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "ls"], ["done", "a", "a.txt"]));
	await s.ends();
	w = await look(s);
	await w.draws(["Ran ls"]);
	const ARROW = `getComputedStyle([...${w.line(0)}.querySelectorAll("svg")].at(-1)).transform`;
	assert.deepEqual(await w.browser.evaluate(`[${w.line(0)}.tagName, ${w.line(0)}.tabIndex]`), ["BUTTON", 0]);
	await w.browser.evaluate(`${w.line(0)}.focus({ focusVisible: true })`);
	await w.browser.enter();
	await w.browser.wait(`!!${w.under(0)}?.innerText`);
	assert.deepEqual([await w.expanded(0), await w.opened(0)], ["true", "a.txt"]);
	await w.browser.wait(`${ARROW} === "matrix(-1, 0, 0, -1, 0, 0)"`);
	await w.shots("11-steps-keyboard");
	await w.browser.enter();
	await w.browser.wait(`${w.line(0)}.getAttribute("aria-expanded") === "false" && ${ARROW} === "none"`);
});
