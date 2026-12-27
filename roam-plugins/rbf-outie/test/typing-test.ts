import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { listen } from "../pages.ts";
import { openTerminal, TERMINAL } from "./helpers-a.ts";
import { assert, DRAFT, emptyBox, eventually, goTo, inBoth, KEYBOARD, post, scenario, show, showPage, shows, typeIn } from "./outie.ts";

const GRABS = `<input id="field"><script>
	const field = document.querySelector("#field");
	for (const at of [0, 150, 600, 1200]) setTimeout(() => field.focus(), at);
	setTimeout(() => window.focus(), 900);
</script>`;
const WORDS = "the quick brown fox jumps over the lazy dog and runs on past the old barn while the sun goes down slow";

scenario("5 typing", (t) =>
	inBoth(t, async ({ w, roam, s, saw }) => {
		assert.equal(WORDS.length, 102);
		const app = createServer((_req, res) => void res.writeHead(200, { "content-type": "text/html" }).end(`<h1>An app</h1>${GRABS}`));
		const held = listen(app);
		const port = await held.port;
		const ways: readonly [what: string, posts: number, arrive: () => Promise<unknown>][] = [
			["two posts arrive, the first of which opens the outie", 2, async () => [await post(s), await post(s)]],
			["a post takes the focus by script", 1, () => showPage(s, "grabs.html", `<!doctype html>${GRABS}`)],
			["an app does", 1, () => show(s, `http://localhost${port}/`)],
		];
		try {
			let n = 0;
			for (const [what, posts, arrive] of ways) {
				await emptyBox(w);
				const arriving = arrive();
				await typeIn(w, WORDS, 45 * posts);
				await arriving;
				n += posts;
				await shows(w, n);
				const draft = await w.evaluate<string>(DRAFT);
				saw(what, `${draft.length} of 102 keys arrived, the keyboard is in ${await w.evaluate(KEYBOARD)}`);
				assert.equal(draft, WORDS, what);
			}

			const other = await roam.session();
			await goTo(w, other);
			await openTerminal(w);
			await typeIn(w, "echo ");
			const arriving = (async () => [await post(other), await post(other)])();
			await typeIn(w, WORDS, 90);
			await arriving;
			await shows(w, 2);
			await typeIn(w, " > typed");
			await w.key("Enter");
			const typed = join(other.folder, "typed");
			const line = await eventually("the line typed in the terminal runs", () => (existsSync(typed) ? readFileSync(typed, "utf8").trim() : ""), Boolean);
			saw("in a Roam terminal, as two posts arrive", `${line.length} of 102 keys arrived`);
			assert.equal(line, WORDS, "in a Roam terminal");
		} finally {
			held.close();
		}
	}),
);
