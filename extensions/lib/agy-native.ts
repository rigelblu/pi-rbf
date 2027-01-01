// The AGY pieces the ACP route shares: the bounds it uses, the executable and Pi-version floor, version parsing,
// the clean-stop outcome type, the display sanitizer, and the rules for reading a permission request and AGY's model list.
// Pi Roam's plugin copies this file, so it imports nothing from Pi.
import { homedir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

export interface ControllerTracer { record(event: string, payload: Record<string, unknown>): void }
export const BOUNDS = {
	MAX_PROMPT_BYTES: 256 * 1024,
	MAX_FRAME_BYTES: 1024 * 1024,
	IDLE_CLOSE_GRACE_MS: 2_000,
	SIGTERM_GRACE_MS: 1_000,
	PIPE_DRAIN_MS: 1_000,
	SETTLEMENT_DEADLINE_MS: 15_000,
} as const;


// roam-plugins/rbf-agy/install.sh and test.sh read the place out of this line.
export const AGY_EXECUTABLE = join(homedir(), ".local/bin/agy");
export const MIN_PI_VERSION = "1.4.0";
export const AGY_PROVIDER = "agy-harness";
export const AGY_FORK_VERSION = "1.6.0";
export interface CleanupOutcome {
	classification: "not-started" | "clean" | "verified-interrupted" | "stop-unverified";
	retirement: "complete" | "unknown" | "expired";
}

type Version = readonly [number,number,number];
export function parseVersion(text: unknown): Version | null {
	if (typeof text !== "string") return null;
	const match = /(\d+)\.(\d+)\.(\d+)/.exec(text);
	return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

export function versionAtLeast(version: Version, floor: Version): boolean {
	for (let i = 0; i < 3; i++) {
		if (version[i]! !== floor[i]!) return version[i]! > floor[i]!;
	}
	return true;
}

export const canFork = (version: unknown) => { const v = parseVersion(version); return v !== null && versionAtLeast(v, parseVersion(AGY_FORK_VERSION)!); };

// ─────────────────────────────────────────────────────────────────────────────
// Display Sanitizer
// ─────────────────────────────────────────────────────────────────────────────

function createDisplaySanitizer() {
	let state: "ground" | "escape" | "csi" | "osc" | "string" = "ground";
	let sawEscape = false, marked = false;
	let escapeBytes = 0, highSurrogate = "";
	const marker = "[control sequence removed]";
	function start(next: typeof state, bytes: number): void {
		state = next; sawEscape = false; marked = false; escapeBytes = bytes;
	}
	function ground(): void { state = "ground"; sawEscape = false; marked = false; escapeBytes = 0; }
	return {
		feed(raw: string): string {
			let output = "";
			let text = highSurrogate + raw;
			highSurrogate = "";
			let offset = 0;
			for (const character of text) {
				offset += character.length;
				const code = character.codePointAt(0)!;
				if (state !== "ground") {
					const bytes = Buffer.byteLength(character, "utf8");
					if (bytes > 4096 - escapeBytes) {
						if (!marked) { output += marker; marked = true; }
						escapeBytes = 4096;
					} else escapeBytes += bytes;
					if (state === "osc" || state === "string") {
						if (code === 0x9c || (state === "osc" && code === 7) || (sawEscape && character === "\\")) { ground(); continue; }
						sawEscape = code === 0x1b;
						continue;
					}
					if (code === 0x1b) { state = "escape"; continue; }
					if (state === "csi") {
						if (code >= 0x40 && code <= 0x7e) ground();
						continue;
					}
					if (character === "[") { state = "csi"; continue; }
					if (character === "]") { state = "osc"; continue; }
					if (["P", "X", "^", "_"].includes(character)) { state = "string"; continue; }
					if (code >= 0x20 && code <= 0x2f) continue;
					ground();
					if (code >= 0x30 && code <= 0x7e) continue;
				}
				if (code === 0x1b) { start("escape", 1); continue; }
				if (code === 0x9b) { start("csi", 2); continue; }
				if (code === 0x9d) { start("osc", 2); continue; }
				if ([0x90, 0x98, 0x9e, 0x9f].includes(code)) { start("string", 2); continue; }
				if ((code < 0x20 && code !== 9 && code !== 10) || (code >= 0x7f && code <= 0x9f) ||
					code === 0x061c || code === 0x200e || code === 0x200f || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)) continue;
				if (code >= 0xd800 && code <= 0xdbff && offset === text.length) { highSurrogate = character; continue; }
				output += code >= 0xd800 && code <= 0xdfff ? "\ufffd" : character;
			}
			return output;
		},
		finish(): string {
			const output = (highSurrogate ? "\ufffd" : "") + (state !== "ground" && !marked ? marker : "");
			highSurrogate = ""; ground(); return output;
		},
	};
}

export function sanitizeDisplayText(raw: string): string {
	const sanitizer = createDisplaySanitizer();
	return sanitizer.feed(raw) + sanitizer.finish();
}

// ─────────────────────────────────────────────────────────────────────────────
// Inert text

export function inertText(text: string): string {
	return text.replace(
		/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff\ufff9-\ufffb\u{e0000}-\u{e007f}]/gu,
		char => {
			const code = char.codePointAt(0)!;
			return code > 0xffff ? `\\u{${code.toString(16)}}` : "\\u" + code.toString(16).padStart(4, "0");
		},
	);
}

