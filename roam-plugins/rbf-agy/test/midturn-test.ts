// What Tom does while AGY works: he sends more, or picks another model.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, beforeEach, it } from "node:test";
import { alive, eventually, pause, play, PNG, Roam, type Session, text } from "./sessions.ts";

let roam: Roam;
// Not `before`: it also runs in a file where no test has the name asked for, and then nothing closes Roam.
beforeEach(async () => {
	roam ??= await Roam.start();
});
after(() => roam?.close());

const works = (ms: number) => play(["start", "a", "make"], ["wait", ms], ["done", "a", "built"], ["text", "Built. "]);
const gone = (s: Session) => eventually("AGY's process ends", () => s.pids().filter(alive), (left) => left.length === 0);
const reaches = async (s: Session, words: string, from = Date.now()) => {
	await s.gets(words);
	return Date.now() - from;
};
const others = (s: Session) => s.requests().filter(({ model }) => model === "faux-1").length;

it("13 waiting messages: AGY gets two during a command, in order and once each", async () => {
	const s = await roam.session();
	await s.send(works(4_000));
	await s.sees("step: make");
	for (const words of ["use pnpm", "and lint"]) {
		const from = Date.now();
		await s.send(words);
		assert.ok((await reaches(s, words, from)) < 1_000);
	}
	assert.deepEqual((await s.rows()).slice(1), ["step: make", "me: use pnpm", "me: and lint"]);
	await s.ends();
	assert.deepEqual(s.got(), [works(4_000), "use pnpm", "and lint"]);
	assert.deepEqual((await s.rows()).slice(1), ["step: make", "me: use pnpm", "me: and lint", "output: [ran] built", "text: Built. Got: use pnpm | and lint"]);
	assert.deepEqual(await s.outcomes(), ["finished"]);
	await s.send("next");
	await s.ends(2);
	assert.deepEqual(s.got().slice(3), ["next"]);
});

it("13 waiting messages: two sent at once", async () => {
	const s = await roam.session();
	await s.send(works(2_000));
	await s.sees("step: make");
	await Promise.all([s.send("use pnpm"), s.send("and lint")]);
	await s.ends();
	assert.deepEqual(s.got().slice(1).join("\n\n").split("\n\n").sort(), ["and lint", "use pnpm"]);
	assert.deepEqual(await s.outcomes(), ["finished"]);
});

it("13 waiting messages: one waits while a card is open", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "make"], ["ask", "a"], ["wait", 1_500], ["done", "a", "built"]));
	const { request } = await s.card();
	await s.send("use pnpm");
	await pause(1_000);
	assert.deepEqual([s.got().length, await s.queued()], [1, ["use pnpm"]]);
	await s.answer(request, true);
	assert.ok((await reaches(s, "use pnpm")) < 1_000);
	await s.ends();
	assert.deepEqual([s.got().length, s.replies(), await s.outcomes()], [2, ["allow"], ["finished"]]);
});

it("13 waiting messages: one sent for after the turn waits for its end", async () => {
	const s = await roam.session();
	await s.send(works(1_000));
	await s.sees("step: make");
	await s.send("then push", { later: true });
	await pause(600);
	assert.equal(s.got().length, 1);
	await s.ends(2);
	assert.deepEqual(s.got(), [works(1_000), "then push"]);
	assert.deepEqual((await s.rows()).slice(-3), ["text: Built. ", "me: then push", "text: Hello from ACP."]);
});

it("13 waiting messages: one that Roam puts in the chat between two steps still joins AGY's turn", async () => {
	const s = await roam.session();
	await s.send(play(["text", "Looking."], ["wait", 800], ["start", "a", "ls"], ["wait", 100], ["done", "a", "a.txt"], ["text", "One file. "], ["start", "b", "make"], ["wait", 1_500], ["done", "b", "built"]));
	await eventually("text streams", s.live, (live) => live !== "");
	await s.send("use pnpm");
	await s.sees("me: use pnpm");
	assert.equal(s.got().length, 1);
	await s.gets("use pnpm");
	assert.deepEqual(await s.outcomes(), []);
	await s.ends();
	assert.equal(s.got().length, 2);
	assert.deepEqual((await s.rows()).slice(1), ["text: Looking.", "step: ls", "output: [ran] a.txt", "me: use pnpm", "text: One file. ", "step: make", "output: [ran] built", "text: Got: use pnpm"]);
	assert.deepEqual(await s.outcomes(), ["finished"]);
});

it("13 waiting messages: AGY ends before it could take one, and gets it next", async () => {
	const s = await roam.session();
	await s.send(play(["text", "Looking."], ["wait", 800], ["start", "a", "ls"], ["wait", 100], ["done", "a", "a.txt"], ["text", "One file."]));
	await eventually("text streams", s.live, (live) => live !== "");
	await s.send("use pnpm");
	await s.ends(2);
	assert.deepEqual(s.got().slice(1), ["use pnpm"]);
	assert.deepEqual(await s.outcomes(), ["finished", "finished"]);
});

