// The rules alone, with no Pi Roam. `test.sh rules` runs them.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ownerOf, wordsIn } from "../drafts.ts";
import * as places from "../place-rules.ts";
import { messages } from "../plugin.ts";
import * as rules from "../rules.ts";
import { type ChatItem, fold, type Folds, type HeadingItem, hiding, type Item, itemsOf, NO_FOLDS } from "../items.ts";
import { type Chat, DAY, type Fact, type GroupId, type Row, type Sleep } from "../rules.ts";

const NOW = 100 * DAY;
const EMPTY = "New chat";

const row = (session: string, more: Partial<Row> = {}): Row => ({ session, name: session, madeAt: 0, touchedAt: 0, attention: "none", ran: true, answeredAt: 0, readAt: undefined, asksSince: 0, archivedAt: 0, ...more });
const fact = (session: string, more: Partial<Fact> = {}): Fact => ({ ...rules.newFact(session), ...more });
const map = (...facts: Fact[]) => new Map(facts.map((one) => [one.session, one]));
const names = (chats: readonly Chat[]): string[] => chats.map((chat) => chat.row.session);
const groups = (facts: Fact[], rows: Row[]) => rules.groupsOf(rules.tree(rows, map(...facts)));
const groupOf = (session: string, facts: Fact[], rows: Row[]): GroupId | undefined => rules.GROUPS.find((id) => names(groups(facts, rows)[id].flatMap(rules.inside)).includes(session));
const line = (facts: Fact[], rows: Row[], open = "", startedAt = 0) => rules.line(rules.tree(rows, map(...facts)), open, startedAt).map(({ chat }) => chat.row.session);
const closes = (facts: Fact[], rows: Row[], startedAt = 0) => rules.quiet(rows, map(...facts), NOW, startedAt);
const wakes = (facts: Fact[], rows: Row[], now: number) => rules.due(rows, map(...facts), now).wake;
const parked: Sleep = { until: "parked" };
/** A look at a chat whose last one saw `before`, and the same answer as now unless it's given. */
const saw = (one: Fact, before: rules.Attention | undefined, now: Row, at: number, answeredAt = now.answeredAt) => rules.saw(one, before === undefined ? undefined : { attention: before, answeredAt }, now, at);
const unread = (one: Fact, of: Row) => rules.markUnread(one, rules.unreadSinceOf(of));

