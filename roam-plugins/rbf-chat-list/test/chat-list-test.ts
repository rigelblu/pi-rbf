// The chat list on the page, in Chrome's engine and in Apple's.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ChatFacts } from "../contract.ts";
import { ENGINES, type EngineName, openPage, type Page, type Shown, type ShownRow } from "./page.ts";
import { person } from "@earendil-works/pi-roam/v1/testing";
import { context, copyPlugin, eventually, pause, startWorld, swap, type TestChat, type World } from "./roam.ts";

type Start = () => Promise<World>;
type Act = (page: Page, engine: EngineName) => Promise<void>;

async function inEngines(world: World, engines: readonly EngineName[], act: Act, name: string): Promise<void> {
	const failed: Error[] = [];
	try {
		await Promise.all(
			engines.map(async (engine) => {
				const page = await openPage(engine, world);
				try {
					await act(page, engine);
					assert.deepEqual(await page.errors(), [], "nothing went wrong on the page");
				} catch (error) {
					await page.snap(`failed-${name.split(" ")[0]}`).catch(() => {});
					failed.push(new Error(`${engine}: ${(error as Error).message}`, { cause: error }));
				} finally {
					await page.close();
				}
			}),
		);
		if (failed.length > 0) throw failed.length === 1 ? failed[0]! : new AggregateError(failed, failed.map(({ message }) => message).join("\n"));
		assert.deepEqual(world.server.errors, [], "Roam's server says nothing went wrong");
	} finally {
		await world.close();
	}
}

/** One Roam, and both engines in it at the same time, each with chats of its own. */
const scenario = (name: string, act: Act, start: Start = () => startWorld()) => it(name, async () => inEngines(await start(), ENGINES, act, name));

/** A Roam for each engine: what it checks is one for the whole Pi, like the line. */
const alone = (name: string, act: Act, start: Start = () => startWorld()) =>
	it(name, async () => {
		for (const engine of ENGINES) await inEngines(await start(), [engine], act, name);
	});

/** The chats of Tom's picture of Compact, with their threads, as far as this build draws them. */
async function drawnChats(world: World): Promise<Record<string, TestChat>> {
	const made: Record<string, TestChat> = {};
	const chat = async (name: string) => (made[name] = await world.chat(name));
	const puts = async (name: string, status: "doing" | "next" | "upcoming" | "future" | "closed") => {
		await world.change(made[name]!, { kind: "status", status });
		// The order in a group is the order he put them there, to the millisecond.
		await pause(3);
	};
	const at = Date.now() - 20 * 60_000;
	const answered = async (name: string, minutes: number) => {
		await world.says(made[name]!, { answeredAt: at + minutes * 60_000 });
		await world.reads(made[name]!, at + minutes * 60_000 - 1);
	};
	for (const name of ["Nightly backup", "Which font is this?", "A name for the shop", "Old logo", "Photo sizes", "Bigger buttons", "Holiday hours", "Fix the conflicts", "Check the merge", "Fix the date", "New price page", "Try a darker blue", "Check it in light", "Swap the photos", "Mail the printer", "Spring menu", "Sign for the door", "Gift cards", "Oven manual", "Old flyer"]) await chat(name);
	await world.change(made["Nightly backup"]!, { kind: "status", status: "doing" });
	await world.change(made["Nightly backup"]!, { kind: "pin", before: "" });
	for (const name of ["Old logo", "Photo sizes", "Bigger buttons", "Holiday hours", "Fix the date", "New price page"]) await puts(name, "doing");
	for (const [name, under, status] of [["Fix the conflicts", "Holiday hours", "doing"], ["Check the merge", "Holiday hours", "doing"], ["Try a darker blue", "New price page", "doing"], ["Check it in light", "Try a darker blue", "next"], ["Swap the photos", "New price page", "doing"]] as const) {
		await world.change(made[name]!, { kind: "made", parent: made[under]!.session });
		await puts(name, status);
	}
	await world.change(made["Mail the printer"]!, { kind: "sleep", sleep: { until: "morning" } });
	await world.change(made["Spring menu"]!, { kind: "sleep", sleep: { until: "chat", after: made["Swap the photos"]!.session } });
	await world.change(made["Sign for the door"]!, { kind: "status", status: "next" });
	await world.change(made["Gift cards"]!, { kind: "status", status: "upcoming" });
	await world.change(made["Oven manual"]!, { kind: "status", status: "future" });
	await world.change(made["Old flyer"]!, { kind: "status", status: "closed" });
	await answered("Swap the photos", 1);
	await answered("Photo sizes", 4);
	await answered("Which font is this?", 8);
	await world.says(made["New price page"]!, { attention: "working", touchedAt: at });
	await world.says(made["Check the merge"]!, { attention: "working", touchedAt: at });
	await world.says(made["Fix the date"]!, { attention: "failed", touchedAt: at + 5 * 60_000, reason: "the model didn't answer" });
	await world.asks(made["Try a darker blue"]!, "Which blue: the door's, or the sky's?");
	await world.asks(made["Old logo"]!, "May I delete the old logo?");
	return made;
}

/** Not a check: pictures to look at, light and dark. Only with SHOTS=<folder>. */
if (process.env.SHOTS) {
	scenario("0 pictures", async (page) => {
		const chats = await drawnChats(page.world);
		await page.chat(chats["New price page"]!);
		await pause(1200);
		console.log(page.name, JSON.stringify(await page.shown()));
		console.log(page.name, "errors", JSON.stringify(await page.errors()));
		console.log(page.name, "search", await page.ev(`document.querySelector("[data-rbf-search]").outerHTML.slice(0, 900)`));
		for (const dark of [false, true]) {
			await page.dark(dark);
			await pause(300);
			await page.snap(`list-${dark ? "dark" : "light"}`);
			await page.rightClick(chats["Holiday hours"]!);
			await pause(300);
			await page.snap(`chat-menu-${dark ? "dark" : "light"}`);
			await page.key("Escape");
			await page.noMenu();
			await page.circle(chats["Holiday hours"]!);
			await pause(300);
			await page.snap(`status-menu-${dark ? "dark" : "light"}`);
			await page.item("until");
			await page.menu("snooze");
			await pause(300);
			await page.snap(`snooze-menu-${dark ? "dark" : "light"}`);
			await page.item("day");
			await page.menu("day");
			await pause(300);
			await page.snap(`month-${dark ? "dark" : "light"}`);
			await page.key("Escape");
			await page.noMenu();
		}
	});
}

const names = (rows: readonly ShownRow[]) => rows.map(({ name }) => name);
const inGroup = (shown: Shown, group: string) => names(shown.rows.filter((row) => row.group === group));
const find = (shown: Shown, chat: TestChat) => shown.rows.find(({ name }) => name === chat.name);
const MINUTE = 60_000;

/** Chats that answered some minutes ago and wait to be read. */
async function waiting(world: World, minutesAgo: Readonly<Record<string, number>>): Promise<Record<string, TestChat>> {
	const chats: Record<string, TestChat> = {};
	for (const [name, minutes] of Object.entries(minutesAgo)) {
		const chat = (chats[name] = await world.chat(name));
		const at = Date.now() - minutes * MINUTE;
		await world.says(chat, { answeredAt: at });
		await world.reads(chat, at - 1);
	}
	return chats;
}

scenario("1 list: every chat once, in its group", async (page) => {
	const { world } = page;
	const any = [...(await world.facts()).values()].find(({ status }) => status === "doing")!;
	await page.chat({ path: `/at/w/${any.session}` });
	// A hidden WebKit window takes a press where it was painted last, and it isn't painted after a scroll.
	for (const group of ["snoozed", "next", "closed"]) await page.ev(`document.querySelector('[data-rbf-heading="${group}"]').click()`);
	const shown = await page.shows("130 rows", ({ rows }) => rows.length === 130);
	assert.equal(new Set(names(shown.rows)).size, 130, "no name twice");
	for (const { name, group } of shown.rows) assert.equal(group, GROUP_OF[Number(name.split(" ")[1]) % 6], name);
	assert.deepEqual(shown.headings.map(({ id, count }) => [id, count]), [["doing", "22"], ["snoozed", "22"], ["next", "43"], ["closed", "21"]]);
	assert.equal(await page.ev(`document.querySelectorAll("[data-coding-rail], [data-coding-rail-foot]").length`), 0, "Roam's own list isn't there");
}, async () => {
	const world = await startWorld();
	const chats: TestChat[] = [];
	for (let i = 0; i < 130; i++) chats.push(await world.chat(`Chat ${i}`, [world.shop, world.garden, world.pi][i % 3]));
	const of = (n: number) => chats.filter((_, i) => i % 6 === n);
	await world.change(of(1), { kind: "status", status: "doing" });
	await world.change(of(2), { kind: "sleep", sleep: { until: "parked" } });
	await world.change(of(3), { kind: "status", status: "next" });
	await world.change(of(4), { kind: "status", status: "future" });
	await world.change(of(5), { kind: "status", status: "closed" });
	return world;
});

