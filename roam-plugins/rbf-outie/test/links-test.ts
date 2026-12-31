import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ask, ASKABLE, press, told } from "./helpers-a.ts";
import { pickTheme } from "./helpers-b.ts";
import { assert, FIXTURES, FRAME, inBoth, pause, scenario, SHOWN, show, showPage, shows } from "./outie.ts";

const DARK = `matchMedia("(prefers-color-scheme: dark)").matches`;
const PICTURES = `[...document.querySelectorAll("img")].every((each) => each.complete) && Object.fromEntries([...document.querySelectorAll("img")].map((each) => [each.id, each.naturalWidth > 0]))`;
/** The post in sight is on screen, with nothing of Roam's over its middle. */
const IN_SIGHT = `((frame) => { if (!frame) return false; const { x, y, width, height } = frame.getBoundingClientRect(); return width > 0 && document.elementFromPoint(x + width / 2, y + height / 2) === frame; })(${FRAME})`;

scenario("9 links and light", (t) =>
	inBoth(t, async ({ w, engine, s }) => {
		const site = createServer((_req, res) => void res.end("the site"));
		await new Promise<void>((up) => site.listen(0, "127.0.0.1", up));
		const web = `http://127.0.0.1:${(site.address() as AddressInfo).port}/elsewhere`;
		try {
			const elsewhere = mkdtempSync(join(tmpdir(), "elsewhere-"));
			const picture = join(s.folder, "a shot.png");
			copyFileSync(join(FIXTURES, "media/pic.png"), picture);
			copyFileSync(picture, join(elsewhere, "a shot.png"));
			mkdirSync(join(s.folder, "a folder"));
			writeFileSync(join(s.folder, "a folder", "inner.txt"), "inside\n");
			writeFileSync(join(s.folder, "notes.md"), "# Notes\nfrom the project\n");
			const address = (path: string) => `file://${encodeURI(path)}`;
			await showPage(
				s,
				"mine.html",
				`<!doctype html><meta name="color-scheme" content="light dark"><style>img{max-width:40px;max-height:40px}</style>
<img id="by-name" src="a%20shot.png"><img id="by-address" src="${address(picture)}"><img id="by-path" src="${picture}">
<img id="elsewhere-by-address" src="${address(join(elsewhere, "a shot.png"))}"><img id="elsewhere-by-path" src="${join(elsewhere, "a shot.png")}">
<p><a id="web" href="${web}">A site</a></p><p><a id="file" href="${address(join(s.folder, "notes.md"))}">The notes</a></p>
<p><a id="folder" href="${address(join(s.folder, "a folder"))}/">The folder</a></p>`,
			);
			await shows(w, 1);
			assert.deepEqual(await told(w, "the pictures have loaded or failed", PICTURES), { "by-name": true, "by-address": true, "by-path": true, "elsewhere-by-address": false, "elsewhere-by-path": false }, `${engine}: the pictures of the post's folder show, and others are missing`);

			await ask(w, `window.mark = 1`);
			const stillThere = async (after: string) => {
				await pause(1500);
				assert.equal(await ask(w, `window.mark ?? "a new page"`), 1, `${engine}: ${after}, the post is the same page, not loaded again`);
				assert.equal(await w.evaluate(SHOWN), "1", `${engine}: ${after}, the outie still shows its post`);
				assert.ok(await w.wait(IN_SIGHT, 3000), `${engine}: ${after}, the post is in sight`);
				assert.equal(await ask(w, `!!document.querySelector("#web")`), true, `${engine}: ${after}, the post hasn't gone elsewhere`);
			};
			// Wait out `ONCE` (`keyboard.ts`) in Chrome: Roam's page can't see a new press there.
			const again = () => pause(engine === "Chrome" ? 5200 : 500);

			await press(w, "#web");
			let asked: string[] = [];
			for (let i = 0; i < 50 && !asked.some((each) => each.startsWith("new window") && each.includes("/elsewhere")); i++) {
				await pause(100);
				asked = await w.asked();
			}
			assert.ok(asked.some((each) => each.startsWith("new window") && each.includes("/elsewhere")), `${engine}: a link to a website asks for the browser: ${asked.join(", ")}`);
			await w.front();
			await stillThere("after the link to a website");

			await again();
			await press(w, "#file");
			assert.ok(await w.wait(`document.body.innerText.includes("from the project")`, 9000), `${engine}: a link to a file opens it in Roam's file view`);
			await stillThere("after the link to a file");

			await again();
			await press(w, "#folder");
			assert.ok(await w.wait(`document.body.innerText.includes("This is a folder.") && document.body.innerText.includes("Open in Files")`, 9000), `${engine}: for a folder the view says "This is a folder." and offers "Open in Files"`);
			await stillThere("after the link to a folder");

			await w.dark(false);
			await told(w, "with Roam and the Mac on light, the post is light", `!${DARK}`);
			await pickTheme(w, "Dark");
			await told(w, "with Roam on Dark and the Mac on light, the open post goes dark", DARK);
			await w.dark(true);
			await pickTheme(w, "Light");
			await told(w, "with Roam on Light and the Mac on dark, the open post goes light", `!${DARK}`);
			await pickTheme(w, "System");
			await told(w, "with Roam on System again, it follows the Mac", DARK);
			await w.dark(false);
			await told(w, "also as the Mac turns light", `!${DARK}`);

			assert.equal((await show(s, "https://example.com")).code, 0);
			await shows(w, 2);
			await told(w, 'a website posted as it is shows "Open example.com in your browser"', `document.body.innerText.trim() === "Open example.com in your browser" && !document.querySelector("iframe")`);

			await showPage(
				s,
				"artifact/index.html",
				`<!DOCTYPE html><html><body><p>Pressed <b id="n">0</b> times</p><button id="b">Press</button><canvas id="c" width="200" height="60"></canvas>
<script type="module">let n = 0; document.querySelector("#b").addEventListener("click", () => { document.querySelector("#n").textContent = String(++n); });
const g = document.querySelector("#c").getContext("2d"); g.fillStyle = "rgb(200,30,30)"; g.fillRect(0, 0, 200, 60);</script></body></html>`,
			);
			await shows(w, 3);
			await told(w, "the artifact's script draws", `document.querySelector("#c")?.getContext("2d").getImageData(5, 5, 1, 1).data[0] === 200`);
			await press(w, "#b");
			await pause(200);
			await press(w, "#b");
			await told(w, "its button counts the two presses", `document.querySelector("#n").textContent === "2"`);
		} finally {
			site.close();
			site.closeAllConnections();
		}
	}, { edits: [ASKABLE] }),
);
