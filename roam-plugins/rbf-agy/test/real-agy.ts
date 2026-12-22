// The real AGY, and no prompt: test.sh runs this only by name, and only through no-prompt.cjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, it } from "node:test";
import { alive, eventually, Roam, text } from "./sessions.ts";

let roam: Roam;
after(() => roam?.close());

it("22 real agy, no prompt: opens, takes a model and effort, closes, and goes on in the same chat", async () => {
	roam = await Roam.start({ idleMs: 1_000 });
	process.env.RBF_AGY_BIN = process.env.AGY_REAL_NO_PROMPT;
	const s = await roam.session({ effort: "low" });
	const log = () => readFileSync(join(s.folder, "real.log"), "utf8").trim().split("\n");
	const pids = () => log().flatMap((line) => (line.startsWith("pid ") ? [Number(line.slice(4))] : []));
	const gone = () => eventually("AGY's process ends", () => pids().filter(alive), (left) => left.length === 0);
	// AGY's own command: the plugin starts AGY to ask for its list, and then doesn't send it.
	await s.send("/goal one");
	await s.sees(`line: ${text("command", "goal")}`);
	await gone();
	await s.pickAgy("gemini-4-hydrogen", "high");
	await s.send("/goal two");
	await s.sees(`line: ${text("command", "goal")}`, 2);
	await gone();
	const calls = log().filter((line) => !line.startsWith("pid "));
	console.log(calls.join("\n"));
	const session = calls.find((line) => line.startsWith("session/close"))!.split(" ")[1];
	assert.ok(session);
	assert.deepEqual(calls.filter((line) => /new|resume|close|blocked/.test(line)), ["session/new", `session/close ${session}`, `session/resume ${session}`, `session/close ${session}`]);
	assert.ok(calls.includes(`session/set_config_option ${session} model gemini-4-hydrogen`));
	assert.equal(pids().length, 2);
	assert.deepEqual(await s.outcomes(), []);
});