scenario("2 stays: nothing moves by itself", async (page, engine) => {
	const { world } = page;
	const four: TestChat[] = [];
	for (const name of ["One", "Two", "Three", "Four"]) four.push(await world.chat(`${name} ${engine}`));
	for (const chat of four) {
		await world.change(chat, { kind: "status", status: "doing" });
		await pause(3);
	}
	const mine = (shown: Shown) => inGroup(shown, "doing").filter((name) => name.endsWith(engine));
	const order = ["Four", "Three", "Two", "One"].map((name) => `${name} ${engine}`);
	const chat = four[1]!;
	await page.chat(four[3]!);
	assert.deepEqual(mine(await page.shown()), order);
	const after = async (what: string, sign: string, place: boolean) => assert.deepEqual(mine(await page.shows(what, (shown) => find(shown, chat)?.sign === sign && (find(shown, chat)?.place !== "") === place)), order, what);
	await world.send(chat, "TALK1");
	await after("it works", "works", false);
	await after("it answered", "", true);
	await world.asks(chat, "Shall I go on?");
	await after("it asks", "asks", true);
	const breaks = four[0]!;
	await world.send(breaks, "BREAK");
	assert.deepEqual(mine(await page.shows("one broke", (shown) => find(shown, breaks)?.sign === "broke")), order);
});

alone("3 circle: a status by mouse and by keys, and after a restart", async (page, engine) => {
	const { world } = page;
	const [open, chat] = [await world.chat(`Open ${engine}`), await world.chat(`Chat ${engine}`)];
	for (const one of [chat, open]) {
		await world.change(one, { kind: "status", status: "doing" });
		await pause(3);
	}
	await page.chat(open);
	const status = async (is: string) => page.shows(`${chat.name} to be ${is}`, (shown) => (find(shown, chat)?.status ?? "") === is);
	const before = inGroup(await page.shown(), "doing");
	await page.circle(chat);
	assert.deepEqual(await page.items(), ["doing", "snoozed", "next", "upcoming", "future", "closed", "archive"]);
	await page.item("next");
	await page.noMenu();
	await page.shows("a folded Next", ({ headings }) => headings.some(({ id, folded }) => id === "next" && folded));
	await page.press('[data-rbf-heading="next"]');
	await status("next");
	await page.ev(`document.querySelector('${page.row(chat)} a').focus()`);
	await page.key("z", { command: true });
	assert.deepEqual(inGroup(await status("doing"), "doing"), before, "⌘Z puts it back at its old place");
	await page.ev(`document.querySelector('${page.row(chat)} a').focus()`);
	await page.key("F10", { shift: true });
	await page.menuForKeys("chat");
	for (let i = 0; i < 4; i++) await page.key("ArrowDown");
	await page.key("Enter");
	await page.menuForKeys("status");
	await pause(100);
	for (let i = 0; i < 5; i++) await page.key("ArrowDown");
	await page.key("Enter");
	await page.noMenu();
	await page.shows("one closed", ({ headings }) => headings.some(({ id }) => id === "closed"));
	assert.equal((await world.factOf(chat))?.status, "closed");
	assert.equal((await world.factOf(chat))?.closedBy, "person");
	await world.restart();
	await page.signIn();
	await page.chat(open);
	await page.press('[data-rbf-heading="closed"]');
	assert.deepEqual(inGroup(await status("closed"), "closed"), [chat.name], "the same after a restart");
});

alone("4 roam: what Roam's list could do", async (page, engine) => {
	const { world } = page;
	const [open, chat, gone] = [await world.chat(`Open ${engine}`), await world.chat(`Chat ${engine}`), await world.chat(`Gone ${engine}`)];
	await world.change([chat, gone], { kind: "status", status: "doing" });
	await page.chat(chat);
	await page.rightClick(chat);
	assert.deepEqual(await page.items(), ["pin", "mark", "rename", "status", "share", "move", "delete"]);
	await page.item("rename");
	await page.wait(`document.activeElement?.matches("[data-rbf-rename]")`, "the name to edit");
	await page.ev(`document.execCommand("selectAll")`);
	for (const letter of `Prices ${engine}`) await page.letter(letter);
	await page.key("Enter");
	await page.shows("the new name", ({ rows }) => rows.some(({ name }) => name === `Prices ${engine}`));
	assert.equal(await world.nameOf(chat), `Prices ${engine}`, "Roam has the new name");
	for (const [item, dialog] of [["share", "Share"], ["move", "Move"]] as const) {
		await page.rightClick(chat);
		await page.item(item);
		await page.wait(`[...document.querySelectorAll('[role="dialog"]')].some((e) => e.innerText.includes(${JSON.stringify(dialog)}))`, `Roam's window for ${item}`);
		await page.key("Escape");
		await page.wait(`!document.querySelector('[role="dialog"]')`, "the window to close");
	}
	await page.rightClick(gone);
	await page.item("delete");
	await page.wait(`document.querySelector("[data-rbf-delete]")`, "the question before deleting");
	await page.ev(`[...document.querySelectorAll("[data-rbf-delete] button, [role=dialog] button")].find((e) => e.textContent.trim() === "Delete").click()`);
	await page.shows("it's gone", (shown) => find(shown, gone) === undefined);
	await eventually("our row to go too", async () => (await world.factOf(gone)) === undefined);
	await world.move(chat, world.garden);
	await page.press(`${page.row(open)} a`);
	await page.shows("the other one open", (shown) => find(shown, open)?.open === true);
	await page.press(`${page.row(chat)} a`);
	await page.wait(`location.pathname.includes(${JSON.stringify(world.garden)})`, "its link to lead to the other project");
	assert.equal((await page.shown()).rows.find(({ name }) => name === `Prices ${engine}`)?.status, "doing", "a moved chat keeps its status");

	// A row dropped in the text box is a mention of that chat, by Roam's own drag.
	await page.wait(`document.querySelector("[data-attach-drop]") && document.querySelector("[data-composer-field]")`, "the text box");
	const types = await page.ev<string[]>(`(() => {
		const from = document.querySelector('${page.row(open)} a'), to = document.querySelector("[data-attach-drop]");
		const data = new DataTransfer(), r = to.getBoundingClientRect();
		const fire = (on, type) => on.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: data, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
		fire(from, "dragstart"); fire(to, "dragenter"); fire(to, "dragover"); fire(to, "drop"); fire(from, "dragend");
		return [...data.types];
	})()`);
	assert.ok(types.includes("application/x-pi-mentions+json"), types.join(" "));
	await page.wait(`document.querySelector("[data-composer-field]").textContent.includes("Open ${engine}")`, "the mention in the text box");
});

scenario("5 states: loading, offline, no chats, broken", async (page, engine) => {
	const { world } = page;
	const chat = await world.chat(`Chat ${engine}`);
	await world.change(chat, { kind: "status", status: "doing" });
	await page.chat(chat);
	await pause(1500);
	await page.size(390, 800);
	await page.wait(`!document.querySelector("[data-rbf-chats]")`, "our list to step aside on a phone");
	await page.size(1280, 900);
	await page.whole();
	assert.equal(await page.ev(`document.querySelectorAll("[data-rbf-bottom]").length`), 1);
});

scenario("5 states: the last list at once, from this device", async (page, engine) => {
	const { world } = page;
	const chat = await world.chat(`Chat ${engine}`);
	await world.change(chat, { kind: "status", status: "doing" });
	await page.chat(chat);
	// The list is kept a second after its last change.
	await pause(2000);
	await page.ev(`sessionStorage.setItem("test-hold", "1") ?? true`);
	await page.open(`${world.origin}${chat.path}?app=pi.coding.app`);
	const kept = await page.shows("the kept list while the server's answer is held back", ({ rows }) => rows.length > 0);
	assert.equal(find(kept, chat)?.group, "doing");
	assert.notEqual(await page.ev(`document.querySelector("[data-rbf-chats]").dataset.rbfChats`), "whole");
	await page.ev(`sessionStorage.removeItem("test-hold") ?? true`);
}, async () => startWorld({ plugin: await copyPlugin((file, text) => (file === "chats.ts" ? swap(text, 'const live = listed.kind === "ready" ?', 'const live = listed.kind === "ready" && sessionStorage.getItem("test-hold") === null ?') : text)) }));

