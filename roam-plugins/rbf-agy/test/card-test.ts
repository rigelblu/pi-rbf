// The approval card and the refusal as Tom sees them, in the chat and in the Inbox.
import assert from "node:assert/strict";
import { after, beforeEach, it } from "node:test";
import { context, page } from "./roam.ts";
import { agyInFolders, eventually, type PlayStep, play, Roam, type Session, text } from "./sessions.ts";

let roam: Roam;
let w: Awaited<ReturnType<typeof page>>;
// Not `before`: it also runs in a file where no test has the name asked for, and then nothing closes Roam.
beforeEach(async () => {
	process.env.RBF_AGY_BIN = agyInFolders();
	w ??= await page(async (server) => void (roam = await Roam.in(server)));
});
after(() => w?.close(context));

const inbox = (request = "") => `/at/w/${roam.home}/-/~inbox${request && `/${request}`}?app=pi.coding.app`;
const buttons = () => w.browser.evaluate(`[...document.querySelectorAll("button")].filter((each) => each.checkVisibility()).map((each) => each.innerText.trim()).filter((words) => words === "Allow" || words === "Decline")`) as Promise<string[]>;

const answers = [
	["6 allow", "Allow", "allow", "answered: Allow", "Ran npm test"],
	["7 decline", "Decline", "deny", "Declined by", "Didn't run npm test"],
] as const;
for (const [scenario, button, reply, words, row] of answers) {
	for (const place of ["chat", "Inbox"]) {
		it(`${scenario}: from the ${place}`, async () => {
			const s = await roam.session();
			await s.send(play(["text", "I'll run the tests first."], ["start", "a", "npm test"], ["ask", "a"], ["done", "a", "42 passed"], ["text", "Carrying on."]));
			const { request } = await s.card();
			await w.open(place === "chat" ? s.path : inbox(request));
			await w.sees("AGY asks to run a command\nnpm test");
			await w.sees(`in ${s.folder}`);
			await w.sees("Allow");
			assert.deepEqual(await buttons(), ["Decline", "Allow"]);
			const shot = `${scenario.replace(" ", "-")}-${place}`;
			await w.shot(`${shot}-1-waiting`);
			await w.press(button);
			await s.ends();
			assert.deepEqual([s.replies(), s.got().length, await s.outcomes()], [[reply], 1, ["finished"]]);
			if (place === "Inbox") await w.open(s.path);
			for (const seen of [words, row, "Carrying on."]) await w.sees(seen);
			assert.deepEqual(await buttons(), []);
			await w.shot(`${shot}-2-answered`);
			assert.deepEqual(w.browser.errors, []);
		});
	}
}

const LONG = `cd web\nnpm ci --no-audit\n\tnpm run build\n${"npx vitest run --no-color --reporter=verbose src/checkout/totals.test.ts && ".repeat(52)}echo first\necho second\necho "the last word"`;
/** Where each word is drawn, and whether one is split over two lines. */
const drawn = (words: string) =>
	w.browser.evaluate(`(() => {
		const code = [...document.querySelectorAll("[data-agy-asks]")].find((each) => each.checkVisibility() && each.textContent.startsWith(${JSON.stringify(words.slice(0, 6))}));
		const parts = [...code.children].filter((each) => each.textContent.startsWith("--"));
		const last = code.lastElementChild.getBoundingClientRect();
		let clipped = false;
		for (let each = code; each !== null; each = each.parentElement) {
			const box = each.getBoundingClientRect();
			if (getComputedStyle(each).overflowY === "hidden" && (last.bottom > box.bottom + 1 || last.right > box.right + 1)) clipped = true;
		}
		return { words: code.textContent, split: parts.filter((each) => each.getClientRects().length !== 1 || each.getBoundingClientRect().height > 1.9 * parseFloat(getComputedStyle(each).fontSize)).length, clipped };
	})()`);

