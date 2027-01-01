// A message typed while AGY works but shows nothing.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { type Edit, eventually, pause, play, type PlayStep, Roam, sends } from "./sessions.ts";

const T = { timeout: 90_000 };
let roam: Roam;
afterEach(() => roam.close());

const QUIET: [string, PlayStep[]][] = [["after text", [["text", "Looking."]]], ["after a step", [["start", "a", "ls"], ["done", "a", "a.txt"]]], ["while a subagent works", sends("s", "File Reader")]];
for (const [what, before] of QUIET)
	it(`102 quiet: a message ${what} reaches AGY before its turn ends`, T, async () => {
		roam = await Roam.start();
		const s = await roam.session();
		await s.send(play(...before, ["wait", 12_000], ["text", "All done."]));
		await eventually("AGY works", s.got, (all) => all.length === 1);
		await pause(3_500);
		const from = Date.now();
		await s.send("also the tests");
		await s.gets("also the tests");
		const took = Date.now() - from;
		console.log(what, "took", took, "ms");
		assert.ok(took < 2_000, `${took} ms`);
		assert.deepEqual(await s.outcomes(), []);
		await s.ends();
		const rows = await s.rows();
		console.log(JSON.stringify(rows.map((row) => row.slice(0, 60))));
		assert.equal(s.got().length, 2);
		assert.equal(rows.filter((row) => row === "me: also the tests").length, 1);
		assert.ok(rows.findIndex((row) => row === "me: also the tests") < rows.findLastIndex((row) => row.includes("All done.")));
		assert.deepEqual([await s.outcomes(), rows.filter((row) => /^(error|own|line)/.test(row))], [["finished"], []]);
	});

it("102 quiet: a message taken back as it's handed over leaves AGY at work", T, async () => {
	roam = await Roam.start({ edits: [["chat.ts", "				turn.paused = true;\n", "				turn.paused = true;\n				await sleep(2_000);\n"]] });
	const s = await roam.session();
	await s.send(play(["text", "Looking."], ["wait", 9_000], ["text", "All done."]));
	await eventually("AGY works", s.got, (all) => all.length === 1);
	await pause(2_500);
	await s.send("never mind");
	await pause(1_000);
	assert.equal(await s.takeBack(), "withdrawn");
	await s.ends();
	await s.sees("text: All done.");
	assert.deepEqual([await s.outcomes(), s.got().length], [["finished"], 1]);
	assert.ok(!(await s.rows()).some((row) => row.includes("never mind")));
});

it("102 quiet: picking another provider's model stops AGY at once", T, async () => {
	roam = await Roam.start();
	const s = await roam.session();
	await s.send(play(["text", "Looking."], ["wait", 12_000], ["text", "All done."]));
	await eventually("AGY works", s.got, (all) => all.length === 1);
	await pause(2_500);
	await s.pickOther();
	const from = Date.now();
	await eventually("AGY is stopped, though nothing was sent", s.outcomes, (all) => all.length === 1);
	assert.ok(Date.now() - from < 2_000);
	await s.send("and you?");
	await s.sees("Other here.");
	assert.deepEqual([await s.outcomes(), s.got().length], [["stopped switched"], 1]);
});

/** Holds the answer that ended for a message, as a slow Mac would. */
const held = (ms: number): Edit => ["chat.ts", "				turn.paused = true;\n", `				turn.paused = true;\n				await sleep(${ms});\n`];
/** Roam is slow to ask again. */
const slow: Edit = ["chat.ts", "// The model Roam is about to ask can be the one from before the pick.", "if (this.#turn?.paused) await sleep(1_500);"];

