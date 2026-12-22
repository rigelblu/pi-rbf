// AGY asks for permission, and only Tom answers.
import assert from "node:assert/strict";
import { after, beforeEach, it } from "node:test";
import { Approval } from "../contract.ts";
import { alive, eventually, pause, play, Roam, type Session, text } from "./sessions.ts";

let roam: Roam;
// Not `before`: it also runs in a file where no test has the name asked for, and then nothing closes Roam.
beforeEach(async () => {
	roam ??= await Roam.start();
});
after(() => roam?.close());

const NO = "output: [no] You said no. AGY didn't run it.";
/** AGY reports the step as completed whatever the answer was. */
const ASKS = play(["start", "a", "npm test"], ["ask", "a"], ["done", "a", "ok"], ["text", "Carrying on."]);

const closed = async (s: Session, request: Awaited<ReturnType<Session["card"]>>["request"]) => {
	const { outcome, canAnswer } = await eventually("the card closes", () => s.read(request), ({ outcome }) => outcome !== null);
	assert.equal(canAnswer, false);
	assert.deepEqual(await s.cards(), []);
	return outcome!.kind;
};

it("6 allow: AGY waits for the answer, gets it once, and finishes in the same turn", async () => {
	const s = await roam.session();
	await s.send(ASKS);
	const { request, title, description, why } = await s.card();
	assert.deepEqual([text.render(title as Parameters<typeof text.render>[0]), description, why], ["AGY", "AGY asks to run a command\nnpm test", `in ${s.folder}`]);
	await pause(1_000);
	assert.deepEqual([s.replies(), (await s.rows()).slice(1)], [[], ["step: npm test"]]);
	await s.answer(request, true);
	await s.ends();
	assert.deepEqual(s.replies(), ["allow"]);
	assert.deepEqual((await s.rows()).slice(1), ["step: npm test", "output: [ran] ok", "text: Carrying on."]);
	assert.equal(await closed(s, request), "resolved");
	assert.deepEqual([s.got().length, await s.outcomes()], [1, ["finished"]]);
	await assert.rejects(s.answer(request, false));
});

it("7 decline: AGY gets a no, carries on, and the step says so though AGY calls it completed", async () => {
	const s = await roam.session();
	await s.send(ASKS);
	const { request } = await s.card();
	await s.answer(request, false);
	await s.ends();
	assert.deepEqual(s.replies(), ["deny"]);
	assert.deepEqual((await s.rows()).slice(1), ["step: npm test", NO, "text: Carrying on."]);
	assert.equal(await closed(s, request), "declined");
	await s.send("next");
	await s.ends(2);
	assert.equal(s.got().length, 2);
});

it("7 decline: AGY asks again about the same step, and that needs its own answer", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "rm x"], ["ask", "a"], ["ask", "a"], ["done", "a", "gone"], ["text", "Done."]));
	await s.answer((await s.card()).request, false);
	const second = await s.card();
	assert.deepEqual(s.replies(), ["deny"]);
	await s.answer(second.request, true);
	await s.ends();
	assert.deepEqual(s.replies(), ["deny", "allow"]);
	assert.deepEqual((await s.rows()).slice(1), ["step: rm x", NO, "step: rm x", "output: [ran] gone", "text: Done."]);
});

it("7 decline: two questions at once show one after the other", async () => {
	const s = await roam.session();
	await s.send("[perm-two]");
	const first = await s.card();
	await pause(300);
	assert.deepEqual((await s.cards()).map(({ description }) => description), ["AGY asks to run a command\necho one"]);
	await s.answer(first.request, false);
	const second = await s.card();
	assert.equal(second.description, "AGY asks to run a command\necho two");
	await s.answer(second.request, true);
	await s.ends();
	assert.deepEqual((await s.rows()).slice(1), ["step: echo one", NO, "step: echo two", "output: [ran] echo two\n", "text: after two permissions"]);
});

it("8 stop: the card closes, AGY hears cancel, and a later answer goes nowhere", async () => {
	const s = await roam.session();
	await s.send(ASKS);
	const { request } = await s.card();
	await s.stop();
	await s.sees(`line: ${text("stop")}`);
	assert.equal(await closed(s, request), "closed");
	await assert.rejects(s.answer(request, true));
	assert.equal(s.calls("session/cancel").length, 1);
	assert.deepEqual(s.replies(), ["cancelled"]);
	assert.deepEqual(await s.outcomes(), ["stopped stop"]);
	await s.send("next");
	await s.ends(2);
	assert.deepEqual([s.got().length, s.calls("session/new").length], [2, 1]);
	assert.equal((await s.rows()).filter((row) => row.startsWith("line")).length, 1);
});

