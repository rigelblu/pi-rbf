// AGY's question as Tom sees it, in the chat and in the Inbox. What AGY hears is in question-test.ts.
import assert from "node:assert/strict";
import { after, beforeEach, it } from "node:test";
import type { RequestId } from "@earendil-works/pi-roam/v1";
import { context, page, tab } from "./roam.ts";
import { agyInFolders, eventually, pause, play, type Quiz, Roam, type Session } from "./sessions.ts";

type Hands = Pick<Awaited<ReturnType<typeof tab>>, "browser" | "open" | "sees" | "words">;
let roam: Roam;
let w: Awaited<ReturnType<typeof page>>;
beforeEach(async () => {
	process.env.RBF_AGY_BIN = agyInFolders();
	w ??= await page(async (server) => void (roam = await Roam.in(server)));
});
after(() => w?.close(context));

const COLOUR: Quiz = { q: "What is your favourite colour?", options: ["(Recommended) Blue", "Red — stands out / tires the eye", "Green"] };
const FRUIT: Quiz = { q: "Which fruits do you like?", options: ["Apple", "Banana", "Cherry"], many: true };
const ask = (...questions: readonly Quiz[]) => play(["text", "I'll ask you now."], ["quiz", "a", questions], ["text", "Carrying on."]);
const inbox = (request = "") => `/at/w/${roam.home}/-/~inbox${request && `/${request}`}?app=pi.coding.app`;

const FORM = `[...document.querySelectorAll("[data-question-form]")].findLast((each) => each.checkVisibility())`;
const open = (h: Hands) => h.browser.wait(`!!(${FORM})`);
/** Presses option `pick` of question `at`, counted from 1. */
const pick = (h: Hands, pick: number | "own", at = 1) => h.browser.evaluate(`(${FORM}).querySelectorAll('[data-question-pick="${pick}"]')[${at - 1}].click()`);
const type = (h: Hands, words: string, at = 1) =>
	h.browser.evaluate(`(() => {
		const field = (${FORM}).querySelectorAll("textarea")[${at - 1}];
		Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field, ${JSON.stringify(words)});
		field.dispatchEvent(new Event("input", { bubbles: true }));
	})()`);
const button = (name: "send" | "check" | "chat") => `(${FORM}).querySelector("[data-question-${name}]")`;
const enabled = (h: Hands, name: "send" | "check" | "chat") => h.browser.evaluate(`!${button(name)}.disabled`) as Promise<boolean>;
const press = async (h: Hands, name: "send" | "check" | "chat") => {
	await h.browser.wait(`!!${button(name)} && !${button(name)}.disabled`);
	await h.browser.evaluate(`${button(name)}.click()`);
};
const state = (h: Hands) =>
	h.browser.evaluate(`(() => { const form = ${FORM}; return { picked: [...form.querySelectorAll("[data-question-pick][data-checked]")].map((each) => each.dataset.questionPick), words: [...form.querySelectorAll("textarea")].map((each) => each.value) }; })()`) as Promise<{ picked: string[]; words: string[] }>;
const started = async (words: string): Promise<[Session, RequestId]> => {
	const s = await roam.session();
	await s.send(words);
	return [s, (await s.card()).request];
};

for (const place of ["chat", "Inbox"]) {
	it(`73 form: a pick with a note, from the ${place}`, async () => {
		const [s, request] = await started(ask(COLOUR));
		await w.open(place === "chat" ? s.path : inbox(request));
		await open(w);
		for (const seen of [COLOUR.q, "1. Blue", "recommended", "2. Red", "stands out / tires the eye", "3. Green", "My own answer"]) await w.sees(seen);
		assert.equal((await w.words()).includes("A message you type below waits until you answer this."), place === "chat");
		assert.deepEqual([await state(w), await enabled(w, "send")], [{ picked: [], words: [""] }, false]);
		await w.shots(`73-${place}-1-open`);
		await pick(w, 2);
		await type(w, "but darker");
		assert.deepEqual([await state(w), await enabled(w, "chat")], [{ picked: ["2"], words: ["but darker"] }, false]);
		await w.shot(`73-${place}-2-filled`);
		await press(w, "send");
		await s.ends();
		assert.deepEqual([s.heard(), s.got().length], [[{ q1: "2", q1_other: "but darker" }], 1]);
		await w.browser.wait(`!!document.querySelector('[data-question-answered="resolved"]')`);
		assert.deepEqual(await w.browser.evaluate(`(() => { const card = document.querySelector('[data-question-answered="resolved"]'); return [[...card.querySelectorAll("[data-question-pick][data-checked]")].map((each) => each.dataset.questionPick), card.querySelector("textarea").value, card.querySelectorAll("button:not([disabled])").length]; })()`), [["2"], "but darker", 0]);
		await w.shots(`73-${place}-3-answered`);
		if (place === "Inbox") await w.open(s.path);
		for (const seen of ["Asked What is your favourite colour?", "Carrying on."]) await w.sees(seen);
		assert.deepEqual(w.browser.errors, []);
	});
}

