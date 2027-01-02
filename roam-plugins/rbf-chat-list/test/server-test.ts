// What the chat list does on the server, with no window open.
import assert from "node:assert/strict";
import { access, chmod, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { ChatFacts, ChatPlace, AgentThread } from "../contract.ts";
import type { Place } from "../place-rules.ts";
import { NEW_CHAT } from "../plugin.ts";
import { DAY, madeAtOf } from "../rules.ts";
import { MAKE_SESSION } from "../worker.ts";
import { person } from "@earendil-works/pi-roam/v1/testing";
import { Vcs } from "@earendil-works/pi-roam/v1/vcs";
import { git, repoAt, shopIn, trapIn } from "./repos.ts";
import { context, copyPlugin, eventually, startWorld, swap, type TestChat, type World } from "./roam.ts";

const MINUTE = 60_000;
const now = () => Date.now();

/** A scenario in a Roam of its own. */
function scenario(name: string, act: (world: World) => Promise<void>, start: () => Promise<World> = () => startWorld()) {
	it(name, async () => {
		const world = await start();
		try {
			await act(world);
			assert.deepEqual(world.server.errors, [], "Roam's server says nothing went wrong");
		} finally {
			await world.close();
		}
	});
}

const status = async (world: World, chat: TestChat) => (await world.factOf(chat))?.status ?? "new";
const becomes = (world: World, chat: TestChat, what: string, ms?: number) => eventually(`${chat.name} to be ${what}`, async () => (await status(world, chat)) === what, ms);

scenario("10 sleep: it wakes with no window open", async (world) => {
	const [doing, future, fresh, waits, other, archived, gone] = await Promise.all(["Doing one", "Future one", "New one", "Waits for another", "The other", "Archived one", "Gone one"].map((name) => world.chat(name)));
	await world.change(doing!, { kind: "status", status: "doing" });
	await world.change(future!, { kind: "status", status: "future" });
	const placed = (await world.factOf(doing!))!.placedAt;
	for (const chat of [doing!, future!, fresh!, archived!]) await world.change(chat, { kind: "sleep", sleep: { until: "hour" } });
	assert.equal(await status(world, doing!), "snoozed");
	assert.ok(Math.abs((await world.factOf(doing!))!.wakeAt - now() - 60 * MINUTE) < MINUTE, "an hour from now, by the server's clock");
	await world.change(waits!, { kind: "sleep", sleep: { until: "chat", after: other!.session } });
	await assert.rejects(world.change(other!, { kind: "sleep", sleep: { until: "chat", after: waits!.session } }), /waits-for-itself/);

	await world.archive(archived!, true);
	const due = now() + 1500;
	for (const chat of [doing!, future!, fresh!, archived!]) await world.rewrite(chat, { wakeAt: due });
	await becomes(world, doing!, "doing");
	assert.ok(now() >= due, "not before its time");
	await becomes(world, future!, "future");
	await becomes(world, fresh!, "doing");
	const woken = (await world.factOf(doing!))!;
	assert.deepEqual([woken.placedAt, woken.unreadSince === woken.lineAt, woken.lineAt >= due, woken.wakeAt], [placed, true, true, 0]);
	assert.equal(await status(world, archived!), "snoozed", "it sleeps on in the archive");
	await world.archive(archived!, false);
	await becomes(world, archived!, "doing");

	assert.equal(await status(world, waits!), "snoozed");
	await world.change(other!, { kind: "status", status: "closed" });
	await becomes(world, waits!, "doing");
	for (const leave of [world.archive.bind(undefined, gone!, true), () => world.archive(gone!, false).then(() => world.remove(gone!))]) {
		await world.change(waits!, { kind: "sleep", sleep: { until: "chat", after: gone!.session } });
		await leave();
		await becomes(world, waits!, "doing");
	}
});

scenario("10 sleep: 60 chats and a restart wake nobody and close nobody", async (world) => {
	const chats: TestChat[] = [];
	for (let i = 0; i < 60; i++) chats.push(await world.chat(`Chat ${i}`));
	// The newest stand first in Roam's list, so these two are past its first 50 rows.
	const [far, thread] = chats as [TestChat, TestChat];
	const [sleeper, parent] = chats.slice(-2) as [TestChat, TestChat];
	// Else the one it waits for closes by itself, and waking is right.
	await world.change(far, { kind: "status", status: "next" });
	await world.change(sleeper, { kind: "sleep", sleep: { until: "chat", after: far.session } });
	await world.change(thread, { kind: "made", parent: parent.session });
	await world.change(thread, { kind: "status", status: "doing" });
	await new Promise((resolve) => setTimeout(resolve, 2100));
	await world.restart();
	await new Promise((resolve) => setTimeout(resolve, 3000));
	assert.equal(await status(world, sleeper), "snoozed");
	assert.equal(await status(world, parent), "new");
	assert.equal(await status(world, chats[30]!), "closed", "a quiet one does close, so the server did look");
}, async () => startWorld({ plugin: await copyPlugin((file, text) => (file === "rules.ts" ? swap(text, "QUIET_MS = 3 * DAY", "QUIET_MS = 2000") : text)) }));

scenario("12 quiet: new chats close by themselves", async (world) => {
	const names = ["Quiet", "In Doing", "Asleep", "Pinned", "Works", "Asks", "Unread", "Read", "Over Doing", "Over a question", "A thread in Doing", "A thread that asks", "From the archive", "Today"] as const;
	const chats = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await world.chat(name)] as const))) as Record<(typeof names)[number], TestChat>;
	// What keeps a chat open comes first: the server looks after every change, and closes what's quiet by then.
	await world.change(chats["In Doing"], { kind: "status", status: "doing" });
	await world.change(chats.Asleep, { kind: "sleep", sleep: { until: "parked" } });
	await world.change(chats.Pinned, { kind: "pin", before: "" });
	await world.asks(chats.Asks, "Which flour?");
	await world.change(chats["A thread in Doing"], { kind: "made", parent: chats["Over Doing"].session });
	await world.change(chats["A thread in Doing"], { kind: "status", status: "doing" });
	await world.change(chats["A thread that asks"], { kind: "made", parent: chats["Over a question"].session });
	await world.asks(chats["A thread that asks"], "Light or dark?");
	await world.change(chats["From the archive"], { kind: "brought-back" });
	const long = now() - 9 * DAY;
	await world.reads(chats.Unread, long - 1);
	await world.reads(chats.Read, long);
	for (const name of names) {
		if (name === "Today") continue;
		await world.says(chats[name], { touchedAt: long, attention: name === "Works" ? "working" : "none", answeredAt: name === "Unread" || name === "Read" ? long : 0 });
	}
	await becomes(world, chats.Quiet, "closed", 20_000);
	assert.equal(await status(world, chats.Read), "closed");
	const fact = (await world.factOf(chats.Quiet))!;
	assert.equal(fact.closedBy, "quiet");
	for (const name of names) if (!["Quiet", "Read", "In Doing", "Asleep", "A thread in Doing"].includes(name)) assert.equal(await status(world, chats[name]), "new", name);

	await world.send(chats.Quiet, "hello");
	await becomes(world, chats.Quiet, "new");
	// A message to an agent that still works starts no new run.
	await eventually("its answer", async () => (await world.answered(chats.Quiet)) > long);
	await world.change(chats.Quiet, { kind: "status", status: "closed" });
	await world.send(chats.Quiet, "hello again");
	await becomes(world, chats.Quiet, "doing");
}, async () => startWorld({ plugin: await copyPlugin((file, text) => (file === "rules.ts" ? swap(text, "return Number.isFinite(ms) ? ms : 0;", "return ms * 0;") : text)) }));

