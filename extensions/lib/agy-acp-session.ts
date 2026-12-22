// One `agy acp` child and the one ACP session it serves for one Pi conversation (ACP 1.5.3).
// Pi owns the child: it starts it, speaks to it through AcpClient, and is the only thing that stops it.
// Nothing here knows about Pi's session file, records or UI; rbf-agy.ts joins them.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { AcpClient, AcpLostError, AcpReply, AcpRpcError, type RpcId } from "./agy-acp.js";
import { BOUNDS, canFork, type CleanupOutcome } from "./agy-native.js";

// Wording is the brief's copy table (12_design-experience.md). A line that is not the table's own is marked: where it comes from, or that it is not in the table.
export const ACP_COPY = {
	unsupported: "AGY doesn't offer this model or effort. Your message was not sent. Pick another in /model.",
	notConfirmed: "AGY could not confirm this setting. Your message was not sent. Select a supported setting and send again, or use /new.",
	lostBeforeSend: "AGY could not verify the conversation with this setting. Your message was not sent. Use /new to start a new conversation.",
	changeCancelled: "AGY change cancelled. Your message was not sent.",
	changeCancelledLost: "AGY change cancelled. Your message was not sent. This conversation cannot continue. Use /new after AGY cleanup completes.",
	diverged: "AGY reported different settings for this turn. The task may have run. Review its results before sending again.",
	lost: "AGY could not confirm this turn. The task outcome is unknown. No automatic retry was sent.",
	listMissing: (name: string) => `AGY's command list didn't arrive, so Pi can't check /${name}. Your message was not sent. Send it again.`,
	agyCommand: (name: string) => `AGY would run /${name} as its own command. Pi doesn't send AGY commands yet. Your message was not sent.`,
	/** AGY's own limits (1.5.28: 20 MiB per image and 30 MiB of images per message, counted on decoded bytes); `size` is MiB, one decimal, rounded up (grill Q3, Q9, Q15). */
	imageTooLarge: (size: string) => `AGY takes images up to 20 MB, and the largest here is ${size} MB. Your message was not sent. Send a smaller image, or turn on Auto-resize images in /settings.`,
	imagesTooLarge: (size: string) => `AGY takes up to 30 MB of images per message, and this one has ${size} MB. Your message was not sent. Send fewer or smaller images.`,
	agyRefused: (reason: string) => `AGY refused this message: "${reason}". Your message was not sent.`,
	agyRefusedNoReason: "AGY refused this message. Your message was not sent.",
	policyKeys: (keys: string[]) => `AGY over ACP can't apply these settings: ${keys.join(", ")}. Your message was not sent. Remove them from the file, or start Pi without --agy-settings.`,
	/** The CLI route's copy: the table says a failed start reads the same on both routes. */
	startup: "AGY could not start. Your message was not sent. Check native AGY, then use /new and send a new task.",
	signIn: "AGY needs you to sign in. Your message was not sent. Sign in with AGY itself, then send again.",
	cancelTimeout: "AGY did not stop within 3 seconds, so Pi stopped it. This conversation cannot continue. Use /new to start a new conversation.",
	/** After a verified clean stop: AGY 1.5.10 and later stop a session's subagents and background tasks on cancel and close (Decisions 2026-11-22). Not yet measured on a real run. */
	stopped: "AGY stopped, along with its subagents and background tasks.",
	/** The marker line Pi saves when AGY wakes between turns (the table's row, Decisions 2026-11-22). */
	woke: "AGY continued on its own.",
	/** A wake run is Pi's own: Tom sent nothing, so a refusal of one never says a message was not sent. It says what happened to AGY's work. */
	wakeGone: "AGY's work after its turn couldn't be shown in time, so Pi stopped AGY. The chat continues.",
	wakeRefused: "AGY's work after its turn couldn't be shown. Use /new to start a new AGY conversation.",
	/** Tom's 2026-11-09 decision after probe P1 (02_decisions.md); the table's row repeats it. */
	question: "AGY asked a question Pi can't show yet, so AGY asks it in the chat instead.",
	/** Not in the table: an unrecognised stop reason is treated as uncertain. */
	unsupportedStop: (reason: string) => `AGY ended the turn with a result Pi does not handle yet (${reason}). The task outcome is unknown. Use /new after this conversation stops.`,
} as const;

export const ACP_DEFINITE_STOP_REASONS: Record<string, "stop" | "length" | "error" | "aborted"> = {
	end_turn: "stop",
	max_tokens: "length",
	max_turn_requests: "length",
	refusal: "error",
	cancelled: "aborted",
};

/**
 * How long a retire waits for AGY's reply to `session/close`. AGY 1.5.10's changelog: "canceling or closing now stops them [a session's subagents and background tasks],
 * and closing does so even when no prompt is running". Measured on real AGY 1.5.14 with no prompt (2026-11-22, zero-prompt check
 * `agy-1.5.14-noprompt/close-check.mjs`): the reply is `{}` in 9 ms, a second close is harmless, and the child exits 0 when stdin closes.
 * Whether a close during a running turn also stops that turn's work was not measured.
 */
export const SESSION_CLOSE_REPLY_MS = 2_000;

export interface AcpConfigOption { id: string; currentValue: string; options: { value: string; name?: string }[] }
/** The model and thinking level Pi wants AGY to run. `thought` is absent for a fixed-effort model row. */
export interface AcpSelection { model: string; thought?: string }
export interface AcpToolUpdate {
	sessionUpdate: "tool_call" | "tool_call_update";
	toolCallId: string;
	name?: string;
	kind?: string;
	title?: string;
	status?: string;
	rawInput?: Record<string, unknown>;
	args?: Record<string, unknown>;
	rawOutput?: Record<string, unknown>;
	content?: unknown[];
}
export interface AcpPromptHandlers {
	text(delta: string): void;
	thought(delta: string): void;
	/** `turn` is the AGY turn the update belongs to: a reply to a turn's own prompt closes one, and what AGY sends after it belongs to the next. */
	tool?(update: AcpToolUpdate, turn: number): void;
}
export interface AcpOwnerRequestHandlers {
	permission?(params: any, id: RpcId): unknown | Promise<unknown>;
	/** An `AcpReply` goes out as it is, and so does an `AcpRpcError` it throws. `undefined`, or any other throw, answers `Pi could not show the question`. */
	question?(params: any, id: RpcId): AcpReply | undefined | void | Promise<AcpReply | undefined | void>;
}
export type AcpPromptBlock = { type: "text"; text: string } | { type: "image"; mimeType: string; data: string };
const promptBlocks = (input: string | readonly AcpPromptBlock[]): readonly AcpPromptBlock[] => typeof input === "string" ? [{ type: "text", text: input }] : input;
export type AcpContextCount = { used: number; size: number };
export const contextCountOf = (u: any): AcpContextCount | undefined =>
	u && Number.isSafeInteger(u.used) && u.used > 0 && Number.isSafeInteger(u.size) && u.size > 0 ? { used: u.used, size: u.size } : undefined;
export type AcpUsage = { input: number; output: number; cacheRead: number; cacheWrite: number; totalTokens: number };
export interface AcpPromptResult {
	stopReason: string;
	/** AGY changed model or thinking level during this turn, and no call of Pi's explains it. */
	diverged: boolean;
	usage: AcpUsage | undefined;
	/** Pi let go of the turn with `release()`: AGY is still working, and the next prompt takes it over. `usage` is AGY's last `turnUsage` for it. */
	released?: boolean;
	/** `cancelled` by Esc with no reply from AGY to say it stopped (nothing was open to answer): the turn's outcome is unknown, not stopped. */
	unconfirmed?: boolean;
	/** AGY never got the message: the turn was stopped or lost before it was sent, or AGY refused it after Esc. */
	unsent?: boolean;
	/** AGY's reply, when Esc was answered by one: to the message, or to the earlier turn's prompt the message was joining. `end_turn` there means the cancel came too late to stop anything. */
	repliedWith?: string;
	/** The AGY turn that reply, or `stopReason` when it is AGY's reply, closes: rows of later turns are not that reply's to settle. Absent for a result that is not AGY's word on a turn. */
	turn?: number;
	/** AGY's id for the last thing it wrote in this message's own turn: the point AGY can fork after. Absent when AGY wrote nothing in it, or when Pi can't tell its words from the turn it took over. */
	messageId?: string;
}
/**
 * `released`: a turn AGY is still running that no Pi message shows; its frames wait in a buffer until the next prompt takes it over (`prompt()`), or Pi shows (`showReleased()`) or stops it (`stopReleased()`).
 * `accepting`: a prompt sent from `released` or `waking` that AGY hasn't accepted yet; frames keep buffering, so a refusal shows nothing.
 */
export type AcpState = "idle" | "prompting" | "waking" | "released" | "accepting" | "ineligible" | "retired";
/** How a wake turn ended: AGY went quiet, Pi cancelled it (Esc), or Pi let go of it for the next prompt (`release()`). */
export interface AcpWakeResult { ended: "quiet" | "cancelled" | "released"; /** AGY changed model or thinking level during the wake, and no call of Pi's explains it. */ diverged: boolean; messageId?: string; }
export interface AcpWakeOptions {
	signal?: AbortSignal;
	/** How long AGY must stay silent before the wake ends. 3 s unless a test shortens it. */
	quietMs?: number;
	/** True while something that must finish first is open (an approval dialog): the wake does not end then. */
	busy?: () => boolean;
	/** For a wake that shows a released turn's open prompt: how long Esc waits for that prompt's reply. 3 s unless a test shortens it. */
	cancelGraceMs?: number;
}
/** The default silence that ends a wake turn (Decisions 2026-11-22). */
export const WAKE_QUIET_MS = 3_000;
/** A wake that no turn picks up within this long is abandoned: AGY must not wait on a Pi that never started the run. */
const WAKE_ATTACH_MS = 15_000;
/** After Esc stops a wake, frames AGY had already sent do not start another one for this long. */
const WAKE_HOLDOFF_MS = 1_000;
/** A frame between turns that is bookkeeping, not AGY working: it never starts a wake. */
const NOT_A_WAKE_UPDATE = new Set(["usage_update", "config_option_update", "available_commands_update"]);
type BufferedFrame =
	/** `turn`: the AGY turn it arrived in (`turnCounter` then), so a tool call is numbered by where it fell, whoever plays it. */
	| { kind: "update"; update: any; turn: number }
	| { kind: "request"; method: string; params: any; id: RpcId; resolve(value: unknown): void; reject(error: unknown): void }
	/**
	 * Where AGY's reply to a turn's own prompt fell among the frames nothing has shown yet: the frames before it belong to the turn it ended. Never shown, never counts as something to show.
	 * `held`: the reply came while a message was taking the turn over (`accepting`, which includes the wait before the message is sent), and AGY may go on under that message, so it ends nothing yet.
	 * Playing frames leaves it in the buffer. Accepting the message (`goLive`) leaves the released turn, and the marker with it; a refusal of the message makes it a real marker.
	 */
	| { kind: "end"; stopReason: string | undefined; /** The number of the AGY turn this reply closes: the `turn` of the frames before it, one less than the frames after it. */ turn: number; held?: true };