it("27 stop then send: AGY got a message in the middle of its turn", async () => {
	const s = await roam.session();
	await s.send(works(9_000));
	await s.sees("step: make");
	await s.send("use pnpm");
	await s.gets("use pnpm");
	await s.stop();
	await s.ends();
	await s.sees(`line: ${text("stop")}`);
	assert.equal((await s.rows()).filter((row) => row.startsWith("line")).length, 1);
	assert.equal((await s.rows()).filter((row) => row === "me: use pnpm").length, 1);
	assert.deepEqual(await s.queued(), []);
	await s.send("use pnpm, please");
	await s.ends(2);
	assert.deepEqual(s.got().slice(1), ["use pnpm", "use pnpm, please"]);
});

it("15 refused: a picture and a command while AGY works, and AGY carries on", async () => {
	const s = await roam.session();
	await s.send(works(2_500));
	await s.sees("step: make");
	writeFileSync(join(s.folder, "pixel.png"), Buffer.from(PNG, "base64"));
	await s.send("look", { parts: [await s.file("pixel.png")] });
	await s.sees(`line: ${text("image")}`);
	await s.send("/goal ship it");
	await s.sees(`line: ${text("command", "goal")}`);
	assert.deepEqual([await s.outcomes(), (await s.queued()).length], [[], 2]);
	await s.ends();
	const rows = await s.rows();
	assert.ok(rows.includes("text: Built. "), JSON.stringify(rows));
	assert.equal(rows.filter((row) => row.startsWith("line")).length, 2);
	assert.ok(rows.indexOf("me: /goal ship it") > rows.indexOf(`line: ${text("command", "goal")}`));
	await s.send("next");
	await s.ends(2);
	assert.deepEqual(s.got(), [works(2_500), "next"]);
});

it("19 someone else: a message sent while AGY works never reaches it", async () => {
	const ann = await roam.guest("Ann");
	const s = await roam.session();
	await s.send(works(1_500));
	await s.sees("step: make");
	await s.send("hello from Ann", { by: ann });
	await s.sees(`line: ${text("notOwner", (await roam.owner()).name)}`);
	assert.deepEqual(await s.outcomes(), []);
	await s.ends();
	assert.deepEqual(s.got().length, 1);
	assert.ok((await s.rows()).includes("text: Built. "));
});

it("34 AGY says no: a message that would join its turn, which goes on", async () => {
	const s = await roam.session();
	const first = play(["refuse"], ["start", "a", "make"], ["wait", 1_500], ["done", "a", "built"], ["text", "Built."]);
	await s.send(first);
	await s.sees("step: make");
	await s.send("use pnpm");
	await s.sees(`line: ${text("refused", "Invalid prompt: not now")}`);
	assert.deepEqual(await s.outcomes(), []);
	await s.ends();
	assert.ok((await s.rows()).includes("output: [ran] built"));
	assert.ok((await s.rows()).includes("text: Built."));
	await s.send("next");
	await s.ends(2);
	assert.deepEqual(s.got(), [first, "use pnpm", "next"]);
	assert.deepEqual(await s.outcomes(), ["finished", "finished"]);
});

it("34 AGY says no: a message that would join its turn, and then Tom stops", async () => {
	const s = await roam.session();
	await s.send(play(["refuse"], ["start", "a", "make"], ["wait", 9_000]));
	await s.sees("step: make");
	await s.send("use pnpm");
	await s.sees(`line: ${text("refused", "Invalid prompt: not now")}`);
	await s.stop();
	await s.sees(`line: ${text("stop")}`);
	assert.deepEqual(await s.outcomes(), ["stopped stop"]);
});

it("34 AGY says no: a message that would join its turn, after Tom has pressed Stop", async () => {
	const s = await roam.session();
	await s.send(play(["refuse", 600], ["start", "a", "make"], ["wait", 9_000]));
	await s.sees("step: make");
	await s.send("use pnpm");
	await s.gets("use pnpm");
	await s.stop();
	await s.ends();
	await s.sees(`line: ${text("stop")}`);
	assert.deepEqual((await s.rows()).filter((row) => row.startsWith("line")), [`line: ${text("tooSoon")}`, `line: ${text("stop")}`]);
});

it("29 pick mid-turn: another AGY model starts with the next message", async () => {
	const s = await roam.session();
	const set = () => s.log().flatMap(({ in: call }) => (call?.method === "session/set_config_option" ? [`${call.params!.value}`] : call?.method === "session/prompt" ? ["prompt"] : []));
	await s.send(works(1_000));
	await s.sees("step: make");
	const before = set();
	await s.pickAgy("gemini-4-hydrogen", "high");
	await s.ends();
	assert.deepEqual([set(), await s.outcomes()], [before, ["finished"]]);
	await s.send("two");
	await s.ends(2);
	assert.deepEqual(set().slice(before.length), ["gemini-4-hydrogen", "high", "prompt"]);
});

