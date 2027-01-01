import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { isPicture, numbersOf, picturesIn, saidFiles } from "../picture-rules.ts";
import { copyPlugin, ENGINES, type EngineName, openPage, type Page, pause, startWorld, type World } from "./roam.ts";

const BOX = "[data-composer-field]";
const TEXT = `${BOX} [data-message]`;
const ROW = "[data-rbf-pictures]";
const SENT = "[data-rbf-sent]";

/** Each test picture has a color of its own, which the row shows, and a width of its own, which the agent says. */
const PICTURES = { red: [220, 30, 30, 641], green: [30, 170, 60, 642], blue: [40, 70, 220, 643], gold: [230, 180, 20, 644], pink: [240, 120, 200, 645], teal: [20, 160, 170, 646] } as const;
type Color = keyof typeof PICTURES;
const COLORS = Object.keys(PICTURES) as Color[];

function png(color: Color): Buffer {
	const [red, green, blue, wide] = PICTURES[color];
	const chunk = (type: string, data: Buffer) => {
		const body = Buffer.concat([Buffer.from(type), data]);
		const all = Buffer.alloc(body.length + 8);
		all.writeUInt32BE(data.length, 0);
		body.copy(all, 4);
		all.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
		return all;
	};
	const head = Buffer.alloc(13);
	head.writeUInt32BE(wide, 0);
	head.writeUInt32BE(400, 4);
	head.set([8, 2, 0, 0, 0], 8);
	const line = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: wide }, () => [red, green, blue]).flat())]);
	return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: 400 }, () => line)))), chunk("IEND", Buffer.alloc(0))]);
}
const BYTES = Object.fromEntries(COLORS.map((color) => [color, png(color).toString("base64")])) as Record<Color, string>;

type Given = { readonly name: string; readonly of: Color | string; readonly mb?: number };

/** What these scenarios do to a page, and what they find wrong on it. */
function tools(page: Page) {
	const wrong: string[] = [];
	const is = (what: string, got: unknown, want: unknown) => {
		if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
	};
	/** Gives the box files as a paste or a drop does. `of`: one of our pictures, or else the file's text. `mb` makes it that big. */
	const give = async (how: "paste" | "drop", files: readonly Given[], into = TEXT) => {
		const all = files.map(({ name, of, mb = 0 }) => ({ name, mb, data: BYTES[of as Color] ?? Buffer.from(of).toString("base64") }));
		await page.ev(`(() => {
			const data = new DataTransfer();
			for (const { name, mb, data: text } of ${JSON.stringify(all)}) {
				const start = Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
				data.items.add(new File(mb === 0 ? [start] : [start, new Uint8Array(mb * 1024 * 1024 - start.length)], name, { type: name.endsWith(".png") ? "image/png" : "" }));
			}
			const to = document.querySelector(${JSON.stringify(into)});
			const at = to.getBoundingClientRect();
			for (const type of ${JSON.stringify(how === "paste" ? ["paste"] : ["dragenter", "dragover", "drop"])}) {
				const where = { bubbles: true, cancelable: true, composed: true, clientX: at.x + 5, clientY: at.y + 5 };
				const event = type === "paste" ? new ClipboardEvent(type, { clipboardData: data, ...where }) : new DragEvent(type, { dataTransfer: data, ...where });
				const field = type === "paste" ? "clipboardData" : "dataTransfer";
				if (event[field] !== data) Object.defineProperty(event, field, { value: data });
				to.dispatchEvent(event);
			}
		})()`);
		await pause(250);
	};
	/** The colors of the pictures in `where`, once each is drawn. */
	const colors = async (where: string) => {
		await page.wait(`[...document.querySelectorAll('${where} [data-rbf-picture]')].every((e) => e.dataset.rbfPicture === "shown" && e.querySelector("img").complete && e.dataset.paler === undefined)`, "drawn pictures", 9000).catch(({ message }) => wrong.push(message));
		return page.ev<Color[]>(`(() => {
			const colors = ${JSON.stringify(PICTURES)};
			return [...document.querySelectorAll('${where} [data-rbf-picture]')].map((each) => {
				const img = each.querySelector("img");
				if (!img?.naturalWidth) return "not drawn";
				const canvas = document.createElement("canvas");
				[canvas.width, canvas.height] = [img.naturalWidth, img.naturalHeight];
				const pen = canvas.getContext("2d");
				pen.drawImage(img, 0, 0);
				const dot = pen.getImageData(60, 60, 1, 1).data;
				const far = (color) => color.slice(0, 3).reduce((sum, part, i) => sum + Math.abs(part - dot[i]), 0);
				return Object.entries(colors).sort((a, b) => far(a[1]) - far(b[1]))[0][0];
			});
		})()`);
	};
	/** The names he can read in his words, or in the last message he sent. */
	const names = (where: string) => page.ev<string[]>(`[...document.querySelectorAll('${where}')].filter((e) => e.checkVisibility()).map((e) => e.querySelector('[data-mention-type="pi.prompt.skill"]') ? "a skill" : e.querySelector("[data-rbf-nth]") ? "Image " + e.querySelector("[data-rbf-nth]").dataset.rbfNth : e.querySelector('[data-file-chip="name"]')?.textContent ?? [...e.querySelectorAll("span")].map((s) => s.textContent.trim()).filter((s) => /^[\\w.-]+$/.test(s) && s !== "Upload").map((s) => s.replace(/^Upload(?=.)/, "")).sort((a, b) => b.length - a.length)[0])`);
	const words = async () => (await page.ev<string>(`[...document.querySelector(${JSON.stringify(TEXT)}).childNodes].map((n) => (n.nodeType === 3 || !(n.matches("[data-chip-id]") || n.querySelector("[data-chip-id]")) ? n.textContent : "#")).join("")`)).replace(/[\u200b\u2060\ufeff]/g, "").replaceAll("\u00a0", " ").replaceAll("’", "'");
	const limit = () => page.ev<string | null>(`document.querySelector("[data-rbf-limit]")?.textContent ?? null`);
	const height = async () => Math.round((await page.rect(BOX)).height);
	/** What the agent says it got, in its last answer. */
	const got = async () => {
		const said = /pictures=\[([\d,]*)\]/.exec((await page.answers()).at(-1) ?? "")?.[1];
		return said === undefined ? [] : said.split(",").map((wide) => COLORS.find((color) => PICTURES[color][3] === Number(wide)) ?? wide);
	};
	const send = async () => {
		const before = (await page.answers()).length;
		await page.key("Enter");
		await page.wait(`document.querySelectorAll("[data-transcript-answer]").length > ${before}`, "an answer", 25_000);
		await page.idle();
		await pause(300);
	};
	const ring = () => page.ev<number>(`[...document.querySelectorAll("${ROW} [data-rbf-picture]")].findIndex((e) => e.dataset.ringed === "")`);
	return { wrong, is, give, colors, names, words, limit, height, got, send, ring };
}