it("8 stop: at any moment around the question, no card is left and AGY never hears allow", async () => {
	await Promise.all(
		[0, 30, 60, 90, 120, 160, 200, 260].map(async (ms) => {
			const s = await roam.session();
			await s.send(ASKS);
			await s.sees("step: npm test");
			await pause(ms);
			await s.stop();
			await s.ends();
			await pause(500);
			assert.deepEqual(await s.cards(), [], `stopped after ${ms} ms`);
			assert.ok(s.replies().every((reply) => reply === "cancelled"));
			assert.deepEqual((await s.rows()).filter((row) => row.startsWith("line")), [`line: ${text("stop")}`]);
		}),
	);
});

it("16 card text: every other thing AGY sends has its line, and hidden characters show", async () => {
	const s = await roam.session();
	const long = `echo ${"abcdefg ".repeat(499)}end`;
	const asks: [object, string, string, string][] = [
		[{ kind: "execute", rawInput: { CommandLine: long } }, "AGY asks to run a command", long, `in ${s.folder}`],
		[{ kind: "execute", rawInput: { CommandLine: "echo \u202eevil\u200b\u001b[31m", Cwd: "/tmp/a\nb", WaitMsBeforeAsync: 500, Reason: "a\u202eb" } }, "AGY asks to run a command", 'echo \\u202eevil\\u200b\\u001b[31m\nReason: "a\\u202eb"', "in /tmp/a\\nb"],
		[{ kind: "execute", rawInput: { CommandLine: "ls" }, args: { CommandLine: "ls", BypassSandbox: true } }, "AGY asks to run a command outside its sandbox", "ls", `in ${s.folder}`],
		[{ kind: "edit", name: "write_to_file", rawInput: { TargetFile: "/a/long/way/to/notes.md", Overwrite: true, Text: "x\ny" } }, "AGY asks to change a file", '/a/long/way/to/notes.md\nOverwrite: true\nText: "x\\ny"', ""],
		[{ kind: "other", name: "fetch", title: "Read a page", rawInput: { Url: "https://example.com", BypassSandbox: true } }, "AGY asks for permission", 'Read a page\nUrl: "https://example.com"\nBypassSandbox: true', ""],
	];
	for (const [turns, [more, title, words, why]] of asks.entries()) {
		await s.send(play(["other", "a", "A step"], ["ask", "a", more as never]));
		const card = await s.card();
		assert.deepEqual([card.description, card.why], [`${title}\n${words}`, why]);
		await s.answer(card.request, false);
		await s.ends(turns + 1);
	}
});

it("16 card text: a request that can't be read is answered no, and the chat says so", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "ls"], ["ask", "a", { rawInput: { CommandLine: 5 } } as never], ["done", "a", "ok"], ["ask", "b", { kind: "other", title: "" } as never], ["text", "Done."]));
	await s.ends();
	assert.deepEqual(s.replies(), ["deny", "deny"]);
	const no = "output: [no] AGY sent a request Roam can't show safely, so it was rejected.";
	assert.deepEqual((await s.rows()).slice(1), ["step: ls", no, "step: action", no, "text: Done."]);
	assert.deepEqual(await s.cards(), []);
});

it("17 crash: the worker dies while a card waits", async () => {
	const s = await roam.session();
	await s.send(ASKS);
	const { request } = await s.card();
	process.kill((await s.workerPid())!, "SIGKILL");
	await s.sees(`line: ${text("restarted")}`);
	assert.equal(await closed(s, request), "closed");
	assert.deepEqual(s.replies(), []);
	assert.deepEqual((await s.rows()).slice(1), ["step: npm test", "output: [unknown] Not known if it finished.", `line: ${text("restarted")}`]);
});

it("17 crash: AGY dies while a card waits", async () => {
	const s = await roam.session();
	await s.send(ASKS);
	const { request } = await s.card();
	process.kill(s.pids()[0]!, "SIGKILL");
	await s.sees(`line: ${text("lost")}`);
	assert.equal(await closed(s, request), "closed");
	await eventually("AGY's process ends", () => s.pids().filter(alive), (left) => left.length === 0);
});

it("19 someone else: only the owner can answer a card", async () => {
	const ann = await roam.guest("Ann");
	const s = await roam.session();
	await s.send(ASKS);
	const { request } = await s.card();
	assert.equal(await roam.inbox(ann), 0);
	for (const allow of [true, false]) await assert.rejects(s.answer(request, allow, ann));
	await pause(300);
	assert.deepEqual([s.replies(), (await s.cards()).length], [[], 1]);
	await s.answer(request, true);
	await s.ends();
	assert.deepEqual(s.replies(), ["allow"]);
});

it("25 a card nobody answers: the limit is 15 minutes", () => {
	assert.equal(Approval.lasts, 15 * 60_000);
});
