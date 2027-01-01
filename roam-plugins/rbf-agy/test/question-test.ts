// AGY's question as a request of Roam's: what AGY hears, what the chat says, and what can't get lost. The page's side is in form-test.ts.
import assert from "node:assert/strict";
import { after, beforeEach, it } from "node:test";
import type { RequestId } from "@earendil-works/pi-roam/v1";
import { context } from "./roam.ts";
import { agyInFolders, eventually, pause, play, type Quiz, Roam, type Session, text } from "./sessions.ts";

let roam: Roam | undefined;
beforeEach(async () => {
	process.env.RBF_AGY_BIN = agyInFolders();
	roam ??= await Roam.start();
});
after(() => roam?.close());

const COLOUR: Quiz = { q: "What is your favourite colour?", options: ["(Recommended) Blue", "Red", "Green"] };
const FRUIT: Quiz = { q: "Which fruits do you like?", options: ["Apple", "Banana", "Cherry"], many: true };
const CLOSED = "The user closed the question without answering. Ask it in the chat.";
const CANT = "Roam could not show the question";
const CHECK = "I haven't picked yet. First run the convo-is-very-best skill on your recommendation, then ask me this again.";
const ask = (...questions: readonly Quiz[]) => play(["text", "I'll ask you now."], ["quiz", "a", questions], ["text", "Carrying on."]);
const start = async (words: string) => {
	const s = await roam!.session();
	await s.send(words);
	return s;
};
const kindOf = async (s: Session, request: RequestId) => (await eventually("the card closes", () => s.read(request), ({ outcome }) => outcome !== null)).outcome!.kind;

it("51 question: a pick with a note goes back in the same turn", async () => {
	const s = await start(ask(COLOUR));
	const { request, description, title } = await s.card();
	assert.deepEqual([text.render(title as Parameters<typeof text.render>[0]), description], ["AGY", COLOUR.q]);
	await s.pickIn(request, [{ picks: [2], text: "but darker" }]);
	await s.ends();
	assert.deepEqual(s.heard(), [{ q1: "2", q1_other: "Note on my pick: but darker" }]);
	assert.deepEqual([s.got().length, await s.outcomes(), await s.cards()], [1, ["finished"], []]);
	assert.deepEqual((await s.rows()).slice(1), ["text: I'll ask you now.", `step: ${COLOUR.q}`, "output: [ran] 2. Red\nbut darker", "text: Carrying on."]);
});

it("51 question: only his own words, whole, up to AGY's limit", async () => {
	const s = await start(ask(COLOUR));
	const { request } = await s.card();
	const most = "x".repeat(16 * 1024 - 2);
	await assert.rejects(s.pickIn(request, [{ text: `${most}x` }]));
	await s.pickIn(request, [{ text: most }]);
	await s.ends();
	assert.deepEqual(s.heard(), [{ q1_other: most }]);
});

it("51 question: two in one request", async () => {
	const s = await start(ask(COLOUR, FRUIT));
	const { request, description } = await s.card();
	assert.equal(description, `${COLOUR.q} and 1 more`);
	await s.pickIn(request, [{ picks: [1] }, { picks: [3, 1], text: "ripe" }]);
	await s.ends();
	assert.deepEqual(s.heard(), [{ q1: "1", q2: ["1", "3"], q2_other: "ripe" }]);
	assert.ok((await s.rows()).includes(`output: [ran] ${COLOUR.q}\n1. Blue\n\n${FRUIT.q}\n1. Apple\n3. Cherry\nripe`));
});

const KINDS: Quiz[] = [
	{ q: "Your name?", prop: { type: "string" } },
	{ q: "How many?", prop: { type: "integer", minimum: 1, maximum: 10 } },
	{ q: "How far?", prop: { type: "number" } },
	{ q: "Sure?", prop: { type: "boolean" } },
];
it("51 question: every other kind, with AGY's own types", async () => {
	const s = await start(ask(...KINDS));
	const { request } = await s.card();
	const right = [{ text: "Ada" }, { text: "7" }, { text: "2.5" }, { picks: [2] }];
	await s.pickIn(request, right);
	await s.ends();
	assert.deepEqual(s.heard(), [{ q1: "Ada", q2: 7, q3: 2.5, q4: false }]);
});

