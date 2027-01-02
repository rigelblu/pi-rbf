// The button that says where a chat works, with a stand-in for the chat list, which draws its card.
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { context, copyPlugin, ENGINES, type EngineName, HERE, openPage, type Page, pause, startWorld, swap, type World } from "./roam.ts";
import { PRICED } from "./standin/contract.ts";

const LINE = "[data-composer-footer]";
const WHERE = "[data-rbf-where]";
const ICON = "[data-rbf-location] button";
const CARD = "[data-test-card]";
const LONG = [{ text: "a-shop-with-a-very-long-name · ", drops: true }, { text: "a-worktree-with-a-very-long-name-too" }];

type Way = { offers?: boolean; draws?: "card" | "nothing" | "error"; words?: unknown; machine?: boolean; twin?: boolean };
/** From now on the stand-in does this, also after a reload. */
const way = async (page: Page, to: Way) => {
	await page.ev(`(window.testWhere = ${JSON.stringify(to)}, localStorage.setItem("test-where", JSON.stringify(window.testWhere)), dispatchEvent(new Event("test-where")), 1)`);
	await pause(150);
};
const state = async (page: Page) => [await page.seen(WHERE), await page.seen(ICON), await page.ev(`document.querySelector("${CARD}") !== null`)];

function tools() {
	const wrong: string[] = [];
	const is = (what: string, got: unknown, want: unknown) => {
		if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
	};
	return { wrong, is };
}

type Act = (page: Page, engine: EngineName, world: World, list: string) => Promise<readonly string[]>;
/** Runs `act` in both engines at once, each in a Roam of its own. */
function scenario(name: string, act: Act, { withList = true } = {}) {
	it(name, async () => {
		const found = await Promise.all(
			ENGINES.map(async (engine) => {
				const list = join(await mkdtemp(join(await realpath(homedir()), "list-")), "rbf-chat-list");
				await cp(join(HERE, "list"), list, { recursive: true });
				const world = await startWorld({ plugins: [await copyPlugin(), ...(withList ? [list] : [])] });
				const page = await openPage(engine, world);
				try {
					return (await act(page, engine, world, list)).map((each) => `${engine}: ${each}`);
				} catch (error) {
					await page.snap(`failed-${name.replaceAll(/\W+/g, "-")}`).catch(() => {});
					return [`${engine}: ${(error as Error).message}`];
				} finally {
					await page.close();
					await world.close();
				}
			}),
		);
		assert.deepEqual(found.flat(), []);
	});
}