function scenario(name: string, act: (page: Page, engine: EngineName, world: World) => Promise<readonly string[]>, model = true) {
	it(name, async () => {
		const world = await startWorld({ plugins: [await copyPlugin()], model });
		await writeFile(join(world.folder, "logo.png"), png("teal"));
		try {
			const all = await Promise.allSettled(
				ENGINES.map(async (engine) => {
					const page = await openPage(engine, world);
					try {
						assert.deepEqual(await act(page, engine, world), []);
					} catch (error) {
						await page.snap("failed").catch(() => {});
						throw new Error(`${engine}: ${(error as Error).message}`);
					} finally {
						await page.close();
					}
				}),
			);
			const failed = all.flatMap((one) => (one.status === "rejected" ? [(one.reason as Error).message] : []));
			assert.equal(failed.join("\n"), "");
			assert.deepEqual(world.server.errors, [], "Roam's server says nothing went wrong");
		} finally {
			await world.close();
		}
	});
}

/** What a copy of the first message he sent gives. */
const COPY = `(() => { const words = document.querySelector("[data-transcript-user] p"); getSelection().selectAllChildren(words); const data = new DataTransfer(); const event = new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }); if (event.clipboardData !== data) Object.defineProperty(event, "clipboardData", { value: data }); words.dispatchEvent(event); getSelection().removeAllRanges(); return data.getData("text/plain"); })()`;

const PILLS = `${TEXT} [data-chip-id]`;
const SENT_PILLS = "[data-transcript-user] [data-mention-copy]";

