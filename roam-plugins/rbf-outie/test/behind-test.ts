import { addView, bring, has, inFront, paneTab } from "./helpers-a.ts";
import { assert, clickOn, DRAFT, emptyBox, inBoth, pane, post, scenario, shows, type Eyes } from "./outie.ts";

const DOT = `${paneTab("Outie")}?.querySelector("[data-outie-waits=true]")`;
const SAID = `[...document.querySelectorAll("[role=status]")].some((each) => each.textContent === "New page in your outie")`;
/** The dot's colour, and the one of Roam's own "new" dot. */
const COLOURS = `(() => {
	const own = document.createElement("i");
	own.style.background = "var(--semantic-color-icon-information)";
	document.body.append(own);
	const roams = getComputedStyle(own).backgroundColor;
	own.remove();
	return [getComputedStyle(${DOT}.querySelector("circle:last-child")).fill, roams];
})()`;
/** How much of the outie's tab nothing covers, of 1. */
const IN_SIGHT = `((tab) => {
	const at = tab.getBoundingClientRect();
	let seen = 0;
	for (let i = 0; i < 40; i++) if (tab.contains(document.elementFromPoint(at.x + (at.width * (i + 0.5)) / 40, at.y + at.height / 2))) seen++;
	return seen / 40;
})(${paneTab("Outie")})`;

/** A post has arrived behind Files: Files stays, and the outie's tab says so. */
async function waits(w: Eyes): Promise<void> {
	await w.wait(`${has(DOT)} || ${inFront("Outie")}`, 9000);
	assert.equal(await w.evaluate(inFront("Files")), true, `${w.engine}: Files stays in front`);
	assert.equal(await w.evaluate(has(DOT)), true, `${w.engine}: the outie's tab gets a dot`);
	assert.equal(await w.evaluate(inFront("Outie")), false, `${w.engine}: the outie doesn't cover it`);
	const sight = await w.evaluate<number>(IN_SIGHT);
	assert.ok(sight >= 0.9, `${w.engine}: the outie's tab stays in sight, and ${sight} of it is`);
	const [ours, roams] = await w.evaluate<[string, string]>(COLOURS);
	assert.ok(roams && roams !== "rgba(0, 0, 0, 0)", `${w.engine}: Roam has a blue of its own`);
	assert.equal(ours, roams, `${w.engine}: the dot is in Roam's own blue`);
	assert.ok(await w.wait(SAID, 3000), `${w.engine}: a screen reader gets "New page in your outie"`);
}

scenario("4 behind", (t) =>
	inBoth(t, async ({ w, engine, s }) => {
		await post(s);
		await shows(w, 1);
		await addView(w, "Files");
		assert.equal(await w.evaluate(has(DOT)), false, "no dot while nothing waits");

		await emptyBox(w);
		await post(s);
		await waits(w);
		await w.key("x");
		assert.ok(await w.wait(`${DRAFT} === "x"`, 3000), `${engine}: the next key lands in the message box, which holds ${await w.evaluate(DRAFT)}`);

		await clickOn(w, paneTab("Outie"));
		await shows(w, 2);
		assert.ok(await w.wait(`!${has(DOT)} && !${SAID}`, 3000), `${engine}: the dot goes once the post is seen`);

		await bring(w, "Files");
		await post(s);
		await waits(w);
		const cleared = await pane(s, ["clear", "--agent", "agy", "--turn", "1"]);
		assert.equal(cleared.code, 0, `the agent's clear runs: ${cleared.err}`);
		assert.ok(await w.wait(`!${has(DOT)} && !${SAID}`, 9000), `${engine}: the agent's clear takes the dot away`);
		assert.equal(await w.evaluate(inFront("Files")), true, `${engine}: and Files stays in front`);
	}),
);
