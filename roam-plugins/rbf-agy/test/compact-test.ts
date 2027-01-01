// Tom's `/compact` in an AGY chat: AGY shortens its own context.
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { DESKTOP, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { CompactEntry } from "../contract.ts";
import { look } from "./look.ts";
import { alive, type Edit, eventually, pause, play, type PlayStep, Roam, sends, type Session, text } from "./sessions.ts";

const T = { timeout: 120_000 };
let roam: Roam;
afterEach(() => roam?.close());

const COMPACT = "/compact";
const sent = (s: Session) => s.got().filter((each) => each === COMPACT).length;
const lines = async (s: Session) => (await s.rows()).filter((row) => /^(line|error|own)/.test(row)).map((row) => row.replace(/^line: /, ""));
const says = (s: Session, words: string) => eventually(`the chat says "${words}"`, () => lines(s), (all) => all.at(-1) === words);
const oneChat = (s: Session) => assert.deepEqual([s.calls("session/new").length, new Set(s.calls("session/prompt").map(({ sessionId }) => sessionId)).size], [1, 1]);
const DONE = text("compacted");
const CUT = text("compactUnsure");
/** The last look before `/compact` goes out. */
const LAST = "		if ((await switched()) || signal.aborted) return true;\n";
const PROMPT_BOX = join(process.env.AGY_REPO!, "roam-plugins/rbf-agent-prompt-box");

async function chat({ mode = "", edits = [] as Edit[], first = play(["count", 300_000], ["text", "Hello."]) } = {}): Promise<Session> {
	roam = await Roam.start({ edits });
	const s = await roam.session({ mode });
	await s.send(first);
	await s.ends();
	return s;
}
/** AGY is in the middle of it, until the file `release` is there. */
async function holding(more = "", edits: Edit[] = [], words = "Hello.") {
	const s = await chat({ mode: `compact:hold${more}`, edits, first: play(["count", 300_000], ["text", words]) });
	const over = s.compact();
	over.catch(() => {});
	await s.gets(COMPACT);
	return { s, over };
}

it("110 compact: AGY gets its own once, the chat keeps every message, and the next one goes on in it", T, async () => {
	const s = await chat();
	const before = await s.rows();
	await s.compact();
	assert.deepEqual(await s.rows(), [...before, `line: ${DONE}`]);
	assert.equal((await s.entries()).filter(({ head }) => head !== undefined).length, 0, "Roam cut its own copy");
	await s.send("still there?");
	await s.ends(2);
	assert.deepEqual(s.got().slice(1), [COMPACT, "still there?"]);
	assert.equal(s.pids().length, 1);
	oneChat(s);
});

it("110 compact: after a restart, on the model AGY had, and the next message on the picked one", T, async () => {
	const s = await chat();
	await roam.restart();
	await s.pickAgy("gemini-4-neon", "high");
	await s.compact();
	await says(s, DONE);
	const set = () => s.calls("session/set_config_option").map(({ value }) => value);
	const before = set().filter((value) => value === "high").length;
	await s.send("harder");
	await s.ends(2);
	assert.deepEqual([before, set().filter((value) => value === "high").length, sent(s)], [0, 1, 1]);
	assert.deepEqual((await s.sent()).map(({ effort }) => effort), ["low", "high"]);
	oneChat(s);
});

it("110 compact: another company's model still gets the whole chat, and keeps Roam's own /compact", T, async () => {
	const s = await chat({ first: play(["text", "An older answer."]) });
	await s.compact();
	await s.pickOther();
	await s.send("and you?");
	await eventually("it's asked", s.requests, (all) => all.length > 0);
	assert.ok(JSON.stringify(s.requests().at(-1)!.messages).includes("An older answer."));
	await s.rests();
	await assert.rejects(s.compact(), /nothing to compact yet/);
	assert.equal(sent(s), 1);
	const other = await roam.session({ other: true });
	for (const words of ["hi", "long ".repeat(40_000), "more"]) {
		await other.send(words);
		await eventually("it's answered", other.rows, (rows) => rows.at(-1) === "text: Other here.");
		await other.rests();
	}
	await other.compact();
	assert.equal((await other.entries()).filter(({ head }) => head !== undefined).length, 1);
	assert.deepEqual(other.pids(), []);
});

const SAID = (words: string) => text("compactWords", words);
const ENDS: [string, string, "goes on" | "opened again"][] = [
	["thought", DONE, "goes on"],
	["newline", DONE, "goes on"],
	["words", SAID("I can't compact this right now"), "goes on"],
	["words-ansi", SAID("No"), "goes on"],
	["refuse", text("compactRefused", "Invalid prompt: compaction is not available now"), "goes on"],
	["refuse-none", text("compactRefused", ""), "goes on"],
	["tool", CUT, "opened again"],
	["error", CUT, "opened again"],
	["max-tokens", CUT, "opened again"],
	["diverge", CUT, "opened again"],
	["die", CUT, "opened again"],
];
for (const [how, words, then] of ENDS)
	it(`111 compact ends: ${how}`, T, async () => {
		const s = await chat({ mode: `compact:${how}` });
		await s.compact();
		await says(s, words);
		await s.send("still there?");
		await s.ends(2);
		assert.deepEqual([(await lines(s)).length, sent(s), s.got().at(-1), s.pids().length], [1, 1, "still there?", then === "goes on" ? 1 : 2]);
		oneChat(s);
	});

for (const how of ["cancelCompaction", "stop"] as const)
	for (const answers of [true, false])
		it(`112 compact ${how === "stop" ? "Stop" : "Cancel"}: AGY ${answers ? "stops" : "doesn't answer"}`, T, async () => {
			const { s, over } = await holding(answers ? "" : ",cancel-timeout");
			assert.equal(await s.compacting(), 1);
			await s[how]();
			await over;
			await says(s, answers ? text("compactCancelled") : CUT);
			assert.ok(s.order().includes("session/cancel"));
			assert.equal(await s.compacting(), 0);
			await s.send("still there?");
			await s.ends(2);
			assert.deepEqual([s.got().at(-1), sent(s), s.pids().length], ["still there?", 1, answers ? 1 : 2]);
		});

it("112 compact: when AGY can't be proved gone, the next message is refused, also one that waits", T, async () => {
	const { s, over } = await holding(",cancel-timeout", [["chat.ts", `?.retirement === "complete"`, `?.retirement === "never"`]]);
	await s.send("meanwhile");
	await pause(300);
	await s.cancelCompaction();
	await over;
	await s.sees(text("unknownOutcome"));
	assert.deepEqual(await lines(s), [text("compactUnsafe"), text("unconfirmed"), text("unknownOutcome")]);
	assert.ok(!s.got().includes("meanwhile"));
});

/** More than Roam keeps out of a compaction of its own. */
const LONG = "An answer with quite a few words. ".repeat(4_000);
for (const how of ["Roam is restarted", "the worker dies"])
	for (const other of ["", "a short chat", "a long chat"])
		it(`113 compact: ${how} in the middle${other ? `, and another company's model is picked in ${other}` : ""}, and it isn't sent again`, T, async () => {
			const { s, over } = await holding("", [], other === "a long chat" ? LONG : "Hello.");
			if (other) await s.pickOther();
			const ended = over.catch(() => {});
			if (how === "the worker dies") process.kill((await s.workerPid())!, "SIGKILL");
			else await roam.restart();
			await ended;
			// In a short chat Roam finds nothing to cut for the other model, and asks no plugin.
			if (other !== "a short chat") await s.sees("compaction.");
			await eventually("Roam's row goes", s.compacting, (count) => count === 0);
			await pause(1_500);
			const said = await lines(s);
			assert.ok(said.length === (other === "a short chat" ? said.length && 1 : 1) && said.every((each) => [CUT, text("compactCancelled")].includes(each)), JSON.stringify(said));
			assert.deepEqual([sent(s), (await s.entries()).filter(({ head }) => head !== undefined).length], [1, 0]);
			assert.equal((await s.entries()).filter((entry) => CompactEntry.is(entry)).length, 1);
			if (other) return;
			await s.send("still there?");
			await s.ends(2);
			assert.deepEqual([s.got().at(-1), sent(s)], ["still there?", 1]);
			oneChat(s);
		});

for (const how of ["Roam is restarted", "the worker dies"])
	it(`113 compact: ${how} while it waits for AGY's turn, and the chat says what it says without it`, T, async () => {
		const s = await chat();
		await s.send(play(["start", "a", "make"], ["wait", 30_000], ["done", "a", "built"]));
		await s.sees("step: make");
		const over = s.compact().catch(() => {});
		await eventually("Roam's row shows", s.compacting, (count) => count === 1);
		if (how === "the worker dies") process.kill((await s.workerPid())!, "SIGKILL");
		else await roam.restart();
		await over;
		await s.entries();
		await eventually("Roam's row goes", s.compacting, (count) => count === 0);
		await pause(2_000);
		const said = await lines(s);
		assert.deepEqual([sent(s), said.filter((each) => each.startsWith("error")), said.at(-1)], [0, [], "Earlier AGY work has an unknown outcome. Nothing was compacted."]);
	});