it("102 quiet: with one for after the turn in the queue, neither goes early", T, async () => {
	roam = await Roam.start();
	const s = await roam.session();
	await s.send(play(["text", "Looking."], ["wait", 7_000], ["text", "All done."]));
	await eventually("AGY works", s.got, (all) => all.length === 1);
	await pause(2_500);
	await s.send("later please", { later: true });
	await s.send("now please");
	await pause(2_000);
	assert.deepEqual([s.got().length, await s.outcomes()], [1, []]);
	await s.ends(2);
	for (const words of ["now please", "later please"]) assert.equal(s.got().filter((each) => each.includes(words)).length, 1, words);
});

it("102 quiet: Roam slow to ask again, and nothing says that AGY went on alone", T, async () => {
	roam = await Roam.start({ edits: [slow] });
	const s = await roam.session();
	await s.send(play(["text", "Looking."], ["wait", 7_000], ["text", "All done."]));
	await eventually("AGY works", s.got, (all) => all.length === 1);
	await pause(2_500);
	await s.send("also the tests");
	await s.gets("also the tests");
	await s.ends();
	await pause(1_000);
	assert.deepEqual([await s.outcomes(), (await s.rows()).filter((row) => /^(error|own|line)/.test(row))], [["finished"], []]);
});

for (const [what, edit, wait, back] of [["taken back", held(2_000), 3_600, true], ["about to go", slow, 3_600, false]] as const)
	it(`102 quiet: AGY ends while a message is ${what}, and its last words show`, T, async () => {
		roam = await Roam.start({ edits: [edit] });
		const s = await roam.session();
		await s.send(play(["text", "Looking."], ["wait", wait], ["text", "The answer is 42."]));
		await eventually("AGY works", s.got, (all) => all.length === 1);
		await pause(2_500);
		await s.send("one more");
		if (back) {
			await pause(1_000);
			assert.equal(await s.takeBack(), "withdrawn");
		}
		await s.sees("text: The answer is 42.");
		await s.ends(back ? 1 : 2);
		assert.equal(s.got().length, back ? 1 : 2);
	});

it("102 quiet: another model picked as the message is handed over and AGY ends is asked once", T, async () => {
	roam = await Roam.start({ edits: [held(2_000)] });
	const s = await roam.session();
	await s.send(play(["text", "Looking."], ["wait", 3_600], ["text", "The answer is 42."]));
	await eventually("AGY works", s.got, (all) => all.length === 1);
	await pause(2_500);
	await s.send("one more");
	await pause(1_000);
	await s.pickOther();
	await pause(6_000);
	const rows = await s.rows();
	assert.deepEqual([rows.filter((row) => row.startsWith("own:")), s.requests().filter(({ model }) => model === "faux-1").length, s.got().length], [[], 1, 1], JSON.stringify(rows));
});

it("102 quiet: a look at the queue that fails leaves AGY at work", T, async () => {
	roam = await Roam.start({ edits: [["stored.ts", "		return !items.some(({ mode })", "		if ((globalThis as { looked?: true }).looked !== true) {\n			(globalThis as { looked?: true }).looked = true;\n			throw new Error(\"busy\");\n		}\n		return !items.some(({ mode })"]] });
	const s = await roam.session();
	await s.send(play(["text", "Looking."], ["wait", 6_000], ["text", "All done."]));
	await eventually("AGY works", s.got, (all) => all.length === 1);
	await pause(3_000);
	await s.send("also the tests");
	await s.gets("also the tests");
	await s.ends();
	assert.deepEqual([await s.outcomes(), (await s.rows()).filter((row) => /^(error|own|line)/.test(row))], [["finished"], []]);
});

it("102 quiet: Stop still stops AGY, and a message sent for after the turn waits", T, async () => {
	roam = await Roam.start();
	const s = await roam.session();
	await s.send(play(["text", "Looking."], ["wait", 12_000]));
	await eventually("AGY works", s.got, (all) => all.length === 1);
	await pause(2_500);
	await s.send("later please", { later: true });
	await pause(1_500);
	assert.equal(s.got().length, 1);
	await s.stop();
	await eventually("stopped", s.outcomes, (all) => all.join() === "stopped stop");
});
