// The approval card as someone else in the same Roam sees it.
import assert from "node:assert/strict";
import { after, beforeEach, it } from "node:test";
import { context, page } from "./roam.ts";
import { agyInFolders, play, Roam } from "./sessions.ts";

let roam: Roam;
let w: Awaited<ReturnType<typeof page>>;
// Not `before`: it also runs in a file where no test has the name asked for, and then nothing closes Roam.
beforeEach(async () => {
	process.env.RBF_AGY_BIN = agyInFolders();
	w ??= await page(async (server) => {
		roam = await Roam.in(server);
		return roam.guest("Ann");
	});
});
after(() => w?.close(context));

it("19 someone else: sees that there's a request, not what it asks, and has nothing to press", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "npm test"], ["ask", "a"], ["done", "a", "ok"]));
	const { request } = await s.card();
	const buttons = () => w.browser.evaluate(`[...document.querySelectorAll("button")].filter((each) => each.checkVisibility() && /^(Allow|Decline)$/.test(each.innerText.trim())).length`);
	await w.open(s.path);
	await w.sees("Agent sent a request");
	await w.shot("19-guest-chat");
	assert.doesNotMatch(await w.words(), /AGY asks/);
	assert.equal(await buttons(), 0);
	for (const [name, path] of [
		["list", ""],
		["card", `/${request}`],
	]) {
		await w.open(`/at/w/${roam.home}/-/~inbox${path}?app=pi.coding.app`);
		await w.sees("Requests from your agents");
		await w.shot(`19-guest-inbox-${name}`);
		assert.equal(await buttons(), 0);
		assert.doesNotMatch(await w.words(), /npm test/);
	}
	assert.deepEqual([s.replies(), (await s.cards()).length], [[], 1]);
	await s.answer(request, false);
	await s.ends();
});
