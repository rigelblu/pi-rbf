import { execFileSync } from "node:child_process";
import { copyFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mock } from "node:test";
import { commands } from "../commands.ts";
import { pictureOf } from "./helpers-a.ts";
import { programs } from "./helpers-b.ts";
import { assert, FRAME, goTo, inBoth, pane, pause, PLUGIN, post, run, scenario, shows, type Said, type Session } from "./outie.ts";

const check = (s: Session): Promise<Said> => pane(s, ["check", "--wait", "0"]);
/** How light a picture is, of 255. */
const lightness = (pixels: readonly number[]) => pixels.reduce((sum, p) => sum + ((p >> 16) + ((p >> 8) & 255) + (p & 255)) / 3, 0) / pixels.length;

/** Asks for a picture with no file left to open, in a Node of its own, and says how that ends. */
const FULL = `import { openSync, writeSync } from "node:fs"; import { pictures } from "${PLUGIN}picture.ts";
const all = pictures(() => "/usr/bin/true"); try { for (;;) openSync("/dev/null"); } catch {}
const said = await all.look("chat", "http://x/").failed; setTimeout(() => writeSync(1, said), 200);`;

/** An agent asks a page to wait far longer than the agent itself does. Answers what it hears, and after how long, on a clock of its own. */
async function longWait(): Promise<{ err: string; ms: number }> {
	mock.timers.enable({ apis: ["setTimeout", "Date"] });
	try {
		const never = { failed: Promise.resolve(""), ask: async () => "false" };
		const answer = commands({ newest: async () => ({ url: "file:///x.html" }), put: async () => {}, look: async () => never as any });
		let said: { err: string } | undefined;
		void answer("chat" as any, ["browser", "x", "wait", "--function", "false", "--timeout-ms", "999999"], "/").then((it) => (said = it));
		let ms = 0;
		for (; said === undefined && ms < 100_000; ms += 100) {
			await new Promise((next) => setImmediate(next));
			mock.timers.tick(100);
		}
		return { err: said?.err ?? "nothing", ms };
	} finally {
		mock.timers.reset();
	}
}

