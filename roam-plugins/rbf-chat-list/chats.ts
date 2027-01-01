// What the page holds: every chat as Roam has it, what we keep about each, and the list worked out from both.
import { arr, PI_WORKSPACE, RequestInbox, type SelectionRow, type SessionId, sessionOf, str, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type Held, PageConnection, type PagedHold, plugin, slotOf, useAction, useArchived, useHeld, useHost, usePageSlot, useRegistry, useScreenId, useSelection } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AllChats, ChatFacts } from "./contract.ts";
import { chatList, NEW_CHAT } from "./plugin.ts";
import { type Ask, type Asks, readAsks, rowOf } from "./roam.ts";
import { type Chat, type Fact, type Facts, type Groups, groupsOf, inside, known, line, madeAtOf, NO_FACT_YET_MS, type Row, shown, tree, type Waiting, waitsUntil } from "./rules.ts";

const SCREEN = chatList.id("list");
const READ = ["facts", "startedAt", "zone"] as const;
const REVISION = ["revision"] as const;
/** How long after a change the list is kept on this device. */
const KEEP_MS = 1000;
/** Roam says nothing when the server can't read our table: the hold stays "loading". And while the server starts again, what it can't answer yet may look as if it failed. */
const LATE_MS = 4000;
const ASK_AGAIN_MS = 5000;

export const web = plugin(chatList.name);

type Last = { readonly rows: readonly Row[]; readonly facts: readonly Fact[] };
/** The last list, as JSON, drawn at once on the next start. */
const LastList = web.pageSlot<string>("last", { initial: "", stored: { version: 1, schema: str() } });

function lastOf(json: string): Last | undefined {
	try {
		const last = JSON.parse(json) as Partial<Last>;
		return Array.isArray(last.rows) && Array.isArray(last.facts) ? (last as Last) : undefined;
	} catch {
		return undefined;
	}
}

/** The chats he did something in here, which the server may not know yet. */
const Used = web.pageSlot<readonly string[]>("used", { initial: [], stored: { version: 1, schema: arr(str()) } });

/** The new chats our table doesn't know yet, as one text, so that it only changes when they do. */
function useWaiting(rows: readonly Row[], facts: Facts): string {
	const [, look] = useState(0);
	const now = Date.now();
	const waiting = rows.map((row) => ({ session: row.session, until: waitsUntil(row, facts, NEW_CHAT, now) })).filter(({ until }) => until > 0);
	const next = Math.min(...waiting.map(({ until }) => until));
	useEffect(() => {
		if (!Number.isFinite(next)) return;
		// A timer may fire a little early, and nothing would look again.
		const timer = setTimeout(() => look((n) => n + 1), next - Date.now() + 100);
		return () => clearTimeout(timer);
	}, [next]);
	return waiting.map(({ session }) => session).join(" ");
}

export type HeldFacts = Held<typeof ChatFacts, typeof READ>;

export type Chats = {
	readonly state: "loading" | "ready" | "failed";
	/** What the server keeps isn't there: every chat shows as new. */
	readonly noFacts: boolean;
	/** Every chat and every open question are in, so the line is right. */
	readonly whole: boolean;
	readonly rows: ReadonlyMap<string, Row>;
	readonly facts: Facts;
	readonly groups: Groups;
	/** Every chat in the list, by its session. */
	readonly chats: ReadonlyMap<string, Chat>;
	readonly line: readonly Waiting[];
	readonly asks: Asks;
	/** Where each chat stands in Roam. */
	readonly parents: ReadonlyMap<string, WorkspaceId>;
	readonly listed: ReadonlyMap<string, SelectionRow>;
	/** The workspace he's in: a chat's session, or a project or anything else that `chats` doesn't have. */
	readonly open: string;
	readonly startedAt: number;
	readonly zone: string;
	readonly held: HeldFacts | undefined;
};

