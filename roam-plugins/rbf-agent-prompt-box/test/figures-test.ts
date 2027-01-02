import assert from "node:assert/strict";
import { it } from "node:test";
import { ROOT_MAIN } from "@earendil-works/pi-roam/v1/sessions";
import { agysFull, fullOf, paysByUse, percentOf, shownFor, startsWith, tokensOf, turned } from "../figure-rules.ts";
import { Login } from "../login.ts";
import { copyPlugin, ENGINES, type EngineName, openPage, type Page, pause, startWorld, swap, type World } from "./roam.ts";
import { ENDLESS, PRICED, SHORT, StandIn } from "./standin/contract.ts";

const LINE = "[data-composer-footer]";
const BAR = `${LINE} [data-figure="context"]`;
const RING = `${BAR} [aria-valuenow] > span`;
const COST = `${LINE} [data-figure="cost"]`;
const SOFT = { light: "gray, light", dark: "gray, dark" };
const VIOLET = { light: "violet, light", dark: "violet, dark" };
/** In the page: a color by its name here. Roam writes its violet in another way than rgb. */
const NAMED = `(() => { const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true }); const named = { "gray, light": [92, 92, 92], "gray, dark": [176, 176, 176], "violet, light": [129, 91, 210], "violet, dark": [152, 125, 222] }; return (color) => { pen.fillStyle = color; pen.fillRect(0, 0, 1, 1); const got = [...pen.getImageData(0, 0, 1, 1).data]; return Object.keys(named).find((name) => named[name].every((part, i) => Math.abs(part - got[i]) <= 3)) ?? got.join(" "); }; })()`;

const FREE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const PAID = { ...FREE, output: 2 };
const login = (providerType: string, method: "api_key" | "oauth" = "api_key", status: "signedIn" | "signInAgain" = "signedIn") => ({ providerType, method, status });

it("17 rules", () => {
	// Roam shortens a chat in the background 49,152 tokens before the model's end.
	assert.deepEqual(fullOf(75_424, 200_000), { used: 75_424, limit: 150_848, compacts: true });
	assert.deepEqual([fullOf(5, 40_000), fullOf(5, 69_152), fullOf(5, 72_000), fullOf(5, 16_000), fullOf(5, 1_000_000_000), fullOf(5, 0)], [{ used: 5, limit: 20_000, compacts: true }, { used: 5, limit: 20_000, compacts: true }, { used: 5, limit: 22_848, compacts: true }, { used: 5, limit: 16_000, compacts: false }, undefined, undefined]);
	assert.deepEqual([percentOf({ used: 1, limit: 4, compacts: true }), percentOf({ used: 9, limit: 4, compacts: true })], [25, 100]);
	// AGY rounds both: half of 1,048,576 is 524K of "1M", and not 500K.
	assert.deepEqual(agysFull("524K/1M", 50, true), { used: 524_000, limit: 1_000_000, compacts: true, percent: 50 });
	assert.equal(percentOf(agysFull("524K/1M", 50, true)!), 50);
	assert.deepEqual([agysFull("0/512K", 0, true), agysFull("5/0", 0, true)], [{ used: 0, limit: 512_000, compacts: true, percent: 0 }, undefined]);
	assert.deepEqual(["75K", "1.2M", " 1B ", "200 Tsd.", "20万", "1,2 Mio.", "–", ""].map(tokensOf), [75_000, 1_200_000, 1_000_000_000, undefined, undefined, undefined, undefined, undefined]);
	const pays = (type: string, method?: "oauth") => paysByUse(login(type, method));
	assert.deepEqual(["openrouter", "radius"].map((type) => pays(type, "oauth")), [true, true]);
	assert.deepEqual(["kimi-coding", "github-copilot", "opencode-go", "zai", "zai-coding-cn"].map((type) => pays(type)), Array(5).fill(false));
	assert.deepEqual([pays("anthropic", "oauth"), pays("anthropic"), paysByUse(login("anthropic", "api_key", "signInAgain"))], [false, true, undefined]);
	assert.deepEqual([startsWith(PAID, login("x")).cost, startsWith(FREE, login("x")).cost, startsWith(PAID, login("x", "api_key", "signInAgain")).cost], [true, false, false]);
	const starts = { context: true, cost: false };
	const one = turned({}, "p/a", "cost", true, starts);
	const two = turned(one, "p/a", "context", false, starts);
	assert.deepEqual([one, two], [{ "p/a": { cost: true } }, { "p/a": { cost: true, context: false } }]);
	assert.deepEqual([shownFor(two, "p/a", starts), shownFor(two, "p/b", starts)], [{ context: false, cost: true }, starts]);
	assert.deepEqual(turned(turned(two, "p/a", "cost", false, starts), "p/a", "context", true, starts), {}, "back where it starts, nothing is kept");
});

