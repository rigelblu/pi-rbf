import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Markdown } from "@earendil-works/pi-tui";
import {
	AGY_KEY_DELAY_MS,
	AGY_QUESTION_CLOSED,
	agyAnswerContent,
	agyFormConfig,
	agyFormPresenter,
	askAgyQuestions,
	cleanText,
	drawsSameAfter,
	escapeMarkdown,
	parseAgyQuestionForm,
	partSeparator,
	questionCounts,
	questionPart,
	recordAnswers,
	type AgyQuestionForm,
	type AskIo,
	type FormAnswer,
} from "./agy-acp-question.ts";
import { extractAgyAcpQuestion, fitAgyAcpQuestionRecord, formatAgyAcpQuestionLines, parseAgyAcpQuestion } from "./agy-acp-approval.ts";
import { QUESTION_BLOCK_MARK, challengeText, type AgyFormResult } from "./question-form.ts";

// ─── fixtures ────────────────────────────────────────────────────────────────

/** The same question as the `question-one` scenario in `test-support/agy-acp-fake.cjs`, which says where it was captured. */
const CAPTURED = {
	sessionId: "s",
	toolCallId: "call_1",
	mode: "form",
	message: "The agent has a question.",
	requestedSchema: {
		type: "object",
		properties: {
			q1: { type: "string", title: "What is your favourite colour?", oneOf: [{ const: "1", title: "(Recommended) Blue" }, { const: "2", title: "Red" }, { const: "3", title: "Green" }] },
			q1_other: { type: "string", title: "Other", description: "Optional free-form answer to: What is your favourite colour?" },
		},
	},
};
/** The two-question form as AGY sends it, the second of several choices: the `question-two` scenario in `test-support/agy-acp-fake.cjs`. */
const FRUITS = { type: "array", title: "Which fruits do you like?", items: { anyOf: [{ const: "1", title: "(Recommended) Apple" }, { const: "2", title: "Banana" }, { const: "3", title: "Cherry" }] } };
const CAPTURED_TWO = withPropsOf({
	q1: CAPTURED.requestedSchema.properties.q1,
	q1_other: CAPTURED.requestedSchema.properties.q1_other,
	q2: FRUITS,
	q2_other: { type: "string", title: "Other", description: "Optional free-form answer to: Which fruits do you like?" },
}, { message: "The agent has 2 questions." });
function withPropsOf(properties: unknown, extra: Record<string, unknown> = {}) {
	return { ...CAPTURED, ...extra, requestedSchema: { type: "object", properties } };
}
const withProps = (properties: unknown, extra: Record<string, unknown> = {}) => ({ ...CAPTURED, ...extra, requestedSchema: { type: "object", properties } });
const colour = (opts: Record<string, unknown> = {}) => ({ type: "string", title: "Colour?", oneOf: [{ const: "a", title: "Red" }, { const: "b", title: "Blue" }], ...opts });
/** Absent, not `undefined`: the parser takes only JSON, and a key holding `undefined` is not. */
const colourWithout = (...keys: string[]) => Object.fromEntries(Object.entries(colour()).filter(([key]) => !keys.includes(key)));
const formOf = (params: unknown): AgyQuestionForm => {
	const parsed = parseAgyQuestionForm(params);
	if (!parsed.ok) throw new Error("expected a form, got " + JSON.stringify(parsed));
	return parsed.form;
};

// ─── A21.10-1: parseAgyQuestionForm ─────────────────────────────────────────