it("113 compact: the worker dies right after it was told, and it isn't told twice", T, async () => {
	const s = await chat({ edits: [["worker.ts", "						return stopsItself(api, context);\n					},\n				}),", "						await new Promise((done) => setTimeout(done, 2_000));\n						return stopsItself(api, context);\n					},\n				}),"]] });
	const over = s.compact("keep the names").catch(() => {});
	await says(s, text("compactInstructions"));
	process.kill((await s.workerPid())!, "SIGKILL");
	await over;
	await s.entries();
	await eventually("Roam's row goes", s.compacting, (count) => count === 0);
	assert.deepEqual(await lines(s), [text("compactInstructions")]);
});

it("114 compact: a message sent meanwhile waits, and reaches AGY after it, once", T, async () => {
	const { s, over } = await holding();
	await s.send("meanwhile");
	await pause(1_500);
	assert.deepEqual([s.got().includes("meanwhile"), s.pids().length], [false, 1]);
	s.set("release");
	await over;
	await s.ends(2);
	assert.deepEqual([s.got().slice(1), s.pids().length], [[COMPACT, "meanwhile"], 1]);
	assert.deepEqual((await s.rows()).slice(2), ["me: meanwhile", `line: ${DONE}`, "text: Hello from ACP."]);
});

for (const restarted of [false, true])
	it(`114 compact: another company's model asked meanwhile${restarted ? ", right after a restart," : ""} stops AGY first`, T, async () => {
		const s = await chat({ mode: "compact:hold" });
		if (restarted) await roam.restart();
		const over = s.compact();
		await s.gets(COMPACT);
		const agy = s.pids().at(-1)!;
		await s.pickOther();
		await s.send("and you?");
		await s.sees("Other here.");
		assert.equal(alive(agy), false);
		await over;
		assert.deepEqual([await lines(s), sent(s)], [[text("compactSwitched")], 1]);
	});

