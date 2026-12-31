import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, it } from "node:test";
import { callAnswer } from "@earendil-works/pi-roam/v1/testing";
import { build } from "esbuild";
import { STEP_TOOL } from "../contract.ts";
import type { AcpToolUpdate } from "../lib/agy-acp-session.ts";
import type * as TurnCode from "../turn.ts";
import { look } from "./look.ts";
import { eventually, pause, play, Roam, text } from "./sessions.ts";

let roam: Roam;
// Not `before`: it also runs in a file where no test has the name asked for, and then nothing closes Roam.
beforeEach(async () => {
	roam ??= await Roam.start({ script: ["Other here.", callAnswer(STEP_TOOL, { name: "x", kind: "x", title: "x" }), "Other again."] });
});
after(() => roam?.close());

const count = (words: string, one: string) => words.split(one).length - 1;

it("3 change model: AGY gets the new model and effort before the next message", async () => {
	const s = await roam.session();
	await s.send("one");
	await s.ends();
	await s.pickAgy("gemini-4-hydrogen", "high");
	await s.send("two");
	await s.ends(2);
	const prompts = s.calls("session/prompt");
	assert.equal(new Set(prompts.map(({ sessionId }) => sessionId)).size, 1);
	const order = s.log().flatMap(({ in: call }) => (call?.method === "session/set_config_option" ? [`${call.params!.value}`] : call?.method === "session/prompt" ? ["prompt"] : []));
	assert.deepEqual(order.slice(order.indexOf("prompt") + 1), ["gemini-4-hydrogen", "high", "prompt"]);
});

it("3 change model: AGY refuses the change, and gets no message", async () => {
	const s = await roam.session({ mode: "effort-fails" });
	await s.send("one");
	await s.sees("line: AGY could not switch to Gemini Neon, low. Your message was not sent. Pick another one and send it again.");
	assert.deepEqual(s.got(), []);
});

it("4 live text: a piece shows before AGY sends the last, and thinking shows above it", async () => {
	const s = await roam.session();
	await s.send(play(["think", "Weighing it."], ["text", "One. "], ["wait", 1500], ["text", "Two. "], ["text", "Three."]));
	await eventually("the first piece shows while AGY writes", s.live, (live) => live.includes("One.") && !live.includes("Three."));
	assert.deepEqual(await s.outcomes(), []);
	await s.ends();
	assert.deepEqual((await s.rows()).slice(1), ["thinking: Weighing it.", "text: One. Two. Three."]);
});

it("4 live text: the page shows the first piece while AGY writes, and what it thought above it", async () => {
	const s = await roam.session();
	const w = await look(s);
	try {
		await w.sees("Start of conversation");
		await s.send(play(["think", "Weighing it."], ["text", "One. "], ["wait", 2_500], ["text", "Two. "], ["text", "Three."]));
		// Tom's message holds each word once.
		await eventually("the first piece shows", async () => count(await w.words(), "One."), (times) => times === 2);
		assert.equal(count(await w.words(), "Three."), 1);
		assert.deepEqual(await s.outcomes(), []);
		await w.shot("4-live-text");
		await w.sees("One. Two. Three.");
		const words = await w.words();
		assert.ok(words.lastIndexOf("Thought", words.indexOf("One. Two. Three.")) > 0, words);
	} finally {
		await w.close();
	}
});

it("5 order: text AGY wrote before a step stays above it, while the step runs and after", async () => {
	const s = await roam.session();
	await s.send(play(["text", "Looking."], ["start", "a", "ls"], ["wait", 1500], ["done", "a", "a.txt"], ["text", "One file."], ["start", "b", "cat a.txt"], ["done", "b", "hello"], ["text", "It says hello."]));
	assert.deepEqual((await s.sees("step: ls")).slice(1), ["text: Looking.", "step: ls"]);
	await s.ends();
	assert.deepEqual((await s.rows()).slice(1), [
		"text: Looking.",
		"step: ls",
		"output: [ran] a.txt",
		"text: One file.",
		"step: cat a.txt",
		"output: [ran] hello",
		"text: It says hello.",
	]);
	assert.equal(s.got().length, 1);
});

it("9 question: Tom sends it to the chat, and his next message answers it", async () => {
	const s = await roam.session();
	await s.send("[question-fallback]");
	await s.answer((await s.card()).request, false);
	await s.ends();
	assert.match(JSON.stringify(s.log()), /The user closed the question without answering/);
	assert.match((await s.rows()).at(-1)!, /Which colour do you want\?\n\n1\. \(Recommended\) Blue/);
	await s.send("blue");
	await s.ends(2);
	assert.deepEqual(s.got(), ["[question-fallback]", "blue"]);
	assert.equal(s.calls("session/new").length, 1);
});

