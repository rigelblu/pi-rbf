// Where a chat works, on its card beside the list and over the text box, in Chrome's engine and in Apple's.
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { person } from "@earendil-works/pi-roam/v1/testing";
import { openPage, type Page } from "./page.ts";
import { alone, scenario } from "./scenario.ts";
import { git, type Shop, shopIn } from "./repos.ts";
import { context, copyPlugin, eventually, HERE, pause, startWorld, swap, type TestChat, type World } from "./roam.ts";
import { MOVE_CHAT } from "../worker.ts";

const CARD = "[data-rbf-card-shown]";
const OVER = "[data-rbf-where-card]";
const MENU = "[data-rbf-choices]";

/** One shop for both engines. */
const shops = new WeakMap<World, Promise<Shop>>();
const shopOf = (world: World) => shops.get(world) ?? shops.set(world, shopIn(dirname(world.folder))).get(world)!;

/** What a card says, line by line. */
const linesIn = (page: Page, card: string) => page.ev<readonly string[]>(`[...document.querySelectorAll('${card} [data-rbf-line]')].map((e) => e.dataset.rbfLine + ": " + e.querySelector("[data-rbf-value]").textContent + (e.querySelector("[data-rbf-arrow]") ? " ⌄" : ""))`);
const says = async (page: Page, card: string, lines: readonly string[]) => {
	const end = Date.now() + 15_000;
	for (;;) {
		const shown = await linesIn(page, card);
		if (JSON.stringify(shown) === JSON.stringify(lines)) return;
		if (Date.now() > end) assert.deepEqual(shown, lines);
		await pause(50);
	}
};
/** Rests on a chat's name until its card is there. */
const rest = async (page: Page, chat: TestChat) => {
	for (let tries = 0; ; tries++) {
		await page.rest(`${page.row(chat)} a`);
		// A row that moves while the mouse gets there is missed, as his own hand would.
		const there = page.wait(`document.querySelector('${CARD}')?.dataset.rbfCardShown === ${JSON.stringify(chat.session)}`, `the card of ${chat.name}`, 2500);
		if (tries === 4) return there;
		if (await there.then(() => true, () => false)) return;
		await page.leaves(CARD);
	}
};
/** Opens the card over the text box with ⌘I. */
const opens = async (page: Page) => {
	await page.write();
	await page.key("i", { command: true });
	await page.wait(`document.activeElement?.closest('${OVER}')`, "the card over the text box");
};

/** A chat of this engine's that works in `folder`. */
const chatIn = async (page: Page, name: string, folder: string | null) => {
	const chat = await page.world.chat(`${name} ${page.name}`);
	await page.world.works(chat, folder);
	return chat;
};
const lines = (folder: string, more: readonly string[] = []) => ["model: Neon", ...more, `folder: ${folder}`, "machine: This Mac", "where: Here (Pi Roam)"];
const PRICES = lines("euro-prices ⌄", ["repo: store", "worktree: euro-prices ⌄", "branch: euro-prices_1"]);
const words = (page: Page) => page.ev<string>(`document.querySelector("[data-test-where]")?.textContent ?? "none"`);
const buttonSays = (page: Page, text: string) => page.wait(`document.querySelector("[data-test-where]")?.textContent === ${JSON.stringify(text)}`, `the button to say "${text}"`);
const menuOf = async (page: Page, letter: "w" | "f") => {
	await page.key(letter);
	await page.wait(`document.querySelector('${MENU}[data-rbf-choices="${letter === "w" ? "worktree" : "folder"}"]')?.contains(document.activeElement)`, "the menu, with the keys");
};
const choices = (page: Page) => page.ev<readonly string[]>(`[...document.querySelectorAll('${MENU} [data-rbf-choice]')].map((e) => e.dataset.rbfChoice + (e.ariaSelected === "true" ? " ✓" : ""))`);
const pick = (page: Page, name: string) => page.ev(`document.querySelector('${MENU} [data-rbf-choice="${name}"]').click()`);
const stays = (page: Page) => page.ev<string>(`document.querySelector('${MENU} [data-rbf-stays]')?.textContent ?? ""`);
const staysSays = (page: Page, text: string) => page.wait(`document.querySelector('${MENU} [data-rbf-stays]')?.textContent === ${JSON.stringify(text)}`, `"${text}" under the menu`);

/** A plugin whose git waits: `ms` before each answer. */
const slowGit = async (ms: number) => {
	const program = join(await mkdtemp(join(tmpdir(), "git-")), "git");
	await writeFile(program, `#!/bin/sh\nsleep ${ms / 1000}\nexec git "$@"\n`);
	await chmod(program, 0o755);
	return copyPlugin((file, text) => (file === "place.ts" ? swap(text, '["git", ...GUARDS', `[${JSON.stringify(program)}, ...GUARDS`) : text));
};