describe("groups", () => {
	it("puts a chat where its status says, and Upcoming and Future in Next, in that order", () => {
		const facts = [fact("d", { status: "doing" }), fact("s", { status: "snoozed" }), fact("f", { status: "future", placedAt: 9 }), fact("u", { status: "upcoming", placedAt: 8 }), fact("x", { status: "next", placedAt: 1 }), fact("c", { status: "closed" }), fact("p", { pin: 1, status: "doing" })];
		const all = groups(facts, [...facts.map((one) => row(one.session)), row("n"), row("a", { archivedAt: 5 })]);
		assert.deepEqual(Object.fromEntries(rules.GROUPS.map((id) => [id, names(all[id])])), { draft: [], pinned: ["p"], new: ["n"], doing: ["d"], snoozed: ["s"], next: ["x", "u", "f"], closed: ["c"], archived: ["a"] });
	});
	it("keeps a chat in Doing while a thread in it is, and says which one", () => {
		const facts = [fact("a", { status: "next" }), fact("b", { parent: "a" }), fact("c", { parent: "b", status: "doing" })];
		const rows = ["a", "b", "c"].map((id) => row(id));
		assert.equal(groupOf("a", facts, rows), "doing");
		assert.equal(rules.keptInDoingBy(rules.tree(rows, map(...facts))[0]!)?.row.session, "c");
	});
	it("lets a pinned thread go, and its old parent goes by its own status", () => {
		const facts = [fact("a", { status: "next" }), fact("b", { parent: "a", status: "doing", pin: 1 }), fact("c", { parent: "b" })];
		const all = groups(facts, [row("a"), row("b"), row("c")]);
		assert.deepEqual(names(all.next), ["a"]);
		assert.deepEqual(names(all.pinned.flatMap(rules.inside)), ["b", "c"]);
	});
	it("shows three chats archived together as one, and a thread archived alone on its own", () => {
		const facts = [fact("b", { parent: "a" }), fact("c", { parent: "a" })];
		assert.deepEqual(names(groups(facts, ["a", "b", "c"].map((id) => row(id, { archivedAt: 9 }))).archived), ["a"]);
		const alone = groups(facts, [row("a"), row("b", { archivedAt: 9 }), row("c")]);
		assert.deepEqual(names(alone.archived), ["b"]);
		assert.deepEqual(names(alone.new.flatMap(rules.inside)), ["a", "c"]);
	});
	it("sorts Doing by when he put it there, Snoozed by who comes back first, the closed by who closed last", () => {
		const sleeping = [fact("p", { status: "snoozed" }), fact("w", { status: "snoozed", wakeAfter: "d1" }), fact("t2", { status: "snoozed", wakeAt: 20 }), fact("t1", { status: "snoozed", wakeAt: 10 })];
		const facts = [fact("d1", { status: "doing", placedAt: 1 }), fact("d2", { status: "doing", placedAt: 2 }), ...sleeping, fact("c1", { status: "closed", closedAt: 1 }), fact("c2", { status: "closed", closedAt: 2 })];
		const all = groups(facts, facts.map((one) => row(one.session)));
		assert.deepEqual([names(all.doing), names(all.snoozed), names(all.closed)], [["d2", "d1"], ["t1", "t2", "w", "p"], ["c2", "c1"]]);
	});
	it("never loses a chat, also when the parents make a loop or are gone", () => {
		const facts = [fact("a", { parent: "b" }), fact("b", { parent: "a" }), fact("c", { parent: "a" }), fact("d", { parent: "gone" }), fact("e", { parent: "e" })];
		const all = rules.tree(["a", "b", "c", "d", "e"].map((id) => row(id)), map(...facts)).flatMap(rules.inside);
		assert.deepEqual(names(all).sort(), ["a", "b", "c", "d", "e"]);
	});
	it("has a new chat as a draft until its first message: the one he's in, or left something in", () => {
		const left = row("n", { ran: false, name: EMPTY });
		const made = fact("n", { madeEmpty: true });
		const words = new Map([["n", "Can the shop"]]);
		const says = (facts: Fact[], rows: Row[], open = "", unsent: ReadonlyMap<string, string> = new Map()) => [rules.draftsOf(rows, map(...facts), open, unsent, EMPTY).map((one) => one.row.name), rules.started(rows, map(...facts), EMPTY).map((one) => one.session)];
		assert.deepEqual(says([made], [left]), [[], []], "left empty");
		assert.deepEqual(says([made], [left], "n"), [[""], []], "he's in it");
		assert.deepEqual(says([made], [left], "", words), [["Can the shop"], []], "left with words");
		assert.deepEqual(says([{ ...made, madeEmpty: false }], [left]), [[""], []], "left with a terminal");
		assert.deepEqual(says([], [left]), [[], []], "made without us, or on another device");
		for (const more of [{ ran: true }, { answeredAt: 1 }, { name: "Prices" }]) assert.deepEqual(says([made], [{ ...left, ...more }], "n", words), [[], ["n"]]);
		for (const more of [{ status: "next" }, { pin: 1 }] as const) assert.deepEqual(says([{ ...made, ...more }], [left], "n", words), [[], ["n"]]);
		assert.deepEqual(says([made, fact("k", { parent: "n" })], [left, row("k")], "", words), [[], ["n", "k"]]);
	});
	it("has the newest draft on top", () => {
		const rows = ["a", "b"].map((id, i) => row(id, { ran: false, name: EMPTY, madeAt: i }));
		assert.deepEqual(rules.draftsOf(rows, map(), "", new Map([["a", "A"], ["b", "B"]]), EMPTY).map((one) => one.row.name), ["B", "A"]);
	});
	it("never closes a draft", () => {
		const draft = row("n", { ran: false, name: EMPTY });
		assert.deepEqual(rules.settled([draft], map(fact("n", { madeEmpty: false })), new Map(), NOW, 0, EMPTY).changed, []);
	});
	it("reads what Roam keeps of a text box", () => {
		const record = (value: unknown) => JSON.stringify({ version: 1, lastUse: 1, value, evict: "last" });
		assert.equal(wordsIn(record(["Look at ", { kind: "mention", label: "list.txt" }, "\n\n please "])), "Look at list.txt please");
		for (const nothing of [record([]), record([" \n"]), record("words"), record([{ kind: "mention" }]), record([null]), "no record", "null"]) assert.equal(wordsIn(nothing), "");
		assert.equal(wordsIn(record(["a".repeat(900)])).length, 200);
		assert.deepEqual(ownerOf("pi.page-slot:p1:pi.transcript.draft:p1:s1/main"), { person: "p1", session: "s1" });
		for (const other of ["pi.page-slot:p1:pi.transcript.drafts-width:p1:s1/main", "pi.page-slot:p1:rbf.chat-list.draft:p1:s1/main", "pi.page-slot:p1:pi.transcript.draft:p1:start"]) assert.equal(ownerOf(other), undefined, other);
	});
	it("reads when a chat was made from its id", () => assert.equal(rules.madeAtOf("019b76da-a800-7000-8000-000000000000"), Date.UTC(2026, 0, 1)));
});