for (const [name, steps] of [
	["during a command", [["start", "a", "make"], ["wait", 9_000]]],
	["while a card is open", [["start", "a", "make"], ["ask", "a"], ["wait", 9_000]]],
	["during a short command", [["start", "a", "make"], ["wait", 700], ["done", "a", "built"], ["text", "Now the tests."], ["wait", 9_000]]],
] as const) {
	it(`29 pick mid-turn: another provider's model ${name} waits for the next message`, async () => {
		const s = await roam.session();
		await s.send(play(...steps));
		await s.sees("step: make");
		if (name === "while a card is open") await s.card();
		await s.pickOther();
		await s.ends();
		await s.sees(`line: ${text("switched")}`);
		await pause(300);
		assert.deepEqual([others(s), await s.outcomes(), s.calls("session/cancel").length, await s.cards()], [0, ["stopped switched"], 1, []]);
		await s.send("your turn");
		await s.sees("text: Other");
		assert.deepEqual([others(s), s.pids().filter(alive)], [1, []]);
	});
}

it("29 pick mid-turn: a command AGY left running ends before the other model gets the message", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "serve"], ["text", "It's up."], ["wait", 1_000], ["end", "end_turn"], ["wait", 9_000]));
	await s.ends();
	assert.equal(s.pids().filter(alive).length, 1);
	await s.pickOther();
	await s.send("your turn");
	await s.sees("text: Other");
	assert.deepEqual(s.pids().filter(alive), []);
	const rows = await s.rows();
	assert.ok(rows.indexOf(`line: ${text("switched")}`) < rows.findIndex((row) => row.startsWith("text: Other")));
	assert.deepEqual(await s.outcomes(), ["finished", "stopped switched"]);
});

for (const mode of ["", "cancel-timeout"]) it(`29 pick mid-turn: AGY speaks up after another provider was picked, and is closed${mode && `, in ${mode}`}`, async () => {
	const s = await roam.session({ mode });
	await s.send(play(["start", "a", "make"], ["text", "Meanwhile."], ["wait", 1_000], ["end", "end_turn"], ["wait", 1_500], ["done", "a", "built"], ["text", "It's built."]));
	await s.ends();
	await s.pickOther();
	await gone(s);
	await s.sees(`line: ${text("unconfirmed")}`);
	await pause(300);
	assert.deepEqual([others(s), (await s.rows()).filter((row) => row.startsWith("own")), await s.outcomes()], [0, [], ["finished", "unknown unconfirmed"]]);
});

it("29 pick mid-turn: a message still waiting goes to the model Tom picked", async () => {
	for (const reached of [true, false]) {
		const s = await roam.session();
		await s.send(play(["start", "a", "make"], ...(reached ? [] : [["ask", "a"] as const]), ["wait", 9_000]));
		await (reached ? s.sees("step: make") : s.card());
		await s.send("use pnpm");
		await (reached ? s.gets("use pnpm") : eventually("the message waits", s.queued, (all) => all.length === 1));
		await s.pickOther();
		if (reached) {
			// AGY has it, so the other model must not start on it too.
			await s.sees(`line: ${text("switched")}`);
			await s.rests();
			await pause(300);
			assert.deepEqual([others(s), (await s.rows()).filter((row) => row === "me: use pnpm").length, await s.queued()], [0, 1, []]);
			await s.send("your turn");
		}
		await s.sees("text: Other");
		await s.rests();
		assert.deepEqual([others(s), s.got().length, await s.outcomes(), s.pids().filter(alive)], [1, reached ? 2 : 1, ["stopped switched"], []]);
		if (!reached) continue;
		assert.match(JSON.stringify(s.requests().at(-1)!.messages), /use pnpm.*your turn/);
		await s.pickAgy();
		await s.send("back");
		await s.sees(`line: ${text("missedMessages")}`);
		assert.equal(s.got().length, 2);
	}
});

it("13 waiting messages: one placed as AGY's process goes away is refused below the line that says so", async () => {
	const s = await roam.session();
	await s.send(play(["text", "Looking."], ["wait", 800], ["start", "a", "ls"], ["wait", 100], ["done", "a", "a.txt"], ["text", "One file."], ["wait", 9_000]));
	await eventually("text streams", s.live, (live) => live !== "");
	await s.send("use pnpm");
	await s.sees("me: use pnpm");
	process.kill(s.pids()[0]!, "SIGKILL");
	await s.ends();
	await s.sees(`line: ${text("lost")}`);
	const rows = await s.rows();
	assert.equal(s.got().length, 1);
	assert.ok(rows.indexOf(`line: ${text("lost")}`) < rows.indexOf(`line: ${text("unknownOutcome")}`), JSON.stringify(rows));
});