scenario("14 pictures in the row and sent", async (page, engine, world) => {
	const { wrong, is, give, colors, names, words, limit, height, got, send } = tools(page);
	const chat = await world.chat(`Pictures ${engine}`);
	await page.chat(chat);
	is("the box without a picture", await height(), 50);
	await give("paste", [{ name: "image.png", of: "red" }]);
	await give("paste", [{ name: "image.png", of: "green" }]);
	await page.type("what's wrong here? ");
	is("two of one name, each at its place in his words", [await colors(ROW), await names(PILLS), await words()], [["red", "green"], ["Image 1", "Image 2"], "# # what's wrong here? "]);
	is("the box with a row", await height(), 150);
	await give("drop", [{ name: "image.png", of: "gold", mb: 30 }, { name: "image.png", of: "blue" }]);
	is("the first of two is over Roam's 25 MB", await colors(ROW), ["red", "green", "blue"]);
	const files = await mkdtemp(join(tmpdir(), "picked-"));
	await writeFile(join(files, "picked.png"), png("gold"));
	await page.giveFiles([join(files, "picked.png")]);
	await page.press("[data-rbf-plus]");
	await page.wait(`document.querySelector('[data-rbf-item="upload"]')`, "the menu");
	await pause(200);
	await page.press('[data-rbf-item="upload"]');
	await page.wait(`document.querySelectorAll("${ROW} [data-rbf-picture]").length === 4`, "a picked picture");
	is("picked from the +", [await colors(ROW), await limit()], [["red", "green", "blue", "gold"], null]);
	await page.snap("14-row");
	await page.type("so ");
	is("he writes on after the one he picked", (await words()).replace(/\s+/g, " "), "# # what's wrong here? # # so ");
	await give("paste", [{ name: "fifth.png", of: "pink" }]);
	await pause(600);
	is("a fifth", [await colors(ROW), await names(PILLS), await limit()], [["red", "green", "blue", "gold"], ["Image 1", "Image 2", "Image 3", "Image 4", "fifth.png"], "Your agent gets the first 4 pictures."]);
	const icons = await page.ev<string[]>(`[...document.querySelectorAll('${PILLS}')].map((e) => { const i = e.querySelector("[data-chip-kind] > :first-child"); const s = getComputedStyle(i, "::before"); return (i.querySelector("svg")?.checkVisibility() ? "Roam's " : "") + [s.maskImage.length, s.width].join(); })`);
	is("four picture icons, then a file's", [new Set(icons.slice(0, 4)).size, icons[4] !== icons[0], icons.every((icon) => /^\d{3,},16px$/.test(icon))], [1, true, true]);
	await page.snap("14-fifth");
	await send();
	is("sent: what he sees is what the agent got", [await colors(SENT), await got()], [["red", "green", "blue", "gold"], ["red", "green", "blue", "gold"]]);
	is("and the fifth is a name", await names(SENT_PILLS), ["Image 1", "Image 2", "Image 3", "Image 4", "fifth.png"]);
	await page.snap("14-sent");
	is("the box is empty again", [await height(), await limit()], [50, null]);

	// What no agent gets takes no place among the four.
	await give("paste", [{ name: "big.png", of: "pink", mb: 22 }, { name: "new.avif", of: "not one" }, { name: "liar.png", of: "no picture" }]);
	await give("paste", [{ name: "a.png", of: "red" }, { name: "b.png", of: "green" }, { name: "c.png", of: "blue" }, { name: "d.png", of: "gold" }]);
	await page.wait(`document.querySelectorAll("${ROW} [data-rbf-picture]").length === 4`, "four good ones", 9000).catch(({ message }) => wrong.push(message));
	// A pill that still uploads says more than its name.
	await page.wait(`document.querySelector('${TEXT} [data-upload="uploading"]') === null`, "the big one, uploaded", 20_000);
	is("four good ones after three the agent can't get", [await colors(ROW), await names(PILLS), await limit()], [["red", "green", "blue", "gold"], ["big.png", "new.avif", "liar.png", "Image 1", "Image 2", "Image 3", "Image 4"], null]);
	await send();
	is("sent so", [(await colors(SENT)).slice(4), await got()], [["red", "green", "blue", "gold"], ["red", "green", "blue", "gold"]]);
	is("and numbered as the agent counts", (await names(SENT_PILLS)).slice(5), ["big.png", "new.avif", "liar.png", "Image 1", "Image 2", "Image 3", "Image 4"]);

	// One he names himself is a word, and counts: the agent can only count what it got. A skill doesn't.
	await page.type("/check");
	await page.rows("skills", "check-prices");
	await page.key("Enter");
	await pause(200);
	await give("paste", [{ name: "a.png", of: "red" }]);
	await page.type("see @logo");
	await page.rows("files", "logo.png").catch(() => pause(1500));
	await page.key("Enter");
	await pause(300);
	is("a file he names", [await colors(ROW), await names(PILLS)], [["red"], ["a skill", "Image 1", "logo.png"]]);
	await give("paste", [{ name: "b.png", of: "green" }, { name: "c.png", of: "blue" }, { name: "d.png", of: "gold" }]);
	await pause(500);
	is("counts among the four", [await colors(ROW), await names(PILLS), await limit() !== null], [["red", "green", "blue"], ["a skill", "Image 1", "logo.png", "Image 3", "Image 4", "d.png"], true]);
	await send();
	is("as the agent has it", await got(), ["red", "teal", "green", "blue"]);
	is("sent, each with the number the agent would count", (await names(SENT_PILLS)).slice(-5), ["Image 1", "logo.png", "Image 3", "Image 4", "d.png"]);

	await page.chat(chat);
	await page.wait(`document.querySelectorAll("${SENT}").length === 3`, "the sent rows after a reload").catch(({ message }) => wrong.push(message));
	is("after a reload", await colors(SENT), ["red", "green", "blue", "gold", "red", "green", "blue", "gold", "red", "green", "blue"]);
	// The second of the two that are both called image.png.
	await page.ev(`document.querySelectorAll("${SENT} button")[1].scrollIntoView({ block: "center" })`);
	await pause(400);
	await page.ev(`(() => { const b = document.querySelectorAll("${SENT} button")[1]; b.focus(); b.click(); })()`);
	await page.wait(`document.querySelector("[role=dialog] img")?.naturalWidth > 0`, "the picture full screen");
	is("a press opens its own picture", await page.ev(`document.querySelector("[role=dialog] img").naturalWidth`), PICTURES.green[3]);
	await page.key("Escape");
	await page.wait(`!document.querySelector("[role=dialog]")`, "the chat again");
	await pause(500);
	is("and the keys are back on it", await page.ev(`document.activeElement === document.querySelectorAll("${SENT} button")[1]`), true);
	const copied = await page.ev<string>(COPY);
	// Of a file at the very end Roam's own copy leaves the path out too.
	const paths = copied.match(/\/uploads\/[^/]+\/[0-9a-f]{8}-(image|picked|fifth)\.png/g) ?? [];
	is("a copy has the paths", paths.length === 4 ? 4 : copied.replace(/\/\S*?\/(?=uploads)/g, "…"), 4);
	return wrong;
});

