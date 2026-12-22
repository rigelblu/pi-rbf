// A chat drawn from what Roam stored: after a restart, without the plugin, and when another version of the plugin left it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { type Look, look } from "./look.ts";
import { copyPlugin, play, Roam, type Session, text } from "./sessions.ts";

let roam: Roam;
let w: Look;
const reopen = async (s: Session) => {
	await w?.close();
	w = await look(s);
};
afterEach(async () => {
	await w?.close();
	await roam?.close();
});

it("5 order: a press shows the output, also after Roam restarts, and the text is there without the plugin", async () => {
	const root = mkdtempSync(join(tmpdir(), "plugins-"));
	const plugin = join(root, "rbf-agy");
	copyPlugin(plugin);
	roam = await Roam.start({ sharedRoot: root });
	const s = await roam.session();
	await s.send(play(["text", "I'll look first."], ["start", "a", "ls -1"], ["done", "a", "a.txt\nb.txt"], ["text", "Two files."], ["edit", "b", "/tmp/a.txt"], ["done", "b", "ok"], ["end", "max_tokens"]));
	await s.ends();
	await s.send("/goal ship it");
	const whole = async (name: string) => {
		await w.inOrder("I'll look first.", "Ran ls -1", "Two files.", "Edited a.txt", text("limit"), text("command", "goal"));
		await w.draws(["Ran ls -1", "Edited a.txt"]);
		const [line, words] = await Promise.all([w.styleOf(text("limit")), w.styleOf("Two files.")]);
		assert.ok(line.size < words.size && line.color !== words.color, JSON.stringify([line, words]));
		assert.equal(await w.expanded(0), "false");
		assert.equal(await w.openStep(0), "a.txt\nb.txt");
		assert.equal(await w.expanded(0), "true");
		await w.shots(`5-order-${name}`);
		assert.deepEqual(w.browser.errors, []);
	};
	await reopen(s);
	await whole("live");
	await w.open(s.path);
	await whole("reopened");
	await roam.restart();
	await reopen(s);
	await whole("after-a-restart");
	await roam.restart(() => rmSync(plugin, { recursive: true }));
	await reopen(s);
	await w.inOrder("I'll look first.", "Two files.");
	await w.shots("5-order-without-the-plugin");
	assert.equal((await w.words()).split("Used agy_step").length, 3);
	assert.deepEqual(w.browser.errors, []);
	await roam.restart(() => copyPlugin(plugin));
	await reopen(s);
	await whole("put-back");
});

it("33 bad row: steps and lines this version can't read show as plain text, and the chat stays", async () => {
	roam = await Roam.start();
	const s = await roam.session();
	await s.send(play(["text", "Looking."], ["start", "a", "ls -1"], ["done", "a", "a.txt"], ["start", "b", "make"], ["done", "b", "built"], ["edit", "c", "/tmp/a.txt"], ["done", "c", "ok"], ["start", "d", "npm test"], ["fail", "d", "1 failed"], ["text", "Done."], ["end", "max_tokens"]));
	await s.ends();
	await s.send("/goal ship it");
	await s.sees(text("command", "goal"));
	const cut = await roam.session();
	await cut.send(play(["text", "Building."], ["start", "a", "make"], ["wait", 9_000]));
	await cut.sees("step: make");
	await cut.stop();
	await cut.ends();
	await roam.restart(() => {
		cut.rewrite('"title":"make","command":"make"', '"title":5');
		s.rewrite('"arguments":{"name":"run_command","kind":"execute","title":"ls -1","command":"ls -1"}', '"arguments":{}');
		s.rewrite('"text":"built"}],"details":{"state":"ran"}', '"text":"built"}],"details":{"state":"paused"}');
		s.rewrite('"text":"1 failed"}],"details":{"state":"failed"}', '"text":"1 failed"}]');
		s.rewrite('"reason":"limit","heard":false', '"reason":"tired","heard":false');
		s.rewrite('"reason":"command","about":["goal"]', '"reason":"later"');
	});
	await reopen(s);
	await w.draws(["Edited a.txt"]);
	await w.inOrder("Looking.", "agy_step\na.txt", "make\nbuilt", "Edited a.txt", "npm test\n1 failed", "Done.", "tired", "/goal ship it", "AGY\nlater");
	await w.shots("33-bad-row");
	await w.open(cut.path);
	await w.draws(["agy_step"]);
	await w.inOrder("Building.", "agy_step", text("stop"));
});

it("33 bad row: a card that can't be drawn still says what it asks, beside its Allow", async () => {
	roam = await Roam.start({ edits: [["web.tsx", "messages.message(kind)", "messages.message((undefined as unknown as { kind: typeof kind }).kind)"]] });
	const s = await roam.session();
	await s.send(play(["text", "Looking."], ["start", "a", "npm test"], ["ask", "a"], ["done", "a", "ok"]));
	await s.card();
	await reopen(s);
	await w.sees("Allow");
	await w.sees("AGY asks to run a command\nnpm test");
	await w.shots("33-bad-card");
	await w.press("Allow");
	await s.ends();
	assert.deepEqual(s.replies(), ["allow"]);
});