it("114 compact: another company's model picked before it went out, and it never goes", T, async () => {
	const s = await chat({ edits: [["chat.ts", LAST, `		await sleep(1_500);\n${LAST}`]] });
	const over = s.compact();
	await eventually("it's about to go", s.entries, (all) => all.some((entry) => CompactEntry.is(entry)));
	await s.pickOther();
	await over;
	assert.deepEqual([sent(s), await lines(s), s.pids().filter(alive)], [0, [], []]);
});

for (const [when, mode] of [["while AGY sets its model", "hold-set"], ["while AGY's list of commands is awaited", "no-commands"]] as const)
	for (const how of ["Cancel", "another company's model asked"])
		it(`114 compact: ${how} ${when}, and the chat says nothing of it`, T, async () => {
			const s = await chat();
			await roam.restart();
			s.set("mode", mode);
			const before = s.order().length;
			const over = s.compact();
			await eventually("it's under way", s.order, (all) => all.slice(before).includes(mode === "hold-set" ? "session/set_config_option" : "session/resume"));
			await pause(400);
			if (how === "Cancel") await s.cancelCompaction();
			else {
				await s.pickOther();
				await s.send("and you?");
				await s.sees("Other here.");
			}
			s.set("release");
			await over;
			await pause(300);
			assert.deepEqual([await lines(s), sent(s)], [[], 0]);
			if (how !== "Cancel") assert.deepEqual(s.pids().filter(alive), []);
		});

