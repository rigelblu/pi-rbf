import { describe, expect, it } from "vitest";
import { type AgyQuestionForm, agyAnswerContent, askedOf, canCheck, checkContent, givenContent, givenLines, optionParts } from "./agy-question.ts";
import { AGY_FIELD_MAX_BYTES, type Askable, CHECK_FIRST, checkFits, misfit, saysOf } from "./question-typed.ts";

const COLOUR = { key: "q1", text: ["Colour?"], kind: "one" as const, options: [{ value: "a", title: "(Recommended) Blue" }, { value: "b", title: "Red" }], otherKey: "q1_other" };
const FRUIT = { key: "q2", text: ["Fruits?"], kind: "many" as const, options: [{ value: "x", title: "Apple" }, { value: "y", title: "Pear" }, { value: "z", title: "Plum" }], otherKey: "q2_other" };
const SURE = { key: "q3", text: ["Sure?"], kind: "yesno" as const };
const COUNT = { key: "q4", text: ["How many?"], kind: "number" as const, integer: true, minimum: 1, maximum: 10 };
const NAME = { key: "q5", text: ["Name?", "As on your card"], kind: "text" as const, maxLength: 5 };
const form = (...questions: AgyQuestionForm["questions"]): AgyQuestionForm => ({ questions });

describe("an option's parts", () => {
	it.each([
		["Blue", { name: "Blue", gain: "", cost: "", recommended: false }],
		["(Recommended) Blue", { name: "Blue", gain: "", cost: "", recommended: true }],
		["Blue (Recommended)", { name: "Blue", gain: "", cost: "", recommended: true }],
		["(Recommended) A fixed date — the same every run / someone has to pick it", { name: "A fixed date", gain: "the same every run", cost: "someone has to pick it", recommended: true }],
		["src/a.ts — the old one", { name: "src/a.ts — the old one", gain: "", cost: "", recommended: false }],
		["and/or", { name: "and/or", gain: "", cost: "", recommended: false }],
	])("%s", (title, parts) => expect(optionParts(title)).toEqual(parts));
});

describe("what a page gets", () => {
	it("holds each kind, with what fits in words", () => {
		const asked = askedOf(form(COLOUR, FRUIT, SURE, COUNT, NAME));
		expect(asked.map(({ kind, writeIn, says, options }) => [kind, writeIn, says, options.map(({ name }) => name)])).toEqual([
			["one", true, "", ["Blue", "Red"]],
			["many", true, "", ["Apple", "Pear", "Plum"]],
			["yesno", false, "", ["Yes", "No"]],
			["number", false, "a whole number from 1 to 10", []],
			["text", false, "at most 5 characters", []],
		]);
		expect(asked[3]!.fits).toEqual({ integer: true, minimum: 1, maximum: 10 });
		expect(asked[0]).not.toHaveProperty("key");
		expect(asked[4]!.text).toEqual(["Name?", "As on your card"]);
	});
});

describe("an answer", () => {
	const [colour, fruit, sure, count, name] = askedOf(form(COLOUR, FRUIT, SURE, COUNT, NAME)).map((each): Askable => each) as [Askable, Askable, Askable, Askable, Askable];
	const given = (picks: number[], text = "") => ({ picks, text });
	it.each([
		["a pick", colour, given([2]), undefined],
		["a pick with a note", colour, given([2], "darker"), undefined],
		["only words", colour, given([], "teal"), undefined],
		["nothing", colour, given([], "  "), "none"],
		["two picks of a one-choice question", colour, given([1, 2]), "wrong"],
		["an option that isn't there", colour, given([3]), "wrong"],
		["the same option twice", fruit, given([1, 1]), "wrong"],
		["half an option", fruit, given([1.5]), "wrong"],
		["several", fruit, given([3, 1]), undefined],
		["words where there's no field", sure, given([1], "but"), "wrong"],
		["yes", sure, given([1]), undefined],
		["a number that's too big", count, given([], "11"), "wrong"],
		["a number", count, given([], " 7 "), undefined],
		["a pick beside a number", count, given([1], "7"), "wrong"],
		["a text that's too long for its question", name, given([], "Augusta"), "wrong"],
	])("%s", (_what, question, answer, why) => expect(misfit(question, answer)).toBe(why));

	it("holds as much as Pi's form, as JSON", () => {
		expect(misfit(colour, given([], "x".repeat(AGY_FIELD_MAX_BYTES - 2)))).toBeUndefined();
		expect(misfit(colour, given([], "x".repeat(AGY_FIELD_MAX_BYTES - 1)))).toBe("long");
		expect(misfit(colour, given([], '"'.repeat(AGY_FIELD_MAX_BYTES / 2)))).toBe("long");
	});

	it("gives AGY the same content as Pi's form does", () => {
		const all = form(COLOUR, FRUIT, SURE, COUNT, NAME);
		expect(givenContent(all, [given([2], "darker"), given([3, 1]), given([2]), given([], "7"), given([], "Ada")])).toEqual(
			agyAnswerContent(all, [{ kind: "one", value: "b", other: "darker" }, { kind: "many", values: ["x", "z"] }, { kind: "yesno", yes: false }, { kind: "number", number: 7 }, { kind: "text", text: "Ada" }]),
		);
	});

	it("gives AGY nothing when one part doesn't fit", () => {
		expect(givenContent(form(COLOUR, COUNT), [given([1]), given([], "99")])).toBeUndefined();
		expect(givenContent(form(COLOUR, COUNT), [given([1])])).toBeUndefined();
	});

	it("reads as he gave it", () => {
		expect(givenLines(form(COLOUR), [given([1], "for now")])).toBe("1. Blue\nfor now");
		expect(givenLines(form(COLOUR, FRUIT), [given([], "teal"), given([3, 1])])).toBe("Colour?\nteal\n\nFruits?\n1. Apple\n3. Plum");
	});
});

describe("check it first", () => {
	it("fills every field, with his words in the first", () => {
		expect(checkContent(form(COLOUR, FRUIT), " I lean to red ")).toEqual({ q1_other: `${CHECK_FIRST}\n\nI lean to red`, q2_other: CHECK_FIRST });
		expect(checkContent(form(COLOUR), "")).toEqual({ q1_other: CHECK_FIRST });
	});
	it("isn't there when a question has no field", () => {
		expect([canCheck(form(COLOUR, FRUIT)), canCheck(form(COLOUR, SURE)), canCheck(form(COUNT))]).toEqual([true, false, false]);
		expect(checkContent(form(COLOUR, SURE), "")).toBeUndefined();
	});
	it("holds the instruction and his words together", () => {
		const room = AGY_FIELD_MAX_BYTES - 2 - CHECK_FIRST.length - 4;
		expect([checkFits("x".repeat(room)), checkFits("x".repeat(room + 1))]).toEqual([true, false]);
	});
});

it("says nothing for a choice", () => expect(saysOf({ kind: "one", options: [], writeIn: true, fits: {} })).toBe(""));