scenario("20 the button, its states and its card", async (page, engine, world) => {
	const { wrong, is } = tools();
	await page.chat(await world.chat(`Where ${engine}`));
	await page.wait(`document.querySelector("${WHERE}")`, "the button");
	await page.type("a draft");
	is("button, icon, card", await state(page), [true, false, false]);
	const look = () => page.css(WHERE, ["background-color", "color", "block-size", "border-top-left-radius", "padding-left", "font-size", "line-height", "border-top-width"]);
	const [soft, main] = ["light-dark(#5c5c5c, #b0b0b0)", "light-dark(#111111, #f6f6f6)"];
	// The hidden window of Apple's engine has no mouse to move, only one to press with.
	const away = async () => {
		if (engine === "chrome") await page.point(5, 5);
		else {
			await page.click(700, 300);
			await page.focus();
		}
		await pause(250);
	};
	const asCss = (value: string) => page.ev<string>(`(() => { const e = document.querySelector("[data-composer]").appendChild(document.createElement("i")); e.style.color = ${JSON.stringify(value)}; const got = getComputedStyle(e).color; e.remove(); return got; })()`);
	for (const dark of [false, true]) {
		await page.dark(dark);
		await away();
		const at = `${dark ? "dark" : "light"}: `;
		is(`${at}at rest`, await look(), { "background-color": "rgba(0, 0, 0, 0)", color: await asCss(soft), "block-size": "24px", "border-top-left-radius": "6px", "padding-left": "6px", "font-size": "12px", "line-height": "18px", "border-top-width": "0px" });
		const [button, box] = [await page.rect(WHERE), await page.rect("[data-composer-field]")];
		is(`${at}from the box's left edge`, Math.round(button.x - box.x), 8);
		await page.snap(`20-rest-${dark ? "dark" : "light"}`);
		if (engine === "chrome") {
			await page.point(button.x + 20, button.y + 12);
			await pause(200);
			const on = await look();
			is(`${at}pointed at`, [on.color, on["background-color"]], [await asCss(main), await asCss("light-dark(#0000000f, #ffffff17)")]);
		}
		await page.press(WHERE);
		await page.wait(`document.querySelector("${CARD}")`, "the card");
		if (engine === "chrome") await page.point(5, 5);
		await pause(300);
		const open = await look();
		is(`${at}open`, [open.color, open["background-color"]], [await asCss(main), await asCss("light-dark(#0000000f, #ffffff17)")]);
		const card = await page.rect(CARD);
		is(`${at}the card, over the box and in line with it`, [Math.round(box.y - card.bottom), Math.round(card.x - box.x)], [8, 0]);
		is(`${at}said to be open`, await page.ev(`document.querySelector("${WHERE}").getAttribute("aria-expanded")`), "true");
		await page.snap(`20-open-${dark ? "dark" : "light"}`);
		await page.key("Escape");
		await page.wait(`!document.querySelector("${CARD}")`, "the card gone");
		is(`${at}his cursor is back`, await page.ev(`document.activeElement?.closest("[data-message]") !== null`), true);
		await page.type(dark ? "!" : "?");
	}
	await page.dark(false);
	is("his words", await page.text(), "a draft?!");
	is("what a screen reader hears", await page.ev(`document.querySelector("${WHERE}").getAttribute("aria-label")`), "shop · euro-prices");
	await page.key("i", { command: true });
	await pause(400);
	is("⌘I opens it", (await state(page))[2], true);
	await page.key("Escape");
	await pause(300);
	for (const key of ["Enter", "Space"]) {
		await page.focus();
		for (let i = 0; i < 8 && !(await page.ev(`document.activeElement?.matches("${WHERE}")`)); i++) {
			await page.key("Tab");
			await pause(80);
		}
		is("reached with Tab, and its ring", await page.ev(`(() => { const e = document.activeElement, s = getComputedStyle(e); return [e.matches("${WHERE}"), s.outlineStyle, s.outlineWidth, s.outlineColor]; })()`), [true, "solid", "2px", "rgb(42, 101, 129)"]);
		await page.key(key);
		await pause(400);
		is(`${key} opens it`, (await state(page))[2], true);
		await page.key("Escape");
		await pause(300);
	}
	await way(page, { machine: false });
	is("a card that can't change the machine", await state(page), [true, true, false]);
	await page.snap("20-with-icon");
	await way(page, { words: null });
	is("words not known yet", [await state(page), await page.ev(`document.querySelector("${WHERE}").disabled`)], [[false, false, false], true]);
	await way(page, { words: [{ text: "shop " }, { text: "→ euro-prices", strong: true }] });
	await away();
	is("a strong word", await page.ev(`[...document.querySelectorAll("${WHERE} span span")].map((e) => [e.textContent, getComputedStyle(e).color])`), [["shop ", await asCss(soft)], ["→ euro-prices", await asCss(main)]]);
	await page.snap("20-strong");
	await way(page, { words: null });
	is("words on their way", await state(page), [false, false, false]);
	await pause(2100);
	is("words that don't come", await state(page), [false, true, false]);
	await way(page, {});
	is("words that came after all", await state(page), [true, false, false]);
	await way(page, { words: null });
	is("and a new wait starts from the beginning", await state(page), [false, false, false]);
	await way(page, {});
	is("his words, at the end", await page.text(), "a draft?!");
	await page.key("Enter");
	await page.answer("a draft?!");
	return wrong;
});

