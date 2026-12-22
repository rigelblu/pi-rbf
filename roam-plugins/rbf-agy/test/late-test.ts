// What happens when nobody answers: Tom his card, or Roam AGY. The limits are shortened, and Roam never learns that AGY works by itself.
import assert from "node:assert/strict";
import { after, beforeEach, it } from "node:test";
import { look } from "./look.ts";
import { alive, eventually, play, Roam, text } from "./sessions.ts";

let roam: Roam;
// Not `before`: it also runs in a file where no test has the name asked for, and then nothing closes Roam.
beforeEach(async () => {
	roam ??= await Roam.start({
		edits: [
			["contract.ts", "APPROVAL_MS = 15 * 60_000;", "APPROVAL_MS = 1_000;"],
			["lib/agy-acp-session.ts", "WAKE_ATTACH_MS = 15_000;", "WAKE_ATTACH_MS = 1_000;"],
			["chat.ts", "else await this.#stored.wake();", ""],
		],
	});
});
after(() => roam?.close());

it("25 a card nobody answers: AGY gets a no, once, and carries on", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "npm test"], ["ask", "a"], ["done", "a", "ok"], ["text", "Carrying on."]));
	const { request } = await s.card();
	await s.ends();
	assert.deepEqual(s.replies(), ["deny"]);
	assert.deepEqual((await s.rows()).slice(1), [
		"step: npm test",
		"output: [no] AGY's request was rejected after 15 minutes without an answer.",
		"text: Carrying on.",
	]);
	const { outcome } = await eventually("the card closes", () => s.read(request), (card) => card.outcome !== null);
	assert.equal(outcome!.kind, "expired");
	assert.equal(await roam.inbox(), 0);
	await assert.rejects(s.answer(request, true));
	assert.deepEqual(await s.outcomes(), ["finished"]);
	const w = await look(s);
	try {
		await w.draws(["Didn't run npm test"]);
		assert.equal(await w.openStep(0), "AGY's request was rejected after 15 minutes without an answer.");
	} finally {
		await w.close();
	}
});

it("24 works by itself: Roam starts no run for it, so AGY is closed and the chat says so", async () => {
	const s = await roam.session();
	await s.send(play(["text", "Done."], ["end", "end_turn"], ["wait", 300], ["start", "a", "make"], ["wait", 9_000]));
	await s.sees(`line: ${text("unconfirmed")}`);
	assert.deepEqual(await s.outcomes(), ["finished", "unknown unconfirmed"]);
	await eventually("AGY is gone", () => s.pids().filter(alive), (left) => left.length === 0);
	await s.send("carry on");
	await s.sees(`line: ${text("unknownOutcome")}`);
	assert.equal(s.got().length, 1);
});