// ─────────────────────────────────────────────────────────────────────────────
// Immutable wire data snapshot & permission parsing

export const ACP_APPROVAL_BOUNDS = Object.freeze({
	requestBytes: 64 * 1024,
	live: 8,
	reviewMs: 15 * 60_000,
});

export type RecordValue = Record<string, unknown>;
export const isObject = (value: unknown): value is RecordValue =>
	value !== null && typeof value === "object" && !Array.isArray(value);

/** Copy JSON data without invoking getters/toJSON supplied by a caller. */
export function snapshot(value: unknown, depth = 0, budget = { count: 0 }): unknown {
	if (++budget.count > 20_000 || depth > 32) throw new Error("Invalid permission data");
	if (typeof value === "string" && (value.length > ACP_APPROVAL_BOUNDS.requestBytes || Buffer.byteLength(value) > ACP_APPROVAL_BOUNDS.requestBytes)) {
		throw new Error("Invalid permission data");
	}
	if (value === null || typeof value === "string" || typeof value === "boolean") return value;
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (!isObject(value) && !Array.isArray(value)) throw new Error("Invalid permission data");
	const proto = Object.getPrototypeOf(value);
	if (proto !== Object.prototype && proto !== Array.prototype && proto !== null) throw new Error("Invalid permission data");
	const descriptors = Object.getOwnPropertyDescriptors(value);
	if (Array.isArray(value)) {
		if (value.length > 20_000) throw new Error("Invalid permission data");
		return Array.from({ length: value.length }, (_, i) => {
			const descriptor = descriptors[String(i)];
			if (!descriptor || !("value" in descriptor)) throw new Error("Invalid permission data");
			return snapshot(descriptor.value, depth + 1, budget);
		});
	}
	const result: RecordValue = Object.create(null);
	for (const [key, descriptor] of Object.entries(descriptors)) {
		if (!("value" in descriptor) || !descriptor.enumerable) throw new Error("Invalid permission data");
		result[key] = snapshot(descriptor.value, depth + 1, budget);
	}
	return result;
}

export interface ParsedPermissionRequest {
	valid: boolean;
	sessionMatches: boolean;
	hasToolCallId: boolean;
	toolCallId: string;
	kind: string;
	title: string;
	command?: string;
	bypassSandbox?: true;
	cwd: string;
	details: string;
	/** Everything AGY sends with the request, by name. */
	parameters: [name: string, value: unknown][];
	optionsOffered: string[];
	allowOptionId?: string;
	rejectOptionId?: string;
}

/** `Run` and the header show the first two. AGY's own summary and its wait are left out (Tom, 2026-11-25). */
const COMMAND_PARAMETERS_NOT_LISTED = new Set(["CommandLine", "BypassSandbox", "WaitMsBeforeAsync", "toolSummary"]);

/** A name that is not a plain word, or is one of Pi's own labels, prints quoted so AGY's text can't pose as Pi's. */
export function parameterLine(name: string, value: unknown): string {
	const plain = /^[A-Za-z_]\w*$/.test(name) && name !== "Run" && name !== "In";
	return (plain ? name : JSON.stringify(name)) + ": " + JSON.stringify(value);
}

