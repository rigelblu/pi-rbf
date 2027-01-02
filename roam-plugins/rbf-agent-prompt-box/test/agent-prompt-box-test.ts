import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rename, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { promisify } from "node:util";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { ROAM_WORDS } from "../plugin.ts";
import { context, copyPlugin, ENGINES, HERE, type EngineName, FILES, openPage, type Page, PLUGIN, pause, startWorld, swap, type World } from "./roam.ts";
import { LONG, PRICED } from "./standin/contract.ts";

const SENTINEL = "SENTINEL_PRICE_4291";
const BOX = "[data-composer-field]";
const TEXT = `${BOX} [data-message]`;
const PLUS = "[data-rbf-plus]";
const KEYS = "[data-rbf-keys]";
const FOOT = "[data-composer-footer]";
const LIST = "[data-suggestions]";
const HINT = "/ for skills, @ to mention";

/** The two `/` entries of Roam's that ours takes the place of. Roam says so on the page, and nothing else may be said there. */
const EXPECTED = ["pi.prompt.templates", "pi.transcript.commands"];

/** One Roam, with the box, and a page in each engine at the same time. */
async function inBoth(world: World, act: (page: Page, engine: EngineName) => Promise<void>, who?: World["alex"]) {
	const done = await Promise.allSettled(
		ENGINES.map(async (engine) => {
			const page = await openPage(engine, world, who);
			try {
				await act(page, engine);
			} catch (error) {
				await page.snap("failed").catch(() => {});
				throw new Error(`${engine}: ${(error as Error).message}`, { cause: error });
			} finally {
				await page.close();
			}
		}),
	);
	const failed = done.flatMap((one) => (one.status === "rejected" ? [one.reason as Error] : []));
	if (failed.length > 0) throw failed.length === 1 ? failed[0]! : new AggregateError(failed, failed.map(({ message }) => message).join("\n"));
}

/** A scenario in a Roam of its own that has the box. */
function scenario(name: string, act: (page: Page, engine: EngineName) => Promise<void>, start: () => Promise<World> = async () => startWorld({ plugins: [await copyPlugin()] })) {
	it(name, async () => {
		const world = await start();
		try {
			await inBoth(world, act);
			assert.deepEqual(world.server.errors, [], "Roam's server says nothing went wrong");
		} finally {
			await world.close();
		}
	});
}

const height = async (page: Page) => (await page.rect(BOX)).height;
const near = (got: number, want: number, what: string, by = 0.6) => assert.ok(Math.abs(got - want) <= by, `${what}: ${got}, not ${want}`);

scenario("1 height", async (page, engine) => {
	const chat = await page.world.chat(`Prices ${engine}`);
	await page.chat(chat);
	const hint = () => page.css(TEXT, ["content"], "::before").then(({ content }) => content.replace(/ \/ ""$/, ""));
	near(await height(page), 50, "an empty box");
	assert.equal(await page.ev(`document.querySelector(${JSON.stringify(TEXT)}).getAttribute("aria-placeholder")`), HINT);

	await page.type("run /check");
	await page.rows("skills", "check-prices");
	await page.key("Enter");
	await page.wait(`document.querySelector('${BOX} [data-mention-type="pi.prompt.skill"]')`, "a picked skill");
	await page.type("on the page");
	near(await height(page), 50, "a box with a skill in it");
	const lines = await page.ev<number>(`new Set([...(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector(${JSON.stringify(TEXT)})); return r.getClientRects(); })()].filter((r) => r.width > 2).map((r) => Math.round(r.bottom / 12))).size`);
	assert.ok(lines <= 2, "the skill and the words around it are on one line");
	await page.clear();

	await page.type("one");
	for (const line of ["two", "three"]) {
		await page.key("Enter", { shift: true });
		await page.type(line);
	}
	near(await height(page), 98, "a box with three lines");
	const box = await page.rect(BOX);
	for (const button of [PLUS, "[data-composer-send]"]) near(box.bottom - (await page.rect(button)).bottom, 9, `${button} stands at the bottom`);
	for (let i = 0; i < 37; i++) await page.key("Enter", { shift: true });
	await page.type("last");
	near((await page.rect(`${BOX} > :first-child`)).height, 180, "forty lines");
	assert.ok(await page.ev(`(() => { const e = document.querySelector(${JSON.stringify(`${BOX} > :first-child > :first-child`)}); return e.scrollHeight > e.clientHeight + 300 && e.scrollTop > 300; })()`), "they scroll, and the last line shows");
	await page.clear();

	await page.boxWidth(300);
	near(await height(page), 50, "a narrow box");
	assert.equal(await hint(), '"/ for skills"', "the short hint");
	await page.boxWidth(330);
	assert.notEqual(await hint(), '"/ for skills"', "the whole hint again");
});

scenario("2 skills", async (page, engine) => {
	await page.chat(await page.world.chat(`Prices ${engine}`));
	await page.type("hello /check");
	await page.rows("skills", "check-prices");
	// With no pause: it doesn't grow as it opens.
	const [box, list] = [await page.rect(BOX), await page.rect(LIST)];
	near(list.width, box.width, "the list is as wide as the box");
	near(list.x, box.x, "and starts where it starts");
	near(box.y - list.bottom, 8, "8 px over it");
	await page.snap("2-list");
	await page.key("Enter");
	await page.wait(`document.querySelector('${BOX} [data-mention-type="pi.prompt.skill"]')`, "a picked skill");
	assert.equal(await page.skill(), "check-prices");
	const word = `[data-mention-type="pi.prompt.skill"]`;
	const look = async (where: string) => {
		const { color, "background-color": background, "border-top-width": border } = await page.css(`${where} ${word} > :last-child`, ["color", "background-color", "border-top-width"]);
		assert.deepEqual([color, background, border], ["rgb(42, 101, 129)", "rgba(0, 0, 0, 0)", "0px"], `${where}: a blue word`);
		assert.equal((await page.css(`${where} ${word}`, ["background-color"]))["background-color"], "rgba(0, 0, 0, 0)");
		assert.equal((await page.css(`${where} ${word} > :last-child`, ["content"], "::before")).content, '"/"');
		assert.equal(await page.seen(`${where} ${word} svg`), false, `${where}: no icon`);
	};
	await look(BOX);
	await page.type("now");
	await page.key("Enter");
	await page.answer(SENTINEL);
	await look("[data-transcript-user]");
	await page.idle();

	for (const text of ["look at src/check", "by 12/31"]) {
		await page.type(text);
		await pause(500);
		assert.equal((await page.list()).open, false, `${text}: no list`);
		await page.clear();
	}
	await page.type("run /chzz");
	await page.says("Nothing found");
	await page.key("Backspace");
	await page.key("Backspace");
	await page.type("eck-p");
	await page.rows("a corrected skill", "check-prices");
	await page.key("Enter");
	await pause(300);
	assert.equal(await page.skill(), "check-prices", "a mistyped skill, corrected");
	await page.clear();

	await page.type("run /check");
	await page.rows("skills", "check-prices");
	await page.key("Escape");
	await pause(250);
	assert.equal((await page.list()).open, false, "Escape shuts the list");
	assert.equal(await page.text(), "run /check", "and keeps his words");
});

scenario(
	"2 skills need the folder to sort first",
	async (page, engine) => {
		await page.chat(await page.world.chat(`Prices ${engine}`));
		await page.type("hello /check");
		await pause(1200);
		assert.deepEqual((await page.list()).rows, []);
	},
	async () => startWorld({ plugins: [await copyPlugin("rbf-agent-prompt-box")] }),
);

scenario("3 compact", async (page, engine) => {
	const { world } = page;
	const chat = await world.chat(`Long ${engine}`);
	await world.withAgent(chat.session, (agent, ctx) => agent.setCompaction({ conversation: ROOT_MAIN, compaction: { enabled: true, keepRecentTokens: 1 } }, ctx));
	await page.chat(chat);
	for (const words of ["first", "second", "third"]) {
		await page.type(`${words} ${"price ".repeat(12)}`, 0);
		await page.key("Enter");
		await page.answer(`msg=${words}`);
		await page.idle();
	}
	for (const text of ["hello /com", "/tmp is full, run /com"]) {
		await page.type(text);
		await page.rows("the list", "design-feat-comms");
		await pause(400);
		assert.ok(!(await page.list()).rows.includes("compact"), `${text}: compact isn't listed`);
		await page.clear();
	}
	await page.type("/comp");
	await page.rows("compact", "compact");
	await page.key("Enter");
	await pause(250);
	assert.equal((await page.text()).trim(), "/compact");
	await page.key("Enter");
	await page.wait(`document.querySelector("[data-transcript-marker]")`, "Roam's own entry for a shortened chat", 25_000);
	await page.idle();
	assert.ok(!(await page.ev<string>(`[...document.querySelectorAll("[data-transcript-user], [data-transcript-answer]")].map((e) => e.textContent).join("|")`)).includes("/compact"), "the agent never got it");

	const sam = await world.join(`Sam ${engine}`, "participant");
	const other = await openPage(engine, world, sam);
	try {
		await other.chat(chat);
		await other.type("/comp");
		await other.wait(`(() => { const e = document.querySelector("${LIST}"); return e && !e.querySelector("[data-stale]") && !e.innerText.includes(${JSON.stringify(ROAM_WORDS.searching)}); })()`, "a list that's done, with no rows from the letters before");
		assert.deepEqual(await other.list(), { open: true, rows: [], says: "Nothing found" }, "someone who can't change the chat isn't offered it");
	} finally {
		await other.close();
	}
});

