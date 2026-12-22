import { arr, editor, obj, oneOf, participant, str } from "@earendil-works/pi-roam/v1";
import { ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { agyPlugin } from "./plugin.ts";

export const Agy = agyPlugin.thing("agy", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	ticks: {},
	input: obj({}),
});

export const AGY_TYPE = "agy" as ProviderTypeId;
export const AGY_API = "agy";

// The server names the Mac's owner with each request, because a worker can't look them up.
export const OWNER_ID = "RBF_AGY_OWNER_ID";
export const OWNER_NAME = "RBF_AGY_OWNER_NAME";

export const STEP_TOOL = "agy_step";
export type StepState = "ran" | "failed" | "no" | "left" | "unknown";

export type TurnState = "finished" | "stopped" | "unknown";
export type OutcomeReason = "limit" | "declined" | "refused" | "stop" | "switched" | "unconfirmed" | "lost" | "restarted" | "odd";
export type LineReason = "newContext" | "limit" | "declined" | "stop" | "switched" | "unconfirmed" | "lost" | "restarted" | "odd";
export type RefusalReason =
	| "signIn"
	| "noStart"
	| "noSwitch"
	| "size"
	| "command"
	| "noCommandList"
	| "notOwner"
	| "image"
	| "machine"
	| "missedMessages"
	| "unknownOutcome"
	| "tooSoon"
	| "refused";

// Tom's sessions store these names and fields. Changing one orphans what is already there.
export const ChatEntry = agyPlugin.entry<{ session: string; folder: string }>("chat");
/** `messages` are entries of the chat. `submissions` were still in Roam's queue, and got their entry later or never. `own`: AGY started this work by itself. */
export const SentEntry = agyPlugin.entry<{ turn: string; messages: number[]; submissions: number[]; model: string; effort: string | null; own: boolean }>("sent");
export const OutcomeEntry = agyPlugin.entry<{ turn: string; state: TurnState; reason: OutcomeReason | null }>("outcome");
/** `heard`: AGY already had a message that Stop gave back to Tom. */
export const LineEntry = agyPlugin.entry<{ turn: string; reason: LineReason; heard: boolean }>("line");
export const RefusedEntry = agyPlugin.entry<{ messages: number[]; submissions: number[]; reason: RefusalReason; about: string[] }>("refused");
export const WakeEntry = agyPlugin.entry<Record<string, never>>("wake");

/** turn.ts says this number in a step's words. */
const APPROVAL_MS = 15 * 60_000;
export const Approval = agyPlugin.request("approval", {
	version: 1,
	/** `what` is the command, the file, or AGY's own title. `more` has a line for each other thing AGY sends. */
	input: obj({ kind: oneOf("askCommand", "askOutside", "askFile", "askOther"), what: str(), more: arr(str()) }),
	answer: obj({}),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	// The step waits for the answer itself. A notice would start a run of its own.
	notice: false,
	lasts: APPROVAL_MS,
	// Roam's Inbox leaves this out, so the card's own title is in its description.
	title: messages.message("agy"),
	describe: ({ kind, what, more }) => [messages.in(undefined)(kind), what, ...more].join("\n"),
	waiting: "Waiting for you",
});