/** The workspace an address ends at, without what's open beside it. A link starts as `/at/w/<id>`, until Roam knows the whole way. */
export function workspaceAt(pathname: string): string {
	const [, root, ...parts] = pathname.replace(/^\/at\//, "/").split("/");
	if (root !== "w") return "";
	const end = parts.findIndex((part) => ["-", "t", "p", "g", "settings"].includes(part));
	return (end === -1 ? parts : parts.slice(0, end)).filter((part) => part !== "").at(-1) ?? "";
}

/** The workspace he's in. Roam gives each step of its history a screen of its own. */
function useOpenWorkspace(): string {
	useScreenId();
	return workspaceAt(location.pathname);
}

/** Asks for page after page until the list is whole. */
function useWhole<R>(hold: PagedHold<R>): void {
	const action = useAction();
	const [failed, setFailed] = useState(false);
	const more = hold.kind === "ready" && hold.moreAfter ? hold.more : undefined;
	useEffect(() => {
		if (more !== undefined && !action.pending && !failed) void action.run(more).then(({ kind }) => setFailed(kind === "failed"));
	}, [more, action, failed]);
	useEffect(() => {
		if (!failed) return;
		const timer = setTimeout(() => setFailed(false), ASK_AGAIN_MS);
		return () => clearTimeout(timer);
	}, [failed]);
}

/** Whether it has been `waiting` for longer than `ms`. */
function useLate(waiting: boolean, ms: number): boolean {
	const [late, setLate] = useState(false);
	useEffect(() => {
		if (!waiting) return setLate(false);
		const timer = setTimeout(() => setLate(true), ms);
		return () => clearTimeout(timer);
	}, [waiting, ms]);
	return waiting && late;
}

/** His open questions, read again whenever Roam says they changed. */
function useAsks(): Asks | undefined {
	const hold = useHeld(RequestInbox, {}, REVISION);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const revision = held?.data.revision;
	const { overlap } = useAction(held);
	const [asks, setAsks] = useState<Asks>();
	useEffect(() => {
		if (held === undefined || revision === undefined) return;
		let current = true;
		void overlap((ctx) => readAsks((args, context) => held.plain.actionablePage(args, context), ctx)).then((read) => {
			if (current && read.kind === "done") setAsks(read.value);
		});
		return () => {
			current = false;
		};
	}, [held, revision, overlap]);
	return asks;
}

const NO_ASKS: Asks = new Map<SessionId, Ask>();
const NOTHING: readonly never[] = [];

export function useChats(): Chats {
	const listed = useSelection(AllChats, { workspace: PI_WORKSPACE, screen: SCREEN });
	const archived = useArchived(PI_WORKSPACE, { screen: SCREEN });
	const hold = useHeld(ChatFacts, {}, READ);
	useWhole(listed);
	useWhole(archived);
	const asks = useAsks();
	const open = useOpenWorkspace();
	const [json] = usePageSlot(LastList);
	const [used] = usePageSlot(Used);

	const held = hold.kind === "ready" ? hold.held : undefined;
	const live = listed.kind === "ready" ? listed.rows : undefined;
	const away = archived.kind === "ready" ? archived.rows : NOTHING;
	const kept = held?.data.facts.rows;
	const startedAt = held?.data.startedAt ?? 0;
	const late = useLate(live !== undefined && kept === undefined, LATE_MS);
	const failed = useLate(listed.kind === "failed" || listed.kind === "unavailable", LATE_MS);
	const noFacts = kept === undefined && (late || hold.kind === "failed" || hold.kind === "unavailable");
	const fromDevice = live === undefined || (kept === undefined && !noFacts);

	const last = useMemo(() => (fromDevice ? lastOf(json) : undefined), [fromDevice, json]);
	const rows = useMemo((): readonly Row[] => {
		if (fromDevice) return last?.rows ?? NOTHING;
		const archivedRows = away.filter(({ kind }) => kind === SessionWorkspace.name).map(({ workspace, name, archivedAt }): Row => {
			const session = sessionOf(workspace);
			return { session, name, madeAt: madeAtOf(session), touchedAt: 0, attention: "none", ran: true, answeredAt: 0, readAt: undefined, asksSince: 0, archivedAt };
		});
		return [...live!.map((row) => rowOf(row, asks ?? NO_ASKS)), ...archivedRows];
	}, [fromDevice, last, live, away, asks]);

	const facts = useMemo((): Facts => {
		const list: readonly Fact[] = fromDevice ? (last?.facts ?? NOTHING) : (kept ?? NOTHING);
		return new Map(list.map((fact) => [fact.session, known(fact.madeEmpty && used.includes(fact.session) ? { ...fact, madeEmpty: false } : fact)]));
	}, [fromDevice, last, kept, used]);

	// Only a chat that was empty when he came to it waits for its first message. Any other one was in the list, and would go from under his click.
	const came = useRef({ open: "", empty: false, sure: false });
	// Not sure while neither the server nor this device has said anything yet.
	if (came.current.open !== open || !came.current.sure) came.current = { open, empty: facts.get(open)?.madeEmpty ?? Date.now() - madeAtOf(open) < NO_FACT_YET_MS, sure: !fromDevice || last !== undefined };
	const unsent = came.current.empty ? open : "";

	const waiting = useWaiting(rows, facts);

	const whole = !fromDevice && asks !== undefined && startedAt > 0 && listed.kind === "ready" && !listed.moreAfter;
	const worked = useMemo(() => {
		const tops = tree(shown(rows, facts, unsent, NEW_CHAT).filter(({ session }) => !waiting.includes(session)), facts);
		return { groups: groupsOf(tops), chats: new Map(tops.flatMap(inside).map((chat) => [chat.row.session, chat])), line: whole ? line(tops, open, startedAt) : NOTHING };
	}, [rows, facts, open, unsent, waiting, whole, startedAt]);

	const places = useMemo(() => {
		const listedRows = new Map((live ?? NOTHING).map((row) => [sessionOf(row.row as WorkspaceId) as string, row as SelectionRow]));
		const parents = new Map([...listedRows].map(([session, { parent }]) => [session, parent]));
		for (const { workspace, parent } of away) parents.set(sessionOf(workspace), parent);
		return { listed: listedRows, parents };
	}, [live, away]);

	const byId = useMemo(() => new Map(rows.map((row) => [row.session, row])), [rows]);
	// Before the list kept here: that one would stay, and look as if nothing was wrong.
	const state = failed ? "failed" : !fromDevice || last !== undefined ? "ready" : "loading";
	const lonely = noFacts && live !== undefined;
	const zone = held?.data.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
	return useMemo(
		() => ({ state, noFacts: lonely, whole, rows: byId, facts, ...worked, asks: asks ?? NO_ASKS, ...places, open, startedAt, zone, held }),
		[state, lonely, whole, byId, facts, worked, asks, places, open, startedAt, zone, held],
	);
}

/** One value that one part of the page works out and others show. */
export class Shared<T> {
	#value: T | undefined;
	#listeners = new Set<() => void>();

	readonly read = (): T | undefined => this.#value;

	readonly subscribe = (listener: () => void): (() => void) => {
		this.#listeners.add(listener);
		return () => void this.#listeners.delete(listener);
	};

	give(value: T | undefined): void {
		if (this.#value === value) return;
		this.#value = value;
		for (const listener of this.#listeners) listener();
	}
}

/** Keeps the list on this device for the next start, a moment after its last change. */
export function useKept({ whole, rows, facts }: Chats): void {
	const host = useHost();
	useEffect(() => {
		if (!whole) return;
		const timer = setTimeout(() => slotOf(host, LastList).set(JSON.stringify({ rows: [...rows.values()], facts: [...facts.values()] } satisfies Last)), KEEP_MS);
		return () => clearTimeout(timer);
	}, [host, whole, rows, facts]);
}

/** Whether the page lost its server. Not while it's still finding it. */
export function useLost(): boolean {
	const connection = useRegistry(PageConnection);
	const [had, setHad] = useState(false);
	useEffect(() => {
		if (connection === "connected") setHad(true);
	}, [connection]);
	return had && connection !== "connected";
}

/** Says that he did something in `session`: on this device at once, and on the server as soon as it can. */
export function useUsed(held: HeldFacts | undefined): (session: string) => void {
	const [used, setUsed] = usePageSlot(Used);
	const { overlap } = useAction(held);
	const sending = useRef(new Set<string>());
	useEffect(() => {
		if (held === undefined) return;
		// As the server has them: what the page shows already counts a chat noted here as used.
		const facts = new Map(held.data.facts.rows.map((fact) => [fact.session as string, fact]));
		for (const session of used) {
			const fact = facts.get(session);
			if (fact === undefined || sending.current.has(session)) continue;
			if (!fact.madeEmpty) {
				setUsed((before) => before.filter((one) => one !== session));
				continue;
			}
			sending.current.add(session);
			void overlap((ctx) => held.plain.change({ sessions: [session as SessionId], change: { kind: "used" } }, ctx)).finally(() => sending.current.delete(session));
		}
	}, [used, held, overlap, setUsed]);
	return useCallback((session) => setUsed((before) => (before.includes(session) ? before : [...before, session])), [setUsed]);
}