it("11 steps: how each step ends", async () => {
	const s = await roam.session();
	await s.send(
		play(["start", "a", "true"], ["done", "a", ""], ["start", "b", "false"], ["fail", "b", "exit 1"], ["edit", "c", "/tmp/notes.md"], ["done", "c", "ok"], ["other", "d", "Search the web"], ["done", "d", "3 hits"]),
	);
	await s.ends();
	assert.deepEqual((await s.rows()).slice(1), [
		"step: true",
		"output: [ran] No output",
		"step: false",
		"output: [failed] exit 1",
		"step: /tmp/notes.md",
		"output: [ran] ok",
		"step: Search the web",
		"output: [ran] 3 hits",
	]);
});

it("11 steps: an output over 64 KB keeps its end, and says how much was left out", async () => {
	const s = await roam.session();
	await s.send("[big]");
	await s.ends();
	const output = (await s.rows()).find((row) => row.startsWith("output"))!;
	assert.match(output, /^output: \[ran\] \[522 KB left out\]\nx+$/);
	assert.ok(output.length < 65_700);
});

/** Node runs no TypeScript whose constructors declare fields, so this builds it first. */
async function turnCode() {
	const outfile = join(tmpdir(), "turn.mjs");
	await build({ entryPoints: [join(import.meta.dirname, "../turn.ts")], bundle: true, packages: "external", platform: "node", format: "esm", outfile });
	return (await import(outfile)) as typeof TurnCode;
}

it("4 live text: waiting for AGY's next words leaves nothing behind on Roam's stop signal", async () => {
	const { Turn } = await turnCode();
	const turn = new Turn({} as never, { id: "", name: "" }, new Map());
	const { signal } = new AbortController();
	for (const words of ["One. ", "Two."]) {
		const next = turn.next(signal);
		turn.show({ text: words });
		assert.deepEqual(await next, { text: words });
	}
	assert.equal(getEventListeners(signal, "abort").length, 0);
});

it("11 steps: a step that ended keeps its end, and an open question about it closes", async () => {
	const { Ask, Turn } = await turnCode();
	const turn = new Turn({} as never, { id: "", name: "" }, new Map());
	turn.tool({ toolCallId: "a", kind: "execute", title: "make" } as AcpToolUpdate);
	const step = turn.steps.get("a")!;
	const heard: string[] = [];
	turn.asks.add((step.ask = new Ask({} as never, (answer) => heard.push(answer))));
	turn.tool({ toolCallId: "a", status: "completed", rawOutput: { output: "built" } } as unknown as AcpToolUpdate);
	assert.deepEqual([turn.asking, heard], [false, ["closed"]]);
	turn.settle(step, "no");
	assert.deepEqual(step.end, { state: "ran", output: "built" });
});

it("34 AGY says no: it reports other settings in the middle of a turn, and nothing goes to that chat anymore, as in Pi", async () => {
	const s = await roam.session();
	await s.send("[diverge]");
	await s.sees(`line: AGY reported different settings for this turn. The task may have run. Review its results before sending again.`);
	assert.deepEqual(await s.outcomes(), ["unknown diverged"]);
	assert.ok((await s.rows()).some((row) => row.startsWith("text: ")));
	await s.send("carry on");
	await s.sees(`line: ${text("unknownOutcome")}`);
	assert.deepEqual(s.got(), ["[diverge]"]);
});

it("11 steps: a file change AGY asks about without announcing it first still names its file", async () => {
	const s = await roam.session();
	const file = "/src/notes.md";
	await s.send(play(["ask", "a", { name: "write_to_file", kind: "edit", title: "Write a file", rawInput: { TargetFile: file } } as never], ["wait", 300]));
	await s.answer((await s.card()).request, false);
	await s.ends();
	assert.deepEqual((await s.rows()).slice(1, 3), [`step: ${file}`, `output: [no] You said no. AGY didn't change it.`]);
});

it("11 steps: AGY goes on while a command runs, and the output comes as a new row", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "npm test"], ["text", "Meanwhile."], ["wait", 1500], ["done", "a", "42 passed"], ["text", "All good."]));
	await s.sees("Meanwhile.");
	assert.deepEqual(await s.outcomes(), []);
	await s.ends();
	assert.deepEqual((await s.rows()).slice(1), [
		"step: npm test",
		"output: [left] Still running. AGY carried on.",
		"text: Meanwhile.",
		"step: npm test",
		"output: [ran] 42 passed",
		"text: All good.",
	]);
});