it("5 states: offline, a pick says it isn't saved, and no chats", async () => {
	const world = await startWorld();
	const pages: Page[] = [];
	try {
		for (const engine of ENGINES) {
			const page = await openPage(engine, world);
			pages.push(page);
			await page.open(`${world.origin}/w/${world.pi}?app=pi.coding.app`);
			await page.whole();
			assert.equal(await page.ev(`document.querySelector("[role=tree]").textContent`), "No chats yet");
		}
		const [chat, other] = [await world.chat("Chat"), await world.chat("Other")];
		for (const page of pages) {
			await page.chat(other);
			await page.shows("both chats", ({ rows }) => rows.length === 2);
		}
		await world.server.stop(context);
		for (const page of pages) {
			await page.wait(`document.querySelector("[data-rbf-chats][data-offline]")`, "the list in gray");
			const says = (under: TestChat) => page.wait(`document.querySelector('${page.row(under)} + [role=alert]')?.textContent === "Not saved. You're offline."`, `why it isn't saved, under ${under.name}`);
			await page.circle(chat);
			await page.item("doing");
			await says(chat);
			assert.equal(find(await page.shown(), chat)!.status, "new", "its circle is as before");
			await page.key("u", { command: true, control: true });
			await says(other);
		}
	} finally {
		for (const page of pages) await page.close();
		await world.close();
	}
});

scenario("5 states: our list breaks, and Roam's own is there", async (page, engine) => {
	const { world } = page;
	const chat = await world.chat(`Chat ${engine}`);
	await page.open(`${world.origin}${chat.path}?app=pi.coding.app`);
	await page.wait(`document.querySelector("[data-coding-rail]") && document.querySelector("[data-coding-rail-foot]")`, "Roam's own list and foot");
	await page.wait(`document.querySelector("[data-composer-field]")`, "the chat he's in");
	assert.ok((await page.errors()).length > 0 || page.name === "webkit");
	await page.ev("(window.testErrors = []).length");
}, async () => startWorld({ plugin: await copyPlugin((file, text) => (file === "list.tsx" ? swap(text, "	const links = useLinks();\n	const preHold", "	if (Date.now() > 0) throw new Error(\"broken on purpose\");\n	const links = useLinks();\n	const preHold") : text)) }));

for (const [what, file, from, to] of [
	["what works the list out breaks", "chats.ts", "export function useChats(): Chats {\n", "export function useChats(): Chats {\n	if (Date.now() > 0) throw new Error(\"broken on purpose\");\n"],
	["Roam can't list the chats", "chats.ts", 'useLate(listed.kind === "failed"', 'useLate(listed.kind === "ready"'],
] as const) {
	scenario(`5 states: ${what}, and Roam's own list is there`, async (page, engine) => {
		const chat = await page.world.chat(`Chat ${engine}`);
		await page.open(`${page.world.origin}${chat.path}?app=pi.coding.app`);
		await page.wait(`document.querySelector("[data-coding-rail]") && document.querySelector("[data-coding-rail-foot]") && !document.querySelector("[data-rbf-chats]")`, "Roam's own list and foot");
		await page.ev("(window.testErrors = []).length");
	}, async () => startWorld({ plugin: await copyPlugin((name, text) => (name === file ? swap(text, from, to) : text)) }));
}

alone("5 states: our part starts again under an open page, and our list is there after it", async (page) => {
	const { world } = page;
	const [chat, other] = [await world.chat("Chat"), await world.chat("Other")];
	await page.chat(other);
	await page.ev("(window.testStays = true)");
	for (const [file, status] of [["server.ts", "doing"], ["contract.ts", "closed"]] as const) {
		await world.startAgain(file);
		// Longer than the page waits before it takes a failure for one.
		await pause(6000);
		await page.whole();
		assert.deepEqual(await page.ev(`[window.testStays, document.querySelectorAll("[data-coding-rail]").length]`), [true, 0], `after a change in ${file}: the page wasn't loaded again, and Roam's own list isn't there`);
		await page.circle(chat);
		await page.item(status);
		await eventually("the pick saved", async () => (await world.factOf(chat))?.status === status);
	}
});

alone("5 states: our table can't be read, and every chat is there without a group", async (page, engine) => {
	const { world } = page;
	const chat = await world.chat(`Chat ${engine}`);
	await page.open(`${world.origin}${chat.path}?app=pi.coding.app`);
	await page.wait(`[...document.querySelectorAll("[data-rbf-chats] [role=status]")].some((e) => e.textContent === "Your groups aren't there right now.")`, "the words for it");
	assert.equal(find(await page.shown(), chat)?.status, "new");
	await page.circle(chat);
	await page.item("doing");
	const says = (under: string) => page.wait(`document.querySelector('${under} + [role=alert]')?.textContent === "Not saved. Try again."`, "that it isn't saved");
	await says(page.row(chat));
	const before = (await page.shown()).rows.length;
	await page.ev(`document.querySelector('${page.row(chat)} [data-rbf-do="new"]').click()`);
	await pause(1000);
	await says(page.row(chat));
	assert.equal((await page.shown()).rows.length, before, "no chat was made that isn't a thread");
	assert.equal(await world.nameOf({ workspace: (await page.pressNew()) as WorkspaceId } as TestChat), "New chat", "a new chat all the same");
	await page.ev("(window.testErrors = []).length");
	// Without its store, the server's own watch says so again and again.
	(world.server.errors as unknown[]).length = 0;
}, async () => startWorld({ plugin: await copyPlugin((file, text) => (file === "server.ts" ? swap(text, "	serveStore(host);\n", "") : text)) }));

scenario("6 pin: a section in his order", async (page, engine) => {
	const { world } = page;
	const [open, a, b, thread] = [await world.chat(`Open ${engine}`), await world.chat(`A ${engine}`), await world.chat(`B ${engine}`), await world.chat(`Thread ${engine}`)];
	await world.change([a, b], { kind: "status", status: "doing" });
	await world.change(thread, { kind: "made", parent: a.session });
	await page.chat(open);
	const pinned = (shown: Shown) => inGroup(shown, "pinned").filter((name) => name.endsWith(engine));
	for (const chat of [a, b]) {
		await page.rightClick(chat);
		await page.item("pin");
		await page.shows(`${chat.name} pinned`, (shown) => pinned(shown).includes(chat.name));
	}
	const first = [a.name, thread.name, b.name];
	const shown = await page.shown();
	assert.deepEqual(pinned(shown), first);
	assert.deepEqual(await page.ev(`[...document.querySelectorAll("[data-rbf-dots]")].map((e) => e.closest("[data-rbf-chat]").dataset.rbfChat).filter((id) => ${JSON.stringify([a, b, thread, open].map(({ session }) => session))}.includes(id))`), [a.session, b.session], "six dots only on a pinned chat, not on its thread");
	assert.ok(!inGroup(shown, "doing").some((name) => first.includes(name)), "only in Pinned");
	await page.ev(`(() => {
		const from = document.querySelector('${page.row(b)} a'), to = document.querySelector('${page.row(a)}');
		const data = new DataTransfer(), r = to.getBoundingClientRect();
		const fire = (on, type) => on.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: data, clientX: r.left + 40, clientY: r.top + 4 }));
		fire(from, "dragstart"); fire(to, "dragover");
		window.testLine = document.querySelector("[data-drop]")?.dataset.drop;
		fire(to, "drop"); fire(from, "dragend");
	})()`);
	const turned = [b.name, a.name, thread.name];
	await page.shows("B above A", (now) => pinned(now).join() === turned.join());
	await page.ev(`document.querySelector('${page.row(b)} a').focus()`);
	await page.key("ArrowDown", { option: true });
	await page.shows("B under A again", (now) => pinned(now).join() === first.join());
	await world.says(b, { answeredAt: Date.now() });
	await world.reads(b, 1);
	assert.deepEqual(pinned(await page.shows("B answered", (now) => find(now, b)?.place !== "")), first);
	await world.change(a, { kind: "status", status: "closed" });
	await page.shows("A unpinned", (now) => pinned(now).join() === b.name);
	await world.change(a, { kind: "status", status: "doing" });
	await page.shows("A in Doing, not pinned", (now) => inGroup(now, "doing").includes(a.name) && !pinned(now).includes(a.name));
	await world.change(thread, { kind: "status", status: "doing" });
	await world.change(a, { kind: "status", status: "next" });
	await page.shows("A in Doing because of its thread", (now) => find(now, a)?.group === "doing" && find(now, a)?.status === "next");
	await page.rightClick(thread);
	await page.item("pin");
	await page.shows("the thread pinned, and A gone from Doing", (now) => find(now, thread)?.group === "pinned" && find(now, a)?.group !== "doing");
});