export function parsePermissionRequest(params: unknown, expectedAcpSessionId: string, defaultCwd: string): ParsedPermissionRequest {
	let snap: unknown;
	try {
		snap = snapshot(params);
	} catch {
		return {
			valid: false,
			sessionMatches: false,
			hasToolCallId: false,
			toolCallId: "unknown",
			kind: "unknown",
			title: "action",
			cwd: defaultCwd,
			details: "",
			parameters: [],
			optionsOffered: [],
		};
	}

	const withinSize = Buffer.byteLength(JSON.stringify(snap)) <= ACP_APPROVAL_BOUNDS.requestBytes;
	if (!isObject(snap)) {
		return {
			valid: false,
			sessionMatches: false,
			hasToolCallId: false,
			toolCallId: "unknown",
			kind: "unknown",
			title: "action",
			cwd: defaultCwd,
			details: "",
			parameters: [],
			optionsOffered: [],
		};
	}

	const sessionMatches = snap.sessionId === expectedAcpSessionId;
	const toolCall = isObject(snap.toolCall) ? snap.toolCall : undefined;

	const validToolCallId =
		toolCall !== undefined &&
		typeof toolCall.toolCallId === "string" &&
		toolCall.toolCallId.trim().length > 0 &&
		toolCall.toolCallId.length <= 256;
	const toolCallId =
		toolCall !== undefined && typeof toolCall.toolCallId === "string" && toolCall.toolCallId.trim().length > 0
			? toolCall.toolCallId.trim().slice(0, 256)
			: "unknown";

	const validKind =
		toolCall !== undefined &&
		typeof toolCall.kind === "string" &&
		toolCall.kind.trim().length > 0 &&
		toolCall.kind.length <= 128;
	const kind =
		toolCall !== undefined && typeof toolCall.kind === "string" && toolCall.kind.trim().length > 0
			? toolCall.kind.trim().slice(0, 128)
			: "unknown";

	const validTitle =
		toolCall !== undefined &&
		typeof toolCall.title === "string" &&
		toolCall.title.trim().length > 0;
	const title =
		toolCall !== undefined && typeof toolCall.title === "string" && toolCall.title.trim().length > 0
			? toolCall.title.trim()
			: "action";

	const rawInputValidShape = toolCall?.rawInput === undefined || isObject(toolCall.rawInput);
	const argsValidShape = toolCall?.args === undefined || isObject(toolCall.args);
	const rawInput = toolCall && isObject(toolCall.rawInput) ? toolCall.rawInput : undefined;
	const args = toolCall && isObject(toolCall.args) ? toolCall.args : undefined;

	let commandValid = rawInputValidShape && argsValidShape;
	let command: string | undefined;
	const isRunCommand = toolCall?.name === "run_command";
	const isExecute = isRunCommand || toolCall?.kind === "execute";
	const hasRawCmd = rawInput !== undefined && rawInput.CommandLine !== undefined;
	const hasArgsCmd = args !== undefined && args.CommandLine !== undefined;

	if (hasRawCmd && hasArgsCmd) {
		if (
			typeof rawInput.CommandLine === "string" &&
			typeof args.CommandLine === "string" &&
			rawInput.CommandLine === args.CommandLine
		) {
			if (isExecute && rawInput.CommandLine.length > 0) command = rawInput.CommandLine;
		} else {
			commandValid = false;
		}
	} else if (hasRawCmd) {
		if (typeof rawInput.CommandLine === "string") {
			if (isExecute && rawInput.CommandLine.length > 0) command = rawInput.CommandLine;
		} else {
			commandValid = false;
		}
	} else if (hasArgsCmd) {
		if (typeof args.CommandLine === "string") {
			if (isExecute && args.CommandLine.length > 0) command = args.CommandLine;
		} else {
			commandValid = false;
		}
	}
	if (isRunCommand && (!command || command.length === 0)) commandValid = false;

	let cwd = defaultCwd;
	const hasRawCwd = rawInput !== undefined && rawInput.Cwd !== undefined;
	const hasArgsCwd = args !== undefined && args.Cwd !== undefined;
	if (hasRawCwd && hasArgsCwd && rawInput.Cwd !== args.Cwd) {
		commandValid = false;
	} else if (hasRawCwd && typeof rawInput.Cwd === "string" && rawInput.Cwd.trim().length > 0) {
		cwd = rawInput.Cwd;
	} else if (hasArgsCwd && typeof args.Cwd === "string" && args.Cwd.trim().length > 0) {
		cwd = args.Cwd;
	}

	// A request to run outside AGY's sandbox carries BypassSandbox: true. Checked whatever the request's kind or name. The two copies must agree, and only a boolean is a value Pi can show faithfully.
	let bypassSandbox = false;
	const rawBypass = rawInput?.BypassSandbox, argsBypass = args?.BypassSandbox;
	if ((rawBypass !== undefined && typeof rawBypass !== "boolean") || (argsBypass !== undefined && typeof argsBypass !== "boolean")) {
		commandValid = false;
	} else if (rawBypass !== undefined && argsBypass !== undefined && rawBypass !== argsBypass) {
		commandValid = false;
	} else {
		bypassSandbox = rawBypass === true || argsBypass === true;
	}

	const optionsOffered: string[] = [];
	let allowOptionId: string | undefined;
	let rejectOptionId: string | undefined;
	let optionsValid = false;

	if (Array.isArray(snap.options)) {
		const seenIds = new Set<string>();
		let hasDuplicateId = false;
		let allItemsValid = snap.options.length >= 2 && snap.options.length <= 8;
		for (const opt of snap.options) {
			if (!isObject(opt)) {
				allItemsValid = false;
				continue;
			}
			const optKind =
				typeof opt.kind === "string" && opt.kind.length > 0 && opt.kind.length <= 128 ? opt.kind : undefined;
			if (optKind !== undefined && optionsOffered.length < 32) optionsOffered.push(optKind);
			const optId =
				typeof opt.optionId === "string" && opt.optionId.length > 0 && opt.optionId.length <= 256
					? opt.optionId
					: undefined;
			if (optId === undefined || optKind === undefined) {
				allItemsValid = false;
				continue;
			}
			if (seenIds.has(optId)) {
				hasDuplicateId = true;
				allItemsValid = false;
				continue;
			}
			seenIds.add(optId);
			if (optKind === "allow_once" && allowOptionId === undefined) allowOptionId = optId;
			if (optKind === "reject_once" && rejectOptionId === undefined) rejectOptionId = optId;
		}
		if (hasDuplicateId) {
			allowOptionId = undefined;
			rejectOptionId = undefined;
		}
		optionsValid = allItemsValid && allowOptionId !== undefined && rejectOptionId !== undefined;
	}

	// AGY sends its input twice. Show rawInput, then whatever args adds or contradicts.
	const unmatchedArgs = Object.entries(args ?? {}).filter(([key, value]) => !isDeepStrictEqual(value, rawInput?.[key]));
	const parameters = [...Object.entries(rawInput ?? {}), ...unmatchedArgs];
	const details =
		command === undefined
			? [rawInput ?? {}, Object.fromEntries(unmatchedArgs)]
					.filter(block => Object.keys(block).length > 0)
					.map(block => JSON.stringify(block, null, 2))
					.join("\n")
			: parameters
					.filter(([key, value]) => !COMMAND_PARAMETERS_NOT_LISTED.has(key) && !(key === "Cwd" && value === cwd))
					.map(([key, value]) => parameterLine(key, value))
					.join("\n");

	const valid =
		withinSize &&
		sessionMatches &&
		toolCall !== undefined &&
		validToolCallId &&
		validKind &&
		validTitle &&
		commandValid &&
		optionsValid;

	return {
		valid,
		sessionMatches,
		hasToolCallId: validToolCallId,
		toolCallId,
		kind,
		title,
		...(command !== undefined ? { command } : {}),
		...(bypassSandbox ? { bypassSandbox: true as const } : {}),
		cwd,
		details,
		parameters,
		optionsOffered,
		allowOptionId,
		rejectOptionId,
	};
}