describe("line", () => {
	it("puts the longest wait first, and leaves out the chat he's in", () => {
		const rows = [row("asks", { asksSince: 30 }), row("done", { answeredAt: 10 }), row("open", { answeredAt: 5 }), row("read", { answeredAt: 7, readAt: 7 })];
		assert.deepEqual(line([], rows, "open"), ["done", "asks"]);
	});
	it("counts a chat that broke from the break, not from his message", () => {
		const rows = [row("a", { attention: "failed", touchedAt: 1 }), row("b", { answeredAt: 30 })];
		let a = fact("a", { brokeAt: 60 });
		assert.deepEqual(line([a], rows), ["b", "a"]);
		a = rules.read(a, 70);
		assert.deepEqual(line([a], rows), ["b"]);
		assert.deepEqual(line([unread(a, rows[0]!)], rows), ["b", "a"]);
	});
	it("counts a break nobody watched from his message", () => assert.deepEqual(line([fact("a", { brokeAt: 5, seenBroken: 6 })], [row("a", { attention: "failed", touchedAt: 80 })]), ["a"]));
	it("gives an agent's finished helper no place, also when it's pinned, and its question one", () => {
		const helper = fact("b", { parent: "a", byAgent: true });
		assert.deepEqual(line([helper], [row("a"), row("b", { answeredAt: 5 })]), []);
		assert.deepEqual(line([{ ...helper, pin: 1 }], [row("a"), row("b", { answeredAt: 5 })]), []);
		assert.deepEqual(line([helper], [row("a"), row("b", { answeredAt: 5, asksSince: 6 })]), ["b"]);
	});
	it("gives a chat marked as unread its old place, and one sent back the last, also when it had been read", () => {
		const rows = [row("a", { answeredAt: 1, readAt: 50 }), row("b", { answeredAt: 9 })];
		assert.deepEqual(line([unread(fact("a"), rows[0]!)], rows), ["a", "b"]);
		assert.deepEqual(line([rules.sendBack(fact("a"), 100)], rows), ["b", "a"]);
	});
	it("counts the next answer by its own time once he wrote in a chat he'd sent back", () => {
		const working = row("a", { attention: "working", touchedAt: 12 });
		const a = saw(rules.sendBack(fact("a"), 10), "none", working, 12);
		assert.deepEqual(line([a], [row("a", { answeredAt: 50, touchedAt: 50, readAt: 9 }), row("b", { answeredAt: 30 })]), ["b", "a"]);
		assert.deepEqual(line([a], [row("a", { answeredAt: 50, readAt: 50 })]), []);
	});
	it("takes an answer with no read mark as read only when it's older than the list", () => {
		assert.deepEqual(line([], [row("a", { answeredAt: NOW + 1 })], "", NOW), ["a"]);
		assert.deepEqual(line([], [row("a", { answeredAt: NOW - 1 })], "", NOW), []);
	});
	it("lets a closed or sleeping chat in only for something new", () => {
		const done = row("a", { answeredAt: 9 });
		assert.deepEqual(line([fact("a", { status: "closed", closedAt: 5 })], [done]), ["a"]);
		assert.deepEqual(line([fact("a", { status: "closed", closedAt: 10 })], [done]), []);
		assert.deepEqual(line([fact("a", { status: "snoozed" })], [done]), []);
		assert.deepEqual(line([fact("a", { status: "snoozed" })], [{ ...done, asksSince: 10 }]), ["a"]);
		const read = { ...done, readAt: 9 };
		const asleep = rules.snooze(unread(fact("a", { status: "doing" }), read), parked, 0);
		assert.deepEqual(line([asleep], [read]), []);
		assert.deepEqual(line([unread(asleep, read)], [read]), ["a"]);
	});
	it("leaves out a chat that works or is archived", () => {
		assert.deepEqual(line([fact("a", { unreadSince: 5 })], [row("a", { attention: "working", answeredAt: 1 }), row("b", { answeredAt: 1, archivedAt: 2 })]), []);
	});
	it("keeps its order after a restart of the server", () => {
		const rows = [row("a", { attention: "failed", touchedAt: 1 }), row("b", { answeredAt: 30 }), row("c", { answeredAt: 90 })];
		assert.deepEqual(line([saw(fact("a", { brokeAt: 60 }), undefined, rows[0]!, 200)], rows), ["b", "a", "c"]);
		assert.deepEqual(line([saw(fact("a", { brokeAt: 60, seenBroken: 70 }), undefined, rows[0]!, 200)], rows), ["b", "c"]);
	});
});

describe("sleep", () => {
	const berlin = "Europe/Berlin";
	const at = (text: string) => Date.parse(text);
	const wakeAt = (until: string, now: string) => {
		const sleep = (/^\d/.test(until) ? { until: "day", day: until } : { until }) as Sleep;
		const ms = rules.wakeTime(sleep, at(now), berlin);
		return ms === undefined || ms === 0 ? ms : new Date(ms).toISOString();
	};
	it("knows the evening, the morning and Monday on a Friday at 9:30 pm", () => {
		const friday = "2027-01-08T21:30:00+01:00";
		assert.equal(wakeAt("hour", friday), "2027-01-08T21:30:00.000Z");
		assert.equal(wakeAt("evening", friday), undefined);
		assert.equal(wakeAt("morning", friday), "2027-01-09T08:00:00.000Z");
		assert.equal(wakeAt("monday", friday), "2027-01-11T08:00:00.000Z");
		assert.equal(wakeAt("parked", friday), 0);
	});
	it("offers the evening only while it's more than 90 minutes off", () => {
		assert.equal(wakeAt("evening", "2027-01-08T16:29:00+01:00"), "2027-01-08T17:00:00.000Z");
		assert.equal(wakeAt("evening", "2027-01-08T16:30:00+01:00"), undefined);
	});
	it("takes the morning of the same day at 2 am, and the next Monday on a Monday", () => {
		assert.equal(wakeAt("morning", "2027-01-08T02:00:00+01:00"), "2027-01-08T08:00:00.000Z");
		assert.equal(wakeAt("monday", "2027-01-11T10:00:00+01:00"), "2027-01-18T08:00:00.000Z");
	});
	it("means 9 on the clock when the clock changes that night", () => {
		assert.equal(wakeAt("morning", "2027-03-27T20:00:00+01:00"), "2027-03-28T07:00:00.000Z");
		assert.equal(wakeAt("morning", "2027-10-30T20:00:00+02:00"), "2027-10-31T08:00:00.000Z");
	});
	it("takes a day to come, and no other text", () => {
		assert.equal(wakeAt("2027-01-14", "2027-01-08T21:30:00+01:00"), "2027-01-14T08:00:00.000Z");
		for (const day of ["2027-01-08", "2027-02-30", "2027-1-14", "0"]) assert.equal(wakeAt(day, "2027-01-08T21:30:00+01:00"), undefined, day);
	});
	it("says today, tomorrow or later by the calendar, not by 24 hours", () => {
		const late = at("2027-01-08T23:30:00+01:00");
		const far = (text: string) => rules.wakeDay(at(text), late, berlin);
		assert.deepEqual([far("2027-01-08T23:50:00+01:00"), far("2027-01-09T00:10:00+01:00"), far("2027-01-09T23:50:00+01:00"), far("2027-01-10T00:10:00+01:00")], ["today", "tomorrow", "tomorrow", "later"]);
	});
	it("wakes where it was: Next in Next, also after a second time, Doing at its old place, a new one on top of Doing", () => {
		const slept = (one: Fact, times = 1) => {
			let now = one;
			for (let i = 0; i < times; i++) now = rules.snooze(now, { until: "hour" }, 5 + i);
			return rules.wake(now, 50);
		};
		assert.equal(slept(fact("a", { status: "next" }), 2).status, "next");
		assert.equal(slept(fact("a", { status: "future" })).status, "future");
		assert.deepEqual([slept(fact("a", { status: "doing", placedAt: 3 })).status, slept(fact("a", { status: "doing", placedAt: 3 })).placedAt], ["doing", 3]);
		assert.deepEqual([slept(fact("a")).status, slept(fact("a")).placedAt], ["doing", 50]);
	});
	it("gives a woken chat the last place, also when it asked while it slept, until he opens it", () => {
		const woken = rules.wake(rules.snooze(fact("a", { status: "doing" }), { until: "hour" }, 90), 90);
		assert.deepEqual(line([woken], [row("a", { asksSince: 10 }), row("b", { answeredAt: 50 })]), ["b", "a"]);
		assert.deepEqual(line([rules.read(woken, 91)], [row("a", { answeredAt: 1, readAt: 1 })]), []);
	});
	it("wakes at its time, and says when to look again", () => {
		const facts = [fact("a", { status: "snoozed", wakeAt: 5 }), fact("b", { status: "snoozed", wakeAt: 20 }), fact("c", { status: "snoozed", wakeAt: 15 }), fact("d", { status: "snoozed" })];
		assert.deepEqual(rules.due(facts.map((one) => row(one.session)), map(...facts), 10), { wake: ["a"], nextAt: 15 });
	});
	it("wakes when the chat it waits for is closed, archived or gone, and an empty one is none of these", () => {
		const a = fact("a", { status: "snoozed", wakeAfter: "b" });
		assert.deepEqual(wakes([a, fact("b", { madeEmpty: true })], [row("a"), row("b", { ran: false, name: EMPTY })], 9), []);
		assert.deepEqual(wakes([a, fact("b", { status: "closed" })], [row("a"), row("b")], 9), ["a"]);
		assert.deepEqual(wakes([a], [row("a"), row("b", { archivedAt: 1 })], 9), ["a"]);
		assert.deepEqual(wakes([a], [row("a")], 9), ["a"]);
	});
	it("sleeps on in the archive", () => assert.deepEqual(wakes([fact("a", { status: "snoozed", wakeAt: 5 })], [row("a", { archivedAt: 4 })], 9), []));
	it("knows a chat that would wait for itself, or stand under itself", () => {
		const facts = map(fact("a", { status: "snoozed", wakeAfter: "b", parent: "b" }), fact("b", { status: "snoozed", wakeAfter: "c", parent: "c" }), fact("old", { status: "doing", wakeAfter: "x" }));
		assert.deepEqual([rules.waitsForItself(facts, "c", "a"), rules.waitsForItself(facts, "d", "a"), rules.waitsForItself(facts, "a", "a"), rules.waitsForItself(facts, "x", "old")], [true, false, true, false]);
		assert.deepEqual([rules.underItself(facts, "c", "a"), rules.underItself(facts, "d", "a"), rules.underItself(facts, "a", "a")], [true, false, true]);
	});
});