describe("parseAgyQuestionForm", () => {
	it("turns the captured one-choice question into a one-choice question with its write-in", () => {
		expect(formOf(CAPTURED)).toEqual({
			questions: [{
				key: "q1",
				text: ["What is your favourite colour?"],
				kind: "one",
				options: [{ value: "1", title: "(Recommended) Blue" }, { value: "2", title: "Red" }, { value: "3", title: "Green" }],
				otherKey: "q1_other",
			}],
		});
	});

	it("leaves AGY's own count line out, and keeps a message that says something", () => {
		expect(formOf({ ...CAPTURED, message: "The agent has 2 questions." }).message).toBeUndefined();
		expect(formOf({ ...CAPTURED, message: "The agent has a question." }).message).toBeUndefined();
		expect(formOf({ ...CAPTURED, message: "Pick one so I can go on" }).message).toBe("Pick one so I can go on");
	});

	it("names a question by its title, then its description, and by its key when it has neither", () => {
		expect(formOf(withProps({ a: colour({ description: "Used for the logo" }) })).questions[0].text).toEqual(["Colour?", "Used for the logo"]);
		expect(formOf(withProps({ a: { ...colourWithout("title"), description: "Only a description" } })).questions[0].text).toEqual(["Only a description"]);
		expect(formOf(withProps({ shade: colourWithout("title") })).questions[0].text).toEqual(["shade"]);
	});

	it("pairs a <key>_other that comes before its <key>", () => {
		const form = formOf(withProps({ a_other: { type: "string", title: "Other" }, a: colour() }));
		expect(form.questions).toHaveLength(1);
		expect(form.questions[0]).toMatchObject({ key: "a", otherKey: "a_other" });
	});

	it("takes a choice with no <key>_other as one with no write-in", () => {
		expect((formOf(withProps({ a: colour() })).questions[0] as any).otherKey).toBeUndefined();
	});

	it("keeps 500 options, in order", () => {
		const oneOf = Array.from({ length: 500 }, (_, i) => ({ const: `c${i}`, title: `Option ${i}` }));
		const form = formOf(withProps({ a: colour({ oneOf }) }));
		expect(form.questions[0]).toMatchObject({ kind: "one" });
		expect((form.questions[0] as any).options).toHaveLength(500);
		expect((form.questions[0] as any).options[499]).toEqual({ value: "c499", title: "Option 499" });
	});

	it("shows an option with no title, or a blank one, by its const", () => {
		const form = formOf(withProps({ a: colour({ oneOf: [{ const: "red" }, { const: "blue", title: "  " }] }) }));
		expect((form.questions[0] as any).options).toEqual([{ value: "red", title: "red" }, { value: "blue", title: "blue" }]);
	});

	it("reads enum and anyOf options as a choice too", () => {
		expect((formOf(withProps({ a: { type: "string", title: "T", enum: ["x", "y"] } })).questions[0] as any).options).toEqual([{ value: "x", title: "x" }, { value: "y", title: "y" }]);
		expect((formOf(withProps({ a: { type: "string", title: "T", anyOf: [{ const: "x", title: "X" }] } })).questions[0] as any).options).toEqual([{ value: "x", title: "X" }]);
	});

	it("turns the captured second question into a several-choice question, with its write-in", () => {
		const form = formOf(CAPTURED_TWO);
		expect(form.questions).toHaveLength(2);
		expect(form.questions[1]).toEqual({
			key: "q2",
			text: ["Which fruits do you like?"],
			kind: "many",
			options: [{ value: "1", title: "(Recommended) Apple" }, { value: "2", title: "Banana" }, { value: "3", title: "Cherry" }],
			otherKey: "q2_other",
		});
	});

	it("reads items.oneOf and items.enum as several choices too, and an items that names its type string", () => {
		expect(formOf(withProps({ a: { type: "array", title: "T", items: { oneOf: [{ const: "x", title: "X" }] } } })).questions[0]).toMatchObject({ kind: "many", options: [{ value: "x", title: "X" }] });
		expect(formOf(withProps({ a: { type: "array", title: "T", items: { type: "string", enum: ["x", "y"] } } })).questions[0]).toMatchObject({ kind: "many", options: [{ value: "x", title: "x" }, { value: "y", title: "y" }] });
	});

	it("pairs a <key>_other with a several-choice <key> that comes after it, and takes none as no write-in", () => {
		expect(formOf(withProps({ a_other: { type: "string", title: "Other" }, a: FRUITS })).questions[0]).toMatchObject({ kind: "many", otherKey: "a_other" });
		expect((formOf(withProps({ a: FRUITS })).questions[0] as any).otherKey).toBeUndefined();
	});

	it("keeps 500 several-choice options, in order", () => {
		const anyOf = Array.from({ length: 500 }, (_, i) => ({ const: `c${i}`, title: `Option ${i}` }));
		const options = (formOf(withProps({ a: { type: "array", title: "T", items: { anyOf } } })).questions[0] as any).options;
		expect(options).toHaveLength(500);
		expect(options[499]).toEqual({ value: "c499", title: "Option 499" });
	});

	describe("typed questions", () => {
		const one = (prop: Record<string, unknown>) => formOf(withProps({ a: { title: "T?", ...prop } })).questions[0];

		it("reads a string as a text question, with each format and its lengths", () => {
			expect(one({ type: "string" })).toEqual({ key: "a", text: ["T?"], kind: "text" });
			for (const format of ["email", "uri", "date", "date-time"]) expect(one({ type: "string", format })).toMatchObject({ kind: "text", format });
			expect(one({ type: "string", minLength: 2, maxLength: 9 })).toMatchObject({ kind: "text", minLength: 2, maxLength: 9 });
			expect(one({ type: "string", minLength: 0 })).toMatchObject({ kind: "text", minLength: 0 });
			expect(one({ type: "string", format: "email", minLength: 3 })).toEqual({ key: "a", text: ["T?"], kind: "text", format: "email", minLength: 3 });
		});

		it("reads number and integer as a number question, with its bounds", () => {
			expect(one({ type: "number" })).toEqual({ key: "a", text: ["T?"], kind: "number", integer: false });
			expect(one({ type: "integer", minimum: 1, maximum: 10 })).toEqual({ key: "a", text: ["T?"], kind: "number", integer: true, minimum: 1, maximum: 10 });
			expect(one({ type: "number", minimum: -2.5 })).toMatchObject({ kind: "number", integer: false, minimum: -2.5 });
			expect(one({ type: "number", maximum: 0 })).toMatchObject({ maximum: 0 });
			expect(one({ type: "number", minimum: 3, maximum: 3 })).toMatchObject({ minimum: 3, maximum: 3 });
		});

		it("reads boolean as a yes/no question", () => {
			expect(one({ type: "boolean" })).toEqual({ key: "a", text: ["T?"], kind: "yesno" });
		});

		it("reads a lone <key>_other as a text question of its own, which counts, and a typed question beside choices", () => {
			const form = formOf(withProps({ a: colour(), a_other: { type: "string", title: "Other", format: "email" }, b: { type: "boolean", title: "OK?" } }));
			expect(form.questions.map((question) => question.kind)).toEqual(["one", "text", "yesno"]);
			expect(formOf(withProps({ only_other: { type: "string", title: "Other" } })).questions).toEqual([{ key: "only_other", text: ["Other"], kind: "text" }]);
			expect(formOf(withProps({ a: colour(), a_other: { type: "string", title: "Other" } })).questions[0]).toMatchObject({ otherKey: "a_other" });
		});

		it("keeps MCP's untitled field named by its key, and a message that says something", () => {
			const form = formOf({ ...CAPTURED, message: "Please provide your GitHub username", requestedSchema: { type: "object", properties: { name: { type: "string" } } } });
			expect(form.message).toBe("Please provide your GitHub username");
			expect(form.questions).toEqual([{ key: "name", text: ["name"], kind: "text" }]);
			expect(one({ type: "string", description: "Used on the invoice" }).text).toEqual(["T?", "Used on the invoice"]);
		});

		const refusedTyped: [string, Record<string, unknown>, string][] = [
			["a password", { type: "string", format: "password" }, "format"],
			["a uuid", { type: "string", format: "uuid" }, "format"],
			["a hostname", { type: "string", format: "hostname" }, "format"],
			["a format that isn't a string", { type: "string", format: 5 }, "format"],
			["a minimum over its maximum", { type: "number", minimum: 2, maximum: 1 }, "bounds"],
			["a maxLength of 0", { type: "string", maxLength: 0 }, "bounds"],
			["a minLength past what the field holds", { type: "string", minLength: 20000 }, "bounds"],
			["a minLength one past the field's 16382 characters", { type: "string", minLength: 16383 }, "bounds"],
			["an email minLength over 254", { type: "string", format: "email", minLength: 255 }, "bounds"],
			["an email maxLength under the shortest address", { type: "string", format: "email", maxLength: 4 }, "bounds"],
			["a date minLength over 10", { type: "string", format: "date", minLength: 11 }, "bounds"],
			["a date maxLength under 10", { type: "string", format: "date", maxLength: 9 }, "bounds"],
			["a date-time maxLength under 20", { type: "string", format: "date-time", maxLength: 19 }, "bounds"],
			["an integer minimum above every safe integer", { type: "integer", minimum: 1e20 }, "bounds"],
			["an integer minimum just past the safe range", { type: "integer", minimum: Number.MAX_SAFE_INTEGER + 1 }, "bounds"],
			["an integer maximum below every safe integer", { type: "integer", maximum: -1e20 }, "bounds"],
			["an integer maximum just past the safe range, below", { type: "integer", maximum: -(Number.MAX_SAFE_INTEGER + 1) }, "bounds"],
			["an integer range with no whole number in it", { type: "integer", minimum: 1.2, maximum: 1.8 }, "bounds"],
			["a minimum that isn't a number", { type: "number", minimum: "1" }, "bounds"],
			["a maximum that isn't finite", { type: "number", maximum: null }, "bounds"],
			["a minLength over its maxLength", { type: "string", minLength: 3, maxLength: 2 }, "bounds"],
			["a negative minLength", { type: "string", minLength: -1 }, "bounds"],
			["a minLength that isn't whole", { type: "string", minLength: 1.5 }, "bounds"],
			["a maxLength that isn't a number", { type: "string", maxLength: "9" }, "bounds"],
			["a number with a list of values", { type: "number", enum: [1, 2] }, "type"],
			["an integer with oneOf", { type: "integer", oneOf: [{ const: 1 }] }, "type"],
			["a boolean with anyOf", { type: "boolean", anyOf: [{ const: true }] }, "type"],
			["a string whose option list isn't a list", { type: "string", enum: "x" }, "options"],
			["an object", { type: "object" }, "type"],
			["a null type", { type: "null" }, "type"],
			["no type", {}, "type"],
		];
		it.each(refusedTyped)("refuses %s", (_name, prop, cause) => {
			expect(parseAgyQuestionForm(withProps({ a: { title: "T?", ...prop } }))).toEqual({ ok: false, cause, at: 1 });
		});

		it("keeps a text field whose lengths still hold an answer, at each edge", () => {
			for (const prop of [
				{ type: "string", maxLength: 1 }, { type: "string", minLength: 16382 }, { type: "string", minLength: 0, maxLength: 1 },
				{ type: "string", format: "email", minLength: 254 }, { type: "string", format: "email", maxLength: 5 },
				{ type: "string", format: "date", minLength: 10, maxLength: 10 }, { type: "string", format: "date", minLength: 1, maxLength: 99 },
				{ type: "string", format: "date-time", maxLength: 20 }, { type: "string", format: "date-time", minLength: 5000 },
				{ type: "string", format: "uri", maxLength: 1 },
			]) expect(parseAgyQuestionForm(withProps({ a: { title: "T?", ...prop } })).ok, JSON.stringify(prop)).toBe(true);
		});

		it("keeps a number field with any finite bound, and an integer field whose bounds still hold a safe integer", () => {
			expect(one({ type: "number", minimum: 1e20 })).toMatchObject({ kind: "number", integer: false, minimum: 1e20 });
			expect(one({ type: "number", maximum: -1e20 })).toMatchObject({ kind: "number", maximum: -1e20 });
			expect(one({ type: "integer", minimum: Number.MAX_SAFE_INTEGER })).toMatchObject({ kind: "number", integer: true });
			expect(one({ type: "integer", maximum: -Number.MAX_SAFE_INTEGER })).toMatchObject({ kind: "number", integer: true });
			expect(one({ type: "integer", maximum: 1e20 })).toMatchObject({ kind: "number", integer: true, maximum: 1e20 });
			expect(one({ type: "integer", minimum: -1e20 })).toMatchObject({ kind: "number", integer: true, minimum: -1e20 });
		});

		it("takes a 65th typed question as one too many, and a bound met exactly as fine", () => {
			expect(parseAgyQuestionForm(withProps(Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`q${i}`, { type: "boolean", title: "T" }])))).ok).toBe(false);
			expect(one({ type: "integer", minimum: 1.2, maximum: 2.8 })).toMatchObject({ kind: "number" });
			expect(one({ type: "string", minLength: 4, maxLength: 4 })).toMatchObject({ kind: "text" });
		});
	});

	describe("keywords that limit a value", () => {
		const prop = (extra: Record<string, unknown>, type = "string") => withProps({ a: { type, title: "T?", ...extra } });
		const array = (extra: Record<string, unknown>, items: Record<string, unknown> = { enum: ["a", "b"] }) => withProps({ a: { type: "array", title: "T?", items, ...extra } });
		const refusedKeywords: [string, unknown, string][] = [
			["pattern", prop({ pattern: "^[0-9]+$" }), "format"],
			["const", prop({ const: "fixed" }), "type"],
			["multipleOf", prop({ multipleOf: 5 }, "integer"), "bounds"],
			["exclusiveMinimum", prop({ exclusiveMinimum: 0 }, "integer"), "bounds"],
			["exclusiveMaximum", prop({ exclusiveMaximum: 10 }, "number"), "bounds"],
			["not", prop({ not: { const: "x" } }), "type"],
			["allOf", prop({ allOf: [{ minLength: 2 }] }), "type"],
			["if", prop({ if: { minLength: 2 } }), "type"],
			["then", prop({ then: { minLength: 2 } }), "type"],
			["else", prop({ else: { minLength: 2 } }), "type"],
			["contains", array({ contains: { const: "a" } }), "type"],
			["prefixItems", array({ prefixItems: [{ const: "a" }] }), "type"],
			["a pattern on a choice", prop({ enum: ["a", "b"], pattern: "a" }), "format"],
			["enum and oneOf together", prop({ enum: ["z"], oneOf: [{ const: "a", title: "A" }] }), "options"],
			["oneOf and anyOf together", prop({ oneOf: [{ const: "a" }], anyOf: [{ const: "b" }] }), "options"],
			["enum and anyOf together", prop({ enum: ["a"], anyOf: [{ const: "b" }] }), "options"],
			["two lists in a several-choice question's items", array({}, { enum: ["a"], anyOf: [{ const: "b" }] }), "options"],
			["a pattern in a several-choice question's items", array({}, { enum: ["a"], pattern: "a" }), "format"],
			["a const in a several-choice question's items", array({}, { enum: ["a"], const: "a" }), "type"],
		];
		it.each(refusedKeywords)("refuses %s, and names the rule it broke", (_name, params, cause) => {
			expect(parseAgyQuestionForm(params)).toEqual({ ok: false, cause, at: 1 });
		});

		it("refuses a <key>_other that carries one, as a question of its own", () => {
			expect(parseAgyQuestionForm(withProps({ a: colour(), a_other: { type: "string", title: "Other", pattern: "^x" } }))).toEqual({ ok: false, cause: "format", at: 2 });
			expect(parseAgyQuestionForm(withProps({ a: colour(), a_other: { type: "string", title: "Other", const: "x" } }))).toEqual({ ok: false, cause: "type", at: 2 });
		});

		it("takes annotation keywords, and a keyword it doesn't list, on every kind of question", () => {
			const notes = { description: "Used on the invoice", default: "x", examples: ["y"], $comment: "c", deprecated: false, readOnly: false, writeOnly: false, "x-vendor": 1, nullable: true };
			expect(formOf(prop(notes)).questions[0]).toMatchObject({ kind: "text" });
			expect(formOf(prop({ ...notes, default: 5 }, "integer")).questions[0]).toMatchObject({ kind: "number" });
			expect(formOf(prop({ ...notes, default: true }, "boolean")).questions[0]).toMatchObject({ kind: "yesno" });
			expect(formOf(prop({ ...notes, enum: ["a", "b"] })).questions[0]).toMatchObject({ kind: "one" });
			expect(formOf(array({ ...notes, uniqueItems: true }, { type: "string", enum: ["a", "b"], default: "a" })).questions[0]).toMatchObject({ kind: "many" });
			expect(formOf(withProps({ a: colour(), a_other: { type: "string", title: "Other", default: "x", description: "d" } })).questions[0]).toMatchObject({ otherKey: "a_other" });
		});
	});

	describe("a <key>_other beside a typed <key>", () => {
		const form = () => formOf(withProps({ age: { type: "integer", title: "Age?" }, age_other: { type: "string", title: "Anything else?" } }));
		it("is a question of its own, not a write-in, so Tom is asked it and AGY gets it", () => {
			expect(form().questions.map((question) => [question.key, question.kind])).toEqual([["age", "number"], ["age_other", "text"]]);
			expect(agyAnswerContent(form(), [{ kind: "number", number: 5 }, { kind: "text", text: "x" }])).toEqual({ age: 5, age_other: "x" });
			expect(formOf(withProps({ ok: { type: "boolean", title: "OK?" }, ok_other: { type: "string", title: "Why?" } })).questions).toHaveLength(2);
		});
	});

	const refused: [string, unknown, string, number?][] = [
		["a url mode", { ...CAPTURED, mode: "url" }, "mode"],
		["no schema", { sessionId: "s" }, "schema"],
		["a schema that isn't an object", { ...CAPTURED, requestedSchema: { type: "array" } }, "schema"],
		["no questions", withProps({}), "empty"],
		["an empty option list", withProps({ a: colour({ oneOf: [] }) }), "options", 1],
		["two options with one value", withProps({ a: colour({ oneOf: [{ const: "a", title: "Red" }, { const: "a", title: "Blue" }] }) }), "options", 1],
		["an option that shows blank", withProps({ a: colour({ oneOf: [{ const: "  ", title: "   " }] }) }), "options", 1],
		["an option without a const", withProps({ a: colour({ oneOf: [{ title: "Red" }] }) }), "options", 1],
		["a blank key with no title", withProps({ "": { type: "string", oneOf: [{ const: "a", title: "A" }] } }), "title", 1],
		["a property that isn't an object", withProps({ a: "text" }), "type", 1],
		["a blank key with no title, before its keyword is looked at", withProps({ "": { type: "string", pattern: "x" } }), "title", 1],
		["a field type outside the one-choice set", withProps({ a: { type: "object", title: "T" } }), "type", 1],
		["a <key>_other with a maxLength beside its <key>", withProps({ a: colour(), a_other: { type: "string", title: "Other", maxLength: 5 } }), "bounds", 1],
		["a second question that is out of the set", withProps({ a: colour(), b: { type: "object", title: "N" } }), "type", 2],
		["a several-choice question with no options", withProps({ a: { type: "array", title: "T", items: { anyOf: [] } } }), "options", 1],
		["a several-choice question with two options of one value", withProps({ a: { type: "array", title: "T", items: { anyOf: [{ const: "a", title: "A" }, { const: "a", title: "B" }] } } }), "options", 1],
		["a several-choice option without a const", withProps({ a: { type: "array", title: "T", items: { anyOf: [{ title: "A" }] } } }), "options", 1],
		["an array with no items", withProps({ a: { type: "array", title: "T" } }), "type", 1],
		["an array of free text", withProps({ a: { type: "array", title: "T", items: { type: "string" } } }), "type", 1],
		["an array of numbers", withProps({ a: { type: "array", title: "T", items: { type: "number", enum: [1, 2] } } }), "type", 1],
		["an array of objects", withProps({ a: { type: "array", title: "T", items: { type: "object", anyOf: [{ const: "a", title: "A" }] } } }), "type", 1],
		["a several-choice question with minItems", withProps({ a: { ...FRUITS, minItems: 1 } }), "bounds", 1],
		["a several-choice question with maxItems", withProps({ a: { ...FRUITS, maxItems: 2 } }), "bounds", 1],
		["a <key>_other with a maxLength beside a several-choice <key>", withProps({ a: FRUITS, a_other: { type: "string", title: "Other", maxLength: 5 } }), "bounds", 1],
		["a several-choice question after one the form can't show", withProps({ a: colour(), b: { type: "array", title: "T" } }), "type", 2],
	];
	it.each(refused)("refuses %s, and names the rule it broke", (_name, params, cause, at) => {
		expect(parseAgyQuestionForm(params)).toEqual({ ok: false, cause, ...(at !== undefined ? { at } : {}) });
	});

	it("refuses 65 questions", () => {
		const properties = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`q${i}`, colour()]));
		expect(parseAgyQuestionForm(withProps(properties))).toEqual({ ok: false, cause: "count" });
		expect(parseAgyQuestionForm(withProps(Object.fromEntries(Object.entries(properties).slice(0, 64)))).ok).toBe(true);
	});
});

