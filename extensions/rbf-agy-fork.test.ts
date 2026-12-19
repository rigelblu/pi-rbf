// Going back in an AGY chat, through the whole provider: Pi's own SessionManager moves the branch and copies the file, and the fake `agy acp` (mode `ids`) keeps its conversations on disk and forks them.
// Runs against the installed Pi (the `pi` on PATH, or PI215_CODING_AGENT): Pi 1.4 and later save a chat from its first message, and the package here does not.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { FooterComponent, initTheme } from "@earendil-works/pi-coding-agent";
import { createRbfAgy, AGY_API, AGY_PROVIDER, parseAgyCatalogue, toAgyProviderModel } from "./rbf-agy.js";
import { AgySubagents } from "./lib/agy-subagents.js";

const roots = process.env.PI214_TEST_ROOT;
if (!roots) throw new Error("Resolve PI214_TEST_ROOT with eng-use-external-tmp before tests");
mkdirSync(roots, { recursive: true });
let SessionManager: any, resolveTreeNavigationTarget: (entry: any) => { newLeafId: string | null };
beforeAll(async () => {
	const installed = installedPi();
	if (!installed) throw new Error("No installed Pi: put Pi's own `pi` on PATH, or set PI215_CODING_AGENT to its pi-coding-agent folder");
	({ SessionManager } = await import(join(installed, "dist/core/session-manager.js")));
	({ resolveTreeNavigationTarget } = await import(join(installed, "dist/core/agent-session.js")));
});
/** The installed Pi's `pi-coding-agent` folder: the first `pi` on PATH that is Pi's own shim, as rbf-agy.test.ts finds Pi. Under npx the repo's own `pi` comes first and has no shim target. */
function installedPi(): string | undefined {
	if (process.env.PI215_CODING_AGENT) return process.env.PI215_CODING_AGENT;
	try {
		for (const shim of execFileSync("which", ["-a", "pi"], { encoding: "utf8" }).split("\n").filter(Boolean)) {
			const target = readFileSync(shim, "utf8").split("# cmd-shim-target=")[1]?.trim();
			if (target) return realpathSync(dirname(dirname(dirname(realpathSync(target)))));
		}
	}
	catch { }
	return undefined;
}
const MODEL: any = { ...toAgyProviderModel(parseAgyCatalogue(["low", "medium", "high"].map(l => `gemini-3.8-flash-${l}\tgemini-3.8-flash (${l})`).join("\n")).find(m => m.id === "gemini-3.8-flash")!), api: AGY_API, provider: AGY_PROVIDER, baseUrl: "stdio://agy" };
const open: PiChat[] = [];
afterEach(async () => { for (const c of open.splice(0)) await c.quit(); });

