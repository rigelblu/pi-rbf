import { boxOf, FILES_ITEM, GROUP, listen, openFiles, PLUS, tabNamed, telling, tells } from "./helpers-b.ts";
import { assert, BOX, clickOn, FRAME, goTo, inBoth, middleOf, pause, scenario, showPage, shows } from "./outie.ts";

type Said = { born: number };
const SEARCH = `[...document.querySelectorAll("a, button")].find((each) => /^search/i.test(each.innerText.trim()) && each.getBoundingClientRect().width > 0)`;
const DIALOG = `[...document.querySelectorAll("[role=dialog], dialog[open]")].at(-1)`;
const FILES_GROUP = `[...document.querySelectorAll("[data-pane-group]")].find((each) => [...each.querySelectorAll("[data-pane-tab]")].some((tab) => /files/i.test(tab.innerText)))`;
/** Whether the post is what's drawn on top at this point of it, from its top left corner. */
const onTop = (x: number, y: number) => `(() => { const r = ${FRAME}.getBoundingClientRect(); return document.elementFromPoint(r.x + ${x}, r.y + ${y}) === ${FRAME}; })()`;

scenario("31 around", (t) =>
	inBoth(t, async ({ w, engine, roam, s, saw }) => {
		await listen(w);
		await showPage(s, "around.html", telling("around", "<p>Plain words to read.</p><p style='height:1400px'>A long page.</p>"));
		await shows(w, 1);
		const { born } = await tells<Said>(w, "around");
		await pause(600);
		const same = async (what: string) => assert.equal((await tells<Said>(w, "around")).born, born, `${what}: the post is the same page, not loaded again`);
		const inSight = async (what: string) => {
			assert.equal(await w.evaluate(`(() => { const at = getComputedStyle(${FRAME}); return at.visibility + " " + at.opacity + " " + at.display; })()`), "visible 1 block", `${what}: the post is in sight`);
		};

		// A click elsewhere in Roam leaves the post in sight, also while the button is down.
		const box = await middleOf(w, BOX);
		await w.mouse("down", box.x, box.y);
		await pause(300);
		await inSight("while the mouse is down in the message box");
		await w.shot(`31-press-${engine}`);
		await w.mouse("up", box.x, box.y);
		await pause(300);
		await inSight("after that click");

		const drag = async (x: number, y: number, toX: number, toY: number) => {
			await w.mouse("down", x, y);
			for (let i = 1; i <= 8; i++) {
				await w.mouse("drag", x + ((toX - x) * i) / 8, y + ((toY - y) * i) / 8);
				await pause(25);
			}
		};

		// The line between the chat and the outie.
		for (const [into, by] of [[3, 70], [-3, -90]] as const) {
			const what = `the line, caught 3 px into the ${into > 0 ? "outie" : "chat"}`;
			const before = await boxOf(w, GROUP);
			await drag(before.x + into, 400, before.x + into + by, 400);
			await w.mouse("up", before.x + into + by, 400);
			await pause(500);
			const moved = (await boxOf(w, GROUP)).x - before.x;
			saw(what, `pulled ${by}, moved ${moved}`);
			assert.ok(Math.abs(moved - by) <= 2, `${what}: it follows the pointer: pulled ${by}, moved ${moved}`);
			await same(what);
		}

		/** Fails unless this element of Roam's reaches over the post, and is on top there. */
		const liesOver = async (what: string, code: string) => {
			const [over, post] = [await boxOf(w, code), await boxOf(w, FRAME)];
			const x = (Math.max(over.x, post.x) + Math.min(over.right, post.right)) / 2;
			const y = (Math.max(over.y, post.y) + Math.min(over.bottom, post.bottom)) / 2;
			saw(what, { it: [over.x, over.y, over.right, over.bottom], post: [post.x, post.y, post.right, post.bottom] });
			assert.ok(over.right > post.x && over.x < post.right && over.bottom > post.y && over.y < post.bottom, `${what} reaches over the post`);
			assert.ok(await w.evaluate(`${code}.contains(document.elementFromPoint(${x}, ${y}))`), `${what} lies over the post`);
		};

		// The + menu and Search.
		await clickOn(w, PLUS);
		assert.ok(await w.wait(FILES_ITEM), "Roam's + menu offers Files");
		await pause(300);
		await liesOver("the + menu", `${FILES_ITEM}.closest("[role=menu], [role=dialog], [role=listbox]")`);
		await clickOn(w, FILES_ITEM);
		assert.ok(await w.wait(`${tabNamed("files")} && !${FRAME}`), "Files opens beside the outie's tab, in front");
		await clickOn(w, tabNamed("outie"));
		assert.ok(await w.wait(FRAME), "the outie's tab brings the post back");
		await pause(500);
		await same("Files in front and back");

		await clickOn(w, SEARCH);
		assert.ok(await w.wait(DIALOG), "Search opens");
		await pause(500);
		assert.equal(await w.evaluate(onTop(100, 60)), false, "Search and what it dims lie over the post");
		await liesOver("Search", DIALOG);
		await w.key("Escape");
		assert.ok(await w.wait(`!(${DIALOG})`), "Search closes");

		/** Files, dropped on the outie's lower half. `moving`: let go while the pointer still moves, when WebKit already says that no button is down. */
		const drop = async (moving: boolean, name: string, born: number) => {
			const what = moving ? "let go while still moving" : "dropped";
			const tab = await boxOf(w, tabNamed("files"));
			const outie = await boxOf(w, GROUP);
			const to = { x: outie.x + outie.width / 2, y: outie.bottom - 40 };
			await drag(tab.x + tab.width / 3, tab.y + tab.height / 2, to.x, to.y);
			await pause(300);
			assert.ok(await w.wait(`document.querySelector("[data-drop]")`, 3000), `${what}: Roam marks where the tab would land`);
			assert.equal(await w.evaluate(`getComputedStyle(${FRAME}).opacity`), "0.5", `${what}: Roam's mark shows through the post`);
			if (!moving) await w.shot(`31-drop-${engine}`);
			if (moving) await w.mouse("last", to.x, to.y + 2);
			await w.mouse("up", to.x, to.y + (moving ? 2 : 0));
			assert.ok(await w.wait(`!document.querySelector("[data-drop]") && ${FRAME}`), `${what}: the drop is made, and the post is still up`);
			await pause(900);
			const [above, below] = [await boxOf(w, GROUP), await boxOf(w, FILES_GROUP)];
			saw(`after it's ${what}`, { outie: above, files: below });
			assert.ok(Math.abs(below.x - above.x) < 2 && below.y >= above.bottom - 2, `${what}: Files opens below the outie`);
			await inSight(`${what}: after the drop`);
			const post = await boxOf(w, FRAME);
			assert.ok(post.bottom <= above.bottom + 0.6, `${what}: the post fills the upper half`);
			assert.equal((await tells<Said>(w, name)).born, born, `${what}: the post above is the same page, not loaded again`);
		};
		await drop(false, "around", born);

		const next = await roam.session();
		await goTo(w, next);
		await showPage(next, "around.html", telling("next", "<p>Plain words to read.</p>"));
		await shows(w, 1);
		const again = await tells<Said>(w, "next");
		await pause(600);
		await openFiles(w);
		await clickOn(w, tabNamed("outie"));
		assert.ok(await w.wait(FRAME), "the outie's tab brings the post back");
		await pause(500);
		await drop(true, "next", again.born);
	}),
);
