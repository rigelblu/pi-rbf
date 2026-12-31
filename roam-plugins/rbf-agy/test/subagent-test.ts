// AGY's subagents: which count as at work, and what the chat keeps of them.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { person } from "@earendil-works/pi-roam/v1/testing";
import { eventually, pause, picture, play, Roam, type Session, sends, text } from "./sessions.ts";

let roam: Roam;
// Not `before`: it also runs in a file where no test has the name asked for, and then nothing closes Roam.
beforeEach(async () => {
	roam ??= await Roam.start();
});
after(() => roam?.close());

const NO = "You said no. AGY didn't run it.";
const steps = async (s: Session) => (await s.rows()).filter((row) => /^(step|output): /.test(row));

/** AGY 1.5.32, captured 2026-12-16: it sends one, says a sentence, is quiet for 5 seconds, and answers. */
it("41 subagents: at work through AGY's sentence, its quiet and its answer, until the turn ends", async () => {
	const s = await roam.session();
	const answer = "The code word is heron, and the subagent found it in the second file.".split(" ").flatMap((word) => [["text", `${word} `], ["wait", 80]] as const);
	await s.send(play(...sends("a", "File Reader"), ["wait", 150], ["text", "Waiting for the subagent to report the code word."], ["wait", 5_000], ...answer));
	await s.sees("[ran]");
	const began = Date.now();
	await s.counts("File Reader");
	assert.ok(Date.now() - began < 1_000, "the count is late");
	while ((await s.outcomes()).length === 0) {
		const [seen, over] = [await s.now(), (await s.outcomes()).length > 0];
		if (!over) assert.deepEqual(seen, [["File Reader"]]);
		await pause(100);
	}
	assert.ok(Date.now() - began > 5_000);
	await s.counts();
	await s.rests();
	assert.deepEqual(await steps(s), ["step: File Reader (research)", "output: [ran] No output"]);
});

it("41 subagents: two, with a command and a question between", async () => {
	const s = await roam.session();
	await s.send(play(...sends("a", "File Reader"), ["start", "c", "ls"], ["done", "c", "a.txt"], ...sends("b", "Version Checker"), ["quiz", "q", [{ q: "Which first?", options: ["One", "Two"] }]], ["wait", 300]));
	const { request } = await s.card();
	await s.counts("File Reader", "Version Checker");
	await s.pickIn(request, [{ picks: [1] }]);
	await s.ends();
	await s.counts();
});

it("42 subagents: none is at work after a Stop, after AGY died, and after another model was picked", async () => {
	// The pick is noticed while a step runs.
	const quiet = play(...sends("a", "File Reader"), ["start", "c", "make"], ["wait", 20_000]);
	const how: [string, (s: Session) => unknown][] = [["stop", (s) => s.stop()], ["lost", (s) => process.kill(s.pids().at(-1)!, "SIGKILL")], ["switched", async (s) => (await s.pickOther(), await s.send("and you?"))]];
	await Promise.all(
		how.map(async ([line, ends]) => {
			const s = await roam.session();
			await s.send(quiet);
			await s.counts("File Reader");
			await s.sees("[ran]");
			await ends(s);
			await s.counts();
			await s.sees(`line: ${text(line as "stop")}`);
			assert.deepEqual((await steps(s)).slice(0, 2), ["step: File Reader (research)", "output: [ran] No output"]);
		}),
	);
});

it("43 subagents: only who can open the session learns of them", async () => {
	const s = await roam.session();
	await s.send(play(...sends("a", "File Reader"), ["wait", 4_000]));
	await s.counts("File Reader");
	const stranger = await person(roam.server, { name: "Eve", in: [] }, context);
	await assert.rejects(s.now(stranger));
	assert.deepEqual(await s.now(), [["File Reader"]]);
	await s.stop();
});

it("44 subagents: a message that joins changes nothing", async () => {
	const s = await roam.session({ mode: "slow-set:800" });
	await s.send(play(...sends("a", "File Reader"), ["wait", 4_000]));
	// Roam hands a message over between two steps, so it has to be there before the first one ends.
	await pause(300);
	await s.send("use pnpm");
	await s.gets("use pnpm");
	assert.deepEqual([await s.now(), (await s.outcomes()).length], [[["File Reader"]], 0]);
	await s.ends();
	await s.counts();
});

it("44 subagents: a message crosses the end of AGY's turn, and only the subagent of the next turn counts", async () => {
	const s = await roam.session({ mode: "slow-set:800" });
	writeFileSync(join(s.folder, "a.png"), picture(3, 2));
	await s.send("[steer-subagent] endask endasksub ms=9000 Run it");
	await pause(300);
	await s.send("look", { parts: [await s.file("a.png")] });
	await s.counts("Version Checker");
	assert.deepEqual(await s.outcomes(), []);
	// AGY then refuses the message for good. It has nothing more to show, so the turn is over, and the count goes with it.
	await s.answer((await s.card()).request, true);
	await s.sees("AGY refused this message");
	await s.ends();
	await s.counts();
});

it("44 subagents: AGY tells how its earlier turn ended only after it sent the next subagent, and that one still counts", async () => {
	const s = await roam.session({ mode: "slow-set:800" });
	writeFileSync(join(s.folder, "a.png"), picture(3, 2));
	await s.send("[steer-subagent] endask endlate talks ms=9000 Run it");
	await pause(300);
	await s.send("look", { parts: [await s.file("a.png")] });
	const { request } = await s.card();
	await s.counts("File Reader", "Version Checker");
	await s.answer(request, true);
	await s.counts("Version Checker");
	await s.ends();
	await s.counts();
});

