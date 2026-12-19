// Local consistency evidence for ACP turns: the saved branch read back from disk, and the chain of AGY records on it. This is not native head
// verification or a cross-process lease: one Pi process must be the sole writer.
import { createHash } from "node:crypto";
import { AGY_PROVIDER, canFork } from "./agy-native.js";
import { constants, openSync, closeSync, fstatSync, lstatSync, readSync, fsyncSync, realpathSync } from "node:fs";

// The record types the deleted CLI route wrote. Nothing reads or writes them any more; the names stay so a session that holds one is recognised as CLI-born and refused (ER9). `rbf-agy-conversation/v1` is AGY_PROVENANCE in rbf-agy.ts.
export const AGY_DISPATCH = "rbf-agy-dispatch/v1";
export const AGY_COMPLETION = "rbf-agy-completion/v1";
export const AGY_REFUSAL = "rbf-agy-refusal/v1";
// ACP-route records (#pi-21.3), named by route, not version.
export const AGY_ACP_CONVERSATION = "rbf-agy-acp-conversation/v1";
export const AGY_ACP_DISPATCH = "rbf-agy-acp-dispatch/v1";
export const AGY_ACP_COMPLETION = "rbf-agy-acp-completion/v1";
export const AGY_ACP_REFUSAL = "rbf-agy-acp-refusal/v1";
// A wake turn (AGY woke by itself between turns). Plays the dispatch's part in the chain; the marker line that starts the turn is a custom_message entry.
export const AGY_ACP_WAKE = "rbf-agy-acp-wake/v1";
// Written by the commands-in-history and approvals tasks; the recovery chain already accepts them where the design lets them sit.
export const AGY_ACP_ACTIVITY = "rbf-agy-acp-activity/v1";
export const AGY_ACP_PERMISSION = "rbf-agy-acp-permission/v1";
export const AGY_ACP_QUESTION = "rbf-agy-acp-question/v1";
/** Saved just before `/compact` is sent to AGY (#pi-21.11): from here on, the count saved before it no longer holds. Named outside `rbf-agy-` on purpose, so `isForeignEntry` skips it here and in every earlier release; a record under the family's name would make an older release refuse the chat. */
export const AGY_COMPACTION = "pi-rbf-agy-compaction/v1";
export const RECOVERY_COPY = {
	missing: "This AGY conversation has no verified recovery checkpoint. Your message was not sent. Use /new to start a new conversation.",
	mismatch: "AGY history no longer matches this Pi branch. Your message was not sent. Use /new to start a new conversation.",
	unknown: "Earlier AGY work has an unknown outcome. Your message was not sent. Check any changes and running commands before starting new work with /new.",
	unavailable: "AGY recovery could not be verified. Your message was not sent. Check native AGY availability, then send again.",
	cancelled: "AGY recovery was cancelled. Your message was not sent.",
	checkpoint: "AGY recovery checkpoint could not be confirmed. The answer is visible, but recovery may be unavailable after restart.",
	tooLarge: "This chat's Pi session is over 64 MB, more than pi-rbf can check. Your message was not sent. Use /new to start a new conversation.",
} as const;
export class RecoveryError extends Error {
	constructor(readonly kind: "missing" | "mismatch" | "unknown" | "unavailable" | "tooLarge") { super(RECOVERY_COPY[kind]); }
}
interface SessionView {
	getSessionId(): string; getSessionFile(): string | undefined;
	getLeafId(): string | null; getBranch(): readonly any[];
}
export interface SavedSession {
	all: any[]; branch: any[]; sessionId: string; sessionFile: string; cwd: string;
}
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function fingerprint(message: any): string {
	return hash([message?.role, message?.provider, message?.api, message?.model, message?.timestamp, message?.stopReason, message?.content, message?.usage, message?.errorMessage]);
}
// The branch check hashes every entry on every streamed chunk, and an entry with images holds megabytes of base64. Pi's getBranch returns the same stored entry objects each call, so each is hashed once.
// Correct only while nothing edits a saved entry in place; a copy read back from the session file is a new object and is hashed again.
const entryHashes = new WeakMap<object, string>();
export function entryFingerprint(entry: any): string {
	if (entry === null || typeof entry !== "object") return hash(entry);
	let value = entryHashes.get(entry);
	if (value === undefined) entryHashes.set(entry, value = hash(entry));
	return value;
}
export function branchFingerprint(entries: readonly any[]): string { return hash(entries.map(entryFingerprint)); }
/** Another extension's plain custom entry. Pi never sends these to the model, so AGY's history checks skip them. */
export function isForeignEntry(entry: any): boolean { return entry?.type === "custom" && !/^rbf-agy-/.test(typeof entry.customType === "string" ? entry.customType : ""); }
/** The branch as AGY's history checks see it: without other extensions' plain custom entries. */
export function historyFingerprint(entries: readonly any[]): string { return branchFingerprint(entries.filter(e => !isForeignEntry(e))); }
const mismatch = (): never => { throw new RecoveryError("mismatch"); };
const isString = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const digest = (v: unknown) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
/** What a user message that was sent to AGY may hold: text and image blocks. `userPrompt` (rbf-agy.ts) refuses anything else before sending, so a saved chain holding another block was never sent. */
export function isSendableContent(content: unknown): boolean {
	return typeof content === "string" || (Array.isArray(content) && content.every((c: any) => (c?.type === "text" && typeof c.text === "string") || (c?.type === "image" && typeof c.mimeType === "string" && typeof c.data === "string")));
}
const sentContent = (e: any) => isSendableContent(e?.message?.content);

