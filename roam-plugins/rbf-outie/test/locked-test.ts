import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { chrome } from "./eyes.ts";
import { pictureOf } from "./helpers-a.ts";
import { assert, BOX, fresh, pane, pause, post, scenario, shows } from "./outie.ts";

const locked = () => /"IOConsoleLocked" = Yes/.test(execFileSync("/usr/sbin/ioreg", ["-n", "Root", "-d1"], { encoding: "utf8" }));

// A locked screen shades the same page up to 2 steps of 255 differently, so only a bigger change counts.
const otherDots = (before: number[], during: number[]) =>
	during.filter((dot, i) => [16, 8, 0].some((at) => Math.abs(((dot >> at) & 255) - ((before[i]! >> at) & 255)) > 3)).length;

// It runs only by its name, and waits for you to lock the screen: OUTIE_WAIT minutes, or 10.
scenario("25 locked", async (t) => {
	const roam = await fresh();
	const s = await roam.session();
	const w = await chrome(s);
	try {
		assert.ok(await w.wait(BOX, 15_000), "the chat opens");
		await post(s, { call: "Is the limit of 25 fine?", body: `<div style="height:200px;background:#0a7d32"></div>` });
		await shows(w, 1);
		await pause(1200);
		const look = async (name: string) => {
			const said = await pane(s, ["check", "--wait", "0"]);
			assert.equal(said.code, 0, `${name}: ${said.err}`);
			const file = /\/\S+\.png/.exec(said.out)![0];
			copyFileSync(file, join(process.env.OUTIE_SHOTS!, `25-${name}.png`));
			return pictureOf(file);
		};
		assert.equal(locked(), false, "the screen isn't locked yet");
		const before = await look("before");
		const until = Date.now() + Number(process.env.OUTIE_WAIT ?? 10) * 60_000;
		while (!locked()) {
			assert.ok(Date.now() < until, "you locked the screen while the test waited");
			await pause(2000);
		}
		await pause(20_000); // the display may sleep too
		// By now the picture program has quit, so this one starts with the screen locked.
		const during = await look("locked");
		assert.ok(locked(), "the screen was locked all the while");
		t.diagnostic(`before ${before.width}×${before.height}, locked ${during.width}×${during.height}`);
		const other = otherDots(before.pixels, during.pixels);
		assert.ok(new Set(before.pixels).size > 10, "the picture before isn't blank");
		assert.deepEqual([during.width, during.height], [before.width, before.height]);
		assert.ok(other < before.pixels.length / 1000, `the same page: ${other} of ${before.pixels.length} dots differ`);
	} finally {
		await w.close();
	}
});
