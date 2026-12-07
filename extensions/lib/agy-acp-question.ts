import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Markdown } from "@earendil-works/pi-tui";
import { inertText, snapshot, type AgyAcpQuestionAnswers } from "./agy-acp-approval.js";
import {
	AGY_FIELD_MAX_BYTES,
	createAgyQuestionFormComponent,
	customBlocked,
	observeTerminalPointer,
	QUESTION_BLOCK_MARK,
	type AgyFormConfig,
	type AgyFormResult,
} from "./question-form.js";

// ─────────────────────────────────────────────────────────────────────────────
// Types

/** At most this many questions open or waiting at once, counted apart from approvals' own 8. */
export const AGY_QUESTION_LIVE = 8;
/** The quiet second of AGY's form (ER31). */
export const AGY_KEY_DELAY_MS = 1000;
export const AGY_QUESTION_CLOSED = "The user closed the question without answering. Ask it in the chat.";

const TEXT_MAX_BYTES = 2048;
const QUESTION_MAX = 64;
/** The most characters the form's field takes: its 16 KiB of JSON, less the two quotes, at one byte a character. */
const FIELD_CHARS = AGY_FIELD_MAX_BYTES - 2;
const COUNT_LINE = /^The agent has (a question|\d+ questions)\.$/;

export interface FormOption {
	value: string;
	title: string;
}
export type TextFormat = "email" | "uri" | "date" | "date-time";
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
export type FormResult =
	| { outcome: "answered"; answers: FormAnswer[] }
	| { outcome: "closed"; question: number; challenge?: { notes?: string } }
	| { outcome: "stopped"; question: number };

export type UnsupportedCause = "mode" | "schema" | "empty" | "count" | "options" | "format" | "type" | "title" | "bounds";
/** `at` counts questions from 1; `question` in `FormResult` counts from 0. */
export type ParsedForm = { ok: true; form: AgyQuestionForm } | { ok: false; cause: UnsupportedCause; at?: number };

type Obj = Record<string, unknown>;
const isObject = (value: unknown): value is Obj => value !== null && typeof value === "object" && !Array.isArray(value);

// ─────────────────────────────────────────────────────────────────────────────
// AGY's text, made inert

function clampWithEllipsis(text: string, max: number): string {
	if (Buffer.byteLength(text) <= max) return text;
	const bytes = Buffer.from(text, "utf8");
	let end = max - Buffer.byteLength("…");
	while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
	return bytes.subarray(0, end).toString("utf8") + "…";
}

export function cleanText(text: string, maxBytes = TEXT_MAX_BYTES): string {
	return clampWithEllipsis(inertText(text).replace(/\s+/g, " ").trim(), maxBytes);
}

