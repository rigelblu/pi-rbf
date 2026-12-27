import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { addView, ask, ASKABLE, button, press, title, told } from "./helpers-a.ts";
import { assert, BOX, clickOn, DRAFT, emptyBox, goTo, inBoth, KEYBOARD, pause, post, scenario, shows, type Eyes, type Session } from "./outie.ts";

const BODY = (which: string) => `<p><a id="web" href="https://example.com/">A link</a> <button id="btn" type="button">A button</button></p>
<p id="plain">Plain words to click on: ${which}.</p><p style="height:2400px">A long page.</p>`;
const EARLIER = "#cm126-toc li:not(.open) > a[data-kind=part]";
const OPEN = `document.querySelector("#cm126-toc-toggle")?.getAttribute("aria-expanded") === "true"`;
const TERMINAL = `document.querySelector("[data-terminal-input]")`;
const IN_TERMINAL = `document.activeElement === ${TERMINAL} && !!${TERMINAL}`;

/** Two posts in two parts, so the list draws, with a line that leads to the earlier one. */
async function twoPosts(w: Eyes, s: Session): Promise<void> {
	await post(s, { call: "The first", part: "the first", body: BODY("one") });
	await post(s, { call: "The second", part: "the second", body: BODY("two") });
	await shows(w, 2);
	await shown(w, "two");
}
const shown = async (w: Eyes, which: string) => {
	await told(w, `post ${which} has loaded`, `document.readyState === "complete" && document.querySelector("#plain")?.textContent.includes(": ${which}.")`);
	await pause(400);
};
/** A click on the post's own words puts the keyboard into it. */
async function intoPost(w: Eyes): Promise<void> {
	await press(w, "#plain");
	assert.ok(await w.wait(`${KEYBOARD} === "the outie"`, 3000), `${w.engine}: after a click in the post the keyboard is in it`);
}
const openList = async (w: Eyes) => {
	if (!(await ask(w, OPEN))) await press(w, "#cm126-toc-toggle");
	await told(w, "the list opens", OPEN);
	await pause(400);
};

/** Each of the four clicks, from inside the post. `then` says where the keyboard has to be after it. */
async function clicks(w: Eyes, then: (what: string, closed: boolean) => Promise<void>): Promise<void> {
	await intoPost(w);
	await press(w, "#cm126-toc-toggle");
	await told(w, "the list opens", OPEN);
	await then("a click on the list's button", false);
	await openList(w);
	await intoPost(w);
	await openList(w);
	await press(w, EARLIER);
	await shown(w, "one");
	await then("a click on an earlier post", false);
	await openList(w);
	await intoPost(w);
	await openList(w);
	await press(w, "#cm126-toc-clear");
	await then("a click on Clear", false);
	await intoPost(w);
	await clickOn(w, button("Close Outie"));
	assert.ok(await w.wait(`!${title("Outie")}`, 3000), `${w.engine}: the × closes the outie`);
	await then("a click on the outie's ×", true);
}

/** Where Tab has got to. */
async function at(w: Eyes): Promise<string> {
	const here = await w.evaluate<string>(`(() => {
		const it = document.activeElement;
		if (it === null || it === document.body) return "nowhere";
		if (it.tagName === "IFRAME") return "in the post";
		if (it.dataset.outieSpot !== undefined) return "the outie's pane";
		if (it.isContentEditable) return "the message box";
		const group = it.closest("[data-pane-group]");
		const files = group && [...group.querySelectorAll("[data-pane-tab]")].some((tab) => /files/i.test(tab.innerText)) && ![...group.querySelectorAll("[data-pane-tab]")].some((tab) => /outie/i.test(tab.innerText));
		return (files ? "Files: " : "") + (it.getAttribute("aria-label") || it.innerText || it.tagName).trim().replace(/\\s+/g, " ").slice(0, 30);
	})()`);
	if (here !== "in the post") return here;
	return `post: ${await ask(w, `document.activeElement === document.body || !document.activeElement ? "the page" : document.activeElement.id || document.activeElement.tagName`)}`;
}
/** Presses Tab until `done`, and answers where each press got to. */
async function walk(w: Eyes, back: boolean, done: (steps: readonly string[]) => boolean, press = () => w.tab(back)): Promise<string[]> {
	const steps: string[] = [];
	while (steps.length < 30 && !done(steps)) {
		await press();
		await pause(w.engine === "Chrome" ? 200 : 420);
		steps.push(await at(w));
	}
	return steps;
}
/** Fails unless these are stops of the walk, in this order. */
function stops(what: string, steps: readonly string[], expected: readonly string[]): void {
	let from = 0;
	for (const each of expected) {
		const found = steps.indexOf(each, from);
		assert.ok(found >= 0, `${what}: Tab stops at ${expected.join(", then ")}. It went ${steps.join(" → ")}`);
		from = found + 1;
	}
}
const inPost = (step: string) => step.startsWith("post: ");

