// #pi-21: AGY owns execution/context/policy; Pi selects and displays the provider.
import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
// Pi 1.6.0 made ProviderModelConfig a union of chat, image and classifier models; AGY lists only chat models, the one with `reasoning`.
type AgyModelConfig = Extract<ProviderModelConfig, { reasoning: boolean }>;
const FORK_COPY = {
	noPoint: "AGY can't carry on from this exact point. Your message was not sent. Go back to the message before this one, or use /new.",
	version: (v: string) => `AGY ${v || "(unknown version)"} can't carry on from an earlier point. Your message was not sent. Update AGY to 1.6.0 or later, or use /new.`,
	agyError: (reason: string) => `AGY couldn't carry on from this point: ${reason}. Your message was not sent. Send it again, or use /new.`,
	endedElsewhere: "AGY couldn't carry on from this point: its copy of the chat ended somewhere else. Your message was not sent. Use /new to start a new conversation.",
	oldAgy: (v: string) => `AGY can't carry on from this point: it ran on AGY ${v}, and carrying on from it needs 1.6.0 or later. Your message was not sent. Use /new to start a new conversation.`,
	old: "AGY can't carry on from this point: it was saved before Pi could go back in AGY chats. Your message was not sent. Use /new to start a new conversation.",
} as const;
export { AGY_PROVIDER } from "./lib/agy-native.js";
export const AGY_API = "rbf-agy";
const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
// AGY 1.5.14 (Decisions 2026-11-22): Neon and Hydrogen are families that also list xhigh. A family offers only the efforts its own `agy models` rows list, so Argon, Flash and the rest keep xhigh null. AGY 1.5.16 (Decisions 2026-11-24) lists Carbon.
const CURRENT_FAMILIES = new Set(["gemini-4-argon", "gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen", "gemini-3.8-flash"]);
// Decisions 2026-11-22 (Tom): only Gemini models go through pi-21, because Google's ACP docs offer third-party models only to some IDE clients. Done in code, so no setting brings Claude or GPT-OSS back.
const isGeminiId = (id: unknown): id is string => typeof id === "string" && id.startsWith("gemini-");
const EVIDENCED_EFFORTS = new Set(["low", "medium", "high", "xhigh"]);
const COMPATIBILITY_LIMIT = 1000000000; // suppress host compaction; never a displayed native capacity
const UNPRICED = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
/** A message typed into a chat the CLI route started (Decisions 2026-11-22: the route is deleted, and its chats are refused, never continued). */
export const CLI_BORN_COPY = "This chat used AGY's old CLI route, which Pi no longer runs. Your message was not sent. Use /new to start a new AGY chat.";
export const AGY_COPY = {
	bootstrap: "AGY has no work model selected. Your message was not sent. Open /model and select an available AGY model.",
	unsupported: "AGY does not support the requested model or effort. Your message was not sent. Select an available AGY model and supported effort.",
	ended: "AGY context has ended. Your message was not sent. Use /new, select an AGY model, and send a new task.",
	branch: "AGY context for this branch cannot be verified. Your message was not sent. Use /new and send a new task.",
	policy: "AGY session settings changed. Your message was not sent. Use /new to load the settings for a new conversation.",
	busy: "AGY is busy. Your message was not sent. Wait for the current request to finish.",
	/** An Alt+Enter message Pi offers while AGY still works on a turn an Enter message let go of and nobody took over. */
	stillWorking: "AGY is still working. Your message was not sent. Send it again when AGY finishes.",
	textAndImagesOnly: "AGY takes text and images only. Your message was not sent.",
	cold: "AGY starts with new context. Earlier Pi messages are not transferred.",
	stopUnknown: "AGY stop could not be verified. Commands it started may still be running.",
	stopUnknownRefusal: "AGY stop could not be verified. Commands it started may still be running. Your message was not sent. Restart Pi to use AGY, or switch to another model.",
	stopUnknownRestart: "Restart Pi to use AGY again.",
} as const;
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
			throw new Error("Invalid or ambiguous AGY model catalogue");
		seen.add(id);
		if (!isGeminiId(id))
			continue; // every row is still validated above; only Gemini rows reach Pi's model list
		const match = id.match(/^(.*)-(low|medium|high|xhigh|max)$/);
		const grouped = !!match && CURRENT_FAMILIES.has(match[1]) && EVIDENCED_EFFORTS.has(match[2]);
		const key = grouped ? match![1] : id;
		if (grouped) {
			let family = models.get(key);
			if (!family) {
				family = { id: key, name: name.replace(/\s*\((low|medium|high|xhigh)\)\s*$/i, ""), variants: {} };
				models.set(key, family);
			}
			if (family.fixed)
				throw new Error("Ambiguous AGY model family");
			family.variants[match![2]] = id;
		}
		else {
			if (models.has(key))
				throw new Error("Ambiguous AGY model family");
			models.set(key, { id, name, variants: {}, fixed: id });
		}
	}
	return [...models.values()];
}
export function toAgyProviderModel(m: AgyCatalogueModel): AgyModelConfig {
	const thinkingLevelMap: Record<string, string | null> = Object.fromEntries(LEVELS.map(level => [level, m.variants[level] ?? null]));
	// maxTokens: 0 marks no host-enforced output limit, disabling isRecoverableLength's context_edit/auto-compaction trigger on stopReason: "length".
	// Held on Pi 1.5.0, and checked against Pi 1.6.0: pi-ai utils/overflow.js `desiredMaxOutput > 0`, called with the model's maxTokens at pi-coding-agent core/agent-session.js:2542.
	// No `inputLimits`: Pi's default shrink (2000 px, 4.5 MiB of base64) is far under AGY's own limits, and Pi 0.85.1's types, which this repo builds against, lack the field.
	return { id: m.id, name: `${m.name} (AGY agent)`, reasoning: !m.fixed, thinkingLevelMap, input: ["text", "image"], contextWindow: COMPATIBILITY_LIMIT, maxTokens: 0, cost: { ...UNPRICED } };
}
const REMOVED_MODEL_ID = "agy-select-model"; // Refuse retired selections; never advertise this ID.
export function resolveAgySelection(model: AgyModelConfig, level: string | undefined): {
	nativeModel: string;
	nativeEffort?: string;
} {
	if (model.id === REMOVED_MODEL_ID)
		throw new Error(AGY_COPY.bootstrap);
	if (!isGeminiId(model.id))
		throw new Error(AGY_COPY.unsupported); // a chat saved on a Claude or GPT-OSS model fails safe
	if (!model.reasoning) {
		if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/.test(model.id))
			throw new Error(AGY_COPY.unsupported);
		return { nativeModel: model.id };
	}
	const variant = level ? (model.thinkingLevelMap as Record<string, string | null> | undefined)?.[level] : undefined;
	if (typeof variant !== "string" || !EVIDENCED_EFFORTS.has(level!) || !CURRENT_FAMILIES.has(model.id) || variant !== `${model.id}-${level}`)
		throw new Error(AGY_COPY.unsupported);
	return { nativeModel: variant, nativeEffort: level };
}
// The public provider owns no native work until the first admitted user request.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, openSync, closeSync, fstatSync, readSync, realpathSync } from "node:fs";
import path from "node:path";
import { VERSION, getAgentDir, parseArgs, BorderedLoader, FooterComponent, ThinkingSelectorComponent, type ExtensionAPI, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import * as piAi from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream, type AssistantMessage, type Context, type Model, type RefreshModelsContext, type SimpleStreamOptions } from "@earendil-works/pi-ai";
import { Editor, Key, Text, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, stripTerminalSequences } from "@earendil-works/pi-tui";
import { AGY_EXECUTABLE, AGY_PROVIDER, MIN_PI_VERSION, BOUNDS, parseVersion, versionAtLeast, sanitizeDisplayText, type ControllerTracer } from "./lib/agy-native.js";
import { AGY_DISPATCH, AGY_COMPLETION, AGY_REFUSAL, AGY_ACP_CONVERSATION, AGY_ACP_DISPATCH, AGY_ACP_COMPLETION, AGY_ACP_REFUSAL, AGY_ACP_WAKE, AGY_COMPACTION, AGY_WAKE_MARKER, AGY_WAKE_GONE, RECOVERY_COPY, RecoveryError, HANDED_OVER, isSendableContent, readSavedSession, appendEvidence, selectAcpContinuation, fingerprint, entryFingerprint, branchFingerprint, historyFingerprint, isForeignEntry, type SavedSession } from "./lib/agy-recovery.js";
import { AcpOwner, AcpConfigError, contextCountOf, type AcpContextCount, AcpStartError, AcpCancelTimeoutError, isAcpUpFrontRefusal, ACP_COPY, ACP_DEFINITE_STOP_REASONS, WAKE_QUIET_MS, type AcpPromptBlock, type AcpSelection, type AcpToolUpdate, type AcpWakeResult } from "./lib/agy-acp-session.js";
import { AcpLostError, AcpOversizeRequestError, AcpReply, AcpRpcError } from "./lib/agy-acp.js";
import { AGY_ACP_ACTIVITY, AGY_HISTORY_FAILURE, newAgyActivityBudget, recordAgyAcpActivity, renderAgyAcpActivity } from "./lib/agy-history.js";
import { wireLog } from "./lib/agy-wire-log.js";
import { AGY_SUBAGENT_TOOL, AgySubagents, hostPointer, subagentName, type SubagentEnd } from "./lib/agy-subagents.js";
import { readAgyCompactAt, compactPointFor } from "./lib/agy-settings.js";
import { challengeText } from "./lib/question-form.js";
import { AGY_ACP_PERMISSION, AGY_ACP_QUESTION, AcpApprovalQueue, DialogLane, approvalPresenter, extractAgyAcpQuestion, fitAgyAcpQuestionRecord, renderAgyAcpPermission, renderAgyAcpQuestion, type AgyAcpQuestionRecord, type ApprovalPresenter } from "./lib/agy-acp-approval.js";
import { AGY_QUESTION_CLOSED, AGY_QUESTION_LIVE, agyAnswerContent, agyFormPresenter, askAgyQuestions, drawsSameAfter, parseAgyQuestionForm, partSeparator, questionCounts, recordAnswers, type FormPresenter } from "./lib/agy-acp-question.js";
export const AGY_PROVENANCE = "rbf-agy-conversation/v1";
export interface AgyRetirementSeal {
	owner?: symbol;
	/** Presentation only; never an admission or resource-release condition. */
	stopNotice?: "stopped" | "unverified";
}
const SEAL_KEY = Symbol.for("rbf.agy.unretired-owner");
function processSeal(): AgyRetirementSeal { return (globalThis as any)[SEAL_KEY] ??= {}; }
const ZERO_USAGE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { ...UNPRICED, total: 0 } }; // untracked; hidden by AGY UI, never native free/zero-usage claim
export interface AgyPolicy {
	path: string;
	hash: string;
	json: string;
	sandbox: boolean;
}
export function readAgyPolicy(file: unknown): AgyPolicy | undefined {
	if (file === undefined)
		return undefined;
	if (typeof file !== "string" || !path.isAbsolute(file))
		throw new Error("AGY session settings need an absolute user-owned JSON file. Your message was not sent.");
	let fd: number | undefined;
	try {
		fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
		const stat = fstatSync(fd);
		if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o022) !== 0 || stat.size > 65536)
			throw new Error();
		const bytes = Buffer.alloc(65537);
		let n = 0;
		while (n < bytes.length) {
			const got = readSync(fd, bytes, n, bytes.length - n, null);
			if (!got)
				break;
			n += got;
		}
		if (n > 65536)
			throw new Error();
		const raw = bytes.subarray(0, n), json = new TextDecoder("utf-8", { fatal: true }).decode(raw), value = JSON.parse(json);
		if (!value || Array.isArray(value) || typeof value !== "object")
			throw new Error();
		if (value.enableTerminalSandbox !== undefined && typeof value.enableTerminalSandbox !== "boolean")
			throw new Error();
		return Object.freeze({ path: file, hash: createHash("sha256").update(raw).digest("hex"), json, sandbox: value.enableTerminalSandbox === true });
	}
	catch {
		throw new Error("AGY session settings are invalid or unreadable. Your message was not sent. Check the user-owned JSON file and use /new.");
	}
	finally {
		if (fd !== undefined)
			closeSync(fd);
	}
}
const ZERO_WIDTH = "\u200b";
/** Whether Pi's own automatic-retry check would take this error text for a transient failure. It is Pi's check, so it is the running Pi's pattern, not a copy of one. */
function pisRetryTakes(text: string, check: unknown = (piAi as any).isRetryableAssistantError): boolean {
	if (typeof check !== "function") return true; // a Pi that does not export its check: assume the worst and write the words apart
	try { return !!check({ role: "assistant", stopReason: "error", errorMessage: text, content: [] }); } catch { return true; }
}
/**
 * An error text built around words AGY or Tom supplied (a result AGY ended the turn with, a `/name`, a settings key). Pi retries an error whose text matches its retry pattern, writes a context_edit entry that
 * breaks resume, and after a sent prompt shows a false "not sent". So when the text would match, the words are written with a zero-width space after every second character: nothing changes on screen, and no
 * run of three characters is left for a pattern to find. If the words are not the cause, they are replaced by an ellipsis rather than shown in a form Pi would retry.
 */
