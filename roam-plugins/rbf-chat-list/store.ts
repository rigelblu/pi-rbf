// The table, and each change to it in one transaction.
import { arr, bool, EpochMs, epochNow, type FacetHost, int, invalid, method, obj, type PiRoamPrincipal, queries, query, SessionId, str, union, lit } from "@earendil-works/pi-roam/v1";
import { ChatChange, ChatFact, Was } from "./contract.ts";
import { chatList, messages } from "./plugin.ts";
import { changedBy, type ClosedBy, type Fact, type Facts, factOf, movedUp, type Refused, sameFact, type Status, undone, type WakeTo, type Why } from "./rules.ts";

/** Any change here needs version 2, a migration, and a test that opens version 1: his statuses are in it. */
const Chats = chatList.table("chats", {
	version: 1,
	columns: {
		session: SessionId,
		status: str<Status>(),
		placedAt: EpochMs,
		wakeTo: str<WakeTo>(),
		why: str<Why>(),
		wakeAt: EpochMs,
		wakeAfter: str(),
		closedAt: EpochMs,
		closedBy: str<ClosedBy>(),
		parent: str(),
		byAgent: bool(),
		pin: int(),
		unreadSince: EpochMs,
		lineAt: EpochMs,
		brokeAt: EpochMs,
		seenBroken: EpochMs,
		archivedWith: str(),
		madeEmpty: bool(),
	},
	key: ["session"],
});

const Started = chatList.table("started", { version: 1, columns: { id: str(), startedAt: EpochMs }, key: ["id"] });
const ONE = "list";

const AgentStarted = obj({ kind: lit("started-by"), parent: SessionId });

export const ChatStore = chatList.local("store", {
	version: 1,
	params: {},
	members: {
		facts: queries(ChatFact, { all: obj({}) }),
		started: queries(obj({ startedAt: EpochMs }), { one: obj({}) }),
		/** When the list first ran on this Pi: now, the first time. */
		begin: method(obj({}), EpochMs),
		change: method(obj({ sessions: arr(SessionId), change: union([ChatChange, AgentStarted]) }), arr(Was)),
		undo: method(obj({ was: arr(Was) })),
		/** Writes each `now` whose chat is still as `was`, and answers the others. */
		settle: method(obj({ changes: arr(obj({ was: ChatFact, now: ChatFact })) }), arr(SessionId)),
		forget: method(obj({ session: SessionId })),
	},
});

const WHY_NOT: Readonly<Record<Refused, "underItself" | "waitsForItself" | "noSuchTime" | "notJustMade">> = { "under-itself": "underItself", "waits-for-itself": "waitsForItself", "no-such-time": "noSuchTime", "not-just-made": "notJustMade" };

export const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ChatStore, (_params, self) => {
		const chats = self.table(Chats);
		const started = self.table(Started);
		type Tx = Parameters<Parameters<typeof self.tx>[0]>[0];
		const read = async (tx: Tx): Promise<Facts> => {
			const facts = new Map<string, Fact>();
			for await (const row of tx.rows(chats, query(Chats))) facts.set(row.session, row);
			return facts;
		};
		const put = (tx: Tx, fact: Fact) => tx.put(chats, fact as ChatFact);
		return {
			facts: self.queries(chats, { map: (row) => row as ChatFact }, { all: (_args: Record<never, never>) => query(Chats) }),
			started: self.queries(started, { map: ({ startedAt }) => ({ startedAt }) }, { one: (_args: Record<never, never>) => query(Started) }),
			begin: (_args, ctx) =>
				self.tx(async (tx) => {
					const was = await tx.get(started, { id: ONE });
					if (was !== undefined) return was.startedAt;
					const startedAt = epochNow();
					tx.put(started, { id: ONE, startedAt });
					return startedAt;
				}, ctx),
			change: ({ sessions, change }, ctx) =>
				self.tx(async (tx) => {
					const done = changedBy(await read(tx), sessions, change, epochNow(), ZONE);
					if ("refused" in done) throw invalid("args", `rbf.chat-list: ${change.kind} refused for ${done.session}: ${done.refused}`, { message: messages.message(WHY_NOT[done.refused]) });
					for (const fact of done.changed) put(tx, fact);
					return done.was as Was[];
				}, ctx),
			undo: ({ was }, ctx) =>
				self.tx(async (tx) => {
					for (const fact of undone(await read(tx), was)) put(tx, fact);
					return null;
				}, ctx),
			settle: ({ changes }, ctx) =>
				self.tx(async (tx) => {
					const facts = await read(tx);
					const moved: SessionId[] = [];
					for (const { was, now } of changes) {
						if (sameFact(was, factOf(facts, was.session))) put(tx, now);
						else moved.push(was.session);
					}
					return moved;
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					const facts = await read(tx);
					for (const fact of movedUp(facts, session)) put(tx, fact);
					if (facts.has(session)) tx.delete(chats, { session });
					return null;
				}, ctx),
		};
	});
}
