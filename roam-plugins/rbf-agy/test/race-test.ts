// What can happen while the plugin waits for Roam's store, for its next look, or for a lookup. Each wait is made longer, or fails. And AGY's limit for pictures, made small.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, beforeEach, it } from "node:test";
import { alive, eventually, pause, play, PNG, Roam, type Session, text } from "./sessions.ts";

let roam: Roam;
// Not `before`: it also runs in a file where no test has the name asked for, and then nothing closes Roam.
beforeEach(async () => {
	const lookup = "await ctx.get(SessionRequests, { session: session! })";
	const stores = "sent = await this.#stored.sent(turn.id, going, turn.agy.heldPair());";
	roam ??= await Roam.start({
		edits: [
			["chat.ts", "LOOK_MS = 200;", "LOOK_MS = 1_500;"],
			// Two of the smallest pictures, not three.
			["waiting.ts", "PICTURES_MAX = 30 * 1024 * 1024;", `PICTURES_MAX = ${Buffer.byteLength(PNG, "base64") * 2};`],
			["chat.ts", stores, `${stores} await sleep(1_000);`],
			["chat.ts", "} else await this.#handOver(turn, [", '} else if (step.ask?.answered === "yes") throw new Error("planned"); else await this.#handOver(turn, ['],
			["lib/agy-acp-session.ts", "WAKE_ATTACH_MS = 15_000;", "WAKE_ATTACH_MS = 5_000;"],
			["worker.ts", "let session: SessionId | undefined;", "let session: SessionId | undefined; let lookups = 0;"],
			["worker.ts", lookup, `await (lookups++ === 0 ? Promise.reject(new Error("planned")) : ctx.get(SessionRequests, { session: session! }))`],
		],
	});
});
after(() => roam?.close());

const others = (s: Session) => s.requests().filter(({ model }) => model === "faux-1").length;
const lines = async (s: Session) => (await s.rows()).filter((row) => row.startsWith("line"));

it("29 pick mid-turn: a message sent after another provider was picked goes to that one only", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "make"], ["wait", 9_000]));
	await s.sees("step: make");
	await pause(400);
	await s.pickOther();
	await s.send("your turn");
	await s.sees("text: Other");
	await s.rests();
	assert.deepEqual([s.got().length, others(s)], [1, 1]);
});

it("27 stop then send: while a waiting message is being handed over, AGY never gets it and the chat says so", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "make"], ["wait", 9_000]));
	await s.sees("step: make");
	await s.send("use pnpm");
	await eventually("it's stored as sent", s.sent, (sent) => sent.length === 2);
	await s.stop();
	await s.ends();
	await s.sees(`line: ${text("stop")}`);
	assert.equal(s.got().length, 1);
	assert.deepEqual((await lines(s)).sort(), [`line: ${text("tooSoon")}`, `line: ${text("stop")}`].sort());
	await s.send("next");
	await s.ends(2);
	assert.deepEqual(s.got().slice(1), ["next"]);
});

it("6 allow: an error after Tom's yes never says that the command didn't run", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "make"], ["ask", "a"], ["wait", 1_500], ["done", "a", "built"], ["text", "Built."]));
	await s.answer((await s.card()).request, true);
	await s.ends();
	const rows = await s.rows();
	assert.ok(rows.every((row) => !row.includes("[no]")), JSON.stringify(rows));
	assert.ok(rows.includes("output: [ran] built"), JSON.stringify(rows));
	assert.deepEqual([s.replies(), await s.outcomes()], [["allow"], ["finished"]]);
});

it("17 crash: an old card goes away although the first lookup fails", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "make"], ["ask", "a"], ["wait", 9_000]));
	await s.card();
	process.kill((await s.workerPid())!, "SIGKILL");
	await s.sees(`line: ${text("restarted")}`);
	await eventually("the card is gone", s.cards, (cards) => cards.length === 0);
});

it("17 crash: looking for old cards again never takes back one of this worker's own", async () => {
	const s = await roam.session();
	const asks = play(["start", "a", "make"], ["ask", "a"], ["wait", 9_000]);
	await s.send(asks);
	await s.card();
	// The first look for old ones failed, so the next card, in a fork of the chat, looks again.
	s.probe("fork", asks);
	await eventually("both cards wait", s.cards, (cards) => cards.length === 2);
	await pause(500);
	assert.equal((await s.cards()).length, 2);
	await s.stop();
});

it("27 stop then send: AGY's own work starts while Tom's message is on its way", async () => {
	const s = await roam.session({ mode: "slow-set:1000" });
	await s.send(play(["text", "Done."], ["end", "end_turn"], ["wait", 500], ["start", "a", "make"], ["wait", 9_000]));
	await eventually("AGY's turn ends", s.outcomes, (all) => all.length === 1);
	await s.pickAgy("gemini-4-hydrogen", "high");
	await s.send("use pnpm");
	await eventually("AGY works by itself", s.log, (rows) => JSON.stringify(rows).includes('"toolCallId":"a"'));
	await s.stop();
	await s.sees(`line: ${text("tooSoon")}`);
	// Longer than AGY waits here for a run that shows its work.
	await pause(5_500);
	assert.deepEqual([await s.outcomes(), s.calls("session/cancel").length], [["finished"], 1]);
	await s.send("next");
	await s.ends(2);
	assert.deepEqual([s.got().slice(1), s.pids().filter(alive).length], [["next"], 1]);
});

it("93 pictures of several messages: those past AGY's limit stay behind, and the chat goes on", async () => {
	const s = await roam.session({ mode: "whole" });
	for (const name of ["a.png", "b.png", "c.png"]) writeFileSync(join(s.folder, name), Buffer.from(PNG, "base64"));
	const [a, b, c] = [await s.file("a.png"), await s.file("b.png"), await s.file("c.png")];
	// While AGY waits for Tom, his messages wait too, and then go together.
	await s.send(play(["start", "a", "make"], ["ask", "a"], ["done", "a", "built"], ["text", "Built."]));
	const { request } = await s.card();
	await s.send("one ", { parts: [a, " ", b] });
	await s.send("two ", { parts: [c] });
	await eventually("both wait", s.queued, (all) => all.length === 2);
	await s.answer(request, true);
	await s.ends();
	const at = (name: string) => `@${join(s.folder, name)}`;
	const got = s.got().slice(1).join("\n\n");
	assert.equal(got, `one [Image #1] ${at("a.png")} [Image #2] ${at("b.png")}\n\ntwo ${at("c.png")} (this picture isn't attached)`);
	assert.deepEqual([s.got().length, s.pictures().map((each) => each.length)], [2, [0, 2]]);
	assert.match((await lines(s)).join(), /^line: AGY wasn't shown c\.png\. It gets up to four/);
	await s.send("next");
	await s.ends(2);
	assert.equal(s.got().at(-1), "next");
});