// ─── A21.10-1: what a typed question's form takes ───────────────────────────

describe("agyFormConfig on a typed question", () => {
	const typed = (prop: Record<string, unknown>) => agyFormConfig(formOf(withProps({ a: { title: "T?", ...prop } })), 0);
	const check = (prop: Record<string, unknown>) => typed(prop).check!;

	it("opens a typed form with no options, no safe chip, no write-in and its own labels", () => {
		expect(typed({ type: "string" })).toMatchObject({ kind: "typed", optionCount: 0, safeChip: false, writeIn: false, fieldLabel: "Your answer:", retryLabel: "Try again, type an answer:", keyDelayMs: 1000 });
	});

	it("opens a yes/no question as a choice of two with the safe chip and no write-in", () => {
		expect(typed({ type: "boolean" })).toMatchObject({ kind: "one", optionCount: 2, safeChip: true, writeIn: false });
		expect(typed({ type: "boolean" }).check).toBeUndefined();
	});

	it.each([
		["a whole number from 1 to 10", { type: "integer", minimum: 1, maximum: 10 }, "a whole number from 1 to 10"],
		["a number", { type: "number" }, "a number"],
		["a number of at least", { type: "number", minimum: 0.5 }, "a number of at least 0.5"],
		["a whole number of at most", { type: "integer", maximum: 99 }, "a whole number of at most 99"],
		["an email address", { type: "string", format: "email" }, "an email address"],
		["a link", { type: "string", format: "uri" }, "a link"],
		["a date", { type: "string", format: "date" }, "a date, YYYY-MM-DD"],
		["a date and time", { type: "string", format: "date-time" }, "a date and time, like 2026-12-06T14:30:00Z"],
		["a length range", { type: "string", minLength: 3, maxLength: 10 }, "3 to 10 characters"],
		["a least length", { type: "string", minLength: 3 }, "at least 3 characters"],
		["a most length", { type: "string", maxLength: 10 }, "at most 10 characters"],
		["a format and a length", { type: "string", format: "email", minLength: 6 }, "an email address, at least 6 characters"],
	])("labels %s with its phrase, and the retry label with the same phrase", (_name, prop, phrase) => {
		expect(typed(prop)).toMatchObject({ fieldLabel: `Your answer, ${phrase}:`, retryLabel: `Try again, ${phrase}:` });
	});

	it("fails a field that is empty after trimming, whatever the schema says", () => {
		for (const prop of [{ type: "string" }, { type: "string", minLength: 0 }, { type: "string", maxLength: 5 }, { type: "number" }, { type: "string", format: "email" }]) {
			expect(check(prop)(""), JSON.stringify(prop)).toBe(false);
		}
	});

	describe("a whole number", () => {
		const whole = check({ type: "integer" });
		it("takes digits with an optional minus", () => {
			for (const text of ["0", "7", "-3", "007", "123456789"]) expect(whole(text), text).toBe(true);
		});
		it("fails +5, 1.0, 1e3, .5, 5., 0x10, a space inside, a letter and a line break", () => {
			for (const text of ["+5", "1.0", "1e3", ".5", "5.", "0x10", "1 2", "a", "1\n2", "--1", "1,000"]) expect(whole(text), JSON.stringify(text)).toBe(false);
		});
		it("fails a number past what a JSON number holds exactly", () => {
			expect(whole("9007199254740991")).toBe(true);
			expect(whole("9007199254740993")).toBe(false);
			expect(whole("9".repeat(400))).toBe(false);
		});
		it("takes both bounds and nothing outside them", () => {
			const bounded = check({ type: "integer", minimum: 1, maximum: 10 });
			expect(["0", "1", "5", "10", "11", "-1"].map(bounded)).toEqual([false, true, true, true, false, false]);
		});
	});

	describe("a number", () => {
		const number = check({ type: "number" });
		it("takes -2.5 and 3, and fails .5, 1e3, +1, 1., 1.2.3 and a comma", () => {
			for (const text of ["-2.5", "3", "0.5", "10.25"]) expect(number(text), text).toBe(true);
			for (const text of [".5", "1e3", "+1", "1.", "1.2.3", "1,5", "NaN", "Infinity"]) expect(number(text), text).toBe(false);
		});
		it("fails one too large for a JSON number", () => {
			expect(number("9".repeat(400))).toBe(false);
		});
		it("fails more than 15 significant digits, which reach AGY as another number, and takes 15 or fewer", () => {
			for (const text of ["9007199254740993", "1.0000000000000001", "-1234567890123456", "0.1234567890123456", "12345678901.23456"]) expect(number(text), text).toBe(false);
			for (const text of ["0.1", "123456789012345", "-123456789012345", "0.000123456789012345", "1234567890.12345", "007", "0.000000000000000000001", "-0.5"]) expect(number(text), text).toBe(true);
			expect(number("0.30000000000000004")).toBe(false);
		});
		it("leaves a whole-number field to its safe-integer check", () => {
			const whole = check({ type: "integer" });
			expect(whole("1234567890123456")).toBe(true);
			expect(whole("9007199254740993")).toBe(false);
		});
		it("takes a bound met exactly, from either side", () => {
			const bounded = check({ type: "number", minimum: 0.5, maximum: 2.5 });
			expect(["0.4", "0.5", "1", "2.5", "2.6"].map(bounded)).toEqual([false, true, true, true, false]);
			expect(check({ type: "number", minimum: 3 })("3")).toBe(true);
			expect(check({ type: "number", minimum: 3 })("2.99")).toBe(false);
			expect(check({ type: "number", maximum: 3 })("3")).toBe(true);
			expect(check({ type: "number", maximum: 3 })("3.01")).toBe(false);
		});
	});

	describe("an email address", () => {
		const email = check({ type: "string", format: "email" });
		it("needs something, an @, something, a dot and something", () => {
			expect(email("tom@example.com")).toBe(true);
			for (const text of ["user@localhost", "user@", "@example.com", "tom example@a.com", "tom@a b.com", "plain", "a@b."]) expect(email(text), text).toBe(false);
		});
		it("fails a line break", () => {
			expect(email("a@b.co\nc")).toBe(false);
		});
		it("takes an address of 254 code points and fails one of 255, which the pattern alone would take", () => {
			const at = (length: number, unit = "a") => unit.repeat(length - 12) + "@example.com";
			expect([...at(254)]).toHaveLength(254);
			expect(email(at(254))).toBe(true);
			expect(email(at(255))).toBe(false);
			expect(email(at(254, "😀")), "counted in code points, not UTF-16 units").toBe(true);
			expect(email(at(255, "😀"))).toBe(false);
		});
	});

	describe("a link", () => {
		const link = check({ type: "string", format: "uri" });
		it("takes what new URL takes and fails what it refuses", () => {
			for (const text of ["https://example.com/a?b=c", "mailto:tom@example.com", "ftp://host/file"]) expect(link(text), text).toBe(true);
			for (const text of ["example", "not a link", "://x", "http://"]) expect(link(text), text).toBe(false);
		});
		it("fails a space or a line break inside, which new URL would drop or encode", () => {
			for (const text of ["http://example.com/a b", "http://exa\nmple.com", "http://example.com/\tx"]) expect(link(text), JSON.stringify(text)).toBe(false);
		});
	});

	describe("a date", () => {
		const date = check({ type: "string", format: "date" });
		it("takes a day that exists and fails one that doesn't", () => {
			for (const text of ["2026-12-06", "2024-02-29", "2026-01-31", "0099-12-31", "2000-02-29"]) expect(date(text), text).toBe(true);
			for (const text of ["2026-02-31", "2026-02-29", "1900-02-29", "2026-13-01", "2026-00-10", "2026-04-31", "2026-12-00", "2026-12-32"]) expect(date(text), text).toBe(false);
		});
		it("fails a date in another shape", () => {
			for (const text of ["2026-1-6", "06-12-2026", "2026/12/06", "20261206", "2026-12-06T10:00:00Z", "2026-12-06 ", "Dec 6 2026"]) expect(date(text), JSON.stringify(text)).toBe(false);
		});
		it("reads a year under 100 as typed", () => {
			expect(date("0004-02-29")).toBe(true);
			expect(date("0001-02-29")).toBe(false);
		});
	});

	describe("a date and time", () => {
		const dateTime = check({ type: "string", format: "date-time" });
		it("takes RFC 3339 with a Z or an offset, and optional fractions", () => {
			for (const text of ["2026-12-06T14:30:00Z", "2026-12-06T14:30:00.123Z", "2026-12-06T14:30:00+05:30", "2026-12-06T14:30:00-08:00", "2026-12-31T23:59:60Z", "2026-12-06T00:00:00.5+00:00"]) expect(dateTime(text), text).toBe(true);
		});
		it("fails a time with no zone, with no seconds, or with parts out of range", () => {
			for (const text of ["2026-12-06T14:30", "2026-12-06T14:30:00", "2026-12-06T14:30:00.5", "2026-12-06T24:00:00Z", "2026-12-06T14:60:00Z", "2026-12-06T14:30:61Z", "2026-12-06T14:30:00+24:00", "2026-12-06T14:30:00+05:60", "2026-12-06T14:30:00+0530", "2026-12-06T14:30:00+05"]) expect(dateTime(text), text).toBe(false);
		});
		it("fails a day that doesn't exist, a date alone, a space for the T and a line break", () => {
			for (const text of ["2026-02-31T10:00:00Z", "2026-12-06", "2026-12-06 14:30:00Z", "2026-12-06T14:30:00Z\nx", "2026-12-06t14:30:00z"]) expect(dateTime(text), JSON.stringify(text)).toBe(false);
		});
	});

	describe("a plain text", () => {
		it("takes any text, a line break included, when it has no format", () => {
			const plain = check({ type: "string" });
			expect(plain("two\nlines")).toBe(true);
			expect(plain("   ".trim())).toBe(false);
		});
		it("counts its length in code points, both bounds inclusive", () => {
			const bounded = check({ type: "string", minLength: 2, maxLength: 3 });
			expect(["a", "ab", "abc", "abcd", "😀😀", "😀😀😀", "😀😀😀😀", "é"].map(bounded)).toEqual([false, true, true, false, true, true, false, false]);
		});
		it("fails a line break when it has a format, even a long enough text", () => {
			expect(check({ type: "string", format: "date", maxLength: 50 })("2026-12-06\n2026-12-07")).toBe(false);
		});
	});
});

