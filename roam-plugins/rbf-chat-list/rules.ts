// Who stands where in the chat list, who waits, and what each change does to a chat. Knows no Roam and no page, so its tests need neither.

export const STATUSES = ["doing", "snoozed", "next", "upcoming", "future", "closed"] as const;
/** What he's doing with a chat. `new`: he hasn't said. */
export type Status = "new" | (typeof STATUSES)[number];
export type WakeTo = "" | "doing" | "next" | "upcoming" | "future";
export type Why = "" | "break" | "paused" | "stuck" | "parked";
export type ClosedBy = "" | "person" | "quiet";

/** What we keep about a chat. Times are in ms, and "none" is 0 or "". */
export type Fact = {
	readonly session: string;
	readonly status: Status;
	readonly placedAt: number;
	readonly wakeTo: WakeTo;
	readonly why: Why;
	readonly wakeAt: number;
	readonly wakeAfter: string;
	readonly closedAt: number;
	readonly closedBy: ClosedBy;
	readonly parent: string;
	readonly byAgent: boolean;
	readonly pin: number;
	readonly unreadSince: number;
	readonly lineAt: number;
	readonly brokeAt: number;
	readonly seenBroken: number;
	readonly archivedWith: string;
	readonly madeEmpty: boolean;
};

export type Attention = "none" | "working" | "needs-you" | "failed";

/** What Roam says about a chat. */
export type Row = {
	readonly session: string;
	readonly name: string;
	readonly madeAt: number;
	/** Its newest message's or final answer's time. */
	readonly touchedAt: number;
	readonly attention: Attention;
	/** Whether its agent ever ran. */
	readonly ran: boolean;
	readonly answeredAt: number;
	/** The newest answer he has read. `undefined`: Roam keeps no mark for this chat. */
	readonly readAt: number | undefined;
	/** When its oldest question that he can answer was asked. */
	readonly asksSince: number;
	readonly archivedAt: number;
};

export type Facts = ReadonlyMap<string, Fact>;

export const DAY = 24 * 60 * 60 * 1000;
export const QUIET_MS = 3 * DAY;
/** Roam settles a chat's model and folder when it's made, so an older empty one isn't opened again. */
export const EMPTY_REUSE_MS = DAY / 2;

export const newFact = (session: string): Fact => ({
	session,
	status: "new",
	placedAt: 0,
	wakeTo: "",
	why: "",
	wakeAt: 0,
	wakeAfter: "",
	closedAt: 0,
	closedBy: "",
	parent: "",
	byAgent: false,
	pin: 0,
	unreadSince: 0,
	lineAt: 0,
	brokeAt: 0,
	seenBroken: 0,
	archivedWith: "",
	madeEmpty: false,
});

export const factOf = (facts: Facts, session: string): Fact => facts.get(session) ?? newFact(session);

const KEYS = Object.keys(newFact("")) as (keyof Fact)[];
export const sameFact = (a: Fact, b: Fact): boolean => KEYS.every((key) => a[key] === b[key]);

/** Roam's ids are UUIDv7: the first 48 bits are the time the chat was made. */
export function madeAtOf(id: string): number {
	const ms = Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16);
	return Number.isFinite(ms) ? ms : 0;
}

// The list

export type Chat = {
	readonly row: Row;
	readonly fact: Fact;
	readonly threads: readonly Chat[];
};

export type GroupId = "draft" | "pinned" | "new" | "doing" | "snoozed" | "next" | "closed" | "archived";
export const GROUPS: readonly GroupId[] = ["draft", "pinned", "new", "doing", "snoozed", "next", "closed", "archived"];
export type Groups = Readonly<Record<GroupId, readonly Chat[]>>;

/** A new chat with no message yet, and nothing else that makes it a chat like any other. `emptyName`: the name New gives a chat. */
export function isUnsent(row: Row, facts: Facts, emptyName: string): boolean {
	const fact = factOf(facts, row.session);
	if (row.ran || row.answeredAt > 0 || row.name !== emptyName) return false;
	if (fact.status !== "new" || fact.pin > 0) return false;
	for (const other of facts.values()) if (other.parent === row.session) return false;
	return true;
}

