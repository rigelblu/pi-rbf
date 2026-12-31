import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Markdown } from "@earendil-works/pi-tui";
import type { AgyAcpQuestionAnswers } from "./agy-acp-approval.js";
import { agyAnswerContent, type AgyQuestionForm, clampWithEllipsis, cleanText, type FormAnswer, type FormQuestion, optionValue, TEXT_MAX_BYTES } from "./agy-question.js";
import {
	createAgyQuestionFormComponent,
	customBlocked,
	observeTerminalPointer,
	QUESTION_BLOCK_MARK,
	type AgyFormConfig,
	type AgyFormResult,
} from "./question-form.js";
import { AGY_FIELD_MAX_BYTES, typedField } from "./question-typed.js";

export * from "./agy-question.js";
export type { TextFormat } from "./question-typed.js";

// ─────────────────────────────────────────────────────────────────────────────
// Types

/** The quiet second of AGY's form (ER31). */
export const AGY_KEY_DELAY_MS = 1000;

export type FormResult =
	| { outcome: "answered"; answers: FormAnswer[] }
	| { outcome: "closed"; question: number; challenge?: { notes?: string } }
	| { outcome: "stopped"; question: number };

// ─────────────────────────────────────────────────────────────────────────────
// Pi's part and the form's config

/** Backslash every ASCII punctuation mark except `(` and `[`: escaped, they become `\(` and `\[`, which Pi's Markdown reads as the start of a formula. */
export function escapeMarkdown(text: string): string {
	return text.replace(/[!-')*-/:-@\\\]-`{-~]/g, "\\$&");
}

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

export function agyFormConfig(form: AgyQuestionForm, index: number, waiting?: () => number): AgyFormConfig {
	const question = form.questions[index]!;
	const title = form.questions.length > 1 ? `Select Answer (${index + 1} of ${form.questions.length})` : "Select Answer";
	const common = { title, maxFieldBytes: AGY_FIELD_MAX_BYTES, keyDelayMs: AGY_KEY_DELAY_MS, waiting };
	switch (question.kind) {
		case "one":
		case "many":
			return { ...common, kind: question.kind, optionCount: question.options.length, writeIn: question.otherKey !== undefined };
		case "yesno":
			return { ...common, kind: "one", optionCount: 2, writeIn: false };
		default: {
			const { phrase, check } = typedField(question);
			// A field that's empty after trimming always fails, whatever the schema says.
			return {
				...common, kind: "typed", optionCount: 0, writeIn: false,
				fieldLabel: phrase ? `Your answer, ${phrase}:` : "Your answer:",
				retryLabel: phrase ? `Try again, ${phrase}:` : "Try again, type an answer:",
				check: (text) => text !== "" && check(text),
			};
		}
	}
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