alone("7 line: the longest wait is number 1", async (page) => {
	const { world } = page;
	const chats = await waiting(world, { "Answered first": 50, "Answered last": 10 });
	const [asksA, asksB, breaks, helper] = [await world.chat("Asks A"), await world.chat("Asks B"), await world.chat("Breaks"), await world.chat("Helper")];
	await world.says(breaks, { attention: "failed", touchedAt: Date.now() - 60 * MINUTE });
	await world.rewrite(breaks, { brokeAt: Date.now() - 30 * MINUTE });
	await world.asks(asksA, "Which flour?");
	await pause(20);
	await world.asks(asksB, "Which oven?");
	await page.chat(await world.chat("Somewhere else"));
	const places = (shown: Shown) => Object.fromEntries(shown.rows.filter(({ place }) => place !== "").map(({ name, place }) => [name, Number(place)]));
	assert.deepEqual(places(await page.shows("five places", ({ rows }) => rows.filter(({ place }) => place !== "").length === 5)), { "Answered first": 1, Breaks: 2, "Answered last": 3, "Asks A": 4, "Asks B": 5 });
	assert.equal(await page.ev(`document.querySelector("[data-rbf-waits]").textContent`), "5");
	await page.press(`${page.row(chats["Answered last"]!)} a`);
	assert.deepEqual(places(await page.shows("the one he's in without a number", ({ rows }) => rows.filter(({ place }) => place !== "").length === 4)), { "Answered first": 1, Breaks: 2, "Asks A": 3, "Asks B": 4 });
	await world.rewrite(helper, { parent: asksA.session, byAgent: true });
	await world.says(helper, { answeredAt: Date.now() });
	await pause(500);
	assert.equal(find(await page.shown(), helper)?.place, "");
	await world.asks(helper, "May I?");
	await page.shows("the helper's question in line", (shown) => find(shown, helper)?.place === "5");
	const left = await world.chat("Left before its first answer");
	await world.send(left, "hello");
	await page.shows("its answer in line", (shown) => find(shown, left)?.place === "6");
});

alone("8 keys: ⌘⇧U, ⌘⌥U, ⌘⌃U", async (page) => {
	const { world } = page;
	const done = await world.chat("Done first");
	await world.send(done, "hello");
	await eventually("its answer", async () => world.answered(done));
	await world.reads(done, Date.now());
	const [a, b, c, start] = [await world.chat("Ask A"), await world.chat("Ask B"), await world.chat("Ask C"), await world.chat("Start")];
	for (const chat of [a, b, c]) {
		await world.asks(chat, `From ${chat.name}?`);
		await pause(20);
	}
	await page.chat(start);
	await page.write();
	for (const letter of "half a sentence") await page.letter(letter);
	await page.ev(`(window.testKeys = []) && document.addEventListener("keydown", (e) => window.testKeys.push([e.key, e.code, e.metaKey, e.shiftKey, e.ctrlKey, e.altKey, e.defaultPrevented].join(" "))) === undefined`);
	const opens = (chat: TestChat) =>
		page.shows(`${chat.name} open`, (shown) => find(shown, chat)?.open === true, 5000).catch(async (error: Error) => {
			throw new Error(`${error.message}. The page got these keys: ${JSON.stringify(await page.ev("window.testKeys"))}`);
		});
	await page.key("u", { command: true, shift: true });
	await opens(a);
	await page.key("u", { command: true, shift: true });
	await opens(b);
	await page.key("u", { command: true, shift: true });
	await opens(a);
	await page.key("u", { command: true, control: true });
	await page.shows("A sent back", () => true);
	await pause(300);
	await page.key("u", { command: true, shift: true });
	await opens(b);
	await page.key("u", { command: true, control: true });
	await pause(300);
	await page.key("u", { command: true, shift: true });
	await opens(c);
	assert.deepEqual([a, b].map((chat) => chat.name), (await page.shown()).rows.filter(({ place }) => place !== "").sort((x, y) => Number(x.place) - Number(y.place)).map(({ name }) => name));

	await page.press(`${page.row(start)} a`);
	await opens(start);
	await page.wait(`document.querySelector("[data-composer-field] [data-message]")?.textContent.includes("half a sentence")`, "his words still there");

	await page.press(`${page.row(done)} a`);
	await opens(done);
	await page.write();
	await page.key("u", { command: true, option: true });
	await pause(300);
	assert.equal(find(await page.shown(), done)?.place, "", "no number while he's in it");
	await page.press(`${page.row(start)} a`);
	await page.shows("its old place", (shown) => find(shown, done)?.place === "1");
});

scenario("9 read: read and unread from the menu", async (page, engine) => {
	const { world } = page;
	const chats = await waiting(world, { [`First ${engine}`]: 30, [`Second ${engine}`]: 20 });
	const [first, second] = Object.values(chats) as [TestChat, TestChat];
	const [open, asks, broke] = [await world.chat(`Open ${engine}`), await world.chat(`Asks ${engine}`), await world.chat(`Broke ${engine}`)];
	await world.asks(asks, "Well?");
	await world.says(broke, { attention: "failed", touchedAt: Date.now() - 5 * MINUTE });
	await page.chat(open);
	const has = (chat: TestChat, place: boolean) => page.shows(`${chat.name} ${place ? "with" : "without"} a number`, (shown) => (find(shown, chat)?.place !== "") === place);
	await has(first, true);
	const before = Number(find(await page.shown(), first)!.place);
	await page.rightClick(first);
	await page.item("mark");
	await has(first, false);
	assert.equal(find(await page.shown(), open)?.open, true, "the chat didn't open");
	await page.rightClick(first);
	await page.item("mark");
	assert.ok(Number(find(await has(first, true), first)!.place) < Number(find(await page.shown(), second)!.place), `it's before the second again, as at ${before}`);
	await page.rightClick(asks);
	assert.ok(!(await page.items()).includes("mark"));
	await page.key("Escape");
	await page.noMenu();
	await page.rightClick(broke);
	await page.item("mark");
	assert.equal(find(await has(broke, false), broke)?.sign, "broke");
});

scenario("11 why: the snooze menu and what the row says", async (page, engine) => {
	const { world } = page;
	const [open, photos, a, b, c] = [await world.chat(`Open ${engine}`), await world.chat(`Swap the photos ${engine}`), await world.chat(`A ${engine}`), await world.chat(`B ${engine}`), await world.chat(`C ${engine}`)];
	await page.chat(open);
	await page.circle(a);
	await page.item("until");
	await page.menu("snooze");
	const items = await page.items();
	assert.deepEqual(items.filter((name) => name !== "evening"), ["hour", "morning", "monday", "day", "chat", "parked"]);
	await page.item("day");
	await page.menu("day");
	await page.ev(`document.querySelectorAll("[data-rbf-month] .${"x"}, [data-rbf-month] button")[1].click()`);
	await pause(200);
	await page.ev(`(window.testDay = [...document.querySelectorAll("[data-rbf-day]:not(:disabled)")][13]).click()`);
	await page.noMenu();
	await page.shows("Snoozed", ({ headings }) => headings.some(({ id }) => id === "snoozed"));
	if (!(await page.shown()).rows.some(({ group }) => group === "snoozed")) await page.press('[data-rbf-heading="snoozed"]');
	assert.match(find(await page.shows("a date", (shown) => find(shown, a)?.wakes !== undefined && find(shown, a)!.wakes !== ""), a)!.wakes, /^[A-Z][a-z]{2} 14$/);
	await page.circle(b);
	await page.item("snoozed");
	assert.equal(find(await page.shows("B parked", (shown) => find(shown, b)?.status === "snoozed"), b)!.wakes, "");
	await page.circle(c);
	await page.item("until");
	await page.menu("snooze");
	await page.item("chat");
	await page.wait(`document.querySelector("[data-rbf-chats] [role=status]")?.textContent === "Click the chat it waits for"`, "what to do");
	await page.press(`${page.row(photos)} a`);
	assert.equal(find(await page.shows("C asleep", (shown) => find(shown, c)?.status === "snoozed"), c)!.wakes, `after ${photos.name}`);
	assert.equal(find(await page.shown(), open)?.open, true, "picking a chat doesn't open it");
	await world.asks(b, "Still there?");
	const asked = find(await page.shows("B's hand", (shown) => find(shown, b)?.sign === "asks"), b)!;
	assert.notEqual(asked.place, "");
	await page.press('[data-rbf-heading="snoozed"]');
	await page.shows("the hand on the folded heading", ({ headings }) => headings.some(({ id, folded, sign, place }) => id === "snoozed" && folded && sign === "asks" && place !== ""));
});

/** A plugin in which a chat named "Refuses" can't go to the archive. */
const refuses = (file: string, text: string) => (file === "acts.ts" ? swap(text, "			await move.archiveWorkspace({", '			if (archived && nameOf(session).startsWith("Refuses")) throw new Error("refused on purpose");\n			await move.archiveWorkspace({') : text);

