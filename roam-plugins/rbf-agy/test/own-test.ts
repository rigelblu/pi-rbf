// AGY works by itself, after its turn. The worker's idle limit is shorter than the commands here.
import assert from "node:assert/strict";
import { after, beforeEach, it } from "node:test";
import { alive, eventually, pause, type PlayStep, play, Roam, type Session, text } from "./sessions.ts";

let roam: Roam;
// Not `before`: it also runs in a file where no test has the name asked for, and then nothing closes Roam.
beforeEach(async () => {
	roam ??= await Roam.start({ idleMs: 1_000 });
});
after(() => roam?.close());

const OWN = `own: ${text("wake")}`;
const then = (...steps: PlayStep[]) => play(["text", "Done."], ["end", "end_turn"], ["wait", 300], ...steps);
const sameChat = (s: Session) => assert.deepEqual([s.calls("session/new").length, new Set(s.calls("session/prompt").map(({ sessionId }) => sessionId)).size], [1, 1]);

it("24 works by itself: its step and text show, and the next message goes to the same chat", async () => {
	const s = await roam.session();
	const first = then(["start", "a", "make"], ["wait", 100], ["done", "a", "built"], ["text", "One more thing."]);
	await s.send(first);
	await s.ends(2);
	assert.deepEqual((await s.rows()).slice(1), ["text: Done.", OWN, "step: make", "output: [ran] built", "text: One more thing."]);
	assert.deepEqual(await s.outcomes(), ["finished", "finished"]);
	assert.deepEqual((await s.sent()).map(({ own, messages }) => [own, messages.length]), [[false, 1], [true, 0]]);
	await s.send("next");
	await s.ends(3);
	assert.deepEqual(s.got(), [first, "next"]);
	sameChat(s);
});

it("24 works by itself: a command it asks about waits for the answer", async () => {
	const s = await roam.session();
	await s.send(then(["start", "a", "make"], ["ask", "a"], ["done", "a", "built"]));
	const { request } = await s.card();
	assert.deepEqual([s.replies(), (await s.rows()).slice(-2)], [[], [OWN, "step: make"]]);
	await s.answer(request, true);
	await s.ends(2);
	assert.deepEqual([s.replies(), (await s.rows()).at(-1)], [["allow"], "output: [ran] built"]);
});

it("24 works by itself: Stop reaches AGY", async () => {
	const s = await roam.session();
	await s.send(then(["start", "a", "make"], ["wait", 9_000]));
	await s.sees("step: make");
	await s.stop();
	await s.sees(`line: ${text("stop")}`);
	assert.deepEqual([await s.outcomes(), s.calls("session/cancel").length], [["finished", "stopped stop"], 1]);
	await s.send("next");
	await s.ends(3);
	assert.equal(s.got().length, 2);
	sameChat(s);
});

it("24 works by itself: a message typed meanwhile joins that work", async () => {
	const s = await roam.session();
	await s.send(then(["start", "a", "make"], ["wait", 1_500], ["done", "a", "built"]));
	await s.sees("step: make");
	await s.send("use pnpm");
	await s.gets("use pnpm");
	assert.equal((await s.outcomes()).length, 1);
	await s.ends(2);
	assert.deepEqual((await s.rows()).slice(-3), ["me: use pnpm", "output: [ran] built", "text: Got: use pnpm"]);
	assert.equal(s.got().length, 2);
});

it("24 works by itself: a message that was already on its way takes the work over", async () => {
	const s = await roam.session({ mode: "slow-set:1000" });
	await s.send(play(["text", "Done."], ["end", "end_turn"], ["wait", 800], ["start", "a", "make"], ["wait", 4_000], ["done", "a", "built"]));
	await eventually("AGY's turn ends", s.outcomes, (all) => all.length === 1);
	await s.pickAgy("gemini-4-hydrogen", "high");
	await s.send("use pnpm");
	await s.sees(OWN);
	await s.ends(2);
	const rows = await s.rows();
	assert.ok(rows.includes("output: [ran] built") && rows.includes("text: Got: use pnpm"), JSON.stringify(rows));
	assert.ok(rows.every((row) => !row.startsWith("error") && !row.startsWith("line")), JSON.stringify(rows));
	assert.equal(s.got().length, 2);
});

it("24 works by itself: a message that joins that work doesn't change its model", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "ls"], ["wait", 1_000], ["done", "a", "a.txt"], ["end", "end_turn"], ["start", "b", "make"], ["wait", 1_500], ["done", "b", "built"]));
	await s.sees("step: ls");
	const before = s.calls("session/set_config_option").length;
	await s.send("use pnpm", { later: true });
	await s.pickAgy("gemini-4-hydrogen", "high");
	await s.ends(2);
	assert.deepEqual([s.got().length, s.calls("session/set_config_option").length], [2, before]);
	assert.deepEqual((await s.sent()).map(({ model }) => model), ["gemini-4-neon", "gemini-4-neon"]);
	await s.send("next");
	await s.ends(3);
	assert.equal((await s.sent()).at(-1)!.model, "gemini-4-hydrogen");
});