it("16 card text: a long command, whole, in the chat and in the Inbox", async () => {
	assert.ok(LONG.length > 4_000);
	const shown = { words: LONG.replace("\t", "\\u0009"), split: 0, clipped: false };
	const s = await roam.session();
	await s.send(play(["start", "a", "build"], ["ask", "a", { rawInput: { CommandLine: LONG, Reason: "The build must pass" } } as never]));
	const { request } = await s.card();
	for (const [place, path] of [
		["chat", s.path],
		["Inbox", inbox(request)],
		["Inbox-list", inbox()],
	] as const) {
		await w.open(path);
		await w.sees('Reason: "The build must pass"');
		assert.deepEqual(await drawn(LONG), shown, place);
		await w.shot(`16-long-command-${place}-top`);
		await w.browser.evaluate(`[...document.querySelectorAll("[data-agy-asks]")].findLast((each) => each.checkVisibility()).lastElementChild.scrollIntoView({ block: "center" })`);
		await w.shot(`16-long-command-${place}-end`);
	}
	await s.answer(request, false);
	await s.ends();
	assert.deepEqual(w.browser.errors, []);
});

/** The height each word or line break starts at, and how many lines it's drawn over. */
const heights = (start: string) =>
	w.browser.evaluate(`(() => {
		const code = [...document.querySelectorAll("[data-agy-asks]")].find((each) => each.checkVisibility() && each.textContent.startsWith(${JSON.stringify(start)}));
		const words = [...code.children].filter((each) => each.textContent.trim() !== "");
		const row = Math.min(...words.map((each) => each.getBoundingClientRect().height));
		return words.map((each) => ({ word: each.textContent, top: Math.round(each.getBoundingClientRect().top), rows: Math.round(each.getBoundingClientRect().height / row) }));
	})()`) as Promise<{ word: string; top: number; rows: number }[]>;

it("16 card text: six lines draw as six, and a flag at the end of a line moves down whole", async () => {
	const six = ["cd web", "npm ci", "npm run lint", "npm run build", "npm test", "echo done"];
	// Line after line gets longer, so in some the flag comes where the card ends.
	const flags = Array.from({ length: 40 }, (_, nth) => `${"npm ".repeat(nth)}ci --no-audit`);
	const s = await roam.session();
	await s.send(play(["start", "a", "six"], ["ask", "a", { rawInput: { CommandLine: six.join("\n") } } as never], ["start", "b", "flags"], ["ask", "b", { rawInput: { CommandLine: flags.join("\n") } } as never]));
	const places = (request: string) => [["chat", s.path], ["Inbox", inbox(request)]] as const;
	const first = await s.card();
	for (const [place, path] of places(first.request)) {
		await w.open(path);
		await w.sees("Allow");
		const words = await heights(six[0]!);
		assert.deepEqual([...Map.groupBy(words, ({ top }) => top).values()].map((line) => line.map(({ word }) => word).join(" ")), six, place);
		await w.shot(`16-six-lines-${place}`);
	}
	await s.answer(first.request, true);
	const second = await eventually("the second card", s.cards, (cards) => cards.length === 1 && cards[0]!.request !== first.request);
	for (const [place, path] of places(second[0]!.request)) {
		await w.open(path);
		await w.sees("Allow");
		const words = await heights(flags[0]!);
		const flagged = words.flatMap((each, nth) => (each.word === "--no-audit" ? [{ ...each, moved: each.top > words[nth - 1]!.top }] : []));
		assert.equal(flagged.length, flags.length);
		assert.ok(flagged.every(({ rows }) => rows === 1), `${place}: a flag is split`);
		assert.ok(flagged.some(({ moved }) => moved) && flagged.some(({ moved }) => !moved), `${place}: no flag comes where the card ends`);
		await w.shot(`16-flags-${place}`);
	}
	await s.answer(second[0]!.request, false);
	await s.ends();
	assert.deepEqual(w.browser.errors, []);
});

it("16 card text: a file change", async () => {
	const s = await roam.session();
	const file = `/Users/someone/src/shop/${"a-long-folder-name/".repeat(9)}notes.md`;
	await s.send(play(["edit", "a", file], ["ask", "a", { rawInput: { TargetFile: file, Overwrite: true, CodeContent: "# Notes\nTwo lines" } } as never]));
	const { request } = await s.card();
	for (const [place, path] of [
		["chat", s.path],
		["Inbox", inbox(request)],
	] as const) {
		await w.open(path);
		await w.sees("AGY asks to change a file");
		assert.equal(((await drawn(file)) as { words: string }).words, file);
		await w.sees('CodeContent: "# Notes\\nTwo lines"');
		await w.shot(`16-file-change-${place}`);
	}
	await s.answer(request, false);
	await s.ends();
});

