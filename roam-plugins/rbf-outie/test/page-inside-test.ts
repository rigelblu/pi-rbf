import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { boxOf, listen, telling, tells } from "./helpers-b.ts";
import { assert, FACE, FIXTURES, FRAME, goTo, inBoth, inPost, pause, scenario, showPage, shows } from "./outie.ts";

/** The page inside: what came with it, what it saved, and where its link took it. */
const inside = (name: string) => `<!doctype html><link rel="stylesheet" href="one.css"><style>@font-face { font-family: Inner; src: url(face.woff2) } body { margin: 4px; font: 12px sans-serif }</style>
<h1 id="h" style="margin:0">a page inside</h1><a id="here" href="#part">to the part</a><img id="picture" src="pic.png" width="20"><video id="film" src="clip.mp4" preload="auto" muted playsinline width="60"></video><div style="height:900px"></div><p id="part">the part</p><script src="one.js"></script>
<script>(() => {
	const got = { font: "no font" };
	document.fonts.load("16px Inner").then((all) => { if (all[0]?.status === "loaded") got.font = "its font"; }, () => {});
	try { localStorage.setItem("mine", "kept"); got.storage = localStorage.getItem("mine"); } catch (error) { got.storage = error.name; }
	setInterval(() => {
		const link = document.querySelector("#here").getBoundingClientRect(), film = document.querySelector("#film");
		top.postMessage({ test: "${name}", ...got,
			style: getComputedStyle(document.querySelector("#h")).color, script: window.ran === true, picture: document.querySelector("#picture").naturalWidth > 0, video: film.readyState >= 2,
			search: location.search, hash: location.hash, y: Math.round(scrollY), at: document.querySelector("#part").getBoundingClientRect().top, high: innerHeight,
			link: { x: link.x + link.width / 2, y: link.y + link.height / 2 } }, "*");
	}, 100);
})();</script>`;
type Inner = { font: string; storage: string; style: string; script: boolean; picture: boolean; video: boolean; search: string; hash: string; y: number; at: number; high: number; link: { x: number; y: number } };
type At = { x: number; y: number };

scenario("37 page inside", (t) =>
	inBoth(t, async ({ w, roam, s, saw }) => {
		await listen(w);
		const folder = join(s.folder, "inside");
		mkdirSync(folder, { recursive: true });
		for (const file of ["pic.png", "clip.mp4"]) cpSync(join(FIXTURES, "media", file), join(folder, file));
		cpSync(FACE, join(folder, "face.woff2"));
		writeFileSync(join(folder, "one.css"), "#h { color: rgb(1, 2, 3); font-size: 15px }");
		writeFileSync(join(folder, "one.js"), "window.ran = true;");
		writeFileSync(join(folder, "one.html"), inside("one"));
		writeFileSync(join(folder, "two.html"), inside("two"));

		const other = await roam.session();
		await goTo(w, other); // so there's a chat behind for Back to go to
		await goTo(w, s);
		const frames = `<style>iframe { display: block; width: 260px; height: 110px; margin: 6px 0; border: 0 }</style><iframe id="one" src="inside/one.html"></iframe><iframe id="two" src="file://${folder}/two.html?x=1#part"></iframe>
<script>setInterval(() => top.postMessage({ test: "holder", frames: Object.fromEntries([...document.querySelectorAll("iframe")].map((f) => { const r = f.getBoundingClientRect(); return [f.id, { x: r.x, y: r.y }]; })) }, "*"), 100);</script>`;
		await showPage(s, "holds.html", telling("post", frames));
		await shows(w, 1);
		await pause(1000);
		const { frames: where } = await tells<{ frames: Record<string, At> }>(w, "holder");

		for (const [name, how] of [["one", "a page inside"], ["two", "a page named by its whole path with ?x=1#part"]] as const) {
			const came = await tells<Inner>(w, name, `it.video && it.picture && it.font === "its font"`, 9000);
			saw(how, came);
			assert.equal(came.style, "rgb(1, 2, 3)", `${how} has its style`);
			assert.ok(came.script, `${how} has its script`);
			assert.ok(came.picture, `${how} has its picture`);
			assert.ok(came.video, `${how} has its video`);
			assert.equal(came.font, "its font", `${how} has its font`);
			assert.equal(came.storage, "kept", `${how} finds what it has saved`);
		}
		const two = await tells<Inner>(w, "two");
		assert.equal(two.search + two.hash, "?x=1#part", "what's after ? and # reaches the page");
		assert.ok(two.y > 100 && two.at < two.high, `and it opens at its part: scrolled to ${two.y}`);

		/** A real click on the link of a page inside, which goes to the part further down. */
		const follow = async (name: string, how: string) => {
			const before = await tells<Inner>(w, name);
			assert.equal(before.y, 0, `${how} stands at its top`);
			const link = await inPost(w, where[name]!.x + before.link.x, where[name]!.y + before.link.y);
			await w.click(link.x, link.y);
			const after = await tells<Inner>(w, name, "it.y > 100");
			assert.ok(after.at < after.high, `${how}: a link in it goes to its place on the page`);
			assert.equal(after.hash, "#part", `${how}: its address says so`);
		};
		const steps = await w.evaluate<number>("history.length");
		await follow("one", "a page inside");
		// Wheel the other one back to its top first: it opened at its part.
		const second = await inPost(w, where.two!.x + 100, where.two!.y + 60);
		for (let i = 0; i < 10 && (await tells<Inner>(w, "two")).y > 0; i++) await w.wheel(second.x, second.y, 0, -400);
		await follow("two", "a page named by its whole path");
		assert.equal(await w.evaluate("history.length"), steps, "Back has as many steps as before");
		const post = await boxOf(w, FRAME);
		assert.ok(post.width > 260, "the post itself wasn't taken anywhere");
		mkdirSync(join(s.folder, "further"), { recursive: true });
		writeFileSync(join(s.folder, "further/page.html"), `<p>Further on.</p><iframe src="beside.html"></iframe>`);
		writeFileSync(join(s.folder, "further/beside.html"), telling("beside it"));
		await showPage(s, "leads.html", `<script>location.replace("further/page.html")</script>`);
		await shows(w, 2);
		await tells(w, "beside it");
		await w.past(-1);
		assert.ok(await w.wait(`location.pathname.includes(${JSON.stringify(other.id)})`), "Back still goes to the chat before");
	}),
);
