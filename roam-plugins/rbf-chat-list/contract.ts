// What we keep about a chat, and who may change it: a person, or the program of the agent that started it. And what we
// find out about the folder it works in.
import { arr, bool, EpochMs, FolderPath, int, listOf, lit, method, obj, oneOf, opt, Server, SessionId, type Static, str, union, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { chatList } from "./plugin.ts";
import type { Before, Change, ClosedBy, Status, WakeTo, Why } from "./rules.ts";

/** Every chat below a place, its newest message first. */
export const AllChats = chatList.selection("all-chats", { kinds: [SessionWorkspace], depth: "below", sort: [{ by: "touchedAt", dir: "desc" }] });

const OrNoSession = str({ max: 64 });
/** Words a later version may add stay plain text, so an older page still reads the rest. */
const undone = {
	status: str<Status>({ max: 20 }),
	placedAt: EpochMs,
	wakeTo: str<WakeTo>({ max: 20 }),
	why: str<Why>({ max: 20 }),
	wakeAt: EpochMs,
	wakeAfter: OrNoSession,
	closedAt: EpochMs,
	closedBy: str<ClosedBy>({ max: 20 }),
	pin: int({ min: 0 }),
};
/** One chat, field by field as `Fact` in rules.ts. */
export const ChatFact = obj({ session: SessionId, ...undone, archivedWith: OrNoSession, parent: OrNoSession, byAgent: bool(), unreadSince: EpochMs, lineAt: EpochMs, brokeAt: EpochMs, seenBroken: EpochMs, madeEmpty: bool() });
export type ChatFact = Static<typeof ChatFact>;

export const Was = obj({
	session: SessionId,
	before: obj({
		status: opt(undone.status),
		placedAt: opt(undone.placedAt),
		wakeTo: opt(undone.wakeTo),
		why: opt(undone.why),
		wakeAt: opt(undone.wakeAt),
		wakeAfter: opt(undone.wakeAfter),
		closedAt: opt(undone.closedAt),
		closedBy: opt(undone.closedBy),
		pin: opt(undone.pin),
	}),
});
export type Was = Static<typeof Was>;

const SleepUntil = union([
	obj({ until: oneOf("hour", "evening", "morning", "monday", "parked") }),
	obj({ until: lit("day"), day: str({ max: 10 }) }),
	obj({ until: lit("chat"), after: SessionId }),
]);

/** `Change` in rules.ts, as it's sent. */
export const ChatChange = union([
	obj({ kind: lit("status"), status: oneOf("doing", "next", "upcoming", "future", "closed") }),
	obj({ kind: lit("sleep"), sleep: SleepUntil }),
	obj({ kind: lit("pin"), before: OrNoSession }),
	obj({ kind: oneOf("unpin", "read", "saw-it-break", "send-back", "not-archived", "brought-back", "used") }),
	obj({ kind: lit("unread"), since: EpochMs }),
	obj({ kind: lit("archived"), with: SessionId }),
	obj({ kind: lit("made"), parent: OrNoSession }),
]);

type Has<All extends Sent, Sent> = All;
/** Doesn't typecheck when rules.ts has a change or a field to undo that isn't sent here. */
export type AllSent = [Has<Change["kind"], Static<typeof ChatChange>["kind"]>, Has<keyof Before, keyof Was["before"]>];

const Sessions = arr(SessionId, { max: 500 });

/** Every chat's facts, and the one way to change them. The Pi's owner's only. */
export const ChatFacts = chatList.remote("chat-facts", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		facts: listOf(ChatFact),
		/** When the list first ran on this Pi. 0: not yet known. */
		startedAt: EpochMs,
		/** The server's time zone: "9 am" is 9 am there. */
		zone: str(),
	},
	methods: {
		/** Answers what `undo` needs, also of the other pinned chats that moved. */
		change: method(obj({ sessions: Sessions, change: ChatChange }), arr(Was)),
		undo: method(obj({ was: arr(Was, { max: 500 }) })),
	},
});

/** For the program of a chat's agent: the chat it just started stands under its own. Any other chat is refused. */
export const AgentThread = chatList.remote("agent-thread", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	state: {},
	methods: { attach: method(obj({ child: SessionId })) },
});

/** Which repo and worktree a folder is in, asked anew each time. The Pi's owner's only. */
export const ChatPlace = chatList.remote("chat-place", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		look: method(
			obj({ workspace: WorkspaceId, machine: MachineId, folder: FolderPath }),
			union([
				obj({ kind: oneOf("none", "gone", "off") }),
				obj({ kind: lit("repo"), repo: str(), top: str(), near: str(), counts: bool(), trees: arr(obj({ path: str(), name: str(), branch: str() })) }),
			]),
		),
	},
});
