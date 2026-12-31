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