/** Every chat that isn't a draft, or an empty one he left. Nothing closes those, wakes them or puts them in line. */
export const started = (rows: readonly Row[], facts: Facts, emptyName: string): readonly Row[] => rows.filter((row) => !isUnsent(row, facts, emptyName));

/** The new chats he's in, left `words` in, or opened something else in, like a terminal. Newest first, each named by its words. */
export function draftsOf(rows: readonly Row[], facts: Facts, open: string, words: ReadonlyMap<string, string>, emptyName: string): readonly Chat[] {
	return rows
		.filter((row) => (row.session === open || words.has(row.session) || facts.get(row.session)?.madeEmpty === false) && isUnsent(row, facts, emptyName))
		.map((row) => ({ row: { ...row, name: words.get(row.session) ?? "" }, fact: factOf(facts, row.session), threads: [] }))
		.sort((a, b) => b.row.madeAt - a.row.madeAt || byId(a, b));
}

/** Every chat under its parent, oldest thread on top. A loop in the parents is cut, so no chat is ever missing. */
export function tree(rows: readonly Row[], facts: Facts): readonly Chat[] {
	type Growing = Chat & { readonly threads: Chat[] };
	const all = new Map<string, Growing>(rows.map((row) => [row.session, { row, fact: factOf(facts, row.session), threads: [] }]));
	const parentOf = (chat: Chat): Growing | undefined => {
		const parent = chat.fact.pin > 0 ? undefined : all.get(chat.fact.parent);
		return parent !== undefined && parent.row.archivedAt > 0 === chat.row.archivedAt > 0 ? parent : undefined;
	};
	const inLoop = (chat: Chat): boolean => {
		const seen = new Set<Chat>();
		let at: Chat | undefined = chat;
		while (at !== undefined && !seen.has(at)) {
			seen.add(at);
			at = parentOf(at);
		}
		return at === chat;
	};
	const tops: Chat[] = [];
	for (const chat of all.values()) {
		const parent = parentOf(chat);
		if (parent === undefined || inLoop(chat)) tops.push(chat);
		else parent.threads.push(chat);
	}
	for (const { threads } of all.values()) threads.sort((a, b) => a.row.madeAt - b.row.madeAt || byId(a, b));
	return tops;
}

const byId = (a: Chat, b: Chat): number => (a.row.session < b.row.session ? -1 : a.row.session > b.row.session ? 1 : 0);

/** A chat and every chat under it, as they stand in the list. */
export const inside = (chat: Chat): readonly Chat[] => [chat, ...chat.threads.flatMap(inside)];

export function groupOf(top: Chat): Exclude<GroupId, "draft"> {
	if (top.row.archivedAt > 0) return "archived";
	if (top.fact.pin > 0) return "pinned";
	if (inside(top).some(({ fact }) => fact.status === "doing")) return "doing";
	const { status } = top.fact;
	return status === "upcoming" || status === "future" ? "next" : status;
}

const placed = ({ fact, row }: Chat): number => fact.placedAt || row.madeAt;
const nextRank = ({ fact }: Chat): number => ["next", "upcoming", "future"].indexOf(fact.status);
/** One with a time, then one that waits for a chat, then a parked one. */
const sleepRank = ({ fact }: Chat): number => (fact.wakeAt > 0 ? 0 : fact.wakeAfter !== "" ? 1 : 2);

const ORDER: Readonly<Record<Exclude<GroupId, "draft">, (a: Chat, b: Chat) => number>> = {
	pinned: (a, b) => a.fact.pin - b.fact.pin,
	new: (a, b) => b.row.madeAt - a.row.madeAt,
	doing: (a, b) => placed(b) - placed(a),
	snoozed: (a, b) => sleepRank(a) - sleepRank(b) || a.fact.wakeAt - b.fact.wakeAt || placed(b) - placed(a),
	next: (a, b) => nextRank(a) - nextRank(b) || placed(b) - placed(a),
	closed: (a, b) => b.fact.closedAt - a.fact.closedAt,
	archived: (a, b) => b.row.archivedAt - a.row.archivedAt,
};