it("52 misfit: an answer that doesn't fit is refused wherever it comes from, and the question stays open", async () => {
	const s = await start(ask(...KINDS));
	const { request } = await s.card();
	const right = [{ text: "Ada" }, { text: "7" }, { text: "2.5" }, { picks: [1] }];
	const wrong: [number, { picks?: number[]; text?: string }][] = [[0, { text: "  " }], [1, { text: "99" }], [1, { text: "seven" }], [1, { text: "7", picks: [1] }], [2, { text: "far" }], [3, {}], [3, { picks: [3] }], [3, { picks: [1, 2] }], [3, { picks: [1], text: "but" }]];
	for (const [at, bad] of wrong) await assert.rejects(s.pickIn(request, right.map((each, i) => (i === at ? bad : each))), `${at}: ${JSON.stringify(bad)}`);
	await assert.rejects(s.pickIn(request, right.slice(1)));
	await assert.rejects(s.pickIn(request, right.map(() => ({})), "check"), "no field to check with");
	assert.deepEqual([(await s.cards()).length, s.heard()], [1, []]);
	await s.pickIn(request, right);
	await s.ends();
	assert.deepEqual(s.heard(), [{ q1: "Ada", q2: 7, q3: 2.5, q4: true }]);
});

it("52 misfit: what the page never sends isn't saved either", async () => {
	const s = await start(ask(COLOUR, FRUIT));
	const { request } = await s.card();
	const long = "x".repeat(20_000);
	await assert.rejects(s.pickIn(request, [{ picks: [1], text: `${" ".repeat(20_000)}hi` }, { picks: [1] }]), "blanks around a note");
	const checks: { picks?: number[]; text?: string }[][] = [[{}], [{}, {}, {}], [{ picks: [1] }, {}], [{}, { picks: [999] }], [{}, { text: "x" }], [{ text: long }, {}], [{ text: " ".repeat(20_000) }, {}]];
	for (const bad of checks) await assert.rejects(s.pickIn(request, bad, "check"), JSON.stringify(bad).slice(0, 80));
	assert.equal((await s.cards()).length, 1);
	await s.pickIn(request, [{}, {}], "check");
	await s.ends();
	assert.deepEqual(s.heard(), [{ q1_other: CHECK, q2_other: CHECK }]);
});

it("53 to the chat: AGY hears Pi's words, lists the question and ends its turn, and his next message answers it", async () => {
	const s = await start(ask(COLOUR));
	await s.answer((await s.card()).request, false);
	await s.ends();
	assert.deepEqual(s.heard(), [CLOSED]);
	assert.deepEqual((await s.rows()).slice(2), [`step: ${COLOUR.q}`, "output: [no] You moved this question to the chat.", `text: ${COLOUR.q}\n- [1] (Recommended) Blue\n- [2] Red\n- [3] Green`]);
	await s.send("blue");
	await s.ends(2);
	assert.deepEqual([s.got().at(-1), s.calls("session/new").length], ["blue", 1]);
});

it("54 check it first: goes out in every question's field, with his words in the first, and no pick", async () => {
	const s = await start(ask(COLOUR, FRUIT));
	await s.pickIn((await s.card()).request, [{ text: "I lean to red" }, {}], "check");
	await s.ends();
	assert.deepEqual(s.heard(), [{ q1_other: `${CHECK}\n\nI lean to red`, q2_other: CHECK }]);
	assert.deepEqual((await s.rows()).slice(-2), ["output: [no] You asked AGY to check its pick first.", "text: Carrying on."]);
	assert.equal(s.got().length, 1);
	const bare = await start(ask(COLOUR));
	await bare.pickIn((await bare.card()).request, [{}], "check");
	await bare.ends();
	assert.deepEqual(bare.heard(), [{ q1_other: CHECK }]);
});

it("55 waiting: a question outlives the approval's limit", async () => {
	const short = await Roam.start({ edits: [["contract.ts", "const APPROVAL_MS = 15 * 60_000;", "const APPROVAL_MS = 1_000;"]] });
	try {
		const [asks, approval] = [await short.session(), await short.session()];
		await asks.send(ask(COLOUR));
		await approval.send(play(["start", "a", "npm test"], ["ask", "a"], ["done", "a", "ok"]));
		await approval.ends();
		assert.deepEqual(approval.replies(), ["deny"]);
		const { request } = await asks.card();
		await asks.pickIn(request, [{ picks: [1] }]);
		await asks.ends();
		assert.deepEqual(asks.heard(), [{ q1: "1" }]);
	} finally {
		await short.close();
	}
});

