import assert from "node:assert/strict";
import { after, beforeEach, it } from "node:test";
import { play, Roam, text } from "./sessions.ts";

let roam: Roam;
// Not `before`: it also runs in a file where no test has the name asked for, and then nothing closes Roam.
beforeEach(async () => {
	roam ??= await Roam.start();
});
after(() => roam?.close());

it("17 crash: Roam restarts between turns and in the middle of one", async () => {
	const between = await roam.session();
	const during = await roam.session();
	const asked = await roam.session();
	const long = play(["text", "Building."], ["start", "a", "make"], ["wait", 20_000]);
	await between.send(play(["text", "Looking."], ["start", "a", "ls"], ["done", "a", "a.txt"], ["text", "One file."]));
	await between.ends();
	const before = await between.rows();
	await during.send(long);
	await during.sees("step: make");
	await asked.send(play(["start", "a", "npm test"], ["ask", "a"], ["done", "a", "ok"]));
	const { request } = await asked.card();

	await roam.restart();
	assert.deepEqual(await between.rows(), before);
	await between.send("next");
	await between.ends(2);
	assert.equal(between.calls("session/new").length, 1);
	assert.equal(new Set(between.calls("session/prompt").map(({ sessionId }) => sessionId)).size, 1);

	await during.sees(`line: ${text("restarted")}`);
	for (const nth of [1, 2]) {
		await during.send("carry on");
		await during.sees(`line: ${text("unknownOutcome")}`, nth);
	}
	assert.deepEqual(during.got(), [long]);

	await asked.sees(`line: ${text("restarted")}`);
	assert.deepEqual([await asked.cards(), asked.replies()], [[], ["cancelled"]]);
	await assert.rejects(asked.answer(request, true));
});
