// Tom's answer and the end of AGY's turn at the same moment. Each wait in between is made longer, or fails.
import assert from "node:assert/strict";
import { it } from "node:test";
import { type Edit, eventually, pause, play, type Quiz, Roam, type Session, text } from "./sessions.ts";

const COLOUR: Quiz = { q: "What is your favourite colour?", options: ["(Recommended) Blue", "Red", "Green"] };
const ASKS = play(["text", "I'll ask you now."], ["quiz", "a", [COLOUR]], ["text", "Carrying on."]);
const LATE = "AGY's turn ended before it got your answer.";
const later = "await new Promise((done) => setTimeout(done, 400));";

/** `then` runs with AGY's question open, in a Roam whose plugin has `edit`. */
const crossing = (name: string, edit: Edit, then: (s: Session) => Promise<void>, ...more: Edit[]) =>
	it(name, async () => {
		const roam = await Roam.start({ edits: [edit, ...more] });
		try {
			const s = await roam.session();
			await s.send(ASKS);
			await then(s);
		} finally {
			await roam.close();
		}
	});
const answers = async (s: Session) => s.pickIn((await s.card()).request, [{ picks: [1] }]);
const dies = async (s: Session) => {
	await pause(120);
	process.kill(s.pids().at(-1)!, "SIGKILL");
	await s.sees(`line: ${LATE}`);
};
/** The step never says that AGY has the answer, and the line stands under how the turn ended. */
const saysLate = async (s: Session, row = LATE) => {
	assert.deepEqual(s.heard().filter((each) => typeof each === "object"), []);
	assert.deepEqual((await s.rows()).slice(2), [`step: ${COLOUR.q}`, `output: [unknown] ${row}`, `line: ${text("lost")}`, `line: ${LATE}`]);
	assert.deepEqual(await s.cards(), []);
};

const HANDS_OVER = 'return settled?.kind === "value" ? (settled.value as Settled) : undefined;';
crossing("64 crossing: AGY goes away as Roam hands over the answer", ["worker.ts", HANDS_OVER, `if (settled !== undefined) ${later} ${HANDS_OVER}`], async (s) => {
	await answers(s);
	await dies(s);
	await saysLate(s);
});

const WRITES = "reply({ result: result === undefined ? null : result }, handed?.written);";
crossing("64 crossing: the answer can't be written, as AGY goes away", ["lib/agy-acp.ts", WRITES, `if (handed) return handed.written(false); ${WRITES}`], async (s) => {
	await answers(s);
	await dies(s);
	await saysLate(s);
});
crossing("64 crossing: AGY goes away before anyone knows whether it got the answer", ["lib/agy-acp.ts", WRITES, `if (handed) ${later} ${WRITES}`], async (s) => {
	await answers(s);
	await dies(s);
	await saysLate(s, "AGY's turn ended, and it may not have got your answer.");
});

const READS = "(await (await requests(ctx)).read({ request }, ctx)).status";
const UNREAD = '(await Promise.reject<{ status: "open" }>(new Error("planned"))).status';
crossing("65 its end: the card closes although Roam can't read it", ["worker.ts", READS, UNREAD], async (s) => {
	const { request } = await s.card();
	await s.stop();
	await s.sees(`line: ${text("stop")}`);
	assert.equal((await eventually("the card closes", () => s.read(request), ({ outcome }) => outcome !== null)).outcome!.kind, "closed");
	await assert.rejects(s.pickIn(request, [{ picks: [1] }]));
	assert.deepEqual(await s.cards(), []);
});

crossing(
	"65 its end: Roam can't read his answer as AGY goes away, and the row doesn't say that there was none",
	["worker.ts", HANDS_OVER, `if (settled !== undefined) ${later} ${HANDS_OVER}`],
	async (s) => {
		const { request } = await s.card();
		await answers(s);
		await pause(120);
		process.kill(s.pids().at(-1)!, "SIGKILL");
		await s.sees(`line: ${text("lost")}`);
		await s.ends();
		assert.equal((await s.read(request)).outcome!.kind, "resolved");
		assert.ok((await s.rows()).includes("output: [unknown] AGY's turn ended, and it may not have got your answer."), (await s.rows()).join("\n"));
	},
	["worker.ts", READS, UNREAD],
);

const RAISES = "const request = { type, input, why, to: [to as PersonId], origin, invocation: String(taskId) };";
crossing("66 can't show: a card Roam won't raise goes to the chat", ["worker.ts", RAISES, `${RAISES} if (type === AgyQuestion.name) throw new Error("planned");`], async (s) => {
	await s.ends();
	assert.deepEqual([s.heard(), await s.cards()], [["Roam could not show the question"], []]);
	assert.ok((await s.rows()).includes("output: [no] Roam couldn't show this question, so AGY asked it in the chat."), (await s.rows()).join("\n"));
	await s.send("blue");
	await s.ends(2);
	assert.equal(s.got().at(-1), "blue");
});

crossing("67 in time: a question nobody answers goes to the chat, and the chat doesn't say that Tom moved it", ["contract.ts", "const QUESTION_MS = 90 * 24 * 60 * 60_000;", "const QUESTION_MS = 1_000;"], async (s) => {
	await s.ends();
	assert.deepEqual(s.heard(), ["Nobody answered the question in time. Ask it in the chat."]);
	assert.ok((await s.rows()).includes("output: [no] Not answered in time, so AGY asked it in the chat."), (await s.rows()).join("\n"));
});