scenario("14 taking pictures out", async (page, engine, world) => {
	const { wrong, is, give, colors, names, words, height, got, send, ring } = tools(page);
	const chat = await world.chat(`Keys ${engine}`);
	await page.chat(chat);
	const end = () => page.ev(`(() => { const t = document.querySelector(${JSON.stringify(TEXT)}); t.focus(); getSelection().selectAllChildren(t); getSelection().collapseToEnd(); })()`).then(() => pause(80));
	/** Puts the cursor right before pill `n`, or after its space. */
	const beside = (n: number, side: "before" | "after") => page.ev(`(() => { const t = document.querySelector(${JSON.stringify(TEXT)}); t.focus(); const pill = t.querySelectorAll("[data-chip-id]")[${n}]; const range = document.createRange(); range.selectNode(pill); range.collapse(${side === "before"}); getSelection().removeAllRanges(); getSelection().addRange(range); })()`).then(() => pause(120));
	await give("paste", [{ name: "image.png", of: "red" }]);
	await colors(ROW);
	await page.press("[data-rbf-remove]");
	await pause(300);
	is("× empties the box, its space too", [await words(), await page.ev(`document.querySelector(${JSON.stringify(TEXT)}).hasAttribute("data-empty")`), await height()], ["", true, 50]);
	is("and the cursor is in the words", await page.ev(`document.activeElement === document.querySelector(${JSON.stringify(TEXT)})`), true);

	for (const [key, option] of [["Backspace", false], ["Backspace", true], ["Delete", false], ["Delete", true]] as const) {
		const what = `${option ? "⌥" : ""}${key}`;
		await give("paste", [{ name: "image.png", of: "red" }, { name: "image.png", of: "green" }, { name: "image.png", of: "blue" }]);
		await page.type("look");
		await colors(ROW);
		const back = key === "Backspace";
		await beside(1, back ? "after" : "before");
		await page.key(key, { option });
		await pause(200);
		is(`${what}, once`, [await colors(ROW), await ring(), await names(PILLS)], [["red", "green", "blue"], 1, ["Image 1", "Image 2", "Image 3"]]);
		if (engine === "chrome" && !option && back) await page.snap("14-ring");
		await page.key("ArrowDown");
		await pause(150);
		is(`${what}, and another key lets go`, await ring(), -1);
		await beside(1, back ? "after" : "before");
		await page.key(key, { option });
		await pause(150);
		await page.key(key, { option });
		await pause(300);
		is(`${what}, twice`, [await colors(ROW), (await words()).replace(/\s+/g, " ").trim()], [["red", "blue"], "# # look"]);
		await page.key("z", { command: true });
		await pause(500);
		is(`${what}, then ⌘Z`, [await colors(ROW), await names(PILLS)], [["red", "green", "blue"], ["Image 1", "Image 2", "Image 3"]]);
		await page.clear();
	}

	await give("paste", [{ name: "image.png", of: "red" }]);
	await colors(ROW);
	await page.type("later");
	await beside(0, "before");
	await give("paste", [{ name: "image.png", of: "green" }]);
	is("one put before an earlier one comes first", await colors(ROW), ["green", "red"]);
	await end();
	await send();
	is("as for the agent", [await colors(SENT), await got()], [["green", "red"], ["green", "red"]]);

	await page.type("here it's ");
	await give("paste", [{ name: "image.png", of: "gold" }]);
	await page.type("and there ");
	await give("paste", [{ name: "image.png", of: "pink" }]);
	await page.type("it's not");
	is("each stands where he pasted it", [await words(), await names(PILLS)], ["here it's # and there # it's not", ["Image 1", "Image 2"]]);
	await page.snap("14-places");
	await send();
	is("also once it's sent", await page.ev(`(() => { const all = [...document.querySelectorAll("[data-transcript-user] p")]; return [...all.at(-1).childNodes].map((n) => (n.nodeType === 3 ? n.textContent : "#" + (n.querySelector("[data-rbf-nth]")?.dataset.rbfNth ?? ""))).join("").replaceAll("’", "'"); })()`), "here it's #1 and there #2 it's not");
	await page.snap("14-places-sent");

	await page.type("SLOW6 go");
	await page.key("Enter");
	await page.working();
	await give("paste", [{ name: "image.png", of: "blue" }]);
	await colors(ROW);
	await end();
	await page.key("Backspace");
	await pause(150);
	await page.key("Escape");
	await pause(400);
	is("Escape with a ring lets go, and the agent works on", [await ring(), await page.ev(`document.querySelector("[data-composer-field] [data-rbf-stop]") !== null`)], [-1, true]);
	await page.key("Escape");
	await page.wait(`!document.querySelector("[data-composer-field] :is([data-rbf-stop], [data-composer-stop])")`, "the next Escape stops it", 4000).catch(({ message }) => wrong.push(message));
	is("and the picture stays", await colors(ROW), ["blue"]);
	return wrong;
});