// Sends, wakes and refusal bases read the session up to 64 MiB. Only `appendEvidence` reads to 66 MiB: those 2 MiB are headroom shared by a turn's answer, refusal and activity records, so a turn that began under the limit can still save them.
// Past the headroom `appendEvidence` refuses with `tooLarge`.
const MIB = 1024 * 1024, READ_LIMIT = 64 * MIB, TURN_READ_LIMIT = 66 * MIB;
// Read raw bytes, not Pi's forgiving loader. Parent-before-child also rules out
// cycles. Sync and readback acknowledge these bytes only, never an earlier write.
export function readSavedSession(sm: SessionView, cwd: string, limit = READ_LIMIT): SavedSession {
	let fd: number | undefined;
	try {
		const file = sm.getSessionFile();
		if (!file) return mismatch();
		fd = openSync(file, constants.O_RDWR | constants.O_NOFOLLOW);
		const stat = fstatSync(fd), named = lstatSync(file);
		if (!stat.isFile() || stat.uid !== process.getuid?.() || named.isSymbolicLink() || named.ino !== stat.ino || named.dev !== stat.dev) return mismatch();
		if (stat.size > limit) throw new RecoveryError("tooLarge");
		const sessionFile = realpathSync(file), canonicalCwd = realpathSync(cwd);
		fsyncSync(fd);
		const bytes = Buffer.alloc(stat.size + 1);
		let n = 0;
		while (n < bytes.length) { const got = readSync(fd, bytes, n, bytes.length - n, null); if (!got) break; n += got; }
		const after = fstatSync(fd), stillNamed = lstatSync(file);
		if (n !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || stillNamed.ino !== stat.ino || stillNamed.dev !== stat.dev || n === 0 || bytes[n - 1] !== 10) return mismatch();
		const lines = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, n)).slice(0, -1).split("\n");
		if (lines.length > 262145 || lines.some(line => !line.trim())) return mismatch();
		const [header, ...all] = lines.map(line => JSON.parse(line));
		if (header?.type !== "session" || header.version !== 3 || header.id !== sm.getSessionId() || !isString(header.cwd) || realpathSync(header.cwd) !== canonicalCwd) return mismatch();
		const byId = new Map<string, any>();
		for (const e of all) {
			if (!e || !isString(e.id) || !isString(e.type) || byId.has(e.id) || (e.parentId !== null && (!isString(e.parentId) || !byId.has(e.parentId)))) return mismatch();
			byId.set(e.id, e);
		}
		const branch: any[] = [];
		let leaf = sm.getLeafId();
		while (leaf !== null) { const e = byId.get(leaf); if (!e) return mismatch(); branch.push(e); leaf = e.parentId; }
		branch.reverse();
		if (branchFingerprint(branch) !== branchFingerprint(sm.getBranch())) return mismatch();
		return { all, branch, sessionFile, sessionId: header.id, cwd: canonicalCwd };
	} catch (error) {
		if (error instanceof RecoveryError) throw error;
		return mismatch();
	} finally { if (fd !== undefined) closeSync(fd); }
}