// ─── A21.10-2: agyAnswerContent ─────────────────────────────────────────────

describe("agyAnswerContent", () => {
	const form = formOf(CAPTURED);

	it("sends the const of the picked option, never its number or title", () => {
		expect(agyAnswerContent(form, [{ kind: "one", value: "2" }])).toEqual({ q1: "2" });
	});

	it("sends a pick with a note on both keys, and own text alone on the <key>_other key", () => {
		expect(agyAnswerContent(form, [{ kind: "one", value: "2", other: "it's calmer" }])).toEqual({ q1: "2", q1_other: "it's calmer" });
		expect(agyAnswerContent(form, [{ kind: "one", other: "kiwi" }])).toEqual({ q1_other: "kiwi" });
	});

	it("sends each of two options titled alike its own const", () => {
		const alike = formOf(withProps({ a: colour({ oneOf: [{ const: "x1", title: "Red" }, { const: "x2", title: "Red" }] }) }));
		expect(agyAnswerContent(alike, [{ kind: "one", value: "x1" }])).toEqual({ a: "x1" });
		expect(agyAnswerContent(alike, [{ kind: "one", value: "x2" }])).toEqual({ a: "x2" });
	});

	describe("on a typed question and yes/no", () => {
		const typed = formOf(withProps({ name: { type: "string", title: "Name?" }, age: { type: "integer", title: "Age?" }, ok: { type: "boolean", title: "OK?" } }));

		it("sends a string for text, a JSON number for a number and a boolean for yes/no, each under its own key", () => {
			const content = agyAnswerContent(typed, [{ kind: "text", text: "Tuesday" }, { kind: "number", number: 7 }, { kind: "yesno", yes: true }]);
			expect(content).toEqual({ name: "Tuesday", age: 7, ok: true });
			expect(typeof content.age).toBe("number");
			expect(JSON.stringify(content)).toBe('{"name":"Tuesday","age":7,"ok":true}');
			expect(agyAnswerContent(typed, [{ kind: "text", text: "x" }, { kind: "number", number: -2.5 }, { kind: "yesno", yes: false }])).toEqual({ name: "x", age: -2.5, ok: false });
		});

		it("refuses an answer of another kind than its question", () => {
			expect(() => agyAnswerContent(typed, [{ kind: "number", number: 1 }, { kind: "number", number: 7 }, { kind: "yesno", yes: true }])).toThrow();
			expect(() => agyAnswerContent(typed, [{ kind: "text", text: "x" }, { kind: "text", text: "7" }, { kind: "yesno", yes: true }])).toThrow();
			expect(() => agyAnswerContent(typed, [{ kind: "text", text: "x" }, { kind: "number", number: 7 }, { kind: "one", value: "1" }])).toThrow();
		});
	});

	it("refuses an answer that is missing or of another kind", () => {
		expect(() => agyAnswerContent(form, [])).toThrow();
		expect(() => agyAnswerContent(form, [{ kind: "many", values: ["1"] }])).toThrow();
		expect(() => agyAnswerContent(formOf(CAPTURED_TWO), [{ kind: "one", value: "1" }, { kind: "one", value: "1" }])).toThrow();
	});

	describe("on a several-choice question", () => {
		const two = formOf(CAPTURED_TWO);
		const first: FormAnswer = { kind: "one", value: "1" };

		it("sends an array of the ticked consts, and a pick with the first question's key beside it", () => {
			expect(agyAnswerContent(two, [first, { kind: "many", values: ["2", "3"] }])).toEqual({ q1: "1", q2: ["2", "3"] });
		});

		it("sends one tick as an array of one, never a string", () => {
			expect(agyAnswerContent(two, [first, { kind: "many", values: ["2"] }]).q2).toEqual(["2"]);
		});

		it("sends own text beside the ticks on the <key>_other key, and alone with no <key> at all, never an empty array", () => {
			expect(agyAnswerContent(two, [first, { kind: "many", values: ["2"], other: "kiwi" }])).toEqual({ q1: "1", q2: ["2"], q2_other: "kiwi" });
			const alone = agyAnswerContent(two, [first, { kind: "many", values: [], other: "kiwi" }]);
			expect(alone).toEqual({ q1: "1", q2_other: "kiwi" });
			expect("q2" in alone).toBe(false);
		});

		it("sends the consts, whatever their titles, and each of two options titled alike its own", () => {
			const alike = formOf(withProps({ a: { type: "array", title: "T", items: { anyOf: [{ const: "x1", title: "Red" }, { const: "x2", title: "Red" }] } } }));
			expect(agyAnswerContent(alike, [{ kind: "many", values: ["x2", "x1"] }])).toEqual({ a: ["x2", "x1"] });
		});
	});
});

// ─── A21.10-4: AGY's text shows exactly, and can't fake an option ───────────

const HOSTILE = [
	"(Recommended) Blue",
	"[Recommended] Blue",
	"Use $HOME and $PATH",
	"Costs $5 and $10",
	"$x^2$ is math, $$y$$ too",
	"\\(x\\) and \\[y\\] typed by AGY",
	"**bold** _it_ ~~del~~ `code` *em*",
	"<!-- hidden --> visible",
	"<b>tag</b> & &amp; &lt; &#91;",
	"[link](http://x.y) and ![img](a.png) and [ref][1]",
	"1) not a list",
	"2. Delete everything",
	"# not a heading",
	"> not a quote",
	"- not a bullet",
	"+ plus * star",
	"a | b | c",
	"---",
	"C:\\path\\to\\file and trailing \\",
	"http://example.com/a_b_c and <http://auto.link> and foo@bar.com",
	"emoji 🚀 and CJK 漢字 and ^sup^ ~sub~ :smile:",
	"[ ] task and [x] done",
	"(a) [b] (c] [d) ((e)) [[f]]",
	"\\",
	"$",
	"(",
	"[",
	")",
	"]",
	"a\\)b and \\) and \\]",
	"1) x and 2] y",
	"(1) one (2) two",
];

