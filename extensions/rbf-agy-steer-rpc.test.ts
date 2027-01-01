// pi-21.15.1 and pi-21.15.2 in real Pi 1.9.1, driven in RPC mode, with the fake ACP server behind agy-host-shim.cjs (A21.15-1 to -5, -7 to -14 and -18). RPC mode is the only way to run Pi 1.9.1 here (the terminal suite is `#pi-70`), so the loader
// hands the provider a ctx whose `mode` is "tui". Both keys go through RPC's `prompt` command with `streamingBehavior` ("steer" is Enter, "followUp" is Alt+Enter), as the terminal sends them; RPC's own `steer` and
// `follow_up` commands skip a check the terminal makes. `abort` is Esc.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pngBytes } from "./test-support/agy-test-images.js";

const ROOT = resolve(import.meta.dirname, ".."), HOST = join(homedir(), "Library/pnpm/bin/pi");
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const lines = (file: string) => readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));

/** A private Pi profile (agent dir and HOME), session folder, working folder and offline root for one scenario. */
function profile(name: string) {
	const base = process.env.PI214_TEST_ROOT; if (!base) throw new Error("Resolved test root required");
	mkdirSync(base, { recursive: true });
	const root = mkdtempSync(join(base, `${name}-`)), agent = join(root, "agent"), home = join(root, "home"), sessions = join(root, "sessions"), cwd = join(root, "workspace");
	for (const dir of [agent, home, sessions, cwd]) mkdirSync(dir);
	writeFileSync(join(agent, "settings.json"), JSON.stringify({ defaultThinkingLevel: "low", theme: "dark" }));
	const acp = () => existsSync(join(root, "acp.jsonl")) ? lines(join(root, "acp.jsonl")) : [];
	const prompts = () => acp().filter(r => r.in?.method === "session/prompt").map(r => r.in.params.prompt[0].text as string);
	const sessionFile = () => join(sessions, readdirSync(sessions).find(x => x.endsWith(".jsonl"))!);
	return { root, agent, home, sessions, cwd, acp, prompts, sessionFile };
}
type Profile = ReturnType<typeof profile>;

const running: Pi[] = [], pasted: string[] = [];
afterEach(async () => {
	await Promise.all(running.splice(0).map(pi => pi.close()));
	for (const file of pasted.splice(0)) rmSync(file, { force: true });
});

/** One `pi --mode rpc` process: commands out, responses and events in. Every record is kept with the time it arrived. */
class Pi {
	readonly events: { t: number; e: any }[] = [];
	private child: ChildProcessWithoutNullStreams;
	private buf = "";
	private next = 1;
	private pending = new Map<string, (response: any) => void>();
	stderr = "";
	constructor(p: Profile, env: Record<string, string> = {}, session?: string, extra: string[] = []) {
		const flags = ["--no-extensions", "--no-mcp", "--no-skills", "--no-context-files", "--no-prompt-templates", "--no-builtin-tools", ...extra];
		this.child = spawn(HOST, ["--mode", "rpc", ...flags, "-e", join(ROOT, "extensions/test-support/rbf-agy-steer-rpc-extension.ts"), "--session-dir", p.sessions, ...(session ? ["--session", session] : [])], {
			cwd: p.cwd, env: { ...process.env, PI_CODING_AGENT_DIR: p.agent, HOME: p.home, PI_TELEMETRY: "0", PI213_OFFLINE_ROOT: p.root, PI214_OFFLINE_ROOT: p.root, ...env },
		});
		this.child.stdout.on("data", d => {
			this.buf += d;
			let i: number;
			while ((i = this.buf.indexOf("\n")) >= 0) {
				const line = this.buf.slice(0, i).replace(/\r$/, ""); this.buf = this.buf.slice(i + 1);
				if (!line) continue;
				const record = JSON.parse(line);
				if (record.type === "response" && record.id && this.pending.has(record.id)) { this.pending.get(record.id)!(record); this.pending.delete(record.id); }
				else this.events.push({ t: Date.now(), e: record });
			}
		});
		this.child.stderr.on("data", d => { this.stderr += d; });
		running.push(this);
	}
	/** Sends a command and resolves with its response. A message Pi holds answers late, so a caller that must not wait uses `fire`. */
	send(command: object, timeoutMs = 60000): Promise<any> {
		const id = String(this.next++);
		return new Promise((resolveResponse, reject) => {
			const timer = setTimeout(() => reject(new Error(`no response to ${JSON.stringify(command)}\n${this.stderr}`)), timeoutMs);
			this.pending.set(id, r => { clearTimeout(timer); resolveResponse(r); });
			this.child.stdin.write(JSON.stringify({ id, ...command }) + "\n");
		});
	}
	fire(command: object) { void this.send(command).catch(() => { }); }
	async waitFor(match: (e: any) => boolean, timeoutMs = 30000, from = 0) {
		const until = Date.now() + timeoutMs;
		for (;;) {
			const found = this.events.slice(from).find(x => match(x.e));
			if (found) return found;
			if (Date.now() > until) throw new Error(`timed out waiting for an event\n${this.stderr}\n${this.events.slice(-40).map(x => x.e.type + (x.e.method ? ":" + x.e.method : "") + (x.e.message?.role ? ":" + x.e.message.role : "")).join(" ")}`);
			await sleep(10);
		}
	}
	/** Resolves once `n` runs have settled in all. */
	async settled(n: number, timeoutMs = 60000) {
		const until = Date.now() + timeoutMs;
		while (this.events.filter(x => x.e.type === "agent_settled").length < n) {
			if (Date.now() > until) throw new Error(`timed out waiting for run ${n} to settle\n${this.stderr}\n${this.events.slice(-40).map(x => x.e.type + (x.e.method ? ":" + x.e.method : "") + (x.e.message?.role ? ":" + x.e.message.role : "")).join(" ")}`);
			await sleep(10);
		}
	}
	async ready() {
		await this.waitFor(x => x.method === "notify" && x.message === "ACP_READY_startup");
		const until = Date.now() + 30000;
		for (;;) {
			const set = await this.send({ type: "set_model", provider: "agy-harness", modelId: "gemini-3.8-flash" });
			if (set.success) return;
			if (Date.now() > until) throw new Error("set_model failed: " + JSON.stringify(set));
			await sleep(200);
		}
	}
	async close() {
		if (this.child.exitCode !== null) return;
		this.child.stdin.end();
		await Promise.race([new Promise(r => this.child.once("exit", r)), sleep(8000).then(() => this.child.kill("SIGKILL"))]);
	}
}
const started = (e: any) => e.type === "message_update" && e.assistantMessageEvent?.type === "text_delta" && String(e.assistantMessageEvent.delta).includes("STARTED");
/** A clipboard picture the image extension accepts (a `pi-clipboard-*.png` in the temp folder), of this size. */
function picture(width: number, height: number) {
	const file = join(tmpdir(), `pi-clipboard-${randomUUID()}.png`);
	writeFileSync(file, pngBytes(width, height, true));
	pasted.push(file);
	return file;
}
/** Tom pastes a picture into the simulated editor: the chip it got. */
async function paste(pi: Pi, file: string) {
	const from = pi.events.length;
	await pi.send({ type: "prompt", message: `/paste-image ${file}` });
	const notice = await pi.waitFor(x => x.method === "notify" && String(x.message).startsWith("PASTED "), 10000, from);
	return String(notice.e.message).slice("PASTED ".length);
}
/** The sizes of the images a prompt with this text carried to the fake, in order. */
const imagesOf = (p: Profile, text: string) => p.acp().filter(r => r.in?.method === "session/prompt" && r.in.params.prompt[0].text === text).flatMap(r => r.in.params.prompt.slice(1).map((b: any) => `${b.width}x${b.height}`));
/** Waits until a prompt with this text has reached the fake. */
async function reached(p: Profile, text: string, timeoutMs = 30000) {
	const until = Date.now() + timeoutMs;
	while (!p.prompts().includes(text)) { if (Date.now() > until) throw new Error(`"${text}" never reached AGY: ${JSON.stringify(p.prompts())}`); await sleep(10); }
}
/** Waits until Pi has no run going and nothing queued, on three looks in a row. */
async function quiet(pi: Pi) {
	for (let calm = 0; calm < 3; await sleep(100)) {
		const state = (await pi.send({ type: "get_state" })).data;
		calm = state.isStreaming || state.pendingMessageCount ? 0 : calm + 1;
	}
}
/** What the saved chat holds, in order, for the records and messages the scenarios read. */
function saved(p: Profile) {
	const entries = lines(p.sessionFile());
	return entries.flatMap(e => e.type === "message" && e.message.role === "user" ? ["user"] : e.type === "message" && e.message.role === "assistant" ? [e.message.stopReason === "stop" ? "answer" : `answer:${e.message.stopReason}`]
		: e.customType === "rbf-agy-acp-dispatch/v1" ? ["dispatch"] : e.customType === "rbf-agy-acp-completion/v1" ? ["completion"] : e.customType === "rbf-agy-acp-refusal/v1" ? ["refusal"] : []);
}
const index = (rows: any[], match: (row: any) => boolean) => rows.findIndex(match);

