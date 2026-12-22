// How a turn ends when something breaks or Tom stops it. These wait on the plugin's own time limits.
import assert from "node:assert/strict";
import { after, beforeEach, it } from "node:test";
import { alive, eventually, pause, play, Roam, type Session, text } from "./sessions.ts";

let roam: Roam;
// Not `before`: it also runs in a file where no test has the name asked for, and then nothing closes Roam.
beforeEach(async () => {
	roam ??= await Roam.start({ idleMs: 1_000 });
});
after(() => roam?.close());

const REFUSED = `line: ${text("unknownOutcome")}`;
const LONG = play(["text", "Building."], ["start", "a", "make"], ["wait", 9_000], ["done", "a", "built"]);

/** After an unknown outcome AGY gets nothing more, however often Tom asks. */
async function staysShut(s: Session, sent: string[]) {
	for (const nth of [1, 2]) {
		await s.send("carry on");
		await s.sees(REFUSED, nth);
	}
	await s.rests();
	assert.deepEqual(s.got(), sent);
}
const once = async (s: Session, line: string) => assert.equal((await s.rows()).filter((row) => row === `line: ${line}`).length, 1);
const gone = (s: Session) => eventually("AGY's process ends", () => s.pids().filter(alive), (left) => left.length === 0);

it("17 crash: the worker is killed after the message went out", async () => {
	const s = await roam.session();
	await s.send(LONG);
	await s.sees("step: make");
	process.kill((await s.workerPid())!, "SIGKILL");
	await s.sees(`line: ${text("restarted")}`);
	assert.deepEqual((await s.rows()).slice(1), ["text: Building.", "step: make", "output: [unknown] Not known if it finished.", `line: ${text("restarted")}`]);
	await staysShut(s, [LONG]);
	await once(s, text("restarted"));
	assert.deepEqual(await s.outcomes(), ["unknown restarted"]);
});

it("17 crash: the worker is killed at the moment AGY gets the message", async () => {
	const s = await roam.session();
	s.set("kill-worker-on-prompt");
	await s.send("one");
	await s.sees(`line: ${text("restarted")}`);
	s.unset("kill-worker-on-prompt");
	await staysShut(s, ["one"]);
});

it("17 crash: the worker is killed before the message goes out, and the next worker sends it once", async () => {
	const s = await roam.session({ mode: "slow-set:1000" });
	await s.send("one");
	await eventually("AGY starts", s.order, (calls) => calls.includes("session/set_config_option"));
	process.kill((await s.workerPid())!, "SIGKILL");
	await s.ends();
	assert.deepEqual(s.got(), ["one"]);
	assert.deepEqual(await s.outcomes(), ["finished"]);
});

it("17 crash: Roam closes the idle worker, and AGY goes on in the same chat", async () => {
	const s = await roam.session();
	// 110 entries, more than the plugin reads at once.
	const steps = Array.from({ length: 55 }, (_, nth) => [["start", `${nth}`, `echo ${nth}`], ["done", `${nth}`, `${nth}`]] as const).flat();
	await s.send(play(...steps));
	await s.ends();
	await gone(s);
	await s.send("next");
	await s.sees("text: Hello from ACP.");
	assert.equal(s.calls("session/new").length, 1);
	assert.equal(new Set(s.calls("session/prompt").map(({ sessionId }) => sessionId)).size, 1);
	assert.equal(s.pids().length, 2);
});

it("17 crash: only AGY is killed", async () => {
	const s = await roam.session();
	await s.send(LONG);
	await s.sees("step: make");
	process.kill(s.pids()[0]!, "SIGKILL");
	await s.ends();
	assert.deepEqual((await s.rows()).slice(1), ["text: Building.", "step: make", "output: [unknown] Not known if it finished.", `line: ${text("lost")}`]);
	await staysShut(s, [LONG]);
	await once(s, text("lost"));
});

it("18 no leftovers: AGY ends with its worker, closed or killed", async () => {
	const s = await roam.session({ mode: "ignore-eof" });
	await s.send("one");
	await s.ends();
	assert.equal(s.pids().filter(alive).length, 1);
	const closing = Date.now();
	await gone(s);
	assert.ok(Date.now() - closing < 5_000);
	assert.equal(s.calls("session/close").length, 1);
	s.set("mode");
	await s.send(LONG);
	await s.sees("step: make");
	process.kill((await s.workerPid())!, "SIGKILL");
	const killed = Date.now();
	await gone(s);
	assert.ok(Date.now() - killed < 5_000);
});

for (const how of ["archive", "delete"] as const) {
	it(`18 no leftovers: AGY ends when Tom ${how}s the session`, async () => {
		const s = await roam.session({ mode: "ignore-eof" });
		await s.send(LONG);
		await s.sees("step: make");
		const from = Date.now();
		await s[how]();
		await gone(s);
		assert.ok(Date.now() - from < 5_000);
	});
}

it("18 no leftovers: Roam keeps the worker until AGY has ended", async () => {
	const s = await roam.session({ mode: "cancel-timeout,ignore-eof" });
	await s.send(LONG);
	await s.sees("step: make");
	await s.stop();
	await s.sees(`line: ${text("unconfirmed")}`);
	const left = await eventually("the worker or AGY ends", async () => [(await s.workerPid()) !== undefined, s.pids().some(alive)], ([worker, agy]) => !worker || !agy);
	assert.deepEqual(left, [true, false]);
});