/** What `setTurnEndListener` hears: AGY's stop reason with the turn it closes, so a reason never comes without one, or neither when nothing says how the turn ended. */
export type TurnEnd = [stopReason: string, turn: number] | [stopReason: undefined, turn: undefined];
/** One `session/prompt` on the wire. `onReply` belongs to the `prompt()` still waiting for it. A released turn or a wake still ends on its own prompt's reply when nobody waits for it. */
interface PromptSlot { onReply?: (value: unknown) => void }
/** A released turn: `prompt` is its open prompt (none for a released wake, which ends after the quiet time instead). */
interface Released {
	buffer: BufferedFrame[];
	prompt: PromptSlot | undefined;
	ended: boolean;
	lastFrameAt: number;
	/** Frames reach the handlers of a prompt that is answering a buffered request before it sends. A request that arrives meanwhile still waits in the buffer, for the retry after AGY's `-32603`. */
	live?: boolean;
	/** `stopReleased()`, or Esc on a message not yet accepted, is waiting for the reply: a request that arrives now is answered as cancelled. */
	stopping?: boolean;
	timer?: ReturnType<typeof setTimeout>;
	onPromptReply?: (value?: unknown, turn?: number) => void;
	/** Called once when the owner forgets this turn (a retire, a lost link): `stopReleased()` has no reply left to wait for. */
	onDropped?: () => void;
}
/** How long AGY has to refuse a prompt sent while it works before Pi counts it accepted: 1 s, 3 s with images (real AGY refused images in 0.3 and 1.0 s, pi-21.13). */
const ACCEPT_MS = 1_000, ACCEPT_IMAGES_MS = 3_000;
/** Between AGY's steps: how long after a step's end Pi waits for its tool call and approval request (1 to 16 ms in the recordings), and how long silence after text counts as one. */
const STEP_SETTLE_MS = 250, TEXT_STEP_MS = 2_000;

/** A selection AGY does not offer (`unsupported`) or one its replies did not confirm (`not-confirmed`). Nothing was sent. */
export class AcpConfigError extends Error {
	constructor(readonly kind: "unsupported" | "not-confirmed") { super(kind); this.name = "AcpConfigError"; }
}
export class AcpStartError extends Error {
	/** `version`: this AGY can't fork (`detail` is its version). `fork`: AGY refused the fork or its load, with its words in `detail`. `fork-point`: AGY's copy is missing or doesn't end where Pi asked. `stopped`: `signal` aborted first. */
	constructor(readonly kind: "startup" | "sign-in" | "version" | "fork" | "fork-point" | "stopped" = "startup", readonly detail = "") {
		super(kind === "sign-in" ? "AGY ACP requires sign-in" : "AGY ACP could not be started");
		this.name = "AcpStartError";
	}
}
export class AcpCancelTimeoutError extends Error {
	/** As `AcpPromptResult.unsent`. */
	unsent?: boolean;
	constructor() {
		super(ACP_COPY.cancelTimeout);
		this.name = "AcpCancelTimeoutError";
	}
}

/** The held end markers of a buffer, oldest first: AGY's replies to the earlier prompt that came while a message was taking the turn over. */
function heldEnds(buffer: BufferedFrame[]): Extract<BufferedFrame, { kind: "end" }>[] {
	return buffer.filter((f): f is Extract<BufferedFrame, { kind: "end" }> => f.kind === "end" && !!f.held);
}
function answerCancelled(frame: Extract<BufferedFrame, { kind: "request" }>): void {
	if (frame.method === "session/request_permission") frame.resolve({ outcome: { outcome: "cancelled" } });
	else frame.reject(new AcpRpcError(-32603, "Pi could not show the question"));
}
function cancelledReply(method: string): unknown {
	if (method === "session/request_permission") return { outcome: { outcome: "cancelled" } };
	throw new AcpRpcError(-32603, "Pi could not show the question");
}

export function isAcpSignInError(error: unknown): boolean {
	return error instanceof AcpRpcError
		&& error.code === -32000
		&& typeof error.wireMessage === "string"
		&& /\b(auth|authenticate|authentication|log\s*in|logged\s*in|sign\s*in|signed\s*in|credential|credentials)\b/i.test(error.wireMessage);
}

/** AGY's JSON-RPC `-32602` to `session/prompt`: it refused the message before running it. `prompt` and the provider (`rbf-agy.ts`) both read it so, but only for a turn that had sent nothing back. */
export function isAcpUpFrontRefusal(error: unknown): error is AcpRpcError {
	return error instanceof AcpRpcError && error.code === -32602;
}

const isObject = (v: unknown): v is Record<string, any> => v !== null && typeof v === "object" && !Array.isArray(v);
const tokens = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0;
const usageOf = (u: unknown): AcpUsage | undefined => {
	if (!isObject(u)) return undefined;
	const whole = (v: unknown) => v === undefined || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0);
	if (![u.inputTokens, u.outputTokens, u.cachedReadTokens, u.cachedWriteTokens, u.totalTokens].every(whole)) return undefined;
	return { input: tokens(u.inputTokens), output: tokens(u.outputTokens), cacheRead: tokens(u.cachedReadTokens), cacheWrite: tokens(u.cachedWriteTokens), totalTokens: tokens(u.totalTokens) };
};

function readConfig(value: unknown): AcpConfigOption[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const out: AcpConfigOption[] = [];
	for (const o of value) {
		if (!isObject(o) || typeof o.id !== "string" || typeof o.currentValue !== "string" || !Array.isArray(o.options)) return undefined;
		out.push({ id: o.id, currentValue: o.currentValue, options: o.options.filter(isObject).filter(x => typeof x.value === "string").map(x => ({ value: x.value, name: typeof x.name === "string" ? x.name : undefined })) });
	}
	return out;
}

/** What Pi has seen of the child's life, attached at spawn so an early exit is never missed. */
interface ChildWatch { exit?: { code: number | null; signal: NodeJS.Signals | null }; closed: boolean }
function watchChild(child: ChildProcessWithoutNullStreams): ChildWatch {
	const seen: ChildWatch = { closed: false };
	child.once("exit", (code, signal) => { seen.exit = { code, signal }; });
	child.once("close", () => { seen.closed = true; });
	return seen;
}

const messageIdOf = (u: any): string | undefined => (u?.sessionUpdate === "agent_message_chunk" || u?.sessionUpdate === "agent_thought_chunk") && typeof u.messageId === "string" && u.messageId.length > 0 ? u.messageId : undefined;
/** What `session/load` replays of the saved conversation. */
const REPLAYED = new Set(["user_message_chunk", "agent_message_chunk", "agent_thought_chunk", "tool_call", "tool_call_update", "plan", "usage_update", "config_option_update", "session_info_update"]);