it("26 left running: a step that isn't a command and never ends keeps the worker, until Tom stops AGY", async () => {
	const s = await roam.session();
	await s.send(play(["other", "a", "Search the web"], ["text", "Done."]));
	await s.ends();
	const worker = await s.workerPid();
	// Longer than Roam's idle limit here. Nobody looks at the chat meanwhile.
	await pause(3_000);
	assert.equal(await s.workerPid(), worker);
	await s.send(play(["start", "b", "sleep 9"], ["wait", 9_000]));
	await s.sees("step: sleep 9");
	await s.stop();
	await s.sees(`line: ${text("stop")}`);
	await eventually("Roam closes the idle worker", s.workerPid, (pid) => pid === undefined);
	assert.deepEqual(s.pids().filter(alive), []);
});

it("26 left running: AGY's next text and step don't wait for the command", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "npm test"], ["text", "Meanwhile."], ["start", "b", "ls"], ["wait", 100], ["done", "b", "a.txt"], ["wait", 4_900], ["done", "a", "42 passed"]));
	await s.sees("step: npm test");
	const from = Date.now();
	await s.sees("step: ls");
	assert.ok(Date.now() - from < 1_500);
	await s.ends();
	assert.deepEqual((await s.rows()).slice(1), ["step: npm test", "output: [left] Still running. AGY carried on.", "text: Meanwhile.", "step: ls", "output: [ran] a.txt", "step: npm test", "output: [ran] 42 passed"]);
});

it("26 left running: the output comes after the turn, says its command, and Roam keeps the worker until then", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "npm test"], ["text", "Meanwhile."], ["wait", 1_000], ["end", "end_turn"], ["wait", 3_500], ["done", "a", "42 passed"], ["text", "All passed."]));
	await s.ends();
	const worker = await s.workerPid();
	assert.deepEqual((await s.rows()).slice(1), ["step: npm test", "output: [left] Still running. AGY carried on.", "text: Meanwhile."]);
	// Roam keeps a worker while anyone looks at its chat, so this doesn't look.
	await pause(3_000);
	assert.equal(await s.workerPid(), worker);
	await s.ends(2);
	assert.deepEqual((await s.rows()).slice(4), [OWN, "step: npm test", "output: [ran] 42 passed", "text: All passed."]);
	assert.deepEqual([await s.workerPid(), s.pids().length], [worker, 1]);
	await eventually("Roam closes the idle worker", s.workerPid, (pid) => pid === undefined);
});

it("17 crash: the worker is killed while AGY works by itself", async () => {
	const s = await roam.session();
	const first = then(["start", "a", "make"], ["wait", 9_000]);
	await s.send(first);
	await s.sees("step: make");
	process.kill((await s.workerPid())!, "SIGKILL");
	await s.sees(`line: ${text("restarted")}`);
	await s.send("carry on");
	await s.sees(`line: ${text("unknownOutcome")}`);
	await s.rests();
	assert.deepEqual([s.got(), await s.outcomes()], [[first], ["finished", "unknown restarted"]]);
});

it("17 crash: the worker is killed right after a refusal, and the refusal stays the only word on it", async () => {
	const s = await roam.session();
	await s.send("one");
	await s.ends();
	s.diesAfterAnswer();
	const worker = await s.workerPid();
	await s.send("/goal ship it");
	await s.sees(`line: ${text("command", "goal")}`);
	// Another one takes over, and Roam can have closed that one too by now.
	await eventually("the worker dies", s.workerPid, (pid) => pid !== worker);
	await s.rests();
	assert.deepEqual((await s.rows()).slice(2), ["me: /goal ship it", `line: ${text("command", "goal")}`]);
	await s.send("next");
	await s.ends(2);
	assert.deepEqual(s.got(), ["one", "next"]);
});

it("17 crash: the next worker knows which queued messages went, and which were refused", async () => {
	const s = await roam.session();
	const first = play(["start", "a", "make"], ["wait", 1_500], ["done", "a", "built"]);
	await s.send(first);
	await s.sees("step: make");
	await s.send("/goal ship it");
	await s.sees(`line: ${text("command", "goal")}`);
	await s.send("use pnpm");
	await s.gets("use pnpm");
	await s.ends();
	await eventually("Roam closes the idle worker", s.workerPid, (pid) => pid === undefined);
	await s.send("next");
	await s.ends(2);
	assert.deepEqual(s.got(), [first, "use pnpm", "next"]);
	assert.equal((await s.rows()).filter((row) => row.startsWith("line")).length, 1);
});