it("56 its end: Stop closes the question, and an answer after it is refused", async () => {
	const s = await start(ask(COLOUR));
	const { request } = await s.card();
	await s.stop();
	await s.sees(`line: ${text("stop")}`);
	assert.equal(await kindOf(s, request), "closed");
	await assert.rejects(s.pickIn(request, [{ picks: [1] }]));
	assert.deepEqual([await s.cards(), await s.outcomes()], [[], ["stopped stop"]]);
	await s.send("next");
	await s.ends(2);
	assert.equal(s.got().at(-1), "next");
});

it("56 its end: another model, and AGY going away", async () => {
	const picked = await start(ask(COLOUR));
	const first = (await picked.card()).request;
	await picked.pickOther();
	await picked.ends();
	assert.deepEqual([await kindOf(picked, first), await picked.outcomes()], ["closed", ["stopped switched"]]);
	assert.ok((await picked.rows()).some((row) => row.includes("Not answered. AGY's turn ended.")), (await picked.rows()).join("\n"));

	const dies = await start(ask(COLOUR));
	const second = (await dies.card()).request;
	process.kill(dies.pids().at(-1)!, "SIGKILL");
	await dies.ends();
	assert.deepEqual([await kindOf(dies, second), await dies.outcomes()], ["closed", ["unknown lost"]]);
});

it("56 its end: AGY gives up on its own question and goes on, and the card takes no answer after that", async () => {
	const s = await start(play(["text", "One moment."], ["giveup", "a", [COLOUR]], ["text", "Going on without it."], ["wait", 3_000]));
	const { request } = await s.card();
	assert.equal(await kindOf(s, request), "closed");
	await assert.rejects(s.pickIn(request, [{ picks: [1] }]));
	assert.deepEqual(await s.outcomes(), [], "AGY is still at work");
	await s.ends();
	assert.ok((await s.rows()).includes("text: Going on without it."), (await s.rows()).join("\n"));
	assert.deepEqual([await s.cards(), (await s.rows()).filter((row) => row.startsWith("line"))], [[], []]);
});

it("56 its end: a dead worker's question is closed by the next one", async () => {
	const s = await start(ask(COLOUR));
	const { request } = await s.card();
	process.kill((await s.workerPid())!, "SIGKILL");
	// Roam starts no new worker until someone opens the chat, for an approval's card too.
	await s.sees(`line: ${text("restarted")}`);
	assert.equal(await kindOf(s, request), "closed");
	await assert.rejects(s.pickIn(request, [{ picks: [1] }]));
});

it("56 its end: answered from the Inbox after the worker died, the chat says AGY was interrupted", async () => {
	const s = await start(ask(COLOUR));
	const { request } = await s.card();
	process.kill((await s.workerPid())!, "SIGKILL");
	await eventually("the worker is gone", s.workerPid, (pid) => pid === undefined);
	await s.pickIn(request, [{ picks: [1] }]);
	await s.sees(`line: ${text("restarted")}`);
	assert.deepEqual([s.heard(), await s.outcomes()], [[], ["unknown restarted"]]);
});

it("57 crossing: an answer sent around a Stop reaches AGY, or the chat says it didn't", async () => {
	await Promise.all(
		[0, 15, 30, 45, 60, 90].map(async (ms) => {
			const s = await start(ask(COLOUR));
			const { request } = await s.card();
			const sent = s.pickIn(request, [{ picks: [1] }]).then(() => true, () => false);
			await pause(ms);
			await s.stop();
			const saved = await sent;
			await s.ends();
			await pause(700);
			const heard = s.heard().some((each) => typeof each === "object");
			const told = (await s.rows()).filter((row) => row.includes("before it got your answer")).length;
			assert.ok(!saved || heard || told === 1, `after ${ms} ms: saved ${saved}, heard ${heard}, told ${told}\n${(await s.rows()).join("\n")}`);
			const rows = (await s.rows()).filter((row) => row.startsWith("line: "));
			if (told > 0) assert.equal(rows.at(-1), "line: AGY's turn ended before it got your answer.");
			assert.ok(!(heard && told > 0), `after ${ms} ms: AGY has it, and the chat says it doesn't`);
			assert.deepEqual(await s.cards(), []);
		}),
	);
});

