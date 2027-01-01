// AGY's model list, from `agy models`. It sends no prompt.
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { AGY_API } from "./contract.ts";
import { AGY_EXECUTABLE, type AgyCatalogueModel, LEVELS, parseAgyCatalogue, sanitizeDisplayText } from "./lib/agy-native.ts";
import { compactPointFor, readAgyCompactAt } from "./lib/agy-settings.ts";

const LIST_MS = 10_000;
const LIST_BYTES = 256 * 1024;

export type Listing =
	| { readonly kind: "listed"; readonly models: readonly AgyCatalogueModel[] }
	| { readonly kind: "failed"; readonly reason: "notInstalled" | "signedOut" | "noList"; readonly details: string };

export const agyBinary = () => process.env.RBF_AGY_BIN || AGY_EXECUTABLE;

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
				const models = parseAgyCatalogue(stdout);
				if (models.length === 0) return failed("noList", "agy models listed no Gemini or Claude model.");
				resolve({ kind: "listed", models });
			} catch (problem) {
				const { message, cause } = problem as Error;
				failed("noList", cause === undefined ? message : `${message}: ${cause}`);
			}
		});
	});
}

/** Where AGY shortens a chat with this model: Tom's `agyCompactAt` in Pi's settings. Pi reads a project's own too, and a Roam chat has no such folder: nothing can lie in /dev/null. */
export const limitOf = (id: string, size: number) => Math.min(compactPointFor(readAgyCompactAt(process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi/agent"), "/dev/null"), id) ?? size, size);

export const definitionOf = ({ id, name, variants }: AgyCatalogueModel) => ({
	id,
	name,
	api: AGY_API,
	provider: "agy",
	baseUrl: "stdio://agy",
	reasoning: Object.keys(variants).length > 0,
	thinkingLevelMap: Object.fromEntries(LEVELS.map((level) => [level, level in variants ? level : null])),
	input: ["text", "image"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	// Keep this far above any real size, as Pi does (COMPATIBILITY_LIMIT in extensions/rbf-agy.ts): Roam compacts a chat that nears it, and that would send AGY a prompt.
	contextWindow: 1_000_000_000,
	maxTokens: 0,
});