export function appendEvidence(pi: { appendEntry(type: string, data: any): unknown }, sm: SessionView, cwd: string, type: string, data: any): any {
	const before = readSavedSession(sm, cwd, TURN_READ_LIMIT), parent = sm.getLeafId();
	pi.appendEntry(type, data);
	const after = readSavedSession(sm, cwd, TURN_READ_LIMIT), entry = after.branch.at(-1);
	if (!entry || entry.type !== "custom" || entry.customType !== type || entry.parentId !== parent || entry.id !== sm.getLeafId() || JSON.stringify(entry.data) !== JSON.stringify(data) || after.branch.length !== before.branch.length + 1 || branchFingerprint(after.branch.slice(0, -1)) !== branchFingerprint(before.branch)) return mismatch();
	return entry;
}

/** What an ACP chat's saved branch proves: the conversation record, the latest completion (null before the first turn, and after a turn its answer alone closed) and the frozen settings identity. */
export interface AcpAnchor {
	conversation: any;
	completion: any | null;
	acpSessionId: string;
	cwd: string;
	/** The settings-file hash every record of this chat carries, or undefined while no record has carried one yet. */
	policyHash: string | null | undefined;
}
/** The custom_message entry Pi saves when it starts a wake turn (`pi.sendMessage`). */
export const AGY_WAKE_MARKER = "rbf-agy-wake";
/** The custom_message entry Pi saves, with no turn of its own, when a wake was dropped before any marker went out (Pi stayed busy for the whole attach time). Passive in the chain like the marker. */
export const AGY_WAKE_GONE = "rbf-agy-wake-gone";
const ACP_PASSIVE = new Set(["message", "custom_message", "model_change", "thinking_level_change", "session_info", "label"]);
/**
 * The chain counts only the user's and AGY's messages. Every other message role is passive wherever it sits: `system` (Pi 1.6.0 saves one before the user's message whenever the system
 * prompt's sections change), `toolResult`, `bashExecution` (a `!` command), `custom` (another extension's `pi.sendMessage`, saved as a `custom_message` entry), `branchSummary`,
 * `compactionSummary`, and roles an extension adds (docs/message-types.md). None is ever sent to AGY, which gets only the user's message: its text and images.
 */
const isChatMessage = (e: any) => e?.type === "message" && (e.message?.role === "user" || e.message?.role === "assistant");
const ACP_OUTCOME: Record<string, string> = { stop: "stop", cancelled: "aborted", length: "length", refusal: "error" };
function acpContent(e: any): boolean {
	const content = e?.message?.content;
	return typeof content === "string" || (Array.isArray(content) && content.every((c: any) => (c?.type === "text" && typeof c.text === "string") || (c?.type === "thinking" && typeof c.thinking === "string")));
}

interface AcpWalk {
	conversation: any; completion: any | null;
	/** Set when the branch's last AGY turn is ended by its answer alone: its completion record is on another branch, out of a copy, or was never written. */
	answerEnd: { intent: any; answer: any } | undefined;
	c: any; ident: { sessionId: string; sessionFile: string } | undefined; policyHash: string | null | undefined;
}
/**
 * The ACP recovery chain. Walks the saved branch from its last conversation record; `undefined` when the branch holds no ACP chat (so a new one starts), or throws RecoveryError:
 * `unknown` for a turn whose end the branch can't show, `mismatch` for anything the design does not let sit there. Pi's own passive entries (model and thinking-level changes,
 * names, labels, branch summaries) and other extensions' custom entries may sit anywhere after the conversation record; every other Pi entry type (compaction, usage, context
 * edit) and every AGY record it does not list is a mismatch.
 */
