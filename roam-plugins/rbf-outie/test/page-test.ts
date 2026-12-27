import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ask, ASKABLE, press, told } from "./helpers-a.ts";
import { assert, inBoth, pane, pause, post, scenario, show, shows } from "./outie.ts";

const DIFF = `diff --git a/limit.ts b/limit.ts
--- a/limit.ts
+++ b/limit.ts
@@ -1,3 +1,3 @@
 const name = "limit";
-const limit = 20;
+const limit = 25;
 export { limit };
`;

const PLANE = `document.querySelector("#cm126-toc-toggle").innerHTML.includes("#f08f88")`;
const BIG = `[document.querySelector(".call").textContent, getComputedStyle(document.querySelector(".call")).fontSize, getComputedStyle(document.querySelector(".call")).color]`;
const OPEN = `document.querySelector("#cm126-toc-toggle").getAttribute("aria-expanded") === "true"`;
/** The pages the list's lines lead to, top first, each once. */
const LISTED = `[...new Set([...document.querySelectorAll("#cm126-toc a[href]")].map((each) => each.getAttribute("href")))]`;

/** A folder over HTTP: a page from it is that page outside Roam, with nothing of the plugin's in it. */
async function serve(folder: string) {
	const server = createServer((req, res) => {
		try {
			const name = basename(decodeURIComponent(new URL(req.url!, "http://x").pathname));
			const bytes = readFileSync(join(folder, name));
			res.writeHead(200, { "content-type": name.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8" }).end(bytes);
		} catch {
			res.writeHead(404).end();
		}
	});
	await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
	return {
		of: (name: string) => `http://127.0.0.1:${(server.address() as AddressInfo).port}/${encodeURIComponent(name)}`,
		close: () => {
			server.closeAllConnections();
			server.close();
		},
	};
}

scenario("7 page", (t) =>
	inBoth(t, async ({ w, engine, s, saw }) => {
		const diff = join(s.folder, "change.diff");
		const flow = join(s.folder, "flow.mmd");
		const words = join(s.folder, "words.html");
		writeFileSync(diff, DIFF);
		writeFileSync(flow, "flowchart LR\n  A[Post] --> B[Outie]\n");
		writeFileSync(words, "<p>In the agent's own words.</p>");
		await post(s, { call: "The limit goes to 25?", part: "the limit", view: "the diff", more: ["--diff", diff] });
		await post(s, { call: "Is this the flow?", part: "the flow", view: "the diagram", more: ["--diagram", flow] });
		const made = await pane(s, ["page", "--call", "My own page", "--part", "the flow", "--view", "my own words", "--body-file", words, "--agent", "agy", "--turn", "1"]);
		assert.equal(made.code, 0, made.err);
		const address = made.out.trim();
		assert.equal((await show(s, address)).code, 0);
		const file = address.startsWith("file:") ? fileURLToPath(address) : address;
		await shows(w, 3);

		const openList = async () => {
			if (!(await ask(w, OPEN))) await press(w, "#cm126-toc-toggle");
			await told(w, "the list opens", OPEN);
			await pause(500);
		};
		const call = (words: string) => told(w, `the post "${words}" shows`, `document.querySelector(".call")?.textContent === ${JSON.stringify(words)}`);
		const inRoam: Record<string, [string, string, string]> = {};
		let room: [number, number] = [0, 0];
		for (const mode of ["light", "dark"]) {
			await w.dark(mode === "dark");
			await told(w, `the post is ${mode}`, `matchMedia("(prefers-color-scheme: dark)").matches === ${mode === "dark"}`);
			await pause(300);
			if (await ask(w, OPEN)) await press(w, "#cm126-toc-toggle");
			await told(w, "the list is closed", `!(${OPEN})`);
			assert.equal(await ask(w, PLANE), true, `${engine}: the list's button has the Pi plane, list closed, ${mode}`);
			inRoam[mode] = await ask(w, BIG);
			room = await ask(w, "[innerWidth, innerHeight]");
			await openList();
			assert.equal(await ask(w, PLANE), true, `${engine}: the list's button has the Pi plane, list open, ${mode}`);
		}
		await w.dark(false);

		const listed = await ask<string[]>(w, LISTED);
		saw("the list", await ask(w, `[...document.querySelectorAll("#cm126-toc a[href]")].map((each) => each.textContent)`));
		assert.equal(listed.length, 3, `${engine}: the list holds 3 posts`);
		const texts = await ask<string[]>(w, `${LISTED}.map((href) => [...document.querySelectorAll('#cm126-toc a[href="' + href + '"]')].at(-1).textContent)`);
		assert.deepEqual(texts, ["my own words", "the diagram", "the limit"], `${engine}: newest first`);

		await press(w, `#cm126-toc a[data-kind=view][href="${listed[1]}"]`);
		await call("Is this the flow?");
		await told(w, "the diagram is drawn", `((svg) => !!svg && svg.getBoundingClientRect().height > 0 && svg.textContent.includes("Post") && svg.textContent.includes("Outie"))(document.querySelector("pre.mermaid svg"))`);

		await openList();
		await press(w, `#cm126-toc a[href="${listed[2]}"]`);
		await call("The limit goes to 25?");
		const lines = await told<Record<string, string>>(
			w,
			"the diff is drawn",
			`((all) => all.length >= 4 && Object.fromEntries(all.map((each) => [each.dataset.lineType, getComputedStyle(each).backgroundColor])))([...document.querySelectorAll("*")].flatMap((each) => [...(each.shadowRoot?.querySelectorAll("[data-line]") ?? [])]))`,
		);
		saw("the diff's lines", lines);
		assert.equal(new Set([lines["context"], lines["change-addition"], lines["change-deletion"]]).size, 3, `${engine}: an added line, a taken one and one that stayed each have a colour`);
		assert.ok(lines["change-addition"] && lines["change-deletion"], `${engine}: the diff has added and taken lines`);

		const cleared = await pane(s, ["clear", "--agent", "agy", "--turn", "1"]);
		assert.equal(cleared.code, 0, cleared.err);
		await told(w, 'the outie says "Nothing to answer right now"', `document.body.innerText.includes("Nothing to answer right now")`);
		await openList();
		assert.equal((await ask<string[]>(w, LISTED)).length, 3, `${engine}: with the list still there`);

		const reverted = await pane(s, ["revert", "--agent", "agy"]);
		assert.equal(reverted.code, 0, reverted.err);
		// As in cmux: pane.py takes the last page it showed as the one to undo, and its clear isn't a show.
		await call("Is this the flow?");
		assert.equal((await show(s, address)).code, 0);
		await call("My own page");

		// The same file outside Roam, in a window as big as the post's room.
		const outside = await serve(dirname(file));
		try {
			await w.size(...room);
			for (const mode of ["light", "dark"]) {
				await w.dark(mode === "dark");
				await w.go(outside.of(basename(file)));
				assert.ok(await w.wait(`location.port !== "" && document.querySelector("#cm126-toc-toggle") && matchMedia("(prefers-color-scheme: dark)").matches === ${mode === "dark"}`), `${engine}: the file opens outside Roam`);
				await pause(300);
				const there = await w.evaluate<[string, string, string]>(BIG);
				saw(`the big line, ${mode}`, { inRoam: inRoam[mode], outside: there });
				assert.deepEqual(inRoam[mode], there, `${engine}: the big line has its size and colour, ${mode}`);
				assert.equal(await w.evaluate(PLANE), false, `${engine}: outside Roam the button isn't the Pi plane, ${mode}`);
				assert.equal(await w.evaluate(`!!document.querySelector('#cm126-toc-toggle svg[viewBox="0 0 16 16"]')`), true, `${engine}: it's the round one`);
			}
		} finally {
			outside.close();
		}
	}, { edits: [ASKABLE] }),
);