it("114 compact: a second one while Cancel waits for AGY is refused, and one after it goes", T, async () => {
	const { s, over } = await holding(",cancel-timeout");
	const cancelled = s.cancelCompaction();
	await pause(500);
	await assert.rejects(s.compact(), /already running/);
	await Promise.all([over, cancelled]);
	assert.deepEqual([sent(s), await lines(s)], [1, [CUT]]);
	s.set("release");
	await s.compact();
	assert.deepEqual([sent(s), await lines(s)], [2, [CUT, DONE]]);
});

it("114 compact: it ends unproved while a message is on its way, and the message is refused", T, async () => {
	const line = "		const { past, cut } = await this.#look(again);\n";
	const { s, over } = await holding(",cancel-timeout", [["chat.ts", `?.retirement === "complete"`, `?.retirement === "never"`], ["chat.ts", line, `${line}		if (this.#agy?.state === "prompting") await sleep(7_000);\n`]]);
	await s.send("meanwhile");
	await pause(500);
	await s.cancelCompaction();
	await over;
	await s.sees(text("unknownOutcome"));
	assert.ok(!s.got().includes("meanwhile"));
});

it("114 compact: a second one while it runs is refused, and AGY gets one", T, async () => {
	const { s, over } = await holding();
	await assert.rejects(s.compact(), /already running/);
	s.set("release");
	await over;
	assert.deepEqual([sent(s), await lines(s)], [1, [DONE]]);
});

const WORK: [string, PlayStep[], number][] = [
	["while AGY runs a command", [["start", "a", "make"], ["wait", 4_000], ["done", "a", "built"], ["text", "All done."]], 1],
	["while a subagent works", [...sends("s", "File Reader"), ["wait", 4_000], ["text", "All done."]], 1],
	["while AGY works by itself", [["text", "First."], ["end", "end_turn"], ["wait", 100], ["start", "a", "make"], ["wait", 2_500], ["done", "a", "built"], ["text", "All done."]], 2],
];
for (const [what, steps, turns] of WORK)
	for (const cancelled of [false, true])
		it(`115 compact ${what}${cancelled ? ", then cancelled" : ""}`, T, async () => {
			roam = await Roam.start();
			const s = await roam.session();
			await s.send(play(...steps));
			await s.sees(turns === 2 ? "step: make" : what.includes("subagent") ? "step: File Reader" : "step: make");
			const over = s.compact();
			await eventually("Roam's row shows", s.compacting, (count) => count === 1);
			if (turns === 1) {
				await s.send("also the tests");
				await s.gets("also the tests").catch(() => {});
			}
			assert.equal(sent(s), 0);
			if (cancelled) await s.cancelCompaction();
			await over;
			await s.ends(turns);
			await s.sees("text: All done.");
			if (!cancelled) await says(s, DONE);
			await pause(500);
			assert.deepEqual([sent(s), await s.outcomes(), s.pids().length], [cancelled ? 0 : 1, Array(turns).fill("finished"), 1]);
			if (!cancelled) assert.equal(s.got().at(-1), COMPACT);
		});

