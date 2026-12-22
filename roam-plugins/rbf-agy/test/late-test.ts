import assert from "node:assert/strict";
import { after, beforeEach, it } from "node:test";
import { eventually, play, Roam } from "./sessions.ts";

let roam: Roam;
// Not `before`: it also runs in a file where no test has the name asked for, and then nothing closes Roam.
beforeEach(async () => {
	roam ??= await Roam.start({ edits: [["contract.ts", "APPROVAL_MS = 15 * 60_000;", "APPROVAL_MS = 1_000;"]] });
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
});