scenario("20 the computer icon is back whenever the button goes", async (page, engine, world, list) => {
	const { wrong, is } = tools();
	const first = await world.chat(`Goes ${engine}`);
	await page.chat(first);
	await page.wait(`document.querySelector("${WHERE}")`, "the button");
	await page.type("a draft");
	const open = async () => {
		await page.press(WHERE);
		await page.wait(`document.querySelector("${CARD}")`, "the card");
		await pause(200);
	};
	const apply = async (to: string) => {
		const file = join(list, "web.tsx");
		await writeFile(file, (await readFile(file, "utf8")).replace(/VERSION = "\w+"/, `VERSION = "${to}"`));
		await world.server.apply(context);
		await pause(2000);
	};
	for (const opened of [false, true]) {
		const at = opened ? "with the card open, " : "";
		for (const [what, to] of [["nothing offered", { offers: false }], ["nothing drawn", { draws: "nothing" }]] as const) {
			if (opened) await open();
			await way(page, to);
			await pause(300);
			is(`${at}${what}`, await state(page), [false, true, false]);
			await way(page, {});
			is(`${at}${what}, then offered again`, (await state(page)).slice(0, 2), [true, false]);
			await page.key("Escape");
			await pause(200);
		}
		if (opened) await open();
		await apply(opened ? "three" : "two");
		is(`${at}a new version of the chat list`, await state(page), [true, false, false]);
		await open();
		is(`${at}the new card`, await page.ev(`document.querySelector("${CARD}").dataset.testCard`), opened ? "three" : "two");
		await page.key("Escape");
		await pause(300);
	}
	await open();
	await way(page, { draws: "error" });
	await pause(300);
	is("a card that breaks", await state(page), [false, true, false]);
	await way(page, { twin: true });
	is("another card in its place, in one go", await state(page), [true, false, false]);
	await way(page, { draws: "error" });
	await way(page, {});
	is("it broke, and nothing new came", await state(page), [false, true, false]);
	const other = await world.chat(`Other ${engine}`);
	const goTo = async (name: string, session: string) => {
		const row = `[...document.querySelectorAll("a")].find((e) => e.textContent.includes("${name} ${engine}"))`;
		await page.wait(row, `${name} in Roam's list`);
		await page.ev(`${row}.click()`);
		await page.wait(`location.pathname.includes("${session}") && document.querySelector("[data-composer-field] [data-message]")`, name);
		await pause(600);
	};
	await goTo("Other", other.session);
	is("another chat", await state(page), [true, false, false]);
	await goTo("Goes", first.session);
	is("the chat opened again", await state(page), [true, false, false]);
	await open();
	await way(page, { draws: "error" });
	await way(page, {});
	await apply("four");
	is("its next version", await state(page), [true, false, false]);
	is("his words", await page.text(), "a draft");
	await page.focus();
	await page.key("Enter");
	await page.answer("a draft");
	return wrong;
});

scenario("20 the computer icon never shows first", async (page, engine, world) => {
	const { wrong, is } = tools();
	const chats = [await world.chat(`First ${engine}`), await world.chat(`Second ${engine}`)];
	await page.chat(chats[0]!);
	await page.wait(`document.querySelector("${WHERE}")`, "the button");
	// Each frame from here on, in the page he goes to.
	await page.ev(`(() => { window.testFrames = { lines: 0, icons: 0, buttons: 0 }; const look = () => { const line = document.querySelector("${LINE}"); if (line !== null && location.pathname.includes("${chats[1]!.session}")) { window.testFrames.lines++; if (line.querySelector("${ICON}")?.checkVisibility({ visibilityProperty: true })) window.testFrames.icons++; if (line.querySelector("${WHERE}")?.checkVisibility({ visibilityProperty: true })) window.testFrames.buttons++; } requestAnimationFrame(look); }; look(); })()`);
	const second = `[...document.querySelectorAll("a")].find((e) => e.textContent.includes("Second ${engine}"))`;
	await page.wait(second, "the other chat in Roam's list");
	await page.ev(`${second}.click()`);
	await page.wait(`window.testFrames.buttons > 20`, "the button in the other chat");
	is("frames with the icon", await page.ev("window.testFrames.icons"), 0);
	return wrong;
});