scenario("13 archive: away together, and back", async (page, engine) => {
	const { world } = page;
	const [other, top, one, two] = [await world.chat(`Other ${engine}`), await world.chat(`Top ${engine}`), await world.chat(`Thread one ${engine}`), await world.chat(`Thread two ${engine}`)];
	await world.change([other, top], { kind: "status", status: "doing" });
	await world.change(one, { kind: "made", parent: top.session });
	await world.change(two, { kind: "made", parent: top.session });
	await page.chat(top);
	const doing = (shown: Shown) => inGroup(shown, "doing").filter((name) => name.endsWith(engine));
	const before = doing(await page.shown());
	// By keys: the right click menu, Status, Archive. The question starts on Cancel.
	await page.ev(`document.querySelector('${page.row(top)} a').focus()`);
	await page.key("F10", { shift: true });
	await page.menuForKeys("chat");
	for (let i = 0; i < 4; i++) await page.key("ArrowDown");
	await page.key("Enter");
	await page.menuForKeys("status");
	await pause(100);
	for (let i = 0; i < 6; i++) await page.key("ArrowDown");
	await page.key("Enter");
	await page.menuForKeys("archive");
	await page.wait(`document.activeElement?.dataset.rbfItem === "cancel"`, "the keys on Cancel");
	await page.key("Enter");
	await page.noMenu();
	assert.deepEqual(doing(await page.shown()), before, "Cancel changes nothing");
	await page.asksToArchive(top);
	assert.equal(await page.ev(`document.querySelector("[data-rbf-question]").textContent`), "Archive this chat and its 2 threads? What runs in their terminals stops.");
	await page.item("cancel");
	await page.noMenu();
	assert.deepEqual(doing(await page.shown()), before);
	await page.asksToArchive(top);
	await page.item("archive-yes");
	await page.shows("the other one open", (shown) => find(shown, other)?.open === true);
	await page.shows("an Archived group", ({ headings }) => headings.some(({ id }) => id === "archived"));
	if (!(await page.shown()).rows.some(({ group }) => group === "archived")) await page.press('[data-rbf-heading="archived"]');
	const away = await page.shows("all three in Archived", (shown) => inGroup(shown, "archived").filter((name) => name.endsWith(engine)).length === 3);
	assert.deepEqual(away.rows.filter(({ group, name }) => group === "archived" && name.endsWith(engine)).map(({ depth }) => depth), [0, 1, 1], "as one");
	await page.rightClick(top);
	assert.deepEqual(await page.items(), ["bring-back"]);
	await page.key("Escape");
	await page.noMenu();
	await page.press(`${page.row(top)} [data-rbf-do="circle"]`);
	await page.wait(`document.querySelector("[data-rbf-menu]")`, "the circle's menu");
	assert.deepEqual(await page.items(), ["bring-back"], "with another status it would still stand in Archived");
	await page.key("Escape");
	await page.noMenu();
	await page.press(`${page.row(top)} a`);
	assert.deepEqual(doing(await page.shows("all three back, and the chat open", (shown) => doing(shown).length === 4 && find(shown, top)?.open === true)), before);
});

scenario("13 archive: one of them can't go", async (page, engine) => {
	const { world } = page;
	const [other, top, one, two] = [await world.chat(`Other ${engine}`), await world.chat(`Top ${engine}`), await world.chat(`Thread one ${engine}`), await world.chat(`Refuses ${engine}`)];
	await world.change([other, top], { kind: "status", status: "doing" });
	await world.change(one, { kind: "made", parent: top.session });
	await world.change(two, { kind: "made", parent: top.session });
	await page.chat(other);
	await page.asksToArchive(top);
	await page.item("archive-yes");
	await page.wait(`document.querySelector("[data-rbf-chats] [role=alert]")?.textContent === "Couldn't archive Refuses ${engine}."`, "which one");
	const left = await page.shows("the first thread away", (shown) => find(shown, one)?.group !== "doing");
	assert.deepEqual([find(left, top)?.group, find(left, two)?.group, find(left, two)?.depth], ["doing", "doing", 1]);
	assert.deepEqual([(await world.factOf(top))?.archivedWith, (await world.factOf(two))?.archivedWith], ["", ""]);
	if (!(await page.shown()).rows.some(({ group }) => group === "archived")) await page.press('[data-rbf-heading="archived"]');
	await page.shows("it in Archived on its own", (shown) => find(shown, one)?.group === "archived");
	await page.press(`${page.row(one)} a`);
	await page.shows("it's back under the chat", (shown) => find(shown, one)?.group === "doing" && find(shown, one)!.depth === 1);
}, async () => startWorld({ plugin: await copyPlugin(refuses) }));

for (const from of ["Thread one", "Top"] as const) {
	scenario(`13 archive: it stops half-way while he's in ${from}`, async (page, engine) => {
		const { world } = page;
		const [other, top, one, two] = [await world.chat(`Other ${engine}`), await world.chat(`Top ${engine}`), await world.chat(`Thread one ${engine}`), await world.chat(`Refuses ${engine}`)];
		// The one he'd go to stands right above.
		await world.change(top, { kind: "status", status: "doing" });
		await pause(3);
		await world.change(other, { kind: "status", status: "doing" });
		await world.change(one, { kind: "made", parent: top.session });
		await world.change(two, { kind: "made", parent: top.session });
		await page.chat(from === "Top" ? top : one);
		await page.asksToArchive(top);
		await page.item("archive-yes");
		const red = `document.querySelector("[data-rbf-chats] [role=alert]")?.textContent === "Couldn't archive Refuses ${engine}."`;
		await page.wait(red, "which one");
		await pause(1500);
		assert.ok(await page.ev(red), "the red line stays");
		const at = (await page.shown()).rows.find(({ open }) => open)?.name;
		if (from === "Top") assert.equal(at, top.name, "he's back in his chat, which didn't go");
		else assert.ok(at !== undefined && at !== one.name, `he isn't in the thread that went, but in ${at}`);
		await page.wait(`document.querySelector("[data-composer-field]")`, "a chat he can write in");
	}, async () => startWorld({ plugin: await copyPlugin(refuses) }));
}

alone("13 archive: ⌘Z doesn't pin a chat that's in the archive", async (page) => {
	const { world } = page;
	const [a, b, c, open] = [await world.chat("A"), await world.chat("B"), await world.chat("C"), await world.chat("Open")];
	for (const chat of [a, b, c]) await world.change(chat, { kind: "pin", before: "" });
	await page.chat(open);
	const pinned = (shown: Shown) => inGroup(shown, "pinned").join("");
	await page.ev(`document.querySelector('${page.row(c)} a').focus()`);
	await page.key("ArrowUp", { option: true });
	await page.shows("C above B", (shown) => pinned(shown) === "ACB");
	await page.asksToArchive(b);
	await page.item("archive-yes");
	await page.shows("B away", (shown) => pinned(shown) === "AC");
	await pause(300);
	await page.ev(`document.querySelector('${page.row(c)} a').focus()`);
	await page.key("z", { command: true });
	await eventually("C's old number", async () => (await world.factOf(c))?.pin === 3);
	assert.equal((await world.factOf(b))?.pin, 0);
});

scenario("13 archive: the program in its terminal goes on until he says yes", async (page, engine) => {
	const { world } = page;
	const chat = await world.chat(`Runs ${engine}`);
	await page.chat(chat);
	await page.ev(`document.activeElement?.blur()`);
	await page.key("t", { command: true, shift: true });
	await page.wait(`document.querySelectorAll("[data-terminals-list] [role='treeitem']").length === 1`, "its terminal");
	await pause(1500);
	await page.ev(`(document.querySelector("[data-terminal] textarea") ?? document.activeElement)?.focus()`);
	const file = join(world.folder, `beat-${engine}.txt`);
	for (const letter of `while true; do echo x >> ${file}; sleep 0.2; done`) await page.letter(letter);
	await page.key("Enter");
	const lines = async () => (await readFile(file, "utf8").catch(() => "")).length;
	const runs = async () => {
		const before = await lines();
		await pause(1000);
		return (await lines()) > before;
	};
	await eventually("the program to run", async () => (await lines()) > 5);
	await page.asksToArchive(chat);
	await page.item("cancel");
	await page.noMenu();
	assert.ok(await runs(), "it goes on after Cancel");
	await page.asksToArchive(chat);
	await page.item("archive-yes");
	await page.shows("it's away", (shown) => find(shown, chat) === undefined || find(shown, chat)!.group === "archived");
	await pause(1500);
	assert.ok(!(await runs()), "it has stopped");
});

alone("13 archive: a quiet new chat stays open when he brings it back", async (page) => {
	const { world } = page;
	const [other, quiet] = [await world.chat("Other"), await world.chat("Quiet")];
	await world.change(other, { kind: "status", status: "doing" });
	await world.archive(quiet, true);
	await world.says(quiet, { touchedAt: Date.now() - 9 * 24 * 60 * MINUTE });
	await page.chat(other);
	await page.press('[data-rbf-heading="archived"]');
	await page.shows("it in Archived", (shown) => find(shown, quiet)?.group === "archived");
	await page.press(`${page.row(quiet)} a`);
	await page.shows("it back, without a status", (shown) => find(shown, quiet)?.group === "new");
	await pause(2000);
	assert.equal((await world.factOf(quiet))?.status, "new", "the server didn't close it");
}, async () => startWorld({ plugin: await copyPlugin((file, text) => (file === "rules.ts" ? swap(text, "return Number.isFinite(ms) ? ms : 0;", "return ms * 0;") : text)) }));

