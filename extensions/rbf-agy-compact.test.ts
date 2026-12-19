// pi-21.11: /compact in an AGY chat, through the whole provider: the editor's dispatcher, Pi's own session manager and the fake `agy acp` (modes `ids`, `context-counts`, and `compact:<ending>` for what the fake answers `/compact` with).
// Runs against the installed Pi (the `pi` on PATH, or PI215_CODING_AGENT), as rbf-agy-fork.test.ts does: Pi 1.4 and later save a chat from its first message, and the package here does not.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { Editor } from "@earendil-works/pi-tui";
import { FooterComponent, initTheme } from "@earendil-works/pi-coding-agent";
import { createRbfAgy, AGY_API, AGY_PROVIDER, AGY_COMPACT_DISPATCHER_KEY, parseAgyCatalogue, toAgyProviderModel } from "./rbf-agy.js";
import { AgySubagents } from "./lib/agy-subagents.js";
import { AcpOwner } from "./lib/agy-acp-session.js";

const roots = process.env.PI214_TEST_ROOT;
if (!roots) throw new Error("Resolve PI214_TEST_ROOT with eng-use-external-tmp before tests");
mkdirSync(roots, { recursive: true });
let SessionManager: any, resolveTreeNavigationTarget: (entry: any) => { newLeafId: string | null };
beforeAll(async () => {
	const installed = installedPi();
	if (!installed) throw new Error("No installed Pi: put Pi's own `pi` on PATH, or set PI215_CODING_AGENT to its pi-coding-agent folder");
	({ SessionManager } = await import(join(installed, "dist/core/session-manager.js")));
	({ resolveTreeNavigationTarget } = await import(join(installed, "dist/core/agent-session.js")));
	initTheme();
});
/** The installed Pi's `pi-coding-agent` folder, found as rbf-agy-fork.test.ts finds it. */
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
const COMPACTED = "AGY context compacted. Its new size shows after your next message.";
const open: PiChat[] = [];
afterEach(async () => { for (const c of open.splice(0)) await c.quit(); });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

