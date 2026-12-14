// pi-21.15.1 in real Pi 1.9.1, driven in RPC mode, with the fake ACP server behind agy-host-shim.cjs (A21.15-1 to -3). RPC mode is the only way to run Pi 1.9.1 here (the terminal suite is `#pi-70`), so the loader
// hands the provider a ctx whose `mode` is "tui". Both keys go through RPC's `prompt` command with `streamingBehavior` ("steer" is Enter, "followUp" is Alt+Enter), as the terminal sends them; RPC's own `steer` and
// `follow_up` commands skip a check the terminal makes. `abort` is Esc.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pngBytes } from "./test-support/agy-test-images.js";

const ROOT = resolve(import.meta.dirname, ".."), HOST = "/Users/tomhosiawa/Library/pnpm/bin/pi";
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
	constructor(p: Profile, env: Record<string, string> = {}, session?: string) {
		const flags = ["--no-extensions", "--no-mcp", "--no-skills", "--no-context-files", "--no-prompt-templates", "--no-builtin-tools"];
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
		// The 4500 ms depends on the fake's 5 s turn in `steer-background` (agy-acp-fake.cjs). Nothing left Pi before AGY's 5 s were up (the dispatch record is written just before its prompt is sent), and the second prompt came after the reply to the first.
		const dispatches = lines(p.sessionFile()).filter(e => e.customType === "rbf-agy-acp-dispatch/v1");
		expect(Date.parse(dispatches[1].timestamp) - start.t).toBeGreaterThanOrEqual(4500);
		const rows = p.acp(), first = rows.find(r => r.in?.method === "session/prompt")!.in.id;
		expect(index(rows, r => r.out?.id === first && r.out.result?.stopReason === "end_turn")).toBeLessThan(index(rows, r => r.in?.params?.prompt?.[0]?.text === "Steer C"));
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

	it("A21.15-3: C typed with no key marker, as the terminal sends it when Pi is idle, while B's run is starting, gets no error and goes out after B, on its own", async () => {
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
		const rows = p.acp(), at = (text: string) => index(rows, r => r.in?.params?.prompt?.[0]?.text === text);
		expect(index(rows, r => r.out?.id === rows[at("[steer-background] B")].in.id && r.out.result?.stopReason === "end_turn"), "C went out after B's reply").toBeLessThan(at("C typed idle"));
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