scenario("14 busy: archiving a chat whose agent works", async (page, engine) => {
	const { world } = page;
	const [open, busy] = [await world.chat(`Open ${engine}`), await world.chat(`Busy ${engine}`)];
	await page.chat(open);
	await world.send(busy, "TALK6");
	await page.shows("it works", (shown) => find(shown, busy)?.sign === "works");
	await page.asksToArchive(busy);
	await page.item("archive-yes");
	await page.shows("it's away", (shown) => find(shown, busy) === undefined || find(shown, busy)!.group === "archived");
	// Longer than its run would have taken.
	await pause(9000);
	if (!(await page.shown()).rows.some(({ group }) => group === "archived")) await page.press('[data-rbf-heading="archived"]');
	await page.shows("it in Archived", (shown) => find(shown, busy)?.group === "archived");
	const before = Date.now();
	await page.press(`${page.row(busy)} a`);
	const back = find(await page.shows("it's back", (shown) => find(shown, busy)?.group === "new" && find(shown, busy)!.open), busy)!;
	await page.shows("its agent done", (shown) => find(shown, busy)?.sign !== "works", 20_000);
	console.log(`14 busy, ${engine}: back after 9 s it shows "${back.sign}", and is done ${Math.round((Date.now() - before) / 1000)} s after that`);
});

scenario("15 under: the pencil on a chat", async (page, engine) => {
	const { world } = page;
	const chat = await world.chat(`Chat ${engine}`);
	await page.chat(chat);
	const id = await page.pressNew(`${page.row(chat)} [data-rbf-do="new"]`);
	const made = (await world.facts()).get(id)!;
	assert.deepEqual([made.parent, made.madeEmpty], [chat.session, true]);
	await pause(500);
	assert.equal(await page.ev(`document.querySelector('[data-rbf-chat="${id}"]')?.dataset.group`), "draft", "on top while it's empty, not under it yet");
	await page.write();
	for (const letter of "hello") await page.letter(letter);
	await page.key("Enter");
	await page.shows("the new chat under it, open", ({ rows }) => rows.some(({ depth, open }) => depth === 1 && open));
	await page.wait(`location.pathname.includes(${JSON.stringify(chat.parent)})`, "the same project");
});

const BOX_AT = "[data-composer-field] [data-message]";
const BOX = `document.querySelector("[data-composer-field] [data-message]")`;

alone("16 draft: a new chat is a draft until its first message, one left empty goes, and none is deleted", async (page, engine) => {
	const { world } = page;
	const other = await world.chat(`Other ${engine}`);
	await world.change(other, { kind: "pin", before: "" });
	const elsewhere = await world.chat("New chat");
	await page.chat(other);
	const drafts = (shown: Shown) => inGroup(shown, "draft");
	const now = async () => drafts(await page.shown());
	const is = (what: string, want: readonly string[]) => page.shows(what, (shown) => JSON.stringify(drafts(shown)) === JSON.stringify(want));
	const type = async (words: string) => {
		await page.write();
		for (const letter of words) await page.letter(letter);
		// WebKit takes keys a moment later than they're sent, and Enter or a click would overtake them.
		await page.wait(`${BOX}?.textContent.endsWith(${JSON.stringify(words)})`, `"${words}" in the text box`);
	};
	const leave = async () => {
		await page.press(`${page.row(other)} a`);
		await page.shows("the other one open", (shown) => find(shown, other)?.open === true);
	};
	const made: string[] = [];
	const press = async () => {
		const id = await page.pressNew();
		made.push(id);
		return id;
	};
	assert.ok(!(await page.shown()).rows.some(({ name }) => name === "New chat"), "one Roam made without us, and with no message, isn't there");

	const empty = await press();
	const shown = await page.shows("the draft", (shown) => drafts(shown).length === 1);
	assert.deepEqual([shown.rows[0]!.group, shown.rows[0]!.name, shown.rows[0]!.open], ["draft", "Draft", true], "on top, above Pinned");
	assert.deepEqual(await page.ev(`(() => { const row = document.querySelector('[data-group="draft"]'), high = (e) => e.getBoundingClientRect(); return [row.querySelectorAll("[data-rbf-do]").length, row.querySelectorAll("[data-rbf-draft] svg").length, Math.round(high(document.querySelector('[data-rbf-heading="pinned"]')).top - high(row).bottom)]; })()`), [0, 1, 14], "a pencil and nothing to press, and 14 px under it");
	const top = () => page.ev<number>(`document.querySelector('${page.row(other)}').getBoundingClientRect().top`);
	const before = await top();
	await leave();
	await is("an empty one gone", []);
	assert.equal(await top(), before, "no row moves under his pointer");
	await page.wait(BOX, "the text box");
	await page.press(BOX_AT);
	await page.wait(`!document.querySelector("[data-rbf-room]")`, "its room to close");
	assert.equal(Math.round(before - (await top())), 47, "the draft stood where Pinned stands now");

	assert.equal(await press(), empty, "New opens the same one again");
	await type("Can the shop");
	await pause(300);
	assert.deepEqual(await now(), ["Draft"], "its name doesn't change while he writes");
	await leave();
	await is("its first words", ["Can the shop"]);
	await page.press(`[data-rbf-chat="${empty}"] a`);
	await page.shows("it open again", ({ rows }) => rows.some(({ open, name }) => open && name === "Can the shop"));
	await pause(1800);
	assert.deepEqual(await now(), ["Can the shop"]);

	const second = await press();
	assert.notEqual(second, empty, "New makes another one");
	await is("two drafts, the newer on top", ["Draft", "Can the shop"]);
	await type("x");
	await page.key("Backspace");
	await pause(300);
	await leave();
	await is("the one he emptied gone", ["Can the shop"]);

	await page.chat(other);
	await is("the draft after a load", ["Can the shop"]);
	const browser = await openPage(engine, world);
	try {
		await browser.chat(other);
		assert.deepEqual(drafts(await browser.shown()), [], "none of it on another device");
		assert.ok(!made.includes(await browser.pressNew()), "and New there doesn't open one that may have words here");
	} finally {
		await browser.close();
	}

	await page.rightClick({ session: empty } as unknown as TestChat);
	await page.menu("chat");
	assert.deepEqual(await page.items(), ["delete"]);
	await page.key("Escape");
	await page.noMenu();
	await page.press(`[data-rbf-chat="${empty}"] a`);
	await page.shows("it open again", ({ rows }) => rows.some(({ open, name }) => open && name === "Can the shop"));
	await page.wait(`${BOX}?.textContent === "Can the shop"`, "his words in the text box");
	await page.write();
	await page.key("Enter");
	await page.shows("a chat like any other, with a circle, and no draft", (shown) => drafts(shown).length === 0 && inGroup(shown, "new").length === 1 && shown.rows.some(({ open, group }) => open && group === "new"));

	const terminal = await press();
	await page.ev(`document.activeElement?.blur()`);
	await page.key("t", { command: true, shift: true });
	await eventually("the terminal to count", async () => (await world.facts()).get(terminal)?.madeEmpty === false);
	await leave();
	await is("the one with a terminal", ["Draft"]);

	await press();
	await page.ev(`(() => { const to = document.querySelector("[data-attach-drop]"), data = new DataTransfer(); data.items.add(new File(["flour"], "list.txt", { type: "text/plain" })); for (const type of ["dragenter", "dragover", "drop"]) to.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: data })); })()`);
	await page.wait(`${BOX}?.textContent.includes("list")`, "the file in the text box");
	await leave();
	await page.shows("the one with a file dropped in it", (shown) => drafts(shown)[0]?.includes("list") === true);

	// From Enter on it's in the list at every moment, though Roam says only later that its agent runs.
	const sends = async (words: string) => {
		const id = await press();
		await type(words);
		await page.ev(`(() => { window.missed = 0; const look = () => { if (${BOX}?.textContent === "" || window.left) { window.left = true; if (!document.querySelector('[data-rbf-chat="${id}"]')) window.missed++; } window.looks = requestAnimationFrame(look); }; window.left = false; look(); })()`);
		await page.key("Enter");
		await page.wait(`${BOX}?.textContent === ""`, "the message to go");
		return id;
	};
	const sent = await sends("hello");
	await leave();
	await page.wait(`document.querySelector('[data-rbf-chat="${sent}"]:not([data-group="draft"])')`, "the one left right after Enter as a chat");
	assert.ok((await page.ev<number>("cancelAnimationFrame(window.looks), window.missed")) <= 15, "out of the list for 0.25 s at most, until the page sees that the box is empty");
	const again = await sends("and this");
	await pause(250);
	assert.notEqual(await press(), again, "New right after a message makes another one");
	await leave();

	// Roam puts a message back that it couldn't send, after he left. The browser tells only other windows.
	const refused = await press();
	await type("m");
	await leave();
	await page.shows("it, named by its letter", (shown) => drafts(shown).includes("m"));
	await page.ev(`(() => { const name = Object.keys(localStorage).find((name) => name.includes("${refused}/")); localStorage.setItem(name, localStorage.getItem(name).replace('"m"', '"my words"')); })()`);
	await page.shows("the words Roam put back", (shown) => drafts(shown).includes("my words"), 4000);

	for (const id of [...made, elsewhere.session]) assert.notEqual(await world.nameOf({ workspace: id as WorkspaceId } as TestChat), "", "Roam still has every one of them");

	await page.rightClick({ session: terminal } as unknown as TestChat);
	await page.menu("chat");
	await page.item("delete");
	await page.wait(`document.querySelector("[role=alertdialog], [role=dialog]")?.textContent.includes("Delete this draft?")`, "the question");
	await page.ev(`[...document.querySelectorAll("[data-rbf-delete] button, [role=dialog] button, [role=alertdialog] button")].find((e) => e.textContent.trim() === "Delete").setAttribute("data-test-delete", "")`);
	await page.press("[data-test-delete]");
	await page.wait(`!document.querySelector('[data-rbf-chat="${terminal}"]')`, "the draft to go");
	await page.wait(BOX, "the text box");
	await page.press(BOX_AT);
	await pause(300);
	assert.equal(await page.ev(`document.querySelector("[data-rbf-room]") === null`), true, "and no room stays behind");
});

