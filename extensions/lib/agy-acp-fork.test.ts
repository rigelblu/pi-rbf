// Going back in an AGY chat. A model of Pi's saved chats beside a model of AGY's conversations: after every send, AGY must hold exactly the turns on the branch, or Pi must have refused.
import { describe, expect, it } from "vitest";
import { AGY_ACP_COMPLETION, AGY_ACP_CONVERSATION, AGY_ACP_DISPATCH, AGY_ACP_REFUSAL, AGY_ACP_WAKE, AGY_WAKE_GONE, AGY_WAKE_MARKER, RecoveryError, entryFingerprint, historyFingerprint, selectAcpContinuation, type SavedSession } from "./agy-recovery.ts";

const CWD = "/tmp/work";
type Turn = { key: string; id: string | null; /** The id AGY gave the turn's late words, after Pi let it go. */ late?: string; /** Wakes AGY ran inside this turn. */ after?: { key: string; id: string }[] };
const idsOf = (t: Turn | undefined) => t ? [t.id, t.late, ...(t.after ?? []).map(w => w.id)].filter(Boolean) : [];
/** AGY's side: each conversation is the turns it holds. A fork copies the turns up to and including the one with that id; an unknown id is refused, as AGY 1.6.0 does (-32602). */
class Agy {
	conversations = new Map<string, Turn[]>(); n = 0;
	/** With `wakesJoinTurn`, the model keeps a wake inside the turn before it, as the fake `agy acp` does, since AGY's wakes have no start marker. Whether real AGY does is unproven, so a random chat picks either way. */
	constructor(readonly wakesJoinTurn = false) {}
	open(): string { const id = `acp-${++this.n}`; this.conversations.set(id, []); return id; }
	fork(source: string, at: string): string {
		const turns = this.conversations.get(source)!, i = turns.findIndex(t => idsOf(t).includes(at));
		if (i < 0) throw new Error(`fork point message "${at}" is not a message of this agent`);
		const id = this.open(); this.conversations.set(id, turns.slice(0, i + 1).map(t => ({ ...t, ...(t.after ? { after: [...t.after] } : {}) }))); return id;
	}
	/** Ids count on from what the conversation holds, so two conversations reuse the same id for different turns, as real ones do. */
	turn(conversation: string, key: string, silent = false, late = false): string | null {
		const turns = this.conversations.get(conversation)!, id = silent ? null : this.nextId(turns);
		turns.push({ key, id, ...(late && id ? { late: id + "-late" } : {}) }); return id;
	}
	wake(conversation: string, key: string): string {
		const turns = this.conversations.get(conversation)!, id = this.nextId(turns);
		if (this.wakesJoinTurn) (turns.at(-1)!.after ??= []).push({ key, id }); else turns.push({ key, id });
		return id;
	}
	private nextId(turns: Turn[]) { return `step-${turns.reduce((n, t) => n + 1 + (t.after?.length ?? 0), 0) * 2 + 1}`; }
}
/** "refused" is a refusal with a known reason: the test asked for one, AGY gave no id, or AGY's copy ended somewhere else. "broken" is the walk throwing on a chat Pi itself wrote. */
type Why = "ok" | "refused" | `broken:${string}`;
/** Pi's side: one session file as a tree of entries, written the way rbf-agy writes it, with a leaf. */
class Chat {
	all: any[] = []; leaf: string | null = null; seq = 0;
	constructor(readonly agy: Agy, readonly sessionId: string, readonly file: string, readonly clock: { n: number }, readonly version: string | undefined = "1.6.0") {}
	branch(): any[] { const by = new Map(this.all.map(e => [e.id, e])), out: any[] = []; for (let id = this.leaf; id; id = by.get(id).parentId) out.unshift(by.get(id)); return out; }
	saved(): SavedSession { return { all: [...this.all], branch: this.branch(), sessionId: this.sessionId, sessionFile: this.file, cwd: CWD }; }
	push(body: object): any { const e: any = { id: `e${++this.clock.n}`, parentId: this.leaf, timestamp: "2026-12-18T12:00:00.000Z", ...body }; this.all.push(e); this.leaf = e.id; return e; }
	message(role: string, text: string, extra: object = {}) { return this.push({ type: "message", message: { role, content: [{ type: "text", text }], timestamp: this.clock.n, ...(role === "assistant" ? { api: "rbf-agy", provider: "agy-harness", model: "m" } : {}), ...extra } }); }
	custom(customType: string, data: object) { return this.push({ type: "custom", customType, data }); }
	tuple(acp: string) { return { sessionId: this.sessionId, sessionFile: this.file, cwd: CWD, acpSessionId: acp, policyHash: null }; }
	/** One message, sent the way startAcpOwner and the turn-end handler write it. `refuse` is a refusal before anything reaches AGY, whatever the walk says. */
	send(key: string, o: { silent?: boolean; refuse?: boolean; old?: boolean; crash?: boolean; handedOver?: boolean; unmarked?: boolean } = {}): Why {
		const user = this.message("user", key);
		const reject = (why: Why = "refused") => {
			let basis; try { basis = selectAcpContinuation(this.saved(), user.id, true); } catch { basis = undefined; }
			const answer = this.message("assistant", "not sent", { stopReason: "error" });
			if (basis) this.custom(AGY_ACP_REFUSAL, { ...this.tuple(basis.anchor.acpSessionId), conversationEntryId: basis.anchor.conversation.id, completionId: basis.anchor.completion?.id ?? null, ...((basis.kind === "fork" || basis.kind === "no-fork-point") && basis.answerId ? { answerId: basis.answerId } : {}), userId: user.id, userFingerprint: entryFingerprint(user), assistantId: answer.id, assistantFingerprint: entryFingerprint(answer), prefixHash: historyFingerprint(this.branch()) });
			return why;
		};
		let next;
		try { next = selectAcpContinuation(this.saved(), user.id); } catch (error) { if (!(error instanceof RecoveryError)) throw error; return reject(`broken:${error.kind}`); }
		if (o.refuse || next?.kind === "no-fork-point") return reject();
		let acp: string, previous: string | null = null;
		if (next?.kind === "resume") { acp = next.anchor.acpSessionId; previous = next.anchor.completion?.id ?? null; }
		else {
			acp = next?.kind === "fork" ? this.agy.fork(next.source, next.at) : this.agy.open();
			// AcpOwner.fork's replay check: the copy's last turn ends at the id, or holds it when that turn was handed over.
			const last = idsOf(this.agy.conversations.get(acp)!.at(-1));
			if (next?.kind === "fork" && !(next.handedOver ? last.includes(next.at) : last.at(-1) === next.at)) return reject();
			this.custom(AGY_ACP_CONVERSATION, { acpSessionId: acp, cwd: CWD, piSessionId: this.sessionId, sessionFile: this.file, ...(next?.kind === "fork" ? { forkedFrom: { acpSessionId: next.source, agyMessageId: next.at } } : {}) });
		}
		const version = o.old ? undefined : this.version;
		const dispatch = this.custom(AGY_ACP_DISPATCH, { ...this.tuple(acp), model: "m", effort: "low", userId: user.id, userFingerprint: entryFingerprint(user), prefixHash: historyFingerprint(this.branch()), previousCompletionId: previous, ...(version ? { agyVersion: version } : {}) });
		const id = this.agy.turn(acp, key, o.silent, o.handedOver || o.unmarked);
		this.finish(dispatch, acp, id, o.silent ? "aborted" : "stop", version, o.crash, o.handedOver);
		return "ok";
	}
	finish(opened: any, acp: string, id: string | null, stopReason: string, version: string | undefined, crash = false, handedOver = false) {
		const answer = this.message("assistant", `answer ${this.clock.n}`, { stopReason, ...(version ? { rawStopReason: stopReason === "aborted" ? "cancelled" : handedOver ? "handed_over" : "end_turn", ...(id ? { responseId: id } : {}) } : {}) });
		if (crash) return;
		this.custom(AGY_ACP_COMPLETION, { ...this.tuple(acp), model: "m", effort: "low", dispatchId: opened.id, assistantId: answer.id, assistantFingerprint: entryFingerprint(answer), prefixHash: historyFingerprint(this.branch()), usage: null, outcome: stopReason === "aborted" ? "cancelled" : "stop" });
	}
	/** AGY woke by itself on the conversation the branch resumes. `gone` is a wake Pi never attached to: AGY ran a turn, Pi saved only the line that says so. */
	wake(key: string, gone = false): Why | undefined {
		let next; try { next = selectAcpContinuation(this.saved(), "", false, true); } catch { return undefined; }
		if (next?.kind !== "resume" || !next.anchor.completion) return undefined;
		const acp = next.anchor.acpSessionId;
		if (gone) { this.agy.wake(acp, key); this.push({ type: "custom_message", customType: AGY_WAKE_GONE, content: "gone", display: true, details: { key } }); return "ok"; }
		const marker = this.push({ type: "custom_message", customType: AGY_WAKE_MARKER, content: "woke", display: true });
		const wake = this.custom(AGY_ACP_WAKE, { piSessionId: this.sessionId, acpSessionId: acp, markerEntryId: marker.id, previousCompletionId: next.anchor.completion.id, prefixHash: historyFingerprint(this.branch()), startedAt: "2026-12-18T12:00:00.000Z", ...(this.version ? { agyVersion: this.version } : {}), key });
		const id = this.agy.wake(acp, key);
		this.finish(wake, acp, id, "stop", this.version);
		return "ok";
	}
	/** /rewind, or /tree on my message or a custom message: the leaf goes to its parent. Any other entry becomes the leaf (Pi's resolveTreeNavigationTarget). */
	pick(entry: any) { this.leaf = (entry.type === "message" && entry.message.role === "user") || entry.type === "custom_message" ? entry.parentId : entry.id; }
	/** /clone at the leaf, /fork before a message: Pi's createBranchedSession copies the path's entries unchanged into a new file. */
	copy(leaf: string | null, sessionId: string, file = `/s/${sessionId}.jsonl`): Chat {
		const was = this.leaf; this.leaf = leaf; const path = this.branch(); this.leaf = was;
		const out = new Chat(this.agy, sessionId, file, this.clock, this.version); out.all = path.map(e => JSON.parse(JSON.stringify(e))); out.leaf = leaf; return out;
	}
	/** The turns Pi showed on this branch, in order: what AGY must hold. A wake Pi could not show is in neither list: a resume keeps it, a fork ends before it. */
	expected(): string[] {
		const out: string[] = [];
		for (const e of this.branch()) {
			if (e.type === "custom" && e.customType === AGY_ACP_DISPATCH) out.push(this.branch().find(x => x.id === e.data.userId).message.content[0].text);
			if (e.type === "custom" && e.customType === AGY_ACP_WAKE) out.push(e.data.key);
		}
		return out;
	}
	holds(): string[] { const c = this.branch().filter(e => e.customType === AGY_ACP_CONVERSATION).at(-1); const unseen = new Set(this.branch().filter(e => e.customType === AGY_WAKE_GONE).map(e => e.details.key)); return c ? this.agy.conversations.get(c.data.acpSessionId)!.flatMap(t => [t.key, ...(t.after ?? []).map(w => w.key)]).filter(k => !unseen.has(k)) : []; }
	answerTo(key: string): any { const i = this.all.findIndex(e => e.message?.role === "user" && e.message.content[0].text === key && this.all.some(d => d.customType === AGY_ACP_DISPATCH && d.data.userId === e.id)); const d = this.all.find(x => x.customType === AGY_ACP_DISPATCH && x.data.userId === this.all[i].id); return this.all.find(x => x.message?.role === "assistant" && this.all.find(c => c.customType === AGY_ACP_COMPLETION && c.data.dispatchId === d.id)?.data.assistantId === x.id); }
	question(key: string): any { return this.all.find(e => e.message?.role === "user" && e.message.content[0].text === key); }
}
/** The fork's first message refused after its conversation record, AGY's own error say: Pi saves the record naming the fork, the refused pair and its refusal, and nothing more of it. */
function refusedFork(c: Chat) {
	const u = c.message("user", "X"), next = selectAcpContinuation(c.saved(), u.id)! as any, acp = c.agy.fork(next.source, next.at);
	c.custom(AGY_ACP_CONVERSATION, { acpSessionId: acp, cwd: CWD, piSessionId: c.sessionId, sessionFile: c.file, forkedFrom: { acpSessionId: next.source, agyMessageId: next.at } });
	const conv = c.all.at(-1), a = c.message("assistant", "not sent", { stopReason: "error" }); c.custom(AGY_ACP_REFUSAL, { ...c.tuple(acp), conversationEntryId: conv.id, completionId: null, userId: u.id, userFingerprint: entryFingerprint(u), assistantId: a.id, assistantFingerprint: entryFingerprint(a), prefixHash: historyFingerprint(c.branch()) });
	return next;
}
const start = (version: string | undefined = "1.6.0", wakesJoinTurn = false) => new Chat(new Agy(wakesJoinTurn), "chat-1", "/s/chat-1.jsonl", { n: 0 }, version);
const exact = (c: Chat) => expect(c.holds()).toEqual(c.expected());

