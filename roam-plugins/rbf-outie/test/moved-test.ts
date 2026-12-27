import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { boxOf, GROUP, listen, swipe, tabNamed, telling, tells } from "./helpers-b.ts";
import { assert, BOX, DRAFT, emptyBox, FRAME, goTo, inBoth, inPost, pause, scenario, showPage, shows } from "./outie.ts";

type Said = { born: number; link?: { x: number; y: number } };
const CHAT = `[...document.querySelectorAll("[data-pane-group]")].find((each) => [...each.querySelectorAll("[data-pane-tab]")].some((tab) => /^chat/i.test(tab.innerText.trim())))`;
/** A post with a link to the page beside it, one that asks for a window of its own. */
const LINKING = `<!doctype html><body style="font:14px system-ui;margin:12px"><p><a id="link" href="beside.html" target="_blank">the page beside it</a></p><script>
	setInterval(() => { const { x, y, width, height } = document.querySelector("#link").getBoundingClientRect(); top.postMessage({ test: "linking", born: 0, link: { x: x + width / 2, y: y + height / 2 } }, "*"); }, 40);
</script>`;

scenario("43 moved", (t) =>
	inBoth(t, async ({ w, roam, s, saw }) => {
		await listen(w);
		writeFileSync(join(s.folder, "beside.html"), telling("beside", "<p>The page beside the post.</p>"));
		await showPage(s, "first.html", telling("first"));
		await shows(w, 1);
		await tells(w, "first");
		await pause(600);

		const tab = await boxOf(w, tabNamed("outie"));
		const chat = await boxOf(w, CHAT);
		const from = { x: tab.x + tab.width / 3, y: tab.y + tab.height / 2 };
		const to = { x: chat.x + chat.width / 2, y: chat.bottom - 40 };
		await w.mouse("down", from.x, from.y);
		for (let i = 1; i <= 8; i++) {
			await w.mouse("drag", from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
			await pause(25);
		}
		await pause(200);
		await w.mouse("up", to.x, to.y);
		await pause(900);

		/** The one outie, below the chat. */
		const below = async (what: string) => {
			assert.ok(await w.wait(FRAME), `${what}: the post is up`);
			await pause(600);
			const [above, outie, post] = [await boxOf(w, CHAT), await boxOf(w, GROUP), await boxOf(w, FRAME)];
			saw(what, { chat: [above.x, above.y, above.bottom], outie: [outie.x, outie.y, outie.bottom] });
			assert.ok(Math.abs(outie.x - above.x) < 2 && outie.y >= above.bottom - 2, `${what}: the outie is below the chat`);
			assert.ok(post.y >= outie.y && post.bottom <= outie.bottom + 0.6, `${what}: the post is in it`);
			assert.equal(await w.evaluate(`document.querySelectorAll("[data-outie]").length`), 1, `${what}: there's one outie`);
			assert.equal(await w.evaluate(`[...document.querySelectorAll("[data-pane-tab]")].filter((each) => each.querySelector("[data-outie-waits]")).length`), 1, `${what}: and one tab of it`);
		};
		/** The next key lands in the message box. */
		const types = async (what: string) => {
			await w.key("k");
			await pause(300);
			assert.equal(await w.evaluate(DRAFT), "k", `${what}: the next key lands in the message box`);
		};
		await below("after the drag");

		await emptyBox(w);
		await showPage(s, "linking.html", LINKING);
		await shows(w, 2);
		await below("the next post");
		await types("after the next post");

		const other = await roam.session();
		await goTo(w, other);
		await goTo(w, s);
		await shows(w, 2);
		await below("after another chat");

		await w.reload();
		assert.ok(await w.wait(BOX, 15_000), "the page loads again");
		await shows(w, 2);
		await below("after a page load");
		await emptyBox(w);
		await types("after a page load");

		await listen(w);
		const { link } = await tells<Said>(w, "linking");
		await pause(600);
		const at = await inPost(w, link!.x, link!.y);
		await w.click(at.x, at.y);
		await tells(w, "beside");
		assert.equal(await w.evaluate(`document.querySelectorAll("[data-outie-layer] iframe:not([inert])").length`), 1, "the page beside the post shows in the outie");
		await below("on the page beside the post");
		await pause(600);
		await swipe(w, -1, 90, 100);
		await tells(w, "linking");
		saw("two fingers to the right", "back to the post");
	}),
);