it("74 form: his own answer, and two questions with one Send", async () => {
	const [s] = await started(ask(COLOUR, FRUIT));
	await w.open(s.path);
	await open(w);
	await w.sees("and 1 more");
	await type(w, "teal");
	assert.deepEqual([(await state(w)).picked, await enabled(w, "send")], [["own"], false]);
	await pick(w, 1, 2);
	await pick(w, 3, 2);
	await w.shots("74-two-questions");
	await press(w, "send");
	await s.ends();
	assert.deepEqual(s.heard(), [{ q1_other: "teal", q2: ["1", "3"] }]);
	assert.deepEqual(w.browser.errors, []);
});

it("74 form: a wrong number stays in the field, and says what fits", async () => {
	const [s] = await started(ask({ q: "How many?", prop: { type: "integer", minimum: 1, maximum: 10 } }));
	await w.open(s.path);
	await open(w);
	assert.equal(await w.browser.evaluate(`!!${button("check")}`), false);
	await type(w, "99");
	await press(w, "send");
	await w.sees("Try again, a whole number from 1 to 10");
	await w.shot("74-wrong-number");
	assert.deepEqual([(await state(w)).words, s.heard()], [["99"], []]);
	await type(w, "7");
	await press(w, "send");
	await s.ends();
	assert.deepEqual(s.heard(), [{ q1: 7 }]);
});

it("75 form: check it first, and ask me in the chat", async () => {
	const [checks] = await started(ask(COLOUR));
	await w.open(checks.path);
	await open(w);
	await type(w, "I lean to red");
	await press(w, "check");
	await checks.ends();
	assert.deepEqual(checks.heard(), [{ q1_other: "I haven't picked yet. First run the convo-is-very-best skill on your recommendation, then ask me this again.\n\nI lean to red" }]);
	await w.sees("You asked AGY to check its pick first.\nI lean to red");
	await w.shot("75-checked");

	const [asks] = await started(ask(COLOUR));
	await w.open(asks.path);
	await open(w);
	await press(w, "chat");
	await asks.ends();
	await w.sees("- [1] (Recommended) Blue".replace("- ", ""));
	await w.shot("75-in-the-chat");
	assert.deepEqual(asks.heard(), ["The user closed the question without answering. Ask it in the chat."]);
	assert.deepEqual(w.browser.errors, []);
});

it("76 form: what he's writing stays, over another chat and a redraw", async () => {
	const [s] = await started(ask(COLOUR));
	const other = await roam.session();
	await w.open(s.path);
	await open(w);
	await pick(w, 3);
	await type(w, "half a thought");
	// Another chat's question changes the Inbox, and every open card is read again. He goes on typing in the same field.
	await w.browser.evaluate(`(() => { const field = (${FORM}).querySelector("textarea"); field.focus(); field.dataset.same = "yes"; })()`);
	await other.send(ask(FRUIT));
	const second = await other.card();
	await pause(1_000);
	assert.equal(await w.browser.evaluate(`document.activeElement?.dataset.same`), "yes");
	assert.deepEqual(await state(w), { picked: ["3"], words: ["half a thought"] });
	await w.browser.evaluate(`history.pushState(null, "", ${JSON.stringify(other.path)}); dispatchEvent(new PopStateEvent("popstate"))`);
	await w.sees(FRUIT.q);
	await w.browser.back();
	await w.sees(COLOUR.q);
	await open(w);
	assert.deepEqual(await state(w), { picked: ["3"], words: ["half a thought"] });
	await press(w, "send");
	await s.ends();
	assert.deepEqual(s.heard(), [{ q1: "3", q1_other: "half a thought" }]);
	await other.answer(second.request, false);
	await other.ends();
});

it("77 form: two windows, and the first Send counts", async () => {
	const [s, request] = await started(ask(COLOUR));
	const second = await tab(roam.server, roam.me as never);
	try {
		await w.open(s.path);
		await second.open(inbox(request));
		await open(w);
		await open(second);
		await type(second, "from the Inbox");
		await pick(w, 1);
		await press(w, "send");
		await s.ends();
		await second.browser.wait(`!!document.querySelector('[data-question-answered="resolved"]')`);
		assert.deepEqual(await second.browser.evaluate(`[...document.querySelectorAll('[data-question-answered] [data-question-pick][data-checked]')].map((each) => each.dataset.questionPick)`), ["1"]);
		assert.deepEqual(s.heard(), [{ q1: "1" }]);
	} finally {
		await second.close();
	}
});

it("78 form: the card keeps its height once he answers", async () => {
	const [s] = await started(ask(COLOUR));
	await w.open(s.path);
	await open(w);
	const tall = (await w.browser.evaluate(`(${FORM}).parentElement.offsetHeight`)) as number;
	await pick(w, 1);
	await press(w, "send");
	await w.browser.wait(`!!document.querySelector('[data-question-answered="resolved"]')`);
	const after = (await w.browser.evaluate(`document.querySelector('[data-question-answered="resolved"]').parentElement.offsetHeight`)) as number;
	assert.ok(Math.abs(after - tall) <= 1, `${tall} became ${after}`);
	await s.ends();
	await eventually("nothing waits", () => roam.inbox(), (count) => count === 0);
});