export const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
const EFFORTS = LEVELS.slice(1).join("|");
const EFFORT_ROW = new RegExp(`^((?:gemini|claude)-.+)-(${EFFORTS})$`);
const EFFORT_IN_NAME = new RegExp(`\\s*\\((${EFFORTS})\\)\\s*$`, "i");
// AGY's Gemini and Claude models (#pi-115). GPT-OSS and anything else stays out until Tom asks for it.
export const isOfferedId = (id: unknown): id is string => typeof id === "string" && /^(?:gemini|claude)-/.test(id);

export interface AgyCatalogueModel {
	id: string;
	name: string;
	variants: Record<string, string>;
	fixed?: string;
}

export function parseAgyCatalogue(text: string): AgyCatalogueModel[] {
	if (Buffer.byteLength(text) > 256 * 1024 || !text.trim())
		throw new Error("AGY model catalogue is empty or too large");
	const rows = text.trimEnd().split(/\r?\n/);
	if (rows.length > 512)
		throw new Error("AGY model catalogue is too large");
	const seen = new Set<string>();
	const models = new Map<string, AgyCatalogueModel>();
	for (const line of rows) {
		const cols = line.split("\t");
		const [id, name] = cols;
		if (cols.length !== 2 || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/.test(id) || !name?.trim() || /[\x00-\x1f\x7f-\x9f]/.test(name) || seen.has(id))
			throw new Error("Invalid or ambiguous AGY model catalogue", { cause: line });
		seen.add(id);
		if (!isOfferedId(id))
			continue; // every row is still validated above
		const [, family, effort] = id.match(EFFORT_ROW) ?? [];
		if (!family) {
			if (!models.has(id))
				models.set(id, { id, name, variants: {}, fixed: id });
			continue;
		}
		let model = models.get(family);
		if (!model || model.fixed) {
			model = { id: family, name: name.replace(EFFORT_IN_NAME, ""), variants: {} };
			models.set(family, model);
		}
		model.variants[effort] = id;
	}
	return [...models.values()];
}