it("115 compact: AGY begins work of its own right before the send, and it waits for that", T, async () => {
	roam = await Roam.start({ edits: [["chat.ts", LAST, `		await sleep(2_000);\n${LAST}`]] });
	const s = await roam.session();
	await s.send(play(["text", "First."], ["end", "end_turn"], ["wait", 1_500], ["start", "a", "make"], ["wait", 2_500], ["done", "a", "built"], ["text", "On my own."]));
	await s.ends();
	await s.compact();
	await says(s, DONE);
	const rows = await s.rows();
	assert.ok(rows.indexOf("text: On my own.") !== -1 && rows.indexOf("text: On my own.") < rows.indexOf(`line: ${DONE}`), JSON.stringify(rows));
	assert.deepEqual([sent(s), (await s.entries()).filter((entry) => CompactEntry.is(entry)).length, await s.outcomes(), s.pids().length], [1, 2, ["finished", "finished"], 1]);
	// That work brought a count, and it isn't the size anymore.
	await roam.restart();
	const seen = new Set<unknown>();
	for (let i = 0; i < 100; i++, await pause(25)) seen.add((await s.context())?.used);
	assert.deepEqual([...seen].filter((used) => typeof used === "number"), []);
	assert.ok(seen.has(null));
});

const WITHIN: [string, string, string][] = [
	["before it looks at the chat", "		const seen = await this.#look(false);\n		const { last, pair }", "AGY begins work of its own"],
	["while it looks up the folder", "		if (!this.#free) return false;\n		let agy: AcpOwner;", "AGY begins work of its own"],
];
for (const [when, line, what] of WITHIN)
	it(`115 compact: ${what} ${when}, and ends it in peace`, T, async () => {
		roam = await Roam.start({ edits: [["chat.ts", line, `		await sleep(2_000);\n${line}`]] });
		const s = await roam.session();
		await s.send(play(["text", "First."], ["end", "end_turn"], ["wait", 1_200], ["start", "a", "make"], ["wait", 2_500], ["done", "a", "built"], ["text", "On my own."]));
		await s.ends();
		await s.compact();
		await says(s, DONE);
		assert.deepEqual([await s.outcomes(), sent(s), s.pids().length, (await lines(s)).filter((each) => !each.startsWith("own"))], [["finished", "finished"], 1, 1, [DONE]]);
	});

/** With nothing left to do, Roam ends the session's worker after its idle limit. */
const IDLE = 1_000;
const goesIdle = (s: Session) => eventually("the worker goes idle", s.workerPid, (pid) => pid === undefined);

it("115 compact: a command AGY left running ends during it, twice, and that's no answer", T, async () => {
	// The scripted AGY plays no step of an earlier turn during /compact, so the plugin hears of it from here.
	const prompt = "		const result = await agy.prompt([{ type: \"text\", text: \"/compact\" }]";
	const end = `		handlers.tool({ toolCallId: "a", status: "completed" }, 1);\n`;
	roam = await Roam.start({ idleMs: IDLE, edits: [["chat.ts", prompt, `${end}${end}${prompt}`]] });
	const s = await roam.session();
	await s.send(play(["start", "a", "make"], ["text", "Meanwhile."]));
	await s.ends();
	await s.compact();
	assert.deepEqual([await lines(s), sent(s), s.pids().length], [[DONE], 1, 1]);
	await goesIdle(s);
});

it("112 compact Cancel: a command AGY left running is over too", T, async () => {
	roam = await Roam.start({ idleMs: IDLE });
	const s = await roam.session({ mode: "compact:hold" });
	await s.send(play(["start", "a", "serve"], ["text", "It's up."]));
	await s.ends();
	const over = s.compact();
	await s.gets(COMPACT);
	await s.cancelCompaction();
	await over;
	await says(s, text("compactCancelled"));
	await goesIdle(s);
});

it("112 compact Cancel: while it looks whether AGY can go on, and the chat says nothing", T, async () => {
	const place = "		const place = await this.#place(seen, context);\n		if (signal.aborted)";
	const s = await chat({ edits: [["chat.ts", place, `		await sleep(1_500);\n${place}`]] });
	await s.pickOther();
	await s.send("and you?");
	await s.sees("Other here.");
	await s.rests();
	await s.pickAgy();
	const before = (await lines(s)).length;
	const over = s.compact();
	await eventually("Roam's row shows", s.compacting, (count) => count === 1);
	await pause(300);
	await s.cancelCompaction();
	await over;
	await pause(300);
	assert.deepEqual([(await lines(s)).length, sent(s)], [before, 0]);
});