scenario("25 lines: what a card says about each kind of place", async (page, engine) => {
	const { world } = page;
	const at = await shopOf(world);
	const open = await chatIn(page, "Prices in euros", at.prices);
	await page.chat(open);
	await rest(page, open);
	await says(page, CARD, PRICES);
	await page.snap("25-card");
	await opens(page);
	await says(page, OVER, PRICES);
	await page.snap("25-over");
	assert.deepEqual(
		await page.ev(`[...document.querySelectorAll('${OVER} [data-rbf-line]')].map((e) => e.ariaLabel)`),
		["Model, Neon", `Repo, ${at.shop}`, "Worktree, euro-prices", "Branch, euro-prices_1", `Folder, ${at.prices}`, "Machine, This Mac", "Where, Here (Pi Roam)"],
		"what a screen reader says",
	);
	await page.key("Escape");

	const agy = (await agys.get(world)) ?? (await agys.set(world, world.agy()).get(world)!);
	const kinds: readonly (readonly [name: string, folder: string | null, says: readonly string[], more?: object])[] = [
		["In the main copy", at.shop, lines("store ⌄", ["repo: store", "worktree: main ⌄", "branch: main"])],
		["No branch of its own", at.cards, lines("gift-cards ⌄", ["repo: store", "worktree: gift-cards ⌄", "branch: on top of main"])],
		["Inside a worktree", at.web, lines("web ⌄", ["repo: store", "worktree: euro-prices ⌄", "branch: euro-prices_1"])],
		["Only jj knows it", at.onlyJj, lines("new-logo ⌄", ["repo: store", "worktree: new-logo ⌄"])],
		["Outside a repo", at.notes, lines("notes ⌄")],
		["With no folder", null, ["model: Neon", "folder: No folder ⌄", "where: Here (Pi Roam)"]],
	];
	for (const [name, folder, want] of kinds) {
		const chat = await chatIn(page, name, folder);
		await page.shows(name, ({ rows }) => rows.some((row) => row.name === chat.name));
		await rest(page, chat);
		await says(page, CARD, want);
	}
	// An AGY chat stays where it started, so nothing of it can be changed.
	const model = { provider: agy, model: "neon", thinking: "off" };
	const his = await world.chat(`An AGY chat ${engine}`, undefined, { model, location: { kind: "folder", location: { machine: world.machine, folder: at.prices } } });
	await page.shows("the AGY chat", ({ rows }) => rows.some((row) => row.name === his.name));
	await rest(page, his);
	await says(page, CARD, PRICES.map((line) => line.replace(" ⌄", "")));
	// A worktree that was removed while a chat worked in it.
	const old = join(at.home, "trees", "store", `old ${engine}`);
	git(at.shop, "worktree", "add", "--quiet", "--detach", old);
	const left = await chatIn(page, "Its worktree is gone", old);
	git(at.shop, "worktree", "remove", "--force", old);
	await page.shows("that chat", ({ rows }) => rows.some((row) => row.name === left.name));
	await rest(page, left);
	await says(page, CARD, lines(`old ${engine}, not there ⌄`));
}, () => startWorld({ others: [join(HERE, "agy")] }));
const agys = new WeakMap<World, Promise<string>>();

scenario("25 lines: how full the chat is, by its own ring", async (page) => {
	const at = await shopOf(page.world);
	const [open, other] = [await chatIn(page, "Open", at.prices), await chatIn(page, "Another", at.cards)];
	await page.chat(open);
	await page.wait(`document.querySelector("[data-test-ring]")`, "the line under the text box");
	const ring = (percent: string) => page.ev(`document.querySelector("[data-test-ring]").setAttribute("data-rbf-percent", "${percent}")`);
	await ring("34");
	await rest(page, open);
	await says(page, CARD, [PRICES[0]!, "context: 34% used", ...PRICES.slice(1)]);
	await opens(page);
	await says(page, OVER, [PRICES[0]!, "context: 34% used", ...PRICES.slice(1)]);
	await ring("35");
	await says(page, OVER, [PRICES[0]!, "context: 35% used", ...PRICES.slice(1)]);
	await page.key("Escape");
	await rest(page, other);
	await says(page, CARD, lines("gift-cards ⌄", ["repo: store", "worktree: gift-cards ⌄", "branch: on top of main"]));
	// A helper's page beside it has a ring of its own.
	await page.world.runs(open, ['js:return await tools.pi__subagents__tools__spawn({ name: "price-helper", task: "Say hello." });']);
	const helper = await eventually("a helper", () => page.world.helperOf(open));
	await page.open(`${page.world.origin}${open.path}/-/~side/pi.subagents.pane/${helper}`);
	await page.wait(`document.querySelectorAll("[data-test-ring]").length === 2`, "both text boxes");
	await page.ev(`document.querySelectorAll("[data-test-ring]").forEach((ring) => ring.setAttribute("data-rbf-percent", ring.closest("[data-subagents-pane]") ? "7" : "34"))`);
	await page.whole();
	await rest(page, open);
	await says(page, CARD, [PRICES[0]!, "context: 34% used", ...PRICES.slice(1)]);
});

alone("25 lines: its machine is off, and two repos with one name", async (page) => {
	const at = await shopOf(page.world);
	const [off, twin] = [await chatIn(page, "Far away", at.notes), join(at.home, "other", "store")];
	git(at.home, "clone", "--quiet", at.shop, twin);
	const chat = await chatIn(page, "The other store", twin);
	await page.chat(chat);
	await rest(page, off);
	await says(page, CARD, ["model: Neon", "folder: notes", "machine: This Mac, offline", "where: Here (Pi Roam)"]);
	await rest(page, chat);
	await says(page, CARD, lines("store ⌄", ["repo: store", "worktree: main ⌄", "branch: main"]));
	await page.rest(`${CARD} [data-rbf-line="repo"] [data-rbf-value]`);
	await page.wait(`document.querySelector("[data-rbf-whole-shown]")?.textContent === ${JSON.stringify(twin)}`, "which of the two it is");
}, async () => startWorld({ plugin: await copyPlugin((file, text) => (file === "place.ts" ? swap(text, '					if (at === undefined) return { kind: "off" };', '					if (at === undefined || folder.endsWith("/notes")) return { kind: "off" };') : text)) }));

alone("25 lines: git is slow, and the card is there without it", async (page) => {
	const at = await shopOf(page.world);
	const chat = await chatIn(page, "Slow", at.prices);
	await page.chat(chat);
	await rest(page, chat);
	await says(page, CARD, lines("euro-prices ⌄"));
	await says(page, CARD, PRICES);
}, async () => startWorld({ plugin: await slowGit(3000) }));