/** One chat in one Pi process: the real session file, the events Pi sends rbf-agy, and the editor, box and notices a `/compact` meets. */
class PiChat {
	readonly handlers = new Map<string, Function[]>(); readonly notices: { text: string; kind: string }[] = []; registration: any; ready: Promise<void>; done = false;
	/** Pi's state as `ctx` reports it. */
	idle = true; pending = false;
	/** The box `ctx.ui.custom` is showing, and how many opened. */
	box: any; boxes = 0;
	/** The editor Enter was pressed in: what Pi would hold after submitting. */
	editor = { text: "", getText() { return this.text; }, setText(t: string) { this.text = t; } };
	readonly dispatcher: any; readonly subagents = new AgySubagents();
	readonly sent = vi.fn();
	ctx: any;
	constructor(readonly root: string, readonly sm: any, readonly acp: string, readonly flags: Record<string, string> = {}) {
		const log = join(root, "native.jsonl"), exe = join(root, `fake-agy-${acp.replace(/\W+/g, "-")}.cjs`);
		writeFileSync(exe, `#!${process.execPath}\nrequire(${JSON.stringify(join(import.meta.dirname, "test-support/agy-acp-fake.cjs"))})(${JSON.stringify({ log, mode: acp, release: join(root, "release") })});\n`);
		chmodSync(exe, 0o700);
		const theme = { fg: (_c: string, s: string) => s, bold: (s: string) => s };
		const custom = (factory: any) => new Promise(resolve => {
			const component = factory({ requestRender() { } }, theme, {}, (v: any) => { if (this.box === component) this.box = undefined; component.dispose?.(); resolve(v); });
			this.box = component; this.boxes++;
		});
		this.ctx = { mode: "tui", hasUI: true, isIdle: () => this.idle, hasPendingMessages: () => this.pending, cwd: root, sessionManager: sm, model: MODEL, ui: { notify: (text: string, kind = "info") => this.notices.push({ text, kind }), setStatus: vi.fn(), setWidget: vi.fn(), getEditorText: () => this.editor.text, setEditorText: (t: string) => { this.editor.text = t; }, custom } };
		const pi: any = { on: (n: string, fn: Function) => this.handlers.set(n, [...(this.handlers.get(n) ?? []), fn]), registerCommand: vi.fn(), registerFlag: vi.fn(), registerEntryRenderer: vi.fn(), registerMessageRenderer: vi.fn(), getFlag: (n: string) => this.flags[n], appendEntry: (type: string, data: any) => sm.appendCustomEntry(type, data), registerProvider: (_id: string, v: any) => { this.registration = v; }, sendMessage: vi.fn(), sendUserMessage: this.sent };
		createRbfAgy({ executable: exe, agentDir: join(root, "agent-dir"), piVersion: "1.9.1", argv: [], seal: {}, cancelGraceMs: 1500, subagents: this.subagents })(pi);
		this.dispatcher = (Editor as any)[AGY_COMPACT_DISPATCHER_KEY];
		this.ready = this.emit("session_start", { reason: "resume" }); open.push(this);
	}
	async emit(name: string, event: any = {}) { let out: any; for (const fn of this.handlers.get(name) ?? []) out = await fn(event, this.ctx) ?? out; return out; }
	async send(text: string, o: { signal?: AbortSignal; reasoning?: string } = {}) {
		await this.ready;
		const message = { role: "user", content: [{ type: "text", text }], timestamp: Date.now() };
		this.sm.appendMessage(message);
		const stream = this.registration.streamSimple(MODEL, { systemPrompt: "", messages: [message] }, { reasoning: o.reasoning ?? "high", signal: o.signal });
		for await (const _ of stream);
		const answer = await stream.result();
		await this.emit("message_end", { message: answer }); this.sm.appendMessage(answer);
		await this.emit("turn_end", { message: answer, toolResults: [] }); await this.emit("agent_end", { messages: [answer] });
		return { text: answer.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join(""), error: answer.errorMessage as string | undefined, stopReason: answer.stopReason };
	}
	/** Picking another effort in Pi: nothing reaches AGY until the next message. */
	async pick(level: string, previousLevel: string) { await this.emit("thinking_level_select", { level, previousLevel }); }
	/** Enter on `/compact`, as the editor wrapper dispatches it. */
	async compact(text = "/compact") {
		await this.ready;
		this.editor.text = text;
		if (!this.dispatcher.shouldIntercept()) throw new Error("the dispatcher would not take /compact");
		await this.dispatcher.dispatch(this.editor, text);
	}
	asked(text: string): any { return this.entries().find(e => e.message?.role === "user" && e.message.content[0].text === text); }
	answered(text: string): any { const u = this.asked(text); const at = [u.id]; for (const e of this.entries()) if (at.includes(e.parentId)) { if (e.message?.role === "assistant") return e; at.push(e.id); } }
	/** `/tree`, and `/rewind`, which is the same move limited to my messages. */
	async goTo(entry: any) {
		const oldLeafId = this.sm.getLeafId(), { newLeafId } = resolveTreeNavigationTarget(entry);
		await this.emit("session_before_tree", { preparation: { userWantsSummary: false } });
		if (newLeafId === null) this.sm.resetLeaf(); else this.sm.branch(newLeafId);
		await this.emit("session_tree", { newLeafId: this.sm.getLeafId(), oldLeafId });
	}
	/** `/clone` at the leaf: Pi copies the path into a new file and opens it. */
	async copy(acp = this.acp): Promise<PiChat> {
		await this.emit("session_before_fork", {});
		const sm = SessionManager.open(this.sm.getSessionFile(), join(this.root, "sessions")); sm.createBranchedSession(this.sm.getLeafId());
		return new PiChat(this.root, sm, acp, this.flags);
	}
	/** What the fake received from here on: the methods it was called with, and the prompts. */
	trail(from: number): string[] { return this.calls("").length >= 0 ? this.allCalls().slice(from).map(c => c.method === "session/prompt" ? `prompt:${c.params.prompt[0].text}` : c.method === "session/set_config_option" ? `set:${c.params.configId}=${c.params.value}` : c.method) : []; }
	allCalls(): any[] { return existsSync(join(this.root, "native.jsonl")) ? readFileSync(join(this.root, "native.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(r => r.in?.method && !["initialize"].includes(r.in.method)).map(r => r.in) : []; }
	/** What the box shows, as text. */
	boxText(): string { return this.box ? plain(this.box.render(80).join("\n")) : ""; }
	last() { return this.notices.at(-1); }
	entries(): any[] { return this.sm.getEntries(); }
	messages(): string { return JSON.stringify(this.entries().filter(e => e.type === "message")); }
	compactions(): any[] { return this.sm.getBranch().filter((e: any) => e.customType === "pi-rbf-agy-compaction/v1"); }
	async quit() { if (this.done) return; this.done = true; await this.ready; await this.emit("session_shutdown", { reason: "quit" }); }
	async restart(acp = this.acp): Promise<PiChat> { await this.quit(); return new PiChat(this.root, SessionManager.open(this.sm.getSessionFile(), join(this.root, "sessions")), acp, this.flags); }
	records(type: string): any[] { return this.sm.getBranch().filter((e: any) => e.customType === `rbf-agy-acp-${type}/v1`); }
	conversation(): string { return this.records("conversation").at(-1).data.acpSessionId; }
	store(): Record<string, any[]> { return JSON.parse(readFileSync(join(this.root, "native.jsonl.conversations.json"), "utf8")); }
	agyHolds(id = this.conversation()): string[] { return this.store()[id]!.filter(s => s.role === "user").map(s => s.text); }
	footer(): string {
		const session: any = { state: { model: MODEL, thinkingLevel: "high" }, sessionManager: { getEntries: () => [], getCwd: () => this.root, getSessionName: () => undefined }, getContextUsage: () => undefined, modelRuntime: { isUsingSubscription: () => false } };
		const lines = new FooterComponent(session, { getGitBranch: () => undefined, getExtensionStatuses: () => new Map(), getAvailableProviderCount: () => 2 } as any).render(120);
		return /AGY context: \S+/.exec(lines.join("\n").replace(/\x1b\[[0-9;]*m/g, ""))?.[0] ?? lines.join("\n");
	}
	calls(method: string): any[] { return existsSync(join(this.root, "native.jsonl")) ? readFileSync(join(this.root, "native.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(r => r.in?.method === method).map(r => r.in) : []; }
	/** The text of each `session/prompt` the fake received. */
	prompts(): string[] { return this.calls("session/prompt").map(p => p.params.prompt.map((b: any) => b.text).join("\n")); }
}
const start = (acp = "ids,context-counts") => { const root = realpathSync(mkdtempSync(join(roots, "compact-"))); return new PiChat(root, SessionManager.create(root, join(root, "sessions")), acp); };

describe("pi-21.11 /compact in an AGY chat: the working path", { timeout: 30000 }, () => {
	it("compacts and goes on: one /compact on the last turn's pair, the line, the same chat", async () => {
		const c = start(); await c.send("A", { reasoning: "low" }); await c.send("B", { reasoning: "medium" });
		const first = c.conversation(), before = { messages: c.messages(), rows: c.subagents.size, sets: c.calls("session/set_config_option").length };
		await c.pick("high", "medium");
		await c.compact();
		expect(c.prompts(), "one /compact reached AGY, after the two messages").toEqual(["A", "B", "/compact"]);
		expect(c.calls("session/set_config_option").length, "the pair AGY held, not the pick, so no settings step").toBe(before.sets);
		expect(c.last()).toEqual({ text: COMPACTED, kind: "info" });
		expect(c.boxes).toBe(1); expect(c.box).toBeUndefined();
		expect(c.editor.text, "the editor is empty once the box has opened").toBe("");
		expect(c.compactions().map(e => e.data)).toEqual([{ acpSessionId: first }]);
		expect(c.messages(), "Pi's messages are byte for byte the same").toBe(before.messages); expect(c.subagents.size).toBe(before.rows);
		const after = await c.send("C", { reasoning: "high" });
		expect(after.error).toBeUndefined(); expect(c.conversation(), "the same AGY chat").toBe(first);
		expect(c.calls("session/new")).toHaveLength(1);
		expect(c.calls("session/set_config_option").slice(before.sets).map(s => [s.params.configId, s.params.value]), "the pick applies to the next message").toEqual([["thought_level", "high"]]);
		expect(c.agyHolds()).toEqual(["A", "B", "/compact", "C"]);
		await c.compact();
		expect(c.prompts().filter(p => p === "/compact"), "a second /compact sends a second one").toHaveLength(2);
		expect(c.last()).toEqual({ text: COMPACTED, kind: "info" }); expect(c.compactions()).toHaveLength(2);
	});
	it("shows Pi's own progress box while it runs", async () => {
		const c = start("ids,context-counts,compact:hold"); await c.send("A");
		const done = c.compact();
		await vi.waitFor(() => expect(c.boxText()).toContain("Compacting AGY context…"));
		expect(c.boxText()).toContain("cancel");
		writeFileSync(join(c.root, "release"), ""); await done;
		expect(c.last()?.text).toBe(COMPACTED);
	});
});

describe("pi-21.11 /compact in an AGY chat: the count", { timeout: 30000 }, () => {
	it("count: unknown from the send on, though the fake sends 66,196 during the compaction and again while idle after it", async () => {
		const c = start("ids,context-counts,compact:hold"); await c.send("A");
		expect(c.footer()).toBe("AGY context: 31k/1.0M");
		const done = c.compact();
		await vi.waitFor(() => expect(c.prompts()).toContain("/compact"));
		await sleep(50); expect(c.footer(), "from the send on").toBe("AGY context: unknown");
		writeFileSync(join(c.root, "release"), ""); await done; await sleep(100);
		expect(c.footer(), "the count of the summarizing call never shows").toBe("AGY context: unknown");
	});
	it("count: the next turn's count shows once that turn reports one", async () => {
		const c = start(); await c.send("A"); await c.compact(); await sleep(100);
		await c.send("B"); expect(c.footer()).toBe("AGY context: 32k/1.0M");
	});
	it("count: a reopen straight after the compaction reads unknown, and so does one after a next turn cancelled before any count", async () => {
		const c = start(); await c.send("A"); await c.compact(); await sleep(100);
		const again = await c.restart(); await again.ready; expect(again.footer()).toBe("AGY context: unknown");
		const stopped = new AbortController(); setTimeout(() => stopped.abort(), 300);
		const cancelled = await again.send("[hold] B", { signal: stopped.signal }); expect(cancelled.stopReason).toBe("aborted");
		const last = await again.restart(); await last.ready; expect(last.footer(), "the cancelled turn's completion holds no count").toBe("AGY context: unknown");
	});
});

describe("pi-21.11 /compact in an AGY chat: the count, at the owner", { timeout: 30000 }, () => {
	/** An owner on the fake with `mode`, not through Pi. */
	async function owner(mode: string) {
		const root = realpathSync(mkdtempSync(join(roots, "compact-owner-"))), exe = join(root, "agy-fake");
		writeFileSync(exe, `#!${process.execPath}\nrequire(${JSON.stringify(join(import.meta.dirname, "test-support/agy-acp-fake.cjs"))})(${JSON.stringify({ log: join(root, "fake.jsonl"), mode, release: join(root, "release") })});\n`);
		chmodSync(exe, 0o700);
		return AcpOwner.open({ executable: exe, cwd: root, args: [] });
	}
	const handlers = { text() { }, thought() { } };
	it("count: a turn AGY starts by itself after the compaction keeps its own later counts, and never the summarizing call's", async () => {
		const o = await owner("context-counts,compact:wake"); const wakes: number[] = [];
		try {
			o.setWakeListener(() => wakes.push(Date.now()));
			await o.prompt("hello", handlers); await sleep(50);
			expect(o.contextCount).toEqual({ used: 31000, size: 1048576 });
			o.forgetCounts(); expect(o.contextCount).toBeUndefined(); expect(o.turnCount).toBeUndefined();
			const shown: number[] = []; o.setContextListener(() => shown.push(o.contextCount!.used));
			await o.prompt([{ type: "text", text: "/compact" }], handlers, { compaction: true });
			await vi.waitFor(() => expect(wakes).toHaveLength(1), { timeout: 5000 });
			await vi.waitFor(() => expect(o.contextCount).toEqual({ used: 40000, size: 1048576 }), { timeout: 5000 });
			expect(shown, "the 66,196 of the compaction and the one just after it were dropped").toEqual([40000]);
		}
		finally { await o.close(); }
	});
	it("count: a message's turn ends the drop too", async () => {
		const o = await owner("context-counts");
		try {
			await o.prompt("hello", handlers); o.forgetCounts();
			await o.prompt("again", handlers);
			expect(o.contextCount, "the count of the turn after the compaction").toEqual({ used: 32000, size: 1048576 });
		}
		finally { await o.close(); }
	});
});

describe("pi-21.11 /compact in an AGY chat: a reopened chat and a copy", { timeout: 30000 }, () => {
	it("reopened: after a restart, /compact resumes the chat, sets the last turn's pair, then compacts", async () => {
		const c = start(); await c.send("A", { reasoning: "low" }); await c.send("B", { reasoning: "high" });
		const first = c.conversation(), seen = c.allCalls().length;
		const again = await c.restart(); await again.ready;
		await again.compact();
		expect(again.trail(seen).filter(t => !t.startsWith("session/set_config") && t !== "session/new"), "resumed the saved chat, then the prompt").toContain("session/resume");
		const trail = again.trail(seen);
		expect(trail.slice(trail.indexOf("session/resume") + 1).filter(t => t.startsWith("set:") || t.startsWith("prompt:")), "the pair of the last turn, then /compact").toEqual(["set:model=gemini-3.8-flash", "set:thought_level=high", "prompt:/compact"]);
		expect(again.last()).toEqual({ text: COMPACTED, kind: "info" }); expect(again.conversation()).toBe(first);
		expect((await again.send("C", { reasoning: "high" })).error).toBeUndefined(); expect(again.agyHolds()).toEqual(["A", "B", "/compact", "C"]);
	});
	it("copy: after /rewind, /compact makes the one copy the next message would make, compacts that, and leaves the source alone", async () => {
		const c = start(); for (const m of ["A", "B", "C"]) await c.send(m);
		const source = c.conversation(); await c.goTo(c.asked("C"));
		await c.compact();
		expect(c.calls("session/fork")).toHaveLength(1);
		expect(c.conversation(), "the copy's own chat").not.toBe(source);
		expect(c.agyHolds(), "the copy holds A and B, then the /compact").toEqual(["A", "B", "/compact"]); expect(c.agyHolds(source), "the source got nothing").toEqual(["A", "B", "C"]);
		expect(c.last()).toEqual({ text: COMPACTED, kind: "info" });
		expect((await c.send("D")).error).toBeUndefined(); expect(c.calls("session/fork"), "the next message goes on in that copy").toHaveLength(1); expect(c.agyHolds()).toEqual(["A", "B", "/compact", "D"]);
	});
	it("copy: going back to the answer before a compaction cuts the copy at that answer, and the footer shows that turn's saved count", async () => {
		const c = start(); await c.send("A"); await c.send("B"); await c.compact(); await sleep(100);
		expect(c.footer()).toBe("AGY context: unknown");
		await c.goTo(c.answered("B")); expect(c.footer(), "the count saved with B").toBe("AGY context: 32k/1.0M");
		const source = c.conversation();
		expect((await c.send("C")).error).toBeUndefined();
		expect(c.agyHolds(), "the copy is cut before the compaction").toEqual(["A", "B", "C"]); expect(c.agyHolds(source)).toEqual(["A", "B", "/compact"]);
	});
	it("copy: a /clone straight after the compaction is cut at the last answer and shows that turn's saved count", async () => {
		const c = start(); await c.send("A"); await c.send("B"); await c.compact(); await sleep(100);
		const clone = await c.copy(); await clone.ready;
		expect(clone.footer(), "the count saved with B").toBe("AGY context: 32k/1.0M");
		expect((await clone.send("C")).error).toBeUndefined();
		expect(clone.agyHolds(), "cut at AGY's last answer").toEqual(["A", "B", "C"]);
	});
	it("last release: v0.33.14's own agy-recovery accepts a saved chat with a compaction in it, a copy of it and one that went on after it", async () => {
		const old = await import(join(process.env.V03314 ?? "", "extensions/lib/agy-recovery.ts"));
		/** What v0.33.14 would decide for a next message typed here. */
		const decide = (c: PiChat) => { const id = c.sm.appendMessage({ role: "user", content: [{ type: "text", text: "next" }], timestamp: Date.now() }); return old.selectAcpContinuation(old.readSavedSession(c.sm, c.root), id); };
		const c = start(); await c.send("A"); await c.send("B"); await c.compact(); await sleep(100);
		const clone = await c.copy(); await clone.ready;
		expect(decide(clone)).toMatchObject({ kind: "fork", at: expect.any(String) });
		const copyOfRewind = await (async () => { const r = start(); for (const m of ["A", "B", "C"]) await r.send(m); await r.goTo(r.asked("C")); await r.compact(); return r; })();
		expect(c.compactions()).toHaveLength(1); expect(copyOfRewind.compactions()).toHaveLength(1);
		expect(decide(copyOfRewind)).toMatchObject({ kind: "resume" });
		await c.send("C"); expect(c.compactions(), "the record is on the branch behind the later turn").toHaveLength(1);
		const first = c.conversation(), restarted = await c.restart(); await restarted.ready;
		expect(decide(restarted)).toMatchObject({ kind: "resume", anchor: { acpSessionId: first } });
	});
});
