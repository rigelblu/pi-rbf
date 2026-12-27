import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { listen, swipe, tabNamed, telling, tells, wordsInPost } from "./helpers-b.ts";
import { assert, FRAME, inBoth, inPost, PANE, pane, pause, run, type Said, scenario, type Session, shows } from "./outie.ts";

type Page = { wide: number; high: number };
const GONE = "This page's file isn't on this Mac now";
const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;
let scripts = 0;
/** `pane.py show`, as an agent that stands in `folder` runs it. */
const showFrom = (s: Session, folder: string, name: string): Promise<Said> => {
	const script = join(s.folder, `from-${++scripts}.sh`);
	const command = [process.env.OUTIE_PYTHON!, "-B", "-I", PANE, "show", name, "--agent", "agy", "--turn", "1"];
	writeFileSync(script, `export CM126_DIR=${quoted(process.env.CM126_DIR!)}\ncd ${quoted(folder)}\nexec ${command.map(quoted).join(" ")}\n`);
	return run(s, `/bin/sh ${script}`);
};
/** A page that says which it is, and its size. */
const named = (name: string) => telling("size", `<p>${name}</p><script>setInterval(() => top.postMessage({ test: "page", name: ${JSON.stringify(name)}, wide: innerWidth, high: innerHeight }, "*"), 40);</script>`);
/** A post of `pane.py`'s with a list, which says where its rows are. */
const LISTED = (who: string) => `<p>${who}</p><script>
	const mid = (at) => { const { x, y, width, height } = at.getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2, shown: width > 0 }; };
	setInterval(() => { const toggle = document.querySelector("#cm126-toc-toggle"); top.postMessage({ test: "page", name: "${who}", wide: innerWidth, high: innerHeight, toggle: toggle && mid(toggle),
		rows: [...document.querySelectorAll("#cm126-toc a[href]")].map((a) => ({ text: a.innerText.trim(), ...mid(a) })).filter((row) => row.shown) }, "*"); }, 50);
</script>`;
type Listed = { toggle: { x: number; y: number }; rows: { text: string; x: number; y: number }[] };

scenario("40 names", (t) =>
	inBoth(t, async ({ w, s, saw }) => {
		assert.ok(homedir().includes("rbf-outie."), "the home is the throwaway one");
		await listen(w);
		const agent = join(s.folder, "agent");
		mkdirSync(join(agent, "deep"), { recursive: true });
		writeFileSync(join(agent, "one.html"), named("by its whole path"));
		writeFileSync(join(agent, "deep/two.html"), named("in a folder below"));
		writeFileSync(join(s.folder, "three and more.html"), named("in the folder above"));
		writeFileSync(join(agent, "100%.html"), named("with a percent sign"));
		writeFileSync(join(homedir(), `from-home-${s.id}.html`), named("from home"));

		let n = 0;
		const is = (name: string) => tells<Page>(w, "page", `it.name === ${JSON.stringify(name)}`);
		const shown = async (folder: string, word: string, name: string) => {
			const said = await showFrom(s, folder, word);
			assert.equal(said.code, 0, `${word} shows: ${said.err}`);
			await shows(w, ++n);
			await is(name);
			saw(name, word);
		};
		await shown(agent, join(agent, "one.html"), "by its whole path");
		await shown(agent, "deep/two.html", "in a folder below");
		await shown(agent, "../three and more.html", "in the folder above");
		await shown(agent, "100%.html", "with a percent sign");
		await shown(agent, `~/from-home-${s.id}.html`, "from home");
		await shown("/", pathToFileURL(join(agent, "one.html")).href, "by its whole path");

		const size = await tells<Page>(w, "page");
		for (const [word, why] of [
			["nothing.html", /no such file/],
			[pathToFileURL(join(agent, "nothing.html")).href, /no such file/],
			["deep", /not a file/],
			["https://www.figma.com/design/abc/Board", /a Figma address doesn't show in the outie/],
			["javascript:alert(1)", /not a file, file:\/\/, https:\/\/ or http:\/\/ page/],
			["localhost:5173", /did you mean http:\/\/localhost:5173\?/],
		] as const) {
			const said = await showFrom(s, agent, word);
			assert.notEqual(said.code, 0, `${word} is refused`);
			assert.match(said.out + said.err, why, `${word} is refused in words`);
			await pause(700);
			assert.equal(await w.evaluate(`document.querySelector("[data-outie]").dataset.outie`), `${n}`, `after ${word} the outie keeps the post before`);
			await is("by its whole path");
		}

		// Two posts of pane.py's, for its list, and the first one's file goes.
		const made = async (who: string) => {
			const body = join(s.folder, `${who}.body.html`);
			writeFileSync(body, LISTED(who));
			const page = await pane(s, ["page", "--call", `Post ${who}`, "--part", who, "--view", who, "--body-file", body, "--agent", "agy", "--turn", "1"]);
			assert.equal(page.code, 0, page.err);
			await shown(agent, page.out.trim(), who);
			return page.out.trim();
		};
		const first = await made("goes");
		await made("stays");
		rmSync(fileURLToPath(first));
		await pause(800);
		const row = `window.said.page.rows.find((row) => row.text === "goes")`;
		if (!(await w.evaluate(`!!${row}`))) {
			const { toggle } = await tells<Listed>(w, "page");
			const at = await inPost(w, toggle.x, toggle.y);
			await w.click(at.x, at.y);
		}
		const found = await tells<Listed>(w, "page", `it.rows.some((row) => row.text === "goes")`);
		const its = found.rows.find((each) => each.text === "goes")!;
		const at = await inPost(w, its.x, its.y);
		await w.click(at.x, at.y);
		await pause(1000);
		assert.equal(await wordsInPost(w, size), GONE, "a click in the list on a post whose file is gone says so");
		await w.evaluate("void (window.said = {})");
		await swipe(w, -1);
		await is("stays");

		// the owner's name for the outie, from cmux's settings, with comments in them.
		const settings = join(homedir(), ".config/cmux/cmux.json");
		mkdirSync(join(homedir(), ".config/cmux"), { recursive: true });
		const call = async (names: string, name: string) => {
			writeFileSync(settings, `// cmux's settings\n{\n\t/* the outie */ "agentPane": { "names": { ${names} }, }, // its name\n}\n`);
			await shown(agent, "deep/two.html", "in a folder below");
			const tab = `[...document.querySelectorAll("[data-pane-tab]")].find((each) => each.querySelector("[data-outie-waits]"))`;
			assert.ok(await w.wait(`${tab}.innerText.trim() === ${JSON.stringify(name)}`), `the tab says ${name}: ${await w.evaluate(`${tab}.innerText`)}`);
		};
		try {
			await call(`"*": "my-agent"`, "my-agent");
			await call(`"pi": "a new name", "*": "my-agent"`, "a new name");
			await call(`"pi": "  ", "*": "my-agent"`, "my-agent");
		} finally {
			rmSync(settings, { force: true });
		}
		assert.ok(await w.wait(`${FRAME} && ${tabNamed("my-agent")}`), "the outie is still up");
	}),
);
