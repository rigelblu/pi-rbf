import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { ask, ASKABLE, told } from "./helpers-a.ts";
import { swipe } from "./helpers-b.ts";
import { assert, BOX, FIXTURES, FRAME, goTo, inBoth, pause, PLUGIN, scenario, show, showPage, shows } from "./outie.ts";

const GONE = "This page's file isn't on this Mac now";
const disk = (...words: string[]) => execFileSync("/usr/bin/hdiutil", words, { stdio: "pipe", encoding: "utf8" });

/** What the server part reads with a call that all chats wait for. A disk torn off answers at once, one that sleeps or is far away doesn't, and no test has such a disk. */
const waits = () =>
	["chat.ts", "commands.ts", "pages.ts", "picture.ts", "server.ts", "store.ts"].flatMap((file) =>
		readFileSync(join(PLUGIN, file), "utf8").split("\n").filter((line) => !line.trim().startsWith("//")).flatMap((line) => line.match(/\w+Sync\([^,)]*/g) ?? []),
	);

scenario("51 disk goes", async (t) => {
	assert.deepEqual(waits(), ["readFileSync(join(homedir(", "mkdirSync(NOTES", "writeFileSync(note", "rmSync(note"], "all chats wait only for files on the startup disk: cmux's settings and Roam's own note");
	await inBoth(t, async ({ w, engine, roam, s, saw }) => {
		// A small disk of the test's own. It's mounted out of sight, and torn off as an external drive is when its cable slips.
		const root = mkdtempSync(join(tmpdir(), "disk-"));
		const [image, at] = [join(root, "one.dmg"), join(root, "mounted")];
		mkdirSync(at);
		disk("create", "-quiet", "-size", "20m", "-fs", "APFS", "-volname", "outie-test", image);
		const mount = () => disk("attach", "-quiet", "-nobrowse", "-noautoopen", "-mountpoint", at, image);
		const drop = () => disk("detach", "-quiet", "-force", at);
		mount();
		let there = true;
		try {
			const other = await roam.session();
			copyFileSync(join(FIXTURES, "media/pic.png"), join(at, "late.png"));
			copyFileSync(join(FIXTURES, "media/clip.mp4"), join(at, "clip.mp4"));
			writeFileSync(join(at, "page.html"), `<p id="who">on the disk</p><video src="clip.mp4" preload="auto" muted></video><script>addEventListener("click", () => { const i = new Image(); i.onload = () => { document.title = "came"; }; i.onerror = () => { document.title = "missing"; }; i.src = "late.png?" + Date.now(); })</script>`);
			await showPage(s, "before.html", `<p id="who">before</p>`);
			await shows(w, 1);
			assert.equal((await show(s, `file://${join(at, "page.html")}`)).code, 0);
			await shows(w, 2);
			await told(w, "the page on the disk shows", `document.querySelector("#who")?.textContent === "on the disk"`);

			const held = monitorEventLoopDelay({ resolution: 5 });
			held.enable();
			drop();
			there = false;
			await pause(1000);
			assert.equal(await ask(w, `document.querySelector("#who").textContent`), "on the disk", `${engine}: the page you read stays up`);
			await ask(w, `document.body.click()`);
			await told(w, "what it asks for now is missing", `document.title === "missing"`);

			await swipe(w, -1);
			await told(w, "two fingers lead back to a page that's elsewhere", `document.querySelector("#who")?.textContent === "before"`);
			await pause(700);
			await swipe(w, 1);
			await told(w, "and forward to the outie's words", `document.body.innerText.includes(${JSON.stringify(GONE)})`);

			const said = await show(s, `file://${join(at, "page.html")}`);
			assert.notEqual(said.code, 0, "the agent hears that its page isn't there");
			assert.match(said.err, /no such file/);
			await showPage(s, "next.html", `<p id="who">next</p>`);
			await shows(w, 3);
			await told(w, "the next page shows", `document.querySelector("#who")?.textContent === "next"`);
			await goTo(w, other);
			assert.ok(await w.wait(BOX), "another chat opens");
			held.disable();
			saw("Roam's server stood still at most", `${Math.round(held.max / 1e6)} ms`);
			assert.ok(held.max < 100e6, `${engine}: no other chat waits for the disk: ${held.max / 1e6} ms`);

			mount();
			there = true;
			assert.equal((await show(s, `file://${join(at, "page.html")}`)).code, 0, "the disk is back, and the agent can show its page");
			await goTo(w, s);
			await shows(w, 4);
			await told(w, "it shows again", `document.querySelector("#who")?.textContent === "on the disk"`);
			assert.ok(await w.evaluate(`!!${FRAME}`));
		} finally {
			if (there) drop();
		}
	}, { edits: [ASKABLE] });
});