scenario("25 lines: they break, and the list and the card's other words stay", async (page) => {
	const at = await shopOf(page.world);
	const chat = await chatIn(page, "Breaks", at.prices);
	await page.chat(chat);
	await rest(page, chat);
	assert.equal(await page.ev(`document.querySelector('${CARD}').textContent`), chat.name);
	assert.ok(await page.ev(`document.querySelector("[data-rbf-chats]") !== null`), "our list");
	await page.ev("(window.testErrors = []).length");
}, async () => startWorld({ plugin: await copyPlugin((file, text) => (file === "place-card.tsx" ? swap(text, "	const root = useRef<HTMLDivElement>(null);\n	const touched", "	if (!over) throw new Error(\"broken on purpose\");\n	const root = useRef<HTMLDivElement>(null);\n	const touched") : text)) }));

scenario("26 stays: the mouse gets into the card, and a value can be copied", async (page, engine) => {
	const at = await shopOf(page.world);
	const [open, chat, below] = [await chatIn(page, "Open", at.notes), await chatIn(page, "Prices in euros", at.cards), await chatIn(page, "Below", at.shop)];
	await page.chat(open);
	await rest(page, chat);
	await says(page, CARD, lines("gift-cards ⌄", ["repo: store", "worktree: gift-cards ⌄", "branch: on top of main"]));
	await page.rest(`${page.row(below)} a`);
	await pause(120);
	await page.rest(`${CARD} [data-rbf-line="folder"] [data-rbf-value]`);
	await pause(700);
	assert.equal(await page.ev(`document.querySelector('${CARD}').dataset.rbfCardShown`), chat.session, "it's the same card");
	await page.ev(`(() => { window.testCopied = []; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => void window.testCopied.push(text) } }); })()`);
	const copies = async (line: string, text: string) => {
		const value = `${CARD} [data-rbf-line="${line}"] [data-rbf-value]`;
		await page.ev(`document.querySelector('${value}').dispatchEvent(new MouseEvent("click", { bubbles: true }))`);
		assert.equal(await page.ev(`document.querySelector('${MENU}')`), null, "one press on a value does nothing");
		await page.ev(`document.querySelector('${value}').dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`);
		await page.wait(`document.querySelector('${value}')?.textContent === "Copied"`, "Copied");
		assert.equal(await page.ev(`window.testCopied.at(-1)`), text);
		await page.wait(`document.querySelector('${value}')?.textContent !== "Copied"`, "the value again");
	};
	await copies("folder", at.cards);
	await copies("branch", "main");
	await copies("repo", "store");
	await page.ev(`document.querySelector("[data-composer-field] [data-message]").focus()`);
	await page.press(`${CARD} [data-rbf-line="folder"] [data-rbf-value]`);
	assert.equal(await page.ev(`document.activeElement === document.querySelector("[data-composer-field] [data-message]")`), true, "a press on a value leaves the cursor in his text");
	await page.press(`${CARD} [data-rbf-line="folder"] [data-rbf-arrow]`);
	await page.wait(`document.querySelector('${MENU} input') === document.activeElement`, "the folders, with the cursor in Search");
	for (const letter of "sto") await page.letter(letter);
	await pause(600);
	assert.ok(await page.ev(`document.querySelector('${CARD}') !== null`), "typing doesn't close the card");
	// His agent writes, and its chat scrolls by itself.
	await page.ev(`(() => { const chat = document.querySelector("[data-coding-session]"); chat.dispatchEvent(new Event("scroll")); })()`);
	await pause(100);
	assert.ok(await page.ev(`document.querySelector('${CARD}') !== null && document.querySelector('${MENU}') !== null`), "a chat that scrolls closes nothing");
	await page.key("Escape");
	await page.wait(`!document.querySelector('${MENU}')`, "no menu");
	await page.wait(`document.activeElement === document.querySelector("[data-composer-field] [data-message]")`, "the cursor back in the text box he was in");
	if (engine === "chrome") await pause(600);
	assert.ok(await page.ev(`document.querySelector('${CARD}') !== null`), "Escape closes one thing at a time, and the mouse is still on the card");
	await page.rest(`${CARD} [data-rbf-line="folder"] [data-rbf-value]`);
	await page.leaves(CARD);
	await page.wait(`!document.querySelector('${CARD}')`, "the card gone", 2000);
	if (engine === "chrome") {
		await rest(page, chat);
		await page.rest(`${page.row(below)} a`);
		await page.wait(`document.querySelector('${CARD}')?.dataset.rbfCardShown === ${JSON.stringify(below.session)}`, "the other row's card", 2000);
	}
});

scenario("26 stays: a chat that goes away takes its card and its menu along", async (page) => {
	const at = await shopOf(page.world);
	const [open, goes, next] = [await chatIn(page, "Open", at.notes), await chatIn(page, "Goes away", at.shop), await chatIn(page, "Next one", at.prices)];
	await page.chat(open);
	await rest(page, goes);
	await page.wait(`document.querySelector('${CARD} [data-rbf-line="worktree"] [data-rbf-arrow]')`, "its arrow");
	await page.press(`${CARD} [data-rbf-line="worktree"] [data-rbf-arrow]`);
	await page.wait(`document.querySelector('${MENU}')`, "its menu");
	await page.world.remove(goes);
	await page.wait(`!document.querySelector('${CARD}') && !document.querySelector('${MENU}')`, "both gone");
	await rest(page, next);
	await says(page, CARD, PRICES);
});

