import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Engine } from "./eyes.ts";
import { boxOf, listen, tells } from "./helpers-b.ts";
import { assert, type Edit, FACE, FRAME, inBoth, pause, scenario, showPage, shows, type Stage } from "./outie.ts";

const TIMES = 40;
/** Says the size its first script saw, and the size it has a while later. */
const BORN = `<!doctype html><meta charset="utf-8"><script>const first = innerWidth + "x" + innerHeight; setTimeout(() => setInterval(() => top.postMessage({ test: "born", first, now: innerWidth + "x" + innerHeight }, "*"), 30), 400);</script><p>A post</p><p style="height:2000px">Long.</p>`;
/** A card in a grid that measures itself once its font is there, some 20 ms after it starts, and lays a drawing under its words. */
const GRID = `<!doctype html><meta charset="utf-8"><style>
	@font-face { font-family: Face; src: url(face.woff2) }
	body { margin: 16px; font: 16px/1.35 Face, sans-serif } p { margin: 0 0 8px }
	.hm { box-sizing: border-box; border: 1px solid; padding: 16px 18px 18px }
	.grid { display: grid; grid-template-columns: 1.15fr 1.55fr 1.5fr; grid-template-rows: auto auto auto; grid-template-areas: "big big two" "big big w1" "news w2 new"; gap: 6px }
	section { border: 1px solid; padding: 12px }
	.big { grid-area: big; padding: 18px 20px; display: flex; flex-direction: column; min-height: 236px }
	.ask { font: 700 32px/1.2 serif; margin: 12px 0 0 }
	.two { grid-area: two; min-height: 128px } .w1 { grid-area: w1 } .news { grid-area: news } .w2 { grid-area: w2 } .new { grid-area: new }
</style><div class="hm"><p>Welcome</p><div class="grid">
	<section class="big"><p>A chat</p><p class="ask">What should we look at next?</p><code>a line of code</code><p>And a few words under it.</p></section>
	<section class="two"><p>Two things wait for an answer since this morning, and one of them is short.</p></section>
	<section class="w1"><p>The build passed on the second try, after the font was put beside the page.</p></section>
	<section class="news"><p>News from the other chats.</p></section><section class="w2"><p>A second note.</p></section><section class="new"><p>New chat</p></section>
</div></div><script>
document.fonts.ready.then(() => {
	const card = document.querySelector(".big"), canvas = document.createElement("canvas");
	canvas.style.cssText = "position:absolute;left:0;top:0;z-index:-1";
	card.style.position = "relative"; card.style.isolation = "isolate"; card.style.overflow = "hidden"; card.prepend(canvas);
	const box = card.getBoundingClientRect();
	canvas.width = Math.ceil(box.width / 6); canvas.height = Math.ceil(box.height / 6);
	canvas.style.width = canvas.width * 6 + "px"; canvas.style.height = canvas.height * 6 + "px";
});
setTimeout(() => setInterval(() => top.postMessage({ test: "grid", card: Math.round(document.querySelector(".big").getBoundingClientRect().height) }, "*"), 30), 500);
</script>`;

/** Shows the page as a new post `TIMES` times, and answers what each said. */
async function each<T>({ w, s }: Stage, name: string, html: string, n: { at: number }): Promise<T[]> {
	const all: T[] = [];
	for (let i = 0; i < TIMES; i++) {
		await showPage(s, `${name}-${n.at + 1}.html`, html);
		await shows(w, ++n.at);
		all.push(await tells<T>(w, name));
	}
	return all;
}
/** How tall the card is in the page from its file, at the post's size. This leaves Roam. */
async function fromFile({ w, s }: Stage, size: { width: number; height: number }) {
	await w.size(Math.round(size.width), Math.round(size.height));
	await w.go(pathToFileURL(join(s.folder, "from-file.html")).href);
	assert.ok(await w.wait(`location.protocol === "file:" && document.querySelector(".big canvas")`), "the page loads from its file");
	await pause(700);
	return w.evaluate<number>(`Math.round(document.querySelector(".big").getBoundingClientRect().height)`);
}
const ready = async ({ w, s }: Stage) => {
	await w.size(1700, 1440);
	await pause(500);
	await listen(w);
	copyFileSync(FACE, join(s.folder, "face.woff2"));
	writeFileSync(join(s.folder, "from-file.html"), GRID);
};

scenario("50 size", (t) =>
	inBoth(t, async (stage) => {
		const { w, saw } = stage;
		await ready(stage);
		const n = { at: 0 };
		const born = await each<{ first: string; now: string }>(stage, "born", BORN, n);
		const frame = await boxOf(w, FRAME);
		saw("sizes its first script saw", [...new Set(born.map((post) => post.first))]);
		for (const [i, post] of born.entries()) assert.equal(post.first, post.now, `post ${i + 1}: its first script sees the size that it keeps`);
		assert.equal(born[0]!.now, `${Math.round(frame.width)}x${Math.round(frame.height)}`, "which is the frame's");

		const grid = await each<{ card: number }>(stage, "grid", GRID, n);
		const size = await boxOf(w, FRAME);
		const own = await fromFile(stage, size);
		const heights = grid.map((post) => post.card);
		saw("the card's height, from its file and in the outie", [own, [...new Set(heights)]]);
		assert.equal(heights.filter((height) => height === own).length, TIMES, `it's as tall as from its file (${own}), ${TIMES} times of ${TIMES}: ${heights.join(" ")}`);
	}),
);

/** A post's frame without the script that holds the post's own up until its size is there: Chrome then starts it with no size, or 300 by 150. */
const UNSIZED: readonly Edit[] = [["inside.ts", "\tif (seen) ${sized(root)}\n", ""]];

scenario("50 size, control", (t) =>
	inBoth(
		t,
		async (stage) => {
			await ready(stage);
			const born = await each<{ first: string; now: string }>(stage, "born", BORN, { at: 0 });
			stage.saw("what its first script saw, and what it kept", [...new Set(born.map((post) => `${post.first} then ${post.now}`))]);
			assert.ok(born.some((post) => post.first !== post.now), `without the size script, at least one post's first script sees another size than the post keeps: ${born.map((post) => post.first).join(" ")}`);
		},
		{ edits: UNSIZED, engines: ["Chrome" satisfies Engine] },
	),
);
