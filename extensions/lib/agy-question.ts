// AGY's questions, read from its schema and answered in the values it asked for. Pi and Pi Roam share it, so it imports nothing of Pi's.
import { inertText, snapshot } from "./agy-native.js";
import { AGY_FIELD_MAX_BYTES, type Askable, checkWords, EMAIL_MAX, type Given, misfit, saysOf, type TextFormat } from "./question-typed.js";

/** At most this many questions open or waiting at once, counted apart from approvals' own 8. */
export const AGY_QUESTION_LIVE = 8;
export const AGY_QUESTION_CLOSED = "The user closed the question without answering. Ask it in the chat.";

export const TEXT_MAX_BYTES = 2048;
const QUESTION_MAX = 64;
/** The most characters the form's field takes: its 16 KiB of JSON, less the two quotes, at one byte a character. */
const FIELD_CHARS = AGY_FIELD_MAX_BYTES - 2;
const COUNT_LINE = /^The agent has (a question|\d+ questions)\.$/;

export interface FormOption {
	value: string;
	title: string;
}
export type FormQuestion = { key: string; text: string[] } & (
	| { kind: "one"; options: FormOption[]; otherKey?: string }
	| { kind: "many"; options: FormOption[]; otherKey?: string }
	| { kind: "text"; format?: TextFormat; minLength?: number; maxLength?: number }
	| { kind: "number"; integer: boolean; minimum?: number; maximum?: number }
	| { kind: "yesno" });
export interface AgyQuestionForm {
	message?: string;
	questions: FormQuestion[];
}
export type FormAnswer =
	| { kind: "one"; value?: string; other?: string }
	| { kind: "many"; values: string[]; other?: string }
	| { kind: "text"; text: string }
	| { kind: "number"; number: number }
	| { kind: "yesno"; yes: boolean };
export type UnsupportedCause = "mode" | "schema" | "empty" | "count" | "options" | "format" | "type" | "title" | "bounds";
/** `at` counts questions from 1; `question` in `FormResult` counts from 0. */
export type ParsedForm = { ok: true; form: AgyQuestionForm } | { ok: false; cause: UnsupportedCause; at?: number };

type Obj = Record<string, unknown>;
const isObject = (value: unknown): value is Obj => value !== null && typeof value === "object" && !Array.isArray(value);

// ─────────────────────────────────────────────────────────────────────────────
// AGY's text, made inert

export function clampWithEllipsis(text: string, max: number): string {
	if (Buffer.byteLength(text) <= max) return text;
	const bytes = Buffer.from(text, "utf8");
	let end = max - Buffer.byteLength("…");
	while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
	return bytes.subarray(0, end).toString("utf8") + "…";
}

export function cleanText(text: string, maxBytes = TEXT_MAX_BYTES): string {
	return clampWithEllipsis(inertText(text).replace(/\s+/g, " ").trim(), maxBytes);
}

// ─────────────────────────────────────────────────────────────────────────────
// AGY's schema to questions

function titleText(prop: Obj, key: string): string[] {
	const words = [prop.title, prop.description].map((value) => (typeof value === "string" ? cleanText(value) : "")).filter(Boolean);
	if (words.length > 0) return words;
	const named = cleanText(key);
	return named ? [named] : [];
}

/**
 * Keywords that limit a value beyond what the form checks, with the rule each breaks. A property that carries one goes to the chat, since Pi would take values AGY's schema refuses.
 * It is a denylist: annotations (`title`, `description`, `default`, `examples`, `$comment`, `deprecated`, `readOnly`, `writeOnly`) and any keyword not listed are ignored.
 */
const LIMITING: Record<string, UnsupportedCause> = {
	pattern: "format", const: "type", multipleOf: "bounds", exclusiveMinimum: "bounds", exclusiveMaximum: "bounds",
	not: "type", allOf: "type", if: "type", then: "type", else: "type", contains: "type", prefixItems: "type",
};
const LISTS = ["enum", "oneOf", "anyOf"] as const;