/** One chat in one Pi process: the real session file, and the events Pi sends rbf-agy. */
class PiChat {
	readonly handlers = new Map<string, Function[]>(); readonly notices: string[] = []; readonly widgets: any[] = []; registration: any; ready: Promise<void>; done = false;
	constructor(readonly root: string, readonly sm: any, readonly acp: string, readonly flags: Record<string, string> = {}) {
		const log = join(root, "native.jsonl"), exe = join(root, `fake-agy-${acp.replace(/\W+/g, "-")}.cjs`);
		writeFileSync(exe, `#!${process.execPath}\nrequire(${JSON.stringify(join(import.meta.dirname, "test-support/agy-acp-fake.cjs"))})(${JSON.stringify({ log, mode: acp, release: join(root, "release") })});\n`);
		chmodSync(exe, 0o700);
		const ctx: any = this.ctx = { mode: "tui", hasUI: true, isIdle: () => true, cwd: root, sessionManager: sm, model: MODEL, ui: { notify: (t: string) => this.notices.push(t), setStatus: vi.fn(), setWidget: (...a: any[]) => this.widgets.push(a), getEditorText: () => "", setEditorText: vi.fn() } };
		const pi: any = { on: (n: string, fn: Function) => this.handlers.set(n, [...(this.handlers.get(n) ?? []), fn]), registerCommand: vi.fn(), registerFlag: vi.fn(), registerEntryRenderer: vi.fn(), registerMessageRenderer: vi.fn(), getFlag: (n: string) => this.flags[n], appendEntry: (type: string, data: any) => sm.appendCustomEntry(type, data), registerProvider: (_id: string, v: any) => { this.registration = v; }, sendMessage: vi.fn(), sendUserMessage: vi.fn() };
		createRbfAgy({ executable: exe, agentDir: join(root, "agent-dir"), piVersion: "1.9.1", argv: [], seal: {}, cancelGraceMs: 1500, subagents: new AgySubagents() })(pi);
		this.ready = this.emit("session_start", { reason: "resume" }); open.push(this);
	}
	ctx: any;
	async emit(name: string, event: any = {}) { let out: any; for (const fn of this.handlers.get(name) ?? []) out = await fn(event, this.ctx) ?? out; return out; }
	/** `handedOver` marks the answer as rbf-agy marks a turn I typed over (rbf-agy.test.ts's hand-over tests run that path); the fake can't take a message mid-turn in the order AGY does. */
	async send(text: string, o: { signal?: AbortSignal; content?: any[]; quitBeforeCompletion?: boolean; handedOver?: boolean } = {}) {
		await this.ready;
		const message = { role: "user", content: o.content ?? [{ type: "text", text }], timestamp: Date.now() };
		this.sm.appendMessage(message);
		const stream = this.registration.streamSimple(MODEL, { systemPrompt: "", messages: [message] }, { reasoning: "high", signal: o.signal });
		for await (const _ of stream);
		const answer = await stream.result(); if (o.handedOver) answer.rawStopReason = "handed_over";
		await this.emit("message_end", { message: answer }); this.sm.appendMessage(answer);
		if (o.quitBeforeCompletion) return { text: "", error: undefined, stopReason: answer.stopReason, id: answer.responseId as string | undefined };
		await this.emit("turn_end", { message: answer, toolResults: [] }); await this.emit("agent_end", { messages: [answer] });
		return { text: answer.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join(""), error: answer.errorMessage as string | undefined, stopReason: answer.stopReason, id: answer.responseId as string | undefined };
	}
	entries(): any[] { return this.sm.getEntries(); }
	asked(text: string): any { return this.entries().find(e => e.message?.role === "user" && e.message.content[0].text === text); }
	answered(text: string): any { const u = this.asked(text); let at = [u.id]; for (const e of this.entries()) if (at.includes(e.parentId)) { if (e.message?.role === "assistant") return e; at.push(e.id); } }
	/** `/tree`, and `/rewind`, which is the same move limited to my messages. */
	async goTo(entry: any, summarize = false) {
		const oldLeafId = this.sm.getLeafId(), { newLeafId } = resolveTreeNavigationTarget(entry);
		const before = await this.emit("session_before_tree", { preparation: { userWantsSummary: summarize } });
		if (summarize) this.sm.branchWithSummary(newLeafId, before.summary.summary); else if (newLeafId === null) this.sm.resetLeaf(); else this.sm.branch(newLeafId);
		await this.emit("session_tree", { newLeafId: this.sm.getLeafId(), oldLeafId });
	}
	/** `/clone` at the leaf, or `/fork` before `before`: Pi copies the path into a new file and opens it. */
	async copy(before?: any, acp = this.acp): Promise<PiChat> {
		const leaf = before ? before.parentId : this.sm.getLeafId(); await this.emit("session_before_fork", {});
		const sm = SessionManager.open(this.sm.getSessionFile(), join(this.root, "sessions")); sm.createBranchedSession(leaf);
		return new PiChat(this.root, sm, acp, this.flags);
	}
	async quit() { if (this.done) return; this.done = true; await this.ready; await this.emit("session_shutdown", { reason: "quit" }); }
	async restart(acp = this.acp): Promise<PiChat> { await this.quit(); return new PiChat(this.root, SessionManager.open(this.sm.getSessionFile(), join(this.root, "sessions")), acp, this.flags); }
	records(type: string): any[] { return this.sm.getBranch().filter((e: any) => e.customType === `rbf-agy-acp-${type}/v1`); }
	conversation(): string { return this.records("conversation").at(-1).data.acpSessionId; }
	store(): Record<string, any[]> { return JSON.parse(readFileSync(join(this.root, "native.jsonl.conversations.json"), "utf8")); }
	footer(): string {
		initTheme();
		const session: any = { state: { model: MODEL, thinkingLevel: "high" }, sessionManager: { getEntries: () => [], getCwd: () => this.root, getSessionName: () => undefined }, getContextUsage: () => undefined, modelRuntime: { isUsingSubscription: () => false } };
		const lines = new FooterComponent(session, { getGitBranch: () => undefined, getExtensionStatuses: () => new Map(), getAvailableProviderCount: () => 2 } as any).render(120);
		return /AGY context: \S+/.exec(lines.join("\n").replace(/\x1b\[[0-9;]*m/g, ""))?.[0] ?? lines.join("\n");
	}
	agyHolds(id = this.conversation()): string[] { return this.store()[id]!.filter(s => s.role === "user").map(s => s.text); }
	calls(method: string): any[] { return existsSync(join(this.root, "native.jsonl")) ? readFileSync(join(this.root, "native.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(r => r.in?.method === method).map(r => r.in) : []; }
}
const start = (acp = "ids") => { const root = realpathSync(mkdtempSync(join(roots, "fork-"))); return new PiChat(root, SessionManager.create(root, join(root, "sessions")), acp); };
const abortSoon = (ms: number) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };

describe("pi-21.5 going back, through Pi's session manager and the provider", { timeout: 30000 }, () => {
	it("saves AGY's own id on each answer, and the version that wrote it on each dispatch", async () => {
		const c = start(); const a = await c.send("A"), b = await c.send("B");
		expect([a.id, b.id]).toEqual(["step-1", "step-3"]);
		expect(c.records("dispatch").map(d => d.data.agyVersion)).toEqual(["1.6.0", "1.6.0"]);
	});
	it("/rewind before C, then D: AGY holds A, B and D, and the first conversation still holds A, B and C", async () => {
		const c = start(); for (const m of ["A", "B", "C"]) await c.send(m);
		const first = c.conversation(); await c.goTo(c.asked("C"));
		const d = await c.send("D"); expect(d.error).toBeUndefined();
		expect(c.agyHolds()).toEqual(["A", "B", "D"]); expect(c.agyHolds(first)).toEqual(["A", "B", "C"]);
		expect(c.records("conversation").at(-1).data.forkedFrom).toEqual({ acpSessionId: first, agyMessageId: "step-3" });
		expect(c.notices).toEqual([]);
		await c.send("E"); expect(c.calls("session/fork")).toHaveLength(1); expect(c.agyHolds()).toEqual(["A", "B", "D", "E"]);
		const again = await c.restart(); expect((await again.send("F")).error).toBeUndefined();
		expect(again.calls("session/fork")).toHaveLength(1); expect(again.agyHolds()).toEqual(["A", "B", "D", "E", "F"]);
	});
	it("/rewind before the first message opens a new conversation", async () => {
		const c = start(); await c.send("A"); const first = c.conversation(); await c.goTo(c.asked("A"));
		expect((await c.send("Z")).error).toBeUndefined(); expect(c.conversation()).not.toBe(first); expect(c.agyHolds()).toEqual(["Z"]);
	});
	it("review #18: back onto AGY's answer, two sends, a restart and a third", async () => {
		const c = start(); for (const m of ["A", "B"]) await c.send(m); await c.goTo(c.answered("B"));
		for (const m of ["C", "D"]) expect((await c.send(m)).error).toBeUndefined();
		const again = await c.restart(); expect((await again.send("E")).error).toBeUndefined(); expect(again.agyHolds()).toEqual(["A", "B", "C", "D", "E"]);
	});
	it("review #19: a message refused at a picked answer doesn't block the next, and nor does going back onto its line", async () => {
		const c = start(); for (const m of ["A", "B"]) await c.send(m); await c.goTo(c.answered("A"));
		const no = await c.send("too big", { content: [{ type: "text", text: "too big" }, { type: "audio", data: "AAAA", mimeType: "audio/wav" }] }); expect(no.stopReason).toBe("error");
		await c.goTo(c.answered("too big"));
		expect((await c.send("C")).error).toBeUndefined(); expect(c.agyHolds()).toEqual(["A", "C"]);
	});
	it("review #20: /clone at a picked answer, where no completion reaches the copy, and a copy of that copy", async () => {
		const c = start(); for (const m of ["A", "B"]) await c.send(m); await c.goTo(c.answered("B"));
		const k = await c.copy(); expect(k.records("completion")).toHaveLength(1);
		expect((await k.send("K")).error).toBeUndefined(); expect(k.agyHolds()).toEqual(["A", "B", "K"]);
		const k2 = await k.copy(); expect((await k2.send("L")).error).toBeUndefined(); expect(k2.agyHolds()).toEqual(["A", "B", "K", "L"]); expect(k.agyHolds()).toEqual(["A", "B", "K"]);
		const f = await k.copy(k.asked("B")); expect((await f.send("M")).error).toBeUndefined(); expect(f.agyHolds()).toEqual(["A", "M"]);
	});
	it("review #21: a copy of a fork whose first message was refused keeps its history", async () => {
		const c = start("ids,context-counts"); for (const m of ["A", "B"]) await c.send(m); await c.goTo(c.asked("B"));
		expect((await c.send("/goal x")).stopReason).toBe("error"); expect(c.records("conversation").at(-1).data.forkedFrom).toBeDefined();
		const k = await c.copy(); await k.ready; expect(k.footer(), "A's count: the copy forks again after A").toBe("AGY context: 31k/1.0M"); expect((await k.send("K")).error).toBeUndefined(); expect(k.agyHolds()).toEqual(["A", "K"]);
		const back = await c.restart(); expect((await back.send("C")).error).toBeUndefined(); expect(back.agyHolds()).toEqual(["A", "C"]);
	});
	it("a copy whose AGY conversation never got a turn opens a new one, and says AGY can't see the earlier answers", async () => {
		const c = start(), usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
		c.sm.appendMessage({ role: "user", content: [{ type: "text", text: "to Claude" }], timestamp: Date.now() });
		c.sm.appendMessage({ role: "assistant", content: [{ type: "text", text: "from Claude" }], api: "anthropic-messages", provider: "anthropic", model: "claude", usage, stopReason: "stop", timestamp: Date.now() });
		expect((await c.send("/goal x")).stopReason).toBe("error"); expect(c.records("conversation")).toHaveLength(1);
		const k = await c.copy(); expect((await k.send("K")).error).toBeUndefined(); expect(k.agyHolds()).toEqual(["K"]);
		expect(k.notices).toContain("AGY starts with new context. Earlier Pi messages are not transferred.");
	});
	it("review #22: a replay of 200 frames shows nothing, moves no count and sets no setting", async () => {
		const c = start("ids,context-counts"); for (const m of ["A", "B", "C"]) await c.send(m); await c.goTo(c.asked("C")); await c.quit();
		const again = new PiChat(c.root, c.sm, "ids,context-counts,long-replay"), d = await again.send("[no-count] D"); expect(d.error).toBeUndefined();
		expect(d.text).not.toMatch(/OLD/); expect(JSON.stringify(again.entries())).not.toMatch(/OLD|replayed|9000\d\d/); expect(again.agyHolds()).toEqual(["A", "B", "[no-count] D"]);
		expect(again.footer(), "D brings no count of its own, so no count is known: a replayed one would show 900k").toBe("AGY context: unknown");
	});
	it.each([
		["AGY older than 1.6.0", "ids,old-agy", "AGY 1.5.3 can't carry on from an earlier point. Your message was not sent. Update AGY to 1.6.0 or later, or use /new."],
		["AGY refuses the fork", "ids,fork-fails", "AGY couldn't carry on from this point: \"could not copy the conversation\". Your message was not sent. Send it again, or use /new."],
		["AGY ignores the fork point and copies the whole conversation", "ids,fork-copies-all", "AGY couldn't carry on from this point: its copy of the chat ended somewhere else. Your message was not sent. Use /new to start a new conversation."],
	])("refuses when %s, sends nothing, and goes on once AGY can", async (_name, mode, line) => {
		const c = start(); for (const m of ["A", "B", "C"]) await c.send(m); await c.goTo(c.asked("C")); await c.quit();
		const bad = new PiChat(c.root, c.sm, mode), prompts = bad.calls("session/prompt").length, records = bad.records("conversation").length, out = await bad.send("D");
		expect(out.error).toBe(line); expect(bad.calls("session/prompt")).toHaveLength(prompts); expect(bad.records("conversation")).toHaveLength(records);
		await bad.quit(); const good = new PiChat(c.root, c.sm, "ids"); expect((await good.send("E")).error).toBeUndefined(); expect(good.agyHolds()).toEqual(["A", "B", "E"]);
	});
	it("a turn stopped before AGY wrote anything has no point to go on from; one more message back does", async () => {
		const c = start(); await c.send("A"); const s = await c.send("[hold] S", { signal: abortSoon(400) }); expect(s.stopReason).toBe("aborted"); expect(s.id).toBeUndefined(); await c.send("B");
		await c.goTo(c.asked("B")); expect((await c.send("C")).error).toBe("AGY can't carry on from this exact point. Your message was not sent. Go back to the message before this one, or use /new.");
		await c.goTo(c.asked("[hold] S")); expect((await c.send("D")).error).toBeUndefined(); expect(c.agyHolds()).toEqual(["A", "D"]);
	});
	it("the footer shows the fork point's count when the next message goes on, and `unknown` when Pi already knows it will refuse", async () => {
		const UNKNOWN = "AGY context: unknown", c = start("ids,context-counts");
		for (const m of ["A", "B", "C"]) await c.send(m); await c.goTo(c.asked("C")); expect(c.footer(), "goes on after B").toBe("AGY context: 32k/1.0M"); await c.quit();
		for (const mode of ["old-agy", "fork-fails", "fork-copies-all"]) { const bad = new PiChat(c.root, c.sm, `ids,context-counts,${mode}`); await bad.ready; expect(bad.footer(), mode).toBe("AGY context: 32k/1.0M"); expect((await bad.send("D")).error).toBeDefined(); expect(bad.footer(), `${mode}, refused`).toBe("AGY context: 32k/1.0M"); await bad.quit(); }
		const old = start("context-counts"); await old.send("A"); await old.send("B"); await old.goTo(old.asked("B")); expect(old.footer(), "a turn AGY 1.5.3 ran").toBe(UNKNOWN);
		expect((await old.send("C")).error).toBe("AGY can't carry on from this point: it ran on AGY 1.5.3, and carrying on from it needs 1.6.0 or later. Your message was not sent. Use /new to start a new conversation."); expect(old.footer()).toBe(UNKNOWN);
		const s = start("ids,context-counts"); await s.send("A"); await s.send("[hold] S", { signal: abortSoon(400) }); await s.send("B"); await s.goTo(s.asked("B")); expect(s.footer(), "after a turn with no id").toBe(UNKNOWN);
	});
	it("AGY compacted the chat after this point: Pi goes on from it, and the footer shows that point's count", async () => {
		const c = start("ids,context-counts"); for (const m of ["A", "B", "C"]) await c.send(m);
		const again = await c.restart(); await again.send("D"); await again.goTo(again.asked("C")); // restart so the fake counts from 31k again, below B's 32k, as after a compaction
		const forks = again.calls("session/fork").length; expect(again.footer()).toBe("AGY context: 32k/1.0M");
		expect((await again.send("E")).error).toBeUndefined(); expect(again.calls("session/fork")).toHaveLength(forks + 1); expect(again.agyHolds()).toEqual(["A", "B", "E"]);
	});
	it("a /tree move that writes a branch summary doesn't refuse the send, and AGY gets only my message", async () => {
		const c = start(); for (const m of ["A", "B", "C"]) await c.send(m);
		await c.goTo(c.answered("B"), true); expect(c.sm.getBranch().at(-1).type).toBe("branch_summary");
		expect((await c.send("D")).error).toBeUndefined(); expect(c.agyHolds()).toEqual(["A", "B", "D"]);
		expect(c.calls("session/prompt").at(-1).params.prompt).toEqual([{ type: "text", text: "D" }]);
	});
	it("settings changed since the point I went back to, and Pi restarted: refused with today's settings line, and AGY is never asked to fork", async () => {
		const root = realpathSync(mkdtempSync(join(roots, "fork-"))), file = join(root, "agy-settings.json"), set = (sandbox: boolean) => writeFileSync(file, JSON.stringify({ enableTerminalSandbox: sandbox }), { mode: 0o600 }); set(false);
		let c = new PiChat(root, SessionManager.create(root, join(root, "sessions")), "ids", { "agy-settings": file }); for (const m of ["A", "B", "C"]) await c.send(m);
		set(true); c = await c.restart(); await c.goTo(c.asked("C")); const forks = c.calls("session/fork").length; // Pi loaded the new file at start, so only the fork point's saved hash can tell
		expect((await c.send("D")).error).toBe("AGY session settings changed. Your message was not sent. Use /new to load the settings for a new conversation."); expect(c.calls("session/fork")).toHaveLength(forks);
		set(false); c = await c.restart(); expect((await c.send("E")).error).toBeUndefined(); expect(c.agyHolds()).toEqual(["A", "B", "E"]); // Pi reopens at the last entry it wrote: D's refusal, after B
		// Forking again, in a copy of a fork whose first message was refused: the refusal holds the settings the fork point ran on.
		await c.goTo(c.asked("E")); expect((await c.send("/goal x")).stopReason).toBe("error"); set(true); let k = await c.copy(); const before = k.calls("session/fork").length;
		expect((await k.send("K")).error).toBe("AGY session settings changed. Your message was not sent. Use /new to load the settings for a new conversation."); expect(k.calls("session/fork")).toHaveLength(before);
		set(false); k = await k.restart(); expect((await k.send("L")).error).toBeUndefined(); expect(k.agyHolds()).toEqual(["A", "B", "L"]);
	});
	it("Esc during the fork sends nothing and saves no record, and the next message forks again and goes through", async () => {
		const c = start(); for (const m of ["A", "B", "C"]) await c.send(m); await c.goTo(c.asked("C")); await c.quit();
		const held = new PiChat(c.root, c.sm, "ids,fork-hold"), prompts = held.calls("session/prompt").length, records = held.sm.getEntries().filter((e: any) => /rbf-agy-acp-(conversation|dispatch)/.test(e.customType ?? "")).length;
		const stopped = await held.send("D", { signal: abortSoon(500) }); expect(stopped.stopReason).not.toBe("stop");
		expect(held.calls("session/prompt")).toHaveLength(prompts); expect(held.sm.getEntries().filter((e: any) => /rbf-agy-acp-(conversation|dispatch)/.test(e.customType ?? ""))).toHaveLength(records);
		await held.goTo(held.asked("D")); expect((await held.send("E")).error, "the same chat, at once: the stopped fork holds nothing, and its closing AGY never blocks E").toBeUndefined(); expect(held.agyHolds()).toEqual(["A", "B", "E"]);
		await new Promise(r => setTimeout(r, 4500)); expect(held.calls("session/prompt"), "the stopped fork never sends D").toHaveLength(prompts + 1);
	});
	it("A21.5-21: an answer I typed over is a point to go on from, though AGY's copy holds its later words; and an AGY that copied past it refuses", async () => {
		const c = start(); await c.send("A", { handedOver: true });
		const conv = c.conversation(), all = c.store(); all[conv]!.push({ role: "agent", text: " late", id: "step-2" }); writeFileSync(join(c.root, "native.jsonl.conversations.json"), JSON.stringify(all)); // AGY went on with A after I typed over it
		await c.send("B"); await c.goTo(c.asked("B")); expect(c.answered("A").message.rawStopReason).toBe("handed_over");
		expect((await c.send("C")).error).toBeUndefined(); expect(c.agyHolds()).toEqual(["A", "C"]);
		const d = start(); await d.send("A", { handedOver: true }); await d.send("B"); await d.goTo(d.asked("B")); await d.quit();
		const bad = new PiChat(d.root, d.sm, "ids,fork-copies-all"); expect((await bad.send("C")).error).toBe("AGY couldn't carry on from this point: its copy of the chat ended somewhere else. Your message was not sent. Use /new to start a new conversation.");
	});
	it("a copy of a labelled branch is refused as today: Pi re-links the copied entries, so their saved hashes stop matching", async () => {
		const c = start(); await c.send("A"); c.sm.appendLabelChange(c.answered("A").id, "kept"); await c.send("B");
		const k = await c.copy(); const asked = ["session/new", "session/fork", "session/resume", "session/load", "session/prompt"].map(m => k.calls(m).length);
		expect((await k.send("K")).error).toBe("AGY history no longer matches this Pi branch. Your message was not sent. Use /new to start a new conversation.");
		expect(["session/new", "session/fork", "session/resume", "session/load", "session/prompt"].map(m => k.calls(m).length)).toEqual(asked);
	});
	it("Pi quit after AGY's answer, before its completion: the next message forks after that answer", async () => {
		const c = start(); await c.send("A"); await c.send("B", { quitBeforeCompletion: true });
		const again = await c.restart(); expect((await again.send("C")).error).toBeUndefined(); expect(again.agyHolds()).toEqual(["A", "B", "C"]);
	});
	it("a turn whose end AGY never confirmed still stops the next message, and going back before it goes on", async () => {
		const c = start(); await c.send("A"); const lost = await c.send("[exit] L"); expect(lost.stopReason).toBe("error"); expect(lost.id).toBeUndefined();
		const again = await c.restart(); expect((await again.send("B")).error).toMatch(/^Earlier AGY work has an unknown outcome\./);
		await again.goTo(again.asked("[exit] L")); expect((await again.send("C")).error).toBeUndefined(); expect(again.agyHolds()).toEqual(["A", "C"]);
	});
});
