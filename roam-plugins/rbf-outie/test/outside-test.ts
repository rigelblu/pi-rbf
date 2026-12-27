import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { boxOf, listen, tabNamed, telling, tells } from "./helpers-b.ts";
import { assert, BOX, clickOn, eventually, FRAME, inBoth, inPost, middleOf, opened, pause, scenario, showPage, shows } from "./outie.ts";

type Said = { born: number; wide: number };
const COMMAND = "Open the outie in your browser";
const SEARCH = `[...document.querySelectorAll("a, button")].find((each) => /^search/i.test(each.innerText.trim()) && each.getBoundingClientRect().width > 0)`;
const OPTION = `[...document.querySelectorAll("[role=option]")].find((each) => each.innerText.trim().startsWith(${JSON.stringify(COMMAND)}))`;
const near = (a: number, b: number) => Math.abs(a - b) <= 3;

scenario("33 outside", (t) =>
	inBoth(t, async ({ w, s, saw }) => {
		assert.ok(homedir().includes("rbf-outie."), "the settings file is the throwaway home's");
		const settings = join(homedir(), ".config/cmux/cmux.json");
		rmSync(settings, { force: true });
		const tab = tabNamed("outie");
		const tabSays = async (name: string) => {
			const at = `[...document.querySelectorAll("[data-pane-tab]")].find((each) => each.querySelector("[data-outie-waits]"))`;
			assert.ok(await w.wait(`${at}?.innerText.trim() === ${JSON.stringify(name)}`), `the tab says ${name}: ${await w.evaluate(`${at}?.innerText`)}`);
		};
		const PAGE = telling("outside", `<p>${"Words under the fingers. ".repeat(40)}</p><p style="height:1500px">A long page.</p>`);

		await listen(w);
		await showPage(s, "outside.html", PAGE);
		await shows(w, 1);
		await tabSays("Outie");

		mkdirSync(join(homedir(), ".config/cmux"), { recursive: true });
		writeFileSync(settings, `{\n\t// the name of the owner's outie\n\t"agentPane": { "names": { "pi": "my-agent outie", } },\n}\n`);
		try {
			await showPage(s, "outside.html", PAGE);
			await shows(w, 2);
			await tabSays("my-agent outie");
			const icon = await boxOf(w, `${tabNamed("my-agent outie")}.querySelector("[data-outie-waits]")`);
			assert.deepEqual([icon.width, icon.height], [16, 16], "the window beside the name is 16 by 16");
		} finally {
			rmSync(settings, { force: true });
		}
		const file = pathToFileURL(join(s.folder, "outside.html")).href;
		await pause(600);
		const own = await tells<Said>(w, "outside");
		const plain = await boxOf(w, FRAME);

		const fingers = await inPost(w, 90, 200);
		const inside = { x: (fingers.x - plain.x) / plain.width, y: (fingers.y - plain.y) / plain.height };
		await w.pinch(fingers.x, fingers.y, 1.5);
		assert.ok(await w.wait(`${FRAME}.getBoundingClientRect().width >= ${2 * plain.width}`), "after a pinch the post is at least twice as big");
		await pause(400);
		const close = await boxOf(w, FRAME);
		const spot = { x: close.x + inside.x * close.width, y: close.y + inside.y * close.height };
		saw("pinched", { times: close.width / plain.width, moved: [spot.x - fingers.x, spot.y - fingers.y] });
		assert.ok(near(spot.x, fingers.x) && near(spot.y, fingers.y), `the spot under the fingers stays there: it moved ${spot.x - fingers.x}, ${spot.y - fingers.y}`);
		assert.equal((await tells<Said>(w, "outside")).wide, own.wide, "the page inside is as wide as before");

		await w.wheel(fingers.x, fingers.y, 60, 80);
		await pause(500);
		const looked = await boxOf(w, FRAME);
		saw("two fingers", [looked.x - close.x, looked.y - close.y]);
		assert.ok(near(looked.x - close.x, -60) && near(looked.y - close.y, -80), `two fingers move the view over it: by ${looked.x - close.x}, ${looked.y - close.y}`);
		assert.equal(looked.width, close.width, "and it stays as close");

		for (let i = 0; i < 4; i++) await w.pinch(fingers.x, fingers.y, 1.5);
		await pause(400);
		const closest = (await boxOf(w, FRAME)).width / plain.width;
		assert.ok(Math.abs(closest - 5) < 0.01, `however far a pinch goes, the post shows five times as big and no more: ${closest}`);

		await w.pinch(fingers.x, fingers.y, -0.9);
		await w.pinch(fingers.x, fingers.y, -0.9);
		assert.ok(await w.wait(`Math.abs(${FRAME}.getBoundingClientRect().width - ${plain.width}) < 1`), "after a long pinch back it's at its own size");
		await pause(400);
		assert.deepEqual(await boxOf(w, FRAME), plain, "and where it was");
		assert.equal((await tells<Said>(w, "outside")).born, own.born, "it was never loaded again");

		/** What macOS is asked to open from now on, once. */
		const asksOnce = async (what: string, press: () => Promise<unknown>) => {
			const before = opened().length;
			await press();
			await eventually(`${what}: macOS is asked`, opened, (all) => all.length > before);
			await pause(700);
			const asked = opened().slice(before);
			saw(what, asked);
			assert.equal(asked.length, 1, `${what}: it's asked once`);
			assert.match(asked[0]!, /^-a \/.+\.app file:/, `${what}: it asks for the owner's browser by name`);
			assert.ok(asked[0]!.endsWith(` ${file}`), `${what}: with the post's own file, not ${asked[0]}`);
		};
		const box = await middleOf(w, BOX);
		await w.click(box.x, box.y);
		await asksOnce("⌥⇧O from the message box", () => w.browse());
		const post = await inPost(w, 90, 100);
		await w.click(post.x, post.y);
		await pause(300);
		await asksOnce("⌥⇧O from the post", () => w.browse());

		await w.click(box.x, box.y);
		await clickOn(w, SEARCH);
		await pause(600);
		for (const letter of "Open the outie") {
			await w.key(letter);
			await pause(25);
		}
		assert.ok(await w.wait(OPTION), "Search finds the command");
		await asksOnce("the command from Search", () => clickOn(w, OPTION));
		assert.ok(await w.wait(tab), "the outie is still there");

		await showPage(s, "endless.html", telling("endless", `<script>parent.postMessage({ outieZoom: [1e8, 0, 0] }, "*")</script>`));
		await shows(w, 3);
		await tells(w, "endless");
		await pause(500);
		const drawn = (await boxOf(w, FRAME)).width / plain.width;
		assert.ok(Math.abs(drawn - 5) < 0.01, `a page that asks for more is drawn five times as big at most: ${drawn}`);
	}),
);
