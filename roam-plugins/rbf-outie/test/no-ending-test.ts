import { answered, listen, telling, tells } from "./helpers-b.ts";
import { assert, FRAME, inBoth, pause, scenario, showPage, shows } from "./outie.ts";

/** Its script says so when it shows as a page. As text, the script never runs. */
const page = (name: string) => telling(name, `<p>${name}</p>`);

scenario("57 no ending", (t) =>
	inBoth(t, async ({ w, s, engine }) => {
		await listen(w);
		let n = 0;
		const put = async (file: string, html: string) => {
			await showPage(s, file, html);
			await shows(w, ++n);
		};

		await put("agent-pic", page("agent-pic"));
		await tells(w, "agent-pic");
		await put("pi-83.4-board", `\uFEFF\n<HTML lang="en">${page("pi-83.4-board").replace("<!doctype html>", "")}`);
		await tells(w, "pi-83.4-board");

		// The page inside is the first one, and the post around it tries to read it.
		await put("around.html", `<!doctype html><iframe id="inside" src="agent-pic"></iframe><script>
			setInterval(() => top.postMessage({ test: "around", read: document.querySelector("#inside").contentDocument !== null }, "*"), 40);</script>`);
		await tells(w, "around", "it.read === false");
		await tells(w, "agent-pic");
		await tells(w, "around", "it.read === false");

		for (const [file, html] of [
			["page.txt", page("page.txt")],
			["page.vue", page("page.vue")],
			["notes", `How a page starts:\n${page("notes")}`],
			["empty", ""],
		] as const) {
			await put(file, html);
			assert.deepEqual(await answered(await w.evaluate<string>(`${FRAME}.src`)), { status: 200, type: "text/plain; charset=utf-8", text: html }, `${engine}: ${file} is handed out as it is`);
			await pause(1200);
			assert.equal(await w.evaluate(`window.said[${JSON.stringify(file)}] === undefined`), true, `${engine}: ${file} shows as text`);
		}
	}),
);