scenario("20 two chats, each with its own", async (page, engine, world) => {
	const { wrong, is } = tools();
	const chat = await world.chat(`Beside ${engine}`);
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
	await page.wait(`document.querySelectorAll("${WHERE}").length === 2`, "two buttons");
	await pause(500);
	const of: string[] = [];
	for (const nth of [0, 1]) {
		const at = await page.ev<{ x: number; y: number; box: number; boxTop: number }>(`(() => { const b = document.querySelectorAll("${WHERE}")[${nth}], r = b.getBoundingClientRect(), box = b.closest("[data-composer]").querySelector("[data-composer-field]").getBoundingClientRect(); return { x: r.x + 10, y: r.y + 12, box: box.x, boxTop: box.y }; })()`);
		await page.click(at.x, at.y);
		await page.wait(`document.querySelector("${CARD}")`, "the card");
		await pause(300);
		const card = await page.rect(CARD);
		is(`chat ${nth}: the card over its own box`, [Math.round(card.x - at.box), Math.round(at.boxTop - card.bottom)], [0, 8]);
		of.push(await page.ev(`document.querySelector("${CARD}").dataset.testOf`));
		await page.snap(`20-two-${nth}`);
		await page.key("Escape");
		await page.wait(`!document.querySelector("${CARD}")`, "the card gone");
		is(`chat ${nth}: the cursor in its own box`, await page.ev(`document.activeElement?.closest("[data-composer]") === document.querySelectorAll("${WHERE}")[${nth}].closest("[data-composer]")`), true);
	}
	is("two different chats", new Set(of).size, 2);
	return wrong;
});

/** What stands on the line, and whether two parts touch or one runs out. */
const LAID = `(() => {
	const line = document.querySelector("${LINE}"), edge = line.getBoundingClientRect();
	const seen = (s) => [...line.querySelectorAll(s)].find((e) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 0);
	const button = seen("${WHERE}"), words = button?.firstElementChild;
	const parts = { name: button, icon: seen("${ICON}"), ring: seen('[data-figure="context"]'), cost: seen('[data-figure="cost"]'), model: seen("[data-providers-model-trigger]"), level: seen("[data-rbf-right] > div:last-child [role=combobox]:not([data-providers-model-trigger])"), keys: seen("[data-rbf-keys]") };
	const places = Object.entries(parts).filter(([, e]) => e !== undefined).map(([name, e]) => [name, e.getBoundingClientRect()]).sort((a, b) => a[1].left - b[1].left);
	const wrong = places.flatMap(([name, r], i) => [...(r.left < edge.left - 1 || r.right > edge.right + 1 ? [name + " runs out"] : []), ...(i > 0 && r.left < places[i - 1][1].right - 0.5 ? [name + " over " + places[i - 1][0]] : [])]);
	return { has: [seen("[data-drops]") ? "repo" : "", button ? (words.scrollWidth > words.clientWidth ? "name…" : "name") : "", ...["icon", "cost", "ring", "model", "keys"].map((n) => parts[n] ? n : "")].filter(Boolean).join(" "), wrong, width: button ? Math.round(button.getBoundingClientRect().width) : 0 };
})()`;
type Laid = { has: string; wrong: string[]; width: number };