describe("quiet", () => {
	const old = { touchedAt: NOW - 9 * DAY, madeAt: NOW - 9 * DAY };
	it("closes a new chat after 3 days, and not a minute before", () => {
		assert.deepEqual(closes([], [row("a", { touchedAt: NOW - 3 * DAY })]), ["a"]);
		assert.deepEqual(closes([], [row("a", { touchedAt: NOW - 3 * DAY + 60_000 })]), []);
		assert.deepEqual(closes([], [row("a", { madeAt: NOW - DAY })]), []);
	});
	it("leaves one he put somewhere, pinned or archived, and one that works or waits", () => {
		for (const more of [{ status: "doing" }, { status: "snoozed" }, { status: "next" }, { status: "closed" }, { pin: 1 }] as const) assert.deepEqual(closes([fact("a", more)], [row("a", old)]), [], JSON.stringify(more));
		for (const more of [{ attention: "working" }, { attention: "failed" }, { asksSince: 1 }, { answeredAt: 5, readAt: 1 }, { archivedAt: 1 }] as const) assert.deepEqual(closes([], [row("a", { ...old, ...more })]), [], JSON.stringify(more));
	});
	it("leaves one whose thread works, asks, is Doing, or did something today", () => {
		const b = fact("b", { parent: "a" });
		for (const more of [{ attention: "working" }, { asksSince: 1 }, { touchedAt: NOW - DAY }] as const) assert.deepEqual(closes([b], [row("a", old), row("b", { ...old, ...more })]), [], JSON.stringify(more));
		assert.deepEqual(closes([{ ...b, status: "doing" }], [row("a", old), row("b", old)]), []);
		assert.deepEqual(closes([b], [row("a", old), row("b", old)]), ["a", "b"]);
	});
	it("gives one brought back from the archive 3 days again", () => assert.deepEqual(closes([rules.broughtBack(fact("a"), NOW)], [row("a", old)]), []));
	it("closes on the first day what he has read or Roam has no mark for, and not what Roam calls unread", () => {
		const answered = { ...old, answeredAt: old.touchedAt };
		assert.deepEqual(closes([], [row("read", { ...answered, readAt: answered.answeredAt }), row("none", answered), row("unread", { ...answered, readAt: 1 })], NOW), ["read", "none"]);
	});
});

