import type { MessageData } from "@earendil-works/pi-roam/v1";
import type { Line, RefusalReason } from "./contract.ts";
import { agyPlugin } from "./plugin.ts";

const formatted = new Intl.NumberFormat("en");
/** As Roam writes its own figures. */
const short = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1, maximumSignificantDigits: 3, roundingPriority: "lessPrecision" });
const tokens = (count: number) => short.format(count);

const listed = (names: readonly string[]) => new Intl.ListFormat("en").format(names);

// The keys from `newContext` on are the reasons that contract.ts stores in Tom's sessions.
export const messages = agyPlugin.messages({
	en: {
		agy: "Antigravity (harness)",
		card: "AGY",
		notInstalled: "AGY wasn't found at ~/.local/bin/agy. Install it there, then press Refresh models.",
		signedOut: "AGY isn't signed in on this Mac. Run agy in a terminal, sign in, then press Refresh models.",
		noList: "AGY didn't list its models. Press Refresh models to try again.",
		nothingToSend: "Nothing to send to AGY.",
		askCommand: "AGY asks to run a command",
		askOutside: "AGY asks to run a command outside its sandbox",
		askFile: "AGY asks to change a file",
		askOther: "AGY asks for permission",
		andMore: (count: number) => `and ${count} more`,
		misfit: "That answer doesn't fit AGY's question.",
		send: "Send",
		checkFirst: "Check it first",
		checkFirstHint: "AGY runs /convo-is-very-best on its pick, then asks you again.",
		askInChat: "Ask me in the chat",
		recommended: "recommended",
		ownAnswer: "My own answer",
		noteOrOwn: "Add a note, or write your own answer",
		note: "Add a note",
		own: "Write your own answer",
		yourAnswer: "Your answer",
		yourAnswerThat: (fits: string) => `Your answer, ${fits}`,
		tryAgain: (fits: string) => `Try again, ${fits}`,
		tryAgainAny: "Try again, type an answer",
		tooLong: "That's too long for AGY. Shorten it.",
		notSaved: "Your answer didn't go through. Try again.",
		meanwhile: "A message you type below waits until you answer this.",
		checked: "You asked AGY to check its pick first.",

		running: "Running",
		ran: "Ran",
		started: "Started",
		didntRun: "Didn't run",
		editing: "Editing",
		edited: "Edited",
		startedEditing: "Started editing",
		didntEdit: "Didn't edit",
		asking: "Asking",
		asked: "Asked",
		sending: "Sending subagent",
		sent: "Sent subagent",
		didntSend: "Didn't send subagent",
		subagent: "Subagent",
		subagentsRunning: (count: number) => `${count} ${count === 1 ? "subagent" : "subagents"} running`,
		failed: "Failed",
		tokens: (count: number) => tokens(count),
		ofLimit: (limit: number) => `/${tokens(limit)}`,
		contextName: (used: number, limit: number) => `Context: ${formatted.format(used)} of ${formatted.format(limit)} tokens used`,
		context: "AGY's context",
		unknownName: (limit: number) => `Context: size not known yet, of ${formatted.format(limit)} tokens`,
		noTokens: "–",
		newSize: "AGY's new size shows after your next message.",
		usedOf: (used: number, limit: number) => `${tokens(used)} of ${tokens(limit)} tokens`,
		shortensAt: (limit: number) => `AGY shortens the chat by itself at ${tokens(limit)}.`,
		showMore: "Show more",
		showLess: "Show less",
		itself: (words: string) => words,

		wake: "AGY continued on its own.",

		newContext: "AGY starts with new context. Earlier messages are not transferred.",
		limit: "AGY reached a limit. Its answer may be cut off.",
		declined: "AGY refused this request.",
		stop: "You stopped AGY.",
		switched: "AGY was stopped, because you picked another model.",
		unconfirmed: "AGY stop could not be verified. Commands it started may still be running.",
		diverged: "AGY reported different settings for this turn. The task may have run. Review its results before sending again.",
		lost: "AGY stopped answering. It may have done part of the task.",
		restarted: "AGY was interrupted. Your message was not sent again.",
		odd: "AGY ended its turn in a way this plugin doesn't know. The task outcome is unknown.",
		lateAnswer: "AGY's turn ended before it got your answer.",
		leftOut: (...names: string[]) => `AGY wasn't shown ${listed(names)}. It gets up to four pictures per message: PNG, JPEG, GIF or WebP, up to 20 MB each and 30 MB together.`,
		damaged: (...names: string[]) => `AGY wasn't shown ${listed(names)}. Pi Roam couldn't read ${names.length === 1 ? "it" : "them"}.`,

		compacted: "AGY context compacted. Its new size shows after your next message.",
		compactCancelled: "AGY stopped the compaction.",
		compactWords: (words: string) => `AGY didn't confirm the compaction. It said: "${words}".`,
		compactRefused: (reason: string) => `AGY refused the compaction${reason === "" ? "" : `: "${reason}"`}. Nothing was compacted.`,
		compactUnsure: "AGY didn't confirm the compaction. Your next message goes on in the same chat.",
		compactUnsafe: "AGY didn't confirm the compaction.",
		compactSwitched: "AGY was stopped, because you picked another model. It didn't confirm the compaction.",
		compactNot: (why: string) => `${why} Nothing was compacted.`,
		compactInstructions: "AGY compaction can't take instructions. Send /compact without text.",
		compactNothing: "No AGY context to compact yet. Send a message first.",
		compactMissing: "This AGY version has no /compact. Nothing was compacted. Update AGY, then try again.",
		compactNoList: "AGY's command list didn't arrive. Nothing was compacted.",

		signIn: "AGY needs you to sign in. Your message was not sent. Run agy in a terminal, sign in, then send it again.",
		noStart: "AGY could not start. Your message was not sent. Send it again.",
		noSwitch: (choice: string) => `AGY could not switch to ${choice}. Your message was not sent. Pick another one and send it again.`,
		size: "AGY needs nonempty text of at most 256 KiB. Your message was not sent.",
		command: (name: string) => `AGY would run /${name} as its own command. Roam doesn't send AGY commands yet. Your message was not sent.`,
		noCommandList: (name: string) => `Can't tell whether AGY has a /${name} command. Your message was not sent. Send it again.`,
		notOwner: (owner: string) => `Only ${owner} can send AGY messages here. Your message was not sent.`,
		image: "AGY can't take images in Roam yet. Your message was not sent.",
		machine: (machine: string) => `AGY runs only on this Mac, and this session works on ${machine}. Your message was not sent.`,
		missedMessages: "AGY didn't see the messages since its last answer. Your message was not sent. Start a new session to use AGY.",
		unknownOutcome:
			"Earlier AGY work has an unknown outcome. Your message was not sent. Check any changes and running commands, then start a new session.",
		tooSoon: "AGY was stopped before it got your message. It was not sent.",
		refused: (reason: string) => `AGY refused this message${reason === "" ? "" : `: "${reason}"`}. Your message was not sent.`,
	},
});

/** The words for a stored reason: `about` fills its names. */
const stored = (key: string, about: readonly string[]): MessageData => ({ ...messages.message("tooSoon"), key, params: [...about] });
export const line = ({ reason, about = [] }: Pick<Line, "reason" | "about">) => stored(reason, about);
/** `about` holds a name, a model or a machine. */
export const refusal = ({ reason, about }: { readonly reason: RefusalReason; readonly about: readonly string[] }) => stored(reason, about);
/** Why a message wouldn't go, without what it says about the message. */
export const whyNot = (not: Parameters<typeof refusal>[0]) => messages.in(undefined).render(refusal(not)).split(" Your message was not sent.")[0]!;