/** The rule `prop`, or the `items` of a several-choice question, breaks with a keyword that limits its value, or with more than one list of choices. */
function limitingKeyword(prop: Obj): UnsupportedCause | undefined {
	for (const [keyword, cause] of Object.entries(LIMITING)) if (prop[keyword] !== undefined) return cause;
	if (LISTS.filter((list) => prop[list] !== undefined).length > 1) return "options";
	return isObject(prop.items) ? limitingKeyword(prop.items) : undefined;
}

/** `undefined` when `prop` is no choice at all, `null` when it is a choice with options Pi can't show. */
function parseChoice(prop: Obj): { kind: "one" | "many"; options: FormOption[] } | undefined | null {
	let list: unknown[] | undefined;
	let kind: "one" | "many";
	if (prop.type === "string") {
		kind = "one";
		list = Array.isArray(prop.oneOf) ? prop.oneOf : Array.isArray(prop.anyOf) ? prop.anyOf : Array.isArray(prop.enum) ? prop.enum : undefined;
	} else if (prop.type === "array" && isObject(prop.items) && (prop.items.type === undefined || prop.items.type === "string")) {
		kind = "many";
		const { items } = prop;
		list = Array.isArray(items.oneOf) ? items.oneOf : Array.isArray(items.anyOf) ? items.anyOf : Array.isArray(items.enum) ? items.enum : undefined;
	} else return undefined;
	if (!list) return undefined;
	const options: FormOption[] = [];
	for (const entry of list) {
		const value = typeof entry === "string" ? entry : isObject(entry) && typeof entry.const === "string" ? entry.const : undefined;
		if (value === undefined) return null;
		const title = isObject(entry) && typeof entry.title === "string" ? cleanText(entry.title) : "";
		options.push({ value, title: title || cleanText(value) });
	}
	if (options.length === 0 || options.some((option) => !option.title) || new Set(options.map((option) => option.value)).size !== options.length) return null;
	return { kind, options };
}

const FORMATS: readonly string[] = ["email", "uri", "date", "date-time"];
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
const isBound = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** The typed shapes: `text`, `number` and `yesno`, or the rule a property that is none of them broke. */
function parseTyped(prop: Obj): { kind: "text"; format?: TextFormat; minLength?: number; maxLength?: number } | { kind: "number"; integer: boolean; minimum?: number; maximum?: number } | { kind: "yesno" } | UnsupportedCause {
	const listed = prop.enum !== undefined || prop.oneOf !== undefined || prop.anyOf !== undefined;
	switch (prop.type) {
		case "boolean":
			return listed ? "type" : { kind: "yesno" };
		case "number":
		case "integer": {
			if (listed) return "type";
			const { minimum, maximum } = prop;
			if ((minimum !== undefined && !isBound(minimum)) || (maximum !== undefined && !isBound(maximum))) return "bounds";
			const integer = prop.type === "integer";
			// An integer field with bounds that hold no whole number can't be answered either: 1.2 to 1.8, or a minimum above every integer a JSON number holds exactly (`check` refuses the rest).
			if (minimum !== undefined && maximum !== undefined && (integer ? Math.ceil(minimum) > Math.floor(maximum) : minimum > maximum)) return "bounds";
			if (integer && ((minimum !== undefined && Math.ceil(minimum) > Number.MAX_SAFE_INTEGER) || (maximum !== undefined && Math.floor(maximum) < -Number.MAX_SAFE_INTEGER))) return "bounds";
			return { kind: "number", integer, ...(minimum !== undefined ? { minimum } : {}), ...(maximum !== undefined ? { maximum } : {}) };
		}
		case "string": {
			if (listed) return "options";
			const { format, minLength, maxLength } = prop;
			if (format !== undefined && (typeof format !== "string" || !FORMATS.includes(format))) return "format";
			if ((minLength !== undefined && !isCount(minLength)) || (maxLength !== undefined && !isCount(maxLength))) return "bounds";
			if (minLength !== undefined && maxLength !== undefined && minLength > maxLength) return "bounds";
			// Lengths no text can meet: the field holds at most 16 KiB of JSON, an address 254 characters, a date 10, and no date and time is shorter than 20.
			const [shortest, longest] = format === "email" ? [5, EMAIL_MAX] : format === "date" ? [10, 10] : format === "date-time" ? [20, FIELD_CHARS] : [1, FIELD_CHARS];
			if ((maxLength !== undefined && maxLength < shortest) || (minLength !== undefined && minLength > longest)) return "bounds";
			return { kind: "text", ...(format !== undefined ? { format: format as TextFormat } : {}), ...(minLength !== undefined ? { minLength } : {}), ...(maxLength !== undefined ? { maxLength } : {}) };
		}
		default:
			return "type";
	}
}

