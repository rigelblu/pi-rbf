// /compact in an AGY chat, through the whole provider: the editor's dispatcher, Pi's own session manager and the fake `agy acp` (modes `ids`, `context-counts`, and `compact:<ending>` for what the fake answers `/compact` with).
// Runs against the installed Pi (the `pi` on PATH, or PI215_CODING_AGENT), as rbf-agy-fork.test.ts does: Pi 1.4 and later save a chat from its first message, and the package here does not.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { Editor } from "@earendil-works/pi-tui";
import { FooterComponent, initTheme } from "@earendil-works/pi-coding-agent";
import { createRbfAgy, AGY_API, AGY_COPY, AGY_PROVIDER, AGY_COMPACT_DISPATCHER_KEY, compactRefusalLine, parseAgyCatalogue, toAgyProviderModel } from "./rbf-agy.js";
import { ACP_COPY } from "./lib/agy-acp-session.js";
import { RECOVERY_COPY } from "./lib/agy-recovery.js";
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
/** Keep in step with `installedPi` in rbf-agy-fork.test.ts. */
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

/** Writes an executable that runs the fake `agy acp` in `mode`, logging requests to `log`; returns its path. */
function writeFakeAgy(exe: string, log: string, mode: string, release: string): string {
	writeFileSync(exe, `#!${process.execPath}\nrequire(${JSON.stringify(join(import.meta.dirname, "test-support/agy-acp-fake.cjs"))})(${JSON.stringify({ log, mode, release })});\n`);
	chmodSync(exe, 0o700);
	return exe;
}
/** A stop Pi can't confirm can't be made with a real process (SIGKILL always lands): the close runs for real, then reports what Pi would see (exited? unknown). */
function unverifiedStops() {
	const real = AcpOwner.prototype.close, spy = vi.spyOn(AcpOwner.prototype, "close").mockImplementation(async function (this: AcpOwner) { await real.call(this); return { classification: "stop-unverified", retirement: "unknown" } as any; });
	afterEachRestore.push(() => spy.mockRestore());
}
/** One chat in one Pi process: the real session file, the events Pi sends rbf-agy, and the editor, box and notices a `/compact` meets. */
class PiChat {
	readonly handlers = new Map<string, Function[]>(); readonly notices: { text: string; kind: string }[] = []; registration: any; ready: Promise<void>; done = false;
	idle = true; pending = false;
	/** A record type whose write fails. */
	failWrite?: (type: string) => boolean;
	box: any; boxes = 0;
	editor = { text: "", getText() { return this.text; }, setText(t: string) { this.text = t; } };
	readonly dispatcher: any; readonly subagents = new AgySubagents();
	readonly sent = vi.fn();
	ctx: any;
	/** The process-wide stop record rbf-agy keeps (`owner` set means an earlier stop is unconfirmed). */
	readonly seal: any = {};
	constructor(readonly root: string, readonly sm: any, readonly acp: string, readonly flags: Record<string, string> = {}, argv: string[] = []) {
		const log = join(root, "native.jsonl"), exe = join(root, `fake-agy-${acp.replace(/\W+/g, "-")}.cjs`);
		writeFakeAgy(exe, log, acp, join(root, "release"));
		const theme = { fg: (_c: string, s: string) => s, bold: (s: string) => s };
		const custom = (factory: any) => new Promise(resolve => {
			const component = factory({ requestRender() { } }, theme, {}, (v: any) => { if (this.box === component) this.box = undefined; component.dispose?.(); resolve(v); });
			this.box = component; this.boxes++;
		});
		this.ctx = { mode: "tui", hasUI: true, isIdle: () => this.idle, hasPendingMessages: () => this.pending, cwd: root, sessionManager: sm, model: MODEL, ui: { notify: (text: string, kind = "info") => this.notices.push({ text, kind }), setStatus: vi.fn(), setWidget: vi.fn(), getEditorText: () => this.editor.text, setEditorText: (t: string) => { this.editor.text = t; }, custom } };
		const pi: any = { on: (n: string, fn: Function) => this.handlers.set(n, [...(this.handlers.get(n) ?? []), fn]), registerCommand: vi.fn(), registerFlag: vi.fn(), registerEntryRenderer: vi.fn(), registerMessageRenderer: vi.fn(), getFlag: (n: string) => this.flags[n], appendEntry: (type: string, data: any) => { if (this.failWrite?.(type)) throw new Error("ENOSPC: no space left on device"); return sm.appendCustomEntry(type, data); }, registerProvider: (_id: string, v: any) => { this.registration = v; }, sendMessage: vi.fn(), sendUserMessage: this.sent };
		createRbfAgy({ executable: exe, agentDir: join(root, "agent-dir"), piVersion: "1.9.1", argv, seal: this.seal, cancelGraceMs: 1500, subagents: this.subagents })(pi);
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
	async pick(level: string, previousLevel: string) { await this.emit("thinking_level_select", { level, previousLevel }); }
	async compact(text = "/compact") {
		await this.ready;
		this.editor.text = text;
		if (!this.dispatcher.shouldIntercept()) throw new Error("the dispatcher would not take /compact");
		await this.dispatcher.dispatch(this.editor, text);
	}
	asked(text: string): any { return this.entries().find(e => e.message?.role === "user" && e.message.content[0].text === text); }
	answered(text: string): any { const u = this.asked(text); const at = [u.id]; for (const e of this.entries()) if (at.includes(e.parentId)) { if (e.message?.role === "assistant") return e; at.push(e.id); } }
	async goTo(entry: any) {
		const oldLeafId = this.sm.getLeafId(), { newLeafId } = resolveTreeNavigationTarget(entry);
		await this.emit("session_before_tree", { preparation: { userWantsSummary: false } });
		if (newLeafId === null) this.sm.resetLeaf(); else this.sm.branch(newLeafId);
		await this.emit("session_tree", { newLeafId: this.sm.getLeafId(), oldLeafId });
	}
	async copy(acp = this.acp): Promise<PiChat> {
		await this.emit("session_before_fork", {});
		const sm = SessionManager.open(this.sm.getSessionFile(), join(this.root, "sessions")); sm.createBranchedSession(this.sm.getLeafId());
		return new PiChat(this.root, sm, acp, this.flags);
	}
	trail(from: number): string[] { return this.allCalls().slice(from).map(c => c.method === "session/prompt" ? `prompt:${c.params.prompt[0].text}` : c.method === "session/set_config_option" ? `set:${c.params.configId}=${c.params.value}` : c.method); }
	allCalls(): any[] { return existsSync(join(this.root, "native.jsonl")) ? readFileSync(join(this.root, "native.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(r => r.in?.method && !["initialize"].includes(r.in.method)).map(r => r.in) : []; }
	boxText(): string { return this.box ? plain(this.box.render(80).join("\n")) : ""; }
	last() { return this.notices.at(-1); }
	press(key = "\x1b") { this.box.handleInput(key); }
	children(): { started: number; closed: number } { const rows = existsSync(join(this.root, "native.jsonl")) ? readFileSync(join(this.root, "native.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)) : []; return { started: rows.filter(r => r.in?.method === "initialize").length, closed: rows.filter(r => r.eof).length }; }
	stopNotice() { return this.ctx.ui.setWidget.mock.calls.filter((x: any[]) => x[0] === "rbf-agy-stop").at(-1)?.[1]; }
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
	prompts(): string[] { return this.calls("session/prompt").map(p => p.params.prompt.map((b: any) => b.text).join("\n")); }
}
const start = (acp = "ids,context-counts", flags: Record<string, string> = {}, argv: string[] = []) => { const root = realpathSync(mkdtempSync(join(roots, "compact-"))); return new PiChat(root, SessionManager.create(root, join(root, "sessions")), acp, flags, argv); };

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
	async function owner(mode: string) {
		const root = realpathSync(mkdtempSync(join(roots!, "compact-owner-"))), exe = join(root, "agy-fake");
		writeFakeAgy(exe, join(root, "fake.jsonl"), mode, join(root, "release"));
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
	it("copy: going back to the entry just before the compaction (a branch that holds the last count but not the compaction) makes the next message a copy", async () => {
		const c = start(); await c.send("A"); await c.send("B"); const source = c.conversation(); await c.compact(); await sleep(100);
		const count = c.records("completion").at(-1);
		await c.goTo(count); expect(c.compactions(), "the compaction is off this branch").toEqual([]);
		expect((await c.send("C")).error).toBeUndefined();
		expect(c.conversation(), "a copy, not the compacted chat").not.toBe(source); expect(c.agyHolds(source)).toEqual(["A", "B", "/compact"]);
		expect(c.agyHolds()).toEqual(["A", "B", "C"]);
	});
	it("copy: a /clone straight after the compaction is cut at the last answer and shows that turn's saved count", async () => {
		const c = start(); await c.send("A"); await c.send("B"); await c.compact(); await sleep(100);
		const clone = await c.copy(); await clone.ready;
		expect(clone.footer(), "the count saved with B").toBe("AGY context: 32k/1.0M");
		expect((await clone.send("C")).error).toBeUndefined();
		expect(clone.agyHolds(), "cut at AGY's last answer").toEqual(["A", "B", "C"]);
	});
	it("last release: v0.33.14's own agy-recovery accepts a saved chat with a compaction in it, a copy of it and one that went on after it", async () => {
		// V03314 is v0.33.14's `extensions/` tree (the last release), with the workspace's node_modules linked beside it (agents/pi-21.11/test-scripts/env.sh).
		if (!process.env.V03314) throw new Error("V03314 is not set: source agents/pi-21.11/test-scripts/env.sh first");
		const old = await import(/* @vite-ignore */ join(process.env.V03314, "extensions/lib/agy-recovery.ts"));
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

const LINES = {
	instructions: "AGY compaction can't take instructions. Run /compact without text.",
	busy: "AGY is busy. Try /compact after AGY finishes.",
	noContext: "No AGY context to compact yet. Send a message first.",
	noCompact: "This AGY version has no /compact. Nothing was compacted. Update AGY, then try again.",
	noList: "AGY's command list didn't arrive, so Pi can't check /compact. Nothing was compacted.",
	cli: "This chat used AGY's old CLI route, which Pi no longer runs. Nothing was compacted.",
	sandbox: "AGY is unavailable in a sandboxed Pi session. Nothing was compacted.",
	settings: "AGY session settings changed. Nothing was compacted.",
	stopUnknown: "AGY stop could not be verified. Nothing was compacted. Restart Pi to go on in this chat.",
	ended: "AGY context has ended. Nothing was compacted.",
	noHistory: "AGY needs Pi session history. Nothing was compacted.",
	notAgy: "AGY does not support the requested model or effort. Nothing was compacted.",
};
/** A refusal: its exact line as a warning, no `/compact` at the fake, and the editor as the table says: `/compact` stays when the box never opened, and is empty once it has. */
function refused(c: PiChat, line: string, o: { box?: boolean; text?: string } = {}) {
	expect(c.last()).toEqual({ text: line, kind: "warning" });
	expect(c.prompts().filter(p => p === "/compact"), "nothing reached AGY").toEqual([]);
	expect(c.boxes).toBe(o.box ? 1 : 0); expect(c.box).toBeUndefined();
	expect(c.editor.text).toBe(o.box ? "" : o.text ?? "/compact");
}
const RELEASE = (c: PiChat) => writeFileSync(join(c.root, "release"), "");

describe("pi-21.11 /compact in an AGY chat: refuses, sends nothing", { timeout: 30000 }, () => {
	it("refuses text after the command", async () => {
		const c = start(); await c.send("A"); await c.compact("/compact keep the tests");
		refused(c, LINES.instructions, { text: "/compact keep the tests" });
	});
	it("refuses while a turn runs, and compacts once it has finished", async () => {
		const c = start(); await c.send("A"); const turn = c.send("[hold] B");
		await vi.waitFor(() => expect(c.prompts()).toContain("[hold] B"));
		await c.compact(); refused(c, LINES.busy); expect(c.compactions()).toEqual([]);
		RELEASE(c); await turn;
		await c.compact(); expect(c.last()).toEqual({ text: COMPACTED, kind: "info" });
	});
	it("refuses while a subagent works, and compacts once the turn has finished", async () => {
		const c = start(); await c.send("A"); const turn = c.send("[subagent-hold] B");
		await vi.waitFor(() => expect(c.prompts()).toContain("[subagent-hold] B"));
		await vi.waitFor(() => expect(c.subagents.working()).toBeGreaterThan(0));
		await c.compact(); refused(c, LINES.busy);
		RELEASE(c); await turn;
		await c.compact(); expect(c.last()).toEqual({ text: COMPACTED, kind: "info" });
	});
	it("refuses while a message waits, and while Pi works", async () => {
		const c = start(); await c.send("A");
		c.pending = true; await c.compact(); refused(c, LINES.busy); c.pending = false;
		c.idle = false; await c.compact(); refused(c, LINES.busy); c.idle = true;
		await c.compact(); expect(c.last()).toEqual({ text: COMPACTED, kind: "info" });
	});
	it("refuses an old CLI-route chat", async () => {
		const c = start(); await c.send("A"); c.sm.appendCustomEntry("rbf-agy-dispatch/v1", {});
		await c.compact(); refused(c, LINES.cli);
	});
	it("refuses in the sandbox", async () => {
		const c = start("ids,context-counts", {}, ["--sandbox"]); await c.send("A").catch(() => { });
		await c.compact(); refused(c, LINES.sandbox);
	});
	it("refuses when AGY's session settings changed", async () => {
		const file = join(realpathSync(mkdtempSync(join(roots, "compact-settings-"))), "agy.json"); writeFileSync(file, "{}", { mode: 0o600 });
		const c = start("ids,context-counts", { "agy-settings": file }); await c.send("A");
		writeFileSync(file, '{"enableTerminalSandbox":false}', { mode: 0o600 });
		await c.compact(); refused(c, LINES.settings);
	});
	it("refuses while an earlier stop is still unconfirmed, with its own line", async () => {
		const c = start(); await c.send("A"); c.seal.owner = Symbol("another AGY");
		await c.compact(); refused(c, LINES.stopUnknown);
	});
	it("refuses an AGY that has ended, with the ended line and not the busy one", async () => {
		const c = start("ids,context-counts,compact:ok"); await c.send("[exit-idle] A"); RELEASE(c); await vi.waitFor(() => expect(c.stopNotice()).toBeDefined());
		await c.compact(); refused(c, LINES.ended);
	});
	it("refuses with no saved session file", async () => {
		const root = realpathSync(mkdtempSync(join(roots, "compact-"))), c = new PiChat(root, SessionManager.inMemory(root), "ids,context-counts");
		await c.compact(); refused(c, LINES.noHistory);
	});
	it("refuses a branch with no AGY turn, and starts no AGY", async () => {
		const c = start(); await c.compact(); refused(c, LINES.noContext);
		expect(existsSync(join(c.root, "native.jsonl")), "AGY was never started").toBe(false);
	});
	it("refuses when no AGY model is selected", async () => {
		const c = start(); await c.send("A"); await c.emit("model_select", { model: { ...MODEL, provider: "openai-codex" } });
		c.editor.text = "/compact"; await c.dispatcher.dispatch(c.editor, "/compact"); refused(c, LINES.notAgy);
	});
	it("refuses when AGY doesn't list compact, after the box opened, and the chat goes on", async () => {
		const c = start("ids,context-counts,no-compact"); await c.send("A"); const again = await c.restart();
		await again.compact(); refused(again, LINES.noCompact, { box: true });
		expect((await again.send("B")).error).toBeUndefined(); expect(again.calls("session/resume"), "one AGY, kept for the message").toHaveLength(1);
	});
	it("refuses when AGY's command list doesn't arrive, with its own line", async () => {
		const c = start("ids,context-counts,no-commands"); await c.send("A"); const again = await c.restart();
		await again.compact(); refused(again, LINES.noList, { box: true });
		expect((await again.send("B")).error).toBeUndefined(); expect(again.calls("session/resume")).toHaveLength(1);
	});
	it("refuses when AGY starts a turn of its own during the settings step of an AGY already open, and sends nothing", async () => {
		// A message stopped after its settings step leaves another pair set at AGY, so the compaction's own settings step runs, and AGY speaks in the middle of it.
		const c = start("ids,context-counts,wake-hold,slow-set:400"); await c.send("[wake] A", { reasoning: "low" });
		const setsBefore = c.calls("session/set_config_option").length, stopped = c.send("B", { reasoning: "high" }); await vi.waitFor(() => expect(c.calls("session/set_config_option").length).toBeGreaterThan(setsBefore)); await c.pick("medium", "high"); expect((await stopped).error).toContain("AGY change cancelled");
		const sets = c.calls("session/set_config_option").length, done = c.compact(); await vi.waitFor(() => expect(c.boxes).toBe(1)); await vi.waitFor(() => expect(c.calls("session/set_config_option").length).toBeGreaterThan(sets)); writeFileSync(join(c.root, "wake-go"), ""); await done;
		refused(c, LINES.busy, { box: true });
	});
	it("refuses in the order the message path does: text, busy, the chat's own gates, then no context", async () => {
		const sandboxed = start("ids,context-counts", {}, ["--sandbox"]);
		sandboxed.pending = true; await sandboxed.compact("/compact x"); expect(sandboxed.last()?.text, "text first").toBe(LINES.instructions);
		await sandboxed.compact(); expect(sandboxed.last()?.text, "busy before the gates").toBe(LINES.busy); sandboxed.pending = false;
		await sandboxed.compact(); expect(sandboxed.last()?.text, "the sandbox before no context").toBe(LINES.sandbox);
		sandboxed.sm.appendCustomEntry("rbf-agy-dispatch/v1", {}); await sandboxed.compact(); expect(sandboxed.last()?.text, "an old CLI-route chat before the sandbox").toBe(LINES.cli);
		const file = join(realpathSync(mkdtempSync(join(roots!, "compact-settings-"))), "agy.json"); writeFileSync(file, "{}", { mode: 0o600 });
		const c = start("ids,context-counts", { "agy-settings": file }); await c.ready; writeFileSync(file, '{"enableTerminalSandbox":false}', { mode: 0o600 });
		await c.compact(); expect(c.last()?.text, "changed settings before no context").toBe(LINES.settings);
	});
});

describe("pi-21.11 /compact in an AGY chat: the refusal line is built from the reason", () => {
	it("refuses every copy a message is refused with in the same words, ending ` Nothing was compacted.`, and only the unconfirmed stop has its own line", () => {
		const sources = ["rbf-agy.ts", "lib/agy-acp-session.ts", "lib/agy-recovery.ts"].map(f => readFileSync(join(import.meta.dirname, f), "utf8")).join("\n");
		// Every string in the code that says `Your message was not sent.`, written as it is or through a template.
		const texts = [...sources.matchAll(/["`]((?:[^"`\\\n]|\\.)*Your message was not sent\.(?:[^"`\\\n]|\\.)*)["`]/g)].map(m => m[1]!.replace(/\$\{[^}]*\}/g, "x")).filter(t => /^[A-Z]/.test(t) && !t.startsWith("Your message"));
		expect(texts.length, "the scan found the copies").toBeGreaterThan(30);
		for (const text of texts) {
			const line = compactRefusalLine(text);
			expect(line, text).not.toContain("Your message was not sent");
			if (text === AGY_COPY.stopUnknownRefusal) expect(line, text).toBe("AGY stop could not be verified. Nothing was compacted. Restart Pi to go on in this chat.");
			else expect(line, text).toMatch(/ Nothing was compacted\.$/);
		}
		expect(compactRefusalLine(AGY_COPY.stopUnknown)).toBe("AGY stop could not be verified. Nothing was compacted. Restart Pi to go on in this chat.");
		expect(compactRefusalLine(AGY_COPY.stopUnknownRefusal)).toBe("AGY stop could not be verified. Nothing was compacted. Restart Pi to go on in this chat.");
		expect(compactRefusalLine("ENOSPC: no space left on device\n\u001b[31mred"), "an error that is none of Pi-rbf's copies shows as it is, cleaned").toBe("ENOSPC: no space left on device red Nothing was compacted.");
		const withoutPhrase = [...Object.values(AGY_COPY), ...Object.values(ACP_COPY).map(v => typeof v === "function" ? (v as (x: any) => string)(["x"]) : v), ...Object.values(RECOVERY_COPY)].filter(t => !t.includes("Your message was not sent"));
		const answersAndNotices = [AGY_COPY.cold, AGY_COPY.stopUnknown, AGY_COPY.stopUnknownRestart, ACP_COPY.cancelTimeout, ACP_COPY.diverged, ACP_COPY.lost, ACP_COPY.question, ACP_COPY.stopped, ACP_COPY.unsupportedStop("x"), ACP_COPY.wakeGone, ACP_COPY.wakeRefused, ACP_COPY.woke, RECOVERY_COPY.checkpoint];
		expect([...withoutPhrase].sort(), "every copy without the phrase is a notice, widget line, or answer, never thrown before a send").toEqual([...answersAndNotices].sort());
	});
});

const UNVERIFIED = ["Earlier AGY work", AGY_COPY.stopUnknown];
const UNVERIFIED_SEALED = ["Earlier AGY work", AGY_COPY.stopUnknown, AGY_COPY.stopUnknownRestart];
const IT_SAID = (w: string) => `AGY didn't confirm the compaction. It said: "${w}".`;
const OTHER = "AGY didn't confirm the compaction. Your next message goes on in the same chat.";
const OTHER_RESTART = "AGY didn't confirm the compaction, or that AGY stopped. Restart Pi to go on in this chat.";
const afterEachRestore: (() => void)[] = [];
afterEach(() => { for (const f of afterEachRestore.splice(0)) f(); });
/** The next message goes on in the same chat, with `started` AGY children in all, every one but the last closed (`closed` says how many closed their input: a fake that died never does). */
async function goesOn(c: PiChat, first: string, started: number, closed = started - 1) {
	const next = await c.send("Next"); expect(next.error).toBeUndefined();
	expect(c.conversation(), "the same AGY chat").toBe(first); expect(c.calls("session/new")).toHaveLength(1);
	expect(c.children()).toEqual({ started, closed });
	expect(c.prompts().filter(p => p === "/compact"), "no second /compact").toHaveLength(1);
}
describe("pi-21.11 /compact in an AGY chat: ending", { timeout: 40000 }, () => {
	for (const [name, mode] of [["thoughts only", "thought"], ["only a newline", "newline"]] as const)
		it(`ending: ${name} counts as compacted`, async () => {
			const c = start(`ids,context-counts,compact:${mode}`); await c.send("A"); const first = c.conversation();
			await c.compact(); expect(c.last()).toEqual({ text: COMPACTED, kind: "info" }); expect(c.stopNotice()).toBeUndefined();
			await goesOn(c, first, 1);
		});
	it("ending: words are not a confirmation, and show cleaned, on one line, without their last period", async () => {
		const c = start("ids,context-counts,compact:words"); await c.send("A"); const first = c.conversation();
		await c.compact(); expect(c.last()).toEqual({ text: IT_SAID("I can't compact this right now"), kind: "warning" });
		await goesOn(c, first, 1);
		const d = start("ids,context-counts,compact:words-ansi"); await d.send("A");
		await d.compact(); expect(d.last()).toEqual({ text: IT_SAID("No"), kind: "warning" });
		expect(d.compactions(), "the record was written before the send, so the count is unknown").toHaveLength(1); expect(d.footer()).toBe("AGY context: unknown");
	});
	it("ending: AGY refuses it up front, with its reason or without one, and the chat goes on in the same AGY", async () => {
		const c = start("ids,context-counts,compact:refuse"); await c.send("A"); const first = c.conversation();
		await c.compact(); expect(c.last()).toEqual({ text: 'AGY refused the compaction: "Invalid prompt: compaction is not available now". Nothing was compacted.', kind: "warning" });
		expect(c.stopNotice()).toBeUndefined(); await goesOn(c, first, 1);
		const d = start("ids,context-counts,compact:refuse-none"); await d.send("A"); const dFirst = d.conversation();
		await d.compact(); expect(d.last()).toEqual({ text: "AGY refused the compaction. Nothing was compacted.", kind: "warning" }); await goesOn(d, dFirst, 1);
	});
	for (const [name, mode, notice] of [["a tool call", "tool", [ACP_COPY.stopped]], ["max_tokens", "max-tokens", [ACP_COPY.stopped]], ["an error", "error", UNVERIFIED], ["a diverged turn", "diverge", [ACP_COPY.stopped]]] as const)
		it(`ending: ${name} is not confirmed, Pi stops AGY, and the next message reopens the chat`, async () => {
			const c = start(`ids,context-counts,compact:${mode}`); await c.send("A"); const first = c.conversation();
			await c.compact(); expect(c.last(), JSON.stringify(c.stopNotice())).toEqual({ text: OTHER, kind: "warning" });
			expect(c.stopNotice()).toEqual(notice); expect(c.compactions()).toHaveLength(1);
			await goesOn(c, first, 2);
		});
	it("ending: the fake dying is not confirmed either, and the stop is the unverified one", async () => {
		const c = start("ids,context-counts,compact:die"); await c.send("A"); const first = c.conversation();
		await c.compact(); expect(c.last()).toEqual({ text: OTHER, kind: "warning" }); expect(c.stopNotice()).toEqual(UNVERIFIED);
		await goesOn(c, first, 2, 0);
	});
	it("ending: Esc after the send stops AGY, and so does Ctrl+C; the chat goes on in the same AGY", async () => {
		for (const key of ["\x1b", "\x03"]) {
			const c = start("ids,context-counts,compact:hold"); await c.send("A"); const first = c.conversation();
			const done = c.compact(); await vi.waitFor(() => expect(c.prompts()).toContain("/compact")); c.press(key); await done;
			expect(c.last()).toEqual({ text: "AGY stopped the compaction.", kind: "info" }); expect(c.stopNotice()).toBeUndefined();
			await goesOn(c, first, 1);
		}
	});
	it("ending: no answer to Esc in 3 s is not confirmed, and Pi stops AGY", async () => {
		const c = start("ids,context-counts,compact:hold,cancel-timeout"); await c.send("A"); const first = c.conversation();
		const done = c.compact(); await vi.waitFor(() => expect(c.prompts()).toContain("/compact")); c.press(); await done;
		expect(c.last()).toEqual({ text: OTHER, kind: "warning" }); expect(c.stopNotice()).toEqual(UNVERIFIED);
		await goesOn(c, first, 2);
	});
	it("ending: the fake dying when told to stop is not confirmed", async () => {
		const c = start("ids,context-counts,compact:hold,die-on-cancel"); await c.send("A"); const first = c.conversation();
		const done = c.compact(); await vi.waitFor(() => expect(c.prompts()).toContain("/compact")); c.press(); await done;
		expect(c.last()).toEqual({ text: OTHER, kind: "warning" }); await goesOn(c, first, 2, 0);
	});
	it("ending: when the stop can't be confirmed, the restart line shows, and the next message and /compact get the sealed refusal with nothing sent", async () => {
		unverifiedStops();
		const c = start("ids,context-counts,compact:error"); await c.send("A");
		await c.compact(); expect(c.last()).toEqual({ text: OTHER_RESTART, kind: "warning" }); expect(c.stopNotice()).toEqual(UNVERIFIED_SEALED);
		const prompts = c.prompts().length, next = await c.send("Next");
		expect(next.error, "sealed stop refusal").toBe(AGY_COPY.stopUnknownRefusal); expect(c.prompts()).toHaveLength(prompts);
		await c.compact(); expect(c.last()?.text, "and /compact, the stop-unknown restart line").toBe(LINES.stopUnknown);
	});
	it("ending: Esc during the start sends nothing and the next message goes on", async () => {
		const first0 = start("ids,context-counts"); await first0.send("A");
		const c = await first0.restart("ids,context-counts,slow-resume:2500"); const first = first0.conversation();
		const done = c.compact(); await vi.waitFor(() => expect(c.calls("session/resume")).toHaveLength(1)); const pressed = Date.now(); c.press(); await done;
		expect(Date.now() - pressed, "Esc ends the start at once, not when AGY answers").toBeLessThan(1500);
		expect(c.last()).toEqual({ text: "Compaction cancelled. Nothing was sent.", kind: "info" });
		expect(c.prompts().filter(p => p === "/compact")).toEqual([]); expect(c.compactions()).toEqual([]);
		const next = await c.send("Next"); expect(next.error).toBeUndefined(); expect(c.conversation()).toBe(first);
	});
	it("ending: a turn from another extension that arrives during the start gets the busy line, nothing is sent, and the turn runs once", async () => {
		const first0 = start("ids,context-counts"); await first0.send("A");
		const c = await first0.restart("ids,context-counts,slow-resume:2000"); const first = first0.conversation();
		const done = c.compact(); await vi.waitFor(() => expect(c.box).toBeDefined());
		c.idle = false; const turn = c.send("Turn"); await done; c.idle = true;
		expect(c.last()).toEqual({ text: LINES.busy, kind: "warning" });
		expect(c.prompts().filter(p => p === "/compact")).toEqual([]); expect(c.compactions()).toEqual([]);
		const answer = await turn; expect(answer.error).toBeUndefined();
		expect(c.prompts().filter(p => p === "Turn")).toHaveLength(1); expect(c.conversation()).toBe(first);
	});
	it("ending: a message another extension sends while /compact's copy is being made gets the busy line, nothing is sent, the copy closes, and the turn runs once", async () => {
		const c = start("ids,context-counts,fork-hold"); await c.send("A"); await c.send("B"); await c.goTo(c.asked("B"));
		const done = c.compact(); await vi.waitFor(() => expect(c.calls("session/fork")).toHaveLength(1));
		c.idle = false; const turn = c.send("Turn"); await done; c.idle = true;
		expect(c.last()).toEqual({ text: LINES.busy, kind: "warning" });
		expect(c.prompts().filter(p => p === "/compact")).toEqual([]); expect(c.compactions()).toEqual([]);
		const answer = await turn; expect(answer.error).toBeUndefined();
		expect(c.prompts().filter(p => p === "Turn")).toHaveLength(1);
		await vi.waitFor(() => { const k = c.children(); expect(k.started - k.closed, "only the turn's AGY is running").toBe(1); });
	});
	it("ending: the leaf moving to a sibling branch with more messages during the start gives the branch line, stops the AGY, and the next message goes to the new branch", async () => {
		const first = start("ids,context-counts"); await first.send("A"); await first.send("B"); const original = first.answered("B");
		await first.goTo(first.asked("B")); await first.send("S1"); await first.send("S2"); const sibling = first.answered("S2");
		await first.goTo(original);
		const c = await first.restart("ids,context-counts,slow-resume:1500");
		const done = c.compact(); await vi.waitFor(() => expect(c.calls("session/resume")).toHaveLength(1));
		await c.goTo(c.answered("S2")); expect(c.answered("S2").id).toBe(sibling.id); await done;
		expect(c.last()).toEqual({ text: "AGY context for this branch cannot be verified. Nothing was compacted.", kind: "warning" });
		expect(c.prompts().filter(p => p === "/compact")).toEqual([]); expect(c.compactions()).toEqual([]);
		await vi.waitFor(() => { const k = c.children(); expect(k.closed, "every AGY closed").toBe(k.started); });
		const next = await c.send("Next"); expect(next.error).toBeUndefined();
	});
	it("starting: a resume Esc ended leaves no anchor behind, so after /rewind a message whose conversation record can't be saved stops its AGY", async () => {
		const first = start("ids,context-counts"); await first.send("A"); await first.send("B");
		const c = await first.restart("ids,context-counts,slow-resume:2500");
		const stop = new AbortController(), turn = c.send("C", { signal: stop.signal });
		await vi.waitFor(() => expect(c.calls("session/resume")).toHaveLength(1)); stop.abort(); await turn;
		await c.goTo(c.asked("B")); c.failWrite = t => t === "rbf-agy-acp-conversation/v1";
		const bad = await c.send("Next"); c.failWrite = undefined; expect(bad.error).toBeTruthy();
		await vi.waitFor(() => { const k = c.children(); expect(k.closed, "every AGY closed").toBe(k.started); });
	});
	it("ending: an effort change after the AGY resumed and before the send sends nothing, and keeps that AGY for the next message", async () => {
		const first = start("ids,context-counts,no-commands"); await first.send("A", { reasoning: "low" });
		const c = await first.restart();
		const done = c.compact(); await vi.waitFor(() => expect(c.calls("session/resume")).toHaveLength(1)); await sleep(100); // the fake answers resume at once; the command list never comes, so the compaction waits 2 s
		await c.pick("high", "low"); await done;
		expect(c.last()?.kind).toBe("warning"); expect(c.prompts().filter(p => p === "/compact")).toEqual([]); expect(c.compactions()).toEqual([]);
		expect(c.children(), "the resumed AGY still runs").toEqual({ started: 2, closed: 1 }); expect(c.stopNotice()).toBeUndefined();
		const next = await c.send("Next", { reasoning: "high" }); expect(next.error).toBeUndefined(); expect(c.calls("session/resume"), "the same AGY").toHaveLength(1);
		expect(c.children()).toEqual({ started: 2, closed: 1 });
	});
	it("ending: Esc during the command-list wait sends nothing, and keeps the AGY for the next message", async () => {
		const c = start("ids,context-counts,no-commands"); await c.send("A"); const again = await c.restart();
		const done = again.compact(); await vi.waitFor(() => expect(again.calls("session/resume")).toHaveLength(1)); await sleep(50); /* the fake answers resume in a few ms and never sends the command list */ again.press(); await done;
		expect(again.last()).toEqual({ text: "Compaction cancelled. Nothing was sent.", kind: "info" });
		expect(again.prompts().filter(p => p === "/compact")).toEqual([]); expect(again.compactions()).toEqual([]);
		const next = await again.send("Next"); expect(next.error).toBeUndefined(); expect(again.calls("session/resume"), "the one AGY, kept").toHaveLength(1);
	});
	it("ending: the fake dying during the settings step sends nothing, and the next message goes on", async () => {
		const c = start("ids,context-counts"); await c.send("A", { reasoning: "low" });
		const again = await c.restart("ids,context-counts,hold-set,die-once");
		const done = again.compact(); await vi.waitFor(() => expect(again.calls("session/set_config_option").length).toBeGreaterThan(0)); writeFileSync(join(c.root, "release"), ""); await done;
		expect(again.last()?.text).toMatch(/ Nothing was compacted\.$/); expect(again.prompts().filter(p => p === "/compact")).toEqual([]); expect(again.compactions()).toEqual([]);
		const next = await again.send("Next", { reasoning: "low" }); expect(next.error).toBeUndefined();
	});
	it("ending: a conversation record that can't be saved sends nothing and stops the AGY this compaction started", async () => {
		const c = start(); await c.send("A"); await c.send("B"); await c.goTo(c.asked("B")); const first = c.conversation();
		c.failWrite = t => t === "rbf-agy-acp-conversation/v1";
		await c.compact(); expect(c.last()?.kind).toBe("warning"); expect(c.last()?.text).toMatch(/ Nothing was compacted\.$/); expect(c.last()?.text).not.toContain("Your message was not sent");
		expect(c.prompts().filter(p => p === "/compact")).toEqual([]); expect(c.compactions()).toEqual([]);
		c.failWrite = undefined; const next = await c.send("Next"); expect(next.error).toBeUndefined(); expect(c.conversation(), "a copy, since the chat moved").not.toBe(first);
		expect(c.children().closed, "every AGY but the running one is closed").toBe(c.children().started - 1);
	});
	/** /compact with the copy's conversation record failing to save, after an earlier /compact that Esc ended during a slow start (or not, for the control). */
	async function copyThatFailsToRecord(escFirst: boolean) {
		const first = start(); await first.send("A"); await first.send("B");
		const c = await first.restart(escFirst ? "ids,context-counts,slow-resume:2500" : "ids,context-counts");
		if (escFirst) {
			const done = c.compact(); await vi.waitFor(() => expect(c.calls("session/resume")).toHaveLength(1)); c.press(); await done;
			expect(c.last()?.text).toBe("Compaction cancelled. Nothing was sent.");
		}
		await c.goTo(c.asked("B")); c.failWrite = t => t === "rbf-agy-acp-conversation/v1";
		await c.compact(); c.failWrite = undefined;
		return c;
	}
	for (const escFirst of [true, false])
		it(`ending: a copy that /compact started and failed to record is stopped${escFirst ? ", also after an earlier /compact ended by Esc during its start" : ""}, and the chat goes on after a restart`, async () => {
			const c = await copyThatFailsToRecord(escFirst);
			expect(c.last()?.text).toMatch(/ Nothing was compacted\.$/);
			await vi.waitFor(() => expect(c.children().closed, "every AGY but none running is closed").toBe(c.children().started));
			const again = await c.restart("ids,context-counts"); const next = await again.send("Next"); expect(next.error).toBeUndefined();
		});
	it("ending: a compaction record that can't be saved sends nothing and keeps the count and the AGY", async () => {
		const c = start(); await c.send("A"); const first = c.conversation(), footer = c.footer();
		c.failWrite = t => t === "pi-rbf-agy-compaction/v1";
		await c.compact(); expect(c.last()?.kind).toBe("warning"); expect(c.last()?.text).toMatch(/ Nothing was compacted\.$/); expect(c.last()?.text).not.toContain("Your message was not sent");
		expect(c.prompts().filter(p => p === "/compact")).toEqual([]); expect(c.compactions()).toEqual([]); expect(c.footer(), "the count stays").toBe(footer);
		c.failWrite = undefined; const next = await c.send("Next"); expect(next.error).toBeUndefined(); expect(c.conversation()).toBe(first); expect(c.children()).toEqual({ started: 1, closed: 0 });
	});
});

describe("pi-21.11 /compact in an AGY chat: waits and closing", { timeout: 40000 }, () => {
	const release = (c: PiChat) => writeFileSync(join(c.root, "release"), "");
	/** A compaction held open at the fake, with a turn started meanwhile the way `pi.sendUserMessage` would start it. */
	async function holdAndStart(acp: string, text = "Turn") {
		const c = start(acp); await c.send("A");
		const done = c.compact(); await vi.waitFor(() => expect(c.prompts()).toContain("/compact"));
		const turn = c.send(text); await sleep(150);
		expect(c.prompts(), "nothing reached AGY while the compaction runs").toEqual(["A", "/compact"]);
		return { c, done, turn };
	}
	it("waits: a turn started during a compaction waits, then runs once in the same chat", async () => {
		const { c, done, turn } = await holdAndStart("ids,context-counts,compact:hold"); const first = c.conversation();
		release(c); await done; const answer = await turn;
		expect(answer.error).toBeUndefined(); expect(c.last()).toEqual({ text: COMPACTED, kind: "info" });
		expect(c.prompts(), "once, after the compaction").toEqual(["A", "/compact", "Turn"]); expect(c.conversation()).toBe(first); expect(c.children()).toEqual({ started: 1, closed: 0 });
		expect(c.footer(), "the count of the turn that followed the compaction").not.toBe("AGY context: unknown");
	});
	it("waits: after a compaction where the fake died and the stop was confirmed, the turn runs once in a new AGY on the same chat", async () => {
		const { c, done, turn } = await holdAndStart("ids,context-counts,compact:hold-die"); const first = c.conversation();
		release(c); await done; const answer = await turn;
		expect(c.last()).toEqual({ text: OTHER, kind: "warning" }); expect(answer.error).toBeUndefined();
		expect(c.prompts().filter(p => p === "Turn")).toHaveLength(1); expect(c.conversation()).toBe(first); expect(c.children().started).toBe(2);
	});
	it("waits: after a stop Pi couldn't confirm, the turn gets the sealed refusal and nothing reaches AGY", async () => {
		unverifiedStops();
		const { c, done, turn } = await holdAndStart("ids,context-counts,compact:hold-die");
		release(c); await done; const answer = await turn;
		expect(c.last()).toEqual({ text: OTHER_RESTART, kind: "warning" }); expect(answer.error).toBe(AGY_COPY.stopUnknownRefusal);
		expect(c.prompts().filter(p => p === "Turn")).toEqual([]);
	});
	it("waits: Esc on the waiting turn ends it at once, with nothing sent, and the compaction goes on", async () => {
		const c = start("ids,context-counts,compact:hold"); await c.send("A");
		const done = c.compact(); await vi.waitFor(() => expect(c.prompts()).toContain("/compact"));
		const stop = new AbortController(), turn = c.send("Turn", { signal: stop.signal }); await sleep(100); stop.abort();
		const answer = await turn; expect(answer.error).toBe("AGY request cancelled before input. Your message was not sent."); expect(c.prompts()).toEqual(["A", "/compact"]);
		release(c); await done; expect(c.last()).toEqual({ text: COMPACTED, kind: "info" });
	});
	it("waits: a turn that waited through a closed session is refused, and starts no second AGY", async () => {
		const c = start("ids,context-counts,compact:hold"); await c.send("A");
		const done = c.compact(); await vi.waitFor(() => expect(c.prompts()).toContain("/compact"));
		const turn = c.send("Turn"); await sleep(100); await c.quit(); await done;
		const answer = await turn;
		expect(answer.error).toBe(AGY_COPY.branch); expect(c.prompts(), "nothing reached AGY after the close").toEqual(["A", "/compact"]); expect(c.children().started, "no second AGY").toBe(1);
	});
	it("closing: Pi quitting during a compaction says nothing, and the chat reopens with its count unknown", async () => {
		const c = start("ids,context-counts,compact:hold"); await c.send("A"); const first = c.conversation();
		const done = c.compact(); await vi.waitFor(() => expect(c.prompts()).toContain("/compact"));
		const shown = c.notices.length; await c.quit(); await done;
		expect(c.notices.length, "no line").toBe(shown); expect(c.compactions()).toHaveLength(1);
		const again = await c.restart(); await again.ready; expect(again.footer()).toBe("AGY context: unknown");
		const next = await again.send("Next"); expect(next.error).toBeUndefined(); expect(again.conversation()).toBe(first);
		expect(again.agyHolds()).toEqual(["A", "/compact", "Next"]);
	});
});

