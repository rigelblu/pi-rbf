import { boxOf, listen, pressable, telling, tells } from "./helpers-b.ts";
import { assert, BOX, clickOn, FRAME, inBoth, pause, scenario, showPage, shows } from "./outie.ts";

type Said = { born: number };
const STRIP = `document.querySelector("[data-coding-strip]")`;
const tabOf = (name: string) => `[...document.querySelectorAll("[role=tab]")].find((each) => /${name}/i.test(each.innerText))`;
/** The tabs' menu and the + menu: the strip's last and first button that isn't a tab. */
const MENUS = `[...document.querySelectorAll("[data-coding-strip] button")].filter((each) => each.getAttribute("role") !== "tab" && !each.matches("[data-coding-chip-close]"))`;
/** Each dot on the outie's tab that's in sight: Roam's own, one in the name, one on the icon. */
const DOTS = `(() => { const tab = ${tabOf("outie")}; const seen = (each) => { const r = each.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(each).display !== "none"; };
	const after = getComputedStyle(tab, "::after");
	return [...[...tab.querySelectorAll("[data-coding-unseen]")].filter(seen).map(() => "Roam's"), ...(after.content === '""' && parseFloat(after.width) > 2 ? ["drawn"] : []), ...(tab.innerText.match(/[•●]/g) ?? []).map(() => "in the name"), ...[...tab.querySelectorAll("[data-outie-waits=true]")].filter(seen).map(() => "on the icon")].join(", "); })()`;
const PAGE = telling("narrow", "<p>A post in a narrow window.</p>");

scenario("34 narrow", (t) =>
	inBoth(t, async ({ w, roam, s, saw }) => {
		await roam.session(); // so Roam's list has more than one chat
		await w.size(756, 900);
		await pause(800);
		await listen(w);
		const chatInFront = async (what: string) => assert.ok(await w.wait(`!${FRAME} && ${BOX}?.getBoundingClientRect().width > 100`), `${what}: the chat is in front`);
		const postInFront = async (what: string) => {
			assert.ok(await w.wait(FRAME), `${what}: the post is in front`);
			await pause(500);
			assert.ok(await w.evaluate(`(() => { const r = ${FRAME}.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === ${FRAME}; })()`), `${what}: nothing is over the post`);
		};
		const dots = async (what: string, expected: string) => {
			await w.wait(`${DOTS} === ${JSON.stringify(expected)}`);
			await pause(500);
			const seen = await w.evaluate<string>(DOTS);
			saw(what, `dots: ${seen || "none"}; the tab says ${await w.evaluate(`${tabOf("outie")}.innerText.trim()`)}`);
			assert.equal(seen, expected, what);
		};
		const press = async (code: string) => {
			await clickOn(w, code);
			await pause(700);
		};

		await showPage(s, "narrow.html", PAGE);
		assert.ok(await w.wait(tabOf("outie")), "the first post makes the outie's tab");
		await chatInFront("the first post waits behind Chat");
		await dots("the first post, unseen", "Roam's");

		await press(tabOf("outie"));
		await shows(w, 1);
		await postInFront("after a press on the outie's tab");
		const [strip, post] = [await boxOf(w, STRIP), await boxOf(w, FRAME)];
		saw("in front", { under: post.y - strip.bottom, left: post.x, right: await w.evaluate<number>("innerWidth") - post.right });
		assert.ok(Math.abs(post.y - strip.bottom) <= 0.6, `the post starts 0 px under the tabs, not ${post.y - strip.bottom}`);
		await dots("looked at", "");
		await pressable(w, "the tabs and buttons over the post", "[data-coding-strip] [role=tab], [data-coding-strip] button");

		await press(`document.querySelector("[data-coding-rail-open]")`);
		saw("rows of Roam's list", await pressable(w, "Roam's list", "[data-coding-drawer] a, [data-coding-drawer] button"));
		await w.click(748, 450);
		await pause(700);
		await postInFront("after a press beside the list");

		for (const [what, which] of [["the tabs' menu", `${MENUS}.at(-1)`], ["the + menu", `${MENUS}[0]`]] as const) {
			await press(which);
			saw(`rows of ${what}`, await pressable(w, what, "[role=dialog] button, [role=dialog] a, [role=menuitem], [role=option]"));
			await w.key("Escape");
			await pause(700);
			await postInFront(`after ${what} closes`);
		}

		await press(tabOf("chat"));
		await chatInFront("a press on Chat");

		await showPage(s, "narrow.html", PAGE);
		await dots("a later post, unseen", "in the name");
		assert.equal(await w.evaluate(`${tabOf("outie")}.innerText.trim()`), "Outie ●", "it shows after the tab's name");
		await showPage(s, "narrow.html", PAGE);
		await dots("and one more, still unseen", "in the name");
		await chatInFront("posts that come while the owner reads the chat");

		// Pulled wide within 3 s of the post opening.
		await clickOn(w, tabOf("outie"));
		await shows(w, 3);
		const opened = Date.now();
		const { born } = await tells<Said>(w, "narrow");
		await w.evaluate(`void (window.it = ${FRAME})`);
		assert.ok(Date.now() - opened < 2500, "the window is pulled within 3 s of the post opening");
		await w.size(1280, 900);
		const same = async (what: string) => {
			assert.ok(await w.wait(`${FRAME} === window.it`), `${what}: the same frame`);
			await pause(600);
			assert.equal((await tells<Said>(w, "narrow")).born, born, `${what}: the post is the same page, not loaded again`);
			assert.equal(await w.evaluate(`document.querySelectorAll("[data-outie-layer] iframe").length`), 1, `${what}: there's one post`);
		};
		await same("pulled to 1,280");
		const [box, beside] = [await boxOf(w, BOX), await boxOf(w, FRAME)];
		assert.ok(box.width > 100 && beside.x >= box.right, "it stands beside the chat");
		await dots("wide, and looked at", "");

		await w.size(756, 900);
		await pause(600);
		await same("narrow again");
		await postInFront("narrow again");
		const chat = await w.evaluate<string>("location.pathname");
		await w.past(-1);
		await chatInFront("Back");
		assert.equal((await w.evaluate<string>("location.pathname")).split("/").slice(0, 5).join("/"), chat.split("/").slice(0, 5).join("/"), "it's the same chat");
	}),
);