describe("changes", () => {
	it("closes: awake, unpinned, out of the line. And back to Doing, or to the new ones if it closed by itself", () => {
		const asleep = { ...rules.snooze(fact("a", { status: "next", pin: 2 }), { until: "hour" }, 99), unreadSince: 1 };
		const closed = rules.setStatus(asleep, "closed", 7);
		assert.deepEqual(closed, { ...fact("a"), status: "closed", closedAt: 7, closedBy: "person" });
		const run = row("a", { attention: "working", touchedAt: 9 });
		assert.equal(saw(closed, "none", run, 9).status, "doing");
		assert.equal(saw(rules.close(fact("a"), "quiet", 7), "none", run, 9).status, "new");
	});
	it("doesn't open a closed chat because its run finishes, and after a restart only for a newer message", () => {
		const closed = rules.setStatus(fact("a"), "closed", 7);
		assert.equal(saw(closed, "working", row("a", { answeredAt: 9, touchedAt: 9 }), 9).status, "closed");
		assert.equal(saw(closed, undefined, row("a", { answeredAt: 9, touchedAt: 9 }), 20).status, "closed");
		assert.equal(saw(closed, undefined, row("a", { answeredAt: 3, touchedAt: 9 }), 20).status, "doing");
		assert.equal(saw(closed, undefined, row("a", { answeredAt: 3, touchedAt: 5 }), 20).status, "closed");
	});
	it("opens a closed chat for a run so short that only its answer shows", () => {
		const closed = rules.setStatus(fact("a"), "closed", 7);
		const answered = row("a", { answeredAt: 9, touchedAt: 9 });
		assert.equal(saw(closed, "none", answered, 9, 3).status, "doing");
		assert.equal(saw({ ...fact("b"), unreadSince: 4 }, "none", answered, 9, 3).unreadSince, 0);
		assert.equal(saw(closed, "working", answered, 9, 3).status, "closed", "that run was there before he closed it");
		assert.equal(saw(closed, "none", answered, 9, 9), closed);
	});
	it("takes the first look after a start for no turn", () => {
		const seen = fact("a", { brokeAt: 5, seenBroken: 6 });
		assert.equal(saw(seen, undefined, row("a", { attention: "failed" }), 100), seen);
		assert.equal(saw(seen, "working", row("a", { attention: "failed" }), 100).brokeAt, 100);
	});
	it("leaves a chat alone when he picks the status it has", () => {
		const doing = fact("a", { status: "doing", placedAt: 3 });
		assert.equal(rules.setStatus(doing, "doing", 9), doing);
	});
	it("gives a new chat that slept its place when it wakes, also one that came back from the archive", () => {
		const asleep = rules.snooze(rules.broughtBack(fact("a"), 5), { until: "hour" }, 20);
		assert.equal(rules.wake(asleep, 20).placedAt, 20);
		assert.equal(rules.wake(rules.snooze(fact("b", { status: "doing", placedAt: 5 }), { until: "hour" }, 20), 20).placedAt, 5);
	});
	it("puts a new pin last, and moves one before another", () => {
		const facts = map(fact("a", { pin: 1 }), fact("b", { pin: 2 }), fact("c", { pin: 3 }), fact("d"));
		assert.deepEqual(rules.pinsWith(facts, "d", ""), ["a", "b", "c", "d"]);
		assert.deepEqual(rules.pinsWith(facts, "c", "a"), ["c", "a", "b"]);
		assert.deepEqual(rules.pinsWith(facts, "a", ""), ["b", "c", "a"]);
	});
});