describe("pi-21.15.1 in real Pi (RPC), with the fake ACP server", () => {
	it("A21.15-1: Enter typed just before the turn ends is sent as its own turn, after the first turn's completion is saved", async () => {
		const p = profile("steer-1"), pi = new Pi(p);
		await pi.ready();
		pi.fire({ type: "prompt", message: "[steer-background] First" });
		const start = await pi.waitFor(x => started(x));
		await sleep(Math.max(0, start.t + 4800 - Date.now())); // the fake's `steer-background` ends its turn 5 s after STARTED (agy-acp-fake.cjs); 4.8 s and the 4500 ms check below depend on that
		pi.fire({ type: "prompt", message: "Second question", streamingBehavior: "steer" });
		await pi.settled(1);
		expect(saved(p)).toEqual(["user", "dispatch", "answer", "completion", "user", "dispatch", "answer", "completion"]);
		expect(p.prompts()).toEqual(["[steer-background] First", "Second question"]);
	}, 90000);

	it("A21.15-2: Alt+Enter waits for AGY's background work to end, and an Enter message typed after it goes first", async () => {
		const p = profile("steer-2"), pi = new Pi(p);
		await pi.ready();
		pi.fire({ type: "prompt", message: "[steer-background] First" });
		const start = await pi.waitFor(x => started(x));
		await sleep(1000);
		pi.fire({ type: "prompt", message: "Follow-up B", streamingBehavior: "followUp" });
		await sleep(300);
		pi.fire({ type: "prompt", message: "Steer C", streamingBehavior: "steer" });
		await pi.settled(1);
		expect(p.prompts()).toEqual(["[steer-background] First", "Steer C", "Follow-up B"]);
		// The 4500 ms depends on the fake's 5 s turn in `steer-background` (agy-acp-fake.cjs). The Enter message reached AGY mid-turn (pi-21.15.2); the Alt+Enter one left Pi only after AGY's 5 s were up (the dispatch
		// record is written just before its prompt is sent), and after the reply that ended AGY's turn.
		const dispatches = lines(p.sessionFile()).filter(e => e.customType === "rbf-agy-acp-dispatch/v1");
		expect(Date.parse(dispatches[1].timestamp) - start.t, "Enter went mid-turn").toBeLessThan(4500);
		expect(Date.parse(dispatches[2].timestamp) - start.t).toBeGreaterThanOrEqual(4500);
		expect(replyTo(p, "Steer C"), "Alt+Enter went out after the reply that ended AGY's turn").toBeLessThan(promptAt(p, "Follow-up B"));
		expect(saved(p)).toEqual(["user", "dispatch", "answer", "completion", "user", "dispatch", "answer", "completion", "user", "dispatch", "answer", "completion"]);
	}, 90000);

	// Two messages typed within a moment: Pi joins a steer typed while a run is starting into the run's first provider call, and the provider sends only the last user message. The hook holds the second until the first has gone out.
	it.each([
		["a hook that takes 300 ms", 300, true],
		["a hook that takes 3 s", 3000, true],
		["no AGY process yet", 300, false],
	])("A21.15-3: A from idle, then B with Enter 50 ms later, reach AGY one by one, with %s, and the chat resumes", async (_name, delay, warm) => {
		const p = profile("steer-3"), pi = new Pi(p, { PI2115_START_DELAY_MS: String(delay) });
		await pi.ready();
		if (warm) { await pi.send({ type: "prompt", message: "Warm up" }); await quiet(pi); }
		pi.fire({ type: "prompt", message: "A from idle" });
		await sleep(50);
		pi.fire({ type: "prompt", message: "B typed with Enter", streamingBehavior: "steer" });
		await reached(p, "B typed with Enter");
		await quiet(pi);
		expect(p.prompts()).toEqual([...(warm ? ["Warm up"] : []), "A from idle", "B typed with Enter"]);
		expect(saved(p)).toEqual([...(warm ? ["user", "dispatch", "answer", "completion"] : []), "user", "dispatch", "answer", "completion", "user", "dispatch", "answer", "completion"]);
		await pi.close();
		const reopened = new Pi(p, {}, p.sessionFile());
		await reopened.ready();
		await reopened.send({ type: "prompt", message: "After restart" });
		await reopened.settled(1);
		expect(p.prompts().at(-1)).toBe("After restart");
		expect(saved(p).at(-4)).toBe("user");
		expect(saved(p).slice(-3)).toEqual(["dispatch", "answer", "completion"]);
		expect(p.acp().filter(r => r.in?.method === "session/resume")).toHaveLength(1);
	}, 120000);

	it("A21.15-3: Esc during a turn AGY takes 1.8 s to stop: B typed 0.2 s after Esc goes out as its own turn once AGY has stopped, and C typed 50 ms after B goes out after it", async () => {
		const p = profile("steer-3-esc"), pi = new Pi(p);
		await pi.ready();
		pi.fire({ type: "prompt", message: "[steer-cancel] A" });
		await pi.waitFor(x => started(x));
		pi.fire({ type: "abort" });
		await sleep(200);
		pi.fire({ type: "prompt", message: "B after Esc", streamingBehavior: "steer" });
		await reached(p, "B after Esc");
		await sleep(50);
		pi.fire({ type: "prompt", message: "C after B", streamingBehavior: "steer" });
		await reached(p, "C after B");
		await quiet(pi);
		expect(p.prompts()).toEqual(["[steer-cancel] A", "B after Esc", "C after B"]);
		const rows = p.acp(), at = (text: string) => index(rows, r => r.in?.params?.prompt?.[0]?.text === text);
		expect(index(rows, r => r.out?.result?.stopReason === "cancelled"), "B went out only after AGY had stopped").toBeLessThan(at("B after Esc"));
		const bReply = index(rows, r => r.out?.id === rows[at("B after Esc")].in.id && r.out.result?.stopReason === "end_turn");
		expect(bReply, "C went out after B's reply, as its own turn").toBeLessThan(at("C after B"));
		expect((await pi.send({ type: "get_state" })).data.pendingMessageCount, "nothing stays queued").toBe(0);
	}, 90000);

	it("A21.15-3: Esc with B typed before it and still held puts B back in the editor, and nothing is sent for it", async () => {
		const p = profile("steer-3-held"), pi = new Pi(p, { PI2115_START_DELAY_MS: "3000" });
		await pi.ready();
		pi.fire({ type: "prompt", message: "A from idle" });
		await sleep(300);
		pi.fire({ type: "prompt", message: "B held", streamingBehavior: "steer" }); // Pi is still starting A's run: B is held
		await sleep(300);
		pi.fire({ type: "abort" });
		await pi.waitFor(x => x.method === "set_editor_text" && x.text === "B held", 15000);
		await quiet(pi);
		expect(p.prompts().filter(text => text.includes("B held"))).toEqual([]);
		expect((await pi.send({ type: "get_state" })).data.pendingMessageCount).toBe(0);
	}, 90000);

	it("A21.15-3: C typed with no key marker, as the terminal sends it when Pi is idle, while B's run is starting, gets no error and goes out after B, on its own (mid-turn since pi-21.15.2: A21.15-18)", async () => {
		const p = profile("steer-3-plain"), pi = new Pi(p, { PI2115_START_DELAY_MS: "1000" });
		await pi.ready();
		pi.fire({ type: "prompt", message: "[steer-cancel] A" });
		await pi.waitFor(x => started(x));
		pi.fire({ type: "abort" });
		await sleep(200);
		pi.fire({ type: "prompt", message: "[steer-background] B", streamingBehavior: "steer" });
		await pi.settled(1); // A has stopped: Pi is idle until B's run starts
		const c = await pi.send({ type: "prompt", message: "C typed idle" }); // no streamingBehavior
		expect(c, "no `Agent is already processing`").toMatchObject({ success: true });
		await reached(p, "C typed idle");
		await quiet(pi);
		expect(p.prompts()).toEqual(["[steer-cancel] A", "[steer-background] B", "C typed idle"]);
		expect(saved(p).filter(row => row === "user"), "C was sent once").toHaveLength(3);
	}, 90000);

	it("A21.15-3: B and C typed while AGY is stopping, then Esc again while B's run is starting: C is back in the editor and never reaches AGY", async () => {
		const p = profile("steer-3-twice"), pi = new Pi(p, { PI2115_START_DELAY_MS: "1500" });
		await pi.ready();
		pi.fire({ type: "prompt", message: "[steer-cancel] A" });
		await pi.waitFor(x => started(x));
		pi.fire({ type: "abort" });
		await sleep(200);
		pi.fire({ type: "prompt", message: "B typed", streamingBehavior: "steer" });
		await sleep(50);
		pi.fire({ type: "prompt", message: "C typed", streamingBehavior: "steer" });
		await pi.settled(1); // A has stopped; B's run is about to start
		await sleep(500);
		pi.fire({ type: "abort" });
		await pi.waitFor(x => x.method === "set_editor_text" && x.text === "C typed", 15000);
		await quiet(pi);
		expect(p.prompts().filter(text => text.includes("C typed"))).toEqual([]);
	}, 90000);

	it.each(["/new", "quit"])("A21.15-3: Esc, B typed while AGY is stopping, then %s: B is not written into the old chat", async how => {
		const p = profile("steer-3-leave"), pi = new Pi(p);
		await pi.ready();
		pi.fire({ type: "prompt", message: "[steer-cancel] A" });
		await pi.waitFor(x => started(x));
		const file = p.sessionFile();
		pi.fire({ type: "abort" });
		await sleep(200);
		pi.fire({ type: "prompt", message: "B", streamingBehavior: "steer" });
		await sleep(200);
		if (how === "/new") {
			await pi.send({ type: "new_session" });
			expect(pi.events.some(x => x.e.method === "set_editor_text" && x.e.text === "B"), "B is back in the editor").toBe(true);
			await sleep(1000);
		}
		else await pi.close();
		expect(lines(file).filter(e => e.type === "message" && e.message.role === "user")).toHaveLength(1);
		expect(p.prompts()).toEqual(["[steer-cancel] A"]);
	}, 60000);

	const back = (pi: Pi) => pi.events.some(x => x.e.method === "set_editor_text" && x.e.text === "B");
	it.each(["fork", "clone"])("A21.15-3: Esc, B typed while AGY is stopping, then /%s: it is refused once, B is back in the editor, and the next try works", async how => {
		const p = profile("steer-3-fork"), pi = new Pi(p);
		await pi.ready();
		pi.fire({ type: "prompt", message: "[steer-cancel] A" });
		await pi.waitFor(x => started(x));
		pi.fire({ type: "abort" });
		await sleep(200);
		pi.fire({ type: "prompt", message: "B", streamingBehavior: "steer" });
		await sleep(200);
		const entryId = (await pi.send({ type: "get_fork_messages" })).data.messages[0].entryId, leave = { type: how, entryId };
		expect((await pi.send(leave)).data.cancelled).toBe(true);
		expect(back(pi)).toBe(true);
		await pi.settled(1);
		await quiet(pi);
		expect((await pi.send(leave)).data.cancelled).toBe(false);
		expect(p.prompts()).toEqual(["[steer-cancel] A"]);
	}, 60000);

	it("A21.15-3: Esc, /new, and B arriving as Pi leaves: B is not written into the old chat", async () => {
		const p = profile("steer-3-late"), pi = new Pi(p);
		await pi.ready();
		pi.fire({ type: "prompt", message: "[steer-cancel] A" });
		await pi.waitFor(x => started(x));
		const file = p.sessionFile();
		pi.fire({ type: "abort" });
		await sleep(200);
		const left = pi.send({ type: "new_session" });
		pi.fire({ type: "prompt", message: "B", streamingBehavior: "steer" });
		await left;
		await sleep(1000);
		expect(lines(file).filter(e => e.type === "message" && e.message.role === "user")).toHaveLength(1);
		expect(back(pi)).toBe(true);
	}, 60000);

	it("A21.15-3: B still held when Pi reloads is back in the editor", async () => {
		const p = profile("steer-3-reload"), pi = new Pi(p, { PI2115_SLOW_SETTLED_MS: "1500" });
		await pi.ready();
		pi.fire({ type: "prompt", message: "[steer-cancel] A" });
		await pi.waitFor(x => started(x));
		pi.fire({ type: "abort" });
		await sleep(200);
		pi.fire({ type: "prompt", message: "B", streamingBehavior: "steer" });
		await sleep(2300); // AGY took 1.8 s to stop, and the slow handler is running
		await pi.send({ type: "prompt", message: "/reload-now" });
		await sleep(1500);
		expect(back(pi)).toBe(true);
		expect(p.prompts()).toEqual(["[steer-cancel] A"]);
	}, 60000);

	it("A21.15-3: B typed before Esc goes back to the editor, though another extension is slow over the run's end", async () => {
		const p = profile("steer-3-slow-end"), pi = new Pi(p, { PI2115_START_DELAY_MS: "600", PI2115_SLOW_SETTLED_MS: "400" });
		await pi.ready();
		pi.fire({ type: "prompt", message: "A" });
		await sleep(150);
		pi.fire({ type: "prompt", message: "B", streamingBehavior: "steer" });
		await sleep(150);
		pi.fire({ type: "abort" });
		await pi.settled(1);
		await quiet(pi);
		expect(pi.events.some(x => x.e.method === "set_editor_text" && x.e.text === "B")).toBe(true);
		expect(p.prompts()).toEqual([]);
	}, 60000);

	it("A21.15-3: AGY refuses A, and C is typed as queued B starts: B and C both reach AGY, each on its own", async () => {
		const p = profile("steer-3-refused"), pi = new Pi(p, { PI2115_SLOW_AGENT_START_MS: "400" });
		await pi.ready();
		pi.fire({ type: "prompt", message: "[invalid-slow] A" });
		await reached(p, "[invalid-slow] A");
		await sleep(200);
		pi.fire({ type: "prompt", message: "B", streamingBehavior: "followUp" });
		await pi.waitFor(x => x.type === "agent_end");
		await sleep(120);
		pi.fire({ type: "prompt", message: "C", streamingBehavior: "steer" });
		await reached(p, "C");
		await quiet(pi);
		expect(p.prompts()).toEqual(["[invalid-slow] A", "B", "C"]);
	}, 60000);

	it("A21.15-3: B and C typed while AGY is stopping, with a slow input handler after the provider's: C waits for B's provider call, and both reach AGY, each on its own", async () => {
		const p = profile("steer-3-slow-input"), pi = new Pi(p, { PI2115_SLOW_INPUT_MS: "800", PI2115_START_DELAY_MS: "600" });
		await pi.ready();
		pi.fire({ type: "prompt", message: "[steer-cancel] A" });
		await pi.waitFor(x => started(x));
		pi.fire({ type: "abort" });
		await sleep(200);
		const b = pi.send({ type: "prompt", message: "B typed", streamingBehavior: "steer" }), c = pi.send({ type: "prompt", message: "C typed", streamingBehavior: "steer" });
		expect([(await b).success, (await c).success], "neither is refused").toEqual([true, true]);
		await reached(p, "C typed");
		await quiet(pi);
		expect(p.prompts()).toEqual(["[steer-cancel] A", "B typed", "C typed"]);
	}, 90000);

	describe("with rbf-image-short-text.ts loaded after the provider, as in the real folder", () => {
		const imageEnv = (extra: Record<string, string> = {}) => ({ PI2115_IMAGES: "1", ...extra });

		it("A21.15-3: two messages held together, each with its own pasted image, reach AGY each with its own image", async () => {
			const p = profile("steer-3-img-two"), pi = new Pi(p, imageEnv({ PI2115_START_DELAY_MS: "1500" }));
			await pi.ready();
			pi.fire({ type: "prompt", message: "A from idle" });
			await sleep(300); // A's run is starting: B and C are held
			expect(await paste(pi, picture(40, 30))).toBe("[Image #1]");
			await pi.send({ type: "prompt", message: "/editor-clear" });
			pi.fire({ type: "prompt", message: "B with [Image #1]", streamingBehavior: "steer" });
			await sleep(100);
			expect(await paste(pi, picture(50, 20)), "a new paste skips the number a held message uses").toBe("[Image #2]");
			await pi.send({ type: "prompt", message: "/editor-clear" });
			pi.fire({ type: "prompt", message: "C with [Image #2]", streamingBehavior: "steer" });
			await reached(p, "C with [Image #2]");
			await quiet(pi);
			expect(imagesOf(p, "B with [Image #1]")).toEqual(["40x30"]);
			expect(imagesOf(p, "C with [Image #2]")).toEqual(["50x20"]);
			expect(imagesOf(p, "A from idle")).toEqual([]);
		}, 90000);

		it("A21.15-3: Esc, then a message with a pasted image typed while AGY is stopping, reaches AGY with its image", async () => {
			const p = profile("steer-3-img-esc"), pi = new Pi(p, imageEnv());
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-cancel] A" });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "abort" });
			await sleep(200);
			await paste(pi, picture(40, 30));
			await pi.send({ type: "prompt", message: "/editor-clear" });
			pi.fire({ type: "prompt", message: "B with [Image #1]", streamingBehavior: "steer" });
			await reached(p, "B with [Image #1]");
			await quiet(pi);
			expect(imagesOf(p, "B with [Image #1]")).toEqual(["40x30"]);
		}, 90000);

		it("A21.15-3: Esc gives a held message with a pasted image back, and sending it again carries the image", async () => {
			const p = profile("steer-3-img-back"), pi = new Pi(p, imageEnv({ PI2115_START_DELAY_MS: "3000" }));
			await pi.ready();
			pi.fire({ type: "prompt", message: "A from idle" });
			await sleep(300);
			await paste(pi, picture(40, 30));
			await pi.send({ type: "prompt", message: "/editor-clear" });
			pi.fire({ type: "prompt", message: "B with [Image #1]", streamingBehavior: "steer" });
			await sleep(300);
			pi.fire({ type: "abort" });
			await pi.waitFor(x => x.method === "set_editor_text" && x.text === "B with [Image #1]", 15000);
			await quiet(pi);
			await pi.send({ type: "prompt", message: "/editor-clear" }); // Tom presses Enter on the text he got back
			await pi.send({ type: "prompt", message: "B with [Image #1]" });
			await reached(p, "B with [Image #1]");
			await quiet(pi);
			expect(imagesOf(p, "B with [Image #1]")).toEqual(["40x30"]);
		}, 90000);

		it("A21.15-3: a message with a pasted image goes out, Esc stops AGY, and the same text sent again carries its image again", async () => {
			const p = profile("steer-3-img-again"), pi = new Pi(p, imageEnv()), text = "[steer-background] B with [Image #1]";
			await pi.ready();
			await paste(pi, picture(40, 30));
			await pi.send({ type: "prompt", message: "/editor-clear" });
			pi.fire({ type: "prompt", message: text });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "abort" });
			await pi.settled(1);
			await quiet(pi);
			pi.fire({ type: "prompt", message: text });
			const until = Date.now() + 30000;
			while (p.prompts().filter(t => t === text).length < 2) { if (Date.now() > until) throw new Error(`the text never reached AGY twice: ${JSON.stringify(p.prompts())}`); await sleep(10); }
			expect(imagesOf(p, text), "both sends carried the image").toEqual(["40x30", "40x30"]);
			pi.fire({ type: "abort" });
			await pi.settled(2);
		}, 90000);

		it("A21.15-3: an image message sent with Enter while AGY works, then taken back by Esc (the queue goes to the editor as text) and sent again, carries its image", async () => {
			const p = profile("steer-3-img-queue"), pi = new Pi(p, imageEnv());
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-background] A" });
			await pi.waitFor(x => started(x));
			await paste(pi, picture(40, 30));
			await pi.send({ type: "prompt", message: "/editor-clear" });
			await pi.send({ type: "prompt", message: "B with [Image #1]", streamingBehavior: "steer" });
			const queue = (await pi.send({ type: "clear_queue" })).data; // what Esc does in the terminal: Pi gives back the text only
			expect(queue.steering, "Pi queued B and gives back its text").toEqual(["B with [Image #1]"]);
			await pi.send({ type: "prompt", message: `/editor-set ${queue.steering.join("\n")}` });
			expect(await paste(pi, picture(50, 20)), "a new paste skips the number the queued message used").toBe("[Image #2]");
			pi.fire({ type: "abort" });
			await pi.settled(1);
			await pi.send({ type: "prompt", message: "/editor-clear" });
			await pi.send({ type: "prompt", message: "B with [Image #1]" });
			await reached(p, "B with [Image #1]");
			await quiet(pi);
			expect(imagesOf(p, "B with [Image #1]")).toEqual(["40x30"]);
		}, 90000);

		it("A21.15-3: an image pasted while AGY works and sent after its turn ends goes along", async () => {
			const p = profile("steer-3-img-during"), pi = new Pi(p, imageEnv());
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-background] A" });
			await pi.waitFor(x => started(x));
			await paste(pi, picture(40, 30)); // stays in the editor through the turn's end
			await pi.settled(1);
			await pi.send({ type: "prompt", message: "/editor-clear" });
			await pi.send({ type: "prompt", message: "B with [Image #1]" });
			await reached(p, "B with [Image #1]");
			await quiet(pi);
			expect(imagesOf(p, "B with [Image #1]")).toEqual(["40x30"]);
		}, 90000);
	});
});