scenario("27 button: the card over the text box, and no key reaches his words", async (page, engine) => {
	const at = await shopOf(page.world);
	const chat = await chatIn(page, "Prices in euros", at.prices);
	await page.chat(chat);
	await buttonSays(page, "store · euro-prices");
	await page.write();
	for (const letter of "half a") await page.letter(letter);
	await page.wait(`document.querySelector("[data-composer-field] [data-message]").textContent === "half a"`, "what he wrote");
	const draft = () => page.ev<readonly unknown[]>(`(() => { const box = document.querySelector("[data-composer-field] [data-message]"); return [box.textContent, box.innerHTML, document.activeElement === box]; })()`);
	const [text, html] = await draft();
	assert.equal(text, "half a");
	await page.key("i", { command: true });
	await page.wait(`document.activeElement?.dataset.rbfLine === "worktree"`, "the keys on Worktree");
	const [card, box] = [await page.rect(OVER), await page.rect("[data-composer-field]")];
	assert.ok(card.bottom <= box.y, "he can read what he wrote");
	assert.equal(Math.round(card.x - box.x), 8, "it lines up with the button");
	assert.equal(card.width, 272);
	for (const key of ["a", "1", " ", "Backspace"]) await page.key(key);
	for (const key of ["a", "v", "x"]) await page.key(key, { command: true });
	await pause(200);
	// What a paste or a cut would do there. In Apple's engine it goes to the text he had selected, and not to the card.
	const stopped = await page.ev<readonly boolean[]>(`(() => {
		const words = document.querySelector("[data-composer-field] [data-message]"), walker = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
		return [words, walker.nextNode()].flatMap((at) => ["paste", "cut"].map((type) => !at.dispatchEvent(new ClipboardEvent(type, { bubbles: true, cancelable: true, composed: true }))));
	})()`);
	assert.deepEqual(stopped, [true, true, true, true]);
	assert.deepEqual((await draft()).slice(0, 2), [text, html], "his words are as they were");
	await page.ev(`Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => void (window.testCopied = text) } })`);
	await page.key("ArrowDown");
	await page.key("c", { command: true });
	await page.wait(`window.testCopied === "euro-prices_1"`, "the line he's on copied");
	await menuOf(page, "w");
	assert.deepEqual(await choices(page), ["main", "euro-prices ✓", "gift-cards"]);
	await page.snap("27-worktree");
	const [menu, value] = [await page.rect(MENU), await page.rect(`${OVER} [data-rbf-line="worktree"] [data-rbf-value]`)];
	assert.equal(Math.round(value.y - menu.bottom), 4, "above its line");
	assert.equal(Math.round(menu.right - card.right), 0, "it ends where the card ends");
	assert.equal(Math.round((await page.rect(`${MENU} [data-rbf-choice] svg`)).x - value.x), 4, "its icons start right above the words");
	await page.key("Escape");
	await page.wait(`document.activeElement?.dataset.rbfLine === "worktree"`, "the keys back on the line");
	await page.key("Escape");
	await page.wait(`!document.querySelector('${OVER}')`, "no card");
	await page.wait(`document.activeElement === document.querySelector("[data-composer-field] [data-message]")`, "the cursor back in the box");
	await page.letter("!");
	await page.wait(`document.querySelector("[data-composer-field] [data-message]").textContent === "half a!"`, "the cursor where it was");
	for (const [there, what] of [[true, "the card"], [false, "no card"]] as const) {
		await page.key("i", { command: true });
		await page.wait(`(document.querySelector('${OVER}') !== null) === ${there}`, `${what} after ⌘I`);
	}
	// In another field the key isn't ours.
	await page.ev(`(() => { const other = document.createElement("input"); other.id = "other"; document.body.append(other); other.focus(); })()`);
	await page.key("i", { command: true });
	await pause(300);
	assert.equal(await page.ev(`document.querySelector('${OVER}')`), null);
	await page.ev(`document.querySelector("#other").remove()`);
	for (const [name, value] of [["data-text-editor", ""], ["data-files-pane-file", "a.md"], ["role", "dialog"], ["data-terminal", "1"]]) {
		await page.ev(`(() => { const part = document.createElement("div"); part.id = "other"; part.tabIndex = 0; part.setAttribute("${name}", "${value}"); document.body.append(part); part.focus(); })()`);
		await page.key("i", { command: true });
		await pause(150);
		assert.equal(await page.ev(`document.querySelector('${OVER}')`), null, `${name} keeps its keys`);
		await page.ev(`document.querySelector("#other").remove()`);
	}
	// From the list it's for the chat that's open.
	await page.ev(`document.querySelector('${page.row(chat)} a').focus()`);
	await page.key("i", { command: true });
	await page.wait(`document.querySelector('${OVER}')`, `the card from the list, in ${engine}`);
});

scenario("27 button: beside a helper's page, each has its own card", async (page, engine) => {
	const { world } = page;
	const at = await shopOf(world);
	const chat = await chatIn(page, "Has a helper", at.prices);
	await world.runs(chat, ['js:return await tools.pi__subagents__tools__spawn({ name: "price-helper", task: "Say hello." });']);
	const helper = await eventually("a helper", () => world.helperOf(chat));
	await page.open(`${world.origin}${chat.path}/-/~side/pi.subagents.pane/${helper}`);
	const theirs = `document.querySelector("[data-subagents-pane]")`;
	await page.wait(`${theirs}?.querySelector("[data-message]") && [...document.querySelectorAll("[data-message]")].length === 2`, "the chat, and its helper's page beside it");
	await page.wait(`[...document.querySelectorAll("[data-test-where]")].every((e) => e.textContent === "store · euro-prices")`, "both buttons");
	const his = `[...document.querySelectorAll("[data-message]")].find((e) => !e.closest("[data-subagents-pane]"))`;
	for (const [box, name] of [[his, "his"], [`${theirs}.querySelector("[data-message]")`, "the helper's"]] as const) {
		await page.ev(`${box}.focus()`);
		await page.key("i", { command: true });
		await page.wait(`document.activeElement?.closest('${OVER}')`, `${name} card`);
		const [card, field] = await page.ev<readonly number[]>(`[document.querySelector('${OVER}').getBoundingClientRect().x, ${box}.closest("[data-composer-field]").getBoundingClientRect().x]`);
		assert.equal(Math.round(card! - field!), 8, `over ${name} box`);
		if (name === "his") await page.key("Escape");
		await page.wait(`(document.querySelector('${OVER}') === null) === ${name === "his"}`, "one card");
	}
	// A pick there moves that helper alone.
	await menuOf(page, "w");
	await pick(page, "gift-cards");
	await page.wait(`${theirs}.querySelector("[data-test-where]").textContent === "store · gift-cards"`, "the helper moved");
	assert.equal(await page.ev(`${his}.closest("[data-composer]").querySelector("[data-test-where]").textContent`), "store · euro-prices", `the chat stays, in ${engine}`);
});