scenario("20 a narrow line", async (page, engine, world) => {
	const { wrong, is } = tools();
	const laid = () => page.ev<Laid>(LAID);
	/** The box as wide as said, on a desktop's page. Roam draws a narrow window as a phone. */
	const wide = async (width: number) => {
		await page.ev(`(document.querySelector("[data-composer]").style.cssText += ";inline-size:${width}px;max-inline-size:none;min-inline-size:0;box-sizing:border-box", 1)`);
		await pause(120);
	};
	const near = (on: boolean) => page.ev(`(document.querySelector('${LINE} [data-figure="context"]').setAttribute("data-rbf-ring", "${on ? "near" : "far"}"), 1)`);
	const ALL = ["repo", "cost", "ring", "model"];
	const order = { far: ["repo", "cost", "ring", "model"], near: ["repo", "cost", "model", "ring"] };
	const seen: string[] = [];
	await page.chat(await world.chat(`Narrow ${engine}`, PRICED as never));
	await page.wait(`document.querySelector("${WHERE}")`, "the button");
	await page.wait(`document.querySelector('${LINE}[data-rbf-cost="on"]')`, "the cost");
	for (const [name, words] of [["short", undefined], ["long", LONG]] as const) {
		await way(page, { ...(words === undefined ? {} : { words }), machine: false });
		for (const how of ["far", "near"] as const) {
			await near(how === "near");
			const down: Record<number, string> = {};
			const widths = [760, 600, 500, 400, 340, 320, 280];
			for (const width of [...widths, ...widths.slice(0, -1).reverse()]) {
				await wide(width);
				const now = await laid();
				const at = `${name}, ${how}, ${width} px`;
				is(at, now.wrong, []);
				if (down[width] === undefined) {
					down[width] = now.has;
					seen.push(`${at}: ${now.has} (${now.width})`);
					// What's gone went in the order he agreed to, and the name is always there.
					const gone = ALL.filter((part) => !now.has.split(" ").includes(part));
					is(`${at}: what's gone`, gone.sort(), order[how].slice(0, gone.length).sort());
					assert.ok(now.has.includes("name"), at);
					is(`${at}: a shortened name only when the rest is gone`, !now.has.includes("…") || gone.length === ALL.length, true);
					is(`${at}: the icon goes with the last`, now.has.includes("icon"), gone.length < ALL.length);
				} else is(`${at}, coming back`, now.has, down[width]);
			}
		}
	}
	/** Nothing but `change` happens, and the line stands as if it had been measured anew. */
	const livesUpTo = async (what: string, change: () => Promise<unknown>, back: () => Promise<unknown>) => {
		let counted = 0;
		for (let width = 260; width <= 760; width += 50) {
			await wide(width);
			const before = (await laid()).has;
			await change();
			await pause(120);
			const now = await laid();
			await wide(width + 300);
			await wide(width);
			is(`${what}, at ${width} px`, now, await laid());
			if (now.has !== before) counted++;
			await back();
			await pause(60);
		}
		assert.ok(counted > 0, `${what} changes something at one of the widths`);
	};
	await way(page, { words: LONG, machine: false });
	await near(false);
	await livesUpTo("the card changes the machine too", () => way(page, { words: LONG }), () => way(page, { words: LONG, machine: false }));
	await livesUpTo("the ring turns violet", () => near(true), () => near(false));
	await livesUpTo("the cost goes", () => page.ev(`(document.querySelector("${LINE}").setAttribute("data-rbf-cost", "off"), 1)`), () => page.ev(`(document.querySelector("${LINE}").setAttribute("data-rbf-cost", "on"), 1)`));
	await livesUpTo("a shorter word", () => way(page, { words: [{ text: "x" }], machine: false }), () => way(page, { words: LONG, machine: false }));
	await livesUpTo("his text size in Roam", () => page.ev(`(document.documentElement.style.fontSize = "150%", 1)`), () => page.ev(`(document.documentElement.style.fontSize = "", 1)`));
	/** Why Roam refused a move, as Roam draws it (plugins/things/error-line.tsx). */
	const refused = async (beside: string) => {
		await page.ev(`(() => { const p = document.createElement("p"); p.setAttribute("data-error-line", ""); p.setAttribute("role", "alert"); p.textContent = "This folder isn't on that machine any more, so the chat stays where it is."; document.querySelector("[data-rbf-location]").append(p); return 1; })()`);
		for (const width of [1000, 600, 400, 300, 280]) {
			await wide(width);
			const now = await laid();
			const why = await page.ev<{ width: number; title: string }>(`(() => { const e = document.querySelector("[data-error-line]"); return { width: e.getBoundingClientRect().width, title: e.title }; })()`);
			is(`a refused move${beside}, ${width} px`, [now.wrong, now.has.includes("icon"), now.width > 40, why.width >= 119, why.title.startsWith("This folder")], [[], true, true, true, true]);
			is(`a refused move${beside}, ${width} px: why is cut before the name`, now.has.includes("…") && why.width > 121, false);
			seen.push(`a refused move${beside}, ${width} px: ${now.has} (${now.width}), why ${Math.round(why.width)}`);
			await page.snap(`20-refused${beside && "-keys"}-${width}`);
		}
		await page.ev(`(document.querySelector("[data-error-line]").remove(), 1)`);
	};
	// He tabs to the ring, and the line gets narrower. The ring keeps its place until he writes on, and the model may go for it.
	let went = 0;
	for (let width = 340; width <= 460; width += 20) {
		await wide(900);
		await page.focus();
		for (let i = 0; i < 12 && !(await page.ev(`document.activeElement?.matches('${LINE} [data-figure="context"]')`)); i++) {
			await page.key("Tab");
			await pause(60);
		}
		await wide(width);
		const there = (await laid()).has;
		is(`the ring, with the keys on it, ${width} px`, there.includes("ring"), true);
		await page.focus();
		await pause(150);
		const now = await laid();
		if (now.has.includes("model") && !there.includes("model")) went++;
		await wide(width + 300);
		await wide(width);
		is(`back from the ring, ${width} px`, now, await laid());
	}
	assert.ok(went > 0, "the model comes back at one of the widths");
	await refused("");
	// He switched the ring off for this model: then the model isn't taken away for it.
	await page.ev(`(document.querySelector("${LINE}").setAttribute("data-rbf-context", "off"), 1)`);
	await near(true);
	const off: string[] = [];
	for (const width of [500, 400, 360, 340, 300]) {
		await wide(width);
		off.push((await laid()).has);
	}
	is("without the ring, the icon never stays longer than the model", off.filter((has) => has.includes("icon") && !has.includes("model")), []);
	await page.ev(`(document.querySelector("${LINE}").setAttribute("data-rbf-context", "on"), 1)`);
	await near(false);
	// No words, so no button: on a line too narrow for both, he must not lose the icon with it.
	for (const words of [null, []])
		for (const width of [400, 340, 300, 280]) {
			await wide(width);
			await way(page, { words });
			if (width === 400) await pause(2100);
			is(`no words (${JSON.stringify(words)}), ${width} px`, [(await laid()).has.includes("icon"), await page.seen(WHERE), (await page.ev<string | null>(`document.querySelector("${LINE}").getAttribute("data-rbf-fit")`))], [true, false, null]);
		}
	await way(page, { words: LONG, machine: false });
	// What he left open stays, and nothing beside it.
	await wide(280);
	/** What stands on the line while this figure's details are open. */
	const whileOpen = async (figure: "context" | "cost") => {
		const mark = (open: boolean) => page.ev(`(document.querySelector('${LINE} [data-figure="${figure}"]').toggleAttribute("data-popup-open", ${open}), 1)`);
		await mark(true);
		await pause(150);
		const { has } = await laid();
		await mark(false);
		await pause(150);
		return has;
	};
	is("the ring open at 280 px", await whileOpen("context"), "name… ring");
	await near(true);
	is("the cost open at 280 px, from 80%", await whileOpen("cost"), "name… cost");
	await near(false);
	await wide(500);
	await way(page, { words: [{ text: "x" }], machine: false });
	await page.ev(`(window.testFits = 0, new MutationObserver((all) => { window.testFits += all.length; }).observe(document.querySelector("${LINE}"), { attributes: true }), 1)`);
	await pause(600);
	is("at rest, changes to the line", await page.ev("window.testFits"), 0);
	await page.type("words");
	await pause(200);
	is("while he types", await page.ev("window.testFits"), 0);
	await page.clear();
	// The "/" list tells the page's root where it stands.
	await page.type("/check");
	await page.rows("skills", "check-prices");
	is("with the / list open", await page.ev("window.testFits"), 0);
	await page.clear();

	await way(page, { words: LONG, machine: false });
	await page.type("SLOW40 go");
	await page.key("Enter");
	await page.working();
	await page.type("more");
	await page.wait(`document.querySelector("[data-rbf-keys]")`, "the send keys");
	for (const [width, has] of [[1000, "repo name keys"], [600, "name keys"], [340, "name… keys"], [270, "keys"], [340, "name… keys"], [600, "name keys"]] as const) {
		await wide(width);
		const now = await laid();
		is(`beside the send keys, ${width} px`, [now.has, now.wrong], [has, []]);
		await page.snap(`20-keys-${width}`);
	}
	await wide(1000);
	is("the ring open beside the send keys", await whileOpen("context"), "repo name ring keys");
	is("the cost open beside the send keys", await whileOpen("cost"), "repo name cost keys");
	// A name in next to no room says nothing. Then the button steps aside.
	const buttons: number[] = [];
	for (let width = 340; width >= 260; width -= 8) {
		await wide(width);
		buttons.push((await laid()).width);
	}
	is("a button too small for a name", buttons.filter((width) => width > 0 && width < 60), []);
	assert.ok(buttons.includes(0) && buttons.some((width) => width >= 60), `it's there, and then it isn't: ${buttons.join(" ")}`);
	await wide(600);
	// An agent can move its own chat while it works.
	await way(page, { words: [{ text: "x" }], machine: false });
	is("new words in the middle of a turn", (await laid()).has, "name keys");
	await way(page, { words: LONG, machine: false });
	await refused(" beside the send keys");
	// Nothing of ours is left on the line when the button goes.
	await wide(280);
	await page.ev(`(() => { const p = document.createElement("p"); p.setAttribute("data-error-line", ""); p.textContent = "No."; document.querySelector("[data-rbf-location]").append(p); return 1; })()`);
	await pause(150);
	is("the send keys step aside", await page.seen("[data-rbf-keys]"), false);
	await way(page, { words: LONG, machine: true });
	is("a refused move keeps the icon, also with a card that changes the machine", (await laid()).has.includes("icon"), true);
	await way(page, { offers: false });
	await page.ev(`(document.querySelector("[data-error-line]").remove(), 1)`);
	is("once the button is gone, the send keys are back", [await page.seen("[data-rbf-keys]"), await page.ev(`document.querySelector("${LINE}").getAttributeNames().filter((name) => /rbf-(fit|hush|measures)/.test(name))`)], [true, []]);
	console.log(seen.map((each) => `[${engine}] ${each}`).join("\n"));
	return wrong;
});

