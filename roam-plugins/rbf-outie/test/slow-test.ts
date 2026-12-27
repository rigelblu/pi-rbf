import { execFileSync } from "node:child_process";
import { readdirSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { savedInTurn } from "../store.ts";
import { listen, telling, tells } from "./helpers-b.ts";
import { assert, eventually, FRAME, inBoth, pause, PLUGIN, run, scenario, type Session, shows } from "./outie.ts";

/** A page that saves a new value as fast as it's answered, 50 at a time. */
const FLOOD = `<p>Saves without end.</p><script>const root = location.pathname.split("/").slice(0, 2).join("/") + "/"; let n = 0;
	const go = () => fetch(root + "!clicks", { method: "POST", body: JSON.stringify(["cm126.toc.me.flood", "x".repeat(50000) + n]) }).then(() => { n += 1; top.postMessage({ test: "flood", n }, "*"); go(); }, () => setTimeout(go, 50));
	setTimeout(() => { for (let i = 0; i < 50; i++) go(); }, 500);</script>`;
/** Saves each number 20 ms after the last, and 29 keys it made up. */
const COUNTS = `<p>Counts.</p><script>const root = location.pathname.split("/").slice(0, 2).join("/") + "/"; let n = 0; const at = {};
	const save = (key, text) => fetch(root + "!clicks", { method: "POST", body: JSON.stringify([key, text]) }).then((res) => res.ok);
	setInterval(async () => { const now = ++n; at[now] = Date.now(); if (await save("cm126.toc.me.count", String(now))) top.postMessage({ test: "counts", n: now, at }, "*"); }, 20);
	for (let i = 0; i < 29; i++) setTimeout(() => save("cm126.toc.me.made-up-" + i, "x"), 1000 + 100 * i);</script>`;

const served = (src: string) =>
	new Promise<number>((done, fail) => {
		get(src, { headers: { "sec-fetch-dest": "iframe", "sec-fetch-site": "cross-site" } }, (res) => {
			let bytes = 0;
			res.on("data", (chunk: Buffer) => (bytes += chunk.length));
			res.on("end", () => done(bytes));
		}).on("error", fail);
	});
/** Asks for a file as a browser does, and hangs up a moment later, before the answer, in the middle of it or after it. */
const hangUp = (at: URL, dest: string, after: number) =>
	new Promise<void>((done) => {
		const line = connect(Number(at.port), at.hostname, () => {
			line.write(`GET ${at.pathname} HTTP/1.1\r\nhost: ${at.host}\r\nsec-fetch-dest: ${dest}\r\nsec-fetch-site: cross-site\r\n\r\n`);
			setTimeout(() => line.resetAndDestroy(), after);
		});
		line.on("error", () => {}).on("close", () => done());
	});
/** Asks for a file as a page does, and takes the first of it after `wait` ms. `ahead`: how much memory the server has filled by then. */
const fetched = (url: URL, dest: string, wait = 0) =>
	new Promise<{ status?: number; bytes: number; ahead: number }>((done, fail) => {
		const memory = () => process.memoryUsage().arrayBuffers;
		const before = memory();
		get(url, { headers: { "sec-fetch-dest": dest, "sec-fetch-site": "cross-site" } }, async (res) => {
			await pause(wait);
			const ahead = memory() - before;
			let bytes = 0;
			res.on("data", (chunk: Buffer) => (bytes += chunk.length)).on("end", () => done({ status: res.statusCode, bytes, ahead }));
		}).on("error", fail);
	});
/** The store of the plugin that runs, to read what it wrote down. */
const savedIn = async (s: Session) => {
	const copy = readdirSync(tmpdir())
		.filter((each) => each.startsWith("outie-"))
		.map((each) => join(tmpdir(), each, "rbf-outie"))
		.sort((a, b) => statSync(b).birthtimeMs - statSync(a).birthtimeMs)[0]!;
	const { Store } = await import(join(copy, "contract.ts"));
	return () => s.roam.server.host.root(async (ctx: any) => JSON.parse(await (await ctx.get(Store, {})).saved({ session: s.id }, ctx)) as [string, string][], BACKGROUND_CONTEXT as any);
};

/** What gets written, in order, when the disk takes `takes` ms for each write in turn. */
const writes = (...takes: number[]) => {
	const written: string[] = [];
	const turns = savedInTurn(async (_chat, key, text) => {
		await pause(takes.shift() ?? 10);
		written.push(key + text);
	}, (error) => assert.fail(String(error)));
	return { written, close: turns.close, save: (key: string, text: string) => void turns.save("chat" as any, key, text) };
};

scenario("49 slow", async (t) => {
	const slow = writes(700);
	slow.save("a", "1");
	slow.save("a", "2");
	await pause(500);
	slow.save("a", "3");
	await pause(1500);
	assert.deepEqual(slow.written, ["a1", "a3"], "a slow write never lands on a newer one");
	const quits = writes(10, 200, 200, 200);
	quits.save("a", "1");
	for (const key of ["b", "c", "d"]) quits.save(key, "1");
	await pause(420); // it writes the second one now
	quits.close();
	await pause(1000);
	assert.deepEqual(quits.written, ["a1", "b1"], "once Roam quits, nothing more is written");
	await inBoth(t, async ({ w, engine, roam, s, saw }) => {
		await listen(w);
		let n = 0;
		/** The agent shows a file, by the command `pane.py` would run: Python's own parser is slow on these pages, in cmux too, and that isn't Roam's time. */
		const put = (name: string, html: string) => {
			const file = join(s.folder, `${name}.html`);
			writeFileSync(file, html);
			const script = join(s.folder, `${name}.sh`);
			writeFileSync(script, `exec '${join(PLUGIN, "roam-cmux")}' agent-pane show 'file://${file}'\n`);
			n += 1;
			return run(s, `/bin/sh ${script}`);
		};
		const post = async (name: string, html: string) => {
			const said = await put(name, html);
			assert.equal(said.code, 0, said.err);
			await shows(w, n, 20_000);
		};
		/** How long the server stands still at most while it serves the post in sight, and how long it takes. The test and the server are one process. */
		const serves = async () => {
			const src = await w.evaluate<string>(`${FRAME}.src`);
			await pause(500);
			const held = monitorEventLoopDelay({ resolution: 5 });
			held.enable();
			await pause(100);
			const from = performance.now();
			const bytes = await served(src);
			const took = performance.now() - from;
			await pause(100);
			held.disable();
			return { stood: held.max / 1e6, took, bytes };
		};

		for (const [name, piece] of [["img", "<img "], ["url", "url(/"]] as const) {
			const page = (bytes: number) => {
				const many = piece.repeat(bytes / piece.length);
				return telling(name) + (name === "url" ? `<!-- ${many} -->` : many);
			};
			await post(name, page(100_000));
			await tells(w, name);
			const small = await serves();
			saw(`0.1 MB of ${piece}, never closed`, small);
			assert.ok(small.bytes > 100_000, `the whole page comes: ${small.bytes} bytes`);
			assert.ok(small.stood <= 50, `0.1 MB of ${piece}: the server stands still for at most 50 ms, not ${small.stood}`);
			writeFileSync(join(s.folder, `${name}.html`), page(10_000_000));
			const large = await serves();
			saw(`10 MB of ${piece}`, large);
			assert.ok(large.bytes > 10_000_000, `the whole page comes: ${large.bytes} bytes`);
			assert.ok(large.took < 2000, `10 MB of ${piece} take less than 2 s, not ${large.took} ms`);
			writeFileSync(join(s.folder, `${name}.html`), page(100_000));
		}

		// A pipe by a picture's name: whoever opens it to read waits for good. The test shares the server's process, so if the server does, this scenario never ends.
		execFileSync("/usr/bin/mkfifo", [join(s.folder, "pipe.png")]);
		await post("pipe", `<img src="pipe.png" onerror="setInterval(() => top.postMessage({ test: 'no-picture' }, '*'), 40)">`);
		await tells(w, "no-picture");

		// A browser that hangs up while the server waits for a file. An error that nothing catches ends Roam's server, and with it every chat.
		writeFileSync(join(s.folder, "cut.mp4"), Buffer.alloc(3_000_000));
		writeFileSync(join(s.folder, "cut.png"), Buffer.alloc(3_000_000));
		await post("cut", telling("cut"));
		await tells(w, "cut");
		const here = await w.evaluate<string>(`${FRAME}.src`);
		const escaped: unknown[] = [];
		const note = (error: unknown) => void escaped.push(error);
		process.on("unhandledRejection", note);
		const openFiles = () => readdirSync("/dev/fd").length;
		const before = openFiles();
		for (const [name, dest] of [["cut.mp4", "video"], ["cut.png", "image"], ["cut.html", "iframe"]] as const) {
			for (let i = 0; i < 300; i++) await hangUp(new URL(name, here), dest, (i % 30) / 10);
		}
		await pause(1000);
		process.off("unhandledRejection", note);
		const left = openFiles() - before;
		saw("after 900 hang-ups", { escaped: escaped.length, filesLeftOpen: left });
		assert.deepEqual(escaped.map(String), [], `${engine}: no error escapes when a browser hangs up`);
		assert.ok(left < 20, `${engine}: the files are closed again, and not ${left} left open`);
		assert.ok((await served(here)) > 0, `${engine}: the next one gets its page`);

		// All chats share the server's memory, and a page can ask for any file beside it.
		const HUGE = 400_000_000;
		writeFileSync(join(s.folder, "huge.png"), "");
		truncateSync(join(s.folder, "huge.png"), HUGE);
		const came = await fetched(new URL("huge.png", here), "image", 1000);
		saw("a file of 400 MB", came);
		assert.deepEqual([came.status, came.bytes], [200, HUGE], `${engine}: a large file comes whole`);
		assert.ok(came.ahead < 20_000_000, `${engine}: the server reads no more of it than the browser takes, and not ${came.ahead} bytes ahead`);
		writeFileSync(join(s.folder, "huge.html"), "");
		truncateSync(join(s.folder, "huge.html"), HUGE);
		assert.equal((await fetched(new URL("huge.html", here), "iframe")).status, 500, `${engine}: a page that large is refused`);
		for (const [name, dest] of [["empty.css", "style"], ["empty.mp4", "video"]] as const) {
			writeFileSync(join(s.folder, name), "");
			const { status, bytes } = await fetched(new URL(name, here), dest);
			assert.deepEqual([status, bytes], [200, 0], `${engine}: an empty file comes empty: ${name}`);
		}

		const saved = await savedIn(s);
		const value = async () => (await saved()).find(([key]) => key.endsWith("flood"))?.[1] ?? "";
		await post("flood", FLOOD);
		await tells(w, "flood", "it.n > 100", 15_000);
		const written = new Set<string>();
		const from = performance.now();
		while (performance.now() - from < 5000) {
			written.add(await value());
			await pause(20);
		}
		const seconds = (performance.now() - from) / 1000;
		const { n: times } = await tells<{ n: number }>(w, "flood");
		saw("a post that saves without end", { asked: times, writtenDown: written.size, seconds });
		assert.ok(written.size <= 4 * seconds + 1, `it's written down at most four times a second, not ${written.size} times in ${seconds} s`);
		assert.ok(written.size > 1, "and it is written down");

		const sent = performance.now();
		const said = put("next", telling("next"));
		await tells(w, "next", "true", 15_000);
		const inSight = performance.now() - sent;
		saw("the next post is in sight after", `${Math.round(inSight)} ms`);
		assert.ok(inSight <= 1000, `the next post is in sight within 1 s, not ${inSight} ms`);
		assert.equal((await said).code, 0);

		// Roam quits in the middle of a page's saving. A chat of its own: its keys are counted.
		const chat = await roam.session();
		await w.evaluate(`void (history.pushState(null, "", ${JSON.stringify(chat.path)}), dispatchEvent(new PopStateEvent("popstate")))`);
		writeFileSync(join(chat.folder, "counts.html"), COUNTS);
		writeFileSync(join(chat.folder, "counts.sh"), `exec '${join(PLUGIN, "roam-cmux")}' agent-pane show 'file://${join(chat.folder, "counts.html")}'\n`);
		assert.equal((await run(chat, `/bin/sh ${join(chat.folder, "counts.sh")}`)).code, 0);
		await tells(w, "counts", "it.n > 200", 30_000);
		const last = await tells<{ n: number; at: Record<string, number> }>(w, "counts");
		const quit = Date.now();
		await roam.restart();
		const kept = await eventually("the saved values are there", await savedIn(chat), (all) => all.length > 0);
		const count = Number(kept.find(([key]) => key.endsWith("count"))?.[1]);
		// The page counts on a little after what it told: 20 ms a number.
		const lost = quit - (last.at[Math.min(count, last.n)]! + Math.max(0, count - last.n) * 20);
		saw("Roam quits in the middle", { saved: count, of: last.n, lostMs: lost, keys: kept.length });
		assert.ok(lost <= 350, `at most the last third of a second is lost, not ${lost} ms`);
		assert.equal(kept.length, 20, "of 30 made-up keys, 20 are kept");
	});
});