alone("16 draft: an old empty chat isn't opened again", async (page) => {
	const other = await page.world.chat("Other");
	await page.chat(other);
	const press = async () => {
		const id = await page.pressNew();
		await page.press(`${page.row(other)} a`);
		await page.shows("the other one open", (shown) => find(shown, other)?.open === true);
		return id;
	};
	assert.notEqual(await press(), await press());
}, async () => startWorld({ plugin: await copyPlugin((file, text) => (file === "rules.ts" ? swap(text, "EMPTY_REUSE_MS = DAY / 2", "EMPTY_REUSE_MS = 1") : text)) }));

scenario("17 two: two windows", async (page, engine) => {
	const { world } = page;
	// The server has a change in 3 ms, and the other window shows it in 50. But WebKit stops the timers of a window that isn't on the screen for a second now and then.
	const soon = engine === "webkit" ? 2500 : 1000;
	const chat = await world.chat(`Chat ${engine}`);
	await page.chat(chat);
	const second = await openPage(engine, world);
	try {
		await second.chat(chat);
		await page.circle(chat);
		await page.item("doing");
		await second.shows("it in Doing in the other window", (shown) => find(shown, chat)?.group === "doing", soon);
		await world.change(chat, { kind: "status", status: "next" });
		// Open in both, or the menu goes with its row when the other window's pick moves it to a folded group.
		for (const window of [page, second]) {
			await window.shows("Next", ({ headings }) => headings.some(({ id }) => id === "next"));
			if (!(await window.shown()).rows.some(({ group }) => group === "next")) await window.press('[data-rbf-heading="next"]');
			await window.shows("it in Next", (shown) => find(shown, chat)?.group === "next");
		}
		await Promise.all([page.circle(chat), second.circle(chat)]);
		await Promise.all([page.item("future"), second.item("upcoming")]);
		const has = async () => (await world.factOf(chat))?.status ?? "";
		await eventually("one of the two to win", async () => ["future", "upcoming"].includes(await has()));
		await pause(500);
		const won = await has();
		for (const window of [page, second]) await window.shows(`${won} in both`, (shown) => find(shown, chat)?.status === won, soon);
	} finally {
		await second.close();
	}
});

scenario("23 settings: ⌘, opens and closes global settings, as the gear does", async (page) => {
	const chat = await page.world.chat("Prices");
	await page.chat(chat);
	const path = () => page.ev<string>("location.pathname");
	const at = await path();
	const goes = (to: string, what: string) => page.wait(`location.pathname === ${JSON.stringify(to)}`, what);
	await page.press("[data-rbf-settings]");
	await page.wait(`document.querySelector("[data-rbf-settings]")?.getAttribute("aria-pressed") === "true"`, "global settings");
	const gear = await path();
	await page.press("[data-rbf-settings]");
	await goes(at, "the chat again");
	const opensAndCloses = async (where: string) => {
		await page.key(",", { command: true });
		await goes(gear, `global settings, ${where}`);
		await page.key(",", { command: true });
		await goes(at, `the chat again, ${where}`);
	};
	await page.press(`${page.row(chat)} a`);
	// WebKit takes a click a moment later, and it would bring the chat back over the settings.
	await pause(500);
	await opensAndCloses("in the list");
	await page.write();
	await opensAndCloses("in the text box");

	// An open menu or window keeps the key, or what he does there would be gone.
	await page.rightClick(chat);
	await page.key(",", { command: true });
	await pause(700);
	assert.equal(await path(), at, "a menu is open");
	await page.item("delete");
	await page.wait(`document.querySelector("[data-rbf-delete]")`, "the question before deleting");
	await page.key(",", { command: true });
	await pause(700);
	assert.equal(await path(), at, "a window is open");
	await page.key("Escape");
	await page.wait(`!document.querySelector("[data-rbf-delete]")`, "the question to go");

	await page.press("[data-rbf-search] button");
	await page.wait(`document.activeElement?.closest("[data-command-menu]")`, "Search");
	for (const letter of "Hide sidebar") await page.letter(letter);
	await page.wait(`/hide/i.test(document.querySelector("[data-command-menu] [data-highlighted]")?.textContent ?? "")`, "the command that hides the list");
	await page.key("Enter");
	await page.wait(`document.querySelector("[data-rbf-strip]")`, "the list hidden");
	await page.write();
	await opensAndCloses("with the list hidden");
});

scenario("24 guest: someone he invited has Roam's own list, and nothing of his", async (page, engine) => {
	const { world } = page;
	const chat = await world.chat(`Prices ${engine}`);
	await world.change(chat, { kind: "status", status: "doing" });
	await page.chat(chat);
	const guest = await person(world.server, { name: "Guest", in: [chat.parent] }, context);
	const theirs = await openPage(engine, world, guest);
	try {
		await theirs.open(`${world.origin}${chat.path}?app=pi.coding.app`);
		await theirs.wait(`document.querySelector("[data-coding-sidebar]")?.textContent.includes(${JSON.stringify(chat.name)})`, "Roam's own list with the chat they may see");
		await theirs.wait(`!document.querySelector("[data-rbf-chats]")`, "no list of ours");
		assert.equal(await theirs.ev(`document.querySelector("[data-rbf-bottom]") === null`), true);
		// Ours also steps aside by an error, once it's been refused for 4 s. That isn't what's meant here.
		await pause(5000);
		assert.deepEqual(await theirs.errors(), [], "it stepped aside because of who they are");
	} finally {
		await theirs.close();
	}
	assert.equal(await page.ev(`document.querySelector("[data-rbf-chats]") !== null`), true, "he still has his");
});