// Roam opens the same list from the chat too, as after "no model yet" (live-rows.tsx).
scenario("20 what's open stays on the line", async (page, engine, world) => {
	const { wrong, is } = tools();
	await page.chat(await world.chat(`Open ${engine}`));
	await pause(300);
	const model = `${LINE} [data-providers-model-trigger]`;
	await page.press(model);
	await page.wait(`document.querySelector('${model}[data-popup-open]')`, "the models");
	await way(page, { words: [{ text: "x".repeat(300) }] });
	await pause(200);
	is("the model, its list open", [await page.seen(model), (await page.ev<Laid>(LAID)).wrong], [true, []]);
	is("its whole name", await page.ev(`(() => { const e = document.querySelector("${model}"); return [...e.querySelectorAll("*"), e].every((one) => one.scrollWidth <= one.clientWidth || getComputedStyle(one).display === "inline"); })()`), true);
	await page.snap("20-open-model");
	await page.key("Escape");
	await pause(300);
	await page.focus();
	await pause(200);
	is("once he's back in the box", [await page.seen(model), (await page.ev<Laid>(LAID)).wrong], [false, []]);
	return wrong;
});

scenario("20 the models' key, with the model off the line", async (page, engine, world) => {
	const { wrong, is } = tools();
	await page.chat(await world.chat(`Key ${engine}`));
	await way(page, { words: [{ text: "x".repeat(300) }] });
	await pause(200);
	is("the model is off the line", await page.seen(`${LINE} [data-providers-model-trigger]`), false);
	await page.key("k", { command: true });
	await pause(500);
	await page.type("Change model");
	await pause(400);
	await page.key("Enter");
	await pause(700);
	is("the models", await page.ev(`document.body.innerText.includes("A model with a very long name, forty one")`), true);
	await page.snap("20-models");
	return wrong;
});