scenario("14 pictures stay with their chat", async (page, engine, world) => {
	const { wrong, is, give, colors, names, got, send } = tools(page);
	const [chat, other] = [await world.chat(`Stays ${engine}`), await world.chat(`Other ${engine}`)];
	const go = async (to: { readonly session: string }) => {
		await page.ev(`document.querySelector('a[href*="${to.session}"]').click()`);
		await page.wait(`location.pathname.includes("${to.session}") && document.querySelector(${JSON.stringify(TEXT)})`, "the chat");
		await pause(600);
	};
	await page.chat(chat);
	await give("paste", [{ name: "image.png", of: "red" }, { name: "image.png", of: "green" }]);
	await page.type("mine");
	await colors(ROW);
	await go(other);
	is("another chat has none", await colors(ROW), []);
	await go(chat);
	is("and back", await colors(ROW), ["red", "green"]);
	await pause(600);
	await page.chat(chat);
	await page.wait(`document.querySelector("${ROW}")`, "the row after a reload").catch(({ message }) => wrong.push(message));
	is("after a reload", [await colors(ROW), await names(PILLS)], [["red", "green"], ["Image 1", "Image 2"]]);
	await page.clear();

	// A waiting message, taken back.
	await page.type("SLOW8 go");
	await page.key("Enter");
	await page.working();
	await give("paste", [{ name: "image.png", of: "blue" }]);
	await colors(ROW);
	await page.key("Enter", { option: true });
	await page.wait(`document.querySelector("[data-transcript-note]")`, "a waiting message");
	await page.press(`[data-transcript-action="edit"]`);
	await page.wait(`document.querySelector("${ROW} [data-rbf-picture]")`, "its picture, back in the box").catch(({ message }) => wrong.push(message));
	is("a waiting message taken back", await colors(ROW), ["blue"]);
	await page.idle();
	await page.clear();

	const start = async () => {
		await page.wait(`document.querySelector('[data-coding-start-composer] ${TEXT}')`, "the start screen");
		await pause(700);
		await page.focus();
	};
	await page.open(`${world.origin}${world.projectPath}`);
	await start();
	await give("paste", [{ name: "image.png", of: "gold" }, { name: "image.png", of: "pink" }]);
	await page.type("from the start");
	is("on the start screen", [await colors(ROW), await names(PILLS)], [["gold", "pink"], ["Image 1", "Image 2"]]);
	await page.snap("14-start");
	await go(other);
	await page.ev("history.back()");
	await start();
	is("another chat and back", await colors(ROW), ["gold", "pink"]);
	await page.key("Enter");
	await page.wait(`document.querySelector("${SENT}")`, "the sent row", 25_000);
	await page.idle();
	await pause(500);
	is("sent from there", [await colors(SENT), await got()], [["gold", "pink"], ["gold", "pink"]]);
	void send;
	return wrong;
});

it("14 rules", () => {
	const at = (name: string) => ({ machine: "m", path: `/home/me/Library/Application Support/Pi/uploads/chat/0a1b2c3d-${name}` });
	const file = (label: string, subject: object = at(label)) => ({ kind: "mention", id: label, type: "pi.files.file", label, subject });
	const skill = (n: number) => ({ kind: "mention", id: `s${n}`, type: "pi.prompt.skill", label: "x", subject: {} });
	const numbers = (value: readonly unknown[], not: readonly string[] = []) => {
		const { numbers, over } = numbersOf(picturesIn(value as never), ({ id }) => not.includes(id));
		return [Object.fromEntries(numbers), over];
	};
	assert.deepEqual(numbers([file("a.png"), "x", file("b.jfif")]), [{ "a.png": 1, "b.jfif": 2 }, false]);
	assert.deepEqual(numbers([file("liar.png"), file("a.png")], ["liar.png"]), [{ "a.png": 1 }, false], "one no agent gets takes no number");
	assert.deepEqual(numbers([file("a.png"), file("logo.png", { machine: "m", path: "/shop/logo.png" }), file("b.png")]), [{ "a.png": 1, "b.png": 3 }, false], "one he names counts");
	assert.deepEqual(numbers(["1", "2", "3", "4", "5"].map((n) => file(`${n}.png`))), [{ "1.png": 1, "2.png": 2, "3.png": 3, "4.png": 4 }, true]);
	assert.deepEqual(numbers([...Array(20).keys()].map(skill).concat(file("late.png") as never)), [{}, false], "Roam reads 20 mentions");
	const said = (...all: readonly (readonly [string, readonly string[]])[]) =>
		saidFiles(all.map(([label, got]) => ({ ...file(label), blocks: got.length })), ["text", ...all.flatMap(([, got]) => got)].map((type, i) => (i === 0 ? { type } : { type: "text", emptied: { type } }))).map(({ name, nth }) => [name, nth]);
	assert.deepEqual(said(["liar.png", ["text", "text"]], ["a.png", ["text", "image", "text"]], ["cut.png", []], ["b.png", ["text", "image", "text"]]), [["liar.png", undefined], ["a.png", 1], ["cut.png", undefined], ["b.png", 2]]);
	for (const [head, want] of [["\x89PNG\r\n\x1a\n", true], ["\xff\xd8\xff", true], ["GIF89a", true], ["RIFF1234WEBP", true], ["RIFF1234WAVE", false], ["<svg", false], ["", false]] as const)
		assert.equal(isPicture(Uint8Array.from(head, (letter) => letter.charCodeAt(0))), want, head);
});