scenario("7 line: the server notes when a chat broke, and a restart isn't a break", async (world) => {
	const [breaks, closed] = [await world.chat("Breaks"), await world.chat("Closed while it works")];
	const before = now();
	await world.send(breaks, "BREAK");
	const broke = await eventually("the break to be noted", async () => (await world.factOf(breaks))?.brokeAt);
	assert.ok(broke >= before && broke <= now());
	await world.change(breaks, { kind: "read" });
	const seen = (await world.factOf(breaks))!;
	await world.restart();
	await new Promise((resolve) => setTimeout(resolve, 2000));
	assert.deepEqual(await world.factOf(breaks), seen);

	await world.send(closed, "TALK2");
	await new Promise((resolve) => setTimeout(resolve, 700));
	await world.change(closed, { kind: "status", status: "closed" });
	await new Promise((resolve) => setTimeout(resolve, 3000));
	assert.equal(await status(world, closed), "closed", "finishing doesn't bring it back");

	const sentBack = await world.chat("Sent back");
	await world.change(sentBack, { kind: "send-back" });
	assert.ok((await world.factOf(sentBack))!.unreadSince > 0);
	await world.send(sentBack, "go on");
	await eventually("the mark to go", async () => (await world.factOf(sentBack))!.unreadSince === 0);
});