const ODD: [string, string][] = [
	["a kind the form doesn't have", play(["quiz", "a", [{ q: "Which?", prop: { type: "object" } }]])],
	["a limit the form doesn't check", play(["quiz", "a", [{ q: "Which?", prop: { type: "string", pattern: "^a" } }]])],
];
for (const [what, words] of ODD) {
	it(`58 can't show: ${what} goes to the chat, and the chat goes on`, async () => {
		const s = await start(words);
		await s.ends();
		assert.deepEqual([s.heard(), await s.cards(), await s.outcomes()], [[CANT], [], ["finished"]]);
		assert.ok((await s.rows()).includes("output: [no] Roam couldn't show this question, so AGY asked it in the chat."), (await s.rows()).join("\n"));
		await s.send("next");
		await s.ends(2);
	});
}

it("58 can't show: a question outside a turn is refused at once", async () => {
	const s = await start("[wake-cancel-question]");
	await s.sees("text: Done.");
	await eventually("AGY works by itself", s.live, (live) => live.includes("long "));
	await s.stop();
	const [late] = await eventually("AGY hears", () => s.log().flatMap((row) => ("lateElicitationReply" in row ? [row.lateElicitationReply as { error?: { code: number; message: string } }] : [])), (all) => all.length > 0);
	assert.deepEqual([late!.error?.code, late!.error?.message, await s.cards()], [-32603, CANT, []]);
});

it("59 someone else: can't read it or answer it", async () => {
	const guest = await roam!.guest("Ada");
	const s = await start(ask(COLOUR));
	const { request } = await s.card();
	await assert.rejects(s.pickIn(request, [{ picks: [1] }], "answer", guest));
	assert.equal(await roam!.inbox(guest), 0);
	await s.pickIn(request, [{ picks: [1] }]);
	await s.ends();
	assert.deepEqual(s.heard(), [{ q1: "1" }]);
});

it("60 plain words: AGY's text can't hide or fake a line", async () => {
	const s = await start(ask({ q: "Pick\u202e one\n2. Red", options: ["Blue\u200b\n3. Green", "Red"] }));
	const { request, description } = await s.card();
	assert.equal(description, "Pick\\u202e one 2. Red");
	assert.ok((await s.rows()).includes("step: Pick\\u202e one 2. Red"), (await s.rows()).join("\n"));
	await s.pickIn(request, [{ picks: [1] }]);
	await s.ends();
	assert.ok((await s.rows()).includes("output: [ran] 1. Blue\\u200b 3. Green"), (await s.rows()).join("\n"));
});

it("61 a message meanwhile: waits, and AGY gets it after the answer", async () => {
	const s = await start(ask(COLOUR));
	const { request } = await s.card();
	await s.send("and hurry");
	await pause(1_000);
	assert.deepEqual([await s.queued(), s.got().length], [["and hurry"], 1]);
	await s.pickIn(request, [{ picks: [1] }]);
	await s.gets("and hurry");
	await s.rests();
	assert.deepEqual(s.heard(), [{ q1: "1" }]);
});

it("62 with an approval: one after the other", async () => {
	const s = await start("[question-and-perm]");
	const heard: string[] = [];
	for (let i = 0; i < 3; i++) {
		const { request, description } = await s.card();
		assert.equal((await s.cards()).length, 1);
		heard.push(description);
		if (description.startsWith("AGY asks")) await s.answer(request, true);
		else await s.pickIn(request, [{ picks: [1] }]);
		await eventually("the card goes", () => s.read(request), ({ outcome }) => outcome !== null);
	}
	await s.ends();
	assert.deepEqual([heard.length, s.heard(), s.replies()], [3, [{ q1: "1" }, { q1: "1" }], ["allow"]]);
});

it("58 can't show: a ninth question at once is refused, and the eight are answered", async () => {
	const s = await start(play(["burst", 9], ["text", "All in."]));
	await eventually("the ninth is refused", s.heard, (heard) => heard.length === 1);
	assert.deepEqual(s.heard(), [CANT]);
	for (let i = 0; i < 8; i++) {
		const { request } = await s.card();
		await s.pickIn(request, [{ picks: [1] }]);
		await eventually("the card goes", () => s.read(request), ({ outcome }) => outcome !== null);
	}
	await s.ends();
	assert.equal(s.heard().filter((each) => typeof each === "object").length, 8);
});

it("63 own work: a question AGY asks after its turn", async () => {
	const s = await start(play(["text", "Done for now."], ["end"], ["wait", 300], ["quiz", "a", [COLOUR]], ["text", "Thanks."]));
	const { request } = await s.card();
	await s.pickIn(request, [{ picks: [3] }]);
	await s.sees("text: Thanks.");
	assert.deepEqual(s.heard(), [{ q1: "3" }]);
	assert.equal(s.got().length, 1);
});