export function retrySafe(build: (parts: string[]) => string, parts: string[], check: unknown = (piAi as any).isRetryableAssistantError): string {
	const plain = build(parts);
	if (!pisRetryTakes(plain, check)) return plain;
	const apart = build(parts.map(part => [...part].map((c, i) => i % 2 === 1 ? c + ZERO_WIDTH : c).join("")));
	return pisRetryTakes(apart, check) ? build(parts.map(() => "\u2026")) : apart;
}
/** `agy acp` has no --settings, so only enableTerminalSandbox can be honored. Any other key would be ignored without a word, so it is refused. */
export function acpPolicyArgs(p?: AgyPolicy): string[] {
	if (!p) return [];
	const extra = Object.keys(JSON.parse(p.json)).filter(key => key !== "enableTerminalSandbox");
	if (extra.length) throw new Error(retrySafe(keys => ACP_COPY.policyKeys(keys), extra.slice(0, 8).map(key => sanitizeDisplayText(key).slice(0, 64))));
	return p.sandbox ? ["--sandbox"] : [];
}
export function sameAgyPolicy(p: AgyPolicy | undefined, file: unknown): boolean {
	try {
		const next = readAgyPolicy(file);
		return next?.path === p?.path && next?.hash === p?.hash;
	}
	catch {
		return false;
	}
}
export function readAgyCatalogue(executable: string, signal?: AbortSignal): Promise<AgyCatalogueModel[]> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new Error("AGY model refresh cancelled"));
			return;
		}
		let child: ReturnType<typeof spawn>;
		let output = Buffer.alloc(0), settled = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const finish = (error?: Error, value?: AgyCatalogueModel[]) => {
			if (settled)
				return;
			settled = true;
			clearTimeout(timer);
			signal?.removeEventListener("abort", abort);
			error ? reject(error) : resolve(value!);
		};
		const stop = (message: string) => {
			try {
				child?.kill("SIGKILL");
			}
			catch { }
			child?.stdout?.destroy();
			child?.stderr?.destroy();
			finish(new Error(message));
		};
		const abort = () => stop("AGY model refresh cancelled");
		try {
			child = spawn(executable, ["models"], { shell: false, stdio: ["ignore", "pipe", "ignore"] });
		}
		catch {
			finish(new Error("AGY model catalogue unavailable"));
			return;
		}
		timer = setTimeout(() => stop("AGY model refresh timed out"), 10000);
		signal?.addEventListener("abort", abort, { once: true });
		child.on("error", () => finish(new Error("AGY model catalogue unavailable")));
		child.stdout?.on("data", (bytes: Buffer) => {
			if (output.length + bytes.length > 256 * 1024) {
				stop("AGY model catalogue too large");
				return;
			}
			output = Buffer.concat([output, bytes]);
		});
		child.on("close", code => {
			if (settled)
				return;
			try {
				if (code !== 0)
					throw new Error();
				finish(undefined, parseAgyCatalogue(new TextDecoder("utf-8", { fatal: true }).decode(output)));
			}
			catch {
				finish(new Error("AGY model catalogue unavailable or invalid"));
			}
		});
	});
}
// Existing Pi-RBF footer registry: this hook composes with Codex, age and badges.
const FOOTER_KEY = Symbol.for("@earendil-works/pi-rbf:footer-registry");
function footerRegistry(): {
	proto: any;
	registry: any;
} {
	const proto = FooterComponent.prototype as any;
	let registry = proto[FOOTER_KEY];
	if (!registry) {
		const r: any = { hooks: new Map(), originalRender: proto.render, originalHandleMouse: proto.handleMouse };
		r.installedRender = function(this: any, width: number) {
			let lines = r.originalRender.call(this, width);
			for (const h of r.hooks.values()) {
				try {
					lines = h.render.call(this, lines, width);
				}
				catch { }
			}
			return lines;
		};
		r.installedHandleMouse = function(this: any, event: any) {
			if (r.isHandlingMouse)
				return;
			r.isHandlingMouse = true;
			try {
				const base = r.originalHandleMouse?.call(this, event);
				if (base?.handled)
					return base;
				for (const h of r.hooks.values()) {
					try {
						const result = h.handleMouse?.call(this, event);
						if (result?.handled)
							return result;
					}
					catch { }
				}
				return base;
			}
			finally {
				r.isHandlingMouse = false;
			}
		};
		registry = proto[FOOTER_KEY] = r;
		proto.render = r.installedRender;
		proto.handleMouse = r.installedHandleMouse;
	}
	return { proto, registry };
}
const CONTEXT_METRIC = /(?:\d+(?:\.\d+)?%|\?)\/[\d.]+[kM]?(?: \(auto\))?/;
const AGY_CONTEXT_UNKNOWN = "AGY context: unknown";
// A copy of Pi's `formatTokens` (footer.js), which Pi does not export from its package root.
export function formatAgyTokens(count: number): string {
	if (count < 1000)
		return count.toString();
	if (count < 10000)
		return `${(count / 1000).toFixed(1)}k`;
	if (count < 1000000)
		return `${Math.round(count / 1000)}k`;
	if (count < 10000000)
		return `${(count / 1000000).toFixed(1)}M`;
	return `${Math.round(count / 1000000)}M`;
}
/** `AGY context: <used>/<size>`, with Tom's compact point between them when he set one (#pi-21.12.2). With no count there is nothing to compare it to, so `unknown` never gets a middle number. */
export const agyContextText = (count: AcpContextCount | null | undefined, compactAt?: number | null): string => count ? `AGY context: ${formatAgyTokens(count.used)}/${compactAt ? `${formatAgyTokens(compactAt)}/` : ""}${formatAgyTokens(count.size)}` : AGY_CONTEXT_UNKNOWN;
export interface AgyAgentsFooter { working: number; any: boolean; hovered?: boolean; theme?: Pick<Theme, "fg" | "bold"> }
export function projectAgyFooter(lines: string[], width: number, text = AGY_CONTEXT_UNKNOWN, agents?: AgyAgentsFooter): string[] {
	return layoutAgyFooter(lines, width, text, agents).lines;
}
/** The footer's second row, laid out for AGY, and where its `agents` label sits in it (columns, `end` exclusive) when the label is drawn. */
export function layoutAgyFooter(lines: string[], width: number, text = AGY_CONTEXT_UNKNOWN, agents?: AgyAgentsFooter): { lines: string[]; agentsBounds?: { start: number; end: number } } {
	if (!lines[1])
		return { lines };
	const out = lines.map(line => truncateToWidth(line, Math.max(0, width), ""));
	const pad = lines[1].match(/^(.*?)( {2,})(.*)$/);
	let left = pad ? pad[1] : lines[1];
	let right = pad?.[3] ?? "";
	left = left.replace(/(?:↑|↓|R|W)\d+(?:\.\d+)?[kM]?/g, "").replace(/CH\d+(?:\.\d+)?%/g, "").replace(/\$\d+(?:\.\d+)?(?: \(sub\))?/g, "");
	left = CONTEXT_METRIC.test(left) ? left.replace(CONTEXT_METRIC, () => text) : text;
	// Removing Pi's numbers can leave a space after the colour code that starts the row, or after the age cue's ` | `, and `trim` can't see past a code.
	left = left.replace(/ {2,}/g, " ").trim().replace(/^((?:\x1b\[[0-9;]*m)*(?:💬 \S+ \| )?(?:\x1b\[[0-9;]*m)*) +/, "$1");
	// Drop order for a row too long to fit: label, then cue, then the end of the model text (Decisions 2026-12-16, pi-21.12.2). `· agents` joins it (pi-21.9, Decisions 2026-12-17): while any subagent is working the count is the need, so it
	// goes after the cue; with none working it goes before the cue.
	// `lines` is laid out at 512 columns, so the cue is in front when the status line's wrap is inside this one. When that wrap is outside it adds the cue after this runs: its width (the cue, plus the ` | ` it puts after it) is held back here. The status line's own `getAgeState`, by symbol, because AGY doesn't import another extension. It adds the cue only when 2 cells stay free, which `fits` asks for too.
	const CUE = /^((?:\x1b\[[0-9;]*m)*)💬 \S+ \| /;
	let coming = 0;
	if (!CUE.test(left)) {
		try { const cue = (FooterComponent.prototype as any)[Symbol.for("rbf.statusLine.getAgeState")]?.()?.cue(Date.now()); if (cue?.text) coming = visibleWidth(cue.text) + 3; }
		catch { }
	}
	const name = agents?.any ? (agents.working > 0 ? `agents (${agents.working} working)` : "agents") : undefined;
	let showAgents = name !== undefined;
	const fits = (held: number) => visibleWidth(left) + (showAgents ? 3 + visibleWidth(name!) : 0) + held + 2 + visibleWidth(right) <= width;
	const dropLabel = () => { right = right.replace(/^((?:\x1b\[[0-9;]*m)*)\(agy-harness\) /, "$1"); };
	// Dropping the cue stops holding its width back: the gap left is then narrower than the status line needs, so it skips the cue. Dropping `· agents` after it can widen that gap enough for the status line to add the cue back,
	// so a cue dropped before `· agents` is kept out by drawing the gap with no-break spaces, which the status line's `/ {2,}/` doesn't see as padding.
	let cueDropped = false, keepCueOut = false;
	const dropCue = () => { left = left.replace(CUE, "$1"); cueDropped ||= coming > 0; coming = 0; };
	const dropAgents = () => { keepCueOut ||= showAgents && cueDropped; showAgents = false; };
	for (const drop of agents?.working ? [dropLabel, dropCue, dropAgents] : [dropLabel, dropAgents, dropCue])
		if (!fits(coming))
			drop();
	let start = 0, end = 0;
	if (showAgents) {
		start = visibleWidth(left) + 3;
		end = start + visibleWidth(name!);
		const theme = agents!.theme, plain = name!;
		const label = agents!.hovered ? (theme?.bold?.(`\x1b[7m${plain}\x1b[27m`) ?? `\x1b[7m${plain}\x1b[27m`) : (theme?.fg?.("accent", plain) ?? plain);
		left = `${left} ${theme?.fg?.("dim", "· ") ?? "· "}${label}`;
	}
	left = truncateToWidth(left, Math.max(0, width), "");
	const room = width - visibleWidth(left) - 2;
	const model = room > 0 ? truncateToWidth(right, room, "") : "";
	const gap = model ? Math.max(2, width - visibleWidth(left) - visibleWidth(model)) : 0;
	out[1] = left + (model ? (keepCueOut ? "\u00a0" : " ").repeat(gap) + model : "");
	// The status line puts the cue in front only if 2 cells stay free in the gap, which moves everything before the gap right by the cue's width.
	const shift = coming > 0 && model && gap - coming >= 2 ? coming : 0;
	return showAgents ? { lines: out, agentsBounds: { start: start + shift, end: end + shift } } : { lines: out };
}
export function projectAgyThinking(lines: string[], width: number): string[] {
	return lines.flatMap(line => {
		const plain = stripTerminalSequences(line).trim();
		if (/^[─-]+$/.test(plain))
			return [truncateToWidth(line, Math.max(0, width), "")];
		const text = line.replace(/\(~[\d.]+k tokens\)/g, "(AGY tier)").replace("cycles thinking levels in-session", "selects effort for the next AGY turn");
		return visibleWidth(text) > width ? wrapTextWithAnsi(text, Math.max(1, width)) : [text];
	});
}
export interface AgyAgentsEntry {
	state(): { working: number; any: boolean };
	open?(): void;
	theme?(): Pick<Theme, "fg" | "bold"> | undefined;
	pointer?(inside: boolean): void;
}
export function installAgyUi(selected: () => boolean, contextText: () => string = () => AGY_CONTEXT_UNKNOWN, agents?: AgyAgentsEntry): {
	dispose(): void;
	pointerInput(data: string): boolean;
	reset(): void;
} {
	let active = true;
	const { proto, registry } = footerRegistry();
	let hovered = false, screenY: number | undefined, bounds: { start: number; end: number } | undefined;
	const setHovered = (inside: boolean) => { if (hovered === inside) return; hovered = inside; try { agents?.pointer?.(inside); } catch { } };
	const reset = () => { setHovered(false); bounds = undefined; screenY = undefined; };
	const hook = {
		id: "agy-context", render(this: any, lines: string[], width: number) {
			bounds = undefined;
			if (!active || !selected()) {
				reset();
				return lines;
			}
			// Lay the row out at 512 columns first: at the real width Pi has already cut its model text (and dropped its label) against numbers this hook hides, and the status line has judged its cue against them.
			const base = [...lines];
			base[1] = registry.originalRender.call(this, Math.max(width, 512))[1] ?? lines[1];
			let text = AGY_CONTEXT_UNKNOWN;
			try { text = contextText(); } catch { }
			let state: { working: number; any: boolean } | undefined;
			try { state = agents?.state(); } catch { }
			const laid = layoutAgyFooter(base, width, text, state && { ...state, hovered, theme: agents?.theme?.() });
			bounds = laid.agentsBounds;
			if (!bounds) reset();
			return laid.lines;
		},
		handleMouse(this: any, event: any) {
			if (!active || !selected() || !bounds) { reset(); return undefined; }
			screenY = event.screenY - event.y + 1;
			const inside = event.y === 1 && event.x >= bounds.start && event.x < bounds.end;
			if (event.type === "move") {
				const changed = hovered !== inside;
				setHovered(inside);
				return changed ? { handled: true, render: true } : inside ? { handled: true } : undefined;
			}
			if (inside && event.button === "left") {
				if (event.type === "press") return { handled: true };
				if (event.type === "click") { setHovered(false); try { agents?.open?.(); } catch { } return { handled: true, render: true }; }
			}
			return undefined;
		}
	};
	const rest = [...registry.hooks].filter(([id]: [
		string,
		unknown
	]) => id !== hook.id);
	registry.hooks.clear();
	registry.hooks.set(hook.id, hook);
	for (const [id, h] of rest)
		registry.hooks.set(id, h);
	const thinking = ThinkingSelectorComponent.prototype as any, original = thinking.render;
	const render = function(this: any, width: number) { const on = active && selected(); const lines = original.call(this, on ? Math.max(80, width) : width); return on ? projectAgyThinking(lines, width) : lines; };
	thinking.render = render;
	return {
		reset,
		pointerInput(data: string): boolean {
			const event = /^\x1b\[<\d+;(\d+);(\d+)[Mm]$/.exec(data);
			if (!hovered || !event) return false;
			const outside = !bounds || Number(event[2]) - 1 !== screenY || Number(event[1]) - 1 < bounds.start || Number(event[1]) - 1 >= bounds.end;
			if (outside) setHovered(false);
			return outside;
		},
		dispose() {
			active = false;
			reset();
			if (thinking.render === render)
				thinking.render = original;
			if (registry.hooks.get(hook.id) === hook)
				registry.hooks.delete(hook.id);
			if (!registry.hooks.size && proto.render === registry.installedRender && proto.handleMouse === registry.installedHandleMouse) {
				proto.render = registry.originalRender;
				if (registry.originalHandleMouse)
					proto.handleMouse = registry.originalHandleMouse;
				else
					delete proto.handleMouse;
				delete proto[FOOTER_KEY];
			}
		}
	};
}
/** What `/compact` shows in an AGY chat (the copy table in 12_design-experience.md). */
export const COMPACT_COPY = {
	progress: "Compacting AGY context…",
	compacted: "AGY context compacted. Its new size shows after your next message.",
	noContext: "No AGY context to compact yet. Send a message first.",
	instructions: "AGY compaction can't take instructions. Run /compact without text.",
	busy: "AGY is busy. Try /compact after AGY finishes.",
	noCompact: "This AGY version has no /compact. Nothing was compacted. Update AGY, then try again.",
	stopUnknown: "AGY stop could not be verified. Nothing was compacted. Restart Pi to go on in this chat.",
	cancelled: "Compaction cancelled. Nothing was sent.",
	stopped: "AGY stopped the compaction.",
	unconfirmed: (words: string) => `AGY didn't confirm the compaction. It said: "${words}".`,
	refused: (reason: string) => `AGY refused the compaction: "${reason}". Nothing was compacted.`,
	refusedNoReason: "AGY refused the compaction. Nothing was compacted.",
	otherEnding: "AGY didn't confirm the compaction. Your next message goes on in the same chat.",
	otherEndingRestart: "AGY didn't confirm the compaction, or that AGY stopped. Restart Pi to go on in this chat.",
} as const;
const NOT_SENT = " Your message was not sent.";
/** The line for a reason Pi would refuse a message with: its text before ` Your message was not sent.`, then ` Nothing was compacted.`, except an unconfirmed-stop refusal, which maps to `COMPACT_COPY.stopUnknown`. An error that is none of Pi-rbf's copies (a failed write, say) shows as it is, cleaned, then the same words. */
export function compactRefusalLine(message: string): string {
	if (message === AGY_COPY.stopUnknown || message === AGY_COPY.stopUnknownRefusal) return COMPACT_COPY.stopUnknown;
	const at = message.indexOf(NOT_SENT);
	return (at < 0 ? sanitizeDisplayText(message).replace(/[\t\r\n]+/g, " ").trim() : message.slice(0, at)) + " Nothing was compacted.";
}
/** An error whose text is already the line to show. */
class CompactLine extends Error { }
const NO_HISTORY = "AGY needs Pi session history. Your message was not sent. Start a new Pi session with saving enabled.";
const COMPACT_BUSY_STATES = new Set(["prompting", "waking", "released", "accepting"]);
const COMPACT_SUBMIT_INTERCEPTED_KEY = Symbol.for("rbf.agy.compactSubmitIntercepted");
export const AGY_COMPACT_DISPATCHER_KEY = Symbol.for("rbf.agy.compactDispatcher");
const isCompactCommand = (text: unknown): boolean => typeof text === "string" && /^\/compact(?:\s|$)/.test(text.trim());
/** Keep this in step with `installCompactSubmitInterceptor` in rbf-codex.ts (a copy of it) if Pi renames `submitValue`: rbf-rewind.ts wraps the same method. Read the dispatcher off the class at each Enter, so a `/reload` replaces the handler without wrapping `submitValue` again. */
export function installAgyCompactSubmitInterceptor(EditorClass: typeof Editor = Editor): void {
	const proto = EditorClass?.prototype as any;
	if (!proto || proto[COMPACT_SUBMIT_INTERCEPTED_KEY] || typeof proto.submitValue !== "function") return;
	const original = proto.submitValue;
	proto.submitValue = function (this: any, ...args: any[]) {
		const dispatcher = (EditorClass as any)[AGY_COMPACT_DISPATCHER_KEY];
		const text = typeof this.expandPasteMarkers === "function" ? this.expandPasteMarkers(this.state.lines.join("\n")).trim() : (this.getText?.() ?? "").trim();
		if (dispatcher && isCompactCommand(text) && dispatcher.shouldIntercept()) return dispatcher.dispatch(this, text);
		return original.apply(this, args);
	};
	proto[COMPACT_SUBMIT_INTERCEPTED_KEY] = true;
}
export interface AgyProviderOptions {
	/** Test-factory dependencies only; no runtime executable override or native bypass flag. */
	executable?: string;
	piVersion?: string;
	argv?: readonly string[];
	trace?: ControllerTracer["record"];
	seal?: AgyRetirementSeal;
	presentApproval?: ApprovalPresenter;
	presentQuestion?: FormPresenter;
	approvalReviewTimeoutMs?: number;
	cancelGraceMs?: number;
	/** Test seam: the list of subagents the provider fills and reads, so a case can read it, or stub its writes. */
	subagents?: AgySubagents;
	/** Test seam: how long AGY must be silent before a wake turn ends. 3 s in use. */
	wakeQuietMs?: number;
	/** Test seam: how long a wake waits for Pi's turn before the owner gives it up. 15 s in use. */
	wakeAttachMs?: number;
	/** Test seam: the agent dir whose settings.json holds agyCompactAt; defaults to Pi's getAgentDir(). */
	agentDir?: string;
}
interface AgyPrompt { text: string; images: Extract<AcpPromptBlock, { type: "image" }>[] }
/** A user message as AGY gets it: its text blocks joined, and each image exactly as Pi saved it, in order. */
function userPrompt(message: any): AgyPrompt {
	if (message?.role !== "user")
		throw new Error("AGY needs one new user message. Your message was not sent.");
	if (typeof message.content === "string")
		return { text: message.content, images: [] };
	if (!isSendableContent(message.content))
		throw new Error(AGY_COPY.textAndImagesOnly);
	const blocks: any[] = message.content;
	return { text: blocks.filter(c => c.type === "text").map(c => c.text).join("\n"), images: blocks.filter(c => c.type === "image").map(c => ({ type: "image" as const, mimeType: c.mimeType, data: c.data })) };
}
const MIB = 1024 * 1024;
const decodedBytes = (data: string) => Math.max(0, Math.floor(data.length * 3 / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0));
/** AGY's "MB" is MiB. Rounds up to one decimal (20 MiB plus one byte reads 20.1), in whole tenths so no float rounding decides it. */
const megabytes = (bytes: number) => { const tenths = Math.ceil(bytes * 10 / MIB); return `${Math.floor(tenths / 10)}.${tenths % 10}`; };
/** AGY's words for a line: cleaned, on one line, cut to 200 characters, one trailing period dropped. Empty when nothing is left. */
function agyWords(raw: string | undefined): string {
	return [...sanitizeDisplayText(raw ?? "").replace(/[\t\r\n]+/g, " ").trim()].slice(0, 200).join("").trim().replace(/\.$/, "");
}
/** AGY's own reason for refusing a message up front, as the line Pi shows. AGY's words are untrusted: cleaned, put on one line (the sanitizer keeps tabs and newlines), cut to 200 characters, one trailing period dropped, and written through retrySafe. */
function agyRefusedLine(wireMessage: string | undefined): string {
	const cut = agyWords(wireMessage);
	return cut ? retrySafe(([reason]) => ACP_COPY.agyRefused(reason!), [cut]) : ACP_COPY.agyRefusedNoReason;
}

/** AGY 1.5.28 refuses a message over 20 MiB for one image or 30 MiB for all with -32602; refusing here first sends nothing. Per image before the total, so a message over both gets the per-image hint (grill Q15). */
function checkImageLimits(images: AgyPrompt["images"]): void {
	const sizes = images.map(image => decodedBytes(image.data)), largest = sizes.reduce((a, b) => Math.max(a, b), 0), total = sizes.reduce((a, b) => a + b, 0);
	if (largest > 20 * MIB) throw new Error(retrySafe(([size]) => ACP_COPY.imageTooLarge(size!), [megabytes(largest)]));
	if (total > 30 * MIB) throw new Error(retrySafe(([size]) => ACP_COPY.imagesTooLarge(size!), [megabytes(total)]));
}
const samePrompt = (a: AgyPrompt, b: AgyPrompt) => a.text === b.text && a.images.length === b.images.length && a.images.every((x, i) => x.mimeType === b.images[i]!.mimeType && x.data === b.images[i]!.data);
export function createRbfAgy(options: AgyProviderOptions = {}) {
	return (pi: ExtensionAPI) => {
		pi.registerEntryRenderer(AGY_ACP_ACTIVITY, (entry, options, theme) => renderAgyAcpActivity(entry.data, options.expanded, theme, typeof (options as any)?.keyHint === "function" ? (options as any).keyHint("app.tools.expand", "to expand") : undefined));
		pi.registerEntryRenderer(AGY_ACP_PERMISSION, (entry, { expanded }, theme) => renderAgyAcpPermission(entry.data, expanded, theme));
		pi.registerEntryRenderer(AGY_ACP_QUESTION, (entry, { expanded }, theme) => renderAgyAcpQuestion(entry.data, expanded, theme));
		// The marker of a wake turn (Decisions 2026-11-22) and the line for a wake dropped before any marker went out (Decisions 2026-11-23). Pi's own look for a custom message puts `[rbf-agy-wake]` in front,
		// so draw just the line. Each is always the same text, whatever the saved message holds.
		if (typeof pi.registerMessageRenderer === "function") {
			const lineOf = (text: string, color: "dim" | "warning") => (_message: any, options: any, theme: any) => ({
				invalidate() { },
				render(width: number) { return width < 1 ? [] : wrapTextWithAnsi(" ".repeat(options?.outputPad ?? 1) + theme.fg(color, text), width).map(row => truncateToWidth(row, width, "")); },
			});
			pi.registerMessageRenderer(AGY_WAKE_MARKER, lineOf(ACP_COPY.woke, "dim"));
			pi.registerMessageRenderer(AGY_WAKE_GONE, lineOf(ACP_COPY.wakeGone, "warning"));
		}
		const executable = options.executable ?? AGY_EXECUTABLE, seal = options.seal ?? processSeal();
		const tracer: ControllerTracer = { record(event, payload) { options.trace?.(event, payload); } };
		let sandbox = true;
		try {
			sandbox = parseArgs([...(options.argv ?? process.argv.slice(2))]).unknownFlags.has("sandbox");
		}
		catch { }
		const v = parseVersion(options.piVersion ?? VERSION), floor = parseVersion(MIN_PI_VERSION)!;
		const hostOk = !sandbox && v !== null && versionAtLeast(v, floor);
		let ctx: ExtensionContext | undefined, currentModel: Model<any> | undefined, generation = 0;
		let policy: AgyPolicy | undefined, policyError: string | undefined, policyFile: unknown;
		// Route state (#pi-21.3).
		interface AcpTurnContext {
			owner: AcpOwner;
			userId: string;
			getExpectedBranch(): string;
			setExpectedBranch(fp: string): void;
			onToolWaiting(toolCallId: string, waiting: boolean): void;
			/** `false`, adding nothing, when AGY's own text would be dropped or the part would pass the answer cap. */
			addQuestionPart(part: string): boolean;
		}
		let acpOwner: AcpOwner | undefined, acpQueue: AcpApprovalQueue | undefined, acpTurn: AcpTurnContext | undefined;
		let acpActive: symbol | undefined, acpStarting: symbol | undefined, acpPiSession = "", acpAwaiting = false;
		/** Settles when the running `/compact` has released `acpActive`. A turn another extension starts meanwhile waits on it (E21). */
		let compacting: Promise<void> | undefined;
		/** Set when the session is closing, until the next one starts: a compaction in flight says nothing then. */
		let shuttingDown = false;
		// A wake turn (Decisions 2026-11-22): `acpWakeRun` is set by before_agent_start for the run the marker starts, and read once by the provider call that run makes.
		// `acpWakeDeferred` is an owner whose wake began while Pi was still running; its marker is sent when Pi settles.
		let acpWakeRun = false, acpWakeDeferred: AcpOwner | undefined;
		// The owner a wake marker was sent for and whose run has not started yet: a run that finds its wake gone was the provider's own, not a stranger's marker.
		let acpWakeMarkerOwner: AcpOwner | undefined;
		let acpReplyWrites = 0;
		/** AGY's questions open or waiting, from their arrival to their answer: a wake doesn't end while one is, and a 9th is refused. */
		let acpQuestionsOpen = 0;
		const acpReplyWaiters: Array<() => void> = [];
		const REPLY_WRITE_WAIT_MS = 2000;
		// A wake is not sent while Pi is checking a prompt Tom typed: Pi counts itself idle through the input handlers and the auth check (agent-session.js `_preparePrompt`), so a marker sent then starts a run of its own
		// and the prompt throws "Agent is already processing". `acpInputHold` is set by the `input` event of an idle Pi and ends when that prompt's run starts (before_agent_start) or after INPUT_HOLD_MS.
		// `acpWakePoll` re-checks a deferred wake: Pi emits agent_settled only when a run ends, and Pi can be busy for a reason that is not a run (a compaction, a branch summary, a run that failed to start).
		let acpInputHold: ReturnType<typeof setTimeout> | undefined, acpWakePoll: ReturnType<typeof setInterval> | undefined;
		const INPUT_HOLD_MS = 2000, WAKE_RECHECK_MS = 250;
		// Hold a typed message until Pi can give it a provider call of its own: the provider sends only the last user message. Pi joins one typed while a run is starting into that run's first call, leaves one typed after Esc for the next prompt, and throws "Agent is already processing" on one typed while it was idle that meets a live run.
		// `counted`: a re-sent message held again was counted when it was first let go.
		interface HeldInput { text: string; images?: any[]; afterEsc: boolean; plain: boolean; followUp: boolean; counted?: boolean; resolve(result?: { action: "handled" }): void }
		const acpHeld: HeldInput[] = [];
		// The messages Pi may be holding, by key: every typed message starts both from zero when Pi holds none, a user message's `message_start` takes one off, Enter first. `acpLastKey` is the key of the message Pi
		// handed over last. Extensions can't read Pi's queue; they can ask whether anything waits (`hasPendingMessages`).
		let acpEnter = 0, acpFollow = 0, acpLastKey: "enter" | "followUp" = "enter", acpCountInFlight: ReturnType<typeof setInterval> | undefined;
		// A counted message can still be in an input handler loaded after this one; a reset then would wipe its count. It is in flight until Pi first reports it waiting.
		const COUNT_IN_FLIGHT_MS = 1000, COUNT_IN_FLIGHT_CHECK_MS = 25;
		const endCountInFlight = () => { if (acpCountInFlight) clearInterval(acpCountInFlight); acpCountInFlight = undefined; };
		/** A message typed while Pi was idle, held, and sent again as an Enter message once AGY's call is live: its own `input` event skips the hold's queue once. */
		let acpResend: { text: string; timer: ReturnType<typeof setTimeout>; stopped?: boolean } | undefined;
		const RESEND_WAIT_MS = 1000;
		/** The running prompt's or wake's check for letting AGY's turn go to a waiting Enter message. */
		let acpHandOver: (() => void) | undefined, acpHandOverPoll: ReturnType<typeof setInterval> | undefined;
		const HANDOVER_POLL_MS = 25;
		/** One of AGY's tools while it runs. */
		interface LiveTool { name: string; kind: string; title: string; rawInput?: Record<string, unknown>; status: "starting" | "waiting" | "running" }
		/** AGY's tools still running when a turn was let go: the next message draws their line and saves their records with their names, commands and approvals. */
		const acpCarried = new Map<string, LiveTool>();
		/** #pi-21.9: the subagents AGY sent in this chat since it opened in Pi. Memory only: nothing about them is saved but the tool rows that already were. */
		const subagents = options.subagents ?? new AgySubagents();
		/** A turn's end settles its owner's subagents, or with `throughTurn` the ones sent in that AGY turn and the turns before it. Never allowed to alter the turn. */
		const settleSubagents = (how: SubagentEnd, o: AcpOwner, throughTurn?: number) => { try { subagents.turnEnded(how, o, throughTurn); } catch { } };
		/** Esc in the moment between two messages: AGY is being stopped, and a message typed meanwhile waits for it. */
		let acpStopping = false, acpStop: Promise<boolean> | undefined;
		let acpCalled = false, acpRunOpen = false, acpLeavingUntil = 0, acpCallSignal: AbortSignal | undefined, acpIdleRelease: number | undefined, acpHeldPoll: ReturnType<typeof setInterval> | undefined;
		const HELD_RECHECK_MS = 50, IDLE_RELEASE_WAIT_MS = 2000;
		let acpAnchor: { conversationId: string; completionId: string | null } | undefined;
		/** `C` on an AGY question: the message Tom sends next, held for the run's end. `completionId` is the anchor's at `C`, so a turn that wrote no completion can't release it. */
		let acpChallenge: { text: string; owner: AcpOwner; completionId: string | null } | undefined;
		let acpPending: { fingerprint: string; abortedFingerprint?: string; userId: string; branchFingerprint: string; dispatchId: string; tuple: Record<string, unknown>; usage: unknown; context?: AcpContextCount; epoch: number; modelId: string; outcome: "stop" | "length" | "refusal" | "cancelled"; stopped?: boolean } | undefined;
		let acpRefusal: { fingerprint: string; abortedFingerprint?: string; userId: string; userFingerprint: string; epoch: number; sid: string; anchor: { conversationId: string; completionId: string | null }; answerId: string | null; tuple: Record<string, unknown> } | undefined;
		let revokeAcpPublication: ((closeStream?: boolean) => void) | undefined;
		// Bumped by every model or thinking-level selection. A running ACP turn keeps its pair; only a send that is still checking its pair notices.
		let acpSelectionGeneration = 0, acpCheckingBy: symbol | undefined;
		const acpLeases = new WeakMap<AcpOwner, symbol>(), acpDisclosed = new WeakSet<AcpOwner>(), acpRetiring = new WeakSet<AcpOwner>(), acpRetireSettled = new WeakSet<AcpOwner>();
		let lastMessageTimestamp = 0;
		let ui: ReturnType<typeof installAgyUi> | undefined;
		/** The terminal's mouse reports, read to clear the `agents` label's hover once the pointer leaves it. */
		let uiInputOff: (() => void) | undefined;
		let acpSavedCount: AcpContextCount | null = null;
		/** Tom's `agyCompactAt` for the chat's model, shown between the count and the size. Display only: nothing passes it to AGY. */
		let compactAt: number | null = null;
		let contextDrawn = AGY_CONTEXT_UNKNOWN;
		const attempted = new Set<string>();
		const selected = () => currentModel?.provider === AGY_PROVIDER;
		const notice = (text: string, kind: "info" | "warning" | "error" = "warning") => {
			if (ctx?.mode === "tui")
				ctx.ui.notify(text, kind);
		};
		const ownerGone = () => acpOwner?.state === "retired" || acpOwner?.state === "ineligible";
		function contextRowText(): string {
			if (ownerGone()) return AGY_CONTEXT_UNKNOWN;
			return agyContextText(acpOwner?.contextCount ?? acpSavedCount, compactAt);
		}
		/** Read Tom's compact point again for this model (one small file, so an edit shows from the next turn with no `/reload`); a read error or bad value gives none. */
		function readCompactAt(modelId: string | undefined) {
			try { compactAt = modelId && ctx ? compactPointFor(readAgyCompactAt(options.agentDir ?? getAgentDir(), ctx.cwd), modelId) : null; }
			catch { compactAt = null; }
		}
		/** Make Pi redraw the footer: `setStatus` re-renders on every call, and this key never holds a status. */
		function redrawContextRow() {
			try {
				const text = contextRowText();
				if (text === contextDrawn || !selected() || ctx?.mode !== "tui") return;
				ctx.ui.setStatus("rbf-agy-context-redraw", undefined);
				contextDrawn = text;
			}
			catch { }
		}
		/** Make Pi redraw the footer whatever its text was: the `agents` label reads the list on every render. */
		function redrawFooter() {
			try { if (ctx?.mode === "tui") ctx.ui.setStatus("rbf-agy-context-redraw", undefined); }
			catch { }
		}
		let listRender: (() => void) | undefined, listClose: (() => void) | undefined, listOpen: Promise<void> | undefined;
		subagents.onChange(() => { redrawFooter(); try { listRender?.(); } catch { } });
		const SUBAGENTS_DIALOG_OPEN = "Finish AGY's dialog before opening the subagent list.";
		const SUBAGENTS_KEYS = "↑↓ scroll · PgUp/PgDn page · Home/End · Esc/Enter close";
		/** The read-only subagent list, as an overlay with the keys of `/agents-codex`. It opens at its top, where the newest subagent is. */
		async function openSubagents(c: ExtensionContext): Promise<void> {
			ui?.reset();
			if (c.mode !== "tui" || listOpen) return;
			if ((acpQueue?.liveCount ?? 0) > 0 || acpQuestionsOpen > 0) { c.ui.notify(SUBAGENTS_DIALOG_OPEN, "warning"); return; }
			let offset = 0;
			try {
				listOpen = c.ui.custom<void>((tui, theme, _keys, done) => {
					let closed = false;
					const close = () => { if (!closed) { closed = true; done(); } };
					listClose = close; listRender = () => tui.requestRender();
					let page = 10, count = 0;
					return {
						render(width: number) {
							const rows = subagents.lines(width);
							page = Math.max(1, Math.floor((process.stdout.rows ?? 24) * 0.8) - 1); count = rows.length;
							offset = Math.max(0, Math.min(offset, count - page));
							return [...rows.slice(offset, offset + page), theme.fg("dim", truncateToWidth(SUBAGENTS_KEYS, width))];
						},
						invalidate() { },
						handleInput(data: string) {
							if (matchesKey(data, Key.escape) || matchesKey(data, Key.enter)) { close(); return; }
							if (matchesKey(data, Key.up)) offset--;
							else if (matchesKey(data, Key.down)) offset++;
							else if (matchesKey(data, Key.pageUp)) offset -= page;
							else if (matchesKey(data, Key.pageDown)) offset += page;
							else if (matchesKey(data, Key.home)) offset = 0;
							else if (matchesKey(data, Key.end)) offset = count;
							tui.requestRender();
						},
						dispose: close,
					};
				}, { overlay: true, overlayOptions: { width: "100%", maxHeight: "80%" } });
				await listOpen;
			}
			catch { }
			finally { listClose = listRender = undefined; listOpen = undefined; }
		}
		pi.registerCommand("agents-agy", { description: "See AGY's subagents in this chat: names, statuses and tasks", handler: async (_args, c) => openSubagents(c) });
		/** The count saved with the completion the next message would resume or fork from. Keep this in step with the wake path's `selectAcpContinuation(…, true)` call and `startAcpOwner`'s `policyHash` check, or the footer shows a count for a chat Pi won't go on with. */
		function workOutSavedCount() {
			acpSavedCount = null;
			try {
				if (selected() && !ownerGone()) {
					hostAdmission(); checkPolicy();
					const next = selectAcpContinuation(readSavedSession(ctx!.sessionManager, realpathSync(ctx!.cwd)), "", false, true), anchor = next?.anchor;
					if (next && anchor && next.kind !== "no-fork-point" && !(next.kind === "resume" && next.compacted) && (anchor.policyHash === undefined || anchor.policyHash === (policy?.hash ?? null)))
						acpSavedCount = contextCountOf((next.kind === "fork" ? next.counted : anchor.completion)?.data?.context) ?? null;
				}
			}
			catch { acpSavedCount = null; }
			redrawContextRow();
		}
		const isSealed = () => Boolean(seal.owner && seal.owner !== acpStarting && (!acpOwner || seal.owner !== acpLeases.get(acpOwner) || acpRetireSettled.has(acpOwner)));
		function hostAdmission() {
			if (!hostOk)
				throw new Error(sandbox ? "AGY is unavailable in a sandboxed Pi session. Your message was not sent. Restart Pi without --sandbox to use AGY." : "Pi 1.4.0 or newer is required for AGY. Your message was not sent.");
			if (ctx?.mode !== "tui")
				throw new Error("AGY is available only in the Pi TUI. Your message was not sent.");
			if (policyError)
				throw new Error(policyError);
			if (isSealed())
				throw new Error(AGY_COPY.stopUnknownRefusal);
		}
		function checkPolicy() {
			if (!sameAgyPolicy(policy, policyFile))
				throw new Error(AGY_COPY.policy);
		}
		function presentStop() {
			if (ctx?.mode !== "tui")
				return;
			try {
				// Clear accounting notices left by an earlier loaded version.
				ctx.ui.setWidget("rbf-agy-accounting", undefined);
				const lines = isSealed()
					? ["Earlier AGY work", AGY_COPY.stopUnknown, AGY_COPY.stopUnknownRestart]
					: seal.stopNotice === "unverified"
						? ["Earlier AGY work", AGY_COPY.stopUnknown]
						: seal.stopNotice === "stopped"
							? [ACP_COPY.stopped]
							: undefined;
				ctx.ui.setWidget("rbf-agy-stop", lines);
			}
			catch { /* Display failure cannot rewrite an accepted native task result. */ }
		}
		const present = () => {
			presentStop();
			if (ctx?.mode !== "tui")
				return;
			if (selected()) {
				ui ??= installAgyUi(selected, () => (contextDrawn = contextRowText()), { state: () => ({ working: subagents.working(), any: subagents.size > 0 }), theme: () => ctx?.ui.theme, pointer: hostPointer(), open: () => { const c = ctx; if (c) void openSubagents(c).catch(() => { }); } });
				uiInputOff?.();
				uiInputOff = ctx.ui.onTerminalInput?.(data => { if (ui?.pointerInput(data)) redrawFooter(); return undefined; });
			}
			else {
				ui?.dispose();
				ui = undefined;
				uiInputOff?.();
				uiInputOff = undefined;
			}
		};
		const clearActivity = () => {
			try {
				if (ctx?.mode === "tui") {
					ctx.ui.setWidget("rbf-agy-activity", undefined);
					ctx.ui.setWidget("rbf-agy-preview", undefined);
				}
			}
			catch { }
		};
		function branch() { return ctx!.sessionManager.getBranch() as any[]; }
		function cliPriorUse() { return (ctx!.sessionManager.getEntries() as any[]).some(e => e?.type === "custom" && [AGY_PROVENANCE, AGY_DISPATCH, AGY_COMPLETION, AGY_REFUSAL].includes(e.customType) || e?.type === "message" && e.message?.role === "assistant" && !["aborted", "error", "length"].includes(e.message.stopReason) && Array.isArray(e.message.content) && e.message.content.some((c: any) => c?.type === "toolCall" && c.name === "agy_controlled")); }
		async function refreshModels(c: RefreshModelsContext): Promise<ProviderModelConfig[]> {
			const stored = ((c.stored?.models ?? []) as Model<any>[]).filter(m => m.id !== REMOVED_MODEL_ID && isGeminiId(m.id)).map(m => ({ id: m.id, name: m.name, reasoning: m.reasoning, thinkingLevelMap: m.thinkingLevelMap, input: ["text", "image"] as ("text" | "image")[], cost: m.cost, contextWindow: m.contextWindow, maxTokens: 0 }));
			if (!c.allowNetwork) {
				return stored;
			}
			hostAdmission();
			checkPolicy();
			const models = (await readAgyCatalogue(executable, c.signal)).map(toAgyProviderModel);
			await c.publish({ persist: { models: models.map(m => ({ ...m, api: AGY_API, provider: AGY_PROVIDER, baseUrl: "stdio://agy" } as Model<any>)), checkedAt: Date.now() } });
			return models;
		}
		const acpTuple = (o: AcpOwner, extra: Record<string, unknown> = {}) => {
			const sm = ctx!.sessionManager;
			let sessionFile = sm.getSessionFile() ?? "";
			try { sessionFile = realpathSync(sessionFile); } catch { }
			return { sessionId: sm.getSessionId(), sessionFile, cwd: o.cwd, acpSessionId: o.acpSessionId, policyHash: policy?.hash ?? null, ...extra };
		};
		const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
		const ACP_PASSIVE_ENTRY = new Set(["model_change", "thinking_level_change", "session_info", "label"]);
		const isAcpPassive = (e: any) => isForeignEntry(e) || ACP_PASSIVE_ENTRY.has(e?.type);
		const acpBranchFingerprint = (entries: readonly any[]) => branchFingerprint(entries.filter(e => !isAcpPassive(e)));
		const PI_ABORTED_ERROR = /^Aborted after \d+ retry attempts?$/;
		const matchesAcpMessage = (m: any, exact: string, abortedNoError?: string): boolean =>
			fingerprint(m) === exact ||
			(abortedNoError !== undefined &&
				m?.stopReason === "aborted" &&
				(m.errorMessage === "Operation aborted" || (typeof m.errorMessage === "string" && PI_ABORTED_ERROR.test(m.errorMessage))) &&
				fingerprint({ ...m, errorMessage: undefined }) === abortedNoError);
		function appendAcpCustom(targetOwner: AcpOwner, customType: string, data: unknown, inputEntryId: string | null): void {
			const toolCallId = isRecord(data) && typeof data.toolCallId === "string" ? data.toolCallId : undefined;
			const logged = (result: "ok" | "skip:session" | "skip:owner" | "fail") => wireLog("rec", { customType, toolCallId, result });
			try {
				if (!ctx || ctx.sessionManager.getSessionId() !== acpPiSession) return logged("skip:session");
				if (targetOwner !== acpOwner) return logged("skip:owner");
				const turn = acpTurn && acpTurn.owner === targetOwner ? acpTurn : undefined;
				const before = branch();
				const beforeFp = acpBranchFingerprint(before);
				const beforeLen = before.length;
				pi.appendEntry(customType, data);
				const after = branch();
				const landed = after.at(-1);
				if (after.length !== beforeLen + 1 || !landed || landed.type !== "custom" || landed.customType !== customType) {
					throw new Error(AGY_HISTORY_FAILURE);
				}
				const nextFp = acpBranchFingerprint(after);
				if (turn && inputEntryId === turn.userId && turn.getExpectedBranch() === beforeFp) {
					turn.setExpectedBranch(nextFp);
				} else if (acpPending && acpAwaiting && acpPending.branchFingerprint === beforeFp) {
					acpPending.branchFingerprint = nextFp;
				}
				logged("ok");
			} catch {
				logged("fail");
				notice(AGY_HISTORY_FAILURE, "warning");
			}
		}
		async function retireAcp(captured = acpOwner, closePublication = true): Promise<boolean> {
			if (captured === acpOwner && (!captured || !acpRetiring.has(captured))) {
				if (captured) acpRetiring.add(captured);
				acpQueue?.endTurn();
				if (closePublication) revokeAcpPublication?.();
				generation++;
				acpWakeRun = false; acpWakeDeferred = undefined; acpWakeMarkerOwner = undefined; releaseInputHold(); stopWakePoll(); watchHandOver(undefined); dropCarried();
				acpAwaiting = false;
				acpPending = undefined;
			}
			if (!captured)
				return !seal.owner;
			let outcome: Awaited<ReturnType<AcpOwner["close"]>>;
			try {
				outcome = await captured.close();
				tracer.record("provider_retired", { retirement: outcome.retirement, classification: outcome.classification });
				if (outcome.retirement === "complete" && seal.owner === acpLeases.get(captured))
					seal.owner = undefined;
			}
			finally {
				acpRetireSettled.add(captured);
			}
			if (!acpDisclosed.has(captured)) {
				acpDisclosed.add(captured);
				const verified = outcome.classification === "clean" || outcome.classification === "verified-interrupted";
				settleSubagents(verified ? "stopped" : "unreported", captured);
				if (!verified)
					seal.stopNotice = "unverified";
				else if (seal.stopNotice !== "unverified")
					seal.stopNotice = "stopped";
				presentStop();
			}
			return outcome.retirement === "complete";
		}
		interface AcpAcquire {
			cwd: string; sid: string; entries: readonly any[]; saved: SavedSession; newUserId: string; wanted: AcpSelection;
			/** False once the caller's request is over: scope, selection, policy or abort moved. */
			live: () => boolean;
			/** The turn's Esc: stops a start still waiting on AGY, so the next message isn't held behind it. */
			signal?: AbortSignal;
			/** Throws the branch copy when the branch moved since the caller last took its fingerprint. */
			verify: () => void;
			/** Called as soon as a child exists, before anything else can fail, so the caller can retire it. `resumed`: the chat's record is already on the branch. */
			started?: (o: AcpOwner, resumed: boolean) => void;
			/** Called once a new chat's conversation record is on the branch, so the caller can take the new fingerprint. */
			recorded?: () => void;
			/** Runs on the live owner before Pi's pair is set. */
			beforePair?: (o: AcpOwner) => Promise<void>;
			/** Choose the chat as for a wake: `selectAcpContinuation`'s fourth argument. */
			compaction?: boolean;
		}
		/**
		 * One way to get an ACP owner that is ready to be prompted: the one in memory, or one the saved chain says to start (resumed, forked, or new).
		 * Pi's pair is then set and confirmed, unless AGY works on, when the message goes to the pair AGY holds. Throws the copy to show; nothing has been sent. The caller holds `acpActive` and has checked the host,
		 * the policy and that no turn is running.
		 * A retired owner stays retired until Pi starts a new session (a reload, a restart or `/resume`), or a `/tree` move forgets it once its stop is confirmed (`session_tree`).
		 */
		async function acquireAcpOwner(a: AcpAcquire): Promise<{ owner: AcpOwner; acked: { model: string; effort: string | null }; created: boolean }> {
			const created = !acpOwner;
			const o = acpOwner ?? await startAcpOwner(a);
			a.verify();
			await a.beforePair?.(o);
			if (o.working) return { owner: o, acked: o.heldPair(), created };
			try { return { owner: o, acked: await o.configure(a.wanted), created }; }
			catch (error) {
				if (error instanceof AcpConfigError) throw new Error(error.kind === "unsupported" ? ACP_COPY.unsupported : ACP_COPY.notConfirmed);
				if (error instanceof AcpLostError) { void retireAcp(o, false); throw new Error(ACP_COPY.lostBeforeSend); }
				throw error;
			}
		}
		async function startAcpOwner(a: AcpAcquire): Promise<AcpOwner> {
			const sm = ctx!.sessionManager;
			const next = selectAcpContinuation(a.saved, a.newUserId, false, a.compaction), anchor = next?.anchor; // RecoveryError: the copy is `.4`'s, nothing is spawned
			const args = acpPolicyArgs(policy);
			if (anchor) {
				// The settings file shaped every turn this chat has had; a different file needs a new conversation.
				// Keep `workOutSavedCount` in step with this check.
				if (anchor.policyHash !== undefined && anchor.policyHash !== (policy?.hash ?? null)) throw new Error(AGY_COPY.policy);
				if (next!.kind === "no-fork-point") throw new Error(next!.why === "silent" ? FORK_COPY.noPoint : next!.why === "agy" ? FORK_COPY.oldAgy(next!.version!) : FORK_COPY.old);
			}
			if (a.compaction) { if (!anchor || next!.kind === "new") throw new CompactLine(COMPACT_COPY.noContext); }
			else if (!anchor || next!.kind === "new") {
				let lastAssistant = -1, earlierPiAnswer = false;
				a.entries.forEach((e, i) => {
					if (e.type !== "message" || e.message?.role !== "assistant") return;
					lastAssistant = i;
					// AGY's own refusal of an earlier message (one holding a block AGY refused, say) carried no context, so it does not count as an earlier answer.
					if (!(e.message.provider === AGY_PROVIDER && (e.message.stopReason === "error" || e.message.stopReason === "aborted"))) earlierPiAnswer = true;
				});
				if (a.entries.slice(lastAssistant + 1).filter(e => e.type === "message" && e.message?.role === "user").length !== 1)
					throw new Error("AGY needs one new user message. Your message was not sent. Submit one task at a time.");
				if (earlierPiAnswer) notice(AGY_COPY.cold, "info");
			}
			if (seal.owner)
				throw new Error(AGY_COPY.stopUnknownRefusal);
			const lease = Symbol("agy-acp-owned-retirement");
			seal.owner = lease;
			acpStarting = lease;
			const holder: { owner?: AcpOwner } = {};
			// A child that dies while no turn is running is retired at once; a running turn handles its own loss.
			const onLost = () => { if (holder.owner && holder.owner === acpOwner && !acpActive) { redrawContextRow(); void retireAcp(holder.owner, false); } };
			let started: AcpOwner;
			try { holder.owner = started = next?.kind === "fork" ? await AcpOwner.fork({ executable, cwd: a.cwd, args, source: next.source, at: next.at, handedOver: next.handedOver, onLost, wakeAttachMs: options.wakeAttachMs, signal: a.signal }) : next?.kind === "resume" ? await AcpOwner.resume({ executable, cwd: a.cwd, args, acpSessionId: next.anchor.acpSessionId, onLost, wakeAttachMs: options.wakeAttachMs, signal: a.signal }) : await AcpOwner.open({ executable, cwd: a.cwd, args, onLost, wakeAttachMs: options.wakeAttachMs, signal: a.signal }); }
			catch (error) {
				if (acpStarting === lease) acpStarting = undefined;
				if (seal.owner === lease) seal.owner = undefined;
				if (error instanceof AcpStartError && error.kind === "stopped") throw new Error(AGY_COPY.ended);
				if (error instanceof AcpStartError && error.kind === "version") throw new Error(FORK_COPY.version(error.detail));
				if (error instanceof AcpStartError && error.kind === "fork-point") throw new Error(FORK_COPY.endedElsewhere);
				if (error instanceof AcpStartError && error.kind === "fork") throw new Error(retrySafe(([detail]) => FORK_COPY.agyError(detail ? `"${detail}"` : "AGY gave no reason"), [sanitizeDisplayText(error.detail).slice(0, 200)]));
				if (error instanceof AcpStartError) throw new Error(error.kind === "sign-in" ? ACP_COPY.signIn : anchor ? RECOVERY_COPY.unavailable : ACP_COPY.startup);
				throw error;
			}
			if (!a.live()) {
				let outcome: Awaited<ReturnType<AcpOwner["close"]>>;
				try { outcome = await started.close(); }
				finally { if (acpStarting === lease) acpStarting = undefined; }
				tracer.record("provider_retired", { retirement: outcome.retirement, classification: outcome.classification });
				if (outcome.retirement === "complete" && seal.owner === lease) seal.owner = undefined;
				if (outcome.retirement !== "complete") {
					seal.stopNotice = "unverified";
					presentStop();
					throw new Error(AGY_COPY.stopUnknownRefusal);
				}
				throw new Error(AGY_COPY.ended);
			}
			if (options.wakeQuietMs !== undefined) started.releasedQuietMs = options.wakeQuietMs;
			acpLeases.set(started, lease);
			acpOwner = started;
			if (acpStarting === lease) acpStarting = undefined;
			acpPiSession = a.sid;
			// New work begins: the advisory about an earlier clean stop has done its job.
			if (seal.stopNotice === "stopped") { seal.stopNotice = undefined; presentStop(); }
			const lane = new DialogLane();
			const queue = new AcpApprovalQueue({
				lane,
				piSessionId: a.sid,
				acpSessionId: started.acpSessionId,
				cwd: a.cwd,
				present: (view, sig) => (options.presentApproval ?? (ctx ? approvalPresenter(ctx) : async () => undefined))(view, sig),
				reviewTimeoutMs: options.approvalReviewTimeoutMs,
				onPendingStateChange: (toolCallId, waiting) => {
					if (acpTurn && acpTurn.owner === started) acpTurn.onToolWaiting(toolCallId, waiting);
				},
			});
			acpQueue = queue;
			started.setRequestHandlers({
				// Count each request in `acpReplyWrites` from AGY's asking to its reply's write, and release it with `replyWriteEnded`: `replyWritesDone` makes a wake that Esc ends at once wait for the records of the replies it settled.
				permission: params => { acpReplyWrites++; return queue.request(params).then(r => new AcpReply(r.outcome, delivered => {
					try {
						if (delivered) appendAcpCustom(started, AGY_ACP_PERMISSION, r.record, r.record.inputEntryId);
						else queue.forgetApproval(r.record.toolCallId);
					}
					finally { replyWriteEnded(); }
				}), error => { replyWriteEnded(); throw error; }); },
				question: (params, id) => askQuestion(started, queue, lane, params, id),
			});
			started.setWakeListener(() => onAcpWake(started), () => onAcpWakeDropped(started));
			started.setContextListener(redrawContextRow);
			started.setTurnEndListener((stopReason, turn) => settleSubagents(stopReason === undefined ? "unreported" : stopReason === "end_turn" ? "finished" : "stopped", started, turn));
			a.started?.(started, next?.kind === "resume");
			if (!a.live()) throw new Error(AGY_COPY.ended);
			if (next?.kind === "resume") acpAnchor = { conversationId: anchor!.conversation.id, completionId: anchor!.completion?.id ?? null };
			else {
				// The branch may have moved during the start; the record appended below would fold that in.
				a.verify();
				try {
					const entry = appendEvidence(pi, sm, a.cwd, AGY_ACP_CONVERSATION, { acpSessionId: started.acpSessionId, cwd: a.cwd, piSessionId: a.sid, sessionFile: a.saved.sessionFile, ...(next?.kind === "fork" ? { forkedFrom: { acpSessionId: next.source, agyMessageId: next.at } } : {}) });
					acpAnchor = { conversationId: entry.id, completionId: null };
				}
				catch { throw new Error("AGY could not verify session provenance. Your message was not sent. Use /new."); }
				a.recorded?.();
			}
			return started;
		}
		/**
		 * AGY spoke between turns (the owner holds its frames and calls this once). Pi starts a turn of its own for it: the marker line, then AGY's reply as an AGY message (Decisions 2026-11-22).
		 * If Pi is still running (the previous turn's completion is being saved), the marker waits for Pi to settle, because a message sent into a running Pi would join that run.
		 */
		function onAcpWake(o: AcpOwner) {
			try {
				if (o !== acpOwner || !ctx || !selected() || ctx.sessionManager.getSessionId() !== acpPiSession) { o.abandonWake(); return; }
				// `acpActive` is a typed prompt still setting AGY's model or effort (the owner is idle until it sends): that is a busy moment like any other, not a reason to drop what AGY said.
				if (acpActive || acpInputHold || acpAwaiting || !ctx.isIdle()) { acpWakeDeferred = o; acpWakePoll ??= setInterval(pumpWake, WAKE_RECHECK_MS); acpWakePoll.unref?.(); return; }
				sendAcpWakeMarker(o);
			}
			catch { o.abandonWake(); }
		}
		/**
		 * The owner's attach timer dropped a wake no turn picked up (Decisions 2026-11-23). A wake whose marker went out is the gone run's to end: it stops AGY and says so. One that was still waiting for Pi to settle
		 * has no run coming, so Pi stops AGY here and saves the line once. `triggerTurn: false` is deliberate: Pi 1.6.0 steers a message sent with no `triggerTurn` into a run in progress, and `false` holds it until that run ends.
		 */
		function onAcpWakeDropped(o: AcpOwner) {
			const unsent = acpWakeMarkerOwner !== o && acpWakeDeferred === o;
			if (unsent) { acpWakeDeferred = undefined; stopWakePoll(); }
			if (o !== acpOwner) return;
			const gone = () => { try { pi.sendMessage({ customType: AGY_WAKE_GONE, content: ACP_COPY.wakeGone, display: true }, { triggerTurn: false }); } catch { /* the chat continues without the line */ } };
			// A wake that showed a turn whose prompt is still open is that turn again: stopped as Esc in the moment between two messages stops it.
			if (o.state === "released") return void stopReleasedTurn(o).then(stopped => { if (stopped && unsent) gone(); });
			if (!unsent) return;
			try { o.stopAbandonedWake(); } catch { /* a lost owner is retired by its own handler */ }
			gone();
		}
		function stopWakePoll() {
			if (acpWakePoll) clearInterval(acpWakePoll);
			acpWakePoll = undefined;
		}
		/** Pi draws a `string[]` widget unstyled, so the dim line is a factory. */
		function setChallengeWidget(c: ExtensionContext | undefined, text: string | undefined) {
			try { c?.ui.setWidget("rbf-agy-challenge", text === undefined ? undefined : (_tui, theme) => new Text(theme.fg("dim", `Sends after AGY's turn: ${text.replace("/skill:", "/")}`), 1, 0)); } catch { /* the line is a courtesy; the held message still goes out or to the editor */ }
		}
		/** Sends the held `C` once AGY's turn completed and its owner is still live. Any other end puts it in the editor ahead of Tom's text. */
		function settleChallenge(aborted: boolean, c: ExtensionContext) {
			const held = acpChallenge;
			if (!held) return;
			acpChallenge = undefined;
			setChallengeWidget(c, undefined);
			if (!aborted && held.owner.state !== "retired" && (acpAnchor?.completionId ?? null) !== held.completionId) {
				pi.sendUserMessage(held.text, { expandPromptTemplates: true });
				return;
			}
			try {
				const typed = c.ui.getEditorText();
				c.ui.setEditorText(typed ? `${held.text}\n\n${typed}` : held.text);
			}
			catch { /* no editor to hand it to */ }
		}
		async function askQuestion(started: AcpOwner, queue: AcpApprovalQueue, lane: DialogLane, params: unknown, id: unknown): Promise<AcpReply | undefined> {
			acpReplyWrites++;
			const stop = new AbortController();
			let handed = false, counted = false;
			try {
				const turn = acpTurn && acpTurn.owner === started ? acpTurn : undefined;
				const base = extractAgyAcpQuestion(params, { piSessionId: acpPiSession, acpSessionId: started.acpSessionId, inputEntryId: turn?.userId ?? null });
				let names = base.questions;
				const save = (record: Partial<AgyAcpQuestionRecord>) => appendAcpCustom(started, AGY_ACP_QUESTION, fitAgyAcpQuestionRecord({ ...base, questions: names, ...record }), base.inputEntryId);
				const ask = (step: string, fields: Record<string, unknown> = {}) => wireLog("ask", { step, id, toolCallId: base.toolCallId, ...fields });
				const open = options.presentQuestion ?? (ctx ? agyFormPresenter(ctx) : undefined);
				const parsed = parseAgyQuestionForm(params);
				// Name the questions as the form counts them, not as `extractAgyAcpQuestion` does: answers are keyed by the form's positions, and it skips a property the form names by its key.
				if (parsed.ok) names = parsed.form.questions.map(question => question.text[0]!);
				// No turn, or one that already stopped (Esc's cancel grace, a refused wake whose requests replay after `beginTurn`, the wake's wait for its records): nothing is shown, and the record is the stopped turn's.
				if (!turn || !queue.addQuestionStop(stop)) { ask("stop"); return void save({ reply: "error", reason: "turn-stopped" }); }
				if (acpQuestionsOpen >= AGY_QUESTION_LIVE) { ask("full"); return void save({ reply: "error", reason: "unsupported" }); }
				if (!open) { ask("unsupported", { cause: "ui" }); return void save({ reply: "error", reason: "unsupported" }); }
				if (!parsed.ok) { ask("unsupported", { cause: parsed.cause, at: parsed.at }); return void save({ reply: "error", reason: "unsupported" }); }
				const { form } = parsed;
				const counts = questionCounts(form);
				let shown = 0;
				const where = () => ({ ...(shown > 0 ? { question: shown } : {}), of: form.questions.length, ...counts });
				acpQuestionsOpen++; counted = true;
				try { await lane.acquire(stop.signal); }
				catch { ask("stop", where()); return void save({ reply: "error", reason: "turn-stopped" }); }
				let result;
				try {
					result = await askAgyQuestions(form, {
						addPart: turn.addQuestionPart,
						open: (config, signal) => { ask(shown++ === 0 ? "show" : "next", where()); return open(config, signal); },
						// This form's own request is one of `acpQuestionsOpen`; every approval live is waiting behind it.
						waiting: () => Math.max(0, acpQuestionsOpen - 1 + queue.liveCount),
					}, stop.signal);
				}
				catch { ask("unsupported", { cause: "form" }); return void save({ reply: "error", reason: "unsupported" }); }
				finally { lane.release(); }
				if (result.outcome === "stopped") { ask("stop", where()); return void save({ reply: "error", reason: "turn-stopped" }); }
				if (result.outcome === "closed") {
					ask("close", { ...where(), ...(result.challenge ? { challenge: true } : {}) });
					save({ reply: "error", reason: "closed" });
					if (result.challenge) {
						acpChallenge = { text: challengeText(result.challenge.notes), owner: started, completionId: acpAnchor?.completionId ?? null };
						setChallengeWidget(ctx, acpChallenge.text);
					}
					throw new AcpRpcError(-32603, AGY_QUESTION_CLOSED);
				}
				const content = agyAnswerContent(form, result.answers);
				ask("answer", where());
				handed = true;
				return new AcpReply({ action: "accept", content }, delivered => {
					try { save({ reply: delivered ? "accept" : "error", reason: "answered", answers: recordAnswers(form, result.answers) }); }
					finally { replyWriteEnded(); }
				});
			}
			finally {
				queue.removeQuestionStop(stop);
				if (counted) acpQuestionsOpen--;
				if (!handed) replyWriteEnded();
			}
		}
		function replyWriteEnded() {
			acpReplyWrites = Math.max(0, acpReplyWrites - 1);
			if (acpReplyWrites === 0) for (const done of acpReplyWaiters.splice(0)) done();
		}
		function replyWritesDone(): Promise<void> {
			if (acpReplyWrites === 0) return Promise.resolve();
			return new Promise(resolve => {
				const done = () => { clearTimeout(timer); resolve(); };
				const timer = setTimeout(done, REPLY_WRITE_WAIT_MS);
				timer.unref?.();
				acpReplyWaiters.push(done);
			});
		}
		function releaseInputHold() {
			if (acpInputHold) clearTimeout(acpInputHold);
			acpInputHold = undefined;
		}
		const piStopping = (c: ExtensionContext) => c.signal?.aborted === true || acpCallSignal?.aborted === true;
		// Pi counts itself idle before its agent_settled handlers run, so a run is over only once this file's own handler has run.
		const piCannotTake = (c: ExtensionContext) => acpStopping || Date.now() < acpLeavingUntil || (acpRunOpen && c.isIdle()) || (acpIdleRelease !== undefined && !acpCalled && Date.now() < acpIdleRelease) || (!c.isIdle() && (!acpCalled || piStopping(c)));
		/** Retires AGY before Pi leaves this chat. Nothing goes on into the chat from here to session_shutdown; after 2 s what waits goes back to the editor, because Pi doesn't report a switch that is refused, fails or stalls. */
		async function leaveChat() {
			acpLeavingUntil = Infinity;
			try { if (acpOwner !== undefined) await retireAcp().catch(() => false); }
			finally { acpLeavingUntil = Date.now() + 2000; }
			return {};
		}
		/** Drops what waits: let go into a chat that is closing, it would start a run there. */
		function dropHeldInputs() {
			if (acpHeldPoll) clearInterval(acpHeldPoll);
			acpHeldPoll = undefined;
			for (const held of acpHeld.splice(0)) held.resolve({ action: "handled" });
		}
		function handBackHeldInputs(c: ExtensionContext, afterEscToo = false) {
			const back = acpHeld.filter(h => afterEscToo || !h.afterEsc);
			if (!back.length) return;
			for (const held of back) acpHeld.splice(acpHeld.indexOf(held), 1);
			toEditor(c, back.map(h => h.text).join("\n\n"));
			for (const held of back) held.resolve({ action: "handled" });
		}
		/** Puts text back in the editor ahead of what Tom has typed since. */
		function toEditor(c: ExtensionContext, text: string) {
			try {
				const typed = c.ui.getEditorText();
				c.ui.setEditorText(typed ? `${text}\n\n${typed}` : text);
			}
			catch { /* no editor to hand it to */ }
		}
		function pumpHeldInputs() {
			try {
				const c = ctx;
				if (!c) return dropHeldInputs();
				if (piStopping(c)) handBackHeldInputs(c);
				if (!acpHeld.length) { if (acpHeldPoll) clearInterval(acpHeldPoll); acpHeldPoll = undefined; return; }
				if (Date.now() < acpLeavingUntil) return;
				if (acpLeavingUntil) { acpLeavingUntil = 0; return handBackHeldInputs(c, true); } // AGY is retired: a run started now would lose the message
				if (acpResend) return; // a message sent again goes first
				const idle = c.isIdle();
				const next = Math.max(0, acpHeld.findIndex(h => !h.followUp)); // Pi hands over Enter messages before Alt+Enter ones
				const held = acpHeld[next]!;
				if (held.plain && !idle && selected() && acpCalled && !piStopping(c) && !acpStopping) {
					// Typed while Pi was idle, it carries no key marker, and Pi throws on such a message in a live run: it goes again as an Enter message, so it reaches AGY at its next step.
					acpHeld.splice(next, 1);
					countKey("enter");
					const timer = setTimeout(() => { if (acpResend?.timer === timer) acpResend = undefined; }, RESEND_WAIT_MS);
					timer.unref?.();
					acpResend = { text: held.text, timer };
					held.resolve({ action: "handled" });
					try { pi.sendUserMessage(held.images?.length ? [{ type: "text", text: held.text }, ...held.images] : held.text, { deliverAs: "steer", expandPromptTemplates: true }); }
					catch { acpResend = undefined; }
					return;
				}
				if (held.plain ? !idle || acpStopping || acpRunOpen || (acpIdleRelease !== undefined && !acpCalled && Date.now() < acpIdleRelease) : selected() && piCannotTake(c)) return;
				// Hold the next message until this one's run starts: Pi still counts itself idle until then, so both would go out together.
				if (idle && selected()) acpIdleRelease = Date.now() + IDLE_RELEASE_WAIT_MS;
				acpHeld.splice(next, 1);
				if (!held.counted) countKey(held.followUp ? "followUp" : "enter");
				held.resolve();
			}
			catch { dropHeldInputs(); }
		}
		const countKey = (key: "enter" | "followUp") => {
			if (key === "followUp") acpFollow++; else acpEnter++;
			endCountInFlight();
			const until = Date.now() + COUNT_IN_FLIGHT_MS;
			acpCountInFlight = setInterval(() => { if (Date.now() >= until || (ctx && piHolds(ctx))) endCountInFlight(); }, COUNT_IN_FLIGHT_CHECK_MS);
			acpCountInFlight.unref?.();
		};
		const piHolds = (c: ExtensionContext) => { try { return typeof c.hasPendingMessages === "function" && c.hasPendingMessages(); } catch { return false; } };
		function watchHandOver(check: (() => void) | undefined) {
			acpHandOver = check;
			if (acpHandOverPoll) clearInterval(acpHandOverPoll);
			acpHandOverPoll = undefined;
			if (!check) return;
			acpHandOverPoll = setInterval(() => { if (acpEnter > 0) acpHandOver?.(); }, HANDOVER_POLL_MS);
			acpHandOverPoll.unref?.();
		}
		function dropCarried() {
			if (!acpCarried.size) return;
			acpCarried.clear();
			try { if (ctx?.mode === "tui") ctx.ui.setWidget("rbf-agy-activity", undefined); } catch { }
		}
		/** Esc in the moment between two messages: AGY stops. Without its reply in time it is retired, as after a cancel timeout. True when AGY replied to the stop, or no prompt was open, so no reply will come. */
		function stopReleasedTurn(o: AcpOwner): Promise<boolean> {
			acpStopping = true;
			return acpStop = (async () => {
				try {
					const outcome = await o.stopReleased(options.cancelGraceMs ?? 3000);
					if (outcome === "stopped" || outcome === "unanswered") { settleSubagents("unreported", o); return true; } // a reply settled its turn when it arrived
					if (outcome === "timeout" && o === acpOwner) {
						await retireAcp(o, false);
						notice(ACP_COPY.cancelTimeout);
					}
					return false;
				}
				catch { return false; /* a lost owner is retired by its own handler */ }
				finally { acpStopping = false; acpStop = undefined; dropCarried(); }
			})();
		}
		/** Looks again at a deferred wake: sends its marker once Pi is idle and no typed prompt is being checked, gives it up when it can no longer be shown. Runs every WAKE_RECHECK_MS while one waits, and when the hold times out. */
		function pumpWake() {
			const o = acpWakeDeferred;
			try {
				if (!o || !o.waking) { acpWakeDeferred = undefined; stopWakePoll(); return; }
				if (o !== acpOwner || !ctx || !selected() || ctx.sessionManager.getSessionId() !== acpPiSession) { acpWakeDeferred = undefined; stopWakePoll(); o.abandonWake(); return; }
				if (acpActive || acpInputHold || acpAwaiting || !ctx.isIdle()) return; // still busy: look again
				acpWakeDeferred = undefined; stopWakePoll();
				sendAcpWakeMarker(o);
			}
			catch { acpWakeDeferred = undefined; stopWakePoll(); o?.abandonWake(); }
		}
		function sendAcpWakeMarker(o: AcpOwner) {
			try { pi.sendMessage({ customType: AGY_WAKE_MARKER, content: ACP_COPY.woke, display: true }, { triggerTurn: true }); acpWakeMarkerOwner = o; }
			catch { o.abandonWake(); }
		}
		/**
		 * What a refusal record needs, taken from the saved chain: the chat this refused message belongs to, or nothing when it has no ACP chat or the chain does not hold.
		 * Read from disk at the moment of refusal (the user message is saved, the error answer is not yet), so a refusal that comes before any owner exists, such as a settings-file change after a reload, is recorded too.
		 */
		function acpRefusalBasis() {
			try {
				const sm = ctx!.sessionManager, user = [...branch()].reverse().find(e => e.type === "message" && e.message?.role === "user");
				if (!user) return undefined;
				const saved = readSavedSession(sm, realpathSync(ctx!.cwd)), next = selectAcpContinuation(saved, user.id, true), anchor = next?.anchor;
				if (!next || !anchor) return undefined;
				return {
					user,
					answerId: next.kind === "fork" || next.kind === "no-fork-point" ? next.answerId : null,
					anchor: { conversationId: anchor.conversation.id as string, completionId: (anchor.completion?.id ?? null) as string | null },
					// The chat's own settings hash, so a refusal for a changed file cannot make the chain read two hashes.
					tuple: { sessionId: saved.sessionId, sessionFile: saved.sessionFile, cwd: anchor.cwd, acpSessionId: anchor.acpSessionId, policyHash: anchor.policyHash !== undefined ? anchor.policyHash : policy?.hash ?? null },
				};
			}
			catch { return undefined; }
		}
		function acpStreamSimple(model: Model<any>, context: Context, streamOptions?: SimpleStreamOptions) {
			readCompactAt(model.id); redrawContextRow();
			const stream = createAssistantMessageEventStream();
			const message: AssistantMessage = { role: "assistant", api: AGY_API, provider: AGY_PROVIDER, model: model.id, content: [], usage: structuredClone(ZERO_USAGE), stopReason: "stop", timestamp: Math.max(Date.now(), lastMessageTimestamp + 1) };
			lastMessageTimestamp = message.timestamp;
			const reservation = Symbol("agy-acp-request");
			const wakeRun = acpWakeRun; // the run before_agent_start saw start from the wake marker; read once
			acpWakeRun = false;
			const callSession = ctx?.sessionManager.getSessionId(), callFile = ctx?.sessionManager.getSessionFile(), callCwd = ctx?.cwd;
			// Taken in the async body after a running compaction has finished: one that ended by retiring AGY moves `generation`, and this turn is not refused for that.
			let selectionAtStart = 0, epoch = 0;
			const capture = () => { selectionAtStart = acpSelectionGeneration; epoch = generation; };
			if (!compacting) capture();
			let finished = false, started = false, revoked = false, claimed = false, createdOwner = false, nativeAttempted = false, limitExceeded = false;
			let requestUser: { id: string; fingerprint: string } | undefined, requestBranch: string | undefined, used: AcpOwner | undefined;
			let answerBytes = 0;
			const currentScope = () => epoch === generation && ctx?.sessionManager.getSessionId() === callSession && ctx?.sessionManager.getSessionFile() === callFile && ctx?.cwd === callCwd;
			const branchIntact = () => {
				try { return currentScope() && selected() && sameAgyPolicy(policy, policyFile) && (!requestBranch || acpBranchFingerprint(branch()) === requestBranch); }
				catch { return false; }
			};
			const canPublish = () => {
				// Not currentModel === model: a selection made during this turn waits for the next send.
				try { return currentScope() && selected() && sameAgyPolicy(policy, policyFile) && !streamOptions?.signal?.aborted; }
				catch { return false; }
			};
			const live = () => canPublish() && (!requestBranch || acpBranchFingerprint(branch()) === requestBranch);
			const snap = () => ({ ...message, content: message.content.map(c => ({ ...c })) });
			const setChecking = (on: boolean) => {
				try {
					if (ctx?.mode !== "tui" || (!on && acpCheckingBy !== reservation)) return;
					acpCheckingBy = on ? reservation : undefined;
					ctx.ui.setWidget("rbf-agy-checking", on ? ["AGY — checking conversation"] : undefined);
				}
				catch { /* A display failure cannot change what was or was not sent. */ }
			};
			const startStream = () => {
				if (started) return;
				started = true;
				message.content = [];
				stream.push({ type: "start", partial: snap() });
			};
			const endBlock = (index: number) => {
				const block = message.content[index] as any;
				stream.push(block.type === "text" ? { type: "text_end", contentIndex: index, content: block.text, partial: snap() } : { type: "thinking_end", contentIndex: index, content: block.thinking, partial: snap() });
			};
			const chunk = (kind: "text" | "thinking", delta: string) => {
				if (finished || revoked || limitExceeded || !live()) return;
				answerBytes += Buffer.byteLength(delta);
				if (answerBytes > BOUNDS.MAX_FRAME_BYTES) { limitExceeded = true; return; }
				startStream();
				const last = message.content.at(-1) as any;
				if (!last || last.type !== kind) {
					if (last) endBlock(message.content.length - 1);
					message.content.push(kind === "text" ? { type: "text", text: "" } : { type: "thinking", thinking: "" });
					stream.push({ type: kind === "text" ? "text_start" : "thinking_start", contentIndex: message.content.length - 1, partial: snap() });
				}
				const block = message.content.at(-1) as any;
				if (kind === "text") block.text += delta; else block.thinking += delta;
				stream.push({ type: kind === "text" ? "text_delta" : "thinking_delta", contentIndex: message.content.length - 1, delta, partial: snap() });
			};
			const streamed = () => message.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
			// The streamed answer stays in the message content; this is only the error message under it.
			const incomplete = (reason: string) => streamed() ? "Incomplete AGY answer\n\n" + reason : reason;
			const finish = (text: string, error = false, aborted = false, doneReason: "stop" | "length" = "stop") => {
				if (finished) return;
				finished = true;
				message.stopReason = aborted ? "aborted" : error ? "error" : doneReason;
				if (error) {
					const clean = sanitizeDisplayText(text);
					message.errorMessage = revoked ? AGY_COPY.ended : clean;
					// Pi draws the error message itself ("Error: ..."), so a text block repeating it showed every refusal twice. The content keeps only what AGY streamed.
					if (!started) message.content = [];
					if (!nativeAttempted && callSession === ctx?.sessionManager.getSessionId()) {
						const basis = acpRefusalBasis();
						if (basis) acpRefusal = { fingerprint: fingerprint(message), abortedFingerprint: message.stopReason === "aborted" ? fingerprint({ ...message, errorMessage: undefined }) : undefined, userId: basis.user.id, userFingerprint: entryFingerprint(basis.user), epoch: generation, sid: callSession!, anchor: basis.anchor, answerId: basis.answerId, tuple: basis.tuple };
					}
					stream.push({ type: "error", reason: aborted ? "aborted" : "error", error: message });
				}
				else {
					// An empty answer is one literal empty text block; there is no placeholder text.
					if (!started) {
						startStream();
						message.content = [{ type: "text", text: "" }];
						stream.push({ type: "text_start", contentIndex: 0, partial: snap() });
					}
					else if (!message.content.length) message.content = [{ type: "text", text: "" }];
					endBlock(message.content.length - 1);
					stream.push({ type: "done", reason: doneReason, message });
				}
				stream.end();
			};
			const disclosure = async (o: AcpOwner | undefined) => {
				if (!o) return "";
				await retireAcp(o, false);
				const classification = (await o.close()).classification; // the same barrier retireAcp waited on
				return "\n" + (classification === "clean" || classification === "verified-interrupted" ? ACP_COPY.stopped : AGY_COPY.stopUnknown);
			};
			const revokeAnswer = (closeStream = true) => {
				revoked = true;
				if (closeStream) finish("", true);
			};
			const onAbort = () => {
				if (finished || nativeAttempted) return;
				void (async () => {
					if (createdOwner && used) await retireAcp(used, false);
					finish("AGY request cancelled before input. Your message was not sent.", true, true);
				})();
			};
			/**
			 * Lets AGY's turn go to the Enter message Pi holds, between two of AGY's steps: no dialog open or waiting, no reply unwritten, and this message not finished, stopped, over its limit or diverged.
			 * Pi then ends this message and hands the next one over, and its prompt takes the turn over.
			 */
			const handOver = (o: AcpOwner) => () => {
				const c = ctx;
				if (!c || acpEnter <= 0 || !piHolds(c)) return;
				if (finished || revoked || limitExceeded || streamOptions?.signal?.aborted || o.diverged) return;
				if ((acpQueue?.liveCount ?? 0) > 0 || acpQuestionsOpen > 0 || acpReplyWrites > 0 || !o.handOverReady()) return;
				o.release();
			};
			/**
			 * Maps AGY's frames for one turn: a tool call becomes the activity line and its saved record, a permission wait shows in the widget. `inputId` is the entry that owns the turn: the user's message for a prompt,
			 * the marker for a wake. `branchFp` is the branch the turn expects to find; each saved record moves it.
			 */
			const mapTurn = (m: { o: AcpOwner; sm: ExtensionContext["sessionManager"]; sid: string; cwd: string; inputId: string; branchFp: { get(): string; set(fp: string): void } }) => {
				const { o, sm, sid, cwd } = m;
				const activityBudget = newAgyActivityBudget();
				const liveTools = new Map<string, LiveTool>(acpCarried);
				acpCarried.clear();
				const waitingToolIds = new Set<string>();
				let lastWidgetKey = "";
				const refreshActivityWidget = () => {
					if (ctx?.mode !== "tui") return;
					let next: string[] | undefined;
					if (liveTools.size > 0) {
						const activeEntries = [...liveTools.values()];
						const active = [...activeEntries].reverse().find(t => t.status === "waiting") ?? activeEntries.at(-1)!;
						const cmd = typeof active.rawInput?.CommandLine === "string" && active.rawInput.CommandLine.trim() ? active.rawInput.CommandLine : undefined;
						const rawLabel = active.name === AGY_SUBAGENT_TOOL ? `Subagent · ${subagentName(active.rawInput)}` : sanitizeDisplayText(cmd ?? active.title ?? active.name).split("\n")[0]!.trim();
						const label = rawLabel || active.name;
						const stateText = active.status === "waiting" ? "waiting for approval" : active.status;
						next = [truncateToWidth(`${label} · ${stateText}`, 100, "…")];
					}
					const key = next ? next.join("\n") : "";
					if (key === lastWidgetKey) return;
					lastWidgetKey = key;
					try { ctx.ui.setWidget("rbf-agy-activity", next); } catch { }
				};
				const handleToolUpdate = (u: AcpToolUpdate, turn: number) => {
					const existing = liveTools.get(u.toolCallId);
					const rawInput = isRecord(u.rawInput) ? u.rawInput : isRecord(u.args) ? u.args : existing?.rawInput;
					const name = typeof u.name === "string" && u.name.trim() ? u.name.trim() : existing?.name ?? "tool";
					const kind = typeof u.kind === "string" && u.kind.trim() ? u.kind.trim() : existing?.kind ?? "other";
					const CommandLine = typeof rawInput?.CommandLine === "string" && rawInput.CommandLine.trim() ? rawInput.CommandLine : undefined;
					const title = typeof u.title === "string" && u.title.trim() ? u.title.trim() : CommandLine ?? existing?.title ?? name;
					if (u.sessionUpdate === "tool_call") {
						const status = waitingToolIds.has(u.toolCallId) || u.status === "pending" ? "waiting" : "starting";
						liveTools.set(u.toolCallId, { name, kind, title, ...(rawInput !== undefined ? { rawInput } : {}), status });
						refreshActivityWidget();
						if (name === AGY_SUBAGENT_TOOL) { try { subagents.sent(u.toolCallId, rawInput, Date.now(), o, turn); } catch { } }
						return;
					}
					if (u.status === "pending") {
						liveTools.set(u.toolCallId, { name, kind, title, ...(rawInput !== undefined ? { rawInput } : {}), status: "waiting" });
						refreshActivityWidget();
					} else if (u.status === "in_progress") {
						const status = waitingToolIds.has(u.toolCallId) ? "waiting" : "running";
						liveTools.set(u.toolCallId, { name, kind, title, ...(rawInput !== undefined ? { rawInput } : {}), status });
						refreshActivityWidget();
					} else if (u.status === "completed" || u.status === "failed") {
						liveTools.delete(u.toolCallId);
						refreshActivityWidget();
						if (u.status === "failed") { try { subagents.failed(u.toolCallId); } catch { } }
						let output: string | undefined;
						if (isRecord(u.rawOutput) && typeof u.rawOutput.output === "string") {
							output = u.rawOutput.output;
						} else if (Array.isArray(u.content)) {
							const parts: string[] = [];
							for (const c of u.content) {
								if (!isRecord(c)) continue;
								if (c.type === "content" && isRecord(c.content) && c.content.type === "text" && typeof c.content.text === "string") parts.push(c.content.text);
								else if (c.type === "text" && typeof c.text === "string") parts.push(c.text);
							}
							if (parts.length > 0) output = parts.join("");
						}
						const rawExit = isRecord(u.rawOutput) ? (u.rawOutput.exit_code ?? u.rawOutput.exitCode) : undefined;
						const exitCode = typeof rawExit === "number" && Number.isSafeInteger(rawExit) ? rawExit : undefined;
						const approval = acpQueue?.approvalForToolCall(u.toolCallId);
						try {
							const saved = recordAgyAcpActivity({
								piSessionId: sid,
								inputEntryId: m.inputId,
								acpSessionId: o.acpSessionId,
								toolCallId: u.toolCallId,
								name,
								kind,
								title,
								state: u.status,
								...(approval ? { approval } : {}),
								...(name === "run_command" && CommandLine !== undefined ? { command: CommandLine } : {}),
								...(rawInput !== undefined ? { parameters: rawInput } : {}),
								...(output !== undefined ? { output } : {}),
								...(exitCode !== undefined ? { exitCode } : {}),
							}, activityBudget, {
								assertCurrent() {
									if (!currentScope() || !selected() || !sameAgyPolicy(policy, policyFile) || acpOwner !== o || sm.getSessionId() !== sid || realpathSync(ctx!.cwd) !== cwd)
										throw new Error(AGY_HISTORY_FAILURE);
								},
								entries: branch,
								leafId: () => sm.getLeafId(),
								fingerprint: es => acpBranchFingerprint([...es]),
								expectedFingerprint: m.branchFp.get(),
								append: (type, data) => pi.appendEntry(type, data),
							});
							m.branchFp.set(saved.fingerprint);
						} catch {
							notice(AGY_HISTORY_FAILURE, "warning");
						}
					}
				};
				const turnCtx: AcpTurnContext = {
					owner: o,
					userId: m.inputId,
					getExpectedBranch: m.branchFp.get,
					setExpectedBranch: m.branchFp.set,
					addQuestionPart: part => {
						if (finished || revoked || limitExceeded || !live()) return false;
						const last = message.content.at(-1) as any;
						const ownBlock = last?.type === "text" && !drawsSameAfter(last.text, part);
						const text = (last?.type === "text" && !ownBlock ? partSeparator(last.text) : "") + part + "\n\n";
						if (answerBytes + Buffer.byteLength(text) > BOUNDS.MAX_FRAME_BYTES) return false;
						if (!ownBlock) { chunk("text", text); return true; }
						endBlock(message.content.length - 1);
						answerBytes += Buffer.byteLength(text);
						const block = { type: "text", text: "" };
						message.content.push(block as any);
						const index = message.content.length - 1;
						stream.push({ type: "text_start", contentIndex: index, partial: snap() });
						block.text = text;
						stream.push({ type: "text_delta", contentIndex: index, delta: text, partial: snap() });
						return true;
					},
					onToolWaiting: (toolCallId, waiting) => {
						if (waiting) waitingToolIds.add(toolCallId);
						else waitingToolIds.delete(toolCallId);
						const entry = liveTools.get(toolCallId);
						if (entry) {
							if (waiting) entry.status = "waiting";
							else {
								const stamp = acpQueue?.approvalForToolCall(toolCallId);
								if (!stamp || stamp.reply === "allow_once") entry.status = "running";
							}
							refreshActivityWidget();
						}
					},
				};
				return {
					turnCtx, handleToolUpdate,
					/** Clears the live-tool widget when the turn is over. */
					cleanup() {
						if (liveTools.size > 0 || lastWidgetKey !== "") {
							liveTools.clear();
							waitingToolIds.clear();
							refreshActivityWidget();
						}
					},
					/** At a handover: the line stays up, and the next message takes the tools still running. */
					carry() {
						for (const [id, tool] of liveTools) acpCarried.set(id, tool);
						liveTools.clear();
						waitingToolIds.clear();
					},
				};
			};

			/**
			 * A wake turn (Decisions 2026-11-22). AGY woke between turns, Pi saved the marker and started this run, and the owner holds what AGY said since. Nothing is sent to AGY: no `set_config_option`, no
			 * `session/prompt`. Pi saves `rbf-agy-acp-wake/v1` before anything streams, attaches, and the owner replays the held frames in order and then the live ones. The turn ends after AGY has been
			 * silent for 3 s with no approval dialog open, or, for a turn nobody took over whose prompt is still open, on that prompt's reply; an Enter message can take it over as it takes a prompt's turn over. Esc sends
			 * `session/cancel` and ends it as aborted. The completion that names the wake is written at turn_end, as for a prompt.
			 */
			const runWake = async (admission?: string) => {
				const o = acpOwner, markerOwner = acpWakeMarkerOwner;
				acpWakeMarkerOwner = undefined;
				// The wake's 15 s wait ran out before this run started, with a prompt still open, so Pi is stopping AGY: wait for that. Stopped, the run ends as a gone wake below; otherwise the owner was retired and the run is refused (`wakeRefused`).
				if (o && o === markerOwner && o.state === "released" && acpStop) await acpStop;
				// A marker this provider sent whose wake the owner then gave up on (its 15 s attach timer ran out first): AGY's frames are gone, so the run has nothing to show. It still saves the wake, so the chain holds.
				const gone = !!o && o === markerOwner && !o.waking && o.state === "idle";
				if (!o || (!o.waking && !gone) || acpActive || acpAwaiting) throw new Error(AGY_COPY.ended);
				const sm = ctx!.sessionManager;
				if (!sm.getSessionFile())
					throw new Error(NO_HISTORY);
				// A signal already aborted needs no early exit: attachWake sends AGY session/cancel and holds off the next wake, as Esc during the turn does, and the turn is saved as a cancelled wake.
				const entries = branch(), marker = [...entries].reverse().find(e => e.type === "custom_message" && e.customType === AGY_WAKE_MARKER);
				if (!marker || entries.slice(entries.indexOf(marker) + 1).some(e => e.type === "message" && (e.message?.role === "user" || e.message?.role === "assistant")))
					throw new Error(AGY_COPY.branch);
				used = o;
				claimed = true;
				acpActive = reservation;
				revokeAcpPublication = revokeAnswer;
				const cwd = realpathSync(ctx!.cwd), sid = sm.getSessionId();
				const next = selectAcpContinuation(readSavedSession(sm, cwd), marker.id, false, true), anchor = next?.kind === "resume" ? next.anchor : undefined; // RecoveryError: the chain does not hold, so nothing is saved for this wake
				if (!anchor || anchor.acpSessionId !== o.acpSessionId || (anchor.completion?.id ?? null) !== (acpAnchor?.completionId ?? null)) throw new Error(AGY_COPY.branch);
				// A reason to refuse that is not about the chain (the settings file changed, the host or the model no longer fits): the chain holds, so the wake is still saved and the run ends as a stopped wake below,
				// with AGY told to stop, instead of leaving an answer after the marker that no record covers and an owner still waking.
				let refusal = admission;
				try { checkPolicy(); } catch { refusal ??= ACP_COPY.wakeRefused; }
				const wake = appendEvidence(pi, sm, cwd, AGY_ACP_WAKE, { piSessionId: sid, acpSessionId: o.acpSessionId, markerEntryId: marker.id, previousCompletionId: acpAnchor?.completionId ?? null, prefixHash: historyFingerprint(branch()), startedAt: new Date().toISOString(), ...(o.agyVersion ? { agyVersion: o.agyVersion } : {}) });
				let expectedBranch = acpBranchFingerprint(branch());
				requestBranch = expectedBranch;
				nativeAttempted = true; // a wake is saved from here: a failure retires the owner, and a restart reads the wake as unknown
				const held = o.heldPair();
				if (held.model) message.model = held.model; // the pair AGY holds, which may not be what Pi has selected since
				const tuple = acpTuple(o, { model: held.model, effort: held.effort });
				const carried = [...acpCarried.keys()];
				const mapping = mapTurn({ o, sm, sid, cwd, inputId: marker.id, branchFp: { get: () => expectedBranch, set: fp => { expectedBranch = requestBranch = fp; } } });
				const turnCtx = mapping.turnCtx;
				acpTurn = turnCtx;
				// A refused run attaches with a signal that is already aborted, so attachWake does what Esc does: session/cancel, the holdoff, and the held requests answered for a stopped turn.
				const runSignal = refusal !== undefined && !gone ? AbortSignal.abort() : streamOptions?.signal;
				acpQueue?.beginTurn(marker.id, runSignal, undefined, carried);
				let result!: AcpWakeResult, failure: { error: unknown } | undefined;
				const check = handOver(o);
				if (refusal === undefined && !gone) watchHandOver(check);
				try {
					// A wake the owner had given up on has nothing to attach to: it ends as a stopped wake (Decisions 2026-11-23), as Esc before the claim does. AGY gets session/cancel and the holdoff, the chat continues.
					if (gone) { o.stopAbandonedWake(); result = { ended: "cancelled", diverged: false }; }
					else result = await o.attachWake({ text: delta => chunk("text", delta), thought: delta => chunk("thinking", delta), tool: mapping.handleToolUpdate }, { signal: runSignal, quietMs: options.wakeQuietMs ?? WAKE_QUIET_MS, cancelGraceMs: options.cancelGraceMs ?? 3000, busy: () => (acpQueue?.liveCount ?? 0) > 0 || acpQuestionsOpen > 0 });
				}
				catch (error) { failure = { error }; }
				finally { if (acpHandOver === check) watchHandOver(undefined); }
				try {
					acpQueue?.endTurn();
					// However the wake ended, the dialogs it closed write their replies, and their permission and question records are saved under the marker, only after the current tick. The answer, and a lost link's line,
					// must come after them, or the chain reads a record with no open turn. The turn stays open meanwhile, so each record moves the expected branch.
					await replyWritesDone();
				}
				finally {
					if (acpTurn === turnCtx) acpTurn = undefined;
					if (result?.ended === "released") mapping.carry(); else mapping.cleanup();
				}
				if (failure) {
					if (failure.error instanceof AcpCancelTimeoutError) {
						const tail = await disclosure(o);
						finish(incomplete(ACP_COPY.cancelTimeout + tail), true, false);
						return;
					}
					if (!(failure.error instanceof AcpLostError)) throw failure.error;
					const tail = await disclosure(o);
					finish(incomplete(limitExceeded ? "AGY response exceeded the supported output limit. The answer is incomplete." + tail : streamOptions?.signal?.aborted ? "AGY request cancelled." + tail : ACP_COPY.lost + tail), true, !!streamOptions?.signal?.aborted);
					return;
				}
				// AGY's reply to the wake's own prompt settled its turn when it arrived (`setTurnEndListener`), whenever it came. Whatever is still working when the wake ends has no stop reason of AGY's: a quiet end, an Esc nothing answered. A hand-over settles nothing.
				if (result.ended !== "released") settleSubagents("unreported", o);
				if (finished) return;
				if (result.diverged) {
					o.markIneligible();
					const tail = await disclosure(o);
					finish(ACP_COPY.diverged + tail, true);
					return;
				}
				if (limitExceeded) {
					o.markIneligible();
					const tail = await disclosure(o);
					finish(incomplete("AGY response exceeded the supported output limit. The answer is incomplete." + tail), true);
					return;
				}
				// A refused run has its reason (the settings file changed, say): `branchIntact` would call that a moved branch, so it does not look at a refusal.
				if (refusal === undefined && !branchIntact()) {
					const tail = await disclosure(o);
					finish(streamed() + "\n\n" + tail.trim());
					return;
				}
				const outcome: "stop" | "cancelled" = result.ended === "cancelled" ? "cancelled" : "stop";
				message.rawStopReason = result.ended === "quiet" ? "end_turn" : result.ended === "released" ? HANDED_OVER : "cancelled";
				if (result.messageId !== undefined) message.responseId = result.messageId;
				acpAwaiting = true;
				if (outcome === "stop") finish("", false, false, "stop");
				else if (gone) finish(ACP_COPY.wakeGone, true, true);
				else if (refusal !== undefined) finish(refusal, true, true);
				else {
					finish(incomplete("AGY request cancelled."), true, true);
					notice("AGY request cancelled.", "warning");
				}
				acpPending = { fingerprint: fingerprint(message), abortedFingerprint: message.stopReason === "aborted" ? fingerprint({ ...message, errorMessage: undefined }) : undefined, userId: marker.id, branchFingerprint: expectedBranch, dispatchId: wake.id, tuple, usage: structuredClone(message.usage), context: o.takeTurnCount(), epoch: generation, modelId: model.id, outcome, stopped: gone || refusal !== undefined };
			};

			void (async () => {
				try {
					if (compacting) {
						let stopWaiting = () => { };
						const aborted = new Promise<void>(resolve => { const signal = streamOptions?.signal; if (!signal) return; signal.addEventListener("abort", stopWaiting = () => resolve(), { once: true }); if (signal.aborted) resolve(); });
						await Promise.race([compacting, aborted]);
						streamOptions?.signal?.removeEventListener("abort", stopWaiting);
						capture();
						if (streamOptions?.signal?.aborted) throw new Error("AGY request cancelled before input. Your message was not sent.");
						if (shuttingDown || ctx?.sessionManager.getSessionId() !== callSession || ctx?.sessionManager.getSessionFile() !== callFile || ctx?.cwd !== callCwd) throw new Error(AGY_COPY.branch);
					}
					// A wake run that fails these is still Pi's own run of the marker: it ends as a stopped wake (runWake), not as a refusal of a message.
					let admission: string | undefined;
					try {
						hostAdmission();
						checkPolicy();
						if (!selected() || model.provider !== AGY_PROVIDER)
							throw new Error(AGY_COPY.unsupported);
					}
					catch (error) {
						if (!wakeRun) throw error;
						admission = ACP_COPY.wakeRefused;
					}
					if (wakeRun) { await runWake(admission); return; }
					// Only Pi calling the provider twice at once meets this.
					if (acpActive || acpAwaiting)
						throw new Error(AGY_COPY.busy);
					if (acpOwner && !acpOwner.takesPrompt)
						throw new Error(AGY_COPY.ended);
					// Pi offers an Alt+Enter message at the end of each of its turns, also when that turn let AGY's work go and nobody took it over, or AGY went on by itself just after it. AGY isn't done: sent now,
					// it would reach AGY mid-turn.
					if (acpOwner?.working && acpLastKey === "followUp")
						throw new Error(AGY_COPY.stillWorking);
					const sm = ctx!.sessionManager;
					if (!sm.getSessionFile())
						throw new Error(NO_HISTORY);
					const entries = branch(), latestUser = [...entries].reverse().find(e => e.type === "message" && e.message?.role === "user");
					if (!latestUser || typeof latestUser.id !== "string" || attempted.has(latestUser.id))
						throw new Error("AGY will not resend this user message. Your message was not sent. Submit a new task after /new.");
					requestUser = { id: latestUser.id, fingerprint: entryFingerprint(latestUser) };
					used = acpOwner;
					// On Pi 1.6.0 the saved order is the system message, then the user's (agent-session.js saves a changed system prompt first), but the context can also end with a system
					// message: agent.continue() declares a tool change after the last message (pi-agent-core agent-loop.js declareToolChanges). The message to send is the last user message.
					const prompt = userPrompt([...context.messages].reverse().find(m => m.role === "user"));
					if (!samePrompt(userPrompt(latestUser.message), prompt))
						throw new Error(AGY_COPY.branch);
					if (!prompt.text.trim() || Buffer.byteLength(prompt.text) > BOUNDS.MAX_PROMPT_BYTES)
						throw new Error("AGY needs nonempty text of at most 256 KiB. Your message was not sent.");
					checkImageLimits(prompt.images);
					const cwd = realpathSync(ctx!.cwd), sid = sm.getSessionId();
					let expectedBranch = acpBranchFingerprint(entries);
					const checkBranch = () => {
						if (!live() || sm.getSessionId() !== sid || realpathSync(ctx!.cwd) !== cwd || acpBranchFingerprint(branch()) !== expectedBranch)
							throw new Error(AGY_COPY.branch);
					};
					const selection = resolveAgySelection(model, streamOptions?.reasoning);
					const wanted: AcpSelection = { model: model.id, thought: selection.nativeEffort };
					const saved = readSavedSession(sm, cwd);
					if (streamOptions?.signal?.aborted)
						throw new Error("AGY request cancelled before input. Your message was not sent.");
					claimed = true;
					acpActive = reservation;
					revokeAcpPublication = revokeAnswer;
					streamOptions?.signal?.addEventListener("abort", onAbort, { once: true });
					setChecking(true);
					const first = /^\/(\S+)/.exec(prompt.text)?.[1];
					const { owner: o, acked } = await acquireAcpOwner({
						cwd, sid, entries, saved, newUserId: latestUser.id, wanted, live, signal: streamOptions?.signal, verify: checkBranch,
						started: child => { used = child; createdOwner = true; },
						recorded: () => { expectedBranch = acpBranchFingerprint(branch()); },
						beforePair: first === undefined ? undefined : async o => {
							const names = await o.commandList(2000);
							checkBranch();
							if (!names) throw new Error(retrySafe(([name]) => ACP_COPY.listMissing(name!), [sanitizeDisplayText(first).slice(0, 64)]));
							if (names.has(first)) throw new Error(retrySafe(([name]) => ACP_COPY.agyCommand(name!), [sanitizeDisplayText(first).slice(0, 64)]));
						},
					});
					used = o;
					// AGY can carry on by itself while the settings step runs.
					if (o.working && acpLastKey === "followUp")
						throw new Error(AGY_COPY.stillWorking);
					// AGY works on: the message goes to the model and effort AGY holds, and a new selection applies from the next turn AGY starts.
					if (o.working && acked.model) message.model = acked.model;
					// A newer selection while the pair was being checked cancels this send before anything is written.
					// First, because Pi saves a model_change entry for the selection, which also moves the branch.
					if (acpSelectionGeneration !== selectionAtStart) throw new Error(ACP_COPY.changeCancelled);
					checkBranch();
					checkPolicy();
					const blocks: AcpPromptBlock[] = [{ type: "text", text: prompt.text }, ...prompt.images];
					try { o.checkPromptSize(blocks); }
					catch (e) {
						// Images can't reach this: 30 MiB decoded is 40 MiB of base64, plus at most 1.5 MiB of escaped text, under the 42 MiB cap. Only text over the frame cap does.
						if (e instanceof AcpOversizeRequestError) throw new Error("AGY needs nonempty text of at most 256 KiB. Your message was not sent.");
						throw e;
					}
					const tuple = acpTuple(o, { model: acked.model, effort: acked.effort });
					const dispatch = appendEvidence(pi, sm, cwd, AGY_ACP_DISPATCH, { ...tuple, userId: latestUser.id, userFingerprint: entryFingerprint(latestUser), prefixHash: historyFingerprint(branch()), previousCompletionId: acpAnchor?.completionId ?? null, ...(o.agyVersion ? { agyVersion: o.agyVersion } : {}) });
					expectedBranch = acpBranchFingerprint(branch());
					checkBranch();
					requestBranch = expectedBranch;
					attempted.add(latestUser.id);
					nativeAttempted = true;
					setChecking(false);
					if (o.state === "idle") dropCarried();
					const carried = [...acpCarried.keys()];
					const mapping = mapTurn({ o, sm, sid, cwd, inputId: latestUser.id, branchFp: { get: () => expectedBranch, set: fp => { expectedBranch = requestBranch = fp; } } });
					const turnCtx = mapping.turnCtx;
					acpTurn = turnCtx;
					acpQueue?.beginTurn(latestUser.id, streamOptions?.signal, undefined, carried);
					// This message takes over a wake that was still waiting for its marker's run.
					if (acpWakeDeferred === o) { acpWakeDeferred = undefined; stopWakePoll(); }
					let result!: Awaited<ReturnType<typeof o.prompt>>, failure: { error: unknown } | undefined, refusedUpFront: string | undefined;
					const check = handOver(o);
					watchHandOver(check);
					try {
						result = await o.prompt(blocks, { text: delta => chunk("text", delta), thought: delta => chunk("thinking", delta), tool: mapping.handleToolUpdate }, { signal: streamOptions?.signal, cancelGraceMs: options.cancelGraceMs ?? 3000 });
					}
					catch (error) { failure = { error }; }
					finally { if (acpHandOver === check) watchHandOver(undefined); }
					try {
						acpQueue?.endTurn();
						// The dialogs the end closed write their replies, and their records are saved while the turn is open, before the reply's end and the completion that follows it.
						await replyWritesDone();
					}
					finally {
						if (acpTurn === turnCtx) acpTurn = undefined;
						if (o.state === "released") mapping.carry(); else mapping.cleanup();
					}
					// AGY refused the message (`-32602` from idle, or a refusal that left the turn it was to take over released): it ends as AGY's own refusals do, a completion with outcome refusal.
					if (failure && failure.error instanceof AcpRpcError && (isAcpUpFrontRefusal(failure.error) && o.state === "idle" || o.state === "released")) {
						result = { stopReason: "refusal", diverged: o.diverged, usage: undefined };
						refusedUpFront = agyRefusedLine(failure.error.wireMessage);
						failure = undefined;
					}
					if (failure) {
						if (failure.error instanceof AcpCancelTimeoutError) {
							const tail = await disclosure(o);
							finish(incomplete(ACP_COPY.cancelTimeout + tail), true, false);
							return;
						}
						if (!(failure.error instanceof AcpLostError)) throw failure.error;
						const tail = await disclosure(o);
						finish(incomplete(limitExceeded ? "AGY response exceeded the supported output limit. The answer is incomplete." + tail : streamOptions?.signal?.aborted ? "AGY request cancelled." + tail : ACP_COPY.lost + tail), true, !!streamOptions?.signal?.aborted);
						return;
					}
					// AGY's own word on how the turn ended, before any shutdown the checks below start: it settles the turn it closed and the ones before it, and what is still working after that has no stop reason of AGY's. A hand-over (`released`) is not an end, and nor is a message AGY refused (`o.state === "released"`: AGY's turn goes on, and an earlier reply to it settled its turn through `setTurnEndListener`). An Esc nothing answered is not a stop AGY confirmed.
					if (!result.released && o.state !== "released") {
						const reason = result.unconfirmed ? undefined : result.repliedWith ?? result.stopReason;
						if (reason !== undefined && result.turn !== undefined) settleSubagents(reason === "end_turn" ? "finished" : "stopped", o, result.turn);
						settleSubagents("unreported", o);
					}
					if (finished) return;
					if (result.diverged) {
						// AGY changed model or effort during the turn: the answer stays visible, but nothing saved will vouch for this turn. A message AGY refused says so first, with AGY's reason.
						o.markIneligible();
						const tail = await disclosure(o);
						finish((refusedUpFront ? refusedUpFront + "\n" : "") + ACP_COPY.diverged + tail, true);
						return;
					}
					if (limitExceeded) {
						o.markIneligible();
						const tail = await disclosure(o);
						finish(incomplete("AGY response exceeded the supported output limit. The answer is incomplete." + tail), true);
						return;
					}
					const mapped = ACP_DEFINITE_STOP_REASONS[result.stopReason];
					if (!mapped) {
						const tail = await disclosure(o);
						finish(incomplete(retrySafe(([reason]) => ACP_COPY.unsupportedStop(reason!), [sanitizeDisplayText(result.stopReason).slice(0, 40)]) + tail), true);
						return;
					}
					if (!branchIntact()) {
						const tail = await disclosure(o);
						finish(streamed() + "\n\n" + tail.trim());
						return;
					}
					if (result.usage) Object.assign(message.usage, { input: result.usage.input, output: result.usage.output, cacheRead: result.usage.cacheRead, cacheWrite: result.usage.cacheWrite, totalTokens: result.usage.totalTokens });
					const outcome: "stop" | "length" | "refusal" | "cancelled" =
						result.stopReason === "end_turn" ? "stop"
						: result.stopReason === "max_tokens" || result.stopReason === "max_turn_requests" ? "length"
						: result.stopReason === "refusal" ? "refusal"
						: "cancelled";
					message.rawStopReason = result.released ? HANDED_OVER : result.stopReason;
					if (result.messageId !== undefined) message.responseId = result.messageId;
					acpAwaiting = true;
					if (outcome === "stop" || outcome === "length") finish("", false, false, outcome);
					else if (outcome === "refusal") finish(incomplete(refusedUpFront ?? "AGY refused this request."), true, false);
					else {
						finish(incomplete("AGY request cancelled."), true, true);
						notice("AGY request cancelled.", "warning");
					}
					acpPending = { fingerprint: fingerprint(message), abortedFingerprint: message.stopReason === "aborted" ? fingerprint({ ...message, errorMessage: undefined }) : undefined, userId: latestUser.id, branchFingerprint: expectedBranch, dispatchId: dispatch.id, tuple, usage: structuredClone(message.usage), context: o.takeTurnCount(), epoch: generation, modelId: model.id, outcome };
				}
				catch (error) {
					// An error that is not one of the copies (an operating-system error from a write, say) reaches Pi's retry check as it is; writing it apart when it would match keeps Pi from resending.
					const baseText = retrySafe(([t]) => t!, [!nativeAttempted && streamOptions?.signal?.aborted
						? "AGY request cancelled before input. Your message was not sent."
						: error instanceof AcpLostError ? (nativeAttempted ? ACP_COPY.lost : ACP_COPY.lostBeforeSend)
						: error instanceof Error ? error.message : "AGY request failed."]);
					// A newer selection cancelled the change and AGY was lost too (acquireAcpOwner turns the loss into the lost-before-send copy): the table's "Cancel after the conversation was lost".
					const lostText = baseText === ACP_COPY.lostBeforeSend && !nativeAttempted && acpSelectionGeneration !== selectionAtStart ? ACP_COPY.changeCancelledLost : baseText;
					const text = lostText;
					// A refusal before the dispatch keeps a healthy owner: the conversation stays open and nothing was sent, and AGY's work on a released turn or a wake goes on. A wake run whose saved chain does not
					// hold is the exception: the owner retires, as it already did when the wake was still waiting.
					if (claimed && used && (nativeAttempted || (streamOptions?.signal?.aborted && createdOwner) || !selected() || ctx?.sessionManager.getSessionId() !== callSession || used !== acpOwner || !used.takesPrompt || (createdOwner && !acpAnchor) || text === AGY_COPY.branch || (wakeRun && error instanceof RecoveryError)))
						await retireAcp(used, false);
					// A changed settings file ends the conversation while AGY works, as a moved branch does.
					else if (!wakeRun && text === AGY_COPY.policy && acpOwner?.working) await retireAcp(acpOwner, false);
					// A wake run refused before its record (the branch moved, no session file, an owner that cannot take it) leaves the owner waking and AGY working: stop both as Esc would, or the next burst of AGY's starts
					// another wake every 15 s. An owner the lines above retired is stopped already, and a prompt that is running is never touched.
					if (wakeRun && !nativeAttempted && acpOwner && (acpActive === undefined || acpActive === reservation) && (acpOwner.waking || acpOwner.state === "idle")) { acpOwner.abandonWake(); acpOwner.stopAbandonedWake(); }
					// A wake run is Pi's own (Tom sent nothing): whatever refused it, the line says what happened to AGY's work and never that a message was not sent.
					finish(incomplete(wakeRun && text.includes("Your message was not sent") ? ACP_COPY.wakeRefused : text), true, !!streamOptions?.signal?.aborted);
				}
				finally {
					setChecking(false);
					streamOptions?.signal?.removeEventListener("abort", onAbort);
					if (acpActive === reservation) {
						acpActive = undefined;
						if (revokeAcpPublication === revokeAnswer) revokeAcpPublication = undefined;
					}
				}
			})().catch(() => finish("AGY provider failed. The task outcome may be unknown. No automatic retry is allowed.", true));
			return stream;
		}
		async function acpTurnEnd(event: { message: unknown }, c: ExtensionContext) {
			if (acpRefusal && acpRefusal.epoch === generation && c.sessionManager.getSessionId() === acpRefusal.sid) {
				const proof = acpRefusal;
				acpRefusal = undefined;
				const all = c.sessionManager.getBranch() as any[], i = all.findIndex(e => e.id === proof.userId), user = all[i];
				const after = all.slice(i + 1).filter(e => e.type === "message");
				if (i >= 0 && entryFingerprint(user) === proof.userFingerprint && after.length === 1 && matchesAcpMessage(after[0].message, proof.fingerprint, proof.abortedFingerprint) && matchesAcpMessage(event.message, proof.fingerprint, proof.abortedFingerprint)) {
					try {
						appendEvidence(pi, c.sessionManager, c.cwd, AGY_ACP_REFUSAL, { ...proof.tuple, conversationEntryId: proof.anchor.conversationId, completionId: proof.anchor.completionId, ...(proof.answerId ? { answerId: proof.answerId } : {}), userId: user.id, userFingerprint: entryFingerprint(user), assistantId: after[0].id, assistantFingerprint: entryFingerprint(after[0]), prefixHash: historyFingerprint(all) });
					} catch { await retireAcp(); notice(RECOVERY_COPY.checkpoint); }
				}
			}
			if (!acpPending || !acpAwaiting || c.sessionManager.getSessionId() !== acpPiSession)
				return;
			const pending = acpPending;
			// A stopped wake ran nothing under the settings file (that is often why it was stopped), so a changed file does not stop its completion from being written.
			if (pending.epoch !== generation || (!pending.stopped && !sameAgyPolicy(policy, policyFile))) {
				await retireAcp(); notice(RECOVERY_COPY.checkpoint); return;
			}
			if (!matchesAcpMessage(event.message, pending.fingerprint, pending.abortedFingerprint))
				return;
			const all = branch(), user = all.findIndex(e => e.id === pending.userId), chat = all.slice(user + 1).filter(e => e.type === "message");
			const turnAnswer = chat[0], answer = turnAnswer?.message?.role === "assistant" ? turnAnswer : undefined;
			const assistantIndex = answer ? all.indexOf(answer) : -1;
			const isBetweenTurnAcp = (e: any) =>
				e?.type === "custom"
				&& (e.customType === AGY_ACP_PERMISSION || e.customType === AGY_ACP_QUESTION)
				&& e.data?.inputEntryId === null
				&& e.data?.acpSessionId === pending.tuple.acpSessionId
				&& (e.data.piSessionId === undefined || e.data.piSessionId === acpPiSession);
			const trailingOk = assistantIndex >= 0 && all.slice(assistantIndex + 1).every(e => isAcpPassive(e) || isBetweenTurnAcp(e));
			if (user < 0 || !answer || chat.length !== 1 || !trailingOk || !matchesAcpMessage(answer.message, pending.fingerprint, pending.abortedFingerprint) || acpBranchFingerprint(all.slice(0, assistantIndex)) !== pending.branchFingerprint) {
				await retireAcp();
				notice(AGY_COPY.branch);
				return;
			}
			try {
				const data = { ...pending.tuple, dispatchId: pending.dispatchId, assistantId: answer.id, assistantFingerprint: entryFingerprint(answer), prefixHash: historyFingerprint(branch()), usage: pending.usage, ...(pending.context ? { context: pending.context } : {}), outcome: pending.outcome };
				const entry = appendEvidence(pi, c.sessionManager, c.cwd, AGY_ACP_COMPLETION, data);
				acpAnchor = { conversationId: acpAnchor!.conversationId, completionId: entry.id };
				acpSavedCount = pending.context ?? null;
				redrawContextRow();
			} catch {
				await retireAcp();
				notice(RECOVERY_COPY.checkpoint);
				return;
			}
			acpPending = undefined;
			acpAwaiting = false;
		}
		/** A turn that ends at once with Pi's error line: nothing is sent, nothing is started and nothing is saved but Pi's own error entry. */
		function refusalStream(model: Model<any>, text: string) {
			const stream = createAssistantMessageEventStream();
			const message: AssistantMessage = { role: "assistant", api: AGY_API, provider: AGY_PROVIDER, model: model.id, content: [], usage: structuredClone(ZERO_USAGE), stopReason: "error", errorMessage: text, timestamp: Math.max(Date.now(), lastMessageTimestamp + 1) };
			lastMessageTimestamp = message.timestamp;
			queueMicrotask(() => { stream.push({ type: "error", reason: "error", error: message }); stream.end(); });
			return stream;
		}
		// A session with a CLI record (or a legacy AGY tool call) on any branch is a CLI-born chat: refused first, before any other check. Every other session is an ACP chat.
		// The CLI route that wrote those records is deleted (Decisions 2026-11-22); this test is all that is left of it.
		function streamSimple(model: Model<any>, context: Context, streamOptions?: SimpleStreamOptions) {
			acpCalled = true; acpCallSignal = streamOptions?.signal; acpIdleRelease = undefined;
			let cliBorn = false, readable = ctx !== undefined;
			try { cliBorn = readable && cliPriorUse(); } catch { readable = false; /* Unreadable history: refuse rather than start AGY with no context. */ }
			if (!readable) return refusalStream(model, AGY_COPY.branch);
			return cliBorn ? refusalStream(model, CLI_BORN_COPY) : acpStreamSimple(model, context, streamOptions);
		}
		/** Run a compaction on the model and effort of the branch's last AGY turn, whatever Pi has selected since. */
		function lastPair(): AcpSelection | undefined {
			const record = [...branch()].reverse().find(e => e.type === "custom" && (e.customType === AGY_ACP_DISPATCH || e.customType === AGY_ACP_COMPLETION) && typeof e.data?.model === "string");
			return record ? { model: record.data.model, ...(typeof record.data.effort === "string" ? { thought: record.data.effort } : {}) } : undefined;
		}
		/**
		 * `/compact` in an AGY chat: sends AGY its own `/compact` as a turn Pi never shows (14_design-technical-system.md, "Flow through the system"). Every ending is a line.
		 * The open box holds the editor, so no message, `/tree` or `/new` can start mid-compaction.
		 */
		async function runCompact(editor: any, rawText: string): Promise<void> {
			const c = ctx;
			if (!c || c.mode !== "tui") return;
			const lineOf = (error: unknown) => error instanceof CompactLine ? error.message : compactRefusalLine(error instanceof Error ? error.message : "AGY request failed.");
			if (rawText.trim() !== "/compact") return notice(COMPACT_COPY.instructions);
			if (!c.isIdle() || piHolds(c) || acpHeld.length > 0 || acpActive || acpAwaiting || (acpOwner && COMPACT_BUSY_STATES.has(acpOwner.state)) || acpWakeDeferred) return notice(COMPACT_COPY.busy);
			const sm = c.sessionManager, epoch = generation, selectionAtStart = acpSelectionGeneration;
			let pair: AcpSelection;
			try {
				// The message path's own gates, in its order (`streamSimple` and `acpStreamSimple`): each throws the reason a message would get.
				let cliBorn: boolean;
				try { cliBorn = cliPriorUse(); } catch { throw new Error(AGY_COPY.branch); }
				if (cliBorn) throw new Error(CLI_BORN_COPY);
				hostAdmission(); checkPolicy();
				if (!selected()) throw new Error(AGY_COPY.unsupported);
				if (acpOwner && !acpOwner.takesPrompt) throw new Error(AGY_COPY.ended);
				if (!sm.getSessionFile()) throw new Error(NO_HISTORY);
				const last = lastPair();
				if (!last) throw new CompactLine(COMPACT_COPY.noContext);
				pair = last;
			}
			catch (error) { return notice(lineOf(error)); }
			const reservation = Symbol("agy-compaction"), esc = new AbortController();
			let created: AcpOwner | undefined, recordLanded = false, moved = false;
			let compactionOver!: () => void;
			const mine = compacting = new Promise<void>(resolve => { compactionOver = resolve; });
			let closeBox: (() => void) | undefined, line: { text: string; kind: "info" | "warning" } | undefined, sent = false;
			try {
				const cwd = realpathSync(c.cwd), sid = sm.getSessionId(), file = sm.getSessionFile();
				const saved = readSavedSession(sm, cwd);
				let expectedBranch = acpBranchFingerprint(branch());
				const live = () => !esc.signal.aborted && epoch === generation && ctx?.sessionManager.getSessionId() === sid && ctx.sessionManager.getSessionFile() === file && ctx.cwd === c.cwd && selected() && sameAgyPolicy(policy, policyFile) && acpSelectionGeneration === selectionAtStart;
				const idsAtStart = branch().map(e => e.id);
				// A message another extension sent during the start extends the branch as it was: that is a busy chat. Anything else is a branch that moved, and an AGY started for the old one is not kept.
				const checkBranch = () => {
					if (!live() || realpathSync(ctx!.cwd) !== cwd) {
						// Only the chat itself changing means a moved branch: Esc, another model or effort, or a changed settings file leave the AGY as it was.
						moved = epoch !== generation || ctx?.sessionManager.getSessionId() !== sid || ctx.sessionManager.getSessionFile() !== file || ctx.cwd !== c.cwd || realpathSync(ctx.cwd) !== cwd || !selected();
						throw new Error(AGY_COPY.branch);
					}
					if (acpBranchFingerprint(branch()) === expectedBranch) return;
					const now = branch();
					if (idsAtStart.every((id, i) => now[i]?.id === id)) throw new CompactLine(COMPACT_COPY.busy);
					moved = true; throw new Error(AGY_COPY.branch);
				};
				editor.setText?.("");
				acpActive = reservation;
				void c.ui.custom<void>((tui, theme, _keys, done) => {
					const loader = new BorderedLoader(tui, theme, COMPACT_COPY.progress);
					loader.onAbort = () => esc.abort();
					closeBox = () => done();
					return loader;
				}).catch(() => { });
				const { owner: o } = await acquireAcpOwner({
					cwd, sid, entries: branch(), saved, newUserId: "", wanted: pair, live, signal: esc.signal, verify: checkBranch, compaction: true,
					started: (child, resumed) => { created = child; recordLanded = resumed; },
					recorded: () => { recordLanded = true; expectedBranch = acpBranchFingerprint(branch()); },
					beforePair: async o => {
						const names = await o.commandList(2000);
						checkBranch();
						if (!names) throw new Error(ACP_COPY.listMissing("compact"));
						if (!names.has("compact")) throw new CompactLine(COMPACT_COPY.noCompact);
					},
				});
				// AGY can start a turn of its own until the send: a send now would take that turn over (`prompt()` from `released`). Nothing awaits between this check and the send.
				checkBranch();
				if (!c.isIdle() || o.state !== "idle" || o.working || acpWakeDeferred) throw new CompactLine(COMPACT_COPY.busy);
				appendEvidence(pi, sm, cwd, AGY_COMPACTION, { acpSessionId: o.acpSessionId });
				o.forgetCounts(); workOutSavedCount();
				sent = true;
				const said: string[] = [];
				let toolFrame = false, result: Awaited<ReturnType<typeof o.prompt>> | undefined, failure: unknown;
				try { result = await o.prompt([{ type: "text", text: "/compact" }], { text: d => { said.push(d); }, thought: () => { }, tool: () => { toolFrame = true; } }, { signal: esc.signal, cancelGraceMs: options.cancelGraceMs ?? 3000, compaction: true }); }
				catch (error) { failure = error; }
				const words = agyWords(said.join(""));
				let other = false;
				if (failure) {
					if (failure instanceof AcpRpcError && isAcpUpFrontRefusal(failure) && o.state === "idle") {
						const reason = agyWords(failure.wireMessage);
						line = { text: reason ? COMPACT_COPY.refused(reason) : COMPACT_COPY.refusedNoReason, kind: "warning" };
					}
					else other = true;
				}
				else if (result!.diverged) { o.markIneligible(); other = true; }
				else if (toolFrame || result!.unconfirmed || result!.released) other = true;
				else if (result!.stopReason === "cancelled") line = { text: COMPACT_COPY.stopped, kind: "info" };
				else if (result!.stopReason !== "end_turn") other = true;
				else line = words ? { text: COMPACT_COPY.unconfirmed(words), kind: "warning" } : { text: COMPACT_COPY.compacted, kind: "info" };
				if (other) {
					const complete = await retireAcp(o, false).catch(() => false);
					if (complete && !seal.owner && acpOwner === o) forgetAcp();
					line = { text: complete && !seal.owner ? COMPACT_COPY.otherEnding : COMPACT_COPY.otherEndingRestart, kind: "warning" };
				}
			}
			catch (error) {
				line = esc.signal.aborted && !sent && !isSealed() ? { text: COMPACT_COPY.cancelled, kind: "info" } : { text: lineOf(error), kind: "warning" };
				// Leaving with nothing sent: an AGY that still takes a prompt and has its conversation record stays for the next message. One that was lost, or that this compaction started and has no record or was started for a branch the chat has left, would be
				// an AGY the saved chat knows nothing about, as the message path retires it too.
				const kept = acpOwner;
				if (!sent && kept && (!kept.takesPrompt || (created === kept && (!recordLanded || moved)))) {
					const complete = await retireAcp(kept, false).catch(() => false);
					if (complete && !seal.owner && acpOwner === kept) forgetAcp();
				}
			}
			finally {
				closeBox?.();
				if (acpActive === reservation) acpActive = undefined;
				if (compacting === mine) compacting = undefined;
				compactionOver();
				// A session that is closing says nothing: its chat reopens with the count unknown, as the record was saved before the send.
				if (line && !shuttingDown) notice(line.text, line.kind);
			}
		}
		pi.registerFlag("agy-settings", { description: "Explicit user-owned AGY session-settings JSON file", type: "string" });
		pi.registerProvider(AGY_PROVIDER, { api: AGY_API, baseUrl: "stdio://agy", apiKey: "agy-native-cli", models: [], refreshModels, streamSimple });
		const compactDispatcher = { shouldIntercept: () => ctx?.mode === "tui" && selected(), dispatch: (editor: any, text: string) => runCompact(editor, text) };
		installAgyCompactSubmitInterceptor();
		(Editor as any)[AGY_COMPACT_DISPATCHER_KEY] = compactDispatcher;
		function forgetAcp() { acpOwner = undefined; acpQueue = undefined; acpTurn = undefined; acpAnchor = undefined; acpPending = undefined; acpRefusal = undefined; acpAwaiting = false; acpPiSession = ""; acpWakeRun = false; acpWakeDeferred = undefined; acpWakeMarkerOwner = undefined; releaseInputHold(); stopWakePoll(); }
		pi.on("session_start", async (_event, c) => {
			shuttingDown = false;
			if (acpPiSession && acpPiSession !== c.sessionManager.getSessionId() && acpOwner)
				await retireAcp();
			ctx = c;
			currentModel = c.model;
			subagents.clear();
			acpChallenge = undefined;
			setChallengeWidget(c, undefined);
			if (!seal.owner || (acpPiSession && acpPiSession !== c.sessionManager.getSessionId())) {
				attempted.clear();
				forgetAcp();
			}
			dropHeldInputs(); acpCalled = false; acpRunOpen = false; acpLeavingUntil = 0; acpCallSignal = undefined; acpIdleRelease = undefined;
			acpEnter = 0; acpFollow = 0; endCountInFlight(); acpLastKey = "enter"; acpStopping = false; dropCarried(); watchHandOver(undefined);
			if (acpResend) { clearTimeout(acpResend.timer); acpResend = undefined; }
			policyFile = pi.getFlag("agy-settings");
			try {
				policy = readAgyPolicy(policyFile);
				policyError = undefined;
			}
			catch (e) {
				policyError = (e as Error).message;
			}
			present();
			readCompactAt(currentModel?.provider === AGY_PROVIDER ? currentModel.id : undefined);
			workOutSavedCount();
		});
		pi.on("model_select", async (event, c) => {
			ctx = c;
			const previous = currentModel;
			currentModel = event.model;
			// A selection waits for the next send; only leaving AGY stops the child.
			if (previous?.provider !== event.model.provider || previous?.id !== event.model.id) acpSelectionGeneration++;
			if (acpOwner && acpOwner.state !== "retired" && event.model.provider !== AGY_PROVIDER) await retireAcp();
			present();
			if (event.model.provider === AGY_PROVIDER) { readCompactAt(event.model.id); redrawContextRow(); }
			if (previous?.provider !== AGY_PROVIDER && event.model.provider === AGY_PROVIDER) workOutSavedCount();
		});
		pi.on("thinking_level_select", async (event) => {
			if (event.level === event.previousLevel) return;
			acpSelectionGeneration++;
		});
		// Pi 1.6.0 events the 0.85.1 types this repo builds against predate: `before_agent_start` carries `messageType` ("custom" for a run started by pi.sendMessage), and `agent_settled` fires once Pi is idle.
		const onPiEvent = pi.on.bind(pi) as unknown as (name: string, handler: (event: any, c: ExtensionContext) => unknown) => void;
		onPiEvent("before_agent_start", async event => {
			acpWakeRun = event?.messageType === "custom" && event.message?.customType === AGY_WAKE_MARKER;
			releaseInputHold(); // a run exists now, so Pi is no longer idle; a deferred wake goes out when it settles
		});
		// An idle Pi is about to check the prompt Tom typed: hold wakes until that prompt's run starts or INPUT_HOLD_MS passes. A prompt that never becomes a run (another extension handles it) is covered by the timeout.
		onPiEvent("input", async (event, c) => {
			ctx = c;
			const typed = event.source === "interactive" || event.source === "rpc";
			const resend = event.source === "extension" && acpResend?.text === event.text ? acpResend : undefined;
			if (resend) { clearTimeout(resend.timer); acpResend = undefined; }
			// Esc ended the run it was sent again for: it goes back to the editor, as a message held then does.
			if (resend?.stopped) {
				acpEnter = Math.max(0, acpEnter - 1);
				toEditor(c, event.text);
				return { action: "handled" };
			}
			if (typed && !piHolds(c) && !acpCountInFlight) { acpEnter = 0; acpFollow = 0; }
			// A held message is counted when the hold lets it go; an extension's message never is, and a re-sent one was counted when it was let go.
			let counted = !typed;
			try {
				if ((!resend && acpHeld.length) || (selected() && piCannotTake(c))) {
					counted = true;
					const result = await new Promise<{ action: "handled" } | undefined>(resolve => {
						// A re-sent message that can't go yet goes back to the front, as typed before the rest.
						const held: HeldInput = resend ? { text: event.text, images: event.images, afterEsc: false, plain: false, followUp: false, counted: true, resolve } : { text: event.text, images: event.images, afterEsc: piStopping(c), plain: event.streamingBehavior === undefined, followUp: event.streamingBehavior === "followUp", resolve };
						if (resend) acpHeld.unshift(held); else acpHeld.push(held);
						acpHeldPoll ??= setInterval(pumpHeldInputs, HELD_RECHECK_MS);
						acpHeldPoll.unref?.();
					});
					if (result) return result;
				}
			}
			catch { }
			if (!counted) countKey(event.streamingBehavior === "followUp" ? "followUp" : "enter");
			try {
				if (!acpOwner || !c.isIdle()) return;
				releaseInputHold();
				acpInputHold = setTimeout(() => { acpInputHold = undefined; pumpWake(); }, INPUT_HOLD_MS);
				acpInputHold.unref?.();
			}
			catch { /* The hold is a courtesy to Tom's prompt; without it the old race is back, nothing else changes. */ }
		});
		pi.on("agent_start", async () => { acpRunOpen = true; });
		onPiEvent("message_start", async event => {
			if (event?.message?.role !== "user") return;
			if (acpEnter > 0) { acpEnter--; acpLastKey = "enter"; }
			else if (acpFollow > 0) { acpFollow--; acpLastKey = "followUp"; }
			else acpLastKey = "enter";
		});
		// After an error Pi can start its loop again in the same run, and joins what is typed before that loop's first call into it, as at the start of a run.
		pi.on("agent_end", async () => { acpCalled = false; });
		onPiEvent("agent_settled", async (event, c) => {
			ctx = c;
			const aborted = event?.aborted === true;
			// AGY's turn was let go and no message took it over (Alt+Up in the gap, or the message was refused): Esc stops it, and otherwise Pi shows it and stays busy until AGY ends it. A message still held takes it over.
			const left = acpOwner?.state === "released" ? acpOwner : undefined;
			if (left && aborted) void stopReleasedTurn(left);
			else if (left && !acpHeld.length) left.showReleased();
			if (aborted || !(acpOwner?.state === "released" || acpOwner?.waking)) settleChallenge(aborted, c);
			// Hand messages back here too: Esc while a run is starting ends it as soon as its start hooks return, faster than pumpHeldInputs looks.
			if (event?.aborted === true) handBackHeldInputs(c);
			if (aborted && acpResend) acpResend.stopped = true; // still in a slower input handler: handed back when it reaches this file's, if within RESEND_WAIT_MS of the re-send; past that it is lost or reaches AGY, by timing
			for (const held of acpHeld) held.afterEsc = false;
			acpCalled = false; acpRunOpen = false; acpCallSignal = undefined; acpIdleRelease = undefined;
			acpWakeRun = false;
			const o = acpWakeDeferred;
			if (!o || !o.waking) { acpWakeDeferred = undefined; stopWakePoll(); return; }
			if (o !== acpOwner || !selected() || c.sessionManager.getSessionId() !== acpPiSession || acpAwaiting) { acpWakeDeferred = undefined; stopWakePoll(); o.abandonWake(); return; }
			if (acpActive || acpInputHold) return; // Tom's next prompt is being checked: the hold's end or the next poll sends it
			acpWakeDeferred = undefined; stopWakePoll();
			sendAcpWakeMarker(o);
		});
		// Write the completion here, not at agent_end: Pi hands over the next queued message between the two.
		pi.on("turn_end", async (event, c) => {
			ctx = c;
			await acpTurnEnd(event, c);
		});
		pi.on("session_tree", async (event, c) => {
			ctx = c;
			if (event.newLeafId !== event.oldLeafId && acpOwner && acpOwner.state !== "retired")
				await retireAcp();
			// Forget a retired AGY once its stop is confirmed (no `seal.owner`), so the next message resumes or forks from this branch. While the stop is unconfirmed, the chat stays ended until Pi restarts, as after a lost AGY.
			if (event.newLeafId !== event.oldLeafId && acpOwner?.state === "retired" && !seal.owner && !acpActive)
				forgetAcp();
			workOutSavedCount();
		});
		pi.on("session_before_tree", async (event) => selected() && event.preparation.userWantsSummary ? { summary: { summary: "AGY branch summaries are unavailable; no native input was sent." } } : {});
		pi.on("session_before_compact", async () => selected() ? { cancel: true } : {});
		pi.on("session_before_switch", leaveChat);
		pi.on("session_before_fork", async (_event, c) => {
			if (!acpHeld.length) return leaveChat();
			// Refuse: after a fork or a clone Pi overwrites the editor, and the message with it.
			handBackHeldInputs(c, true);
			c.ui.notify("Your waiting message is back in the editor, not sent. Nothing was forked: send it or clear it, then try again.", "warning");
			return { cancel: true };
		});
		pi.on("session_shutdown", async (event, c) => {
			shuttingDown = true;
			if ((Editor as any)[AGY_COMPACT_DISPATCHER_KEY] === compactDispatcher) delete (Editor as any)[AGY_COMPACT_DISPATCHER_KEY];
			listClose?.();
			if (event.reason !== "quit") handBackHeldInputs(c, true);
			dropHeldInputs();
			await retireAcp();
			// Signal-triggered quit emits cleanup before stopping TUI. Keep the truthful
			// projection for its final frame; this process exits and cannot select another provider.
			if (event.reason !== "quit") {
				clearActivity();
				ui?.dispose();
				ui = undefined;
				uiInputOff?.();
				uiInputOff = undefined;
			}
		});
	};
}
export default createRbfAgy();