const isPlainString = (prop: unknown): prop is Obj =>
	isObject(prop) && prop.type === "string" && prop.enum === undefined && prop.oneOf === undefined && prop.anyOf === undefined && prop.format === undefined && limitingKeyword(prop) === undefined;

/** How many questions of each kind the form holds, for the wire log. */
export function questionCounts(form: AgyQuestionForm): Record<"one" | "many" | "text" | "number" | "yesno", number> {
	const counts = { one: 0, many: 0, text: 0, number: 0, yesno: 0 };
	for (const question of form.questions) counts[question.kind]++;
	return counts;
}

export function parseAgyQuestionForm(params: unknown): ParsedForm {
	const refuse = (cause: UnsupportedCause, at?: number): ParsedForm => ({ ok: false, cause, ...(at !== undefined ? { at } : {}) });
	let snap: unknown;
	try { snap = snapshot(params); } catch { return refuse("schema"); }
	if (!isObject(snap)) return refuse("schema");
	if (snap.mode !== undefined && snap.mode !== "form") return refuse("mode");
	const schema = snap.requestedSchema;
	if (!isObject(schema) || schema.type !== "object" || !isObject(schema.properties)) return refuse("schema");
	const properties = Object.entries(schema.properties);
	if (properties.length === 0) return refuse("empty");

	const others = new Map<string, { key: string; bounded: boolean }>();
	for (const [key, prop] of properties) {
		const other = schema.properties[`${key}_other`];
		if (!isObject(prop) || !isPlainString(other) || !parseChoice(prop)) continue;
		others.set(key, { key: `${key}_other`, bounded: other.minLength !== undefined || other.maxLength !== undefined });
	}
	const paired = new Set([...others.values()].map((other) => other.key));

	const questions: FormQuestion[] = [];
	for (const [key, prop] of properties) {
		if (paired.has(key)) continue;
		const at = questions.length + 1;
		if (!isObject(prop)) return refuse("type", at);
		const text = titleText(prop, key);
		if (text.length === 0) return refuse("title", at);
		const limit = limitingKeyword(prop);
		if (limit) return refuse(limit, at);
		const choice = parseChoice(prop);
		if (choice === null) return refuse("options", at);
		if (choice === undefined) {
			const typed = parseTyped(prop);
			if (typeof typed === "string") return refuse(typed, at);
			questions.push({ key, text, ...typed });
			continue;
		}
		const other = others.get(key);
		if (other?.bounded) return refuse("bounds", at);
		// A count AGY limits is one the form doesn't check, so AGY's own check could refuse the answer Tom gave.
		if (choice.kind === "many" && (prop.minItems !== undefined || prop.maxItems !== undefined)) return refuse("bounds", at);
		questions.push({ key, text, kind: choice.kind, options: choice.options, ...(other ? { otherKey: other.key } : {}) });
	}
	if (questions.length > QUESTION_MAX) return refuse("count");

	const message = typeof snap.message === "string" ? cleanText(snap.message) : "";
	return { ok: true, form: { ...(message && !COUNT_LINE.test(message) ? { message } : {}), questions } };
}

// ─────────────────────────────────────────────────────────────────────────────
// The reply

export function agyAnswerContent(form: AgyQuestionForm, answers: readonly FormAnswer[]): Record<string, unknown> {
	const content: Record<string, unknown> = {};
	form.questions.forEach((question, i) => {
		const answer = answers[i];
		if (!answer || answer.kind !== question.kind) throw new Error("answer does not match its question");
		switch (answer.kind) {
			case "text": content[question.key] = answer.text; break;
			case "number": content[question.key] = answer.number; break;
			case "yesno": content[question.key] = answer.yes; break;
			default:
				if (answer.kind === "one" && answer.value !== undefined) content[question.key] = answer.value;
				if (answer.kind === "many" && answer.values.length > 0) content[question.key] = answer.values;
				if (answer.other !== undefined && "otherKey" in question && question.otherKey !== undefined) content[question.otherKey] = answer.other;
		}
	});
	return content;
}

