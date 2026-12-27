import { listen, openFiles, served, tabNamed, tells } from "./helpers-b.ts";
import { assert, clickOn, FRAME, goTo, inBoth, inPost, pause, scenario, type Session, showPage, shows, typeIn } from "./outie.ts";

type Said = { born: number; y: number; open: boolean; field: string; summary: { x: number; y: number }; input: { x: number; y: number } };
type App = { born: number; n: number };

const APP = `<p>The running app</p><script>const born = Math.random(); let n = 0; setInterval(() => top.postMessage({ test: "app", born, n: ++n }, "*"), 100);</script>`;
const page = (name: string, more = "") => `<!doctype html><body style="font:14px system-ui;margin:12px">
<details id="more"><summary id="summary">A file folded away</summary><p>its lines</p></details>
<p><input id="field"></p>${more}
<script>
	const born = Math.random();
	const mid = (at) => { const { x, y, width, height } = at.getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2 }; };
	setInterval(() => top.postMessage({ test: "${name}", born, y: Math.round(scrollY), open: document.querySelector("#more").open, field: document.querySelector("#field").value,
		summary: mid(document.querySelector("#summary")), input: mid(document.querySelector("#field")) }, "*"), 40);
	addEventListener("message", (event) => { if (event.data === "scroll") scrollTo(0, 700); });
</script>`;

scenario("29 left and back", (t) =>
	inBoth(t, async ({ w, roam, s, saw }) => {
		const app = await served(APP);
		try {
			await listen(w);
			const long = `<iframe src="${app.url}" style="width:100%;height:60px"></iframe>${"<p>A line of a long post</p>".repeat(60)}`;
			await showPage(s, "long.html", page("p1", long));
			await shows(w, 1);
			const first = await tells<Said>(w, "p1");
			await pause(600); // Chrome passes a click into a frame only once it has drawn it

			const summary = await inPost(w, first.summary.x, first.summary.y);
			await w.click(summary.x, summary.y);
			const opened = await tells<Said>(w, "p1", "it.open");
			const input = await inPost(w, opened.input.x, opened.input.y);
			await w.click(input.x, input.y);
			await typeIn(w, "half");
			await tells(w, "p1", `it.field === "half"`);
			await w.evaluate(`void ${FRAME}.contentWindow.postMessage("scroll", "*")`);
			await tells(w, "p1", "it.y === 700");
			const before = await tells<App>(w, "app", "it.n >= 3");

			const asLeft = async (what: string, at: App) => {
				const now = await tells<Said>(w, "p1");
				const counting = await tells<App>(w, "app");
				saw(what, { y: now.y, open: now.open, field: now.field, app: counting.n });
				assert.equal(now.born, first.born, `${what}: the post is the same page, not loaded again`);
				assert.equal(now.y, 700, `${what}: it's scrolled where the owner left it`);
				assert.equal(now.open, true, `${what}: the part is still open`);
				assert.equal(now.field, "half", `${what}: the word is still in its field`);
				assert.equal(counting.born, at.born, `${what}: the app is the same page`);
				assert.ok(counting.n > at.n, `${what}: the app has gone on counting, from ${at.n} to ${counting.n}`);
				assert.ok((await tells<App>(w, "app", `it.n > ${counting.n}`)).born === at.born, `${what}: the app still counts`);
				return counting;
			};

			const other = await roam.session();
			await goTo(w, other);
			assert.equal(await w.evaluate(FRAME + " !== null"), false, "the post is out of sight in another chat");
			await pause(1000);
			await goTo(w, s);
			await shows(w, 1);
			const after = await asLeft("after another chat", before);

			await openFiles(w);
			await pause(1000);
			await clickOn(w, tabNamed("outie"));
			assert.ok(await w.wait(FRAME), "the outie's tab brings the post back");
			await asLeft("after Files was in front", after);

			// 12 chats with a post each. The first is this one.
			const born = new Map([["p1", first.born]]);
			const chats: Session[] = [s];
			for (let i = 2; i <= 12; i++) {
				const chat = await roam.session();
				chats.push(chat);
				await goTo(w, chat);
				await showPage(chat, "short.html", page(`p${i}`));
				await shows(w, 1);
				born.set(`p${i}`, (await tells<Said>(w, `p${i}`)).born);
			}
			await w.evaluate("void (window.said = {})");
			await pause(2500);
			const loaded = await w.evaluate<Record<string, Said>>("window.said");
			const names = Object.keys(loaded).filter((name) => name !== "app").sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
			saw("posts still loaded after 12 chats", names.join(" "));
			assert.equal(await w.evaluate(`document.querySelectorAll("[data-outie-layer] iframe").length`), 10, "10 posts are kept");
			assert.deepEqual(names, Array.from({ length: 10 }, (_, i) => `p${i + 3}`), "the posts of the last 10 chats are still loaded");
			for (const name of names) assert.equal(loaded[name]!.born, born.get(name), `${name} is still the same page`);
		} finally {
			app.close();
		}
	}),
);