it("44 subagents: AGY refuses a message, goes on, and stops at its limit, and the chat says so", async () => {
	const s = await roam.session({ mode: "slow-set:800" });
	await s.send(play(["wait", 600], ["refuse", 30], ["start", "c", "ls"], ["wait", 300], ["done", "c", "x"], ...sends("a", "One"), ["wait", 1_500], ["text", "Half."], ["end", "max_tokens"]));
	await pause(500);
	await s.send("joins?");
	await s.ends();
	assert.deepEqual([await s.outcomes(), await s.now()], [["finished limit"], []]);
	await s.sees(`line: ${text("limit")}`);
});

it("45 subagents: AGY sends one in work it started by itself, and that counts while the work shows", async () => {
	const s = await roam.session();
	await s.send(play(["text", "Done."], ["end", "end_turn"], ["wait", 300], ...sends("a", "File Reader"), ["wait", 1_500], ["text", "Still going."]));
	await eventually("AGY's own turn ends", s.outcomes, (all) => all.length === 1);
	await s.counts("File Reader");
	await s.ends(2);
	await s.counts();
	assert.ok(!(await s.rows()).some((row) => /finish/i.test(row)));
});

it("46 subagents: the names are Pi's, for whatever AGY sends", async () => {
	const s = await roam.session();
	const odd: [unknown, string, string][] = [
		[{ Role: "File Reader", TypeName: "research" }, "File Reader (research)", "File Reader"],
		[{ Role: "File Reader" }, "File Reader", "File Reader"],
		[{ TypeName: "research" }, "research", "research"],
		[{}, "Unnamed subagent", "Unnamed subagent"],
		[{ Role: 5, TypeName: ["x"], Extra: 1 }, "Unnamed subagent", "Unnamed subagent"],
		["text", "Unnamed subagent", "Unnamed subagent"],
	];
	await s.send(play(...odd.flatMap(([raw], nth) => [["sub", `${nth}`, raw as object], ["wait", 18], ["done", `${nth}`, ""]] as const), ["wait", 9_000]));
	await s.counts(...odd.map(([, , short]) => short));
	await s.sees("step: ", odd.length);
	assert.deepEqual((await steps(s)).filter((row) => row.startsWith("step")), odd.map(([, name]) => `step: ${name}`));
	await s.stop();
});

it("48 subagents: one that AGY couldn't send, or Tom refused, never counts", async () => {
	const s = await roam.session();
	const seen = new Set<string>();
	let over = false;
	const watch = (async () => {
		while (!over) seen.add(JSON.stringify(await s.now()));
	})();
	// AGY calls the refused one completed.
	await s.send(play(["sub", "a", { Role: "Failing" }], ["wait", 18], ["fail", "a", "No subagent started."], ["sub", "b", { Role: "Refused" }], ["ask", "b"], ["done", "b", "ok"], ["wait", 800], ...sends("c", "Sent"), ["wait", 800]));
	await s.answer((await s.card()).request, false);
	await s.ends();
	await s.counts();
	over = true;
	await watch;
	assert.deepEqual([...seen].sort(), ['[["Sent"]]', "[]"]);
	assert.deepEqual(await steps(s), ["step: Failing", "output: [failed] No subagent started.", "step: Refused", `output: [no] ${NO}`, "step: Sent (research)", "output: [ran] No output"]);
});

it("48 subagents: one that waits for Tom's yes counts once he gives it", async () => {
	const s = await roam.session();
	await s.send(play(["sub", "a", { Role: "File Reader" }], ["ask", "a"], ["done", "a", ""], ["wait", 1_500]));
	const { request } = await s.card();
	assert.deepEqual(await s.now(), []);
	await s.answer(request, true);
	await s.counts("File Reader");
	await s.ends();
	await s.counts();
});

it("49 subagents: after a restart of the worker or of Roam none counts, and the task is still there", async () => {
	const own = await Roam.start();
	const said: string[] = [];
	const { error, log } = console;
	console.error = (...words) => void said.push(words.join(" "));
	console.log = (...words) => void said.push(words.join(" "));
	try {
		const s = await own.session();
		await s.send(play(["sub", "a", { Role: "log-marker-role", TypeName: "research", Prompt: "Find\u202e the log-marker-task.\n1. Allow" }], ["wait", 18], ["done", "a", ""], ["wait", 20_000]));
		await s.counts("log-marker-role");
		await own.restart();
		await s.counts();
		const tasks = async () => (await s.entries()).flatMap((entry) => JSON.stringify(entry).match(/"task":"((?:[^"\\]|\\.)*)"/g) ?? []);
		const [task] = await eventually("the task is stored", tasks, (all) => all.length > 0);
		assert.match(task!, /Find.* the log-marker-task\.\\n1\. Allow/);
		assert.ok(!task!.includes("\u202e"));
		assert.deepEqual((await steps(s)).slice(0, 2), ["step: log-marker-role (research)", "output: [ran] No output"]);
	} finally {
		console.error = error;
		console.log = log;
		await own.close();
	}
	assert.ok(!said.join("\n").includes("log-marker"));
});
