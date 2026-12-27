import type { TestContext } from "node:test";
import { ask, ASKABLE } from "./helpers-a.ts";
import { assert, BOX, clickOn, DRAFT, type Edit, emptyBox, inBoth, inPost, KEYBOARD, pause, scenario, showPage, shows, typeIn } from "./outie.ts";

const PAGE = `<!doctype html><body style="margin:0;height:100vh"><input id="field" style="position:absolute;top:300px"><script>
	window.heard = "";
	addEventListener("keydown", (event) => { heard += event.key; });
	window.grab = (ms) => void setTimeout(() => { window.focus(); document.querySelector("#field").focus(); }, ms);
</script>words`;

/** You click in the post, then in the message box, and go to another app. Meanwhile the post takes the keyboard. Back in Roam you type. */
const away = async (t: TestContext, edits: readonly Edit[]): Promise<{ page: string; box: string }[]> => {
	const got: { page: string; box: string }[] = [];
	await inBoth(t, async ({ w, s, saw }) => {
		await showPage(s, "grabs.html", PAGE);
		await shows(w, 1);
		await pause(600);
		const at = await inPost(w, 150, 200);

		await clickOn(w, BOX);
		await w.inFront(false);
		assert.equal(await w.wait("!document.hasFocus()"), true, "you're in another app");
		await w.inFront(true);
		await w.click(at.x, at.y);
		await pause(300);
		assert.equal(await w.evaluate(KEYBOARD), "the outie", "a click from another app straight into the post gives it the keyboard");

		for (const wait of [300, 3000]) {
			await clickOn(w, BOX);
			await emptyBox(w);
			await pause(5500); // from here the last press in the post counts for nothing
			await w.click(at.x, at.y);
			await pause(200);
			await clickOn(w, BOX);
			await pause(150);
			await ask(w, `(heard = "", grab(${wait}), 1)`);
			await w.inFront(false);
			await pause(wait + 700);
			await w.inFront(true);
			await pause(300);
			await typeIn(w, "secret");
			await pause(200);
			got.push({ page: await ask<string>(w, "heard"), box: await w.evaluate<string>(DRAFT) });
			saw(`the post took the keyboard ${wait} ms after you left`, got.at(-1));
		}
	}, { edits: [ASKABLE, ...edits], engines: ["WebKit"] });
	return got;
};

// Chrome isn't in it: there a post that was just clicked may take the keyboard, in Roam or away from it.
scenario("48 presses, from another app", async (t) => {
	for (const each of await away(t, [])) assert.deepEqual(each, { page: "", box: "secret" }, "what you type is in the message box, and the post heard none of it");
});

scenario("48 presses, from another app, control", async (t) => {
	const got = await away(t, [["keyboard.ts", 'addEventListener("blur", guard, on);', ""]]);
	assert.ok(got.every((each) => each.page === "secret"), `without the guard the post hears it all: ${JSON.stringify(got)}`);
});