describe("pi-21.5 going back: the named cases", () => {
	it("another model's stopped or failed answer after an AGY turn is still a mismatch: AGY would miss my question and the words I read", () => {
		for (const [stopReason, content] of [["aborted", [{ type: "text", text: "partial" }]], ["error", []]] as const) {
			const c = start(); c.send("A"); c.message("user", "to Claude");
			c.push({ type: "message", message: { role: "assistant", content, api: "anthropic-messages", provider: "anthropic", model: "claude", stopReason, timestamp: c.clock.n } });
			const u = c.message("user", "back to AGY");
			expect(() => selectAcpContinuation(c.saved(), u.id), stopReason).toThrow(expect.objectContaining({ kind: "mismatch" }));
		}
	});
	it("a fork's first message refused after its conversation record, then its \"not sent\" line picked in /tree: the next message goes on, under the fork point's settings, here and in a copy", () => {
		const c = start(); c.send("A"); c.send("B"); c.pick(c.question("B")); refusedFork(c);
		c.pick(c.all.filter(e => e.message?.role === "assistant").at(-1));
		const probe = (x: Chat) => { const u = x.message("user", "probe"), next = selectAcpContinuation(x.saved(), u.id)!; x.all.pop(); x.leaf = u.parentId; return next; };
		const k = c.copy(c.leaf, "chat-2");
		expect(probe(c)).toMatchObject({ kind: "resume", anchor: { policyHash: null } }); expect(probe(k)).toMatchObject({ kind: "fork", anchor: { policyHash: null } });
		expect(c.send("C")).toBe("ok"); expect(c.holds()).toEqual(["A", "C"]); expect(k.send("D")).toBe("ok"); expect(k.holds()).toEqual(["A", "D"]);
	});
	it("a copy that ends on a wake answer saved before this build is refused as an old chat, not as an unknown outcome", () => {
		const c = start(""); c.send("A"); expect(c.wake("W")).toBe("ok");
		const w = c.all.find(e => e.customType === AGY_ACP_WAKE), k = c.copy(c.all.find(e => e.parentId === w.id).id, "chat-2");
		expect(k.send("B")).toBe("refused");
	});
	it("a wake AGY keeps inside the turn before: going back to that turn's answer is refused, since AGY's copy holds the wake; going back to the wake's goes on", () => {
		const c = start("1.6.0", true); c.send("A"); expect(c.wake("W")).toBe("ok"); c.send("B");
		c.pick(c.answerTo("A")); expect(c.send("C")).toBe("refused"); expect(c.agy.conversations.size).toBe(2);
		const w = c.all.find(e => e.customType === AGY_ACP_WAKE && e.data.key === "W"); c.pick(c.all.find(e => e.parentId === w.id)); expect(c.send("D")).toBe("ok"); expect(c.holds()).toEqual(["A", "W", "D"]);
	});
	it("/rewind before C, then D: AGY holds A, B, D; the original still holds A, B, C", () => {
		const c = start(); c.send("A"); c.send("B"); c.send("C");
		const before = JSON.stringify(c.all); c.pick(c.question("C")); expect(c.send("D")).toBe("ok");
		expect(c.holds()).toEqual(["A", "B", "D"]); expect(JSON.stringify(c.all.slice(0, JSON.parse(before).length))).toBe(before);
		c.pick(c.answerTo("C")); expect(c.send("E")).toBe("ok"); expect(c.holds()).toEqual(["A", "B", "C", "E"]);
	});
	it("review #18: a fork from a picked answer walks again after a reload, three sends in a row", () => {
		const c = start(); c.send("A"); c.send("B"); c.send("C"); c.pick(c.answerTo("C"));
		for (const k of ["D", "E", "F"]) { expect(c.send(k)).toBe("ok"); exact(c); }
	});
	it("review #19: a refusal at a picked answer does not block the retry", () => {
		const c = start(); c.send("A"); c.send("B"); c.pick(c.answerTo("A"));
		expect(c.send("X", { refuse: true })).toBe("refused"); expect(c.send("Y", { refuse: true })).toBe("refused");
		expect(c.send("D")).toBe("ok"); expect(c.holds()).toEqual(["A", "D"]);
	});
	it("review #20: /clone at a picked answer forks, with the completion nowhere in the copy", () => {
		const c = start(); c.send("A"); c.send("B"); c.pick(c.answerTo("B"));
		const k = c.copy(c.leaf, "chat-2"); expect(k.all.some(e => e.customType === AGY_ACP_COMPLETION && e.data.assistantId === c.answerTo("B").id)).toBe(false);
		expect(k.send("D")).toBe("ok"); expect(k.holds()).toEqual(["A", "B", "D"]); exact(k);
	});
	it("review #21: a copy of a fork that never got a turn keeps its history", () => {
		const c = start(); c.send("A"); c.send("B"); c.pick(c.question("B"));
		const u = c.message("user", "X"), next = selectAcpContinuation(c.saved(), u.id)!; expect(next.kind).toBe("fork");
		const acp = c.agy.fork((next as any).source, (next as any).at); c.custom(AGY_ACP_CONVERSATION, { acpSessionId: acp, cwd: CWD, piSessionId: c.sessionId, sessionFile: c.file, forkedFrom: { acpSessionId: (next as any).source, agyMessageId: (next as any).at } });
		const conv = c.all.at(-1), a = c.message("assistant", "not sent", { stopReason: "error" }); c.custom(AGY_ACP_REFUSAL, { ...c.tuple(acp), conversationEntryId: conv.id, completionId: null, userId: u.id, userFingerprint: entryFingerprint(u), assistantId: a.id, assistantFingerprint: entryFingerprint(a), prefixHash: historyFingerprint(c.branch()) });
		const k = c.copy(c.leaf, "chat-2"); expect(k.send("D")).toBe("ok"); expect(k.holds()).toEqual(["A", "D"]);
		expect(c.send("E")).toBe("ok"); expect(c.holds()).toEqual(["A", "E"]);
	});
	it("review 3 #3: forking again, in a copy of a fork whose first message was refused, reads the fork point's count and settings, so the footer shows the count", () => {
		const c = start(); c.send("A"); c.send("B"); c.pick(c.question("B"));
		const next = refusedFork(c);
		// In this chat the fork's own conversation goes on. A copy of it forks again, from the same point.
		const k = c.copy(c.leaf, "chat-2"), y = c.message("user", "Y"), z = k.message("user", "Z");
		expect(selectAcpContinuation(c.saved(), y.id)?.kind).toBe("resume");
		const again = selectAcpContinuation(k.saved(), z.id)! as any;
		expect(again).toMatchObject({ kind: "fork", source: next.source, at: next.at, handedOver: false }); expect(again.anchor.policyHash).toBeNull();
		expect(again.counted?.data.assistantId, "A's completion: the count saved with the point the fork starts from").toBe(c.answerTo("A").id);
	});
	it("a turn I typed over, forked again from a copy: the copy still goes on from it", () => {
		const c = start(); c.send("A"); c.send("B", { handedOver: true }); c.send("C"); c.pick(c.question("C"));
		expect(refusedFork(c).handedOver).toBe(true);
		const k = c.copy(c.leaf, "chat-2"); expect(k.send("D")).toBe("ok"); expect(k.holds()).toEqual(["A", "B", "D"]);
	});
	it("a turn I typed over: AGY's copy holds its later words too, and Pi goes on from it only because the answer says it was handed over", () => {
		const c = start(); c.send("A"); c.send("B", { handedOver: true }); c.send("C");
		c.pick(c.question("C")); expect(c.send("D")).toBe("ok"); expect(c.holds()).toEqual(["A", "B", "D"]);
		const u = start(); u.send("A"); u.send("B", { unmarked: true }); u.send("C");
		u.pick(u.question("C")); expect(u.send("D"), "the same copy, with no mark on the answer").toBe("refused");
	});
	it("Pi stopped between saving the answer and its completion record: the next message forks after that answer, and so does the one after", () => {
		const c = start(); c.send("A"); c.send("B", { crash: true });
		for (const k of ["C", "D"]) { expect(c.send(k)).toBe("ok"); exact(c); }
	});
	it("a turn saved before this build, where Pi stopped before its completion, still reads as unknown, as today's build reads it", () => {
		const c = start(); c.send("A"); c.send("B", { old: true, crash: true }); const u = c.message("user", "C");
		expect(() => selectAcpContinuation(c.saved(), u.id)).toThrow(RecoveryError);
		c.leaf = c.question("B").parentId; expect(c.send("D")).toBe("ok"); expect(c.holds()).toEqual(["A", "D"]);
	});
	it("a file copied by hand keeps its id but not its path, so it forks and never shares", () => {
		const c = start(); c.send("A"); const k = c.copy(c.leaf, "chat-1", "/elsewhere/chat-1.jsonl");
		expect(k.send("B")).toBe("ok"); expect(c.send("C")).toBe("ok"); expect(k.holds()).toEqual(["A", "B"]); expect(c.holds()).toEqual(["A", "C"]);
	});
	it("a turn stopped before AGY wrote anything refuses as silent; one saved before this build refuses as old", () => {
		const c = start(); c.send("A"); c.send("S", { silent: true }); c.send("B"); c.pick(c.question("B")); const u = c.message("user", "x");
		expect(selectAcpContinuation(c.saved(), u.id)).toMatchObject({ kind: "no-fork-point", why: "silent" });
		const o = start(); o.send("A", { old: true }); o.send("B"); o.pick(o.question("B")); const v = o.message("user", "x");
		expect(selectAcpContinuation(o.saved(), v.id)).toMatchObject({ kind: "no-fork-point", why: "old" });
	});
});