describe("a change he makes", () => {
	const zone = "Europe/Berlin";
	const apply = (facts: Fact[], session: string, change: rules.Change | rules.Started) => rules.applied(map(...facts), session, change, 50, zone);
	it("writes every pin anew, and nothing else", () => {
		const facts = [fact("a", { pin: 1 }), fact("b", { pin: 2, status: "doing" }), fact("c", { status: "next" })];
		assert.deepEqual(apply(facts, "c", { kind: "pin", before: "b" }), [{ ...facts[0], pin: 1 }, { ...facts[2], pin: 2 }, { ...facts[1], pin: 3 }]);
		assert.deepEqual(apply(facts, "a", { kind: "unpin" }), [{ ...facts[0], pin: 0 }]);
	});
	it("says why it can't be", () => {
		const waiting = [fact("a", { status: "snoozed", wakeAfter: "b", parent: "b" })];
		assert.equal(apply(waiting, "b", { kind: "sleep", sleep: { until: "chat", after: "a" } }), "waits-for-itself");
		assert.equal(apply(waiting, "b", { kind: "made", parent: "a" }), "under-itself");
		assert.equal(apply([], "a", { kind: "sleep", sleep: { until: "day", day: "1969-12-31" } }), "no-such-time");
	});
	it("takes an agent's word only for a chat that was just made and has nothing of his", () => {
		const at = Date.UTC(2027, 0, 1);
		const id = (ms: number) => `${ms.toString(16).padStart(12, "0")}-7000-8000-000000000000`.replace(/^(.{8})/, "$1-");
		const says = (facts: Fact[], session: string) => rules.applied(map(...facts), session, { kind: "started-by", parent: "agent" }, at, zone);
		const fresh = id(at - 2000);
		assert.deepEqual(says([], fresh), [fact(fresh, { parent: "agent", byAgent: true })]);
		assert.equal(says([fact(fresh, { status: "doing" })], fresh), "not-just-made");
		assert.equal(says([fact(fresh, { madeEmpty: true })], fresh), "not-just-made");
		assert.deepEqual(says([fact(fresh, { brokeAt: 9 })], fresh), [fact(fresh, { parent: "agent", byAgent: true, brokeAt: 9 })], "one that broke at once is still the agent's");
		assert.equal(says([], id(at - 2 * 60_000)), "not-just-made");
	});
	it("puts back with ⌘Z only what the change made different", () => {
		const facts = [fact("a", { status: "next", placedAt: 3, pin: 1, unreadSince: 4 })];
		const done = rules.changedBy(map(...facts), ["a"], { kind: "status", status: "closed" }, 7, zone) as { changed: readonly Fact[]; was: readonly rules.Was[] };
		const since = { ...rules.read(done.changed[0]!, 8), archivedWith: "top" };
		assert.deepEqual(rules.undone(map(since), done.was), [{ ...facts[0], unreadSince: 0, seenBroken: 8, archivedWith: "top" }]);
		assert.deepEqual(rules.undone(map(), done.was), [], "a deleted chat stays gone");
		const pins = [fact("b", { pin: 1, status: "snoozed", wakeAt: 9 }), fact("c", { pin: 2 })];
		const moved = rules.changedBy(map(...pins), ["c"], { kind: "pin", before: "b" }, 7, zone) as { was: readonly rules.Was[] };
		const woke = fact("b", { pin: 2, status: "doing" });
		assert.deepEqual(rules.undone(map(woke), moved.was), [{ ...woke, pin: 1 }], "a pinned chat that woke meanwhile stays awake");
		assert.deepEqual(rules.changedBy(map(...facts), ["a"], { kind: "status", status: "next" }, 7, zone), { changed: [], was: [] });
	});
	it("puts every pin back where it was, whichever one he moved", () => {
		const order = (facts: rules.Facts) => [...facts.values()].sort((a, b) => a.pin - b.pin || (a.session < b.session ? -1 : 1)).map(({ session }) => session).join("");
		for (const was of ["abc", "acb", "bac", "bca", "cab", "cba"]) {
			const pins = map(...[...was].map((id, i) => fact(id, { pin: i + 1 })));
			for (const moved of was) {
				for (const before of ["", ...was].filter((id) => id !== moved)) {
					const done = rules.changedBy(pins, [moved], { kind: "pin", before }, 7, zone) as { changed: readonly Fact[]; was: readonly rules.Was[] };
					const after = new Map([...pins, ...done.changed.map((one) => [one.session, one] as const)]);
					const back = new Map([...after, ...rules.undone(after, done.was).map((one) => [one.session, one] as const)]);
					assert.equal(order(back), was, `${moved} before ${before || "nothing"}`);
				}
			}
		}
	});
	it("archives a chat with its threads, unpinned, and the chat itself went with nobody", () => {
		const pinned = fact("a", { pin: 1, status: "doing" });
		assert.deepEqual(apply([pinned], "a", { kind: "archived", with: "a" }), [{ ...pinned, pin: 0 }]);
		assert.deepEqual(apply([], "b", { kind: "archived", with: "a" }), [fact("b", { archivedWith: "a" })]);
		assert.deepEqual(apply([fact("b", { archivedWith: "a" })], "b", { kind: "brought-back" }), [fact("b", { placedAt: 50 })]);
		assert.deepEqual(apply([fact("b", { archivedWith: "a" })], "b", { kind: "not-archived" }), [fact("b")]);
	});
	it("moves a deleted chat's threads up to where it was", () => assert.deepEqual(rules.movedUp(map(fact("b", { parent: "a" }), fact("c", { parent: "b" }), fact("d", { parent: "a" })), "b"), [fact("c", { parent: "a" })]));
	it("draws a status it doesn't know as none", () => {
		const later = fact("a", { status: "waiting" as never, pin: 1 });
		assert.deepEqual(rules.known(later), { ...later, status: "new" });
		const doing = fact("a", { status: "doing" });
		assert.equal(rules.known(doing), doing);
		const empty = row("a", { ran: false, name: EMPTY });
		assert.equal(rules.draftsOf([empty], map(rules.known({ ...later, pin: 0, madeEmpty: true })), "", new Map(), EMPTY).length, 1, "and an empty one with it still shows");
	});
});

describe("what the server changes by itself", () => {
	const settle = (facts: Fact[], rows: Row[], before: Record<string, rules.Attention> = {}) => rules.settled(rows, map(...facts), new Map(Object.entries(before).map(([session, attention]) => [session, { attention, answeredAt: 0 }])), NOW, 0, EMPTY);
	it("writes nothing when nothing happened", () => assert.deepEqual(settle([fact("a", { status: "doing" })], [row("a", { attention: "failed" }), row("b", { touchedAt: NOW })], { a: "failed" }), { changed: [], nextAt: 0 }));
	it("notes a break, wakes, closes, and takes an empty new chat for none of its business", () => {
		const facts = [fact("sleeps", { status: "snoozed", wakeAt: NOW - 1 }), fact("empty", { madeEmpty: true }), fact("later", { status: "snoozed", wakeAt: NOW + 9 })];
		const { changed, nextAt } = settle(facts, [row("broke", { attention: "failed" }), row("sleeps"), row("later"), row("old"), row("empty", { ran: false, name: EMPTY })], { broke: "working" });
		assert.deepEqual(changed.map(({ session, status, brokeAt }) => [session, status, brokeAt]), [["sleeps", "doing", 0], ["broke", "new", NOW], ["old", "closed", 0]]);
		assert.equal(nextAt, NOW + 9);
	});
	it("leaves a quiet chat with a status from a later version alone", () => {
		const facts = [fact("later", { status: "waiting" as never })];
		assert.deepEqual(settle(facts, [row("later"), row("new")]).changed.map(({ session }) => session), ["new"]);
	});
	it("wakes a chat in the same look that closes the one it waits for", () => {
		const facts = [fact("a", { status: "snoozed", wakeAfter: "b" }), fact("b", { status: "closed", closedAt: 1 })];
		assert.deepEqual(settle(facts, [row("a"), row("b")]).changed.map(({ session, status }) => [session, status]), [["a", "doing"]]);
	});
});