scenario("18 look: the places, sizes and colors of Compact in Figma", async (page) => {
	const { world } = page;
	const chats = Object.fromEntries([...(await world.facts()).values()].map((fact) => [fact.session, fact]));
	assert.ok(Object.keys(chats).length > 0);
	const price = world.drawn!["New price page"]!;
	await page.chat(price);
	const row = (name: string) => page.row(world.drawn![name]!);
	const near = (got: number, want: number, what: string, by = 0.75) => assert.ok(Math.abs(got - want) <= by, `${what}: ${got}, not ${want}`);
	const list = await page.rect("[data-rbf-chats]");
	// Figma's list is 290 wide. Roam's own width is his to drag.
	const rightOf = (x: number) => list.width - 290 + x;
	const place = async (selector: string) => {
		const { x, y, width, height } = await page.rect(selector);
		return { x: x - list.x, y: y - list.y, width, height };
	};
	const top = await place(row("New price page"));
	near(top.x, 9, "a row's start");
	near(top.width, rightOf(272), "a row's width");
	near(top.height, 33, "a row's height");
	near((await place(row("Photo sizes"))).y - (await place(row("Bigger buttons"))).y, 36, "from row to row");
	for (const [name, x] of [["New price page", 20.5], ["Try a darker blue", 40.5], ["Check it in light", 60.5]] as const) {
		const circle = await place(`${row(name)} [data-rbf-circle]`);
		near(circle.x, x, `the circle of ${name}`);
		near(circle.y - (await place(row(name))).y, 8.5, `the circle of ${name}, down`);
		near((await place(`${row(name)} a`)).x, x + 23.5, `the name ${name}`);
	}
	const number = await place(`${row("Swap the photos")} [data-rbf-place]`);
	near(number.x, rightOf(252), "a number");
	near(number.width, 18, "a number's width");
	near(number.height, 16, "a number's height");
	near((await place(`${row("Old logo")} [data-rbf-sign]`)).x, rightOf(230), "the hand beside a number");
	near((await place(`${row("Check the merge")} [data-rbf-sign]`)).x + (await place(`${row("Check the merge")} [data-rbf-sign]`)).width / 2, rightOf(261), "the middle of the working dots");
	const heading = await place('[data-rbf-heading="doing"]');
	near(heading.height, 24, "a heading's height");
	near(top.y - heading.y, 28, "from a heading to its first chat");
	near((await place('[data-rbf-heading="next"]')).y - (await place('[data-rbf-heading="snoozed"]')).y, 29, "from a folded heading to the next");
	near((await place('[data-rbf-heading="closed"]')).y - (await place('[data-rbf-heading="next"]')).y, 52, "the space above Recently Closed");

	for (const dark of [false, true]) {
		await page.dark(dark);
		await pause(400);
		await page.snap(`look-${dark ? "dark" : "light"}`);
		const pick = (light: string, other: string) => (dark ? other : light);
		const color = async (selector: string, name: "color" | "background-color" = "color") => (await page.css(selector, [name]))[name];
		const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
		assert.equal(await color("[data-rbf-chats]", "background-color"), rgb(pick("#f5f5f3", "#161616")), "the page");
		assert.equal(await color('[data-rbf-heading="doing"]'), rgb(pick("#34762d", "#6fb867")), "Doing");
		assert.equal(await color('[data-rbf-heading="snoozed"]'), rgb(pick("#7d6609", "#a79758")), "Snoozed");
		assert.equal(await color('[data-rbf-heading="next"]'), rgb(pick("#0e6b8c", "#609db3")), "Next");
		assert.equal(await color('[data-rbf-heading="closed"]'), rgb(pick("#707070", "#959595")), "Recently Closed");
		assert.equal(await color(`${row("Swap the photos")} a`), rgb(pick("#111111", "#f6f6f6")), "a name with something new");
		assert.equal(await color(`${row("Bigger buttons")} a`), rgb(pick("#5c5c5c", "#b0b0b0")), "a name with nothing new");
		assert.equal(await color(`${row("Swap the photos")} [data-rbf-place]`, "background-color"), rgb(pick("#d5e4ea", "#24393f")), "a number's bar");
		assert.equal(await color(`${row("Swap the photos")} [data-rbf-place]`), rgb(pick("#1f6582", "#8fcbe6")), "a number");
		const poor = await page.ev<string[]>(`(() => {
			const parse = (c) => { const srgb = /^color\\(srgb/.test(c); const n = c.match(/[\\d.]+/g).map(Number); const [r, g, b] = srgb ? n.slice(-4).length === 4 && n.length === 4 ? n.slice(0, 3).map((v) => v * 255) : n.slice(0, 3).map((v) => v * 255) : n; return { r, g, b, a: n.length > 3 ? n[3] : 1 }; };
			const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
			const light = ({ r, g, b }) => { const [x, y, z] = [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * x + 0.7152 * y + 0.0722 * z; };
			const behind = (e) => { const chain = []; for (let at = e; at; at = at.parentElement) { const c = parse(getComputedStyle(at).backgroundColor); if (c.a > 0) chain.push(c); if (c.a === 1) break; } return chain.reverse().reduce((under, top) => over(top, under)); };
			const poor = [];
			for (const e of document.querySelectorAll("[data-rbf-chats] *")) {
				if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
				const under = behind(e), a = light(over(parse(getComputedStyle(e).color), under)), b = light(under);
				const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
				if (ratio < 4.5) poor.push(e.textContent + " " + ratio.toFixed(2));
			}
			return poor;
		})()`);
		assert.deepEqual(poor, [], "words have at least 4.5 to 1");
	}
}, async () => {
	const world = await startWorld();
	return Object.assign(world, { drawn: await drawnChats(world) });
});

scenario("19 fast: 130 chats", async (page, engine) => {
	const { world } = page;
	const facts = [...(await world.facts()).values()];
	const open = facts.find(({ status }) => status === "doing")!;
	const path = `${world.origin}/at/w/${open.session}?app=pi.coding.app`;
	// Clocked in the page, from when the page itself is there. About 1 in 20 loads waits a second before any code runs, with Roam's own list just as often.
	const opens: { readonly all: number; readonly list: number }[] = [];
	for (let i = 0; i < 10; i++) {
		await page.open(path);
		opens.push(
			await page.ev(`(async () => {
				while (document.querySelectorAll("[data-rbf-chat]").length <= 20 && performance.now() < 20000) await new Promise((next) => setTimeout(next, 5));
				if (document.querySelectorAll("[data-rbf-chat]").length <= 20) throw new Error("no list after 20 s");
				const now = performance.now();
				return { all: Math.round(now), list: Math.round(now - performance.getEntriesByType("navigation")[0].domInteractive) };
			})()`),
		);
	}
	await page.whole();
	// Roam builds its page for the first one to ask after a start.
	const [first, ...rest] = opens;
	const lists = rest.map(({ list }) => list).sort((a, b) => a - b);
	const whole = rest.map(({ all }) => all).sort((a, b) => a - b);
	const menus: number[] = [];
	for (let i = 0; i < 5; i++) {
		menus.push(
			await page.ev<number>(`new Promise((done) => {
				const from = performance.now();
				const see = new MutationObserver(() => {
					if (!document.querySelector("[data-rbf-menu]")) return;
					see.disconnect();
					done(Math.round(performance.now() - from));
				});
				see.observe(document, { childList: true, subtree: true });
				document.querySelectorAll('[data-rbf-do="circle"]')[${i}].click();
			})`),
		);
		await page.key("Escape");
		await page.noMenu();
	}
	const talks = world.talks!;
	await page.ev("(window.testDraws = {}) && true");
	await world.send(talks, "TALK3");
	await page.shows("it works", (shown) => find(shown, talks)?.sign === "works");
	await page.shows("it answered", (shown) => find(shown, talks)?.sign === "");
	const draws = await page.ev<Record<string, number>>("window.testDraws");
	console.log(`19 fast, ${engine}: the list ${first!.list} ms after the page the first time, then ${lists.join(", ")} ms (with the page: ${rest.map(({ all }) => all).join(", ")}), a menu after ${menus.join(", ")} ms, rows drawn while one agent wrote: ${JSON.stringify(Object.values(draws))}`);
	assert.deepEqual(Object.keys(draws).filter((id) => id !== talks.session), [], "no other row draws again");
	// Roam's Mac app is WebKit: that's where he waits.
	if (engine === "webkit") {
		assert.ok(Math.max(...menus) <= 100, `a menu opens within 100 ms: ${menus}`);
		assert.ok(lists.at(-1)! <= 600, `the list is there within 600 ms of the page: ${lists}`);
		assert.ok(lists[4]! <= 400, `half within 400 ms: ${lists}`);
		assert.ok(whole[4]! <= 600, `half within 600 ms with the page: ${whole}`);
	}
}, async () => {
	const world = await startWorld({ plugin: await copyPlugin((file, text) => (file === "list.tsx" ? swap(text, "	const { id, depth, threads, folded, sign, place } = item;\n", "	const { id, depth, threads, folded, sign, place } = item;\n	const draws = (globalThis as { testDraws?: Record<string, number> }).testDraws;\n	if (draws !== undefined) draws[id] = (draws[id] ?? 0) + 1;\n") : text)) });
	const chats: TestChat[] = [];
	for (let i = 0; i < 130; i++) chats.push(await world.chat(`Chat ${i}`));
	await world.change(chats.slice(0, 100), { kind: "status", status: "doing" });
	return Object.assign(world, { talks: chats[120]! });
});

/** No limit: written down, to see how it grows. */
scenario("19 fast: 300 chats", async (page, engine) => {
	const { world } = page;
	const [open] = (await world.facts()).keys();
	for (const time of ["first", "second"]) {
		await page.open(`${world.origin}/at/w/${open}?app=pi.coding.app`);
		await page.wait(`document.querySelectorAll("[data-rbf-chat]").length > 20`, "the list");
		const there = Math.round(await page.ev<number>("performance.now()"));
		await page.whole();
		console.log(`19 fast, ${engine}, 300 chats, ${time} time: the list after ${there} ms, whole after ${Math.round(await page.ev<number>("performance.now()"))} ms`);
	}
}, async () => {
	const world = await startWorld();
	const chats: TestChat[] = [];
	for (let i = 0; i < 300; i++) chats.push(await world.chat(`Chat ${i}`));
	await world.change(chats.slice(0, 100), { kind: "status", status: "doing" });
	return world;
});

/** Which group chat n of "1 list" stands in. */
const GROUP_OF: readonly string[] = ["new", "doing", "snoozed", "next", "next", "closed"];