/** mulberry32: a seeded generator. */
const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
describe("pi-21.5 going back: any order of moves", () => {
	const RUNS = Number(process.env.PI215_RUNS ?? 3000);
	/** Pi's /tree hides custom, label and settings entries unless I ask for all of them, so rbf-agy's own records are only picked with `all`. */
	const hiddenInTree = (e: any) => ["custom", "label", "model_change", "thinking_level_change", "session_info"].includes(e.type);
	it.each([["the entries /tree shows", false], ["every entry, rbf-agy's records included", true]])(`picking from %s, over ${RUNS} random chats: AGY holds exactly the branch's turns after every send`, (_name, all) => {
		const tally: Record<string, number> = {}, broken: Record<string, { n: number; first: string }> = {};
		for (let seed = 1; seed <= RUNS; seed++) {
			const r = rng(seed), pickOf = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)], log: string[] = [];
			const agy = new Agy(r() < 0.5), clock = { n: 0 }, chats = [new Chat(agy, "chat-1", "/s/chat-1.jsonl", clock)]; let key = 0, copies = 1;
			const steps = 6 + Math.floor(r() * 20);
			for (let s = 0; s < steps; s++) {
				const c = pickOf(chats), p = r(), k = `m${++key}`;
				const say = (what: string) => { log.push(`${c.sessionId}: ${what}`); tally[what.split(" ")[0]] = (tally[what.split(" ")[0]] ?? 0) + 1; };
				try {
					if (p < 0.42) { const o = { silent: r() < 0.1, refuse: r() < 0.12, old: r() < 0.08, crash: false }; o.crash = !o.old && r() < 0.05; const leaf = c.all.find(e => e.id === c.leaf), leafKind = leaf ? `${leaf.customType ?? leaf.message?.role ?? leaf.type}${leaf.message?.stopReason ? `/${leaf.message.stopReason}` : ""}` : "start"; const out = c.send(k, o); say(`send-${out} ${k} ${JSON.stringify(o)}`); if (out === "ok") expect(c.holds()).toEqual(c.expected()); if (out.startsWith("broken")) { const at = `${out} after ${leafKind}`; (broken[at] ??= { n: 0, first: `seed ${seed}\n${log.join("\n")}` }).n++; } }
					else if (p < 0.5) { say(`wake ${c.wake(k)} ${k}`); }
					else if (p < 0.53) { say(`wake-gone ${c.wake(k, true)} ${k}`); }
					else if (p < 0.66) { const us = c.all.filter(e => e.message?.role === "user"); if (us.length) { const u = pickOf(us); c.pick(u); say(`rewind ${u.message.content[0].text}`); } }
					else if (p < 0.82) { const as = c.all.filter(e => e.message?.role === "assistant"); if (as.length) { const a = pickOf(as); c.pick(a); say(`pick-answer ${a.id}`); } }
					else if (p < 0.87) { const es = c.all.filter(e => all || !hiddenInTree(e)); if (es.length) { const e = pickOf(es); c.pick(e); say(`pick-any ${e.id} ${e.customType ?? e.type}`); } }
					else if (p < 0.94) { if (c.leaf) { chats.push(c.copy(c.leaf, `chat-${++copies}`)); say(`clone`); } }
					else { const us = c.all.filter(e => e.message?.role === "user" && e.parentId); if (us.length) { chats.push(c.copy(pickOf(us).parentId, `chat-${++copies}`)); say(`fork`); } }
					const writers = new Map<string, string>();
					for (const x of chats) for (const d of x.all) if (d.customType === AGY_ACP_DISPATCH && d.data.sessionFile === x.file) { const w = writers.get(d.data.acpSessionId); if (w && w !== x.file) throw new Error(`two chats wrote to ${d.data.acpSessionId}`); writers.set(d.data.acpSessionId, x.file); }
				} catch (error) { throw new Error(`seed ${seed}\n${log.join("\n")}\n→ ${k}\n${(error as Error).message}`); }
			}
		}
		console.log("moves:", JSON.stringify(tally)); for (const [at, b] of Object.entries(broken)) console.log(`${b.n}× ${at}; first: ${b.first}\n`);
		expect(tally["send-ok"]).toBeGreaterThan(RUNS);
		if (!all) expect(Object.keys(broken)).toEqual([]);
	});
});