/** The chats on top of each group, in order. */
export function groupsOf(tops: readonly Chat[], drafts: readonly Chat[] = []): Groups {
	const groups: Record<Exclude<GroupId, "draft">, Chat[]> = { pinned: [], new: [], doing: [], snoozed: [], next: [], closed: [], archived: [] };
	for (const top of tops) groups[groupOf(top)].push(top);
	for (const [id, chats] of Object.entries(groups)) chats.sort((a, b) => ORDER[id as keyof typeof ORDER](a, b) || byId(a, b));
	return { ...groups, draft: drafts };
}

/** The thread in Doing that keeps `top` there, though its own status says otherwise. */
export function keptInDoingBy(top: Chat): Chat | undefined {
	return top.fact.status === "doing" ? undefined : inside(top).find(({ fact }) => fact.status === "doing");
}

// The line

export type Wait = { readonly kind: "asks" | "broke" | "unread" | "finished"; readonly since: number };

const brokenSince = (row: Row, fact: Fact): number => Math.max(fact.brokeAt, row.touchedAt);

/** Since when a chat waits for him, and why. `startedAt`: when this list first ran here. */
export function waits({ row, fact }: Pick<Chat, "row" | "fact">, startedAt: number): Wait | undefined {
	if (row.asksSince > 0) return { kind: "asks", since: row.asksSince };
	if (row.attention === "failed" && brokenSince(row, fact) > fact.seenBroken) return { kind: "broke", since: brokenSince(row, fact) };
	if (row.attention === "working") return undefined;
	if (fact.unreadSince > 0) return { kind: "unread", since: fact.unreadSince };
	if (fact.byAgent && fact.parent !== "") return undefined;
	// No mark: an answer from before this list came in counts as read, as in Roam.
	const read = row.readAt ?? (row.answeredAt > startedAt ? 0 : row.answeredAt);
	return row.answeredAt > read ? { kind: "finished", since: row.answeredAt } : undefined;
}

export type Waiting = { readonly chat: Chat; readonly wait: Wait };

/** Every chat that waits, the longest wait first. Not the one he's in. */
export function line(tops: readonly Chat[], open: string, startedAt: number): readonly Waiting[] {
	const at = ({ chat, wait }: Waiting) => Math.max(wait.since, chat.fact.lineAt);
	return tops
		.flatMap(inside)
		.flatMap((chat) => {
			if (chat.row.session === open || chat.row.archivedAt > 0) return [];
			const wait = waits(chat, startedAt);
			return wait !== undefined && reaches(chat, wait) ? [{ chat, wait }] : [];
		})
		.sort((a, b) => at(a) - at(b) || byId(a.chat, b.chat));
}

/** Whether a wait gets a place. A closed chat does for an answer that came after, and one that sleeps for no answer at all: only for a question, an error or his own mark. */
function reaches({ fact, row }: Chat, { kind }: Wait): boolean {
	if (kind !== "finished") return true;
	return fact.status === "closed" ? row.answeredAt > fact.closedAt : fact.status !== "snoozed";
}

// Sleeping

export type Sleep =
	| { readonly until: "hour" | "evening" | "morning" | "monday" | "parked" }
	| { readonly until: "day"; readonly day: string }
	| { readonly until: "chat"; readonly after: string };

const WHY: Readonly<Record<Sleep["until"], Why>> = { hour: "break", evening: "break", morning: "break", monday: "paused", day: "paused", chat: "stuck", parked: "parked" };

const HOUR = 60 * 60 * 1000;
const MORNING = 9;
const EVENING = 18;
/** Before this hour, "in the morning" is the same day's. */
const NIGHT_ENDS = 6;
const EVENING_GONE_MS = 1.5 * HOUR;

type Day = { readonly year: number; readonly month: number; readonly day: number };
type Clock = Day & { readonly hour: number; readonly minute: number; readonly weekday: number };

