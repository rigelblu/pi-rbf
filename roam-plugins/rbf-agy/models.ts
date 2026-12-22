// AGY's model list, from `agy models`. It sends no prompt.
import { execFile } from "node:child_process";
import { AGY_API } from "./contract.ts";
import { AGY_EXECUTABLE, sanitizeDisplayText } from "./lib/agy-native.ts";

const LIST_MS = 10_000;
const LIST_BYTES = 256 * 1024;
const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
const EFFORT = /^(.+)-(low|medium|high|xhigh|max)$/;

export type AgyModel = { readonly id: string; readonly name: string; readonly efforts: readonly string[] };
export type Listing =
	| { readonly kind: "listed"; readonly models: readonly AgyModel[] }
	| { readonly kind: "failed"; readonly reason: "notInstalled" | "signedOut" | "noList"; readonly details: string };

export const agyBinary = () => process.env.RBF_AGY_BIN || AGY_EXECUTABLE;

export function parseModels(text: string): AgyModel[] {
	const models = new Map<string, { id: string; name: string; efforts: string[] }>();
	for (const line of text.split(/\r?\n/).filter((line) => line.trim() !== "")) {
		const [row = "", name = "", ...rest] = line.split("\t");
		if (!/^[\w.-]{1,200}$/.test(row) || name.trim() === "" || rest.length > 0) throw new Error(`a line it can't read: ${line}`);
		if (!row.startsWith("gemini-")) continue;
		const [, id = row, effort] = EFFORT.exec(row) ?? [];
		const model = models.get(id);
		if (model === undefined) {
			models.set(id, { id, name: effort === undefined ? name : name.replace(/\s*\([^()]*\)\s*$/, ""), efforts: effort === undefined ? [] : [effort] });
		} else if (effort === undefined || model.efforts.length === 0 || model.efforts.includes(effort)) {
			throw new Error(`${row} is listed twice`);
		} else model.efforts.push(effort);
	}
	if (models.size === 0) throw new Error("no Gemini model in the list");
	return [...models.values()];
}

export function listModels(): Promise<Listing> {
	return new Promise((resolve) => {
		const failed = (reason: "notInstalled" | "signedOut" | "noList", details = "") =>
			resolve({ kind: "failed", reason, details: sanitizeDisplayText(details).trim().slice(0, 500) });
		execFile(agyBinary(), ["models"], { timeout: LIST_MS, killSignal: "SIGKILL", maxBuffer: LIST_BYTES }, (error, stdout, stderr) => {
			if (error?.code === "ENOENT") return failed("notInstalled");
			if (error?.killed) return failed("noList", `agy models gave no answer in ${LIST_MS / 1000} seconds.`);
			// Match what AGY 1.6.2 prints when signed out: SIGNED_OUT in test/roam.ts.
			if (error && /\bsign(ed)? in\b/i.test(stderr)) return failed("signedOut");
			if (error) return failed("noList", stderr.trim() || error.message);
			try {
				resolve({ kind: "listed", models: parseModels(stdout) });
			} catch (problem) {
				failed("noList", `agy models printed ${(problem as Error).message}`);
			}
		});
	});
}

export const definitionOf = ({ id, name, efforts }: AgyModel) => ({
	id,
	name,
	api: AGY_API,
	provider: "agy",
	baseUrl: "stdio://agy",
	reasoning: efforts.length > 0,
	thinkingLevelMap: Object.fromEntries(LEVELS.map((level) => [level, efforts.includes(level) ? level : null])),
	input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	// Keep this far above any real size, as Pi does (COMPATIBILITY_LIMIT in extensions/rbf-agy.ts): Roam compacts a chat that nears it, and that would send AGY a prompt.
	contextWindow: 1_000_000_000,
	maxTokens: 0,
});