function walkAcpChain(saved: SavedSession, newUserId: string, refusing: boolean, wake: boolean): AcpWalk | undefined {
	const entries = saved.branch;
	const isAcp = (e: any) => e?.type === "custom" && /^rbf-agy-acp-/.test(typeof e.customType === "string" ? e.customType : "");
	const ci = entries.map(e => e.type === "custom" && e.customType === AGY_ACP_CONVERSATION).lastIndexOf(true);
	if (ci < 0) return entries.some(isAcp) ? mismatch() : undefined;
	const conversation = entries[ci], c = conversation.data;
	if (!c || !isString(c.acpSessionId) || c.cwd !== saved.cwd || !isString(c.piSessionId)) return mismatch();
	// A second conversation record on one branch is a fork of the history before it, or a new conversation when nothing before it reached AGY.
	if (!c.forkedFrom && entries.slice(0, ci).some(e => e.type === "custom" && (e.customType === AGY_ACP_DISPATCH || e.customType === AGY_ACP_WAKE))) return mismatch();
	if (c.forkedFrom !== undefined && !(isString(c.forkedFrom?.acpSessionId) && isString(c.forkedFrom?.agyMessageId) && entries.slice(0, ci).some(e => e.customType === AGY_ACP_CONVERSATION))) return mismatch();
	let ident: { sessionId: string; sessionFile: string } | undefined = isString(c.sessionFile) ? { sessionId: c.piSessionId, sessionFile: c.sessionFile } : undefined;
	const prefixes: string[] = [], prefix = createHash("sha256").update("[");
	let included = 0;
	for (let i = 0; i <= entries.length; i++) {
		prefixes.push(prefix.copy().update("]").digest("hex"));
		if (i < entries.length && !isForeignEntry(entries[i])) prefix.update((included++ ? "," : "") + JSON.stringify(entryFingerprint(entries[i])));
	}
	// The first user message of a chat is saved before its conversation record, so the window of messages an anchor owns starts at that message.
	const before = entries.slice(0, ci).map((e, i) => ({ e, i })).filter(x => isChatMessage(x.e)).at(-1);
	let windowStart = before?.e.message?.role === "user" ? before.i : ci + 1;
	// `intent` is the open turn: a dispatch (its input is the user's message) or a wake (its input is the marker). Both are closed by a completion that names them.
	let completion: any = null, intent: { entry: any; index: number; input: string; wake: boolean } | undefined, policyHash: string | null | undefined, activity = 0, anchorIndex = ci;
	const refused = new Set<string>();
	const isWho = (d: any, who: { sessionId: string; sessionFile: string }) => d.sessionId === who.sessionId && d.sessionFile === who.sessionFile;
	const tuple = (d: any, refusal = false) => {
		if (!d || typeof d !== "object") return false;
		if (!ident && d.sessionId === c.piSessionId && isString(d.sessionFile)) ident = { sessionId: d.sessionId, sessionFile: d.sessionFile };
		if (!((ident && isWho(d, ident)) || (refusal && isString(d.sessionId) && isString(d.sessionFile)))) return false;
		if ( d.cwd !== saved.cwd || d.acpSessionId !== c.acpSessionId || !(d.policyHash === null || digest(d.policyHash))) return false;
		if (policyHash !== undefined && d.policyHash !== policyHash) return false;
		policyHash = d.policyHash;
		return true;
	};
	// A message that was sent holds text and images; one that was refused (audio, say) may hold anything.
	const tail = (start: number, end: number, userId: string, assistantId?: string, anyContent = false) => {
		const messages = entries.slice(start, end).filter(e => isChatMessage(e) && !refused.has(e.id));
		if (messages.length !== (assistantId ? 2 : 1) || messages[0]?.id !== userId || messages[0]?.message?.role !== "user" || !(anyContent || sentContent(messages[0]))) return mismatch();
		if (assistantId && (messages[1]?.id !== assistantId || messages[1]?.message?.role !== "assistant" || !acpContent(messages[1]))) return mismatch();
	};
	let answerEnd: AcpWalk["answerEnd"];
	{
		const named = new Set(entries.filter(e => e.customType === AGY_ACP_DISPATCH || e.customType === AGY_ACP_REFUSAL).map(e => e.data?.userId)), chatMessages = entries.slice(windowStart).filter(isChatMessage);
		for (let k = 0; k + 1 < chatMessages.length; k++) {
			const u = chatMessages[k], a = chatMessages[k + 1];
			if (u.message?.role === "user" && !named.has(u.id) && a.message?.role === "assistant" && a.message.provider === AGY_PROVIDER && (a.message.stopReason === "error" || a.message.stopReason === "aborted") && acpContent(a)) { refused.add(u.id); refused.add(a.id); }
		}
	}
	// Close an open turn on its answer: Pi saves an answer only once its turn has ended (Pi 1.9.1 docs/message-types.md: `pending` is never persisted), even when its completion record is on another branch, out of a copy, or was never written.
	const endByAnswer = (end: number) => {
		const a = entries.slice(intent!.index + 1, end).filter(e => isChatMessage(e) && !refused.has(e.id))[0];
		if (!a || a.message?.role !== "assistant" || !acpContent(a) || !Object.values(ACP_OUTCOME).includes(a.message.stopReason)) throw new RecoveryError("unknown");
		// A copy of a turn an older build saved: its completion stayed in the source file, and the missing id refuses it as `old` further on.
		const d = intent!.entry.data, file = d.sessionFile ?? ident?.sessionFile, elsewhere = file !== undefined && file !== saved.sessionFile, old = d.agyVersion === undefined;
		if (!isString(a.message.rawStopReason) && !saved.all.some(x => x.customType === AGY_ACP_COMPLETION && x.data?.dispatchId === intent!.entry.id) && !(elsewhere && old)) throw new RecoveryError("unknown");
		answerEnd = { intent: intent!.entry, answer: a }; anchorIndex = entries.indexOf(a); windowStart = anchorIndex + 1; completion = null; intent = undefined;
	};
	for (let i = ci + 1; i < entries.length; i++) {
		const e = entries[i];
		if (!ACP_PASSIVE.has(e.type) && e.type !== "custom" && e.type !== "branch_summary") return mismatch();
		if (e.type !== "custom" || isForeignEntry(e)) continue;
		const d = e.data, kind = e.customType;
		if (![AGY_ACP_DISPATCH, AGY_ACP_COMPLETION, AGY_ACP_REFUSAL, AGY_ACP_ACTIVITY, AGY_ACP_PERMISSION, AGY_ACP_QUESTION, AGY_ACP_WAKE].includes(kind)) return mismatch();
		if (!d || typeof d !== "object" || d.acpSessionId !== c.acpSessionId || (d.cwd !== undefined && d.cwd !== c.cwd) || (d.piSessionId !== undefined && d.piSessionId !== c.piSessionId)) return mismatch();
		if (intent && kind === AGY_ACP_REFUSAL && isString(d.answerId)) endByAnswer(i);
		if (answerEnd && kind !== AGY_ACP_REFUSAL) throw new RecoveryError("unknown");
		if (kind === AGY_ACP_PERMISSION || kind === AGY_ACP_QUESTION) {
			// A request between turns carries no message; one during a turn names the dispatch's user message.
			if (!(d.inputEntryId === null || (intent && d.inputEntryId === intent.input))) return mismatch();
		}
		else if (kind === AGY_ACP_ACTIVITY) {
			if (!intent || d.inputEntryId !== intent.input || !Number.isSafeInteger(d.sequence) || d.sequence <= activity || (activity === 0 && d.sequence !== 1)) return mismatch(); // strictly increasing, from 1
			activity = d.sequence;
		}
		else if (kind === AGY_ACP_DISPATCH) {
			if (intent) throw new RecoveryError("unknown");
			if (!tuple(d) || !isString(d.model) || !(d.effort === null || isString(d.effort)) || !isString(d.userId) || !digest(d.userFingerprint) || !digest(d.prefixHash) || d.prefixHash !== prefixes[i]) return mismatch();
			if (d.previousCompletionId !== (completion?.id ?? null)) return mismatch();
			const u = entries.slice(0, i).find(x => x.id === d.userId);
			if (!u || u.type !== "message" || u.message?.role !== "user" || !sentContent(u) || entries.slice(0, i).reverse().find(isChatMessage)?.id !== u.id || d.userFingerprint !== entryFingerprint(u)) return mismatch();
			tail(windowStart, i, u.id);
			intent = { entry: e, index: i, input: d.userId, wake: false };
			activity = 0;
		}
		else if (kind === AGY_ACP_WAKE) {
			// A wake turn: the marker (a custom_message entry after the last anchor), then this record, which plays the dispatch's part. No message may sit unrefused in front of it.
			if (intent) throw new RecoveryError("unknown");
			const marker = [...entries.slice(0, i)].reverse().find(x => x.type === "custom_message" && x.customType === AGY_WAKE_MARKER), markerIndex = marker ? entries.indexOf(marker) : -1;
			if (!marker || !isString(d.markerEntryId) || d.markerEntryId !== marker.id || markerIndex <= anchorIndex || !digest(d.prefixHash) || d.prefixHash !== prefixes[i] || !isString(d.startedAt)) return mismatch();
			if (d.previousCompletionId !== (completion?.id ?? null)) return mismatch();
			if (entries.slice(windowStart, i).some(x => isChatMessage(x) && !refused.has(x.id))) return mismatch();
			intent = { entry: e, index: i, input: marker.id, wake: true };
			activity = 0;
		}
		else if (kind === AGY_ACP_COMPLETION) {
			const dd = intent?.entry.data;
			// A wake record carries no pair; its completion carries the one AGY held when the wake started.
			if (!intent || !tuple(d) || d.dispatchId !== intent.entry.id || (intent.wake ? !isString(d.model) || !(d.effort === null || isString(d.effort)) : d.model !== dd.model || d.effort !== dd.effort)) return mismatch();
			const messages = entries.slice(intent.index + 1, i).filter(x => isChatMessage(x) && !refused.has(x.id)); // pairs refused inside this turn are covered by their own records
			const a = messages[0];
			if (messages.length !== 1 || a?.message?.role !== "assistant" || !acpContent(a) || a.id !== d.assistantId || entryFingerprint(a) !== d.assistantFingerprint || d.prefixHash !== prefixes[i]) return mismatch();
			if (ACP_OUTCOME[d.outcome] === undefined || ACP_OUTCOME[d.outcome] !== a.message.stopReason) return mismatch();
			completion = e; intent = undefined; windowStart = i + 1; anchorIndex = i;
		}
		else {
			// A refusal: one user message and one error or aborted answer, nothing sent.
			// Outside a turn no dispatch may be open. Inside one, accept the pairs that chats saved by v0.33.7 and earlier hold: a message typed while AGY worked, refused right after the turn's answer, its record naming the open dispatch.
			// Later pairs of the same turn wait for their own records; the completion needs all covered.
			if (!tuple(d, true) || d.conversationEntryId !== conversation.id || d.completionId !== (completion?.id ?? null) || (d.answerId ?? null) !== (answerEnd?.answer.id ?? null) || d.prefixHash !== prefixes[i]) return mismatch();
			if (intent ? d.dispatchId !== intent.entry.id : d.dispatchId !== undefined) return mismatch();
			if (intent) {
				const inTurn = entries.slice(intent.index + 1, i).filter(x => isChatMessage(x) && !refused.has(x.id));
				if (inTurn.length < 3 || inTurn[0].message?.role !== "assistant" || !acpContent(inTurn[0]) || inTurn[1].id !== d.userId || inTurn[1].message?.role !== "user" || inTurn[2].id !== d.assistantId || inTurn[2].message?.role !== "assistant") return mismatch();
			}
			else tail(windowStart, i, d.userId, d.assistantId, true);
			const u = entries.find(x => x.id === d.userId), a = entries.find(x => x.id === d.assistantId);
			if (!(a.message.stopReason === "error" || a.message.stopReason === "aborted") || entryFingerprint(u) !== d.userFingerprint || entryFingerprint(a) !== d.assistantFingerprint) return mismatch();
			refused.add(u.id); refused.add(a.id);
		}
	}
	if (intent) endByAnswer(entries.length);
	// `wake` asks whether a wake turn may start now: no user message is being sent, and none may sit unanswered after the anchor.
	if (wake) { if (entries.slice(windowStart).some(x => isChatMessage(x) && !refused.has(x.id))) return mismatch(); }
	else tail(windowStart, entries.length, newUserId, undefined, refusing);
	return { conversation, completion, answerEnd, c, ident, policyHash };
}

