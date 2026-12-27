import { boxOf, GROUP, listen, roamKey, tells } from "./helpers-b.ts";
import { assert, FRAME, inBoth, scenario, showPage, shows } from "./outie.ts";

type Said = { wide: number; content: number };
const PAGE = `<!doctype html><body style="font:14px system-ui;margin:12px"><p>${"Words that wrap at the edge. ".repeat(60)}</p>
<script>setInterval(() => top.postMessage({ test: "size", wide: innerWidth, content: document.documentElement.scrollWidth }, "*"), 40);</script>`;
const near = (a: number, b: number, by = 0.6) => Math.abs(a - b) <= by;

scenario("30 size", (t) =>
	inBoth(t, async ({ w, s, saw }) => {
		await listen(w);
		await showPage(s, "size.html", PAGE);
		await shows(w, 1);

		/** The post fills its view, and answers how much bigger than its own pixels it's drawn. */
		const fills = async (what: string, holds = "true") => {
			await tells(w, "size", holds);
			const said = await tells<Said>(w, "size");
			const [view, post] = [await boxOf(w, GROUP), await boxOf(w, FRAME)];
			const scale = post.width / said.wide;
			saw(what, { view: [view.x, view.right], post: [post.x, post.right], wide: said.wide, scale });
			assert.ok(near(post.x - view.x, 4), `${what}: 4 px at the left side, not ${post.x - view.x}`);
			assert.ok(near(view.right - post.right, 4), `${what}: 4 px at the right side, not ${view.right - post.right}`);
			assert.ok(post.bottom <= view.bottom + 0.6, `${what}: it doesn't run past the bottom of its view`);
			assert.ok(said.content <= said.wide, `${what}: nothing in the post runs past its edge: ${said.content} of ${said.wide}`);
			assert.ok(await w.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${what}: nothing runs past the edge of Roam's page`);
			return { scale, wide: said.wide, post };
		};

		const before = await fills("at first");
		assert.ok(near(before.scale, 1, 0.01), `at first its text is at its own size, not ${before.scale} times`);

		for (let i = 0; i < 3; i++) await roamKey(w, "=", "Equal");
		assert.equal(await w.evaluate("document.documentElement.style.fontSize"), "150%", "Roam's Bigger text is up to 150 %");
		const bigger = await fills("at 150 %", `it.wide < ${before.wide - 20}`);
		assert.ok(near(bigger.scale, 1.5, 0.01), `its text is 1.5 times as big, not ${bigger.scale}`);

		await roamKey(w, "0", "Digit0");
		assert.equal(await w.evaluate("document.documentElement.style.fontSize"), "", "Roam's Actual text size is back");
		const after = await fills("after Actual text size", `it.wide === ${before.wide}`);
		assert.ok(near(after.scale, 1, 0.01), `it's at its own size again, not ${after.scale} times`);
		assert.deepEqual(after.post, before.post, "the post is as before");

		for (let i = 0; i < 2; i++) await roamKey(w, "-", "Minus");
		const percent = Number.parseFloat(await w.evaluate("document.documentElement.style.fontSize"));
		assert.ok(percent < 100, `Roam's Smaller text is on, at ${percent} %`);
		const smaller = await fills(`at ${percent} %`, `it.wide > ${before.wide + 10}`);
		assert.ok(near(smaller.scale, percent / 100, 0.01), `its text is ${percent / 100} times as big, not ${smaller.scale}`);
	}),
);