describe("rows on the screen", () => {
	const list = (facts: Fact[], rows: Row[], folds: Folds = NO_FOLDS, open = "") => {
		const tops = rules.tree(rows, map(...facts));
		return itemsOf(rules.groupsOf(tops), rules.line(tops, open, 0), folds, open, (session) => session.toUpperCase());
	};
	const chatsIn = (items: readonly Item[]) => items.filter((item): item is ChatItem => item.kind === "chat");
	const headings = (items: readonly Item[]) => items.filter((item): item is HeadingItem => item.kind === "heading");
	const thread = [fact("a", { status: "doing" }), fact("b", { parent: "a" }), fact("c", { parent: "b" }), fact("d", { parent: "c" }), fact("e", { parent: "d" }), fact("f", { parent: "a" })];
	const rows = ["a", "b", "c", "d", "e", "f"].map((id, i) => row(id, { madeAt: i }));

	it("starts with Pinned and Doing open and the rest folded, and has no heading for the new ones or for an empty group", () => {
		const facts = [fact("p", { pin: 1 }), fact("d", { status: "doing" }), fact("s", { status: "snoozed" }), fact("c", { status: "closed" })];
		const items = list(facts, [...facts.map((one) => row(one.session)), row("n")]);
		assert.deepEqual(items.map((item) => (item.kind === "heading" ? `${item.id} ${item.count}${item.folded ? " folded" : ""}` : item.id)), ["pinned 1", "p", "n", "doing 1", "d", "snoozed 1 folded", "closed 1 folded"]);
		assert.ok(list(facts, facts.map((one) => row(one.session)), fold(NO_FOLDS, "snoozed", false)).some((item) => item.id === "s"));
		assert.ok(!list(facts, facts.map((one) => row(one.session)), fold(NO_FOLDS, "doing", true)).some((item) => item.id === "d"));
	});
	it("stands threads further in down to the third level, with a line that goes on only where another follows", () => {
		assert.deepEqual(chatsIn(list(thread, rows)).map(({ id, depth, lines }) => [id, depth, lines]), [["a", 0, ""], ["b", 1, "1"], ["c", 2, "10"], ["d", 3, "101"], ["e", 3, "100"], ["f", 1, "0"]]);
	});
	it("shows on a folded chat how many are under it, the most urgent sign and the first place", () => {
		const waiting = rows.map((one) => (one.session === "c" ? { ...one, asksSince: 5 } : one.session === "e" ? { ...one, answeredAt: 3 } : one.session === "f" ? { ...one, attention: "working" as const } : one));
		const [a] = chatsIn(list(thread, waiting, fold(NO_FOLDS, "a", true)));
		assert.deepEqual([a!.threads, a!.folded, a!.sign, a!.place], [5, true, "asks", 1]);
		const items = list(thread, waiting, fold(NO_FOLDS, "doing", true));
		assert.deepEqual([headings(items)[0]!.sign, headings(items)[0]!.place, chatsIn(items).length], ["asks", 1, 0]);
	});
	it("says nothing on a folded heading for a break he has seen", () => {
		const seen = fact("c", { status: "closed", seenBroken: 9 });
		assert.deepEqual(headings(list([seen], [row("c", { attention: "failed" })])).map(({ sign, place }) => [sign, place]), [["", 0]]);
	});
	it("gives the chat he's in no number and offers to mark it", () => {
		const open = chatsIn(list([], [row("a", { answeredAt: 5 })], NO_FOLDS, "a"))[0]!;
		assert.deepEqual([open.open, open.place, open.stands, open.canMark], [true, 0, true, "unread"]);
		assert.equal(chatsIn(list([], [row("a", { answeredAt: 5 })]))[0]!.canMark, "read");
		assert.equal(chatsIn(list([], [row("a", { asksSince: 5 })]))[0]!.canMark, "");
	});
	it("knows what hides a chat", () => {
		const facts = [fact("a", { status: "next" }), fact("b", { parent: "a" })];
		const all = groups(facts, [row("a"), row("b")]);
		assert.deepEqual(hiding("b", all, fold(NO_FOLDS, "a", true)), ["next", "a"]);
		assert.deepEqual(hiding("b", all, fold(NO_FOLDS, "next", false)), []);
		assert.deepEqual(hiding("gone", all, NO_FOLDS), []);
	});
});