export function optionValue(question: FormQuestion & { options: FormOption[] }, option: number): string {
	const chosen = question.options[option - 1];
	if (!Number.isInteger(option) || chosen === undefined) throw new Error("the form answered with an option the question doesn't have");
	return chosen.value;
}

// ─────────────────────────────────────────────────────────────────────────────
// A form for a page

export interface AskedOption { name: string; gain: string; cost: string; recommended: boolean }
export type AskedQuestion = Omit<Askable, "options"> & { text: string[]; options: AskedOption[]; says: string };

/** `(Recommended) A fixed date — the same every run / someone has to pick it`, in its parts. Without a gain and a cost, the name is all of it. */
export function optionParts(title: string): AskedOption {
	const mark = /^\(recommended\)\s+|\s+\(recommended\)$/i;
	const name = title.replace(mark, "");
	const [, short, gain, cost] = /^(.+?) — (.+?) \/ (.+)$/.exec(name) ?? [];
	return { name: short ?? name, gain: gain ?? "", cost: cost ?? "", recommended: name !== title };
}

/** The form as a page or an alert shows it. Pi's own words for a yes/no question's options, as in Pi's form. */
export function askedOf({ questions }: AgyQuestionForm): AskedQuestion[] {
	return questions.map((question) => {
		const options = question.kind === "yesno" ? ["Yes", "No"].map(optionParts) : "options" in question ? question.options.map(({ title }) => optionParts(title)) : [];
		const { key: _key, text, kind, ...rest } = question;
		const fits = kind === "text" || kind === "number" ? (rest as Askable["fits"]) : {};
		const asked = { kind, options, writeIn: "otherKey" in question && question.otherKey !== undefined, fits };
		return { ...asked, text, says: saysOf(asked) };
	});
}

/** AGY's reply for what a page or an alert sent back, or `undefined` when a part of it doesn't fit its question. */
export function givenContent(form: AgyQuestionForm, given: readonly Given[]): Record<string, unknown> | undefined {
	const asked = askedOf(form);
	if (given.length !== asked.length || asked.some((question, i) => misfit(question, given[i]!) !== undefined)) return undefined;
	return agyAnswerContent(form, form.questions.map((question, i): FormAnswer => {
		const picks = [...given[i]!.picks].sort((a, b) => a - b);
		const text = given[i]!.text.trim();
		const other = text === "" ? {} : { other: text };
		switch (question.kind) {
			case "one": return { kind: "one", ...(picks.length === 0 ? {} : { value: optionValue(question, picks[0]!) }), ...other };
			case "many": return { kind: "many", values: picks.map((pick) => optionValue(question, pick)), ...other };
			case "yesno": return { kind: "yesno", yes: picks[0] === 1 };
			case "number": return { kind: "number", number: Number(text) };
			case "text": return { kind: "text", text };
		}
	}));
}

/** Whether every question has a field, so "check it first" can go out as a written answer. */
export const canCheck = (form: AgyQuestionForm): boolean => form.questions.every((question) => "otherKey" in question && question.otherKey !== undefined);

/** The instruction in every question's field, or AGY takes the empty ones as answered with nothing. His own words go in the first. */
export function checkContent(form: AgyQuestionForm, words: string): Record<string, unknown> | undefined {
	if (!canCheck(form)) return undefined;
	return Object.fromEntries(form.questions.map((question, i) => [(question as { otherKey: string }).otherKey, checkWords(i === 0 ? words : "")]));
}

/** An answer as the step's row shows it: each pick with its number, then his words. */
export function givenLines(form: AgyQuestionForm, given: readonly Given[]): string {
	const asked = askedOf(form);
	return asked
		.map(({ text, options }, i) => {
			const { picks, text: words } = given[i]!;
			return [...(asked.length > 1 ? [text[0]!] : []), ...[...picks].sort((a, b) => a - b).map((pick) => `${pick}. ${options[pick - 1]!.name}`), ...(words.trim() === "" ? [] : [words.trim()])].join("\n");
		})
		.join("\n\n");
}