export class AcpOwner {
	private _state: AcpState = "idle";
	private commands: Set<string> | undefined;
	private commandWaiters = new Set<() => void>();
	private snapshot: AcpConfigOption[];
	/** What AGY's replies confirmed for the next send. Cleared by any config update that no call of Pi's explains. */
	private ack: { model: string; thought: string; selection: AcpSelection } | undefined;
	/** `reply` while the latest snapshot came from a reply of AGY to Pi; `unsolicited` once an update Pi did not cause replaced it. */
	private configSource: "reply" | "unsolicited" = "reply";
	private unsolicitedSeq = 0;
	/** One entry per set_config_option of this configure-and-prompt cycle: the pair its reply reported, which its echo will repeat. */
	private expectedEchoes: Array<{ model: string; thought: string }> = [];
	private _diverged = false;
	/** AGY sent text, thought or a tool update during this prompt, so a `-32602` is no longer a refusal before it ran. */
	private turnSpoke = false;
	/** The pair AGY had acknowledged when this turn's prompt was sent. Divergence is measured against it, so one update that repeats the pair cannot hide a later move. Set only while a prompt runs. */
	private turnPair: { model: string; thought: string } | undefined;
	private active: AcpPromptHandlers | undefined;
	private requestHandlers: AcpOwnerRequestHandlers | undefined;
	private turnOpen = false;
	private closing: Promise<CleanupOutcome> | undefined;
	private lostReason: AcpLostError | undefined;
	/** Fails the running `prompt()` or wake as lost; set only while one runs. */
	private failPrompt: ((error: AcpLostError) => void) | undefined;
	/** Called once when AGY starts talking between turns. Without one, between-turn frames are ignored as before. */
	private wakeListener: (() => void) | undefined;
	private turnEndListener: ((...end: TurnEnd) => void) | undefined;
	/** AGY turns closed so far, by a reply to their own prompt (held ones too) or by a prompt's result. A frame is numbered with it when it arrives. */
	private turnCounter = 0;
	/** Called once when the attach timer drops a wake no turn picked up: the provider stops AGY and says so when it never sent the marker. */
	private wakeDropped: (() => void) | undefined;
	/** A wake turn in progress. Its frames wait in `buffer` until the provider attaches, then flow as in a prompt. */
	private wake: { buffer: BufferedFrame[]; attached: boolean; lastFrameAt: number; frames: number; timer?: ReturnType<typeof setTimeout>; /** A released turn's open prompt: the wake ends on its reply, not on silence. */ prompt?: PromptSlot; /** AGY replied to its prompt while a run showed the wake: what it sends after that is the next turn's, and waits in `after`. */ replied?: boolean; /** The frames and requests that came after that reply, for the wake they start when this one ends. They are dropped (requests answered as for a turn that is over) when the owner cannot wake then: Pi holds off waking after an Esc, the link is lost or retired, or no one listens for a wake. */ after: BufferedFrame[]; onPromptReply?: () => void } | undefined;
	/** A wake can only follow a turn: set when the first prompt's result arrives. Frames that follow `session/new` or `session/resume` are not AGY waking. */
	private armed = false;
	private wakeHoldUntil = 0;
	/**
	 * Each message id AGY sent, with the number of the send or wake it first arrived under. AGY answers the earlier prompt as soon as it accepts a new one, and that turn's last words can still follow, so a frame's `turnCounter` does not say
	 * whose words they are.
	 */
	private ids = new Map<string, number>();
	private idEpoch = 0;
	private shownId: string | undefined;
	agyVersion: string | undefined;
	/** How long a wake waits for the provider's turn before the owner gives it up. WAKE_ATTACH_MS in use; a test seam otherwise. */
	wakeAttachMs = WAKE_ATTACH_MS;
	/** How long a released wake, which has no prompt to reply to, must be silent to count as ended. WAKE_QUIET_MS in use; a test seam otherwise. */
	releasedQuietMs = WAKE_QUIET_MS;
	/** The newest prompt AGY accepted and hasn't replied to. Only its reply ends a turn; an earlier prompt's reply only means AGY accepted the newer one. */
	private openPrompt: PromptSlot | undefined;
	private rel: Released | undefined;
	/** Resolves the running `prompt()` or wake as released; set only while one runs. */
	private releaseRun: (() => void) | undefined;
	/** AGY's steps, read as frames arrive, also while they wait in a buffer. A step belongs to AGY's turn, so a prompt that takes a turn over keeps it. */
	private steps = { lastUsed: undefined as number | undefined, endedAt: 0, toolAt: 0, lastFrameAt: 0, textSince: false, pending: new Set<string>() };
	private lastTurnUsage: AcpUsage | undefined;
	private latestCount: AcpContextCount | undefined;
	private untakenCount: AcpContextCount | undefined;
	/** Drop counts until the next turn starts: after a compaction AGY sends the summarizing call's size, not the chat's. */
	private dropCounts = false;
	private contextListener: (() => void) | undefined;

	private constructor(readonly child: ChildProcessWithoutNullStreams, private readonly seen: ChildWatch, readonly cwd: string, readonly acpSessionId: string, snapshot: AcpConfigOption[], private readonly client: AcpClient, readonly onLost: (error: AcpLostError) => void, requests?: AcpOwnerRequestHandlers, private readonly offersClose = false) {
		this.snapshot = snapshot;
		this.requestHandlers = requests;
	}

	get state(): AcpState { return this._state; }
	/** True from AGY's first between-turn frame until the wake turn has ended. */
	get waking(): boolean { return this._state === "waking"; }
	/** True while a turn (a prompt or a wake) is running: its frames reach the handlers. */
	private get inTurn(): boolean { return this._state === "prompting" || this._state === "waking" || (this._state === "accepting" && !!this.rel?.live); }
	/** AGY works on with no Pi message showing it, or a wake is going: a message sent now skips the settings step. */
	get working(): boolean { return (this._state === "released" && !!this.rel && !this.rel.ended) || this._state === "waking"; }
	/** A message can take the owner now: idle, a released turn, or a wake no run has attached to yet. */
	get takesPrompt(): boolean { return this._state === "idle" || this._state === "released" || (this._state === "waking" && !this.wake?.attached); }
	get diverged(): boolean { return this._diverged; }
	/** The token counts AGY last reported for the prompt sent last, or undefined. */
	get turnUsage(): AcpUsage | undefined { return this.lastTurnUsage; }
	get contextCount(): AcpContextCount | undefined { return this.latestCount; }
	get turnCount(): AcpContextCount | undefined { return this.untakenCount; }
	takeTurnCount(): AcpContextCount | undefined { const c = this.untakenCount; this.untakenCount = undefined; return c; }
	/** Call just before sending a compaction. Counts stay dropped until a turn starts: a `prompt()` without `compaction`, or a wake. */
	forgetCounts(): void { this.latestCount = this.untakenCount = undefined; this.dropCounts = true; try { this.contextListener?.(); } catch { } }
	setContextListener(listener: (() => void) | undefined): void { this.contextListener = listener; }
	/**
	 * True between two of AGY's steps, when a running prompt or wake can be let go: a step ended this turn with no text or thought since (or 2 s of silence after text), 250 ms passed since it and since the last
	 * new tool call, no tool is waiting for approval, and the prompt sent last has been accepted.
	 */
	handOverReady(now = Date.now()): boolean {
		if (this._state !== "prompting" && !(this._state === "waking" && this.wake?.attached)) return false;
		const s = this.steps;
		let ended = s.endedAt;
		if (s.textSince) {
			if (now - s.lastFrameAt < TEXT_STEP_MS) return false;
			ended = s.lastFrameAt + TEXT_STEP_MS;
		}
		return ended > 0 && now - Math.max(ended, s.toolAt) >= STEP_SETTLE_MS && s.pending.size === 0;
	}
	private resetSteps(): void { Object.assign(this.steps, { endedAt: 0, toolAt: 0, lastFrameAt: 0, textSince: false }); this.steps.pending.clear(); }
	/** Settings, command-list and title frames, and a `usage_update` that repeats the count, end no step. After a resume the first count only sets the one to compare with. */
	private noteStep(u: any): void {
		const s = this.steps, now = Date.now();
		switch (u.sessionUpdate) {
			case "usage_update": {
				const turn = usageOf(u._meta?.antigravity?.turnUsage);
				if (turn) this.lastTurnUsage = turn;
				const count = contextCountOf(u);
				if (count && !this.dropCounts) {
					this.latestCount = this.untakenCount = count;
					try { this.contextListener?.(); } catch { }
				}
				if (typeof u.used !== "number") return;
				if (s.lastUsed !== undefined && u.used !== s.lastUsed) { s.endedAt = now; s.textSince = false; s.lastFrameAt = now; }
				s.lastUsed = u.used;
				return;
			}
			case "agent_message_chunk": case "agent_thought_chunk": s.textSince = true; s.lastFrameAt = now; return;
			case "tool_call": s.endedAt = s.toolAt = s.lastFrameAt = now; s.textSince = false; break;
			case "tool_call_update": s.lastFrameAt = now; break;
			default: return;
		}
		if (typeof u.toolCallId !== "string") return;
		if (u.status === "pending") s.pending.add(u.toolCallId);
		else if (u.status !== undefined) s.pending.delete(u.toolCallId);
	}
	get lostError(): AcpLostError | undefined { return this.lostReason; }
	config(): readonly AcpConfigOption[] { return this.snapshot; }
	setRequestHandlers(handlers: AcpOwnerRequestHandlers | undefined): void { this.requestHandlers = handlers; }

	/** Starts `<executable> acp [args]` in `cwd`, then `initialize` and `session/new`. Throws AcpStartError; the child is retired first. */
	static open(options: { executable: string; cwd: string; args: string[]; onLost?: (error: AcpLostError) => void; requests?: AcpOwnerRequestHandlers; wakeAttachMs?: number; signal?: AbortSignal }): Promise<AcpOwner> { return AcpOwner.start(options); }

	/** The same, but `session/resume` of a session an earlier Pi process created. AGY resets its model and thinking level on resume; configure() sets them again. */
	static resume(options: { executable: string; cwd: string; args: string[]; acpSessionId: string; onLost?: (error: AcpLostError) => void; requests?: AcpOwnerRequestHandlers; wakeAttachMs?: number; signal?: AbortSignal }): Promise<AcpOwner> { return AcpOwner.start(options, options.acpSessionId); }

	/**
	 * The same, but a new conversation that holds `source`'s turns up to and including the one that wrote `at`.
	 */
	static fork(options: { executable: string; cwd: string; args: string[]; source: string; at: string; handedOver?: boolean; onLost?: (error: AcpLostError) => void; requests?: AcpOwnerRequestHandlers; wakeAttachMs?: number; signal?: AbortSignal }): Promise<AcpOwner> { return AcpOwner.start(options, undefined, { source: options.source, at: options.at, handedOver: options.handedOver === true }); }