scenario("14 uploads that wait or fail", async (page, engine, world) => {
	const { wrong, is, give, colors, names, got } = tools(page);
	// Roam sends a file with one XMLHttpRequest.
	const uploads = (how: "go" | "wait" | "fail") =>
		page.ev(`(() => {
			const all = (window.testUploads ??= { send: XMLHttpRequest.prototype.send, waiting: [] });
			const fail = (request) => setTimeout(() => request.dispatchEvent(new ProgressEvent("error")));
			for (const [request, body] of all.waiting.splice(0)) ${JSON.stringify(how)} === "fail" ? fail(request) : all.send.call(request, body);
			XMLHttpRequest.prototype.send = function (body) {
				if (!(body instanceof Blob) || ${JSON.stringify(how)} === "go") return all.send.call(this, body);
				if (${JSON.stringify(how)} === "fail") return fail(this);
				all.waiting.push([this, body]);
			};
		})()`);
	const now = () => page.ev<[number, number]>(`[document.querySelectorAll("${ROW} [data-rbf-picture]").length, document.querySelectorAll("${ROW} [data-rbf-picture=shown]").length]`);
	const go = async (to: { readonly session: string }) => {
		await page.ev(`document.querySelector('a[href*="${to.session}"]').click()`);
		await page.wait(`location.pathname.includes("${to.session}") && document.querySelector(${JSON.stringify(TEXT)})`, "the chat");
		await pause(700);
	};
	const [chat, other] = [await world.chat(`Uploads ${engine}`), await world.chat(`Elsewhere ${engine}`)];
	await page.chat(chat);
	await uploads("fail");
	await give("paste", [{ name: "image.png", of: "red" }]);
	await page.wait(`document.querySelector("[data-upload-retry]")`, "Roam's Retry");
	await pause(300);
	is("a failed one keeps Roam's pill", [await now(), await names(PILLS)], [[0, 0], ["image.png"]]);
	await uploads("go");
	await page.press("[data-upload-retry]");
	await page.wait(`document.querySelector("${ROW} [data-rbf-picture=shown]")`, "the picture, after Retry").catch(({ message }) => wrong.push(message));
	is("and after Retry it stands", [await colors(ROW), await names(PILLS)], [["red"], ["Image 1"]]);

	await uploads("wait");
	await give("paste", [{ name: "image.png", of: "green" }, { name: "image.png", of: "blue" }]);
	await pause(500);
	is("one on its way shows at once, paler", [await now(), await page.ev(`document.querySelectorAll("${ROW} [data-paler]").length`)], [[3, 3], 2]);
	await go(other);
	await go(chat);
	await pause(500);
	is("another chat and back, still on its way", await now(), [3, 3]);
	await page.focus();
	await page.key("Enter");
	await pause(600);
	await uploads("fail");
	await page.wait(`document.querySelectorAll('${PILLS}').length === 3`, "the message, back in the box").catch(({ message }) => wrong.push(message));
	await uploads("go");
	await page.press("[data-upload-retry]");
	await pause(6000);
	is("a message that came back has its pictures", [await colors(ROW), await names(PILLS)], [["red", "green", "blue"], ["Image 1", "Image 2", "Image 3"]]);
	await page.focus();
	await page.key("Enter");
	await page.wait(`document.querySelector("${SENT}")`, "the sent row", 20_000);
	await page.idle();
	await pause(400);
	is("and goes", [await colors(SENT), await got()], [["red", "green", "blue"], ["red", "green", "blue"]]);
	return wrong;
});

scenario("14 keys and selections", async (page, engine, world) => {
	const { wrong, is, give, colors, names, words, ring } = tools(page);
	await page.chat(await world.chat(`Selections ${engine}`));
	const text = JSON.stringify(TEXT);
	/** Without Escape, which would stop an agent. */
	const empty = async () => {
		await page.ev(`(() => { document.querySelector(${text}).focus(); document.execCommand("selectAll"); })()`);
		await pause(150);
		await page.key("Backspace");
		await pause(250);
	};
	const fill = async () => {
		if (!(await page.ev(`document.querySelector(${text}).hasAttribute("data-empty")`))) await empty();
		await page.type("here ");
		await give("paste", [{ name: "image.png", of: "red" }]);
		await page.type("more");
		await colors(ROW);
	};
	const flat = async () => (await words()).replace(/\s+/g, " ").trim();
	await fill();
	await page.ev(`(() => { document.querySelector(${text}).focus(); document.execCommand("selectAll"); })()`);
	await pause(150);
	await page.key("Backspace");
	await pause(300);
	is("⌘A and one Backspace empties the box", await flat(), "");

	/** The cursor right after the picture. */
	const after = () => page.ev(`(() => { const t = document.querySelector(${text}); t.focus(); const range = document.createRange(); range.setStartAfter(t.querySelector("[data-chip-id]")); getSelection().removeAllRanges(); getSelection().addRange(range); })()`).then(() => pause(150));
	await fill();
	await after();
	await page.key("Backspace", { shift: true });
	await pause(200);
	is("⇧Backspace puts the ring on", [await ring(), await names(PILLS)], [0, ["Image 1"]]);
	await page.key("Backspace", { shift: true });
	await pause(300);
	is("and then takes it out", await flat(), "here more");
	await page.key("z", { command: true });
	await pause(400);
	is("⌘Z brings it back", [await flat(), await names(PILLS)], ["here # more", ["Image 1"]]);
	await page.key("z", { command: true, shift: true });
	await pause(400);
	is("and ⇧⌘Z takes it out again", await flat(), "here more");

	await fill();
	await after();
	await page.ev(`document.querySelector(${text}).dispatchEvent(new InputEvent("beforeinput", { inputType: "deleteContentBackward", bubbles: true, cancelable: true }))`);
	await pause(200);
	is("an erasing key with no name puts the ring on too", [await ring(), await flat()], [0, "here # more"]);
	for (let i = 0; i < 3; i++) await page.ev(`document.querySelector(${text}).dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", code: "Backspace", repeat: true, bubbles: true, cancelable: true }))`);
	await pause(200);
	is("a held key never takes one out", await flat(), "here # more");
	await page.clear();

	for (const [key, where] of [["h", "after"], ["d", "before"], ["Backspace", "after"]] as const) {
		await fill();
		if (where === "after") await after();
		else await page.ev(`(() => { const range = document.createRange(); range.setStartBefore(document.querySelector('${PILLS}')); range.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(range); })()`);
		await pause(150);
		const press = () => page.ev(`document.querySelector(${text}).dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, ctrlKey: true, bubbles: true, cancelable: true }))`).then(() => pause(250));
		await press();
		const first = [await ring(), await flat()];
		await press();
		is(`⌃${key}, which erases on a Mac`, [first, await flat()], [[0, "here # more"], "here more"]);
	}
	await page.clear();

	await page.type("SLOW15 go");
	await page.key("Enter");
	await page.working();
	await fill();
	await after();
	await page.key("ArrowLeft");
	await pause(250);
	is("an arrow key onto it shows the ring", await ring(), 0);
	await page.key("Escape");
	await pause(400);
	is("Escape only lets go of it", [await ring(), await page.ev(`document.querySelector("[data-composer-field] [data-rbf-stop]") !== null`), await flat()], [-1, true, "here # more"]);
	await page.key("Escape");
	await page.wait(`!document.querySelector("[data-composer-field] :is([data-rbf-stop], [data-composer-stop])")`, "a stop from the next Escape", 3000).catch(({ message }) => wrong.push(message));
	// What he types right after Escape lands where his cursor was, and no cursor jumps later.
	await after();
	await page.key("ArrowLeft");
	await pause(200);
	await page.key("Escape");
	await page.type("x");
	await pause(1200);
	await page.type("y");
	const typed = await flat();
	is("typed right after Escape, beside the picture", ["here xy# more", "here #xy more", "here # xymore"].includes(typed) ? "beside it" : typed, "beside it");
	await page.key("Backspace");
	await page.key("Backspace");
	await pause(200);
	is("and taken back", await flat(), "here # more");
	await after();
	await page.key("ArrowLeft");
	await pause(200);
	await page.key("Backspace");
	await pause(300);
	is("Backspace on a selected one takes it out whole", await flat(), "here more");

	// At the very start, selected from the left.
	await empty();
	await give("paste", [{ name: "image.png", of: "red" }]);
	await page.type("first");
	await colors(ROW);
	await page.ev(`(() => { document.querySelector(${text}).focus(); getSelection().collapse(document.querySelector(${text}), 0); })()`);
	await pause(150);
	await page.key("ArrowRight");
	await pause(250);
	is("an arrow key from the left shows the ring", await ring(), 0);
	await page.key("Escape");
	await pause(400);
	is("and Escape lets go of that one too", await ring(), -1);

	await fill();
	const cut = await page.ev<boolean>(`(() => { const t = document.querySelector(${text}); t.focus(); document.execCommand("selectAll"); const data = new DataTransfer(); const fire = (type) => { const event = new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true }); if (event.clipboardData !== data) Object.defineProperty(event, "clipboardData", { value: data }); t.dispatchEvent(event); }; fire("cut"); window.testPaste = () => fire("paste"); return true; })()`);
	await pause(300);
	is("cut", [cut, await flat()], [true, ""]);
	await page.ev("window.testPaste()");
	await pause(900);
	is("and pasted, with its picture", [await flat(), await colors(ROW), await names(PILLS)], ["here # more", ["red"], ["Image 1"]]);
	return wrong;
});