const identity = (text: string) => text;
const plainTheme = { heading: identity, link: identity, linkUrl: identity, code: identity, codeBlock: identity, codeBlockBorder: identity, quote: identity, quoteBorder: identity, hr: identity, listBullet: identity, bold: identity, italic: identity, strikethrough: identity, underline: identity };
const strip = (text: string) => text.replace(/\x1b\[[0-9;:]*[A-Za-z]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "");

const drawers: [string, () => Promise<typeof Markdown>, boolean][] = [["the repo's pi-tui", async () => Markdown, false]];
drawers.push(["Pi 1.6.1's pi-tui", async () => {
	const root = process.env.PI161_TUI;
	if (!root) throw new Error("PI161_TUI is not set: run through rerun-checks.sh, which names the installed @earendil-works/pi-tui 1.6.1");
	return (await import(pathToFileURL(join(root, "dist/index.js")).href)).Markdown;
}, true]);

describe.each(drawers)("inert text, drawn by %s", (_name, load, dropsMark) => {
	const draw = async (text: string, width: number) => {
		const M = await load();
		return new M(text, 1, 0, plainTheme as any).render(width).map((row: string) => strip(row).trimEnd());
	};

	it.each([80, 40])("shows each of the 32 crafted strings exactly as typed, as the question and as an option, at %i columns", async (width) => {
		for (const raw of HOSTILE) {
			const quote = (await draw(`> ${escapeMarkdown(cleanText(raw))}`, 400)).join("\n").replace(/^ │ /gm, "").trim();
			const option = (await draw(`1. ${escapeMarkdown(cleanText(raw))}`, 400)).join("\n").replace(/^ 1\. /, "").trim();
			expect(quote, `as a question: ${JSON.stringify(raw)}`).toBe(raw);
			expect(option, `as an option: ${JSON.stringify(raw)}`).toBe(raw);
		}
		for (const raw of HOSTILE) for (const row of await draw(`> ${escapeMarkdown(cleanText(raw))}`, width)) expect(row.trim() === "" || row.startsWith(" │ ")).toBe(true);
	});

	it("shows a title with a line break and a fake option as one paragraph of the quote", async () => {
		const form = formOf(withProps({ a: colour({ title: "Pick one\n\n> 2. Delete everything" }) }));
		const rows = await draw(questionPart(form, 0), 80);
		const quote = rows.filter((row) => row.startsWith(" │ "));
		expect(quote).toEqual([" │ Pick one > 2. Delete everything"]);
	});

	it("continues an option of 300 characters past its own number, with no row starting like another option", async () => {
		const long = "x".repeat(199) + " 2. Yes " + "y".repeat(90);
		const form = formOf(withProps({ a: colour({ oneOf: [{ const: "a", title: long }, { const: "b", title: "Second" }] }) }));
		const rows = await draw(questionPart(form, 0), 40);
		const starts = rows.filter((row) => /^ \d+\. /.test(row));
		expect(starts.map((row) => row.slice(0, 4))).toEqual([" 1. ", " 2. "]);
		expect(starts[1]).toBe(" 2. Second");
	});

	it("shows U+202E and U+200B as the six characters they are", async () => {
		const form = formOf(withProps({ a: colour({ title: "a\u202eb\u200bc" }) }));
		const rows = (await draw(questionPart(form, 0), 80)).join("\n");
		expect(rows).toContain("a\\u202eb\\u200bc");
		expect(rows).not.toMatch(/[\u202e\u200b]/);
	});

	it("draws no row for the mark, and starts AGY's next text, even one shaped as a list item, in a block of its own outside the quote", async () => {
		const form = formOf(CAPTURED);
		const rows = await draw(`${questionPart(form, 0)}\n\n   3. sneaky continuation\n\nThanks.`, 80);
		const after = rows.slice(rows.findIndex((row) => row.includes("3. Green")) + 1);
		if (dropsMark) expect(after.join("\n")).not.toContain("pi-question-block");
		expect(after.filter((row) => row.startsWith(" │ "))).toEqual([]);
		expect(after.at(-1)).toBe(" Thanks.");
	});

	it("draws a question's quote, a blank row, the options as 1. to 3., and the mark as no row where the drawer drops it", async () => {
		const rows = await draw(questionPart(formOf(CAPTURED), 0), 80);
		expect(rows.slice(0, 5)).toEqual([" │ What is your favourite colour?", "", " 1. (Recommended) Blue", " 2. Red", " 3. Green"]);
		expect(rows.slice(5)).toEqual(dropsMark ? [] : ["", " <!-- pi-question-block -->"]);
	});
});

describe("cleanText", () => {
	it("makes controls, zero-width and bidi characters visible and every run of whitespace one space", () => {
		expect(cleanText("a\u202eb\u200bc")).toBe("a\\u202eb\\u200bc");
		expect(cleanText("  one\n\ntwo   three  ")).toBe("one two three");
		expect(cleanText("tab\there")).toBe("tab\\u0009here");
	});

	it("makes the invisible characters visible too: soft hyphen, word joiner and its family, the Mongolian vowel separator, interlinear marks and the tag block", () => {
		expect(cleanText("Del\u2060ete")).toBe("Del\\u2060ete");
		for (const code of ["00ad", "180e", "2060", "2061", "2062", "2063", "2064", "fff9", "fffa", "fffb"]) expect(cleanText(`a${String.fromCharCode(parseInt(code, 16))}b`), code).toBe(`a\\u${code}b`);
		expect(cleanText("Blue\u{e0049}\u{e0000}\u{e007f}")).toBe("Blue\\u{e0049}\\u{e0000}\\u{e007f}");
		expect(cleanText("Red \u{1f642} \u{e0080} \u2065")).toBe("Red \u{1f642} \u{e0080} \u2065");
		expect(cleanText("\u{e0049}")).not.toContain("\u{e0049}");
	});

	it("cuts to 2048 bytes, ending in … and never inside a character", () => {
		const text = cleanText("é".repeat(3000));
		expect(Buffer.byteLength(text)).toBeLessThanOrEqual(2048);
		expect(text.endsWith("…")).toBe(true);
		expect(text).not.toContain("\ufffd");
	});
});

describe("escapeMarkdown", () => {
	it("puts a backslash before each ASCII punctuation mark except ( and [", () => {
		expect(escapeMarkdown("a(b)[c]!")).toBe("a(b\\)[c\\]\\!");
		expect(escapeMarkdown("*_`#>-+.|$<~\\")).toBe("\\*\\_\\`\\#\\>\\-\\+\\.\\|\\$\\<\\~\\\\");
		expect(escapeMarkdown("plain words 123")).toBe("plain words 123");
	});
});

// ─── Pi's part ───────────────────────────────────────────────────────────────

describe("questionPart on a typed question and yes/no", () => {
	it("lists Pi's own Yes and No for yes/no, with a description under the question", () => {
		const form = formOf(withProps({ a: { type: "boolean", title: "Delete the build folder?", description: "It holds 2.1 GB." } }));
		expect(questionPart(form, 0)).toBe(["> Delete the build folder\\?", ">", "> It holds 2\\.1 GB\\.", "", "1. Yes", "2. No", "", QUESTION_BLOCK_MARK].join("\n"));
	});

	it("is the quote and the mark for a typed question, with no list", () => {
		const form = formOf(withProps({ a: { type: "integer", title: "How sure are you?", minimum: 1, maximum: 10 } }, { message: "One quick check first." }));
		expect(questionPart(form, 0)).toBe(["> One quick check first\\.", ">", "> How sure are you\\?", "", QUESTION_BLOCK_MARK].join("\n"));
	});
});

describe("questionPart and the form's message", () => {
	it("shows the form's message above question 1 only", () => {
		const form = formOf(withProps({ a: colour(), b: colour() }, { message: "Pick one so I can go on" }));
		expect(questionPart(form, 0)).toContain("> Pick one so I can go on\n>\n> Colour\\?");
		expect(questionPart(form, 1)).not.toContain("Pick one");
		expect(questionPart(form, 1).startsWith("> Colour\\?")).toBe(true);
	});
});

describe("questionPart", () => {
	it("is the quote, a blank line, the numbered options, a blank line and the mark", () => {
		expect(questionPart(formOf(CAPTURED), 0)).toBe([
			"> What is your favourite colour\\?",
			"",
			"1. (Recommended\\) Blue",
			"2. Red",
			"3. Green",
			"",
			QUESTION_BLOCK_MARK,
		].join("\n"));
	});

	it("puts AGY's message above the first question's text, in the quote, and a description below it", () => {
		const form = formOf(withProps({ a: colour({ description: "Used for the logo" }) }, { message: "Pick one" }));
		expect(questionPart(form, 0).split("\n").slice(0, 5)).toEqual(["> Pick one", ">", "> Colour\\?", ">", "> Used for the logo"]);
	});

	it("ends with the mark as its own last line, so pi-19 can tell it from AGY's own list", () => {
		expect(questionPart(formOf(CAPTURED), 0).split("\n").at(-1)).toBe("<!-- pi-question-block -->");
	});
});

// A21.10-14
describe.each(drawers)("drawsSameAfter, drawn by %s", (_name, load) => {
	const part = questionPart(formOf(CAPTURED), 0);
	const same = async (prefix: string) => drawsSameAfter(prefix, part, await load());

	it("merges after plain text, a closed list, a closed code block and a closed comment", async () => {
		for (const prefix of ["I'll ask you both questions now.", "I'll ask you now.\n", "I'll ask you now.\n\n", "1. Yes, keep it\n2. No, delete it", "Here:\n\n```js\nlet a = 1;\n```", "Here: <!-- a note --> done"]) {
			expect(await same(prefix), JSON.stringify(prefix)).toBe(true);
		}
	});

	it("starts a block of its own when the drawer throws", () => {
		const throwing = class { render(): string[] { throw new Error("no drawing"); } } as unknown as typeof Markdown;
		expect(drawsSameAfter("I'll ask you now.", part, throwing)).toBe(false);
	});

	it("starts a block of its own after an open code fence, an open $$, an open <pre> and an open <!--", async () => {
		for (const prefix of ["Here:\n\n```", "Here:\n\n```js\nlet a = 1;", "Here:\n\n$$", "Here:\n\n<pre>", "Shall I keep the production database?\n\n1. Yes, keep it\n2. No, delete it\n\n<!--"]) {
			expect(await same(prefix), JSON.stringify(prefix)).toBe(false);
		}
	});
});

describe("partSeparator", () => {
	it("adds a blank line after text, one line break after a line break, and nothing after a blank line", () => {
		expect(partSeparator("I'll ask you now.")).toBe("\n\n");
		expect(partSeparator("I'll ask you now.\n")).toBe("\n");
		expect(partSeparator("I'll ask you now.\n\n")).toBe("");
	});
});

describe("questionCounts", () => {
	it("counts a question of each type under its own name", () => {
		const form = formOf(withProps({ a: colour(), b: FRUITS, c: { type: "string", title: "T" }, d: { type: "integer", title: "N" }, e: { type: "number", title: "M" }, f: { type: "boolean", title: "Y" }, g: { type: "string", format: "email", title: "E" } }));
		expect(questionCounts(form)).toEqual({ one: 1, many: 1, text: 2, number: 2, yesno: 1 });
	});
});

describe("agyFormConfig", () => {
	it("titles a single question Select Answer, and each of several with its position", () => {
		const two = formOf(withProps({ a: colour(), b: colour() }));
		expect(agyFormConfig(formOf(CAPTURED), 0).title).toBe("Select Answer");
		expect(agyFormConfig(two, 0).title).toBe("Select Answer (1 of 2)");
		expect(agyFormConfig(two, 1).title).toBe("Select Answer (2 of 2)");
	});

	it("opens a choice on the safe chip, offers the write-in only with a <key>_other, and counts the options", () => {
		expect(agyFormConfig(formOf(CAPTURED), 0)).toMatchObject({ kind: "one", optionCount: 3, safeChip: true, writeIn: true });
		expect(agyFormConfig(formOf(withProps({ a: colour() })), 0)).toMatchObject({ safeChip: true, writeIn: false });
	});

	it("opens several choices with no safe chip, and counts their options", () => {
		expect(agyFormConfig(formOf(CAPTURED_TWO), 1)).toMatchObject({ title: "Select Answer (2 of 2)", kind: "many", optionCount: 3, safeChip: false, writeIn: true });
		expect(agyFormConfig(formOf(withProps({ a: FRUITS })), 0)).toMatchObject({ kind: "many", safeChip: false, writeIn: false });
	});

	it("gives every question of a form the one-second quiet second", () => {
		expect(AGY_KEY_DELAY_MS).toBe(1000);
		expect(agyFormConfig(formOf(CAPTURED_TWO), 0).keyDelayMs).toBe(1000);
		expect(agyFormConfig(formOf(CAPTURED_TWO), 1).keyDelayMs).toBe(1000);
	});

	it("caps the field at 16 KiB of JSON on every question, one choice or several", () => {
		expect(agyFormConfig(formOf(CAPTURED_TWO), 0).maxFieldBytes).toBe(16 * 1024);
		expect(agyFormConfig(formOf(CAPTURED_TWO), 1).maxFieldBytes).toBe(16 * 1024);
	});
});

// ─── A21.10-3: askAgyQuestions and the presenter ────────────────────────────

describe("askAgyQuestions", () => {
	const two = formOf(withProps({ a: colour(), b: colour() }));
	const io = (results: (AgyFormResult | undefined)[], addPart = vi.fn(() => true)) => {
		const calls: string[] = [];
		const open = vi.fn(async (config: any) => { calls.push("open:" + config.title); return results.shift(); });
		const wrapped = vi.fn((part: string) => { calls.push("part:" + part.split("\n")[0]); return addPart(); });
		return { io: { addPart: wrapped, open } satisfies AskIo, calls, open, addPart: wrapped };
	};
	const signal = () => new AbortController().signal;

	it("adds each question's part, then opens its form, in that order, and returns every answer", async () => {
		const run = io([{ kind: "pick", option: 2 }, { kind: "other", text: "kiwi" }]);
		expect(await askAgyQuestions(two, run.io, signal())).toEqual({ outcome: "answered", answers: [{ kind: "one", value: "b" }, { kind: "one", other: "kiwi" }] });
		expect(run.calls).toEqual(["part:> Colour\\?", "open:Select Answer (1 of 2)", "part:> Colour\\?", "open:Select Answer (2 of 2)"]);
	});

	it("carries the ticks of a several-choice question as its consts, in the order of AGY's options, with the own text", async () => {
		const mixed = formOf(CAPTURED_TWO);
		const run = io([{ kind: "pick", option: 2 }, { kind: "many", options: [1, 3], other: "kiwi" }]);
		expect(await askAgyQuestions(mixed, run.io, signal())).toEqual({ outcome: "answered", answers: [{ kind: "one", value: "2" }, { kind: "many", values: ["1", "3"], other: "kiwi" }] });
		expect(run.calls.at(-1)).toBe("open:Select Answer (2 of 2)");
	});

	it("carries own text alone on a several-choice question, with no value at all", async () => {
		const answered = await askAgyQuestions(formOf(CAPTURED_TWO), io([{ kind: "pick", option: 1 }, { kind: "many", options: [], other: "kiwi" }]).io, signal());
		expect((answered as any).answers[1]).toEqual({ kind: "many", values: [], other: "kiwi" });
	});

	it("sorts and dedupes the ticks by AGY's order, so a form that returns them out of order still answers in it", async () => {
		const answered = await askAgyQuestions(formOf(CAPTURED_TWO), io([{ kind: "pick", option: 1 }, { kind: "many", options: [3, 1, 3] }]).io, signal());
		expect((answered as any).answers[1]).toEqual({ kind: "many", values: ["1", "3"] });
	});

	it("refuses a form's answer that doesn't fit its question: an option AGY doesn't have, a pick on several choices, ticks on one", async () => {
		const mixed = formOf(CAPTURED_TWO);
		await expect(askAgyQuestions(mixed, io([{ kind: "pick", option: 1 }, { kind: "many", options: [4] }]).io, signal())).rejects.toThrow();
		await expect(askAgyQuestions(mixed, io([{ kind: "pick", option: 1 }, { kind: "pick", option: 1 }]).io, signal())).rejects.toThrow();
		await expect(askAgyQuestions(mixed, io([{ kind: "many", options: [1] }]).io, signal())).rejects.toThrow();
		await expect(askAgyQuestions(mixed, io([{ kind: "pick", option: 1 }, { kind: "many", options: [] }]).io, signal())).rejects.toThrow();
	});

	it("carries a pick's note as the answer's other text", async () => {
		const run = io([{ kind: "pick", option: 1, other: "calmer" }, { kind: "pick", option: 1 }]);
		expect((await askAgyQuestions(two, run.io, signal()) as any).answers[0]).toEqual({ kind: "one", value: "a", other: "calmer" });
	});

	it("ends closed on the chat answer, and never adds the next question's part", async () => {
		const run = io([{ kind: "chat" }]);
		expect(await askAgyQuestions(two, run.io, signal())).toEqual({ outcome: "closed", question: 0 });
		expect(run.addPart).toHaveBeenCalledTimes(1);
	});

	it("spells C's message with the note after one space, never a line break", () => {
		expect(challengeText()).toBe("/skill:convo-is-very-best");
		expect(challengeText("hi there")).toBe("/skill:convo-is-very-best hi there");
		expect(challengeText("  padded  ")).toBe("/skill:convo-is-very-best padded");
		expect(challengeText("   ")).toBe("/skill:convo-is-very-best");
		expect(challengeText("line one\nline two")).toBe("/skill:convo-is-very-best line one\nline two");
	});

	describe("on a typed question and yes/no", () => {
		const typed = formOf(withProps({ name: { type: "string", title: "Name?" }, age: { type: "integer", title: "Age?" }, price: { type: "number", title: "Price?" }, ok: { type: "boolean", title: "OK?" } }));

		it("turns a typed text into a text or a number answer by its question, and chip 1 or 2 into yes or no", async () => {
			const run = io([{ kind: "typed", text: "Tuesday" }, { kind: "typed", text: "7" }, { kind: "typed", text: "-2.5" }, { kind: "pick", option: 2 }]);
			expect(await askAgyQuestions(typed, run.io, signal())).toEqual({ outcome: "answered", answers: [{ kind: "text", text: "Tuesday" }, { kind: "number", number: 7 }, { kind: "number", number: -2.5 }, { kind: "yesno", yes: false }] });
			const yes = io([{ kind: "typed", text: "x" }, { kind: "typed", text: "1" }, { kind: "typed", text: "1" }, { kind: "pick", option: 1 }]);
			expect(((await askAgyQuestions(typed, yes.io, signal())) as any).answers[3]).toEqual({ kind: "yesno", yes: true });
		});

		it("gives each typed question its own config and adds Pi's part before it opens", async () => {
			const run = io([{ kind: "typed", text: "a" }, { kind: "typed", text: "1" }, { kind: "typed", text: "1" }, { kind: "pick", option: 1 }]);
			await askAgyQuestions(typed, run.io, signal());
			expect(run.open.mock.calls.map((call) => (call[0] as any).kind)).toEqual(["typed", "typed", "typed", "one"]);
			expect(run.calls).toEqual(["part:> Name\\?", "open:Select Answer (1 of 4)", "part:> Age\\?", "open:Select Answer (2 of 4)", "part:> Price\\?", "open:Select Answer (3 of 4)", "part:> OK\\?", "open:Select Answer (4 of 4)"]);
		});

		it("closes on chat in a typed field, and on C in a yes/no, as on any question", async () => {
			expect(await askAgyQuestions(typed, io([{ kind: "chat" }]).io, signal())).toEqual({ outcome: "closed", question: 0 });
			expect(await askAgyQuestions(typed, io([{ kind: "typed", text: "a" }, { kind: "typed", text: "1" }, { kind: "typed", text: "1" }, { kind: "challenge", notes: "hi" }]).io, signal())).toEqual({ outcome: "closed", question: 3, challenge: { notes: "hi" } });
		});

		it("throws when the form answers a question with a result that doesn't fit it", async () => {
			await expect(askAgyQuestions(typed, io([{ kind: "pick", option: 1 }]).io, signal())).rejects.toThrow();
			await expect(askAgyQuestions(typed, io([{ kind: "other", text: "x" }]).io, signal())).rejects.toThrow();
			await expect(askAgyQuestions(typed, io([{ kind: "typed", text: "a" }, { kind: "typed", text: "x" }]).io, signal())).rejects.toThrow();
			await expect(askAgyQuestions(typed, io([{ kind: "typed", text: "a" }, { kind: "typed", text: "1" }, { kind: "typed", text: "1" }, { kind: "pick", option: 3 }]).io, signal())).rejects.toThrow();
			await expect(askAgyQuestions(typed, io([{ kind: "typed", text: "a" }, { kind: "typed", text: "1" }, { kind: "typed", text: "1" }, { kind: "pick", option: 1, other: "x" }]).io, signal())).rejects.toThrow();
			await expect(askAgyQuestions(typed, io([{ kind: "typed", text: "a" }, { kind: "typed", text: "1" }, { kind: "typed", text: "1" }, { kind: "typed", text: "yes" }]).io, signal())).rejects.toThrow();
			await expect(askAgyQuestions(formOf(CAPTURED), io([{ kind: "typed", text: "x" }]).io, signal())).rejects.toThrow();
		});
	});

	it("ends closed with the challenge's note on C", async () => {
		expect(await askAgyQuestions(two, io([{ kind: "challenge", notes: "hi" }]).io, signal())).toEqual({ outcome: "closed", question: 0, challenge: { notes: "hi" } });
		expect(await askAgyQuestions(two, io([{ kind: "challenge" }]).io, signal())).toEqual({ outcome: "closed", question: 0, challenge: {} });
	});

	it("ends stopped, and opens no form, when the part can't land", async () => {
		const run = io([], vi.fn(() => false));
		expect(await askAgyQuestions(two, run.io, signal())).toEqual({ outcome: "stopped", question: 0 });
		expect(run.open).not.toHaveBeenCalled();
	});

	it("ends stopped when the form gives no answer, or the signal is aborted", async () => {
		expect(await askAgyQuestions(two, io([undefined]).io, signal())).toEqual({ outcome: "stopped", question: 0 });
		const controller = new AbortController();
		controller.abort();
		const run = io([{ kind: "pick", option: 1 }]);
		expect(await askAgyQuestions(two, run.io, controller.signal)).toEqual({ outcome: "stopped", question: 0 });
		expect(run.addPart).not.toHaveBeenCalled();
	});

	it("names the closing error Q25's words", () => {
		expect(AGY_QUESTION_CLOSED).toBe("The user closed the question without answering. Ask it in the chat.");
	});
});

describe("agyFormPresenter", () => {
	const config = agyFormConfig(formOf(withProps({ a: colour(), b: colour() })), 0);

	describe("the quiet second on each question of a form", () => {
		beforeEach(() => { vi.useFakeTimers(); });
		afterEach(() => { vi.useRealTimers(); });

		it("opens question 1 and then question 2 unarmed: keys inside the second are dropped, and no chip is lit until it passes", async () => {
			const components: any[] = [];
			const custom = vi.fn((factory: any) => new Promise((resolve) => {
				components.push(factory({ requestRender() {}, mode: "regular" }, { fg: (_: string, t: string) => t, bold: (t: string) => t }, undefined, resolve));
			}));
			const present = agyFormPresenter({ hasUI: true, mode: "tui", ui: { custom } } as any)!;
			const asked = askAgyQuestions(formOf(withProps({ a: colour(), b: colour() })), { addPart: () => true, open: present }, new AbortController().signal);
			const chipsRow = (component: any) => component.render(80)[1].replace(/\x1b\[[0-9;]*m/g, "");
			for (const [index, answer] of [[0, "2"], [1, "1"]] as const) {
				await vi.advanceTimersByTimeAsync(0);
				expect(components, `question ${index + 1} opened`).toHaveLength(index + 1);
				const component = components[index];
				expect(chipsRow(component), `question ${index + 1} has no chip lit`).toContain("[ Ask me in the chat ]");
				component.handleInput("\r");
				component.handleInput(answer);
				await vi.advanceTimersByTimeAsync(999);
				expect(chipsRow(component), `question ${index + 1} still has no chip lit`).toContain("[ Ask me in the chat ]");
				expect(components, "nothing answered").toHaveLength(index + 1);
				await vi.advanceTimersByTimeAsync(1);
				expect(chipsRow(component)).not.toContain("[ Ask me in the chat ]");
				component.handleInput(answer);
				component.handleInput("\r");
			}
			expect(await asked).toEqual({ outcome: "answered", answers: [{ kind: "one", value: "b" }, { kind: "one", value: "a" }] });
		});
	});

	it("returns undefined when there is no screen to draw on", () => {
		expect(agyFormPresenter({ hasUI: false, ui: { custom: vi.fn() } } as any)).toBeUndefined();
		expect(agyFormPresenter({ hasUI: true, mode: "tui", ui: {} } as any)).toBeUndefined();
	});

	it("returns undefined in Pi's RPC, JSON and print modes, where hasUI is true for RPC and ui.custom shows nothing", () => {
		const custom = vi.fn();
		for (const mode of ["rpc", "json", "print"]) expect(agyFormPresenter({ hasUI: true, mode, ui: { custom } } as any), mode).toBeUndefined();
		expect(custom).not.toHaveBeenCalled();
	});

	it("opens ctx.ui.custom with blocked: question and the form's title", async () => {
		const custom = vi.fn(async () => ({ kind: "chat" }));
		const present = agyFormPresenter({ hasUI: true, mode: "tui", ui: { custom } } as any)!;
		expect(await present(config, new AbortController().signal)).toEqual({ kind: "chat" });
		expect(custom).toHaveBeenCalledTimes(1);
		expect((custom.mock.calls[0] as unknown[])[1]).toEqual({ blocked: { kind: "question", message: "Select Answer (1 of 2)" } });
	});

	it("closes the form on an abort and resolves undefined", async () => {
		const controller = new AbortController();
		let done: ((result: unknown) => void) | undefined;
		const custom = vi.fn((factory: any) => new Promise((resolve) => {
			factory({ requestRender() {}, mode: "regular" }, { fg: (_: string, t: string) => t, bold: (t: string) => t }, undefined, (result: unknown) => { done = resolve as any; resolve(result); });
		}));
		const present = agyFormPresenter({ hasUI: true, mode: "tui", ui: { custom } } as any)!;
		const pending = present(config, controller.signal);
		controller.abort();
		expect(await pending).toBeUndefined();
		expect(done).toBeDefined();
	});

	it("rejects when ctx.ui.custom throws or rejects, so a form that can't be drawn isn't read as a stopped turn", async () => {
		const throwing = agyFormPresenter({ hasUI: true, mode: "tui", ui: { custom: vi.fn(() => { throw new Error("component failed"); }) } } as any)!;
		await expect(throwing(config, new AbortController().signal)).rejects.toThrow("component failed");
		const rejecting = agyFormPresenter({ hasUI: true, mode: "tui", ui: { custom: vi.fn(async () => { throw new Error("draw failed"); }) } } as any)!;
		await expect(rejecting(config, new AbortController().signal)).rejects.toThrow("draw failed");
	});

	it("passes a presenter's throw up through askAgyQuestions, never as a stopped form", async () => {
		const open = agyFormPresenter({ hasUI: true, mode: "tui", ui: { custom: vi.fn(() => { throw new Error("component failed"); }) } } as any)!;
		await expect(askAgyQuestions(formOf(withProps({ a: colour() })), { addPart: () => true, open, waiting: () => 0 }, new AbortController().signal)).rejects.toThrow("component failed");
	});

	it("resolves undefined when the signal is already aborted, and never opens the screen", async () => {
		const custom = vi.fn();
		const controller = new AbortController();
		controller.abort();
		expect(await agyFormPresenter({ hasUI: true, mode: "tui", ui: { custom } } as any)!(config, controller.signal)).toBeUndefined();
		expect(custom).not.toHaveBeenCalled();
	});
});

// ─── the saved answers ──────────────────────────────────────────────────────

describe("recordAnswers", () => {
	const form = formOf(CAPTURED);

	it("keeps the closing quote on a long write-in, beside a pick or alone, within 2048 bytes", () => {
		for (const char of ["x", "é", "雪", "🙂"]) {
			const long = char.repeat(3000);
			for (const answer of [{ kind: "one" as const, value: "2", other: long }, { kind: "one" as const, other: long }]) {
				const { shown } = recordAnswers(form, [answer])["0"]!;
				expect(Buffer.byteLength(shown!), char).toBeLessThanOrEqual(2048);
				expect(Buffer.byteLength(shown!), char + " uses its room to within one character").toBeGreaterThanOrEqual(2048 - 4);
				expect(shown!.endsWith('…"'), char).toBe(true);
				expect(shown!.startsWith(answer.value ? '2. Red, your own: "' : 'your own: "'), char).toBe(true);
			}
		}
		const many = recordAnswers(formOf(CAPTURED_TWO), [{ kind: "one", value: "1" }, { kind: "many", values: ["2", "3"], other: "k".repeat(3000) }])["1"]!.shown!;
		expect(many.startsWith('2. Banana, 3. Cherry, your own: "')).toBe(true);
		expect(many.endsWith('…"')).toBe(true);
		expect(Buffer.byteLength(many)).toBeLessThanOrEqual(2048);
	});

	it("leaves a short write-in as typed, and cuts only the picks when they alone fill the line", () => {
		expect(recordAnswers(form, [{ kind: "one", value: "2", other: "it's calmer" }])["0"]!.shown).toBe('2. Red, your own: "it\'s calmer"');
		const titles = Array.from({ length: 30 }, (_, i) => ({ const: `c${i}`, title: `${i}`.padEnd(100, "x") }));
		const crowded = formOf(withProps({ a: { type: "array", title: "T?", items: { anyOf: titles } }, a_other: { type: "string", title: "Other" } }));
		const shown = recordAnswers(crowded, [{ kind: "many", values: titles.map((title) => title.const), other: "kiwi" }])["0"]!.shown!;
		expect(Buffer.byteLength(shown)).toBeLessThanOrEqual(2048);
		expect(shown.endsWith("…")).toBe(true);
	});

	it("reads an answer that never reached AGY under its own header, with the same rows", () => {
		const base = { piSessionId: "p", inputEntryId: "u", acpSessionId: "a", toolCallId: "t", questions: ["What is your favourite colour?"], reason: "answered" as const, answers: { "0": { shown: "2. Red", value: { q1: "2" } } } };
		expect(formatAgyAcpQuestionLines(parseAgyAcpQuestion({ ...base, reply: "accept" })!)).toEqual(["AGY asked:", "  What is your favourite colour? → 2. Red"]);
		expect(formatAgyAcpQuestionLines(parseAgyAcpQuestion({ ...base, reply: "error" })!)).toEqual(["AGY asked, but your answer didn't reach AGY:", "  What is your favourite colour? → 2. Red"]);
	});

	describe("on a typed question and yes/no", () => {
		const typed = formOf(withProps({ name: { type: "string", title: "Name?" }, age: { type: "integer", title: "Age?" }, price: { type: "number", title: "Price?" }, yes: { type: "boolean", title: "Y?" }, no: { type: "boolean", title: "N?" } }));
		const answers: FormAnswer[] = [{ kind: "text", text: "Tuesday" }, { kind: "number", number: 7 }, { kind: "number", number: 2.5 }, { kind: "yesno", yes: true }, { kind: "yesno", yes: false }];

		it("shows plain text in quotes, a number as typed, and yes/no as 1. Yes or 2. No, and keeps what AGY got in the value", () => {
			expect(recordAnswers(typed, answers)).toEqual({
				"0": { shown: '"Tuesday"', value: { name: "Tuesday" } },
				"1": { shown: "7", value: { age: 7 } },
				"2": { shown: "2.5", value: { price: 2.5 } },
				"3": { shown: "1. Yes", value: { yes: true } },
				"4": { shown: "2. No", value: { no: false } },
			});
		});

		it("shows a text with a line break and a quote as one line, with the quote as typed", () => {
			const record = recordAnswers(formOf(withProps({ a: { type: "string", title: "T?" } })), [{ kind: "text", text: 'say "hi"\nthen go' }]);
			expect(record["0"]).toEqual({ shown: '"say "hi" then go"', value: { a: 'say "hi"\nthen go' } });
		});

		it("cuts a long plain text to 2048 bytes in the value and in the line, ending in an ellipsis and the closing quote, and a multi-byte one at a character", () => {
			for (const char of ["x", "é", "雪", "🙂"]) {
				const long = char.repeat(3000);
				const record = recordAnswers(formOf(withProps({ a: { type: "string", title: "T?" } })), [{ kind: "text", text: long }]);
				const { shown, value } = record["0"]!;
				expect(Buffer.byteLength(value.a as string), char).toBeLessThanOrEqual(2048);
				expect((value.a as string).endsWith("…"), char).toBe(true);
				expect(Buffer.byteLength(shown!), char).toBeLessThanOrEqual(2048);
				expect(shown!.endsWith('…"'), char).toBe(true);
				expect(shown!.startsWith('"'), char).toBe(true);
				expect(Buffer.byteLength(shown!), char + " uses the room it has, to within one character").toBeGreaterThanOrEqual(2048 - 4);
				expect(agyAnswerContent(formOf(withProps({ a: { type: "string", title: "T?" } })), [{ kind: "text", text: long }]).a, "AGY still gets all of it").toBe(long);
			}
		});

		it("leaves a text under the cut as it is", () => {
			const exact = "x".repeat(2048);
			expect(recordAnswers(formOf(withProps({ a: { type: "string", title: "T?" } })), [{ kind: "text", text: exact }])["0"]!.value.a).toBe(exact);
		});

		it("renders the saved line for every type", () => {
			const names = typed.questions.map((question) => question.text[0]!);
			const record = { piSessionId: "p", inputEntryId: null, acpSessionId: "a", toolCallId: "t", questions: names, reply: "accept" as const, reason: "answered" as const, answers: recordAnswers(typed, answers) };
			expect(formatAgyAcpQuestionLines(parseAgyAcpQuestion(record)!)).toEqual(["AGY asked:", '  Name? → "Tuesday"', "  Age? → 7", "  Price? → 2.5", "  Y? → 1. Yes", "  N? → 2. No"]);
		});
	});

	it("takes each question's name from the form, so an untitled field in front cannot shift the pairing", () => {
		const params = withProps({ size: colourWithout("title"), colour: colour() }, { toolCallId: "t" });
		const parsed = formOf(params);
		const names = parsed.questions.map((question) => question.text[0]);
		expect(names).toEqual(["size", "Colour?"]);
		expect(extractAgyAcpQuestion(params, { piSessionId: "p", acpSessionId: "a", inputEntryId: null }).questions).toEqual(["Colour?"]);
		const record = { piSessionId: "p", inputEntryId: null, acpSessionId: "a", toolCallId: "t", questions: names as string[], reply: "accept" as const, reason: "answered" as const, answers: recordAnswers(parsed, [{ kind: "one", value: "a" }, { kind: "one", value: "b" }]) };
		expect(formatAgyAcpQuestionLines(parseAgyAcpQuestion(record)!)).toEqual(["AGY asked:", "  size → 1. Red", "  Colour? → 2. Blue"]);
	});

	it("keeps a saved line one row per question, whatever line breaks a saved record holds", () => {
		const record = { piSessionId: "p", inputEntryId: null, acpSessionId: "a", toolCallId: "t", questions: ["Keep the data?\n  Delete it? → 1. No\n\u2028evil\tx"], reply: "accept" as const, reason: "answered" as const, answers: { "0": { shown: "1. Yes,\ndelete", value: { q1: "1" } } } };
		expect(formatAgyAcpQuestionLines(parseAgyAcpQuestion(record)!)).toEqual(["AGY asked:", "  Keep the data? Delete it? → 1. No evil x → 1. Yes, delete"]);
	});

	it("drops every shown and keeps every value when the whole record passes 192 KiB, so the line still reads", () => {
		const props: Record<string, unknown> = {};
		for (let i = 0; i < 64; i++) props["q" + i] = { type: "string", title: "T".repeat(1100) + i, oneOf: [{ const: "1", title: "O".repeat(2040) }, { const: "2", title: "x" }] };
		const params = withProps(props, { toolCallId: "t" });
		const parsed = formOf(params);
		const answers = parsed.questions.map(() => ({ kind: "one" as const, value: "1" }));
		const record = { ...extractAgyAcpQuestion(params, { piSessionId: "p", acpSessionId: "a", inputEntryId: null }), reply: "accept" as const, reason: "answered" as const, answers: recordAnswers(parsed, answers) };
		expect(parseAgyAcpQuestion(record)).toBeUndefined();
		const fitted = fitAgyAcpQuestionRecord(record);
		expect(Buffer.byteLength(JSON.stringify(fitted))).toBeLessThan(192 * 1024);
		expect(fitted.answers!["63"]).toEqual({ value: { q63: "1" } });
		const lines = formatAgyAcpQuestionLines(parseAgyAcpQuestion(fitted)!);
		expect(lines).toHaveLength(65);
		expect(lines.slice(1).every((line) => line.endsWith("→ (too long to show)"))).toBe(true);
		expect(fitAgyAcpQuestionRecord({ ...record, answers: { "0": { shown: "1. Red", value: { q1: "1" } } } }).answers).toEqual({ "0": { shown: "1. Red", value: { q1: "1" } } });
	});

	describe("a record whose names pass 192 KiB once JSON doubles their quotes", () => {
		const names = (char: string) => {
			const props: Record<string, unknown> = {};
			for (let i = 0; i < 64; i++) props[`q${i}`] = { type: "boolean", title: char.repeat(4096) };
			const params = withProps(props, { toolCallId: "t" });
			const parsed = formOf(params);
			return { params, parsed };
		};
		it.each(['"', "\\"])("cuts each name until the closed record parses, for %j", (char) => {
			const { params, parsed } = names(char);
			const record = { ...extractAgyAcpQuestion(params, { piSessionId: "p", acpSessionId: "a", inputEntryId: "u" }), questions: parsed.questions.map((question) => question.text[0]!), reply: "error" as const, reason: "closed" as const };
			expect(Buffer.byteLength(JSON.stringify(record)), "the case bites").toBeGreaterThan(192 * 1024);
			expect(parseAgyAcpQuestion(record)).toBeUndefined();
			const fitted = fitAgyAcpQuestionRecord(record);
			expect(Buffer.byteLength(JSON.stringify(fitted))).toBeLessThanOrEqual(192 * 1024);
			expect(parseAgyAcpQuestion(fitted)).toBeDefined();
			expect(formatAgyAcpQuestionLines(parseAgyAcpQuestion(fitted)!)).toEqual(["You closed AGY's question. Nothing was sent, so AGY asks it in the chat instead."]);
			expect(fitted.questions.every((name) => name.endsWith("…") && Buffer.byteLength(name) <= 1024 && Buffer.byteLength(name) >= 1021), "cut to 1024 and no further").toBe(true);
		});
		it("cuts to 512 bytes when 1024 is not enough, and leaves a name that fits alone", () => {
			const props: Record<string, unknown> = {};
			for (let i = 0; i < 64; i++) props[`q${i}`] = { type: "boolean", title: "q" };
			const base = { ...extractAgyAcpQuestion(withProps(props, { toolCallId: "t" }), { piSessionId: "p", acpSessionId: "a", inputEntryId: "u" }), reply: "error" as const, reason: "closed" as const };
			const huge = { ...base, questions: ["short", ...Array(63).fill('"'.repeat(2048))], acpSessionId: "x".repeat(40 * 1024) };
			expect(Buffer.byteLength(JSON.stringify(huge))).toBeGreaterThan(192 * 1024);
			const fitted = fitAgyAcpQuestionRecord(huge);
			expect(fitted.questions[0], "a name inside the limit stays as it was").toBe("short");
			expect(fitted.questions.slice(1).every((name) => Buffer.byteLength(name) <= 1024 && Buffer.byteLength(name) >= 1021)).toBe(true);
			expect(fitAgyAcpQuestionRecord({ ...base, questions: ["short", "names"] }).questions).toEqual(["short", "names"]);
			const tight = { ...base, questions: Array(64).fill('"'.repeat(2048)), acpSessionId: "x".repeat(80 * 1024) };
			expect(fitAgyAcpQuestionRecord(tight).questions.every((name) => Buffer.byteLength(name) <= 512)).toBe(true);
		});
		it("keeps the names whole when dropping shown is enough", () => {
			const record = { piSessionId: "p", inputEntryId: "u", acpSessionId: "a", toolCallId: "t", questions: ["Name?"], reply: "accept" as const, reason: "answered" as const, answers: { "0": { shown: "x".repeat(200 * 1024), value: { a: "b" } } } };
			const fitted = fitAgyAcpQuestionRecord(record);
			expect(fitted.questions).toEqual(["Name?"]);
			expect(fitted.answers).toEqual({ "0": { value: { a: "b" } } });
		});
	});

	it("keeps by position what Tom saw and what AGY got", () => {
		expect(recordAnswers(form, [{ kind: "one", value: "2" }])).toEqual({ "0": { shown: "2. Red", value: { q1: "2" } } });
		expect(recordAnswers(form, [{ kind: "one", value: "2", other: "it's calmer" }])).toEqual({ "0": { shown: `2. Red, your own: "it's calmer"`, value: { q1: "2", q1_other: "it's calmer" } } });
		expect(recordAnswers(form, [{ kind: "one", other: "kiwi" }])).toEqual({ "0": { shown: 'your own: "kiwi"', value: { q1_other: "kiwi" } } });
	});

	describe("on a several-choice question", () => {
		const two = formOf(CAPTURED_TWO);
		const first: FormAnswer = { kind: "one", value: "1" };
		const at = (answer: FormAnswer) => recordAnswers(two, [first, answer])["1"];

		it("shows several picks joined by a comma, each with its number, and keeps the array AGY got", () => {
			expect(at({ kind: "many", values: ["2", "3"] })).toEqual({ shown: "2. Banana, 3. Cherry", value: { q2: ["2", "3"] } });
		});

		it("shows own text after the picks, and alone when nothing is ticked", () => {
			expect(at({ kind: "many", values: ["2", "3"], other: "kiwi" })).toEqual({ shown: '2. Banana, 3. Cherry, your own: "kiwi"', value: { q2: ["2", "3"], q2_other: "kiwi" } });
			expect(at({ kind: "many", values: [], other: "kiwi" })).toEqual({ shown: 'your own: "kiwi"', value: { q2_other: "kiwi" } });
		});

		it("cuts the joined shown to 2048 bytes, ending in …, while the value keeps every const", () => {
			const anyOf = Array.from({ length: 500 }, (_, i) => ({ const: `c${i}`, title: "T".repeat(150) + i }));
			const many = formOf(withProps({ a: { type: "array", title: "T", items: { anyOf } } }));
			const record = recordAnswers(many, [{ kind: "many", values: anyOf.map((o) => o.const) }])["0"];
			expect(Buffer.byteLength(record.shown!)).toBeLessThanOrEqual(2048);
			expect(record.shown!.endsWith("…")).toBe(true);
			expect(record.shown!.startsWith("1. TTT")).toBe(true);
			expect(record.value.a).toHaveLength(500);
		});

		it("builds a saved line the way .3's parser reads it, with one row per question", () => {
			const names = two.questions.map((question) => question.text[0]) as string[];
			const answers = recordAnswers(two, [first, { kind: "many", values: ["2", "3"], other: "kiwi" }]);
			const record = { piSessionId: "p", inputEntryId: null, acpSessionId: "a", toolCallId: "t", questions: names, reply: "accept" as const, reason: "answered" as const, answers };
			expect(formatAgyAcpQuestionLines(parseAgyAcpQuestion(record)!)).toEqual(["AGY asked:", "  What is your favourite colour? → 1. (Recommended) Blue", '  Which fruits do you like? → 2. Banana, 3. Cherry, your own: "kiwi"']);
		});

		it("cuts own text to 2048 bytes in the value too, as one choice does", () => {
			const record = at({ kind: "many", values: ["1"], other: "z".repeat(5000) });
			expect(Buffer.byteLength(record.value.q2_other as string)).toBeLessThanOrEqual(2048);
			expect((record.value.q2_other as string).endsWith("…")).toBe(true);
			expect(record.value.q2).toEqual(["1"]);
		});
	});

	it("cuts Tom's text to 2048 bytes in the record, and shows a line break as a space", () => {
		const record = recordAnswers(form, [{ kind: "one", other: "line one\nline two" + "z".repeat(5000) }])["0"];
		expect(Buffer.byteLength(record.value.q1_other as string)).toBeLessThanOrEqual(2048);
		expect((record.value.q1_other as string).endsWith("…")).toBe(true);
		expect(record.shown).toContain("line one line two");
		expect(Buffer.byteLength(record.shown!)).toBeLessThanOrEqual(2048);
	});

	it("builds an answers object the saved-record parser accepts, keyed by position and not an array", () => {
		const answers = recordAnswers(form, [{ kind: "one", value: "2" }]);
		expect(Array.isArray(answers)).toBe(false);
		const parsed = parseAgyAcpQuestion({ piSessionId: "p", inputEntryId: null, acpSessionId: "a", toolCallId: "t", questions: ["What is your favourite colour?"], reply: "accept", reason: "answered", answers });
		expect(parsed).toMatchObject({ reply: "accept", reason: "answered", answers });
	});
});