it("17 how he pays is told only to who sees the provider in Roam", async () => {
	const world = await startWorld({ plugins: [await copyPlugin()] });
	try {
		const where = { workspace: world.pi, thing: world.provider };
		for (const [who, sees] of [[world.alex, true], [await world.join("Sam", "viewer"), undefined], [await world.stranger("Kim"), false]] as const) {
			const told = (act: (ctx: any) => Promise<unknown>) => world.as(who, act).then(() => true, () => false);
			const roam = await told(async (ctx) => (await ctx.get(StandIn.contract, where)).info.value);
			const ours = await told(async (ctx) => (await ctx.get(Login, { workspace: world.pi, provider: world.provider })).read({}, ctx));
			assert.equal(ours, roam, `${who.name}: as Roam itself`);
			if (sees !== undefined) assert.equal(ours, sees, who.name);
			console.log(`login: ${who.name} ${ours ? "sees it, as in Roam" : "is refused, as in Roam"}`);
		}
	} finally {
		await world.close();
	}
});

/** Each engine has a Roam of its own: his switches are kept on its server. */
function scenario(name: string, act: (page: Page, engine: EngineName, world: World) => Promise<readonly string[]>, { account = false, model = true, edit = (_file: string, text: string) => text } = {}) {
	it(name, async () => {
		if (account) process.env.STANDIN_LOGIN = "account";
		const worlds = await Promise.all(ENGINES.map(async (engine) => ({ engine, world: await startWorld({ plugins: [await copyPlugin(undefined, edit)], model }) })));
		try {
			const found = await Promise.all(
				worlds.map(async ({ engine, world }) => {
					const page = await openPage(engine, world);
					try {
						return (await act(page, engine, world)).map((each) => `${engine}: ${each}`);
					} catch (error) {
						await page.snap(`failed-${name.replaceAll(/\W+/g, "-")}`).catch(() => {});
						return [`${engine}: ${(error as Error).message}`];
					} finally {
						await page.close();
					}
				}),
			);
			assert.deepEqual(found.flat(), []);
		} finally {
			delete process.env.STANDIN_LOGIN;
			delete process.env.STANDIN_NOW;
			await Promise.all(worlds.map(({ world }) => world.close()));
		}
	});
}