scenario("29 move: a helper at work goes along, as Roam has it", async (page, engine) => {
	const { world } = page;
	const at = await shopOf(world);
	const chat = await chatIn(page, "Its helper works", at.prices);
	const [file, begun] = [join(at.home, `helper-${engine}.txt`), join(at.home, `helper-begun-${engine}`)];
	const steps = Buffer.from(JSON.stringify([`touch '${begun}'; while [ ! -e '${begun}-go' ]; do sleep 0.1; done; pwd`, "pwd"])).toString("base64");
	await world.runs(chat, [`js:return await tools.pi__subagents__tools__spawn({ name: "price-helper", task: ${JSON.stringify(`RUN=${file} ${steps}`)} });`]);
	await eventually("the helper's first command", () => world.exists(begun));
	await page.chat(chat);
	await opens(page);
	await says(page, OVER, PRICES);
	await menuOf(page, "w");
	await pick(page, "gift-cards");
	await says(page, OVER, lines("gift-cards ⌄", ["repo: store", "worktree: gift-cards ⌄", "branch: on top of main"]));
	await writeFile(`${begun}-go`, "");
	const got = await eventually("the helper's two commands", async () => {
		const all = (await readFile(file, "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line).got as string);
		return all.length > 2 ? all : undefined;
	});
	assert.match(got[1]!, /euro-prices/, "the command that runs stays where it began");
	assert.match(got[2]!, /gift-cards/, "the next one runs where the chat is now");
});

scenario("28 words: the button has the right words, or none", async (page) => {
	const { world } = page;
	const at = await shopOf(world);
	const chat = await chatIn(page, "Moves around", at.shop);
	await page.chat(chat);
	await buttonSays(page, "store");
	for (const [folder, text] of [[at.prices, "store · euro-prices"], [at.notes, "notes"], [null, "No folder"], [at.cards, "store · gift-cards"]] as const) {
		await world.works(chat, folder);
		await buttonSays(page, text);
	}
	const all = await page.ev<readonly string[]>(`window.testWords.map((text) => text === "undefined" ? "?" : JSON.parse(text).map(({ text, drops }) => (drops ? "(" + text + ")" : text)).join(""))`);
	assert.deepEqual(all.filter((text, i) => text !== "?" || i > 0), ["store", "(store · )euro-prices", "notes", "No folder", "(store · )gift-cards"], "nothing in between, and never none again");
	assert.equal(await page.ev(`document.querySelector("[data-test-where]").ariaLabel`), "Where this chat works: store, gift-cards");
	assert.equal(await page.ev(`document.querySelector("[data-test-where]").dataset.testMachine`), "false", "Roam's computer icon stays for the machine");
	const from = await page.openChat();
	await page.pressNew();
	await buttonSays(page, "Scratch folder");
	assert.notEqual(await page.openChat(), from, "a new chat has one too");
	await page.size(600, 900);
	await page.wait(`!document.querySelector("[data-test-where]")`, "no button at a phone's width");
});

alone("28 words: git is slow, and the button doesn't wait for it", async (page) => {
	const at = await shopOf(page.world);
	const chat = await chatIn(page, "Slow", at.prices);
	await page.open(`${page.world.origin}${chat.path}?app=pi.coding.app`);
	await page.wait(`document.querySelector("[data-test-where]")`, "the button");
	const began = Date.now();
	await buttonSays(page, "euro-prices");
	assert.ok(Date.now() - began < 2000, "before Roam's icon would be back");
	await buttonSays(page, "store · euro-prices");
}, async () => startWorld({ plugin: await slowGit(3000) }));

alone("28 words: someone he invited has no button", async (page, engine) => {
	const { world } = page;
	const chat = await world.chat("Shared");
	const guest = await person(world.server, { name: "Guest", in: [chat.parent] }, context);
	const theirs = await openPage(engine, world, guest as never);
	try {
		await theirs.open(`${world.origin}${chat.path}?app=pi.coding.app`);
		await theirs.wait(`document.querySelector("[data-composer-field] [data-message]")`, "the chat");
		await pause(1500);
		assert.equal(await words(theirs), "none");
		// No card, so none that takes ⌘I and then stops every key.
		await theirs.write();
		await theirs.key("i", { command: true });
		await pause(300);
		for (const letter of "hi") await theirs.letter(letter);
		await theirs.wait(`document.querySelector("[data-composer-field] [data-message]").textContent === "hi"`, "what they write");
	} finally {
		await theirs.close();
	}
	await page.chat(chat);
	await buttonSays(page, "shop");
});

scenario("28 words: our card breaks, and the text box and the list stay", async (page) => {
	const chat = await page.world.chat(`Breaks ${page.name}`);
	await page.chat(chat);
	await page.write();
	await page.letter("h");
	await page.wait(`document.querySelector("[data-composer-field] [data-message]").textContent === "h"`, "what he writes");
	assert.deepEqual([await words(page), await page.ev(`document.querySelector("[data-rbf-chats]") !== null`)], ["none", true]);
	await page.ev("(window.testErrors = []).length");
}, async () => startWorld({ plugin: await copyPlugin((file, text) => (file === "place-card.tsx" ? swap(text, "	const me = useMe();\n", "	const me = useMe();\n	if (me !== undefined) throw new Error(\"broken on purpose\");\n") : text)) }));

scenario("29 move: to another worktree, and what stays behind", async (page, engine) => {
	const { world } = page;
	const at = await shopOf(world);
	const mine = join(at.home, "trees", "store", `mine-${engine}`);
	git(at.shop, "worktree", "add", "--quiet", "-b", `mine-${engine}`, mine);
	await writeFile(join(mine, "readme.md"), "# Changed\n");
	const chat = await chatIn(page, "Moves", mine);
	await page.chat(chat);
	await opens(page);
	await menuOf(page, "w");
	await staysSays(page, `1 changed file stays in mine-${engine}.`);
	await page.key("Escape");
	await writeFile(join(mine, "new.md"), "New\n");
	await menuOf(page, "f");
	await staysSays(page, `2 changed files stay in mine-${engine}.`);
	await page.key("Escape");
	await menuOf(page, "w");
	await pick(page, `mine-${engine}`);
	await page.wait(`!document.querySelector('${MENU}')`, "the same one again: nothing happens");
	assert.equal(await page.ev(`document.querySelector("[data-test-where]").textContent`), `store · mine-${engine}`);

	// While a command runs: that one ends where it began, and the next one runs in the new worktree.
	const begun = join(at.home, `begun-${engine}`);
	const run = await world.runs(chat, [`pwd; touch '${begun}'; while [ ! -e '${begun}-go' ]; do sleep 0.1; done; pwd`, "pwd"]);
	await eventually("the first command to run", async () => (await run.noted()).length === 1 && world.exists(begun));
	await menuOf(page, "w");
	await pick(page, "gift-cards");
	await says(page, OVER, lines("gift-cards ⌄", ["repo: store", "worktree: gift-cards ⌄", "branch: on top of main"]));
	await buttonSays(page, "store · gift-cards");
	await writeFile(`${begun}-go`, "");
	const got = (await run.all()).map(({ got }) => got);
	assert.match(got[1]!, new RegExp(`mine-${engine}\\\\n[^]*mine-${engine}\\\\n`), `the running command stays: ${JSON.stringify(got)}`);
	assert.match(got[2]!, /gift-cards/, "the next one runs in the new worktree");
	await page.key("Escape");
	await page.ev(`document.activeElement.blur()`);

	// Moved somewhere else, as by another window.
	await world.works(chat, at.prices);
	await page.wait(`document.querySelector("[data-test-where]").textContent === "store · euro-prices"`, "the button to follow", 1000);

	// Roam refuses a folder that's gone.
	await opens(page);
	await menuOf(page, "w");
	await rm(mine, { recursive: true, force: true });
	await pick(page, `mine-${engine}`);
	await page.wait(`document.querySelector('${OVER} [role=alert]')?.textContent`, "why it didn't move");
	await says(page, OVER, PRICES);
	await page.snap("29-refused");
});

alone("29 move: of two picks the last one wins", async (page) => {
	const { world } = page;
	const at = await shopOf(world);
	const chat = await chatIn(page, "Twice", at.shop);
	await page.chat(chat);
	await buttonSays(page, "store");
	await opens(page);
	for (const name of ["gift-cards", "euro-prices"]) {
		await menuOf(page, "w");
		await pick(page, name);
	}
	await pause(1500);
	await says(page, OVER, PRICES);
	await buttonSays(page, "store · euro-prices");
	assert.equal(await world.folderOf(chat), at.prices);
}, async () => startWorld({ plugin: await copyPlugin((file, text) => (file === "use-place.ts" ? swap(text, "			const done = await overlap(", "			await new Promise((resolve) => setTimeout(resolve, ((window as any).testWaits ??= [600, 0]).shift() ?? 0));\n			const done = await overlap(") : text)) }));

alone("29 move: a late answer about the folder he left is never shown", async (page) => {
	const at = await shopOf(page.world);
	const chat = await chatIn(page, "Leaves early", at.prices);
	await page.open(`${page.world.origin}${chat.path}?app=pi.coding.app`);
	await page.wait(`window.testLooks?.length === 1`, "the first look, which takes 3 seconds");
	await page.world.works(chat, at.notes);
	await buttonSays(page, "notes");
	await page.wait(`window.testLooked?.includes(${JSON.stringify(at.prices)})`, "the late answer", 8000);
	await pause(300);
	assert.equal(await words(page), "notes");
	assert.deepEqual(await page.ev(`window.testWords.filter((text) => text !== "undefined")`), ['[{"text":"notes"}]'], "nor in between");
}, async () => startWorld({ plugin: await copyPlugin((file, text) => (file === "use-place.ts" ? swap(text, "		const place = await look(at).catch(() => undefined);\n", "		const all = window as any;\n		(all.testLooks ??= []).push(at.folder);\n		if (all.testLooks.length === 1) await new Promise((resolve) => setTimeout(resolve, 3000));\n		const place = await look(at).catch(() => undefined);\n		(all.testLooked ??= []).push(at.folder);\n") : text)) }));

scenario("29 move: two cards right after each other, and each move is its own chat's", async (page) => {
	const { world } = page;
	const at = await shopOf(world);
	const [open, a, b] = [await chatIn(page, "Open", at.notes), await chatIn(page, "First", at.shop), await chatIn(page, "Second", at.shop)];
	await page.chat(open);
	const moves = async (chat: TestChat, to: string) => {
		await rest(page, chat);
		await page.wait(`document.querySelector('${CARD} [data-rbf-line="worktree"] [data-rbf-arrow]')`, "its arrow");
		await page.ev(`document.querySelector('${CARD} [data-rbf-line="worktree"] [data-rbf-arrow]').click()`);
		await page.wait(`document.querySelector('${MENU}')`, "its menu");
		await pick(page, to);
	};
	await moves(a, "gift-cards");
	await moves(b, "euro-prices");
	await eventually("both moved", async () => (await world.folderOf(a)) === at.cards && (await world.folderOf(b)) === at.prices);
	await pause(2500);
	assert.deepEqual([await world.folderOf(a), await world.folderOf(b)], [at.cards, at.prices], "and it stays so");
}, async () => startWorld({ plugin: await copyPlugin((file, text) => (file === "use-place.ts" ? swap(text, "			const done = await overlap(", "			await new Promise((resolve) => setTimeout(resolve, 2000));\n			const done = await overlap(") : text)) }));

alone("29 move: offline, a pick says it didn't move", async (page) => {
	const { world } = page;
	const at = await shopOf(world);
	const chat = await chatIn(page, "Offline", at.prices);
	await page.chat(chat);
	await opens(page);
	await says(page, OVER, PRICES);
	await menuOf(page, "w");
	await world.server.stop(context);
	await page.wait(`document.querySelector("[data-rbf-chats][data-offline]")`, "the list in gray");
	await pick(page, "main");
	await page.wait(`document.querySelector('${OVER} [role=alert]')?.textContent === "Not moved. You're offline."`, "why it didn't move");
	await page.ev("(window.testErrors = []).length");
});

alone("30 folder: search, recent, home and browse", async (page) => {
	const { world } = page;
	const at = await shopOf(world);
	for (const name of ["front-desk", "desk-lamps"]) await mkdir(join(at.home, "src", name));
	const chat = await chatIn(page, "Looks for a folder", at.shop);
	await page.chat(chat);
	for (const [folder, text] of [[at.prices, "store · euro-prices"], [at.cards, "store · gift-cards"], [at.notes, "notes"], [join(at.home, "src"), "src"], [at.onlyJj, "store · new-logo"], [at.shop, "store"]] as const) {
		await world.works(chat, folder);
		await buttonSays(page, text);
	}
	await opens(page);
	await menuOf(page, "f");
	await page.wait(`document.querySelector('${MENU} [data-rbf-choice="Home"]')`, "his home folder");
	assert.deepEqual(await choices(page), ["store ✓", "new-logo", "src", "notes", "gift-cards", "euro-prices", "Home", "Browse…"]);
	await page.snap("30-recent");
	const types = async (text: string) => {
		for (const letter of text) await page.letter(letter);
	};
	await types("desk");
	await page.wait(`[...document.querySelectorAll('${MENU} [data-rbf-choice]')].map((e) => e.dataset.rbfChoice).sort().join() === "desk-lamps,front-desk"`, "the repo's neighbors, which aren't in his home folder");
	for (let i = 0; i < 4; i++) await page.key("Backspace");
	await types(`${at.home}/src/f`);
	await page.wait(`[...document.querySelectorAll('${MENU} [data-rbf-choice]')].map((e) => e.dataset.rbfChoice).join() === "front-desk"`, "the folders of a path he types");
	await page.key("Enter");
	await buttonSays(page, "front-desk");
	assert.equal(await world.folderOf(chat), join(at.home, "src", "front-desk"));
	await menuOf(page, "f");
	await pick(page, "Browse…");
	await page.wait(`document.querySelector('${MENU} input').value.endsWith("/front-desk/")`, "the folder he's in, to go on from");
	await page.key("Escape");
	await menuOf(page, "f");
	await types("nowhere");
	await page.wait(`document.querySelector('${MENU} [role=status]')?.textContent === "No folder called nowhere"`, "that there's none");
	await page.key("Escape");
	await page.chat(chat);
	await opens(page);
	await menuOf(page, "f");
	await page.wait(`document.querySelector('${MENU} [data-rbf-choice="Home"]')`, "his home folder");
	assert.deepEqual((await choices(page)).slice(0, 4), ["front-desk ✓", "store", "new-logo", "src"], "still known after the page was loaded again");
	await page.key("Escape");
	// From a chat with no folder, it's This Mac's.
	await world.works(chat, null);
	await buttonSays(page, "No folder");
	await menuOf(page, "f");
	await pick(page, "notes");
	await buttonSays(page, "notes");
	// A worktree only jj knows: nobody counted.
	await world.works(chat, at.onlyJj);
	await buttonSays(page, "store · new-logo");
	await menuOf(page, "w");
	assert.equal(await stays(page), "Changed files, if any, stay in new-logo.");
});

scenario("31 along: an agent takes its chat along, by the words we give it", async (page) => {
	const { world } = page;
	const at = await shopOf(world);
	const chat = await chatIn(page, "Takes it along", at.shop);
	await page.chat(chat);
	await buttonSays(page, "store");
	const run = await world.runs(chat, ["pwd", `js:return await tools.${MOVE_CHAT}({ location: { folder: ${JSON.stringify(at.prices)} } });`, "pwd"]);
	await buttonSays(page, "store · euro-prices");
	const noted = await run.all();
	assert.deepEqual(noted.map(({ told }) => told), [1, 1, 1, 1], "told once, and not again after the move");
	assert.match(noted[3]!.got, /euro-prices/);
	const again = await world.runs(chat, ["pwd"]);
	assert.deepEqual((await again.all()).map(({ told }) => told), [1, 1], "nor with the next message");
});

scenario("33 look: the cards and their menus stand as they were drawn", async (page) => {
	const at = await shopOf(page.world);
	const chat = await chatIn(page, "Prices in euros", at.prices);
	await page.chat(chat);
	/** Where a part stands in its card or menu. */
	const inside = (root: string, part: string) => page.ev<readonly number[]>(`(() => { const [a, b] = ['${root}', '${root} ${part}'].map((s) => document.querySelector(s).getBoundingClientRect()); return [b.x - a.x, b.y - a.y, b.width, b.height].map((n) => Math.round(n * 2) / 2); })()`);
	const line = (root: string, id: string) => inside(root, `[data-rbf-line="${id}"]`);
	for (const dark of [false, true]) {
		await page.dark(dark);
		await rest(page, chat);
		await says(page, CARD, PRICES);
		const first = (await line(CARD, "model"))[1]!;
		const from = async (id: string) => (await line(CARD, id))[1]! - first;
		// On the board: 22 for a line, and 12 between two groups.
		assert.deepEqual([await from("repo"), await from("worktree"), await from("branch"), await from("folder"), await from("machine"), await from("where")], [34, 56, 78, 112, 134, 156]);
		const card = await page.rect(CARD);
		assert.deepEqual([card.width, card.height - first], [272, 156 + 22 + 12]);
		assert.equal(first, 13 + 18 + 12, "under a name of one line");
		await page.snap(`33-card-${dark ? "dark" : "light"}`);
		await opens(page);
		await says(page, OVER, PRICES);
		assert.deepEqual(await line(OVER, "model"), [16, 12, 240, 22]);
		assert.deepEqual(await inside(OVER, '[data-rbf-line="worktree"] [data-rbf-value]').then(([x, y, , height]) => [x, y, height]), [82, 12 + 56 + 2, 18], "the gray behind a value starts 4 before its words");
		assert.deepEqual(await inside(OVER, '[data-rbf-line="worktree"] > :last-child'), [240, 12 + 56 + 3, 16, 16], "the key");
		assert.equal((await page.rect(OVER)).height, 12 + 156 + 22 + 12);
		const soft = (await page.css(`${OVER} [data-rbf-line="repo"]`, ["color"])).color;
		assert.notEqual((await page.css(`${OVER} [data-rbf-line="worktree"] [data-rbf-value]`, ["color"])).color, soft, "what he can change stands out");
		await menuOf(page, "f");
		const rows = await page.ev<readonly number[]>(`[...document.querySelectorAll('${MENU} [data-rbf-choice]')].map((e) => e.getBoundingClientRect().height)`);
		assert.deepEqual([...new Set(rows)], [36]);
		assert.deepEqual(await inside(MENU, "[data-rbf-choice] svg").then(([x, , width, height]) => [x, width, height]), [16, 18, 18]);
		await page.snap(`33-folder-${dark ? "dark" : "light"}`);
		await page.key("Escape");
		await menuOf(page, "w");
		await page.snap(`33-worktree-${dark ? "dark" : "light"}`);
		await page.key("Escape");
		await page.key("Escape");
		await page.wait(`!document.querySelector('${OVER}')`, "no card");
	}
	// Each name in the design language that the new parts use is set where they're drawn, also in a portal.
	await opens(page);
	await menuOf(page, "w");
	for (const root of [OVER, MENU]) assert.equal(await page.ev(`getComputedStyle(document.querySelector('${root}')).getPropertyValue("--rbf-text-main") !== ""`), true);
});

alone("31 along: a chat from before is told too, and nothing before it changes", async (page) => {
	const { world } = page;
	const chat = await world.chat("From before");
	const before = await (await world.runs(chat, ["pwd"])).all();
	assert.deepEqual(before.map(({ told }) => told), [0, 0]);
	await world.updates("worker.ts", (text) => text.replace('"not this one"', "MOVE_CHAT").replace("false && ", ""));
	const after = await (await world.runs(chat, ["pwd"])).all();
	assert.deepEqual(after.map(({ told }) => told), [1, 1]);
}, async () => startWorld({ plugin: await copyPlugin((file, text) => (file === "worker.ts" ? swap(text, "(agent.tools.some(", "(false && agent.tools.some(") : text)) }));

alone("34 many: going down a long list starts git only where he rests", async (page) => {
	const { world } = page;
	const at = await shopOf(world);
	for (let i = 0; i < 47; i++) git(at.shop, "worktree", "add", "--quiet", "--detach", join(at.home, "trees", "store", `tree-${i}`));
	const chats: TestChat[] = [];
	for (let i = 0; i < 30; i++) {
		const chat = await world.chat(`Chat ${String(i).padStart(2, "0")}`);
		await world.works(chat, join(at.home, "trees", "store", `tree-${i}`));
		chats.push(chat);
	}
	await page.chat(chats[0]!);
	await pause(1000);
	const asked = () => page.ev<number>("window.testLooks ?? 0");
	const before = await asked();
	const order = await page.ev<readonly string[]>(`[...document.querySelectorAll("[data-rbf-chat]")].map((e) => e.dataset.rbfChat)`);
	for (const id of order.slice(1, 21)) {
		await page.rest(`[data-rbf-chat="${id}"] a`);
		await pause(50);
	}
	assert.ok((await asked()) - before <= 2, `git was asked ${(await asked()) - before} times on the way`);
	// On a Mac that other runs keep busy a round can be late. One in three has to be in time.
	let waits: number[] = [];
	for (let round = 0; round < 3 && (round === 0 || waits[18]! > 500); round++) {
		waits = [];
		if (round > 0) {
			// What the page knows already would be quick.
			await page.chat(chats[0]!);
			await pause(1000);
		}
		for (const id of order.slice(1, 21)) await waitsFor(id, waits);
		waits.sort((a, b) => a - b);
	}
	assert.ok(waits[18]! <= 500, `19 of 20 within 500 ms: ${waits.join(", ")}`);

	async function waitsFor(id: string, waits: number[]): Promise<void> {
		await page.leaves(CARD);
		await pause(400);
		// Scrolls there first, which takes the test a while.
		await page.at(`[data-rbf-chat="${id}"] a`);
		const began = Date.now();
		await page.rest(`[data-rbf-chat="${id}"] a`);
		await page.wait(`document.querySelector('${CARD}')?.dataset.rbfCardShown === "${id}" && document.querySelector('${CARD} [data-rbf-line="worktree"]')`, "the repo's lines");
		waits.push(Date.now() - began);
	}
}, async () => startWorld({ plugin: await copyPlugin((file, text) => (file === "use-place.ts" ? swap(text, "		this.#asking.add(key);\n", "		this.#asking.add(key);\n		(window as any).testLooks = ((window as any).testLooks ?? 0) + 1;\n") : text)) }));