scenario("14 a helper's chat, and a small window", async (page, engine, world) => {
	const { wrong, is, give, colors, got } = tools(page);
	const chat = await world.chat(`Small ${engine}`);
	await page.chat(chat);
	await give("paste", [{ name: "image.png", of: "red" }]);
	await colors(ROW);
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
	await page.wait(`document.querySelector("[data-subagents-pane] [data-message]")`, "the helper's chat");
	await pause(900);
	// A box without the cursor in it loses what's pasted once it gets the cursor, in Roam alone too.
	await page.ev(`document.querySelector("[data-subagents-pane] [data-message]").focus()`);
	await pause(200);
	await give("paste", [{ name: "image.png", of: "green" }], "[data-subagents-pane] [data-message]");
	is("a picture stands only in the box it was given to", [await colors(`[data-subagents-pane] ${ROW}`), await page.ev(`document.querySelectorAll("${ROW} [data-rbf-picture]").length`)], [["green"], 1]);
	await page.ev(`document.querySelector("[data-subagents-pane] [data-message]").focus()`);
	await page.key("Enter");
	await page.wait(`document.querySelector("[data-subagents-pane] ${SENT} [data-rbf-picture=shown]")`, "the helper's sent row", 20_000);
	is("each chat's message shows its own", [await colors(`[data-subagents-pane] ${SENT}`), await page.ev(`[...document.querySelectorAll("${SENT}")].length`)], [["green"], 2]);
	// A second one comes from the other chat's box. It shows only when both chats have a picture under the same number.
	is("one place for pictures in each message", await page.ev(`[...document.querySelectorAll("${SENT}")].map((e) => [...e.closest("[data-transcript-user]").firstElementChild.children].filter((one) => one.tagName === "DIV" && one.attributes.length === 0).length)`), [1, 1]);
	void got;

	await page.chat(chat);
	await give("paste", (["red", "green", "blue", "gold", "pink", "teal"] as const).map((of) => ({ name: "image.png", of })));
	await colors(ROW);
	for (const [wide, high] of [[1280, 900], [760, 900], [400, 900], [400, 400]] as const) {
		await page.size(wide, high);
		await pause(700);
		const [box, row, send, text] = [await page.rect(BOX), await page.rect(ROW), await page.rect("[data-composer-send]"), await page.rect(TEXT)];
		is(`${wide} by ${high}: the row is in the box`, [row.x >= box.x, row.right <= box.right + 0.5, row.y >= box.y, row.bottom <= text.y + 0.5], [true, true, true, true]);
		is(`${wide} by ${high}: his words and Send are on the screen`, [text.y >= 0 && text.y < high, send.bottom <= high], [true, true]);
		if (engine === "webkit") await page.snap(`14-${wide}x${high}`);
		const summary = await page.ev<number | null>(`document.querySelector("[data-subagents-summary]")?.getBoundingClientRect().bottom ?? null`);
		if (summary !== null) is(`${wide} by ${high}: the helpers stand over the box`, summary <= box.y + 0.5, true);
	}
	return wrong;
});