describe("where a chat works", () => {
	const block = (path: string, ...more: string[]) => [`worktree ${path}`, "HEAD 1", ...more].join("\n");
	const list = (...blocks: string[]) => `${blocks.join("\n\n")}\n\n`;
	const SHOP = list(block("/src/shop", "branch refs/heads/main"), block("/trees/shop/pi-10", "branch refs/heads/tom/pi-10"), block("/trees/shop/pi-9", "detached"), block("/trees/shop/old", "detached", "prunable gitdir file points to non-existent location"));
	const words = (folder: string | undefined, place: places.Place | undefined) => places.wordsOf(folder, place, { noFolder: "No folder", scratch: "Scratch folder" }).map(({ text, drops }) => (drops ? `(${text})` : text)).join("");
	const at = (top: string, near = "") => places.repoOf(SHOP, top, near)!;

	it("names the repo after its main copy, main first, then by name, and leaves out a worktree that's gone", () => {
		const shop = at("/src/shop");
		assert.equal(shop.repo, "shop");
		assert.deepEqual(shop.trees.map(({ name, branch }) => `${name}: ${branch}`), ["main: main", "pi-9: ", "pi-10: tom/pi-10"]);
		assert.equal(places.treeOf(at("/trees/shop/pi-10")).branch, "tom/pi-10");
	});

	it("says what the button says for each kind of place", () => {
		assert.equal(words("/src/shop", at("/src/shop")), "shop");
		assert.equal(words("/trees/shop/pi-9", at("/trees/shop/pi-9")), "(shop · )pi-9");
		assert.equal(words("/trees/shop/pi-9/web", at("/trees/shop/pi-9")), "(shop · )pi-9", "a folder inside a worktree");
		assert.equal(words("/Users/you/notes", { kind: "none" }), "notes");
		assert.equal(words("/trees/shop/old", { kind: "gone" }), "old");
		assert.equal(words("/srv/shop", { kind: "off" }), "shop");
		assert.equal(words("/src/shop", undefined), "shop", "git hasn't said anything yet");
		assert.equal(words(undefined, undefined), "No folder");
		assert.equal(words("/", { kind: "none" }), "/");
		const scratch = "/Users/you/Library/Application Support/Pi/scratch/01a2d55a-2b72-71da-98b5-a2d475586789";
		assert.equal(words(scratch, { kind: "none" }), "Scratch folder", "and not its chat's id");
		assert.equal(words(`${scratch}/site`, { kind: "none" }), "site");
		assert.deepEqual(places.remember([], { machine: "mac", folder: scratch }), [], "it belongs to one chat, so it isn't offered to another");
	});

	it("finds its way in a bare repo, a submodule, and a path in another case", () => {
		const bare = list("worktree /src/shop.git\nbare", block("/src/one", "branch refs/heads/one"));
		assert.equal(places.repoOf(bare, "/src/one", "")!.repo, "shop");
		assert.deepEqual(places.repoOf(bare, "/src/one", "")!.trees.map(({ name }) => name), ["one"], "none of them is called main");
		assert.equal(places.repoOf(list("worktree /src/shop/.bare\nbare", block("/src/shop/one", "detached")), "/src/shop/one", "")!.repo, "shop");
		const inside = places.repoOf(list(block("/src/shop/.git/modules/fonts", "branch refs/heads/main")), "/src/shop/fonts", "")!;
		assert.deepEqual([inside.repo, inside.trees], ["fonts", [{ path: "/src/shop/fonts", name: "main", branch: "main" }]]);
		assert.equal(words("/src/shop/fonts", inside), "fonts");
		assert.equal(at("/Trees/shop/pi-9").trees.length, 3, "the disk ignores case, so it isn't another worktree");
		assert.equal(places.repoOf("", "/src/shop", ""), undefined);
	});

	it("knows a worktree that only jj knows", () => {
		assert.equal(places.jjMainCopy("/trees/shop/new", "../../../../src/shop/.jj/repo"), "/src/shop");
		assert.equal(places.jjMainCopy("/trees/shop/new", "/src/shop/.jj/repo\n"), "/src/shop");
		assert.equal(places.jjMainCopy("/trees/shop/new", "../elsewhere"), undefined);
		assert.equal(places.jjMainCopy("/trees/shop/new", ""), undefined);
		const only = places.repoOf(SHOP, "/trees/shop/new", "", false)!;
		assert.deepEqual([only.repo, places.treeOf(only), only.counts], ["shop", { path: "/trees/shop/new", name: "new", branch: "" }, false]);
		assert.deepEqual(only.trees.map(({ name }) => name), ["main", "new", "pi-9", "pi-10"]);
	});

	it("names the branch its work is on top of, and main first of several on one commit", () => {
		assert.equal(places.nearest("\n\ntom/prices\nmain\n"), "tom/prices", "merges have no branch");
		assert.equal(places.nearest("a-feature, main\nzero\n"), "main");
		assert.equal(places.nearest("b, a\n"), "b");
		assert.equal(places.nearest(""), "");
	});

	it("counts what a move leaves behind, also in a whole new folder", () => {
		assert.equal(places.changedFiles({ files: [], folders: [] }), 0);
		assert.equal(places.changedFiles({ files: [1, 2], folders: [{ files: 120 }] }), 122);
	});

	it("says how many files stay", () => {
		const { staysBehind, mayStayBehind } = messages.translations.map((one) => (one as unknown as { readonly messages: object }).messages).find((all) => "staysBehind" in all) as unknown as { staysBehind(count: number, cut: boolean, worktree: string): string; mayStayBehind(worktree: string): string };
		assert.deepEqual([staysBehind(1, false, "main"), staysBehind(2, false, "main"), staysBehind(3000, true, "main"), mayStayBehind("new-logo")], ["1 changed file stays in main.", "2 changed files stay in main.", "3,000+ changed files stay in main.", "Changed files, if any, stay in new-logo."]);
	});

	it("remembers five folders for each machine, the newest first", () => {
		let spots: readonly places.Spot[] = [];
		for (const folder of ["/a", "/b", "/c", "/d", "/e", "/f", "/b"]) spots = places.remember(places.remember(spots, { machine: "other", folder: `/other${folder}` }), { machine: "mac", folder });
		assert.deepEqual(places.recentOn(spots, "mac"), ["/b", "/f", "/e", "/d", "/c"]);
		assert.deepEqual(places.recentOn(spots, "mac", "/f"), ["/b", "/e", "/d", "/c", "/a"], "without the one he's in");
		assert.equal(places.recentOn(spots, "other").length, 5);
		assert.deepEqual(places.recentOn(spots, "third"), []);
	});

	it("tells a path he types from a name, and shows each folder once", () => {
		assert.deepEqual(places.typedPath("~/src/sh", "/Users/you"), { folder: "/Users/you/src", start: "sh" });
		assert.deepEqual(places.typedPath("/src", undefined), { folder: "/", start: "src" });
		assert.deepEqual(places.typedPath("/src/", undefined), { folder: "/src", start: "" });
		assert.equal(places.typedPath("~/src", undefined), undefined, "home isn't known yet");
		assert.equal(places.typedPath("shop", "/Users/you"), undefined);
		assert.deepEqual(places.found("SHOP", ["/a/shop", "/a/notes"], ["/b/shop", "/a/shop"], ["/c/workshop"]), ["/a/shop", "/b/shop", "/c/workshop"]);
		assert.equal(places.found("x", [], Array.from({ length: 30 }, (_, i) => `/x${i}`)).length, 12);
		assert.deepEqual([places.parentName("/src/shop/web"), places.parentName("/shop"), places.parentOf("/shop")], ["shop", "", "/"]);
	});
});
