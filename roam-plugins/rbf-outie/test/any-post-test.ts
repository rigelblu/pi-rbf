import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { listen, swipe, tells } from "./helpers-b.ts";
import { assert, BOX, eventually, FRAME, inBoth, inPost, middleOf, opened, pane, pause, scenario, show, shows } from "./outie.ts";

type Post = { name: string; picture: number; said: string; low: boolean };
const GONE = "This page's file isn't on this Mac now";
const WEBSITE = "https://a-website.invalid/a-page";
/** A post that says which it is, how wide the picture beside it is, and the outie's own words at its bottom. */
const page = (name: string) => `<!doctype html><body style="font:14px system-ui;margin:12px"><p>${name}</p><img src="pic.png"><p style="height:800px"></p><script>
	setInterval(() => { const note = document.querySelector("html > div[role=status]"); const at = note?.getBoundingClientRect();
		top.postMessage({ test: "page", name: ${JSON.stringify(name)}, picture: document.querySelector("img").naturalWidth, said: note?.textContent ?? "", low: !!at && at.bottom > innerHeight - 40 && at.bottom <= innerHeight }, "*"); }, 40);
</script>`;

scenario("41 any post", async (t) => {
	/** A picture of its own width for each post, so one from another folder shows. */
	const picture = (file: string, width: number) => execFileSync(process.env.OUTIE_FFMPEG!, ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=red:s=${width}x20`, "-frames:v", "1", file]);
	await inBoth(t, async ({ w, s, saw }) => {
		await listen(w);
		const is = (name: string, width = Number(name) * 10) => tells<Post>(w, "page", `it.name === "${name}" && it.picture === ${width}`);
		/** The website's post is a link to it, in the outie's own words. */
		const atWebsite = async () => {
			await pause(700);
			await w.evaluate("void (window.said = {})");
			await pause(300);
			assert.equal(await w.evaluate("window.said.page === undefined"), true, "the website's post is in sight, and no other");
		};
		const at: string[] = [];
		const put = async (address: string) => {
			const said = await show(s, address);
			assert.equal(said.code, 0, said.err);
			at.push(address);
			await shows(w, at.length);
			if (address === WEBSITE) await atWebsite();
			else await is(String(at.length));
			await pause(600);
		};
		/** A page of `pane.py`'s, with a picture put beside it. */
		const ofPane = async (name: string) => {
			const body = join(s.folder, `${name}.body.html`);
			writeFileSync(body, page(name));
			const made = await pane(s, ["page", "--call", `Post ${name}`, "--part", name, "--view", name, "--body-file", body, "--agent", "agy", "--turn", "1"]);
			assert.equal(made.code, 0, made.err);
			picture(join(dirname(fileURLToPath(made.out.trim())), "pic.png"), 70);
			return made.out.trim();
		};
		const own = (folder: string, name: string) => {
			mkdirSync(join(s.folder, folder), { recursive: true });
			writeFileSync(join(s.folder, folder, "page.html"), page(name));
			picture(join(s.folder, folder, "pic.png"), Number(name) * 10);
			return pathToFileURL(join(s.folder, folder, "page.html")).href;
		};

		// The first and last are pane.py's: one folder for both, so their picture is 70 wide.
		const first = await ofPane("1");
		const said = await show(s, first);
		assert.equal(said.code, 0, said.err);
		at.push(first);
		await shows(w, 1);
		await is("1", 70);
		await pause(600);
		await put(own("own", "2"));
		await put(WEBSITE);
		await put(own("other", "4"));
		const last = await ofPane("5");
		const also = await show(s, last);
		assert.equal(also.code, 0, also.err);
		at.push(last);
		await shows(w, 5);
		await is("5", 70);
		await pause(600);
		const width = (n: number) => (n === 1 || n === 5 ? 70 : n * 10);

		const box = await middleOf(w, BOX);
		/** ⌥⇧O asks for this post, once. */
		const browses = async (n: number, from: "the message box" | "the post") => {
			const where = from === "the message box" ? box : await inPost(w, 150, 300);
			await w.click(where.x, where.y);
			await pause(300);
			const before = opened().length;
			await w.browse();
			await eventually(`⌥⇧O opens post ${n}`, opened, (all) => all.length > before);
			await pause(600);
			const asked = opened().slice(before);
			saw(`⌥⇧O from ${from} at post ${n}`, asked);
			assert.equal(asked.length, 1, `from ${from} at post ${n}: once`);
			assert.ok(asked[0]!.endsWith(` ${at[n - 1]}`), `from ${from} it opens post ${n}, ${at[n - 1]}, not ${asked[0]}`);
		};
		await browses(5, "the message box");
		for (const n of [4, 3, 2, 1]) {
			await pause(500);
			await swipe(w, -1);
			await (n === 3 ? atWebsite() : is(String(n), width(n)));
			await browses(n, "the message box");
		}
		for (const n of [2, 3, 4, 5]) {
			await pause(1200);
			await swipe(w, 1);
			await (n === 3 ? atWebsite() : is(String(n), width(n)));
			saw("to the left", n);
			await browses(n, "the message box");
		}
		await pause(5000); // the post may open itself again only after this
		await browses(5, "the post");

		// Its file goes: nothing opens, and the outie or Roam says so.
		const body = await w.evaluate<string>("document.body.innerText");
		assert.ok(!body.includes(GONE), "Roam says nothing of it yet");
		rmSync(fileURLToPath(last));
		const before = opened().length;
		await pause(5000);
		const post = await inPost(w, 150, 300);
		await w.click(post.x, post.y);
		await pause(300);
		await w.browse();
		const note = await tells<Post>(w, "page", `it.said !== ""`);
		const from = Date.now();
		assert.equal(note.said, GONE, "pressed in the post, the outie says it");
		assert.ok(note.low, "at its bottom");
		await pause(3000);
		assert.equal((await tells<Post>(w, "page")).said, GONE, "it still says it after 3 s");
		await tells(w, "page", `it.said === ""`, 3000);
		saw("the words stood for", `${Date.now() - from} ms`);
		assert.ok(Date.now() - from < 5000, "they're gone after 4 s");

		await w.click(box.x, box.y);
		await pause(300);
		await w.browse();
		assert.ok(await w.wait(`document.body.innerText.includes(${JSON.stringify(GONE)})`), "pressed in the message box, Roam's own notice says it");
		await pause(1000);
		assert.equal(opened().length, before, "with its file gone, nothing opens");
		assert.ok(await w.evaluate(`!!${FRAME}`), "the post is still up");
	});
});