scenario("15 under: a chat an agent starts stands under its own, and a deleted one's threads move up", async (world) => {
	const top = await world.chat("Top");
	await world.lets(top);
	await world.send(top, `MAKE=${top.parent}`);
	const helper = await eventually("the helper under its agent's chat", async () => [...(await world.facts()).values()].find(({ parent, byAgent }) => byAgent && parent === top.session));
	assert.notEqual(helper.session, top.session);

	const [middle, last] = [await world.chat("Middle"), await world.chat("Last")];
	await world.change(middle, { kind: "made", parent: top.session });
	await world.change(last, { kind: "made", parent: middle.session });
	await assert.rejects(world.change(top, { kind: "made", parent: last.session }), /under-itself/);
	await world.remove(middle);
	await eventually("the last to move up", async () => (await world.factOf(last))?.parent === top.session);
	assert.equal(await world.factOf(middle), undefined, "nothing of the deleted chat is kept");
});

/** What our server says about a folder. */
const placeOf = (world: World, chat: TestChat, folder: string, as = world.asPerson) => as(async (ctx) => (await ctx.get(ChatPlace, {})).look({ workspace: chat.workspace, machine: world.machine as never, folder: folder as never }, ctx)) as Promise<Place>;
const there = (file: string) => access(file).then(() => true, () => false);

scenario("25 place: which repo and worktree a folder is in", async (world) => {
	const chat = await world.chat("Prices in euros");
	const at = await shopIn(dirname(world.folder));
	/** What Roam's own Changes says about the same folder. */
	const changes = (folder: string) => world.asPerson(async (ctx) => (await ctx.get(Vcs, { session: chat.session })).stack({ at: { machine: world.machine as never, folder: folder as never } }, ctx));
	const shown = async (folder: string) => {
		const place = await placeOf(world, chat, folder);
		if (place.kind !== "repo") return place.kind;
		if (place.counts) {
			const theirs = await changes(folder);
			assert.ok(theirs.kind === "repository");
			assert.deepEqual([place.top, place.trees.find(({ path }) => path === place.top)?.branch], [theirs.stack.root, theirs.stack.branch], `as Changes says it, for ${folder}`);
		}
		const { repo, top, near, counts, trees } = place;
		return { repo, in: trees.find(({ path }) => path === top)?.name, branch: trees.find(({ path }) => path === top)?.branch, near, counts, trees: trees.map(({ name }) => name) };
	};
	const trees = ["main", "euro-prices", "gift-cards"];
	const prices = { repo: "store", in: "euro-prices", branch: "euro-prices_1", near: "", counts: true, trees };
	assert.deepEqual(await shown(at.shop), { ...prices, in: "main", branch: "main" });
	assert.deepEqual(await shown(at.prices), prices);
	assert.deepEqual(await shown(at.web), prices, "a folder inside a worktree");
	assert.deepEqual(await shown(at.onlyJj), { repo: "store", in: "new-logo", branch: "", near: "", counts: false, trees: [...trees, "new-logo"] });
	git(at.cards, "commit", "--quiet", "--allow-empty", "-m", "Cards");
	git(at.cards, "branch", "old-prices");
	git(at.cards, "commit", "--quiet", "--allow-empty", "-m", "More cards");
	assert.deepEqual(await shown(at.cards), { ...prices, in: "gift-cards", branch: "", near: "old-prices" }, "on top of the newest branch below it");
	assert.equal(await shown(at.notes), "none");
	assert.equal(await shown(at.gone), "gone");

	const font = await repoAt(join(at.home, "src", "font"));
	git(at.shop, "submodule", "--quiet", "add", font, "fonts");
	assert.deepEqual(await shown(join(at.shop, "fonts")), { repo: "fonts", in: "main", branch: "main", near: "", counts: true, trees: ["main"] });
	git(at.home, "clone", "--quiet", "--bare", font, "bare/font.git");
	git(join(at.home, "bare", "font.git"), "worktree", "add", "--quiet", "--detach", join(at.home, "bare", "bold"));
	assert.deepEqual(await shown(join(at.home, "bare", "bold")), { repo: "font", in: "bold", branch: "", near: "main", counts: true, trees: ["bold"] });
	assert.equal(await shown(join(at.home, "bare", "font.git")), "none");
	const empty = join(at.home, "empty");
	await mkdir(empty);
	git(empty, "init", "--quiet");
	assert.deepEqual(await shown(empty), { repo: "empty", in: "main", branch: "main", near: "", counts: true, trees: ["main"] }, "a repo with no commit yet");
});

