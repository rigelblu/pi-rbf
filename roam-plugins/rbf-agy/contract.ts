import { arr, bool, editor, int, invalid, nul, num, obj, oneOf, opt, participant, Session, SessionId, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { checkFits, misfit } from "./lib/question-typed.ts";
import { messages } from "./messages.ts";
import { agyPlugin } from "./plugin.ts";

export const Agy = agyPlugin.thing("agy", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	ticks: {},
	input: obj({}),
});

/** `used`: none after `/compact`, until AGY's next count. `limit`: where AGY shortens the chat, by Tom's settings. It's `size`, all that the model can hold, when they don't say or say more. */
const NowState = { subagents: arr(str()), context: union([obj({ used: union([int(), nul()]), limit: int(), size: int(), provider: str() }), nul()]) };
const Now = obj({ conversation: ConversationKey, ...NowState });
/** What AGY is doing in one conversation. A chat with nothing to say has none. */
export type Now = Static<typeof Now>;
/** The session's worker serves it to the pages. The feed itself isn't stored. */
export const AgyNow = agyPlugin.remote("now", {
	version: 3,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: NowState,
	ticks: { read: { gives: ["subagents", "context"] } },
});
export const NowRows = agyPlugin.registry<readonly Now[], readonly Now[]>("now-rows", { version: 1 });

export const AGY_TYPE = "agy" as ProviderTypeId;
export const AGY_API = "agy";

// The server names the Mac's owner with each request, because a worker can't look them up.
export const OWNER_ID = "RBF_AGY_OWNER_ID";
export const OWNER_NAME = "RBF_AGY_OWNER_NAME";

export const STEP_TOOL = "agy_step";
export type StepState = "ran" | "failed" | "no" | "left" | "unknown";

export type TurnState = "finished" | "stopped" | "unknown";
export type OutcomeReason = "limit" | "declined" | "refused" | "stop" | "switched" | "unconfirmed" | "diverged" | "lost" | "restarted" | "odd";
export type LineReason = "newContext" | "limit" | "declined" | "stop" | "switched" | "unconfirmed" | "diverged" | "lost" | "restarted" | "odd" | "lateAnswer" | "leftOut" | "damaged" | CompactReason;
/** What the chat says of a `/compact`. From `compactNot` on, nothing went to AGY. */
export type CompactReason =
	| "compacted"
	| "compactCancelled"
	| "compactWords"
	| "compactRefused"
	| "compactUnsure"
	| "compactUnsafe"
	| "compactSwitched"
	| "compactNot"
	| "compactInstructions"
	| "compactNothing"
	| "compactMissing"
	| "compactNoList";
export type RefusalReason =
	| "signIn"
	| "noStart"
	| "noSwitch"
	| "size"
	| "command"
	| "noCommandList"
	| "notOwner"
	/** Only in chats from before AGY got pictures. */
	| "image"
	| "machine"
	| "missedMessages"
	| "unknownOutcome"
	| "tooSoon"
	| "refused";

// Tom's sessions store these names and fields. Changing one orphans what is already there.
export const ChatEntry = agyPlugin.entry<{ session: string; folder: string }>("chat");
/** AGY has a message when one of these names it, and no `RefusedEntry` does. `own`: AGY started this work by itself. */
export const SentEntry = agyPlugin.entry<{ turn: string; messages: number[]; model: string; effort: string | null; own: boolean }>("sent");
/** AGY's own last word on how many tokens it holds and how many its model can, and which model and provider that was. */
export type Holds = { used: number; size: number; model: string; provider: string };
/** Without `used` after `/compact`, until AGY's next count. */
export type Held = Omit<Holds, "used"> & { used: number | null };
export const OutcomeEntry = agyPlugin.entry<{ turn: string; state: TurnState; reason: OutcomeReason | null; holds?: Holds }>("outcome");
/** AGY gets `/compact` for this task of Roam's right after. The rest is what AGY held before, as far as it said. */
export const CompactEntry = agyPlugin.entry<{ task: number; size: number | null; model: string | null; provider: string | null }>("compact");
/** `about`: the names of the pictures, for `leftOut` and `damaged`. AGY's words, or why not, for a `/compact`. */
export type Line = { turn: string; reason: LineReason; about?: string[] };
export const LineEntry = agyPlugin.entry<Line>("line");
/** `submissions` were still in Roam's queue, and get their entry later or never. */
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
	title: messages.message("card"),
	describe: ({ kind, what, more }) => [messages.in(undefined)(kind), what, ...more].join("\n"),
	waiting: "Waiting for you",
});

/** The most Roam allows. A question waits for Tom, and ends with AGY's turn. */
const QUESTION_MS = 90 * 24 * 60 * 60_000;
/**
 * AGY's question. Roam's own `Question` takes only one of its choices, so words beside a pick can't go through it.
 * Roam keeps the first shape it saw for a version: a changed one needs a new version and a migration.
 */
export const AgyQuestion = agyPlugin.request("question", {
	version: 1,
	input: obj({
		/** What AGY says above its questions. Empty when it only counts them. */
		message: str(),
		/** Whether "check it first" may be offered. */
		check: bool(),
		questions: arr(
			obj({
				/** The question, then its longer description if it has one. */
				text: arr(str()),
				kind: oneOf("one", "many", "yesno", "text", "number"),
				/** `gain` and `cost` are empty when AGY gave none. */
				options: arr(obj({ name: str(), gain: str(), cost: str(), recommended: bool() })),
				writeIn: bool(),
				/** What a text or a number has to be, in words. */
				says: str(),
				fits: obj({ format: opt(oneOf("email", "uri", "date", "date-time")), minLength: opt(int()), maxLength: opt(int()), integer: opt(bool()), minimum: opt(num()), maximum: opt(num()) }),
			}),
		),
	}),
	/** One entry for each question. `picks` count from 1. `check`: no picks, and words only in the first entry. */
	answer: obj({ how: oneOf("answer", "check"), answers: arr(obj({ picks: arr(int()), text: str() })) }),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	// The step waits for the answer itself. A notice would start a run of its own.
	notice: false,
	lasts: QUESTION_MS,
	title: messages.message("card"),
	describe: ({ questions }) => {
		const [first, ...more] = questions;
		return [first?.text[0] ?? "", ...(more.length === 0 ? [] : [messages.in(undefined)("andMore", more.length)])].join(" ");
	},
	validateAnswer: ({ check, questions }, { how, answers }) => {
		const fits = answers.length === questions.length && (how === "check" ? check && answers.every(({ picks, text }, i) => picks.length === 0 && (i === 0 ? checkFits(text) : text === "")) : questions.every((question, i) => misfit(question, answers[i]!) === undefined));
		if (!fits) throw invalid("args", "rbf.agy: the answer doesn't fit AGY's question", { message: messages.message("misfit") });
	},
	waiting: "Waiting for you",
});
