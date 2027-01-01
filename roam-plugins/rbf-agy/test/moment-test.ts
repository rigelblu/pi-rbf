// What can happen in the few milliseconds between two things the plugin does.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { alive, eventually, pause, type PlayStep, play, Roam, type Session, text } from "./sessions.ts";

const SAY = "use pnpm";
const isThere = (path: string) => `process.getBuiltinModule("node:fs").existsSync(${path})`;
const at = (file: string) => isThere(`(this.#stored.opened?.folder ?? "") + "/${file}"`);
const hold = (file: string, what: string) => `while (${at(file)} && !(${what})) await sleep(20);`;
const DEAD = 'turn.agy.state === "ineligible"';
/** Keep a test that sets one of these outside the `describe`, which runs five at once: every session sees them. */
const flags = mkdtempSync(join(tmpdir(), "flags-"));
const flag = (name: string) => isThere(JSON.stringify(join(flags, name)));

let roam: Roam;
let starts: Promise<Roam> | undefined;
beforeEach(async () => {
	const stores = "sent = await this.#stored.sent(turn.id, going, turn.agy.heldPair());";
	const looks = "return model !== undefined && model.provider !== this.#provider;";
	const outcome = "await this.#stored.outcome(turn.id, state, reason, this.#holds);";
	const aborts = "roam!.harness()!.durable.abortTask(api.taskId, BACKGROUND_CONTEXT)";
	const asks = "if ((await chatOf(api.conversationId)?.mayAsk(";
	const newChat = 'if (past.earlier && last === undefined) await this.#stored.tell(LineEntry, { turn: turn.id, reason: "newContext" });';
	starts ??= Roam.start({
		edits: [
			["chat.ts", stores, `${stores} ${hold("hold-sent", `signal?.aborted || ${DEAD}`)}`],
			["chat.ts", looks, `if (${at("no-look")}) throw new Error("planned"); const yes = model !== undefined && model.provider !== this.#provider; if (yes && ${at("die-on-look")}) process.kill(process.pid, "SIGKILL"); return yes;`],
			["chat.ts", outcome, `${hold("hold-outcome", "turn.abort.signal.aborted")} ${outcome}`],
			["chat.ts", newChat, `${hold("hold-line", "signal?.aborted")} ${newChat}`],
			["chat.ts", "turn.agy.release();", `turn.agy.release(); ${hold("hold-release", DEAD)}`],
			// Keep these two above the plugin's own limits: on a busy Mac, a test can need longer than those to act.
			["chat.ts", "LET_GO_MS = 700;", "LET_GO_MS = 4_000;"],
			["lib/agy-acp-session.ts", "TEXT_STEP_MS = 2_000;", "TEXT_STEP_MS = 60_000;"],
			["worker.ts", aborts, `(${flag("no-abort")} ? Promise.reject(new Error("planned")) : ${aborts})`],
			["worker.ts", asks, `while (${flag("hold-request")}) await new Promise((done) => setTimeout(done, 20)); ${asks}`],
		],
	});
	roam = await starts;
});
after(() => roam?.close());

const lines = async (s: Session) => (await s.rows()).filter((row) => row.startsWith("line")).sort();
const says = (...keys: readonly Parameters<typeof text>[0][]) => keys.map((key) => `line: ${text(key)}`).sort();
const agyEndsItsTurn = (s: Session) => eventually("AGY ends its turn", s.log, (log) => JSON.stringify(log).includes('"stopReason"'));
const streams = (s: Session) => eventually("text streams", s.live, (live) => live !== "");
/** The plugin has stored the message as sent, and AGY hasn't got it. */
const stored = async (s: Session, ...steps: readonly PlayStep[]) => {
	s.set("hold-sent");
	await s.send(play(["start", "a", "make"], ...steps));
	await s.sees("step: make");
	await s.send(SAY);
	await eventually("it's stored as sent", s.sent, (sent) => sent.length === 2);
};
/** Roam has put the message in the chat between two steps, and AGY writes, so it can't get it yet. */
const placed = async (s: Session, ...steps: readonly PlayStep[]) => {
	await s.send(play(["text", "Looking."], ["until", "queued"], ["start", "a", "ls"], ["wait", 100], ["done", "a", "a.txt"], ["text", "One file."], ["until", "next"], ...steps, ["end", "end_turn"]));
	await streams(s);
	await s.send(SAY);
	await eventually("it waits", s.queued, (all) => all.length === 1);
	s.set("queued");
	await s.sees(`me: ${SAY}`);
	await streams(s);
};
const goesOn = async (s: Session) => {
	const before = s.got().length;
	await s.send("something else");
	await s.gets("something else");
	assert.deepEqual(s.got().slice(before), ["something else"]);
};