it("8 stop: the card loses its buttons, live and after it's opened again", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "npm test"], ["ask", "a"], ["done", "a", "ok"]));
	await s.card();
	await w.open(s.path);
	await w.sees("Allow");
	await s.stop();
	for (const seen of ["live", "reopened"]) {
		await w.sees(text("stop"));
		await w.sees("Closed");
		assert.deepEqual(await buttons(), []);
		assert.equal((await w.words()).split(text("stop")).length, 2);
		await w.shot(`8-stop-${seen}`);
		await w.open(s.path);
	}
	assert.equal(await roam.inbox(), 0);
});

const stops: [string, PlayStep[], number][] = [
	["while text streams", [["text", "Half an ans"], ["wait", 9_000]], 0],
	["while AGY thinks", [["think", "Weighing it."], ["wait", 9_000]], 0],
	["during a command", [["start", "a", "make"], ["wait", 9_000]], 1],
	["before AGY wrote anything", [["wait", 9_000]], 1],
];
for (const [name, steps, plugin] of stops) {
	it(`27 stop then send: the page ${name}`, async () => {
		const s = await roam.session();
		await s.send(play(...steps));
		await s.gets("play");
		await w.open(s.path);
		await w.sees("Start of conversation");
		await s.stop();
		await s.ends();
		await w.sees(plugin === 1 ? text("stop") : "\nStopped");
		await w.shot(`27-stop-${name.replaceAll(" ", "-")}`);
		assert.deepEqual([await count(text("stop")), await count("\nStopped")], [plugin, 1 - plugin]);
	});
}

const count = async (words: string) => (await w.words()).split(words).length - 1;

it("15 refused: the chat says why once, live and after it's opened again", async () => {
	const s: Session = await roam.session();
	await w.open(s.path);
	await s.send("/goal ship it");
	for (const seen of ["live", "reopened"]) {
		await w.sees(text("command", "goal"));
		await s.rests();
		await w.shot(`15-refused-${seen}`);
		assert.equal(await count(text("command", "goal")), 1);
		assert.doesNotMatch(await w.words(), /failed|ended without an answer/);
		await w.open(s.path);
	}
	assert.deepEqual(await s.cards(), []);
	await w.open(inbox());
	await s.send("/goal again");
	await s.sees(`line: ${text("command", "goal")}`, 2);
	await w.press("Project");
	await w.sees("Errands");
	await w.shot("15-refused-inbox");
	assert.deepEqual(w.browser.errors, []);
});

it("15 refused: while AGY works the reason shows at once, and the message waits below it", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "make"], ["wait", 5_000], ["done", "a", "built"], ["text", "Built."]));
	await s.sees("step: make");
	await w.open(s.path);
	await s.send("/goal ship it");
	await w.sees(text("command", "goal"));
	await w.sees("Queued");
	await w.shot("15-refused-while-working-1-queued");
	await w.sees("Built.");
	await s.ends();
	// For a moment Roam draws a message both as queued and in the chat.
	await w.shot("15-refused-while-working-2-over");
	assert.equal(await count("/goal ship it"), 1);
	const words = await w.words();
	assert.ok(words.indexOf(text("command", "goal")) < words.indexOf("/goal ship it"));
	assert.deepEqual(w.browser.errors, []);
});

it("24 works by itself: the page says so, and its card can be answered", async () => {
	const s = await roam.session();
	await w.open(s.path);
	await s.send(play(["text", "Done."], ["end", "end_turn"], ["wait", 300], ["start", "a", "npm test"], ["ask", "a"], ["done", "a", "42 passed"], ["text", "All passed."]));
	await w.sees(text("wake"));
	await w.sees("Allow");
	await w.shot("24-works-by-itself-1-card");
	await w.press("Allow");
	await s.ends(2);
	await w.sees("All passed.");
	for (const seen of ["live", "reopened"]) {
		assert.equal(await count(text("wake")), 1);
		await w.shot(`24-works-by-itself-2-${seen}`);
		await w.open(s.path);
		await w.sees("All passed.");
	}
	assert.deepEqual(w.browser.errors, []);
});

it("27 stop then send: the page after AGY got a message in the middle of its turn", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "make"], ["wait", 9_000]));
	await s.sees("step: make");
	await w.open(s.path);
	await s.send("use pnpm");
	await s.gets("use pnpm");
	await w.sees("use pnpm");
	await w.shot("27-midturn-1-sent");
	await s.stop();
	await w.sees(text("stop"));
	await w.shot("27-midturn-2-stopped");
	assert.equal(await count("\nStopped"), 0);
	assert.deepEqual(w.browser.errors, []);
});
