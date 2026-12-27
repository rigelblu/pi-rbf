import { chmodSync, rmSync } from "node:fs";
import { join } from "node:path";
import { addView, ASKABLE, load, told } from "./helpers-a.ts";
import { assert, inBoth, scenario, showPage, shows, WORDS } from "./outie.ts";

const SAYS = (words: string) => `document.body.innerText.trim() === ${JSON.stringify(words)}`;

scenario("16 nothing", (t) =>
	inBoth(t, async ({ w, engine, s }) => {
		await addView(w, "Outie");
		assert.ok(await w.wait(`${WORDS} === "Nothing here yet"`, 9000), `${engine}: opened before any post, it says "Nothing here yet", and says ${await w.evaluate(WORDS)}`);

		const file = join(s.folder, "page.html");
		await showPage(s, "page.html", "<p>The page</p>");
		await shows(w, 1);
		await told(w, "the post shows", SAYS("The page"));

		chmodSync(file, 0o000);
		try {
			await load(w);
			await shows(w, 1);
			await told(w, `when the file may not be read, the outie says "Your outie couldn't show this page"`, SAYS("Your outie couldn't show this page"));
		} finally {
			chmodSync(file, 0o644);
		}

		rmSync(file);
		await load(w);
		await shows(w, 1);
		await told(w, `once its file is deleted, the outie says "This page's file isn't on this Mac now"`, SAYS("This page's file isn't on this Mac now"));
	}, { edits: [ASKABLE] }),
);
