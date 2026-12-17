// #pi-21.12.2: Tom's own compact point for AGY's footer row, read from Pi's settings.json. Display only: nothing here reaches AGY.
import { readFileSync } from "node:fs";
import path from "node:path";

/** The `agyCompactAt` object as typed: raw values, not yet parsed. Keys are `agy-harness` (every AGY model) and `agy-harness/<model id>` (one model). */
export type AgyCompactAt = Record<string, unknown>;

const AGY_PROVIDER_KEY = "agy-harness";

/** `agyCompactAt` from one settings file; a missing file, bad JSON or anything but an object counts as absent. */
function readOne(file: string): AgyCompactAt {
	try {
		const settings = JSON.parse(readFileSync(file, "utf8"));
		const value = settings && typeof settings === "object" && !Array.isArray(settings) ? settings.agyCompactAt : undefined;
		return value && typeof value === "object" && !Array.isArray(value) ? value : {};
	}
	catch { return {}; }
}

/** The agent dir's and the project's `agyCompactAt`, merged key by key as Pi merges settings: a project key beats the global one, and a global key the project doesn't name stays. */
export function readAgyCompactAt(agentDir: string, cwd: string): AgyCompactAt {
	return { ...readOne(path.join(agentDir, "settings.json")), ...readOne(path.join(cwd, ".pi", "settings.json")) };
}

/** A whole token count, or a number with `k`/`K` (x1,000) or `m`/`M` (x1,000,000), rounded to the nearest token. Anything that isn't a positive safe integer after that is null. */
export function parseTokens(value: unknown): number | null {
	let tokens: number;
	if (typeof value === "number") tokens = Math.round(value);
	else if (typeof value === "string") {
		const m = /^\s*(\d+(?:\.\d*)?|\.\d+)\s*([kKmM])?\s*$/.exec(value);
		if (!m) return null;
		// An exponent keeps "1.2345k" at exactly 1234.5, where a multiply would land on 1234.4999999999998.
		tokens = Math.round(Number(m[2] ? `${m[1]}e${m[2].toLowerCase() === "k" ? 3 : 6}` : m[1]));
	}
	else return null;
	return Number.isSafeInteger(tokens) && tokens > 0 ? tokens : null;
}

/** The compact point for one AGY model: its own line if that parses, else the default line, else null. */
export function compactPointFor(map: AgyCompactAt, modelId: string): number | null {
	return parseTokens(map[`${AGY_PROVIDER_KEY}/${modelId}`]) ?? parseTokens(map[AGY_PROVIDER_KEY]);
}