	private static async start(options: { executable: string; cwd: string; args: string[]; onLost?: (error: AcpLostError) => void; requests?: AcpOwnerRequestHandlers; wakeAttachMs?: number; signal?: AbortSignal }, resumeId?: string, fork?: { source: string; at: string; handedOver: boolean }): Promise<AcpOwner> {
		let child: ChildProcessWithoutNullStreams;
		try { child = spawn(options.executable, ["acp", ...options.args], { shell: false, detached: false, cwd: options.cwd, env: { ...process.env, PWD: options.cwd }, stdio: ["pipe", "pipe", "pipe"] }) as ChildProcessWithoutNullStreams; }
		catch { throw new AcpStartError(); }
		const seen = watchChild(child);
		let owner: AcpOwner | undefined;
		const early: Array<[string, any]> = [];
		let replaying = fork !== undefined, replayed: { id?: string; turn: string[] } = { turn: [] };
		const client = new AcpClient(child, {
			notification: (method, params) => {
				if (owner) owner.onNotification(method, params);
				else if (replaying && REPLAYED.has(params?.update?.sessionUpdate)) {
					if (replayed.id === undefined || params.sessionId !== replayed.id) return;
					const id = messageIdOf(params.update);
					if (params.update.sessionUpdate === "user_message_chunk") replayed.turn = [];
					else if (id !== undefined && replayed.turn.at(-1) !== id) replayed.turn.push(id);
				}
				else if (early.length < 64) early.push([method, params]);
			},
			request: (method, params, id) => owner ? owner.onRequest(method, params, id) : Promise.reject(new AcpRpcError(-32601)),
			lost: error => owner?.markLost(error),
		});
		// A start Esc stopped closes its AGY behind the throw: that AGY got no prompt, so it runs nothing Pi must see stop, and the next message needn't wait for it to exit.
		const abandon = async (kind: AcpStartError["kind"] = "startup", detail = ""): Promise<never> => {
			const closing = new AcpOwner(child, seen, options.cwd, "", [], client, () => { }).close();
			if (kind === "stopped") void closing.catch(() => { }); else await closing;
			throw new AcpStartError(kind, detail);
		};
		const STOPPED = Symbol("stopped"), signal = options.signal, stopped = new Promise<never>((_, reject) => {
			const stop = () => reject(STOPPED);
			if (signal?.aborted) stop(); else signal?.addEventListener("abort", stop, { once: true });
		});
		stopped.catch(() => { });
		const request = (method: string, params: unknown) => Promise.race([client.request(method, params), stopped]);
		try {
			const init = await request("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { form: {} } }, clientInfo: { name: "pi-rbf-agy", version: "1" } });
			if (!isObject(init) || init.protocolVersion !== 1 || !isObject(init.agentCapabilities?.sessionCapabilities) || !isObject(init.agentCapabilities.sessionCapabilities.resume)) return await abandon();
			const version = isObject(init.agentInfo) && typeof init.agentInfo.version === "string" ? init.agentInfo.version : undefined;
			if (fork && !canFork(version)) return await abandon("version", version ?? "");
			let created: unknown;
			if (fork) {
				try {
					const copy = await request("session/fork", { sessionId: fork.source, cwd: options.cwd, mcpServers: [], _meta: { jetbrains: { air: { fork: { messageId: fork.at } } } } });
					if (!isObject(copy) || typeof copy.sessionId !== "string" || !copy.sessionId || copy.sessionId === fork.source) return await abandon("fork-point");
					replayed.id = copy.sessionId;
					const loaded = await request("session/load", { sessionId: copy.sessionId, cwd: options.cwd, mcpServers: [] });
					created = { ...copy, ...(isObject(loaded) ? loaded : {}), sessionId: copy.sessionId };
				}
				catch (error) {
					if (error instanceof AcpStartError) throw error;
					if (error === STOPPED) return await abandon("stopped");
					return isAcpSignInError(error) ? await abandon("sign-in") : error instanceof AcpRpcError ? await abandon("fork", error.wireMessage ?? "") : await abandon();
				}
				replaying = false;
				if (fork.handedOver ? !replayed.turn.includes(fork.at) : replayed.turn.at(-1) !== fork.at) return await abandon("fork-point");
			}
			else try { created = await request(resumeId ? "session/resume" : "session/new", resumeId ? { sessionId: resumeId, cwd: options.cwd, mcpServers: [] } : { cwd: options.cwd, mcpServers: [] }); }
			catch (error) { return await abandon(error === STOPPED ? "stopped" : isAcpSignInError(error) ? "sign-in" : "startup"); }
			const config = readConfig(isObject(created) ? created.configOptions : undefined);
			if (!isObject(created) || typeof created.sessionId !== "string" || !created.sessionId || (resumeId !== undefined && created.sessionId !== resumeId) || !config) return await abandon();
			owner = new AcpOwner(child, seen, options.cwd, created.sessionId, config, client, options.onLost ?? (() => { }), options.requests, isObject(init.agentCapabilities.sessionCapabilities.close));
			if (options.wakeAttachMs !== undefined) owner.wakeAttachMs = options.wakeAttachMs;
			owner.agyVersion = version;
			for (const [method, params] of early) owner.onNotification(method, params);
			return owner;
		}
		catch (error) {
			if (error instanceof AcpStartError) throw error;
			return await abandon(error === STOPPED ? "stopped" : "startup");
		}
	}

	private markLost(error: AcpLostError): void {
		if (this.lostReason) return;
		this.lostReason = error;
		if (this._state !== "retired") this._state = "ineligible";
		this.failPrompt?.(error); // a wake has no request of its own to fail
		try { this.onLost(error); } catch { }
	}

	private onNotification(method: string, params: any): void {
		if (this._state === "retired") return; // AGY may still talk while it answers session/close; none of it reaches Pi's turn, config or UI
		if (method !== "session/update" || !isObject(params) || params.sessionId !== this.acpSessionId || !isObject(params.update)) return;
		const u = params.update;
		if (!this.rel && !this.wake && this._state === "idle" && this.canWake() && typeof u.sessionUpdate === "string" && !NOT_A_WAKE_UPDATE.has(u.sessionUpdate)) {
			this.resetSteps();
			this.noteStep(u);
			this.startWake([{ kind: "update", update: u, turn: this.turnCounter }]);
			this.noteId(u);
			return;
		}
		this.noteId(u);
		this.noteStep(u);
		if (this.rel) {
			this.rel.lastFrameAt = Date.now();
			if (!this.rel.live) { this.rel.buffer.push({ kind: "update", update: u, turn: this.turnCounter }); return; }
		}
		else if (this.wake) {
			this.wake.lastFrameAt = Date.now();
			this.wake.frames++;
			if (!this.wake.attached) { this.wake.buffer.push({ kind: "update", update: u, turn: this.turnCounter }); return; } // every frame from the wake's first one waits for the provider
			if (this.wake.replied) { this.wake.after.push({ kind: "update", update: u, turn: this.turnCounter }); return; } // AGY's next turn, in the same read as the reply: the next wake's, not this run's
		}
		this.applyUpdate(u, this.turnCounter);
	}

	private noteId(u: any): void { const id = messageIdOf(u); if (id !== undefined && !this.ids.has(id)) this.ids.set(id, this.idEpoch); }

	private applyUpdate(u: any, turn: number): void {
		if (this.active !== undefined) this.shownId = messageIdOf(u) ?? this.shownId;
		switch (u.sessionUpdate) {
			case "agent_message_chunk": if (u.content?.type === "text" && typeof u.content.text === "string") { this.turnSpoke = true; this.active?.text(u.content.text); } break;
			case "agent_thought_chunk": if (u.content?.type === "text" && typeof u.content.text === "string") { this.turnSpoke = true; this.active?.thought(u.content.text); } break;
			case "tool_call":
			case "tool_call_update":
				if (this.inTurn && this.active !== undefined && typeof u.toolCallId === "string" && u.toolCallId.length > 0) { this.turnSpoke = true; this.active.tool?.(u as AcpToolUpdate, turn); }
				break;
			case "available_commands_update": {
				if (!Array.isArray(u.availableCommands)) break;
				this.commands = new Set(u.availableCommands.filter((c: any) => isObject(c) && typeof c.name === "string").map((c: any) => c.name));
				for (const wake of [...this.commandWaiters]) wake();
				break;
			}
			case "config_option_update": this.onConfigUpdate(readConfig(u.configOptions)); break;
			default: break;
		}
	}

	/**
	 * Each set_config_option gets a reply and, separately, an echo. An update that repeats a pair an unmatched call of this cycle reported is that call's echo: it changes
	 * nothing, and it may arrive before or after the prompt. Any other update is AGY's own change: it replaces the snapshot, and Pi stops trusting what it had confirmed.
	 */
	private onConfigUpdate(next: AcpConfigOption[] | undefined): void {
		if (!next) return;
		const pair = this.pairOf(next), at = this.expectedEchoes.findIndex(e => e.model === pair.model && e.thought === pair.thought);
		if (at >= 0) { this.expectedEchoes.splice(0, at + 1); return; }
		this.snapshot = next;
		this.configSource = "unsolicited";
		this.unsolicitedSeq++;
		if (this.inTurn && this.turnPair && (this.turnPair.model !== pair.model || this.turnPair.thought !== pair.thought)) this._diverged = true;
		this.ack = undefined;
	}

	private pairOf(config: readonly AcpConfigOption[]): { model: string; thought: string } {
		return { model: config.find(o => o.id === "model")?.currentValue ?? "", thought: config.find(o => o.id === "thought_level")?.currentValue ?? "" };
	}

	/** Routes AGY's permission and question requests. Client powers (`fs/*`, `terminal/*`, unknown) are never offered. */
	private async onRequest(method: string, params: any, id: RpcId): Promise<unknown> {
		if (this._state === "retired") {
			if (method === "session/request_permission") return { outcome: { outcome: "cancelled" } }; // nothing is shown for a chat Pi has retired
			throw new AcpRpcError(-32601);
		}
		const own = isObject(params) && params.sessionId === this.acpSessionId;
		if (own && (method === "session/request_permission" || method === "elicitation/create")) {
			const rel = this.rel;
			if (rel) {
				rel.lastFrameAt = Date.now();
				if (rel.stopping) return cancelledReply(method);
				return await new Promise<unknown>((resolve, reject) => { rel.buffer.push({ kind: "request", method, params, id, resolve, reject }); });
			}
			// A request between turns is AGY waking too: it waits, with the frames after it, for the provider to attach. Its reply goes out once the wake turn handles it.
			if (this.wake) { this.wake.lastFrameAt = Date.now(); this.wake.frames++; }
			const wake = this.wake ?? (this._state === "idle" && this.canWake() ? (this.resetSteps(), this.startWake()) : undefined);
			if (wake?.replied) return await new Promise<unknown>((resolve, reject) => { wake.after.push({ kind: "request", method, params, id, resolve, reject }); });
			if (wake && !wake.attached) return await new Promise<unknown>((resolve, reject) => { wake.buffer.push({ kind: "request", method, params, id, resolve, reject }); });
		}
		return await this.handleRequest(method, params, id, own);
	}

	private async handleRequest(method: string, params: any, id: RpcId, own: boolean): Promise<unknown> {
		if (method === "session/request_permission") {
			if (this.requestHandlers?.permission) return await this.requestHandlers.permission(params, id);
			const reject = own && Array.isArray(params.options) ? params.options.find((o: any) => isObject(o) && o.kind === "reject_once" && typeof o.optionId === "string") : undefined;
			return reject ? { outcome: { outcome: "selected", optionId: reject.optionId } } : { outcome: { outcome: "cancelled" } };
		}
		if (method === "elicitation/create") {
			if (own && this.requestHandlers?.question) {
				try {
					const reply = await this.requestHandlers.question(params, id);
					if (reply instanceof AcpReply) return reply;
				}
				catch (error) { if (error instanceof AcpRpcError) throw error; }
			}
			throw new AcpRpcError(-32603, "Pi could not show the question");
		}
		throw new AcpRpcError(-32601);
	}

	/** The pair AGY holds now, for the record of a turn that sends no `set_config_option` (a wake, or a message that takes AGY's running turn over), so nothing was confirmed for it. `effort` is null where AGY shows no thinking level. */
	heldPair(): { model: string; effort: string | null } { const p = this.pairOf(this.snapshot); return { model: p.model, effort: p.thought || null }; }

	/**
	 * Sets the one function called when AGY starts talking between turns. It must start a Pi turn that calls `attachWake`.
	 * `onDropped` is called after the attach timer has abandoned a wake that no turn picked up, and only then (not for a wake the provider abandons itself).
	 */
	setWakeListener(listener: (() => void) | undefined, onDropped?: () => void): void { this.wakeListener = listener; this.wakeDropped = onDropped; }

	/**
	 * Called with AGY's stop reason and the turn it closes (`turn`) when AGY replies to the prompt of a released turn, of a wake no run has attached to, or of a wake a run shows, at the moment it arrives. The
	 * provider settles that turn and the ones before it, never a later one. The call comes again, at the marker's place among the buffered frames, when a run plays the frames that were buffered before the reply.
	 * Not for a reply that comes while a message takes the turn over (it is held): AGY goes on under that message, which reports how it ends. If AGY refuses the message, or the message is sent again after
	 * AGY refused it with -32603, the held reply becomes AGY's word on the turn, and the call comes then.
	 * With no `stopReason`: a turn that goes back to idle with nobody left to say how it ended (a released wake that shows nothing, an ended one a new message drops, a wake nobody attached to).
	 * A retire does not call it: the provider settles a retire's rows itself, by whether the close verified the stop.
	 */
	setTurnEndListener(listener: ((...end: TurnEnd) => void) | undefined): void { this.turnEndListener = listener; }
	private turnEnd(...end: TurnEnd): void { try { this.turnEndListener?.(...end); } catch { /* a listener never alters the owner */ } }
	/** AGY's reply closed `turn`. A reply with no reason of its own says only that the turn is over: the call carries no turn then. */
	private closeTurn(stopReason: string | undefined, turn: number): void { if (stopReason === undefined) this.turnEnd(undefined, undefined); else this.turnEnd(stopReason, turn); }
	/** Frames a wake or message would show: a request, or an update that is not a bookkeeping one (`usage_update`, a settings or command-list change). */
	private static shows(buffer: BufferedFrame[]): boolean { return buffer.some(f => f.kind === "request" || (f.kind === "update" && !NOT_A_WAKE_UPDATE.has(f.update?.sessionUpdate))); }
	/**
	 * Plays buffered frames in order to the active handlers, which empties the buffer of all but held end markers. An end marker tells the provider the turn ended there, so the rows the frames before it created settle by AGY's reply.
	 * A held marker stays in the buffer: whether its message was accepted is decided by `goLive` and `refused`, not by who plays the frames.
	 */
	private playFrames(buffer: BufferedFrame[]): Promise<void>[] {
		const answers: Promise<void>[] = [], held = heldEnds(buffer);
		for (const frame of buffer.splice(0)) {
			if (frame.kind === "update") this.applyUpdate(frame.update, frame.turn);
			else if (frame.kind === "end") { if (!frame.held) this.closeTurn(frame.stopReason, frame.turn); }
			else answers.push(this.handleRequest(frame.method, frame.params, frame.id, true).then(frame.resolve, frame.reject));
		}
		buffer.push(...held);
		return answers;
	}

	private canWake(): boolean { return this.armed && this.wakeListener !== undefined && Date.now() >= this.wakeHoldUntil && this.lostReason === undefined; }

	private startWake(buffer: BufferedFrame[] = [], prompt?: PromptSlot) {
		if (!prompt) this.idEpoch++;
		const wake: NonNullable<typeof this.wake> = { buffer, attached: false, lastFrameAt: Date.now(), frames: 0, prompt, after: [] };
		wake.timer = setTimeout(() => {
			if (this.wake !== wake || wake.attached) return;
			if (wake.prompt) {
				this.wake = undefined;
				this.newReleased(wake.prompt, wake.buffer);
			}
			else this.abandonWake();
			try { this.wakeDropped?.(); } catch { /* the wake is gone either way */ }
		}, this.wakeAttachMs);
		wake.timer.unref?.();
		this.wake = wake;
		this._state = "waking";
		this.dropCounts = false;
		this.turnOpen = true; // a stop in the middle of a wake cannot be verified either
		queueMicrotask(() => { try { this.wakeListener?.(); } catch { /* the provider abandons the wake itself when it cannot start the turn */ } });
		return wake;
	}

	/**
	 * For a wake run Pi started after the owner had already given up on the wake: tells AGY to stop (session/cancel; AGY 1.5.10 and later also stop the conversation's subagents and background tasks) and holds
	 * off the next wake for a moment, as Esc does. The owner stays idle and usable.
	 */
	stopAbandonedWake(): void {
		this.wakeHoldUntil = Date.now() + WAKE_HOLDOFF_MS;
		this.client.notify("session/cancel", { sessionId: this.acpSessionId });
	}

	/** Answers every buffered request as Pi would for a turn that is over, applies the settings and command-list updates it held, and forgets the wake. For a wake Pi could not start, and for a retire. */
	abandonWake(): void {
		const wake = this.wake;
		if (!wake) return;
		clearTimeout(wake.timer);
		this.wake = undefined;
		this.turnOpen = false;
		this.move("waking", "idle");
		this.dropBuffer(wake.buffer);
		this.dropBuffer(wake.after);
		if (!wake.attached && this._state !== "retired") this.turnEnd(undefined, undefined);
	}

	/**
	 * No turn owns a settings or command-list update that arrived between turns, so it takes effect even though the turn that held it never ran: a snapshot that kept an old pair would let the next send skip its
	 * settings calls while AGY runs another one. Requests are answered as for a turn that is over. The answer chunks and tool frames are dropped.
	 */
	private dropBuffer(buffer: BufferedFrame[]): void {
		for (const frame of buffer.splice(0)) {
			if (frame.kind === "update" && (frame.update.sessionUpdate === "config_option_update" || frame.update.sessionUpdate === "available_commands_update")) { this.applyUpdate(frame.update, frame.turn); continue; }
			if (frame.kind === "request") answerCancelled(frame);
		}
	}

	/** Forgets a released turn: its timer, and its buffer as `dropBuffer` does. */
	private dropReleased(): void {
		const rel = this.rel;
		if (!rel) return;
		clearTimeout(rel.timer);
		this.rel = undefined;
		this.dropBuffer(rel.buffer);
		rel.onDropped?.();
	}

	private newReleased(prompt: PromptSlot | undefined, buffer: BufferedFrame[] = []): Released {
		const rel: Released = { buffer, prompt, ended: false, lastFrameAt: Date.now() };
		this.rel = rel;
		this._state = "released";
		this.turnOpen = true;
		if (!prompt) {
			// A released wake has no prompt to reply to: it ends after the quiet time, as a wake does. A request still waiting keeps it going.
			const tick = () => {
				if (this.rel !== rel || rel.ended) return;
				// While a request waits or the next message is being accepted (its dialog may be open), the silence starts again when that is over.
				if (rel.buffer.some(f => f.kind === "request") || this._state === "accepting") rel.lastFrameAt = Date.now();
				if (Date.now() - rel.lastFrameAt < this.releasedQuietMs) { rel.timer = setTimeout(tick, 50); rel.timer.unref?.(); return; }
				this.endReleased(rel);
			};
			rel.timer = setTimeout(tick, 50);
			rel.timer.unref?.();
		}
		return rel;
	}

	private endReleased(rel: Released): void {
		rel.ended = true;
		clearTimeout(rel.timer);
		if (this.rel === rel && this._state === "released") this.turnOpen = false;
	}

	/**
	 * Lets go of the running prompt or attached wake without stopping AGY: the `prompt()` or `attachWake()` waiting on it resolves as released, and every later frame and request waits in a buffer until the next
	 * prompt takes the turn over. Sends nothing and starts no timer but a released wake's quiet time. False when there is nothing to let go.
	 */
	release(): boolean {
		const run = this.releaseRun;
		if (!run) return false;
		if (this._state === "prompting") {
			const open = this.openPrompt;
			this.openPrompt = undefined;
			this.newReleased(open);
		}
		else if (this._state === "waking" && this.wake?.attached) {
			const wake = this.wake;
			clearTimeout(wake.timer);
			this.wake = undefined;
			this.newReleased(wake.prompt);
		}
		else return false;
		this.active = undefined;
		run();
		return true;
	}

	/**
	 * For a released turn no message took over, once Pi has nothing left to run. With its prompt open, the wake listener is called at once and that wake ends on the prompt's reply. Ended, it is shown as a wake
	 * only when it has frames to show. A released wake goes on as a wake, or back to idle with nothing buffered.
	 */
	showReleased(): void {
		const rel = this.rel;
		if (!rel || this._state !== "released") return;
		clearTimeout(rel.timer);
		if (!rel.prompt && !AcpOwner.shows(rel.buffer)) { this.dropReleased(); this._state = "idle"; this.turnOpen = false; this.armed = true; this.turnEnd(undefined, undefined); return; }
		this.rel = undefined;
		this._state = "idle";
		this.startWake(rel.buffer, rel.prompt);
	}

	/**
	 * Esc in the moment between two messages: `session/cancel`. With a prompt open, up to `graceMs` for its reply: `idle` on it, otherwise `ineligible` and `"timeout"`, for the provider to retire.
	 * With none open, no reply will come: buffered requests are answered as cancelled, and the owner is idle at once, `"unanswered"`: only `"stopped"` is AGY's reply to the cancel. `"lost"` when the owner is retired first (`close()`): AGY's stop is not known.
	 */
	async stopReleased(graceMs = 3_000): Promise<"stopped" | "unanswered" | "timeout" | "lost"> {
		const rel = this.rel;
		if (!rel || this._state !== "released") return "unanswered";
		this.client.notify("session/cancel", { sessionId: this.acpSessionId });
		this.wakeHoldUntil = Date.now() + WAKE_HOLDOFF_MS;
		rel.stopping = true;
		for (const frame of rel.buffer.filter(f => f.kind === "request")) answerCancelled(frame);
		rel.buffer = rel.buffer.filter(f => f.kind !== "request");
		const stopped = () => { if (this.rel !== rel) return; this.dropReleased(); this.turnOpen = false; this.armed = true; this.move("released", "idle"); };
		if (!rel.prompt || rel.ended) { stopped(); return "unanswered"; }
		const ended = await new Promise<"replied" | "dropped" | "timeout">(resolve => {
			const timer = setTimeout(() => resolve("timeout"), graceMs);
			rel.onPromptReply = () => { clearTimeout(timer); resolve("replied"); };
			rel.onDropped = () => { clearTimeout(timer); resolve("dropped"); };
		});
		if (ended === "replied") { stopped(); return "stopped"; }
		if (ended === "dropped") return "lost";
		if (this.rel === rel) { this.dropReleased(); this.move("released", "ineligible"); }
		return "timeout";
	}

	/**
	 * A prompt's reply, read in wire order. The reply to a released turn's own prompt, or to the prompt of a wake no run has attached to, ends that turn at once, and leaves a marker in the buffer for the frames before it.
	 * While a message is taking a released turn over it only leaves a held marker. The reply to the prompt of a wake a run shows ends the wake, and what AGY sends after it is the next turn's: it waits for the wake that starts. Any other reply reaches only the `prompt()` waiting for it, if one still is.
	 */
	private onPromptReply(slot: PromptSlot, value: unknown): void {
		if (this.openPrompt === slot) this.openPrompt = undefined;
		const rel = this.rel;
		const stopReason = isObject(value) && typeof value.stopReason === "string" ? value.stopReason : undefined;
		if (rel?.prompt === slot) {
			rel.prompt = undefined;
			this.armed = true;
			this.endReleased(rel);
			// A message is taking the turn over, from the start of `prompt()` until AGY accepts or refuses it. AGY closes the earlier prompt as the new one joins it and goes on under the new one, so the reply ends nothing yet.
			const turn = this.turnCounter++;
			if (this._state === "accepting") rel.buffer.push({ kind: "end", stopReason, turn, held: true });
			else { rel.buffer.push({ kind: "end", stopReason, turn }); this.closeTurn(stopReason, turn); }
			rel.onPromptReply?.(value, turn);
			return;
		}
		if (this.wake?.prompt === slot) {
			this.wake.prompt = undefined;
			const turn = this.turnCounter++;
			if (this.wake.attached) { this.wake.replied = true; this.resetSteps(); } // what comes next is a turn of its own: the steps of this one must not carry into it
			else this.wake.buffer.push({ kind: "end", stopReason, turn });
			this.closeTurn(stopReason, turn);
			this.armed = true;
			this.wake.onPromptReply?.();
			return;
		}
		slot.onReply?.(value);
	}

	/**
	 * The provider's side of a wake turn: replays what AGY sent since it started talking, in order, then maps every later frame as during a prompt (answer chunks, tool calls, requests).
	 * Ends when AGY has been silent for `quietMs` and nothing is `busy`, or when `signal` aborts (Esc: `session/cancel` goes to AGY, and no result comes back). Sends AGY nothing else.
	 * A wake that shows a released turn's open prompt ends on that prompt's reply instead, and Esc waits up to `cancelGraceMs` for it.
	 */
	async attachWake(handlers: AcpPromptHandlers, options: AcpWakeOptions = {}): Promise<AcpWakeResult> {
		const wake = this.wake;
		if (!wake || wake.attached || this._state !== "waking") throw new AcpLostError("no wake to attach");
		wake.attached = true;
		clearTimeout(wake.timer);
		this.active = handlers;
		this.shownId = undefined;
		this._diverged = false;
		// The pair the wake is measured against is frozen here, when the provider attaches, not when AGY first spoke: Pi's own settings step can still be running when a wake starts, and its calls (and their echoes, held
		// in the buffer) explain the change to the pair. It is the acknowledged pair, or the snapshot when an update nobody asked for cleared the acknowledgement. Frames held in the buffer are not in it yet, so a move
		// AGY made while the wake waited still reads as divergence when they replay.
		this.turnPair = this.ack ? { model: this.ack.model, thought: this.ack.thought } : this.pairOf(this.snapshot);
		const quietMs = options.quietMs ?? WAKE_QUIET_MS, busy = options.busy ?? (() => false), signal = options.signal;
		let timer: ReturnType<typeof setTimeout> | undefined, immediate: ReturnType<typeof setImmediate> | undefined, onAbort: (() => void) | undefined;
		try {
			let cancelling = false;
			const ended = await new Promise<AcpWakeResult["ended"]>((resolve, reject) => {
				let settled = false;
				const done = (fn: () => void) => {
					if (settled) return;
					settled = true;
					clearTimeout(timer);
					clearImmediate(immediate);
					if (signal && onAbort) signal.removeEventListener("abort", onAbort);
					fn();
				};
				this.failPrompt = error => done(() => reject(error));
				this.releaseRun = () => done(() => resolve("released"));
				wake.onPromptReply = () => done(() => resolve(cancelling ? "cancelled" : "quiet"));
				const check = () => {
					if (settled) return;
					if (wake.prompt) { timer = setTimeout(check, 50); return; }
					// While something is open (an approval dialog) the wake cannot end, and the silence starts again when it closes: AGY answers within moments of the reply.
					if (busy()) { wake.lastFrameAt = Date.now(); timer = setTimeout(check, 50); return; }
					const silent = Date.now() - wake.lastFrameAt;
					if (silent < quietMs) { timer = setTimeout(check, Math.max(5, Math.min(50, quietMs - silent))); return; }
					// Cross a pipe read before ending: after a stall, Node runs due timers before reading waiting output, and one setImmediate fires before the next read when check() runs inside a read
					// callback or its microtasks (as attachWake's first check() can). Recheck if any frame arrived in between: lastFrameAt is stamped before its handler runs, so a handler stall past quietMs
					// still reads as silent while the next chunk waits.
					const framesBefore = wake.frames;
					immediate = setImmediate(() => { immediate = setImmediate(() => {
						if (settled) return;
						if (busy() || wake.frames !== framesBefore || Date.now() - wake.lastFrameAt < quietMs) return check();
						done(() => resolve("quiet"));
					}); });
				};
				if (signal) {
					onAbort = () => {
						if (settled || cancelling) return;
						this.cancel();
						if (!wake.prompt) return done(() => resolve("cancelled"));
						cancelling = true;
						clearTimeout(timer);
						timer = setTimeout(() => done(() => reject(new AcpCancelTimeoutError())), options.cancelGraceMs ?? 3000);
					};
					if (signal.aborted) {
						// Esc came before the provider got here. The requests AGY held still go through the handler, which answers them for a stopped turn and records a permission as rejected because the turn stopped. Only the
						// requests leave the buffer: the settings and command-list updates in it belong to nobody, and abandonWake applies them below. The answer chunks and tool frames are dropped with the wake.
						const requests = wake.buffer.filter(frame => frame.kind === "request");
						wake.buffer = wake.buffer.filter(frame => frame.kind !== "request");
						for (const frame of requests) if (frame.kind === "request") void this.handleRequest(frame.method, frame.params, frame.id, true).then(frame.resolve, frame.reject);
						onAbort();
						return;
					}
					signal.addEventListener("abort", onAbort, { once: true });
				}
				void this.playFrames(wake.buffer);
				check();
			});
			const diverged = this._diverged;
			const own = this.shownId !== undefined ? { messageId: this.shownId } : {};
			if (ended === "released") return { ended, diverged, ...own };
			if (ended === "cancelled") this.wakeHoldUntil = Date.now() + WAKE_HOLDOFF_MS;
			this.expectedEchoes = [];
			const after = wake.after.splice(0);
			this.abandonWake(); // a request still waiting (Esc came before it was handled) gets the reply for a stopped turn; the owner is idle again
			// What AGY sent in the same read as its reply is its next turn: a wake of its own, unless the owner cannot wake (Pi holds off after an Esc, the link is lost or retired, or no one listens for a wake).
			if (this.state === "idle" && AcpOwner.shows(after) && this.canWake()) this.startWake(after); else this.dropBuffer(after);
			return { ended, diverged, ...own };
		}
		catch (error) {
			this.move("waking", "ineligible"); // before abandonWake, which would put an owner back to idle
			this.abandonWake();
			this.turnOpen = true; // a wake that fails has no reply to say AGY stopped
			throw error;
		}
		finally {
			clearTimeout(timer);
			clearImmediate(immediate);
			if (this.active === handlers) this.active = undefined;
			this.failPrompt = undefined;
			this.releaseRun = undefined;
			wake.onPromptReply = undefined;
			this.turnPair = undefined;
		}
	}

	/** Names in AGY's command list, or undefined if the list has not arrived within `ms`. */
	async commandList(ms: number): Promise<Set<string> | undefined> {
		if (this.commands) return this.commands;
		await new Promise<void>(resolve => {
			const done = () => { clearTimeout(timer); this.commandWaiters.delete(done); resolve(); };
			const timer = setTimeout(done, ms);
			this.commandWaiters.add(done);
		});
		return this.commands;
	}

	/**
	 * Sets model, then thinking level, and trusts only AGY's replies. Throws AcpConfigError before anything is sent to the model.
	 * A fixed-effort model (no `thought`) sets the model only and reports the thinking level AGY holds.
	 */
	async configure(selection: AcpSelection): Promise<{ model: string; effort: string | null }> {
		if (this.ack && this.ack.selection.model === selection.model && this.ack.selection.thought === selection.thought) return this.report(selection);
		this.ack = undefined;
		this.expectedEchoes = [];
		const wanted: Array<[string, string]> = [["model", selection.model], ...(selection.thought !== undefined ? [["thought_level", selection.thought] as [string, string]] : [])];
		const current = (id: string) => this.snapshot.find(o => o.id === id)?.currentValue;
		// A second pass re-sends both settings once, when an update no call of Pi's explains landed during the first.
		for (let pass = 1; pass <= 2; pass++) {
			const before = this.unsolicitedSeq, force = this.configSource === "unsolicited" || pass === 2;
			for (const [id, value] of wanted) {
				// Each value is checked against the latest snapshot right before it is sent: the model against the current one, the effort against the one the model's reply returned.
				// AGY offers the thinking levels of the model it holds (Flash has no xhigh, an Orchestrator no thought_level at all), so a check made before the model call would use the model being left.
				if (!this.snapshot.find(o => o.id === id)?.options.some(o => o.value === value)) throw new AcpConfigError("unsupported");
				if (!force && current(id) === value) continue;
				let reply: unknown;
				// The reply's snapshot and its expected echo are noted when the reply is read (onResult), not here: AGY writes the echo right behind the reply, often in the same read, and the client handles the
				// whole read before this continuation runs, so an echo noted only here would meet no expectation and count as AGY's own change.
				try { reply = await this.client.request("session/set_config_option", { sessionId: this.acpSessionId, configId: id, value }, { onResult: result => this.noteConfigReply(result) }); }
				catch (error) { if (error instanceof AcpLostError) throw error; throw new AcpConfigError("not-confirmed"); }
				if (!readConfig(isObject(reply) ? reply.configOptions : undefined)) throw new AcpConfigError("not-confirmed");
			}
			if (this.unsolicitedSeq !== before) continue;
			for (const [id, value] of wanted) if (current(id) !== value) throw new AcpConfigError("not-confirmed");
			const pair = this.pairOf(this.snapshot);
			this.ack = { model: pair.model, thought: pair.thought, selection: { ...selection } };
			return this.report(selection);
		}
		throw new AcpConfigError("not-confirmed");
	}

	/** A `set_config_option` reply, in wire order: its snapshot is what AGY now holds, and an update that repeats its pair is that call's echo. */
	private noteConfigReply(result: unknown): void {
		const next = readConfig(isObject(result) ? result.configOptions : undefined);
		if (!next) return;
		this.snapshot = next;
		this.configSource = "reply";
		this.expectedEchoes.push(this.pairOf(next));
	}

	private report(selection: AcpSelection): { model: string; effort: string | null } {
		return { model: selection.model, effort: selection.thought ?? this.snapshot.find(o => o.id === "thought_level")?.currentValue ?? null };
	}

	/** Checks that the `session/prompt` frame fits under the outbound byte cap before dispatch evidence is written. */
	checkPromptSize(input: string | readonly AcpPromptBlock[], maxOutboundBytes?: number): void {
		this.client.checkOutboundSize("session/prompt", { sessionId: this.acpSessionId, prompt: promptBlocks(input) }, maxOutboundBytes);
	}

	/** Sends `session/cancel` for the running turn if one is in flight. */
	cancel(): void {
		if (this.inTurn) this.client.notify("session/cancel", { sessionId: this.acpSessionId });
	}

	/**
	 * Sends one `session/prompt`. Resolves with AGY's own result, or as released (`release()`); rejects on connection loss or cancel grace timeout (the outcome is then unknown), and with `AcpRpcError` on a refusal.
	 * From `idle`, a `-32602` before AGY sent anything of the turn is a known refusal, and the owner stays idle; after that it is an unknown outcome like any other error.
	 * From `released`, or `waking` before a run attached, it takes AGY's running turn over: frames keep buffering until AGY has accepted the message (the earlier prompt's reply or 1 s without a refusal; with images,
	 * only 3 s without a refusal), then play to `handlers`. A `-32602` before that, or a `-32603` with no request buffered, shows nothing and leaves the turn released. An approval or question in the buffer is answered under this
	 * message before the prompt goes out, because AGY refuses a prompt while one is open (`-32603`); one that slips in just after it is answered the same way, and the prompt is sent again once. A second `-32603`
	 * also leaves the turn released, with what was played already shown.
	 */
	async prompt(input: string | readonly AcpPromptBlock[], handlers: AcpPromptHandlers, options?: { signal?: AbortSignal; cancelGraceMs?: number; maxOutboundBytes?: number; compaction?: boolean }): Promise<AcpPromptResult> {
		if (this._state === "released" && this.rel?.ended && !this.rel.prompt && !AcpOwner.shows(this.rel.buffer)) { this.dropReleased(); this._state = "idle"; this.turnEnd(undefined, undefined); }
		if (this._state === "waking" && this.wake && !this.wake.attached) {
			const wake = this.wake;
			clearTimeout(wake.timer);
			this.wake = undefined;
			this.newReleased(wake.prompt, wake.buffer);
		}
		const rel = this._state === "released" ? this.rel : undefined;
		if (this._state !== "idle" && !rel) throw Object.assign(new AcpLostError("not idle"), { unsent: true });
		if (!options?.compaction) this.dropCounts = false;
		const blocks = promptBlocks(input), images = blocks.some(b => b.type === "image");
		const signal = options?.signal, cancelGraceMs = options?.cancelGraceMs ?? 3000;
		this.turnOpen = true;
		this._diverged = false;
		this.turnSpoke = false;
		// A takeover skipped the settings step, so divergence is measured against the pair AGY holds.
		this.turnPair = this.ack ? { model: this.ack.model, thought: this.ack.thought } : rel ? this.pairOf(this.snapshot) : undefined;
		if (rel) this._state = "accepting";
		else { this.resetSteps(); this._state = "prompting"; this.active = handlers; }
		const slot: PromptSlot = {};
		let settled = false, sent = false, retried = false, cancelling = false, endResult: AcpPromptResult | undefined;
		let acceptTimer: ReturnType<typeof setTimeout> | undefined, cancelTimer: ReturnType<typeof setTimeout> | undefined, onAbort: (() => void) | undefined, stopAccepting: ((value?: unknown, turn?: number) => void) | undefined, stopUnconfirmed: (() => void) | undefined;
		const fail = (error: AcpLostError) => { if (!settled) this.turnOpen = true; done(() => reject(error)); }, released = () => done(() => resolve({ stopReason: "end_turn", diverged: this._diverged, usage: this.lastTurnUsage, released: true, ...ownId() }));
		let epoch = -1;
		const ownId = (): { messageId?: string } => { const own = rel === undefined ? [...this.ids].filter(([, at]) => at === epoch).at(-1)?.[0] : undefined; return own !== undefined ? { messageId: own } : {}; };
		let resolve!: (result: AcpPromptResult) => void, reject!: (error: unknown) => void;
		const result = new Promise<AcpPromptResult>((res, rej) => { resolve = res; reject = rej; });
		const done = (fn: () => void) => {
			if (settled) return;
			settled = true;
			clearTimeout(acceptTimer);
			clearTimeout(cancelTimer);
			if (signal && onAbort) signal.removeEventListener("abort", onAbort);
			slot.onReply = undefined;
			if (rel && rel.onPromptReply !== undefined && this.rel === rel) rel.onPromptReply = undefined;
			if (this.failPrompt === fail) this.failPrompt = undefined;
			if (this.releaseRun === released) this.releaseRun = undefined;
			if (this.active === handlers && this._state !== "prompting") this.active = undefined;
			if (this.active === undefined && this._state !== "prompting" && this._state !== "waking") this.turnPair = undefined;
			fn();
		};
		const accepting = () => rel !== undefined && this.rel === rel && this._state === "accepting";
		const play = (buffer: BufferedFrame[]) => this.playFrames(buffer);
		const heldEnd = () => rel ? heldEnds(rel.buffer).at(-1) : undefined;
		const goLive = () => {
			if (!accepting() || cancelling) return;
			clearTimeout(acceptTimer);
			clearTimeout(rel!.timer);
			this.rel = undefined;
			this._state = "prompting";
			this.openPrompt = slot;
			this.active = handlers;
			void play(rel!.buffer);
		};
		const ended = (value: unknown) => {
			if (!isObject(value) || typeof value.stopReason !== "string") { this.move("prompting", "ineligible"); this.move("accepting", "ineligible"); return done(() => reject(new AcpLostError("invalid prompt result"))); }
			goLive(); // its own reply inside the wait: what AGY sent before it shows first
			if (this.openPrompt === slot) this.openPrompt = undefined;
			const diverged = this._diverged;
			this.active = undefined;
			this.turnOpen = false;
			this.armed = true; // from here on, frames between turns can be AGY waking
			this.expectedEchoes = []; // an echo that lands after the result is an update nobody asked for
			this.move("prompting", "idle");
			const u = value.usage;
			// Resolved when the request settles, after the rest of the read: a link that breaks right behind the reply still fails the turn.
			endResult = { stopReason: value.stopReason, turn: this.turnCounter++, ...ownId(), diverged, usage: isObject(u) ? { input: tokens(u.inputTokens), output: tokens(u.outputTokens), cacheRead: tokens(u.cachedReadTokens), cacheWrite: tokens(u.cachedWriteTokens), totalTokens: tokens(u.totalTokens) } : undefined };
		};
		const refused = (error: AcpRpcError) => {
			rel!.live = false;
			this.active = undefined;
			this._state = "released";
			this.turnOpen = !!rel!.prompt || !rel!.ended;
			// AGY's reply to the earlier prompt came while this message was joining it, and nothing takes the turn over now: that reply says how the turn ended.
			const held = heldEnds(rel!.buffer);
			for (const marker of held) delete marker.held;
			if (held.length) this.closeTurn(held.at(-1)!.stopReason, held.at(-1)!.turn);
			done(() => reject(error));
		};
		const answerThenSend = async () => {
			rel!.live = true;
			this.active = handlers;
			await Promise.allSettled(play(rel!.buffer));
			await new Promise(r => setImmediate(r)); // the replies are written before the prompt
			if (!settled && !cancelling && accepting()) send();
		};
		const send = () => {
			sent = true;
			epoch = ++this.idEpoch;
			this.lastTurnUsage = undefined;
			const req = this.client.request("session/prompt", { sessionId: this.acpSessionId, prompt: blocks }, { timeoutMs: null, maxOutboundBytes: options?.maxOutboundBytes, onResult: value => this.onPromptReply(slot, value) });
			if (!rel) this.openPrompt = slot;
			else {
				rel.live = false;
				this.active = undefined;
				acceptTimer = setTimeout(goLive, images ? ACCEPT_IMAGES_MS : ACCEPT_MS);
				// A reply to the earlier prompt can cross a message with images on the wire, and AGY refuses images after it: only the wait accepts one.
				rel.onPromptReply = images ? () => { this.lastTurnUsage = undefined; } : () => { this.lastTurnUsage = undefined; goLive(); };
			}
			req.then(() => { const r = endResult; if (r) done(() => resolve(r)); }, error => {
				if (settled) return;
				if (cancelling && stopAccepting) {
					if (error instanceof AcpRpcError && (error.code === -32602 || error.code === -32603)) sent = false;
					// Refused after Esc: the turn it was to take over may still be open, and only that prompt's reply says AGY stopped.
					if (this.rel === rel && rel?.prompt) { rel.onPromptReply = stopAccepting; return; }
					return heldEnd() ? stopAccepting!({ stopReason: heldEnd()!.stopReason }, heldEnd()!.turn) : stopUnconfirmed!();
				}
				if (accepting() && error instanceof AcpRpcError && (error.code === -32602 || error.code === -32603)) {
					if (error.code === -32603 && !retried && rel!.buffer.some(f => f.kind === "request")) {
						// AGY did not take this send, so a reply to the earlier prompt that came before it did not come as AGY took the turn over: it ended that turn. Reading, not probed against real AGY.
						for (const marker of heldEnds(rel!.buffer)) delete marker.held;
						retried = true; sent = false; clearTimeout(acceptTimer); rel!.onPromptReply = undefined; return void answerThenSend();
					}
					return refused(error);
				}
				// From idle, a refusal before AGY sent anything leaves the owner usable. Anything else leaves the outcome unknown.
				if (!rel && isAcpUpFrontRefusal(error) && !this.turnSpoke && !this._diverged) {
					this.turnOpen = false;
					this.expectedEchoes = [];
					if (this.openPrompt === slot) this.openPrompt = undefined;
					this.move("prompting", "idle");
				}
				else {
					this.turnOpen = true;
					this.move("prompting", "ineligible");
					this.move("accepting", "ineligible");
				}
				done(() => reject(error));
			});
		};
		onAbort = () => {
			if (settled || cancelling) return;
			cancelling = true;
			if (!accepting()) {
				this.cancel();
				cancelTimer = setTimeout(() => { this.move("prompting", "ineligible"); done(() => reject(new AcpCancelTimeoutError())); }, cancelGraceMs);
				return;
			}
			// Not accepted yet: buffered requests are answered as cancelled, AGY is told to stop, and Pi waits for the reply of the newest prompt it has open.
			for (const frame of rel!.buffer) if (frame.kind === "request") answerCancelled(frame);
			rel!.buffer = rel!.buffer.filter(f => f.kind !== "request");
			rel!.stopping = true;
			this.client.notify("session/cancel", { sessionId: this.acpSessionId });
			this.wakeHoldUntil = Date.now() + WAKE_HOLDOFF_MS;
			const stopWith = (unconfirmed: boolean, repliedWith?: string, turn?: number) => {
				if (this.rel === rel) this.dropReleased();
				this.active = undefined;
				this.turnOpen = false;
				this.armed = true;
				this.move("accepting", "idle");
				this.move("prompting", "idle");
				done(() => resolve({ stopReason: "cancelled", diverged: this._diverged, usage: undefined, ...(unconfirmed ? { unconfirmed } : {}), ...(sent ? {} : { unsent: true }), ...(repliedWith !== undefined ? { repliedWith, turn: turn ?? this.turnCounter++ } : {}) }));
			};
			stopAccepting = (value, turn) => stopWith(false, isObject(value) && typeof value.stopReason === "string" ? value.stopReason : undefined, turn);
			stopUnconfirmed = () => stopWith(true);
			if (sent) slot.onReply = stopAccepting;
			else if (rel!.prompt) rel!.onPromptReply = stopAccepting;
			else return heldEnd() ? stopAccepting({ stopReason: heldEnd()!.stopReason }, heldEnd()!.turn) : stopUnconfirmed();
			cancelTimer = setTimeout(() => {
				if (this.rel === rel) this.dropReleased();
				this.move("accepting", "ineligible");
				this.move("prompting", "ineligible");
				done(() => reject(new AcpCancelTimeoutError()));
			}, cancelGraceMs);
		};
		this.failPrompt = fail;
		this.releaseRun = released;
		slot.onReply = ended;
		if (signal) {
			if (signal.aborted) onAbort();
			else signal.addEventListener("abort", onAbort, { once: true });
		}
		if (!settled && !cancelling) {
			if (rel?.buffer.some(f => f.kind === "request")) void answerThenSend();
			else send();
		}
		try { return await result; }
		catch (error) {
			if (!sent && (error instanceof AcpLostError || error instanceof AcpCancelTimeoutError)) error.unsent = true;
			throw error;
		}
	}

	/** Marks the owner unusable without touching the child (an uncertain outcome, a failed save). */
	markIneligible(): void { if (this._state !== "retired") this._state = "ineligible"; }

	/** A retire during the prompt must stay retired when the prompt settles. */
	private move(from: AcpState, to: AcpState): void { if (this._state === from) this._state = to; }

	/**
	 * Ask AGY to close the session (so it stops its subagents and background tasks) and wait up to 2 s for the reply; then close stdin, TERM after 2 s, KILL 1 s later,
	 * all inside the 15 s settlement deadline. A running turn fails as lost at once, whatever AGY answers. Idempotent.
	 */
	close(): Promise<CleanupOutcome> {
		if (this.closing) return this.closing;
		const midTurn = this.turnOpen;
		this._state = "retired";
		this.failPrompt?.(new AcpLostError("closed by Pi"));
		this.abandonWake();
		this.dropReleased();
		// Deferred one tick so `closing` is set before anything below can call back into close() (a write that fails reports the loss).
		return this.closing = Promise.resolve().then(async () => {
			const deadline = performance.now() + BOUNDS.SETTLEMENT_DEADLINE_MS;
			const waitFor = async (ready: () => boolean, ms: number) => {
				const end = Math.min(deadline, performance.now() + ms);
				while (!ready() && performance.now() < end) await new Promise(r => setTimeout(r, 10));
				return ready();
			};
			await this.closeSession(Math.min(SESSION_CLOSE_REPLY_MS, deadline - performance.now()));
			this.client.closeInput();
			let escalated = false;
			if (this.child.pid !== undefined) {
				if (!await waitFor(() => this.seen.exit !== undefined, BOUNDS.IDLE_CLOSE_GRACE_MS)) {
					escalated = true;
					try { this.child.kill("SIGTERM"); } catch { }
					if (!await waitFor(() => this.seen.exit !== undefined, BOUNDS.SIGTERM_GRACE_MS)) {
						try { this.child.kill("SIGKILL"); } catch { }
						await waitFor(() => this.seen.exit !== undefined, BOUNDS.SIGTERM_GRACE_MS);
					}
				}
				await waitFor(() => this.seen.closed, BOUNDS.PIPE_DRAIN_MS);
			}
			const complete = this.child.pid === undefined || (this.seen.exit !== undefined && this.seen.closed);
			let classification: CleanupOutcome["classification"] = "stop-unverified";
			if (this.child.pid === undefined && complete) classification = "not-started";
			else if (complete && !escalated && !midTurn && this.seen.exit?.code === 0 && this.seen.exit.signal === null) classification = "clean";
			return Object.freeze({ classification, retirement: complete ? "complete" : performance.now() >= deadline ? "expired" : "unknown" } as CleanupOutcome);
		});
	}

	/** Sends `session/close` and resolves on the reply, an error, the loss of the link or after `ms`, whichever comes first. Sends nothing to a child that is gone or did not advertise `close`. */
	private async closeSession(ms: number): Promise<void> {
		if (!this.offersClose || !this.acpSessionId || this.client.lostError || this.child.pid === undefined || this.seen.exit !== undefined) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const reply = this.client.request("session/close", { sessionId: this.acpSessionId }, { timeoutMs: null }).then(() => undefined, () => undefined);
		await Promise.race([reply, new Promise<void>(resolve => { timer = setTimeout(resolve, Math.max(0, ms)); })]);
		clearTimeout(timer);
	}
}