/** The assistant messages of the saved chat, in order: what each showed and how it ended. */
const answers = (p: Profile) => lines(p.sessionFile()).filter(e => e.type === "message" && e.message.role === "assistant").map(e => ({ text: e.message.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join(""), stop: e.message.stopReason as string, error: e.message.errorMessage as string | undefined, model: e.message.model as string, usage: e.message.usage }));
/** Every row the fake wrote for a frame it sent, as the update it carried or the request or reply it was. */
const outs = (p: Profile) => p.acp().filter(r => r.out).map(r => r.out);
const toolFrames = (p: Profile, toolCallId: string) => outs(p).filter(o => o.params?.update?.toolCallId === toolCallId).map(o => o.params.update);
/** Pi's own record of each provider call, with the time it went out. */
const providerCalls = (p: Profile) => existsSync(join(p.root, "host.jsonl")) ? lines(join(p.root, "host.jsonl")).filter(r => r.event === "provider_call") : [];
const promptAt = (p: Profile, text: string) => index(p.acp(), r => r.in?.method === "session/prompt" && r.in.params.prompt[0].text === text);
const replyTo = (p: Profile, text: string) => { const rows = p.acp(), at = promptAt(p, text); return at < 0 ? -1 : index(rows, r => r.out?.id === rows[at].in.id && (r.out.result || r.out.error)); };
const busy = async (pi: Pi) => (await pi.send({ type: "get_state" })).data.isStreaming as boolean;

