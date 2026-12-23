import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, beforeEach, it } from "node:test";
import type { SendPart } from "@earendil-works/pi-roam/v1/sessions";
import { PNG, play, Roam, type Session, text } from "./sessions.ts";

let roam: Roam;
// Not `before`: it also runs in a file where no test has the name asked for, and then nothing closes Roam.
beforeEach(async () => {
	roam ??= await Roam.start();
});
after(() => roam?.close());

/** AGY still answers in this session. */
async function answers(s: Session, sent: string[]) {
	const turns = (await s.outcomes()).length;
	await s.send("still there?");
	await s.ends(turns + 1);
	assert.deepEqual(s.got(), [...sent, "still there?"]);
}

it("10 no agy: AGY is missing when a message is sent", async () => {
	const bin = process.env.RBF_AGY_BIN;
	process.env.RBF_AGY_BIN = "/nowhere/agy";
	const s = await roam.session();
	await s.send("one");
	await s.sees(`line: ${text("noStart")}`);
	process.env.RBF_AGY_BIN = bin;
});

it("10 no agy: AGY isn't signed in when a message is sent", async () => {
	const s = await roam.session({ mode: "signin-fails" });
	await s.send("one");
	await s.sees("line: AGY needs you to sign in. Your message was not sent. Run agy in a terminal, sign in, then send it again.");
	assert.deepEqual(s.got(), []);
});

it("15 refused: a picture", async () => {
	const s = await roam.session();
	writeFileSync(join(s.folder, "a.png"), Buffer.from(PNG, "base64"));
	await s.send("look at ", { parts: [await s.file("a.png")] });
	await s.sees("line: AGY can't take images in Roam yet. Your message was not sent.");
	await answers(s, []);
});

it("35 named file: AGY gets its full path, never its text, as in Pi", async () => {
	const s = await roam.session();
	for (const name of ["a.txt", "b c.txt"]) writeFileSync(join(s.folder, name), "words-in-the-file");
	await s.send("compare ", { parts: [await s.file("a.txt"), " with ", await s.file("b c.txt"), ", please"] });
	await s.ends();
	await answers(s, [`compare @${join(s.folder, "a.txt")} with @"${join(s.folder, "b c.txt")}", please`]);
	assert.ok(!JSON.stringify(s.log()).includes("words-in-the-file"));
	// Roam did attach the text, for another provider's model.
	assert.equal((JSON.stringify(await s.entries()).match(/"outcome":"expanded"/g) ?? []).length, 2);
	await s.send(play(["start", "a", "make"], ["wait", 1_500], ["done", "a", "built"]));
	await s.sees("step: make");
	await s.send("and ", { parts: [await s.file("a.txt")] });
	await s.ends(3);
	assert.equal(s.got().at(-1), `and @${join(s.folder, "a.txt")}`);
});

it("35 named file: what AGY can't open by its path keeps the text Roam adds", async () => {
	const s = await roam.session();
	const odd = 'a "b"\nc.txt';
	writeFileSync(join(s.folder, odd), "words-in-the-file");
	const elsewhere = { kind: "mention", type: "pi.files.file", subject: { machine: await roam.box(), path: "/srv/far.txt" }, label: "far.txt" } as SendPart;
	await s.send("read ", { parts: [await s.file(odd)] });
	await s.ends();
	await s.send("read ", { parts: [elsewhere] });
	await s.ends(2);
	const [here, far] = s.got();
	assert.ok(here!.startsWith(`read @${odd}\n<mention `) && here!.includes("words-in-the-file"), here);
	assert.ok(far!.startsWith("read @far.txt\n<mention ") && far!.includes("/srv/far.txt"), far);
});

it("15 refused: one of AGY's own commands", async () => {
	const s = await roam.session();
	await s.send("/goal ship it");
	await s.sees("line: AGY would run /goal as its own command. Roam doesn't send AGY commands yet. Your message was not sent.");
	await answers(s, []);
});

it("15 refused: a path isn't a command", async () => {
	const s = await roam.session();
	await s.send("/etc/hosts has which names?");
	await s.ends();
	assert.deepEqual(s.got(), ["/etc/hosts has which names?"]);
});

it("15 refused: a command, when AGY gives no list of them", async () => {
	const s = await roam.session({ mode: "no-commands" });
	await s.send("/goal ship it");
	await s.sees("line: Can't tell whether AGY has a /goal command. Your message was not sent. Send it again.");
	await answers(s, []);
});

it("15 refused: a session on another machine", async () => {
	const s = await roam.session({ box: true });
	await s.send("one");
	await s.sees("line: AGY runs only on this Mac, and this session works on Build box. Your message was not sent.");
	assert.deepEqual(s.pids(), []);
});