it("12 two sessions: each has its own AGY, folder and messages", async () => {
	const [a, b] = await Promise.all([roam.session(), roam.session()]);
	await Promise.all([a.send("for a"), b.send("for b")]);
	await Promise.all([a.ends(), b.ends()]);
	assert.deepEqual([a.got(), b.got()], [["for a"], ["for b"]]);
	const [idA, idB] = [a, b].map((s) => s.calls("session/prompt")[0]!.sessionId);
	assert.notEqual(idA, idB);
	assert.deepEqual([a, b].map((s) => s.calls("session/new")[0]!.cwd), [a.folder, b.folder]);
});

it("14 come back: AGY gets nothing after another provider answered", async () => {
	const s = await roam.session();
	await s.send(play(["text", "Looking."], ["start", "a", "ls"], ["done", "a", "a.txt"], ["text", "One file."]));
	await s.ends();
	await s.pickOther();
	await s.send("hello other");
	await s.sees("text: Other again.");
	const seen = JSON.stringify(s.requests().filter(({ model }) => model === "faux-1").at(-1)!.messages);
	for (const words of ["Looking.", "a.txt", "One file."]) assert.ok(seen.includes(words), words);
	await s.pickAgy();
	await s.send("back to you");
	await s.sees("line: AGY didn't see the messages since its last answer. Your message was not sent. Start a new session to use AGY.");
	assert.equal(s.got().length, 1);
});

it("14 come back: AGY's first message goes alone after another provider answered, and says so", async () => {
	const s = await roam.session({ other: true });
	await s.send("for the other");
	await s.sees("Other here.");
	await s.pickAgy();
	await s.send("for AGY");
	await s.ends();
	assert.deepEqual(s.got(), ["for AGY"]);
	assert.deepEqual((await s.rows()).slice(-3), ["me: for AGY", `line: ${text("newContext")}`, "text: Hello from ACP."]);
	await s.send("again");
	await s.ends(2);
	assert.equal((await s.rows()).filter((row) => row.includes(text("newContext"))).length, 1);
});

it("14 come back: Roam's search finds a word of AGY's first piece of text", async () => {
	const s = await roam.session();
	await s.send(play(["text", "The zanzibar module is first."], ["start", "a", "ls"], ["done", "a", "a.txt"], ["text", "One file."]));
	await s.ends();
	const w = await look(s);
	try {
		await w.press("Search");
		await w.browser.wait(`!!document.querySelector("input[role=combobox]")`);
		await w.browser.type("input[role=combobox]", "zanzibar");
		await w.sees("Search messages for “zanzibar”");
		await w.browser.enter();
		await w.browser.wait(`/Errands · Project\\s+The zanzibar module is first\\./.test(document.body.innerText)`);
		await w.shot("14-search");
	} finally {
		await w.close();
	}
});

it("14 come back: a forked conversation gets an AGY chat of its own", async () => {
	const s = await roam.session();
	await s.send("one");
	await s.ends();
	s.probe("fork");
	await s.gets("psst");
	await s.send("two");
	await s.ends(2);
	const [first, forked, second] = s.calls("session/prompt").map(({ sessionId }) => sessionId);
	assert.deepEqual(s.got(), ["one", "psst", "two"]);
	assert.deepEqual([s.calls("session/new").length, first === forked, first === second], [2, false, true]);
	assert.ok((await s.rows()).every((row) => !row.includes("psst")));
});

it("14 come back: another model that calls AGY's step tool gets an error", async () => {
	const s = await roam.session({ other: true });
	await s.send("one");
	await s.sees("Other here.");
	await s.send("two");
	await s.sees("output (error): This tool runs nothing. Only AGY uses it.");
	assert.deepEqual(s.pids(), []);
});

it("20 roam's own: compaction and a direct request send AGY nothing", async () => {
	const s = await roam.session();
	await s.send("[huge]");
	await s.ends();
	await s.send("one");
	await s.ends(2);
	await assert.rejects(s.compact(), /nothing to compact yet/);
	s.probe("direct");
	const [answer] = await eventually("the direct request is answered", s.directAnswers, (all) => all.length > 0);
	assert.equal(answer, "error: AGY answers only messages typed in a session.");
	await s.send("two");
	await s.ends(3);
	assert.deepEqual(s.got(), ["[huge]", "one", "two"]);
});

it("21 logs: nothing Tom or AGY wrote is in a log", async () => {
	// test.sh looks for this word in everything the run printed.
	const word = "log-marker-21";
	const s = await roam.session();
	await s.send(play(["text", word], ["start", "a", word], ["done", "a", word]));
	await s.send(`/goal ${word}`);
	await s.ends();
	await s.send(play(["quiz", "b", [{ q: word, options: [word, "other"] }]]));
	await s.pickIn((await s.card()).request, [{ picks: [1], text: word }]);
	await s.ends(2);
	await pause(300);
});
