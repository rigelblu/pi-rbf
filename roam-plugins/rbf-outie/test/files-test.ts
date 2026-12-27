import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { boxOf, listen, swipe, telling, tells, wordsInPost } from "./helpers-b.ts";
import { assert, BOX, FACE, FIXTURES, FRAME, inBoth, inPost, pane, pause, scenario, type Session, show, showPage, shows } from "./outie.ts";

const ffmpeg = (words: string[]) => execFileSync(process.env.OUTIE_FFMPEG!, ["-v", "error", "-y", ...words], { maxBuffer: 100_000_000 });
type Cut = { x: number; y: number; width: number; height: number };
/** How many dots the engine's pictures have to each point of the page: WebKit 2, Chrome 1. */
let fine = 1;
const dots = (name: string, { x, y, width, height }: Cut) =>
	ffmpeg(["-i", join(process.env.OUTIE_SHOTS!, `${name}.png`), "-vf", `crop=${Math.floor(width * fine)}:${Math.floor(height * fine)}:${Math.round(x * fine)}:${Math.round(y * fine)}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
const share = (all: Buffer, is: (at: number) => boolean) => {
	let count = 0;
	for (let at = 0; at < all.length; at += 3) if (is(at)) count++;
	return count / (all.length / 3);
};
const magenta = (all: Buffer) => share(all, (at) => all[at]! > 180 && all[at + 1]! < 80 && all[at + 2]! > 180);
const unlike = (a: Buffer, b: Buffer) => share(a, (at) => [0, 1, 2].some((i) => Math.abs(a[at + i]! - b[at + i]!) > 40));

/** `page.html?pops=6#light`: it turns green when it has both parts. In the outie it says so too. */
const ASKS = `<!doctype html><body style="margin:0;background:#fff"><div id="box" style="width:320px;height:180px;background:red"></div><script>
	if (location.search === "?pops=6" && location.hash === "#light") box.style.background = "lime";
	setInterval(() => top.postMessage({ test: "asks", has: location.search + location.hash }, "*"), 50);
</script>`;
const WAYS = `<script>
	addEventListener("message", (event) => { if (typeof event.data?.scroll === "number") scrollTo({ top: event.data.scroll, behavior: "instant" }); });
	setInterval(() => top.postMessage({ test: "ways", y: scrollY, tall: document.documentElement.scrollHeight }, "*"), 50);
</script>`;
type Size = { wide: number; high: number };
type Way = Cut & { way: string };

/** What Roam's server answers a frame that asks for this page. */
const served = (src: string) =>
	new Promise<string>((done, fail) => {
		get(src, { headers: { "sec-fetch-dest": "iframe", "sec-fetch-site": "cross-site" } }, (res) => {
			let text = "";
			res.on("data", (chunk) => (text += chunk));
			res.on("end", () => done(text));
		}).on("error", fail);
	});

scenario("38 files", (t) =>
	inBoth(t, async ({ w, engine, s, saw }) => {
		await w.dark(false);
		await w.shot(`38 start ${engine}`);
		fine = readFileSync(join(process.env.OUTIE_SHOTS!, `38 start ${engine}.png`)).readUInt32BE(16) / (await w.evaluate<number>("innerWidth"));
		await listen(w);
		cpSync(join(FIXTURES, "media/ways"), s.folder, { recursive: true });
		cpSync(join(FIXTURES, "media/pic.png"), join(s.folder, "pic.png"));
		cpSync(FACE, join(s.folder, "face.woff2"));
		const ways = readFileSync(join(s.folder, "ways.html"), "utf8") + WAYS;
		writeFileSync(join(s.folder, "ways.html"), ways);
		mkdirSync(join(s.folder, "deep"));
		ffmpeg(["-f", "lavfi", "-i", "color=c=magenta:s=2000x2000", "-frames:v", "1", join(s.folder, "deep/real.png")]);
		symlinkSync("deep/real.png", join(s.folder, "latest.png"));
		cpSync(join(s.folder, "deep/real.png"), join(s.folder, "100%.png"));
		ffmpeg(["-f", "lavfi", "-i", "color=c=magenta:s=640x640:d=2", "-pix_fmt", "yuv420p", join(s.folder, "film.mp4")]);
		writeFileSync(join(s.folder, "notes.txt"), `${"MMMMMMMM ".repeat(3)}\n`.repeat(3));
		cpSync(join(FIXTURES, "media/quiet.m4a"), join(s.folder, "quiet.m4a"));
		writeFileSync(join(s.folder, "one.pdf"), "%PDF-1.4\n%%EOF\n");

		// Measure the post once: every post here has this page's size.
		await showPage(s, "size.html", telling("size", `<script>setInterval(() => top.postMessage({ test: "high", wide: innerWidth, high: innerHeight }, "*"), 50);</script>`));
		await shows(w, 1);
		const { wide, high } = await tells<Size>(w, "high");

		let n = 1;
		const put = async (s: Session, url: string) => {
			const said = await show(s, url);
			assert.equal(said.code, 0, `${url} shows: ${said.err}`);
			await shows(w, ++n);
			await pause(1500);
		};
		const file = (name: string) => pathToFileURL(join(s.folder, name)).href;
		const shot = async (name: string) => {
			await w.shot(`38 ${name} ${engine}`);
			return `38 ${name} ${engine}`;
		};
		const post = async (): Promise<Cut> => ({ ...(await boxOf(w, FRAME)), width: wide, height: high });

		// The one page with the file beside it in 42 ways.
		await put(s, file("ways.html"));
		const { tall } = await tells<{ tall: number }>(w, "ways");
		await pause(2000);
		const frame = await boxOf(w, FRAME);
		const strips: number[] = [];
		for (let y = 0; strips.length === 0 || strips.at(-1)! + high < tall; y += high - 90) {
			await w.evaluate(`void ${FRAME}.contentWindow.postMessage({ scroll: ${y} }, "*")`);
			const at = await tells<{ y: number }>(w, "ways", `Math.abs(it.y - ${Math.min(y, tall - high)}) < 2`);
			await pause(400);
			await shot(`outie ${strips.length}`);
			strips.push(at.y);
		}

		writeFileSync(join(s.folder, "asks.html"), ASKS);
		await put(s, `${file("asks.html")}?pops=6#light`);
		assert.equal((await tells<{ has: string }>(w, "asks")).has, "?pops=6#light", "page.html?pops=6#light has both parts in the outie");
		const looked = await pane(s, ["check", "--wait", "5"]);
		const png = /\/\S+\.png/.exec(looked.out)?.[0];
		assert.ok(png, `the agent gets a picture: ${looked.out}${looked.err}`);
		const [red, green] = ffmpeg(["-i", png, "-vf", "crop=1:1:100:60", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
		assert.ok(red! < 100 && green! > 200, `and in the agent's look: its box is ${red}, ${green}`);

		/** A file of magenta, shown by itself: it fills the post's width from its top. */
		const byItself = async (what: string, url: string) => {
			await put(s, url);
			const at = await post();
			await pause(500);
			const seen = magenta(dots(await shot(what), { x: at.x + 10, y: at.y + 10, width: wide - 20, height: wide - 20 }));
			saw(what, `${Math.round(seen * 100)} % magenta`);
			assert.ok(seen > 0.95, `${what} shows: ${seen} of it is magenta`);
		};
		await byItself("a picture named 100%.png", file("100%.png"));
		await showPage(s, "holds.html", `<!doctype html><body style="margin:0;background:#fff"><img src="100%.png" style="width:100%">`);
		await shows(w, ++n);
		await pause(1500);
		const held = await post();
		assert.ok(magenta(dots(await shot("100 in a page"), { x: held.x + 10, y: held.y + 10, width: wide - 20, height: wide - 20 })) > 0.95, "a picture named 100%.png shows in a page");
		await byItself("a picture named by a link to it", file("latest.png"));

		await put(s, file("notes.txt"));
		const text = dots(await shot("a text file"), { ...(await post()), width: Math.min(wide, 180), height: 80 });
		const [dark, light] = [share(text, (at) => text[at]! < 80), share(text, (at) => text[at]! > 180)];
		saw("a text file", { dark, light });
		assert.ok(dark > 0.03 && light > 0.03, `a text file shows its words at the top: ${dark} dark and ${light} light`);

		await put(s, file("film.mp4"));
		await pause(1000);
		const video = await post();
		const middle = magenta(dots(await shot("a video"), { x: video.x + wide / 2 - 10, y: video.y + high / 2 - 10, width: 20, height: 20 }));

		await put(s, file("quiet.m4a"));
		const sound = await post();
		const player = dots(await shot("a sound"), { x: sound.x + wide / 2 - 140, y: sound.y + high / 2 - 20, width: 280, height: 40 });
		const drawn = share(player, (at) => player[at]! > 100);
		saw("a sound", `${Math.round(drawn * 100)} % of its middle is lighter than the black behind it`);
		assert.ok(drawn > 0.01, `a sound shows its player: ${drawn} of its middle is drawn`);

		await put(s, file("one.pdf"));
		const words = "A PDF doesn't show here. ⌥⇧O opens this page in your browser";
		assert.ok((await served(await w.evaluate<string>(`${FRAME}.src`))).includes(words), "the outie is served its own words for a PDF");
		const copied = await wordsInPost(w, { wide, high });
		saw("for a PDF the outie says", copied);
		assert.equal(copied, words, "for a PDF the outie says that it can't, and what to press");

		// From the picture, a swipe to the right goes to the post before.
		await put(s, `${file("asks.html")}?pops=6#light`);
		await put(s, file("latest.png"));
		await w.evaluate("void (window.said = {})");
		await swipe(w, -1);
		await tells(w, "asks");

		// Do this last, because it leaves Roam: the same page from its file, in the outie's size.
		assert.ok(await w.wait(BOX), "Roam is still up");
		await w.size(Math.round(wide), Math.round(high));
		await w.go(file("ways.html"));
		assert.ok(await w.wait(`location.protocol === "file:" && document.querySelectorAll(".row").length === 42`), "the page loads from its file, with 42 ways");
		await pause(3000);
		assert.equal(await w.evaluate("innerWidth"), wide, "at the outie's width");
		const rows = await w.evaluate<Way[]>(`[...document.querySelectorAll(".row")].map((row) => { const r = row.getBoundingClientRect(); return { way: row.dataset.way, x: r.x, y: r.y + scrollY, width: r.width, height: r.height }; })`);
		const fromFile: number[] = [];
		for (const [k, y] of strips.entries()) {
			await w.evaluate(`void scrollTo({ top: ${y}, behavior: "instant" })`);
			await pause(400);
			await shot(`file ${k}`);
			fromFile.push(await w.evaluate<number>("scrollY"));
		}
		/** The ways whose cells differ, and how much of each cell's own colour is in each picture: the inner page's orange, the modules' green. */
		const differs: Record<string, readonly [outie: boolean, file: boolean]> = {};
		let filled: boolean | undefined;
		for (const row of rows) {
			const k = strips.findIndex((y, i) => row.y >= Math.max(y, fromFile[i]!) && row.y + row.height <= Math.min(y, fromFile[i]!) + high);
			assert.ok(k >= 0, `${row.way} is whole in one of the pictures`);
			const outie = dots(`38 outie ${k} ${engine}`, { x: frame.x + row.x, y: frame.y + row.y - strips[k]!, width: row.width, height: row.height });
			const own = dots(`38 file ${k} ${engine}`, { x: row.x, y: row.y - fromFile[k]!, width: row.width, height: row.height });
			const [r, g, b] = row.way.startsWith("module") ? [119, 170, 51] : [255, 204, 136];
			const came = (all: Buffer) => share(all, (at) => Math.abs(all[at]! - r!) < 20 && Math.abs(all[at + 1]! - g!) < 20 && Math.abs(all[at + 2]! - b!) < 20) > 0.1;
			if (unlike(outie, own) > 0.01) differs[row.way] = [came(outie), came(own)];
			if (row.way === "frame made by a script") {
				const under = outie.subarray(Math.floor(row.width * fine) * 32 * fine * 3);
				filled = share(under, (at) => under[at]! < 240) > 0.05;
			}
		}
		saw("the ways that differ, and where the file came (in the outie, from its file)", differs);
		assert.deepEqual(
			differs,
			{ "frame made by a script": [false, true], "module script": [true, false], "module, inline": [true, false] },
			"drawn from its file and in the outie, the two pictures are the same, but for a script's frame (not there in the outie) and the two module scripts (only there)",
		);
		// What stands in the script's frame: Chrome draws its icon for a page that didn't come, and WebKit leaves it blank.
		assert.equal(filled, engine === "Chrome", `in the outie the script's frame is ${engine === "Chrome" ? "drawn, with Chrome's icon" : "blank"}`);
		assert.ok(middle > 0.9, `a video shows by itself: ${middle} of its middle is magenta`);
	}),
);