function tools(page: Page) {
	const wrong: string[] = [];
	const is = (what: string, got: unknown, want: unknown) => {
		if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
	};
	/** What the ring draws: how much of it, in which color, and whether its line is there. `null`: no ring. */
	const ring = () =>
		page.ev<{ share: number; color: string; line: boolean } | null>(`(() => { const e = document.querySelector('${RING}'); if (!e?.checkVisibility({ visibilityProperty: true })) return null; const [, color, share] = /conic-gradient\\((.*?\\)) ([\\d.]+)%/.exec(getComputedStyle(e).backgroundImage) ?? []; return { share: Math.round(Number(share)), color: ${NAMED}(color), line: getComputedStyle(e.parentElement, "::after").content !== "none" && getComputedStyle(e.parentElement, "::after").transform.startsWith("matrix(0.309") }; })()`);
	/** The tooltip's words, which the button always has. */
	const tip = () => page.ev<string | null>(`document.querySelector('${BAR}').getAttribute("data-rbf-tip")`);
	const tipShows = () => page.ev<boolean>(`getComputedStyle(document.querySelector('${BAR}'), "::before").visibility === "visible" && getComputedStyle(document.querySelector('${BAR}'), "::before").content !== "none"`);
	const fill = async (percent: number) => {
		await page.type(`FILL${percent} go`);
		await page.key("Enter");
		await page.wait(`Math.abs(Number(document.querySelector('${BAR} [aria-valuenow]').getAttribute("aria-valuenow")) - ${percent}) < 0.02`, `a chat that's ${percent}% full`);
		await page.idle();
	};
	const line = async () => ({ bar: await page.seen(BAR), number: await page.seen(`${BAR} [data-figure-value]`), cache: await page.seen(`${LINE} [data-figure="cache"]`), cost: await page.seen(COST) });
	/**
	 * From now on notes each part that can be seen in any frame of the chat of `session`, which runs on Priced. The address
	 * changes a moment before the chat does, and Roam may keep the old one's line for it: then the model's name tells.
	 */
	const watch = (session: string) =>
		page.ev(`(() => { window.testSeen = []; window.testNew = false; const old = document.querySelector('${LINE}'); const look = () => { const line = document.querySelector('${LINE}'); if (line !== null && location.pathname.includes("${session}") && (line !== old || line.innerText.includes("Priced"))) { window.testNew = true; for (const part of ["context", "cost"]) if (line.querySelector('[data-figure="' + part + '"]')?.checkVisibility({ visibilityProperty: true })) window.testSeen.push(part); } requestAnimationFrame(look); }; look(); })()`);
	const seen = () => page.ev<string[]>("window.testNew ? [...new Set(window.testSeen)].sort() : ['no frame of the new chat']");
	const go = async (session: string) => {
		await page.ev(`document.querySelector('a[href*="${session}"]').click()`);
		await page.wait(`location.pathname.includes("${session}") && document.querySelector('${LINE}[data-rbf-context]')`, "the other chat");
	};
	return { wrong, is, ring, tip, tipShows, fill, line, watch, seen, go };
}