scenario("14 typing beside pictures", async (page, _engine, world) => {
	const { wrong, is, give, colors } = tools(page);
	// Only there do the test's letters come as key presses.
	if (page.name !== "webkit") return [];
	await page.chat(await world.chat(`Typing ${page.name}`));
	/** How long the page was busy with each of 80 letters: the middle one, and the 76th. */
	const busy = async () => {
		await pause(400);
		await page.ev(`(() => { window.testBusy = []; window.testType ??= document.addEventListener("keydown", (event) => { if (event.key.length !== 1) return; const from = event.timeStamp; const c = new MessageChannel(); c.port1.onmessage = () => window.testBusy.push(performance.now() - from); c.port2.postMessage(0); }, true) ?? true; document.querySelector(${JSON.stringify(TEXT)}).focus(); })()`);
		await page.type("a steady line of words to time ".repeat(3).slice(0, 80), 25);
		await pause(200);
		const all = (await page.ev<number[]>("window.testBusy")).sort((a, b) => a - b);
		return [all[40]!, all[76]!];
	};
	const without = await busy();
	await page.clear();
	await give("paste", [{ name: "image.png", of: "red" }, { name: "image.png", of: "green" }, { name: "image.png", of: "blue" }]);
	await colors(ROW);
	const beside = await busy();
	console.log(`typing beside three pictures, ${page.name}: ${beside.map((ms) => ms.toFixed(1))} ms, without ${without.map((ms) => ms.toFixed(1))} ms`);
	is("typing stays as fast, within 3 ms", beside.every((ms, i) => ms - without[i]! <= 3), true);
	return wrong;
});

scenario("14 what we can't draw, and what isn't what its name says", async (page, engine, world) => {
	const { wrong, is, give, colors, names, got, send } = tools(page);
	/** What the page's own downloads of files do from now on. */
	const downloads = (how: "go" | "fail") =>
		page.ev(`(() => { window.testFetch ??= window.fetch; window.fetch = (at, init) => (!String(at?.url ?? at).includes("/x/pi.files/download/") || "${how}" === "go" ? window.testFetch.call(window, at, init) : Promise.reject(new TypeError("planted"))); })()`);
	const chat = await world.chat(`Odd ${engine}`);
	await page.chat(chat);
	// A GIF's first bytes, and nothing after them.
	await give("paste", [{ name: "damaged.gif", of: "GIF89a and no more" }, { name: "a.png", of: "red" }]);
	await pause(1500);
	is("a damaged one keeps its name and its number", [await colors(ROW), await names(PILLS)], [["red"], ["damaged.gif", "Image 2"]]);
	await page.clear();

	await give("paste", [{ name: "b.heic", of: "green" }, { name: "prices.csv", of: "a,b" }, { name: "c.png", of: "blue" }]);
	await pause(1500);
	is("a picture with another name is one", [await colors(ROW), await names(PILLS)], [["green", "blue"], ["Image 1", "prices.csv", "Image 2"]]);
	await pause(600);
	await page.chat(chat);
	await pause(2500);
	is("also after a reload", [await colors(ROW), await names(PILLS)], [["green", "blue"], ["Image 1", "prices.csv", "Image 2"]]);
	await page.focus();
	await send();
	is("and for the agent", [await colors(SENT), await got()], [["green", "blue"], ["green", "blue"]]);

	await downloads("fail");
	await give("paste", [{ name: "liar.png", of: "no picture" }, { name: "a.png", of: "red" }]);
	await pause(7500);
	is("a failed download changes nothing that's known", [await colors(ROW), await names(PILLS)], [["red"], ["liar.png", "Image 1"]]);
	await page.clear();
	// Drawing his own file takes longer than the upload.
	await page.ev(`(() => { const decode = Image.prototype.decode; Image.prototype.decode = function () { return new Promise((go) => setTimeout(go, 1500)).then(() => decode.call(this)); }; })()`);
	await give("paste", [{ name: "b.png", of: "green" }]);
	await pause(3500);
	is("also when it landed before it was drawn", [await colors(ROW), await names(PILLS)], [["green"], ["Image 1"]]);
	return wrong;
});

scenario(
	"14 a send Roam refuses",
	async (page, _engine, world) => {
		const { wrong, is, give, colors, names } = tools(page);
		await page.open(`${world.origin}${world.projectPath}`);
		await page.wait(`document.querySelector('[data-coding-start-composer] ${TEXT}')`, "the start screen");
		await pause(1000);
		await page.focus();
		await give("paste", [{ name: "image.png", of: "red" }, { name: "image.png", of: "green" }]);
		await page.type("with no model");
		await colors(ROW);
		await page.key("Enter");
		await pause(6500);
		is("the message is back, with its pictures", [await page.ev(`document.querySelector(${JSON.stringify(TEXT)}).innerText.includes("with no model")`), await colors(ROW), await names(PILLS)], [true, ["red", "green"], ["Image 1", "Image 2"]]);
		return wrong;
	},
	false,
);