it("15 refused: two messages wait, and only the second is a command", async () => {
	const s = await roam.session();
	await s.send(play(["start", "a", "sleep 1"], ["wait", 1500], ["done", "a", "ok"], ["text", "Slept."]));
	await s.sees("step: sleep 1");
	await s.send("the first", { later: true });
	await s.send("/goal the second", { later: true });
	await s.ends(2);
	assert.deepEqual(s.got().slice(1), ["the first"]);
	const rows = await s.rows();
	assert.equal(rows.filter((row) => row === `line: ${text("command", "goal")}`).length, 1);
	assert.ok(rows.every((row) => !row.startsWith("error")));
});

it("19 someone else: only the owner's messages reach AGY, in his session and in theirs", async () => {
	const ann = await roam.guest("Ann");
	const owner = await roam.owner();
	assert.equal(owner.person, roam.me.person);
	assert.notEqual(owner.person, ann.person);
	for (const by of [roam.me, ann]) {
		const s = await roam.session({ by });
		await s.send("hello from Ann", { by: ann });
		await s.sees(`line: Only ${owner.name} can send AGY messages here. Your message was not sent.`);
		assert.deepEqual(s.pids(), []);
		await answers(s, []);
	}
});

it("19 someone else: what people say to each other stays out of Tom's message", async () => {
	const ann = await roam.guest("Ann");
	const s = await roam.session();
	const whisper = "Between us: he means the old build.";
	await s.send(whisper, { by: ann, to: "people" });
	await s.send("first");
	await s.ends();
	await s.send(whisper, { by: ann, to: "people" });
	await s.send(play(["start", "a", "make"], ["wait", 1_500], ["done", "a", "built"]));
	await s.sees("step: make");
	await s.send(whisper, { by: ann, to: "people" });
	await s.send("second");
	await s.ends(2);
	// Roam did attach it: another provider's model reads it with the message.
	const chats = (await s.entries()).filter(({ data }) => (data as { chat?: { messages: number } } | null)?.chat?.messages === 1);
	assert.equal(chats.length, 3);
	assert.deepEqual([s.got().length, s.got()[0], s.got()[2]], [3, "first", "second"]);
	assert.ok(!JSON.stringify(s.log()).includes("Between us"));
});

it("19 someone else: a page or widget can't send in Tom's name", async () => {
	const s = await roam.session();
	await s.send("one");
	await s.ends();
	s.probe("page");
	await s.sees("line: Only ");
	await s.rests();
	await answers(s, ["one"]);
});

it("15 refused: a message over 256 KiB, counted in bytes", async () => {
	const s = await roam.session();
	const fits = "é".repeat(128 * 1024);
	await s.send(`${fits}a`);
	await s.sees(`line: ${text("size")}`);
	await s.send(fits);
	await s.ends();
	// The scripted AGY logs a long text as its length.
	assert.deepEqual(s.got(), [`<${fits.length} chars>`]);
});

it("30 failed start: the message typed again goes alone", async () => {
	const s = await roam.session();
	s.set("broken");
	await s.send("one");
	await s.sees("line: AGY could not start. Your message was not sent. Send it again.");
	s.unset("broken");
	await s.send("one, again");
	await s.ends();
	assert.deepEqual(s.got(), ["one, again"]);
});

it("34 AGY says no: a message it refuses", async () => {
	const s = await roam.session();
	await s.send("[invalid]");
	await s.ends();
	await s.send("[invalid-none]");
	await s.ends(2);
	assert.deepEqual((await s.rows()).filter((row) => !row.startsWith("me")), [
		`line: AGY refused this message: "Invalid prompt: media[1] mime_type "image/gif" is not supported by model". Your message was not sent.`,
		"line: AGY refused this message. Your message was not sent.",
	]);
	await answers(s, ["[invalid]", "[invalid-none]"]);
});

it("34 AGY says no: a task it declines, and its limits", async () => {
	const s = await roam.session();
	for (const [turns, prompt] of ["[refusal]", "[maxtokens]", "[max-requests]"].entries()) {
		await s.send(prompt);
		await s.ends(turns + 1);
	}
	await answers(s, ["[refusal]", "[maxtokens]", "[max-requests]"]);
	assert.deepEqual((await s.rows()).slice(0, -2), [
		"me: [refusal]",
		`line: ${text("declined")}`,
		"me: [maxtokens]",
		"text: cut off",
		`line: ${text("limit")}`,
		"me: [max-requests]",
		"text: cut off",
		`line: ${text("limit")}`,
	]);
	assert.deepEqual(await s.outcomes(), ["finished declined", "finished limit", "finished limit", "finished"]);
});

it("34 AGY says no: another agent's message and Roam's own notice reach nobody", async () => {
	const s = await roam.session();
	await s.send("one");
	await s.ends();
	for (const [nth, who] of (["agent", "plugin"] as const).entries()) {
		s.probe(who);
		await s.sees("line: Only ", nth + 1);
		await s.rests();
	}
	await answers(s, ["one"]);
});