scenario("6 keys", (t) =>
	inBoth(t, async ({ w, engine, roam, s, saw }) => {
		// A click in the post, then Space, also in the next post.
		await twoPosts(w, s);
		await emptyBox(w);
		await intoPost(w);
		await w.key(" ");
		await told(w, "Space scrolls the post", "scrollY > 0");
		await post(s, { call: "The third", part: "the third", body: BODY("three") });
		await shows(w, 3);
		await shown(w, "three");
		assert.equal(await ask(w, "scrollY"), 0, `${engine}: the next post starts at its top`);
		await w.key(" ");
		await told(w, "Space scrolls the next post", "scrollY > 0");
		assert.equal(await w.evaluate(DRAFT), "", `${engine}: the message box is still empty`);

		// The four clicks, after typing in the message box.
		const second = await roam.session();
		await goTo(w, second);
		await emptyBox(w);
		await twoPosts(w, second);
		await clicks(w, async (what, closed) => {
			assert.ok(await w.wait(`${KEYBOARD} === "the message box"`, 3000), `${engine}: after ${what} the keyboard is back in the message box, and it is in ${await w.evaluate(KEYBOARD)}`);
			await w.key("k");
			assert.ok(await w.wait(`${DRAFT} === "k"`, 3000), `${engine}: after ${what} the next key lands in the message box`);
			await emptyBox(w);
			if (closed) return;
		});

		// The same after typing in a Roam terminal.
		const third = await roam.session();
		await goTo(w, third);
		await addView(w, "Terminal");
		if (!(await w.wait(TERMINAL, 3000))) await clickOn(w, `[...document.querySelectorAll("button")].find((each) => each.checkVisibility() && each.innerText.trim().startsWith("New terminal"))`);
		assert.ok(await w.wait(TERMINAL, 9000), `${engine}: a Roam terminal opens`);
		await pause(1500);
		const arrives = async (name: string) => {
			const file = join(third.folder, name);
			// Keep "." and "-" out of the name: Chrome's test keys take them for Delete and Insert.
			for (const letter of `echo ${name} > ${name}`) await w.key(letter);
			await w.key("Enter");
			for (let i = 0; i < 80 && !existsSync(file); i++) await pause(100);
			await pause(150);
			return existsSync(file) && readFileSync(file, "utf8").trim() === name;
		};
		await twoPosts(w, third);
		await w.evaluate(`void ${TERMINAL}.focus()`);
		assert.ok(await arrives("one"), `${engine}: you type in the terminal`);
		await clicks(w, async (what, closed) => {
			await pause(700);
			if (!closed) return assert.equal(await w.evaluate(KEYBOARD), "the outie", `${engine}: with a terminal typed in last, after ${what} the keyboard stays in the outie`);
			assert.ok(await w.wait(IN_TERMINAL, 3000), `${engine}: after ${what} the keyboard is back in the terminal, and it is in ${await w.evaluate(KEYBOARD)}`);
			assert.ok(await arrives("two"), `${engine}: and the next keys land there`);
		});

		// Without a mouse.
		const fourth = await roam.session();
		await goTo(w, fourth);
		await twoPosts(w, fourth);
		await w.evaluate(`void ${BOX}.focus()`);
		await pause(200);
		const forward = await walk(w, false, (steps) => steps.some(inPost) && steps.at(-3) === "the outie's pane");
		saw("Tab from the message box", forward.join(" → "));
		stops(`${engine}: from the chat`, forward, ["Tab actions", "post: the page", "post: cm126-toc-toggle", "post: web", "post: btn", "the outie's pane"]);
		const out = forward.slice(forward.lastIndexOf("post: btn") + 1);
		assert.equal(out[0], "the outie's pane", `${engine}: out of the post, the outie's pane is a stop of its own`);
		assert.ok(out.length > 1 && !out.slice(1).some(inPost), `${engine}: and Tab goes on, out of the outie: ${out.join(" → ")}`);

		await intoPost(w);
		const back = await walk(w, true, (steps) => steps.at(-1) === "Tab actions");
		saw("Shift-Tab from the post", back.join(" → "));
		stops(`${engine}: Shift-Tab`, back, ["post: btn", "post: web", "post: cm126-toc-toggle", "the outie's pane", "Tab actions"]);

		// In the Mac app's engine plain Tab, without Option, passes links and buttons by. It goes into the post and out again all the same.
		if (engine === "WebKit") {
			await w.evaluate(`void ${BOX}.focus()`);
			await pause(200);
			const plain = await walk(w, false, (steps) => steps.some(inPost) && !inPost(steps.at(-1)!) && steps.at(-1) !== "the outie's pane", () => w.key("Tab"));
			saw("plain Tab from the message box", plain.join(" → "));
			stops(`${engine}: plain Tab`, plain, ["post: the page", "the outie's pane"]);
			assert.ok(!inPost(plain.at(-1)!) && plain.at(-1) !== "the outie's pane", `${engine}: plain Tab goes on, out of the outie: ${plain.join(" → ")}`);
		}

		// Start from the message box: after a Tab past the page's end, Roam's page can't hear a click that goes straight into a post.
		await w.evaluate(`void ${BOX}.focus()`);
		await pause(200);
		await intoPost(w);
		await walk(w, false, (steps) => steps.at(-1) === "the outie's pane");
		assert.equal(await at(w), "the outie's pane");
		const ring = await w.evaluate<{ style: string; width: number }>(`(({ outlineStyle, outlineWidth }) => ({ style: outlineStyle, width: parseFloat(outlineWidth) }))(getComputedStyle(document.activeElement))`);
		assert.ok(ring.style !== "none" && ring.width >= 1, `${engine}: a line shows around the outie's pane: ${JSON.stringify(ring)}`);
		await w.shot("6-ring");

		// Files, split off below the outie.
		await addView(w, "Files");
		const tabNamed = (name: string) => `${title(name)}.closest("[data-pane-tab]")`;
		await clickOn(w, tabNamed("Outie"));
		await shows(w, 2);
		const from = await w.evaluate<{ x: number; y: number }>(`(({ x, y, height }) => ({ x: x + 20, y: y + height / 2 }))(${tabNamed("Files")}.getBoundingClientRect())`);
		const to = await w.evaluate<{ x: number; y: number }>(`(({ x, width, bottom }) => ({ x: x + width / 2, y: bottom - 40 }))(${title("Outie")}.closest("[data-pane-group]").getBoundingClientRect())`);
		await w.mouse("down", from.x, from.y);
		for (let i = 1; i <= 8; i++) {
			await w.mouse("drag", from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
			await pause(25);
		}
		await pause(300);
		await w.mouse("up", to.x, to.y);
		assert.ok(await w.wait(`((outie, files) => !!files && files.getBoundingClientRect().y > outie.getBoundingClientRect().bottom)(${title("Outie")}, ${title("Files")})`, 5000), `${engine}: Files is split off below the outie`);
		await pause(600);
		await intoPost(w);
		const below = await walk(w, false, (steps) => steps.some((step) => step.startsWith("Files: ")));
		saw("Tab with Files below", below.join(" → "));
		stops(`${engine}: with Files below`, below, ["the outie's pane"]);
		assert.ok(below.at(-1)!.startsWith("Files: "), `${engine}: Tab goes on into Files: ${below.join(" → ")}`);
	}, { edits: [ASKABLE] }),
);