describe("", { concurrency: 5 }, () => {
	for (const [what, more] of [["said nothing more", []], ["wrote more", [["text", "Built."]]]] as const) {
		it(`27 stop then send: Stop with a message stored and not sent, after AGY ${what} and ended its turn`, async () => {
			const s = await roam.session();
			await stored(s, ["until", "stored"], ...more, ["end", "end_turn"]);
			s.set("stored");
			await agyEndsItsTurn(s);
			await pause(200);
			await s.stop();
			await s.ends();
			await eventually("both lines", () => lines(s), (all) => all.length === 2);
			assert.deepEqual([await s.outcomes(), await lines(s)], [["stopped stop"], says("tooSoon", "stop")]);
			await goesOn(s);
		});
	}

	it("17 AGY dies with a message stored and not sent: the chat says so", async () => {
		const s = await roam.session();
		await stored(s, ["wait", 9_000]);
		process.kill(s.pids()[0]!, "SIGKILL");
		await s.ends();
		await eventually("both lines", () => lines(s), (all) => all.length === 2);
		assert.deepEqual([await s.outcomes(), await lines(s)], [["unknown lost"], says("lost", "unknownOutcome")]);
	});

	it("17 AGY dies as Tom takes back the message it was about to get: its turn doesn't count as finished", async () => {
		const s = await roam.session();
		s.set("hold-release");
		await s.send(play(["start", "a", "make"], ["wait", 9_000]));
		await s.sees("step: make");
		await s.send(SAY);
		await eventually("it waits", s.queued, (all) => all.length === 1);
		await pause(300);
		assert.equal(await s.takeBack(), "withdrawn");
		process.kill(s.pids()[0]!, "SIGKILL");
		await s.ends();
		assert.deepEqual([await s.outcomes(), await lines(s)], [["unknown lost"], says("lost")]);
	});

	it("27 stop then send: Stop as AGY's turn ends, with a message in the chat that it never got", async () => {
		const s = await roam.session();
		await placed(s);
		s.set("hold-outcome");
		s.set("next");
		await agyEndsItsTurn(s);
		await pause(200);
		await s.stop();
		await s.ends();
		assert.deepEqual(await lines(s), says("tooSoon"));
		await goesOn(s);
	});

	it("27 stop then send: Stop during a step that AGY left running, with a message in the chat that it never got", async () => {
		const s = await roam.session();
		await placed(s, ["start", "b", "serve"]);
		s.set("next");
		await s.sees("step: serve");
		await eventually("AGY's turn ends", s.outcomes, (all) => all.length === 1);
		await s.stop();
		await s.rests();
		await eventually("the line", () => lines(s), (all) => all.length > 0);
		assert.deepEqual(await lines(s), says("tooSoon"));
		await goesOn(s);
	});

	it("27 stop then send: Stop as the chat says that AGY starts with new context", async () => {
		const s = await roam.session();
		await s.pickOther();
		await s.send("your turn");
		await s.sees("text: Other");
		await s.rests();
		await s.pickAgy();
		s.set("hold-line");
		await s.send(SAY);
		await eventually("it's stored as sent", s.sent, (sent) => sent.length === 1);
		await s.stop();
		await s.rests();
		await eventually("both lines", () => lines(s), (all) => all.length === 2);
		assert.deepEqual([s.got(), await s.outcomes(), await lines(s)], [[], ["stopped stop"], says("newContext", "tooSoon")]);
		s.unset("hold-line");
		await goesOn(s);
	});

	it("29 pick after a turn: during a step that AGY left running, with a message in the chat that it never got", async () => {
		const s = await roam.session();
		await placed(s, ["start", "b", "serve"]);
		s.set("next");
		await s.sees("step: serve");
		await eventually("AGY's turn ends", s.outcomes, (all) => all.length === 1);
		await s.pickOther();
		await s.rests();
		await eventually("both lines", () => lines(s), (all) => all.length === 2);
		assert.deepEqual([await lines(s), await s.outcomes(), s.pids().filter(alive)], [says("tooSoon", "switched"), ["finished", "stopped switched"], []]);
		await s.pickAgy();
		await goesOn(s);
	});

	it("29 pick mid-turn: the other model gets a good message although AGY refused the one after it", async () => {
		const s = await roam.session();
		await s.send(play(["start", "a", "make"], ["text", "Thinking."], ["wait", 1_000], ["text", " Still."], ["wait", 1_000], ["text", " More."], ["wait", 1_000], ["text", " And more."], ["wait", 9_000]));
		await s.sees("step: make");
		await s.send(SAY);
		await s.send("/goal ship it");
		await s.sees(text("command", "goal"));
		await s.pickOther();
		await s.sees("text: Other");
		await s.rests();
		assert.deepEqual([await lines(s), s.got().length], [[`line: ${text("command", "goal")}`, ...says("switched")].sort(), 1]);
	});

	it("17 crash: a turn of more than 100 entries still gets its end when another model comes next", async () => {
		const s = await roam.session();
		const steps = Array.from({ length: 52 }, (_, n): PlayStep[] => [["start", `s${n}`, `echo ${n}`], ["done", `s${n}`, `${n}`]]).flat();
		await s.send(play(...steps, ["start", "last", "make"], ["ask", "last"], ["wait", 9_000]));
		await s.card();
		await s.send(SAY);
		await eventually("it waits", s.queued, (all) => all.length === 1);
		const worker = (await s.workerPid())!;
		s.set("die-on-look");
		await s.pickOther();
		await eventually("the worker dies", () => alive(worker), (yes) => !yes);
		s.unset("die-on-look");
		await s.sees("text: Other");
		await s.rests();
		assert.deepEqual([await s.outcomes(), await lines(s)], [["unknown restarted"], says("restarted")]);
	});

	it("29 pick after a turn: when the plugin can't find out the model, the chat doesn't say that Tom picked another", async () => {
		const s = await roam.session();
		await s.send(play(["start", "a", "serve"], ["text", "Up."], ["wait", 1_000], ["end", "end_turn"], ["wait", 9_000]));
		await s.ends();
		s.set("no-look");
		await s.send("still on AGY");
		await s.sees(text("noStart"));
		await s.rests();
		await eventually("both lines", () => lines(s), (all) => all.length === 2);
		assert.deepEqual([await s.outcomes(), await lines(s)], [["finished", "stopped restarted"], says("restarted", "noStart")]);
	});
});

it("29 pick before the first turn: as AGY was about to get the message, no AGY stays open", async () => {
	const s = await roam.session();
	writeFileSync(join(flags, "hold-request"), "");
	await s.send(SAY);
	await s.sees(`me: ${SAY}`);
	await pause(300);
	await s.pickOther();
	rmSync(join(flags, "hold-request"));
	await s.sees(text("tooSoon"));
	await s.rests();
	assert.deepEqual(s.pids().filter(alive), []);
	await s.send("your turn");
	await s.sees("text: Other");
	assert.deepEqual([s.got(), s.pids().filter(alive), await lines(s)], [[], [], says("tooSoon")]);
});

it("29 pick after a turn: when Roam can't end its run, the run still ends", async () => {
	const s = await roam.session();
	await s.send(play(["text", "Done."]));
	await s.ends();
	s.set("no-look");
	writeFileSync(join(flags, "no-abort"), "");
	await s.send("still on AGY");
	await s.sees(text("noStart"));
	await s.rests();
	rmSync(join(flags, "no-abort"));
	assert.ok((await s.rows()).every((row) => !row.startsWith("text: Other")));
});