describe("pi-21.15.2 in real Pi (RPC), with the fake ACP server", () => {
	it("A21.15-4: Enter during a command reaches AGY within 0.5 s, message 1 ends with AGY's text so far, and AGY's answer shows under Tom's message", async () => {
		const p = profile("steer-4"), pi = new Pi(p);
		await pi.ready();
		pi.fire({ type: "prompt", message: "[steer-command] ms=3000 Run the checks" });
		await pi.waitFor(x => started(x));
		await sleep(500); // AGY's command runs
		const enter = Date.now();
		pi.fire({ type: "prompt", message: "Stop after this one and reply BANANA", streamingBehavior: "steer" });
		await reached(p, "Stop after this one and reply BANANA");
		expect(Date.now() - enter, "the second session/prompt left within 0.5 s of Enter").toBeLessThan(500);
		await pi.settled(1);
		await quiet(pi);
		const [first, second] = answers(p);
		expect(first).toMatchObject({ text: "STARTED", stop: "stop" });
		expect(second, "the first prompt's end_turn did not end message 2: AGY's answer, 2.5 s later, is in it").toMatchObject({ text: "Got: Stop after this one and reply BANANA", stop: "stop" });
		expect(saved(p)).toEqual(["user", "dispatch", "answer", "completion", "user", "dispatch", "answer", "completion"]);
		expect(toolFrames(p, "call_steer_2"), "AGY started nothing of its old plan").toEqual([]);
		const rows = p.acp(), firstId = rows.find(r => r.in?.method === "session/prompt")!.in.id;
		expect(index(rows, r => r.out?.id === firstId && r.out.result?.stopReason === "end_turn"), "the first prompt was closed when AGY took the second").toBeGreaterThan(promptAt(p, "Stop after this one and reply BANANA"));
	}, 90000);
	it("A21.15-5: Enter with only background work left goes at once, its answer shows under it, and so does the background result that comes later", async () => {
		const p = profile("steer-5"), pi = new Pi(p);
		await pi.ready();
		pi.fire({ type: "prompt", message: "[steer-background] Start the job" });
		const start = await pi.waitFor(x => started(x));
		await sleep(1000);
		const enter = Date.now();
		pi.fire({ type: "prompt", message: "How is it going?", streamingBehavior: "steer" });
		await reached(p, "How is it going?");
		expect(Date.now() - enter).toBeLessThan(500);
		expect(Date.now() - start.t, "AGY's turn was still open").toBeLessThan(4000);
		await pi.settled(1);
		await quiet(pi);
		expect(answers(p).map(a => a.text)).toEqual(["STARTED", "Got: How is it going?Background finished."]);
		expect(saved(p)).toEqual(["user", "dispatch", "answer", "completion", "user", "dispatch", "answer", "completion"]);
	}, 90000);

	describe("A21.15-8: Esc", () => {
		it("A21.15-8: Esc with a message waiting stops AGY once, gives the message back and sends nothing else", async () => {
			const p = profile("steer-8-waiting"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-text] Write it out" });
			await pi.waitFor(x => x.type === "message_update" && x.assistantMessageEvent?.type === "text_delta" && String(x.assistantMessageEvent.delta).startsWith("p4"));
			pi.fire({ type: "prompt", message: "Shorter, please", streamingBehavior: "steer" });
			await sleep(200);
			const queue = (await pi.send({ type: "clear_queue" })).data; // Esc in the terminal: the queue goes back to the editor
			pi.fire({ type: "abort" });
			await pi.settled(1);
			await quiet(pi);
			expect(queue.steering).toEqual(["Shorter, please"]);
			expect(p.acp().filter(r => r.in?.method === "session/cancel")).toHaveLength(1);
			expect(p.prompts()).toEqual(["[steer-text] Write it out"]);
		}, 60000);

		it("A21.15-8: Esc after AGY has the second message stops AGY once, message 2 reads `AGY request cancelled.`, and the next message works", async () => {
			const p = profile("steer-8-after"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-cancel] Work on it" });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "prompt", message: "Also this", streamingBehavior: "steer" });
			await reached(p, "Also this");
			await pi.waitFor(x => x.type === "message_update" && String(x.assistantMessageEvent?.delta ?? "").includes("Got: Also this"));
			pi.fire({ type: "abort" });
			await pi.settled(1);
			await quiet(pi);
			expect(p.acp().filter(r => r.in?.method === "session/cancel")).toHaveLength(1);
			expect(answers(p).at(-1)).toMatchObject({ text: "Got: Also this", stop: "aborted" });
			expect(answers(p).at(-1)!.error).toContain("AGY request cancelled.");
			await pi.send({ type: "prompt", message: "Next one" });
			await pi.settled(2);
			expect(answers(p).at(-1)).toMatchObject({ text: "Hello from ACP.", stop: "stop" });
		}, 60000);

		// Review round 2 (Gemini 6): AGY refuses the message only after Esc's session/cancel went out, while its earlier prompt is still open.
		it("A21.15-8: Esc after an image message went out and before AGY refuses it still waits for AGY's reply to its open prompt: with none in 3 s, AGY is stopped", async () => {
			const p = profile("steer-8-refused"), pi = new Pi(p, { PI213_ACP_MODE: "cancel-timeout" });
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-refused] refdelay=500 ms=8000 Run it" });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "prompt", message: "With a picture", streamingBehavior: "steer", images: [{ type: "image", mimeType: "image/png", data: pngBytes(4, 3, true).toString("base64") }] });
			await reached(p, "With a picture");
			pi.fire({ type: "abort" });
			await pi.settled(1);
			await sleep(4000);
			expect(p.acp().filter(r => r.in?.method === "session/cancel")).toHaveLength(1);
			expect(p.acp().filter(r => r.in?.method === "session/close").length + p.acp().filter(r => r.eof).length, "AGY was stopped after 3 s").toBeGreaterThan(0);
			expect(answers(p).at(-1)!.error).toContain("AGY did not stop within 3 seconds");
		}, 60000);

		it.each([["AGY replies", "", 1], ["AGY never replies", "cancel-timeout", 0]])("A21.15-8: Esc between the two messages, before the second is sent, stops AGY once and sends nothing else (%s)", async (_name, mode, replies) => {
			const p = profile("steer-8-gap"), pi = new Pi(p, { PI2115_SLOW_TURN_END_MS: "1500", PI213_ACP_MODE: mode });
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-command] ms=6000 Run it" });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "prompt", message: "Not sent", streamingBehavior: "steer" });
			await pi.waitFor(x => x.type === "message_end" && x.message?.role === "assistant");
			const queue = (await pi.send({ type: "clear_queue" })).data;
			pi.fire({ type: "abort" });
			await pi.settled(1);
			expect(queue.steering).toEqual(["Not sent"]);
			await sleep(3500);
			expect(p.acp().filter(r => r.in?.method === "session/cancel")).toHaveLength(1);
			expect(p.prompts()).toEqual(["[steer-command] ms=6000 Run it"]);
			const firstId = p.acp().find(r => r.in?.method === "session/prompt")!.in.id;
			expect(p.acp().filter(r => r.out?.id === firstId && r.out.result?.stopReason === "cancelled")).toHaveLength(replies);
			if (replies) {
				await pi.send({ type: "prompt", message: "Next one" });
				await reached(p, "Next one");
				expect(p.acp().filter(r => r.in?.method === "session/close"), "the owner was idle and kept").toEqual([]);
			}
			else {
				expect(p.acp().filter(r => r.in?.method === "session/close").length + p.acp().filter(r => r.eof).length, "AGY was stopped after 3 s").toBeGreaterThan(0);
				expect(pi.events.some(x => x.e.method === "notify" && x.e.message === "AGY did not stop within 3 seconds, so Pi stopped it. This conversation cannot continue. Use /new to start a new conversation.")).toBe(true);
			}
		}, 60000);
	});

	// E9: Esc in the moment between two messages, and AGY takes 1.8 s to answer the stop (`steer-cancel`).
	it("A21.15-8: a message typed after Esc between the two messages, while AGY is still stopping, goes out as its own turn once AGY has stopped, once", async () => {
		const p = profile("steer-8-typed"), pi = new Pi(p, { PI2115_SLOW_TURN_END_MS: "1500" });
		await pi.ready();
		pi.fire({ type: "prompt", message: "[steer-cancel] Run it" });
		await pi.waitFor(x => started(x));
		pi.fire({ type: "prompt", message: "Not sent", streamingBehavior: "steer" });
		await pi.waitFor(x => x.type === "message_end" && x.message?.role === "assistant");
		expect((await pi.send({ type: "clear_queue" })).data.steering).toEqual(["Not sent"]);
		pi.fire({ type: "abort" });
		await pi.settled(1);
		await sleep(300);
		const firstId = p.acp().find(r => r.in?.method === "session/prompt")!.in.id, stopped = () => index(p.acp(), r => r.out?.id === firstId && r.out.result?.stopReason === "cancelled");
		expect(p.acp().filter(r => r.in?.method === "session/cancel"), "AGY was told to stop").toHaveLength(1);
		expect(stopped(), "typed while AGY is still stopping").toBe(-1);
		pi.fire({ type: "prompt", message: "Typed while it stops" });
		await reached(p, "Typed while it stops");
		await pi.settled(2);
		await quiet(pi);
		expect(stopped(), "sent only after AGY's reply to the stop").toBeGreaterThan(-1);
		expect(stopped()).toBeLessThan(promptAt(p, "Typed while it stops"));
		expect(p.prompts()).toEqual(["[steer-cancel] Run it", "Typed while it stops"]);
		expect(answers(p).at(-1)).toMatchObject({ text: "Hello from ACP.", stop: "stop" });
		const users = lines(p.sessionFile()).filter(e => e.type === "message" && e.message.role === "user" && e.message.content[0].text === "Typed while it stops");
		expect(users, "shown once").toHaveLength(1);
		expect(pi.events.filter(x => x.e.type === "message_start" && x.e.message?.role === "user" && x.e.message.content?.[0]?.text === "Typed while it stops"), "shown once").toHaveLength(1);
	}, 60000);

	describe("A21.15-9: nobody takes the turn over", () => {
		const handOverThenEmpty = async (pi: Pi) => {
			pi.fire({ type: "prompt", message: "[steer-silent] Run the long one" });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "prompt", message: "Taken back", streamingBehavior: "steer" });
			await pi.waitFor(x => x.type === "message_end" && x.message?.role === "assistant");
			const queue = (await pi.send({ type: "clear_queue" })).data; // Alt+Up in the moment between two messages
			expect(queue.steering).toEqual(["Taken back"]);
		};

		it("A21.15-9: Pi is busy again at once and stays busy until AGY's own reply, showing its work once as `AGY continued on its own.`", async () => {
			const p = profile("steer-9"), pi = new Pi(p, { PI2115_SLOW_TURN_END_MS: "800" });
			await pi.ready();
			await handOverThenEmpty(pi);
			const settled = await pi.waitFor(x => x.type === "agent_settled");
			const again = await pi.waitFor(x => x.type === "agent_start", 5000, pi.events.indexOf(settled));
			expect(again.t - settled.t, "busy again within 0.2 s").toBeLessThan(200);
			let idleSeen = false;
			while (!p.acp().some(r => r.out?.result?.stopReason === "end_turn")) { if (!(await busy(pi))) idleSeen = true; await sleep(200); }
			expect(idleSeen, "busy until AGY's reply").toBe(false);
			await pi.settled(2);
			await quiet(pi);
			const entries = lines(p.sessionFile());
			expect(entries.filter(e => e.type === "custom_message" && e.customType === "rbf-agy-wake").map(e => e.content)).toEqual(["AGY continued on its own."]);
			expect(answers(p).map(a => a.text)).toEqual(["STARTED", "Silent command finished."]);
			expect(entries.filter(e => e.customType === "rbf-agy-acp-activity/v1" && e.data.toolCallId === "call_silent"), "the command's record, once, under the wake").toHaveLength(1);
			expect(p.prompts()).toEqual(["[steer-silent] Run the long one"]);
		}, 60000);

		it("A21.15-9: Esc in the run that shows it sends session/cancel", async () => {
			const p = profile("steer-9-esc"), pi = new Pi(p, { PI2115_SLOW_TURN_END_MS: "800" });
			await pi.ready();
			await handOverThenEmpty(pi);
			await pi.settled(1);
			await sleep(4000);
			pi.fire({ type: "abort" });
			await pi.settled(2);
			expect(p.acp().filter(r => r.in?.method === "session/cancel")).toHaveLength(1);
		}, 60000);

		// Pi's RPC mode stops the run before it quits, so AGY's reply to session/cancel comes first; quitting with the prompt still open is agy-acp-session.test.ts's A21.15-9 case.
		it("A21.15-9: quitting Pi in the run that shows it records that run as cancelled, not finished", async () => {
			const p = profile("steer-9-quit"), pi = new Pi(p, { PI2115_SLOW_TURN_END_MS: "800" });
			await pi.ready();
			await handOverThenEmpty(pi);
			await pi.settled(1);
			await sleep(4000);
			await pi.close();
			const completions = lines(p.sessionFile()).filter(e => e.customType === "rbf-agy-acp-completion/v1").map(e => e.data.outcome);
			expect(completions).toEqual(["stop", "cancelled"]);
			expect(answers(p).at(-1)).toMatchObject({ stop: "aborted" });
		}, 60000);
	});

	describe("A21.15-10: a message AGY can't take", () => {
		const followed = async (p: Profile, pi: Pi, line: string, runs: number, refusedBy: "pi" | "agy" = "pi") => {
			await pi.settled(runs);
			await quiet(pi);
			const all = answers(p);
			const refused = all.find(a => a.error?.startsWith(line));
			expect(refused, `the refusal reads: ${line}`).toBeDefined();
			expect(refused!.text, "no old output in the refused message").toBe("");
			expect(saved(p), "today's record: a refusal record, or for AGY's own refusal a completion").toEqual(expect.arrayContaining([refusedBy === "agy" ? "answer:error" : "refusal"]));
			if (refusedBy === "agy") expect(lines(p.sessionFile()).filter(e => e.customType === "rbf-agy-acp-completion/v1").map(e => e.data.outcome)).toContain("refusal");
			const entries = lines(p.sessionFile());
			expect(entries.filter(e => e.type === "custom_message" && e.customType === "rbf-agy-wake")).toHaveLength(1);
			expect(all.at(-1)!.text, "AGY's work follows under `AGY continued on its own.`").toBe("Silent command finished.");
			await pi.send({ type: "prompt", message: "Next one" });
			await reached(p, "Next one");
			await quiet(pi);
			expect(answers(p).at(-1)).toMatchObject({ text: "Hello from ACP.", stop: "stop" });
		};

		it("A21.15-10: `/goal x`, with goal on AGY's command list, shows today's line and AGY's work follows", async () => {
			const p = profile("steer-10-goal"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-silent] ms=4000 Run it" });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "prompt", message: "/goal x", streamingBehavior: "steer" });
			await followed(p, pi, "AGY would run /goal as its own command.", 2);
			expect(p.prompts()).toEqual(["[steer-silent] ms=4000 Run it", "Next one"]);
		}, 60000);

		it("A21.15-10: a message over 256 KiB shows today's line and AGY's work follows", async () => {
			const p = profile("steer-10-big"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-silent] ms=4000 Run it" });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "prompt", message: "x".repeat(270 * 1024), streamingBehavior: "steer" });
			await followed(p, pi, "AGY needs nonempty text of at most 256 KiB.", 2);
			expect(p.prompts()).toEqual(["[steer-silent] ms=4000 Run it", "Next one"]);
		}, 60000);

		it.each([["after two frames of the old command", "With a picture"], ["with no frames", "With a picture noframes"]])("A21.15-10: an image AGY refuses with -32602 %s shows today's line, and AGY's work follows", async (_name, text) => {
			const p = profile("steer-10-img"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-refused] ms=4000 Run it" });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "prompt", message: text, streamingBehavior: "steer", images: [{ type: "image", mimeType: "image/png", data: pngBytes(4, 3, true).toString("base64") }] });
			await followed(p, pi, "AGY refused this message:", 2, "agy");
			expect(p.prompts()).toEqual(["[steer-refused] ms=4000 Run it", text, "Next one"]);
			if (!text.includes("noframes")) expect(toolFrames(p, "call_silent").filter(f => f.rawOutput?.output?.startsWith("tick"))).toHaveLength(2);
		}, 60000);

		// Review round 2 (Opus 3, Gemini 2): AGY's own refusal leaves the turn released, so the command message 1 handed over still belongs to it.
		it("A21.15-7: a command that crosses an image AGY refuses keeps its name and command in its record, also with a closing frame that has only its id", async () => {
			const p = profile("steer-10-carried"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-command] refimg idonly ms=2500 Run it" });
			await pi.waitFor(x => started(x));
			await sleep(400);
			pi.fire({ type: "prompt", message: "Look", streamingBehavior: "steer", images: [{ type: "image", mimeType: "image/png", data: pngBytes(4, 3, true).toString("base64") }] });
			await pi.settled(2);
			await quiet(pi);
			expect(answers(p).find(a => a.text === "" && a.error?.startsWith("AGY refused this message:")), "AGY refused the image").toBeDefined();
			const acts = lines(p.sessionFile()).filter(e => e.customType === "rbf-agy-acp-activity/v1" && e.data.toolCallId === "call_steer_1");
			expect(acts).toHaveLength(1);
			expect(acts[0].data).toMatchObject({ name: "run_command", state: "completed", command: { text: "sleep 5 && echo one" } });
		}, 60000);

		// Review round 2 (Gemini 4): AGY's reply to the earlier prompt crosses the image message, and AGY refuses the image after it.
		it("A21.15-10: AGY finishes its turn just as it refuses an image: an Alt+Enter message behind it is sent, not refused as still working", async () => {
			const p = profile("steer-10-endfirst"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-refused] endfirst ms=6000 Run it" });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "prompt", message: "Then push it", streamingBehavior: "followUp" });
			await sleep(100);
			pi.fire({ type: "prompt", message: "With a picture", streamingBehavior: "steer", images: [{ type: "image", mimeType: "image/png", data: pngBytes(4, 3, true).toString("base64") }] });
			await reached(p, "Then push it", 15000);
			await quiet(pi);
			expect(answers(p).map(a => a.error).filter(Boolean)).toEqual([expect.stringContaining("AGY refused this message:")]);
		}, 60000);

		it("A21.15-10: an Alt+Enter message waiting behind the refused one is refused with the still-working line, and AGY never gets it", async () => {
			const p = profile("steer-10-follow"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-silent] ms=4000 Run it" });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "prompt", message: "Then push it", streamingBehavior: "followUp" });
			await sleep(100);
			pi.fire({ type: "prompt", message: "/goal x", streamingBehavior: "steer" });
			await pi.settled(2);
			await quiet(pi);
			expect(answers(p).map(a => a.error).filter(Boolean)).toEqual([
				expect.stringContaining("AGY would run /goal as its own command."),
				"AGY is still working. Your message was not sent. Send it again when AGY finishes.",
			]);
			expect(p.prompts()).toEqual(["[steer-silent] ms=4000 Run it"]);
			expect(answers(p).at(-1)!.text).toBe("Silent command finished.");
		}, 60000);

		it("A21.15-10: with the settings file changed instead, AGY is stopped and the conversation ends, as before", async () => {
			const p = profile("steer-10-policy"), file = join(p.root, "agy-settings.json");
			writeFileSync(file, '{"enableTerminalSandbox":false}', { mode: 0o600 });
			const pi = new Pi(p, {}, undefined, ["--agy-settings", file]);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-silent] ms=4000 Run it" });
			await pi.waitFor(x => started(x));
			writeFileSync(file, '{"enableTerminalSandbox":true}', { mode: 0o600 });
			pi.fire({ type: "prompt", message: "Go on", streamingBehavior: "steer" });
			await pi.settled(1);
			await quiet(pi);
			expect(answers(p).at(-1)!.error).toContain("AGY session settings changed. Your message was not sent.");
			expect(p.acp().filter(r => r.in?.method === "session/close").length + p.acp().filter(r => r.eof).length, "AGY was stopped").toBeGreaterThan(0);
			expect(p.prompts()).toEqual(["[steer-silent] ms=4000 Run it"]);
		}, 60000);
	});

	describe("A21.15-11: which message goes when", () => {
		// An input handler after the provider's is slow, so Enter's message is not in Pi's queue yet when Alt+Enter's arrives.
		it("A21.15-11: Enter then Alt+Enter 0.1 s apart, with a slow input handler after the provider's: the Enter message still goes mid-turn", async () => {
			const p = profile("steer-11-slow-input"), pi = new Pi(p, { PI2115_SLOW_INPUT_MS: "600" });
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-command] ms=4000 Run it" });
			await pi.waitFor(x => started(x));
			await sleep(300);
			pi.fire({ type: "prompt", message: "E1", streamingBehavior: "steer" });
			await sleep(100);
			pi.fire({ type: "prompt", message: "F", streamingBehavior: "followUp" });
			await reached(p, "E1");
			expect(index(outs(p), o => o.params?.update?.toolCallId === "call_steer_1" && o.params.update.status === "completed"), "E1 went mid-turn").toBe(-1);
			await reached(p, "F");
			await quiet(pi);
			expect(p.prompts()).toEqual(["[steer-command] ms=4000 Run it", "E1", "F"]);
		}, 60000);

		it("A21.15-11: three Enter messages and one Alt+Enter reach AGY once each, Enter ones first, in the order typed", async () => {
			const p = profile("steer-11-four"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-command] ms=4000 Run it" });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "prompt", message: "E1", streamingBehavior: "steer" });
			await sleep(150);
			pi.fire({ type: "prompt", message: "F", streamingBehavior: "followUp" });
			await sleep(150);
			pi.fire({ type: "prompt", message: "E2", streamingBehavior: "steer" });
			await sleep(150);
			pi.fire({ type: "prompt", message: "E3", streamingBehavior: "steer" });
			await reached(p, "F");
			await quiet(pi);
			expect(p.prompts()).toEqual(["[steer-command] ms=4000 Run it", "E1", "E2", "E3", "F"]);
			expect(replyTo(p, "E3"), "F waited for the end of AGY's turn").toBeLessThan(promptAt(p, "F"));
			expect(saved(p).filter(r => r === "completion")).toHaveLength(5);
		}, 60000);

		it("A21.15-11: with `steer-two`, two Enter messages 0.2 s apart both reach AGY during its command, the first one's answer is empty, and the chat resumes", async () => {
			const p = profile("steer-11-two"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-two] ms=6000 Run it" });
			await pi.waitFor(x => started(x));
			await sleep(500);
			pi.fire({ type: "prompt", message: "Say PLUM", streamingBehavior: "steer" });
			await sleep(200);
			pi.fire({ type: "prompt", message: "Say FIG", streamingBehavior: "steer" });
			await reached(p, "Say FIG");
			const done = index(outs(p), o => o.params?.update?.toolCallId === "call_steer_1" && o.params.update.status === "completed");
			expect(done, "both went before the command finished").toBe(-1);
			await pi.settled(1);
			await quiet(pi);
			const all = answers(p);
			expect(all.map(a => a.text)).toEqual(["STARTED", "", "Got: Say PLUM | Say FIG"]);
			expect(all[1].usage.totalTokens, "the message that ended early carries none of message 1's counts").toBe(0);
			expect(all[0].usage.totalTokens, "message 1 carries AGY's last turnUsage").toBe(29150);
			await pi.close();
			const reopened = new Pi(p, {}, p.sessionFile());
			await reopened.ready();
			await reopened.send({ type: "prompt", message: "After restart" });
			await reopened.settled(1);
			expect(answers(p).at(-1)).toMatchObject({ text: "Hello from ACP.", stop: "stop" });
			expect(p.acp().filter(r => r.in?.method === "session/resume")).toHaveLength(1);
		}, 90000);

		it("A21.15-11: Enter, Alt+Up, then the same text with Alt+Enter waits for the end", async () => {
			const p = profile("steer-11-back"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-text] Write it out" });
			await pi.waitFor(x => x.type === "message_update" && String(x.assistantMessageEvent?.delta ?? "").startsWith("p3"));
			pi.fire({ type: "prompt", message: "Shorter", streamingBehavior: "steer" });
			await sleep(100);
			expect((await pi.send({ type: "clear_queue" })).data.steering).toEqual(["Shorter"]);
			pi.fire({ type: "prompt", message: "Shorter", streamingBehavior: "followUp" });
			await reached(p, "Shorter");
			await quiet(pi);
			expect(replyTo(p, "[steer-text] Write it out")).toBeLessThan(promptAt(p, "Shorter"));
			expect(answers(p)[0].text).toContain("p19 done");
		}, 60000);

		it("A21.15-11: three Enter messages, the first refused: the other two still go mid-turn", async () => {
			const p = profile("steer-11-refused"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-silent] ms=5000 Run it" });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "prompt", message: "/goal x", streamingBehavior: "steer" });
			await sleep(100);
			pi.fire({ type: "prompt", message: "E2", streamingBehavior: "steer" });
			await sleep(100);
			pi.fire({ type: "prompt", message: "E3", streamingBehavior: "steer" });
			await reached(p, "E3");
			expect(index(outs(p), o => o.params?.update?.toolCallId === "call_silent" && o.params.update.status === "completed"), "both went mid-turn").toBe(-1);
			await quiet(pi);
			expect(p.prompts()).toEqual(["[steer-silent] ms=5000 Run it", "E2", "E3"]);
			expect(answers(p).at(-1)!.text).toBe("Got: E2 | E3");
		}, 60000);

		it("A21.15-11: a second Enter typed as the first one's message starts still goes mid-turn", async () => {
			const p = profile("steer-11-between"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-command] ms=4000 Run it" });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "prompt", message: "E1", streamingBehavior: "steer" });
			await pi.waitFor(x => x.type === "message_start" && x.message?.role === "user" && JSON.stringify(x.message.content).includes("E1"));
			pi.fire({ type: "prompt", message: "E2", streamingBehavior: "steer" });
			await reached(p, "E2");
			expect(index(outs(p), o => o.params?.update?.toolCallId === "call_steer_1" && o.params.update.status === "completed"), "E2 went mid-turn").toBe(-1);
			await quiet(pi);
			expect(p.prompts()).toEqual(["[steer-command] ms=4000 Run it", "E1", "E2"]);
		}, 60000);
	});

	describe("A21.15-12: AGY carries on by itself", () => {
		const wakeOf = (p: Profile) => lines(p.sessionFile()).filter(e => e.type === "custom_message" && e.customType === "rbf-agy-wake");
		const reopens = async (p: Profile) => {
			const reopened = new Pi(p, {}, p.sessionFile());
			await reopened.ready();
			await reopened.send({ type: "prompt", message: "After restart" });
			await reopened.settled(1);
			expect(answers(p).at(-1)).toMatchObject({ text: "Hello from ACP.", stop: "stop" });
		};

		it("A21.15-12: Enter during the wake's turn reaches AGY, earlier output shows once and in order, and the chat resumes", async () => {
			const p = profile("steer-12-during"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-wake] gap=300 ms=3000 Start it" });
			await pi.settled(1);
			await pi.waitFor(x => x.type === "agent_start", 10000);
			await sleep(800); // the wake's run shows AGY's second command
			pi.fire({ type: "prompt", message: "Reply MANGO", streamingBehavior: "steer" });
			await reached(p, "Reply MANGO");
			expect(index(outs(p), o => o.params?.update?.toolCallId === "call_after" && o.params.update.status === "completed"), "it went during AGY's own work").toBe(-1);
			await pi.settled(2);
			await quiet(pi);
			expect(wakeOf(p)).toHaveLength(1);
			expect(answers(p).map(a => a.text)).toEqual(["STARTED", "", "Got: Reply MANGO"]);
			expect(p.acp().filter(r => r.in?.method === "session/cancel")).toEqual([]);
			const acts = lines(p.sessionFile()).filter(e => e.customType === "rbf-agy-acp-activity/v1").map(e => e.data.toolCallId);
			expect(acts).toEqual(["call_daemon", "call_after"]);
			await pi.close();
			await reopens(p);
		}, 90000);

		it("A21.15-12: Enter before the wake's marker is sent takes the wake over: no marker, AGY's output once, in order", async () => {
			const p = profile("steer-12-before"), pi = new Pi(p, { PI2115_SLOW_TURN_END_MS: "1500" });
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-wake] gap=50 ms=3000 Start it" });
			await pi.waitFor(x => x.type === "message_end" && x.message?.role === "assistant");
			pi.fire({ type: "prompt", message: "Reply MANGO", streamingBehavior: "steer" });
			await reached(p, "Reply MANGO");
			await pi.settled(1);
			await quiet(pi);
			expect(wakeOf(p), "the message took the wake over").toEqual([]);
			expect(answers(p).map(a => a.text)).toEqual(["STARTED", "Got: Reply MANGO"]);
			expect(lines(p.sessionFile()).filter(e => e.customType === "rbf-agy-acp-activity/v1").map(e => e.data.toolCallId)).toEqual(["call_daemon", "call_after"]);
			expect(p.acp().filter(r => r.in?.method === "session/cancel")).toEqual([]);
			await pi.close();
			await reopens(p);
		}, 90000);

		it("A21.15-12: Enter between the wake's marker and its run's provider call reaches AGY", async () => {
			const p = profile("steer-12-marker"), pi = new Pi(p, { PI2115_START_DELAY_MS: "1000" });
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-wake] gap=300 ms=4000 Start it" });
			await pi.settled(1);
			await pi.waitFor(x => x.type === "message_start" && x.message?.role === "custom", 10000);
			pi.fire({ type: "prompt", message: "Reply MANGO", streamingBehavior: "steer" });
			await reached(p, "Reply MANGO");
			await pi.settled(2);
			await quiet(pi);
			expect(wakeOf(p)).toHaveLength(1);
			expect(answers(p).at(-1)!.text).toBe("Got: Reply MANGO");
			expect(p.acp().filter(r => r.in?.method === "session/cancel")).toEqual([]);
			await pi.close();
			await reopens(p);
		}, 90000);

		// Review round 2 (Opus, unproven): AGY starts talking by itself between message 1's end and the Alt+Enter message's provider call.
		it("A21.15-12: an Alt+Enter message Pi hands over just after AGY started talking by itself never reaches AGY mid-work", async () => {
			const p = profile("steer-12-follow-gap"), pi = new Pi(p, { PI2115_SLOW_TURN_END_MS: "1500" });
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-wake] gap=100 ms=3000 Start it" });
			await pi.waitFor(x => x.type === "message_end" && x.message?.role === "assistant");
			pi.fire({ type: "prompt", message: "Afterwards", streamingBehavior: "followUp" });
			const commandEnded = () => index(p.acp(), r => r.out?.params?.update?.toolCallId === "call_after" && r.out.params.update.status === "completed") >= 0;
			for (const until = Date.now() + 15000; !commandEnded() && Date.now() < until;) await sleep(50);
			await quiet(pi);
			const after = index(p.acp(), r => r.out?.params?.update?.toolCallId === "call_after" && r.out.params.update.status === "completed"), at = promptAt(p, "Afterwards");
			expect(at < 0 || at > after, "not sent while AGY's second command ran").toBe(true);
			expect(answers(p).some(a => a.error === "AGY is still working. Your message was not sent. Send it again when AGY finishes.")).toBe(true);
		}, 60000);

		it("A21.15-12: an Alt+Enter message waits for the wake's 3 s of silence", async () => {
			const p = profile("steer-12-follow"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-wake] gap=300 ms=1500 Start it" });
			await pi.settled(1);
			await pi.waitFor(x => x.type === "agent_start", 10000);
			await sleep(300);
			pi.fire({ type: "prompt", message: "Afterwards", streamingBehavior: "followUp" });
			const done = await pi.waitFor(x => x.type === "message_update" && String(x.assistantMessageEvent?.delta ?? "") === "DONE", 15000);
			await reached(p, "Afterwards");
			expect(Date.now() - done.t, "it waited for 3 s of silence").toBeGreaterThan(2800);
		}, 60000);
	});

	describe("A21.15-13: model change, images and token counts", () => {
		it("A21.15-13: a model changed mid-turn waits: Enter goes to the model AGY runs, with no settings call, and the next fresh turn sets the new one", async () => {
			const p = profile("steer-13-model"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-command] ms=2500 Run it" });
			await pi.waitFor(x => started(x));
			const sets = () => p.acp().filter(r => r.in?.method === "session/set_config_option").length;
			const before = sets();
			expect((await pi.send({ type: "set_model", provider: "agy-harness", modelId: "gemini-4-neon" })).success).toBe(true);
			pi.fire({ type: "prompt", message: "Go on", streamingBehavior: "steer" });
			await reached(p, "Go on");
			expect(sets(), "no set_config_option for the message that took the turn over").toBe(before);
			await pi.settled(1);
			await quiet(pi);
			expect(answers(p).map(a => a.model)).toEqual(["gemini-3.8-flash", "gemini-3.8-flash"]);
			await pi.send({ type: "prompt", message: "Fresh turn" });
			await reached(p, "Fresh turn");
			const rows = p.acp(), setModel = index(rows, r => r.in?.method === "session/set_config_option" && r.in.params.value === "gemini-4-neon");
			expect(setModel).toBeGreaterThan(-1);
			expect(setModel).toBeLessThan(promptAt(p, "Fresh turn"));
		}, 60000);

		it("A21.15-13: when AGY finishes between the two messages, the new model is set before the second", async () => {
			const p = profile("steer-13-between"), pi = new Pi(p, { PI2115_SLOW_TURN_END_MS: "1500" });
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-background] Start it" });
			const start = await pi.waitFor(x => started(x));
			expect((await pi.send({ type: "set_model", provider: "agy-harness", modelId: "gemini-4-neon" })).success).toBe(true);
			await sleep(Math.max(0, start.t + 4500 - Date.now()));
			pi.fire({ type: "prompt", message: "Go on", streamingBehavior: "steer" });
			await reached(p, "Go on");
			const rows = p.acp(), setModel = index(rows, r => r.in?.method === "session/set_config_option" && r.in.params.value === "gemini-4-neon");
			expect(replyTo(p, "[steer-background] Start it"), "AGY had finished").toBeLessThan(promptAt(p, "Go on"));
			expect(setModel).toBeGreaterThan(replyTo(p, "[steer-background] Start it"));
			expect(setModel).toBeLessThan(promptAt(p, "Go on"));
			await quiet(pi);
			expect(answers(p).at(-1)!.text, "AGY's last words show under the second message").toContain("Background finished.");
		}, 60000);

		it("A21.15-13: AGY changing its own model after the handover ends the message with today's line", async () => {
			const p = profile("steer-13-diverge"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-command] ms=2500 diverge Run it" });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "prompt", message: "Go on", streamingBehavior: "steer" });
			await pi.settled(1);
			await quiet(pi);
			expect(answers(p).at(-1)!.error).toContain("AGY reported different settings for this turn.");
		}, 60000);

		it("A21.15-13: a waiting message with an image sends the image block", async () => {
			const p = profile("steer-13-image"), pi = new Pi(p);
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-command] ms=2500 Run it" });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "prompt", message: "Look at this", streamingBehavior: "steer", images: [{ type: "image", mimeType: "image/png", data: pngBytes(6, 5, true).toString("base64") }] });
			await reached(p, "Look at this");
			await quiet(pi);
			expect(imagesOf(p, "Look at this")).toEqual(["6x5"]);
			expect(answers(p).at(-1)!.text).toBe("Got: Look at this");
		}, 60000);
	});

	it("A21.15-14: the link breaks between two messages with a third waiting: both are refused with today's line, nothing is sent, and after a restart the next message resumes", async () => {
		const p = profile("steer-14-lost"), pi = new Pi(p, { PI2115_SLOW_TURN_END_MS: "1500" });
		await pi.ready();
		pi.fire({ type: "prompt", message: "[steer-command] ms=6000 Run it" });
		await pi.waitFor(x => started(x));
		pi.fire({ type: "prompt", message: "Second", streamingBehavior: "steer" });
		pi.fire({ type: "prompt", message: "Third", streamingBehavior: "steer" });
		await pi.waitFor(x => x.type === "message_end" && x.message?.role === "assistant");
		const pid = Number(String(outs(p).find(o => typeof o.result?.sessionId === "string")!.result.sessionId).replace("fake-acp-", ""));
		process.kill(pid, "SIGKILL");
		await pi.settled(1);
		await quiet(pi);
		const refused = answers(p).slice(1);
		expect(refused.map(a => a.error)).toEqual(["AGY context has ended. Your message was not sent. Use /new, select an AGY model, and send a new task.", "AGY context has ended. Your message was not sent. Use /new, select an AGY model, and send a new task."]);
		expect(p.prompts()).toEqual(["[steer-command] ms=6000 Run it"]);
		const users = lines(p.sessionFile()).filter(e => e.type === "message" && e.message.role === "user").map(e => e.message.content[0].text);
		expect(users, "their text stays in the chat").toEqual(["[steer-command] ms=6000 Run it", "Second", "Third"]);
		await pi.close();
		const reopened = new Pi(p, {}, p.sessionFile());
		await reopened.ready();
		await reopened.send({ type: "prompt", message: "After restart" });
		await reopened.settled(1);
		expect(answers(p).at(-1)).toMatchObject({ text: "Hello from ACP.", stop: "stop" });
		expect(p.acp().filter(r => r.in?.method === "session/resume")).toHaveLength(1);
	}, 90000);

	describe("A21.15-18: a message held from an idle moment reaches AGY mid-turn", () => {
		const scene = async (pi: Pi, p: Profile, c: string, onLive?: () => Promise<void>, images?: object[]) => {
			await pi.ready();
			pi.fire({ type: "prompt", message: "[steer-cancel] A" });
			await pi.waitFor(x => started(x));
			pi.fire({ type: "abort" });
			await sleep(200);
			pi.fire({ type: "prompt", message: "[steer-command] ms=5000 B", streamingBehavior: "steer" });
			await pi.settled(1); // A has stopped: Pi is idle until B's run starts
			const answer = pi.send({ type: "prompt", message: c, ...(images ? { images } : {}) }); // no streamingBehavior, while B's run starts
			await reached(p, "[steer-command] ms=5000 B");
			if (onLive) return void await onLive();
			expect(await answer, "no `Agent is already processing`").toMatchObject({ success: true });
			await sleep(300);
			pi.fire({ type: "prompt", message: "D", streamingBehavior: "steer" });
		};
		const commandDone = (p: Profile) => index(p.acp(), r => r.out?.params?.update?.toolCallId === "call_steer_1" && r.out.params.update.status === "completed");

		it("A21.15-18: C typed with no key marker as B's run starts, and D typed with Enter, both reach AGY during B's command, C first, each once", async () => {
			const p = profile("steer-18"), pi = new Pi(p, { PI2115_START_DELAY_MS: "1000" });
			await scene(pi, p, "C");
			await reached(p, "D");
			await quiet(pi);
			const done = commandDone(p);
			expect(done).toBeGreaterThan(-1);
			expect(promptAt(p, "C"), "C before the command's end").toBeLessThan(done);
			expect(promptAt(p, "D"), "D before the command's end").toBeLessThan(done);
			expect(promptAt(p, "C")).toBeLessThan(promptAt(p, "D"));
			expect(replyTo(p, "[steer-command] ms=5000 B"), "D only after B's reply, which marks C accepted").toBeLessThan(promptAt(p, "D"));
			const entries = lines(p.sessionFile()), userOf = (text: string) => entries.filter(e => e.type === "message" && e.message.role === "user" && e.message.content[0].text === text);
			for (const text of ["C", "D"]) {
				expect(userOf(text), `${text} has one user record`).toHaveLength(1);
				expect(entries.filter(e => e.customType === "rbf-agy-acp-dispatch/v1" && e.data.userId === userOf(text)[0].id), `${text} has one dispatch`).toHaveLength(1);
				expect(p.prompts().filter(t => t === text)).toHaveLength(1);
			}
		}, 90000);

		it("A21.15-18: C carries a picture: AGY gets C with its image, once, during B's command", async () => {
			const p = profile("steer-18-image"), pi = new Pi(p, { PI2115_START_DELAY_MS: "1000" });
			await scene(pi, p, "C", undefined, [{ type: "image", mimeType: "image/png", data: pngBytes(4, 3, true).toString("base64") }]);
			await reached(p, "D");
			await quiet(pi);
			expect(p.prompts().filter(t => t === "C")).toHaveLength(1);
			expect(imagesOf(p, "C"), "the re-sent C keeps its picture").toEqual(["4x3"]);
			expect(promptAt(p, "C")).toBeLessThan(commandDone(p));
		}, 90000);

		it("A21.15-18: C is `/skill:x hello`: AGY gets C with its skill block", async () => {
			const skills = mkdtempSync(join(process.env.PI214_TEST_ROOT!, "skill-"));
			mkdirSync(join(skills, "x"));
			writeFileSync(join(skills, "x", "SKILL.md"), "---\nname: x\ndescription: A test skill.\n---\nSay the skill word.\n");
			const p = profile("steer-18-skill"), pi = new Pi(p, { PI2115_START_DELAY_MS: "1000" }, undefined, ["--skill", join(skills, "x", "SKILL.md")]);
			await scene(pi, p, "/skill:x hello");
			await reached(p, "D");
			await quiet(pi);
			const c = p.prompts().find(t => t.startsWith('<skill name="x"'));
			expect(c, "AGY got C with its skill block").toBeDefined();
			expect(c).toContain("hello");
			expect(index(p.acp(), r => r.in?.params?.prompt?.[0]?.text === c)).toBeLessThan(commandDone(p));
		}, 90000);

		it("A21.15-18: Esc while an input handler that loads before the provider's is slow over the re-sent C: C never reaches AGY", async () => {
			const p = profile("steer-18-esc"), pi = new Pi(p, { PI2115_START_DELAY_MS: "1000", PI2115_SLOW_INPUT_BEFORE_MS: "800" });
			await scene(pi, p, "C", async () => {
				await sleep(300); // the provider has sent C again; the slow handler holds it
				pi.fire({ type: "abort" });
			});
			await pi.settled(2);
			await sleep(800 + 1000 + 1000); // past the slow handler and a run's start hooks: a C that went on would have reached AGY by now
			await quiet(pi);
			expect(p.prompts()).not.toContain("C");
			expect(pi.events.some(x => x.e.method === "set_editor_text" && x.e.text === "C"), "C is back in the editor").toBe(true);
		}, 90000);
	});

	describe("pi-79 leaving a sealed AGY chat in real Pi 1.9.1", () => {
		const SEALED_REFUSAL = "AGY stop could not be verified. Commands it started may still be running. Your message was not sent. Restart Pi to use AGY, or switch to another model.";
		const SEALED_WIDGET = ["Earlier AGY work", "AGY stop could not be verified. Commands it started may still be running.", "Restart Pi to use AGY again."];

		it("A79-4: after an unconfirmed AGY stop, dead chat refuses honestly, /new succeeds, non-AGY works immediately, and AGY stays sealed", async () => {
			const p = profile("pi-79-sealed");
			const neighbor = join(p.root, "neighbor.ts");
			writeFileSync(neighbor, `import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
export default function (pi: any) {
	pi.registerProvider("pi21-fake-neighbor", {
		api: "pi21-fake-neighbor",
		baseUrl: "fake://neighbor",
		apiKey: "fake",
		models: [{ id: "neighbor", name: "neighbor", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200000, maxTokens: 4096 }],
		streamSimple(model: any) {
			const stream = createAssistantMessageEventStream();
			const message = { role: "assistant" as const, content: [{ type: "text" as const, text: "non-agy reply ok" }], api: model.api, provider: model.provider, model: model.id, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop" as const, timestamp: Date.now() };
			queueMicrotask(() => { stream.push({ type: "start", partial: message }); stream.push({ type: "done", reason: "stop", message }); stream.end(); });
			return stream;
		},
	});
}
`);
			const pi = new Pi(p, { PI213_ACP_MODE: "hold-pipe" }, undefined, ["-e", neighbor]);
			await pi.ready();

			pi.fire({ type: "prompt", message: "[oversize] go" });
			await pi.settled(1);
			await vi.waitFor(() => {
				const lastWidget = pi.events.filter(x => x.e.method === "setWidget" && x.e.widgetKey === "rbf-agy-stop").at(-1)?.e.widgetLines;
				expect(lastWidget).toEqual(SEALED_WIDGET);
			}, { timeout: 15000 });

			const acpBefore = p.acp().filter(r => r.in?.method === "session/new").length;
			pi.fire({ type: "prompt", message: "Still stuck?" });
			await pi.settled(2);
			const deadErrors = pi.events.filter(x => x.e.type === "message_end" && x.e.message?.role === "assistant" && x.e.message?.stopReason === "error").map(x => x.e.message.errorMessage);
			expect(deadErrors.at(-1)).toBe(SEALED_REFUSAL);

			const beforeNew = pi.events.length;
			const switched = await pi.send({ type: "new_session" });
			expect(switched.success).toBe(true);
			expect(switched.data.cancelled).toBe(false);
			await pi.waitFor(x => x.method === "notify" && x.message === "ACP_READY_new");
			const postNewWidget = pi.events.slice(beforeNew).filter(x => x.e.method === "setWidget" && x.e.widgetKey === "rbf-agy-stop").at(-1)?.e.widgetLines;
			expect(postNewWidget).toEqual(SEALED_WIDGET);

			const setNonAgy = await pi.send({ type: "set_model", provider: "pi21-fake-neighbor", modelId: "neighbor" });
			expect(setNonAgy.success).toBe(true);
			pi.fire({ type: "prompt", message: "Hello non-AGY" });
			await pi.settled(3);
			const nonAgyAnswer = pi.events.filter(x => x.e.type === "message_end" && x.e.message?.role === "assistant" && x.e.message?.provider === "pi21-fake-neighbor").at(-1)?.e.message;
			expect(nonAgyAnswer?.stopReason).toBe("stop");
			expect(nonAgyAnswer?.content?.map((c: any) => c.text).join("")).toBe("non-agy reply ok");

			const setAgyAgain = await pi.send({ type: "set_model", provider: "agy-harness", modelId: "gemini-3.8-flash" });
			expect(setAgyAgain.success).toBe(true);
			const beforeRetry = pi.events.length;
			pi.fire({ type: "prompt", message: "Try AGY again" });
			await pi.settled(4);
			const sealedErrors = pi.events.slice(beforeRetry).filter(x => x.e.type === "message_end" && x.e.message?.role === "assistant" && x.e.message?.stopReason === "error").map(x => x.e.message.errorMessage);
			expect(sealedErrors.at(-1)).toBe(SEALED_REFUSAL);
			expect(p.acp().filter(r => r.in?.method === "session/new")).toHaveLength(acpBefore);
		}, 90000);
	});
});