it("29 pick mid-turn: the other model waits until an AGY that ignores the stop is gone", async () => {
	const s = await roam.session({ mode: "cancel-timeout,ignore-eof" });
	await s.send(LONG);
	await s.sees("step: make");
	await s.send("your turn", { later: true });
	await s.pickOther();
	await s.sees("text: Other");
	assert.deepEqual(s.pids().filter(alive), []);
	assert.deepEqual(await s.outcomes(), ["unknown unconfirmed"]);
});

it("29 pick mid-turn: a command AGY left running, when AGY doesn't end by itself", async () => {
	const s = await roam.session({ mode: "ignore-eof" });
	await s.send(play(["start", "a", "serve"], ["text", "It's up."], ["wait", 1_000], ["end", "end_turn"], ["wait", 9_000]));
	await s.ends();
	await s.pickOther();
	await s.send("your turn");
	await s.sees("text: Other");
	assert.deepEqual([s.pids().filter(alive), await s.outcomes()], [[], ["finished", "unknown unconfirmed"]]);
	await s.sees(`line: ${text("unconfirmed")}`);
});

it("27 stop then send: while a command runs", async () => {
	const s = await roam.session();
	await s.send(LONG);
	await s.sees("step: make");
	await s.stop();
	await s.ends();
	await s.send("next");
	await s.ends(2);
	assert.deepEqual(s.got(), [LONG, "next"]);
	assert.equal(s.calls("session/cancel").length, 1);
	assert.equal(s.pids().length, 1);
	assert.deepEqual(await s.outcomes(), ["stopped stop", "finished"]);
	assert.deepEqual((await s.rows()).slice(-3), [`line: ${text("stop")}`, "me: next", "text: Hello from ACP."]);
	await once(s, text("stop"));
});

it("27 stop then send: before AGY has written anything", async () => {
	const s = await roam.session();
	const slow = play(["wait", 9_000]);
	await s.send(slow);
	await s.gets(slow);
	await s.stop();
	await s.ends();
	await s.sees(`line: ${text("stop")}`);
	await s.send("next");
	await s.ends(2);
	assert.equal(s.got().length, 2);
	await once(s, text("stop"));
});

it("27 stop then send: while text streams", async () => {
	const s = await roam.session();
	await s.send("[steer-text]");
	await eventually("text streams", s.live, (live) => live !== "");
	await s.stop();
	await s.ends();
	const rows = await s.rows();
	assert.equal(rows.at(-1), "stopped");
	// The next worker doesn't add what this one left out.
	await gone(s);
	await s.send("next");
	await s.ends(2);
	assert.equal(s.got().length, 2);
	assert.equal(s.calls("session/new").length, 1);
	assert.equal((await s.rows()).at(-1), "text: Hello from ACP.");
	assert.ok((await s.rows()).every((row) => !row.startsWith("line")));
});

it("27 stop then send: before AGY has the message", async () => {
	const s = await roam.session({ mode: "slow-set:1200" });
	await s.send("one");
	await eventually("AGY starts", s.order, (calls) => calls.includes("session/set_config_option"));
	await s.stop();
	await s.sees(`line: ${text("tooSoon")}`);
	await s.rests();
	assert.deepEqual(s.got(), []);
	await s.send("two");
	await s.ends();
	assert.deepEqual(s.got(), ["two"]);
	assert.equal((await s.rows()).filter((row) => row.startsWith("line")).length, 1);
});

it("27 stop then send: at any moment, the stopped message never goes out with the next one", async () => {
	const moments = [0, 40, 80, 120, 160, 200, 260, 320];
	await Promise.all(
		moments.map(async (ms) => {
			const s = await roam.session();
			await s.send("one");
			await pause(ms);
			await s.stop();
			await s.rests();
			await s.send("two");
			await s.gets("two");
			await s.rests();
			assert.ok(["two", "one,two"].includes(String(s.got())), `stopped after ${ms} ms, AGY got ${JSON.stringify(s.got())}`);
			const unsent = (await s.rows()).filter((row) => row === `line: ${text("tooSoon")}`).length;
			assert.equal(unsent, s.got().length === 1 ? 1 : 0, `stopped after ${ms} ms: ${JSON.stringify(await s.rows())}`);
		}),
	);
});

it("28 stop not confirmed: nothing more goes to that chat", async () => {
	const s = await roam.session({ mode: "cancel-timeout" });
	await s.send(LONG);
	await s.sees("step: make");
	const stopped = Date.now();
	await s.stop();
	await s.sees(`line: ${text("unconfirmed")}`);
	assert.ok(Date.now() - stopped < 4_000);
	await staysShut(s, [LONG]);
	await once(s, text("unconfirmed"));
	await gone(s);
});

it("34 AGY says no: a turn that ends in an unknown way", async () => {
	const s = await roam.session();
	await s.send("[stop-overloaded]");
	await s.sees(`line: ${text("odd")}`);
	await staysShut(s, ["[stop-overloaded]"]);
	await once(s, text("odd"));
});
