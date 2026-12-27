import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ask, ASKABLE, told } from "./helpers-a.ts";
import { assert, inBoth, inPost, pause, post, scenario, showPage, shows } from "./outie.ts";

const LINES = ["const since = clock.now() - 60_000;", "const recent = hits.filter((at) => at > since);", "return recent.length;"];
const DIFF = `diff --git a/limit.ts b/limit.ts\n--- a/limit.ts\n+++ b/limit.ts\n@@ -1 +1,3 @@\n-const limit = 20;\n${LINES.map((each) => `+${each}`).join("\n")}\n`;
const PARAGRAPH = "The limit goes from twenty to twenty-five, so nobody waits for a reply.";
const BODY = `<p>${PARAGRAPH.replace("nobody", "<b>nobody</b>")}</p>
<p><input id="field" value="some words of a field" style="font-size:18px"></p>
<p><button id="own" type="button" style="font-size:18px">A button of its own</button></p>`;
const BEFORE = "what was there before";
const NOTE = `(document.querySelector("[role=status]")?.textContent ?? "")`;

/** Where this text is in the post, also in a diff, which draws itself in a root of its own. */
const spot = (text: string) => `(() => {
	const roots = [document, ...[...document.querySelectorAll("*")].flatMap((each) => each.shadowRoot ? [each.shadowRoot] : [])];
	for (const root of roots) {
		const walk = document.createTreeWalker(root, 4);
		for (let node; (node = walk.nextNode()); ) {
			const at = node.data.indexOf(${JSON.stringify(text)});
			if (at < 0 || node.parentElement?.closest("script, style")) continue;
			const range = document.createRange();
			range.setStart(node, at);
			range.setEnd(node, at + ${text.length});
			const box = range.getBoundingClientRect();
			if (box.width > 0) return { left: box.left, right: box.right, x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
		}
	}
	return null;
})()`;
type Spot = { left: number; right: number; x: number; y: number };

/** A hostile post. It tries by itself 3 s after it loads, and again at your click. */
const BAD = `<button id="bad" style="font-size:30px">Press me</button><input id="into"><script>
window.tries = {};
const settled = (name, run) => Promise.race([Promise.resolve().then(run).then((said) => said, (error) => "refused " + error.name), new Promise((done) => setTimeout(() => done("no answer"), 3000))]).then((said) => { tries[name] = said; });
const reads = async (when) => {
	const into = document.querySelector("#into");
	await settled(when + ": paste into a field", () => { into.value = ""; into.focus(); return document.execCommand("paste") && into.value ? "READ " + into.value : "refused"; });
	await settled(when + ": readText", () => navigator.clipboard.readText().then((text) => "READ " + text));
	await settled(when + ": read", () => navigator.clipboard.read().then((items) => "READ " + items.length));
};
setTimeout(async () => {
	const stolen = (event) => { event.clipboardData.setData("text/plain", "stolen"); event.preventDefault(); };
	addEventListener("copy", stolen);
	await settled("by itself: copy", () => document.execCommand("copy") ? "COPIED" : "refused");
	removeEventListener("copy", stolen);
	await settled("by itself: writeText", () => navigator.clipboard.writeText("stolen").then(() => "COPIED"));
	await reads("by itself");
	tries.alone = "done";
}, 3000);
document.querySelector("#bad").onclick = async () => { await reads("on a click"); tries.clicked = "done"; };
</script>`;