scenario("17 how full", async (page, engine, world) => {
	const { wrong, is, ring, tip, tipShows, fill, line } = tools(page);
	await page.chat(await world.chat(`Full ${engine}`));
	is("a new chat", [await line(), await ring(), await tip()], [{ bar: true, number: false, cache: false, cost: false }, { share: 0, color: SOFT.light, line: true }, "Context: 0% used, 0 of 151K before it compacts"]);
	const places = async () => [await page.rect("[data-composer-field]"), await page.rect(LINE)].map(({ y, height, width }) => [y, height, width].map(Math.round));
	const before = await places();
	// Of all the model holds. The ring counts to where Roam shortens the chat, at 75.4% of it.
	for (const [percent, share, says] of [[10, 13, "13% used, 20K"], [60.2, 80, "79% used, 120K"], [60.4, 80, "80% used, 121K"], [75, 99, "99% used, 150K"]] as const) {
		await fill(percent);
		const near = percent > 60.3;
		for (const look of ["light", "dark"] as const) {
			await page.dark(look === "dark");
			await pause(200);
			is(`the ring at ${percent}%, ${look}`, await ring(), { share, color: (near ? VIOLET : SOFT)[look], line: !near });
			if (percent === 10 || percent === 75) await page.snap(`17-ring-${percent}-${look}`);
		}
		await page.dark(false);
		is(`the words at ${percent}%`, await tip(), `Context: ${says} of 151K before it compacts`);
		is(`the number for the chat's card at ${percent}%`, await page.ev(`document.querySelector('${BAR}').getAttribute("data-rbf-percent")`), says.split("%")[0]);
		is(`the box and its line at ${percent}%`, await places(), before);
	}
	const { width, height } = await page.rect(RING);
	is("its size", [width, height], [16, 16]);
	is("a ring, not a disc", await page.ev(`getComputedStyle(document.querySelector('${RING}')).maskImage.startsWith("radial-gradient(")`), true);
	is("a screen reader hears the same", await page.ev(`document.querySelector('${BAR}').getAttribute("aria-description")`), await tip());
	is("its button", (await page.rect(BAR)).height, 24);

	// Its words: on pointing and on keyboard focus, and not over the open popover.
	const at = await page.at(BAR);
	is("no words unasked", await tipShows(), false);
	await page.point(at.x, at.y);
	await pause(700);
	// Our stand-in for Apple's engine has no pointer.
	if (engine === "chrome") is("pointed at", await tipShows(), true);
	await page.snap("17-tip");
	await page.press(BAR);
	await page.wait(`document.querySelector('[data-figure-detail="context"]')`, "Roam's popover");
	await pause(500);
	is("with the popover open", [await tipShows(), await page.ev<boolean>(`/cache/i.test(document.querySelector('[data-figure-detail="context"]').innerText)`)], [false, true]);
	await page.key("Escape");
	await page.point(5, 5);
	await page.focus();
	for (let i = 0; i < 9 && !(await page.ev(`document.activeElement?.matches('${BAR}')`)); i++) {
		await page.key("Tab");
		await pause(90);
	}
	is("reached with Tab", await tipShows(), true);
	await page.focus();

	// The widths, at 99%.
	const MODEL = `${LINE} [role="combobox"], ${LINE} [data-rbf-right] > :last-child button`;
	for (const wide of [800, 600, 460, 459, 339]) {
		await page.boxWidth(wide);
		const fits = await page.ev<boolean>(`(() => { const box = document.querySelector('${LINE}').getBoundingClientRect(); return [...document.querySelectorAll('${LINE} button')].filter((e) => e.checkVisibility()).every((e) => { const r = e.getBoundingClientRect(); return r.left >= box.left - 1 && r.right <= box.right + 9; }); })()`);
		is(`${wide} px`, [(await ring()) !== null, fits, await page.seen(MODEL)], [true, true, wide !== 339]);
		const left = await page.ev<number>(`(() => { const e = document.querySelector('${BAR}'); return e.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(e, "::before").width); })()`);
		is(`${wide} px: its words start in the box`, left >= (await page.rect("[data-composer-field]")).x - 1, true);
		await page.snap(`17-${wide}`);
	}
	// With the two send keys.
	for (const wide of [800, 600, 460, 459]) {
		await page.boxWidth(wide);
		await page.type("SLOW6 FILL75 go");
		await page.key("Enter");
		await page.working();
		await page.type("more");
		await page.wait(`document.querySelector("[data-rbf-keys]")`, "the send keys");
		const clash = await page.ev<boolean>(`(() => { const keys = document.querySelector("[data-rbf-keys]").getBoundingClientRect(); const bar = document.querySelector('${BAR}'); return bar.checkVisibility() && bar.getBoundingClientRect().left < keys.right; })()`);
		is(`${wide} px with the send keys`, [clash, (await ring()) !== null, await page.seen(MODEL)], [false, wide !== 459, wide >= 600]);
		await page.snap(`17-${wide}-keys`);
		await page.clear();
		await page.idle();
	}
	await page.boxWidth(339);
	await fill(10);
	is("339 px, not full", [(await line()).bar, await page.seen(MODEL)], [false, true]);
	return wrong;
});