scenario("32 careful: git runs nothing of the repo's, and an answer is only for him", async (world) => {
	const chat = await world.chat("Looks around");
	const trap = await trapIn(dirname(world.folder));
	const place = await placeOf(world, chat, trap.folder);
	assert.deepEqual([place.kind, (place as { near?: string }).near], ["repo", "main"]);
	assert.equal(await there(trap.ran), false, "none of the repo's programs ran");

	const guest = await person(world.server, { name: "Guest", in: [chat.parent] }, context);
	await assert.rejects(placeOf(world, chat, trap.folder, (act) => world.asPerson(act, guest as never)), /owner/i);
	await assert.rejects(placeOf(world, chat, trap.folder, world.asServer), /owner/i, "nobody signed in");
});

it("32 careful: a git that hangs or breaks doesn't hold up the card", async (test) => {
	const log = test.mock.method(console, "error", () => {});
	const program = join(await mkdtemp(join(tmpdir(), "git-")), "git");
	await writeFile(program, `#!/bin/sh\n[ "$PWD" = "/private/tmp" ] || { echo "fatal: bad thing in '/Users/you/my secret'" >&2; exit 128; }\nsleep 30\n`);
	await chmod(program, 0o755);
	const plugin = await copyPlugin((file, text) => (file === "place.ts" ? swap(swap(text, `["git", ...GUARDS`, `[${JSON.stringify(program)}, ...GUARDS`), "SECONDS = 5", "SECONDS = 1") : text));
	const world = await startWorld({ plugin });
	try {
		const chat = await world.chat("Waits");
		const began = now();
		assert.deepEqual(await placeOf(world, chat, "/private/tmp"), { kind: "none" });
		assert.ok(now() - began < 5000, "it was stopped");
		for (let i = 0; i < 2; i++) assert.deepEqual(await placeOf(world, chat, world.folder), { kind: "none" });
		const lines = log.mock.calls.map(({ arguments: [line] }) => String(line)).filter((line) => line.includes("rbf.chat-list"));
		const said = lines.join("\n");
		assert.equal(lines.length, 2, `each of the two said once: ${said}`);
		assert.match(said, /took longer than 1 seconds/);
		assert.match(said, /bad thing/);
		assert.doesNotMatch(said, /secret/, "no path of his is in the log");
	} finally {
		await world.close();
	}
});

scenario("20 safe: who may call what", async (world) => {
	const [mine, his] = [await world.chat("Mine"), await world.chat("His")];
	await world.change(his, { kind: "status", status: "doing" });
	const as = (principal: object) => <T>(act: (ctx: any) => Promise<T>) => world.server.host.root(act, context, { principal: principal as never });
	const worker = as({ kind: "worker", session: mine.session });
	await assert.rejects(worker(async (ctx) => (await ctx.get(ChatFacts, {})).change({ sessions: [mine.session], change: { kind: "pin", before: "" } }, ctx)), /owner/i);
	await assert.rejects(world.asServer(async (ctx) => (await ctx.get(ChatFacts, {})).change({ sessions: [mine.session], change: { kind: "pin", before: "" } }, ctx)), /owner/i, "nobody signed in");
	await assert.rejects(worker(async (ctx) => (await ctx.get(AgentThread, {})).attach({ child: his.session }, ctx)), /not-just-made/);
	const guest = await person(world.server, { name: "Guest", in: [mine.parent] }, context);
	const asGuest = <T>(act: (ctx: any) => Promise<T>) => world.asPerson(act, guest as never);
	await assert.rejects(asGuest(async (ctx) => (await ctx.get(ChatFacts, {})).change({ sessions: [mine.session], change: { kind: "pin", before: "" } }, ctx)), /owner/i, "someone invited changes nothing");
	await assert.rejects(asGuest(async (ctx) => (await (await ctx.get(ChatFacts, {})).facts.watch(ctx)).value), /owner/i, "and sees nothing");
	assert.equal((await world.factOf(mine))?.pin ?? 0, 0);
	assert.equal((await world.factOf(his))!.parent, "");
	await assert.rejects(world.asPerson(async (ctx) => (await ctx.get(AgentThread, {})).attach({ child: his.session }, ctx)), /only a chat's own program/);
});

scenario("21 lean: each thing in Roam we lean on", async (world) => {
	const before = now();
	const chat = await world.chat(NEW_CHAT);
	const made = madeAtOf(chat.session);
	assert.ok(made >= before - 5000 && made <= now() + 5000, `a chat's id starts with the time it was made (UUIDv7). ${chat.session} says ${new Date(made).toISOString()}`);
	await world.lets(chat);
	await world.send(chat, `MAKE=${chat.parent}`);
	await eventually(`Roam's tool ${MAKE_SESSION} to say which chat it made, as { session }`, async () => [...(await world.facts()).values()].some(({ parent, byAgent }) => byAgent && parent === chat.session));
});