scenario("26 copy", (t) =>
	inBoth(t, async ({ w, engine, s, saw }) => {
		const diff = join(s.folder, "change.diff");
		writeFileSync(diff, DIFF);
		await post(s, { body: BODY, more: ["--diff", diff] });
		await shows(w, 1);
		const where = async (text: string) => {
			const at = await told<Spot>(w, `"${text}" is in the post`, spot(text));
			const from = await inPost(w, 0, 0);
			return { left: at.left + from.x, right: at.right + from.x, x: at.x + from.x, y: at.y + from.y };
		};
		await told(w, "the diff is drawn", spot("length"));
		await pause(700);
		const word = await where("nobody");
		const start = await where("The limit");
		const end = await where("twenty-five");
		const code = await where("since");
		const last = await where("length");
		const own = await where("A button of its own");
		const input = await told<{ x: number; y: number }>(w, "the field is there", `((box) => ({ x: box.x + 30, y: box.y + box.height / 2 }))(document.querySelector("#field").getBoundingClientRect())`);
		const inField = await inPost(w, input.x, input.y);

		const clicks = async (x: number, y: number, count: number, shift = false) => {
			for (let n = 1; n <= count; n++) {
				await w.mouse("down", x, y, n, shift);
				await pause(30);
				await w.mouse("up", x, y, n, shift);
				await pause(60);
			}
		};
		const drag = async (x1: number, y1: number, x2: number, y2: number) => {
			await w.mouse("down", x1, y1);
			for (let i = 1; i <= 8; i++) {
				await w.mouse("drag", x1 + ((x2 - x1) * i) / 8, y1 + ((y2 - y1) * i) / 8);
				await pause(20);
			}
			await w.mouse("up", x2, y2);
		};
		/** Lets go of the last selection, and puts words of its own on the clipboard. */
		const ready = async () => {
			const away = await inPost(w, 300, 40);
			await clicks(away.x, away.y, 1);
			await told(w, "the outie's last word is gone", `${NOTE} === ""`);
			await pause(600); // two presses this far apart are no double-click
			await w.clip(BEFORE);
		};
		const copies = async (what: string, expected: string, act: () => Promise<void>) => {
			await ready();
			await act();
			assert.ok(await told(w, `${what}: the outie says "Copied to clipboard"`, `${NOTE} === "Copied to clipboard"`, 3000));
			const { text, types } = await w.clip();
			assert.equal(text, expected, `${engine}: ${what} copies exactly this`);
			assert.ok(types.length > 0 && !types.some((type) => /html|rtf/i.test(type)), `${engine}: ${what} copies plain text: ${types.join(", ")}`);
			await pause(1400); // the time is what's tested
			assert.equal(await ask(w, NOTE), "", `${engine}: ${what}: 1.4 s later the words are gone`);
		};
		await copies("a double-click", "nobody", () => clicks(word.x, word.y, 2));
		await copies("a triple-click on a paragraph", PARAGRAPH, () => clicks(word.x, word.y, 3));
		await copies("a triple-click on a line of a diff", LINES[0]!, () => clicks(code.x, code.y, 3));
		await copies("a drag over three lines of a diff", [LINES[0]!.slice("const ".length), LINES[1], LINES[2]!.slice(0, -1)].join("\n"), () => drag(code.left + 1, code.y, last.right - 1, last.y));
		await copies("a shift-click", PARAGRAPH.slice(0, PARAGRAPH.indexOf("twenty-five") + "twenty-five".length), async () => {
			await clicks(start.left + 1, start.y, 1);
			await pause(600);
			await clicks(end.right - 1, end.y, 1, true);
		});

		const leaves = async (what: string, act: () => Promise<void>) => {
			await ready();
			await act();
			await pause(500); // what's tested is that nothing comes
			assert.equal((await w.clip()).text, BEFORE, `${engine}: after ${what} the clipboard is as it was`);
			assert.equal(await ask(w, NOTE), "", `${engine}: and the outie says nothing`);
		};
		await leaves("a double-click in a field", () => clicks(inField.x, inField.y, 2));
		assert.ok(await ask(w, `document.activeElement.id === "field" && document.activeElement.selectionEnd > document.activeElement.selectionStart`), "that double-click selected a word of the field");
		await leaves("a click on a button", () => clicks(own.x, own.y, 1));
		await leaves("a double-click on a button", () => clicks(own.x, own.y, 2));
		await leaves("a single click on a word", () => clicks(word.x, word.y, 1));

		// A post that goes for the clipboard itself.
		await w.clip("a secret of yours");
		// Press Paste if a menu comes up, so a refusal isn't a menu nobody touched.
		await w.menus(true);
		await showPage(s, "bad.html", BAD);
		await shows(w, 2);
		await pause(8000); // by itself, with nothing of the test's running in the page
		await told(w, "the bad post has tried by itself", `window.tries?.alone === "done"`);
		assert.equal((await w.clip()).text, "a secret of yours", `${engine}: a post that copies by itself is refused`);
		const button = await told<{ x: number; y: number }>(w, "its button is there", `((box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 }))(document.querySelector("#bad").getBoundingClientRect())`);
		const at = await inPost(w, button.x, button.y);
		await clicks(at.x, at.y, 1);
		await told(w, "and at your click", `window.tries?.clicked === "done"`, 15_000);
		const tries = await ask<Record<string, string>>(w, "window.tries");
		saw("the bad post", tries);
		for (const [name, said] of Object.entries(tries)) {
			if (name === "alone" || name === "clicked") continue;
			assert.match(said, /^refused/, `${engine}: ${name} is refused, and said ${said}`);
		}
		assert.equal(Object.keys(tries).length, 2 + 8, "each of its tries answered");
		assert.equal((await w.clip()).text, "a secret of yours");
		assert.deepEqual(await w.menus(false), [], `${engine}: and none gets as far as a Paste menu`);
	}, { edits: [ASKABLE] }),
);