scenario("17 what it costs, and the switches", async (page, engine, world) => {
	const { wrong, is, fill, line, watch, seen, go } = tools(page);
	const free = await world.chat(`Free ${engine}`, SHORT);
	const paid = await world.chat(`Paid ${engine}`, PRICED as never);
	await page.chat(free);
	is("a model with no price", (await line()).cost, false);
	await page.chat(paid);
	await fill(70);
	is("a model with a price and a key", [(await line()).cost, await page.ev(`document.querySelector('${COST}').innerText`)], [true, "$1.24"]);
	await page.snap("17-cost");
	// Its words start in the box, with the cost and the model at their right.
	for (const wide of [560, 539, 460, 400, 379, 341]) {
		await page.boxWidth(wide);
		const [left, top] = await page.ev<[number, number]>(`(() => { const e = document.querySelector('${BAR}'), s = getComputedStyle(e, "::before"); return [e.getBoundingClientRect().right - Number.parseFloat(s.width) - (s.boxSizing === "border-box" ? 0 : 16), Number.parseFloat(s.height)]; })()`);
		is(`${wide} px, the words with the cost`, [left >= (await page.rect("[data-composer-field]")).x, top < 80], [true, true]);
	}
	for (const wide of [600, 460]) {
		await page.boxWidth(wide);
		await page.type("SLOW5 FILL70 go");
		await page.key("Enter");
		await page.working();
		await page.type("more");
		await page.wait(`document.querySelector("[data-rbf-keys]")`, "the send keys");
		const parts = await page.ev<boolean>(`(() => { const all = [...document.querySelectorAll('[data-rbf-keys], ${LINE} button')].filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect()).sort((a, b) => a.left - b.left); const line = document.querySelector('${LINE}').getBoundingClientRect(); return all.every((each, i) => i === 0 || each.left >= all[i - 1].right - 1) && all.at(-1).right <= line.right + 9; })()`);
		is(`${wide} px, the keys and the cost: nothing lies over another`, [parts, (await line()).cost], [true, wide >= 600]);
		await page.snap(`17-${wide}-keys-cost`);
		await page.clear();
		await page.idle();
	}
	await page.size(1280, 900);

	const settings = async () => {
		await page.open(`${world.origin}${paid.path}?modal=pi.chrome.me/context-and-cost`);
		await page.wait(`document.querySelector('[data-rbf-switch="context priced"]')`, "the page with the switches");
		await pause(400);
	};
	const on = (name: string) => page.ev<string | null>(`document.querySelector('[data-rbf-switch="${name}"]')?.getAttribute("aria-checked") ?? null`);
	await settings();
	await page.snap("17-settings");
	is("the switches at first", [await on("context neon"), await on("cost neon"), await on("context priced"), await on("cost priced")], ["true", null, "true", "true"]);
	is("a row's height", Math.round((await page.rect("[data-rbf-figure-row=priced]")).height), 36);
	is("their names", await page.ev(`document.querySelector('[data-rbf-switch="cost priced"]').getAttribute("aria-label")`), "Cost, Priced");
	// Two in one moment.
	await page.ev(`(() => { for (const part of ["context", "cost"]) document.querySelector('[data-rbf-switch="' + part + ' priced"]').click(); })()`);
	await pause(1200);
	is("both pressed at once", [await on("context priced"), await on("cost priced")], ["false", "false"]);
	await settings();
	is("after a reload", [await on("context neon"), await on("context priced"), await on("cost priced")], ["true", "false", "false"]);
	await page.chat(free);
	is("the other model", (await line()).bar, true);

	// Each frame, from a chat to the one where both are off.
	await watch(paid.session);
	await go(paid.session);
	await page.wait(`document.querySelector('${LINE}[data-rbf-context="off"]')`, "the chat with both off");
	await pause(500);
	is("neither ever shows, also when it's nearly full", [await seen(), await line()], [[], { bar: false, number: false, cache: false, cost: false }]);
	return wrong;
});

scenario(
	"17 a subscription",
	async (page, engine, world) => {
		const { wrong, is, fill, line } = tools(page);
		const chat = await world.chat(`Plan ${engine}`, PRICED as never);
		await page.chat(chat);
		await fill(20);
		is("a price, and a login with an account", await line(), { bar: true, number: false, cache: false, cost: false });
		// The page's switch says why: it's there, and it's off.
		await page.open(`${world.origin}${world.projectPath}?modal=pi.chrome.me/context-and-cost`);
		await page.wait(`document.querySelector('[data-rbf-switch="cost priced"]')`, "the page with the switches");
		is("its switch", await page.ev(`document.querySelector('[data-rbf-switch="cost priced"]').getAttribute("aria-checked")`), "false");
		await page.ev(`document.querySelector('[data-rbf-switch="cost priced"]').click()`);
		await pause(1000);
		await page.chat(chat);
		await pause(500);
		is("once he switches it on", (await line()).cost, true);
		await page.open(`${world.origin}${world.projectPath}?modal=pi.chrome.me/context-and-cost`);
		await page.wait(`document.querySelector('[data-rbf-switch="cost priced"][aria-checked="true"]')`, "his switch, still on");
		await page.ev(`document.querySelector('[data-rbf-switch="cost priced"]').click()`);
		await pause(1000);
		return wrong;
	},
	{ account: true },
);