export const HANDED_OVER = "handed_over";
export type AcpContinuation =
	| { kind: "resume"; anchor: AcpAnchor; /** A compaction record sits after the anchor on this branch: the count saved with the anchor is no longer AGY's. */ compacted: boolean }
	| { kind: "fork"; source: string; at: string; handedOver: boolean; anchor: AcpAnchor; answerId: string | null; /** The fork point's completion, for the context count saved with it. */ counted: any }
	| { kind: "new"; anchor: AcpAnchor }
	| { kind: "no-fork-point"; /** `silent`: the answer has no id: AGY wrote nothing in that turn, or the message took over a running turn. `agy`: the AGY that ran it can't fork (`version`). `old`: saved before this build. */ why: "silent" | "agy" | "old"; version?: string; anchor: AcpAnchor; answerId: string | null };
/**
 * How a new message goes on from this branch, or `undefined` when the branch holds no AGY chat; throws RecoveryError when its chain doesn't hold.
 * `refusing` asks for the anchor a refusal record would name: the message being refused is the last one and may hold anything, audio included, since nothing will be sent.
 * `wake` asks for the anchor a wake turn would sit on: there is no new user message (`newUserId` is ignored), and the branch after the anchor holds none that nothing answered.
 */
export function selectAcpContinuation(saved: SavedSession, newUserId: string, refusing = false, wake = false): AcpContinuation | undefined {
	const w = walkAcpChain(saved, newUserId, refusing, wake);
	if (!w) return undefined;
	const { conversation, completion, answerEnd, c } = w, acp = c.acpSessionId, ff = c.forkedFrom;
	// A fork with no turn yet, its first message refused: the fork point's own answer says how its turn ended and what it counted, and its completion holds the settings hash when the refusal is off this branch.
	const point = ff && !answerEnd && !completion ? saved.branch.slice(0, saved.branch.indexOf(conversation)).filter(e => e.message?.role === "assistant" && e.message.responseId === ff.agyMessageId).at(-1) : undefined;
	const counted = point ? saved.all.find(e => e.customType === AGY_ACP_COMPLETION && e.data?.assistantId === point.id) ?? null : null;
	const anchor: AcpAnchor = { conversation, completion, acpSessionId: acp, cwd: c.cwd, policyHash: w.policyHash === undefined && counted ? counted.data?.policyHash : w.policyHash };
	const mine = c.piSessionId === saved.sessionId && (!w.ident || w.ident.sessionFile === saved.sessionFile);
	const anchorEntry = answerEnd?.answer ?? completion ?? conversation, at = saved.all.findIndex(e => e.id === anchorEntry.id), onBranch = new Set(saved.branch.map(e => e.id));
	const after = saved.all.slice(at + 1).filter(e => !onBranch.has(e.id));
	// A compaction on another branch has moved the chat on, as a later turn there would: the next message goes to a copy, cut where this branch stands.
	const moved = after.some(e => (/^rbf-agy-acp-(dispatch|completion|wake)\//.test(e.customType ?? "") && e.data?.acpSessionId === acp) || (e.customType === AGY_COMPACTION && e.data?.acpSessionId === acp) || (e.type === "custom_message" && (e.customType === AGY_WAKE_MARKER || e.customType === AGY_WAKE_GONE)));
	if (mine && !moved && !answerEnd) return { kind: "resume", anchor, compacted: saved.branch.slice(saved.branch.findIndex(e => e.id === anchorEntry.id) + 1).some(e => e.customType === AGY_COMPACTION && e.data?.acpSessionId === acp) };
	const dispatchOf = (id: string) => saved.all.find(e => e.id === id);
	if (!answerEnd && !completion) {
		if (!(ff && isString(ff.acpSessionId) && isString(ff.agyMessageId))) return { kind: "new", anchor };
		return { kind: "fork", source: ff.acpSessionId, at: ff.agyMessageId, handedOver: point?.message.rawStopReason === HANDED_OVER, anchor, answerId: null, counted };
	}
	const answer = answerEnd?.answer ?? dispatchOf(completion.data.assistantId), opened = answerEnd?.intent ?? dispatchOf(completion.data.dispatchId);
	const id = answer?.message?.responseId;
	const v = opened?.data?.agyVersion;
	if (!isString(id)) return { kind: "no-fork-point", why: canFork(v) ? "silent" : isString(v) ? "agy" : "old", ...(isString(v) ? { version: v } : {}), anchor, answerId: answerEnd ? answer.id : null };
	const own = completion ?? saved.all.find(e => e.customType === AGY_ACP_COMPLETION && e.data?.dispatchId === opened?.id);
	return { kind: "fork", source: acp, at: id, handedOver: answer.message.rawStopReason === HANDED_OVER, anchor, answerId: answerEnd ? answer.id : null, counted: own ?? null };
}
