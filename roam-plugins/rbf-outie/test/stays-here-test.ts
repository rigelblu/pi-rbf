import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { chmodSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { listen } from "../pages.ts";
import { chrome, webkit } from "./eyes.ts";
import { assert, BOX, FRAME, fresh, inPost, opened, pane, pause, post, run, scenario, show, shows } from "./outie.ts";

/** Keep this word the same as in test.sh, which fails a run that prints it. */
const MARK = "outie-marker-23";
/** Sends the plugin what it can't read, with the word in it, in each way a page has. */
const BAD = `<p>${MARK} in a bad post</p><script>const root = location.pathname.split("/").slice(0, 2).join("/") + "/";
for (const body of ["${MARK} {", '{"a":"${MARK}"', "null", '["cm126.toc.me.${MARK}"]', '[["${MARK}"],{}]', "${MARK}".repeat(80000)]) for (const what of ["!clicks", "!sight", "${MARK}"]) fetch(root + what, { method: "POST", body }).catch(() => {});
for (const path of ["${MARK}", "%${MARK}", "!in/${MARK}", "../${MARK}", "%2e%2e%2f${MARK}", "%00${MARK}", "bad.html/${MARK}", "${MARK}".repeat(30)]) { new Image().src = root + path; fetch(root + path).catch(() => {}); }
const says = ["http://[${MARK}", root + "${MARK}.html", root + "bad.html?${MARK}#${MARK}"]; addEventListener("click", () => { top.postMessage({ outieAt: says.shift() }, "*"); parent.postMessage({ outieBrowse: true }, "*"); });</script>`;
/** Breaks an agent's question about it, with the word in what it says: by an error, and by an answer that isn't JSON. */
const BREAKS = ['throw new Error("' + MARK + '")', 'return "' + MARK + '"'].map((how) => `<p>${MARK}</p><script>JSON.stringify = () => { ${how} };</script>`);
/** The command in the brief's Docs that counts the chats in Roam that had a post, over these folders. */
const COUNT = (folder: string) =>
	`find '${folder}' -maxdepth 1 -name '*.log' -exec cat {} + 2>/dev/null | awk -F'\\t' '$2 == "show" && match($3, /workspace=[^ ]+/) { w = substr($3, RSTART + 10, RLENGTH - 10); if (index($3, "caller=" w)) print substr($1, 1, 10), w }' | sort -u`;

scenario("23 stays here", async (t) => {
	// Roam's server runs in this process, and its workers write here too: this is its log.
	let log = "";
	const writes = [process.stderr, process.stdout].map((stream) => {
		const own = stream.write.bind(stream);
		stream.write = ((chunk: unknown, ...more: []) => ((log += String(chunk)), own(chunk as string, ...more))) as typeof stream.write;
		return () => void (stream.write = own);
	});
	const consoles = (["error", "log", "warn", "info", "debug"] as const).map((name) => {
		const own = console[name];
		console[name] = (...all: unknown[]) => ((log += `${all.map(String).join(" ")}\n`), own(...all));
		return () => void (console[name] = own);
	});
	try {
		const roam = await fresh();
		const posts = process.env.CM126_DIR!;
		const chats: string[] = [];
		const ports = new Set<string>();
		for (const eyes of [chrome, webkit]) {
			const s = await roam.session();
			chats.push(s.id.toUpperCase());
			const w = await eyes(s);
			try {
				assert.ok(await w.wait(BOX, 15_000), "the chat opens");
				const diff = join(s.folder, "change.diff");
				writeFileSync(diff, `diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-const a = 1;\n+const a = "${MARK}";\n`);
				await post(s, { call: `${MARK}?`, body: `<p style="height:3000px">${MARK} in a post's text</p>` });
				await shows(w, 1);
				await post(s, { more: ["--diff", diff], body: `<p>${MARK}</p>` });
				await shows(w, 2);
				await pause(900);
				const at = await inPost(w, 200, 200);
				await w.wheel(at.x, at.y, 0, 200);
				await w.click(at.x, at.y);
				assert.equal((await pane(s, ["check", "--wait", "0"])).code, 0);
				const closed = join(s.folder, "closed.html");
				writeFileSync(closed, `<p>${MARK} in a file nobody may read</p>`);
				chmodSync(closed, 0);
				assert.equal((await show(s, `file://${closed}`)).code, 0);
				await shows(w, 3);
				await pause(900);
				writeFileSync(join(s.folder, "bad.html"), BAD);
				assert.equal((await show(s, `file://${join(s.folder, "bad.html")}`)).code, 0);
				await shows(w, 4);
				await pause(1500);
				const was = opened().length;
				await w.click(at.x, at.y);
				await pause(1500);
				assert.deepEqual(opened().slice(was).map((each) => each.split("/").at(-1)), ["bad.html"], "a page that gives no address is opened itself");
				// The next press can open one more only after five seconds.
				await pause(5500);
				await w.click(at.x, at.y);
				await pause(1500);
				assert.equal(opened().length, was + 1, "one that names a file that isn't there opens nothing");
				// The browser doesn't open, for a page that puts words of its own behind its name.
				writeFileSync(join(posts, "open-fails"), "");
				await pause(5500);
				await w.click(at.x, at.y);
				await pause(1500);
				rmSync(join(posts, "open-fails"));
				assert.equal(opened().length, was + 2, "macOS is asked");
				for (const [i, page] of BREAKS.entries()) {
					writeFileSync(join(s.folder, `breaks-${i}.html`), page);
					assert.equal((await show(s, `file://${join(s.folder, `breaks-${i}.html`)}`)).code, 0);
					await shows(w, 5 + i);
					// As `show` asks a page with a diff or a diagram.
					const asked = await run(s, `${join(process.env.HOME!, ".config/pi/plugins/rbf-outie/roam-cmux")} browser x eval 1`);
					assert.match(asked.err, /^there's no picture of the outie: the page broke the question$/m, "the agent hears that its page broke the question");
				}
				ports.add(new URL(await w.evaluate<string>(`(${FRAME}).src`)).port);
				chmodSync(closed, 0o644);
			} finally {
				await w.close();
			}
		}
		// Where an agent in the plugin's door is told to knock.
		const notes = join(process.env.HOME!, ".local/state/rbf-outie");
		for (const name of readdirSync(notes)) ports.add(new URL(JSON.parse(readFileSync(join(notes, name), "utf8")).url).port);

		const listening = spawnSync("/usr/sbin/lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-a", "-p", String(process.pid)], { encoding: "utf8" })
			.stdout.split("\n").slice(1).filter(Boolean).map((line) => line.split(/\s+/)[8]!);
		t.diagnostic(`the plugin's ports: ${[...ports].join(", ")}; this Roam listens at ${listening.join(", ")}`);
		assert.equal(ports.size, 3, "the door, and a port for each chat's posts");
		for (const port of ports) for (const at of ["127.0.0.1", "[::1]"]) assert.ok(listening.includes(`${at}:${port}`), `the plugin's port ${port} is its own at ${at}, so \`localhost\` leads to no other program`);
		assert.deepEqual(listening.filter((each) => !/^(?:127\.0\.0\.1|\[::1\]):/.test(each)), [], "no port is open to another machine");

		// Another program has the first number it tries, at the other address.
		const another = createServer().listen(0, "::1");
		await new Promise((up) => another.once("listening", up));
		const taken = (another.address() as AddressInfo).port;
		const mine = createServer();
		const own = mine.listen.bind(mine) as (port: number, ...more: unknown[]) => typeof mine;
		let tries = 0;
		mine.listen = ((port: number, ...more: unknown[]) => own(tries++ === 0 ? taken : port, ...more)) as typeof mine.listen;
		const held = listen(mine);
		const got = await held.port;
		assert.ok(got !== `:${taken}` && tries === 2, `it takes another number: ${got}, not :${taken}`);
		assert.doesNotThrow(() => mine.emit("error", new Error("too many open files")), "an error that comes later is heard, and ends nothing");
		held.close();
		another.close();

		// A post made in cmux, as pane.py writes it there: its surface isn't its chat.
		writeFileSync(join(posts, "agent-of-cmux.log"), `${new Date().toISOString()}\tshow\tworkspace=AAAA pane=BBBB surface=CCCC caller=DDDD url=file:///x.html\n`);
		const counted = spawnSync("/bin/bash", ["-c", COUNT(posts)], { encoding: "utf8" });
		const lines = counted.stdout.trim().split("\n");
		t.diagnostic(`the count: ${lines.join(" | ")}`);
		assert.deepEqual(lines.map((line) => line.split(" ")[1]).sort(), [...chats].sort(), "the count prints one line for each chat with a post in Roam, and none for cmux");
		for (const line of lines) assert.match(line, /^\d{4}-\d{2}-\d{2} [0-9A-F-]{36}$/);

		await roam.server.stop(BACKGROUND_CONTEXT);
		// All this run wrote, but where the posts themselves lie: the posts folder, the agents' project folders, and these tests, which "22 install" copies too.
		const root = dirname(tmpdir());
		const found: string[] = [];
		let files = 0;
		let stores = 0;
		const walk = (folder: string) => {
			for (const each of readdirSync(folder, { withFileTypes: true })) {
				const path = join(folder, each.name);
				if (each.isDirectory()) {
					if (!/^(project-|posts-|install-)/.test(each.name) && !path.endsWith("/.config/pi/plugins")) walk(path);
				} else if (each.isFile()) {
					files++;
					if (each.name.endsWith(".sqlite")) stores++;
					try {
						if (readFileSync(path).includes(MARK)) found.push(path.slice(root.length));
					} catch (error) {
						if ((error as NodeJS.ErrnoException).code !== "EACCES") throw error;
					}
				}
			}
		};
		walk(root);
		t.diagnostic(`${files} files looked at, ${stores} of them stores; Roam's log has ${log.split("\n").length} lines`);
		assert.ok(statSync(join(posts, "pages")).isDirectory() && readdirSync(join(posts, "pages")).some((name) => name.endsWith(".html") && readFileSync(join(posts, "pages", name), "utf8").includes(MARK)), "the posts themselves do hold the word, so the look can find it");
		assert.ok(stores > 0, "Roam's stores are among the files looked at");
		assert.deepEqual(found, [], "no file of Roam's holds a word of a post");
		assert.ok(log.includes("rbf.outie: Error: the browser didn't open: 1"), "the plugin wrote to the log in this run, also that the browser didn't open");
		assert.ok(!log.includes(MARK) && !log.includes(MARK.slice(0, 10)), "Roam's log holds no word of a post");
	} finally {
		for (const undo of [...writes, ...consoles]) undo();
	}
});
