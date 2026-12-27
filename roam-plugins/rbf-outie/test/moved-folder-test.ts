import { cpSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { listen, tells } from "./helpers-b.ts";
import { assert, FIXTURES, inBoth, pane, scenario, shows } from "./outie.ts";

scenario("52 old address", (t) =>
	inBoth(t, async ({ w, s, saw }) => {
		await listen(w);
		const old = join(s.folder, "old/cm-126"), now = join(s.folder, "agents/outie");
		const make = async (name: string, root: string) => {
			const body = join(s.folder, `${name}.body.html`);
			writeFileSync(body, `<img id="pic" src="pic.png"><script>setInterval(() => top.postMessage({ test: "${name}", wide: pic.naturalWidth, at: location.pathname }, "*"), 50)</script>`);
			const made = await pane(s, ["page", "--call", `Post ${name}`, "--part", "moved", "--view", name, "--body-file", body, "--agent", "agy", "--turn", "1"], { CM126_DIR: root });
			assert.equal(made.code, 0, made.err);
			cpSync(join(FIXTURES, "media/pic.png"), join(dirname(fileURLToPath(made.out.trim())), "pic.png"));
			return made.out.trim();
		};
		const put = async (url: string, root: string, n: number) => {
			const said = await pane(s, ["show", url, "--agent", "agy", "--turn", "1"], { CM126_DIR: root });
			assert.equal(said.code, 0, said.err);
			await shows(w, n);
		};
		// Shown at the old address, and then the folder moves, with a link left behind: a move the owner made.
		const before = await make("before", old);
		await put(before, old, 1);
		assert.ok((await tells<{ wide: number }>(w, "before")).wide > 0, "its picture shows before the move");
		mkdirSync(dirname(now), { recursive: true });
		renameSync(old, now);
		mkdirSync(old);
		symlinkSync(join(now, "pages"), join(old, "pages"));
		const after = await make("after", now);
		await put(after, now, 2);
		assert.ok((await tells<{ wide: number }>(w, "after")).wide > 0, "a new post shows at the new address");
		// The old one again, by its old address.
		await put(before, now, 3);
		const again = await tells<{ wide: number; at: string }>(w, "before");
		saw("the old address through the link", { ...again, name: basename(fileURLToPath(before)), asked: pathToFileURL(old).href });
		assert.ok(again.wide > 0, "its picture shows through the link");
		// And by the agent's own way back.
		const back = await pane(s, ["revert", "--agent", "agy"], { CM126_DIR: now });
		assert.equal(back.code, 0, back.err);
		assert.ok((await tells<{ wide: number }>(w, "after")).wide > 0, "revert shows the one before it");
	}),
);