it("114 compact: another company's model picked before it goes, and the chat says that AGY's command was stopped", T, async () => {
	const s = await chat({ first: play(["start", "a", "serve"], ["text", "It's up."]), edits: [["chat.ts", LAST, `		await sleep(1_500);\n${LAST}`]] });
	const over = s.compact();
	await eventually("it's about to go", s.entries, (all) => all.some((entry) => CompactEntry.is(entry)));
	await s.pickOther();
	await over;
	await says(s, text("switched"));
	assert.deepEqual([(await lines(s)).length, sent(s)], [1, 0]);
});

it("115 compact: AGY's turn is stored a moment after it ends, and doesn't count as cut off", T, async () => {
	const outcome = "		await this.#stored.outcome(turn.id, state, reason, this.#count);\n		this.roam.busy();";
	roam = await Roam.start({ edits: [["chat.ts", outcome, `		await sleep(1_500);\n${outcome}`]] });
	const s = await roam.session();
	await s.send(play(["start", "a", "make"], ["wait", 2_000], ["done", "a", "built"], ["text", "All done."]));
	await s.sees("step: make");
	await s.compact();
	await says(s, DONE);
	assert.deepEqual([sent(s), await s.outcomes(), await lines(s)], [1, ["finished"], [DONE]]);
});

it("115 compact: Roam keeps the worker while AGY is at it, with nobody looking", T, async () => {
	roam = await Roam.start({ idleMs: 1_000 });
	const s = await roam.session({ mode: "compact:hold" });
	await s.send("hi");
	await s.ends();
	void s.compact().catch(() => {});
	await s.gets(COMPACT);
	await pause(6_000);
	const worker = await s.workerPid();
	s.set("release");
	await says(s, DONE);
	assert.deepEqual([worker !== undefined, sent(s), s.pids().length], [true, 1, 1]);
});

it("116 compact refused: words after it, at once while AGY works", T, async () => {
	roam = await Roam.start();
	const s = await roam.session();
	await s.send(play(["start", "a", "make"], ["wait", 5_000], ["done", "a", "built"]));
	await s.sees("step: make");
	await s.compact("keep the names");
	await s.sees(text("compactInstructions"));
	assert.deepEqual([sent(s), await s.outcomes()], [0, []]);
});

it("116 compact refused: AGY had no message, has no such command, lists none, or can't start", T, async () => {
	roam = await Roam.start();
	const other = await roam.session({ other: true });
	await other.send("hi");
	await other.sees("Other here.");
	await other.rests();
	await other.pickAgy();
	await other.compact();
	assert.deepEqual([await lines(other), other.pids()], [[text("compactNothing")], []]);
	for (const [mode, words] of [["no-compact", text("compactMissing")], ["no-commands", text("compactNoList")]] as const) {
		const s = await roam.session({ mode });
		await s.send("hi");
		await s.ends();
		await s.compact();
		assert.deepEqual([await lines(s), sent(s)], [[words], 0]);
	}
	const s = await roam.session();
	await s.send("hi");
	await s.ends();
	await roam.restart();
	s.set("broken");
	await s.compact();
	assert.deepEqual([await lines(s), sent(s)], [["AGY could not start. Nothing was compacted."], 0]);
	s.unset("broken");
	await s.compact();
	assert.deepEqual([await lines(s), sent(s)], [["AGY could not start. Nothing was compacted.", DONE], 1]);
});

it("116 compact refused: AGY isn't signed in, or can't take the model of its last turn", T, async () => {
	roam = await Roam.start();
	for (const [mode, words] of [["signin-fails", "AGY needs you to sign in. Nothing was compacted."], ["effort-fails", "AGY could not switch to gemini-4-neon, low. Nothing was compacted."]] as const) {
		const s = await roam.session();
		await s.send("hi");
		await s.ends();
		await roam.restart();
		s.set("mode", mode);
		await s.compact();
		assert.deepEqual([await lines(s), sent(s)], [[words], 0]);
	}
});