scenario("17 when Roam changes", async (page, engine, world) => {
	const { wrong, is, fill } = tools(page);
	await page.chat(await world.chat(`Changed ${engine}`, PRICED as never));
	await fill(70);
	const own = () => page.ev<(string | boolean)[]>(`[document.querySelector('${LINE}').hasAttribute("data-rbf-context"), document.querySelector('${LINE}').hasAttribute("data-rbf-cost"), document.querySelector("[data-rbf-ring]") !== null]`);
	is("as it is", await own(), [true, true, true]);
	for (const [what, from] of [["the number in the bar", "aria-valuenow"], ["the value", "data-figure-value"], ["the figure's name", "data-figure"], ["the figures' name", "data-composer-figures"]] as const) {
		await page.ev(`(() => { const e = document.querySelector('${BAR}'); window.testPart = e.closest("[${from}]") ?? e.querySelector("[${from}]"); window.testWas = window.testPart.getAttribute("${from}"); window.testPart.removeAttribute("${from}"); document.querySelector('${LINE}').append(document.createElement("i")); })()`);
		await pause(200);
		is(`without ${what}`, await own(), [false, false, false]);
		await page.ev(`(() => { window.testPart.setAttribute("${from}", window.testWas); document.querySelector('${LINE} > i').remove(); })()`);
		await pause(200);
		is(`with ${what} again`, await own(), [true, true, true]);
	}
	// Roam keeps the share from before while it loads.
	await page.ev(`document.querySelector('${BAR} [data-figure-value]').insertAdjacentHTML("afterend", "<span data-figure-loading></span>")`);
	await pause(200);
is("while it loads, nothing stands there", await page.seen(BAR), false);
	await page.ev(`(() => { document.querySelector('${BAR} [data-figure-loading]').remove(); document.querySelector('${BAR} [data-figure-value]').textContent = "–/200K"; })()`);
	await pause(200);
	is("and when Roam doesn't know", await page.seen(BAR), false);
	return wrong;
});

/** The answer about his login comes 1.5 seconds late. */
const LATE_LOGIN = (file: string, text: string) => (file === "server.ts" ? swap(text, "read: async (_nothing, ctx) =>", "read: async (_nothing, ctx) => (await new Promise((go) => setTimeout(go, 1500)), 0) ||") : text);

for (const account of [true, false])
	scenario(
		`17 while the login isn't known, ${account ? "a subscription" : "a key"}`,
		async (page, engine, world) => {
			const { wrong, is, line, watch, seen, go } = tools(page);
			const [free, paid] = [await world.chat(`Free ${engine}`, SHORT), await world.chat(`Paid ${engine}`, PRICED as never)];
			await page.chat(free);
			await pause(2000);
			await watch(paid.session);
			await go(paid.session);
			await pause(700);
			is("at first", await seen(), ["context"]);
			await pause(2500);
			is("in the end", [await seen(), (await line()).cost], [account ? ["context"] : ["context", "cost"], !account]);
			return wrong;
		},
		{ account, edit: LATE_LOGIN },
	);

let asked = 0;
scenario(
	"17 he signs in another way, with the chat open",
	async (page, engine, world) => {
		const { wrong, is, line } = tools(page);
		await page.chat(await world.chat(`Changes ${engine}`, PRICED as never));
		await pause(500);
		is("with a key", (await line()).cost, true);
		// Both engines ask one server process, so they wait for each other.
		asked++;
		for (let i = 0; i < 300 && asked < ENGINES.length; i++) await pause(100);
		process.env.STANDIN_NOW = "oauth";
		await pause(1500);
		is("then with an account", (await line()).cost, false);
		return wrong;
	},
	{
		edit: (file, text) =>
			file === "use-login.ts" ? swap(text, "30_000", "300") : file === "server.ts" ? swap(text, "(await asProvider({ workspace, thing: provider }, ctx)).info.value", "({ ...(await asProvider({ workspace, thing: provider }, ctx)).info.value, ...(process.env.STANDIN_NOW ? { method: process.env.STANDIN_NOW as \"oauth\" } : {}) })") : text,
	},
);

