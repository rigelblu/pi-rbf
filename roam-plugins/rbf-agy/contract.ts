import { editor, obj } from "@earendil-works/pi-roam/v1";
import { ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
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
export type LineReason = "newContext" | "limit" | "declined" | "switched" | "unconfirmed" | "lost" | "restarted" | "odd";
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
export const SentEntry = agyPlugin.entry<{ turn: string; messages: number[]; model: string; effort: string | null }>("sent");
export const OutcomeEntry = agyPlugin.entry<{ turn: string; state: TurnState; reason: OutcomeReason | null }>("outcome");
export const LineEntry = agyPlugin.entry<{ turn: string; reason: LineReason }>("line");
export const RefusedEntry = agyPlugin.entry<{ messages: number[]; reason: RefusalReason; about: string[]; drawn: boolean }>("refused");
