// The list as rows from top to bottom, each of plain words and numbers, so a row that didn't change isn't drawn again.
import { type Chat, type GroupId, GROUPS, type Groups, inside, keptInDoingBy, type Status, type Waiting } from "./rules.ts";

/** What he opened or folded, away from how it starts. */
export type Folds = { readonly open: readonly string[]; readonly folded: readonly string[] };
export const NO_FOLDS: Folds = { open: [], folded: [] };

/** These start open, and a chat's threads too. */
const STARTS_OPEN: ReadonlySet<string> = new Set<GroupId>(["draft", "pinned", "new", "doing"]);
/** Drafts and chats with no status stand there without one. */
const hasHeading = (id: GroupId) => id !== "draft" && id !== "new";
const isGroup = (id: string) => (GROUPS as readonly string[]).includes(id);
export const isFolded = (id: string, { open, folded }: Folds): boolean => (isGroup(id) && !STARTS_OPEN.has(id) ? !open.includes(id) : folded.includes(id));

export function fold(folds: Folds, id: string, to: boolean): Folds {
	const without = (ids: readonly string[]) => ids.filter((one) => one !== id);
	return to ? { open: without(folds.open), folded: [...without(folds.folded), id] } : { open: [...without(folds.open), id], folded: without(folds.folded) };
}

/** Threads stand 20 px further in, and no further after the third level. */
const DEEPEST = 3;

export type Sign = "" | "asks" | "broke" | "works";

export type HeadingItem = { readonly kind: "heading"; readonly id: GroupId; readonly count: number; readonly folded: boolean; readonly sign: Sign; readonly place: number };
export type ChatItem = {
	readonly kind: "chat";
	readonly id: string;
	readonly name: string;
	readonly group: GroupId;
	readonly status: Status;
	readonly depth: number;
	/** For each level down to its own, "1" if its thread's line goes on below this row. */
	readonly lines: string;
	/** The color of its thread's line: the status of the chat on top. */
	readonly topStatus: Status;
	/** He's in this chat, or in another one of its thread. */
	readonly openThread: boolean;
	readonly open: boolean;
	/** How many chats are under it, and whether they show. */
	readonly threads: number;
	readonly folded: boolean;
	readonly sign: Sign;
	readonly place: number;
	readonly since: number;
	/** Something is new or going on. Otherwise its name is soft. */
	readonly stands: boolean;
	readonly wakeAt: number;
	readonly after: string;
	readonly keptBy: string;
	readonly canMark: "" | "read" | "unread";
};
export type Item = HeadingItem | ChatItem;

const RANK: readonly Sign[] = ["", "works", "broke", "asks"];
const moreUrgent = (a: Sign, b: Sign): Sign => (RANK.indexOf(a) >= RANK.indexOf(b) ? a : b);
const signOf = ({ row }: Chat): Sign => (row.asksSince > 0 ? "asks" : row.attention === "failed" ? "broke" : row.attention === "working" ? "works" : "");

export function itemsOf(groups: Groups, line: readonly Waiting[], folds: Folds, open: string, nameOf: (session: string) => string): readonly Item[] {
	const places = new Map(line.map(({ chat }, i) => [chat.row.session, i + 1]));
	const first = (chats: readonly Chat[]) => chats.reduce((least, { row }) => Math.min(least, places.get(row.session) ?? Infinity), Infinity);
	const items: Item[] = [];
	for (const id of GROUPS) {
		const tops = groups[id];
		if (tops.length === 0) continue;
		const folded = hasHeading(id) && isFolded(id, folds);
		if (hasHeading(id)) {
			const waiting = folded ? tops.flatMap(inside).filter(({ row }) => places.has(row.session)) : [];
			const place = first(waiting);
			items.push({ kind: "heading", id, count: tops.length, folded, sign: waiting.map(signOf).reduce(moreUrgent, ""), place: place === Infinity ? 0 : place });
		}
		if (!folded) for (const top of tops) items.push(...rowsOf(top, id));
	}
	return items;

	function rowsOf(top: Chat, group: GroupId): readonly ChatItem[] {
		const openThread = inside(top).some(({ row }) => row.session === open);
		const rows: { readonly chat: Chat; readonly depth: number; readonly folded: boolean }[] = [];
		const add = (chat: Chat, depth: number) => {
			const folded = chat.threads.length > 0 && isFolded(chat.row.session, folds);
			rows.push({ chat, depth, folded });
			if (!folded) for (const thread of chat.threads) add(thread, Math.min(depth + 1, DEEPEST));
		};
		add(top, 0);
		const below: boolean[] = [];
		const lines = rows.map(() => "");
		for (let i = rows.length - 1; i >= 0; i--) {
			const { depth } = rows[i]!;
			lines[i] = Array.from({ length: depth }, (_, level) => (below[level + 1] ? "1" : "0")).join("");
			below.length = depth + 1;
			below[depth] = true;
		}
		return rows.map(({ chat, depth, folded }, i): ChatItem => {
			const { row, fact } = chat;
			const all = folded ? inside(chat) : [chat];
			const place = first(all);
			const sign = all.map(signOf).reduce(moreUrgent, "");
			const isOpen = row.session === open;
			const waiting = line[place - 1];
			return {
				kind: "chat",
				id: row.session,
				name: row.name,
				group,
				status: fact.status,
				depth,
				lines: lines[i]!,
				topStatus: top.fact.status,
				openThread,
				open: isOpen,
				threads: inside(chat).length - 1,
				folded,
				sign,
				place: place === Infinity ? 0 : place,
				since: waiting === undefined ? 0 : waiting.wait.since,
				stands: isOpen || place !== Infinity || row.asksSince > 0 || row.attention === "working",
				wakeAt: fact.wakeAt,
				after: fact.wakeAfter === "" ? "" : nameOf(fact.wakeAfter),
				keptBy: group === "doing" && depth === 0 ? (keptInDoingBy(chat)?.row.name ?? "") : "",
				canMark: group === "draft" || row.asksSince > 0 || row.archivedAt > 0 ? "" : places.has(row.session) || (isOpen && fact.unreadSince > 0) ? "read" : "unread",
			};
		});
	}
}

/** What has to be unfolded for `session` to show. */
export function hiding(session: string, groups: Groups, folds: Folds): readonly string[] {
	for (const id of GROUPS) {
		for (const top of groups[id]) {
			const way = wayTo(top, session);
			if (way !== undefined) return [...(hasHeading(id) ? [id as string] : []), ...way].filter((one) => isFolded(one, folds));
		}
	}
	return [];
}

function wayTo(chat: Chat, session: string): readonly string[] | undefined {
	if (chat.row.session === session) return [];
	for (const thread of chat.threads) {
		const way = wayTo(thread, session);
		if (way !== undefined) return [chat.row.session, ...way];
	}
	return undefined;
}