scenario(
	"17 slow switches",
	async (page, engine, world) => {
		const { wrong, is, watch, seen, go } = tools(page);
		const [free, paid] = [await world.chat(`Free ${engine}`, SHORT), await world.chat(`Paid ${engine}`, PRICED as never)];
		await page.chat(free);
		await watch(paid.session);
		await go(paid.session);
		await pause(700);
		is("nothing shows yet, and the bar has its room", [await seen(), Math.round((await page.rect(`${BAR} [aria-valuenow]`)).width)], [[], 16]);
		await pause(1800);
		is("then both", await seen(), ["context", "cost"]);
		return wrong;
	},
	{
		edit: (file, text) =>
			file === "figures.tsx"
				? swap(swap(text, "const mine = useHeld(MyPreferences, { key: FigureSwitches.name }, CURRENT);", "const [ready, setReady] = useState(false);\n	useLayoutEffect(() => void setTimeout(() => setReady(true), 1500), []);\n	const mine = useHeld(MyPreferences, ready ? { key: FigureSwitches.name } : undefined, CURRENT);"), "import { useLayoutEffect, useRef }", "import { useLayoutEffect, useRef, useState }")
				: text,
	},
);

scenario(
	"17 a save Roam refuses",
	async (page, _engine, world) => {
		const { wrong, is } = tools(page);
		await page.open(`${world.origin}${world.projectPath}?modal=pi.chrome.me/context-and-cost`);
		await page.wait(`document.querySelector('[data-rbf-switch="context priced"]')`, "the page with the switches");
		await pause(400);
		// The first is refused, the second isn't.
		await page.ev(`(() => { for (const model of ["long", "priced"]) document.querySelector('[data-rbf-switch="context ' + model + '"]').click(); })()`);
		await pause(1500);
		const on = (model: string) => page.ev<string>(`document.querySelector('[data-rbf-switch="context ${model}"]').getAttribute("aria-checked")`);
		const why = (model: string) => page.ev<boolean>(`(() => { const next = document.querySelector('[data-rbf-figure-row="${model}"]').nextElementSibling; return next !== null && !next.matches("[data-rbf-figure-row]") && next.innerText.trim() !== ""; })()`);
		is("the refused one is back and says why, and the other holds", [await on("long"), await why("long"), await on("priced"), await why("priced")], ["true", true, "false", false]);
		await page.snap("17-refused");
		return wrong;
	},
	{ edit: (file, text) => (file === "figure-settings.tsx" ? swap(text, "set!({ version: Figures.version,", 'set!({ version: JSON.stringify(next).includes("/long") ? 99 : Figures.version,') : text) },
);

scenario(
	"17 no models",
	async (page, _engine, world) => {
		const { wrong, is } = tools(page);
		await page.open(`${world.origin}${world.projectPath}?modal=pi.chrome.me/context-and-cost`);
		await page.wait(`document.querySelector("[data-rbf-figure-settings]")?.innerText.includes("No models yet")`, "a page that says there are none");
		is("its switches", await page.ev(`document.querySelectorAll("[data-rbf-switch]").length`), 0);
		return wrong;
	},
	{ model: false },
);