scenario("18 a command's color", async (page, engine) => {
	const { world } = page;
	/** The colored letters in his box, and their color as it's set. */
	const colored = () => page.ev<string[]>(`[...(CSS.highlights.get("rbf-command") ?? [])].map(String)`);
	await page.chat(await world.chat(`Colors ${engine}`));
	for (const [text, want] of [["/compac", []], ["/compact", ["/compact"]], ["/compact keep the prices", ["/compact"]], ["/compacted", []], ["run /compact", []], ["/tmp is full", []]] as const) {
		await page.type(text);
		await pause(200);
		assert.deepEqual(await colored(), want, text);
		if (text === "/compact" && engine === "chrome") assert.match(await page.ev<string>(`getComputedStyle(document.querySelector("${TEXT}"), "::highlight(rbf-command)").color`), /^oklch\(0\.5688 /, "violet");
		if (text.endsWith("prices"))
			for (const dark of [false, true]) {
				await page.dark(dark);
				await pause(200);
				await page.snap(`18-command-${dark ? "dark" : "light"}`);
			}
		await page.dark(false);
		await page.clear();
	}
	assert.deepEqual(await colored(), [], "an empty box");
	await page.type("/compact");
	await page.key("Backspace");
	await pause(150);
	assert.deepEqual(await colored(), [], "one letter less");
	await page.clear();

	// As he does it: from the list. The text stays plain.
	await page.type("/com");
	await page.rows("both kinds", "compact", "design-feat-comms");
	const named = (row: string) => page.ev<string>(`getComputedStyle(document.querySelector('[data-suggestion="${row}"] > span')).color`);
	assert.match(await named("compact"), /^oklch\(0\.5688 /, "the command, in violet");
	assert.equal(await named("design-feat-comms"), "rgb(42, 101, 129)", "a skill, in blue");
	await page.snap("18-command-list");
	await page.type("p");
	await page.rows("compact", "compact");
	await page.key("Enter");
	await pause(250);
	assert.deepEqual([await colored(), (await page.text()).trim()], [["/compact"], "/compact"]);

	// For someone who can't run it, it's only words.
	const other = await openPage(engine, world, await world.join(`Sam ${engine}`, "participant"));
	try {
		await other.chat(await world.chat(`Shared ${engine}`));
		await other.type("/compact");
		await pause(400);
		assert.deepEqual(await other.ev(`[...(CSS.highlights.get("rbf-command") ?? [])].length`), 0);
	} finally {
		await other.close();
	}
});

scenario("4 plus", async (page, engine) => {
	const file = join(await mkdtemp(join(tmpdir(), "files-")), "prices.txt");
	await writeFile(file, "Monthly 12\n");
	await page.chat(await page.world.chat(`Prices ${engine}`));
	const open = async () => {
		await page.press(PLUS);
		await page.wait(`document.querySelector("[data-rbf-menu]")`, "the menu");
		await pause(200);
	};
	const cursorIsBack = async (after: string) => {
		await page.wait(`!document.querySelector("[data-rbf-menu]") && document.activeElement?.matches("[data-message]")`, `the cursor in his words after ${after}`);
		await page.type("k");
		const text = await page.text();
		assert.ok(text.trimEnd().endsWith("k"), `${after}: a letter lands in the box: ${JSON.stringify(text)}`);
	};
	await open();
	assert.deepEqual(
		await page.ev(`[...document.querySelectorAll("[data-rbf-menu] [role=menuitem]")].map((e) => [...e.querySelectorAll(":scope > span")].map((s) => s.textContent).filter(Boolean).concat(e.getAttribute("aria-disabled") === "true" ? "off" : "works").join(" | "))`),
		["Upload a file | ⌘U | works", "Feature | Coming soon | off"],
	);
	const [box, menu] = [await page.rect(BOX), await page.rect("[data-rbf-menu]")];
	near(menu.width, 284, "the menu's width");
	near(menu.x, box.x, "it starts where the box starts");
	near(box.y - menu.bottom, 8, "8 px over it");
	await page.snap("4-menu");
	for (const row of ["feature"]) {
		await page.press(`[data-rbf-item="${row}"]`);
		await pause(150);
		assert.ok(await page.seen("[data-rbf-menu]"), `${row} is off: the menu stays open`);
	}
	await page.key("Escape");
	await cursorIsBack("Escape");
	await page.clear();

	await page.giveFiles([file]);
	await open();
	await page.press('[data-rbf-item="upload"]');
	await page.wait(`document.querySelector(${JSON.stringify(TEXT)}).textContent.includes("prices.txt")`, "the file in his words");
	await cursorIsBack("a picked file");
	assert.equal(await page.picks(), 1, "Upload a file opens the picker once");
	await page.wait(`!document.querySelector('${BOX} [data-upload]')`, "the file on Roam's side");
	await page.key("Enter");
	await page.answer("prices.txt");
	await page.idle();

	await page.giveFiles([]);
	await page.type("a");
	await page.key("u", { command: true });
	await pause(300);
	assert.equal(await page.picks(), 1, "⌘U opens it once");
	assert.equal(await page.ev(`document.querySelectorAll('${TEXT} u, ${TEXT} [style*="underline"]').length`), 0, "and never underlines");
	await cursorIsBack("a cancelled picker");
	assert.equal(await page.text(), "ak");
});

/** What Enter did with `text`: sent it, picked a skill, or left it. */
async function press(page: Page, text: string, how: { option?: boolean; gap?: number; settle?: number; first?: readonly string[]; ready?: () => Promise<void> } = {}) {
	const was = (await page.answers()).length;
	await page.type(text, how.gap ?? 10);
	await (how.ready?.() ?? pause(how.settle ?? 450));
	for (const key of how.first ?? []) {
		await page.key(key);
		await pause(120);
	}
	await page.key("Enter", { option: how.option ?? false });
	await pause(450);
	const left = await page.text();
	const skill = await page.skill();
	if (left.trim() !== "" || skill !== null) {
		await page.clear();
		return { did: skill === null ? "left" : "picked", left: skill ?? left };
	}
	await page.wait(`document.querySelectorAll("[data-transcript-answer]").length > ${was}`, `an answer to "${text}"`);
	await page.idle();
	return { did: "sent", left: "", got: (await page.answers()).at(-1)!.replace(/^msg=/, "") };
}

const PATH = "look at /Volumes/disk/shop";

scenario(
	"5 enter",
	async (page, engine) => {
		const chat = await page.world.chat(`Paths ${engine}`);
		await page.chat(chat);
		const sent = async (text: string, how?: Parameters<typeof press>[2]) => {
			const did = await press(page, text, how);
			assert.equal(did.did, "sent", `"${text}" ${JSON.stringify(how ?? {})} is sent, not ${JSON.stringify(did)}`);
			assert.ok(did.got!.includes(text), `"${text}" arrives: ${did.got}`);
		};
		const picked = async (text: string, name: string, how?: Parameters<typeof press>[2]) => assert.deepEqual(await press(page, text, how), { did: "picked", left: name }, text);
		await sent(PATH, { gap: 0, settle: 0 });
		await sent(PATH);
		await sent("/Volumes/disk/shop");
		await sent("ask about /zzzz");
		const template = await press(page, "/greet");
		assert.ok(template.got?.includes("TEMPLATE_5510"), `a prompt template typed by hand: ${JSON.stringify(template)}`);
		await sent("run /check-prices /Volumes/x");
		await sent("look in /tmp/");
		await sent("look in /tmp", { first: ["Escape"] });
		await sent("look in /tmp", { option: true });
		await sent(PATH, { option: true });
		await picked("please run /check", "check-prices");
		await picked("please run /check", "check-prices", { gap: 0, settle: 0 });
		await picked("look in /tmp", "use-external-tmp");
		await page.type("please run /e");
		await page.rows("skills", "eng-test-cases");
		const [, second] = (await page.list()).rows;
		await page.clear();
		await picked("please run /e", second!, { first: ["ArrowDown"] });

		// The skills never answer, so the list keeps saying it's searching.
		await page.ev("window.testStall = true");
		for (const option of [false, true]) {
			// In one go: letter by letter, Roam keeps showing what it found for "/".
			await page.ev(`document.execCommand("insertText", false, "run /chzz")`);
			const { did, left } = await press(page, "", { option, ready: () => page.says(ROAM_WORDS.searching) });
			// Roam adds a line then, with our box and without.
			assert.deepEqual([did, left.trimEnd()], ["left", "run /chzz"], "a list that still searches");
		}
		await page.ev(`document.execCommand("insertText", false, "look at /Volumes/shop")`);
		assert.equal((await press(page, "", { ready: () => page.says(ROAM_WORDS.searching) })).did, "sent", "a path is sent, whatever the list says");
		await page.ev("window.testStall = false");

		// As after a Roam update that hides the list from us.
		await page.type("please run /check");
		await page.rows("skills", "check-prices");
		await page.ev(`document.querySelector(${JSON.stringify(TEXT)}).removeAttribute("aria-controls")`);
		await page.key("Enter");
		await pause(300);
		assert.equal(await page.skill(), "check-prices", "a list we can't find: Enter still picks");
		await page.clear();
		await page.type("please run /check");
		await page.rows("skills", "check-prices");
		await page.ev(`document.querySelector(${JSON.stringify(TEXT)}).removeAttribute("aria-controls")`);
		await page.key("Enter", { command: true });
		await pause(300);
		assert.equal((await page.text()).trimEnd(), "please run /check", "and ⌘Enter sends nothing half typed");
		await page.clear();

		await page.type("SLOW4 go");
		await page.key("Enter");
		await page.working();
		await page.type("one /Volumes/a/b");
		await pause(300);
		await page.key("Enter");
		await pause(200);
		await page.type("two /Volumes/c/d");
		await pause(300);
		await page.key("Enter", { option: true });
		await page.wait(`document.querySelectorAll("[data-transcript-note]").length === 2`, "two waiting messages");
		assert.deepEqual(await page.waitingWords(), ["at its next step", "when it's done"]);
		await page.idle();
		await page.type("a /Volumes/x");
		await pause(300);
		await page.key("Enter", { shift: true });
		await page.type("b");
		assert.equal(await page.text(), "a /Volumes/x\nb", "Shift+Enter adds a line");
	},
	async () =>
		startWorld({
			plugins: [await copyPlugin(undefined, (file, text) => (file === "web.tsx" ? swap(text, "report({ query, items, done: known });", "report({ query, items, done: known && !(window as any).testStall });") : text))],
		}),
);

it("5 enter leaves the @ list as Roam has it", async () => {
	const seen: Record<string, Record<string, unknown>> = {};
	await Promise.all(
		(["ours", "stock"] as const).map(async (which) => {
			const world = await startWorld({ plugins: which === "ours" ? [await copyPlugin()] : [] });
			try {
				await inBoth(world, async (page, engine) => {
					await page.chat(await world.chat(`At ${engine}`));
					const did: Record<string, unknown> = {};
					for (const option of [false, true]) {
						did[`nobody ${option}`] = await press(page, "ask @nobodyhere", { option, ready: () => page.says("Nothing found") });
						await page.type("see @read");
						await page.rows("a file", "readme.md");
						await page.key("Enter", { option });
						await pause(400);
						did[`file ${option}`] = [await page.text(), await page.ev(`document.querySelector('${BOX} [data-mention-type]')?.dataset.mentionType ?? null`)];
						await page.clear();
					}
					seen[`${engine} ${which}`] = did;
				});
			} finally {
				await world.close();
			}
		}),
	);
	for (const engine of ENGINES) assert.deepEqual(seen[`${engine} ours`], seen[`${engine} stock`], engine);
});

it("5 enter with ⌘ does what it does in Roam alone", async () => {
	const seen: Record<string, Record<string, unknown>> = {};
	await Promise.all(
		(["ours", "stock"] as const).map(async (which) => {
			const world = await startWorld({ plugins: which === "ours" ? [await copyPlugin()] : [] });
			try {
				await inBoth(world, async (page, engine) => {
					const did: Record<string, unknown> = {};
					const press = async (text: string, shift = false) => {
						await page.focus();
						await page.type(text);
						await pause(500);
						if (which === "ours") assert.ok((await page.list()).open, `the "/" list is open over "${text}"`);
						await page.key("Enter", { command: true, shift });
						await pause(1500);
					};
					await page.open(`${world.origin}${world.projectPath}`);
					await page.wait(`document.querySelector("[data-coding-start-composer] ${TEXT}")`, "Roam's start screen");
					await pause(600);
					const at = await page.ev<string>("location.pathname");
					await press("please run /check");
					did["start screen"] = { left: (await page.text()).trimEnd(), stayed: (await page.ev<string>("location.pathname")) === at };
					await page.clear();
					await press("please run /check", true);
					// A letter after it, to see whether the key added a line.
					await page.type("b");
					did["start screen, with ⇧"] = { left: await page.text(), stayed: (await page.ev<string>("location.pathname")) === at };
					await page.clear();

					const mode = () => page.ev<string>(`document.querySelector("[data-composer-chat-mode]").dataset.composerChatMode`);
					const said = () => page.ev<number>(`document.querySelectorAll("[data-transcript-user]").length`);
					for (const now of ["off", "on"]) {
						await page.chat(await world.chat(`Other ${now} ${engine}`));
						await page.wait(`document.querySelector("[data-composer-chat-mode]")`, "Roam's button for talking to people");
						if ((await mode()) !== now) await page.press("[data-composer-chat-mode]");
						await page.wait(`document.querySelector("[data-composer-chat-mode]").dataset.composerChatMode === "${now}"`, `people ${now}`);
						await press("look at /Volumes/disk/shop");
						did[`people ${now}`] = { left: (await page.text()).trimEnd(), said: await said(), answers: (await page.answers()).length };
						await page.idle();
						await press("look at /Volumes/x", true);
						did[`people ${now}, with ⇧`] = { left: (await page.text()).trimEnd(), said: await said(), mode: await mode() };
						await page.clear();
					}
					seen[`${engine} ${which}`] = did;
				});
			} finally {
				await world.close();
			}
		}),
	);
	const roams = {
		"start screen": { left: "please run /check", stayed: true },
		"start screen, with ⇧": { left: "please run /checkb", stayed: true },
		"people off": { left: "", said: 1, answers: 0 },
		"people off, with ⇧": { left: "look at /Volumes/x", said: 1, mode: "on" },
		"people on": { left: "", said: 1, answers: 1 },
		"people on, with ⇧": { left: "look at /Volumes/x", said: 1, mode: "off" },
	};
	for (const engine of ENGINES) for (const which of ["stock", "ours"]) assert.deepEqual(seen[`${engine} ${which}`], roams, `${engine}, ${which}`);
});

scenario("6 send keys", async (page, engine) => {
	await page.chat(await page.world.chat(`Work ${engine}`));
	const keys = () => page.ev<string[]>(`[...document.querySelectorAll("${KEYS} > span")].map((e) => e.textContent)`);
	await page.type("a");
	await pause(200);
	assert.deepEqual(await keys(), [], "no agent at work: no words");
	await page.clear();
	await page.type("SLOW6 go");
	await page.key("Enter");
	await page.working();
	await pause(200);
	assert.deepEqual(await keys(), [], "an empty box: no words");
	await page.type("b");
	await page.wait(`document.querySelector("${KEYS}")`, "the two keys");
	assert.deepEqual(await keys(), ["↵ at its next step", "⌥↵ when it's done"]);
	assert.ok(await page.seen("[data-composer-send]"));
	await page.snap("6-keys");
	await page.key("Backspace");
	await page.wait(`!document.querySelector("${KEYS}") && document.querySelector("[data-composer-stop]")`, "Stop, and no words");
	await page.type("wait");
	await page.key("Enter", { option: true });
	await page.wait(`document.querySelectorAll("[data-transcript-note]").length === 1`, "a waiting message");
	await page.type("next");
	await page.key("Enter");
	await page.wait(`document.querySelectorAll("[data-transcript-note]").length === 2`, "two waiting messages");
	assert.deepEqual((await page.waitingWords()).sort(), ["at its next step", "when it's done"]);
	await page.press(`[data-transcript-action="edit"]`);
	await page.wait(`["wait", "next"].includes(document.querySelector(${JSON.stringify(TEXT)}).innerText.trim())`, "Edit puts its words in the box");
	await page.wait(`!document.querySelector("${KEYS}")`, "no words once the agent is done", 20_000);
	assert.ok(["wait", "next"].includes((await page.text()).trim()), "and what he typed stays");
	await page.clear();

	const chat = await page.world.chat(`Busy ${engine}`);
	await page.chat(chat);
	await page.type("SLOW9 go");
	await page.key("Enter");
	await page.working();
	await page.chat(chat);
	await page.type("b");
	await page.wait(`document.querySelector("${KEYS}")`, "the two keys in a chat opened while its agent works", 3000);
});

/** Tom's other plugins, as test.sh found them. */
async function others() {
	const root = process.env.OTHERS!;
	return (await readdir(root)).map((name) => join(root, name));
}

scenario(
	"7 keeps",
	async (page, engine) => {
		const { world } = page;
		const [chat, second] = [await world.chat(`Keeps ${engine}`), await world.chat(`Second ${engine}`)];
		await page.chat(chat);
		const words = () => page.ev<string>(`document.querySelector(${JSON.stringify(TEXT)}).innerText`);

		await page.type("a draft /Volumes/x");
		await pause(600);
		await page.press(`a[href*="${second.session}"]`);
		await page.wait(`location.pathname.includes("${second.session}") && document.querySelector(${JSON.stringify(TEXT)})?.hasAttribute("data-empty")`, "the other chat's empty box");
		await page.press(`a[href*="${chat.session}"]`);
		await page.wait(`location.pathname.includes("${chat.session}") && document.querySelector(${JSON.stringify(TEXT)})?.innerText.includes("a draft")`, "the draft, after another chat");
		await page.chat(chat);
		assert.ok((await words()).includes("a draft /Volumes/x"), "the draft, after a reload");
		await page.clear();

		const give = (how: "paste" | "drop", name: string, text?: string) =>
			page.ev(`(() => {
				const data = new DataTransfer();
				${text === undefined ? `data.items.add(new File(["Monthly 12"], ${JSON.stringify(name)}, { type: "text/plain" }));` : `data.setData("text/plain", ${JSON.stringify(text)});`}
				const e = document.querySelector(${JSON.stringify(TEXT)});
				const init = { bubbles: true, cancelable: true, composed: true };
				if (${JSON.stringify(how)} === "paste") {
					const event = new ClipboardEvent("paste", { ...init, clipboardData: data });
					if (event.clipboardData !== data) Object.defineProperty(event, "clipboardData", { value: data });
					e.dispatchEvent(event);
				} else for (const type of ["dragenter", "dragover", "drop"]) {
					const event = new DragEvent(type, { ...init, dataTransfer: data });
					if (event.dataTransfer !== data) Object.defineProperty(event, "dataTransfer", { value: data });
					e.dispatchEvent(event);
				}
				return true;
			})()`);
		const chips = `[...document.querySelectorAll('${BOX} [data-chip-id]')].map((e) => e.textContent).join("|")`;
		await give("paste", "pasted.txt");
		await page.wait(`${chips}.includes("pasted.txt")`, "a pasted file's chip");
		await give("drop", "dropped.txt");
		await page.wait(`${chips}.includes("dropped.txt")`, "a dropped file's chip");
		await give("paste", "", Array.from({ length: 15 }, (_, i) => `line ${i}`).join("\n"));
		await page.wait(`document.querySelector('${BOX} [data-chip-kind="paste"]')`, "a long paste's chip");
		await page.clear();

		await page.type("café ąść 日本語");
		assert.equal((await words()).replace(/\n$/, ""), "café ąść 日本語");
		for (const unfinished of ["isComposing: true", "keyCode: 229"]) {
			await page.ev(`document.querySelector(${JSON.stringify(TEXT)}).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ${unfinished} }))`);
			await pause(200);
			assert.ok((await words()).includes("café"), `Enter with ${unfinished} sends nothing`);
		}
		await page.type(" /zzz");
		await page.says("Nothing found");
		for (const unfinished of ["isComposing: true", "keyCode: 229"])
			assert.ok(await page.ev(`(() => { const e = document.querySelector(${JSON.stringify(TEXT)}); e.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ${unfinished} })); return e.hasAttribute("data-popup-open"); })()`), `our rule leaves Enter with ${unfinished} alone`);
		await page.clear();

		await page.type("run /check");
		await page.rows("skills", "check-prices");
		await page.key("Enter");
		await page.wait(`document.querySelector('${BOX} [data-mention-type="pi.prompt.skill"]')`, "a picked skill");
		await page.key("z", { command: true });
		await page.wait(`!document.querySelector('${BOX} [data-mention-type="pi.prompt.skill"]')`, "⌘Z takes it back");
		await page.clear();

		await page.type("quote this");
		await page.key("Enter");
		await page.answer("quote this");
		await page.idle();
		await page.wait(`document.querySelector("[data-transcript-quote]")`, "Roam's Quote");
		await page.ev(`document.querySelector("[data-transcript-quote]").click()`);
		await page.wait(`document.querySelector(${JSON.stringify(TEXT)}).innerText.includes("> quote this")`, "Roam's own quote, in the box");
		await page.clear();

		await page.press("[data-providers-model-trigger]");
		await page.wait(`document.querySelector('[data-providers-model="long"]')`, "the models");
		await page.press('[data-providers-model="long"]');
		await page.wait(`document.querySelector("${FOOT}").innerText.includes(${JSON.stringify(LONG.name.slice(0, 12))})`, "the picked model's name");
		const picked = await world.withAgent(chat.session, async (agent, ctx) => {
			const watched = await agent.settings.watch(ctx);
			await watched.stop();
			return watched.value.rows.find(({ conversation }: { conversation: string }) => conversation === ROOT_MAIN)?.model?.model as string;
		});
		assert.equal(picked, LONG.id, "Roam's server has the picked model");
		await page.focus();
		await page.type("HELPER please");
		await page.key("Enter");
		await page.wait(`document.querySelector("[data-subagents-summary]")`, "Roam's own chip for helpers, over the box", 25_000);
		await page.idle();
		assert.ok((await page.rect("[data-subagents-summary]")).bottom <= (await page.rect(BOX)).y, "the chip stands over the box");
		assert.ok(await page.seen("[data-subagents-summary]"));

		// A helper's own chat, beside this one: its box says who gets the message, and its list stands over it.
		const helper = await world.withAgent(chat.session, async (agent, ctx) => {
			const watched = await agent.subagents.watch(ctx);
			const [row] = watched.value.rows;
			await watched.stop();
			return row.conversation as string;
		});
		await page.open(`${world.origin}${chat.path}/-/~side/pi.subagents.pane/${helper}`);
		const theirs = `document.querySelector('[data-message][aria-placeholder="Message price-helper…"]')`;
		await page.wait(theirs, "the helper's box, with Roam's own hint");
		await pause(500);
		assert.equal(await page.ev(`Math.round(${theirs}.closest("${BOX}").getBoundingClientRect().height)`), 50);
		await page.ev(`${theirs}.focus()`);
		await page.type("run /check");
		await page.rows("skills", "check-prices");
		await pause(300);
		assert.ok(await page.ev(`(() => { const a = ${theirs}.closest("${BOX}").getBoundingClientRect(), b = document.querySelector("${LIST}").getBoundingClientRect(); return Math.abs(a.left - b.left) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.top - 8 - b.bottom) < 1; })()`), "the list stands over the helper's box");
		await page.snap("7-helper");
		await page.type(" /Volumes/x");
		await page.key("Enter");
		await page.answer("/Volumes/x");
		await world.withAgent(chat.session, (agent, ctx) => agent.archiveAgent({ conversation: helper, archived: true }, ctx));
		await page.wait(`document.querySelector("[data-composer-state]")`, "Roam says a message restores the helper");
		await page.ev(`${theirs}.focus()`);
		await page.type("wake up");
		await page.key("Enter");
		await page.answer("wake up");
		await page.wait(`!document.querySelector("[data-composer-state]")`, "the helper is back");
	},
	async () => startWorld({ plugins: [await copyPlugin(), ...(await others())] }),
);

scenario("7 keeps a chat with people", async (page, engine) => {
	const { world } = page;
	await world.join(`Sam ${engine}`, "participant");
	await page.chat(await world.chat(`Shared ${engine}`));
	const mode = "[data-composer-chat-mode]";
	await page.wait(`document.querySelector("${mode}")`, "Roam's button for talking to people");
	assert.ok(await page.seen(mode));
	await page.press(mode);
	await page.wait(`document.querySelector("${mode}").dataset.composerChatMode === "on"`, "on");
	assert.match(await page.ev<string>(`document.querySelector(${JSON.stringify(TEXT)}).getAttribute("aria-placeholder")`), /^Message the people here/, "Roam's own hint for people");
	await page.focus();
	await page.type("hello people");
	await page.key("Enter");
	await page.wait(`[...document.querySelectorAll("[data-transcript-user]")].some((e) => e.textContent.includes("hello people"))`, "the message to people");
	await pause(1200);
	assert.deepEqual(await page.answers(), [], "no agent answers it");
});

scenario("8 narrow and start", async (page, engine) => {
	const { world } = page;
	await page.chat(await world.chat(`Narrow ${engine}`, LONG));
	const line = async (what: string) => {
		const { height: tall, right, over } = await page.ev<{ height: number; right: number; over: string[] }>(`(() => {
			const foot = document.querySelector("${FOOT}"), box = document.querySelector("${BOX}").getBoundingClientRect(), r = foot.getBoundingClientRect();
			const over = [...foot.querySelectorAll("*")].filter((e) => e.checkVisibility()).filter((e) => { const q = e.getBoundingClientRect(); return q.width > 2 && (q.right > box.right + 9 || q.left < box.left - 9 || q.top < r.top - 4 || q.bottom > r.bottom + 4); }).map((e) => e.outerHTML.slice(0, 90));
			return { height: r.height, right: r.right, over };
		})()`);
		assert.ok(tall <= 26, `${what}: the line under the box is ${tall} px tall`);
		assert.deepEqual(over, [], `${what}: nothing runs over`);
		assert.ok(right > 0);
	};
	const shown = async () => Promise.all(['[data-figure="context"]', "[data-providers-model-trigger]"].map((part) => page.seen(`${FOOT} ${part}`)));
	for (const width of [660, 640, 459, 376]) {
		await page.boxWidth(width);
		await line(`${width} px`);
		assert.deepEqual(await shown(), [true, true], `${width} px: the bar and the model`);
		await page.snap(`8-${width}`);
	}
	await page.focus();
	await page.type("SLOW15 go");
	await page.key("Enter");
	await page.working();
	await page.type("x");
	await page.wait(`document.querySelector("${KEYS}")`, "the two keys");
	for (const width of [660, 640, 459, 376]) {
		await page.boxWidth(width);
		await page.wait(`document.querySelector("${KEYS}")`, "the two keys");
		await line(`${width} px, with the two keys`);
		assert.deepEqual(await shown(), width < 460 ? [false, false] : [true, true], `${width} px, with the two keys`);
		await page.snap(`8-${width}-keys`);
	}

	await page.size(1280, 900);
	await page.open(`${world.origin}${world.projectPath}`);
	await page.wait(`document.querySelector("[data-coding-start-composer] ${TEXT}")`, "Roam's start screen");
	await pause(600);
	near(await height(page), 50, "the box on the start screen");
	assert.ok(await page.seen(PLUS));
	assert.equal(await page.seen(KEYS), false);
	const [foot, model] = [await page.rect(FOOT), await page.rect(`${FOOT} [data-providers-picker]`)];
	assert.ok(foot.right - model.right < 220 && model.x > foot.x + foot.width / 2, "the model is on the right");
	await line("the start screen");
	await page.snap("8-start");
	const file = join(await mkdtemp(join(tmpdir(), "files-")), "start.txt");
	await writeFile(file, "Monthly 12\n");
	await page.giveFiles([file]);
	await page.focus();
	await page.key("u", { command: true });
	await page.wait(`document.querySelector(${JSON.stringify(TEXT)}).textContent.includes("start.txt")`, "a file before a chat exists");
	await page.type(" look at /Volumes/disk/shop");
	await pause(400);
	await page.key("Enter");
	await page.answer("/Volumes/disk/shop", 30_000);
	await page.answer("start.txt");
});

/** Each value of the design language as the brief names it, and the property that shows it. */
async function tokens() {
	const all = JSON.parse(await readFile(process.env.TOKENS!, "utf8"));
	const at = (path: string) => path.split(".").reduce((node, key) => node[key], all);
	const shadow = (parts: any[]) => parts.map(({ color, offsetX, offsetY, blur }) => `${offsetX} ${offsetY} ${blur} ${color}`).join(", ");
	return (path: string, dark: boolean): string => {
		const node = at(path);
		const { $value: value, $type: type } = node.$value === undefined ? node[dark ? "dark" : "light"] : node;
		if (type === "shadow") return shadow(value);
		if (type === "fontFamily") return value.join(", ");
		if (type === "typography") return `${value.fontWeight} ${value.fontSize}/${value.lineHeight}`;
		return value;
	};
}

scenario("9 look", async (page, engine) => {
	const token = await tokens();
	await page.chat(await page.world.chat(`Look ${engine}`));
	/** `value` as this engine writes it. */
	const asCss = (property: string, value: string) => page.ev<string>(`(() => { const e = document.body.appendChild(document.createElement("div")); e.style.setProperty(${JSON.stringify(property)}, ${JSON.stringify(value)}); const v = getComputedStyle(e).getPropertyValue(${JSON.stringify(property)}); e.remove(); return v; })()`);
	for (const dark of [false, true]) {
		const scheme = dark ? "dark" : "light";
		await page.dark(dark);
		await pause(300);
		const is = async (selector: string, property: string, path: string, pseudo?: string) => {
			const want = token(path, dark);
			const got = (await page.css(selector, [property], pseudo))[property];
			if (path.startsWith("type.")) {
				const [weight, size] = want.split(" ") as [string, string];
				const font = await page.css(selector, ["font-weight", "font-size", "line-height", "font-family"]);
				assert.deepEqual([font["font-weight"], `${font["font-size"]}/${font["line-height"]}`, font["font-family"].replaceAll('"', "")], [weight, size, token("font.text", dark)], `${scheme} ${selector}: ${path}`);
			} else assert.equal(got, await asCss(property, want), `${scheme} ${selector} ${property}: ${path}`);
		};
		await page.clear();
		await is(BOX, "background-color", "page.float");
		await is(BOX, "border-top-color", "line.box");
		await is(BOX, "border-top-left-radius", "round.box");
		await is(BOX, "box-shadow", "shadow.box");
		await is(TEXT, "font", "type.read");
		await is(TEXT, "color", "text.main");
		await is(TEXT, "color", "text.soft", "::before");
		await is(FOOT, "font", "type.note");
		await is(FOOT, "color", "text.soft");
		await is(`${FOOT} [data-providers-model-trigger]`, "font", "type.note");
		await is(`${FOOT} [data-providers-model-trigger]`, "color", "text.soft");
		await is(`${FOOT} [data-figure="cost"]`, "font", "type.note");
		await is(PLUS, "color", "text.soft");
		await is(PLUS, "width", "size.icon");
		await is(PLUS, "border-top-left-radius", "round.icon");
		assert.equal((await page.css(`${PLUS} > svg`, ["width"])).width, "18px");
		near(await height(page), Number.parseInt(token("size.box", dark)), "size.box");

		await page.type("run /");
		await page.rows("skills", "check-prices");
		const row = `${LIST} [data-suggestion="check-prices"]`;
		await is(LIST, "background-color", "page.float");
		await is(LIST, "border-top-left-radius", "round.part");
		await is(LIST, "box-shadow", "shadow.float");
		await is(row, "height", "size.row");
		await is(row, "font", "type.row");
		await is(row, "background-color", "fill.soft");
		await is(`${row} > span`, "color", "text.link");
		await is(`${row} > span + span`, "color", "text.soft");
		await is(`${row} > span + span`, "font", "type.note");
		assert.equal(await page.seen(`${row} > svg`), false, "no icon beside a skill");
		await page.snap(`9-${scheme}`);
		const places = await page.ev<number[]>(`[...document.querySelectorAll("${LIST} [data-suggestion] > span + span")].map((e) => Math.round(e.getBoundingClientRect().left))`);
		assert.equal(new Set(places).size, 1, "what each skill does is lined up");
		assert.ok((await page.rect(LIST)).height <= Number.parseInt(token("size.skillsMost", dark)));
		await page.clear();

		await page.type("go");
		await page.point(5, 5);
		await pause(250);
		await is("[data-composer-send]", "background-color", "fill.main", "::before");
		assert.equal((await page.css("[data-composer-send]", ["color"])).color, "rgb(255, 255, 255)", "a white arrow");
		await is("[data-composer-send]", "width", "size.icon");

		await page.press(PLUS);
		await page.wait(`document.querySelector("[data-rbf-menu]")`, "the menu");
		await pause(300);
		await is(PLUS, "background-color", "fill.press", "::before");
		await is("[data-rbf-menu]", "background-color", "page.float");
		await is("[data-rbf-menu]", "box-shadow", "shadow.float");
		await is("[data-rbf-menu]", "width", "size.menu");
		await is("[data-rbf-menu]", "border-top-left-radius", "round.part");
		await is('[data-rbf-item="upload"]', "height", "size.row");
		await is('[data-rbf-item="upload"]', "font", "type.row");
		await is('[data-rbf-item="upload"]', "color", "text.main");
		await is('[data-rbf-item="upload"] > :last-child > *', "font", "type.note");
		await is('[data-rbf-item="upload"] > :last-child > *', "color", "text.soft");
		const icons = await page.ev<string[]>(`[...document.querySelectorAll("${PLUS} > svg, [data-rbf-menu] svg")].map((e) => [getComputedStyle(e).width, e.getAttribute("viewBox"), getComputedStyle(e.firstElementChild).strokeWidth, getComputedStyle(e).fill].join(" | "))`);
		assert.deepEqual(icons, Array(3).fill("18px | 0 0 24 24 | 1.5px | none"), "the + and the two rows: icons of one set, 18 px, with the same line");
		await page.snap(`9-${scheme}-menu`);
		await page.key("Escape");
		await pause(200);

		await page.clear();
		await page.type("SLOW2 x");
		await page.key("Enter");
		await page.working();
		await page.point(5, 5);
		await pause(200);
		await is("[data-composer-stop]", "background-color", "fill.soft", "::before");
		await is("[data-composer-stop]", "color", "text.main");
		await page.type("y");
		await page.wait(`document.querySelector("${KEYS}")`, "the two keys");
		await is(KEYS, "color", "text.soft");
		await is(KEYS, "font", "type.note");
		await page.idle();
	}
	await page.dark(false);
	await page.clear();
	await page.boxWidth(440);
	await page.type("run /");
	await page.rows("skills", "check-prices");
	const [name, does] = [await page.rect(`${LIST} [data-suggestion="check-prices"] > span`), await page.rect(`${LIST} [data-suggestion="check-prices"] > span + span`)];
	assert.ok(does.y > name.y + 10 && Math.abs(does.x - name.x) < 1, "in a narrow box, what a skill does is under its name");
	near((await page.rect(`${LIST} [data-suggestion="check-prices"]`)).height, 46, "in a taller row");
	await page.snap("9-narrow");
});

/** Every element outside the box, by its place in the page, with how it's drawn. Sizes and places differ, as the box is lower. */
const DRAWN = `(() => {
	const ours = "[data-composer], [data-suggestions], [data-rbf-menu], [data-mention-type='pi.prompt.skill'], [data-mention-copy], [data-transcript-note]";
	const moves = /^(-|width|height|inline-size|block-size|top|left|right|bottom|inset|transform|perspective|min-|max-|cursor|animation|transition|view-|timeline)/;
	const seen = {};
	const walk = (element, path) => {
		if (element.matches(ours) || element.tagName === "SCRIPT" || element.tagName === "STYLE") return;
		const style = getComputedStyle(element);
		const of = {};
		for (const name of style) if (!moves.test(name)) of[name] = style.getPropertyValue(name);
		seen[path] = of;
		// A chat goes by its name: the list has the newest first, and two browsers write in it at once.
		const chat = (one) => { const names = one.tagName === "LI" ? one.querySelectorAll("[data-coding-row-name]") : []; return names.length === 1 ? names[0].textContent.trim() : undefined; };
		[...element.children].forEach((child, i) => walk(child, path + ">" + child.tagName.toLowerCase() + (chat(child) ?? i)));
	};
	walk(document.body, "body");
	return seen;
})()`;

it("9 look changes nothing outside the box", async () => {
	const drawn: Record<string, Record<string, Record<string, string>>> = {};
	const line: Record<string, unknown> = {};
	await Promise.all(
		(["ours", "stock"] as const).map(async (which) => {
			const world = await startWorld({ plugins: which === "ours" ? [await copyPlugin()] : [] });
			try {
				await inBoth(world, async (page, engine) => {
					await page.chat(await world.chat(`Same ${engine}`));
					await page.type("hello there");
					await page.key("Enter");
					await page.answer("hello there");
					await page.idle();
					await page.point(5, 895);
					await pause(1500);
					line[`${engine} ${which}`] = await page.ev(`[...document.querySelectorAll("${FOOT} button")].map((e) => [e.getAttribute("aria-label"), e.dataset.figure ?? e.innerText.trim()].join(" | ")).sort()`);
					for (const dark of [false, true]) {
						await page.dark(dark);
						await pause(400);
						drawn[`${engine} ${dark} ${which}`] = await page.ev(DRAWN);
					}
				});
			} finally {
				await world.close();
			}
		}),
	);
	for (const engine of ENGINES) {
		assert.ok((line[`${engine} stock`] as string[]).length >= 5);
		assert.deepEqual(line[`${engine} ours`], line[`${engine} stock`], "the computer icon, the bar, the figures and the model say the same");
	}
	for (const engine of ENGINES)
		for (const dark of [false, true]) {
			const [ours, stock] = [drawn[`${engine} ${dark} ours`]!, drawn[`${engine} ${dark} stock`]!];
			assert.ok(Object.keys(stock).length > 60, "there's a page to compare");
			assert.deepEqual(Object.keys(ours).sort(), Object.keys(stock).sort(), `${engine}: the same parts`);
			const different = Object.keys(stock).flatMap((path) => Object.keys(stock[path]!).filter((name) => stock[path]![name] !== ours[path]![name]).map((name) => `${path} ${name}: ${stock[path]![name]} → ${ours[path]![name]}`));
			assert.deepEqual(different.slice(0, 10), [], `${engine}, ${dark ? "dark" : "light"}`);
		}
});

it("10 leans on", async () => {
	const [ours, stock] = await Promise.all([startWorld({ plugins: [await copyPlugin()] }), startWorld({ plugins: [] })]);
	try {
		await inBoth(ours, async (page, engine) => {
			await page.open(`${ours.origin}${(await ours.chat(`Leans ${engine}`)).path}`);
			await page.wait(`document.querySelector(${JSON.stringify(TEXT)})`, "the box");
			await pause(500);
			await page.focus();
			assert.ok(await page.ev(`document.querySelector("${BOX}").firstElementChild.contains(document.querySelector("${TEXT}"))`), "the box's first part holds his words");
			assert.ok(await page.ev(`document.querySelector("${BOX}").lastElementChild.matches("div") && document.querySelector("${BOX}").lastElementChild.contains(document.querySelector("[data-composer-send]"))`), "its last part holds Send");
			assert.ok(await page.ev(`document.querySelector("${BOX}").closest("[data-attach-drop]")?.querySelector("[data-transcript]") != null`), "one part of the page holds a chat's messages and its box");
			assert.ok(await page.ev(`document.querySelector('[data-composer-footer] [data-composer-figures] [data-figure="context"] [aria-valuenow]') !== null && document.querySelector('[data-composer-footer] [data-figure="context"] [data-figure-value]') !== null`), "the bar under the box, with its number");
			assert.ok(await page.ev(`document.querySelector("[data-composer-footer]").closest("[data-composer]")?.querySelector("${BOX}") != null && document.querySelector('[data-composer-footer] [data-figure="cost"]') !== null && document.querySelector("[data-rbf-location] button") !== null`), "one part of the page holds a box and the line under it, with the cost and the computer icon");
			assert.equal((await press(page, "/zzz")).did, "sent", "with the box, /zzz is sent");
			await page.type("run /check");
			await page.rows("skills", "check-prices");
			if (engine === "chrome") {
				// Chrome says this now and then, on good code too. It must not count.
				await page.ev(`dispatchEvent(new ErrorEvent("error", { message: "ResizeObserver loop completed with undelivered notifications." }))`);
				const said = await page.errors();
				assert.equal(said.length, EXPECTED.length, `what the page reports: ${said.join(" · ")}`);
				for (const part of EXPECTED) assert.ok(said.some((words) => words.includes(`composer part ${part} triggers on "/"`)), `${part}: ${said.join(" · ")}`);
			}
			assert.ok(await page.ev(`!!document.getElementById(document.querySelector("${TEXT}").getAttribute("aria-controls"))`), "his words name the open list");
			await page.clear();
		});
		await inBoth(stock, async (page, engine) => {
			await page.chat(await stock.chat(`Leans ${engine}`));
			assert.equal((await press(page, "/zzz")).did, "left", "without it, Roam still leaves Enter to an open list");
			await page.type("/");
			await page.wait(`document.querySelector("${LIST}")`, "Roam's own list");
		});
	} finally {
		await Promise.all([ours.close(), stock.close()]);
	}
	// Roam's own entries under "/", by its source: one more, and ours would hide it without a word.
	const plugins = join(process.env.PI_ROAM_APP!, "Contents/Resources/runtime/pi-roam/node_modules/@earendil-works/pi-roam/plugins");
	assert.match(await readFile(join(plugins, "things/error-line.tsx"), "utf8"), /data-error-line=""/, "why Roam refused a move");
	const found: string[] = [];
	for (const file of await readdir(plugins, { recursive: true })) {
		if (!/\.tsx?$/.test(file)) continue;
		const text = await readFile(join(plugins, file), "utf8");
		for (const [, part] of text.matchAll(/composerPart\(self, \{\s*slot: "suggestions",\s*part: (\w+\.id\("[\w-]+"\)),\s*trigger: \{ character: "\/"/g)) found.push(`${file}: ${part}`);
	}
	assert.deepEqual(found.sort(), ['prompt/template-completion.tsx: promptPlugin.id("templates")', 'transcript/compact-completion.tsx: transcriptPlugin.id("commands")'], `Roam's own under "/": ${EXPECTED.join(", ")}`);
});

it("11 typing", { skip: ENGINES.includes("webkit") ? false : "only Apple's engine is measured" }, async () => {
	const [ours, stock] = await Promise.all([startWorld({ plugins: [await copyPlugin(), join(HERE, "list")] }), startWorld({ plugins: [] })]);
	try {
		const pages = await Promise.all([ours, stock].map((world) => openPage("webkit", world)));
		await Promise.all(
			pages.map(async (page) => {
				await page.chat(await page.world.chat("Typing"));
				if (page.world === ours) await page.wait(`document.querySelector("[data-rbf-where]")`, "the button under the box");
				for (let i = 0; i < 45; i++) {
					await page.type(`turn ${i} with **some** words`, 0);
					await page.key("Enter");
					await page.answer(`turn ${i} with`);
				}
				await page.idle();
			}),
		);
		/** For each of 80 letters: how long the page was busy with it, and how long until it showed. */
		const measure = async (page: Page) => {
			// Letters typed just before are still being drawn.
			await pause(400);
			await page.ev(`(() => {
				window.testTimes = { busy: [], shown: [] };
				const text = document.querySelector("${TEXT}");
				const after = (from, into) => { const c = new MessageChannel(); c.port1.onmessage = () => window.testTimes[into].push(performance.now() - from); c.port2.postMessage(0); };
				// From the press itself: our own key handler runs before this one. Showing waits for the next frame, which hides up to 16 ms of work.
				window.testType ??= document.addEventListener("keydown", (event) => { if (event.key.length !== 1) return; const from = event.timeStamp; after(from, "busy"); requestAnimationFrame(() => after(from, "shown")); }, true) ?? true;
				text.focus();
			})()`);
			await page.type("a steady line of words to time ".repeat(3).slice(0, 80), 25);
			await pause(200);
			const times = await page.ev<{ busy: number[]; shown: number[] }>("window.testTimes");
			assert.deepEqual([times.busy.length, times.shown.length], [80, 80]);
			await page.clear();
			return times;
		};
		const at = (times: number[], part: number) => times.sort((a, b) => a - b)[Math.floor(times.length * part)]!;
		for (const writing of [false, true]) {
			// In turns, and three times each: one slow moment on this Mac then can't decide it.
			const all = pages.map(() => ({ busy: [] as number[], shown: [] as number[] }));
			for (let round = 0; round < 3; round++)
				for (const [i, page] of pages.entries()) {
					if (writing) {
						await page.type("TALK8 go", 0);
						await page.key("Enter");
						await page.working();
					}
					const { busy, shown } = await measure(page);
					all[i]!.busy.push(...busy);
					all[i]!.shown.push(...shown);
					if (writing) await page.idle();
				}
			const slow: string[] = [];
			for (const what of ["busy", "shown"] as const)
				for (const part of [0.5, 0.95]) {
					const [mine, roams] = all.map((times) => at(times[what], part)) as [number, number];
					const line = `typing${writing ? ", while an agent writes" : ""}, ${what}, ${part * 100}%: ${mine.toFixed(1)} ms, Roam's own ${roams.toFixed(1)} ms`;
					console.log(line);
					if (mine - roams > 3) slow.push(line);
				}
			assert.deepEqual(slow, []);
		}
		await Promise.all(pages.map((page) => page.close()));
	} finally {
		await Promise.all([ours.close(), stock.close()]);
	}
});

scenario("12 keys", async (page, engine) => {
	await page.chat(await page.world.chat(`Keys ${engine}`));
	await page.type("go");
	const stops: { name: string; width: number; height: number; seen: boolean; ring: string }[] = [];
	for (let i = 0; i < 9; i++) {
		await page.key("Tab");
		await pause(90);
		const stop = await page.ev<(typeof stops)[number] | null>(`(() => {
			const e = document.activeElement;
			if (!e || !document.querySelector("[data-composer]").contains(e)) return null;
			const r = e.getBoundingClientRect(), s = getComputedStyle(e);
			return { name: (e.getAttribute("aria-label") ?? e.textContent).trim().slice(0, 40), width: r.width, height: r.height, seen: e.checkVisibility({ opacityProperty: true, visibilityProperty: true }), ring: s.outlineStyle + " " + s.outlineWidth + " " + s.outlineOffset + " " + s.outlineColor };
		})()`);
		if (stop === null) break;
		stops.push(stop);
	}
	const names = stops.map(({ name }) => name);
	assert.ok(names.length >= 6, `the stops: ${names.join(" · ")}`);
	const plus = names.indexOf("Add to message or chat");
	assert.ok(plus >= 0 && names[plus + 1] === "Send", `+, then Send: ${names.join(" · ")}`);
	assert.deepEqual(names.slice(-2), ["Model", "Thinking level"], `the model comes last: ${names.join(" · ")}`);
	for (const stop of stops) {
		assert.ok(stop.seen && stop.width >= 16 && stop.height >= 16, `${stop.name} is there to see: ${JSON.stringify(stop)}`);
		assert.equal(stop.ring, "solid 2px 2px rgb(42, 101, 129)", `${stop.name}: the ring`);
	}
});

/** Each part of ours with an error in it. */
const BROKEN = {
	Figures: "function FiguresIn({ session, conversation }: Here) {",
	Where: "export function WhereItWorks({ where: { session, conversation }, focus }: ComposerButtonProps) {",
	Stop: "function StopIn({ session, conversation, focus }: { readonly session: SessionId; readonly conversation: ConversationKey; readonly focus: () => void }) {",
	Pictures: "export function Pictures({ where }: ComposerButtonProps) {",
	SentPictures: "export function SentPictures({ where: { session, conversation } }: ComposerButtonProps) {",
	Keys: "function Keys() {",
	PlusMenu: "function PlusMenu({ focus }: ComposerButtonProps) {",
	SendKeys: "function SendKeysIn({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {",
	Footer: "function FooterRow({ location, figures, pickers }: ComposerFooterViewProps) {",
	Compact: "function CompactIn({ query, where: { session, conversation }, report }: TextSourceProps) {",
};

for (const [part, line] of Object.entries(BROKEN))
	it(`12 errors in ${part}`, async () => {
		const world = await startWorld({ plugins: [await copyPlugin(undefined, (file, text) => (file === (part === "Figures" ? "figures.tsx" : part === "Stop" ? "stop.tsx" : part === "Where" ? "where.tsx" : part.endsWith("Pictures") ? "pictures.tsx" : "web.tsx") ? swap(text, line, `${line}\n\tthrow new Error("planted");`) : text))] });
		try {
			await inBoth(world, async (page, engine) => {
				await page.open(`${world.origin}${(await world.chat(`Broken ${engine}`)).path}`);
				await page.wait(`document.querySelector(${JSON.stringify(TEXT)})`, "the box");
				await pause(700);
				await page.focus();
				if (part === "PlusMenu") {
					assert.equal(await page.seen(PLUS), false);
					assert.ok(await page.seen("[data-composer-attach]"), "Roam's own Attach is back");
				}
				if (part === "Figures") assert.ok((await page.seen('[data-figure="context"] [data-figure-value]')) && (await page.seen('[data-figure="cost"]')), "Roam's own numbers are back");
				if (part === "Footer") assert.ok((await page.seen('[data-figure="context"]')) && !(await page.seen("[data-rbf-right]")), "Roam's own line is back");
				await page.type("run /check");
				await page.rows("skills", "check-prices");
				await page.key("Enter");
				await pause(300);
				assert.equal(await page.skill(), "check-prices", "his skills are still listed");
				await page.type("now");
				await page.key("Enter");
				await page.answer(SENTINEL);
				if (part !== "Stop") return;
				await page.type("SLOW20 go");
				await page.key("Enter");
				await page.working();
				await page.key("Escape");
				await page.wait(`!document.querySelector("[data-composer-stop]")`, "Roam's own Escape, in an empty box", 3000);
			});
		} finally {
			await world.close();
		}
	});

/** install.sh in a home folder of its own, from a copy of the repo's files. */
async function installer() {
	const home = await mkdtemp(join(tmpdir(), "home-"));
	const repo = await mkdtemp(join(tmpdir(), "repo-"));
	for (const file of [...FILES, "install.sh"]) await cp(join(PLUGIN, file), join(repo, file));
	const root = join(home, ".config/pi/plugins");
	const run = async (...args: string[]) => {
		try {
			const { stdout } = await promisify(execFile)("/bin/bash", [join(repo, "install.sh"), ...args], { env: { ...process.env, HOME: home } });
			return { code: 0, says: stdout };
		} catch (error) {
			const { code, stdout, stderr } = error as { code: number; stdout: string; stderr: string };
			return { code, says: stdout + stderr };
		}
	};
	return { repo, root, folder: join(root, "ahead-rbf-agent-prompt-box"), backups: join(home, ".config/pi/plugins-backup"), run };
}

it("13 install keeps what is his", async () => {
	const { root, folder, backups, run } = await installer();
	const change = async (words: string) => writeFile(join(folder, "web.tsx"), `${await readFile(join(folder, "web.tsx"), "utf8")}\n// ${words}\n`);
	/** The only file in the newest copy, and that it holds `words`. */
	const kept = async (says: string, words: string) => {
		const [, where] = /KEPT\s+web\.tsx was different\. A copy is in (.+)/.exec(says) ?? [];
		assert.ok(where?.startsWith(backups), `it says where the copy is: ${says}`);
		assert.deepEqual(await readdir(where), ["web.tsx"]);
		assert.ok((await readFile(join(where, "web.tsx"), "utf8")).includes(words));
	};
	const first = await run();
	assert.equal(first.code, 0);
	assert.equal((await run()).code, 0);
	await assert.rejects(readdir(backups), "nothing changed, nothing copied");
	await change("mine, before an update");
	const again = await run();
	assert.equal(again.code, 0);
	await kept(again.says, "mine, before an update");
	assert.equal((await run("--check")).code, 0);

	await change("mine, before it goes");
	await writeFile(join(folder, "notes.txt"), "his notes");
	const removed = await run("--remove");
	assert.equal(removed.code, 1);
	assert.match(removed.says, /LEFT\s+notes\.txt/);
	await kept(removed.says, "mine, before it goes");
	assert.deepEqual(await readdir(folder), ["notes.txt"]);
	assert.equal(await readFile(join(folder, "notes.txt"), "utf8"), "his notes");

	// Somebody else's plugin under our folder's name.
	await writeFile(join(folder, "plugin.json"), '{ "name": "rbf.other" }');
	for (const how of [[], ["--remove"]]) assert.equal((await run(...how)).code, 1);
	assert.deepEqual((await readdir(folder)).sort(), ["notes.txt", "plugin.json"]);

	// A plugins folder that's a link: nothing is written or deleted where it points.
	const elsewhere = await mkdtemp(join(tmpdir(), "elsewhere-"));
	await cp(PLUGIN, join(elsewhere, "ahead-rbf-agent-prompt-box"), { recursive: true });
	const before = await readdir(join(elsewhere, "ahead-rbf-agent-prompt-box"));
	await rename(root, `${root}-real`);
	await symlink(elsewhere, root);
	for (const how of [[], ["--check"], ["--remove"]]) {
		const { code, says } = await run(...how);
		assert.equal(code, 1);
		assert.match(says, /is a symlink/);
	}
	assert.deepEqual(await readdir(join(elsewhere, "ahead-rbf-agent-prompt-box")), before);
});

it("13 install", async () => {
	const { repo, root, folder, run } = await installer();
	const other = join(root, "rbf-other");
	await mkdir(other, { recursive: true });
	await writeFile(join(other, "plugin.json"), '{ "name": "rbf.other" }');

	assert.equal((await run("--check")).code, 1, "not there yet");
	assert.equal((await run()).code, 0);
	assert.deepEqual((await readdir(folder)).sort(), [...FILES].sort());
	assert.deepEqual(await run("--check").then(({ code }) => code), 0);
	await writeFile(join(folder, "web.tsx"), (await readFile(join(folder, "web.tsx"), "utf8")).replace("PlusIcon", "PlusIcom"));
	const changed = await run("--check");
	assert.equal(changed.code, 1);
	assert.match(changed.says, /DIFFERS\s+web\.tsx/);
	assert.equal((await run()).code, 0, "installed again");
	await writeFile(join(repo, "install.sh"), (await readFile(join(repo, "install.sh"), "utf8")).replace(/TESTED_ROAM="[^"]+"/, 'TESTED_ROAM="1.0.0 (1)"'));
	const older = await run("--check");
	assert.equal(older.code, 1);
	assert.match(older.says, /last tested with 1\.0\.0/);

	// Taken out under his hands: Roam's own box is back in one step, with what he's writing.
	const world = await startWorld({ plugins: [], sharedRoot: root });
	try {
		await inBoth(world, async (page, engine) => {
			await page.chat(await world.chat(`Taken out ${engine}`));
			near(await height(page), 50, "his box");
			await page.type("a draft for /Volumes/x");
			await page.type(" and a skill /check");
			await page.rows("skills", "check-prices");
			await page.key("Enter");
			await page.type("half a wo");
			page.world.drafts.push(page);
			// Both pages write before the one box they share goes.
			while (world.drafts.length < ENGINES.length) await pause(50);
			world.takenOut ??= (async () => {
				assert.equal((await run("--remove")).code, 0);
				assert.deepEqual(await readdir(root), ["rbf-other"], "only ours is gone");
				await world.server.apply(context);
			})();
			await world.takenOut;
			await page.wait(`!document.querySelector("${PLUS}") && document.querySelector("${BOX}")?.getBoundingClientRect().height > 70`, "Roam's own box, without a reload");
			const words = await page.text();
			assert.ok(words.includes("a draft for /Volumes/x and a skill") && words.includes("half a wo"), `the draft: ${words}`);
			assert.equal(await page.skill(), "check-prices");
			assert.ok(await page.seen("[data-composer-attach]"));
			await page.focus();
			await page.type("rd");
			await page.key("Enter");
			await page.answer(SENTINEL);
			await page.answer("half a wo");
		});
	} finally {
		await world.close();
	}
});

it("13 his switches outlast the plugin", async () => {
	const { root, run } = await installer();
	assert.equal((await run()).code, 0);
	const world = await startWorld({ plugins: [], sharedRoot: root });
	const page = await openPage(ENGINES[0]!, world);
	const cost = '[data-composer-footer] [data-figure="cost"]';
	try {
		const chat = await world.chat("Outlasts", PRICED as never);
		await page.open(`${world.origin}${chat.path}?modal=pi.chrome.me/context-and-cost`);
		await page.wait(`document.querySelector('[data-rbf-switch="cost priced"][aria-checked="true"]')`, "the switch, on");
		await page.ev(`document.querySelector('[data-rbf-switch="cost priced"]').click()`);
		await pause(1000);
		await page.chat(chat);
		await pause(500);
		assert.equal(await page.seen(cost), false, "switched off");
		assert.equal((await run("--remove")).code, 0);
		await world.server.apply(context);
		await page.chat(chat);
		await pause(500);
		assert.equal(await page.seen(cost), true, "Roam's own line, without the plugin");
		assert.equal((await run()).code, 0);
		await world.server.apply(context);
		await page.chat(chat);
		await pause(800);
		assert.deepEqual([await page.seen(PLUS), await page.seen(cost)], [true, false], "back in, and still off");
	} finally {
		await page.close();
		await world.close();
	}
});

it("12 errors in the page with the switches", async () => {
	const world = await startWorld({ plugins: [await copyPlugin(undefined, (file, text) => (file === "figure-settings.tsx" ? swap(text, "export function FigureSettings() {", 'export function FigureSettings() {\n\tthrow new Error("planted");') : text))] });
	try {
		await inBoth(world, async (page, engine) => {
			const chat = await world.chat(`Broken page ${engine}`);
			await page.open(`${world.origin}${chat.path}?modal=pi.chrome.me/context-and-cost`);
			await pause(1500);
			assert.ok(await page.ev(`document.body.innerText.includes("Keyboard shortcuts")`), "the rest of his settings is there");
			await page.chat(chat);
			await page.type("still works");
			await page.key("Enter");
			await page.answer("still works");
		});
	} finally {
		await world.close();
	}
});

/** In the box: the chat list names its rows so too. */
const STOPS = "[data-composer-field] :is([data-rbf-stop], [data-composer-stop])";

scenario("16 escape", async (page, engine) => {
	const wrong: string[] = [];
	const is = (what: string, got: unknown, want: unknown) => {
		if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
	};
	let session = "";
	// The mark in Roam's list of chats. Not a Stop button: Roam takes its own away as soon as there are words in the box.
	const mark = () => `(() => { let row = document.querySelector('[data-coding-row="${session}"]'); while (row.parentElement.querySelectorAll("[data-coding-row]").length === 1) row = row.parentElement; return row.querySelector("[data-working]") !== null; })()`;
	const works = () => page.ev<boolean>(mark());
	const stopped = async (what: string) => page.wait(`!${mark()}`, what, 4000).then(() => true, () => false);
	/** A chat of its own whose agent works for 20 s, with `words` in the box. */
	const busy = async (name: string, words = "", before = "") => {
		const chat = await page.world.chat(`${name} ${engine}`);
		session = chat.session;
		await page.chat(chat);
		if (before !== "") {
			await page.type(before, 0);
			await page.key("Enter");
			await page.answer(before);
			await page.idle();
		}
		await page.type("SLOW20 go", 0);
		await page.key("Enter");
		await page.working();
		await page.wait(mark(), "the mark of a working agent");
		await page.type(words, 0);
		await pause(250);
	};
	const text = async () => (await page.text()).replace(/\u00a0/g, " ");
	const press = (init: string) => page.ev(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true, composed: true, ${init} }))`);
	const field = (inside: string) => page.ev(`(() => { const f = document.createElement("textarea"); f.id = "test-field"; f.value = "half an answer"; f.style.cssText = "position:fixed;top:0;left:0"; document.querySelector(${JSON.stringify(inside)}).append(f); f.focus(); })()`);
	const inField = () => page.ev<[boolean, string]>(`(() => { const f = document.querySelector("#test-field"); return [document.activeElement === f, f.value]; })()`);

	for (const words of ["", " ", "wait"]) {
		await busy(`Escape with "${words}"`, words);
		await page.key("Escape");
		is(`Escape with "${words}" in the box stops`, await stopped("a stop"), true);
		is("and the words stay", await text(), words);
	}
	await page.type(" more", 0);
	await page.key("Escape");
	await pause(200);
	is("Escape with no agent at work does nothing", await text(), "wait more");

	await busy("Nowhere", "wait");
	await page.ev("document.activeElement.blur()");
	await page.key("Escape");
	is("Escape with the cursor nowhere stops", await stopped("a stop"), true);

	// An answer has a button to copy it.
	await busy("On a button", "", "hello");
	const copy = `document.querySelector('[data-attach-drop] button[aria-label="Copy answer"]')`;
	await page.wait(copy, "the answer's Copy button");
	await page.ev(`${copy}.focus()`);
	await page.wait(`[...document.querySelectorAll("[role=tooltip], [class*=tooltip-module]")].some((e) => e.textContent === "Copy answer")`, "its tooltip");
	await pause(300);
	await page.key("Escape");
	await pause(500);
	is("the first Escape closes a button's tooltip", [await works(), await page.ev(`document.activeElement === ${copy}`)], [true, true]);
	await page.key("Escape");
	is("Escape on a button of the chat stops", await stopped("a stop"), true);

	await busy("A card's field");
	await field("[data-attach-drop]");
	await page.key("Escape");
	await pause(500);
	is("the first Escape in a card's field leaves it", [await works(), ...(await inField())], [true, false, "half an answer"]);
	await page.key("Escape");
	is("the second stops", await stopped("a stop"), true);

	await busy("Other places", "run /check");
	await page.rows("skills", "check-prices");
	await page.key("Escape");
	await pause(400);
	is("the first Escape closes the list", [(await page.list()).open, await works()], [false, true]);
	await page.press(PLUS);
	await page.wait(`document.querySelector("[data-rbf-menu]")`, "the + menu");
	await pause(200);
	await page.key("Escape");
	await page.wait(`!document.querySelector("[data-rbf-menu]")`, "a closed + menu");
	await pause(400);
	is("Escape closes the + menu", await works(), true);
	await field("body");
	await page.key("Escape");
	await pause(500);
	is("a field outside the chat keeps its Escape", [await works(), ...(await inField())], [true, true, "half an answer"]);
	await page.focus();
	await press("isComposing: true");
	await press("repeat: true");
	await pause(500);
	is("a letter being chosen, and a held key", await works(), true);
	await page.key("Escape");
	is("then Escape stops", await stopped("a stop"), true);
	is("with the words as they were", await text(), "run /check");

	const listed = await page.world.chat(`From the list ${engine}`);
	await page.chat(listed);
	await page.type("SLOW20 go", 0);
	await page.key("Enter");
	await page.working();
	await page.chat(await page.world.chat(`Another ${engine}`));
	// Not by its place: the other engine's new chats move the list.
	await page.ev(`(() => { const row = document.querySelector('a[href*="${listed.session}"]'); row.focus(); row.click(); })()`);
	await page.working();
	session = listed.session;
	await pause(500);
	await page.key("Escape");
	is("a chat he just opened from the list", await stopped("a stop"), true);

	await busy("The button", "wait");
	if (!(await page.seen("[data-rbf-stop]"))) return assert.deepEqual([...wrong, "Stop isn't there with words in the box"], []);
	const [stop, send] = [await page.rect("[data-rbf-stop]"), await page.rect("[data-composer-send]")];
	is("Stop stands left of Send, as big", [Math.round(send.x - stop.right), stop.width, stop.height, stop.y], [4, 32, 32, send.y]);
	is("one Stop", await page.ev(`document.querySelectorAll('${STOPS}').length`), 1);
	await page.snap("16-stop");
	await page.press("[data-rbf-stop]");
	is("Stop stops", await stopped("a stop"), true);
	is("and the cursor is back in the words", [await text(), await page.ev(`document.activeElement === document.querySelector(${JSON.stringify(TEXT)})`)], ["wait", true]);
	is("Send hasn't moved", (await page.rect("[data-composer-send]")).x, send.x);

	await busy("Waiting messages", "later");
	await page.key("Enter", { option: true });
	await page.wait(`document.querySelector("[data-transcript-note]")`, "a waiting message");
	await page.type("wait", 0);
	await page.key("Escape");
	await page.key("Escape");
	is("Escape twice stops", await stopped("a stop"), true);
	await page.wait(`document.querySelector(${JSON.stringify(TEXT)}).innerText.includes("later")`, "the waiting message, back in the box").catch(({ message }) => wrong.push(message));
	is("beside what he wrote", (await text()).split(/\s+/).sort(), ["later", "wait"]);
	await page.clear();
	await page.type("one more", 0);
	await page.key("Enter");
	await page.answer("one more");
	assert.deepEqual(wrong, []);
});

scenario("16 two chats", async (page, engine) => {
	const { world } = page;
	const chat = await world.chat(`Main ${engine}`);
	await page.chat(chat);
	await page.type("HELPER please");
	await page.key("Enter");
	await page.wait(`document.querySelector("[data-subagents-summary]")`, "a helper", 25_000);
	await page.idle();
	const helper = await world.withAgent(chat.session, async (agent, ctx) => {
		const watched = await agent.subagents.watch(ctx);
		const [row] = watched.value.rows;
		await watched.stop();
		return row.conversation as string;
	});
	await page.open(`${world.origin}${chat.path}/-/~side/pi.subagents.pane/${helper}`);
	const theirs = `document.querySelector('[data-subagents-pane]')`;
	const his = `[...document.querySelectorAll("[data-attach-drop]")].find((e) => !e.querySelector("[data-subagents-pane]"))`;
	await page.wait(`${theirs}?.querySelector("[data-message]") && ${his}?.querySelector("[data-message]")`, "the chat, and its helper's beside it");
	await pause(800);
	/** Roam's own Stop, in an empty box. */
	const works = (where: string) => page.ev<boolean>(`${where}.querySelector("[data-composer-stop]") !== null`);
	const into = (where: string) => page.ev(`${where}.querySelector("[data-message]").focus()`);
	for (const where of [his, theirs]) {
		await into(where);
		await page.type("SLOW20 go", 0);
		await page.key("Enter");
		await page.wait(`${where}.querySelector("[data-composer-stop]")`, "an agent at work");
	}
	await into(his);
	await page.type("wait");
	await page.wait(`${his}.querySelector("[data-message]").innerText.includes("wait")`, "his words in the chat he's in", 3000);
	await page.snap("16-two");
	await page.key("Escape");
	await pause(1000);
	for (let i = 0; i < 4; i++) await page.key("Backspace");
	await pause(400);
	assert.deepEqual([await works(his), await works(theirs)], [false, true], "only the chat he's in stops");
	await page.ev(`${theirs}.querySelector("[data-message]").focus()`);
	const { x, y } = await page.ev<{ x: number; y: number }>(`(() => { const r = ${theirs}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 3 }; })()`);
	await page.click(x, y);
	await pause(200);
	assert.equal(await page.ev(`document.activeElement.closest("[data-message]") === null`), true, "a click in a chat takes the cursor out of its box");
	await page.key("Escape");
	await pause(1200);
	assert.equal(await works(theirs), false, "with the cursor nowhere, the one he used last");
});