/** What the clock on the wall says at `ms` in `zone`. Weekday 0 is Sunday. */
export function clockAt(ms: number, zone: string): Clock {
	const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(ms);
	const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
	const day = { year: part("year"), month: part("month"), day: part("day") };
	return { ...day, hour: part("hour"), minute: part("minute"), weekday: new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay() };
}

/** The moment the clock in `zone` shows `hour` on that day. Right on a day the clock changes too. */
function momentOf({ year, month, day }: Day, hour: number, zone: string): number {
	const wanted = Date.UTC(year, month - 1, day, hour);
	let at = wanted;
	for (let i = 0; i < 2; i++) {
		const is = clockAt(at, zone);
		at += wanted - Date.UTC(is.year, is.month - 1, is.day, is.hour, is.minute);
	}
	return at;
}

const daysOn = ({ year, month, day }: Day, days: number): Day => {
	const date = new Date(Date.UTC(year, month - 1, day + days));
	return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
};

export const dayText = ({ year, month, day }: Day): string => `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

/** When a chat put to sleep until `sleep` wakes. 0: not at a time. `undefined`: that time isn't there, or has gone by. */
export function wakeTime(sleep: Sleep, now: number, zone: string): number | undefined {
	const today = clockAt(now, zone);
	switch (sleep.until) {
		case "parked":
		case "chat":
			return 0;
		case "hour":
			return now + HOUR;
		case "evening": {
			const evening = momentOf(today, EVENING, zone);
			return evening - now > EVENING_GONE_MS ? evening : undefined;
		}
		case "morning":
			return momentOf(daysOn(today, today.hour < NIGHT_ENDS ? 0 : 1), MORNING, zone);
		case "monday":
			return momentOf(daysOn(today, ((8 - today.weekday) % 7) || 7), MORNING, zone);
		case "day": {
			const [year, month, day] = sleep.day.split("-").map(Number);
			if (!year || !month || !day || dayText(daysOn({ year, month, day }, 0)) !== sleep.day) return undefined;
			const at = momentOf({ year, month, day }, MORNING, zone);
			return at > now ? at : undefined;
		}
	}
}

/** How far off a wake time is, for the words in the list. */
export function wakeDay(at: number, now: number, zone: string): "today" | "tomorrow" | "later" {
	const day = dayText(clockAt(at, zone));
	const today = clockAt(now, zone);
	if (day <= dayText(today)) return "today";
	return day === dayText(daysOn(today, 1)) ? "tomorrow" : "later";
}

/** Whether `session` would wait for itself, also by way of others, if it slept until `after` is closed. */
export function waitsForItself(facts: Facts, session: string, after: string): boolean {
	const seen = new Set<string>();
	for (let at = after; at !== "" && !seen.has(at); ) {
		if (at === session) return true;
		seen.add(at);
		const fact = factOf(facts, at);
		at = fact.status === "snoozed" ? fact.wakeAfter : "";
	}
	return false;
}

/** Whether `session` would stand under itself, if it stood under `parent`. */
export function underItself(facts: Facts, session: string, parent: string): boolean {
	const seen = new Set<string>();
	for (let at = parent; at !== "" && !seen.has(at); at = factOf(facts, at).parent) {
		if (at === session) return true;
		seen.add(at);
	}
	return false;
}

// What the server does by itself. `rows` has to be every chat Roam has, or chats wake and close for nothing.

/** The chats that wake now, and when to look again (0: nothing has a time). */
export function due(rows: readonly Row[], facts: Facts, now: number): { readonly wake: readonly string[]; readonly nextAt: number } {
	const there = new Map(rows.map((row) => [row.session, row]));
	const gone = (session: string) => (there.get(session)?.archivedAt ?? 1) > 0 || factOf(facts, session).status === "closed";
	const wake: string[] = [];
	let nextAt = 0;
	for (const fact of facts.values()) {
		const row = there.get(fact.session);
		if (fact.status !== "snoozed" || row === undefined || row.archivedAt > 0) continue;
		if (fact.wakeAt > 0 ? fact.wakeAt <= now : fact.wakeAfter !== "" && gone(fact.wakeAfter)) wake.push(fact.session);
		else if (fact.wakeAt > 0 && (nextAt === 0 || fact.wakeAt < nextAt)) nextAt = fact.wakeAt;
	}
	return { wake, nextAt };
}

/** The new chats that close now: nothing happened in them, or in a chat under them, for `quietMs`. */
export function quiet(rows: readonly Row[], facts: Facts, now: number, startedAt: number, quietMs: number = QUIET_MS): readonly string[] {
	const lastOf = ({ row, fact }: Chat) => Math.max(row.madeAt, row.touchedAt, fact.placedAt);
	return tree(rows, facts)
		.flatMap(inside)
		.filter((chat) => {
			if (chat.fact.status !== "new" || chat.fact.pin > 0 || chat.row.archivedAt > 0) return false;
			return inside(chat).every((one) => one.fact.status !== "doing" && one.row.attention !== "working" && waits(one, startedAt) === undefined && now - lastOf(one) >= quietMs);
		})
		.map(({ row }) => row.session);
}

// What each change does to a chat

const AWAKE = { why: "", wakeAt: 0, wakeAfter: "", wakeTo: "" } as const;
const OPEN = { closedAt: 0, closedBy: "" } as const;

export function setStatus(fact: Fact, status: Exclude<Status, "snoozed">, now: number): Fact {
	if (status === "closed") return close(fact, "person", now);
	if (status === fact.status) return fact;
	return { ...fact, ...AWAKE, ...OPEN, status, placedAt: now };
}

export const close = (fact: Fact, closedBy: "person" | "quiet", now: number): Fact =>
	fact.status === "closed" ? fact : { ...fact, ...AWAKE, status: "closed", closedAt: now, closedBy, unreadSince: 0, pin: 0 };

/** `wakeAt`: what `wakeTime` says for `sleep`. */
export function snooze(fact: Fact, sleep: Sleep, wakeAt: number): Fact {
	const wakeTo = fact.status === "snoozed" ? fact.wakeTo : fact.status === "next" || fact.status === "upcoming" || fact.status === "future" ? fact.status : "doing";
	// A new chat has no place in Doing yet: it gets one when it wakes.
	return { ...fact, ...OPEN, status: "snoozed", placedAt: fact.status === "new" ? 0 : fact.placedAt, wakeTo, why: WHY[sleep.until], wakeAt, wakeAfter: sleep.until === "chat" ? sleep.after : "", unreadSince: 0 };
}

export const wake = (fact: Fact, now: number): Fact =>
	fact.status !== "snoozed" ? fact : { ...fact, ...AWAKE, status: fact.wakeTo || "doing", placedAt: fact.placedAt || now, unreadSince: now, lineAt: now };

const reopen = (fact: Fact): Fact => ({ ...fact, ...OPEN, status: fact.closedBy === "quiet" ? "new" : "doing" });

/** He opened it, or marked it as read. */
export const read = (fact: Fact, now: number): Fact => ({ ...fact, unreadSince: 0, seenBroken: now });

/** It broke while he was in it. */
export const sawItBreak = (fact: Fact, now: number): Fact => ({ ...fact, seenBroken: now });

/** Since when a chat marked as unread waits: its old place in the line. */
export const unreadSinceOf = (row: Pick<Row, "answeredAt" | "touchedAt" | "madeAt">): number => row.answeredAt || row.touchedAt || row.madeAt;

export const markUnread = (fact: Fact, since: number): Fact => ({ ...fact, unreadSince: since, seenBroken: 0 });

export const sendBack = (fact: Fact, now: number): Fact => ({ ...fact, unreadSince: now, lineAt: now });

/** It came back from the archive. */
export const broughtBack = (fact: Fact, now: number): Fact => ({ ...fact, archivedWith: "", placedAt: fact.status === "new" ? now : fact.placedAt });

/** What a look at a chat leaves for the next one. */
export type Seen = Pick<Row, "attention" | "answeredAt">;

/** What the server saw in a chat. `before`: the last look, `undefined` at the first one after a start, which is no turn. */
export function saw(fact: Fact, before: Seen | undefined, row: Row, now: number): Fact {
	if (before === undefined) {
		const wroteSince = row.touchedAt > fact.closedAt && row.answeredAt < row.touchedAt;
		return fact.status === "closed" && wroteSince ? reopen(fact) : fact;
	}
	// A short run can start and end between two looks. Only its answer shows then.
	const ran = before.attention !== "working" && row.attention === before.attention && row.answeredAt > before.answeredAt;
	if (row.attention === before.attention && !ran) return fact;
	if (row.attention === "failed") return { ...fact, brokeAt: now };
	if (row.attention !== "working" && !ran) return fact;
	const working = fact.unreadSince > 0 ? { ...fact, unreadSince: 0 } : fact;
	return working.status === "closed" ? reopen(working) : working;
}

/** What ⌘Z can put back. A field that isn't here stays as it is, and no typecheck says so: a mark, what he has read, whose thread it is, and what it was archived with. */
const UNDONE = ["status", "placedAt", "wakeTo", "why", "wakeAt", "wakeAfter", "closedAt", "closedBy", "pin"] as const satisfies readonly (keyof Fact)[];
/** Only the fields a change made different, so ⌘Z leaves alone what happened to the others since. */
export type Before = Partial<Pick<Fact, (typeof UNDONE)[number]>>;
export type Was = { readonly session: string; readonly before: Before };
const beforeOf = (was: Fact, is: Fact): Before => Object.fromEntries(UNDONE.filter((key) => was[key] !== is[key]).map((key) => [key, was[key]]));

/** The pinned chats in order, with `session` put before `before` ("": last). */
export function pinsWith(facts: Facts, session: string, before: string): readonly string[] {
	const pins = [...facts.values()].filter((fact) => fact.pin > 0 && fact.session !== session).sort((a, b) => a.pin - b.pin || (a.session < b.session ? -1 : 1)).map((fact) => fact.session);
	const at = before === "" ? -1 : pins.indexOf(before);
	return at === -1 ? [...pins, session] : [...pins.slice(0, at), session, ...pins.slice(at)];
}

/** What he does to a chat, as the page sends it. */
export type Change =
	| { readonly kind: "status"; readonly status: Exclude<Status, "new" | "snoozed"> }
	| { readonly kind: "sleep"; readonly sleep: Sleep }
	| { readonly kind: "pin"; readonly before: string }
	| { readonly kind: "unpin" }
	| { readonly kind: "read" }
	| { readonly kind: "saw-it-break" }
	| { readonly kind: "unread"; readonly since: number }
	| { readonly kind: "send-back" }
	| { readonly kind: "archived"; readonly with: string }
	| { readonly kind: "not-archived" }
	| { readonly kind: "brought-back" }
	| { readonly kind: "made"; readonly parent: string }
	| { readonly kind: "used" };
/** An agent's program says that its chat started this one. */
export type Started = { readonly kind: "started-by"; readonly parent: string };
export type Refused = "under-itself" | "waits-for-itself" | "no-such-time" | "not-just-made";
/** An agent's program says so right after it made the chat. Any later, or with anything of his on it, the chat may be one of his. */
const JUST_MADE_MS = 60_000;

/** The chats `change` to `session` makes different, or why it can't be. */
export function applied(facts: Facts, session: string, change: Change | Started, now: number, zone: string): readonly Fact[] | Refused {
	const fact = factOf(facts, session);
	switch (change.kind) {
		case "status":
			return [setStatus(fact, change.status, now)];
		case "sleep": {
			if (change.sleep.until === "chat" && waitsForItself(facts, session, change.sleep.after)) return "waits-for-itself";
			const at = wakeTime(change.sleep, now, zone);
			return at === undefined ? "no-such-time" : [snooze(fact, change.sleep, at)];
		}
		case "pin":
			return pinsWith(facts, session, change.before).map((pinned, i) => ({ ...factOf(facts, pinned), pin: i + 1 }));
		case "unpin":
			return [{ ...fact, pin: 0 }];
		case "read":
			return [read(fact, now)];
		case "saw-it-break":
			return [sawItBreak(fact, now)];
		case "unread":
			return [markUnread(fact, change.since)];
		case "send-back":
			return [sendBack(fact, now)];
		case "archived":
			return [{ ...fact, pin: 0, archivedWith: change.with === session ? "" : change.with }];
		case "not-archived":
			return [{ ...fact, archivedWith: "" }];
		case "brought-back":
			return [broughtBack(fact, now)];
		case "made":
			return underItself(facts, session, change.parent) ? "under-itself" : [{ ...fact, madeEmpty: true, parent: change.parent }];
		case "used":
			return [{ ...fact, madeEmpty: false }];
		case "started-by":
			// It may have broken already: the server notes that.
			if (!sameFact({ ...fact, brokeAt: 0 }, newFact(session)) || now - madeAtOf(session) > JUST_MADE_MS) return "not-just-made";
			return underItself(facts, session, change.parent) ? "under-itself" : [{ ...fact, parent: change.parent, byAgent: true }];
	}
}

/** `change` to each of `sessions`: every chat that's different after it, and what ⌘Z needs. */
export function changedBy(facts: Facts, sessions: readonly string[], change: Change | Started, now: number, zone: string): { readonly changed: readonly Fact[]; readonly was: readonly Was[] } | { readonly refused: Refused; readonly session: string } {
	const after = new Map(facts);
	const touched = new Set<string>();
	for (const session of sessions) {
		const next = applied(after, session, change, now, zone);
		if (typeof next === "string") return { refused: next, session };
		for (const fact of next) {
			if (sameFact(fact, factOf(after, fact.session))) continue;
			after.set(fact.session, fact);
			touched.add(fact.session);
		}
	}
	const changed = [...touched].map((session) => after.get(session)!);
	const was = changed.map((fact) => ({ session: fact.session, before: beforeOf(factOf(facts, fact.session), fact) })).filter(({ before }) => Object.keys(before).length > 0);
	return { changed, was };
}

/** The chats ⌘Z makes different. One that's deleted since stays gone. */
export const undone = (facts: Facts, was: readonly Was[]): readonly Fact[] => was.filter(({ session }) => facts.has(session)).map(({ session, before }) => ({ ...factOf(facts, session), ...before }));

/** The threads of a deleted chat move up to where it was. */
export const movedUp = (facts: Facts, deleted: string): readonly Fact[] =>
	[...facts.values()].filter((fact) => fact.parent === deleted).map((fact) => ({ ...fact, parent: factOf(facts, deleted).parent }));

/** A chat's facts as drawn: a status from a later version shows as none, and the chat isn't an empty one, as he gave it that status. Only for drawing. The server works with the word as stored, or it would close that chat as a quiet new one. */
export const known = (fact: Fact): Fact => (fact.status === "new" || (STATUSES as readonly string[]).includes(fact.status) ? fact : { ...fact, status: "new", madeEmpty: false });

/** What the server changes by itself after a look at every chat. `before`: each chat at its last look. */
export function settled(rows: readonly Row[], facts: Facts, before: ReadonlyMap<string, Seen>, now: number, startedAt: number, emptyName: string, quietMs?: number): { readonly changed: readonly Fact[]; readonly nextAt: number } {
	const after = new Map(facts);
	const change = (session: string, by: (fact: Fact) => Fact) => {
		const was = factOf(after, session);
		const is = by(was);
		if (is !== was) after.set(session, is);
	};
	for (const row of rows) change(row.session, (fact) => saw(fact, before.get(row.session), row, now));
	const { wake: woken, nextAt } = due(rows, after, now);
	for (const session of woken) change(session, (fact) => wake(fact, now));
	for (const session of quiet(started(rows, after, emptyName), after, now, startedAt, quietMs)) change(session, (fact) => close(fact, "quiet", now));
	return { changed: [...after.values()].filter((fact) => fact !== facts.get(fact.session)), nextAt };
}