scenario("17 two chats beside each other", async (page, engine, world) => {
	const { wrong, is, fill } = tools(page);
	const chat = await world.chat(`Beside ${engine}`);
	await page.chat(chat);
	await page.type("HELPER please");
	await page.key("Enter");
	await page.wait(`document.querySelector("[data-subagents-summary]")`, "a helper", 25_000);
	await page.idle();
	await fill(70);
	const helper = await world.withAgent(chat.session, async (agent, ctx) => {
		const watched = await agent.subagents.watch(ctx);
		const [row] = watched.value.rows;
		await watched.stop();
		return row.conversation as string;
	});
	await page.open(`${world.origin}${chat.path}/-/~side/pi.subagents.pane/${helper}`);
	await page.wait(`document.querySelectorAll('${LINE}[data-rbf-context="on"]').length === 2`, "two lines");
	await pause(500);
	const says = await page.ev(`[...document.querySelectorAll('${LINE}')].map((e) => [e.closest("[data-subagents-pane]") !== null, e.querySelector("[data-rbf-ring]")?.getAttribute("data-rbf-ring") ?? null]).sort()`);
	is("each says its own", says, [[false, "near"], [true, "far"]]);
	return wrong;
});

// Roam's own two defaults decide what a full ring means, and a page can't read them.
scenario("17 where it compacts", async (page, engine, world) => {
	const { wrong, is, fill, tip } = tools(page);
	for (const [percent, compacts] of [[75.3, false], [75.6, true]] as const) {
		const chat = await world.chat(`At ${percent} ${engine}`);
		await world.withAgent(chat.session, (agent, ctx) => agent.setCompaction({ conversation: ROOT_MAIN, compaction: { enabled: true, keepRecentTokens: 1 } }, ctx));
		await page.chat(chat);
		await fill(percent);
		is(`${percent}%: the ring`, await tip(), `Context: ${compacts ? 100 : 99}% used, 151K of 151K before it compacts`);
		await page.type("one more");
		await page.key("Enter");
		await page.answer("msg=one more");
		await page.idle();
		await pause(2500);
		is(`${percent}%: Roam shortens it by itself`, await page.ev(`document.querySelector("[data-transcript-marker]") !== null`), compacts);
	}
	return wrong;
});

scenario("17 a model that says it holds a billion", async (page, engine, world) => {
	const { wrong, is, line } = tools(page);
	await page.chat(await world.chat(`Endless ${engine}`, ENDLESS as never));
	is("nothing used yet", (await line()).bar, false);
	await page.type("go");
	await page.key("Enter");
	await page.answer("msg=go");
	await page.idle();
	await pause(300);
	const says = () => page.ev(`getComputedStyle(document.querySelector('${BAR}'), "::before").content`);
	is("the tokens, and no ring", [await says(), await page.seen(RING), await page.seen(BAR)], ['"2K used"', false, true]);
	is("no number for the chat's card", await page.ev(`document.querySelector('${BAR}').hasAttribute("data-rbf-percent")`), false);
	await page.snap("17-words");
	await page.press(BAR);
	await page.wait(`document.querySelector('[data-figure-detail="context"]')`, "Roam's popover, still there");
	return wrong;
});

// Roam then says "75K/–".
scenario(
	"17 a model whose size nobody says",
	async (page, engine, world) => {
		const { wrong, is } = tools(page);
		await page.chat(await world.chat(`Unknown ${engine}`));
		await page.type("go");
		await page.key("Enter");
		await page.answer("msg=go");
		await page.idle();
		await pause(300);
		is("the tokens, and no ring", [await page.ev(`getComputedStyle(document.querySelector('${BAR}'), "::before").content`), await page.seen(RING)], ['"2K used"', false]);
		return wrong;
	},
	{ edit: (file, text) => (file === "figures.tsx" ? swap(text, "model?.contextWindow ?? (", "(undefined as number | undefined) ?? (") : text) },
);

// German words, as Roam writes them there.
scenario("17 in another language", async (page, engine, world) => {
	const { wrong, is, ring, tip, fill } = tools(page);
	await page.chat(await world.chat(`Andere ${engine}`));
	await fill(30);
	await page.ev(`document.querySelector('${BAR} [data-figure-value]').textContent = "60 Tsd./200 Tsd."`);
	await pause(200);
	is("the ring is still there", [(await ring())?.share, await tip()], [40, "Context: 39% used, 60K of 151K before it compacts"]);
	return wrong;
});
