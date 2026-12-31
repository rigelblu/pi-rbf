// What a question that takes a text or a number accepts. It imports nothing, so Roam's page can use it too.

/** One written-in text. 64 questions at this size come to about 1 MiB, inside ACP's 2 MiB frame (`ACP_BOUNDS.MAX_FRAME_BYTES`, lib/agy-acp.ts). */
export const AGY_FIELD_MAX_BYTES = 16 * 1024;
export type TextFormat = "email" | "uri" | "date" | "date-time";
export type TypedQuestion =
	| { kind: "text"; format?: TextFormat; minLength?: number; maxLength?: number }
	| { kind: "number"; integer: boolean; minimum?: number; maximum?: number };

const FORMAT_PHRASES: Record<TextFormat, string> = { email: "an email address", uri: "a link", date: "a date, YYYY-MM-DD", "date-time": "a date and time, like 2026-12-06T14:30:00Z" };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** An address's limit in code points. A longer text fails before the pattern runs, which takes quadratic time on a 16 KiB text that fails at its end. */
export const EMAIL_MAX = 254;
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
export function typedField(question: TypedQuestion): { phrase: string; check(text: string): boolean } {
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

// ─────────────────────────────────────────────────────────────────────────────
// An answer from a page or another program

/** One question's answer: the options picked, counted from 1, and the words beside them. */
export type Given = { readonly picks: readonly number[]; readonly text: string };
export type Askable = {
	readonly kind: "one" | "many" | "yesno" | "text" | "number";
	readonly options: readonly unknown[];
	readonly writeIn: boolean;
	readonly fits: { readonly format?: TextFormat; readonly minLength?: number; readonly maxLength?: number; readonly integer?: boolean; readonly minimum?: number; readonly maximum?: number };
};

const typedOf = ({ kind, fits: { integer = false, minimum, maximum, ...text } }: Askable): TypedQuestion =>
	kind === "number" ? { kind, integer, ...(minimum === undefined ? {} : { minimum }), ...(maximum === undefined ? {} : { maximum }) } : { kind: "text", ...text };

/** What a text or number question takes, in words. Empty for one that takes anything, and for a choice. */
export const saysOf = (question: Askable): string => (question.kind === "text" || question.kind === "number" ? typedField(typedOf(question)).phrase : "");

/** Tom's words when he wants AGY to check its pick first. They go out as a written answer: AGY's own program answers a refused question, and its model never reads why. */
export const CHECK_FIRST = "I haven't picked yet. First run the convo-is-very-best skill on your recommendation, then ask me this again.";
/** The instruction with his own words under it. */
export const checkWords = (words: string): string => (words.trim() === "" ? CHECK_FIRST : `${CHECK_FIRST}\n\n${words.trim()}`);

const tooLong = (words: string) => new TextEncoder().encode(JSON.stringify(words)).length > AGY_FIELD_MAX_BYTES;
export const checkFits = (words: string): boolean => !tooLong(`${CHECK_FIRST}\n\n${words}`);

/** Why AGY can't get this answer: there is none yet, its words are too long, or it doesn't fit the question. `undefined` when it can. */
export function misfit(question: Askable, { picks, text }: Given): "none" | "long" | "wrong" | undefined {
	const words = text.trim();
	// Uncut: Roam saves it as it came.
	if (tooLong(text)) return "long";
	if (new Set(picks).size !== picks.length || picks.some((pick) => !Number.isInteger(pick) || pick < 1 || pick > question.options.length)) return "wrong";
	if (question.kind === "text" || question.kind === "number") {
		if (picks.length > 0) return "wrong";
		return words === "" ? "none" : typedField(typedOf(question)).check(words) ? undefined : "wrong";
	}
	if (words !== "" && !question.writeIn) return "wrong";
	if (picks.length > 1 && question.kind !== "many") return "wrong";
	return picks.length === 0 && words === "" ? "none" : undefined;
}