/** Backslash every ASCII punctuation mark except `(` and `[`: escaped, they become `\(` and `\[`, which Pi's Markdown reads as the start of a formula. */
export function escapeMarkdown(text: string): string {
	return text.replace(/[!-')*-/:-@\\\]-`{-~]/g, "\\$&");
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
// Pi's part, the form's config and AGY's reply

export function questionPart(form: AgyQuestionForm, index: number): string {
	const question = form.questions[index]!;
	const quote = [
		...(index === 0 && form.message ? [form.message, ""] : []),
		question.text[0]!,
		...(question.text[1] !== undefined ? ["", question.text[1]] : []),
	].map((row) => (row === "" ? ">" : `> ${escapeMarkdown(row)}`));
	// Pi's own words for a yes/no question's two options. A typed question has no list.
	const titles = question.kind === "yesno" ? ["Yes", "No"] : question.kind === "one" || question.kind === "many" ? question.options.map((option) => option.title) : [];
	const options = titles.map((title, i) => `${i + 1}. ${escapeMarkdown(title)}`);
	return [...quote, "", ...(options.length > 0 ? [...options, ""] : []), QUESTION_BLOCK_MARK].join("\n");
}

export function partSeparator(prefix: string): string {
	if (prefix.endsWith("\n\n")) return "";
	return prefix.endsWith("\n") ? "\n" : "\n\n";
}

const identity = (text: string) => text;
const PLAIN_MARKDOWN = { heading: identity, link: identity, linkUrl: identity, code: identity, codeBlock: identity, codeBlockBorder: identity, quote: identity, quoteBorder: identity, hr: identity, listBullet: identity, bold: identity, italic: identity, strikethrough: identity, underline: identity };
const drawRows = (drawer: typeof Markdown, text: string) => new drawer(text, 0, 0, PLAIN_MARKDOWN).render(200).map(row => row.replace(/\s+$/, ""));

/**
 * True when `part`, appended to AGY's text `prefix`, draws as it does alone. False when what AGY left open (a code fence, `$$`, `<pre>`, `<!--`) would swallow or change it,
 * so the part must start a text block of its own.
 */
export function drawsSameAfter(prefix: string, part: string, drawer: typeof Markdown = Markdown): boolean {
	try {
		const alone = drawRows(drawer, part), joined = drawRows(drawer, prefix + partSeparator(prefix) + part);
		return joined.length >= alone.length && alone.every((row, i) => row === joined[joined.length - alone.length + i]);
	} catch {
		return false;
	}
}

const FORMAT_PHRASES: Record<TextFormat, string> = { email: "an email address", uri: "a link", date: "a date, YYYY-MM-DD", "date-time": "a date and time, like 2026-12-06T14:30:00Z" };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** An address's limit in code points. A longer text fails before the pattern runs, which takes quadratic time on a 16 KiB text that fails at its end. */
const EMAIL_MAX = 254;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-](\d{2}):(\d{2}))$/;

/** Whether `year-month-day` is a day that exists: read back from `Date`, it comes out as typed, so `2026-02-31` doesn't. `setUTCFullYear` keeps years under 100 as typed. */
function isRealDate(year: number, month: number, day: number): boolean {
	const date = new Date(0);
	date.setUTCFullYear(year, month - 1, day);
	return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isDate(text: string): boolean {
	const match = DATE.exec(text);
	return match !== null && isRealDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

function isDateTime(text: string): boolean {
	const match = DATE_TIME.exec(text);
	if (!match || !isDate(match[1]!)) return false;
	const [hour, minute, second] = [Number(match[2]), Number(match[3]), Number(match[4])];
	// RFC 3339 allows second 60 for a leap second.
	if (hour > 23 || minute > 59 || second > 60) return false;
	return match[7] === undefined || (Number(match[7]) <= 23 && Number(match[8]) <= 59);
}

function isLink(text: string): boolean {
	// `new URL` drops tabs and line breaks and encodes spaces, so a text with any is no link.
	if (/\s/.test(text)) return false;
	try { new URL(text); return true; } catch { return false; }
}

/** What a typed question's field takes, as AGY's own check would: the phrase for its label, and `check` on the trimmed text. */
function typedField(question: FormQuestion & { kind: "text" | "number" }): { phrase: string; check(text: string): boolean } {
	if (question.kind === "number") {
		const { integer, minimum, maximum } = question;
		const bounds = minimum !== undefined && maximum !== undefined ? ` from ${minimum} to ${maximum}` : minimum !== undefined ? ` of at least ${minimum}` : maximum !== undefined ? ` of at most ${maximum}` : "";
		return {
			phrase: `${integer ? "a whole number" : "a number"}${bounds}`,
			check(text) {
				if (!(integer ? /^-?\d+$/ : /^-?\d+(\.\d+)?$/).test(text)) return false;
				// A decimal of more than 15 significant digits reaches AGY as another number.
				if (!integer && text.replace(/^-/, "").replace(".", "").replace(/^0+/, "").length > 15) return false;
				const number = Number(text);
				// A whole number past 2^53 would reach AGY as another number, and a huge one as null.
				if (!(integer ? Number.isSafeInteger(number) : Number.isFinite(number))) return false;
				return (minimum === undefined || number >= minimum) && (maximum === undefined || number <= maximum);
			},
		};
	}
	const { format, minLength, maxLength } = question;
	const formatPhrase = format !== undefined ? FORMAT_PHRASES[format] : undefined;
	const lengthPhrase = minLength !== undefined && maxLength !== undefined ? `${minLength} to ${maxLength} characters` : minLength !== undefined ? `at least ${minLength} characters` : maxLength !== undefined ? `at most ${maxLength} characters` : undefined;
	return {
		phrase: [formatPhrase, lengthPhrase].filter(Boolean).join(", "),
		check(text) {
			const length = [...text].length;
			if ((minLength !== undefined && length < minLength) || (maxLength !== undefined && length > maxLength)) return false;
			switch (format) {
				case "email": return length <= EMAIL_MAX && EMAIL.test(text);
				case "uri": return isLink(text);
				case "date": return isDate(text);
				case "date-time": return isDateTime(text);
				default: return true;
			}
		},
	};
}

export function agyFormConfig(form: AgyQuestionForm, index: number, waiting?: () => number): AgyFormConfig {
	const question = form.questions[index]!;
	const title = form.questions.length > 1 ? `Select Answer (${index + 1} of ${form.questions.length})` : "Select Answer";
	const common = { title, maxFieldBytes: AGY_FIELD_MAX_BYTES, keyDelayMs: AGY_KEY_DELAY_MS, waiting };
	switch (question.kind) {
		case "one":
		case "many":
			return { ...common, kind: question.kind, optionCount: question.options.length, safeChip: question.kind === "one", writeIn: question.otherKey !== undefined };
		case "yesno":
			return { ...common, kind: "one", optionCount: 2, safeChip: true, writeIn: false };
		default: {
			const { phrase, check } = typedField(question);
			// A field that's empty after trimming always fails, whatever the schema says.
			return {
				...common, kind: "typed", optionCount: 0, safeChip: false, writeIn: false,
				fieldLabel: phrase ? `Your answer, ${phrase}:` : "Your answer:",
				retryLabel: phrase ? `Try again, ${phrase}:` : "Try again, type an answer:",
				check: (text) => text !== "" && check(text),
			};
		}
	}
}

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

function optionValue(question: FormQuestion & { options: FormOption[] }, option: number): string {
	const chosen = question.options[option - 1];
	if (!Number.isInteger(option) || chosen === undefined) throw new Error("the form answered with an option the question doesn't have");
	return chosen.value;
}

// ─────────────────────────────────────────────────────────────────────────────
// Asking the form

export type FormPresenter = (config: AgyFormConfig, signal: AbortSignal) => Promise<AgyFormResult | undefined>;

export interface AskIo {
	addPart(part: string): boolean;
	open: FormPresenter;
	waiting?(): number;
}

export async function askAgyQuestions(form: AgyQuestionForm, io: AskIo, signal: AbortSignal): Promise<FormResult> {
	const answers: FormAnswer[] = [];
	for (const [i, question] of form.questions.entries()) {
		if (signal.aborted || !io.addPart(questionPart(form, i))) return { outcome: "stopped", question: i };
		const result = await io.open(agyFormConfig(form, i, io.waiting), signal);
		if (result === undefined || signal.aborted) return { outcome: "stopped", question: i };
		switch (result.kind) {
			case "chat":
				return { outcome: "closed", question: i };
			case "challenge":
				return { outcome: "closed", question: i, challenge: { ...(result.notes !== undefined ? { notes: result.notes } : {}) } };
			case "pick":
				if (question.kind === "yesno") {
					if (result.other !== undefined || (result.option !== 1 && result.option !== 2)) throw new Error("the form answered a yes/no question with something else");
					answers.push({ kind: "yesno", yes: result.option === 1 });
					break;
				}
				if (question.kind !== "one") throw new Error("the form picked one option of a question that has none to pick");
				answers.push({ kind: "one", value: optionValue(question, result.option), ...(result.other !== undefined ? { other: result.other } : {}) });
				break;
			case "other":
				if (question.kind !== "one") throw new Error("the form wrote in an answer to a several-choice question as to a one-choice one");
				answers.push({ kind: "one", other: result.text });
				break;
			case "typed": {
				if (question.kind === "text") answers.push({ kind: "text", text: result.text });
				else if (question.kind === "number") {
					const number = Number(result.text);
					if (!Number.isFinite(number)) throw new Error("the form took a number that isn't one");
					answers.push({ kind: "number", number });
				}
				else throw new Error("the form typed an answer to a choice question");
				break;
			}
			case "many": {
				if (question.kind !== "many") throw new Error("the form ticked options of a question that has none to tick");
				const values = [...new Set(result.options)].sort((a, b) => a - b).map((option) => optionValue(question, option));
				if (values.length === 0 && result.other === undefined) throw new Error("the form answered a several-choice question with nothing");
				answers.push({ kind: "many", values, ...(result.other !== undefined ? { other: result.other } : {}) });
				break;
			}
		}
	}
	return { outcome: "answered", answers };
}

export function agyFormPresenter(ctx: ExtensionContext): FormPresenter | undefined {
	if (!ctx.hasUI || ctx.mode !== "tui" || typeof ctx.ui?.custom !== "function") return undefined;
	return async (config, signal) => {
		if (signal.aborted) return undefined;
		return await customBlocked<AgyFormResult | undefined>(ctx.ui, (tui, theme, keybindings, done) => {
			let ended = false;
			const finish = (result: AgyFormResult | undefined) => {
				if (ended) return;
				ended = true;
				signal.removeEventListener("abort", abort);
				done(result);
			};
			const abort = () => finish(undefined);
			signal.addEventListener("abort", abort, { once: true });
			if (signal.aborted) queueMicrotask(abort);
			return createAgyQuestionFormComponent(config, tui, theme, finish, keybindings, observeTerminalPointer);
		}, { kind: "question", message: config.title });
	};
}

// ─────────────────────────────────────────────────────────────────────────────
// The saved answers

function shownAnswer(question: FormQuestion, answer: FormAnswer): string {
	switch (answer.kind) {
		// The quotes' two bytes come out of the text's room, so a cut answer still ends in `"`.
		case "text": return `"${cleanText(answer.text, TEXT_MAX_BYTES - 2)}"`;
		case "number": return String(answer.number);
		case "yesno": return answer.yes ? "1. Yes" : "2. No";
	}
	const options = "options" in question ? question.options : [];
	const parts: string[] = [];
	for (const value of answer.kind === "many" ? answer.values : answer.value !== undefined ? [answer.value] : []) {
		const at = options.findIndex((option) => option.value === value);
		parts.push(`${at + 1}. ${options[at]?.title ?? ""}`);
	}
	if (answer.other !== undefined) {
		// The picks and the quotes come out of the text's room, so a cut write-in still ends in `"`.
		const lead = [...parts, ""].join(", ") + 'your own: "';
		const room = TEXT_MAX_BYTES - Buffer.byteLength(lead) - 1;
		parts.push(`your own: "${room >= Buffer.byteLength("…") ? cleanText(answer.other, room) : cleanText(answer.other)}"`);
	}
	return parts.join(", ");
}

/** Cut Tom's write-in, and a plain-text answer too, to `TEXT_MAX_BYTES` in the record only: `agyAnswerContent` still sends AGY the full text. */
export function recordAnswers(form: AgyQuestionForm, answers: readonly FormAnswer[]): AgyAcpQuestionAnswers {
	const out: AgyAcpQuestionAnswers = {};
	form.questions.forEach((question, i) => {
		const answer = answers[i]!;
		const value = agyAnswerContent({ questions: [question] }, [answer]);
		const textKey = question.kind === "text" ? question.key : "otherKey" in question ? question.otherKey : undefined;
		if (textKey !== undefined && typeof value[textKey] === "string") value[textKey] = clampWithEllipsis(value[textKey] as string, TEXT_MAX_BYTES);
		out[String(i)] = { shown: clampWithEllipsis(shownAnswer(question, answer), TEXT_MAX_BYTES), value };
	});
	return out;
}