it("116 compact refused: where AGY can't go on", T, async () => {
	const s = await chat();
	await s.pickOther();
	await s.send("and you?");
	await s.sees("Other here.");
	await s.rests();
	await s.pickAgy();
	await s.compact();
	assert.deepEqual([(await lines(s)).at(-1), sent(s)], ["AGY didn't see the messages since its last answer. Nothing was compacted.", 0]);
	const cut = await roam.session();
	await cut.send("hi");
	await cut.ends();
	await cut.send(play(["text", "Working."], ["wait", 30_000]));
	await cut.gets("Working.");
	await pause(500);
	process.kill((await cut.workerPid())!, "SIGKILL");
	await pause(1_000);
	await cut.compact();
	await cut.sees("Nothing was compacted.");
	assert.deepEqual([(await lines(cut)).at(-1), sent(cut)], ["Earlier AGY work has an unknown outcome. Nothing was compacted.", 0]);
});

it("117 compact: the count is gone from the send to AGY's next one, also after a restart", T, async () => {
	const { s, over } = await holding();
	const used = async () => (await s.context())?.used;
	await eventually("no count", used, (count) => count === null);
	s.set("release");
	await over;
	await pause(300);
	await eventually("still no count", used, (count) => count === null);
	assert.equal(await s.compacting(), 0);
	await roam.restart();
	await eventually("no count after the restart", used, (count) => count === null);
	await s.send(play(["count", 38_000], ["text", "Ok."]));
	await eventually("the new size", used, (count) => count === 38_000);
	await s.ends(2);
	await roam.restart();
	await s.compact();
	// The size is still known to this worker, though nobody had asked for it.
	assert.deepEqual([(await s.context())?.used, (await s.context())?.size], [null, 1_048_576]);
});

for (const promptBox of [false, true])
	it(`118 compact page: in ${promptBox ? "the agent prompt box" : "Roam's text box"}`, T, async () => {
		roam = await Roam.start({ plugins: promptBox ? [PROMPT_BOX] : [] });
		const s = await roam.session({ mode: "compact:hold" });
		await s.send(play(["count", 300_000], ["text", "Hello."]));
		await s.ends();
		const w = await look(s);
		try {
			const bar = () => w.browser.evaluate(`document.querySelector("[data-agy-context] [data-figure-value]")?.textContent ?? ""`) as Promise<string>;
			await eventually("the bar", bar, (words) => words.startsWith("300K/"));
			const box = `[contenteditable="true"], textarea`;
			await w.browser.type(box, COMPACT);
			if (promptBox) await w.browser.type(box, " ");
			await pause(300);
			await w.browser.enter();
			if (sent(s) === 0) await pause(400);
			if (sent(s) === 0) await w.browser.enter();
			await s.gets(COMPACT);
			await w.sees("Compacting context…");
			await eventually("no number", bar, (words) => words.startsWith("–/"));
			assert.equal(await w.browser.evaluate(`!!document.querySelector("[data-agy-context] [data-figure-loading]")`), true);
			await w.shots(`118-running-${promptBox ? "prompt-box" : "roam"}`);
			s.set("release");
			await w.sees(DONE);
			for (const [form, size] of [["desktop", DESKTOP], ["phone", PHONE]] as const) {
				await w.browser.size(size);
				await w.open(s.path);
				await eventually("still no number", bar, (words) => words.startsWith("–/"));
				await w.browser.evaluate(`document.querySelector("[data-agy-context]").click()`);
				await w.browser.wait(`!!document.querySelector("[data-agy-context-detail]")`);
				assert.ok(((await w.browser.evaluate(`document.querySelector("[data-agy-context-detail]").innerText`)) as string).includes(text("newSize")));
				await w.shots(`118-done-${promptBox ? "prompt-box" : "roam"}-${form}`);
			}
			assert.equal(sent(s), 1);
		} finally {
			await w.close();
		}
	});