scenario("10 look", async (t) => {
	const long = await longWait();
	assert.ok(long.err === "timed out\n" && long.ms >= 40_000 && long.ms < 45_000, `a wait ends once the agent has gone, after 40 s: ${JSON.stringify(long)}`);
	await inBoth(t, async ({ w, engine, roam, s, saw }) => {
		assert.equal(execFileSync("/bin/sh", ["-c", 'ulimit -n 256; exec "$0" --input-type=module -e "$1"', process.execPath, FULL], { encoding: "utf8" }), "the picture program isn't there", "with too many files open the agent hears why, and Roam goes on");

		const other = await roam.session();
		const diff = join(s.folder, "change.diff");
		const bad = join(s.folder, "bad.mmd");
		writeFileSync(diff, "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2;\n");
		writeFileSync(bad, "flowchart LR\n  a[[[ --> \n");
		const room = () => w.evaluate<{ width: number; height: number }>(`(({ width, height }) => ({ width, height }))(${FRAME}.getBoundingClientRect())`);

		/** The agent's check, and a fail unless its picture has your outie's size and colours. */
		const looks = async (when: string, size: { width: number; height: number }, dark: boolean) => {
			const said = await check(s);
			assert.equal(said.code, 0, `${when}: check works: ${said.err}`);
			const file = /\/\S+\.png/.exec(said.out)?.[0];
			assert.ok(file, `${when}: check prints the path of a picture: ${said.out}`);
			copyFileSync(file, join(process.env.OUTIE_SHOTS!, `10-check-${engine} ${when}.png`));
			const { width, height, pixels } = pictureOf(file);
			// A picture has one or two dots to a point, by the screen.
			const dots = Math.round(width / size.width);
			saw(when, `${width}×${height}, the outie ${size.width}×${size.height}, lightness ${Math.round(lightness(pixels))}`);
			assert.ok((dots === 1 || dots === 2) && Math.abs(width - dots * size.width) <= 2 * dots && Math.abs(height - dots * size.height) <= 2 * dots, `${when}: the picture has the outie's size, ${size.width}×${size.height}, and is ${width}×${height}`);
			assert.equal(lightness(pixels) < 128, dark, `${when}: the picture is ${dark ? "dark" : "light"}, as the outie was`);
		};

		await w.dark(true);
		await post(s, { more: ["--diff", diff] });
		await shows(w, 1);
		await pause(1200); // the post says its size as it loads
		const first = await room();
		await looks("with the chat open", first, true);
		const [program] = programs();
		assert.ok(program, "a picture program is running");

		await w.dark(false);
		await w.size(1100, 700);
		await pause(1200);
		const second = await room();
		assert.ok(Math.abs(second.width - first.width) > 20 && Math.abs(second.height - first.height) > 20, "the outie has another size now");
		await goTo(w, other);
		const broken = await post(s, { call: "A diagram that can't draw", more: ["--diagram", bad] });
		assert.match(broken.out + broken.err, /Pele couldn't draw diagram 1 of 1: Parse error/, "show says the diagram didn't draw");
		await post(s, { more: ["--diff", diff] });
		await looks("with another chat open", second, false);

		await w.go("about:blank");
		assert.ok(await w.wait(`location.href === "about:blank"`), "no page is open");
		await post(s, { more: ["--diff", diff] });
		await looks("with no page open", second, false);

		// Use a new chat: one chat's view holds only so many of an agent's commands.
		const later = await roam.session();
		await w.go(`http://127.0.0.1:${roam.server.port}${later.path}`);
		assert.ok(await w.wait(`location.href.includes("${later.id}")`, 15_000), "the other chat opens");
		await post(later);
		await shows(w, 1);
		assert.equal((await check(later)).code, 0);
		const asked = Date.now();
		const never = await run(later, `${join(PLUGIN, "roam-cmux")} browser x wait --function false --timeout-ms soon`);
		saw("a wait whose time is no number", `${never.err.trim()} after ${Date.now() - asked} ms`);
		assert.match(never.err, /^timed out$/m, "a wait ends, also when its time is no number");
		assert.ok(Date.now() - asked < 15_000, "after its usual 5 s, and not only once the agent has given up");
		const [drawing] = programs();
		assert.ok(drawing, "a picture program is running after a check");

		const good = join(later.folder, "good.mmd");
		writeFileSync(good, "flowchart LR\n  A --> B\n");
		renameSync(drawing, `${drawing}.gone`);
		try {
			const lost = await post(later, { call: "Without the picture program", more: ["--diagram", good] });
			assert.match(lost.out + lost.err, /couldn't confirm the diagrams drew/, "show says it couldn't confirm");
			const said = await check(later);
			assert.notEqual(said.code, 0, "check fails without the picture program");
			assert.match(said.out + said.err, /there's no picture of the outie: \S+/, "and says there's no picture, and why");
			saw("check without the program", said.err.trim().slice(-200));
			await shows(w, 2);

			// A new page ends the program, maybe in the middle of a picture. An error that nothing catches ends Roam's server, and with it every chat.
			writeFileSync(drawing, `#!/bin/sh\nread line\nprintf '{"id":1,"value":"iVBORw0'\n`, { mode: 0o755 });
			await post(later);
			const half = await check(later);
			assert.notEqual(half.code, 0, "check fails when the program ends in the middle of its answer");
			assert.match(half.out + half.err, /there's no picture of the outie: \S+/, "and says there's no picture, and why");
			await shows(w, 3);
		} finally {
			renameSync(`${drawing}.gone`, drawing);
		}

		assert.equal((await check(later)).code, 0);
		assert.ok(programs().length > 0, "a picture program is running after a check");
		await pause(35_000); // the time is what's tested here
		assert.deepEqual(programs(), [], "35 s later no picture program is running");
	});
});
