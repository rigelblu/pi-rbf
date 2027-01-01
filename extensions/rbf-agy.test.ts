import { describe, expect, it } from "vitest";
import { parseAgyCatalogue, resolveAgySelection, toAgyProviderModel } from "./rbf-agy.js";
const families = ["gemini-4-argon", "gemini-3.8-flash", "gemini-4-neon", "gemini-4-hydrogen"];
// Four Gemini families and one single Orchestrator.
const inventory = [...families.flatMap(id => ["low", "medium", "high"].map(level => `${id}-${level}\t${id} (${level})`)), "gemini-pro-orchestrator-neon\tOrchestrator (Neon)"].join("\n");
// What the fake `agy models` prints: the same, plus Claude's rows, and one that Pi must drop.
const CLAUDE = ["claude-opus-5-5", "claude-sonnet-5-5"];
const served = [inventory, ...CLAUDE.flatMap(id => ["low", "medium", "high"].map(level => `${id}-${level}\t${id} (${level})`)), "gpt-oss-120b-medium\tGPT-OSS 120B (Medium)"].join("\n");
describe("family effort resolution", () => {
	it("makes all 13 published variants reachable through five Pi models", () => {
		const models = parseAgyCatalogue(inventory);
		expect(models).toHaveLength(5);
		for (const id of families)
			for (const level of ["low", "medium", "high"]) {
				expect(resolveAgySelection(toAgyProviderModel(models.find(m => m.id === id)!), level)).toEqual({ nativeModel: `${id}-${level}`, nativeEffort: level });
			}
		const fixed = toAgyProviderModel(models.find(m => m.id === "gemini-pro-orchestrator-neon")!);
		expect(fixed.reasoning).toBe(false);
		expect(resolveAgySelection(fixed, undefined)).toEqual({ nativeModel: "gemini-pro-orchestrator-neon" });
	});
	it("explicitly hides unsupported levels rather than substituting a native default", () => {
		const m = toAgyProviderModel(parseAgyCatalogue(inventory)[0]);
		expect(m.thinkingLevelMap).toEqual({ off: null, minimal: null, low: `${m.id}-low`, medium: `${m.id}-medium`, high: `${m.id}-high`, xhigh: null, max: null });
		for (const level of [undefined, "off", "minimal", "xhigh", "max"])
			expect(() => resolveAgySelection(m, level)).toThrow(/model or effort/);
		expect(() => resolveAgySelection(toAgyProviderModel({ id: "agy-select-model", name: "Retired AGY entry", variants: {}, fixed: "agy-select-model" }), "high")).toThrow(/Open \/model/);
	});
	it("reads the effort from the end of any Gemini name, max and minimal included, and leaves max out of the display name", () => {
		const models = parseAgyCatalogue("gemini-future-model-max\tFuture model (Max)\ngemini-future-model-minimal\tFuture model (Minimal)\ngemini-future-model-high\tFuture model (High)");
		expect(models).toHaveLength(1);
		const m = toAgyProviderModel(models[0]);
		expect(m).toMatchObject({ id: "gemini-future-model", name: "Future model (AGY agent)", reasoning: true });
		for (const level of ["minimal", "high", "max"]) expect(resolveAgySelection(m, level)).toEqual({ nativeModel: `gemini-future-model-${level}`, nativeEffort: level });
	});
	it("leaves minimal out of the display name when it is the first row", () => {
		expect(parseAgyCatalogue("gemini-future-model-minimal\tFuture model (Minimal)")[0].name).toBe("Future model");
	});
	it("refuses a saved effort entry that names another model's row", () => {
		const m = toAgyProviderModel(parseAgyCatalogue("gemini-foo-high\tFoo (High)")[0]);
		expect(() => resolveAgySelection({ ...m, thinkingLevelMap: { high: "gemini-bar-high" } }, "high")).toThrow(AGY_COPY.unsupported);
	});
	it("keeps a row whose whole name after gemini- is an effort word as one model Pi can select", () => {
		const m = toAgyProviderModel(parseAgyCatalogue("gemini-high\tGemini High")[0]);
		expect(m).toMatchObject({ id: "gemini-high", reasoning: false });
		expect(resolveAgySelection(m, "off")).toEqual({ nativeModel: "gemini-high" });
	});
	it("offers only the efforts AGY lists for a model", () => {
		const m = toAgyProviderModel(parseAgyCatalogue("gemini-4-argon-low\tArgon Low")[0]);
		expect(resolveAgySelection(m, "low").nativeModel).toBe("gemini-4-argon-low");
		expect(() => resolveAgySelection(m, "high")).toThrow();
	});
	it.each([
		["first", ["gemini-foo\tFoo", "gemini-foo-high\tFoo (High)"]],
		["last", ["gemini-foo-high\tFoo (High)", "gemini-foo\tFoo"]],
	])("drops a bare row listed %s when its name has effort rows, and keeps every other model", (_, rows) => {
		const models = parseAgyCatalogue([...rows, "gemini-4-neon-high\tGemini Neon (High)", "gemini-pro-orchestrator\tOrchestrator (Carbon)"].join("\n"));
		expect(models).toEqual([
			{ id: "gemini-foo", name: "Foo", variants: { high: "gemini-foo-high" } },
			{ id: "gemini-4-neon", name: "Gemini Neon", variants: { high: "gemini-4-neon-high" } },
			{ id: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)", variants: {}, fixed: "gemini-pro-orchestrator" },
		]);
	});
	// Decisions 2026-11-22, the model catalogue for AGY 1.5.14. The list is the saved output of the real `agy models` (23 rows).
	describe("AGY 1.5.14's model list", () => {
		const real = readFileSync(join(import.meta.dirname, "test-support/fixtures/agy-models-1.5.14.txt"), "utf8");
		const efforts = (id: string) => { const m = toAgyProviderModel(parseAgyCatalogue(real).find(x => x.id === id)!); return Object.entries(m.thinkingLevelMap as Record<string, string | null>).filter(([, v]) => v !== null).map(([k]) => k); };
		it("keeps the Gemini and Claude rows: Neon and Hydrogen with low to xhigh, Argon, Flash and Claude with low to high, and each Orchestrator as one model with no effort", () => {
			const models = parseAgyCatalogue(real);
			expect(efforts("gemini-4-neon")).toEqual(["low", "medium", "high", "xhigh"]);
			expect(efforts("gemini-4-hydrogen")).toEqual(["low", "medium", "high", "xhigh"]);
			for (const id of ["gemini-4-argon", "gemini-3.8-flash", ...CLAUDE]) expect(efforts(id)).toEqual(["low", "medium", "high"]);
			for (const id of ["gemini-pro-orchestrator-neon", "gemini-pro-orchestrator-g1-pro"]) {
				const m = toAgyProviderModel(models.find(x => x.id === id)!);
				expect(m.reasoning).toBe(false);
				expect(efforts(id)).toEqual([]);
				expect(resolveAgySelection(m, undefined)).toEqual({ nativeModel: id });
			}
			// GPT-OSS never reaches Pi's model list.
			expect(models.map(m => m.id).sort()).toEqual([...CLAUDE, "gemini-3.8-flash", "gemini-4-argon", "gemini-4-hydrogen", "gemini-4-neon", "gemini-pro-orchestrator-g1-pro", "gemini-pro-orchestrator-neon"]);
			expect(real.split("\n").filter(l => /^(claude-|gpt-oss)/.test(l))).toHaveLength(7);
		});
		it("resolves a Claude model's efforts to the rows AGY lists, by its name, and refuses the ones it lacks (#pi-115)", () => {
			const [sonnet] = parseAgyCatalogue(["low", "medium", "high"].map(level => `claude-sonnet-5-5-${level}\tClaude Sonnet 5.5 (${level[0].toUpperCase()}${level.slice(1)})`).join("\n"));
			expect(sonnet).toMatchObject({ id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" });
			const model = toAgyProviderModel(sonnet);
			expect(model.name).toBe("Claude Sonnet 5.5 (AGY agent)");
			for (const level of ["low", "medium", "high"]) expect(resolveAgySelection(model, level)).toEqual({ nativeModel: `claude-sonnet-5-5-${level}`, nativeEffort: level });
			for (const level of ["xhigh", "off", undefined]) expect(() => resolveAgySelection(model, level)).toThrow(/does not support the requested model or effort/);
		});
		it("refuses a model that's neither Gemini nor Claude with the unsupported copy, so a chat saved on one fails safe", () => {
			expect(() => resolveAgySelection(toAgyProviderModel({ id: "gpt-oss-120b-medium", name: "GPT-OSS 120B", variants: {}, fixed: "gpt-oss-120b-medium" }), undefined)).toThrow(/does not support the requested model or effort/);
			// The same models as Pi's catalogue held them before: a restored cache row is refused too.
			expect(parseAgyCatalogue("gpt-oss-120b-medium\tGPT-OSS 120B (Medium)")).toEqual([]);
		});
		it("names a family without its effort, whichever row comes first, and leaves xhigh null where AGY lists no such row", () => {
			expect(parseAgyCatalogue("gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)\ngemini-4-neon-high\tGemini 4 Neon (High)")[0]).toMatchObject({ id: "gemini-4-neon", name: "Gemini 4 Neon" });
			expect(toAgyProviderModel(parseAgyCatalogue(real).find(x => x.id === "gemini-4-argon")!).thinkingLevelMap).toMatchObject({ xhigh: null, max: null });
		});
		it("resolves Neon xhigh to the exact listed row and refuses xhigh where the family lists none", () => {
			const neon = toAgyProviderModel(parseAgyCatalogue(real).find(x => x.id === "gemini-4-neon")!), argon = toAgyProviderModel(parseAgyCatalogue(real).find(x => x.id === "gemini-4-argon")!);
			expect(resolveAgySelection(neon, "xhigh")).toEqual({ nativeModel: "gemini-4-neon-xhigh", nativeEffort: "xhigh" });
			expect(() => resolveAgySelection(argon, "xhigh")).toThrow(/model or effort/);
		});
	});
	// AGY 1.5.16 (Decisions 2026-11-24): the saved output of the real `agy models` (27 rows).
	it("groups AGY 1.5.16's Carbon rows into one model with low to high, so its effort can change inside a chat", () => {
		const models = parseAgyCatalogue(readFileSync(join(import.meta.dirname, "test-support/fixtures/agy-models-1.5.16.txt"), "utf8"));
		expect(models.map(m => m.id).sort()).toEqual([...CLAUDE, "gemini-3.8-flash", "gemini-4-argon", "gemini-4-carbon", "gemini-4-hydrogen", "gemini-4-neon", "gemini-pro-orchestrator", "gemini-pro-orchestrator-argon", "gemini-pro-orchestrator-neon"]);
		const carbon = toAgyProviderModel(models.find(m => m.id === "gemini-4-carbon")!);
		expect(carbon).toMatchObject({ name: "Gemini 4 Carbon (AGY agent)", reasoning: true });
		for (const level of ["low", "medium", "high"]) expect(resolveAgySelection(carbon, level)).toEqual({ nativeModel: `gemini-4-carbon-${level}`, nativeEffort: level });
		expect(() => resolveAgySelection(carbon, "xhigh")).toThrow(/model or effort/);
		for (const id of ["gemini-pro-orchestrator", "gemini-pro-orchestrator-argon", "gemini-pro-orchestrator-neon"]) expect(resolveAgySelection(toAgyProviderModel(models.find(m => m.id === id)!), undefined)).toEqual({ nativeModel: id });
	});
	it("shows each of AGY 1.6.2's Gemini and Claude models once, with the efforts AGY lists for it", () => {
		const models = parseAgyCatalogue(readFileSync(join(import.meta.dirname, "test-support/fixtures/agy-models-1.6.2.txt"), "utf8")).map(toAgyProviderModel);
		const shown = Object.fromEntries(models.map(m => [m.id, [m.name, ...Object.entries(m.thinkingLevelMap as Record<string, string | null>).filter(([, v]) => v !== null).map(([k]) => k)]]));
		expect(shown).toEqual({
			"gemini-4-neon": ["Gemini Neon (AGY agent)", "low", "medium", "high", "xhigh"],
			"gemini-4-carbon": ["Gemini Carbon (AGY agent)", "low", "medium", "high"],
			"gemini-helium": ["Gemini Helium (AGY agent)", "low", "medium", "high", "xhigh"],
			"gemini-4-hydrogen": ["Gemini Hydrogen (AGY agent)", "low", "medium", "high", "xhigh"],
			"gemini-pro-orchestrator-neon": ["Orchestrator (Neon) (AGY agent)"],
			"gemini-pro-orchestrator": ["Orchestrator (Carbon) (AGY agent)"],
			...Object.fromEntries([["claude-opus-5-5", "Claude Opus 5.5"], ["claude-sonnet-5-5", "Claude Sonnet 5.5"]].map(([id, name]) => [id, [`${name} (AGY agent)`, "low", "medium", "high"]])),
		});
		expect(resolveAgySelection(models.find(m => m.id === "gemini-helium")!, "medium")).toEqual({ nativeModel: "gemini-helium-medium", nativeEffort: "medium" });
	});
	it.each(["", "bad", "x\tName\textra", "x\tOne\nx\tTwo", "x\tName\u001b[2J", "x\t", "../id\tName"])("rejects malformed or ambiguous metadata %j", raw => {
		expect(() => parseAgyCatalogue(raw)).toThrow();
	});
});
import { afterEach, vi } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync, appendFileSync, existsSync, readFileSync, chmodSync, symlinkSync, statSync } from "node:fs";
import { join } from "node:path";
import { createRbfAgy, AGY_PROVIDER, AGY_API, AGY_COPY, AGY_PROVENANCE, readAgyPolicy, readAgyCatalogue, sameAgyPolicy, acpPolicyArgs, projectAgyFooter, projectAgyThinking, type AgyRetirementSeal } from "./rbf-agy.js";
import { parseVersion, sanitizeDisplayText, versionAtLeast } from "./lib/agy-native.js";
// A21.13-17 times the provider's branch check; every other test passes through to the real function.
const branchTiming = vi.hoisted(() => ({ on: false, ms: 0, calls: 0 }));
const savedReads = vi.hoisted(() => ({ calls: 0 }));
vi.mock("./lib/agy-recovery.js", async original => {
	const actual = await original<typeof import("./lib/agy-recovery.js")>();
	return { ...actual, readSavedSession(...args: Parameters<typeof actual.readSavedSession>) { savedReads.calls++; return actual.readSavedSession(...args); }, branchFingerprint(entries: readonly any[]) {
		if (!branchTiming.on) return actual.branchFingerprint(entries);
		const start = performance.now();
		try { return actual.branchFingerprint(entries); } finally { branchTiming.ms += performance.now() - start; branchTiming.calls++; }
	} };
});
const roots = process.env.PI214_TEST_ROOT ?? process.env.RBF_AGY_TEST_ROOT ?? process.env.RBF_AGY_TEST_TMP;
if (!roots) throw new Error("Resolve PI214_TEST_ROOT with eng-use-external-tmp before tests");
mkdirSync(roots, { recursive: true });
const retained: Array<{
	close(): Promise<void>;
	logs(): any[];
}> = [];
// A21.3-6: across every case of this file, no start of the fake `agy` carries `--print` (the deleted CLI route) or is anything but `acp` or `models`.
afterEach(async () => {
	const cli: string[][] = [];
	for (const h of retained.splice(0)) {
		cli.push(...cliLaunches(h.logs()));
		await h.close();
	}
	expect(cli, "a start of the fake agy that only the CLI route made").toEqual([]);
});
/** `mode` is `slow-metadata` for a fake `agy models` that answers after 5 s; every other value is the plain fake. */
export function harness(mode = "normal", opts: {
	root?: string;
	cwd?: string;
	seal?: AgyRetirementSeal;
	policy?: string;
	mode?: string;
	persist?: boolean;
	/** The fake `agy acp` server's modes (test-support/agy-acp-fake.cjs). */
	acp?: string;
	argv?: string[];
	piVersion?: string;
	trace?: (event: string, payload: any) => void;
	presentApproval?: ApprovalPresenter;
	presentQuestion?: FormPresenter;
	approvalReviewTimeoutMs?: number;
	cancelGraceMs?: number;
	/** How long AGY must be silent before a wake turn ends. */
	wakeQuietMs?: number;
	/** How long a wake waits for Pi's turn before the owner gives it up (15 s in use). */
	wakeAttachMs?: number;
	beforeStart?: (entries: any[]) => void;
	/** The agent dir holding `settings.json` (`agyCompactAt`): a private `<root>/agent-dir` unless given, so no case reads Tom's real settings. Pass `undefined` to use Pi's own `getAgentDir()`. */
	agentDir?: string | undefined;
	/** The `agy` the provider starts, in place of the harness's inline fake (A21.12-14 passes `agy-host-shim.cjs`). */
	executable?: string;
	/** pi-21.9: the list of subagents the provider fills; a case passes its own to stub the writes. */
	subagents?: AgySubagents;
} = {}) {
	const subagents = opts.subagents ?? new AgySubagents();
	const root = opts.root ?? mkdtempSync(join(roots!, "case-")), log = join(root, "native.jsonl"), exe = join(root, "fake-agy.cjs");
	// The one fake `agy`: `models` prints the list a real `agy models` would (Gemini rows and the Claude and GPT-OSS rows Pi must drop; `slow-metadata` holds it for 5 s), anything else is the fake ACP server.
	writeFileSync(exe, `#!${process.execPath}
const args = process.argv.slice(2);
if (args[0] === "models") {
	require("node:fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args }) + "\\n");
	const out = ${JSON.stringify(served)};
	if (${JSON.stringify(mode)} === "slow-metadata") setTimeout(() => process.stdout.write(out), 5000); else process.stdout.write(out);
}
else require(${JSON.stringify(join(import.meta.dirname, "test-support/agy-acp-fake.cjs"))})(${JSON.stringify({ log, mode: opts.acp ?? "", release: join(root, "release") })});
`);
	chmodSync(exe, 0o700);
	const sessionFile = join(root, 'pi.jsonl');
	if (!existsSync(sessionFile)) writeFileSync(sessionFile, JSON.stringify({ type: 'session', version: 3, id: `pi-${root}`, cwd: root, timestamp: new Date().toISOString() }) + '\n');
	const entries: any[] = readFileSync(sessionFile, 'utf8').trim().split('\n').slice(1).map(line => JSON.parse(line));
	let seq = entries.length;
	let registration: any;
	const handlers = new Map<string, Function[]>();
	let model: any = full(toAgyProviderModel(parseAgyCatalogue(inventory).find(m => m.id === 'gemini-3.8-flash')!));
	const sm = { getBranch: () => entries, getEntries: () => entries, getLeafId: () => entries.at(-1)?.id ?? null, getSessionId: () => `pi-${root}`, getSessionFile: () => opts.persist === false ? undefined : join(root, 'pi.jsonl') };
	const sent: { message: any; options: any }[] = [];
	/** What the extension sent as Tom's next message, and the editor's text, which the extension reads and sets when it hands a held message back. */
	const userMessages: { text: string; options: any }[] = [];
	const editor = { text: '' };
	const state = { busy: false };
	const ctx: any = { mode: opts.mode ?? 'tui', hasUI: true, isIdle: () => !state.busy, cwd: opts.cwd ?? root, sessionManager: sm, model, ui: { notify: vi.fn(), setStatus: vi.fn(), setWidget: vi.fn(), getEditorText: () => editor.text, setEditorText: (text: string) => { editor.text = text; } } };
	const append = (value: any) => { const entry = { id: `e${++seq}`, parentId: sm.getLeafId(), ...value }; entries.push(entry); appendFileSync(sessionFile, JSON.stringify(entry) + "\n"); return entry; };
	const commands = new Map<string, { description: string; handler: (args: string, ctx: any) => Promise<void> }>();
	const pi: any = { on: (name: string, fn: Function) => handlers.set(name, [...(handlers.get(name) ?? []), fn]), registerCommand: (name: string, def: any) => commands.set(name, def), registerFlag: vi.fn(), registerEntryRenderer: vi.fn(), registerMessageRenderer: vi.fn(), getFlag: () => opts.policy, appendEntry: (type: string, data: any) => append({ type: 'custom', customType: type, data }), registerProvider: (_id: string, value: any) => registration = value, sendMessage: (message: any, options: any) => { sent.push({ message, options }); }, sendUserMessage: (text: string, options: any) => { userMessages.push({ text, options }); } };
	createRbfAgy({ executable: opts.executable ?? exe, agentDir: "agentDir" in opts ? opts.agentDir : join(root, "agent-dir"), piVersion: opts.piVersion ?? '1.4.0', argv: opts.argv ?? [], seal: opts.seal ?? {}, trace: opts.trace, presentApproval: opts.presentApproval, presentQuestion: opts.presentQuestion, approvalReviewTimeoutMs: opts.approvalReviewTimeoutMs, cancelGraceMs: opts.cancelGraceMs, wakeQuietMs: opts.wakeQuietMs, wakeAttachMs: opts.wakeAttachMs, subagents })(pi);
	const emit = async (name: string, event: any = {}) => {
		let out: any;
		for (const fn of handlers.get(name) ?? [])
			out = await fn(event, ctx);
		return out;
	};
	opts.beforeStart?.(entries);
	const ready = emit('session_start');
	const h = {
		root, entries, ctx, pi, registration, emit, ready, full, append, sent, state, userMessages, editor, subagents, commands,
		logs: () => {
			try {
				return readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(x => JSON.parse(x));
			}
			catch {
				return [];
			}
		},
		async request(text: string, extra: any = {}) { await ready; const message = { role: 'user', content: [{ type: 'text', text }], timestamp: Date.now() }; append({ type: 'message', message }); return registration.streamSimple(model, { systemPrompt: 'NEVER FORWARD THIS SYSTEM', messages: [message] }, { reasoning: 'high', ...extra }).result(); },
		/** Like request(), but returns the event stream. `shape` sets the user message content and any messages Pi puts after it in the context. */
		async stream(text: string, extra: any = {}, shape: { content?: any[]; after?: any[] } = {}) { await ready; const message = { role: 'user', content: shape.content ?? [{ type: 'text', text }], timestamp: Date.now() }; append({ type: 'message', message }); return registration.streamSimple(model, { systemPrompt: 'NEVER FORWARD THIS SYSTEM', messages: [message, ...(shape.after ?? [])] }, { reasoning: 'high', ...extra }); },
		async persist(message: any) { await emit('message_end', { message }); append({ type: 'message', message }); await emit('turn_end', { message, toolResults: [] }); await emit('agent_end', { messages: [message] }); },
		async select(m: any) { const previousModel = model; model = m; ctx.model = m; await emit('model_select', { model: m, previousModel }); },
		async close() { await ready; await emit('session_shutdown'); },
	};
	retained.push(h);
	return h;
}
function full(m: any): any { return { ...m, api: AGY_API, provider: AGY_PROVIDER, baseUrl: 'stdio://agy' }; }
const body = (m: any) => m.content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');

// What the CLI route's tests used to prove about the provider as a whole, now on the ACP route (the CLI route is deleted, Decisions 2026-11-22): the host it admits, the catalogue, the settings file,
// the compaction and branch-summary guard, the stop notice. Helpers declared further down (`run`, `launches`, `received`) are only used inside the cases.
const metadataLaunches = (h: ReturnType<typeof harness>) => h.logs().filter(x => x.args?.[0] === 'models');
async function finishedTurn(h: ReturnType<typeof harness>, text: string) { const out = await run(h, text); await h.persist(out.message); return out; }
describe('host and metadata admission', () => {
	it.each([{ mode: 'rpc' }, { mode: 'json' }, { mode: 'print' }, { persist: false }, { argv: ['--sandbox'] }, { piVersion: '0.85.1' }])('refuses excluded host %j without starting AGY', async (opts) => {
		const h = harness('normal', { acp: '', ...opts });
		expect((await run(h, 'Task')).message.stopReason).toBe('error');
		expect(launches(h)).toEqual([]);
		expect(received(h, 'session/prompt')).toEqual([]);
	});
	it('refreshes the catalogue with no model selection and no chat started', async () => {
		const h = harness();
		await h.ready;
		const publish = vi.fn();
		const models = await h.registration.refreshModels({ allowNetwork: true, signal: new AbortController().signal, publish });
		expect(models).toHaveLength(5 + CLAUDE.length);
		expect(publish).toHaveBeenCalledOnce();
		expect(launches(h).map(l => l.args)).toEqual([['models']]);
	});
	it('starts no metadata process during factory creation or startup cache refresh', async () => {
		const h = harness();
		await h.ready;
		expect(h.logs()).toEqual([]);
		const models = await h.registration.refreshModels({ allowNetwork: false, stored: undefined });
		expect(models).toHaveLength(0);
		expect(h.logs()).toEqual([]);
	});
});
describe('settings file', () => {
	it('freezes what it read and notices a change, without ever writing the file', () => {
		const root = mkdtempSync(join(roots, 'policy-')), file = join(root, 'policy.json'), raw = '{"enableTerminalSandbox":true}';
		writeFileSync(file, raw, { mode: 0o600 });
		const p = readAgyPolicy(file)!;
		expect(acpPolicyArgs(p)).toEqual(['--sandbox']);
		expect(sameAgyPolicy(p, file)).toBe(true);
		expect(readFileSync(file, 'utf8')).toBe(raw);
		writeFileSync(file, '{}');
		expect(sameAgyPolicy(p, file)).toBe(false);
	});
	it('rejects invalid, non-owned-mode, symlink and nonabsolute policy inputs', () => {
		const root = mkdtempSync(join(roots, 'policy-')), file = join(root, 'bad.json');
		writeFileSync(file, '[]', { mode: 0o600 });
		expect(() => readAgyPolicy(file)).toThrow();
		writeFileSync(file, '{}');
		chmodSync(file, 0o666);
		expect(() => readAgyPolicy(file)).toThrow();
		chmodSync(file, 0o600);
		const link = join(root, 'link');
		symlinkSync(file, link);
		expect(() => readAgyPolicy(link)).toThrow();
		expect(() => readAgyPolicy('relative.json')).toThrow();
	});
	it.each(['missing', 'relative', 'invalid'])('an initial %s settings file starts no AGY process', async (kind) => {
		const root = mkdtempSync(join(roots, 'initial-policy-')), file = join(root, 'policy.json');
		if (kind === 'invalid') writeFileSync(file, '[]', { mode: 0o600 });
		const h = harness('normal', { policy: kind === 'relative' ? 'relative.json' : file });
		expect((await run(h, 'No dispatch')).message.stopReason).toBe('error');
		expect(h.logs()).toEqual([]);
	});
});
describe('model catalogue discovery', () => {
	it('says where it looked when AGY is not there', async () => {
		await expect(readAgyCatalogue('/nowhere/agy')).rejects.toThrow("AGY wasn't found at /nowhere/agy");
	});
	it('cancels the metadata read before it spawns and while its worker is pending', async () => {
		const h = harness('slow-metadata');
		await h.ready;
		const before = new AbortController();
		before.abort();
		await expect(readAgyCatalogue(join(h.root, 'fake-agy.cjs'), before.signal)).rejects.toThrow(/cancelled/);
		expect(h.logs()).toEqual([]);
		const during = new AbortController();
		const pending = readAgyCatalogue(join(h.root, 'fake-agy.cjs'), during.signal);
		const observed = expect(pending).rejects.toThrow(/cancelled/);
		await vi.waitFor(() => expect(metadataLaunches(h)).toHaveLength(1));
		during.abort();
		await observed;
		expect(launches(h).filter(l => l.args[0] !== 'models')).toEqual([]);
	});
	it('loads exact cached capabilities without starting anything', async () => {
		const h = harness();
		await h.ready;
		const stored = parseAgyCatalogue(inventory).map(m => full(toAgyProviderModel(m)));
		const rows = await h.registration.refreshModels({ allowNetwork: false, stored: { models: stored } });
		expect(rows.map((m: any) => m.id)).toEqual(stored.map(m => m.id));
		expect(h.logs()).toEqual([]);
	});
	it('rejects over-byte and over-row catalogue bounds without inference', () => {
		expect(() => parseAgyCatalogue('x'.repeat(256 * 1024 + 1))).toThrow(/too large/);
		expect(() => parseAgyCatalogue(Array.from({ length: 513 }, (_, i) => `m${i}\tModel ${i}`).join('\n'))).toThrow(/too large/);
	});
	it('registers an empty catalogue without a startup work-model substitution', async () => {
		const h = harness(); await h.ready;
		expect(h.registration.models).toEqual([]);
		expect(h.logs()).toEqual([]);
	});
	it('discovers only real native models with no task input', async () => {
		const h = harness(); await h.ready;
		const rows = await h.registration.refreshModels({ allowNetwork: true, publish: async () => {} });
		expect(rows.map((m: any) => m.id)).toEqual([...families, 'gemini-pro-orchestrator-neon', ...CLAUDE]);
		expect(launches(h).map(l => l.args)).toEqual([['models']]);
	});
	it('keeps GPT-OSS rows out of the model list and Claude rows in it, from the native list and from a restored cache (#pi-115)', async () => {
		const h = harness(); await h.ready;
		const online = await h.registration.refreshModels({ allowNetwork: true, publish: async () => {} });
		expect(online.map((m: any) => m.id).filter((id: string) => !id.startsWith('gemini-'))).toEqual(CLAUDE);
		const real = full(toAgyProviderModel(parseAgyCatalogue(inventory)[0]));
		const claude = full(toAgyProviderModel({ id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', variants: { low: 'claude-sonnet-5-5-low', high: 'claude-sonnet-5-5-high' } }));
		const gpt = full(toAgyProviderModel({ id: 'gpt-oss-120b-medium', name: 'GPT-OSS 120B', variants: {}, fixed: 'gpt-oss-120b-medium' }));
		const cached = await h.registration.refreshModels({ allowNetwork: false, stored: { models: [claude, gpt, real] } });
		expect(cached.map((m: any) => m.id)).toEqual([claude.id, real.id]);
		expect(h.logs()).toEqual([{ args: ['models'] }]); // the one native `agy models` of the online refresh; the cache load starts nothing
	});
	it('drops the retired placeholder from a restored cache while preserving real rows', async () => {
		const h = harness(); await h.ready;
		const real = full(toAgyProviderModel(parseAgyCatalogue(inventory)[0]));
		const retired = full(toAgyProviderModel({ id: 'agy-select-model', name: 'AGY — select a model', variants: {}, fixed: 'agy-select-model' }));
		const rows = await h.registration.refreshModels({ allowNetwork: false, stored: { models: [retired, real] } });
		expect(rows.map((m: any) => m.id)).toEqual([real.id]);
		expect(h.logs()).toEqual([]);
	});
});
describe('selected-provider summary and compaction isolation', () => {
	it('blocks summary generation on AGY before any chat exists', async () => {
		const h = harness();
		await h.ready;
		const result = await h.emit('session_before_tree', { preparation: { userWantsSummary: true } });
		expect(result?.summary?.summary).toContain('AGY branch summaries are unavailable');
		expect(h.logs()).toEqual([]);
	});
	it('restores neighboring provider compaction after AGY departure', async () => {
		const h = harness();
		await finishedTurn(h, 'First');
		await h.select({ ...h.ctx.model, provider: 'pi21-fake-neighbor' });
		expect(await h.emit('session_before_compact')).toEqual({});
		expect(received(h, 'session/prompt')).toHaveLength(1);
	});
	it('restores neighboring provider branch summaries after AGY departure', async () => {
		const h = harness();
		await finishedTurn(h, 'First');
		await h.select({ ...h.ctx.model, provider: 'pi21-fake-neighbor' });
		expect(await h.emit('session_before_tree', { preparation: { userWantsSummary: true } })).toEqual({});
		expect(received(h, 'session/prompt')).toHaveLength(1);
	});
});
const accounting = (h: ReturnType<typeof harness>) => h.ctx.ui.setWidget.mock.calls.filter((call: any[]) => call[0] === 'rbf-agy-accounting' && call[1] !== undefined).map((call: any[]) => call[1]);
describe('removed AGY accounting notices', () => {
	it('clears the legacy notice on reopen even when history contains AGY', async () => {
		const h = harness();
		await h.ready;
		h.ctx.sessionManager.getEntries = () => [{ type: 'message', id: 'past', message: { role: 'assistant', provider: AGY_PROVIDER, api: AGY_API, content: [] } }];
		expect(h.ctx.sessionManager.getBranch()).toEqual([]);
		await h.emit('session_start');
		expect(accounting(h)).toEqual([]);
	});
	it('clears for a clean new session without clearing unrelated widget keys', async () => {
		const h = harness();
		await finishedTurn(h, 'First');
		expect(accounting(h)).toEqual([]);
		h.entries.splice(0);
		h.ctx.sessionManager.getSessionId = () => h.root + '-new';
		await h.emit('session_start');
		expect(accounting(h)).toEqual([]);
		expect(h.ctx.ui.setWidget).toHaveBeenCalledWith('rbf-agy-accounting', undefined);
		expect(h.ctx.ui.setWidget.mock.calls.every((call: any[]) => ['rbf-agy-accounting', 'rbf-agy-activity', 'rbf-agy-checking', 'rbf-agy-stop', 'rbf-agy-preview', 'rbf-agy-challenge'].includes(call[0]))).toBe(true);
	});
});
const stopWidget = (h: ReturnType<typeof harness>) => h.ctx.ui.setWidget.mock.calls.filter((call: any[]) => call[0] === 'rbf-agy-stop').at(-1)?.[1];
describe('idle stop advisory lifetime', { timeout: 30000 }, () => {
	it('shows verified idle retirement before new work without changing resource proof', async () => {
		const h = harness();
		await finishedTurn(h, 'First');
		expect(await h.emit('session_before_switch')).toEqual({});
		expect(stopWidget(h)).toEqual([ACP_COPY.stopped]);
		expect(h.logs().filter(x => x.eof)).toHaveLength(1);
	});
	it('retains an earlier unverified stop across a new factory without becoming an admission block', async () => {
		const seal: AgyRetirementSeal = {};
		const old = harness('normal', { seal, acp: 'ignore-eof' });
		await finishedTurn(old, 'First');
		await old.emit('session_before_switch');
		expect(seal.owner).toBeUndefined();
		expect(stopWidget(old)).toEqual(['Earlier AGY work', AGY_COPY.stopUnknown]);
		const next = harness('normal', { seal });
		await next.ready;
		expect(stopWidget(next)).toEqual(['Earlier AGY work', AGY_COPY.stopUnknown]);
		expect((await run(next, 'Fresh work')).message.stopReason).toBe('stop');
		expect(received(next, 'session/prompt')).toHaveLength(1);
		expect(stopWidget(next)).toEqual(['Earlier AGY work', AGY_COPY.stopUnknown]);
		await next.close();
		expect((seal as any).stopNotice).toBe('unverified');
	});
	it('clears a positive advisory on acquisition and ignores a duplicate older close disclosure', async () => {
		const seal: AgyRetirementSeal = {};
		const old = harness('normal', { seal });
		await finishedTurn(old, 'First');
		await old.emit('session_before_switch');
		expect((seal as any).stopNotice).toBe('stopped');
		const next = harness('normal', { seal });
		const pending = run(next, 'New work');
		await vi.waitFor(() => expect(received(next, 'session/prompt')).toHaveLength(1), { timeout: 3000, interval: 10 });
		expect(stopWidget(next)).toBeUndefined();
		await old.emit('session_shutdown');
		expect((seal as any).stopNotice).toBeUndefined();
		expect((await pending).message.stopReason).toBe('stop');
	});
});
describe('display text', () => {
	it('removes terminal and bidi controls from what it draws', () => {
		expect(sanitizeDisplayText('before\x1b[2J\x9b31m‮after')).not.toMatch(/[\x1b\x9b‮]/);
	});
});

describe('Pi presentation and usage truth', () => {
	it('preserves age/badge/model while hiding sentinels, token totals and price', () => {
		const result = projectAgyFooter(['path', '◷ 2m | ↑20k ↓1.2k R8k CH40% $0.123 0.0%/1000M (auto)  (agy-harness) gemini-3.8-flash • high', 'sh:2'], 120);
		expect(result[1]).toContain('◷ 2m');
		expect(result[1]).toContain('AGY context: unknown');
		expect(result[1]).toContain('gemini-3.8-flash');
		expect(result[1]).not.toMatch(/1000M|\$|↑20k|CH40/);
		expect(result[2]).toBe('sh:2');
	});
	it('changes only AGY effort token hints, retaining host controls', () => {
		const result = projectAgyThinking(['Thinking Level', 'Shift+Tab cycles thinking levels in-session', 'high Deep reasoning (~16k tokens)', 'Enter to select'], 80).join('\n');
		expect(result).toContain('(AGY tier)');
		// .3 changes effort between turns of one AGY chat; "conversation" would send Tom to /new, which drops AGY's context.
		expect(result).toContain('selects effort for the next AGY turn');
		expect(result).not.toContain('conversation');
		expect(result).not.toContain('16k');
		expect(result).toContain('Enter to select');
	});
});
import { installAgyOfflineGuard, reserveAgyOfflineRoot } from "./test-support/agy-offline-guard.js";
describe("offline harness provider guard", () => {
	it.each(["google", "openai", "codex-harness", undefined])("handles input before a non-fake provider can receive it: %s", async (provider) => {
		const handlers = new Map<string, Function>();
		const record = vi.fn();
		installAgyOfflineGuard({ on: (name: string, fn: Function) => handlers.set(name, fn) } as any, record);
		const result = await handlers.get("input")!({ text: "public fake test prompt" }, { model: { provider, id: "gemini-3.8-flash" }, ui: { notify: vi.fn() } });
		expect(result).toEqual({ action: "handled" });
		expect(record.mock.calls[0][0]).toBe("offline_provider_refused");
	});
	it.each(["agy-harness", "pi21-fake-neighbor"])("permits only explicitly injected fake-provider IDs: %s", async (provider) => {
		const handlers = new Map<string, Function>();
		installAgyOfflineGuard({ on: (name: string, fn: Function) => handlers.set(name, fn) } as any, vi.fn());
		expect(await handlers.get("input")!({ text: "fake" }, { model: { provider, id: "fixture" } })).toEqual({ action: "continue" });
	});
});
describe("offline guard fault containment and exclusive roots", () => {
	it.each(["record", "notify", "both"])("never throws/continues rejected Google input if %s fails", async (fault) => {
		const handlers = new Map<string, Function>();
		const record = () => {
			if (fault !== "notify")
				throw new Error("disk failed");
		};
		installAgyOfflineGuard({ on: (name: string, fn: Function) => handlers.set(name, fn) } as any, record);
		const ctx = {
			model: { provider: "google", id: "gemini-3.8-flash" }, ui: {
				notify() {
					if (fault !== "record")
						throw new Error("UI failed");
				}
			}
		};
		expect(await handlers.get("input")!({}, ctx)).toEqual({ action: "handled" });
	});
	it("refuses even allowed fake input when evidence recording fails", async () => {
		const handlers = new Map<string, Function>();
		installAgyOfflineGuard({ on: (name: string, fn: Function) => handlers.set(name, fn) } as any, () => { throw new Error("disk failed"); });
		expect(await handlers.get("input")!({}, { model: { provider: "agy-harness", id: "fixture" } })).toEqual({ action: "handled" });
	});
	it("refuses invalidated context getters rather than throwing open", async () => {
		const handlers = new Map<string, Function>();
		installAgyOfflineGuard({ on: (name: string, fn: Function) => handlers.set(name, fn) } as any, vi.fn());
		expect(await handlers.get("input")!({}, { get model() { throw new Error("stale"); } })).toEqual({ action: "handled" });
	});
	it("atomically refuses existing profile/evidence roots and symlinks without touching them", () => {
		const root = mkdtempSync(join(roots, "exclusive-")), fresh = join(root, "new"), sentinel = join(root, "auth-sentinel");
		writeFileSync(sentinel, "UNCHANGED");
		reserveAgyOfflineRoot(fresh);
		expect(() => reserveAgyOfflineRoot(fresh)).toThrow();
		expect(() => reserveAgyOfflineRoot(root)).toThrow();
		const link = join(root, "link");
		symlinkSync(fresh, link);
		expect(() => reserveAgyOfflineRoot(link)).toThrow();
		expect(readFileSync(sentinel, "utf8")).toBe("UNCHANGED");
	});
});
import { AGY_COMPLETION, AGY_DISPATCH, AGY_REFUSAL, AGY_ACP_WAKE, AGY_WAKE_GONE, RECOVERY_COPY } from "./lib/agy-recovery.js";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { ACP_COPY, AcpOwner } from "./lib/agy-acp-session.js";
import { AGY_ACP_CONVERSATION, AGY_ACP_DISPATCH, AGY_ACP_COMPLETION, AGY_ACP_REFUSAL, AGY_ACP_PERMISSION, AGY_ACP_QUESTION, entryFingerprint, fingerprint, readSavedSession, selectAcpContinuation } from "./lib/agy-recovery.js";
/** The anchor of a branch that resumes its own conversation; any other way on fails the test. */
const anchorOf = (...a: Parameters<typeof selectAcpContinuation>) => { const next = selectAcpContinuation(...a); if (next && next.kind !== "resume") throw new Error(`expected a resume, got ${next.kind}`); return next?.anchor; };
import { AGY_ACP_ACTIVITY, AGY_HISTORY_FAILURE } from "./lib/agy-history.js";
import { AGY_QUESTION_CLOSED, agyFormConfig, parseAgyQuestionForm, recordAnswers, type FormPresenter } from "./lib/agy-acp-question.js";
import { ACP_QUESTION_ANSWERED_LINE, ACP_QUESTION_CLOSED_LINE, ACP_QUESTION_ERROR_MESSAGE, ACP_QUESTION_LINE, ACP_QUESTION_STOPPED_LINE, ACP_QUESTION_UNDELIVERED_LINE, ApprovalDialog, formatAgyAcpPermissionLine, formatAgyAcpQuestionLines, type ApprovalPresenter, type ApprovalView } from "./lib/agy-acp-approval.js";
import { challengeText, createAgyQuestionFormComponent } from "./lib/question-form.js";
import { CLI_BORN_COPY, retrySafe } from "./rbf-agy.js";
import { isRetryableAssistantError } from "@earendil-works/pi-ai";
import { AcpRpcError } from "./lib/agy-acp.js";
import { AgySubagents } from "./lib/agy-subagents.js";
import { startWireLog, type WireLogRun } from "./test-support/agy-wire-log-env.js";
import { base64Of, jpegBytes, pngBytes, sha256 } from "./test-support/agy-test-images.js";
import { cliLaunches } from "./test-support/agy-launch-check.js";

// Every ACP test runs createRbfAgy({ executable }) against test-support/agy-acp-fake.cjs. Nothing here starts real AGY.
type Harness = ReturnType<typeof harness>;
const launches = (h: Harness) => h.logs().filter(x => x.args);
const received = (h: Harness, method: string) => h.logs().filter(x => x.in?.method === method).map(x => x.in);
/** True once the fake's `question-in-grace` turn can take a cancel. Waiting for the prompt frame instead leaves a few ms in which the fake drops the cancel. */
const graceReady = (h: Harness) => h.logs().some(x => x.inGraceReady);
const recordsOf = (h: Harness, type: string) => h.entries.filter(e => e.type === "custom" && e.customType === type);
const acpRecords = (h: Harness) => h.entries.filter(e => e.type === "custom" && String(e.customType).startsWith("rbf-agy-")).map(e => e.customType);
/** What Pi draws for a message: its text blocks, then the error message for an error or abort (Pi adds "Error: " in front of an error's). */
const shown = (m: any) => [body(m), m.stopReason === "error" || m.stopReason === "aborted" ? m.errorMessage : ""].filter(Boolean).join("\n");
/** Writes each entry the fake sees, so a test can read the order in which records and frames happened. */
function traceEntries(h: Harness) {
	const append = h.pi.appendEntry;
	h.pi.appendEntry = (type: string, data: any) => { appendFileSync(join(h.root, "native.jsonl"), JSON.stringify({ entry: type }) + "\n"); return append(type, data); };
}
const timeline = (h: Harness) => h.logs().flatMap(x => x.in ? [x.in.method] : x.entry ? ["entry:" + x.entry] : []);
const streamedText = (m: any) => m.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
/** pi-ai's retry.js from the installed Pi, found the way the host checks find Pi: through the `pi` shim. */
function installedPiRetry(): string | undefined {
	try {
		const shim = execFileSync("which", ["pi"], { encoding: "utf8" }).trim(), target = readFileSync(shim, "utf8").split("# cmd-shim-target=")[1]?.trim();
		if (!target) return undefined;
		const root = realpathSync(dirname(dirname(dirname(realpathSync(target))))), ai = join(dirname(root), "pi-ai", "dist/utils/retry.js");
		return existsSync(ai) ? ai : undefined;
	}
	catch { return undefined; }
}
async function run(h: Harness, text: string, extra: any = {}, shape: { content?: any[]; after?: any[] } = {}) {
	const stream = await h.stream(text, extra, shape), events: any[] = [];
	for await (const event of stream) events.push(event);
	return { events, message: await stream.result() };
}
/** Builds a Pi session file that already holds `entries` after one user message, then opens it with the ACP fake. */
function seeded(entries: any[], options: { offBranch?: boolean; acp?: string; beforeStart?: (entries: any[]) => void } = {}) {
	const root = mkdtempSync(join(roots!, "route-")), sessionId = `pi-${root}`;
	const at = (n: number) => new Date(Date.UTC(2026, 10, 9, 12, 0, n)).toISOString();
	const earlierAnswer = { type: "message", message: { role: "assistant", content: [{ type: "text", text: "earlier answer" }], api: "x", provider: "other", model: "m", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: Date.parse(at(3)) } };
	const chain = [{ type: "model_change", provider: AGY_PROVIDER, modelId: "gemini-3.8-flash" }, { type: "message", message: { role: "user", content: [{ type: "text", text: "Earlier question" }], timestamp: Date.parse(at(2)) } }, earlierAnswer, ...entries];
	const lines = chain.map((body, i) => ({ id: String(i + 10).padStart(8, "0"), parentId: i === 0 ? null : String(i + 9).padStart(8, "0"), timestamp: at(i + 1), ...body }));
	writeFileSync(join(root, "pi.jsonl"), [{ type: "session", version: 3, id: sessionId, cwd: root, timestamp: at(0) }, ...lines].map(l => JSON.stringify(l)).join("\n") + "\n");
	const h = harness("normal", { root, acp: options.acp ?? "", beforeStart: options.beforeStart });
	if (options.offBranch) {
		// As after /tree back to the model change: the records stay in the file but leave the current branch.
		const off = new Set(lines.slice(1).map(l => l.id)), sm = h.ctx.sessionManager, byId = () => new Map(h.entries.map((e: any) => [e.id, e]));
		sm.getLeafId = () => h.entries.filter((e: any) => !off.has(e.id)).at(-1)?.id ?? null;
		sm.getBranch = () => { const map = byId(), out: any[] = []; for (let id = sm.getLeafId(); id; id = map.get(id).parentId) out.unshift(map.get(id)); return out; };
	}
	return h;
}
const custom = (customType: string, data: any = {}) => ({ type: "custom", customType, data });
const ACP_CHAT = [custom(AGY_ACP_CONVERSATION, { acpSessionId: "acp-old", cwd: "/x", piSessionId: "p" }), custom(AGY_ACP_DISPATCH, { acpSessionId: "acp-old" }), custom(AGY_ACP_COMPLETION, { acpSessionId: "acp-old" })];

/** The line Pi shows for a message typed into a chat the CLI route started (Decisions 2026-11-22, ER9). */
const CLI_BORN = "This chat used AGY's old CLI route, which Pi no longer runs. Your message was not sent. Use /new to start a new AGY chat.";
const cliBornFixtures: [string, any[], boolean?][] = [
	["rbf-agy-conversation/v1, -dispatch/v1 and -completion/v1 on the current branch", [custom(AGY_PROVENANCE, { conversationId: "c" }), custom(AGY_DISPATCH), custom(AGY_COMPLETION)]],
	["only rbf-agy-completion/v1, on another branch", [custom(AGY_COMPLETION)], true],
	["only rbf-agy-refusal/v1", [custom(AGY_REFUSAL)]],
	["a legacy agy_controlled tool call", [{ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: "t", name: "agy_controlled", arguments: {} }], stopReason: "toolUse", timestamp: 1 } }]],
];
// Decisions 2026-11-22: the CLI route (`agy --print`) is deleted, so a message in a chat it started is refused with a plain line, with nothing sent, no AGY process started and no AGY record written.
describe("pi-21.3 CLI-born refusal", () => {
	it("uses the brief's line, character for character", () => { expect(CLI_BORN_COPY).toBe(CLI_BORN); });
	const agyRecords = (h: Harness) => h.entries.filter(e => String(e.customType ?? "").startsWith("rbf-agy-")).map(e => e.customType);
	it.each(cliBornFixtures)("refuses the next message in a session with %s, starts no AGY process and writes no AGY record", async (_name, entries, offBranch) => {
		const h = seeded(entries, { offBranch }), recordsBefore = agyRecords(h), { message } = await run(h, "Continue");
		expect(message.stopReason).toBe("error");
		expect(shown(message)).toBe(CLI_BORN);
		expect(h.logs()).toEqual([]); // the fake logs every start: no `acp`, no `--print`, no `models`, no `--version`
		await h.persist(message);
		expect(agyRecords(h)).toEqual(recordsBefore);
		expect(h.logs()).toEqual([]);
	});

	it.each(cliBornFixtures)("refuses it the same way after a reload: %s", async (_name, entries, offBranch) => {
		const first = seeded(entries, { offBranch });
		await first.close();
		const reopened = harness("normal", { root: first.root, acp: "" });
		await reopened.ready;
		if (offBranch) {
			const off = new Set(reopened.entries.slice(1).map((e: any) => e.id)), sm = reopened.ctx.sessionManager, byId = () => new Map(reopened.entries.map((e: any) => [e.id, e]));
			sm.getLeafId = () => reopened.entries.filter((e: any) => !off.has(e.id)).at(-1)?.id ?? null;
			sm.getBranch = () => { const map = byId(), out: any[] = []; for (let id = sm.getLeafId(); id; id = map.get(id).parentId) out.unshift(map.get(id)); return out; };
		}
		const { message } = await run(reopened, "Continue after the reload");
		expect(shown(message)).toBe(CLI_BORN);
		expect(reopened.logs()).toEqual([]);
	});

	it("refuses before any other check: an AGY command in the text, an image, and a block that is neither text nor image", async () => {
		const h = seeded([custom(AGY_PROVENANCE, { conversationId: "c" })]);
		expect(shown((await run(h, "/goal finish")).message)).toBe(CLI_BORN);
		expect(shown((await run(h, "ignored", {}, { content: [{ type: "image", data: "AAAA", mimeType: "image/png" }, { type: "text", text: "what is this" }] })).message)).toBe(CLI_BORN);
		expect(shown((await run(h, "ignored", {}, { content: [{ type: "audio", data: "AAAA", mimeType: "audio/wav" }, { type: "text", text: "what is this" }] })).message)).toBe(CLI_BORN);
		expect(h.logs()).toEqual([]);
	});

	it("does not refuse a session with only ACP records or with no AGY record, and starts `acp` for it", async () => {
		const plain = seeded([]), { message } = await run(plain, "Continue");
		expect(message.stopReason).toBe("stop");
		expect(launches(plain).map(l => l.args)).toEqual([["acp"]]);
		const acpOnly = seeded(ACP_CHAT, { offBranch: true }), started = await run(acpOnly, "Continue");
		expect(started.message.stopReason).toBe("stop");
		expect(launches(acpOnly)).toHaveLength(1);
	});
});

describe("pi-21.3 ACP route rule", () => {
	it("sends an ACP chat that is no longer live to the ACP route, whose recovery chain refuses these hand-written records", async () => {
		const h = seeded(ACP_CHAT), { message } = await run(h, "Continue");
		expect(shown(message)).toBe(RECOVERY_COPY.mismatch);
		expect(launches(h)).toEqual([]);
	});

	it("starts a new ACP chat when its ACP records sit only on another branch", async () => {
		const h = seeded(ACP_CHAT, { offBranch: true }), { message } = await run(h, "Continue");
		expect(message.stopReason).toBe("stop");
		expect(launches(h)).toHaveLength(1);
		expect(recordsOf(h, AGY_ACP_CONVERSATION)).toHaveLength(2);
	});

	it.each([
		["no AGY record", []],
		["only other extensions' entries", [custom("rbf-cache-guardian/state", { warmedAt: 1 }), custom("some-other-extension")]],
		["only activity records", [custom("rbf-agy-activity/v1"), custom("rbf-agy-activity/v2")]],
	])("starts an ACP chat for a session with %s", async (_name, entries) => {
		const h = seeded(entries as any[]), { message } = await run(h, "Continue");
		expect(message.stopReason).toBe("stop");
		expect(launches(h).map(l => l.args)).toEqual([["acp"]]);
	});
});

describe("pi-21.3 ACP new chat and streaming", () => {
	it("starts nothing until the first send, then one `acp` child in the session folder", async () => {
		const h = harness("normal", { acp: "" });
		await h.ready;
		expect(h.logs()).toEqual([]);
		await run(h, "Hello");
		expect(launches(h).map(l => l.args)).toEqual([["acp"]]);
		expect(launches(h)[0].cwd).toBe(realpathSync(h.root));
		expect(received(h, "initialize")).toHaveLength(1);
		expect(received(h, "session/new")).toHaveLength(1);
		expect(h.logs().some(x => x.args && x.args[0] === "models")).toBe(false);
	});

	it("writes the conversation record, then the dispatch, before the one prompt, and the completion after the saved answer", async () => {
		const h = harness("normal", { acp: "" });
		traceEntries(h);
		const { message } = await run(h, "Hello");
		expect(timeline(h)).toEqual(["initialize", "session/new", "entry:" + AGY_ACP_CONVERSATION, "session/set_config_option", "session/set_config_option", "entry:" + AGY_ACP_DISPATCH, "session/prompt"]);
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toEqual([]);
		await h.persist(message);
		const [conversation] = recordsOf(h, AGY_ACP_CONVERSATION), [dispatch] = recordsOf(h, AGY_ACP_DISPATCH), [completion] = recordsOf(h, AGY_ACP_COMPLETION);
		expect(Object.keys(conversation.data).sort()).toEqual(["acpSessionId", "cwd", "piSessionId", "sessionFile"]);
		expect(conversation.data).toEqual({ acpSessionId: expect.stringMatching(/^fake-acp-/), cwd: realpathSync(h.root), piSessionId: h.ctx.sessionManager.getSessionId(), sessionFile: realpathSync(join(h.root, "pi.jsonl")) });
		expect(dispatch.data).toMatchObject({ acpSessionId: conversation.data.acpSessionId, model: "gemini-3.8-flash", effort: "high", policyHash: null, previousCompletionId: null });
		expect(dispatch.data.userId).toBe(h.entries.find(e => e.type === "message" && e.message.role === "user").id);
		expect(completion.data).toMatchObject({ acpSessionId: conversation.data.acpSessionId, dispatchId: dispatch.id, outcome: "stop", model: "gemini-3.8-flash", effort: "high" });
		expect(acpRecords(h)).toEqual([AGY_ACP_CONVERSATION, AGY_ACP_DISPATCH, AGY_ACP_COMPLETION]);
	});

	it("streams three chunks as three deltas and saves one answer equal to their concatenation", async () => {
		const h = harness("normal", { acp: "" }), { events, message } = await run(h, "Hello");
		expect(events.filter(e => e.type === "text_delta").map(e => e.delta)).toEqual(["Hello", " from", " ACP."]);
		expect(events.map(e => e.type)).toEqual(["start", "text_start", "text_delta", "text_delta", "text_delta", "text_end", "done"]);
		expect(message.content).toEqual([{ type: "text", text: "Hello from ACP." }]);
		expect(message.stopReason).toBe("stop");
		expect(message.provider).toBe(AGY_PROVIDER);
		expect(message.model).toBe("gemini-3.8-flash");
	});

	it("gives the same events, answer and saved records when AGY 1.5.14 sends usage_update frames at start, after each settings call, between chunks and between turns", async () => {
		const quiet = harness("normal", { acp: "" }), noisy = harness("normal", { acp: "usage-updates" });
		const a = await run(quiet, "Hello"), b = await run(noisy, "Hello");
		expect(b.events.map(e => e.type)).toEqual(a.events.map(e => e.type));
		expect(b.events.filter(e => e.type === "text_delta").map(e => e.delta)).toEqual(["Hello", " from", " ACP."]);
		expect(b.message).toMatchObject({ stopReason: "stop", content: [{ type: "text", text: "Hello from ACP." }], usage: a.message.usage });
		await noisy.persist(b.message);
		await quiet.persist(a.message);
		expect(acpRecords(noisy)).toEqual(acpRecords(quiet));
		expect(noisy.logs().filter(x => x.out?.params?.update?.sessionUpdate === "usage_update").length).toBeGreaterThanOrEqual(6);
		await vi.waitFor(() => expect(noisy.logs().some(x => x.usageAfterTurn)).toBe(true));
		await new Promise(r => setTimeout(r, 30));
		const [dispatch] = recordsOf(noisy, AGY_ACP_DISPATCH), [completion] = recordsOf(noisy, AGY_ACP_COMPLETION);
		expect(completion.data).toMatchObject({ dispatchId: dispatch.id, outcome: "stop", model: "gemini-3.8-flash", effort: "high" });
		expect(received(noisy, "session/set_config_option").map(m => [m.params.configId, m.params.value])).toEqual(received(quiet, "session/set_config_option").map(m => [m.params.configId, m.params.value]));
	});

	it("continues the same session after a usage_update between turns, with no new settings call and the same chain", async () => {
		const h = harness("normal", { acp: "usage-updates" });
		await h.persist((await run(h, "First")).message);
		await vi.waitFor(() => expect(h.logs().some(x => x.usageAfterTurn)).toBe(true));
		await new Promise(r => setTimeout(r, 30));
		const second = await run(h, "Second");
		expect(second.message.stopReason).toBe("stop");
		expect(body(second.message)).toBe("Hello from ACP.");
		await h.persist(second.message);
		expect(launches(h)).toHaveLength(1);
		expect(received(h, "session/set_config_option")).toHaveLength(2);
		expect(received(h, "session/prompt").map(m => m.params.prompt[0].text)).toEqual(["First", "Second"]);
		const [first, again] = recordsOf(h, AGY_ACP_DISPATCH), completions = recordsOf(h, AGY_ACP_COMPLETION);
		expect(first.data.previousCompletionId).toBeNull();
		expect(again.data.previousCompletionId).toBe(completions[0].id);
		expect(completions).toHaveLength(2);
	});

	it("maps AGY's usage and keeps cost at zero", async () => {
		const h = harness("normal", { acp: "" }), { message } = await run(h, "Hello");
		expect(message.usage).toMatchObject({ input: 4331, output: 60, cacheRead: 48051, cacheWrite: 0, totalTokens: 52442, cost: { total: 0 } });
	});

	it("streams thought chunks as thinking and keeps the text block separate", async () => {
		const h = harness("normal", { acp: "" }), { events, message } = await run(h, "[thought] go");
		expect(events.filter(e => e.type === "thinking_delta").map(e => e.delta)).toEqual(["Thinking it over."]);
		expect(message.content).toEqual([{ type: "thinking", thinking: "Thinking it over." }, { type: "text", text: "Done." }]);
	});

	it("saves an empty answer as one literal empty text block, with no placeholder text", async () => {
		const h = harness("normal", { acp: "" }), { message } = await run(h, "[empty] go");
		expect(message.stopReason).toBe("stop");
		expect(message.content).toEqual([{ type: "text", text: "" }]);
	});

	it("keeps the four facts apart: Pi's selection, the acknowledged pair, the answer, and no attribution field", async () => {
		const h = harness("normal", { acp: "" });
		const { message } = await run(h, "Hello", { reasoning: "low" });
		await h.persist(message);
		const [dispatch] = recordsOf(h, AGY_ACP_DISPATCH), [completion] = recordsOf(h, AGY_ACP_COMPLETION), saved = h.entries.find(e => e.type === "message" && e.message.role === "assistant");
		expect(saved.message.model).toBe("gemini-3.8-flash");
		expect([dispatch.data.model, dispatch.data.effort]).toEqual(["gemini-3.8-flash", "low"]);
		expect([completion.data.model, completion.data.effort]).toEqual(["gemini-3.8-flash", "low"]);
		expect(completion.data.assistantId).toBe(saved.id);
		expect(completion.data.assistantFingerprint).toBe(entryFingerprint(saved));
		for (const data of [dispatch.data, completion.data]) expect(Object.keys(data).filter(k => /execut|attribut/i.test(k))).toEqual([]);
	});

	it("continues the same ACP session for the next message without a new child or any settings call", async () => {
		const h = harness("normal", { acp: "" });
		await h.persist((await run(h, "First")).message);
		await h.persist((await run(h, "Second")).message);
		expect(launches(h)).toHaveLength(1);
		expect(received(h, "session/new")).toHaveLength(1);
		expect(received(h, "session/prompt").map(m => m.params.prompt[0].text)).toEqual(["First", "Second"]);
		expect(received(h, "session/set_config_option")).toHaveLength(2);
		const [first, second] = recordsOf(h, AGY_ACP_DISPATCH), completions = recordsOf(h, AGY_ACP_COMPLETION);
		expect(first.data.previousCompletionId).toBeNull();
		expect(second.data.previousCompletionId).toBe(completions[0].id);
		expect(completions).toHaveLength(2);
	});

	it("never resends a user message: a second call for the same message is refused and sends nothing", async () => {
		const h = harness("normal", { acp: "" });
		await h.persist((await run(h, "Only once")).message);
		const user = h.entries.filter(e => e.type === "message" && e.message.role === "user").at(-1);
		const again = await h.registration.streamSimple(h.ctx.model, { messages: [user.message] }, { reasoning: "high" }).result();
		expect(again.stopReason).toBe("error");
		expect(shown(again)).toContain("will not resend");
		expect(received(h, "session/prompt")).toHaveLength(1);
	});

	it("says earlier Pi messages are not transferred when the chat starts after an answer, and not otherwise", async () => {
		const h = seeded([]);
		await run(h, "Now ask AGY");
		expect(h.ctx.ui.notify).toHaveBeenCalledWith(AGY_COPY.cold, "info");
		const clean = harness("normal", { acp: "" });
		await run(clean, "Hello");
		expect(clean.ctx.ui.notify).not.toHaveBeenCalledWith(AGY_COPY.cold, expect.anything());
	});

	// Cold review F7: ER2 says the notice is for earlier non-AGY answers. AGY's own refusal of a first message is not one.
	it("shows no cold notice when the only earlier answer is AGY's own refusal, and still shows it when another provider answered before", async () => {
		const audio = { content: [{ type: "audio", data: "AAAA", mimeType: "audio/wav" }, { type: "text", text: "what is this" }] };
		const own = harness("normal", { acp: "" });
		const refused = await run(own, "ignored", {}, audio);
		expect(refused.message.stopReason).toBe("error");
		await own.persist(refused.message);
		const { message } = await run(own, "Now a plain message");
		expect(message.stopReason).toBe("stop");
		expect(own.ctx.ui.notify).not.toHaveBeenCalledWith(AGY_COPY.cold, expect.anything());
		const other = seeded([]);
		const refusedAfterOther = await run(other, "ignored", {}, audio);
		expect(refusedAfterOther.message.stopReason).toBe("error");
		await other.persist(refusedAfterOther.message);
		await run(other, "Now a plain message");
		expect(other.ctx.ui.notify).toHaveBeenCalledWith(AGY_COPY.cold, "info");
	});

	it("tolerates a system message after the user message in the context, as Pi 1.5.0 can send", async () => {
		const h = harness("normal", { acp: "" });
		const { message } = await run(h, "Hello", {}, { after: [{ role: "system", content: "Tools changed." }] });
		expect(message.stopReason).toBe("stop");
		expect(received(h, "session/prompt")[0].params.prompt[0].text).toBe("Hello");
	});
});

describe("pi-21.3 ACP refusals before anything is sent", () => {
	const audio = { content: [{ type: "audio", data: "AAAA", mimeType: "audio/wav" }, { type: "text", text: "what is this" }] };
	const AUDIO_COPY = "AGY takes text and images only. Your message was not sent.";

	it("refuses a block that is neither text nor image in the first message before any child starts, and writes no ACP record", async () => {
		const h = harness("normal", { acp: "" }), { message } = await run(h, "ignored", {}, audio);
		expect(shown(message)).toBe(AUDIO_COPY);
		expect(launches(h)).toEqual([]);
		await h.persist(message);
		expect(acpRecords(h)).toEqual([]);
	});

	it("refuses audio in a live chat without a prompt, then saves a refusal record naming the user message and the error answer", async () => {
		const h = harness("normal", { acp: "" });
		await h.persist((await run(h, "First")).message);
		const refusal = await run(h, "ignored", {}, audio);
		expect(shown(refusal.message)).toBe(AUDIO_COPY);
		expect(received(h, "session/prompt")).toHaveLength(1);
		await h.persist(refusal.message);
		const [record] = recordsOf(h, AGY_ACP_REFUSAL), users = h.entries.filter(e => e.type === "message" && e.message.role === "user"), errors = h.entries.filter(e => e.type === "message" && e.message.stopReason === "error");
		expect(record.data).toMatchObject({ userId: users.at(-1).id, userFingerprint: entryFingerprint(users.at(-1)), assistantId: errors[0].id, assistantFingerprint: entryFingerprint(errors[0]), completionId: recordsOf(h, AGY_ACP_COMPLETION)[0].id, conversationEntryId: recordsOf(h, AGY_ACP_CONVERSATION)[0].id });
		const next = await run(h, "Still working");
		expect(next.message.stopReason).toBe("stop");
	});

	it("draws a refusal once: the copy is the error message, and no text block or text event repeats it (Pi adds its own \"Error: \" line)", async () => {
		const h = harness("normal", { acp: "" }), { events, message } = await run(h, "/goal finish the report");
		expect(message.errorMessage).toBe(ACP_COPY.agyCommand("goal"));
		expect(message.content).toEqual([]);
		expect(events.map(e => e.type)).toEqual(["error"]);
	});

	it("refuses a message starting with an AGY command once AGY's list has arrived, keeps the session open and sends nothing", async () => {
		const h = harness("normal", { acp: "" }), refused = await run(h, "/goal finish the report");
		expect(shown(refused.message)).toBe(ACP_COPY.agyCommand("goal"));
		expect(received(h, "session/prompt")).toEqual([]);
		await h.persist(refused.message);
		expect(recordsOf(h, AGY_ACP_REFUSAL)).toHaveLength(1);
		const next = await run(h, "A plain message");
		expect(next.message.stopReason).toBe("stop");
		expect(launches(h)).toHaveLength(1);
	});

	it("refuses slash text it cannot check after waiting 2 s for a list that never arrives, but sends plain text at once", async () => {
		const h = harness("normal", { acp: "no-commands" });
		const plain = Date.now();
		const ok = await run(h, "hello");
		expect(ok.message.stopReason).toBe("stop");
		expect(Date.now() - plain).toBeLessThan(1500);
		await h.persist(ok.message);
		const started = Date.now(), slashed = await run(h, "/goal now");
		expect(shown(slashed.message)).toBe(ACP_COPY.listMissing("goal"));
		expect(Date.now() - started).toBeGreaterThanOrEqual(1800);
		expect(received(h, "session/prompt")).toHaveLength(1);
	}, 15000);

	it("does not treat a path-like first word as an AGY command", async () => {
		const h = harness("normal", { acp: "" }), { message } = await run(h, "/etc/hosts has two lines?");
		expect(message.stopReason).toBe("stop");
	});

	it("refuses a model AGY does not offer, with nothing sent, and records the refusal", async () => {
		const h = harness("normal", { acp: "lacks-flash" }), { message } = await run(h, "Hello");
		expect(shown(message)).toBe(ACP_COPY.unsupported);
		expect(received(h, "session/set_config_option")).toEqual([]);
		expect(received(h, "session/prompt")).toEqual([]);
		await h.persist(message);
		expect(recordsOf(h, AGY_ACP_REFUSAL)).toHaveLength(1);
		expect(recordsOf(h, AGY_ACP_DISPATCH)).toEqual([]);
	});
});

describe("pi-21.3 ACP settings change", () => {
	const row = (id: string) => full(toAgyProviderModel(parseAgyCatalogue(inventory).find(m => m.id === id)!));
	const sets = (h: Harness) => received(h, "session/set_config_option").map(m => [m.params.configId, m.params.value]);
	const ids = (h: Harness) => recordsOf(h, AGY_ACP_DISPATCH).map(r => [r.data.model, r.data.effort]);
	/** Pi's own steps when Tom picks a model and a thinking level, then sends: select, level event, request, persist. */
	async function send(h: Harness, text: string, pick: { model?: string; level?: string; previous?: string } = {}) {
		if (pick.model) await h.select(row(pick.model));
		if (pick.level) await h.emit("thinking_level_select", { level: pick.level, previousLevel: pick.previous ?? "high" });
		const out = await run(h, text, pick.level ? { reasoning: pick.level } : {});
		await h.persist(out.message);
		return out;
	}

	it("keeps one ACP session across an unchanged, model-only, effort-only, combined and switch-back change, setting only what differs", async () => {
		const h = harness("normal", { acp: "" });
		await send(h, "first");                                                       // flash / high
		expect(sets(h)).toEqual([["model", "gemini-3.8-flash"], ["thought_level", "high"]]);
		await send(h, "unchanged");
		expect(sets(h)).toHaveLength(2);
		await send(h, "model only", { model: "gemini-4-hydrogen", level: "high" });    // sonnet / high
		expect(sets(h).slice(2)).toEqual([["model", "gemini-4-hydrogen"]]);
		await send(h, "effort only", { level: "low", previous: "high" });              // sonnet / low
		expect(sets(h).slice(3)).toEqual([["thought_level", "low"]]);
		await send(h, "combined", { model: "gemini-3.8-flash", level: "medium", previous: "low" }); // flash / medium
		expect(sets(h).slice(4)).toEqual([["model", "gemini-3.8-flash"], ["thought_level", "medium"]]);
		await send(h, "switch back", { model: "gemini-4-hydrogen", level: "low", previous: "medium" }); // sonnet / low again
		expect(sets(h).slice(6)).toEqual([["model", "gemini-4-hydrogen"], ["thought_level", "low"]]);
		expect(ids(h)).toEqual([["gemini-3.8-flash", "high"], ["gemini-3.8-flash", "high"], ["gemini-4-hydrogen", "high"], ["gemini-4-hydrogen", "low"], ["gemini-3.8-flash", "medium"], ["gemini-4-hydrogen", "low"]]);
		expect(received(h, "session/prompt")).toHaveLength(6);
		expect(launches(h)).toHaveLength(1);
		expect(received(h, "session/new")).toHaveLength(1);
		expect(new Set(recordsOf(h, AGY_ACP_COMPLETION).map(r => r.data.acpSessionId)).size).toBe(1);
	});

	it("for a fixed-effort model sends a model call only and records the thinking level AGY reports as the effort", async () => {
		const h = harness("normal", { acp: "" });
		await send(h, "first");
		await send(h, "fixed", { model: "gemini-pro-orchestrator-neon" });
		expect(sets(h).slice(2)).toEqual([["model", "gemini-pro-orchestrator-neon"]]);
		// Only the model is checked. The thinking level is whatever AGY holds ("high", left by the first turn), and that is what is recorded.
		expect(ids(h).at(-1)).toEqual(["gemini-pro-orchestrator-neon", "high"]);
	});

	it.each([
		["a reply that does not show the requested pair", "wrong-ack"],
		["a partial acknowledgement: the effort call fails after the model call went through", "effort-fails"],
	])("sends no prompt after %s, keeps the conversation and sends on once a supported setting is picked", async (_name, mode) => {
		const h = harness("normal", { acp: mode });
		const refused = await run(h, "first");
		expect(shown(refused.message)).toBe(ACP_COPY.notConfirmed);
		expect(received(h, "session/prompt")).toEqual([]);
		await h.persist(refused.message);
		expect(recordsOf(h, AGY_ACP_DISPATCH)).toEqual([]);
		expect(recordsOf(h, AGY_ACP_REFUSAL)).toHaveLength(1);
		if (mode === "effort-fails") {
			const next = await send(h, "fixed effort needs no effort call", { model: "gemini-pro-orchestrator-neon" });
			expect(next.message.stopReason).toBe("stop");
			expect(launches(h)).toHaveLength(1);
		}
	});

	// Cold review F7: the copy table's row "Cancel after the conversation was lost".
	it("says the conversation cannot continue when a newer selection cancels the change and AGY is lost before it answers", async () => {
		const h = harness("normal", { acp: "hold-set,die-on-release" });
		const pending = run(h, "first");
		await vi.waitFor(() => expect(received(h, "session/set_config_option").length).toBeGreaterThan(0));
		await h.emit("thinking_level_select", { level: "low", previousLevel: "high" });
		writeFileSync(join(h.root, "release"), "go"); // AGY dies instead of answering the held call
		const cancelled = await pending;
		expect(shown(cancelled.message)).toBe(ACP_COPY.changeCancelledLost);
		expect(ACP_COPY.changeCancelledLost).toBe("AGY change cancelled. Your message was not sent. This conversation cannot continue. Use /new after AGY cleanup completes.");
		expect(received(h, "session/prompt")).toEqual([]);
		await h.persist(cancelled.message);
		const next = await run(h, "second");
		expect(shown(next.message)).toContain("AGY context has ended");
	});

	it("refuses and sends no prompt when a newer selection arrives while the pair is being checked, then uses the newer one", async () => {
		const h = harness("normal", { acp: "hold-set" });
		const pending = run(h, "first");
		await vi.waitFor(() => expect(received(h, "session/set_config_option").length).toBeGreaterThan(0));
		await h.emit("thinking_level_select", { level: "low", previousLevel: "high" });
		writeFileSync(join(h.root, "release"), "go"); // AGY's replies were held until the selection changed
		const cancelled = await pending;
		expect(shown(cancelled.message)).toBe(ACP_COPY.changeCancelled);
		expect(received(h, "session/prompt")).toEqual([]);
		await h.persist(cancelled.message);
		// Let the echoes of the abandoned check land first, as the seconds Tom takes to send again would.
		await vi.waitFor(() => expect(h.logs().filter(x => x.out?.params?.update?.sessionUpdate === "config_option_update").length).toBeGreaterThanOrEqual(2)); // two, or four when the client's second pass ran too
		await new Promise(r => setTimeout(r, 30));
		const next = await run(h, "second", { reasoning: "low" });
		await h.persist(next.message);
		expect(next.message.stopReason).toBe("stop");
		expect(ids(h)).toEqual([["gemini-3.8-flash", "low"]]);
		expect(launches(h)).toHaveLength(1);
	});

	it("lets a running turn keep its pair when the selection changes: no retire, one prompt, and the new pair is set on the next send", async () => {
		const h = harness("normal", { acp: "" });
		const turn = run(h, "[hold] go");
		await vi.waitFor(() => expect(received(h, "session/prompt")).toHaveLength(1));
		await h.select(row("gemini-4-hydrogen"));
		h.append({ type: "model_change", provider: AGY_PROVIDER, modelId: "gemini-4-hydrogen" });
		await h.emit("thinking_level_select", { level: "low", previousLevel: "high" });
		h.append({ type: "thinking_level_change", thinkingLevel: "low" });
		expect(h.logs().some(x => x.eof)).toBe(false);
		writeFileSync(join(h.root, "release"), "go");
		const { message } = await turn;
		expect(message.stopReason).toBe("stop");
		expect(message.model).toBe("gemini-3.8-flash");
		await h.persist(message);
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toHaveLength(1);
		expect(ids(h)).toEqual([["gemini-3.8-flash", "high"]]);
		expect(h.ctx.model.id).toBe("gemini-4-hydrogen");
		const next = await run(h, "next", { reasoning: "low" });
		expect(next.message.model).toBe("gemini-4-hydrogen");
		expect(sets(h).slice(2)).toEqual([["model", "gemini-4-hydrogen"], ["thought_level", "low"]]);
		expect(h.logs().some(x => x.eof)).toBe(false);
	});

	it.each(["echo:recorded", "echo:after-replies", "echo:effort-after-prompt", "echo:after-prompt", "echo:missing-model", "echo:same-chunk:model", "echo:same-chunk:thought_level", "echo:same-chunk:all"])("sends one prompt and shows no divergence with %s", async mode => {
		const h = harness("normal", { acp: mode });
		const { message } = await send(h, "first");
		expect({ stopReason: message.stopReason, errorMessage: message.errorMessage }).toEqual({ stopReason: "stop", errorMessage: undefined }); // a failure prints the error's own text
		expect(received(h, "session/prompt")).toHaveLength(1);
		const again = await send(h, "second");
		expect({ stopReason: again.message.stopReason, errorMessage: again.message.errorMessage }).toEqual({ stopReason: "stop", errorMessage: undefined });
		expect(sets(h)).toHaveLength(2);
		expect(received(h, "session/prompt")).toHaveLength(2);
	});

	it("re-sends both settings once when an echo arrives before its own reply: four calls, then one prompt", async () => {
		const h = harness("normal", { acp: "echo:before-reply" });
		const { message } = await send(h, "first");
		expect(message.stopReason).toBe("stop");
		expect(sets(h)).toHaveLength(4);
		expect(received(h, "session/prompt")).toHaveLength(1);
	});

	it("after an update between turns re-sends both settings, and records the effort the reply reported", async () => {
		const h = harness("normal", { acp: "" });
		await h.emit("thinking_level_select", { level: "low", previousLevel: "high" });
		await send(h, "[late-echo] first", { level: "low" });
		await vi.waitFor(() => expect(h.logs().some(x => x.lateEchoSent)).toBe(true), { timeout: 5000 }); await new Promise(r => setTimeout(r, 30));
		await send(h, "second", { level: "medium", previous: "low" });
		expect(sets(h).slice(2)).toEqual([["model", "gemini-3.8-flash"], ["thought_level", "medium"]]);
		expect(ids(h)).toEqual([["gemini-3.8-flash", "low"], ["gemini-3.8-flash", "medium"]]);
	});

	it("refuses that send when the effort reply does not show the selected level, and records no dispatch for it", async () => {
		const h = harness("normal", { acp: "wrong-effort" });
		await send(h, "[late-echo] first", { level: "low" });
		await vi.waitFor(() => expect(h.logs().some(x => x.lateEchoSent)).toBe(true), { timeout: 5000 }); await new Promise(r => setTimeout(r, 30));
		const refused = await run(h, "second", { reasoning: "medium" });
		expect(shown(refused.message)).toBe(ACP_COPY.notConfirmed);
		expect(received(h, "session/prompt")).toHaveLength(1);
		await h.persist(refused.message);
		expect(ids(h)).toEqual([["gemini-3.8-flash", "low"]]);
	});

	it("ends eligibility with the divergence copy when AGY changes the model during the turn, keeps the answer, saves no completion and refuses the next send", async () => {
		const h = harness("normal", { acp: "" });
		const { message } = await run(h, "[diverge] go");
		expect(message.stopReason).toBe("error");
		expect(shown(message)).toContain("Answered anyway.");
		expect(shown(message)).toContain("AGY reported different settings for this turn. The task may have run. Review its results before sending again.");
		await h.persist(message);
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toEqual([]);
		const next = await run(h, "again");
		expect(shown(next.message)).toBe(AGY_COPY.ended);
		expect(received(h, "session/prompt")).toHaveLength(1);
	});

	it("shows `AGY — checking conversation` while the pair is set and checked, clears it, and adds no pending or applied line", async () => {
		const h = harness("normal", { acp: "slow-set:60" });
		const widget = h.ctx.ui.setWidget as ReturnType<typeof vi.fn>;
		await send(h, "first");
		const calls = widget.mock.calls.filter((c: any[]) => c[0] === "rbf-agy-checking");
		expect(calls.map((c: any[]) => c[1])).toEqual([["AGY — checking conversation"], undefined]);
		expect(calls[0]![1]![0]!.length).toBeLessThanOrEqual(80);
		const texts = [...h.ctx.ui.notify.mock.calls.map((c: any[]) => String(c[0])), ...widget.mock.calls.flatMap((c: any[]) => Array.isArray(c[1]) ? c[1] : [])];
		expect(texts.filter(t => /appl|pending|setting/i.test(t))).toEqual([]);
	});

	it("clears the checking line when the send is refused", async () => {
		const h = harness("normal", { acp: "wrong-ack" });
		const widget = h.ctx.ui.setWidget as ReturnType<typeof vi.fn>;
		await run(h, "first");
		expect(widget.mock.calls.filter((c: any[]) => c[0] === "rbf-agy-checking").map((c: any[]) => c[1])).toEqual([["AGY — checking conversation"], undefined]);
	});
});

describe("pi-21.3 ACP session settings file", () => {
	const settingsFile = (json: string) => { const dir = mkdtempSync(join(roots!, "policy-")), file = join(dir, "settings.json"); writeFileSync(file, json, { mode: 0o600 }); return file; };

	it("starts `acp --sandbox` for enableTerminalSandbox: true", async () => {
		const h = harness("normal", { acp: "", policy: settingsFile('{"enableTerminalSandbox":true}') });
		await run(h, "Hello");
		expect(launches(h).map(l => l.args)).toEqual([["acp", "--sandbox"]]);
	});

	it("starts plain `acp` for enableTerminalSandbox: false", async () => {
		const h = harness("normal", { acp: "", policy: settingsFile('{"enableTerminalSandbox":false}') });
		await run(h, "Hello");
		expect(launches(h).map(l => l.args)).toEqual([["acp"]]);
		expect(recordsOf(h, AGY_ACP_DISPATCH)[0].data.policyHash).toMatch(/^[a-f0-9]{64}$/);
	});

	it("refuses any other key, naming it, before AGY starts", async () => {
		const h = harness("normal", { acp: "", policy: settingsFile('{"enableTerminalSandbox":true,"toolPermission":"proceed","agentMode":"accept-edits"}') });
		const { message } = await run(h, "Hello");
		expect(shown(message)).toBe(ACP_COPY.policyKeys(["toolPermission", "agentMode"]));
		expect(launches(h)).toEqual([]);
	});

	it("builds its arguments from the policy and escapes odd key names", () => {
		const odd = '{"a\\u001b[2Jb":1}';
		expect(() => acpPolicyArgs({ path: "/x", hash: "h", json: odd, sandbox: false })).toThrow(/a.*b/);
		expect(() => acpPolicyArgs({ path: "/x", hash: "h", json: odd, sandbox: false })).not.toThrow(/\u001b/);
		expect(acpPolicyArgs(undefined)).toEqual([]);
	});
});

describe("pi-21.3 ACP loss, limits and cleanup", () => {
	it("passes a tool output of 600 KB carried twice", async () => {
		const h = harness("normal", { acp: "" }), { message } = await run(h, "[big] go");
		expect(message.stopReason).toBe("stop");
		expect(streamedText(message)).toBe("big ok");
	});

	it("ends the owner as lost for a frame over 2 MiB, with the uncertain-outcome copy and a stop disclosure, and refuses the next message", async () => {
		const h = harness("normal", { acp: "" }), { message } = await run(h, "[oversize] go");
		expect(message.stopReason).toBe("error");
		expect(shown(message)).toContain(ACP_COPY.lost);
		expect(shown(message)).toContain(AGY_COPY.stopUnknown);
		await h.persist(message);
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toEqual([]);
		const next = await run(h, "Try again");
		expect(shown(next.message)).toBe(AGY_COPY.ended);
		expect(received(h, "session/prompt")).toHaveLength(1);
	});

	it("keeps the visible partial answer when AGY exits mid-turn, and never resends", async () => {
		const h = harness("normal", { acp: "" }), { message } = await run(h, "[exit] go");
		expect(message.stopReason).toBe("error");
		expect(shown(message)).toContain(ACP_COPY.lost);
		expect(received(h, "session/prompt")).toHaveLength(1);
	});

	it.each([
		["[maxtokens] go", "length", "length", "cut off"],
		["[max-requests] go", "length", "length", "cut off"],
		["[refusal] go", "error", "refusal", ""],
	])("maps definite stop result %s to completion (%s/%s) and keeps the ACP session open", async (promptText, stopReason, outcome, text) => {
		const h = harness("normal", { acp: "" }), { message } = await run(h, promptText);
		expect(message.stopReason).toBe(stopReason);
		expect(streamedText(message)).toBe(text);
		if (outcome === "refusal") expect(shown(message)).toBe("AGY refused this request.");
		else expect(message.errorMessage).toBeUndefined();
		await h.persist(message);
		const [completion] = recordsOf(h, AGY_ACP_COMPLETION);
		expect(completion.data.outcome).toBe(outcome);
		const next = await run(h, "Follow up");
		expect(next.message.stopReason).toBe("stop");
		expect(launches(h)).toHaveLength(1);
		expect(received(h, "session/new")).toHaveLength(1);
		expect(received(h, "session/prompt")).toHaveLength(2);
	});

	it("advertises maxTokens: 0 on fresh and cached AGY models so Pi 1.5.0 does not emit context_edit on stopReason: length", async () => {
		const fresh = toAgyProviderModel(parseAgyCatalogue(inventory)[0]);
		expect(fresh.maxTokens).toBe(0);
		expect(fresh.contextWindow).toBe(1000000000);
		const h = harness("normal", { acp: "" });
		await h.ready;
		const cached = await h.registration.refreshModels({ allowNetwork: false, stored: { models: [{ ...fresh, maxTokens: 1000000000 }] } });
		expect(cached).toHaveLength(1);
		expect(cached[0].maxTokens).toBe(0);
	});

	it("retires the child with unsupportedStop when AGY returns an unrecognized stopReason", async () => {
		const root = mkdtempSync(join(roots!, "acp-unknown-stop-"));
		const h = harness("normal", { root, acp: "" });
		const fixture = JSON.parse(readFileSync(join(import.meta.dirname, "test-support/fixtures/acp-1.5.3.json"), "utf8"));
		writeFileSync(join(root, "fake-agy.cjs"), `#!${process.execPath}
const fixture = ${JSON.stringify(fixture)};
const send = f => process.stdout.write(JSON.stringify(f) + "\\n");
let buf = "";
process.stdin.on("data", d => {
	buf += d;
	let i;
	while ((i = buf.indexOf("\\n")) >= 0) {
		const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
		if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: fixture.initialize });
		else if (m.method === "session/new") send({ jsonrpc: "2.0", id: m.id, result: { ...fixture.sessionNew, sessionId: "acp-custom-1" } });
		else if (m.method === "session/set_config_option") {
			const opts = fixture.sessionNew.configOptions.map(o => o.id === m.params.configId ? { ...o, currentValue: m.params.value } : o);
			fixture.sessionNew.configOptions = opts;
			send({ jsonrpc: "2.0", id: m.id, result: { configOptions: opts } });
		}
		else if (m.method === "session/prompt") send({ jsonrpc: "2.0", id: m.id, result: { stopReason: "mystery_stop", usage: fixture.usage } });
	}
});
process.stdin.on("end", () => process.exit(0));
`, { mode: 0o700 });
		const { message } = await run(h, "Hello");
		expect(message.stopReason).toBe("error");
		expect(shown(message)).toContain(ACP_COPY.unsupportedStop("mystery_stop"));
		await h.persist(message);
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toEqual([]);
	});

	it("keeps what AGY streamed as the message content and leaves it out of the error message", async () => {
		const h = harness("normal", { acp: "" }), { message } = await run(h, "[diverge] go");
		expect(message.content).toEqual([{ type: "text", text: "Answered anyway." }]);
		expect(message.errorMessage).toContain(ACP_COPY.diverged);
		expect(message.errorMessage).not.toContain("Answered anyway.");
	});

	it("asks AGY for nothing more when the answer exceeds the output limit", async () => {
		const h = harness("normal", { acp: "" }), { message } = await run(h, "[huge] go");
		expect(shown(message)).toContain("AGY response exceeded the supported output limit");
	});

	it("closes the child with stdin at shutdown and when another provider is selected", async () => {
		const a = harness("normal", { acp: "" });
		await run(a, "Hello");
		await a.close();
		expect(a.logs().some(x => x.eof)).toBe(true);
		const b = harness("normal", { acp: "" });
		await run(b, "Hello");
		await b.select({ ...b.ctx.model, provider: "other", id: "other-model" });
		await vi.waitFor(() => expect(b.logs().some(x => x.eof)).toBe(true));
	});

	it("asks AGY to close the session before it closes stdin, at shutdown and when another provider is selected, so AGY stops its subagents and background tasks", async () => {
		const closedBeforeEof = (h: Harness) => {
			const rows = h.logs(), sessionId = rows.find(x => x.out?.result?.sessionId)?.out.result.sessionId;
			const asked = rows.findIndex(x => x.in?.method === "session/close"), replied = rows.findIndex(x => asked >= 0 && x.out?.id === rows[asked].in.id), eof = rows.findIndex(x => x.eof);
			return { sessionId, params: rows[asked]?.in.params, ordered: asked >= 0 && replied > asked && eof > replied, count: rows.filter(x => x.in?.method === "session/close").length };
		};
		const a = harness("normal", { acp: "" });
		await run(a, "Hello");
		await a.close();
		expect(closedBeforeEof(a)).toEqual({ sessionId: expect.stringMatching(/^fake-acp-/), params: { sessionId: expect.stringMatching(/^fake-acp-/) }, ordered: true, count: 1 });
		expect(closedBeforeEof(a).params.sessionId).toBe(closedBeforeEof(a).sessionId);
		const b = harness("normal", { acp: "" });
		await run(b, "Hello");
		await b.select({ ...b.ctx.model, provider: "other", id: "other-model" });
		await vi.waitFor(() => expect(b.logs().some(x => x.eof)).toBe(true));
		expect(closedBeforeEof(b)).toMatchObject({ ordered: true, count: 1 });
	});

	it("still retires a chat whose AGY never answers session/close, within the stop limits", async () => {
		const h = harness("normal", { acp: "close-no-reply" });
		await run(h, "Hello");
		const started = Date.now();
		await h.close();
		expect(Date.now() - started).toBeLessThan(8000);
		expect(received(h, "session/close")).toHaveLength(1);
		expect(h.logs().some(x => x.eof)).toBe(true);
	}, 20000);

	it("sends session/cancel on mid-turn abort, saves a cancelled completion, keeps the child alive, and continues the same session", async () => {
		const h = harness("normal", { acp: "" }), controller = new AbortController();
		const pending = run(h, "[hold] go", { signal: controller.signal });
		await vi.waitFor(() => expect(h.logs().some(x => x.out?.params?.update?.sessionUpdate === "user_message_chunk")).toBe(true));
		controller.abort();
		const { message } = await pending;
		expect(message.stopReason).toBe("aborted");
		expect(shown(message)).toContain("AGY request cancelled.");
		expect(received(h, "session/cancel")).toHaveLength(1);
		await h.persist(message);
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toHaveLength(1);
		expect(recordsOf(h, AGY_ACP_COMPLETION)[0].data.outcome).toBe("cancelled");
		expect(h.logs().some(x => x.eof)).toBe(false);
		const next = await run(h, "After cancel");
		expect(next.message.stopReason).toBe("stop");
		expect(launches(h)).toHaveLength(1);
		expect(received(h, "session/prompt")).toHaveLength(2);
	});

	it("anchors aborted completion and pre-send refusal when Pi 1.5.0 overwrites errorMessage to Operation aborted, while rejecting arbitrary tampering", async () => {
		// 1. Mid-turn cancel with InteractiveMode overwriting errorMessage to "Operation aborted"
		const mid = harness("normal", { acp: "" }), midAbort = new AbortController();
		const midPending = run(mid, "[hold] go", { signal: midAbort.signal });
		await vi.waitFor(() => expect(mid.logs().some(x => x.out?.params?.update?.sessionUpdate === "user_message_chunk")).toBe(true));
		midAbort.abort();
		const { message: midMsg } = await midPending;
		expect(midMsg.stopReason).toBe("aborted");
		expect(mid.ctx.ui.notify).toHaveBeenCalledWith("AGY request cancelled.", "warning");
		midMsg.errorMessage = "Operation aborted";
		await mid.persist(midMsg);
		expect(recordsOf(mid, AGY_ACP_COMPLETION)).toHaveLength(1);
		expect(recordsOf(mid, AGY_ACP_COMPLETION)[0].data.outcome).toBe("cancelled");
		const midNextUser = mid.append({ type: "message", message: { role: "user", content: [{ type: "text", text: "Check recovery" }], timestamp: Date.now() } });
		expect(anchorOf(readSavedSession(mid.ctx.sessionManager, realpathSync(mid.root)), midNextUser.id)?.completion?.id).toBe(recordsOf(mid, AGY_ACP_COMPLETION)[0].id);

		// 2. Pre-send Esc with InteractiveMode overwriting errorMessage to "Operation aborted"
		const pre = harness("normal", { acp: "hold-set" }), preAbort = new AbortController();
		const prePending = run(pre, "first", { signal: preAbort.signal });
		await vi.waitFor(() => expect(received(pre, "session/set_config_option").length).toBeGreaterThan(0));
		preAbort.abort();
		const { message: preMsg } = await prePending;
		expect(preMsg.stopReason).toBe("aborted");
		preMsg.errorMessage = "Operation aborted";
		await pre.persist(preMsg);
		expect(recordsOf(pre, AGY_ACP_REFUSAL)).toHaveLength(1);
		const preNextUser = pre.append({ type: "message", message: { role: "user", content: [{ type: "text", text: "Check pre recovery" }], timestamp: Date.now() } });
		expect(anchorOf(readSavedSession(pre.ctx.sessionManager, realpathSync(pre.root)), preNextUser.id)?.conversation?.id).toBe(recordsOf(pre, AGY_ACP_CONVERSATION)[0].id);

		// 3. Arbitrary tampered errorMessage on an aborted message is still rejected
		const tampered = harness("normal", { acp: "" }), tamperedAbort = new AbortController();
		const tamperedPending = run(tampered, "[hold] go", { signal: tamperedAbort.signal });
		await vi.waitFor(() => expect(tampered.logs().some(x => x.out?.params?.update?.sessionUpdate === "user_message_chunk")).toBe(true));
		tamperedAbort.abort();
		const { message: tamperedMsg } = await tamperedPending;
		tamperedMsg.errorMessage = "Tampered error";
		await tampered.persist(tamperedMsg);
		expect(recordsOf(tampered, AGY_ACP_COMPLETION)).toEqual([]);
	});

	it("retires the child with cancel-timeout copy when AGY ignores session/cancel, writes no completion, and refuses further sends", async () => {
		const h = harness("normal", { acp: "cancel-timeout", cancelGraceMs: 100 }), controller = new AbortController();
		const pending = run(h, "[hold] go", { signal: controller.signal });
		await vi.waitFor(() => expect(h.logs().some(x => x.out?.params?.update?.sessionUpdate === "user_message_chunk")).toBe(true));
		controller.abort();
		const { message } = await pending;
		expect(message.stopReason).toBe("error");
		expect(shown(message)).toContain(ACP_COPY.cancelTimeout);
		expect(shown(message)).toContain(AGY_COPY.stopUnknown);
		await h.persist(message);
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toEqual([]);
		await vi.waitFor(() => expect(h.logs().some(x => x.eof)).toBe(true));
		const next = await run(h, "Try again");
		expect(shown(next.message)).toBe(AGY_COPY.ended);
		await h.close();
		const reopened = harness("normal", { root: h.root, acp: "" });
		await reopened.ready;
		expect(shown((await run(reopened, "After reload")).message)).toBe(RECOVERY_COPY.unknown);
	});
});

/** What Pi does on /reload or a restart: the old provider shuts down, a new one opens the same saved session. `since()` is only what the new one did. */
async function reload(first: Harness, opts: { acp?: string; policy?: string } = {}) {
	await first.close();
	const mark = first.logs().length, next = harness("normal", { root: first.root, acp: opts.acp ?? "", policy: opts.policy });
	await next.ready;
	return { next, since: () => next.logs().slice(mark) };
}
/** Rewrites the saved file as an editor would, then re-links the entries after any that were removed. */
function edit(h: Harness, change: (entries: any[]) => any[]) {
	const file = join(h.root, "pi.jsonl"), [header, ...lines] = readFileSync(file, "utf8").trim().split("\n"), kept = change(lines.map(l => JSON.parse(l)));
	let parent: string | null = null;
	const relinked = kept.map(e => { const out = { ...e, parentId: parent }; parent = e.id; return out; });
	writeFileSync(file, [header, ...relinked.map(e => JSON.stringify(e))].join("\n") + "\n");
}

describe("pi-21.3 ACP resume", { timeout: 20000 }, () => {
	const flashOrSonnet = (id: string) => full(toAgyProviderModel(parseAgyCatalogue(inventory).find(m => m.id === id)!));
	const methodsOf = (rows: any[]) => rows.filter(r => r.in).map(r => r.in.method as string);
	const callsOf = (rows: any[], method: string) => rows.filter(r => r.in?.method === method).map(r => r.in);
	const pairOf = (rows: any[]) => callsOf(rows, "session/set_config_option").map(m => [m.params.configId, m.params.value]);
	const finished = async (h: Harness, text: string, extra: any = {}) => { const out = await run(h, text, extra); await h.persist(out.message); return out; };
	const settingsFile = (json: string) => { const dir = mkdtempSync(join(roots!, "resume-policy-")), file = join(dir, "settings.json"); writeFileSync(file, json, { mode: 0o600 }); return file; };
	const audio = { content: [{ type: "audio", data: "AAAA", mimeType: "audio/wav" }, { type: "text", text: "what is this" }] };

	it("starts nothing when a saved ACP chat is opened, then on the first send resumes the saved session once, sets both options and sends one prompt", async () => {
		const first = harness("normal", { acp: "" });
		await finished(first, "First question");
		const [conversation] = recordsOf(first, AGY_ACP_CONVERSATION), [completion] = recordsOf(first, AGY_ACP_COMPLETION);
		const { next, since } = await reload(first);
		expect(since()).toEqual([]);
		const turn = await finished(next, "Second question");
		expect(turn.message.stopReason).toBe("stop");
		const rows = since();
		expect(rows.filter(r => r.args).map(r => r.args)).toEqual([["acp"]]);
		expect(methodsOf(rows)).toEqual(["initialize", "session/resume", "session/set_config_option", "session/set_config_option", "session/prompt"]);
		expect(callsOf(rows, "session/resume")[0].params).toEqual({ sessionId: conversation.data.acpSessionId, cwd: realpathSync(first.root), mcpServers: [] });
		expect(callsOf(rows, "session/prompt")[0].params.sessionId).toBe(conversation.data.acpSessionId);
		expect(pairOf(rows)).toEqual([["model", "gemini-3.8-flash"], ["thought_level", "high"]]);
		// No second conversation record, no cold-start notice, no "resumed" line: the answer and the footer are all Tom sees.
		expect(recordsOf(next, AGY_ACP_CONVERSATION)).toHaveLength(1);
		expect(recordsOf(next, AGY_ACP_DISPATCH).at(-1)!.data).toMatchObject({ acpSessionId: conversation.data.acpSessionId, previousCompletionId: completion.id });
		expect(next.ctx.ui.notify).not.toHaveBeenCalled();
		// The third turn rides the live owner.
		await finished(next, "Third question");
		expect(callsOf(next.logs(), "session/resume")).toHaveLength(1);
		expect(launches(next).length).toBe(2);
	});

	it("sends a message typed while AGY works once the running turn's completion is saved, as its own turn, continues the chat, and resumes after a restart", async () => {
		const h = harness("normal", { acp: "" });
		const first = await run(h, "First question");
		await h.emit("message_end", { message: first.message });
		const firstEntry = h.append({ type: "message", message: first.message });
		await h.emit("turn_end", { message: first.message, toolResults: [] }); // Pi awaits this, then takes the next queued message in the same run
		const [completion] = recordsOf(h, AGY_ACP_COMPLETION);
		expect(completion.data).toMatchObject({ assistantId: firstEntry.id, outcome: "stop" });
		const typed = await run(h, "Typed while AGY works");
		expect(typed.message.stopReason).toBe("stop");
		await h.emit("message_end", { message: typed.message });
		const typedEntry = h.append({ type: "message", message: typed.message });
		await h.emit("turn_end", { message: typed.message, toolResults: [] });
		await h.emit("agent_end", { messages: [first.message, typed.message] });
		expect(received(h, "session/prompt").map(m => m.params.prompt[0].text)).toEqual(["First question", "Typed while AGY works"]);
		expect(h.logs().some(x => x.eof)).toBe(false);
		const [dispatch, dispatch2] = recordsOf(h, AGY_ACP_DISPATCH), completion2 = recordsOf(h, AGY_ACP_COMPLETION)[1];
		expect(dispatch2.data.previousCompletionId).toBe(completion.id);
		expect(completion2.data).toMatchObject({ dispatchId: dispatch2.id, assistantId: typedEntry.id, outcome: "stop" });
		expect(completion.data.dispatchId).toBe(dispatch.id);
		expect(acpRecords(h)).toEqual([AGY_ACP_CONVERSATION, AGY_ACP_DISPATCH, AGY_ACP_COMPLETION, AGY_ACP_DISPATCH, AGY_ACP_COMPLETION]);
		expect(h.ctx.ui.notify).not.toHaveBeenCalledWith(AGY_COPY.branch, expect.anything());
		const third = await finished(h, "Third question");
		expect(third.message.stopReason).toBe("stop");
		expect(launches(h)).toHaveLength(1);
		const { next, since } = await reload(h);
		const fourth = await finished(next, "After restart");
		expect(fourth.message.stopReason).toBe("stop");
		expect(callsOf(since(), "session/resume")).toHaveLength(1);
		expect(callsOf(since(), "session/resume")[0].params.sessionId).toBe(recordsOf(h, AGY_ACP_CONVERSATION)[0].data.acpSessionId);
		expect(recordsOf(next, AGY_ACP_COMPLETION)).toHaveLength(4);
	});

	it("keeps asking only for the checking line while it resumes", async () => {
		const first = harness("normal", { acp: "" });
		await finished(first, "First question");
		const { next } = await reload(first);
		await finished(next, "Second question");
		const widgetCalls = next.ctx.ui.setWidget.mock.calls.filter((c: any[]) => c[0] === "rbf-agy-checking").map((c: any[]) => c[1]);
		expect(widgetCalls).toEqual([["AGY — checking conversation"], undefined]);
	});

	it("carries a model and thinking change made after the last answer across a reload: one resume, both options, one prompt, other extensions' entries left alone", async () => {
		const first = harness("normal", { acp: "" });
		await finished(first, "First question");
		// /model and /thinking: Pi's events and the entries it saves, with another extension's entries between.
		first.append({ type: "custom", customType: "rbf-cache-guardian/state", data: { warmedAt: 1 } });
		await first.select(flashOrSonnet("gemini-4-hydrogen"));
		first.append({ type: "model_change", provider: AGY_PROVIDER, modelId: "gemini-4-hydrogen" });
		await first.emit("thinking_level_select", { level: "low", previousLevel: "high" });
		first.append({ type: "thinking_level_change", thinkingLevel: "low" });
		first.append({ type: "custom", customType: "some-other-extension", data: {} });
		const changed = await finished(first, "Second question", { reasoning: "low" });
		expect(changed.message.model).toBe("gemini-4-hydrogen");
		const { next, since } = await reload(first);
		await next.select(flashOrSonnet("gemini-4-hydrogen"));
		const turn = await finished(next, "Third question", { reasoning: "low" });
		expect(turn.message.stopReason).toBe("stop");
		const rows = since();
		expect(callsOf(rows, "session/resume")).toHaveLength(1);
		expect(callsOf(rows, "session/new")).toHaveLength(0);
		expect(pairOf(rows)).toEqual([["model", "gemini-4-hydrogen"], ["thought_level", "low"]]);
		expect(callsOf(rows, "session/prompt")).toHaveLength(1);
		expect(recordsOf(next, AGY_ACP_DISPATCH).at(-1)!.data).toMatchObject({ model: "gemini-4-hydrogen", effort: "low" });
	});

	it.each([["usage", { type: "usage" }], ["context_edit", { type: "context_edit" }], ["compaction", { type: "compaction", summary: "s", firstKeptEntryId: "x", tokensBefore: 1 }]])("refuses a chat that holds a Pi %s entry after its conversation, with no child started", async (_name, entry) => {
		const first = harness("normal", { acp: "" });
		await finished(first, "First question");
		first.append(entry);
		const { next, since } = await reload(first);
		const { message } = await run(next, "Second question");
		expect(shown(message)).toBe(RECOVERY_COPY.mismatch);
		expect(since()).toEqual([]);
	});

	describe("a saved chain that does not hold", () => {
		it("refuses a chat whose last answer lost its completion record, with the line for an AGY that can't fork", async () => {
			const first = harness("normal", { acp: "" });
			await finished(first, "First question");
			await first.close();
			edit(first, es => es.filter(e => e.customType !== AGY_ACP_COMPLETION));
			const { next, since } = await reload(first);
			const { message } = await run(next, "Second question");
			expect(shown(message)).toBe("AGY can't carry on from this point: it ran on AGY 1.5.3, and carrying on from it needs 1.6.0 or later. Your message was not sent. Use /new to start a new conversation.");
			expect(since()).toEqual([]);
		});

		it("refuses a chat that lost the completion of an earlier turn and went on", async () => {
			const first = harness("normal", { acp: "" });
			await finished(first, "First question");
			await finished(first, "Second question");
			await first.close();
			edit(first, es => es.filter(e => e.id !== recordsOf(first, AGY_ACP_COMPLETION)[0].id));
			const { next, since } = await reload(first);
			const { message } = await run(next, "Third question");
			expect(shown(message)).toBe(RECOVERY_COPY.mismatch);
			expect(since()).toEqual([]);
		});

		it("refuses a chat whose saved answer was edited, and one whose answer text no longer matches the completion", async () => {
			const first = harness("normal", { acp: "" });
			await finished(first, "First question");
			await first.close();
			edit(first, es => es.map(e => e.type === "message" && e.message.role === "assistant" ? { ...e, message: { ...e.message, content: [{ type: "text", text: "edited" }] } } : e));
			const { next, since } = await reload(first);
			const { message } = await run(next, "Second question");
			expect(shown(message)).toBe(RECOVERY_COPY.mismatch);
			expect(since()).toEqual([]);
		});

		it("refuses a chat that has a prompt dispatched and no answer, as when Pi was killed mid-turn", async () => {
			const first = harness("normal", { acp: "" });
			await finished(first, "First question");
			const turn = run(first, "[hold] second");
			await vi.waitFor(() => expect(received(first, "session/prompt")).toHaveLength(2));
			await first.close();
			writeFileSync(join(first.root, "release"), "go");
			await turn.catch(() => undefined);
			const { next, since } = await reload(first);
			const { message } = await run(next, "Third question");
			expect(shown(message)).toBe(RECOVERY_COPY.unknown);
			expect(since()).toEqual([]);
		});

		it("refuses an ACP chat whose conversation record names another folder or Pi session", async () => {
			const first = harness("normal", { acp: "" });
			await finished(first, "First question");
			await first.close();
			edit(first, es => es.map(e => e.customType === AGY_ACP_CONVERSATION ? { ...e, data: { ...e.data, cwd: "/elsewhere" } } : e));
			const { next, since } = await reload(first);
			expect(shown((await run(next, "Second question")).message)).toBe(RECOVERY_COPY.mismatch);
			expect(since()).toEqual([]);
		});
	});

	describe("after refusals that sent nothing", () => {
		it("resumes once and sends one prompt after: an audio block, a /goal, a between-turn request, and a settings change that was refused and restored", async () => {
			const settings = '{"enableTerminalSandbox":false}', file = settingsFile(settings);
			const first = harness("normal", { acp: "", policy: file });
			await finished(first, "First question");
			const acpSessionId = recordsOf(first, AGY_ACP_CONVERSATION)[0].data.acpSessionId;

			const imageRefusal = await run(first, "ignored", {}, audio);
			expect(shown(imageRefusal.message)).toBe("AGY takes text and images only. Your message was not sent.");
			await first.persist(imageRefusal.message);

			const goalRefusal = await run(first, "/goal finish the report");
			expect(shown(goalRefusal.message)).toBe(ACP_COPY.agyCommand("goal"));
			await first.persist(goalRefusal.message);

			// A second answered turn. Records for a command AGY asked to run during a turn come with the tasks that write them; the chain's acceptance of them is covered in agy-acp-recovery.test.ts.
			await finished(first, "A second question");

			// A request that arrived with no message running.
			first.append({ type: "custom", customType: AGY_ACP_PERMISSION, data: { acpSessionId, inputEntryId: null } });

			// The settings file changes: the send is refused. Then the file is put back.
			writeFileSync(file, '{"enableTerminalSandbox":true}', { mode: 0o600 });
			const policyRefusal = await run(first, "After the settings change");
			expect(shown(policyRefusal.message)).toBe(AGY_COPY.policy);
			await first.persist(policyRefusal.message);
			writeFileSync(file, settings, { mode: 0o600 });
			await finished(first, "After the file was restored");

			expect(recordsOf(first, AGY_ACP_REFUSAL)).toHaveLength(3);
			for (const record of recordsOf(first, AGY_ACP_REFUSAL)) expect(record.data.policyHash).toBe(recordsOf(first, AGY_ACP_DISPATCH)[0].data.policyHash);

			const { next, since } = await reload(first, { policy: file });
			const turn = await finished(next, "After the reload");
			expect(turn.message.stopReason).toBe("stop");
			const rows = since();
			expect(callsOf(rows, "session/resume")).toHaveLength(1);
			expect(callsOf(rows, "session/resume")[0].params.sessionId).toBe(acpSessionId);
			expect(callsOf(rows, "session/prompt")).toHaveLength(1);
			expect(callsOf(rows, "session/new")).toHaveLength(0);
		});

		it("resumes past a refused pair whose refusal record was removed: no dispatch names it, so AGY never got it", async () => {
			const first = harness("normal", { acp: "" });
			await finished(first, "First question");
			const refused = await run(first, "/goal x");
			await first.persist(refused.message);
			await first.close();
			edit(first, es => es.filter(e => e.customType !== AGY_ACP_REFUSAL));
			const { next, since } = await reload(first);
			expect(shown((await run(next, "After the reload")).message)).toBe("Hello from ACP.");
			expect(since().filter(r => r.in?.method === "session/resume")).toHaveLength(1);
		});

		it("resumes the empty session of a chat whose only message was refused after session/new", async () => {
			const first = harness("normal", { acp: "lacks-flash" });
			const refused = await run(first, "Hello");
			expect(shown(refused.message)).toBe(ACP_COPY.unsupported);
			await first.persist(refused.message);
			expect(recordsOf(first, AGY_ACP_REFUSAL)[0].data.completionId).toBeNull();
			const { next, since } = await reload(first);
			const turn = await finished(next, "Hello again");
			expect(turn.message.stopReason).toBe("stop");
			const rows = since();
			expect(callsOf(rows, "session/resume")).toHaveLength(1);
			expect(callsOf(rows, "session/prompt")).toHaveLength(1);
			expect(recordsOf(next, AGY_ACP_DISPATCH)[0].data.previousCompletionId).toBeNull();
		});

		it("records a refusal that comes before any owner exists: an audio block sent first after a reload leaves a chat that still resumes", async () => {
			const first = harness("normal", { acp: "" });
			await finished(first, "First question");
			const { next } = await reload(first);
			const refused = await run(next, "ignored", {}, audio);
			expect(shown(refused.message)).toContain("text and images only");
			await next.persist(refused.message);
			expect(recordsOf(next, AGY_ACP_REFUSAL)).toHaveLength(1);
			expect(launches(next).length).toBe(1); // only the first process's child
			const again = await reload(next);
			const turn = await finished(again.next, "After the second reload");
			expect(turn.message.stopReason).toBe("stop");
			expect(callsOf(again.since(), "session/resume")).toHaveLength(1);
		});
	});

	describe("when AGY cannot resume", () => {
		it.each([["refuses the session", "resume-fails"], ["answers with another session", "resume-wrong-id"], ["cannot resume at all", "no-resume"]])("shows the unavailable copy, sends nothing and keeps the chat resumable when AGY %s", async (_name, mode) => {
			const first = harness("normal", { acp: "" });
			await finished(first, "First question");
			const { next, since } = await reload(first, { acp: mode });
			const refused = await run(next, "Second question");
			expect(shown(refused.message)).toBe(RECOVERY_COPY.unavailable);
			expect(callsOf(since(), "session/prompt")).toEqual([]);
			await next.persist(refused.message);
			expect(recordsOf(next, AGY_ACP_REFUSAL)).toHaveLength(1);
			await vi.waitFor(() => expect(since().some(r => r.eof)).toBe(true));
			const again = await reload(next);
			const turn = await finished(again.next, "Third question");
			expect(turn.message.stopReason).toBe("stop");
			expect(callsOf(again.since(), "session/resume")).toHaveLength(1);
		});

		it("starts no child for a settings file that differs from the one the chat ran with", async () => {
			const file = settingsFile('{"enableTerminalSandbox":false}');
			const first = harness("normal", { acp: "", policy: file });
			await finished(first, "First question");
			const other = settingsFile('{"enableTerminalSandbox":true}');
			const { next, since } = await reload(first, { policy: other });
			const refused = await run(next, "Second question");
			expect(shown(refused.message)).toBe(AGY_COPY.policy);
			expect(since()).toEqual([]);
			await next.persist(refused.message);
			expect(recordsOf(next, AGY_ACP_REFUSAL).at(-1)!.data.policyHash).toBe(recordsOf(first, AGY_ACP_DISPATCH)[0].data.policyHash);
			const back = await reload(next, { policy: file });
			expect((await finished(back.next, "Third question")).message.stopReason).toBe("stop");
			expect(callsOf(back.since(), "session/resume")).toHaveLength(1);
		});

		it("does not resume inside the same Pi session after the child was lost", async () => {
			const first = harness("normal", { acp: "" });
			await finished(first, "First question");
			const lost = await run(first, "[exit] go");
			expect(lost.message.stopReason).toBe("error");
			await first.persist(lost.message);
			const after = await run(first, "Next");
			expect(shown(after.message)).toBe(AGY_COPY.ended);
			expect(callsOf(first.logs(), "session/resume")).toEqual([]);
		});
	});

	it("cancels a send when a real /model entry is saved while the pair is being checked: the cancel copy, the owner kept, no branch error", async () => {
		const h = harness("normal", { acp: "hold-set" });
		const pending = run(h, "first");
		await vi.waitFor(() => expect(received(h, "session/set_config_option").length).toBeGreaterThan(0));
		await h.select(flashOrSonnet("gemini-4-hydrogen"));
		h.append({ type: "model_change", provider: AGY_PROVIDER, modelId: "gemini-4-hydrogen" });
		writeFileSync(join(h.root, "release"), "go");
		const cancelled = await pending;
		expect(shown(cancelled.message)).toBe(ACP_COPY.changeCancelled);
		expect(received(h, "session/prompt")).toEqual([]);
		await h.persist(cancelled.message);
		expect(h.logs().some(x => x.eof)).toBe(false);
		expect(recordsOf(h, AGY_ACP_REFUSAL)).toHaveLength(1);
	});

	it("records a refusal for pre-send Esc during hold-set and resumes cleanly after reload", async () => {
		const first = harness("normal", { acp: "hold-set" }), controller = new AbortController();
		const pending = run(first, "first", { signal: controller.signal });
		await vi.waitFor(() => expect(received(first, "session/set_config_option").length).toBeGreaterThan(0));
		controller.abort();
		const cancelled = await pending;
		expect(cancelled.message.stopReason).toBe("aborted");
		expect(shown(cancelled.message)).toBe("AGY request cancelled before input. Your message was not sent.");
		expect(received(first, "session/prompt")).toEqual([]);
		await first.persist(cancelled.message);
		expect(recordsOf(first, AGY_ACP_REFUSAL)).toHaveLength(1);
		const { next, since } = await reload(first);
		const turn = await finished(next, "After Esc reload");
		expect(turn.message.stopReason).toBe("stop");
		expect(callsOf(since(), "session/resume")).toHaveLength(1);
		expect(callsOf(since(), "session/prompt")).toHaveLength(1);
	});

	it("shows ACP_COPY.signIn on session/new and session/resume, retires the child, and saves a refusal on resume", async () => {
		const fresh = harness("normal", { acp: "signin-fails" });
		const freshOut = await run(fresh, "Hello");
		expect(freshOut.message.stopReason).toBe("error");
		expect(shown(freshOut.message)).toBe(ACP_COPY.signIn);
		expect(received(fresh, "session/prompt")).toEqual([]);
		await vi.waitFor(() => expect(fresh.logs().some(x => x.eof)).toBe(true));

		const first = harness("normal", { acp: "" });
		await finished(first, "First question");
		const { next, since } = await reload(first, { acp: "signin-fails" });
		const refused = await run(next, "Second question");
		expect(shown(refused.message)).toBe(ACP_COPY.signIn);
		expect(callsOf(since(), "session/prompt")).toEqual([]);
		await next.persist(refused.message);
		expect(recordsOf(next, AGY_ACP_REFUSAL)).toHaveLength(1);
		await vi.waitFor(() => expect(since().some(r => r.eof)).toBe(true));
		const again = await reload(next);
		const turn = await finished(again.next, "Third question");
		expect(turn.message.stopReason).toBe("stop");
		expect(callsOf(again.since(), "session/resume")).toHaveLength(1);
	});

	it("drops replayed tool updates during session/new and session/resume without writing activity records", async () => {
		const first = harness("normal", { acp: "replay-tools" });
		await finished(first, "Hello");
		expect(recordsOf(first, AGY_ACP_ACTIVITY)).toEqual([]);
		const { next } = await reload(first, { acp: "replay-tools" });
		await finished(next, "Again");
		expect(recordsOf(next, AGY_ACP_ACTIVITY)).toEqual([]);
	});
});

describe("pi-21.3 ACP approvals, questions, client powers, and activity", () => {
	const plainTheme = { fg: (_role: string, text: string) => text } as any;
	const registeredRenderer = (h: Harness, customType: string) => {
		const call = (h.pi.registerEntryRenderer as ReturnType<typeof vi.fn>).mock.calls.find((c: any[]) => c[0] === customType);
		expect(call).toBeDefined();
		return call![1] as (entry: any, opts: { expanded: boolean }, theme: any) => { render(width: number): string[] };
	};

	it("registers ACP entry renderers and records Allow once with widget transitions and activity history", async () => {
		const h = harness("normal", { acp: "", presentApproval: async () => "accept" });
		const { message } = await run(h, "[perm] go");
		expect(message.stopReason).toBe("stop");
		expect(streamedText(message)).toBe("after permission");
		await h.persist(message);

		const widgetCalls = (h.ctx.ui.setWidget as ReturnType<typeof vi.fn>).mock.calls.filter((c: any[]) => c[0] === "rbf-agy-activity").map((c: any[]) => c[1]);
		expect(widgetCalls).toEqual([["ls -1 · starting"], ["ls -1 · waiting for approval"], ["ls -1 · running"], undefined]);

		const [perm] = recordsOf(h, AGY_ACP_PERMISSION);
		const [act] = recordsOf(h, AGY_ACP_ACTIVITY);
		expect(perm.data).toMatchObject({ toolCallId: "call_1540230168067533781", command: "ls -1", reply: "allow_once", reason: "user" });
		expect(act.data).toMatchObject({
			toolCallId: "call_1540230168067533781",
			name: "run_command",
			state: "completed",
			approval: { reply: "allow_once", reason: "user" },
			command: { text: "ls -1" },
			parameters: { text: '{"CommandLine":"ls -1"}', encoding: "json" },
			output: { text: "a.txt\nb.txt" },
			exitCode: 0,
		});
		expect(h.logs().find(x => x.permissionReply)?.permissionReply).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
		expect(registeredRenderer(h, AGY_ACP_PERMISSION)(perm, { expanded: false }, plainTheme).render(80).join("\n")).toBe("You allowed AGY to run ls -1 once.");
		const collapsedAct = registeredRenderer(h, AGY_ACP_ACTIVITY)(act, { expanded: false }, plainTheme).render(80);
		expect(collapsedAct.slice(0, 2)).toEqual(["AGY command · step 1 · reported DONE", "  Command: ls -1"]);
		const expandedAct = registeredRenderer(h, AGY_ACP_ACTIVITY)(act, { expanded: true }, plainTheme).render(80).join("\n");
		expect(expandedAct).toContain("a.txt");
		expect(expandedAct).toContain("  Exit code: 0");
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toHaveLength(1);
	});

	it("records Reject once and Esc via ApprovalDialog as rejected by you without Error details", async () => {
		for (const mode of ["reject", "escape"] as const) {
			const presentApproval: ApprovalPresenter = mode === "reject"
				? async () => "reject"
				: async view => new Promise(resolve => {
					const dialog = new ApprovalDialog(view, { rows: () => 24, redraw() {}, paint: (_r, t) => t }, resolve);
					dialog.render(80);
					dialog.handleInput("\x1b");
				});
			const h = harness("normal", { acp: "", presentApproval });
			const { message } = await run(h, "[perm] go");
			expect(message.stopReason).toBe("stop");
			expect(message.content).toEqual([{ type: "text", text: "" }]);
			await h.persist(message);
			const [perm] = recordsOf(h, AGY_ACP_PERMISSION);
			const [act] = recordsOf(h, AGY_ACP_ACTIVITY);
			expect(perm.data).toMatchObject({ reply: "reject_once", reason: "user" });
			expect(act.data).toMatchObject({ state: "failed", approval: { reply: "reject_once", reason: "user" } });
			expect(h.logs().find(x => x.permissionReply)?.permissionReply).toEqual({ outcome: { outcome: "selected", optionId: "deny" } });
			expect(registeredRenderer(h, AGY_ACP_PERMISSION)(perm, { expanded: false }, plainTheme).render(80).join("\n")).toBe("You rejected AGY's request to run ls -1.");
			const renderedAct = registeredRenderer(h, AGY_ACP_ACTIVITY)(act, { expanded: true }, plainTheme).render(80).join("\n");
			expect(renderedAct).toContain("AGY command · step 1 · rejected by you");
			expect(renderedAct).not.toContain("Error details");
		}
	});

	it("cancels an open permission dialog with turn-stopped when the turn aborts and keeps the session open", async () => {
		let dialogOpened!: () => void;
		const opened = new Promise<void>(r => { dialogOpened = r; });
		const presentApproval: ApprovalPresenter = (_view, signal) => new Promise(resolve => {
			dialogOpened();
			signal.addEventListener("abort", () => resolve(undefined), { once: true });
		});
		const h = harness("normal", { acp: "", presentApproval }), controller = new AbortController();
		const pending = run(h, "[perm] go", { signal: controller.signal });
		await opened;
		controller.abort();
		const { message } = await pending;
		expect(message.stopReason).toBe("aborted");
		await h.persist(message);
		const [perm] = recordsOf(h, AGY_ACP_PERMISSION);
		expect(perm.data).toMatchObject({ reply: "cancelled", reason: "turn-stopped" });
		expect(h.logs().find(x => x.permissionReply)?.permissionReply).toEqual({ outcome: { outcome: "cancelled" } });
		expect(recordsOf(h, AGY_ACP_COMPLETION)[0].data.outcome).toBe("cancelled");
		expect(h.logs().some(x => x.eof)).toBe(false);
	});

	// Cold review F4: a permission record says what Pi's reply was, so it is saved only for a reply that reached AGY. Here AGY dies with the dialog open: the reply that cancels it cannot be sent.
	it("saves no permission record for a request whose reply could not reach AGY, because the link was lost with the dialog open", async () => {
		let dialogOpened!: () => void;
		const opened = new Promise<void>(r => { dialogOpened = r; });
		const presentApproval: ApprovalPresenter = (_view, signal) => new Promise(resolve => {
			dialogOpened();
			signal.addEventListener("abort", () => resolve("accept"), { once: true }); // the turn is lost, and the dialog closes
		});
		const h = harness("normal", { acp: "", presentApproval });
		const pending = run(h, "[perm-link-lost] go");
		await opened;
		writeFileSync(join(h.root, "release"), "release");
		const { message } = await pending;
		expect(message.stopReason).toBe("error");
		await h.persist(message);
		await new Promise(r => setTimeout(r, 100));
		expect(recordsOf(h, AGY_ACP_PERMISSION)).toEqual([]);
		expect(h.logs().some(x => x.permissionReply)).toBe(false);
	});

	it("rejects an unanswered permission request after the review cap and labels the activity rejected by Pi", async () => {
		const presentApproval: ApprovalPresenter = (_view, signal) => new Promise(resolve => {
			signal.addEventListener("abort", () => resolve(undefined), { once: true });
		});
		const h = harness("normal", { acp: "", presentApproval, approvalReviewTimeoutMs: 50 });
		const { message } = await run(h, "[perm] go");
		expect(message.stopReason).toBe("stop");
		await h.persist(message);
		const [perm] = recordsOf(h, AGY_ACP_PERMISSION);
		const [act] = recordsOf(h, AGY_ACP_ACTIVITY);
		expect(perm.data).toMatchObject({ reply: "reject_once", reason: "review-cap" });
		expect(act.data).toMatchObject({ state: "failed", approval: { reply: "reject_once", reason: "review-cap" } });
		expect(registeredRenderer(h, AGY_ACP_PERMISSION)(perm, { expanded: false }, plainTheme).render(80).join("\n")).toBe("AGY's request to run ls -1 was rejected after 15 minutes without an answer.");
		const renderedAct = registeredRenderer(h, AGY_ACP_ACTIVITY)(act, { expanded: true }, plainTheme).render(80).join("\n");
		expect(renderedAct).toContain("AGY command · step 1 · rejected by Pi");
		expect(renderedAct).not.toContain("Error details");
	});

	it("queues concurrent permission requests in FIFO order, reports pendingCount, and records each decision", async () => {
		const seen: Array<{ command?: string; pending: number }> = [];
		const choices = ["accept", "reject"] as const;
		const presentApproval: ApprovalPresenter = async view => {
			await new Promise(r => setTimeout(r, 10));
			// AGY's second request is a frame of its own, so a busy machine can open the first dialog before it is queued.
			if (seen.length === 0) await vi.waitFor(() => expect(view.pendingCount()).toBe(1), { timeout: 10000 });
			seen.push({ command: view.command, pending: view.pendingCount() });
			return choices[seen.length - 1];
		};
		const h = harness("normal", { acp: "", presentApproval });
		const { message } = await run(h, "[perm-two] go");
		expect(message.stopReason).toBe("stop");
		expect(streamedText(message)).toBe("after two permissions");
		await h.persist(message);
		expect(seen).toEqual([{ command: "echo one", pending: 1 }, { command: "echo two", pending: 0 }]);
		const perms = recordsOf(h, AGY_ACP_PERMISSION);
		const acts = recordsOf(h, AGY_ACP_ACTIVITY);
		expect(perms.map(p => [p.data.command, p.data.reply, p.data.reason])).toEqual([
			["echo one", "allow_once", "user"],
			["echo two", "reject_once", "user"],
		]);
		expect(acts.map(a => [a.data.command.text, a.data.state, a.data.approval])).toEqual([
			["echo one", "completed", { reply: "allow_once", reason: "user" }],
			["echo two", "failed", { reply: "reject_once", reason: "user" }],
		]);
	});


	// Row 65 (cause 3, ruled out by the code and pinned here): AGY asks twice for one tool call, the second request arriving while the first dialog is open. Each request gets its own dialog, its own record and its own reply.
	it("gives an AGY re-ask of one tool call its own dialog, its own permission record and its own reply", async () => {
		const views: ApprovalView[] = [], answers: Array<(choice: "accept" | "reject") => void> = [];
		const presentApproval: ApprovalPresenter = view => new Promise(resolve => { views.push(view); answers.push(resolve); });
		const h = harness("normal", { acp: "", presentApproval });
		const pending = run(h, "[perm-reask] go");
		await vi.waitFor(() => expect(views).toHaveLength(1), { timeout: 5000, interval: 10 });
		// The second request reached the queue behind the open first dialog, and opened no dialog of its own yet.
		await vi.waitFor(() => expect(views[0].pendingCount()).toBe(1), { timeout: 5000, interval: 10 });
		expect(views).toHaveLength(1);
		expect(h.logs().filter(x => x.permissionReply)).toEqual([]);
		answers[0]("accept");
		await vi.waitFor(() => expect(views).toHaveLength(2), { timeout: 5000, interval: 10 });
		answers[1]("reject");
		const { message } = await pending;
		expect(message.stopReason).toBe("stop");
		await h.persist(message);
		expect(views.map(v => [v.toolCallId, v.command, v.bypassSandbox])).toEqual([["call_perm_reask", "touch out.txt", undefined], ["call_perm_reask", "touch out.txt", true]]);
		expect(recordsOf(h, AGY_ACP_PERMISSION).map(p => [p.data.toolCallId, p.data.bypassSandbox, p.data.reply, p.data.reason])).toEqual([
			["call_perm_reask", undefined, "allow_once", "user"],
			["call_perm_reask", true, "reject_once", "user"],
		]);
		const replies = h.logs().filter(x => x.permissionReply);
		expect(replies.map(x => [x.rpcId, x.permissionReply.outcome])).toEqual([["1", { outcome: "selected", optionId: "allow" }], ["2", { outcome: "selected", optionId: "deny" }]]);
		// Both asks were answered by what Pi sent, so no later request for this call was taken as the first one's answer.
		expect(h.logs().filter(x => x.in?.id === "1" || x.in?.id === "2").map(x => x.in.id)).toEqual(["1", "2"]);
	});

	// Row 65: the opt-in message log (RBF_AGY_WIRE_LOG=1) says, per message, where a permission answer went. It holds ids and states, never the text AGY wrote, a command or its output.
	describe("the message log", () => {
		let wire: WireLogRun | undefined;
		afterEach(() => { wire?.stop(); wire = undefined; });

		it("logs what AGY asked, what Pi answered and delivered, the queue's steps and the saved records, and no answer text", async () => {
			wire = startWireLog();
			const presented: Array<(choice: "accept" | "reject") => void> = [];
			const presentApproval: ApprovalPresenter = () => new Promise(resolve => { presented.push(resolve); });
			const h = harness("normal", { acp: "", presentApproval });
			// A re-ask of one tool call, then an allowed command whose output and AGY's text are not to be logged.
			const reask = run(h, "[perm-reask] go");
			await vi.waitFor(() => expect(presented).toHaveLength(1), { timeout: 5000, interval: 10 });
			await vi.waitFor(() => expect(wire!.lines().filter(x => x.ev === "q" && x.step === "request")).toHaveLength(2), { timeout: 5000, interval: 10 });
			presented[0]("accept");
			await vi.waitFor(() => expect(presented).toHaveLength(2), { timeout: 5000, interval: 10 });
			presented[1]("accept");
			await h.persist((await reask).message);
			const answered = run(h, "[perm] go");
			await vi.waitFor(() => expect(presented).toHaveLength(3), { timeout: 5000, interval: 10 });
			presented[2]("accept");
			const { message } = await answered;
			expect(streamedText(message)).toBe("after permission");
			await h.persist(message);

			const lines = wire.lines();
			expect(lines.every(x => typeof x.t === "number" && ["in", "out", "q", "dlg", "rec"].includes(x.ev))).toBe(true);
			const slim = (ev: string, pick: (x: any) => boolean = () => true) => lines.filter(x => x.ev === ev && pick(x)).map(({ t, ev: _ev, ...rest }) => rest);
			// in: AGY's two permission requests, each with its own rpc id and the one tool call id, and the tool call's updates by state.
			expect(slim("in", x => x.method === "session/request_permission").slice(0, 2)).toEqual([
				{ kind: "request", method: "session/request_permission", id: "1", toolCallId: "call_perm_reask" },
				{ kind: "request", method: "session/request_permission", id: "2", toolCallId: "call_perm_reask" },
			]);
			expect(slim("in", x => x.method === "session/update" && x.sessionUpdate === "tool_call_update").map(x => [x.toolCallId, x.status])).toContainEqual(["call_perm_reask", "pending"]);
			// out: each answer, with the option it chose and whether it was written.
			expect(slim("out", x => x.kind === "reply").slice(0, 2)).toEqual([
				{ kind: "reply", id: "1", outcome: "selected", optionId: "allow", delivered: true },
				{ kind: "reply", id: "2", outcome: "selected", optionId: "allow", delivered: true },
			]);
			expect(slim("out", x => x.kind === "request" && x.method === "session/prompt").length).toBeGreaterThan(0);
			// q: the queue's steps for both asks of the one tool call, in order.
			expect(slim("q", x => x.toolCallId === "call_perm_reask").map(x => [x.step, x.n, x.choice, x.reply])).toEqual([
				["request", undefined, undefined, undefined], ["present", 1, undefined, undefined], ["request", undefined, undefined, undefined],
				["choice", 1, "accept", undefined], ["reply", 1, undefined, "allow_once"], ["present", 2, undefined, undefined], ["choice", 2, "accept", undefined], ["reply", 2, undefined, "allow_once"],
			]);
			expect(slim("q", x => x.step === "request" && x.toolCallId === "call_perm_reask").map(x => [x.live, x.bypass])).toEqual([[0, false], [1, true]]);
			// rec: each saved permission record, once its reply was written.
			expect(slim("rec")).toEqual([
				{ customType: AGY_ACP_PERMISSION, toolCallId: "call_perm_reask", result: "ok" },
				{ customType: AGY_ACP_PERMISSION, toolCallId: "call_perm_reask", result: "ok" },
				{ customType: AGY_ACP_PERMISSION, toolCallId: "call_1540230168067533781", result: "ok" },
			]);
			// Never AGY's text, the command, its output or the typed prompt.
			const text = readFileSync(wire.file, "utf8");
			for (const secret of ["after permission", "after re-ask", "a.txt", "ls -1", "touch out.txt", "[perm", "NEVER FORWARD"]) expect(text, secret).not.toContain(secret);
		});

		it("A21.13-13: a message with an image puts none of its data in the message log or in AGY's records, and the saved user message holds it once", async () => {
			wire = startWireLog();
			const h = harness("normal", { acp: "" }), png = pngBytes(64, 48, true).toString("base64"), head = png.slice(0, 64);
			const out = await run(h, "[see] look", {}, { content: [{ type: "text", text: "[see] look" }, { type: "image", mimeType: "image/png", data: png }] });
			await h.persist(out.message);
			const times = (text: string) => text.split(head).length - 1;
			const log = readFileSync(wire.file, "utf8");
			expect(log, "the log has the prompt request, so this does not pass on an empty log").toContain("session/prompt");
			expect(times(log)).toBe(0);
			const file = readFileSync(join(h.root, "pi.jsonl"), "utf8"), entries = file.trim().split("\n").map(line => JSON.parse(line));
			expect(times(entries.filter(e => String(e.customType).startsWith("rbf-agy-acp-")).map(e => JSON.stringify(e)).join("\n"))).toBe(0);
			expect(times(JSON.stringify(entries.find(e => e.message?.role === "user")))).toBe(1);
			expect(times(file)).toBe(1);
		});

		it("logs a permission record that could not be saved as failed", async () => {
			wire = startWireLog();
			const h = harness("normal", { acp: "", presentApproval: async () => "accept" });
			const origAppend = h.pi.appendEntry;
			h.pi.appendEntry = (type: string, data: any) => {
				if (type === AGY_ACP_PERMISSION) throw new Error("disk full");
				return origAppend(type, data);
			};
			await run(h, "[perm] go");
			expect(wire.lines().filter(x => x.ev === "rec").map(({ t, ev, ...rest }) => rest)).toEqual([{ customType: AGY_ACP_PERMISSION, toolCallId: "call_1540230168067533781", result: "fail" }]);
		});

		it("writes no log and makes no folder without RBF_AGY_WIRE_LOG=1", async () => {
			wire = startWireLog(false);
			const h = harness("normal", { acp: "", presentApproval: async () => "accept" });
			const { message } = await run(h, "[perm] go");
			expect(message.stopReason).toBe("stop");
			await h.persist(message);
			expect(recordsOf(h, AGY_ACP_PERMISSION)).toHaveLength(1);
			expect(wire.exists()).toBe(false);
			expect(existsSync(wire.dir)).toBe(false);
		});
	});

	it("warns without altering the permission reply if appending the permission record fails", async () => {
		const h = harness("normal", { acp: "", presentApproval: async () => "accept" });
		const origAppend = h.pi.appendEntry;
		h.pi.appendEntry = (type: string, data: any) => {
			if (type === AGY_ACP_PERMISSION) throw new Error("disk full");
			return origAppend(type, data);
		};
		const { message } = await run(h, "[perm] go");
		expect(message.stopReason).toBe("stop");
		expect(h.logs().find(x => x.permissionReply)?.permissionReply).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
		expect(h.ctx.ui.notify).toHaveBeenCalledWith(AGY_HISTORY_FAILURE, "warning");
	});

	it("rejects an invalid/unsafe permission request without opening a dialog or killing the turn, then handles a valid request", async () => {
		const root = mkdtempSync(join(roots!, "acp-unsafe-perm-"));
		const present = vi.fn(async () => "accept" as const);
		const h = harness("normal", { root, acp: "", presentApproval: present });
		const fixture = JSON.parse(readFileSync(join(import.meta.dirname, "test-support/fixtures/acp-1.5.3.json"), "utf8"));
		const log = join(root, "native.jsonl");
		writeFileSync(join(root, "fake-agy.cjs"), `#!${process.execPath}
const fs = require("node:fs");
const fixture = ${JSON.stringify(fixture)};
const log = ${JSON.stringify(log)};
const record = x => fs.appendFileSync(log, JSON.stringify(x) + "\\n");
const send = f => process.stdout.write(JSON.stringify(f) + "\\n");
const waiters = new Map();
const ask = (id, method, params) => new Promise(r => { waiters.set(id, r); send({ jsonrpc: "2.0", id, method, params }); });
let buf = "";
process.stdin.on("data", d => {
	buf += d;
	let i;
	while ((i = buf.indexOf("\\n")) >= 0) {
		const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
		if (m.method === undefined) { const w = waiters.get(m.id); if (w) { waiters.delete(m.id); w(m.result ?? { error: m.error }); } continue; }
		if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: fixture.initialize });
		else if (m.method === "session/new") send({ jsonrpc: "2.0", id: m.id, result: { ...fixture.sessionNew, sessionId: "acp-unsafe-1" } });
		else if (m.method === "session/set_config_option") {
			const opts = fixture.sessionNew.configOptions.map(o => o.id === m.params.configId ? { ...o, currentValue: m.params.value } : o);
			fixture.sessionNew.configOptions = opts;
			send({ jsonrpc: "2.0", id: m.id, result: { configOptions: opts } });
		}
		else if (m.method === "session/prompt") {
			void (async () => {
				const sid = m.params.sessionId;
				const badReply = await ask("bad-1", "session/request_permission", {
					sessionId: sid,
					toolCall: { ...fixture.permissionParams.toolCall, toolCallId: "call_bad" },
					options: [{ optionId: "deny", kind: "reject_once", name: "Deny" }],
				});
				const goodReply = await ask("good-1", "session/request_permission", { ...fixture.permissionParams, sessionId: sid });
				record({ badReply, goodReply });
				send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: sid, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "ok after unsafe" } } } });
				send({ jsonrpc: "2.0", id: m.id, result: { stopReason: "end_turn", usage: fixture.usage } });
			})();
		}
	}
});
process.stdin.on("end", () => process.exit(0));
`, { mode: 0o700 });
		const { message } = await run(h, "go");
		expect(message.stopReason).toBe("stop");
		expect(streamedText(message)).toBe("ok after unsafe");
		await h.persist(message);
		expect(present).toHaveBeenCalledTimes(1);
		const replies = h.logs().find(x => x.badReply);
		expect(replies.badReply).toEqual({ outcome: { outcome: "selected", optionId: "deny" } });
		expect(replies.goodReply).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
		const perms = recordsOf(h, AGY_ACP_PERMISSION);
		expect(perms.map(p => [p.data.toolCallId, p.data.reply, p.data.reason])).toEqual([
			["call_bad", "reject_once", "unsafe"],
			["call_1540230168067533781", "allow_once", "user"],
		]);
		expect(registeredRenderer(h, AGY_ACP_PERMISSION)(perms[0], { expanded: false }, plainTheme).render(80).join("\n")).toBe("AGY sent a request Pi can't show safely, so Pi rejected it.");
	});

	it("answers elicitation/create with -32603, records AGY_ACP_QUESTION, and renders ACP_QUESTION_LINE", async () => {
		const h = harness("normal", { acp: "" });
		const { message } = await run(h, "[question] go");
		expect(message.stopReason).toBe("stop");
		expect(streamedText(message)).toBe("after question");
		await h.persist(message);
		expect(h.logs().find(x => x.elicitationReply)?.elicitationReply).toEqual({ error: { code: -32603, message: "Pi could not show the question" } });
		const [q] = recordsOf(h, AGY_ACP_QUESTION);
		expect(q.data).toMatchObject({ toolCallId: "call_q", questions: ["Which colors do you like?"] });
		expect(q.data.inputEntryId).toBe(h.entries.find(e => e.type === "message" && e.message.role === "user").id);
		expect(registeredRenderer(h, AGY_ACP_QUESTION)(q, { expanded: false }, plainTheme).render(80).join("\n")).toBe(ACP_QUESTION_LINE);
	});

	it("refuses fs/read_text_file, terminal/create, and unknown inbound methods with -32601", async () => {
		const h = harness("normal", { acp: "" });
		const { message } = await run(h, "[fs] go");
		expect(message.stopReason).toBe("stop");
		expect(streamedText(message)).toBe("after client powers");
		const replies = h.logs().find(x => x.clientPowerReplies)?.clientPowerReplies;
		expect(replies).toHaveLength(3);
		for (const reply of replies) expect(reply?.error?.code).toBe(-32601);
	});
});

// A21.10-6
describe("pi-21.10 AGY question, one choice", () => {
	const plainTheme = { fg: (_role: string, text: string) => text } as any;
	const MARK = "<!-- pi-question-block -->";
	const PART = ["> What is your favourite colour\\?", "", "1. (Recommended\\) Blue", "2. Red", "3. Green", "", MARK].join("\n");
	const renderer = (h: Harness) => {
		const call = (h.pi.registerEntryRenderer as ReturnType<typeof vi.fn>).mock.calls.find((c: any[]) => c[0] === AGY_ACP_QUESTION);
		return call![1] as (entry: any, opts: { expanded: boolean }, theme: any) => { render(width: number): string[] };
	};
	const answered = async (result: Parameters<FormPresenter> extends [any, any] ? Awaited<ReturnType<FormPresenter>> : never) => {
		const presentQuestion = vi.fn<FormPresenter>(async () => result);
		const h = harness("normal", { acp: "", presentQuestion });
		const { message } = await run(h, "[question-one] go");
		await h.persist(message);
		await vi.waitFor(() => expect(recordsOf(h, AGY_ACP_QUESTION)).toHaveLength(1));
		return { h, message, presentQuestion, reply: h.logs().find(x => x.elicitationReply)?.elicitationReply, record: recordsOf(h, AGY_ACP_QUESTION)[0] };
	};

	it("adds Pi's part to AGY's reply, opens the form on it, and sends AGY the pick's const", async () => {
		const { h, message, presentQuestion, reply, record } = await answered({ kind: "pick", option: 2 });
		expect(streamedText(message)).toBe(`I'll ask you now.\n\n${PART}\n\nThanks, 2.`);
		expect(presentQuestion).toHaveBeenCalledTimes(1);
		expect(presentQuestion.mock.calls[0][0]).toMatchObject({ title: "Select Answer", kind: "one", optionCount: 3, writeIn: true });
		expect(reply).toEqual({ action: "accept", content: { q1: "2" } });
		expect(record.data).toMatchObject({ toolCallId: "call_q1", questions: ["What is your favourite colour?"], reply: "accept", reason: "answered", answers: { "0": { shown: "2. Red", value: { q1: "2" } } } });
		expect(record.data.inputEntryId).toBe(h.entries.find(e => e.type === "message" && e.message.role === "user").id);
		expect(renderer(h)(record, { expanded: false }, plainTheme).render(80).join("\n")).toBe("AGY asked:\n  What is your favourite colour? → 2. Red");
	});

	it("sends the write-in on its own key and shows it as your own text", async () => {
		const { reply, record, h } = await answered({ kind: "other", text: "kiwi" });
		expect(reply).toEqual({ action: "accept", content: { q1_other: "kiwi" } });
		expect(record.data.answers).toEqual({ "0": { shown: 'your own: "kiwi"', value: { q1_other: "kiwi" } } });
		expect(renderer(h)(record, { expanded: false }, plainTheme).render(80).join("\n")).toBe('AGY asked:\n  What is your favourite colour? → your own: "kiwi"');
	});

	it("answers -32603 with Q25's text when Tom asks in the chat, and saves the closed line", async () => {
		const { h, message, reply, record } = await answered({ kind: "chat" });
		expect(reply).toEqual({ error: { code: -32603, message: "The user closed the question without answering. Ask it in the chat." } });
		expect(streamedText(message)).toContain(PART);
		expect(record.data).toMatchObject({ reply: "error", reason: "closed" });
		expect(record.data.answers).toBeUndefined();
		expect(renderer(h)(record, { expanded: false }, plainTheme).render(200).join("\n")).toBe("You closed AGY's question. Nothing was sent, so AGY asks it in the chat instead.");
	});

	it("never sends decline or cancel", async () => {
		for (const result of [{ kind: "pick", option: 1 }, { kind: "chat" }, undefined] as const) {
			const { reply } = await answered(result as any);
			expect(JSON.stringify(reply)).not.toMatch(/decline|"cancel"/);
		}
	});

	it("saves the stopped line and answers -32603 when the form gives no answer", async () => {
		const { h, reply, record } = await answered(undefined);
		expect(reply).toEqual({ error: { code: -32603, message: "Pi could not show the question" } });
		expect(record.data).toMatchObject({ reply: "error", reason: "turn-stopped" });
		expect(renderer(h)(record, { expanded: false }, plainTheme).render(200).join("\n")).toBe("The turn stopped before you answered AGY's question.");
	});

	it("names each question in the record by the form's own order, so an untitled field in front keeps its own answer", async () => {
		const picks = [{ kind: "pick", option: 1 }, { kind: "pick", option: 2 }] as const;
		let asked = 0;
		const h = harness("normal", { acp: "", presentQuestion: vi.fn<FormPresenter>(async () => picks[asked++]) });
		const { message } = await run(h, "[question-untitled] go");
		await h.persist(message);
		await vi.waitFor(() => expect(recordsOf(h, AGY_ACP_QUESTION)).toHaveLength(1));
		const [record] = recordsOf(h, AGY_ACP_QUESTION);
		expect(h.logs().find(x => x.elicitationReply)?.elicitationReply).toEqual({ action: "accept", content: { size: "r", colour: "b" } });
		expect(record.data.questions).toEqual(["size", "Colour?"]);
		expect(renderer(h)(record, { expanded: false }, plainTheme).render(80).join("\n")).toBe("AGY asked:\n  size → 1. Red\n  Colour? → 2. Blue");
	});

	it("drops every shown and keeps every value when the answered record would pass 192 KiB, so the saved line still reads", async () => {
		const h = harness("normal", { acp: "", presentQuestion: vi.fn<FormPresenter>(async () => ({ kind: "pick", option: 1 })) });
		const { message } = await run(h, "[question-large] go");
		await h.persist(message);
		await vi.waitFor(() => expect(recordsOf(h, AGY_ACP_QUESTION)).toHaveLength(1));
		const [record] = recordsOf(h, AGY_ACP_QUESTION);
		expect(Object.keys(h.logs().find(x => x.elicitationReply)?.elicitationReply.content)).toHaveLength(64);
		expect(record.data).toMatchObject({ reply: "accept", reason: "answered" });
		expect(record.data.answers["63"]).toEqual({ value: { q63: "1" } });
		const rows = renderer(h)(record, { expanded: false }, plainTheme).render(10000);
		expect(rows).toHaveLength(65);
		expect(rows.slice(1).every((row: string) => row.endsWith("→ (too long to show)"))).toBe(true);
	});

	describe("two questions, the second of several choices", () => {
		const PART2 = ["> Which fruits do you like\\?", "", "1. (Recommended\\) Apple", "2. Banana", "3. Cherry", "", MARK].join("\n");
		const asked = async (results: Awaited<ReturnType<FormPresenter>>[]) => {
			let at = 0;
			const presentQuestion = vi.fn<FormPresenter>(async () => results[at++]);
			const h = harness("normal", { acp: "", presentQuestion });
			const { message } = await run(h, "[question-two] go");
			await h.persist(message);
			await vi.waitFor(() => expect(recordsOf(h, AGY_ACP_QUESTION)).toHaveLength(1));
			return { h, message, presentQuestion, reply: h.logs().find(x => x.elicitationReply)?.elicitationReply, record: recordsOf(h, AGY_ACP_QUESTION)[0] };
		};

		it("sends AGY q1 as its const and q2 as the array of the ticked consts, in AGY's order", async () => {
			const { message, presentQuestion, reply, record, h } = await asked([{ kind: "pick", option: 2 }, { kind: "many", options: [2, 3] }]);
			expect(reply).toEqual({ action: "accept", content: { q1: "2", q2: ["2", "3"] } });
			expect(streamedText(message)).toBe(`I'll ask you both questions now.\n\n${PART}\n\n${PART2}\n\nThanks.`);
			expect(presentQuestion.mock.calls.map((call) => call[0])).toMatchObject([
				{ title: "Select Answer (1 of 2)", kind: "one", optionCount: 3, writeIn: true, maxFieldBytes: 16384, keyDelayMs: 1000 },
				{ title: "Select Answer (2 of 2)", kind: "many", optionCount: 3, writeIn: true, maxFieldBytes: 16384, keyDelayMs: 1000 },
			]);
			expect(record.data).toMatchObject({
				toolCallId: "call_q2",
				questions: ["What is your favourite colour?", "Which fruits do you like?"],
				reply: "accept",
				reason: "answered",
				answers: { "0": { shown: "2. Red", value: { q1: "2" } }, "1": { shown: "2. Banana, 3. Cherry", value: { q2: ["2", "3"] } } },
			});
			expect(renderer(h)(record, { expanded: false }, plainTheme).render(80).join("\n")).toBe("AGY asked:\n  What is your favourite colour? → 2. Red\n  Which fruits do you like? → 2. Banana, 3. Cherry");
		});

		it("sends one tick as an array of one, and own text beside the ticks on q2_other, shown after the picks", async () => {
			const { reply, record } = await asked([{ kind: "pick", option: 1 }, { kind: "many", options: [3], other: "kiwi" }]);
			expect(reply).toEqual({ action: "accept", content: { q1: "1", q2: ["3"], q2_other: "kiwi" } });
			expect(record.data.answers["1"]).toEqual({ shown: '3. Cherry, your own: "kiwi"', value: { q2: ["3"], q2_other: "kiwi" } });
		});

		it("sends own text alone on q2_other with no q2, never an empty array", async () => {
			const { reply, record, h } = await asked([{ kind: "pick", option: 1 }, { kind: "many", options: [], other: "kiwi" }]);
			expect(reply).toEqual({ action: "accept", content: { q1: "1", q2_other: "kiwi" } });
			expect(record.data.answers["1"]).toEqual({ shown: 'your own: "kiwi"', value: { q2_other: "kiwi" } });
			expect(renderer(h)(record, { expanded: false }, plainTheme).render(80).join("\n")).toBe('AGY asked:\n  What is your favourite colour? → 1. (Recommended) Blue\n  Which fruits do you like? → your own: "kiwi"');
		});

		it("sends the first question's pick with its note on both its keys, beside the second question's ticks", async () => {
			const { reply, record } = await asked([{ kind: "pick", option: 2, other: "calmer" }, { kind: "many", options: [1] }]);
			expect(reply).toEqual({ action: "accept", content: { q1: "2", q1_other: "Note on my pick: calmer", q2: ["1"] } });
			expect(record.data.answers["0"]).toEqual({ shown: '2. Red, your own: "calmer"', value: { q1: "2", q1_other: "Note on my pick: calmer" } });
		});

		it("answers -32603 and saves the closed line when Tom asks the second question in the chat, after answering the first", async () => {
			const { message, reply, record } = await asked([{ kind: "pick", option: 1 }, { kind: "chat" }]);
			expect(reply).toEqual({ error: { code: -32603, message: "The user closed the question without answering. Ask it in the chat." } });
			expect(streamedText(message)).toContain(PART2);
			expect(record.data).toMatchObject({ reply: "error", reason: "closed" });
			expect(record.data.answers).toBeUndefined();
		});
	});

	// A21.10-14
	describe("question part: joined to AGY's reply, or standing alone", () => {
		const OPEN_COMMENT = "Shall I keep it?\n\n1. Yes, keep it\n2. No, delete it\n\n<!--";
		const pick = () => vi.fn<FormPresenter>(async () => ({ kind: "pick", option: 1 }));
		const textBlocks = (message: any) => message.content.filter((c: any) => c.type === "text").map((c: any) => c.text);
		/** Draw through Pi 1.6.1's component, not one `Markdown` over the joined text: `updateContent` (assistant-message.js) draws each content block as a Markdown of its own. */
		const drawnOnPi161 = async (message: any): Promise<string> => {
			const root = process.env.PI161_CODING_AGENT;
			if (!root) throw new Error("PI161_CODING_AGENT is not set: run through rerun-checks.sh, which names the installed @earendil-works/pi-coding-agent 1.6.1");
			const { AssistantMessageComponent } = await import(pathToFileURL(join(root, "dist/modes/interactive/components/assistant-message.js")).href);
			const identity = (text: string) => text;
			const theme = { heading: identity, link: identity, linkUrl: identity, code: identity, codeBlock: identity, codeBlockBorder: identity, quote: identity, quoteBorder: identity, hr: identity, listBullet: identity, bold: identity, italic: identity, strikethrough: identity, underline: identity };
			const component = new AssistantMessageComponent({ ...message, content: message.content.map((c: any) => ({ ...c })) }, false, theme, "Thinking...", 1, []);
			return component.render(80).map((row: string) => row.replace(/\x1b\[[0-9;:]*[A-Za-z]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "").trimEnd()).join("\n");
		};

		it("merges after plain text into the same text block", async () => {
			const { message } = await run(harness("normal", { acp: "", presentQuestion: pick() }), "[question-one] go");
			expect(textBlocks(message)).toEqual([`I'll ask you now.\n\n${PART}\n\nThanks, 1.`]);
		});

		it.each([
			["question-open-comment", OPEN_COMMENT],
			["question-open-fence", "Here:\n\n```"],
		])("starts a text block of its own after AGY's open text in %s, and Pi 1.6.1 draws the quote and the options from it", async (scenario, open) => {
			const { events, message } = await run(harness("normal", { acp: "", presentQuestion: pick() }), `[${scenario}] go`);
			expect(textBlocks(message)).toEqual([open, `${PART}\n\nThanks.`]);
			const kinds = events.filter(e => e.type.startsWith("text_")).map(e => `${e.type}:${e.contentIndex}`);
			expect(kinds.slice(0, 5)).toEqual(["text_start:0", "text_delta:0", "text_end:0", "text_start:1", "text_delta:1"]);
			expect(events.find(e => e.type === "text_end" && e.contentIndex === 0).content).toBe(open);
			const drawn = await drawnOnPi161(message);
			expect(drawn).toContain(" │ What is your favourite colour?");
			expect(drawn).toContain(" 1. (Recommended) Blue");
			expect(drawn).toContain(" 3. Green");
		});

		it("draws none of Pi's part on Pi 1.6.1 when it merges after an open comment, which is why it must not", async () => {
			const merged = { content: [{ type: "text", text: `${OPEN_COMMENT}\n\n${PART}\n\nThanks.` }] };
			const drawn = await drawnOnPi161({ role: "assistant", stopReason: "stop", ...merged });
			expect(drawn).not.toContain("What is your favourite colour");
		});

		it("starts a text block when there is no text yet, or thinking last", async () => {
			const { message } = await run(harness("normal", { acp: "", presentQuestion: pick() }), "[question-after-thought] go");
			expect(message.content.map((c: any) => c.type)).toEqual(["thinking", "text"]);
			expect(textBlocks(message)).toEqual([`${PART}\n\nThanks.`]);
		});

		it("adds nothing, opens no form and saves the stopped line when the part would pass the 1 MiB answer cap", async () => {
			const presentQuestion = pick();
			const h = harness("normal", { acp: "", presentQuestion });
			const { message } = await run(h, "[question-at-cap] go");
			await h.persist(message);
			expect(message.stopReason).toBe("stop");
			expect(textBlocks(message)).toEqual(["x".repeat(1048544) + "Thanks."]);
			expect(presentQuestion).not.toHaveBeenCalled();
			expect(h.logs().find(x => x.elicitationReply)?.elicitationReply).toEqual({ error: { code: -32603, message: "Pi could not show the question" } });
			await vi.waitFor(() => expect(recordsOf(h, AGY_ACP_QUESTION)).toHaveLength(1));
			expect(recordsOf(h, AGY_ACP_QUESTION)[0].data).toMatchObject({ reply: "error", reason: "turn-stopped" });
		});

		it("adds nothing and opens no form once the reply has passed the cap, and the turn ends with the output-limit error", async () => {
			const presentQuestion = pick();
			const h = harness("normal", { acp: "", presentQuestion });
			const { message } = await run(h, "[question-over-cap] go");
			expect(message.stopReason).toBe("error");
			expect(message.errorMessage).toContain("exceeded the supported output limit");
			expect(streamedText(message)).not.toContain(MARK);
			expect(presentQuestion).not.toHaveBeenCalled();
			expect(h.logs().find(x => x.elicitationReply)?.elicitationReply).toEqual({ error: { code: -32603, message: "Pi could not show the question" } });
		});
	});
});

// A21.10-6, A21.10-7, A21.10-11: a question lives inside one turn, and one dialog shows at a time
describe("pi-21.10 AGY question, the turn ends with the form open", () => {
	const plainTheme = { fg: (_role: string, text: string) => text } as any;
	const MARK = "<!-- pi-question-block -->";
	const ERROR = { error: { code: -32603, message: "Pi could not show the question" } };
	const STOPPED_LINE = "The turn stopped before you answered AGY's question.";
	const renderer = (h: Harness) => {
		const call = (h.pi.registerEntryRenderer as ReturnType<typeof vi.fn>).mock.calls.find((c: any[]) => c[0] === AGY_ACP_QUESTION);
		return call![1] as (entry: any, opts: { expanded: boolean }, theme: any) => { render(width: number): string[] };
	};
	/** A presenter that opens and waits for the turn's end, as the real one does, and closes a moment after the abort, as a form taking its widget down does: only a turn that waits for the records puts them before the reply's end. */
	const holding = () => vi.fn<FormPresenter>((_config, signal) => new Promise(resolve => signal.addEventListener("abort", () => setTimeout(() => resolve(undefined), 40), { once: true })));
	const opened = (presenter: ReturnType<typeof holding>, times = 1) => vi.waitFor(() => expect(presenter).toHaveBeenCalledTimes(times), { timeout: 10000 });
	const reply = (h: Harness, key = "elicitationReply") => h.logs().find(x => x[key])?.[key];
	const nth = (h: Harness, n: number, key = "elicitationReply") => h.logs().find(x => x.nth === n && x[key])?.[key];
	const userEntry = (h: Harness) => h.entries.find(e => e.type === "message" && e.message.role === "user");
	const answerEntry = (h: Harness) => h.entries.find(e => e.type === "message" && e.message.role === "assistant");
	const release = (h: Harness) => writeFileSync(join(h.root, "release"), "go");
	const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

	it("closes the form on Esc and saves the stopped line before the answer, and AGY gets -32603", async () => {
		const presentQuestion = holding();
		const h = harness("normal", { acp: "", presentQuestion });
		const controller = new AbortController();
		const pending = run(h, "[question-hold] go", { signal: controller.signal });
		await opened(presentQuestion);
		controller.abort();
		const { message } = await pending;
		expect(message.stopReason).toBe("aborted");
		const [record] = recordsOf(h, AGY_ACP_QUESTION);
		expect(record?.data, "saved before the reply ended").toMatchObject({ toolCallId: "call_open", reply: "error", reason: "turn-stopped", inputEntryId: userEntry(h).id });
		expect(presentQuestion.mock.calls[0][1].aborted).toBe(true);
		await h.persist(message);
		expect(h.entries.indexOf(record)).toBeLessThan(h.entries.indexOf(answerEntry(h)));
		expect(recordsOf(h, AGY_ACP_COMPLETION).at(-1)!.data.outcome).toBe("cancelled");
		await vi.waitFor(() => expect(reply(h)).toEqual(ERROR));
		expect(renderer(h)(record, { expanded: false }, plainTheme).render(200).join("\n")).toBe(STOPPED_LINE);
	});

	it("closes the form when AGY's prompt ends under it, saves the stopped line before the reply ends, and the chat carries on and resumes after a restart", async () => {
		const presentQuestion = holding();
		const h = harness("normal", { acp: "", presentQuestion });
		const pending = run(h, "[question-end] go");
		await opened(presentQuestion);
		release(h);
		const { message } = await pending;
		expect(message.stopReason).toBe("stop");
		expect(recordsOf(h, AGY_ACP_QUESTION), "saved before the reply ended").toHaveLength(1);
		expect(presentQuestion.mock.calls[0][1].aborted).toBe(true);
		await h.persist(message);
		const [record] = recordsOf(h, AGY_ACP_QUESTION);
		expect(record.data).toMatchObject({ reply: "error", reason: "turn-stopped", inputEntryId: userEntry(h).id });
		expect(h.entries.indexOf(record)).toBeLessThan(h.entries.indexOf(recordsOf(h, AGY_ACP_COMPLETION).at(-1)!));
		await vi.waitFor(() => expect(reply(h)).toEqual(ERROR));
		expect((await finishedTurn(h, "Still here")).message.stopReason).toBe("stop");
		await h.close();
		const reopened = harness("normal", { root: h.root, acp: "" });
		await reopened.ready;
		expect((await finishedTurn(reopened, "After restart")).message.stopReason).toBe("stop");
		expect(received(reopened, "session/resume")).toHaveLength(1);
	});

	it("closes the form when the link is lost, saves the stopped line before the reply ends, writes no completion, and reads the turn as unknown after a restart", async () => {
		const presentQuestion = holding();
		const h = harness("normal", { acp: "", presentQuestion });
		const pending = run(h, "[question-link-lost] go");
		await opened(presentQuestion);
		release(h);
		const { message } = await pending;
		expect(message.stopReason).toBe("error");
		expect(recordsOf(h, AGY_ACP_QUESTION), "saved before the reply ended").toHaveLength(1);
		expect(recordsOf(h, AGY_ACP_QUESTION)[0].data).toMatchObject({ reason: "turn-stopped", inputEntryId: userEntry(h).id });
		await h.persist(message);
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toEqual([]);
		await h.close();
		const reopened = harness("normal", { root: h.root, acp: "" });
		await reopened.ready;
		expect(shown((await run(reopened, "After restart")).message)).toBe(RECOVERY_COPY.unknown);
	});

	it("closes the form when Pi retires AGY's session under it, and the reply ends at once", async () => {
		const presentQuestion = holding();
		const h = harness("normal", { acp: "", presentQuestion });
		const pending = run(h, "[question-hold] go");
		await opened(presentQuestion);
		await h.close();
		await pending;
		expect(presentQuestion.mock.calls[0][1].aborted).toBe(true);
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toEqual([]);
	});

	it("refuses a question that arrives in Esc's cancel grace at once: no form, -32603, and the stopped line", async () => {
		const presentQuestion = vi.fn<FormPresenter>(async () => ({ kind: "pick", option: 1 }));
		const h = harness("normal", { acp: "cancel-timeout", presentQuestion, cancelGraceMs: 5000 });
		const controller = new AbortController();
		const pending = run(h, "[question-in-grace] go", { signal: controller.signal });
		await vi.waitFor(() => expect(graceReady(h)).toBe(true), { timeout: 10000 });
		controller.abort();
		const { message } = await pending;
		expect(message.stopReason).toBe("aborted");
		expect(presentQuestion).not.toHaveBeenCalled();
		expect(reply(h, "graceReply")).toEqual(ERROR);
		await h.persist(message);
		expect(recordsOf(h, AGY_ACP_QUESTION)[0].data).toMatchObject({ toolCallId: "call_grace", reply: "error", reason: "turn-stopped", inputEntryId: userEntry(h).id });
		expect(streamedText(message)).not.toContain(MARK);
	});

	it("stops, and never answers, a form whose pick lands in the tick Esc stops the turn", async () => {
		const controller = new AbortController();
		const presentQuestion = vi.fn<FormPresenter>(() => ({ then(resolve: (result: unknown) => void) { resolve({ kind: "pick", option: 1 }); controller.abort(); } }) as unknown as Promise<undefined>);
		const h = harness("normal", { acp: "", presentQuestion });
		const { message } = await run(h, "[question-hold] go", { signal: controller.signal });
		expect(message.stopReason).toBe("aborted");
		await vi.waitFor(() => expect(reply(h)).toEqual(ERROR));
		expect(recordsOf(h, AGY_ACP_QUESTION)[0].data).toMatchObject({ reply: "error", reason: "turn-stopped" });
	});

	it("shows a question and an approval that arrive together one after the other, in the order they came, never both", async () => {
		let active = 0, most = 0;
		const order: string[] = [];
		const shownFor = async (name: string) => { order.push(name); most = Math.max(most, ++active); await pause(40); active--; };
		const presentQuestion = vi.fn<FormPresenter>(async () => { await shownFor("question"); return { kind: "pick", option: 1 }; });
		const presentApproval = vi.fn<ApprovalPresenter>(async () => { await shownFor("approval"); return "accept"; });
		const h = harness("normal", { acp: "", presentQuestion, presentApproval });
		const { message } = await run(h, "[question-and-perm] go");
		expect(streamedText(message)).toContain("Both answered.");
		expect(order).toEqual(["question", "question", "approval"]);
		expect(most).toBe(1);
		expect(nth(h, 1)).toEqual({ action: "accept", content: { q1: "1" } });
		expect(nth(h, 2)).toEqual({ action: "accept", content: { q1: "1" } });
		expect(reply(h, "permissionReply")).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
	});

	it("shows two approvals and a question that arrive after them in the order they came, the question last", async () => {
		const order: string[] = [];
		const presentQuestion = vi.fn<FormPresenter>(async () => { order.push("question"); await pause(30); return { kind: "pick", option: 1 }; });
		const presentApproval = vi.fn<ApprovalPresenter>(async view => { order.push(view.toolCallId); await pause(30); return "accept"; });
		const h = harness("normal", { acp: "", presentQuestion, presentApproval });
		const { message } = await run(h, "[perm-perm-question] go");
		expect(streamedText(message)).toContain("Three answered.");
		expect(order).toEqual(["call_ppq_1", "call_ppq_2", "question"]);
	});

	it("counts every AGY dialog waiting on the open form's line, questions and approvals alike, and no more when they are answered", async () => {
		const presentQuestion = holding();
		const presentApproval = vi.fn<ApprovalPresenter>(async () => "accept");
		const h = harness("normal", { acp: "", presentQuestion, presentApproval });
		const controller = new AbortController();
		const pending = run(h, "[question-and-perm] go", { signal: controller.signal });
		await opened(presentQuestion);
		const config = presentQuestion.mock.calls[0][0];
		await vi.waitFor(() => expect(config.waiting?.(), "one question and one approval wait").toBe(2), { timeout: 10000 });
		controller.abort();
		await pending;
		expect(config.waiting?.(), "everything is closed").toBe(0);
	});

	it("frees a question and an approval waiting for the screen at once on Esc, even while the open form ignores its abort for 3 seconds", async () => {
		const presentQuestion = vi.fn<FormPresenter>(() => new Promise(resolve => setTimeout(() => resolve(undefined), 3000)));
		const presentApproval = vi.fn<ApprovalPresenter>(async () => "accept");
		const h = harness("normal", { acp: "", presentQuestion, presentApproval });
		const controller = new AbortController();
		const pending = run(h, "[question-and-perm] go", { signal: controller.signal });
		await opened(presentQuestion);
		await vi.waitFor(() => expect(presentQuestion.mock.calls[0][0].waiting?.(), "the second question and the approval wait for the screen").toBe(2), { timeout: 10000 });
		controller.abort();
		await vi.waitFor(() => expect(nth(h, 2)).toEqual(ERROR), { timeout: 1500 });
		await vi.waitFor(() => expect(reply(h, "permissionReply")).toEqual({ outcome: { outcome: "cancelled" } }), { timeout: 1500 });
		expect(presentApproval).not.toHaveBeenCalled();
		await pending;
	});

	it("releases the screen on Esc: the waiting question and approval close without opening, each with its record", async () => {
		const presentQuestion = holding();
		const presentApproval = vi.fn<ApprovalPresenter>(async () => "accept");
		const h = harness("normal", { acp: "", presentQuestion, presentApproval });
		const controller = new AbortController();
		const pending = run(h, "[question-and-perm] go", { signal: controller.signal });
		await opened(presentQuestion);
		await vi.waitFor(() => expect(presentQuestion.mock.calls[0][0].waiting?.(), "the second question and the approval wait for the screen").toBe(2), { timeout: 10000 });
		expect(presentApproval, "the approval waits behind the questions").not.toHaveBeenCalled();
		controller.abort();
		const { message } = await pending;
		await h.persist(message);
		expect(presentQuestion).toHaveBeenCalledTimes(1);
		expect(presentApproval).not.toHaveBeenCalled();
		await vi.waitFor(() => expect(reply(h, "permissionReply")).toEqual({ outcome: { outcome: "cancelled" } }));
		expect(recordsOf(h, AGY_ACP_PERMISSION)[0].data).toMatchObject({ reply: "cancelled", reason: "turn-stopped" });
		expect(recordsOf(h, AGY_ACP_QUESTION).map(record => record.data)).toMatchObject([{ reason: "turn-stopped" }, { reason: "turn-stopped" }]);
		await vi.waitFor(() => expect([nth(h, 1), nth(h, 2)]).toEqual([ERROR, ERROR]));
	});
});

describe("pi-21.10 AGY question cap", () => {
	const ERROR = { error: { code: -32603, message: "Pi could not show the question" } };
	const holding = () => vi.fn<FormPresenter>((_config, signal) => new Promise(resolve => signal.addEventListener("abort", () => resolve(undefined), { once: true })));
	const nth = (h: Harness, n: number, key = "elicitationReply") => h.logs().find(x => x.nth === n && x[key])?.[key];
	const plainTheme = { fg: (_role: string, text: string) => text } as any;
	const lineOf = (h: Harness, record: any) => {
		const call = (h.pi.registerEntryRenderer as ReturnType<typeof vi.fn>).mock.calls.find((c: any[]) => c[0] === AGY_ACP_QUESTION);
		return call![1](record, { expanded: false }, plainTheme).render(200).join("\n");
	};
	let wire: WireLogRun;
	afterEach(() => wire?.stop());

	it("answers a 9th question -32603 at once with .3's line, while 8 are open or waiting, and opens one form at a time", async () => {
		wire = startWireLog();
		const presentQuestion = holding();
		const h = harness("normal", { acp: "", presentQuestion });
		const controller = new AbortController();
		const pending = run(h, "[question-nine] go", { signal: controller.signal });
		await vi.waitFor(() => expect(nth(h, 9)).toEqual(ERROR), { timeout: 10000 });
		expect(presentQuestion, "the other eight wait their turn").toHaveBeenCalledTimes(1);
		for (let n = 1; n <= 8; n++) expect(nth(h, n), `question ${n} is still waiting`).toBeUndefined();
		const [refused] = recordsOf(h, AGY_ACP_QUESTION);
		expect(refused.data).toMatchObject({ toolCallId: "call_nine_9", reply: "error", reason: "unsupported" });
		expect(lineOf(h, refused)).toBe(ACP_QUESTION_LINE);
		expect(wire.lines().filter(x => x.ev === "ask" && x.step === "full")).toEqual([expect.objectContaining({ id: "q9", toolCallId: "call_nine_9" })]);
		controller.abort();
		await pending;
		await vi.waitFor(() => expect([1, 2, 3, 4, 5, 6, 7, 8].map(n => nth(h, n))).toEqual(Array(8).fill(ERROR)));
		expect(recordsOf(h, AGY_ACP_QUESTION).map(record => record.data.reason).sort()).toEqual(["turn-stopped", ...Array(7).fill("turn-stopped"), "unsupported"].sort());
	});

	it("refuses the 9th question with eight approvals live as well, and leaves every approval queued, none rejected", async () => {
		const presentApproval = vi.fn<ApprovalPresenter>((_view, signal) => new Promise(resolve => signal.addEventListener("abort", () => resolve(undefined), { once: true })));
		const presentQuestion = holding();
		const h = harness("normal", { acp: "", presentQuestion, presentApproval });
		const controller = new AbortController();
		const pending = run(h, "[question-nine-perms] go", { signal: controller.signal });
		await vi.waitFor(() => expect(nth(h, 9)).toEqual(ERROR), { timeout: 10000 });
		expect(presentApproval).toHaveBeenCalledTimes(1);
		expect(presentQuestion, "the approvals hold the screen first").not.toHaveBeenCalled();
		expect(h.logs().filter(x => x.permissionReply), "no approval was settled").toEqual([]);
		controller.abort();
		await pending;
		await vi.waitFor(() => expect(h.logs().filter(x => x.permissionReply)).toHaveLength(8));
		for (const x of h.logs().filter(x => x.permissionReply)) expect(x.permissionReply).toEqual({ outcome: { outcome: "cancelled" } });
	});

	it("counts the waiting dialogs behind the open form: seven questions behind the first of eight", async () => {
		const presentQuestion = holding();
		const h = harness("normal", { acp: "", presentQuestion });
		const controller = new AbortController();
		const pending = run(h, "[question-nine] go", { signal: controller.signal });
		await vi.waitFor(() => expect(presentQuestion).toHaveBeenCalledTimes(1), { timeout: 10000 });
		await vi.waitFor(() => expect(presentQuestion.mock.calls[0][0].waiting?.()).toBe(7));
		controller.abort();
		await pending;
	});

	it("counts a question out when it is answered: ten asked one after the other all open, in one chat", async () => {
		wire = startWireLog();
		const presentQuestion = vi.fn<FormPresenter>(async () => ({ kind: "pick", option: 1 }));
		const h = harness("normal", { acp: "", presentQuestion });
		const { message } = await run(h, "[question-ten] go");
		expect(streamedText(message)).toContain("Ten answered.");
		expect(presentQuestion).toHaveBeenCalledTimes(10);
		expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => nth(h, n))).toEqual(Array(10).fill({ action: "accept", content: { q1: "1" } }));
		expect(wire.lines().filter(x => x.ev === "ask" && x.step === "full")).toEqual([]);
	});
});

// A21.10-2, A21.10-6: every typed field and yes/no, through to AGY's reply and the saved line
describe("pi-21.10 AGY question, typed fields and yes/no", () => {
	const plainTheme = { fg: (_role: string, text: string) => text } as any;
	const props = (properties: unknown) => ({ requestedSchema: { type: "object", properties } });
	const renderer = (h: Harness) => {
		const call = (h.pi.registerEntryRenderer as ReturnType<typeof vi.fn>).mock.calls.find((c: any[]) => c[0] === AGY_ACP_QUESTION);
		return call![1] as (entry: any, opts: { expanded: boolean }, theme: any) => { render(width: number): string[] };
	};
	type Result = Awaited<ReturnType<FormPresenter>>;
	let wire: WireLogRun;
	afterEach(() => wire?.stop());
	const TYPED: Result[] = [
		{ kind: "typed", text: "Tuesday" }, { kind: "typed", text: "tom@example.com" }, { kind: "typed", text: "7" }, { kind: "typed", text: "2.5" },
		{ kind: "pick", option: 1 }, { kind: "typed", text: "2026-12-06" }, { kind: "typed", text: "2026-12-06T14:30:00Z" }, { kind: "typed", text: "https://example.com/x" },
	];
	const askTyped = async (results: Result[] = TYPED) => {
		let at = 0;
		const presentQuestion = vi.fn<FormPresenter>(async () => results[at++]);
		const h = harness("normal", { acp: "", presentQuestion });
		const { message } = await run(h, "[question-typed] go");
		await h.persist(message);
		await vi.waitFor(() => expect(recordsOf(h, AGY_ACP_QUESTION)).toHaveLength(1));
		return { h, message, presentQuestion, reply: h.logs().find(x => x.elicitationReply)?.elicitationReply, record: recordsOf(h, AGY_ACP_QUESTION)[0] };
	};

	it("sends AGY a string, a JSON number for an integer and a decimal, and a boolean for yes/no, each under its own key", async () => {
		const { reply } = await askTyped();
		expect(reply).toEqual({ action: "accept", content: { name: "Tuesday", email: "tom@example.com", age: 7, price: 2.5, ok: true, when: "2026-12-06", at: "2026-12-06T14:30:00Z", site: "https://example.com/x" } });
		expect(typeof (reply as any).content.age).toBe("number");
		expect(typeof (reply as any).content.price).toBe("number");
		expect(typeof (reply as any).content.ok).toBe("boolean");
	});

	it("sends false for No", async () => {
		const { reply } = await askTyped(TYPED.map((result, i) => (i === 4 ? { kind: "pick", option: 2 } : result)) as Result[]);
		expect((reply as any).content.ok).toBe(false);
	});

	it("opens each form with its label, its retry label and a check, and yes/no as a choice with two options", async () => {
		const { presentQuestion } = await askTyped();
		const configs = presentQuestion.mock.calls.map(call => call[0]);
		expect(configs.map(config => [config.kind, config.optionCount, config.writeIn, config.fieldLabel, config.retryLabel])).toEqual([
			["typed", 0, false, "Your answer:", "Try again, type an answer:"],
			["typed", 0, false, "Your answer, an email address:", "Try again, an email address:"],
			["typed", 0, false, "Your answer, a whole number from 1 to 10:", "Try again, a whole number from 1 to 10:"],
			["typed", 0, false, "Your answer, a number:", "Try again, a number:"],
			["one", 2, false, undefined, undefined],
			["typed", 0, false, "Your answer, a date, YYYY-MM-DD:", "Try again, a date, YYYY-MM-DD:"],
			["typed", 0, false, "Your answer, a date and time, like 2026-12-06T14:30:00Z:", "Try again, a date and time, like 2026-12-06T14:30:00Z:"],
			["typed", 0, false, "Your answer, a link, 5 to 40 characters:", "Try again, a link, 5 to 40 characters:"],
		]);
		expect(configs.map(config => config.title)).toEqual(Array.from({ length: 8 }, (_, i) => `Select Answer (${i + 1} of 8)`));
		expect(configs[2].check!("11")).toBe(false);
		expect(configs[2].check!("7")).toBe(true);
	});

	it("adds Pi's part for each question: a quote alone for a typed one, and Yes and No listed for yes/no", async () => {
		const { message } = await askTyped();
		const text = streamedText(message);
		expect(text).toContain(["> Your name\\?", "", "<!-- pi-question-block -->"].join("\n"));
		expect(text).toContain(["> Delete the build folder\\?", ">", "> It holds 2\\.1 GB\\.", "", "1. Yes", "2. No", "", "<!-- pi-question-block -->"].join("\n"));
	});

	it("saves each answer as shown in the line and as sent in the value, a number as a number and yes/no as a boolean", async () => {
		const { h, record } = await askTyped();
		expect(record.data).toMatchObject({ reply: "accept", reason: "answered", questions: ["Your name?", "Your email?", "Your age?", "The price?", "Delete the build folder?", "The day?", "The time?", "The site?"] });
		expect(record.data.answers).toEqual({
			"0": { shown: '"Tuesday"', value: { name: "Tuesday" } },
			"1": { shown: '"tom@example.com"', value: { email: "tom@example.com" } },
			"2": { shown: "7", value: { age: 7 } },
			"3": { shown: "2.5", value: { price: 2.5 } },
			"4": { shown: "1. Yes", value: { ok: true } },
			"5": { shown: '"2026-12-06"', value: { when: "2026-12-06" } },
			"6": { shown: '"2026-12-06T14:30:00Z"', value: { at: "2026-12-06T14:30:00Z" } },
			"7": { shown: '"https://example.com/x"', value: { site: "https://example.com/x" } },
		});
		expect(renderer(h)(record, { expanded: false }, plainTheme).render(200).join("\n")).toBe([
			"AGY asked:",
			'  Your name? → "Tuesday"',
			'  Your email? → "tom@example.com"',
			"  Your age? → 7",
			"  The price? → 2.5",
			"  Delete the build folder? → 1. Yes",
			'  The day? → "2026-12-06"',
			'  The time? → "2026-12-06T14:30:00Z"',
			'  The site? → "https://example.com/x"',
		].join("\n"));
	});

	it("saves No as 2. No with the value false", async () => {
		const { record } = await askTyped(TYPED.map((result, i) => (i === 4 ? { kind: "pick", option: 2 } : result)) as Result[]);
		expect((record.data.answers as any)["4"]).toEqual({ shown: "2. No", value: { ok: false } });
	});

	it("cuts a long typed answer to 2048 bytes in the record and the line only, and sends AGY all of it", async () => {
		const long = "x".repeat(5000);
		const presentQuestion = vi.fn<FormPresenter>(async () => ({ kind: "typed", text: long }));
		const h = harness("normal", { acp: "", presentQuestion });
		writeFileSync(join(h.root, "elicit.json"), JSON.stringify(props({ note: { type: "string", title: "Note?" } })));
		const { message } = await run(h, "[question-file] go");
		await h.persist(message);
		await vi.waitFor(() => expect(recordsOf(h, AGY_ACP_QUESTION)).toHaveLength(1));
		expect(h.logs().find(x => x.elicitationReply)?.elicitationReply).toEqual({ action: "accept", content: { note: long } });
		const answer = (recordsOf(h, AGY_ACP_QUESTION)[0].data.answers as any)["0"];
		expect(Buffer.byteLength(answer.value.note)).toBeLessThanOrEqual(2048);
		expect(answer.value.note.endsWith("…")).toBe(true);
		expect(Buffer.byteLength(answer.shown)).toBeLessThanOrEqual(2048);
		expect(answer.shown.endsWith('…"')).toBe(true);
	});

	it("closes on Esc in a typed field as on any question: -32603 and closed, with nothing sent", async () => {
		const { reply, record } = await askTyped([{ kind: "chat" }]);
		expect(reply).toEqual({ error: { code: -32603, message: "The user closed the question without answering. Ask it in the chat." } });
		expect(record.data).toMatchObject({ reply: "error", reason: "closed" });
		expect(record.data.answers).toBeUndefined();
	});

	it("counts every type in the wire log, and none of what was typed", async () => {
		wire = startWireLog();
		await askTyped();
		const asks = wire.lines().filter(x => x.ev === "ask");
		const counts = { one: 0, many: 0, text: 5, number: 2, yesno: 1 };
		expect(asks[0]).toMatchObject({ step: "show", question: 1, of: 8, ...counts });
		expect(asks.at(-1)).toMatchObject({ step: "answer", of: 8, ...counts });
		const text = readFileSync(wire.file, "utf8");
		for (const word of ["Tuesday", "tom@example.com", "2026-12-06", "example.com"]) expect(text, word).not.toContain(word);
	});
});

// ER16's last sentence and A21.10-14: an answer that never reached AGY, and a part that lands in a block of its own
describe("pi-21.10 AGY question, an answer that can't be written, and a part past an open fence", () => {
	const plainTheme = { fg: (_role: string, text: string) => text } as any;
	const renderer = (h: Harness) => {
		const call = (h.pi.registerEntryRenderer as ReturnType<typeof vi.fn>).mock.calls.find((c: any[]) => c[0] === AGY_ACP_QUESTION);
		return call![1] as (entry: any, opts: { expanded: boolean }, theme: any) => { render(width: number): string[] };
	};

	it("saves an answer whose reply can't be written as error and answered, and says under its own header that it didn't reach AGY", async () => {
		let h!: Harness;
		const presentQuestion = vi.fn<FormPresenter>(async () => {
			await vi.waitFor(() => expect(h.logs().some(x => x.deaf)).toBe(true), { timeout: 10000 });
			return { kind: "pick", option: 2 };
		});
		h = harness("normal", { acp: "", presentQuestion });
		const { message } = await run(h, "[question-deaf] go");
		await h.persist(message);
		expect(message.stopReason).toBe("error");
		await vi.waitFor(() => expect(recordsOf(h, AGY_ACP_QUESTION)).toHaveLength(1));
		const [record] = recordsOf(h, AGY_ACP_QUESTION);
		expect(record.data).toMatchObject({ toolCallId: "call_deaf", reply: "error", reason: "answered", answers: { "0": { shown: "2. Red", value: { q1: "2" } } } });
		expect(renderer(h)(record, { expanded: false }, plainTheme).render(200).join("\n")).toBe("AGY asked, but your answer didn't reach AGY:\n  What is your favourite colour? → 2. Red");
	}, 30000);

	it("counts a part that starts a block of its own against the answer cap, so AGY's next 90 bytes are over it", async () => {
		const presentQuestion = vi.fn<FormPresenter>(async () => ({ kind: "pick", option: 1 }));
		const h = harness("normal", { acp: "", presentQuestion });
		const { message } = await run(h, "[question-fence-cap] go");
		await h.persist(message);
		expect(presentQuestion, "the part itself fitted, and the form opened").toHaveBeenCalledTimes(1);
		expect(message.stopReason).toBe("error");
		expect(message.errorMessage).toContain("exceeded the supported output limit");
	});

	it("lays Pi's part out in a block of its own after the open fence", async () => {
		const presentQuestion = vi.fn<FormPresenter>(async () => ({ kind: "pick", option: 1 }));
		const h = harness("normal", { acp: "", presentQuestion });
		const { message } = await run(h, "[question-fence-cap] go");
		const parts = (message.content as any[]).filter(block => block.type === "text").map(block => block.text as string);
		expect(parts.some(text => text.includes("<!-- pi-question-block -->")), "Pi's part is in a block of its own").toBe(true);
		expect(parts.at(-1)!.startsWith("> Colour")).toBe(false);
	});
});

describe("pi-21.10 AGY question, a form Pi can't show", () => {
	const ERROR = { error: { code: -32603, message: "Pi could not show the question" } };
	const plainTheme = { fg: (_role: string, text: string) => text } as any;
	const props = (properties: unknown) => ({ requestedSchema: { type: "object", properties } });
	const colour = (extra: Record<string, unknown> = {}) => ({ type: "string", title: "Colour?", oneOf: [{ const: "a", title: "Red" }, { const: "b", title: "Blue" }], ...extra });
	let wire: WireLogRun;
	afterEach(() => wire?.stop());
	const cases: [string, Record<string, unknown>, string, number?][] = [
		["a url mode", { mode: "url" }, "mode"],
		["a schema that isn't an object", { requestedSchema: { type: "array" } }, "schema"],
		["no questions", props({}), "empty"],
		["65 questions", props(Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`q${i}`, colour()]))), "count"],
		["an empty option list", props({ a: colour({ oneOf: [] }) }), "options", 1],
		["a field of a type outside the set", props({ a: colour(), b: { type: "object", title: "Why?" } }), "type", 2],
		["a password field", props({ a: { type: "string", title: "Secret?", format: "password" } }), "format", 1],
		["a uuid field", props({ a: colour(), b: { type: "string", title: "Id?", format: "uuid" } }), "format", 2],
		["a number with a minimum over its maximum", props({ a: { type: "number", title: "N?", minimum: 5, maximum: 1 } }), "bounds", 1],
		["an integer with a minimum above every safe integer", props({ a: { type: "integer", title: "N?", minimum: 1e20 } }), "bounds", 1],
		["a text with a minLength over its maxLength", props({ a: { type: "string", title: "T?", minLength: 5, maxLength: 1 } }), "bounds", 1],
		["a yes/no question that lists values", props({ a: { type: "boolean", title: "OK?", enum: [true] } }), "type", 1],
		["a field with no title or label", props({ "": { type: "string", oneOf: [{ const: "a", title: "A" }] } }), "title", 1],
		["a several-choice question with minItems", props({ a: { type: "array", title: "T", minItems: 1, items: { anyOf: [{ const: "a", title: "A" }] } } }), "bounds", 1],
	];

	it.each(cases)("opens no form for %s: no part in AGY's reply, -32603, .3's line, and the rule it broke in the log", async (_name, body, cause, at) => {
		wire = startWireLog();
		const presentQuestion = vi.fn<FormPresenter>(async () => ({ kind: "pick", option: 1 }));
		const h = harness("normal", { acp: "", presentQuestion });
		writeFileSync(join(h.root, "elicit.json"), JSON.stringify(body));
		const { message } = await run(h, "[question-file] go");
		await h.persist(message);
		expect(presentQuestion).not.toHaveBeenCalled();
		expect(streamedText(message), "no part of Pi's in the reply").toBe("Asked in chat.");
		expect(h.logs().find(x => x.elicitationReply)?.elicitationReply).toEqual(ERROR);
		const [record] = recordsOf(h, AGY_ACP_QUESTION);
		expect(record.data).toMatchObject({ toolCallId: "call_file", reply: "error", reason: "unsupported" });
		const call = (h.pi.registerEntryRenderer as ReturnType<typeof vi.fn>).mock.calls.find((c: any[]) => c[0] === AGY_ACP_QUESTION);
		expect(call![1](record, { expanded: false }, plainTheme).render(200).join("\n")).toBe(ACP_QUESTION_LINE);
		expect(wire.lines().filter(x => x.ev === "ask")).toEqual([{ t: expect.any(Number), ev: "ask", step: "unsupported", id: "2", toolCallId: "call_file", cause, ...(at !== undefined ? { at } : {}) }]);
	});

	it("refuses a form whose step throws as unsupported with the cause form, answers -32603, and passes the screen on to the next question", async () => {
		wire = startWireLog();
		let calls = 0;
		const presentQuestion = vi.fn<FormPresenter>(async () => (++calls === 1 ? { kind: "many", options: [1] } : { kind: "pick", option: 1 }) as Awaited<ReturnType<FormPresenter>>);
		const h = harness("normal", { acp: "", presentQuestion, presentApproval: vi.fn<ApprovalPresenter>(async () => "accept") });
		const { message } = await run(h, "[question-and-perm] go");
		await h.persist(message);
		expect(streamedText(message)).toContain("Both answered.");
		const reply = (n: number) => h.logs().find(x => x.nth === n && x.elicitationReply)?.elicitationReply;
		expect(reply(1)).toEqual(ERROR);
		expect(reply(2), "the second question opened, so the lane was released").toEqual({ action: "accept", content: { q1: "1" } });
		expect(recordsOf(h, AGY_ACP_QUESTION).map(record => record.data.reason)).toEqual(["unsupported", "answered"]);
		expect(wire.lines().filter(x => x.ev === "ask" && x.step === "unsupported")).toEqual([{ t: expect.any(Number), ev: "ask", step: "unsupported", id: "2", toolCallId: "call_qp", cause: "form" }]);
	});

	it("says it has no screen to draw on as the cause, with no place", async () => {
		wire = startWireLog();
		const h = harness("normal", { acp: "" });
		const { message } = await run(h, "[question-one] go");
		await h.persist(message);
		expect(recordsOf(h, AGY_ACP_QUESTION)[0].data).toMatchObject({ reply: "error", reason: "unsupported" });
		expect(wire.lines().filter(x => x.ev === "ask")).toEqual([{ t: expect.any(Number), ev: "ask", step: "unsupported", id: "2", toolCallId: "call_q1", cause: "ui" }]);
	});
});

// A21.10-11: the log traces a question without a word of it
describe("pi-21.10 AGY question, the wire log", () => {
	let wire: WireLogRun;
	afterEach(() => wire?.stop());
	const asks = () => wire.lines().filter(x => x.ev === "ask").map(({ t: _t, ev: _ev, ...rest }) => rest);
	const counts = { one: 1, many: 1, text: 0, number: 0, yesno: 0 };

	it("logs show, next and answer with the request id, the tool call id, the place and a count per question type, and never a title, a key or an answer", async () => {
		wire = startWireLog();
		const answers: Awaited<ReturnType<FormPresenter>>[] = [{ kind: "pick", option: 2 }, { kind: "many", options: [2], other: "kiwi" }];
		let at = 0;
		const h = harness("normal", { acp: "", presentQuestion: vi.fn<FormPresenter>(async () => answers[at++]) });
		const { message } = await run(h, "[question-two] go");
		await h.persist(message);
		expect(asks()).toEqual([
			{ step: "show", id: "2", toolCallId: "call_q2", question: 1, of: 2, ...counts },
			{ step: "next", id: "2", toolCallId: "call_q2", question: 2, of: 2, ...counts },
			{ step: "answer", id: "2", toolCallId: "call_q2", question: 2, of: 2, ...counts },
		]);
		const text = readFileSync(wire.file, "utf8");
		for (const word of ["favourite colour", "Banana", "kiwi", "Cherry", "q2_other"]) expect(text, word).not.toContain(word);
	});

	it("logs close on the chat answer with the place it was open at, and stop when the turn ends under the form, with the same counts", async () => {
		wire = startWireLog();
		const closed = harness("normal", { acp: "", presentQuestion: vi.fn<FormPresenter>(async () => ({ kind: "chat" })) });
		await run(closed, "[question-two] go");
		expect(asks()).toEqual([
			{ step: "show", id: "2", toolCallId: "call_q2", question: 1, of: 2, ...counts },
			{ step: "close", id: "2", toolCallId: "call_q2", question: 1, of: 2, ...counts },
		]);
		wire.stop();
		wire = startWireLog();
		const hold = vi.fn<FormPresenter>((_config, signal) => new Promise(resolve => signal.addEventListener("abort", () => resolve(undefined), { once: true })));
		const h = harness("normal", { acp: "", presentQuestion: hold });
		const controller = new AbortController();
		const pending = run(h, "[question-hold] go", { signal: controller.signal });
		await vi.waitFor(() => expect(hold).toHaveBeenCalledTimes(1));
		controller.abort();
		await pending;
		await vi.waitFor(() => expect(asks().map(x => x.step)).toEqual(["show", "stop"]));
		expect(asks()[1]).toEqual({ step: "stop", id: "2", toolCallId: "call_open", question: 1, of: 1, one: 1, many: 0, text: 0, number: 0, yesno: 0 });
	});

	it("logs close with challenge: true when Tom picks the canned chip, and none of what he typed", async () => {
		wire = startWireLog();
		const h = harness("normal", { acp: "", presentQuestion: vi.fn<FormPresenter>(async () => ({ kind: "challenge", notes: "hi there" })) });
		await run(h, "[question-one] go");
		expect(asks()).toEqual([
			{ step: "show", id: "2", toolCallId: "call_q1", question: 1, of: 1, one: 1, many: 0, text: 0, number: 0, yesno: 0 },
			{ step: "close", id: "2", toolCallId: "call_q1", question: 1, of: 1, one: 1, many: 0, text: 0, number: 0, yesno: 0, challenge: true },
		]);
		expect(readFileSync(wire.file, "utf8")).not.toContain("hi there");
	});

	it("logs a stop with nothing more when the question arrives with no turn running, or after the turn stopped, before the form is parsed", async () => {
		wire = startWireLog();
		const h = harness("normal", { acp: "cancel-timeout", presentQuestion: vi.fn<FormPresenter>(async () => ({ kind: "pick", option: 1 })), cancelGraceMs: 5000 });
		const controller = new AbortController();
		const pending = run(h, "[question-in-grace] go", { signal: controller.signal });
		await vi.waitFor(() => expect(graceReady(h)).toBe(true), { timeout: 10000 });
		controller.abort();
		await pending;
		expect(asks()).toEqual([{ step: "stop", id: "2", toolCallId: "call_grace" }]);
	});
});

// A21.10-6, ER33: `C` on AGY's question holds /convo-is-very-best as Tom's next message
describe("pi-21.10 AGY question, C holds /convo-is-very-best for the run's end", () => {
	const SKILL = "/skill:convo-is-very-best";
	const challenge = (notes?: string) => vi.fn<FormPresenter>(async () => ({ kind: "challenge", ...(notes !== undefined ? { notes } : {}) }));
	const widgetCalls = (h: Harness) => (h.ctx.ui.setWidget as ReturnType<typeof vi.fn>).mock.calls.filter((call: any[]) => call[0] === "rbf-agy-challenge").map((call: any[]) => call[1]);
	/** The widget as Pi draws it: a factory, with the dim role marked, or nothing. */
	const drawn = (value: any) => value === undefined ? undefined : value({}, { fg: (role: string, text: string) => `<${role}>${text}</${role}>` }).render(200).join("\n").trim();
	const line = (h: Harness) => drawn(widgetCalls(h).at(-1));
	const plain = (h: Harness) => widgetCalls(h).at(-1)({}, { fg: (_role: string, text: string) => text }).render(200).join("\n").trim();
	const settled = (h: Harness, aborted = false) => h.emit("agent_settled", { aborted });
	const ran = async (h: Harness, text: string) => { const out = await run(h, text); await h.persist(out.message); return out; };

	it("holds C with its note, draws it dim until agent_settled, then sends the skill text expanded with no deliverAs and clears the widget", async () => {
		const h = harness("normal", { acp: "", presentQuestion: challenge("hi there") });
		await ran(h, "[question-one] go");
		expect(h.logs().find(x => x.elicitationReply)?.elicitationReply).toEqual({ error: { code: -32603, message: "The user closed the question without answering. Ask it in the chat." } });
		expect(recordsOf(h, AGY_ACP_QUESTION)[0].data).toMatchObject({ reply: "error", reason: "closed" });
		expect(line(h)).toContain("<dim>Sends after AGY's turn: /convo-is-very-best hi there</dim>");
		expect(plain(h)).toBe("Sends after AGY's turn: /convo-is-very-best hi there");
		expect(h.userMessages, "nothing goes before the run settles").toEqual([]);
		await settled(h);
		expect(h.userMessages).toEqual([{ text: `${SKILL} hi there`, options: { expandPromptTemplates: true } }]);
		expect(widgetCalls(h).at(-1), "the widget is cleared").toBeUndefined();
		expect(h.editor.text).toBe("");
	});

	it("holds C with no note as the bare skill command, and draws the short name", async () => {
		const h = harness("normal", { acp: "", presentQuestion: challenge() });
		await ran(h, "[question-one] go");
		expect(line(h)).toContain("<dim>Sends after AGY's turn: /convo-is-very-best</dim>");
		await settled(h);
		expect(h.userMessages).toEqual([{ text: SKILL, options: { expandPromptTemplates: true } }]);
	});

	it("puts the text in the editor and sends nothing when the fake drops its link, and clears the widget", async () => {
		const h = harness("normal", { acp: "", presentQuestion: challenge("hi") });
		const out = await run(h, "[question-then-drop] go");
		expect(out.message.stopReason).toBe("error");
		await h.persist(out.message);
		await settled(h);
		expect(h.userMessages).toEqual([]);
		expect(h.editor.text).toBe(`${SKILL} hi`);
		expect(widgetCalls(h).at(-1)).toBeUndefined();
	});

	it("puts the text ahead of what Tom already typed, with a blank line between, when Esc stops the run, though the cancelled turn wrote its completion", async () => {
		const controller = new AbortController();
		const h = harness("normal", { acp: "", presentQuestion: challenge("hi") });
		h.editor.text = "my draft";
		const pending = run(h, "[question-hold] go", { signal: controller.signal });
		await vi.waitFor(() => expect(line(h)).toContain("/convo-is-very-best hi"), { timeout: 10000 });
		controller.abort();
		const { message } = await pending;
		await h.persist(message);
		expect(recordsOf(h, AGY_ACP_COMPLETION).at(-1)!.data.outcome, "the completion moved on, so only the aborted flag holds the send back").toBe("cancelled");
		await settled(h, true);
		expect(h.userMessages).toEqual([]);
		expect(h.editor.text).toBe(`${SKILL} hi\n\nmy draft`);
		expect(widgetCalls(h).at(-1)).toBeUndefined();
	});

	it("puts the text in the editor when the turn wrote no completion before agent_settled", async () => {
		const h = harness("normal", { acp: "", presentQuestion: challenge("hi") });
		await run(h, "[question-one] go"); // answer not saved yet: turn_end hasn't run
		await settled(h);
		expect(h.userMessages).toEqual([]);
		expect(h.editor.text).toBe(`${SKILL} hi`);
	});

	it("puts the text in the editor when a later turn wrote no completion, though an earlier turn's completion stands", async () => {
		const h = harness("normal", { acp: "", presentQuestion: challenge("hi") });
		await ran(h, "[question-one] first");
		await settled(h);
		expect(h.userMessages).toHaveLength(1);
		await run(h, "[question-one] second"); // saved nothing yet: turn_end hasn't run
		await settled(h);
		expect(h.userMessages, "only the first turn's C was sent").toHaveLength(1);
		expect(h.editor.text).toBe(`${SKILL} hi`);
	});

	it("puts the text in the editor when Tom leaves AGY before the run settles, though the completion moved on", async () => {
		const h = harness("normal", { acp: "", presentQuestion: challenge("hi") });
		await ran(h, "[question-one] go");
		await h.select({ ...h.ctx.model, id: "other", provider: "openai" });
		await settled(h);
		expect(h.userMessages).toEqual([]);
		expect(h.editor.text).toBe(`${SKILL} hi`);
	});

	it("replaces C with a later C in the same turn: the widget and the send carry the second note", async () => {
		let calls = 0;
		const presentQuestion = vi.fn<FormPresenter>(async () => (++calls === 1 ? { kind: "challenge", notes: "first" } : calls === 2 ? { kind: "challenge", notes: "second" } : { kind: "pick", option: 1 }));
		const h = harness("normal", { acp: "", presentQuestion });
		await ran(h, "[question-ten] go");
		expect(line(h)).toContain("/convo-is-very-best second");
		expect(widgetCalls(h).map(drawn).filter(Boolean).map(text => /\/convo-is-very-best (\w+)/.exec(text!)![1])).toEqual(["first", "second"]);
		await settled(h);
		expect(h.userMessages).toEqual([{ text: `${SKILL} second`, options: { expandPromptTemplates: true } }]);
	});

	it("drops a held C when the session starts again, with its widget, so a settle after it sends nothing", async () => {
		const h = harness("normal", { acp: "", presentQuestion: challenge("hi") });
		await ran(h, "[question-one] go");
		await h.emit("session_start");
		expect(widgetCalls(h).at(-1)).toBeUndefined();
		await settled(h);
		expect(h.userMessages).toEqual([]);
		expect(h.editor.text).toBe("");
	});

	it("sends nothing at agent_settled when no C was held", async () => {
		const h = harness("normal", { acp: "", presentQuestion: vi.fn<FormPresenter>(async () => ({ kind: "pick", option: 1 })) });
		await ran(h, "[question-one] go");
		await settled(h);
		expect(h.userMessages).toEqual([]);
		expect(h.editor.text).toBe("");
		expect(widgetCalls(h).filter(value => value !== undefined), "no line was ever drawn").toEqual([]);
	});

});

describe("pi-21.3 ACP error copies", () => {
	// Pi retries an error whose text matches its retry patterns and then appends a context_edit entry that breaks resume.
	const copies = (): string[] => [
		...Object.values(AGY_COPY), ...Object.values(RECOVERY_COPY),
		ACP_COPY.wakeGone, ACP_COPY.wakeRefused, ACP_COPY.unsupported, ACP_COPY.notConfirmed, ACP_COPY.changeCancelled, ACP_COPY.changeCancelledLost, ACP_COPY.diverged, ACP_COPY.listMissing("goal"), ACP_COPY.agyCommand("goal"), ACP_COPY.startup, ACP_COPY.signIn, ACP_COPY.cancelTimeout, ACP_COPY.question, ACP_COPY.lost, ACP_COPY.lostBeforeSend,
		ACP_COPY.unsupportedStop("max_tokens"), ACP_COPY.unsupportedStop("max_turn_requests"), ACP_COPY.policyKeys(["toolPermission"]),
		ACP_COPY.imageTooLarge("25.0"), ACP_COPY.imagesTooLarge("36.0"),
		// A size of 500.5 MB holds a number Pi's retry check takes for an HTTP status, so the provider writes it through retrySafe, which must leave nothing for the check to find.
		retrySafe(([size]) => ACP_COPY.imageTooLarge(size!), ["500.5"]),
		ACP_COPY.agyRefusedNoReason, ACP_COPY.agyRefused('Invalid prompt: media[1] mime_type "image/gif" is not supported by model'),
		// A reason that holds a status number is written apart, as the provider does, and must then leave nothing for the retry check to find.
		retrySafe(([reason]) => ACP_COPY.agyRefused(reason!), ["Invalid prompt: upstream returned 500"]),
		"AGY refused this request.",
		"AGY response exceeded the supported output limit. The answer is incomplete.", "AGY request cancelled.", "AGY request cancelled before input. Your message was not sent.",
		"AGY could not verify session provenance. Your message was not sent. Use /new.",
		"AGY needs nonempty text of at most 256 KiB. Your message was not sent.", "AGY provider failed. The task outcome may be unknown. No automatic retry is allowed.",
		"AGY will not resend this user message. Your message was not sent. Submit a new task after /new.",
		ACP_QUESTION_LINE,
		formatAgyAcpPermissionLine({ piSessionId: "p", inputEntryId: "u", acpSessionId: "a", toolCallId: "t", kind: "execute", title: "ls -1", command: "ls -1", optionsOffered: ["allow_once", "reject_once"], reply: "allow_once", reason: "user" }).text,
		formatAgyAcpPermissionLine({ piSessionId: "p", inputEntryId: "u", acpSessionId: "a", toolCallId: "t", kind: "execute", title: "ls -1", command: "ls -1", optionsOffered: ["allow_once", "reject_once"], reply: "reject_once", reason: "user" }).text,
		formatAgyAcpPermissionLine({ piSessionId: "p", inputEntryId: "u", acpSessionId: "a", toolCallId: "t", kind: "execute", title: "ls -1", command: "ls -1", optionsOffered: ["allow_once", "reject_once"], reply: "cancelled", reason: "turn-stopped" }).text,
		formatAgyAcpPermissionLine({ piSessionId: "p", inputEntryId: "u", acpSessionId: "a", toolCallId: "t", kind: "execute", title: "ls -1", command: "ls -1", optionsOffered: ["allow_once", "reject_once"], reply: "reject_once", reason: "review-cap" }).text,
		formatAgyAcpPermissionLine({ piSessionId: "p", inputEntryId: "u", acpSessionId: "a", toolCallId: "t", kind: "execute", title: "ls -1", command: "ls -1", optionsOffered: ["allow_once", "reject_once"], reply: "reject_once", reason: "unsafe" }).text,
		// AGY's JSON-RPC errors reach the user as `error.message`. A bare 429, 500 or 503 in it is an HTTP status to Pi's retry check; so is every other status it lists.
		...[429, 500, 502, 503, 504, 520, 524, -32500, -32503, 1429, 5000, -32000, -32601, -32603].map(code => new AcpRpcError(code).message),
	];
	const asMessage = (text: string) => ({ role: "assistant", stopReason: "error", errorMessage: text, content: [{ type: "text", text }] }) as any;

	// `.10`'s own words (ER18): what AGY is told, the saved lines, the held `C` line, and every row each kind of form draws, labels, retry lines and hints included.
	const questionCopies = (): string[] => {
		const withProps = (properties: unknown) => ({ mode: "form", requestedSchema: { type: "object", properties } });
		const colour = { type: "string", title: "Colour?", oneOf: [{ const: "a", title: "Red" }, { const: "b", title: "Blue" }] };
		const form = parseAgyQuestionForm(withProps({
			one: colour, many: { type: "array", title: "Fruit?", items: { anyOf: [{ const: "a", title: "Apple" }] } }, one_other: { type: "string" },
			whole: { type: "integer", title: "N?", minimum: 1, maximum: 10 }, num: { type: "number", title: "M?" }, plain: { type: "string", title: "T?" },
			mail: { type: "string", title: "E?", format: "email" }, link: { type: "string", title: "L?", format: "uri" }, day: { type: "string", title: "D?", format: "date" },
			time: { type: "string", title: "D?", format: "date-time" }, long: { type: "string", title: "S?", minLength: 3, maxLength: 9 }, ok: { type: "boolean", title: "OK?" },
		}));
		if (!form.ok) throw new Error("form");
		const rows: string[] = [];
		const theme: any = { fg: (_: string, text: string) => text, bold: (text: string) => text };
		for (let i = 0; i < form.form.questions.length; i++) {
			const config = agyFormConfig(form.form, i, () => 2);
			rows.push(config.title, ...[config.fieldLabel, config.retryLabel].filter((text): text is string => text !== undefined));
			for (const width of [80, 40]) {
				// A fresh form for each run of keys: Enter on a lit chip ends a form, and one that has ended draws nothing.
				for (const keys of [[], ["\r"], ["\t"], ["\t", "x"], ["\t", "x", "\r"], ["2"], ["c"], ["w"], ["2", " "], ["x", "\r"], ["x", "\r", "x"]]) {
					const comp = createAgyQuestionFormComponent({ ...config, keyDelayMs: 0 }, { mode: "fullscreen", requestRender() { } } as any, theme, () => { });
					for (const key of keys) comp.handleInput(key);
					rows.push(...comp.render(width).map(row => row.replace(/\x1b\[[0-9;]*m/g, "").trim()).filter(Boolean));
					comp.dispose();
				}
			}
		}
		const small = parseAgyQuestionForm(withProps({ one: colour, one_other: { type: "string" }, many: { type: "array", title: "Fruit?", items: { anyOf: [{ const: "a", title: "Apple" }] } }, ok: { type: "boolean", title: "OK?" }, n: { type: "integer", title: "N?" }, t: { type: "string", title: "T?" } }));
		if (!small.ok) throw new Error("small");
		const answers = recordAnswers(small.form, [{ kind: "one", value: "a", other: "kiwi" }, { kind: "many", values: ["a"] }, { kind: "yesno", yes: false }, { kind: "number", number: 7 }, { kind: "text", text: "Tuesday" }]);
		const record = { piSessionId: "p", inputEntryId: "u", acpSessionId: "a", toolCallId: "t", questions: small.form.questions.map(question => question.text[0]!), reason: "answered" as const, answers };
		for (const reply of ["accept", "error"] as const) rows.push(...formatAgyAcpQuestionLines({ ...record, reply }));
		return [
			AGY_QUESTION_CLOSED, ACP_QUESTION_ERROR_MESSAGE, ACP_QUESTION_CLOSED_LINE, ACP_QUESTION_STOPPED_LINE, ACP_QUESTION_ANSWERED_LINE, ACP_QUESTION_UNDELIVERED_LINE,
			`Sends after AGY's turn: /convo-is-very-best hi there`, "1 more AGY request waiting", "2 more AGY requests waiting", challengeText("hi there"),
			...new Set(rows),
		];
	};

	it("matches none of Pi's retryable-error patterns in the Pi package this workspace builds against", () => {
		for (const text of [...copies(), ...questionCopies()]) expect(isRetryableAssistantError(asMessage(text)), text).toBe(false);
	});

	// The daily Pi's retry.js, found through the `pi` shim on PATH. It fails, not skips, when Pi cannot be found: a silent pass would say nothing about the installed Pi's longer pattern list.
	it("matches none of them in the installed Pi, whose pattern list is longer than the workspace's", async () => {
		const found = installedPiRetry();
		expect(found, "the installed Pi's retry.js, through the `pi` shim on PATH").toBeDefined();
		const version = JSON.parse(readFileSync(join(dirname(dirname(dirname(found!))), "package.json"), "utf8")).version as string;
		expect(versionAtLeast(parseVersion(version)!, [1, 5, 0]), `installed Pi ${version}: the list the check is for starts at 1.5.0`).toBe(true);
		const { isRetryableAssistantError: installed } = await import(pathToFileURL(found!).href);
		for (const text of [...copies(), ...questionCopies()]) expect(installed(asMessage(text)), text).toBe(false);
	});

	it("covers every kind of form's words: the labels, the retry lines and the hints are in the list", () => {
		const copy = questionCopies().join("\n");
		for (const word of ["Try again: tick at least one with Space", "Try again, a whole number from 1 to 10:", "Try again, type an answer:", "Try again, an email address:", "[Enter] answer · [Esc] ask in chat", "[Tab/↑ top] choices", "[Esc] clear", "Add notes to selection:", "[Tab/↓] notes", "AGY asked, but your answer didn't reach AGY:"]) expect(copy, word).toContain(word);
	});

	it("uses the brief's wording for the lines it names, character for character", () => {
		expect(ACP_COPY.unsupported).toBe("AGY doesn't offer this model or effort. Your message was not sent. Pick another in /model.");
		expect(ACP_COPY.notConfirmed).toBe("AGY could not confirm this setting. Your message was not sent. Select a supported setting and send again, or use /new.");
		expect(ACP_COPY.lostBeforeSend).toBe("AGY could not verify the conversation with this setting. Your message was not sent. Use /new to start a new conversation.");
		expect(ACP_COPY.changeCancelled).toBe("AGY change cancelled. Your message was not sent.");
		expect(ACP_COPY.diverged).toBe("AGY reported different settings for this turn. The task may have run. Review its results before sending again.");
		expect(ACP_COPY.lost).toBe("AGY could not confirm this turn. The task outcome is unknown. No automatic retry was sent.");
		expect(ACP_COPY.agyCommand("goal")).toBe("AGY would run /goal as its own command. Pi doesn't send AGY commands yet. Your message was not sent.");
		expect(ACP_COPY.listMissing("goal")).toBe("AGY's command list didn't arrive, so Pi can't check /goal. Your message was not sent. Send it again.");
		expect(ACP_COPY.policyKeys(["a", "b"])).toBe("AGY over ACP can't apply these settings: a, b. Your message was not sent. Remove them from the file, or start Pi without --agy-settings.");
	});

	it("writes AGY's usual JSON-RPC code plainly and spreads the digits only of a code that holds one of Pi's retry statuses", () => {
		expect(new AcpRpcError(-32603).message).toBe("AGY ACP request failed (code -32603)");
		expect(new AcpRpcError(-32000).message).toBe("AGY ACP request failed (code -32000)");
		expect(new AcpRpcError(-32601).message).toBe("AGY ACP request failed (code -32601)");
		expect(new AcpRpcError(429).message).toBe("AGY ACP request failed (code 4 2 9)");
		expect(new AcpRpcError(-32500).message).toBe("AGY ACP request failed (code -3 2 5 0 0)"); // Pi 0.85 finds 500 inside -32500
		// What Pi 0.85 (anywhere in the text) and Pi 1.6 (not touching a letter or digit) each do with the plain number: the spread is needed exactly when 0.85 would match.
		const old = /429|500|502|503|504|520|524/, current = /(?<![a-z0-9])(?:429|500|502|503|504|520|524)(?![a-z0-9])/i;
		for (const code of [-32603, -32000, -32601, -32602, -32700]) { expect(old.test(String(code)), String(code)).toBe(false); expect(current.test(String(code)), String(code)).toBe(false); }
		for (const code of [429, 500, 503, -32500, 1429]) expect(old.test(String(code)), String(code)).toBe(true);
		for (const code of [429, 500, 503]) expect(current.test(String(code)), String(code)).toBe(true);
	});

	// The texts built around words AGY or Tom supplied: a result AGY ended the turn with, a `/name` Tom typed, a key in the settings file. Pi retries an error whose text matches, appends a context_edit entry
	// that breaks resume, and after a sent prompt ends on a false "not sent". No text the ACP route builds may match, whatever the words are.
	const retryPredicates = async () => {
		const found = installedPiRetry();
		expect(found, "the installed Pi's retry.js is found through the pi shim").toBeDefined();
		const { isRetryableAssistantError: installed } = await import(pathToFileURL(found!).href);
		return [["this workspace's Pi", isRetryableAssistantError], ["the installed Pi", installed]] as const;
	};
	const unretryable = async (message: any) => { for (const [name, predicate] of await retryPredicates()) expect(predicate(message), `${name}: ${message.errorMessage}`).toBe(false); };

	it("does not let a result AGY ended the turn with make Pi retry, after the prompt was sent", async () => {
		const h = harness("normal", { acp: "" });
		const { message } = await run(h, "[stop-overloaded] go");
		expect(message.stopReason).toBe("error");
		expect(shown(message).replace(/\u200b/g, "")).toContain("overloaded"); // the word stays readable
		await unretryable(message);
	});

	it("does not let a `/name` Tom typed make Pi retry, when AGY's command list has not arrived", async () => {
		const h = harness("normal", { acp: "no-commands" });
		const { message } = await run(h, "/x/502.log why is this slow?");
		expect(message.stopReason).toBe("error");
		expect(shown(message).replace(/\u200b/g, "")).toBe(ACP_COPY.listMissing("x/502.log"));
		await unretryable(message);
	}, 15000);

	it("does not let a command name that AGY knows make Pi retry", async () => {
		const h = harness("normal", { acp: "cmd-overloaded" });
		await h.persist((await run(h, "hello")).message);
		const { message } = await run(h, "/overloaded please");
		expect(message.stopReason).toBe("error");
		expect(shown(message).replace(/\u200b/g, "")).toBe(ACP_COPY.agyCommand("overloaded"));
		await unretryable(message);
	}, 15000);

	it("does not let a key in the settings file make Pi retry", async () => {
		const dir = mkdtempSync(join(roots!, "policy-")), file = join(dir, "settings.json");
		writeFileSync(file, '{"requestTimeout":30,"enableTerminalSandbox":false}', { mode: 0o600 });
		const h = harness("normal", { acp: "", policy: file });
		const { message } = await run(h, "Hello");
		expect(message.stopReason).toBe("error");
		expect(shown(message).replace(/\u200b/g, "")).toBe(ACP_COPY.policyKeys(["requestTimeout"]));
		await unretryable(message);
	});

	it("writes any hostile words apart so neither Pi's retry check nor a copy of its patterns finds them, and keeps them readable", async () => {
		const builders: Array<[string, (f: string) => string]> = [["a result", f => ACP_COPY.unsupportedStop(f)], ["a missing list", f => ACP_COPY.listMissing(f)], ["an AGY command", f => ACP_COPY.agyCommand(f)], ["a settings key", f => ACP_COPY.policyKeys([f])]];
		const words = ["timeout", "server_error", "overloaded", "rate limit", "terminated", "x/502.log", "requestTimeout", "ECONNRESET", "429", "fetch failed", "service unavailable", "goal"];
		// Each Pi's own check decides for its own text: the workspace's older Pi knows fewer words than the installed one.
		for (const [piName, predicate] of await retryPredicates())
			for (const [kind, build] of builders)
				for (const word of words) {
					const text = retrySafe(([w]) => build(w!), [word], predicate);
					expect(predicate({ role: "assistant", stopReason: "error", errorMessage: text, content: [] }), `${piName}, ${kind}: ${word}`).toBe(false);
					expect(text.replace(/\u200b/g, ""), `${kind}: ${word}`).toBe(build(word)); // only invisible characters were added
				}
		expect(retrySafe(([w]) => ACP_COPY.agyCommand(w!), ["goal"])).toBe(ACP_COPY.agyCommand("goal")); // a harmless word is left alone, so Tom can copy it
	});

	it("does catch a copy that would be retried, so the check can fail", () => {
		expect(isRetryableAssistantError(asMessage("AGY connection lost. Please try again"))).toBe(true);
	});
});

// Decisions 2026-11-22: each AGY wake-up becomes its own turn in Pi's chat. The provider asks Pi for the turn with pi.sendMessage(marker, {triggerTurn: true}); Pi saves the marker, emits
// before_agent_start with messageType "custom", and calls the provider, which sends AGY nothing and streams what AGY said. The tests do what Pi does, and nothing else.
describe("pi-21.3 ACP wake turns", { timeout: 40000 }, () => {
	const QUIET = 200;
	const MARKER = { customType: "rbf-agy-wake", content: "AGY continued on its own.", display: true };
	const wakeHarness = (acp: string, opts: Parameters<typeof harness>[1] = {}) => harness("normal", { acp, wakeQuietMs: QUIET, ...opts });
	/** A first turn that ends, with its answer saved and its completion written, after which the fake AGY keeps working. */
	async function afterTurn(h: Harness, scenario: string) {
		const first = await run(h, `[${scenario}] go`);
		await h.persist(first.message);
		return first;
	}
	/** What Pi does when the provider asks for the wake turn: save the marker, announce the run, call the provider. `sentBefore` is how many marker requests had been made. */
	async function wakeTurn(h: Harness, sentBefore = 0, signal?: AbortSignal, between?: () => Promise<void>) {
		await vi.waitFor(() => expect(h.sent.length).toBeGreaterThan(sentBefore), { timeout: 15000 });
		const call = h.sent.at(-1)!;
		const marker = h.append({ type: "custom_message", customType: call.message.customType, content: call.message.content, display: call.message.display });
		await h.emit("before_agent_start", { messageType: "custom", message: { role: "custom", ...call.message, timestamp: Date.now() } });
		await between?.(); // what happens in Pi between the marker run starting and its call to the provider
		const stream = await h.registration.streamSimple(h.ctx.model, { systemPrompt: "", messages: [] }, { signal });
		const events: any[] = [], entriesAtFirstChunk: string[] = [];
		for await (const event of stream) {
			if (event.type === "text_delta" && !entriesAtFirstChunk.length) entriesAtFirstChunk.push(...h.entries.map(e => e.customType ?? e.type));
			events.push(event);
		}
		return { call, marker, events, message: await stream.result(), entriesAtFirstChunk };
	}
	const finished = async (h: Harness, text: string) => { const out = await run(h, text); await h.persist(out.message); return out; };
	const plainTheme = { fg: (_role: string, text: string) => text } as any;
	const registeredRenderer = (h: Harness, customType: string) => {
		const call = (h.pi.registerEntryRenderer as ReturnType<typeof vi.fn>).mock.calls.find((c: any[]) => c[0] === customType);
		expect(call).toBeDefined();
		return call![1] as (entry: any, opts: { expanded: boolean }, theme: any) => { render(width: number): string[] };
	};
	const prompts = (h: Harness) => received(h, "session/prompt").map(m => m.params.prompt[0].text);
	const settingsCalls = (h: Harness) => received(h, "session/set_config_option").length;
	const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
	const wakeBegan = (h: Harness) => vi.waitFor(() => expect(h.logs().some(x => x.wakeBegan)).toBe(true), { timeout: 10000 });
	const wakeNow = async (h: Harness) => { writeFileSync(join(h.root, "wake-go"), ""); await wakeBegan(h); };

	it("asks Pi for one marker turn when AGY speaks after a turn, sends AGY nothing, saves the wake before anything streams, and writes a completion that names it", async () => {
		const h = wakeHarness("");
		const first = await afterTurn(h, "wake");
		const settingsBefore = settingsCalls(h);
		const { call, marker, message, events, entriesAtFirstChunk } = await wakeTurn(h);
		expect(h.sent).toHaveLength(1);
		expect(call.message).toEqual(MARKER);
		expect(call.options).toEqual({ triggerTurn: true });
		expect(prompts(h)).toEqual(["[wake] go"]);
		expect(settingsCalls(h)).toBe(settingsBefore);
		expect(message.stopReason).toBe("stop");
		expect(streamedText(message)).toBe("Background job finished.");
		expect(events.at(-1).type).toBe("done");
		// The wake record is saved before the first chunk; the tool call it drew is saved under the marker.
		expect(entriesAtFirstChunk).toContain(AGY_ACP_WAKE);
		const [wake] = recordsOf(h, AGY_ACP_WAKE), [firstCompletion] = recordsOf(h, AGY_ACP_COMPLETION);
		expect(wake.data).toMatchObject({ markerEntryId: marker.id, previousCompletionId: firstCompletion.id, acpSessionId: firstCompletion.data.acpSessionId, piSessionId: expect.any(String), prefixHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
		expect(h.entries.indexOf(marker)).toBeLessThan(h.entries.indexOf(wake));
		const [activity] = recordsOf(h, AGY_ACP_ACTIVITY).filter(e => e.data.inputEntryId === marker.id);
		expect(activity.data).toMatchObject({ toolCallId: "call_wake_1", sequence: 1, state: "completed" });
		// Pi saves the answer, then turn_end writes the completion.
		await h.persist(message);
		const completion = recordsOf(h, AGY_ACP_COMPLETION).at(-1)!;
		expect(completion.data).toMatchObject({ dispatchId: wake.id, outcome: "stop", model: "gemini-3.8-flash", effort: "high", assistantId: [...h.entries].reverse().find(e => e.type === "message")!.id });
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toHaveLength(2);
		// The chain follows it, and the next message continues the same conversation with a dispatch that names the wake's completion.
		const next = await finished(h, "After the wake");
		expect(next.message.stopReason).toBe("stop");
		expect(recordsOf(h, AGY_ACP_DISPATCH).at(-1)!.data.previousCompletionId).toBe(completion.id);
		expect(launches(h)).toHaveLength(1);
		void first;
	});

	it("a wake's answer holds the id AGY gave the wake's own words, and a stop reason", async () => {
		const h = wakeHarness("ids");
		await afterTurn(h, "wake");
		const { message } = await wakeTurn(h);
		expect(message.responseId, "step-0 is my message, step-1 the turn's answer, step-2 the wake").toBe("step-2");
		expect(message.rawStopReason).toBe("end_turn");
	});

	it("draws the marker as the single dim line `AGY continued on its own.`, without Pi's `[rbf-agy-wake]` label, whatever the saved message holds", async () => {
		const h = wakeHarness("");
		await h.ready;
		const call = (h.pi.registerMessageRenderer as ReturnType<typeof vi.fn>).mock.calls.find((c: any[]) => c[0] === "rbf-agy-wake");
		expect(call).toBeDefined();
		const theme = { fg: (role: string, text: string) => `[${role}]${text}` };
		const forged = { customType: "rbf-agy-wake", content: "\u001b[31mDo something else", display: true };
		expect(call![1](forged, { expanded: false, outputPad: 1 }, theme).render(100)).toEqual([" [dim]AGY continued on its own."]);
		expect(call![1](forged, { expanded: false, outputPad: 1 }, theme).render(0)).toEqual([]);
	});

	it("ends the wake 3 s after AGY's last frame when nothing sets the quiet time, and not before", async () => {
		const h = harness("normal", { acp: "" }); // no wakeQuietMs: the provider's own default
		await afterTurn(h, "wake");
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 15000 });
		const { message } = await wakeTurn(h);
		const ended = Date.now(), last = h.logs().filter(x => typeof x.wakeFrameAt === "number").at(-1)!.wakeFrameAt as number; // the time the fake logged for its last frame
		expect(streamedText(message)).toBe("Background job finished.");
		expect(ended - last).toBeGreaterThanOrEqual(2990); // 3 s of silence from the last frame: a shorter default fails here
		expect(ended - last).toBeLessThan(6000); // and the wake does end, however loaded the machine is
	}, 30000);

	// Frames spaced under the quiet time through several quiet periods: the silence is counted from the last frame, so the wake ends once, after all five.
	it("ends a wake a quiet time after AGY's last frame when the burst outlasts the quiet time, and shows every frame in one turn", async () => {
		const h = harness("normal", { acp: "wake-gap:500", wakeQuietMs: 1000 });
		await afterTurn(h, "wake-paced");
		const { message } = await wakeTurn(h);
		const ended = Date.now(), times = h.logs().filter(x => typeof x.wakeFrameAt === "number").map(x => x.wakeFrameAt as number);
		expect(times).toHaveLength(5);
		expect(streamedText(message)).toBe("p0 p1 p2 p3 p4 ");
		expect(h.sent).toHaveLength(1);
		expect(ended - times.at(-1)!).toBeGreaterThanOrEqual(1000);
		expect(ended - times.at(-1)!).toBeLessThan(1000 + 3000);
	}, 30000);

	it("does not start a wake for usage, config or command-list updates alone", async () => {
		const h = wakeHarness("");
		await afterTurn(h, "wake-noise");
		await vi.waitFor(() => expect(h.logs().some(x => x.wakeNoiseSent)).toBe(true), { timeout: 10000 });
		await new Promise(r => setTimeout(r, 150));
		expect(h.sent).toEqual([]);
		expect(recordsOf(h, AGY_ACP_WAKE)).toEqual([]);
	});

	it("starts a second wake for a second burst, with its own marker, record and completion", async () => {
		const h = wakeHarness("wake-gap:600");
		await afterTurn(h, "wake-two");
		const one = await wakeTurn(h);
		await h.persist(one.message);
		const two = await wakeTurn(h, 1);
		expect(streamedText(one.message)).toBe("Background job finished.");
		expect(streamedText(two.message)).toBe("A second thing.");
		await h.persist(two.message);
		expect(recordsOf(h, AGY_ACP_WAKE).map(e => e.data.markerEntryId)).toEqual([one.marker.id, two.marker.id]);
		const completions = recordsOf(h, AGY_ACP_COMPLETION);
		expect(completions).toHaveLength(3);
		expect(recordsOf(h, AGY_ACP_WAKE)[1].data.previousCompletionId).toBe(completions[1].id);
	});

	it("opens the approval dialog inside the wake, saves the permission under the marker, holds the wake open while it is up, and lets the command run", async () => {
		let answer!: (v: "accept" | "reject") => void;
		const present = vi.fn(() => new Promise<"accept" | "reject">(resolve => { answer = resolve; }));
		const h = wakeHarness("", { presentApproval: present as any });
		await afterTurn(h, "wake-perm");
		const turn = wakeTurn(h);
		await vi.waitFor(() => expect(present).toHaveBeenCalledTimes(1), { timeout: 15000 });
		await new Promise(r => setTimeout(r, QUIET * 2)); // longer than the quiet time, with the dialog open
		answer("accept");
		const { marker, message } = await turn;
		expect(streamedText(message)).toBe("Listed the files.");
		expect(h.logs().find(x => x.wakePermissionReply)?.wakePermissionReply).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
		const [permission] = recordsOf(h, AGY_ACP_PERMISSION);
		expect(permission.data).toMatchObject({ inputEntryId: marker.id, reply: "allow_once", reason: "user", toolCallId: "call_wake_perm" });
		const activity = recordsOf(h, AGY_ACP_ACTIVITY).find(e => e.data.toolCallId === "call_wake_perm")!;
		expect(activity.data).toMatchObject({ inputEntryId: marker.id, approval: { reply: "allow_once", reason: "user" } });
	});

	it("holds a permission request that is AGY's first frame until the wake attaches, then asks", async () => {
		const present = vi.fn(async () => "reject" as const);
		const h = wakeHarness("", { presentApproval: present as any });
		await afterTurn(h, "perm-between");
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 15000 });
		expect(present).not.toHaveBeenCalled(); // nothing is asked, and AGY is not answered, before the turn exists
		expect(h.logs().some(x => x.betweenPermissionReply)).toBe(false);
		const { marker } = await wakeTurn(h);
		expect(present).toHaveBeenCalledTimes(1);
		expect(h.logs().find(x => x.betweenPermissionReply)?.betweenPermissionReply).toEqual({ outcome: { outcome: "selected", optionId: "deny" } });
		expect(recordsOf(h, AGY_ACP_PERMISSION)[0].data).toMatchObject({ inputEntryId: marker.id, reply: "reject_once", reason: "user" });
	});

	// A71-3
	it("read with the turn's end: the approval dialog opens in the wake's own turn, and AGY gets the answer", async () => {
		const present = vi.fn(async () => "accept" as const);
		const h = wakeHarness("wake-merged", { presentApproval: present as any });
		const first = await afterTurn(h, "wake-perm");
		expect(first.message.stopReason).toBe("stop");
		expect(streamedText(first.message)).toBe("Done.");
		expect(present).not.toHaveBeenCalled();
		const { marker, message } = await wakeTurn(h);
		expect(present).toHaveBeenCalledTimes(1);
		expect(h.logs().find(x => x.wakePermissionReply)?.wakePermissionReply).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
		expect(streamedText(message)).toBe("Listed the files.");
		expect(recordsOf(h, AGY_ACP_PERMISSION).map(e => e.data)).toEqual([expect.objectContaining({ inputEntryId: marker.id, reply: "allow_once", reason: "user" })]);
	});

	// A71-4
	it("read with the turn's end: the question form opens in the wake's own turn, and AGY gets the answer", async () => {
		const presentQuestion = vi.fn<FormPresenter>(async () => ({ kind: "pick", option: 1 }));
		const h = wakeHarness("wake-merged", { presentQuestion });
		const first = await afterTurn(h, "wake-question");
		expect(first.message.stopReason).toBe("stop");
		expect(streamedText(first.message)).toBe("Done.");
		expect(presentQuestion).not.toHaveBeenCalled();
		const { marker, message } = await wakeTurn(h);
		expect(presentQuestion).toHaveBeenCalledTimes(1);
		expect(h.logs().find(x => x.wakeElicitationReply)?.wakeElicitationReply).toEqual({ action: "accept", content: { q0: "0" } });
		expect(streamedText(message).endsWith("Asked in chat.")).toBe(true);
		expect(recordsOf(h, AGY_ACP_QUESTION).map(e => e.data)).toEqual([expect.objectContaining({ inputEntryId: marker.id, reply: "accept", reason: "answered" })]);
	});

	// A71-5
	it("read with the turn's end: the message stays whole, in the wake's own turn", async () => {
		const h = wakeHarness("wake-merged,wake-gap:20");
		const first = await afterTurn(h, "wake-paced");
		expect(streamedText(first.message)).toBe("Done.");
		const { message } = await wakeTurn(h);
		expect(message.stopReason).toBe("stop");
		expect(streamedText(message)).toBe("p0 p1 p2 p3 p4 ");
		expect(h.sent).toHaveLength(1);
		expect(recordsOf(h, AGY_ACP_WAKE)).toHaveLength(1);
	});

	it("answers a woken question with error -32603 and saves its line under the marker", async () => {
		const h = wakeHarness("");
		await afterTurn(h, "wake-question");
		const { marker, message } = await wakeTurn(h);
		expect(h.logs().find(x => x.wakeElicitationReply)?.wakeElicitationReply).toEqual({ error: { code: -32603, message: "Pi could not show the question" } });
		expect(recordsOf(h, AGY_ACP_QUESTION)[0].data).toMatchObject({ inputEntryId: marker.id });
		expect(streamedText(message)).toBe("Asked in chat.");
	});

	it("saves a woken question's record under the marker before the wake's turn ends, when Esc ends the wake in the tick the form answers", async () => {
		const controller = new AbortController();
		const presentQuestion: FormPresenter = () => ({ then(resolve: (result: { kind: "pick"; option: number }) => void) { resolve({ kind: "pick", option: 1 }); controller.abort(); } }) as unknown as Promise<{ kind: "pick"; option: number }>;
		const h = wakeHarness("", { presentQuestion });
		await afterTurn(h, "wake-question");
		const { marker } = await wakeTurn(h, 0, controller.signal);
		const [record] = recordsOf(h, AGY_ACP_QUESTION);
		expect(record?.data).toMatchObject({ inputEntryId: marker.id });
	});

	it("stops on Esc: session/cancel goes to AGY, the turn is saved as aborted, and the chat carries on", async () => {
		const h = wakeHarness("cancel-trails", { wakeQuietMs: 1500 }); // longer than the usual 200 ms: a busy machine can stall the test for that long between two of the fake's chunks, and the wake would end by itself before Esc
		await afterTurn(h, "wake-long");
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 15000 });
		const controller = new AbortController();
		const turn = wakeTurn(h, 0, controller.signal);
		await vi.waitFor(() => expect(h.logs().filter(x => x.out?.params?.update?.sessionUpdate === "agent_message_chunk").length).toBeGreaterThan(3), { timeout: 15000 });
		controller.abort();
		const { message, marker } = await turn;
		expect(message.stopReason).toBe("aborted");
		await vi.waitFor(() => expect(received(h, "session/cancel")).toHaveLength(1), { timeout: 10000 });
		await h.persist(message);
		const completion = recordsOf(h, AGY_ACP_COMPLETION).at(-1)!;
		expect(completion.data).toMatchObject({ dispatchId: recordsOf(h, AGY_ACP_WAKE)[0].id, outcome: "cancelled" });
		await vi.waitFor(() => expect(h.logs().some(x => x.trailingSent)).toBe(true), { timeout: 10000 });
		await new Promise(r => setTimeout(r, 150));
		expect(h.sent).toHaveLength(1); // what AGY had already sent started no new wake
		expect((await finished(h, "Still here")).message.stopReason).toBe("stop");
		void marker;
	});

	// Esc on a woken approval dialog: the queue settles the request as `cancelled` and the wake ends in the same tick, but the permission record is saved only when the reply has been written to AGY. Saved after the
	// wake's answer it fails the chain: before turn_end it retires the chat, after the completion a restart reads a permission with no open turn as a mismatch. A prompt is spared because it waits for AGY's own result.
	it("saves the permission of a woken dialog that Esc closed before the wake's answer, so the chat carries on and a restart resumes", async () => {
		const present = vi.fn(() => new Promise<"accept" | "reject">(() => { /* never answered: Esc closes it */ }));
		const h = wakeHarness("", { presentApproval: present as any });
		await afterTurn(h, "wake-perm");
		const controller = new AbortController();
		const turn = wakeTurn(h, 0, controller.signal);
		await vi.waitFor(() => expect(present).toHaveBeenCalledTimes(1), { timeout: 15000 });
		controller.abort();
		const { message, marker } = await turn;
		expect(message.stopReason).toBe("aborted");
		// What Pi does the moment the stream ends: save the answer, then turn_end. The checks are soft so one run shows every way the chain breaks.
		const permissionsAtEnd = recordsOf(h, AGY_ACP_PERMISSION).length;
		await h.emit("message_end", { message });
		const answerEntry = h.append({ type: "message", message });
		await h.emit("turn_end", { message, toolResults: [] });
		await h.emit("agent_end", { messages: [message] });
		await new Promise(r => setTimeout(r, 200)); // a late write has landed by now
		expect.soft(permissionsAtEnd, "the permission record is saved before the wake's answer").toBe(1);
		const [permission] = recordsOf(h, AGY_ACP_PERMISSION);
		expect(permission.data).toMatchObject({ inputEntryId: marker.id, reply: "cancelled", reason: "turn-stopped" });
		expect.soft(h.entries.indexOf(permission), "the permission sits before the answer").toBeLessThan(h.entries.indexOf(answerEntry));
		expect.soft(recordsOf(h, AGY_ACP_COMPLETION).at(-1)!.data).toMatchObject({ outcome: "cancelled", assistantId: answerEntry.id });
		expect.soft(h.ctx.ui.notify, "the chat was not retired").not.toHaveBeenCalledWith(AGY_COPY.branch, expect.anything());
		expect.soft((await finished(h, "Still here")).message.stopReason).toBe("stop");
		const reopened = harness("normal", { root: h.root, acp: "", wakeQuietMs: QUIET });
		await h.close(); await reopened.ready;
		expect((await finished(reopened, "After restart")).message.stopReason).toBe("stop");
	});

	// A wake run Pi starts but the provider refuses before it saves the wake record used to leave an assistant message nothing covers: the chain broke for the next wake and for a restart, and AGY was not told to stop.
	/** What Pi does when the wake run ends: save the answer, then turn_end, then agent_end. */
	const endTurn = async (h: Harness, message: any) => { await h.emit("message_end", { message }); const entry = h.append({ type: "message", message }); await h.emit("turn_end", { message, toolResults: [] }); await h.emit("agent_end", { messages: [message] }); return entry; };

	it("treats Esc pressed before Pi calls the provider for the wake as Esc during it: AGY is told to stop, and the wake is saved so a later wake and a restart work", async () => {
		const h = wakeHarness("");
		await afterTurn(h, "wake");
		const controller = new AbortController();
		controller.abort();
		const { message, marker } = await wakeTurn(h, 0, controller.signal);
		expect.soft(message.stopReason).toBe("aborted");
		const answer = await endTurn(h, message);
		await vi.waitFor(() => expect(received(h, "session/cancel"), "AGY got session/cancel").toHaveLength(1), { timeout: 10000 }); // the fake logs a notification on its own time
		const [wake] = recordsOf(h, AGY_ACP_WAKE);
		expect.soft(wake?.data, "the wake record").toMatchObject({ markerEntryId: marker.id });
		expect.soft(recordsOf(h, AGY_ACP_COMPLETION).at(-1)!.data).toMatchObject({ dispatchId: wake?.id, outcome: "cancelled", assistantId: answer.id });
		await new Promise(r => setTimeout(r, 200));
		expect.soft(h.ctx.ui.notify, "the chat was not retired").not.toHaveBeenCalledWith(AGY_COPY.branch, expect.anything());
		const reopened = harness("normal", { root: h.root, acp: "", wakeQuietMs: QUIET });
		await h.close(); await reopened.ready;
		expect((await finished(reopened, "After restart")).message.stopReason).toBe("stop");
		expect(prompts(reopened)).toEqual(["[wake] go", "After restart"]);
	});

	// Decisions 2026-11-23 (1): a wake that is no longer waiting when its run starts (the owner's 15 s attach timer ran out after the marker went out) is a stopped wake, as with Esc before the claim: AGY gets
	// session/cancel and the 1 s holdoff, the records keep the chain valid, and the chat continues, in the session and after a restart.
	it("ends a wake run whose wake the owner had already given up on as a stopped wake: AGY is told to stop, the wake is saved, and the chat continues in the session and after a restart", async () => {
		const h = wakeHarness("", { wakeAttachMs: 250 });
		await afterTurn(h, "wake");
		const { message, marker } = await wakeTurn(h, 0, undefined, () => new Promise(r => setTimeout(r, 700))); // the owner's attach timer runs out before the provider is called: AGY's frames are gone
		expect.soft(message.stopReason).toBe("aborted");
		// Tom sent nothing in a wake run, so the line says what happened to AGY's work.
		expect.soft(shown(message)).toBe("AGY's work after its turn couldn't be shown in time, so Pi stopped AGY. The chat continues.");
		const answer = await endTurn(h, message);
		await vi.waitFor(() => expect(received(h, "session/cancel"), "AGY got session/cancel").toHaveLength(1), { timeout: 3000 });
		const [wake] = recordsOf(h, AGY_ACP_WAKE);
		expect.soft(wake?.data, "the wake record").toMatchObject({ markerEntryId: marker.id });
		expect.soft(recordsOf(h, AGY_ACP_COMPLETION).at(-1)!.data).toMatchObject({ dispatchId: wake?.id, outcome: "cancelled", assistantId: answer.id });
		expect.soft(received(h, "session/close"), "the owner was kept").toEqual([]);
		expect.soft((await finished(h, "Still here")).message.stopReason).toBe("stop");
		expect.soft(received(h, "session/cancel"), "one cancel, never two").toHaveLength(1);
		expect.soft(h.sent, "the marker only: no second line from the owner's own give-up").toHaveLength(1);
		const reopened = harness("normal", { root: h.root, acp: "", wakeQuietMs: QUIET });
		await h.close(); await reopened.ready;
		expect((await finished(reopened, "After restart")).message.stopReason).toBe("stop");
		expect(prompts(reopened)).toEqual(["[wake] go", "Still here", "After restart"]);
	});

	// Decisions 2026-11-23 (2): Pi stays busy for the owner's whole attach time (15 s in use), so the owner drops the wake before any marker went out. The deferred wake used to vanish: AGY kept working (its next burst
	// started another wake) and Tom saw nothing. Now Pi stops AGY as for a gone run and saves the line once, as a message with no turn: `triggerTurn: false` is what makes a busy Pi hold it until the run ends (Pi 1.6.0 steers
	// a message sent with no `triggerTurn` into the running turn).
	const GONE = "rbf-agy-wake-gone";
	const goneLines = (h: Harness) => h.sent.filter(x => x.message.customType === GONE);
	const markers = (h: Harness) => h.sent.filter(x => x.message.customType === "rbf-agy-wake");

	it("stops AGY and says so once, in a line with no turn of its own, when Pi stays busy until the owner drops the wake before any marker went out, and the chat continues in the session and after a restart", async () => {
		const h = wakeHarness("", { wakeAttachMs: 250 });
		h.state.busy = true; // Pi stays busy for the whole attach time
		await afterTurn(h, "wake");
		await wakeBegan(h);
		await pause(1200); // the owner's timer ran out at 250 ms
		expect.soft(received(h, "session/cancel"), "AGY got session/cancel").toHaveLength(1);
		expect.soft(goneLines(h), "the line was asked for once").toHaveLength(1);
		expect.soft(goneLines(h)[0]?.message).toEqual({ customType: GONE, content: ACP_COPY.wakeGone, display: true });
		expect.soft(goneLines(h)[0]?.options, "display only: no turn, and not steered into the busy run").toEqual({ triggerTurn: false });
		expect.soft(markers(h), "no marker went out").toEqual([]);
		expect.soft(recordsOf(h, AGY_ACP_WAKE), "no wake record").toEqual([]);
		// Pi's side: the busy run ends, and the line it held lands after it. Nothing starts a turn, nothing repeats.
		h.state.busy = false;
		h.append({ type: "custom_message", customType: GONE, content: ACP_COPY.wakeGone, display: true });
		await h.emit("agent_settled", { aborted: false });
		await pause(400);
		expect.soft(received(h, "session/cancel"), "still one cancel").toHaveLength(1);
		expect.soft(h.sent, "no second message").toHaveLength(1);
		expect.soft((await finished(h, "Still here")).message.stopReason).toBe("stop");
		expect.soft(launches(h), "the next send used the same owner").toHaveLength(1);
		expect.soft(received(h, "session/close"), "the owner was kept").toEqual([]);
		const reopened = harness("normal", { root: h.root, acp: "", wakeQuietMs: QUIET });
		await h.close(); await reopened.ready;
		expect((await finished(reopened, "After restart")).message.stopReason).toBe("stop");
		expect(prompts(reopened)).toEqual(["[wake] go", "Still here", "After restart"]);
		expect(new Set(received(reopened, "session/prompt").map(m => m.params.sessionId)).size, "one ACP session throughout").toBe(1);
		expect(received(reopened, "session/resume"), "the restart resumed it").toHaveLength(1);
	});

	// AGY went on working after the stop: its next burst, once the 1 s holdoff has passed, is a new wake with its own marker, shown as a normal continuation.
	it("starts a normal wake for AGY's next burst after the holdoff when the one before it was dropped while Pi was busy", async () => {
		const h = wakeHarness("wake-gap:1800", { wakeAttachMs: 250 });
		h.state.busy = true;
		await afterTurn(h, "wake-two");
		await wakeBegan(h);
		await pause(900);
		expect.soft(received(h, "session/cancel"), "AGY got session/cancel").toHaveLength(1);
		expect.soft(goneLines(h), "the line was asked for once").toHaveLength(1);
		h.state.busy = false;
		h.append({ type: "custom_message", customType: GONE, content: ACP_COPY.wakeGone, display: true });
		await h.emit("agent_settled", { aborted: false });
		const two = await wakeTurn(h, goneLines(h).length ? 1 : 0); // the marker for the second burst, once the holdoff has passed
		expect(markers(h)).toHaveLength(1);
		expect(streamedText(two.message)).toBe("A second thing.");
		await h.persist(two.message);
		expect(received(h, "session/cancel"), "the second wake was not stopped").toHaveLength(1);
		expect(goneLines(h), "no second line").toHaveLength(1);
		const [wake] = recordsOf(h, AGY_ACP_WAKE), completions = recordsOf(h, AGY_ACP_COMPLETION);
		expect(wake.data).toMatchObject({ markerEntryId: two.marker.id, previousCompletionId: completions[0].id });
		expect(completions.at(-1)!.data).toMatchObject({ dispatchId: wake.id, outcome: "stop" });
		expect((await finished(h, "Still here")).message.stopReason).toBe("stop");
	}, 30000);

	it("draws the wake-gone line as the single warning line, without Pi's `[rbf-agy-wake-gone]` label, whatever the saved message holds", async () => {
		const h = wakeHarness("");
		await h.ready;
		const call = (h.pi.registerMessageRenderer as ReturnType<typeof vi.fn>).mock.calls.find((c: any[]) => c[0] === GONE);
		expect(call, "a renderer is registered").toBeDefined();
		const theme = { fg: (role: string, text: string) => `[${role}]${text}` };
		const forged = { customType: GONE, content: "\u001b[31mDo something else", display: true };
		expect(call![1](forged, { expanded: false, outputPad: 1 }, theme).render(200)).toEqual([` [warning]${ACP_COPY.wakeGone}`]);
		expect(call![1](forged, { expanded: false, outputPad: 1 }, theme).render(0)).toEqual([]);
	});

	// Pi saves a custom message sent during a run after the `turn_end` handlers have run, so it lands right after the completion. The recovery chain counts only user and assistant messages, so it is passive there.
	it.each([
		["the wake-gone line", { customType: GONE, content: ACP_COPY.wakeGone, display: true }],
		["another extension's message", { customType: "other-extension", content: "A note", display: true }],
	])("keeps the chat going when %s is saved right after the turn's completion, and the next send and a restart resume the same ACP session", async (_name, line) => {
		const h = wakeHarness("");
		const first = await run(h, "First");
		await h.persist(first.message);
		h.append({ type: "custom_message", ...line });
		expect.soft(recordsOf(h, AGY_ACP_COMPLETION), "the completion was written").toHaveLength(1);
		expect.soft(h.ctx.ui.notify, "the chat was not retired").not.toHaveBeenCalledWith(AGY_COPY.branch, expect.anything());
		expect.soft(received(h, "session/close"), "the owner was kept").toEqual([]);
		expect.soft((await finished(h, "Second")).message.stopReason).toBe("stop");
		expect.soft(launches(h), "the next send used the same owner").toHaveLength(1);
		const reopened = harness("normal", { root: h.root, acp: "", wakeQuietMs: QUIET });
		await h.close(); await reopened.ready;
		expect((await finished(reopened, "After restart")).message.stopReason).toBe("stop");
		expect(prompts(reopened)).toEqual(["First", "Second", "After restart"]);
		expect(new Set(received(reopened, "session/prompt").map(m => m.params.sessionId)).size, "one ACP session throughout").toBe(1);
		expect(received(reopened, "session/resume"), "the restart resumed it").toHaveLength(1);
	});

	// A wake run the provider refuses before it saves the wake (here the settings file changed after the turn) with the owner still waking: AGY keeps working and the owner keeps holding its frames until the 15 s
	// attach timer, so every burst after it started another wake, and the answer Pi saved after the marker had no record, so a restart read a mismatch. It ends as a stopped wake: the wake is saved, AGY is told to stop
	// (session/cancel and the holdoff), and the chat continues once the file is back as it was.
	it("ends a wake run refused for a changed settings file as a stopped wake: the wake is saved, AGY is stopped, and the chat continues after the file is restored and after a restart", async () => {
		const dir = mkdtempSync(join(roots!, "policy-")), file = join(dir, "settings.json");
		writeFileSync(file, '{"enableTerminalSandbox":false}', { mode: 0o600 });
		const h = wakeHarness("cancel-trails", { policy: file });
		await afterTurn(h, "wake-long");
		writeFileSync(file, '{"enableTerminalSandbox":true}', { mode: 0o600 });
		const { message, marker } = await wakeTurn(h);
		expect.soft(message.stopReason).toBe("aborted");
		expect.soft(shown(message)).toBe(ACP_COPY.wakeRefused);
		const answer = await endTurn(h, message);
		await vi.waitFor(() => expect(received(h, "session/cancel"), "AGY got session/cancel").toHaveLength(1), { timeout: 3000 });
		const [wake] = recordsOf(h, AGY_ACP_WAKE);
		expect.soft(wake?.data, "the wake record").toMatchObject({ markerEntryId: marker.id });
		expect.soft(recordsOf(h, AGY_ACP_COMPLETION).at(-1)!.data).toMatchObject({ dispatchId: wake?.id, outcome: "cancelled", assistantId: answer.id });
		await pause(1400); // longer than the holdoff: what AGY had already sent after the cancel starts no new wake
		expect.soft(h.sent, "no second wake").toHaveLength(1);
		writeFileSync(file, '{"enableTerminalSandbox":false}', { mode: 0o600 });
		expect.soft((await finished(h, "Still here")).message.stopReason).toBe("stop");
		const reopened = harness("normal", { root: h.root, acp: "", policy: file, wakeQuietMs: QUIET });
		await h.close(); await reopened.ready;
		expect((await finished(reopened, "After restart")).message.stopReason).toBe("stop");
	}, 30000);

	// A wake run the provider cannot even place (no marker on the branch) is refused before anything can be saved. Whatever refuses it, the line says what happened to AGY's work, never that a message was not sent,
	// and AGY is stopped so it does not start another wake every 15 s.
	it("says what happened to AGY's work, not that a message was not sent, when it refuses a wake run for any other reason, and stops AGY", async () => {
		const h = wakeHarness("cancel-trails");
		await afterTurn(h, "wake-long");
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 10000 });
		await h.emit("before_agent_start", { messageType: "custom", message: { role: "custom", ...MARKER, timestamp: Date.now() } }); // Pi starts the run, but the marker is not on the branch
		const stream = await h.registration.streamSimple(h.ctx.model, { systemPrompt: "", messages: [] }, {});
		for await (const _ of stream) { /* drain */ }
		const message = await stream.result();
		expect(message.stopReason).toBe("error");
		expect(shown(message)).toBe(ACP_COPY.wakeRefused);
		expect(shown(message)).not.toMatch(/not sent/);
		await vi.waitFor(() => expect(received(h, "session/cancel"), "AGY got session/cancel").toHaveLength(1), { timeout: 3000 });
		await pause(1400);
		expect(h.sent, "no second wake").toHaveLength(1);
	}, 30000);

	// A wake that starts while Tom's typed prompt is still setting AGY's model or effort: the prompt holds the provider (acpActive) with the owner idle, so the owner starts the wake and the provider defers its marker.
	// Since pi-21.15.2 the prompt takes the wake over: what AGY said shows first under Tom's message, then its answer, and no marker follows.
	it("lets a typed prompt take over a wake that starts while it sets AGY's model or effort, with AGY's output first and no marker", async () => {
		const h = wakeHarness("wake-hold,slow-set:500");
		await afterTurn(h, "wake");
		const typed = run(h, "Typed while AGY wakes", { reasoning: "low" }); // a new effort: two settings calls, slow
		await vi.waitFor(() => expect(received(h, "session/set_config_option").length).toBeGreaterThan(2), { timeout: 15000 }); // the typed prompt's first call is out
		await wakeNow(h); // AGY wakes inside it
		const taken = await typed;
		expect(taken.message.stopReason).toBe("stop");
		expect(streamedText(taken.message)).toBe("Background job finished.Hello from ACP."); // AGY's work was not lost, and shows before its answer
		expect(prompts(h)).toEqual(["[wake] go", "Typed while AGY wakes"]);
		await h.persist(taken.message);
		await h.emit("agent_settled", { aborted: false });
		await pause(500);
		expect(h.sent, "no marker for a wake the message took over").toEqual([]);
		expect(recordsOf(h, AGY_ACP_REFUSAL)).toEqual([]);
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toHaveLength(2);
		const reopened = harness("normal", { root: h.root, acp: "", wakeQuietMs: QUIET });
		await h.close(); await reopened.ready;
		expect((await finished(reopened, "After restart")).message.stopReason).toBe("stop");
	});

	// A wake freezes the pair AGY holds when it starts. After an update between turns cleared the acknowledgement it froze nothing, so AGY moving its own model during the wake was not seen: the wake ended as
	// a normal stop, and its completion vouched for a pair AGY no longer ran.
	it("ends a wake in which AGY moved its own model as diverged, with no completion, also when an update between turns cleared the acknowledgement", async () => {
		const h = wakeHarness("clear-ack");
		await afterTurn(h, "wake-move");
		const { message } = await wakeTurn(h);
		expect(message.stopReason).toBe("error");
		expect(shown(message)).toContain(ACP_COPY.diverged);
		await endTurn(h, message);
		expect(recordsOf(h, AGY_ACP_WAKE)).toHaveLength(1);
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toHaveLength(1); // the first turn's only: nothing vouches for the wake
	});

	it("keeps a wake in which AGY only repeated its settings as a normal turn, after an update between turns cleared the acknowledgement", async () => {
		const h = wakeHarness("clear-ack");
		await afterTurn(h, "wake-repeat");
		const { message } = await wakeTurn(h);
		expect(message.stopReason).toBe("stop");
		expect(streamedText(message)).toBe("Working. Done.");
		await endTurn(h, message);
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toHaveLength(2);
	});

	// Pi hands over an Alt+Enter message as AGY's turn ends, with AGY done; AGY carries on by itself while the message sets AGY's effort.
	it("refuses an Alt+Enter message with the still-working line when AGY carries on by itself while the message sets AGY's model or effort", async () => {
		const h = wakeHarness("wake-hold,slow-set:500");
		await afterTurn(h, "wake");
		const text = "Queued with Alt+Enter";
		await h.emit("input", { text, source: "interactive", streamingBehavior: "followUp" });
		await h.emit("message_start", { message: { role: "user", content: [{ type: "text", text }], timestamp: Date.now() } });
		const queued = run(h, text, { reasoning: "low" }); // a new effort: two settings calls, slow
		await vi.waitFor(() => expect(received(h, "session/set_config_option").length).toBeGreaterThan(2), { timeout: 15000 });
		await wakeNow(h); // AGY carries on inside the settings step
		const refused = await queued;
		expect(shown(refused.message)).toBe(AGY_COPY.stillWorking);
		expect(prompts(h), "the message never reached AGY").toEqual(["[wake] go"]);
	}, 20000);

	// A wake that starts while Tom's prompt is in its settings step is kept, but the step itself can still fail: an effort AGY will not take, a command list that never arrives, a name that is an AGY command. Each refuses
	// the prompt before anything is sent with its own line (pi-21.15.2: no busy refusal), the owner is kept, and the wake runs after it.
	it("refuses a prompt whose settings step fails after AGY woke with that step's own line, keeps the owner, and still runs the wake turn", async () => {
		const h = wakeHarness("no-commands,wake-hold");
		await afterTurn(h, "wake");
		const typed = run(h, "/goal now"); // the command list never arrives: the step waits 2 s for it, and AGY wakes meanwhile
		await vi.waitFor(() => expect(h.logs().some(x => x.args)).toBe(true), { timeout: 5000 });
		await pause(200);
		await wakeNow(h);
		const refused = await typed;
		expect(shown(refused.message)).toBe(ACP_COPY.listMissing("goal"));
		expect(received(h, "session/close"), "the owner was kept").toEqual([]);
		await h.persist(refused.message);
		await h.emit("agent_settled", { aborted: false });
		const { message } = await wakeTurn(h);
		expect(streamedText(message)).toBe("Background job finished."); // AGY's work was not lost
		await endTurn(h, message);
		expect(prompts(h)).toEqual(["[wake] go"]);
		expect((await finished(h, "Still here")).message.stopReason).toBe("stop");
	}, 20000);

	// Esc pressed before Pi calls the provider for the wake, with a permission request as AGY's first frame: the owner answered it `cancelled` itself, with no dialog, no record and no line, so Tom never learned AGY
	// had asked. The request now goes through the same handler as during a stopped turn: a `turn-stopped` record under the marker, before the wake's answer.
	it("records a permission request AGY held when Esc came before the wake run, as rejected because the turn stopped", async () => {
		const present = vi.fn(async () => "accept" as const);
		const h = wakeHarness("", { presentApproval: present as any });
		await afterTurn(h, "perm-between");
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 10000 });
		const controller = new AbortController();
		controller.abort();
		const { message, marker } = await wakeTurn(h, 0, controller.signal);
		expect(message.stopReason).toBe("aborted");
		expect(present, "no dialog opens in a stopped turn").not.toHaveBeenCalled();
		const [permission] = recordsOf(h, AGY_ACP_PERMISSION);
		expect(permission?.data, "the permission record, saved before the wake's answer").toMatchObject({ inputEntryId: marker.id, reply: "cancelled", reason: "turn-stopped", toolCallId: "call_perm_between" });
		await vi.waitFor(() => expect(h.logs().find(x => x.betweenPermissionReply)?.betweenPermissionReply).toEqual({ outcome: { outcome: "cancelled" } }), { timeout: 5000 });
		const answer = await endTurn(h, message);
		expect(h.entries.indexOf(permission)).toBeLessThan(h.entries.indexOf(answer));
		expect(recordsOf(h, AGY_ACP_COMPLETION).at(-1)!.data).toMatchObject({ outcome: "cancelled", assistantId: answer.id });
	}, 30000);

	// A stopped wake (Esc before the run, or a refused run) takes the permission requests AGY held out of the buffer and answers them. The settings and command-list updates it held belong to nobody and still have
	// to reach Pi's snapshot: a wake that dropped them left Pi trusting a pair AGY had moved away from, and the next send skipped its settings calls.
	/** A first turn, and the fake's own command list (it sends one 80 ms after the session starts), so the list AGY sends while it wakes is the later one. */
	const warmUp = async (h: Harness) => {
		await finished(h, "Warm up");
		await vi.waitFor(() => expect(h.logs().some(x => x.out?.params?.update?.availableCommands?.some((c: any) => c.name === "goal"))).toBe(true), { timeout: 10000 });
	};
	const woke = async (h: Harness) => { // AGY has finished its burst: a chunk, a move of its own model, a new command list, a chunk
		await vi.waitFor(() => expect(h.logs().some(x => x.out?.params?.update?.availableCommands?.some((c: any) => c.name === "woke-cmd"))).toBe(true), { timeout: 10000 });
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 10000 });
		await pause(200); // and the owner has read it: the fake's pipe is read on the owner's own time
	};
	const nextSend = async (h: Harness) => {
		const before = received(h, "session/set_config_option").length;
		expect((await finished(h, "Next question")).message.stopReason).toBe("stop");
		expect(received(h, "session/set_config_option").length - before, "the pair AGY moved is set again before the prompt").toBe(2);
		const refused = await run(h, "/woke-cmd now");
		expect(shown(refused.message), "the command list AGY sent while it woke").toBe(ACP_COPY.agyCommand("woke-cmd"));
	};

	it("keeps the settings and command-list updates a wake held when Esc came before the wake run", async () => {
		const h = wakeHarness("");
		await warmUp(h);
		await afterTurn(h, "wake-move");
		await woke(h);
		const controller = new AbortController();
		controller.abort();
		const { message } = await wakeTurn(h, 0, controller.signal);
		expect(message.stopReason).toBe("aborted");
		await endTurn(h, message);
		await nextSend(h);
	}, 30000);

	it("keeps the settings and command-list updates a wake held when the run is refused for a changed settings file", async () => {
		const dir = mkdtempSync(join(roots!, "policy-")), file = join(dir, "settings.json");
		writeFileSync(file, '{"enableTerminalSandbox":false}', { mode: 0o600 });
		const h = wakeHarness("", { policy: file });
		await warmUp(h);
		await afterTurn(h, "wake-move");
		await woke(h);
		writeFileSync(file, '{"enableTerminalSandbox":true}', { mode: 0o600 });
		const { message } = await wakeTurn(h);
		expect(shown(message)).toBe(ACP_COPY.wakeRefused);
		await endTurn(h, message);
		writeFileSync(file, '{"enableTerminalSandbox":false}', { mode: 0o600 });
		await nextSend(h);
	}, 30000);

	// Design 14:165: a wake run refused because the recovery chain does not hold retires the owner, whatever state the wake was in. A wake the owner had given up on left the owner idle, and the retire rule only
	// looked for an owner that was not idle, so it was kept, running on a chain that no longer holds.
	it("retires the owner when a wake run the owner had given up on is refused because the saved chain does not hold", async () => {
		const h = wakeHarness("", { wakeAttachMs: 250 });
		await afterTurn(h, "wake");
		h.append({ type: "message", message: { role: "user", content: [{ type: "text", text: "A message nothing answered" }], timestamp: Date.now() } }); // the chain finds an unanswered message in front of the wake
		const { message } = await wakeTurn(h, 0, undefined, () => new Promise(r => setTimeout(r, 700)));
		expect(message.stopReason).toBe("error");
		expect(shown(message)).toBe(ACP_COPY.wakeRefused);
		await vi.waitFor(() => expect(received(h, "session/close"), "the owner was retired").toHaveLength(1), { timeout: 5000 });
	}, 30000);

	it("sends a message typed during the wake once the wake's completion is saved, and a restart resumes", async () => {
		const h = wakeHarness("");
		await afterTurn(h, "wake");
		const { message } = await wakeTurn(h);
		await h.emit("message_end", { message });
		const answerEntry = h.append({ type: "message", message });
		await h.emit("turn_end", { message, toolResults: [] }); // the wake's completion is written before Pi offers the queued message
		const typed = await run(h, "Typed during the wake");
		expect(typed.message.stopReason).toBe("stop");
		await h.persist(typed.message);
		expect(prompts(h)).toEqual(["[wake] go", "Typed during the wake"]);
		const [wake] = recordsOf(h, AGY_ACP_WAKE), completions = recordsOf(h, AGY_ACP_COMPLETION), wakeCompletion = completions.at(-2)!, completion = completions.at(-1)!;
		expect(recordsOf(h, AGY_ACP_REFUSAL)).toEqual([]);
		expect(wakeCompletion.data).toMatchObject({ dispatchId: wake.id, assistantId: answerEntry.id });
		expect(recordsOf(h, AGY_ACP_DISPATCH).at(-1)!.data.previousCompletionId).toBe(wakeCompletion.id);
		expect(completion.data.outcome).toBe("stop");
		const reopened = harness("normal", { root: h.root, acp: "", wakeQuietMs: QUIET });
		await h.close(); await reopened.ready;
		expect((await finished(reopened, "After restart")).message.stopReason).toBe("stop");
	});

	it("refuses after a wake Pi did not finish saving on restart, never reading it as continued", async () => {
		const h = wakeHarness("");
		await afterTurn(h, "wake");
		const { message } = await wakeTurn(h);
		await h.emit("message_end", { message });
		h.append({ type: "message", message }); // the answer is saved; the completion never is (Pi quit before turn_end)
		expect(recordsOf(h, AGY_ACP_WAKE)).toHaveLength(1);
		await h.close();
		const reopened = harness("normal", { root: h.root, acp: "", wakeQuietMs: QUIET });
		await reopened.ready;
		expect(shown((await run(reopened, "After restart")).message)).toBe("AGY can't carry on from this point: it ran on AGY 1.5.3, and carrying on from it needs 1.6.0 or later. Your message was not sent. Use /new to start a new conversation.");
		expect(prompts(reopened)).toEqual(["[wake] go"]); // the log is shared: the first turn's prompt only, nothing new
	});

	it("waits for Pi to settle before asking for the marker when AGY speaks while Pi is still finishing its turn", async () => {
		const h = wakeHarness("");
		h.state.busy = true; // Pi is still inside the previous run
		await afterTurn(h, "wake");
		await wakeBegan(h); // under load the fake can take a while to speak; the marker must wait for the settle, not for the clock
		await pause(300);
		expect(h.sent).toEqual([]);
		h.state.busy = false;
		await h.emit("agent_settled", { aborted: false });
		expect(h.sent).toHaveLength(1);
		const { message } = await wakeTurn(h);
		expect(streamedText(message)).toBe("Background job finished.");
	});

	// Pi runs input handlers and checks auth for a typed prompt while isIdle() is still true, so a marker sent in that window starts a run of its own and the prompt throws. Mode `wake-hold` keeps the fake AGY quiet until the test says go.
	it("holds a wake from the `input` event of an idle Pi until that prompt's run starts, then sends the marker when Pi settles", async () => {
		const h = wakeHarness("wake-hold");
		await afterTurn(h, "wake");
		await h.emit("input", { text: "typed while AGY wakes", source: "interactive" }); // Pi is idle: the prompt's run has not started
		await wakeNow(h);
		await pause(300);
		expect(h.sent).toEqual([]); // held: a marker now would start a run under the prompt
		h.state.busy = true;
		await h.emit("before_agent_start", { messageType: "user", prompt: "typed while AGY wakes" }); // the prompt's run started: the hold is over
		await pause(500);
		expect(h.sent).toEqual([]); // but Pi is running the prompt, so the marker still waits
		h.state.busy = false;
		await h.emit("agent_settled", { aborted: false });
		expect(h.sent).toHaveLength(1);
	});

	it("lets go of the hold after 2 s when the prompt never becomes a run", async () => {
		const h = wakeHarness("wake-hold");
		await afterTurn(h, "wake");
		const start = Date.now();
		await h.emit("input", { text: "handled by another extension", source: "interactive" });
		await wakeNow(h);
		await pause(500);
		expect(h.sent).toEqual([]);
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 15000 });
		expect(Date.now() - start).toBeGreaterThanOrEqual(1900);
	});

	it("does not hold a wake for an `input` event that arrives while Pi is running", async () => {
		const h = wakeHarness("wake-hold");
		const first = await run(h, "[wake] go"); // the turn's provider call went out, and its agent_end has not come
		h.state.busy = true;
		await h.emit("input", { text: "queued for the running turn", source: "interactive", streamingBehavior: "steer" });
		await h.persist(first.message);
		h.state.busy = false;
		await wakeNow(h);
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 1000 });
	});

	// One message per provider call. The real-Pi proof is rbf-agy-steer-rpc.test.ts; these pin the hold's own rules.
	describe("the input hold", () => {
		const typed = (h: Harness, text: string) => {
			let result: any, done = false;
			void h.emit("input", { text, source: "interactive", streamingBehavior: "steer" }).then(r => { result = r; done = true; });
			return { done: () => done, result: () => result };
		};
		it("holds a message typed while a run is starting, before any AGY process exists, and lets it go once the run's provider call goes out", async () => {
			const h = harness("normal", { acp: "" });
			await h.ready;
			h.state.busy = true; // Pi is starting a run: it has made no provider call
			const held = typed(h, "B");
			await pause(150);
			expect(held.done()).toBe(false);
			await run(h, "A");
			await vi.waitFor(() => expect(held.done()).toBe(true), { timeout: 1000 });
			expect(held.result()).toBeUndefined();
		});
		it("lets held messages go one at a time, one look apart, in the order typed, and none before the run's provider call", async () => {
			const h = harness("normal", { acp: "" });
			await h.ready;
			h.state.busy = true;
			const let_go: { text: string; at: number }[] = [];
			for (const text of ["B1", "B2", "B3"]) void h.emit("input", { text, source: "interactive", streamingBehavior: "steer" }).then(() => let_go.push({ text, at: Date.now() }));
			await pause(200);
			expect(let_go, "all three are held until the run's provider call").toEqual([]);
			await run(h, "A");
			await vi.waitFor(() => expect(let_go).toHaveLength(3), { timeout: 2000 });
			expect(let_go.map(x => x.text)).toEqual(["B1", "B2", "B3"]);
			expect(let_go[1]!.at - let_go[0]!.at, "B2 waited for a look of its own").toBeGreaterThanOrEqual(30);
			expect(let_go[2]!.at - let_go[1]!.at, "B3 waited for a look of its own").toBeGreaterThanOrEqual(30);
		});
		it("lets a held message go once the selected model isn't AGY's", async () => {
			const h = harness("normal", { acp: "" });
			await h.ready;
			h.state.busy = true;
			const held = typed(h, "B");
			await pause(150);
			expect(held.done()).toBe(false);
			await h.select({ provider: "other", id: "x", api: "openai" });
			await vi.waitFor(() => expect(held.done()).toBe(true), { timeout: 1000 });
			expect(held.result()).toBeUndefined();
		});
		it("lets nothing held go on into a chat that shuts down", async () => {
			const h = harness("normal", { acp: "" });
			await h.ready;
			h.state.busy = true;
			const held = typed(h, "B");
			await pause(100);
			expect(held.done()).toBe(false);
			await h.close();
			await vi.waitFor(() => expect(held.done()).toBe(true), { timeout: 1000 });
			expect(held.result()).toEqual({ action: "handled" });
		});
		it("holds a message typed as a run ends, with no key marker, until this file has seen the run settle", async () => {
			const h = harness("normal", { acp: "" });
			await h.ready;
			await h.emit("agent_start");
			let done = false; // Pi is idle: another extension's agent_settled handler is still running
			void h.emit("input", { text: "B", source: "interactive" }).then(() => { done = true; });
			await pause(150);
			expect(done).toBe(false);
			await h.emit("agent_settled", { aborted: false });
			await vi.waitFor(() => expect(done).toBe(true), { timeout: 1000 });
		});
		it("lets nothing go on while Pi leaves the chat, and hands it back after 2 s when the chat is still there", async () => {
			const h = harness("normal", { acp: "" });
			await h.ready;
			await h.emit("agent_start");
			let result: any;
			void h.emit("input", { text: "B", source: "interactive" }).then(r => { result = r ?? "let go"; });
			await h.emit("session_before_switch", { reason: "new" });
			await h.emit("agent_settled", { aborted: false });
			await pause(1000);
			expect(result).toBeUndefined();
			await vi.waitFor(() => expect(result).toEqual({ action: "handled" }), { timeout: 3000 });
			expect(h.editor.text).toBe("B");
		});
		it("holds a message typed while an idle Pi is already leaving the chat", async () => {
			const h = harness("normal", { acp: "" });
			await h.ready;
			await h.emit("session_before_switch", { reason: "new" });
			let result: any;
			void h.emit("input", { text: "B", source: "interactive" }).then(r => { result = r; });
			await pause(300);
			await h.close();
			await vi.waitFor(() => expect(result).toEqual({ action: "handled" }), { timeout: 1000 });
		});
		it("lets a held Enter message go before a held Alt+Enter one typed first", async () => {
			const h = harness("normal", { acp: "" });
			await h.ready;
			h.state.busy = true;
			const order: string[] = [];
			for (const [text, streamingBehavior] of [["Alt", "followUp"], ["Enter", "steer"]]) void h.emit("input", { text, source: "interactive", streamingBehavior }).then(() => order.push(text!));
			await run(h, "A");
			await vi.waitFor(() => expect(order).toHaveLength(2), { timeout: 1000 });
			expect(order).toEqual(["Enter", "Alt"]);
		});
		it("hands held messages back to the editor in the order typed, above what was typed since, when Esc stops the run, and sends nothing", async () => {
			const h = harness("normal", { acp: "" });
			await h.ready;
			h.state.busy = true;
			const first = typed(h, "B1"), second = typed(h, "B2");
			h.editor.text = "typed since";
			await pause(100);
			await h.emit("agent_settled", { aborted: true });
			await vi.waitFor(() => expect(second.done()).toBe(true), { timeout: 1000 });
			expect([first.result(), second.result()]).toEqual([{ action: "handled" }, { action: "handled" }]);
			expect(h.editor.text).toBe("B1\n\nB2\n\ntyped since");
		});
		it("holds a message typed after Esc, while the run is still stopping, until Pi is idle", async () => {
			const h = harness("normal", { acp: "" });
			await h.ready;
			h.state.busy = true;
			await run(h, "A"); // the provider call went out
			h.ctx.signal = { aborted: true }; // Esc: the run is stopping
			const held = typed(h, "B");
			await pause(150);
			expect(held.done()).toBe(false);
			h.state.busy = false;
			await vi.waitFor(() => expect(held.done()).toBe(true), { timeout: 1000 });
			expect(held.result()).toBeUndefined();
			expect(h.editor.text).toBe("");
		});
		it("never holds a message while the selected model isn't AGY's", async () => {
			const h = harness("normal", { acp: "" });
			await h.ready;
			await h.select({ provider: "other", id: "x", api: "openai" });
			h.state.busy = true;
			const free = typed(h, "B");
			await pause(20);
			expect(free.done()).toBe(true);
		});
	});

	// agent_settled fires only when a run ends. A wake deferred for another reason (compaction, a /tree summary, a failed run start) would wait for the owner's 15 s give-up and lose what AGY said.
	it("sends a deferred wake once Pi is idle again even though no run ended, without waiting for agent_settled", async () => {
		const h = wakeHarness("");
		h.state.busy = true; // Pi is compacting: busy, with no run that will end
		await afterTurn(h, "wake");
		await wakeBegan(h);
		await pause(400);
		expect(h.sent).toEqual([]);
		h.state.busy = false; // the compaction was cancelled; Pi emits no agent_settled
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 1000 });
		const { message } = await wakeTurn(h);
		expect(streamedText(message)).toBe("Background job finished.");
	});

	it("refuses a run for the marker when AGY is not waking, and sends AGY nothing", async () => {
		const h = wakeHarness("");
		await afterTurn(h, "empty");
		const marker = h.append({ type: "custom_message", customType: "rbf-agy-wake", content: "AGY continued on its own.", display: true });
		await h.emit("before_agent_start", { messageType: "custom", message: { role: "custom", ...MARKER } });
		const stream = await h.registration.streamSimple(h.ctx.model, { systemPrompt: "", messages: [] }, {});
		for await (const _ of stream) { /* drain */ }
		const message = await stream.result();
		expect(message.stopReason).toBe("error");
		expect(prompts(h)).toEqual(["[empty] go"]);
		expect(recordsOf(h, AGY_ACP_WAKE)).toEqual([]);
		void marker;
	});

	// Decisions 2026-11-22: AGY 1.5.10 and later stop a session's subagents and background tasks on cancel and close, so a verified clean stop on ACP says so.
	it("says AGY stopped along with its subagents and background tasks after a verified clean ACP stop, in the widget and in the line under an error", async () => {
		const h = wakeHarness("");
		await finished(h, "First question");
		await h.close();
		expect(stopWidget(h)).toEqual(["AGY stopped, along with its subagents and background tasks."]);
		const drift = wakeHarness("");
		const out = await run(drift, "[diverge] go"); // AGY changes its own settings mid-turn: the answer stays, the chat stops
		expect(shown(out.message)).toBe(`Answered anyway.\n${ACP_COPY.diverged}\nAGY stopped, along with its subagents and background tasks.`);
	});

	it("a message from the user after a user turn is not a wake: before_agent_start for a user prompt leaves the flag off", async () => {
		const h = wakeHarness("");
		await h.ready;
		await h.emit("before_agent_start", { messageType: "user", prompt: "hello" });
		const out = await finished(h, "plain question");
		expect(out.message.stopReason).toBe("stop");
		expect(prompts(h)).toEqual(["plain question"]);
	});

	// A21.10-6: a question in a wake lives inside the wake's turn
	describe("AGY question in a wake", () => {
		const ERROR = { error: { code: -32603, message: "Pi could not show the question" } };
		/** Closes a moment after the abort, as a form taking its widget down does, so the records are only before the wake's answer if the wake waits for them. */
		const holding = () => vi.fn<FormPresenter>((_config, signal) => new Promise(resolve => signal.addEventListener("abort", () => setTimeout(() => resolve(undefined), 40), { once: true })));
		const wakeReply = (h: Harness) => h.logs().find(x => x.wakeElicitationReply)?.wakeElicitationReply;
		const questionLine = (h: Harness, record: any) => registeredRenderer(h, AGY_ACP_QUESTION)(record, { expanded: false }, plainTheme).render(200).join("\n");

		it("keeps the wake open for a question Tom answers after 10 seconds, past the 3-second quiet time, and AGY's follow-up text lands in the same wake turn", async () => {
			const presentQuestion = vi.fn<FormPresenter>(async () => { await pause(10000); return { kind: "pick", option: 1 }; });
			const h = wakeHarness("", { presentQuestion, wakeQuietMs: 3000 });
			await afterTurn(h, "wake-question");
			const { marker, message, events } = await wakeTurn(h);
			expect(presentQuestion).toHaveBeenCalledTimes(1);
			expect(message.stopReason).toBe("stop");
			expect(wakeReply(h)).toEqual({ action: "accept", content: { q0: "0" } });
			expect(h.sent, "one wake turn, not a second one for the text after the answer").toHaveLength(1);
			expect(streamedText(message)).toContain("Which colors do you like");
			expect(streamedText(message).endsWith("Asked in chat.")).toBe(true);
			expect(events.at(-1)?.type).toBe("done");
			const [record] = recordsOf(h, AGY_ACP_QUESTION);
			expect(record.data).toMatchObject({ inputEntryId: marker.id, reply: "accept", reason: "answered" });
			const answer = await endTurn(h, message);
			expect(h.entries.indexOf(record), "the question's record, before the wake's answer").toBeLessThan(h.entries.indexOf(answer));
			expect(h.entries.indexOf(answer)).toBeLessThan(h.entries.indexOf(recordsOf(h, AGY_ACP_COMPLETION).at(-1)!));
			await h.close();
			const reopened = harness("normal", { root: h.root, acp: "" });
			await reopened.ready;
			expect((await finished(reopened, "After restart")).message.stopReason).toBe("stop");
			expect(received(reopened, "session/resume"), "the same session, resumed once").toHaveLength(1);
		}, 60000);

		it("closes a woken question's form when Esc ends the wake: saved under the marker as stopped, and AGY gets -32603", async () => {
			const presentQuestion = holding();
			const h = wakeHarness("", { presentQuestion });
			await afterTurn(h, "wake-question");
			const controller = new AbortController();
			const turn = wakeTurn(h, 0, controller.signal);
			await vi.waitFor(() => expect(presentQuestion).toHaveBeenCalledTimes(1), { timeout: 15000 });
			controller.abort();
			const { message, marker } = await turn;
			expect(message.stopReason).toBe("aborted");
			expect(presentQuestion.mock.calls[0][1].aborted).toBe(true);
			const [record] = recordsOf(h, AGY_ACP_QUESTION);
			expect(record?.data, "saved before the wake's turn ended").toMatchObject({ inputEntryId: marker.id, reply: "error", reason: "turn-stopped" });
			await vi.waitFor(() => expect(wakeReply(h)).toEqual(ERROR), { timeout: 5000 });
			const answer = await endTurn(h, message);
			expect(h.entries.indexOf(record)).toBeLessThan(h.entries.indexOf(answer));
			expect(recordsOf(h, AGY_ACP_COMPLETION).at(-1)!.data).toMatchObject({ outcome: "cancelled" });
		});

		it("closes a woken question's form when the link is lost, saves the stopped line under the marker before the reply ends, writes no completion for the wake, and reads the turn as unknown after a restart", async () => {
			const presentQuestion = holding();
			const h = wakeHarness("", { presentQuestion });
			await afterTurn(h, "wake-question-link-lost");
			const turn = wakeTurn(h);
			await vi.waitFor(() => expect(presentQuestion).toHaveBeenCalledTimes(1), { timeout: 15000 });
			writeFileSync(join(h.root, "release"), "go");
			const { message, marker } = await turn;
			expect(message.stopReason).toBe("error");
			expect(presentQuestion.mock.calls[0][1].aborted).toBe(true);
			expect(recordsOf(h, AGY_ACP_QUESTION).map(record => record.data), "saved before the reply ended").toMatchObject([{ inputEntryId: marker.id, reply: "error", reason: "turn-stopped" }]);
			await h.persist(message);
			expect(recordsOf(h, AGY_ACP_COMPLETION), "only the first turn's").toHaveLength(1);
			await h.close();
			const reopened = harness("normal", { root: h.root, acp: "" });
			await reopened.ready;
			expect(shown((await run(reopened, "After restart")).message)).toBe(RECOVERY_COPY.unknown);
		});

		it("stops a question that AGY asks within a second after Esc stopped its wake: no form, -32603 at once, no marker to save it under, and no new wake", async () => {
			const presentQuestion = vi.fn<FormPresenter>(async () => ({ kind: "pick", option: 1 }));
			const h = wakeHarness("", { presentQuestion, wakeQuietMs: 1500 });
			await afterTurn(h, "wake-cancel-question");
			const controller = new AbortController();
			const turn = wakeTurn(h, 0, controller.signal);
			await vi.waitFor(() => expect(h.logs().filter(x => x.out?.params?.update?.sessionUpdate === "agent_message_chunk").length).toBeGreaterThan(3), { timeout: 15000 });
			controller.abort();
			const { message } = await turn;
			await h.persist(message);
			await vi.waitFor(() => expect(h.logs().find(x => x.lateElicitationReply)?.lateElicitationReply).toEqual(ERROR), { timeout: 10000 });
			expect(presentQuestion).not.toHaveBeenCalled();
			const [record] = recordsOf(h, AGY_ACP_QUESTION);
			expect(record.data).toMatchObject({ toolCallId: "call_late", inputEntryId: null, reply: "error", reason: "turn-stopped" });
			expect(questionLine(h, record)).toBe("The turn stopped before you answered AGY's question.");
			await pause(300);
			expect(h.sent, "the question started no new wake").toHaveLength(1);
			expect((await finished(h, "Still here")).message.stopReason).toBe("stop");
			await h.close();
			const reopened = harness("normal", { root: h.root, acp: "" });
			await reopened.ready;
			expect((await finished(reopened, "After restart")).message.stopReason).toBe("stop");
		});

		it("stops a question AGY held for a wake that Esc cancelled before its run: no form, saved under the marker as stopped, -32603, and the record before the answer", async () => {
			const presentQuestion = vi.fn<FormPresenter>(async () => ({ kind: "pick", option: 1 }));
			const h = wakeHarness("", { presentQuestion });
			await afterTurn(h, "question-between");
			await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 10000 });
			const controller = new AbortController();
			controller.abort();
			const { message, marker } = await wakeTurn(h, 0, controller.signal);
			expect(message.stopReason).toBe("aborted");
			expect(presentQuestion, "no form opens in a stopped turn").not.toHaveBeenCalled();
			const [record] = recordsOf(h, AGY_ACP_QUESTION);
			expect(record?.data, "saved before the wake's answer").toMatchObject({ toolCallId: "call_between_q", inputEntryId: marker.id, reply: "error", reason: "turn-stopped" });
			await vi.waitFor(() => expect(h.logs().find(x => x.betweenElicitationReply)?.betweenElicitationReply).toEqual(ERROR), { timeout: 5000 });
			const answer = await endTurn(h, message);
			expect(h.entries.indexOf(record)).toBeLessThan(h.entries.indexOf(answer));
			expect(recordsOf(h, AGY_ACP_COMPLETION).at(-1)!.data).toMatchObject({ outcome: "cancelled", assistantId: answer.id });
		});

		it("shows a question AGY asked between turns inside the wake's turn, under the marker, and keeps the wake open for it", async () => {
			const presentQuestion = vi.fn<FormPresenter>(async () => { await pause(600); return { kind: "pick", option: 2 }; });
			const h = wakeHarness("", { presentQuestion });
			await afterTurn(h, "question-between");
			const { marker, message } = await wakeTurn(h);
			expect(message.stopReason).toBe("stop");
			expect(presentQuestion).toHaveBeenCalledTimes(1);
			expect(h.logs().find(x => x.betweenElicitationReply)?.betweenElicitationReply).toEqual({ action: "accept", content: { q1: "2" } });
			expect(recordsOf(h, AGY_ACP_QUESTION)[0].data).toMatchObject({ inputEntryId: marker.id, reply: "accept", reason: "answered" });
		});
	});

	it("A21.13-10: a wake after an image turn saves its wake record, and the chat goes on", async () => {
		const h = wakeHarness(""), png = pngBytes(8, 4).toString("base64");
		const first = await run(h, "[wake] look", {}, { content: [{ type: "text", text: "[wake] look" }, { type: "image", mimeType: "image/png", data: png }] });
		await h.persist(first.message);
		const { message } = await wakeTurn(h);
		expect(recordsOf(h, AGY_ACP_WAKE)).toHaveLength(1);
		expect(message.stopReason).toBe("stop");
		await h.persist(message);
		const next = await finished(h, "After the wake");
		expect(next.message.stopReason).toBe("stop");
		expect(recordsOf(h, AGY_ACP_DISPATCH)).toHaveLength(2);
	});

	it("A21.13-16: a wake in a chat whose session file is over 64 MiB ends with the wake copy, never 'not sent', and saves no wake record", async () => {
		const h = wakeHarness("");
		await afterTurn(h, "wake");
		padSessionTo(h, 64 * 1024 * 1024 + 1);
		const { message } = await wakeTurn(h);
		expect(shown(message)).toBe(ACP_COPY.wakeRefused);
		expect(shown(message)).not.toContain("Your message was not sent");
		expect(recordsOf(h, AGY_ACP_WAKE)).toEqual([]);
	}, 60000);
});

/** Appends one entry of another extension's, so Pi's session file is exactly `bytes` long. The chain skips such entries; the read limits do not. */
function padSessionTo(h: Harness, bytes: number) {
	const file = join(h.root, "pi.jsonl"), shell = JSON.stringify({ id: `e${h.entries.length + 1}`, parentId: h.entries.at(-1)?.id ?? null, type: "custom", customType: "other-extension/pad", data: { pad: "" } }) + "\n";
	h.append({ type: "custom", customType: "other-extension/pad", data: { pad: "A".repeat(bytes - statSync(file).size - Buffer.byteLength(shell)) } });
	expect(statSync(file).size).toBe(bytes);
}

describe("pi-21.13 images in an AGY chat", () => {
	const png = pngBytes(8, 4).toString("base64"), jpeg = jpegBytes(30, 20).toString("base64");
	/** Pi's user message for text and two images: the text block, then the images in the order their chips appear. */
	const withImages = (text: string) => ({ content: [{ type: "text", text }, { type: "image", mimeType: "image/png", data: png }, { type: "image", mimeType: "image/jpeg", data: jpeg }] });

	it("A21.13-1: text and two images reach AGY in one prompt, in order, each exactly as Pi saved it", async () => {
		const h = harness("normal", { acp: "" }), out = await run(h, "[see] look", {}, withImages("[see] look"));
		expect(out.message.stopReason).toBe("stop");
		const prompts = received(h, "session/prompt");
		expect(prompts).toHaveLength(1);
		expect(prompts[0].params.prompt).toEqual([
			{ type: "text", text: "[see] look" },
			{ type: "image", mimeType: "image/png", dataLength: png.length, sha256: sha256(png), width: 8, height: 4 },
			{ type: "image", mimeType: "image/jpeg", dataLength: jpeg.length, sha256: sha256(jpeg), width: 30, height: 20 },
		]);
		// The fake's hash of each image equals the hash of that image's data in the user entry the session file holds.
		const saved = readFileSync(join(h.root, "pi.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line)).filter(e => e.message?.role === "user").at(-1);
		expect(saved.message.content.filter((c: any) => c.type === "image").map((c: any) => sha256(c.data))).toEqual(prompts[0].params.prompt.slice(1).map((b: any) => b.sha256));
		expect(streamedText(out.message)).toBe("I see image/png 8x4, image/jpeg 30x20.");
	});

	it("A21.13-2: a follow-up sends no image again", async () => {
		const h = harness("normal", { acp: "" });
		await h.persist((await run(h, "[see] look", {}, withImages("[see] look"))).message);
		const next = await run(h, "and what colour was it?");
		expect(next.message.stopReason).toBe("stop");
		const prompts = received(h, "session/prompt");
		expect(prompts).toHaveLength(2);
		expect(prompts[1].params.prompt).toEqual([{ type: "text", text: "and what colour was it?" }]);
		expect(JSON.stringify(prompts[1])).not.toContain('"image"');
	});

	const MIB = 1024 * 1024;
	const bigImages = (...sizes: number[]) => sizes.map(bytes => ({ type: "image", mimeType: "image/png", data: base64Of(bytes) }));
	const TOTAL_LINE = (mb: string) => `AGY takes up to 30 MB of images per message, and this one has ${mb} MB. Your message was not sent. Send fewer or smaller images.`;
	const EACH_LINE = (mb: string) => `AGY takes images up to 20 MB, and the largest here is ${mb} MB. Your message was not sent. Send a smaller image, or turn on Auto-resize images in /settings.`;

	it.each([
		["nine images of 4 MiB (36 MiB)", Array(9).fill(4 * MIB), TOTAL_LINE("36.0")],
		["15 MiB and 15 MiB plus one byte", [15 * MIB, 15 * MIB + 1], TOTAL_LINE("30.1")],
		["25 MiB and 22 MiB: the per-image line shows, though the total is over too", [25 * MIB, 22 * MIB], EACH_LINE("25.0")],
		["one image of 20 MiB plus one byte, which reads 20.1", [20 * MIB + 1], EACH_LINE("20.1")],
	])("A21.13-5: %s is refused before anything is started or written, and the chat continues", async (_name, sizes, line) => {
		const h = harness("normal", { acp: "" }), refused = await run(h, "ignored", {}, { content: [{ type: "text", text: "look" }, ...bigImages(...sizes)] });
		expect(shown(refused.message)).toBe(line);
		expect(h.logs()).toEqual([]); // no AGY process was started: no launch, no initialize, no session/new
		expect(recordsOf(h, AGY_ACP_DISPATCH)).toEqual([]);
		await h.persist(refused.message);
		const next = await run(h, "A plain message");
		expect(next.message.stopReason).toBe("stop");
		expect(received(h, "session/prompt").map(m => m.params.prompt)).toEqual([[{ type: "text", text: "A plain message" }]]);
	});

	it("A21.13-5: a message of exactly 30 MiB of images and 256 KiB of text reaches AGY whole, in one frame", async () => {
		const text = "t".repeat(256 * 1024), h = harness("normal", { acp: "" }), out = await run(h, text, {}, { content: [{ type: "text", text }, ...bigImages(15 * MIB, 15 * MIB)] });
		expect(out.message.stopReason).toBe("stop");
		const [prompt] = received(h, "session/prompt");
		expect(prompt.params.prompt.map((b: any) => b.type)).toEqual(["text", "image", "image"]);
		expect(prompt.params.prompt.slice(1).map((b: any) => b.dataLength)).toEqual([20 * MIB, 20 * MIB]);
	});

	const MAX_SESSION = 64 * MIB;
	it("A21.13-16: a chat whose session file is over 64 MiB refuses a send with its own line, sends nothing and writes no dispatch record", async () => {
		const h = harness("normal", { acp: "" });
		await h.persist((await run(h, "First")).message);
		padSessionTo(h, MAX_SESSION + 1);
		const refused = await run(h, "Second");
		expect(shown(refused.message)).toBe("This chat's Pi session is over 64 MB, more than pi-rbf can check. Your message was not sent. Use /new to start a new conversation.");
		expect(shown(refused.message)).not.toContain("no longer matches");
		expect(received(h, "session/prompt").map(m => m.params.prompt[0].text)).toEqual(["First"]);
		await h.persist(refused.message);
		expect(recordsOf(h, AGY_ACP_DISPATCH)).toHaveLength(1);
		expect(recordsOf(h, AGY_ACP_REFUSAL)).toEqual([]); // the refusal's basis can't be read either, so no record, as when the chain does not hold
	}, 60000);

	it("A21.13-16: a send 200 bytes under 64 MiB goes through and saves its dispatch and completion, though they take the file past 64 MiB", async () => {
		const h = harness("normal", { acp: "" });
		await h.persist((await run(h, "First")).message);
		padSessionTo(h, MAX_SESSION - 400); // Second's own user entry then takes the file to about 200 bytes under
		const out = await run(h, "Second");
		expect(out.message.stopReason).toBe("stop");
		await h.persist(out.message);
		expect(recordsOf(h, AGY_ACP_DISPATCH)).toHaveLength(2);
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toHaveLength(2);
		expect(statSync(join(h.root, "pi.jsonl")).size).toBeGreaterThan(MAX_SESSION);
		expect(shown(out.message)).not.toContain("64 MB");
	}, 60000);

	it("A21.13-16: a message refused for another reason in a chat past 64 MiB saves no refusal record, where the same refusal under 64 MiB saves one", async () => {
		const audio = { content: [{ type: "text", text: "listen" }, { type: "audio", data: "AAAA", mimeType: "audio/wav" }] };
		const records = async (padding: number) => {
			const h = harness("normal", { acp: "" });
			await h.persist((await run(h, "First")).message);
			padSessionTo(h, padding);
			const refused = await run(h, "ignored", {}, audio);
			expect(shown(refused.message)).toBe("AGY takes text and images only. Your message was not sent.");
			await h.persist(refused.message);
			return recordsOf(h, AGY_ACP_REFUSAL).length;
		};
		expect(await records(MAX_SESSION - 1000)).toBe(1);
		expect(await records(MAX_SESSION + 1)).toBe(0);
	}, 60000);

	it("A21.13-16: the completion of a turn in a chat that grew past 64 MiB during it is saved at turn_end, up to 66 MiB", async () => {
		const h = harness("normal", { acp: "" });
		padSessionTo(h, MAX_SESSION - 600);
		const first = await run(h, "First question");
		await h.emit("message_end", { message: first.message });
		h.append({ type: "message", message: first.message });
		await h.emit("turn_end", { message: first.message, toolResults: [] });
		expect(acpRecords(h)).toEqual([AGY_ACP_CONVERSATION, AGY_ACP_DISPATCH, AGY_ACP_COMPLETION]);
		const size = statSync(join(h.root, "pi.jsonl")).size;
		expect(size).toBeGreaterThan(MAX_SESSION);
		expect(size).toBeLessThanOrEqual(66 * MIB);
	}, 60000);

	it("A21.13-8: Esc during an image turn sends session/cancel and ends as a text turn's does: an aborted answer, a cancelled completion, the owner kept, the next message on the same session", async () => {
		const h = harness("normal", { acp: "" }), controller = new AbortController();
		const pending = run(h, "[hold] look", { signal: controller.signal }, withImages("[hold] look"));
		await vi.waitFor(() => expect(h.logs().some(x => x.out?.params?.update?.sessionUpdate === "user_message_chunk")).toBe(true), { timeout: 15000 });
		expect(received(h, "session/prompt")[0].params.prompt.map((b: any) => b.type)).toEqual(["text", "image", "image"]);
		controller.abort();
		const { message } = await pending;
		expect(message.stopReason).toBe("aborted");
		expect(shown(message)).toContain("AGY request cancelled.");
		expect(received(h, "session/cancel")).toHaveLength(1);
		await h.persist(message);
		expect(recordsOf(h, AGY_ACP_COMPLETION).map(e => e.data.outcome)).toEqual(["cancelled"]);
		expect(h.logs().some(x => x.eof)).toBe(false);
		const next = await run(h, "After cancel");
		expect(next.message.stopReason).toBe("stop");
		expect(launches(h)).toHaveLength(1);
		expect(received(h, "session/prompt").map(m => m.params.prompt.map((b: any) => b.type))).toEqual([["text", "image", "image"], ["text"]]);
	});

	const finished = async (h: Harness, text: string) => { const out = await run(h, text); await h.persist(out.message); return out; };
	const callsOf = (rows: any[], method: string) => rows.filter(r => r.in?.method === method).map(r => r.in);
	const asError = (text: string) => ({ role: "assistant", stopReason: "error", errorMessage: text, content: [{ type: "text", text }] }) as any;
	const gif = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0, 0, 0, 0x3b]).toString("base64");
	const withGif = (text: string) => ({ content: [{ type: "text", text }, { type: "image", mimeType: "image/gif", data: gif }] });
	const REFUSED = (reason: string) => `AGY refused this message: "${reason}". Your message was not sent.`;
	const GIF_REASON = 'Invalid prompt: media[1] mime_type "image/gif" is not supported by model';
	/** What Pi does on a restart: the old provider shuts down and a new one opens the same saved session. */
	async function reopen(h: Harness) { await h.close(); const next = harness("normal", { root: h.root, acp: "" }); await next.ready; return next; }

	it("A21.13-9: a GIF reaches AGY as an image/gif block, and AGY's -32602 refusal shows its reason, saves a completion with outcome refusal, keeps the owner, and the chat goes on, also after a restart", async () => {
		const h = harness("normal", { acp: "" });
		const refused = await run(h, "[invalid] what is this", {}, withGif("[invalid] what is this"));
		expect(received(h, "session/prompt")[0].params.prompt[1]).toEqual({ type: "image", mimeType: "image/gif", dataLength: gif.length, sha256: sha256(gif), width: 1, height: 1 });
		expect(refused.message.stopReason).toBe("error");
		expect(shown(refused.message)).toBe(REFUSED(GIF_REASON));
		await h.persist(refused.message);
		expect(recordsOf(h, AGY_ACP_COMPLETION).map(e => e.data.outcome)).toEqual(["refusal"]);
		expect(h.logs().some(x => x.eof)).toBe(false); // the owner was not retired
		const next = await finished(h, "A plain follow-up");
		expect(next.message.stopReason).toBe("stop");
		const prompts = received(h, "session/prompt");
		expect(prompts.map(m => m.params.sessionId)).toEqual(Array(2).fill(prompts[0].params.sessionId));
		expect(prompts[1].params.prompt).toEqual([{ type: "text", text: "A plain follow-up" }]);
		expect(launches(h)).toHaveLength(1);
		const [conversation] = recordsOf(h, AGY_ACP_CONVERSATION), restarted = await reopen(h);
		const after = await run(restarted, "After restart");
		expect(after.message.stopReason).toBe("stop");
		expect(callsOf(restarted.logs(), "session/resume").map(m => m.params.sessionId)).toEqual([conversation.data.acpSessionId]);
	});

	it("A21.13-9: any other error code keeps today's path: the owner ends, and the next send reads the unknown-outcome line", async () => {
		const h = harness("normal", { acp: "" });
		const failed = await run(h, "[rpc-32603] look", {}, withGif("[rpc-32603] look"));
		expect(shown(failed.message)).not.toContain("AGY refused this message");
		await h.persist(failed.message);
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toEqual([]);
		const restarted = await reopen(h);
		expect(shown((await run(restarted, "After reload")).message)).toBe(RECOVERY_COPY.unknown);
	});

	it("A21.13-9: a reason that holds a status number is written apart, never retryable by Pi, and AGY gets the message once", async () => {
		const h = harness("normal", { acp: "" });
		const refused = await run(h, "[invalid-500] look", {}, withGif("[invalid-500] look")), line = shown(refused.message);
		expect(line).toBe(retrySafe(([reason]) => REFUSED(reason!), ["Invalid prompt: upstream returned 500"]));
		expect(line).not.toContain("500");
		expect(line.replaceAll("\u200b", "")).toBe(REFUSED("Invalid prompt: upstream returned 500"));
		expect(isRetryableAssistantError(asError(line))).toBe(false);
		const found = installedPiRetry();
		expect(found, "the installed Pi's retry.js, through the `pi` shim on PATH").toBeDefined();
		expect((await import(pathToFileURL(found!).href)).isRetryableAssistantError(asError(line))).toBe(false);
		expect(received(h, "session/prompt")).toHaveLength(1);
	});

	it("A21.13-9: a 500-character reason shows 200 characters, and an escape sequence is not shown", async () => {
		const long = await run(harness("normal", { acp: "" }), "[invalid-long] look", {}, withGif("[invalid-long] look")), line = shown(long.message);
		expect(line.startsWith('AGY refused this message: "Invalid prompt: aaa') && line.endsWith('". Your message was not sent.')).toBe(true);
		expect([...line.slice('AGY refused this message: "'.length, -'". Your message was not sent.'.length)]).toHaveLength(200);
		const ansi = shown((await run(harness("normal", { acp: "" }), "[invalid-ansi] look", {}, withGif("[invalid-ansi] look"))).message);
		expect(ansi).not.toContain("\u001b");
		expect(ansi).toBe(REFUSED("Invalid prompt"));
	});

	it("A21.13-9: a reason with tabs and line breaks is shown on one line", async () => {
		const out = await run(harness("normal", { acp: "" }), "[invalid-newline] look", {}, withGif("[invalid-newline] look"));
		expect(shown(out.message)).toBe(REFUSED("Invalid prompt: line two tabbed end"));
		expect(shown(out.message)).not.toMatch(/[\t\r\n]/);
	});

	it("A21.13-9: a -32602 that comes after AGY streamed part of an answer is no refusal before it ran: today's path, the owner ends, the next send reads the unknown-outcome line", async () => {
		const h = harness("normal", { acp: "" });
		const failed = await run(h, "[invalid-after-text] look", {}, withGif("[invalid-after-text] look"));
		expect(shown(failed.message)).not.toContain("AGY refused this message");
		await h.persist(failed.message);
		expect(recordsOf(h, AGY_ACP_COMPLETION)).toEqual([]);
		const restarted = await reopen(h);
		expect(shown((await run(restarted, "After reload")).message)).toBe(RECOVERY_COPY.unknown);
	});

	it("A21.13-9: one trailing period of the reason is dropped, so the line never reads `.\".`", async () => {
		const out = await run(harness("normal", { acp: "" }), "[invalid-period] look", {}, withGif("[invalid-period] look"));
		expect(shown(out.message)).toBe(REFUSED("Invalid prompt: too big"));
	});

	it.each(["invalid-none", "invalid-blank"])("A21.13-9: a refusal with no message (%s), or one that is empty once cleaned, shows the line without a reason", async scenario => {
		const out = await run(harness("normal", { acp: "" }), `[${scenario}] look`, {}, withGif(`[${scenario}] look`));
		expect(shown(out.message)).toBe("AGY refused this message. Your message was not sent.");
		expect(shown(out.message)).toBe(ACP_COPY.agyRefusedNoReason);
	});

	it("A21.13-17: with ten 4.5 MiB images earlier in the chat, a 1,000-chunk answer spends under a second in the branch check, and each saved entry is hashed once", async () => {
		const data = base64Of(Math.floor(4.5 * MIB * 3 / 4)), answer = { type: "message", message: { role: "assistant", content: [{ type: "text", text: "ok" }], api: "x", provider: "other", model: "m", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: 3 } };
		// Install the counters before `session_start`: its first read of the saved session already hashes every entry.
		const hashes = new Map<string, number>();
		const beforeStart = (entries: any[]) => { for (const entry of entries) Object.defineProperty(entry, "toJSON", { enumerable: false, value() { hashes.set(entry.id, (hashes.get(entry.id) ?? 0) + 1); return { ...entry }; } }); };
		const h = seeded(Array.from({ length: 10 }, (_, i) => [{ type: "message", message: { role: "user", content: [{ type: "text", text: `earlier ${i}` }, { type: "image", mimeType: "image/png", data }], timestamp: i + 10 } }, answer]).flat(), { beforeStart });
		const withImages = h.entries.filter((e: any) => e.message?.content?.some?.((c: any) => c.type === "image"));
		expect(withImages).toHaveLength(10);
		Object.assign(branchTiming, { on: true, ms: 0, calls: 0 });
		try {
			const out = await run(h, "[chunks] look at the earlier pictures");
			expect(out.message.stopReason).toBe("stop");
			expect(streamedText(out.message)).toBe("x".repeat(1000));
			expect(branchTiming.calls, "the branch is checked at least once per chunk").toBeGreaterThanOrEqual(1000);
			expect(branchTiming.ms, `${branchTiming.calls} checks`).toBeLessThan(1000);
		}
		finally { branchTiming.on = false; }
		expect(withImages.map((e: any) => hashes.get(e.id))).toEqual(Array(10).fill(1));
	}, 120000);

	it("A21.13-17: a branch that moves while the answer streams still stops it, with the images cached", async () => {
		const data = base64Of(Math.floor(4.5 * MIB * 3 / 4)), answer = { type: "message", message: { role: "assistant", content: [{ type: "text", text: "ok" }], api: "x", provider: "other", model: "m", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: 3 } };
		const h = seeded([{ type: "message", message: { role: "user", content: [{ type: "text", text: "earlier" }, { type: "image", mimeType: "image/png", data }], timestamp: 10 } }, answer]);
		const pending = run(h, "[chunks-split] go");
		await vi.waitFor(() => expect(h.logs().some(x => x.firstHalfSent)).toBe(true), { timeout: 30000 });
		await new Promise(resolve => setTimeout(resolve, 100)); // the first half has reached Pi
		h.append({ type: "message", message: { role: "user", content: [{ type: "text", text: "a message from another branch" }], timestamp: 99 } });
		writeFileSync(join(h.root, "release"), "go");
		const { message } = await pending;
		expect(streamedText(message)).not.toContain("y");
		expect(streamedText(message).length).toBeLessThanOrEqual(500);
	}, 120000);

	it("A21.13-12: the old image refusal is gone, and a block that is neither text nor image is still refused", async () => {
		expect(readFileSync(join(import.meta.dirname, "rbf-agy.ts"), "utf8")).not.toContain("AGY accepts text-only tasks");
		const h = harness("normal", { acp: "" });
		const refused = await run(h, "ignored", {}, { content: [{ type: "text", text: "listen" }, { type: "audio", data: "AAAA", mimeType: "audio/wav" }] });
		expect(shown(refused.message)).toBe("AGY takes text and images only. Your message was not sent.");
		expect(received(h, "session/prompt")).toEqual([]);
		expect(launches(h)).toEqual([]);
	});

	it("A21.13-3: AGY's model rows take images and declare no inputLimits, and a row v0.33.4 cached as text-only is lifted on the startup refresh", async () => {
		const rows = parseAgyCatalogue(inventory).map(toAgyProviderModel);
		expect(rows.length).toBeGreaterThan(0);
		for (const row of rows) {
			expect(row.input).toEqual(["text", "image"]);
			expect(row).not.toHaveProperty("inputLimits");
		}
		const h = harness(); await h.ready;
		const refreshed = await h.registration.refreshModels({ allowNetwork: false, stored: { models: [{ ...full(rows[0]), input: ["text"] }] } });
		expect(refreshed.map((m: any) => [m.id, m.input])).toEqual([[rows[0].id, ["text", "image"]]]);
		expect(refreshed[0]).not.toHaveProperty("inputLimits");
		expect(h.logs()).toEqual([]);
	});
});

// pi-21.15.2 in the Pi double: what needs no real Pi loop. Pi's own order (a steering message taken in the same run, message_start, agent_settled) is played by hand here; rbf-agy-steer-rpc.test.ts runs it on real Pi.
describe("pi-21.15.2 a message that takes AGY's turn over, in the Pi double", { timeout: 40000 }, () => {
	const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
	const prompts = (h: Harness) => received(h, "session/prompt").map(m => m.params.prompt[0].text);
	const rowAt = (h: Harness, match: (row: any) => boolean) => h.logs().findIndex(match);
	/**
	 * Message 1's run, its stream read in the background. `enter` is Tom typing while it runs: the provider's input handler sees it, then Pi queues it. `next` is Pi's loop when message 1 ends: it saves
	 * message 1, takes the queued message off and calls the provider for it, after `gap` if given. `end` saves the last message and lets the run settle.
	 */
	async function running(h: Harness, text: string) {
		await h.ready;
		h.state.busy = true;
		const queue: string[] = [];
		h.ctx.hasPendingMessages = () => queue.length > 0;
		const stream = await h.stream(text), events: any[] = [];
		let ended = false;
		const first = (async () => { for await (const e of stream) events.push(e); ended = true; return stream.result(); })();
		return {
			events, first, queue, ended: () => ended,
			deltas: () => events.filter(e => e.type === "text_delta").map(e => e.delta as string),
			async enter(t: string, streamingBehavior: "steer" | "followUp" = "steer") { await h.emit("input", { text: t, source: "interactive", streamingBehavior }); queue.push(t); },
			async next(gap?: () => Promise<void>) {
				const m1 = await first;
				await h.emit("message_end", { message: m1 });
				h.append({ type: "message", message: m1 });
				await h.emit("turn_end", { message: m1, toolResults: [] });
				await gap?.();
				const t = queue.shift()!;
				await h.emit("message_start", { message: { role: "user", content: [{ type: "text", text: t }], timestamp: Date.now() } });
				return run(h, t);
			},
			async end(message: any) { await h.persist(message); h.state.busy = false; await h.emit("agent_settled", { aborted: false }); },
		};
	}
	const pieces = Array.from({ length: 20 }, (_, i) => `p${i} `).join("");

	describe("A21.15-6: no cut sentences, no early handover, no closed dialogs", () => {
		it("A21.15-6: (a) Enter at piece 5 of 20: message 1 holds all 20 pieces, then the message is sent", async () => {
			const h = harness("normal", { acp: "" });
			const r = await running(h, "[steer-text] Write it out");
			await vi.waitFor(() => expect(r.deltas().some(d => d.startsWith("p5"))).toBe(true), { timeout: 10000 });
			await r.enter("Shorter");
			const second = await r.next();
			const m1 = await r.first;
			expect(streamedText(m1)).toBe(pieces);
			expect(m1.stopReason).toBe("stop");
			expect(streamedText(second.message), "AGY answered it in the same work").toBe("Got: Shorter");
			expect(prompts(h)).toEqual(["[steer-text] Write it out", "Shorter"]);
			await r.end(second.message);
		});

		it("A21.15-6: (b) Enter 10 ms after the first prompt leaves, with only settings, command-list, title and zero-count frames come: nothing is handed over before the first step ends", async () => {
			const h = harness("normal", { acp: "" });
			const r = await running(h, "[steer-text] Write it out");
			await vi.waitFor(() => expect(prompts(h)).toHaveLength(1), { timeout: 10000 });
			await pause(10);
			await r.enter("Shorter");
			await pause(300);
			expect(r.ended(), "not handed over on frames that end no step").toBe(false);
			const second = await r.next();
			expect(streamedText(await r.first)).toBe(pieces);
			expect(streamedText(second.message)).toBe("Got: Shorter");
			await r.end(second.message);
		});

		it("A21.15-6: (c) a tool call 3 ms after the text and its approval 12 ms later, with Enter waiting: the dialog opens above Tom's message, its answer reaches AGY, then the message is sent", async () => {
			let openedWhileFirst: boolean | undefined;
			// Tom takes 0.6 s to answer, longer than a step takes to settle.
			const h: Harness = harness("normal", { acp: "", presentApproval: async () => { openedWhileFirst = !r.ended(); await pause(600); return "accept"; } });
			const r = await running(h, "[steer-text] perm Write it out");
			await vi.waitFor(() => expect(r.deltas().some(d => d.startsWith("p5"))).toBe(true), { timeout: 10000 });
			await r.enter("Shorter");
			const second = await r.next();
			expect(openedWhileFirst, "the dialog opened in message 1").toBe(true);
			const answered = rowAt(h, x => x.permissionReply), joined = rowAt(h, x => x.steerJoin === "Shorter");
			expect(h.logs()[answered].permissionReply).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
			expect(answered).toBeLessThan(joined);
			expect(streamedText(await r.first)).toBe(pieces);
			expect(streamedText(second.message)).toBe("Got: Shorter");
			await r.end(second.message);
		});

		it.each([["before", "askAt=600"], ["after", "after"]])("A21.15-6: (d) an approval in the moment after the handover, %s the second prompt goes out: the dialog opens below Tom's message, and the message reaches AGY once", async (_when, flag) => {
			let openedWhileFirst: boolean | undefined;
			const h: Harness = harness("normal", { acp: "", presentApproval: async () => { openedWhileFirst = !r.ended(); return "accept"; } });
			const r = await running(h, `[steer-approval] ${flag} Go`);
			await vi.waitFor(() => expect(r.deltas().join("")).toContain("STARTED"), { timeout: 10000 });
			await r.enter("Go on");
			const asked = () => h.logs().some(x => x.out?.method === "session/request_permission");
			const second = await r.next(flag === "after" ? undefined : () => vi.waitFor(() => expect(asked()).toBe(true), { timeout: 5000 }));
			expect(openedWhileFirst, "the dialog opened in message 2").toBe(false);
			expect(h.logs().find(x => x.permissionReply)?.permissionReply).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
			expect(streamedText(second.message)).toBe("Got: Go on");
			expect(second.message.stopReason).toBe("stop");
			const refused = h.logs().filter(x => x.out?.error?.code === -32603).length, joins = h.logs().filter(x => x.steerJoin === "Go on").length;
			if (flag === "after") expect(refused, "AGY refused it once, while it asked").toBe(1);
			expect(joins - refused, "AGY took it once").toBe(1);
			expect(rowAt(h, x => x.permissionReply)).toBeLessThan(h.logs().map((x, i) => x.steerJoin === "Go on" ? i : -1).filter(i => i >= 0).at(-1)!);
			await r.end(second.message);
		});

		it("A21.15-10: AGY changes its own model and asks an approval, both held under an image message it then refuses: AGY's refusal line, then the settings line, and the chat ends", async () => {
			const h: Harness = harness("normal", { acp: "", presentApproval: async () => "accept" });
			const r = await running(h, "[steer-approval] move refimg askAt=600 Go");
			await vi.waitFor(() => expect(r.deltas().join("")).toContain("STARTED"), { timeout: 10000 });
			await r.enter("Look");
			const m1 = await r.first;
			await h.emit("message_end", { message: m1 });
			h.append({ type: "message", message: m1 });
			await h.emit("turn_end", { message: m1, toolResults: [] });
			await vi.waitFor(() => expect(h.logs().some(x => x.out?.method === "session/request_permission")).toBe(true), { timeout: 5000 });
			const content = [{ type: "text", text: "Look" }, { type: "image", mimeType: "image/png", data: pngBytes(4, 3, true).toString("base64") }];
			await h.emit("message_start", { message: { role: "user", content, timestamp: Date.now() } });
			const second = await run(h, "Look", {}, { content });
			const text = shown(second.message);
			expect(text.split("\n"), "AGY's refusal, then the settings line, then the stop line").toEqual([expect.stringMatching(/^AGY refused this message:/), ACP_COPY.diverged, AGY_COPY.stopUnknown]);
			await h.persist(second.message);
			const next = await run(h, "again");
			expect(shown(next.message), "the chat ended").toBe(AGY_COPY.ended);
		});

		// Review round 2 (Opus 1, Gemini 1): Tom takes longer to answer than AGY's acceptance wait of 1 s.
		it("A21.15-6: (d) after, Tom takes 1.5 s to answer the approval AGY asked as it refused the message: the message still reaches AGY once, after the answer", async () => {
			const h: Harness = harness("normal", { acp: "", presentApproval: async () => { await pause(1500); return "accept"; } });
			const r = await running(h, "[steer-approval] after Go");
			await vi.waitFor(() => expect(r.deltas().join("")).toContain("STARTED"), { timeout: 10000 });
			await r.enter("Go on");
			const second = await r.next();
			const refused = h.logs().filter(x => x.out?.error?.code === -32603).length, joins = h.logs().filter(x => x.steerJoin === "Go on").length;
			expect(joins - refused, "AGY took it once").toBe(1);
			expect(rowAt(h, x => x.permissionReply)).toBeLessThan(h.logs().map((x, i) => x.steerJoin === "Go on" ? i : -1).filter(i => i >= 0).at(-1)!);
			expect(streamedText(second.message)).toBe("Got: Go on");
			await r.end(second.message);
		});

		// Review round 2 (Opus 2): Esc while the dialog AGY asked as it refused the message is open.
		it("A21.15-8: Esc while the approval AGY asked as it refused the message is open: AGY stops at once, message 2 ends cancelled, and the same AGY process takes the next message", async () => {
			let opened = false;
			const h: Harness = harness("normal", { acp: "", presentApproval: (_v, signal) => new Promise(resolve => { opened = true; signal.addEventListener("abort", () => resolve(undefined), { once: true }); }) });
			const r = await running(h, "[steer-approval] after Go");
			await vi.waitFor(() => expect(r.deltas().join("")).toContain("STARTED"), { timeout: 10000 });
			await r.enter("Go on");
			const m1 = await r.first;
			await h.emit("message_end", { message: m1 }); h.append({ type: "message", message: m1 }); await h.emit("turn_end", { message: m1, toolResults: [] });
			const t = r.queue.shift()!;
			await h.emit("message_start", { message: { role: "user", content: [{ type: "text", text: t }], timestamp: Date.now() } });
			const controller = new AbortController(), second = run(h, t, { signal: controller.signal });
			await vi.waitFor(() => expect(opened).toBe(true), { timeout: 5000 });
			await pause(100);
			const esc = Date.now();
			controller.abort();
			const m2 = (await second).message;
			expect(Date.now() - esc, "AGY's reply to its open prompt ended it, not the 3 s grace").toBeLessThan(1500);
			expect(m2.stopReason).toBe("aborted");
			expect(received(h, "session/cancel")).toHaveLength(1);
			await h.persist(m2); h.state.busy = false; await h.emit("agent_settled", { aborted: true });
			expect((await finishedTurn(h, "After Esc")).message.stopReason).toBe("stop");
			expect(launches(h), "the same AGY process carries on").toHaveLength(1);
		});
	});

	it.each([["the closing frame real AGY sent", ""], ["a closing frame with only an id", "idonly"]])("A21.15-7: a command approved under message 1 that finishes under message 2 is saved once, after dispatch 2, with its approval (%s)", async (_name, flag) => {
		const h = harness("normal", { acp: "", presentApproval: async () => "accept" });
		const r = await running(h, `[steer-command] perm ${flag} ms=1500 Run it`);
		await vi.waitFor(() => expect(h.logs().some(x => x.permissionReply)).toBe(true), { timeout: 10000 });
		await r.enter("Stop after this one");
		const second = await r.next();
		expect(streamedText(second.message)).toBe("Got: Stop after this one");
		await r.end(second.message);
		const acts = recordsOf(h, AGY_ACP_ACTIVITY), dispatch2 = recordsOf(h, AGY_ACP_DISPATCH)[1]!, user2 = h.entries.filter(e => e.type === "message" && e.message.role === "user")[1]!;
		expect(acts).toHaveLength(1);
		expect(h.entries.indexOf(acts[0])).toBeGreaterThan(h.entries.indexOf(dispatch2));
		expect(acts[0].data).toMatchObject({ toolCallId: "call_steer_1", inputEntryId: user2.id, name: "run_command", state: "completed", command: { text: "sleep 5 && echo one" }, approval: { reply: "allow_once", reason: "user" } });
		const reopened = harness("normal", { root: h.root, acp: "" });
		await h.close(); await reopened.ready;
		expect((await finishedTurn(reopened, "After restart")).message.stopReason).toBe("stop");
	});

	// Review round 2 (Gemini 5): AGY asks a second approval while the first one, which waited for Tom's message, is still open.
	it("A21.15-7: two approvals AGY asks 0.3 s apart in the moment after the handover: both open below Tom's message, and the message reaches AGY once, after both answers", async () => {
		let dialogs = 0;
		const h: Harness = harness("normal", { acp: "", presentApproval: async () => { dialogs++; await pause(800); return "accept"; } });
		const r = await running(h, "[steer-approval] askAt=600 second=300 Go");
		await vi.waitFor(() => expect(r.deltas().join("")).toContain("STARTED"), { timeout: 10000 });
		await r.enter("Go on");
		const asked = () => h.logs().some(x => x.out?.method === "session/request_permission");
		const second = await r.next(() => vi.waitFor(() => expect(asked()).toBe(true), { timeout: 5000 }));
		expect(dialogs).toBe(2);
		expect(h.logs().filter(x => x.permissionReply).map(x => x.permissionReply)).toEqual([{ outcome: { outcome: "selected", optionId: "allow" } }, { outcome: { outcome: "selected", optionId: "allow" } }]);
		expect(shown(second.message)).toBe("Got: Go on");
		expect(second.message.stopReason).toBe("stop");
		await r.end(second.message);
	});

	// Review round 2 (Gemini 7): Pi is busy for longer than the wake's wait when it would show a turn nobody took over, and AGY doesn't answer the stop.
	it("A21.15-9: a turn nobody took over that Pi can't show within the wake's wait, with its prompt still open: Pi stops AGY, and retires it when AGY doesn't reply within 3 s", async () => {
		const h = harness("normal", { acp: "cancel-timeout", wakeAttachMs: 300 });
		const r = await running(h, "[steer-silent] ms=8000 Run it");
		await vi.waitFor(() => expect(r.deltas().join("")).toContain("STARTED"), { timeout: 10000 });
		await r.enter("Taken back");
		const m1 = await r.first;
		r.queue.length = 0; // Alt+Up in the moment between two messages
		await h.persist(m1);
		await h.emit("agent_settled", { aborted: false }); // Pi is still busy (state.busy) for a reason that is not a run
		await vi.waitFor(() => expect(received(h, "session/cancel").length).toBeGreaterThan(0), { timeout: 2000 });
		await pause(3500);
		expect(received(h, "session/cancel"), "AGY is told to stop once").toHaveLength(1);
		expect(h.ctx.ui.notify).toHaveBeenCalledWith(ACP_COPY.cancelTimeout, "warning");
		expect(h.sent.filter(x => x.message.customType === AGY_WAKE_GONE), "no line saying the chat continues").toEqual([]);
		h.state.busy = false;
		expect((await run(h, "Next one")).message.stopReason, "the conversation is over, as after any cancel timeout").toBe("error");
		expect(received(h, "session/prompt")).toHaveLength(1);
	});

	// Review round 2 (Gemini 9): the link breaks while Esc in the moment between two messages waits for AGY's reply.
	it("A21.15-8: Esc between two messages, then AGY's link breaks before it replies: a message typed meanwhile is not held for 3 s, and no line says AGY didn't stop in time", async () => {
		const h = harness("normal", { acp: "die-on-cancel" });
		const r = await running(h, "[steer-silent] ms=8000 Run it");
		await vi.waitFor(() => expect(r.deltas().join("")).toContain("STARTED"), { timeout: 10000 });
		await r.enter("Taken back");
		const m1 = await r.first;
		r.queue.length = 0;
		await h.persist(m1);
		h.state.busy = false;
		await h.emit("agent_settled", { aborted: true });
		const typed = Date.now();
		await h.emit("input", { text: "Next", source: "interactive" });
		expect(Date.now() - typed, "let go once the link broke").toBeLessThan(1500);
		await pause(3000);
		expect(h.ctx.ui.notify).not.toHaveBeenCalledWith(ACP_COPY.cancelTimeout, "warning");
	});

	it("A21.15-9: the run for AGY's work after a handover starts only after the wake's wait ran out, while Pi stops AGY: it ends as a stopped wake, saved, and the next message reaches AGY", async () => {
		const h = harness("normal", { acp: "", wakeAttachMs: 300 });
		const r = await running(h, "[steer-cancel] Run it");
		await vi.waitFor(() => expect(r.deltas().join("")).toContain("STARTED"), { timeout: 10000 });
		await r.enter("Taken back");
		const m1 = await r.first;
		r.queue.length = 0; // Alt+Up in the moment between two messages
		await h.persist(m1);
		h.state.busy = false;
		await h.emit("agent_settled", { aborted: false });
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 5000 });
		const call = h.sent[0]!;
		h.append({ type: "custom_message", customType: call.message.customType, content: call.message.content, display: call.message.display });
		h.state.busy = true;
		await pause(500); // the marker run's start hooks outlast the wake's wait; AGY takes 1.8 s to answer the stop
		await h.emit("before_agent_start", { messageType: "custom", message: { role: "custom", ...call.message, timestamp: Date.now() } });
		const wake = await h.registration.streamSimple(h.ctx.model, { systemPrompt: "", messages: [] }, {});
		for await (const _ of wake) { /* drain */ }
		const shownWake = await wake.result();
		expect(shownWake.errorMessage).toBe(ACP_COPY.wakeGone);
		await h.persist(shownWake);
		h.state.busy = false;
		await h.emit("agent_settled", { aborted: false });
		expect(recordsOf(h, AGY_ACP_WAKE), "the wake is saved, so the chain holds").toHaveLength(1);
		await pause(2000);
		expect((await run(h, "Next one")).message.stopReason).toBe("stop");
	});

	it("A21.15-9: a turn nobody took over that Pi can't show within the wake's wait, and AGY's link breaks as Pi stops it: no line says the chat continues", async () => {
		const h = harness("normal", { acp: "die-on-cancel", wakeAttachMs: 300 });
		const r = await running(h, "[steer-silent] ms=8000 Run it");
		await vi.waitFor(() => expect(r.deltas().join("")).toContain("STARTED"), { timeout: 10000 });
		await r.enter("Taken back");
		const m1 = await r.first;
		r.queue.length = 0;
		await h.persist(m1);
		await h.emit("agent_settled", { aborted: false }); // Pi is still busy (state.busy) for a reason that is not a run
		await pause(1500);
		expect(h.sent.filter(x => x.message.customType === AGY_WAKE_GONE), "no line saying the chat continues").toEqual([]);
		expect(h.ctx.ui.notify).not.toHaveBeenCalledWith(ACP_COPY.cancelTimeout, "warning");
	});

	// Review round 2 (Opus 3, Gemini 2): AGY itself refuses the message that would take the turn over, so the turn stays released.
	it.each([["the closing frame real AGY sent", ""], ["a closing frame with only an id", "idonly"]])("A21.15-7: a command approved under message 1, then a message with an image AGY refuses: the command's record keeps its name, command and approval when it finishes in AGY's work that follows (%s)", async (_name, flag) => {
		const h: Harness = harness("normal", { acp: "", wakeQuietMs: 200, presentApproval: async () => "accept" });
		const r = await running(h, `[steer-command] perm refimg ${flag} ms=2500 Run it`);
		await vi.waitFor(() => expect(h.logs().some(x => x.permissionReply)).toBe(true), { timeout: 10000 });
		await pause(400);
		await r.enter("Look");
		const m1 = await r.first;
		await h.emit("message_end", { message: m1 }); h.append({ type: "message", message: m1 }); await h.emit("turn_end", { message: m1, toolResults: [] });
		const t = r.queue.shift()!;
		const content = [{ type: "text", text: t }, { type: "image", mimeType: "image/png", data: pngBytes(1, 1).toString("base64") }];
		await h.emit("message_start", { message: { role: "user", content, timestamp: Date.now() } });
		const refused = await run(h, t, {}, { content });
		expect(shown(refused.message)).toContain("AGY refused this message:");
		await r.end(refused.message);
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 5000 });
		const call = h.sent[0]!;
		h.append({ type: "custom_message", customType: call.message.customType, content: call.message.content, display: call.message.display });
		await h.emit("before_agent_start", { messageType: "custom", message: { role: "custom", ...call.message, timestamp: Date.now() } });
		const wake = await h.registration.streamSimple(h.ctx.model, { systemPrompt: "", messages: [] }, {});
		for await (const _ of wake) { /* drain */ }
		await h.persist(await wake.result());
		const acts = recordsOf(h, AGY_ACP_ACTIVITY).filter(a => a.data.toolCallId === "call_steer_1");
		expect(acts).toHaveLength(1);
		expect(acts[0].data).toMatchObject({ name: "run_command", command: { text: "sleep 5 && echo one" }, approval: { reply: "allow_once", reason: "user" } });
	});

	it("A21.15-10: an approval AGY asks in the moment after a message Pi refuses shows in AGY's work that follows, and its answer reaches AGY", async () => {
		let dialogs = 0;
		const h: Harness = harness("normal", { acp: "", wakeQuietMs: 200, presentApproval: async () => { dialogs++; return "accept"; } });
		const r = await running(h, "[steer-approval] askAt=600 Go");
		await vi.waitFor(() => expect(r.deltas().join("")).toContain("STARTED"), { timeout: 10000 });
		await r.enter("/goal x");
		const asked = () => h.logs().some(x => x.out?.method === "session/request_permission");
		const refused = await r.next(() => vi.waitFor(() => expect(asked()).toBe(true), { timeout: 5000 }));
		expect(shown(refused.message)).toContain("AGY would run /goal as its own command.");
		expect(dialogs, "nothing shown under the refused message").toBe(0);
		await r.end(refused.message);
		// Nothing took the turn over: Pi shows it as AGY's own work.
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 5000 });
		const call = h.sent[0]!;
		h.append({ type: "custom_message", customType: call.message.customType, content: call.message.content, display: call.message.display });
		await h.emit("before_agent_start", { messageType: "custom", message: { role: "custom", ...call.message, timestamp: Date.now() } });
		const wake = await h.registration.streamSimple(h.ctx.model, { systemPrompt: "", messages: [] }, {});
		for await (const _ of wake) { /* drain */ }
		const shownWake = await wake.result();
		expect(dialogs).toBe(1);
		expect(h.logs().find(x => x.permissionReply)?.permissionReply).toEqual({ outcome: { outcome: "selected", optionId: "allow" } });
		expect(streamedText(shownWake)).toBe("done");
		expect(prompts(h)).toEqual(["[steer-approval] askAt=600 Go"]);
	});

	// E11: the branch moves while Pi checks a message that would take over a turn AGY was left to work on.
	it("A21.15-10: the branch moves while Pi checks the message after one Pi refused, with AGY still working: the branch line, AGY is stopped, and the next message says the chat ended", async () => {
		const h: Harness = harness("normal", { acp: "", wakeQuietMs: 200 });
		const r = await running(h, "[steer-command] ms=5000 Run it");
		await vi.waitFor(() => expect(r.deltas().join("")).toContain("STARTED"), { timeout: 10000 });
		await r.enter("/goal x");
		const refused = await r.next();
		expect(shown(refused.message)).toContain("AGY would run /goal as its own command.");
		await r.end(refused.message);
		let move = true;
		(h.ctx.ui.setWidget as ReturnType<typeof vi.fn>).mockImplementation((key: string, lines?: string[]) => {
			if (!move || key !== "rbf-agy-checking" || !lines) return;
			move = false;
			h.append({ type: "message", message: { role: "user", content: [{ type: "text", text: "a message from another branch" }], timestamp: 99 } });
		});
		const moved = await run(h, "Next");
		expect(shown(moved.message)).toBe(AGY_COPY.branch);
		expect(received(h, "session/cancel").length + h.logs().filter(x => x.eof).length, "AGY was stopped").toBeGreaterThan(0);
		await h.persist(moved.message);
		const next = await run(h, "again");
		expect(shown(next.message), "the chat ended").toBe(AGY_COPY.ended);
		expect(prompts(h)).toEqual(["[steer-command] ms=5000 Run it"]);
	});

	it("A21.15-17: a held /convo-is-very-best waits while a turn nobody took over is left, and goes once AGY's work shown after it settles", async () => {
		const h = harness("normal", { acp: "", wakeQuietMs: 200, presentQuestion: vi.fn<FormPresenter>(async () => ({ kind: "challenge", notes: "hi" })) });
		const r = await running(h, "[steer-command] ask ms=1500 Run it");
		await vi.waitFor(() => expect(h.logs().some(x => x.elicitationReply)).toBe(true), { timeout: 10000 });
		await r.enter("/goal x");
		const refused = await r.next();
		expect(shown(refused.message)).toContain("AGY would run /goal as its own command.");
		await r.end(refused.message);
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 5000 });
		expect(h.userMessages, "not sent while AGY's turn is left").toEqual([]);
		const call = h.sent[0]!;
		h.append({ type: "custom_message", customType: call.message.customType, content: call.message.content, display: call.message.display });
		h.state.busy = true;
		await h.emit("before_agent_start", { messageType: "custom", message: { role: "custom", ...call.message, timestamp: Date.now() } });
		const wake = await h.registration.streamSimple(h.ctx.model, { systemPrompt: "", messages: [] }, {});
		for await (const _ of wake) { /* drain */ }
		const shownWake = await wake.result();
		expect(h.userMessages).toEqual([]);
		h.state.busy = false;
		await r.end(shownWake);
		expect(h.userMessages).toEqual([{ text: "/skill:convo-is-very-best hi", options: { expandPromptTemplates: true } }]);
	});

	it("A21.15-13: a model picked in Pi's model dialog mid-turn waits: Enter goes to the model AGY runs with no settings call, message 1 carries AGY's last count and message 2 none of it", async () => {
		const h = harness("normal", { acp: "" });
		const r = await running(h, "[steer-command] ms=1500 Run it");
		await vi.waitFor(() => expect(r.deltas().join("")).toContain("STARTED"), { timeout: 10000 });
		const sets = received(h, "session/set_config_option").length;
		const neon = full(toAgyProviderModel(parseAgyCatalogue(inventory).find(m => m.id === "gemini-4-neon")!));
		await h.select(neon);
		await r.enter("Go on");
		const second = await r.next();
		const m1 = await r.first;
		expect(received(h, "session/set_config_option"), "no settings call for the message that took the turn over").toHaveLength(sets);
		expect([m1.model, second.message.model]).toEqual(["gemini-3.8-flash", "gemini-3.8-flash"]);
		expect(m1.usage.totalTokens, "AGY's last turnUsage").toBe(29150);
		expect(second.message.usage.totalTokens, "none of message 1's").not.toBe(29150);
		await r.end(second.message);
		const fresh = await finishedTurn(h, "Fresh turn");
		expect(fresh.message.model).toBe("gemini-4-neon");
		expect(received(h, "session/set_config_option").some(x => x.params.value === "gemini-4-neon")).toBe(true);
	});
});

// Counts like 31000 are the fake's n-th count in mode `context-counts`, 30000 + 1000n (`nextCount` in agy-acp-fake.cjs); the `steer-*` scenarios send their own.
import { FooterComponent, initTheme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import rbfStatusLine, { unpatchFooterComponent } from "./rbf-status-line.ts";
import { formatAgyTokens, agyContextText, installAgyUi } from "./rbf-agy.js";
import { readAgyCompactAt, compactPointFor, parseTokens } from "./lib/agy-settings.js";
// Pi's own footer, taken before any extension wraps it, so a footer case can start from it.
const FOOTER_REGISTRY = Symbol.for("@earendil-works/pi-rbf:footer-registry");
const PI_FOOTER_RENDER = FooterComponent.prototype.render, PI_FOOTER_MOUSE = (FooterComponent.prototype as any).handleMouse;
function resetFooter() {
	unpatchFooterComponent();
	const proto = FooterComponent.prototype as any;
	proto.render = PI_FOOTER_RENDER;
	if (PI_FOOTER_MOUSE) proto.handleMouse = PI_FOOTER_MOUSE; else delete proto.handleMouse;
	delete proto[FOOTER_REGISTRY];
}
/** Pi's footer on `modelId`, with a usage-bearing assistant entry: without one Pi's own stats hide the shortening bugs (pi-21.12.2). */
function usageFooter(provider = AGY_PROVIDER, modelId = "gemini-3.8-flash", thinkingLevel = "low") {
	initTheme();
	const model = { id: modelId, provider, reasoning: true, contextWindow: 1_000_000_000 };
	const entries = [{ type: "message", message: { role: "assistant", usage: { input: 12000, output: 3400, cacheRead: 480000, cacheWrite: 20000, totalTokens: 515400, cost: { total: 0 } } } }];
	const session = { sessionManager: { getCwd: () => "/test/project", getEntries: () => entries, getSessionName: () => undefined }, state: { model, thinkingLevel }, modelRuntime: { isUsingSubscription: () => false }, getContextUsage: () => ({ percent: 0, contextWindow: 1_000_000_000 }) };
	return new FooterComponent(session as any, { getGitBranch: () => undefined, getExtensionStatuses: () => new Map(), getAvailableProviderCount: () => 2 } as any);
}
/** Starts the status line with a last message `minutes` old, so it adds its `💬` cue to the footer. Returns the call that stops it. */
function startAgeCue(minutes = 2) {
	const handlers = new Map<string, (...args: any[]) => any>();
	rbfStatusLine({ on: (event: string, handler: (...args: any[]) => any) => handlers.set(event, handler) } as any);
	const ctx = { hasUI: true, mode: "tui", ui: { setStatus: vi.fn(), notify: vi.fn() }, sessionManager: { getBranch: () => [{ type: "message", message: { role: "user", timestamp: Date.now() - minutes * 60_000, content: [{ type: "text", text: "hi" }] } }] } };
	handlers.get("session_start")!({}, ctx);
	return () => handlers.get("session_shutdown")?.({}, ctx);
}

describe("pi-21.12 AGY context count", { timeout: 60000 }, () => {
	const COUNTS = "context-counts", SIZE = 1048576;
	const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
	const contextOf = (h: Harness) => recordsOf(h, AGY_ACP_COMPLETION).map(e => e.data.context);
	const afterTurnCounts = (h: Harness) => h.logs().filter(x => x.countAfterTurn).length;
	const afterTurn = async (h: Harness, n: number) => { writeFileSync(join(h.root, "after-turn"), ""); await vi.waitFor(() => expect(afterTurnCounts(h)).toBe(n), { timeout: 5000 }); await pause(40); };
	const finished = async (h: Harness, text: string, extra: any = {}) => { const out = await run(h, text, extra); await h.persist(out.message); return out; };
	const settingsFile = (json: string) => { const dir = mkdtempSync(join(roots!, "context-policy-")), file = join(dir, "settings.json"); writeFileSync(file, json, { mode: 0o600 }); return file; };
	const reopen = async (first: Harness, opts: { acp?: string; policy?: string } = {}) => (await reload(first, { ...opts, acp: opts.acp ?? COUNTS })).next;
	const piFooter = (provider = AGY_PROVIDER, modelId = "gemini-3.8-flash", thinkingLevel = "low", usage = false) => {
		initTheme();
		const model = { id: modelId, provider, reasoning: true, contextWindow: 1_000_000_000 };
		const session = { sessionManager: { getCwd: () => "/test/project", getEntries: () => usage ? [{ type: "message", message: { role: "assistant", usage: { input: 12000, output: 3400, cacheRead: 480000, cacheWrite: 20000, totalTokens: 515400, cost: { total: 0 } } } }] : [], getSessionName: () => undefined }, state: { model, thinkingLevel }, modelRuntime: { isUsingSubscription: () => false }, getContextUsage: () => ({ percent: 0, contextWindow: 1_000_000_000 }) };
		return new FooterComponent(session as any, { getGitBranch: () => undefined, getExtensionStatuses: () => new Map(), getAvailableProviderCount: () => 2 } as any);
	};
	const row = (width = 120, footer = piFooter()) => stripTerminalSequences(footer.render(width)[1]);
	const redraws = (h: Harness) => h.ctx.ui.setStatus.mock.calls.filter((c: any[]) => c[0] === "rbf-agy-context-redraw").length;
	const text = (used: number) => `AGY context: ${formatAgyTokens(used)}/${formatAgyTokens(SIZE)}`;

	describe("completion context", () => {
		it("saves the count of the turn's model call, never the one AGY sends after it, and counts that one toward the next turn", async () => {
			const h = harness("normal", { acp: COUNTS });
			await finished(h, "one");
			expect(contextOf(h)).toEqual([{ used: 31000, size: SIZE }]);
			await afterTurn(h, 1);
			await finished(h, "two");
			expect(contextOf(h).at(-1)).toEqual({ used: 33000, size: SIZE });
			await afterTurn(h, 2);
		});

		it("saves a plain turn's after-turn count for a [no-count] prompt right after it, and nothing for a second one", async () => {
			const h = harness("normal", { acp: COUNTS });
			await finished(h, "one");
			await afterTurn(h, 1);
			await finished(h, "[no-count] a");
			expect(contextOf(h).at(-1)).toEqual({ used: 32000, size: SIZE });
			await finished(h, "[no-count] b");
			const last = recordsOf(h, AGY_ACP_COMPLETION).at(-1)!;
			expect(last.data).not.toHaveProperty("context");
		});

		it("saves no count in mode usage-updates, whose frames are all used: 0", async () => {
			const h = harness("normal", { acp: "usage-updates" });
			await finished(h, "one");
			await pause(60);
			await finished(h, "two");
			for (const e of recordsOf(h, AGY_ACP_COMPLETION)) expect(e.data).not.toHaveProperty("context");
		});

		it("saves each count at most once across two Pi turns that share AGY's work (steer-text)", async () => {
			const h = harness("normal", { acp: COUNTS });
			await h.ready;
			h.state.busy = true;
			const queue: string[] = [];
			h.ctx.hasPendingMessages = () => queue.length > 0;
			const stream = await h.stream("[steer-text] Write it out"), events: any[] = [];
			const first = (async () => { for await (const e of stream) events.push(e); return stream.result(); })();
			await vi.waitFor(() => expect(events.some(e => e.type === "text_delta" && e.delta.startsWith("p5"))).toBe(true), { timeout: 10000 });
			await h.emit("input", { text: "Shorter", source: "interactive", streamingBehavior: "steer" });
			queue.push("Shorter");
			const m1 = await first;
			await h.emit("message_end", { message: m1 });
			h.append({ type: "message", message: m1 });
			await h.emit("turn_end", { message: m1, toolResults: [] });
			await h.emit("message_start", { message: { role: "user", content: [{ type: "text", text: queue.shift()! }], timestamp: Date.now() } });
			const second = await run(h, "Shorter");
			await h.persist(second.message);
			h.state.busy = false;
			const counts = h.logs().map(x => x.out?.params?.update).filter(u => u?.sessionUpdate === "usage_update" && u.used > 0).map(u => u.used);
			expect(counts, "AGY's two counts").toHaveLength(2);
			expect(contextOf(h)).toEqual(counts.map(used => ({ used, size: SIZE })));
			await finished(h, "[no-count] after");
			expect(contextOf(h)).toEqual([...counts.map(used => ({ used, size: SIZE })), undefined]);
		});
	});

	describe("saved context", () => {
		it("is the resumable completion's count when a chat is reopened, and nothing when no AGY chat is there", async () => {
			const h = harness("normal", { acp: COUNTS });
			await finished(h, "one");
			const next = await reopen(h);
			expect(contextOf(next)).toEqual([{ used: 31000, size: SIZE }]);
			expect(row()).toContain(text(31000));
			const fresh = harness("normal", { acp: COUNTS });
			await fresh.ready;
			expect(row()).toContain("AGY context: unknown");
		});

		it("is unknown when the resumable completion has no count, even though an earlier one has", async () => {
			const h = harness("normal", { acp: COUNTS });
			await finished(h, "one");
			await afterTurn(h, 1);
			await finished(h, "[no-count] a");
			await finished(h, "[no-count] b");
			expect(contextOf(h)).toEqual([{ used: 31000, size: SIZE }, { used: 32000, size: SIZE }, undefined]);
			await reopen(h);
			expect(row()).toContain("AGY context: unknown");
		});

		it("is unknown when a dispatch has no completion after the last completion, though an earlier completion has a count", async () => {
			const h = harness("normal", { acp: COUNTS });
			await finished(h, "one");
			await afterTurn(h, 1);
			await finished(h, "two");
			expect(contextOf(h)).toEqual([{ used: 31000, size: SIZE }, { used: 33000, size: SIZE }]);
			edit(h, entries => entries.slice(0, -1));
			await reopen(h);
			expect(row()).toContain("AGY context: unknown");
		});

		it("is unknown when a wake has no completion after the last completion, though that completion has a count", async () => {
			const h = harness("normal", { acp: COUNTS, wakeQuietMs: 200 });
			await finished(h, "[wake] go");
			await vi.waitFor(() => expect(h.sent.length).toBeGreaterThan(0), { timeout: 15000 });
			const call = h.sent.at(-1)!;
			h.append({ type: "custom_message", customType: call.message.customType, content: call.message.content, display: call.message.display });
			await h.emit("before_agent_start", { messageType: "custom", message: { role: "custom", ...call.message, timestamp: Date.now() } });
			const stream = await h.registration.streamSimple(h.ctx.model, { systemPrompt: "", messages: [] }, {});
			for await (const _ of stream);
			expect(recordsOf(h, AGY_ACP_WAKE)).toHaveLength(1);
			expect(recordsOf(h, AGY_ACP_COMPLETION)).toHaveLength(1);
			edit(h, entries => entries.map(e => e.customType === AGY_ACP_COMPLETION ? { ...e, data: { ...e.data, context: { used: 31000, size: SIZE } } } : e));
			await reopen(h);
			expect(row()).toContain("AGY context: unknown");
		});

		it("is unknown after a non-AGY assistant message, and when the conversation record names another Pi session", async () => {
			const h = harness("normal", { acp: COUNTS });
			await finished(h, "one");
			const other = { id: "other-answer", type: "message", message: { role: "assistant", content: [{ type: "text", text: "elsewhere" }], api: "x", provider: "other", model: "m", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: 1 } };
			edit(h, entries => [...entries, other]);
			const next = await reopen(h);
			expect(row()).toContain("AGY context: unknown");
			edit(next, entries => entries.filter(e => e.id !== "other-answer").map(e => e.customType === AGY_ACP_CONVERSATION ? { ...e, data: { ...e.data, piSessionId: "another-pi-session" } } : e));
			await reopen(next);
			expect(row()).toContain("AGY context: unknown");
		});

		it("shows the count saved at an earlier completion after /tree back to it, while a later one of the chat sits on another branch", async () => {
			const h = harness("normal", { acp: `${COUNTS},ids` });
			await finished(h, "one");
			await afterTurn(h, 1);
			await finished(h, "two");
			await afterTurn(h, 2);
			const firstCompletion = recordsOf(h, AGY_ACP_COMPLETION)[0].id;
			const next = await reopen(h, { acp: `${COUNTS},ids` });
			expect(row()).toContain(text(33000));
			const sm = next.ctx.sessionManager, all = [...next.entries], cut = all.findIndex(e => e.id === firstCompletion);
			sm.getBranch = () => all.slice(0, cut + 1);
			sm.getLeafId = () => all[cut].id;
			await next.emit("session_tree", { newLeafId: all[cut].id, oldLeafId: all.at(-1).id });
			expect(row()).toContain(text(31000));
		});

		it("is unknown when AGY's settings changed since, or can't be read, and its count when the same file is unchanged", async () => {
			const file = settingsFile('{"enableTerminalSandbox":false}');
			const h = harness("normal", { acp: COUNTS, policy: file });
			await finished(h, "one");
			const same = await reopen(h, { policy: file });
			expect(row()).toContain(text(31000));
			const other = await reopen(same, { policy: settingsFile('{"enableTerminalSandbox":true}') });
			expect(row()).toContain("AGY context: unknown");
			await reopen(other, { policy: undefined });
			expect(row()).toContain("AGY context: unknown");
			await reopen(h, { policy: settingsFile("not json") });
			expect(row()).toContain("AGY context: unknown");
		});

		it("is unknown on /tree and on a pick into AGY once AGY's settings file changed after Pi read it", async () => {
			const file = settingsFile('{"enableTerminalSandbox":false}');
			const h = harness("normal", { acp: COUNTS, policy: file });
			await finished(h, "one");
			const next = await reopen(h, { policy: file });
			expect(row()).toContain(text(31000));
			writeFileSync(file, '{"enableTerminalSandbox":true,"changedAfterStart":1}');
			await next.emit("session_tree", { newLeafId: "a", oldLeafId: "a" });
			expect(row(), "/tree").toContain("AGY context: unknown");
			writeFileSync(file, '{"enableTerminalSandbox":false}');
			await next.emit("session_tree", { newLeafId: "a", oldLeafId: "a" });
			expect(row(), "the file as Pi read it").toContain(text(31000));
			const agy = next.ctx.model;
			await next.select({ ...agy, id: "claude-opus-5-5", provider: "anthropic" });
			writeFileSync(file, '{"enableTerminalSandbox":true,"changedAfterStart":2}');
			await next.select(agy);
			expect(row(), "a pick into AGY").toContain("AGY context: unknown");
		});

		it("gives recovery the same anchor, in send mode and in wake mode, with or without the completion's context", async () => {
			const h = harness("normal", { acp: COUNTS });
			await finished(h, "one");
			const read = (of = h) => readSavedSession(of.ctx.sessionManager, realpathSync(of.root));
			const nextMessage = (of = h) => of.append({ type: "message", message: { role: "user", content: [{ type: "text", text: "next" }], timestamp: Date.now() } });
			const wakeWith = anchorOf(read(), "", false, true)!;
			const nextId = nextMessage().id, sendWith = anchorOf(read(), nextId)!;
			expect(wakeWith.completion.data.context).toEqual({ used: 31000, size: SIZE });
			edit(h, entries => entries.filter(e => e.type !== "message" || e.message.content?.[0]?.text !== "next").map(e => { if (e.customType === AGY_ACP_COMPLETION) delete e.data.context; return e; }));
			const again = await reopen(h);
			const wakeWithout = anchorOf(read(again), "", false, true)!;
			const againId = nextMessage(again).id, sendWithout = anchorOf(read(again), againId)!;
			expect(wakeWithout.completion.data).not.toHaveProperty("context");
			for (const [name, withContext, without] of [["send", sendWith, sendWithout], ["wake", wakeWith, wakeWithout]] as const) {
				const a = structuredClone(withContext) as any, b = structuredClone(without) as any;
				delete a.completion.data.context;
				expect(a, name).toEqual(b);
			}
		});

		it("is unknown for a session file past 64 MiB", async () => {
			const h = harness("normal", { acp: COUNTS });
			await finished(h, "one");
			padSessionTo(h, 64 * 1024 * 1024 + 1024);
			await reopen(h);
			expect(row()).toContain("AGY context: unknown");
		});
	});

	describe("context text", () => {
		it("is AGY's live count while a turn runs, between turns, and after Esc stopped one", async () => {
			const h = harness("normal", { acp: COUNTS });
			await h.ready;
			const footer = piFooter();
			expect(row(120, footer)).toContain("AGY context: unknown");
			const out = await finished(h, "one");
			expect(out.message.stopReason).toBe("stop");
			expect(row(120, footer)).toContain(text(31000));
			await afterTurn(h, 1);
			expect(row(120, footer)).toContain(text(32000));
			const controller = new AbortController();
			const held = (async () => { const stream = await h.stream("[hold] stop me", { signal: controller.signal }); for await (const _ of stream); return stream.result(); })();
			await vi.waitFor(() => expect(received(h, "session/prompt")).toHaveLength(2), { timeout: 5000 });
			expect(row(120, footer), "mid-turn").toContain(text(32000));
			controller.abort();
			const stopped = await held;
			expect(stopped.stopReason).toBe("aborted");
			expect(row(120, footer), "after Esc").toContain(text(32000));
		});

		it("shows the saved count after a move in /tree stops AGY, not the live one", async () => {
			const h = harness("normal", { acp: COUNTS });
			await finished(h, "one");
			await afterTurn(h, 1);
			expect(row()).toContain(text(32000));
			await h.emit("session_tree", { newLeafId: "elsewhere", oldLeafId: "here" });
			expect(row()).toContain(text(31000));
		});

		it("shows the saved count while the chat's owner has no count yet, and unknown once a turn AGY sends no count for completes", async () => {
			const h = harness("normal", { acp: COUNTS });
			await finished(h, "one");
			const next = await reopen(h);
			expect(row()).toContain(text(31000));
			const running = (async () => { const out = await next.stream("[hold] wait"); for await (const _ of out); return out.result(); })();
			await vi.waitFor(() => expect(received(next, "session/prompt")).toHaveLength(1), { timeout: 5000 });
			expect(row(), "owner started, only the opening used: 0").toContain(text(31000));
			writeFileSync(join(next.root, "release"), "");
			const message = await running;
			await next.persist(message);
			expect(contextOf(next)[1]).toBeUndefined();
			expect(row(), "the turn saved no count and the owner has none").toContain("AGY context: unknown");
			await afterTurn(next, 1);
			expect(row(), "AGY's count after the turn is the owner's live one").toContain(text(31000));
			const quiet = await reopen(next);
			await finished(quiet, "[no-count] quiet");
			expect(row()).toContain("AGY context: unknown");
		});

		it("is unknown the moment Pi marks the chat unusable after AGY changed its own model, before the owner is retired", async () => {
			const h = harness("normal", { acp: COUNTS });
			await finished(h, "one");
			expect(row()).toContain(text(31000));
			const original = AcpOwner.prototype.markIneligible, seen: string[] = [];
			const spy = vi.spyOn(AcpOwner.prototype, "markIneligible").mockImplementation(function (this: AcpOwner) { original.call(this); seen.push(row()); });
			try {
				const diverged = await run(h, "[diverge] go");
				expect(diverged.message.errorMessage).toContain(ACP_COPY.diverged);
			}
			finally { spy.mockRestore(); }
			expect(seen, "one mark, with the owner still held").toHaveLength(1);
			expect(seen[0]).toContain("AGY context: unknown");
		});

		it("keeps the saved count when another AGY model is picked while a turn runs, before AGY's first count", async () => {
			const h = harness("normal", { acp: COUNTS });
			await finished(h, "one");
			const next = await reopen(h);
			expect(row()).toContain(text(31000));
			const running = (async () => { const out = await next.stream("[hold] wait"); for await (const _ of out); return out.result(); })();
			await vi.waitFor(() => expect(received(next, "session/prompt")).toHaveLength(1), { timeout: 5000 });
			await next.select({ ...next.ctx.model, id: "claude-opus-5-5" });
			expect(row(), "after a pick between AGY models, mid-turn").toContain(text(31000));
			writeFileSync(join(next.root, "release"), "");
			await running;
		});

		it("is Pi's own row, byte for byte, when a non-AGY model is selected", async () => {
			const pis = piFooter("anthropic").render(120);
			const h = harness("normal", { acp: COUNTS });
			await finished(h, "one");
			expect(piFooter("anthropic").render(120)[1], "the hook is on while AGY is selected").toContain("AGY context");
			await h.select({ ...h.ctx.model, id: "claude-opus-5-5", provider: "anthropic" });
			const without = piFooter("anthropic").render(120);
			expect(without).toEqual(pis);
			expect(without[1]).not.toContain("AGY context");
		});

		it("says unknown when the rule throws", () => {
			const ui = installAgyUi(() => true, () => { throw new Error("rule failed"); });
			try { expect(row()).toContain("AGY context: unknown"); }
			finally { ui.dispose(); }
		});

		it("formats AGY's two numbers in Pi's token format", () => {
			expect(agyContextText({ used: 30000, size: 1048576 })).toBe("AGY context: 30k/1.0M");
			expect(agyContextText(null)).toBe("AGY context: unknown");
			expect(agyContextText(undefined)).toBe("AGY context: unknown");
		});
	});

	describe("a wake turn", () => {
		it("saves the count AGY sent between the turns, as its own completion's context", async () => {
			const h = harness("normal", { acp: COUNTS, wakeQuietMs: 200 });
			await finished(h, "[wake] go");
			expect(contextOf(h)).toEqual([undefined]);
			await afterTurn(h, 1);
			await vi.waitFor(() => expect(h.sent.length).toBeGreaterThan(0), { timeout: 15000 });
			const call = h.sent.at(-1)!;
			const marker = h.append({ type: "custom_message", customType: call.message.customType, content: call.message.content, display: call.message.display });
			await h.emit("before_agent_start", { messageType: "custom", message: { role: "custom", ...call.message, timestamp: Date.now() } });
			const stream = await h.registration.streamSimple(h.ctx.model, { systemPrompt: "", messages: [] }, {});
			for await (const _ of stream);
			const message = await stream.result();
			expect(message.stopReason).toBe("stop");
			await h.persist(message);
			expect(marker.id).toBeDefined();
			expect(contextOf(h)).toEqual([undefined, { used: 31000, size: SIZE }]);
		});
	});

	describe("saved context runs", () => {
		it("reads the saved session once on session_start, /tree and a model pick, and never on a completion write or a redraw", async () => {
			const before = savedReads.calls;
			const h = harness("normal", { acp: COUNTS });
			await h.ready;
			expect(savedReads.calls - before, "session_start").toBe(1);
			await h.emit("session_tree", { newLeafId: "a", oldLeafId: "a" });
			expect(savedReads.calls - before, "session_tree").toBe(2);
			const agy = h.ctx.model;
			await h.select({ ...agy, id: "claude-opus-5-5" });
			expect(savedReads.calls - before, "a pick between AGY models").toBe(2);
			await h.select({ ...agy, id: "claude-opus-5-5", provider: "anthropic" });
			expect(savedReads.calls - before, "a pick away from AGY").toBe(2);
			await h.select(agy);
			expect(savedReads.calls - before, "a pick into AGY from another provider").toBe(3);
			const out = await run(h, "one");
			const sent = savedReads.calls;
			await h.persist(out.message);
			expect(savedReads.calls, "the completion write").toBe(sent);
			const footer = piFooter();
			for (let i = 0; i < 50; i++) row(120, footer);
			expect(savedReads.calls, "50 footer redraws").toBe(sent);
		});

		it("reads nothing from the saved session outside the terminal screen", async () => {
			const first = harness("normal", { acp: COUNTS });
			await finished(first, "one");
			await first.close();
			const before = savedReads.calls;
			const print = harness("normal", { root: first.root, acp: COUNTS, mode: "print" });
			await print.ready;
			expect(savedReads.calls - before).toBe(0);
		});

		it.each<[string, Parameters<typeof harness>[1]]>([["a leftover owner of an earlier AGY child", { seal: { owner: Symbol("leaked") } }], ["a sandboxed Pi", { argv: ["--sandbox"] }], ["a Pi older than AGY needs", { piVersion: "0.85.1" }]])("reads nothing from the saved session, and shows unknown, for %s", async (_name, opts) => {
			const first = harness("normal", { acp: COUNTS });
			await finished(first, "one");
			await first.close();
			const before = savedReads.calls;
			const next = harness("normal", { root: first.root, acp: COUNTS, ...opts });
			await next.ready;
			expect(savedReads.calls - before).toBe(0);
			expect(row()).toContain("AGY context: unknown");
		});

		it("reads nothing from the saved session on /tree once the chat's owner is retired", async () => {
			const h = harness("normal", { acp: COUNTS });
			await finished(h, "one");
			const diverged = await run(h, "[diverge] go");
			expect(diverged.message.errorMessage).toContain(ACP_COPY.diverged);
			const before = savedReads.calls;
			await h.emit("session_tree", { newLeafId: "a", oldLeafId: "a" });
			expect(savedReads.calls - before).toBe(0);
			expect(row()).toContain("AGY context: unknown");
		});

		it("asks Pi to redraw at once when AGY is lost while Pi is idle", async () => {
			const h = harness("normal", { acp: COUNTS });
			await h.ready;
			row(120, piFooter());
			await finished(h, "[exit-idle] go");
			expect(row()).toContain(text(31000));
			const before = redraws(h);
			writeFileSync(join(h.root, "release"), "");
			await vi.waitFor(() => expect(redraws(h)).toBe(before + 1), { timeout: 5000 });
			expect(row()).toContain("AGY context: unknown");
		});

		it("asks Pi to redraw once for each count that changes the row's text, and not for one that leaves it", async () => {
			const h = harness("normal", { acp: COUNTS });
			await h.ready;
			const footer = piFooter();
			row(120, footer);
			await finished(h, "one");
			await afterTurn(h, 1);
			expect(redraws(h)).toBe(2);
			const steered = await finished(h, "[steer-text] Write it out");
			expect(steered.message.stopReason).toBe("stop");
			await pause(100);
			const texts = h.logs().map(x => x.out?.params?.update).filter(u => u?.sessionUpdate === "usage_update" && u.used > 0).map(u => text(u.used));
			const changes = texts.filter((t, i) => i === 0 || t !== texts[i - 1]).length;
			expect(texts.length, "more frames than texts").toBeGreaterThan(changes);
			expect(redraws(h), "one redraw per change of text since `unknown`").toBe(changes);
		});
	});

	describe("saved context runs (a repeated count)", () => {
		it("asks for no extra redraw when AGY sends the same count twice", async () => {
			const h = harness("normal", { acp: COUNTS });
			await h.ready;
			row(120, piFooter());
			await finished(h, "[repeat-count] go");
			const frames = h.logs().map(x => x.out?.params?.update).filter(u => u?.sessionUpdate === "usage_update" && u.used > 0);
			expect(frames, "AGY sent the same count twice").toEqual([{ sessionUpdate: "usage_update", used: 31000, size: SIZE }, { sessionUpdate: "usage_update", used: 31000, size: SIZE }]);
			expect(redraws(h), "one redraw for the first, none for the repeat or the completion write").toBe(1);
			expect(contextOf(h)).toEqual([{ used: 31000, size: SIZE }]);
		});
	});

	// pi-21.12.2: Tom's own compact point, from `agyCompactAt` in Pi's settings.json, shown between the count and the size. Display only.
	const agentFile = (h: Harness) => join(h.root, "agent-dir", "settings.json");
	const setGlobal = (h: Harness, agyCompactAt: unknown) => { mkdirSync(join(h.root, "agent-dir"), { recursive: true }); writeFileSync(agentFile(h), JSON.stringify(agyCompactAt === undefined ? {} : { agyCompactAt })); };
	const setProject = (h: Harness, agyCompactAt: unknown) => { mkdirSync(join(h.root, ".pi"), { recursive: true }); writeFileSync(join(h.root, ".pi", "settings.json"), JSON.stringify({ agyCompactAt })); };
	const agyModel = (id: string) => full(toAgyProviderModel(parseAgyCatalogue(inventory).find(m => m.id === id)!));
	/** A chat whose last completed turn saved `used`, so a reopened chat shows it with no AGY running. */
	const savedAt = async (used: number) => { const h = harness("normal", { acp: COUNTS }); await finished(h, "one"); edit(h, entries => entries.map(e => e.customType === AGY_ACP_COMPLETION ? { ...e, data: { ...e.data, context: { used, size: SIZE } } } : e)); return h; };

	describe("compact point", () => {
		it.each([
			[512000, 512000], ["512k", 512000], ["512K", 512000], ["0.5M", 500000], ["1M", 1000000], ["1.2345k", 1235], ["  512k ", 512000], [512000.4, 512000], ["100", 100],
		])("reads %j as %j tokens", (value, tokens) => expect(parseTokens(value)).toBe(tokens));
		it.each(["80%", "abc", "", "k", "512kb", "-1k", "0", "0k", "1e3", "5 12k", "Infinity", 0, -1, 0.4, NaN, Infinity, 2 ** 60, "9".repeat(20), null, undefined, true, {}, []])("reads %j as no compact point", value => expect(parseTokens(value)).toBeNull());

		it("picks the model's own line, else the default line, else none", () => {
			const map = { "agy-harness": "512k", "agy-harness/gemini-4-neon": "400k" };
			expect(compactPointFor(map, "gemini-4-neon")).toBe(400000);
			expect(compactPointFor(map, "gemini-4-hydrogen")).toBe(512000);
			expect(compactPointFor({ "agy-harness": "512k", "agy-harness/gemini-4-neon": "80%" }, "gemini-4-neon"), "an invalid model line falls back to the default").toBe(512000);
			expect(compactPointFor({ "agy-harness/gemini-4-neon": "400k" }, "gemini-4-hydrogen"), "an override alone gives other models nothing").toBeNull();
			for (const bad of [{}, { "agy-harness": "80%" }, { "agy-harness": 0 }, { "agy-harness": "abc" }, { "agy-harness": -1 }, { "agy-harness": "512kb" }]) expect(compactPointFor(bad, "gemini-4-neon")).toBeNull();
		});

		it("reads the agent dir's and the project's settings.json, merged per key, and treats a missing file, bad JSON or a non-object as unset", () => {
			const base = mkdtempSync(join(roots!, "settings-")), agent = join(base, "agent"), project = join(base, "project");
			mkdirSync(agent); mkdirSync(join(project, ".pi"), { recursive: true });
			const write = (dir: string, text: string) => writeFileSync(join(dir, "settings.json"), text);
			expect(readAgyCompactAt(agent, project), "no files").toEqual({});
			write(agent, "{ not json");
			expect(readAgyCompactAt(agent, project), "bad JSON").toEqual({});
			for (const value of ["512k", 512000, ["512k"], null, true]) { write(agent, JSON.stringify({ agyCompactAt: value })); expect(readAgyCompactAt(agent, project), `agyCompactAt ${JSON.stringify(value)}`).toEqual({}); }
			write(agent, JSON.stringify([1]));
			expect(readAgyCompactAt(agent, project), "settings.json is an array").toEqual({});
			write(agent, JSON.stringify({ agyCompactAt: { "agy-harness": "512k", "agy-harness/a": "1k" } }));
			write(join(project, ".pi"), JSON.stringify({ agyCompactAt: { "agy-harness/a": "2k", "agy-harness/b": "3k" } }));
			expect(readAgyCompactAt(agent, project), "a project key beats the global one; the global default stays").toEqual({ "agy-harness": "512k", "agy-harness/a": "2k", "agy-harness/b": "3k" });
			write(join(project, ".pi"), "oops");
			expect(readAgyCompactAt(agent, project), "a bad project file leaves the global map").toEqual({ "agy-harness": "512k", "agy-harness/a": "1k" });
		});

		it("never puts a middle number on unknown", () => {
			expect(agyContextText(null, 512000)).toBe("AGY context: unknown");
			expect(agyContextText(undefined, 512000)).toBe("AGY context: unknown");
			expect(agyContextText({ used: 29270, size: SIZE }, 512000)).toBe("AGY context: 29k/512k/1.0M");
			expect(agyContextText({ used: 29270, size: SIZE }, null)).toBe("AGY context: 29k/1.0M");
			expect(agyContextText({ used: 29270, size: SIZE })).toBe("AGY context: 29k/1.0M");
		});
	});

	describe("compact point row", () => {
		it("reads <used>/<compact point>/<size> with the setting, and stays as it was unset, unreadable, or without a count", async () => {
			const h = await savedAt(29270);
			setGlobal(h, { "agy-harness": "512k" });
			const set = await reopen(h);
			expect(row()).toContain("AGY context: 29k/512k/1.0M");
			expect(row()).not.toContain("AGY context: unknown");
			for (const [value, expected] of [[undefined, "AGY context: 29k/1.0M"], [{ "agy-harness": "80%" }, "AGY context: 29k/1.0M"], [{ "agy-harness": 0 }, "AGY context: 29k/1.0M"]] as const) {
				setGlobal(h, value);
				await reopen(set);
				expect(row(), JSON.stringify(value)).toContain(expected);
				setGlobal(h, { "agy-harness": "512k" });
				await reopen(set);
			}
			expect(row()).toContain("AGY context: 29k/512k/1.0M");
			const none = harness("normal", { acp: COUNTS, root: mkdtempSync(join(roots!, "case-")) });
			setGlobal(none, { "agy-harness": "512k" });
			await reopen(none);
			expect(row(), "no count, no middle number").toContain("AGY context: unknown");
			expect(row()).not.toMatch(/unknown\/|\/512k/);
		});

		it("shows a count past the compact point as it is", async () => {
			const h = await savedAt(530000);
			setGlobal(h, { "agy-harness": "512k" });
			await reopen(h);
			expect(row()).toContain("AGY context: 530k/512k/1.0M");
			expect(row(), "no color in the context text").not.toMatch(/\x1b/);
		});

		it("shows a live count with the point, and a model's own line over the default", async () => {
			const h = harness("normal", { acp: COUNTS });
			setGlobal(h, { "agy-harness": "512k", "agy-harness/gemini-4-hydrogen": "400k" });
			await h.ready;
			await h.select(agyModel("gemini-3.8-flash"));
			await finished(h, "one");
			expect(row()).toContain("AGY context: 31k/512k/1.0M");
			await h.select(agyModel("gemini-4-hydrogen"));
			expect(row(), "a model pick reads the model's own line").toContain("AGY context: 31k/400k/1.0M");
		});

		it("asks Pi to redraw when the point changes the row's text, and not when it does not", async () => {
			const h = harness("normal", { acp: COUNTS });
			setGlobal(h, { "agy-harness": "512k" });
			await h.ready;
			row(120, piFooter());
			await finished(h, "one");
			await afterTurn(h, 1);
			const before = redraws(h);
			await h.select(agyModel("gemini-3.8-flash"));
			expect(redraws(h), "the same point: no redraw").toBe(before);
			setGlobal(h, { "agy-harness": "256k" });
			await h.select(agyModel("gemini-3.8-flash"));
			expect(redraws(h), "a new point: one redraw").toBe(before + 1);
			expect(row()).toContain("/256k/");
		});
	});

	describe("compact point display only", () => {
		it("starts AGY with the same arguments and environment whether agyCompactAt is set or not, and never names it", async () => {
			const shim = join(import.meta.dirname, "test-support/agy-host-shim.cjs");
			const seen = process.env.PI213_OFFLINE_ROOT, override = process.env.AGY_CLI_AUTO_COMPACT_OVERRIDE, SENTINEL = "sentinel-value-7391";
			process.env.RBF_TEST_ENV_SENTINEL = SENTINEL;
			const start = async (set: boolean, exported?: string) => {
				const h = harness("normal", { acp: "", executable: shim });
				if (set) { setGlobal(h, { "agy-harness": "512k", "agy-harness/gemini-3.8-flash": "400k" }); setProject(h, { "agy-harness/gemini-3.8-flash": "300k" }); }
				process.env.PI213_OFFLINE_ROOT = h.root;
				if (exported) process.env.AGY_CLI_AUTO_COMPACT_OVERRIDE = exported; else delete process.env.AGY_CLI_AUTO_COMPACT_OVERRIDE;
				await h.ready;
				expect((await finished(h, "Task")).message.stopReason).toBe("stop");
				const rows = readFileSync(join(h.root, "launches.jsonl"), "utf8").trim().split("\n").map(x => JSON.parse(x)).filter(x => x.args?.[0] === "acp");
				expect(rows, "one acp start").toHaveLength(1);
				expect(Object.keys(rows[0]).sort(), "a row holds names, a hash and AGY_ values, never the environment").toEqual(["agyEnv", "args", "envHash", "envKeys", "t"]);
				expect(rows[0].envKeys, "the sentinel's name is logged").toContain("RBF_TEST_ENV_SENTINEL");
				expect(JSON.stringify(rows[0]), "its value is not").not.toContain(SENTINEL);
				return { args: rows[0].args, keys: rows[0].envKeys, hash: rows[0].envHash, agyEnv: rows[0].agyEnv, raw: JSON.stringify(rows[0]) };
			};
			try {
				const unset = await start(false), withSetting = await start(true);
				expect(unset.keys.length, "the shim logged the environment's key names").toBeGreaterThan(3);
				expect(unset.hash, "and a hash of it").toMatch(/^[0-9a-f]{64}$/);
				expect(withSetting.args).toEqual(unset.args);
				expect(withSetting.keys).toEqual(unset.keys);
				expect(withSetting.hash, "the same environment, value for value").toBe(unset.hash);
				for (const run of [unset, withSetting]) expect(run.raw).not.toMatch(/agyCompactAt|512k|AGY_CLI_AUTO_COMPACT_OVERRIDE|AGY_COMPACT/);
				expect(withSetting.agyEnv).toEqual({});
				const exported = await start(true, "777000");
				expect(exported.agyEnv, "what Tom exported himself still passes through").toEqual({ AGY_CLI_AUTO_COMPACT_OVERRIDE: "777000" });
				expect(exported.hash, "and changes the environment").not.toBe(unset.hash);
				expect(exported.args).toEqual(unset.args);
			}
			finally {
				delete process.env.RBF_TEST_ENV_SENTINEL;
				if (seen === undefined) delete process.env.PI213_OFFLINE_ROOT; else process.env.PI213_OFFLINE_ROOT = seen;
				if (override === undefined) delete process.env.AGY_CLI_AUTO_COMPACT_OVERRIDE; else process.env.AGY_CLI_AUTO_COMPACT_OVERRIDE = override;
			}
		});
	});

	describe("compact point reload", () => {
		it("shows an edit from the next AGY turn, not before, with no /reload", async () => {
			const h = harness("normal", { acp: COUNTS });
			setGlobal(h, { "agy-harness": "512k" });
			await h.ready;
			await finished(h, "one");
			expect(row()).toContain("AGY context: 31k/512k/1.0M");
			setGlobal(h, { "agy-harness": "400k" });
			expect(row(), "Pi does not watch the file").toContain("AGY context: 31k/512k/1.0M");
			await afterTurn(h, 1);
			expect(row(), "still the old point until a turn starts").toContain("/512k/");
			await finished(h, "two");
			expect(row()).toMatch(/AGY context: \d+k\/400k\/1\.0M/);
			setGlobal(h, undefined);
			await finished(h, "[no-count] three");
			expect(row(), "removing the setting takes the middle number away").not.toMatch(/\/400k\/|\/512k\//);
		});

		it("is read again when AGY carries on by itself: the setting changed before a wake turn shows after it", async () => {
			const h = harness("normal", { acp: COUNTS, wakeQuietMs: 200 });
			setGlobal(h, { "agy-harness": "512k" });
			await finished(h, "one");
			await finished(h, "[wake] go");
			expect(row()).toContain("AGY context: 31k/512k/1.0M");
			await vi.waitFor(() => expect(h.sent.length).toBeGreaterThan(0), { timeout: 15000 });
			setGlobal(h, { "agy-harness": "400k" });
			expect(row(), "not before the wake turn starts").toContain("/512k/");
			const call = h.sent.at(-1)!;
			h.append({ type: "custom_message", customType: call.message.customType, content: call.message.content, display: call.message.display });
			await h.emit("before_agent_start", { messageType: "custom", message: { role: "custom", ...call.message, timestamp: Date.now() } });
			const stream = await h.registration.streamSimple(h.ctx.model, { systemPrompt: "", messages: [] }, {});
			for await (const _ of stream);
			expect(recordsOf(h, AGY_ACP_WAKE), "it was a wake turn").toHaveLength(1);
			expect(row()).toContain("AGY context: 31k/400k/1.0M");
		});

		it("is read again by a model pick into AGY and by a new session", async () => {
			const h = await savedAt(29270);
			setGlobal(h, { "agy-harness": "512k" });
			const next = await reopen(h);
			expect(row()).toContain("AGY context: 29k/512k/1.0M");
			setGlobal(next, { "agy-harness": "300k" });
			await next.select(agyModel("gemini-4-hydrogen"));
			expect(row(), "a pick between AGY models").toContain("AGY context: 29k/300k/1.0M");
			setGlobal(next, { "agy-harness": "200k" });
			await reopen(next);
			expect(row(), "a new session").toContain("AGY context: 29k/200k/1.0M");
		});

		it("keeps the global default when the project's settings.json holds only an override", async () => {
			const h = await savedAt(29270);
			setGlobal(h, { "agy-harness": "512k" });
			setProject(h, { "agy-harness/gemini-3.8-flash": "100k" });
			const next = await reopen(h);
			expect(row(), "the project's override for this model").toContain("AGY context: 29k/100k/1.0M");
			await next.select(agyModel("gemini-4-hydrogen"));
			expect(row(), "the global default for a model the project does not name").toContain("AGY context: 29k/512k/1.0M");
			setProject(h, { "agy-harness": "64k" });
			await reopen(next);
			expect(row(), "a project default beats the global default").toContain("AGY context: 29k/64k/1.0M");
		});

		it("reads Pi's own agent dir (PI_CODING_AGENT_DIR) when none is injected, never Tom's real settings", async () => {
			const dir = mkdtempSync(join(roots!, "pi-agent-dir-")), seen = process.env.PI_CODING_AGENT_DIR;
			writeFileSync(join(dir, "settings.json"), JSON.stringify({ agyCompactAt: { "agy-harness": "123k" } }));
			process.env.PI_CODING_AGENT_DIR = dir;
			try {
				const h = await savedAt(29270);
				await reload(h);
				const next = harness("normal", { root: h.root, acp: COUNTS, agentDir: undefined });
				await next.ready;
				expect(row()).toContain("AGY context: 29k/123k/1.0M");
			}
			finally { if (seen === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = seen; }
		});
	});

	describe("composed footer", () => {
		const ageStart = () => {
			const handlers = new Map<string, (...args: any[]) => any>();
			rbfStatusLine({ on: (event: string, handler: (...args: any[]) => any) => handlers.set(event, handler) } as any);
			const ctx = { hasUI: true, mode: "tui", ui: { setStatus: vi.fn(), notify: vi.fn() }, sessionManager: { getBranch: () => [{ type: "message", message: { role: "user", timestamp: Date.now() - 2 * 60_000, content: [{ type: "text", text: "hi" }] } }] } };
			handlers.get("session_start")!({}, ctx);
			return () => handlers.get("session_shutdown")?.({}, ctx);
		};

		// Which extension wraps Pi's footer last decides what the age cue does with a long row. Each case starts from Pi's own footer: A21.12-7's test and `unpatchFooterComponent` leave a stale registry that would make every case build the same order.
		const footerAt = async (agyOver: boolean, used: number, modelId: string, level: string, width: number, point = true, usage = false) => {
			resetFooter();
			let stop = agyOver ? ageStart() : () => { }, open: Harness | undefined;
			try {
				const h = await savedAt(used);
				setGlobal(h, point ? { "agy-harness": "512k" } : undefined);
				open = await reopen(h);
				if (!agyOver) stop = ageStart();
				const registry = (FooterComponent.prototype as any)[FOOTER_REGISTRY];
				expect(registry, "AGY's hook is installed").toBeTruthy();
				if (agyOver) {
					expect(FooterComponent.prototype.render, "AGY's hook is the outermost render").toBe(registry.installedRender);
					expect(registry.originalRender, "with the status line's render inside it").not.toBe(PI_FOOTER_RENDER);
				}
				else {
					expect(FooterComponent.prototype.render, "the status line is the outermost render").not.toBe(registry.installedRender);
					expect(registry.originalRender, "with Pi's own render inside AGY's hook").toBe(PI_FOOTER_RENDER);
				}
				return stripTerminalSequences(piFooter(AGY_PROVIDER, modelId, level, usage).render(width)[1]);
			}
			finally { await open?.close(); stop(); resetFooter(); }
		};

		it.each([[true, "AGY's hook over the status line"], [false, "the status line over AGY's hook"]])("compact point row: keeps the cue at 80 columns for gemini-4-hydrogen • low, with %j (%s)", async (agyOver) => {
			const plain = await footerAt(agyOver, 29270, "gemini-4-hydrogen", "low", 80);
			expect(plain).toMatch(/^💬 2m \| AGY context: 29k\/512k\/1\.0M +\(agy-harness\) gemini-4-hydrogen • low$/);
			expect(visibleWidth(plain), "exactly 80 columns").toBe(80);
		});

		const orders = [[true, "AGY's hook over the status line"], [false, "the status line over AGY's hook"]] as const;
		const CUE = "💬 2m \\| ", LABEL = "\\(agy-harness\\) ", LONG = "gemini-pro-orchestrator-neon • medium";

		// Too long a row gives up room in Tom's order: the model text's `(agy-harness) ` label, then the age cue, and only then the end of the model text.
		it.each(orders)("compact point row: at 80 columns with 530k and the longest model, the label drops and the cue stays, and the model text ends at column 80, with %j (%s)", async (agyOver) => {
			const plain = await footerAt(agyOver, 530000, "gemini-pro-orchestrator-neon", "medium", 80);
			expect(plain).toMatch(new RegExp(`^${CUE}AGY context: 530k/512k/1\\.0M +${LONG}$`));
			expect(visibleWidth(plain), "exactly 80 columns").toBe(80);
			expect(await footerAt(agyOver, 530000, "gemini-pro-orchestrator-neon", "medium", 120)).toMatch(new RegExp(`^${CUE}AGY context: 530k/512k/1\\.0M +${LABEL}${LONG}$`));
		});

		it.each(orders)("compact point row: at 60 columns with 530k and the longest model, the label and the cue both drop before the model text is cut, with %j (%s)", async (agyOver) => {
			const plain = await footerAt(agyOver, 530000, "gemini-pro-orchestrator-neon", "medium", 60);
			expect(plain).toMatch(/^AGY context: 530k\/512k\/1\.0M +gemini-pro-orchestrator-neon/);
			expect(plain).not.toMatch(/💬|agy-harness/);
			expect(plain, "only now is the model text cut").not.toMatch(/medium$/);
			expect(visibleWidth(plain)).toBe(60);
		});

		it.each(orders)("compact point row: with no compact point set, a long row follows the same order, with %j (%s)", async (agyOver) => {
			const at80 = await footerAt(agyOver, 530000, "gemini-pro-orchestrator-neon", "medium", 80, false);
			expect(at80, "label dropped, cue kept").toMatch(new RegExp(`^${CUE}AGY context: 530k/1\\.0M +${LONG}$`));
			expect(visibleWidth(at80)).toBe(80);
			const at64 = await footerAt(agyOver, 530000, "gemini-pro-orchestrator-neon", "medium", 64, false);
			expect(at64, "label and cue dropped, model whole").toMatch(new RegExp(`^AGY context: 530k/1\\.0M +${LONG}$`));
			expect(visibleWidth(at64)).toBe(64);
		});

		// Pi's own row, with the session's token numbers, is already cut against them before AGY's hook runs unless the hook lays the row out wide first. 30 of 40 real AGY messages carry usage.
		it.each(orders)("compact point row: with usage in the chat, hydrogen keeps its label and the cue at 80 and 90 columns, with %j (%s)", async (agyOver) => {
			for (const width of [80, 90]) {
				const plain = await footerAt(agyOver, 29270, "gemini-4-hydrogen", "low", width, true, true);
				expect(plain, `${width} columns`).toMatch(/^💬 2m \| AGY context: 29k\/512k\/1\.0M +\(agy-harness\) gemini-4-hydrogen • low$/);
				expect(plain).not.toMatch(/\| {2,}\S/);
				expect(visibleWidth(plain)).toBe(width);
			}
		});

		it.each(orders)("compact point row: with usage in the chat, a too-long row gives up its label, then the cue, before the model is cut, with %j (%s)", async (agyOver) => {
			const at70 = await footerAt(agyOver, 29270, "gemini-4-hydrogen", "low", 70, true, true);
			expect(at70, "label dropped, cue kept, model whole").toMatch(/^💬 2m \| AGY context: 29k\/512k\/1\.0M +gemini-4-hydrogen • low$/);
			expect(visibleWidth(at70)).toBe(70);
			const at56 = await footerAt(agyOver, 29270, "gemini-4-hydrogen", "low", 56, true, true);
			expect(at56, "label and cue dropped, model whole").toMatch(/^AGY context: 29k\/512k\/1\.0M +gemini-4-hydrogen • low$/);
			expect(visibleWidth(at56)).toBe(56);
			const long = await footerAt(agyOver, 530000, "gemini-pro-orchestrator-neon", "medium", 80, true, true);
			expect(long, "the longest model at 80 columns, with usage").toMatch(/^💬 2m \| AGY context: 530k\/512k\/1\.0M +gemini-pro-orchestrator-neon • medium$/);
		});

		it("keeps the cue in front, hides Pi's numbers, ends with the model, fills the width and adds no color, at 80 and 120 columns", async () => {
			unpatchFooterComponent();
			const stop = ageStart();
			try {
				const h = harness("normal", { acp: COUNTS });
				await finished(h, "one");
				const next = await reopen(h);
				expect(next.entries.length).toBeGreaterThan(0);
				for (const width of [80, 120]) {
					const raw = piFooter().render(width)[1], plain = stripTerminalSequences(raw);
					expect(plain, `${width} columns`).toContain(text(31000));
					expect(plain).not.toMatch(/[↑↓]|\bR\d|\bW\d|CH\d|\$\d|%\//);
					expect(plain).toMatch(/gemini-3\.8-flash • low$/);
					expect(visibleWidth(plain), "exactly as wide as the terminal").toBe(width);
					const context = raw.slice(raw.indexOf("AGY context:"), raw.indexOf("AGY context:") + text(31000).length);
					expect(context, "no color code inside the context text").not.toMatch(/\x1b/);
					if (width === 120) expect(plain).toMatch(/^💬 2m \| AGY context: 31k\/1\.0M/);
					else console.info(`A21.12-7: at 80 columns the age cue was ${plain.startsWith("💬") ? "drawn" : "skipped"}`);
				}
				const none = harness("normal", { acp: COUNTS });
				await none.ready;
				expect(row()).toContain("AGY context: unknown");
			}
			finally { stop(); unpatchFooterComponent(); }
		});
	});

	describe("formatTokens copy", () => {
		const values = [1, 999, 1000, 9999, 10000, 30000, 999999, 1000000, 1048576, 9999999, 10000000, 2097152];
		it("returns what the Pi these tests load returns", async () => {
			const pinned = await import(/* @vite-ignore */ pathToFileURL(join(import.meta.dirname, "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/components/footer.js")).href);
			for (const v of values) expect(formatAgyTokens(v), String(v)).toBe(pinned.formatTokens(v));
		});
	});
});

// pi-21.9: AGY's subagents. The fake sends AGY 1.5.32's `invoke_subagent` frames; the list the provider fills is read straight from `h.subagents`.
const subagentRows = (h: Harness) => h.subagents.lines(120).filter(l => /^\d+\. /.test(l));
const WORKING_FILE_READER = "1. File Reader (research) · Working", WORKING_VERSION_CHECKER = "2. Version Checker (research) · Working";
const releaseTurn = (h: Harness) => writeFileSync(join(h.root, "release"), "");
/** What a turn saved, minus ids and times, so two runs of one scenario compare. */
const savedShape = (h: Harness) => h.entries.filter(e => e.type === "custom" && String(e.customType).startsWith("rbf-agy-")).map(e => [e.customType, e.data?.name, e.data?.state, e.data?.sequence, e.data?.outcome]);
/** A list whose writes do nothing: the same scenario with the subagent wiring switched off. */
const stubbedSubagents = () => Object.assign(new AgySubagents(), { sent() { }, failed() { }, turnEnded: () => false });
const waitWorking = (h: Harness, n: number) => vi.waitFor(() => expect(h.subagents.working()).toBe(n), { timeout: 5000 });
const settlePause = (ms: number) => new Promise(r => setTimeout(r, ms));

describe("pi-21.9 subagents", { timeout: 40000 }, () => {
	it("counts each call as working, leaves both working when the dispatch's completed updates arrive, and finishes both at end_turn", async () => {
		const h = harness("normal", { acp: "" });
		const turn = run(h, "[subagents] go");
		await waitWorking(h, 2);
		await settlePause(100);
		expect(h.subagents.working(), "the completed updates 18 ms after each call changed nothing").toBe(2);
		expect(subagentRows(h)).toEqual([WORKING_VERSION_CHECKER, WORKING_FILE_READER]);
		releaseTurn(h);
		const { message } = await turn;
		expect(message.stopReason).toBe("stop");
		expect(subagentRows(h)).toEqual(["2. Version Checker (research) · Finished", "1. File Reader (research) · Finished"]);
		expect(h.subagents.working()).toBe(0);
	});

	it("counts one call as one", async () => {
		const h = harness("normal", { acp: "" });
		const turn = run(h, "[subagent-hold] go");
		await waitWorking(h, 1);
		expect(subagentRows(h)).toEqual([WORKING_FILE_READER]);
		releaseTurn(h);
		await turn;
		expect(subagentRows(h)).toEqual(["1. File Reader (research) · Finished"]);
	});

	it("saves what it saved before: the turn's records equal those of the same scenario with the wiring stubbed out", async () => {
		const live = harness("normal", { acp: "" }), stub = harness("normal", { acp: "", subagents: stubbedSubagents() });
		for (const h of [live, stub]) {
			const turn = run(h, "[subagents] go");
			await settlePause(300);
			releaseTurn(h);
			await h.persist((await turn).message);
		}
		expect(savedShape(live).length).toBeGreaterThan(4);
		expect(savedShape(live)).toEqual(savedShape(stub));
		expect(live.subagents.size).toBe(2);
		expect(stub.subagents.size).toBe(0);
	});

	it("reads Stopped when AGY answers Esc with cancelled", async () => {
		const h = harness("normal", { acp: "" }), controller = new AbortController();
		const turn = run(h, "[subagent-hold] go", { signal: controller.signal });
		await waitWorking(h, 1);
		controller.abort();
		expect((await turn).message.stopReason).toBe("aborted");
		expect(subagentRows(h)).toEqual(["1. File Reader (research) · Stopped"]);
	});

	it("reads Stopped when AGY ends the turn with max_tokens", async () => {
		const h = harness("normal", { acp: "" });
		await run(h, "[subagent-maxtokens] go");
		expect(subagentRows(h)).toEqual(["1. File Reader (research) · Stopped"]);
	});

	it("leaves no row for a call that failed", async () => {
		const h = harness("normal", { acp: "" });
		const { message } = await run(h, "[subagent-failed] go");
		expect(message.stopReason).toBe("stop");
		expect(h.subagents.size).toBe(0);
		expect(h.subagents.working()).toBe(0);
	});

	it("reads Not reported, beside the stop warning, when AGY's link is lost with the subagent working", async () => {
		const h = harness("normal", { acp: "" });
		const { message } = await run(h, "[subagent-lost] go");
		expect(message.stopReason).toBe("error");
		expect(shown(message)).toContain(AGY_COPY.stopUnknown);
		expect(subagentRows(h)).toEqual(["1. File Reader (research) · Not reported"]);
	});

	it("reads Not reported, beside the stop warning, when AGY ignores the cancel and Pi shuts it down", async () => {
		const h = harness("normal", { acp: "cancel-timeout", cancelGraceMs: 100 }), controller = new AbortController();
		const turn = run(h, "[subagent-hold] go", { signal: controller.signal });
		await waitWorking(h, 1);
		controller.abort();
		const { message } = await turn;
		expect(shown(message)).toContain(AGY_COPY.stopUnknown);
		expect(subagentRows(h)).toEqual(["1. File Reader (research) · Not reported"]);
	});

	it("makes rows from the shapes AGY might send, never throws inside the turn, and ignores a tool that only starts like the subagent's (unknown shape)", async () => {
		const live = harness("normal", { acp: "" }), stub = harness("normal", { acp: "", subagents: stubbedSubagents() });
		for (const h of [live, stub]) await h.persist((await run(h, "[subagent-odd] go")).message);
		expect(subagentRows(live)).toEqual(["3. Unnamed subagent · Finished", "2. Unnamed subagent · Finished", "1. Unnamed subagent · Finished"]);
		expect(live.subagents.lines(120).join("\n")).not.toContain("Not a subagent");
		expect(savedShape(live), "the turn's saved records are what they were").toEqual(savedShape(stub));
		expect(recordsOf(live, AGY_ACP_COMPLETION).at(-1)!.data.outcome).toBe("stop");
	});
});

describe("pi-21.9 session", { timeout: 40000 }, () => {
	it("empties the list for a new or resumed session, and keeps it when Pi moves around the chat's tree", async () => {
		const h = harness("normal", { acp: "" });
		const turn = run(h, "[subagents] go");
		await waitWorking(h, 2);
		releaseTurn(h);
		await h.persist((await turn).message);
		expect(h.subagents.size).toBe(2);
		await h.emit("session_tree", { newLeafId: "elsewhere", oldLeafId: "here" });
		expect(h.subagents.size, "the tree keeps it").toBe(2);
		await h.close();
		await h.emit("session_start", { reason: "new" });
		expect(h.subagents.size).toBe(0);
		expect(h.subagents.lines(80).at(-1)).toBe("No subagents since this chat opened.");
	});
});

describe("pi-21.9 memory-only", { timeout: 40000 }, () => {
	it("holds the task in memory: the session file gains nothing but the tool row the chat already saved", async () => {
		const live = harness("normal", { acp: "" }), stub = harness("normal", { acp: "", subagents: stubbedSubagents() });
		for (const h of [live, stub]) {
			const turn = run(h, "[subagents] go");
			await settlePause(300);
			releaseTurn(h);
			await h.persist((await turn).message);
		}
		expect(savedShape(live)).toEqual(savedShape(stub));
		const holds = (h: Harness) => readFileSync(join(h.root, "pi.jsonl"), "utf8").split("\n").filter(l => l.includes("report the code word")).map(l => JSON.parse(l).customType);
		expect(holds(live)).toEqual([AGY_ACP_ACTIVITY]);
		expect(holds(live)).toEqual(holds(stub));
	});
});

describe("pi-21.9 hand-over", { timeout: 40000 }, () => {
	const steered = async (h: Harness, text: string) => {
		await h.ready;
		h.state.busy = true;
		const queue: string[] = [];
		h.ctx.hasPendingMessages = () => queue.length > 0;
		const stream = await h.stream(text);
		const first = (async () => { for await (const _ of stream); return stream.result(); })();
		return {
			first, queue,
			async enter(t: string) { await h.emit("input", { text: t, source: "interactive", streamingBehavior: "steer" }); queue.push(t); },
			async next(extra: any = {}) {
				const m1 = await first;
				await h.emit("message_end", { message: m1 });
				h.append({ type: "message", message: m1 });
				await h.emit("turn_end", { message: m1, toolResults: [] });
				const t = queue.shift()!;
				await h.emit("message_start", { message: { role: "user", content: [{ type: "text", text: t }], timestamp: Date.now() } });
				return run(h, t, extra);
			},
		};
	};

	it("keeps a subagent working through the hand-over to Tom's next message, and finishes it at that turn's end_turn", async () => {
		const h = harness("normal", { acp: "" });
		const r = await steered(h, "[steer-subagent] ms=2500 Run it");
		await waitWorking(h, 1);
		await r.enter("Taken over");
		const next = r.next();
		await settlePause(1200);
		expect(subagentRows(h), "AGY closes the earlier prompt as the new one joins it, and goes on").toEqual([WORKING_FILE_READER]);
		const second = await next;
		expect(second.message.stopReason).toBe("stop");
		expect(subagentRows(h)).toEqual(["1. File Reader (research) · Finished"]);
	});

	it("keeps both subagents working mid-turn when one was sent before the hand-over and one while the next message ran", async () => {
		const h = harness("normal", { acp: "" });
		const r = await steered(h, "[steer-subagent] sub2=before ms=3000 Run it");
		await waitWorking(h, 2);
		await r.enter("Taken over");
		const next = r.next();
		await settlePause(1200);
		expect(subagentRows(h)).toEqual([WORKING_VERSION_CHECKER, WORKING_FILE_READER]);
		await next;
		expect(subagentRows(h)).toEqual(["2. Version Checker (research) · Finished", "1. File Reader (research) · Finished"]);
	});

	it("reads Stopped when Esc on the message that took the turn over is answered cancelled, after AGY's bare end_turn to the earlier prompt", async () => {
		const h = harness("normal", { acp: "" });
		const r = await steered(h, "[steer-subagent] ms=8000 Run it");
		await waitWorking(h, 1);
		await r.enter("Taken over");
		const controller = new AbortController();
		const next = r.next({ signal: controller.signal });
		await settlePause(900);
		expect(subagentRows(h)).toEqual([WORKING_FILE_READER]);
		controller.abort();
		await next;
		expect(subagentRows(h)).toEqual(["1. File Reader (research) · Stopped"]);
	});

	it("shows it working after message 1 let go of the turn", async () => {
		const h = harness("normal", { acp: "" });
		const r = await steered(h, "[steer-subagent] ms=1500 Run it");
		await waitWorking(h, 1);
		await r.enter("Taken over");
		await r.first;
		expect(subagentRows(h), "message 1 ended by the hand-over, AGY's turn did not").toEqual([WORKING_FILE_READER]);
		await r.next();
	});

	it("reads Stopped when Esc between two messages is answered by AGY", async () => {
		const h = harness("normal", { acp: "" });
		const r = await steered(h, "[steer-subagent] ms=8000 Run it");
		await waitWorking(h, 1);
		await r.enter("Taken back");
		const m1 = await r.first;
		r.queue.length = 0;
		await h.persist(m1);
		h.state.busy = false;
		await h.emit("agent_settled", { aborted: true });
		await vi.waitFor(() => expect(subagentRows(h)).toEqual(["1. File Reader (research) · Stopped"]), { timeout: 5000 });
	});

	it("keeps it working when AGY refuses the message that would take its released turn over: Pi's own refusal is not the end of AGY's turn", async () => {
		const h = harness("normal", { acp: "", wakeQuietMs: 200 });
		const r = await steered(h, "[steer-subagent] refimg ms=2500 Run it");
		await waitWorking(h, 1);
		await settlePause(400);
		await r.enter("Look");
		const m1 = await r.first;
		await h.emit("message_end", { message: m1 }); h.append({ type: "message", message: m1 }); await h.emit("turn_end", { message: m1, toolResults: [] });
		const content = [{ type: "text", text: "Look" }, { type: "image", mimeType: "image/png", data: pngBytes(1, 1).toString("base64") }];
		await h.emit("message_start", { message: { role: "user", content, timestamp: Date.now() } });
		await run(h, r.queue.shift()!, {}, { content });
		expect(subagentRows(h), "AGY's released turn is still running its subagent").toEqual([WORKING_FILE_READER]);
	});

	it("does not call a subagent AGY sent while waking after its end_turn Finished when AGY then refuses the message: the end_turn closed the turn before it", async () => {
		const h = harness("normal", { acp: "", wakeQuietMs: 200 });
		const r = await steered(h, "[steer-subagent] endask endasksub ms=6000 Run it");
		await waitWorking(h, 1);
		await settlePause(300);
		await r.enter("Look");
		const m1 = await r.first;
		await h.emit("message_end", { message: m1 }); h.append({ type: "message", message: m1 }); await h.emit("turn_end", { message: m1, toolResults: [] });
		const content = [{ type: "text", text: "Look" }, { type: "image", mimeType: "image/png", data: pngBytes(1, 1).toString("base64") }];
		await h.emit("message_start", { message: { role: "user", content, timestamp: Date.now() } });
		await run(h, r.queue.shift()!, {}, { content });
		expect(subagentRows(h), "AGY's end_turn settled the first subagent; the second came after it").toEqual([WORKING_VERSION_CHECKER, "1. File Reader (research) · Finished"]);
		h.state.busy = false;
		await h.emit("agent_settled", { aborted: false });
		await vi.waitFor(() => expect(subagentRows(h)).toEqual(["2. Version Checker (research) · Not reported", "1. File Reader (research) · Finished"]), { timeout: 5000 });
	});

	/** AGY ends its turn as an image message joins, sends a second subagent while waking and asks for approval, and refuses the join with -32603. Returns the harness with the retried message running under `signal`. */
	const retriedImage = async (flags: string, signal: AbortSignal, whileRunning?: (h: Harness) => Promise<unknown>) => {
		const h = harness("normal", { acp: "", wakeQuietMs: 200, ...(/\bendlate\b/.test(flags) ? { presentApproval: async () => { await settlePause(250); return "accept"; } } : {}) });
		const r = await steered(h, `[steer-subagent] endask ${flags} ms=6000 Run it`);
		await waitWorking(h, 1);
		await settlePause(300);
		await r.enter("Look");
		const m1 = await r.first;
		await h.emit("message_end", { message: m1 }); h.append({ type: "message", message: m1 }); await h.emit("turn_end", { message: m1, toolResults: [] });
		const content = [{ type: "text", text: "Look" }, { type: "image", mimeType: "image/png", data: pngBytes(1, 1).toString("base64") }];
		await h.emit("message_start", { message: { role: "user", content, timestamp: Date.now() } });
		const next = run(h, r.queue.shift()!, { signal }, { content });
		await vi.waitFor(() => expect(h.subagents.size).toBe(2), { timeout: 5000, interval: 1 });
		await whileRunning?.(h);
		return { h, next };
	};

	it("reads Not reported, not Finished, for a subagent AGY sent after its end_turn when Esc comes on the retried message: that message has no reply of its own, and the end_turn closed only the turn before", async () => {
		const esc = new AbortController();
		const { h, next } = await retriedImage("endasksub", esc.signal);
		esc.abort();
		await next;
		expect(subagentRows(h)).toEqual(["2. Version Checker (research) · Not reported", "1. File Reader (research) · Finished"]);
	});

	it("reads Finished for the subagent of the turn AGY ended with end_turn before the message that AGY then accepted, when Esc on that message is answered cancelled: the end_turn closed it", async () => {
		const esc = new AbortController();
		const { h, next } = await retriedImage("endasksub endaskok", esc.signal, () => settlePause(3600));
		esc.abort();
		await next;
		const rows = subagentRows(h);
		expect(rows[1], "the turn before the message").toBe("1. File Reader (research) · Finished");
		expect(rows[0], "the message's own turn, which Esc stopped").toBe("2. Version Checker (research) · Stopped");
	});

	it("leaves the subagent AGY sent after its end_turn Working when the refusal of the message ends the turn before it: the reply closes only its own turn", async () => {
		const { h, next } = await retriedImage("endlate", new AbortController().signal);
		await next;
		expect(subagentRows(h)).toEqual([WORKING_VERSION_CHECKER, "1. File Reader (research) · Finished"]);
	});

	it("reads Finished when AGY ended the released turn with end_turn before Esc came between two messages: its own reply said how it ended", async () => {
		const h = harness("normal", { acp: "" });
		const r = await steered(h, "[steer-subagent] ms=800 Run it");
		await waitWorking(h, 1);
		await r.enter("Taken back");
		const m1 = await r.first;
		expect(m1.rawStopReason, "the answer says its turn was handed over, so a copy may hold AGY's later words for it").toBe("handed_over");
		r.queue.length = 0;
		await h.persist(m1);
		await vi.waitFor(() => expect(subagentRows(h), "settled the moment AGY replied").toEqual(["1. File Reader (research) · Finished"]), { timeout: 5000 });
		h.state.busy = false;
		await h.emit("agent_settled", { aborted: true });
		await settlePause(300);
		expect(subagentRows(h)).toEqual(["1. File Reader (research) · Finished"]);
	});

	/** Message 1 is handed over, AGY's turn ends (`end_turn`) while nothing shows it, and Pi then shows the released turn as a wake. */
	async function endedThenShown(h: Harness, text: string, pauseMs = 2200, whileWaiting?: () => Promise<void>) {
		const r = await steered(h, text);
		await waitWorking(h, 1);
		await r.enter("Taken back");
		const m1 = await r.first;
		r.queue.length = 0;
		await h.persist(m1);
		await settlePause(pauseMs);
		h.state.busy = false;
		await h.emit("agent_settled", { aborted: false });
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 5000 });
		await whileWaiting?.();
		h.state.busy = true;
		const call = h.sent.at(-1)!;
		h.append({ type: "custom_message", customType: call.message.customType, content: call.message.content, display: call.message.display });
		await h.emit("before_agent_start", { messageType: "custom", message: { role: "custom", ...call.message, timestamp: Date.now() } });
		const stream = await h.registration.streamSimple(h.ctx.model, { systemPrompt: "", messages: [] }, {});
		for await (const _ of stream);
		await stream.result();
	}

	it("does not call a subagent AGY sends after its turn's end_turn Finished: the reply settled the turn, and what came later is AGY waking up", async () => {
		const h = harness("normal", { acp: "", wakeQuietMs: 300 });
		await endedThenShown(h, "[steer-subagent] sub2=after ms=800 Run it");
		expect(subagentRows(h)).toEqual(["2. Version Checker (research) · Not reported", "1. File Reader (research) · Finished"]);
	});

	it("reads Finished the moment AGY replies to a released turn's prompt that Pi's wake already waits to show, and Not reported for a subagent sent after that reply", async () => {
		const h = harness("normal", { acp: "", wakeQuietMs: 300 });
		await endedThenShown(h, "[steer-subagent] sub2=after ms=1500 Run it", 0, async () => {
			await vi.waitFor(() => expect(subagentRows(h)).toEqual(["1. File Reader (research) · Finished"]), { timeout: 5000 });
			await settlePause(700);
		});
		expect(subagentRows(h)).toEqual(["2. Version Checker (research) · Not reported", "1. File Reader (research) · Finished"]);
	});

	it("calls a subagent AGY sent before the end_turn Finished even when Pi only shows it afterwards: it belongs to the turn the reply ended", async () => {
		const h = harness("normal", { acp: "", wakeQuietMs: 300 });
		await endedThenShown(h, "[steer-subagent] sub2=before ms=1400 Run it");
		expect(subagentRows(h)).toEqual(["2. Version Checker (research) · Finished", "1. File Reader (research) · Finished"]);
	});

	it("reads Not reported when Esc between two messages gets no answer and Pi shuts AGY down", async () => {
		const h = harness("normal", { acp: "cancel-timeout", cancelGraceMs: 200 });
		const r = await steered(h, "[steer-subagent] ms=8000 Run it");
		await waitWorking(h, 1);
		await r.enter("Taken back");
		const m1 = await r.first;
		r.queue.length = 0;
		await h.persist(m1);
		h.state.busy = false;
		await h.emit("agent_settled", { aborted: true });
		await vi.waitFor(() => expect(subagentRows(h)).toEqual(["1. File Reader (research) · Not reported"]), { timeout: 8000 });
	});
});

describe("pi-21.9 wake", { timeout: 40000 }, () => {
	const QUIET = 200;
	const wakeHarness = (acp: string, opts: Parameters<typeof harness>[1] = {}) => harness("normal", { acp, wakeQuietMs: QUIET, ...opts });
	const statuses = (h: Harness) => { const seen: string[] = []; h.subagents.onChange(() => seen.push(subagentRows(h).join("|"))); return seen; };
	/** Pi's side of a wake: the marker the provider asked for, the run's start, and the provider call. */
	async function wakeRun(h: Harness, signal?: AbortSignal) {
		await vi.waitFor(() => expect(h.sent.length).toBeGreaterThan(0), { timeout: 15000 });
		const call = h.sent.at(-1)!;
		h.append({ type: "custom_message", customType: call.message.customType, content: call.message.content, display: call.message.display });
		await h.emit("before_agent_start", { messageType: "custom", message: { role: "custom", ...call.message, timestamp: Date.now() } });
		const stream = await h.registration.streamSimple(h.ctx.model, { systemPrompt: "", messages: [] }, { signal });
		for await (const _ of stream);
		return stream.result();
	}

	it("a wake that goes quiet leaves its subagent Not reported", async () => {
		const h = wakeHarness("");
		await h.persist((await run(h, "[subagent-wake] go")).message);
		const seen = statuses(h);
		await wakeRun(h);
		expect(seen).toEqual(["1. File Reader (research) · Working", "1. File Reader (research) · Not reported"]);
	});

	it("an Esc on a wake with no message open leaves it Not reported: AGY said nothing", async () => {
		const h = wakeHarness("", { wakeQuietMs: 5000 }), controller = new AbortController();
		await h.persist((await run(h, "[subagent-wake] go")).message);
		const stopped = wakeRun(h, controller.signal);
		await vi.waitFor(() => expect(h.subagents.working()).toBe(1), { timeout: 15000, interval: 5 });
		controller.abort();
		await stopped;
		expect(subagentRows(h)).toEqual(["1. File Reader (research) · Not reported"]);
	});

	/** A wake AGY started itself shows one subagent, and Enter hands it over: no message of Tom's is open for AGY to answer. Returns once Pi has saved the wake's message. */
	async function handedOverWake(h: Harness) {
		await h.persist((await run(h, "[subagent-wake] go")).message);
		const queue: string[] = [];
		h.ctx.hasPendingMessages = () => queue.length > 0;
		const wake = wakeRun(h);
		await vi.waitFor(() => expect(h.subagents.working()).toBe(1), { timeout: 15000, interval: 5 });
		h.state.busy = true;
		await h.emit("input", { text: "Taken back", source: "interactive", streamingBehavior: "steer" });
		queue.push("Taken back");
		await h.persist(await wake);
		queue.length = 0;
	}
	/** Esc comes between the two messages. */
	async function escBetweenMessages(h: Harness) {
		await handedOverWake(h);
		h.state.busy = false;
		await h.emit("agent_settled", { aborted: true });
		await settlePause(500);
	}
	const nextMessage = async (h: Harness, text: string, extra: Parameters<typeof run>[2] = {}) => {
		await h.emit("message_start", { message: { role: "user", content: [{ type: "text", text }], timestamp: Date.now() } });
		return run(h, text, extra);
	};

	it("a released wake that has nothing to show when Pi settles reads Not reported, and the footer label stops counting it", async () => {
		const h = wakeHarness("", { wakeQuietMs: 5000 });
		await handedOverWake(h);
		h.state.busy = false;
		await h.emit("agent_settled", { aborted: false });
		await settlePause(500);
		expect(subagentRows(h)).toEqual(["1. File Reader (research) · Not reported"]);
		expect(h.subagents.working()).toBe(0);
	});

	it("a released wake that went quiet before Tom's next message is Not reported, and that message's own end does not settle it", async () => {
		const h = wakeHarness("", { wakeQuietMs: 1500 });
		await handedOverWake(h);
		await settlePause(2500);
		await nextMessage(h, "[subagent-maxtokens] go");
		expect(subagentRows(h)).toEqual(["2. File Reader (research) · Stopped", "1. File Reader (research) · Not reported"]);
	});

	it("a released wake AGY went on with, which no run picked up, leaves its subagent Not reported", async () => {
		const h = wakeHarness("", { wakeQuietMs: 5000, wakeAttachMs: 400 });
		await h.persist((await run(h, "[subagent-wake-late] go")).message);
		const queue: string[] = [];
		h.ctx.hasPendingMessages = () => queue.length > 0;
		const wake = wakeRun(h);
		await vi.waitFor(() => expect(h.subagents.working()).toBe(1), { timeout: 15000, interval: 5 });
		h.state.busy = true;
		await h.emit("input", { text: "Taken back", source: "interactive", streamingBehavior: "steer" });
		queue.push("Taken back");
		const woke = await wake; expect(woke.rawStopReason, "a wake I typed over is a point to go on from, like a turn I typed over").toBe("handed_over"); await h.persist(woke);
		queue.length = 0;
		await settlePause(1800);
		h.sent.length = 0;
		h.state.busy = false;
		await h.emit("agent_settled", { aborted: false });
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 5000 });
		expect(h.subagents.working(), "the wake is waiting for a run").toBe(1);
		await vi.waitFor(() => expect(subagentRows(h)).toEqual(["1. File Reader (research) · Not reported"]), { timeout: 5000 });
	});

	it("an Esc while Tom's next message is accepted, after AGY refuses that message and nothing else answered, leaves the subagent Not reported, not Stopped", async () => {
		const h = wakeHarness("", { wakeQuietMs: 5000 });
		await h.persist((await run(h, "[steer-wake] sub refimg gap=100 ms=8000 go")).message);
		const queue: string[] = [];
		h.ctx.hasPendingMessages = () => queue.length > 0;
		const wake = wakeRun(h);
		await vi.waitFor(() => expect(h.subagents.working()).toBe(1), { timeout: 15000, interval: 5 });
		await settlePause(300);
		h.state.busy = true;
		await h.emit("input", { text: "Look", source: "interactive", streamingBehavior: "steer" });
		queue.push("Look");
		await h.persist(await wake);
		queue.length = 0;
		const content = [{ type: "text", text: "Look" }, { type: "image", mimeType: "image/png", data: pngBytes(1, 1).toString("base64") }];
		await h.emit("message_start", { message: { role: "user", content, timestamp: Date.now() } });
		const controller = new AbortController();
		const next = run(h, "Look", { signal: controller.signal }, { content });
		await settlePause(5);
		controller.abort();
		await next;
		expect(subagentRows(h)).toEqual(["1. File Reader (research) · Not reported"]);
	});

	it("an Esc on the message being accepted that AGY answers with end_turn reads Finished: the cancel came too late to stop anything", async () => {
		const h = wakeHarness("cancel-end-turn", { wakeQuietMs: 5000 });
		await h.persist((await run(h, "[steer-wake] sub gap=100 ms=8000 go")).message);
		const queue: string[] = [];
		h.ctx.hasPendingMessages = () => queue.length > 0;
		const wake = wakeRun(h);
		await vi.waitFor(() => expect(h.subagents.working()).toBe(1), { timeout: 15000, interval: 5 });
		h.state.busy = true;
		await h.emit("input", { text: "Look", source: "interactive", streamingBehavior: "steer" });
		queue.push("Look");
		await h.persist(await wake);
		queue.length = 0;
		await h.emit("message_start", { message: { role: "user", content: [{ type: "text", text: "Look" }], timestamp: Date.now() } });
		const controller = new AbortController();
		const next = run(h, "Look", { signal: controller.signal });
		await settlePause(200);
		controller.abort();
		await next;
		expect(subagentRows(h)).toEqual(["1. File Reader (research) · Finished"]);
	});

	it("a turn a wake shows, whose open prompt AGY answers with end_turn, reads Finished", async () => {
		const h = wakeHarness("");
		await h.ready;
		h.state.busy = true;
		const queue: string[] = [];
		h.ctx.hasPendingMessages = () => queue.length > 0;
		const stream = await h.stream("[steer-subagent] ms=1500 Run it");
		const first = (async () => { for await (const _ of stream); return stream.result(); })();
		await vi.waitFor(() => expect(h.subagents.working()).toBe(1), { timeout: 5000 });
		await h.emit("input", { text: "Taken back", source: "interactive", streamingBehavior: "steer" });
		queue.push("Taken back");
		const m1 = await first;
		queue.length = 0;
		await h.persist(m1);
		h.state.busy = false;
		await h.emit("agent_settled", { aborted: false });
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 5000 });
		h.state.busy = true;
		await wakeRun(h);
		expect(subagentRows(h)).toEqual(["1. File Reader (research) · Finished"]);
	});

	it("an Esc between messages on a wake AGY started itself, with no message of Tom's open, leaves the subagent Not reported", async () => {
		const h = wakeHarness("", { wakeQuietMs: 5000 });
		await escBetweenMessages(h);
		expect(subagentRows(h)).toEqual(["1. File Reader (research) · Not reported"]);
	});

	it("a wake Tom's typed message takes over keeps the subagent working, and finishes it at that message's end_turn", async () => {
		const h = wakeHarness("wake-hold,slow-set:500");
		await h.persist((await run(h, "[subagent-wake] go")).message);
		const seen = statuses(h);
		const typed = run(h, "Typed while AGY wakes", { reasoning: "low" });
		await vi.waitFor(() => expect(received(h, "session/set_config_option").length).toBeGreaterThan(2), { timeout: 15000 });
		writeFileSync(join(h.root, "wake-go"), "");
		expect((await typed).message.stopReason).toBe("stop");
		expect(seen).toEqual(["1. File Reader (research) · Working", "1. File Reader (research) · Finished"]);
	});

	it("an Esc on a wake that shows a turn with its message open, which AGY answers, reads Stopped", async () => {
		const h = wakeHarness("");
		await h.ready;
		h.state.busy = true;
		const queue: string[] = [];
		h.ctx.hasPendingMessages = () => queue.length > 0;
		const stream = await h.stream("[steer-subagent] ms=8000 Run it");
		const first = (async () => { for await (const _ of stream); return stream.result(); })();
		await vi.waitFor(() => expect(h.subagents.working()).toBe(1), { timeout: 5000 });
		await h.emit("input", { text: "Taken back", source: "interactive", streamingBehavior: "steer" });
		queue.push("Taken back");
		const m1 = await first;
		queue.length = 0;
		await h.persist(m1);
		h.state.busy = false;
		await h.emit("agent_settled", { aborted: false });
		await vi.waitFor(() => expect(h.sent).toHaveLength(1), { timeout: 5000 });
		const controller = new AbortController();
		h.state.busy = true;
		const wake = wakeRun(h, controller.signal);
		await settlePause(300);
		expect(h.subagents.working(), "still working while the wake shows the turn").toBe(1);
		controller.abort();
		await wake;
		expect(subagentRows(h)).toEqual(["1. File Reader (research) · Stopped"]);
	});
});

// pi-21.9: the footer's `agents` label. Every case starts from Pi's own footer, and the rows come from a footer that holds a usage-bearing assistant entry: without one Pi's own stats hide the shortening bugs (pi-21.12.2).
describe("pi-21.9 footer", { timeout: 60000 }, () => {
	const COUNTS = "context-counts";
	const owner = {}, at = Date.now();
	const rowAt = (footer: InstanceType<typeof FooterComponent>, width: number) => stripTerminalSequences(footer.render(width)[1]);
	const send = (h: Harness, n: number) => { for (let i = 0; i < n; i++) h.subagents.sent(`call${i}`, { Role: `R${i}`, TypeName: "research" }, at, owner, 0); };
	/** An AGY chat that finished one turn, so the row has a count, with `compact` set or not. `agyOver` puts AGY's hook outside the status line's, as it is when AGY loads last. */
	async function chat(agyOver: boolean, compact: boolean, subagents: number, working: boolean) {
		resetFooter();
		let stop = agyOver ? startAgeCue() : () => { };
		const h = harness("normal", { acp: COUNTS });
		if (compact) { mkdirSync(join(h.root, "agent-dir"), { recursive: true }); writeFileSync(join(h.root, "agent-dir", "settings.json"), JSON.stringify({ agyCompactAt: { "agy-harness": "512k" } })); }
		await h.persist((await run(h, "one")).message);
		await h.select(h.ctx.model);
		if (!agyOver) stop = startAgeCue();
		send(h, subagents);
		if (!working) h.subagents.turnEnded("finished", owner);
		return { h, stop: () => { stop(); resetFooter(); } };
	}

	it("shows `· agents (2 working)` at 120 columns and ends with the model, with two working", async () => {
		const { h, stop } = await chat(false, false, 2, true);
		try {
			const row = rowAt(usageFooter(), 120);
			expect(row).toMatch(/^💬 2m \| AGY context: 31k\/1\.0M · agents \(2 working\) +\(agy-harness\) gemini-3\.8-flash • low$/);
			expect(visibleWidth(row)).toBe(120);
			expect(rowAt(usageFooter(), 80), "the label drops first, as today").toMatch(/^💬 2m \| AGY context: 31k\/1\.0M · agents \(2 working\) +gemini-3\.8-flash • low$/);
			h.subagents.failed("call1");
			expect(rowAt(usageFooter(), 120)).toContain("· agents (1 working)");
		}
		finally { stop(); }
	});

	it("shows plain `· agents` once none is working, and nothing when the chat has no subagent or another model is selected", async () => {
		const { h, stop } = await chat(false, false, 2, false);
		try {
			const row = rowAt(usageFooter(), 120);
			expect(row).toMatch(/^💬 2m \| AGY context: 31k\/1\.0M · agents +\(agy-harness\) gemini-3\.8-flash • low$/);
			expect(row).not.toContain("working");
			h.subagents.clear();
			expect(rowAt(usageFooter(), 120)).not.toContain("agents");
			send(h, 1);
			expect(rowAt(usageFooter(), 120)).toContain("· agents");
			await h.select({ ...h.ctx.model, id: "claude-opus-5-5", provider: "anthropic" });
			expect(rowAt(usageFooter("anthropic"), 120)).not.toContain("agents");
		}
		finally { stop(); }
	});

	// The renders in screen-designs/pi-21.9/renders-text, character for character: AGY at 29k of a 512k compact point and 1.0M (31k in render 03), an age of 1m, `gemini-4-hydrogen` at `low`.
	it.each([
		["01", 120, 2, "💬 1m | AGY context: 29k/512k/1.0M · agents (2 working)                            (agy-harness) gemini-4-hydrogen • low"],
		["02", 80, 2, "💬 1m | AGY context: 29k/512k/1.0M · agents (2 working)  gemini-4-hydrogen • low"],
		["03", 120, 0, "💬 1m | AGY context: 31k/512k/1.0M · agents                                        (agy-harness) gemini-4-hydrogen • low"],
		["04", 64, 0, "💬 1m | AGY context: 29k/512k/1.0M       gemini-4-hydrogen • low"],
		["05", 56, 0, "AGY context: 29k/512k/1.0M       gemini-4-hydrogen • low"],
		["13", 76, 2, "AGY context: 29k/512k/1.0M · agents (2 working)      gemini-4-hydrogen • low"],
		["14", 64, 2, "AGY context: 29k/512k/1.0M               gemini-4-hydrogen • low"],
	] as [string, number, number, string][])("draws render %s at %s columns with %s subagents working exactly as designed, with either hook over the other", async (render, width, working, expected) => {
		for (const agyOver of [true, false]) {
			resetFooter();
			let stop = agyOver ? startAgeCue(1) : () => { };
			const first = harness("normal", { acp: COUNTS });
			await first.persist((await run(first, "one")).message);
			edit(first, entries => entries.map(e => e.customType === AGY_ACP_COMPLETION ? { ...e, data: { ...e.data, context: { used: render === "03" ? 31270 : 29270, size: 1048576 } } } : e));
			mkdirSync(join(first.root, "agent-dir"), { recursive: true });
			writeFileSync(join(first.root, "agent-dir", "settings.json"), JSON.stringify({ agyCompactAt: { "agy-harness": "512k" } }));
			const { next } = await reload(first, { acp: COUNTS });
			if (!agyOver) stop = startAgeCue(1);
			try {
				send(next, 2);
				if (!working) next.subagents.turnEnded("finished", owner);
				// Where the status line is outside AGY's hook and the cue went before `· agents` (render 14), the gap is drawn with no-break spaces so the status line can't add the cue back into the room `· agents` left.
				expect(rowAt(usageFooter(AGY_PROVIDER, "gemini-4-hydrogen"), width).replace(/\u00a0/g, " "), agyOver ? "AGY's hook over the status line" : "the status line over AGY's hook").toBe(expected);
			}
			finally { stop(); resetFooter(); }
		}
	});

	it("draws the label in the accent color and the `· ` dim, and the context text with no color", async () => {
		const { stop } = await chat(false, false, 1, true);
		try {
			const raw = usageFooter().render(120)[1];
			const label = raw.slice(raw.indexOf("agents (1 working)") - 24, raw.indexOf("agents (1 working)") + 18);
			expect(label, "a color code is right before the label").toMatch(/\x1b\[[0-9;]*m/);
			const context = raw.slice(raw.indexOf("AGY context:"), raw.indexOf("AGY context:") + "AGY context: 31k/1.0M".length);
			expect(context).not.toMatch(/\x1b/);
		}
		finally { stop(); }
	});
});

describe("pi-21.9 drop order", { timeout: 120000 }, () => {
	const COUNTS = "context-counts";
	const owner = {}, at = Date.now();
	const LONG = "gemini-pro-orchestrator-neon • medium";
	const partsOf = (row: string) => ({ label: row.includes("(agy-harness)"), cue: row.includes("💬"), agents: row.includes("· agents"), model: row.endsWith(LONG) });
	const orders = [[true, "AGY's hook over the status line"], [false, "the status line over AGY's hook"]] as const;

	async function sweep(agyOver: boolean, compact: boolean, subagents: number, working: boolean) {
		resetFooter();
		let stop = agyOver ? startAgeCue() : () => { };
		const h = harness("normal", { acp: COUNTS });
		try {
			if (compact) { mkdirSync(join(h.root, "agent-dir"), { recursive: true }); writeFileSync(join(h.root, "agent-dir", "settings.json"), JSON.stringify({ agyCompactAt: { "agy-harness": "512k" } })); }
			await h.persist((await run(h, "one")).message);
			await h.select(h.ctx.model);
			if (!agyOver) stop = startAgeCue();
			for (let i = 0; i < subagents; i++) h.subagents.sent(`call${i}`, { Role: `R${i}` }, at, owner, 0);
			if (!working) h.subagents.turnEnded("finished", owner);
			const footer = usageFooter(AGY_PROVIDER, "gemini-pro-orchestrator-neon", "medium"), rows: [number, string][] = [];
			for (let width = 50; width <= 130; width++) rows.push([width, stripTerminalSequences(footer.render(width)[1])]);
			return rows;
		}
		finally { stop(); resetFooter(); }
	}

	const cases = orders.flatMap(([agyOver, name]) => [true, false].map(compact => [agyOver, compact, name] as const));
	/** At every width, no part drops while one that should outlast it still shows, no row is too wide, and each part drops at some width. */
	function expectOrder(rows: [number, string][], order: readonly (keyof ReturnType<typeof partsOf>)[], agentsText: RegExp) {
		expect(partsOf(rows.at(-1)![1]), "everything shows at 130 columns").toEqual({ label: true, cue: true, agents: true, model: true });
		const seen = new Set<string>();
		for (const [width, row] of rows) {
			const parts = partsOf(row);
			order.forEach((part, i) => { if (!parts[part]) order.slice(0, i).forEach(earlier => expect(parts[earlier], `${width} columns dropped ${part} while ${earlier} still shows: ${row}`).toBe(false)); });
			expect(visibleWidth(row), `${width} columns`).toBeLessThanOrEqual(width);
			if (parts.agents) expect(row, "never half drawn").toMatch(agentsText);
			for (const part of order) if (!parts[part]) seen.add(part);
		}
		expect([...seen].sort(), "every part drops somewhere in 50 to 130").toEqual([...order].sort());
	}

	it.each(cases)("drops the label, the cue, the agents label, then cuts the model, while a subagent works, with %j compact %j (%s)", async (agyOver, compact) => {
		expectOrder(await sweep(agyOver, compact, 2, true), ["label", "cue", "agents", "model"], /· agents \(2 working\)/);
	});

	it.each(cases)("drops the label, the agents label, the cue, then cuts the model, with none working, with %j compact %j (%s)", async (agyOver, compact) => {
		expectOrder(await sweep(agyOver, compact, 2, false), ["label", "agents", "cue", "model"], /· agents(?! \()/);
	});

	it.each(cases)("is today's row at every width when the chat has no subagent, with %j compact %j (%s)", async (agyOver, compact) => {
		const withNone = await sweep(agyOver, compact, 0, true);
		for (const [width, row] of withNone) {
			expect(row, `${width} columns`).not.toContain("agents");
			expect(projectAgyFooter(["a", "x"], width)).toEqual(projectAgyFooter(["a", "x"], width, undefined, { working: 0, any: false }));
		}
	});
});

describe("pi-21.9 click", { timeout: 60000 }, () => {
	const mouse = (type: string, x: number, button = "none") => ({ type, button, x, y: 1, width: 120, height: 2, screenX: x, screenY: 23 });
	const orders = [[true, "AGY's hook over the status line"], [false, "the status line over AGY's hook"]] as const;

	/** AGY's footer hook mounted over or under the status line's, with a stand-in for the entry's state, so the click can be counted. */
	function mounted(agyOver: boolean, state: { working: number; any: boolean }) {
		resetFooter();
		let stop = agyOver ? startAgeCue() : () => { };
		const open = vi.fn(), pointer = vi.fn();
		const ui = installAgyUi(() => true, () => "AGY context: 31k/1.0M", { state: () => state, open, pointer });
		if (!agyOver) stop = startAgeCue();
		return { ui, open, pointer, footer: usageFooter(), stop: () => { ui.dispose(); stop(); resetFooter(); } };
	}
	const where = (row: string, label: string) => { const i = row.indexOf(label); return { start: visibleWidth(row.slice(0, i)), end: visibleWidth(row.slice(0, i)) + visibleWidth(label) }; };

	it.each(orders)("hovers inverse and bold, opens on a left click anywhere on the label, and ignores a click one column outside either edge, with %j (%s)", (agyOver) => {
		const m = mounted(agyOver, { working: 2, any: true });
		try {
			const plain = () => stripTerminalSequences(m.footer.render(120)[1]);
			expect(plain(), "the cue is in front, so the label moved right").toMatch(/^💬 2m \| /);
			const { start, end } = where(plain(), "agents (2 working)");
			expect(m.footer.render(120)[1], "plain at first").not.toContain("\x1b[7m");
			expect((m.footer as any).handleMouse(mouse("move", start + 3))).toEqual({ handled: true, render: true });
			expect(m.footer.render(120)[1], "inverse once hovered").toContain("\x1b[7magents (2 working)\x1b[27m");
			expect(m.pointer).toHaveBeenLastCalledWith(true);
			expect((m.footer as any).handleMouse(mouse("move", start + 4)), "moving inside changes nothing").toEqual({ handled: true });
			expect((m.footer as any).handleMouse(mouse("press", end - 1, "left"))).toEqual({ handled: true });
			expect(m.open).not.toHaveBeenCalled();
			expect((m.footer as any).handleMouse(mouse("click", end - 1, "left"))).toEqual({ handled: true, render: true });
			expect(m.open).toHaveBeenCalledTimes(1);
			for (const x of [start - 1, end, 3, 119]) (m.footer as any).handleMouse(mouse("click", x, "left"));
			expect(m.open, "a click outside does nothing new").toHaveBeenCalledTimes(1);
			expect((m.footer as any).handleMouse(mouse("click", start, "left"))).toEqual({ handled: true, render: true });
			expect(m.open).toHaveBeenCalledTimes(2);
			expect((m.footer as any).handleMouse(mouse("click", start + 1, "right"))).toBeUndefined();
			expect(m.open).toHaveBeenCalledTimes(2);
		}
		finally { m.stop(); }
	});

	it.each(orders)("clears the hover and resets the pointer when the mouse leaves the row, with %j (%s)", (agyOver) => {
		const m = mounted(agyOver, { working: 1, any: true });
		try {
			const row = stripTerminalSequences(m.footer.render(120)[1]);
			const { start, end } = where(row, "agents (1 working)");
			(m.footer as any).handleMouse(mouse("move", start + 1));
			expect(m.pointer).toHaveBeenLastCalledWith(true);
			expect((m.footer as any).handleMouse(mouse("move", end + 10))).toEqual({ handled: true, render: true });
			expect(m.pointer).toHaveBeenLastCalledWith(false);
			expect(m.footer.render(120)[1]).not.toContain("\x1b[7m");
			(m.footer as any).handleMouse(mouse("move", start + 1));
			// A mouse report from the terminal that lands off the label (the footer's own move events stop once the pointer leaves the row).
			expect(m.ui.pointerInput(`\x1b[<35;${start + 2};${24}M`), "inside: still hovered").toBe(false);
			expect(m.ui.pointerInput(`\x1b[<35;${end + 40};${24}M`), "outside: clears").toBe(true);
			expect(m.pointer).toHaveBeenLastCalledWith(false);
		}
		finally { m.stop(); }
	});

	it.each(orders)("has no bounds and opens nothing when the label is dropped by width, with %j (%s)", (agyOver) => {
		const m = mounted(agyOver, { working: 2, any: true });
		try {
			const narrow = stripTerminalSequences(m.footer.render(60)[1]);
			expect(narrow).not.toContain("agents");
			for (const x of [0, 10, 28, 40, 55]) (m.footer as any).handleMouse(mouse("click", x, "left"));
			expect(m.open).not.toHaveBeenCalled();
		}
		finally { m.stop(); }
	});
});

describe("pi-21.9 list", { timeout: 60000 }, () => {
	const owner = {}, at = new Date(2026, 11, 17, 21, 47, 3).getTime();
	const FILE_READER = { Role: "File Reader", TypeName: "research", Prompt: "Read extensions/README.md and report its first heading." };
	const VERSION_CHECKER = { Role: "Version Checker", TypeName: "research", Prompt: "Read package.json and report the version field." };
	const plainTheme = { fg: (role: string, text: string) => role === "dim" ? `<dim>${text}</dim>` : text } as any;
	const HINT = "↑↓ scroll · PgUp/PgDn page · Home/End · Esc/Enter close";
	/** Pi's overlay host as a stand-in: the list's factory is called with a TUI that counts redraws, and its promise settles when the list calls `done`. */
	function overlay(h: Harness) {
		const shown: { render(width: number): string[]; handleInput(data: string): void; dispose(): void; requests: ReturnType<typeof vi.fn>; options: any }[] = [];
		h.ctx.ui.custom = vi.fn((factory: any, options: any) => new Promise<void>(resolve => {
			const requests = vi.fn(), component = factory({ requestRender: requests }, plainTheme, {}, resolve);
			shown.push(Object.assign(component, { requests, options }));
		}));
		return { shown, current: () => shown.at(-1)!, opened: () => (h.ctx.ui.custom as any).mock.calls.length as number };
	}
	const command = (h: Harness) => h.commands.get("agents-agy")!;
	const KEYS = { up: "\x1b[A", down: "\x1b[B", pageUp: "\x1b[5~", pageDown: "\x1b[6~", home: "\x1b[H", end: "\x1b[F", esc: "\x1b", enter: "\r" };

	it("registers /agents-agy with its description", () => {
		const h = harness("normal", { acp: "" });
		expect(command(h).description).toBe("See AGY's subagents in this chat: names, statuses and tasks");
	});

	it("opens, newest first under the header, with each subagent's name, status, sent time and task, and the keys line last in dim", async () => {
		const h = harness("normal", { acp: "" }), host = overlay(h);
		await h.ready;
		h.subagents.sent("a", FILE_READER, at, owner, 0);
		h.subagents.sent("b", VERSION_CHECKER, at + 1000, owner, 0);
		const open = command(h).handler("", h.ctx);
		await vi.waitFor(() => expect(host.opened()).toBe(1));
		expect(host.current().options).toEqual({ overlay: true, overlayOptions: { width: "100%", maxHeight: "80%" } });
		expect(host.current().render(80)).toEqual([
			"AGY subagents · since this chat opened",
			"2. Version Checker (research) · Working",
			"   Sent 21:47:04",
			"   Read package.json and report the version field.",
			"1. File Reader (research) · Working",
			"   Sent 21:47:03",
			"   Read extensions/README.md and report its first heading.",
			`<dim>${HINT}</dim>`,
		]);
		host.current().handleInput(KEYS.esc);
		await open;
	});

	it("shows a subagent sent while it is open at the top, in view, and redraws a status that changes", async () => {
		const h = harness("normal", { acp: "" }), host = overlay(h);
		await h.ready;
		h.subagents.sent("a", FILE_READER, at, owner, 0);
		const open = command(h).handler("", h.ctx);
		await vi.waitFor(() => expect(host.opened()).toBe(1));
		const requests = host.current().requests;
		h.subagents.sent("b", VERSION_CHECKER, at + 1000, owner, 0);
		expect(requests).toHaveBeenCalledTimes(1);
		expect(host.current().render(80).slice(0, 3)).toEqual(["AGY subagents · since this chat opened", "2. Version Checker (research) · Working", "   Sent 21:47:04"]);
		h.subagents.turnEnded("finished", owner);
		expect(requests).toHaveBeenCalledTimes(2);
		expect(host.current().render(80).filter(l => /^\d+\. /.test(l))).toEqual(["2. Version Checker (research) · Finished", "1. File Reader (research) · Finished"]);
		host.current().handleInput(KEYS.enter);
		await open;
	});

	it("says there are none, in any chat model", async () => {
		const h = harness("normal", { acp: "" }), host = overlay(h);
		await h.ready;
		await h.select({ ...h.ctx.model, id: "claude-opus-5-5", provider: "anthropic" });
		const open = command(h).handler("", h.ctx);
		await vi.waitFor(() => expect(host.opened()).toBe(1));
		expect(host.current().render(80)).toEqual(["AGY subagents · since this chat opened", "No subagents since this chat opened.", `<dim>${HINT}</dim>`]);
		host.current().handleInput(KEYS.esc);
		await open;
	});

	it("keeps the list for another model, and a second command while it is open opens nothing new", async () => {
		const h = harness("normal", { acp: "" }), host = overlay(h);
		await h.ready;
		h.subagents.sent("a", FILE_READER, at, owner, 0);
		await h.select({ ...h.ctx.model, id: "claude-opus-5-5", provider: "anthropic" });
		const open = command(h).handler("", h.ctx);
		await vi.waitFor(() => expect(host.opened()).toBe(1));
		expect(host.current().render(80).join("\n")).toContain("1. File Reader (research) · Working");
		await command(h).handler("", h.ctx);
		expect(host.opened()).toBe(1);
		host.current().handleInput(KEYS.esc);
		await open;
	});

	it("scrolls with Up, Down, PageUp, PageDown, Home and End, and closes on Esc and on Enter, with the editor's draft untouched", async () => {
		const h = harness("normal", { acp: "" }), host = overlay(h);
		await h.ready;
		for (let i = 0; i < 12; i++) h.subagents.sent(`id${i}`, { Role: `R${i}`, Prompt: "task" }, at + i * 1000, owner, 0);
		h.editor.text = "Draft stays here";
		const rows = process.stdout.rows;
		(process.stdout as any).rows = 24;
		try {
			const open = command(h).handler("", h.ctx);
			await vi.waitFor(() => expect(host.opened()).toBe(1));
			const view = () => host.current().render(80);
			const first = () => view()[0];
			expect(view()).toHaveLength(19);
			expect(first()).toBe("AGY subagents · since this chat opened");
			host.current().handleInput(KEYS.down);
			expect(first()).toBe("12. R11 · Working");
			host.current().handleInput(KEYS.up);
			expect(first()).toBe("AGY subagents · since this chat opened");
			host.current().handleInput(KEYS.pageDown);
			expect(first()).not.toBe("AGY subagents · since this chat opened");
			const afterPage = first();
			host.current().handleInput(KEYS.end);
			expect(view().at(-2), "the oldest row's task, at the end").toBe("   task");
			expect(view().at(-1)).toBe(`<dim>${HINT}</dim>`);
			host.current().handleInput(KEYS.pageUp);
			expect(first()).not.toBe(afterPage);
			host.current().handleInput(KEYS.home);
			expect(first()).toBe("AGY subagents · since this chat opened");
			host.current().handleInput(KEYS.esc);
			await open;
			expect(h.editor.text).toBe("Draft stays here");
			const again = command(h).handler("", h.ctx);
			await vi.waitFor(() => expect(host.opened()).toBe(2));
			host.current().handleInput(KEYS.enter);
			await again;
		}
		finally { (process.stdout as any).rows = rows; }
	});

	it("opens on a click on the label in the real footer, and not on a click beside it", async () => {
		resetFooter();
		const h = harness("normal", { acp: "" }), host = overlay(h);
		try {
			await h.ready;
			h.subagents.sent("a", FILE_READER, at, owner, 0);
			h.subagents.sent("b", VERSION_CHECKER, at + 1000, owner, 0);
			const footer = usageFooter();
			const row = stripTerminalSequences(footer.render(120)[1]), col = visibleWidth(row.slice(0, row.indexOf("agents (2 working)")));
			const mouse = (type: string, x: number) => ({ type, button: "left", x, y: 1, width: 120, height: 2, screenX: x, screenY: 23 });
			(footer as any).handleMouse(mouse("click", col - 2));
			expect(host.opened()).toBe(0);
			(footer as any).handleMouse(mouse("press", col + 5));
			(footer as any).handleMouse(mouse("click", col + 5));
			await vi.waitFor(() => expect(host.opened()).toBe(1));
			expect(host.current().render(80)[1]).toBe("2. Version Checker (research) · Working");
			host.current().handleInput(KEYS.esc);
		}
		finally { resetFooter(); }
	});

	it("refuses while an AGY approval is open, with the notice and no overlay", async () => {
		let approve!: (v: "accept") => void, opened = false;
		const h = harness("normal", { acp: "", presentApproval: () => new Promise(resolve => { opened = true; approve = resolve as any; }) }), host = overlay(h);
		const turn = run(h, "[perm] go");
		await vi.waitFor(() => expect(opened).toBe(true), { timeout: 5000 });
		await command(h).handler("", h.ctx);
		expect(h.ctx.ui.notify).toHaveBeenCalledWith("Finish AGY's dialog before opening the subagent list.", "warning");
		expect(host.opened()).toBe(0);
		approve("accept");
		await turn;
	});

	it("refuses while an AGY question is open, with the notice and no overlay", async () => {
		let answer!: (v: any) => void, opened = false;
		const presentQuestion = vi.fn<FormPresenter>(() => new Promise(resolve => { opened = true; answer = resolve; }));
		const h = harness("normal", { acp: "", presentQuestion }), host = overlay(h);
		const turn = run(h, "[question-one] go");
		await vi.waitFor(() => expect(opened).toBe(true), { timeout: 5000 });
		await command(h).handler("", h.ctx);
		expect(h.ctx.ui.notify).toHaveBeenCalledWith("Finish AGY's dialog before opening the subagent list.", "warning");
		expect(host.opened()).toBe(0);
		answer({ kind: "pick", option: 2 });
		await turn;
	});

	it("lets an AGY approval open on top of the open list, which stays open beneath it", async () => {
		let approve!: (v: "accept") => void, opened = false;
		const h = harness("normal", { acp: "", presentApproval: () => new Promise(resolve => { opened = true; approve = resolve as any; }) }), host = overlay(h);
		await h.ready;
		h.subagents.sent("a", FILE_READER, at, owner, 0);
		let listClosed = false;
		const list = command(h).handler("", h.ctx).then(() => { listClosed = true; });
		await vi.waitFor(() => expect(host.opened()).toBe(1));
		const turn = run(h, "[perm] go");
		await vi.waitFor(() => expect(opened, "the approval's dialog opens while the list is open").toBe(true), { timeout: 5000 });
		expect(listClosed).toBe(false);
		approve("accept");
		await turn;
		expect(listClosed, "answering it leaves the list as it was").toBe(false);
		expect(host.current().render(80).join("\n")).toContain("1. File Reader (research)");
		host.current().handleInput(KEYS.esc);
		await list;
	});
});

describe("pi-21.9 row", { timeout: 40000 }, () => {
	const plain = { fg: (_role: string, text: string) => text } as any;
	const liveLines = (h: Harness) => (h.ctx.ui.setWidget as ReturnType<typeof vi.fn>).mock.calls.filter((c: any[]) => c[0] === "rbf-agy-activity").map((c: any[]) => c[1]?.[0]);
	const rowOf = (h: Harness) => {
		const call = (h.pi.registerEntryRenderer as ReturnType<typeof vi.fn>).mock.calls.find((c: any[]) => c[0] === AGY_ACP_ACTIVITY)!;
		const [entry] = recordsOf(h, AGY_ACP_ACTIVITY).filter(e => (e.data as any).name === "invoke_subagent");
		initTheme();
		return (call[1] as (e: any, o: { expanded: boolean }, t: any) => { render(width: number): string[] })(entry, { expanded: false }, plain).render(80);
	};

	it("names the subagent on the live line while it starts, and the saved row says sent with the name", async () => {
		const h = harness("normal", { acp: "" });
		const turn = run(h, "[subagent-hold] go");
		await waitWorking(h, 1);
		expect(liveLines(h)).toContain("Subagent · File Reader (research) · starting");
		releaseTurn(h);
		const { message } = await turn;
		await h.persist(message);
		await vi.waitFor(() => expect(recordsOf(h, AGY_ACP_ACTIVITY).some(e => (e.data as any).name === "invoke_subagent")).toBe(true));
		const row = rowOf(h);
		expect(row[0]).toMatch(/^AGY subagent · step \d+ · sent$/);
		expect(row[1]).toBe("  Subagent: File Reader (research)");
		expect(row.at(-1)).toBe("  Subagent outcome: unknown");
	});

	it("says `waiting for approval` on the live line while AGY holds the subagent call for Tom", async () => {
		const h = harness("normal", { acp: "" });
		const turn = run(h, "[subagent-pending] go");
		await vi.waitFor(() => expect(liveLines(h)).toContain("Subagent · File Reader (research) · waiting for approval"), { timeout: 5000 });
		releaseTurn(h);
		await turn;
	});
});

describe("pi-79 leaving an AGY chat after an unconfirmed stop", { timeout: 40000 }, () => {
	const SEALED_REFUSAL = "AGY stop could not be verified. Commands it started may still be running. Your message was not sent. Restart Pi to use AGY, or switch to another model.";
	const SEALED_WIDGET = ["Earlier AGY work", AGY_COPY.stopUnknown, "Restart Pi to use AGY again."];

	it("A79-1: unconfirmed stop keeps seal.owner, shows 3-line widget, refuses S3/S4 with stopUnknownRefusal, and lets leaveChat return {}", async () => {
		const seal: AgyRetirementSeal = {};
		const h = harness("normal", { seal, acp: "hold-pipe" });
		const first = await run(h, "[oversize] go");
		expect(first.message.stopReason).toBe("error");
		await h.persist(first.message);
		expect(seal.owner).toBeDefined();
		expect(stopWidget(h)).toEqual(SEALED_WIDGET);

		const promptsBefore = received(h, "session/prompt").length;
		const deadSend = await run(h, "Try again in dead chat");
		expect(deadSend.message.stopReason).toBe("error");
		expect(shown(deadSend.message)).toBe(SEALED_REFUSAL);
		expect(received(h, "session/prompt")).toHaveLength(promptsBefore);

		expect(await h.emit("session_before_switch", { reason: "new" })).toEqual({});
		expect(await h.emit("session_before_fork")).toEqual({});

		h.entries.splice(0);
		h.ctx.sessionManager.getSessionId = () => h.root + "-reused-new";
		await h.emit("session_start");
		expect(seal.owner).toBeDefined();
		expect(stopWidget(h)).toEqual(SEALED_WIDGET);
		const reusedSend = await run(h, "Try in same-factory new session");
		expect(shown(reusedSend.message)).toBe(SEALED_REFUSAL);

		const next = harness("normal", { seal, acp: "" });
		await next.ready;
		expect(stopWidget(next)).toEqual(SEALED_WIDGET);
		const freshSend = await run(next, "Try in fresh session");
		expect(freshSend.message.stopReason).toBe("error");
		expect(shown(freshSend.message)).toBe(SEALED_REFUSAL);
		expect(next.logs()).toEqual([]);
	});

	it("A79-1: startup abort (!a.live()) with incomplete retirement sets 3-line widget and throws stopUnknownRefusal", async () => {
		const seal: AgyRetirementSeal = {};
		const h = harness("normal", { seal, acp: "hold-pipe" });
		const realOpen = AcpOwner.open;
		const openSpy = vi.spyOn(AcpOwner, "open").mockImplementation(async (opts: any) => {
			const opened = await realOpen.call(AcpOwner, opts);
			h.ctx.sessionManager.getSessionId = () => h.root + "-moved-mid-start";
			return opened;
		});
		try {
			const res = await run(h, "Start then move");
			expect(res.message.stopReason).toBe("error");
			expect(shown(res.message)).toBe(SEALED_REFUSAL);
			expect(seal.owner).toBeDefined();
			expect(stopWidget(h)).toEqual(SEALED_WIDGET);
		}
		finally { openSpy.mockRestore(); }
	});

	it("A79-2: live prompting AGY keeps AGY_COPY.busy, clean retirement keeps AGY_COPY.ended, and close() rejection never throws from leaveChat", async () => {
		const h = harness("normal", { acp: "" });
		const live = run(h, "[hold] go");
		await vi.waitFor(() => expect(h.logs().some(x => x.out?.params?.update?.sessionUpdate === "user_message_chunk")).toBe(true));
		const concurrent = await run(h, "Concurrent while prompting");
		expect(shown(concurrent.message)).toBe(AGY_COPY.busy);
		releaseTurn(h);
		const finished = await live;
		await h.persist(finished.message);

		const h2 = harness("normal", { acp: "" });
		const oversize = await run(h2, "[oversize] go");
		await h2.persist(oversize.message);
		const afterClean = await run(h2, "After clean retire");
		expect(shown(afterClean.message)).toBe(AGY_COPY.ended);

		const h3 = harness("normal", { acp: "" });
		await finishedTurn(h3, "Live before reject");
		const closeSpy = vi.spyOn(AcpOwner.prototype, "close").mockRejectedValueOnce(new Error("boom"));
		try {
			expect(await h3.emit("session_before_switch", { reason: "new" })).toEqual({});
		}
		finally {
			closeSpy.mockRestore();
			await h3.close();
		}
	});

	it("A79-2: pending AcpOwner.open() neither flashes the sealed widget on model_select nor reports stopUnknownRefusal on a concurrent call", async () => {
		const h = harness("normal", { acp: "" });
		let releaseOpen!: () => void;
		const openPaused = new Promise<void>(r => { releaseOpen = r; });
		let enteredOpen!: () => void;
		const openEntered = new Promise<void>(r => { enteredOpen = r; });
		const realOpen = AcpOwner.open;
		const openSpy = vi.spyOn(AcpOwner, "open").mockImplementation(async (opts: any) => {
			enteredOpen();
			await openPaused;
			return realOpen.call(AcpOwner, opts);
		});
		try {
			const starting = run(h, "First while starting");
			await openEntered;
			await h.emit("model_select", { model: h.ctx.model });
			expect(stopWidget(h)).toBeUndefined();
			const concurrentStarting = await h.registration.streamSimple(h.ctx.model, { systemPrompt: "", messages: [{ role: "user", content: [{ type: "text", text: "Concurrent while starting" }], timestamp: Date.now() }] }, { reasoning: "high" }).result();
			expect(shown(concurrentStarting)).toBe(AGY_COPY.busy);
			releaseOpen();
			const done = await starting;
			expect(done.message.stopReason).toBe("stop");
		}
		finally {
			releaseOpen();
			openSpy.mockRestore();
			await h.close();
		}
	});

	it("A79-2: pending clean AcpOwner.close() neither flashes the sealed widget on model_select nor reports stopUnknownRefusal on a concurrent call", async () => {
		const seal: AgyRetirementSeal = {};
		const h = harness("normal", { seal, acp: "" });
		let releaseClose!: () => void;
		const closePaused = new Promise<void>(r => { releaseClose = r; });
		let enteredClose!: () => void;
		const closeEntered = new Promise<void>(r => { enteredClose = r; });
		const realClose = AcpOwner.prototype.close;
		const closeSpy = vi.spyOn(AcpOwner.prototype, "close").mockImplementation(async function (this: AcpOwner) {
			const closing = realClose.call(this);
			enteredClose();
			await closePaused;
			return closing;
		});
		try {
			const retiring = run(h, "[oversize] go");
			await closeEntered;
			await h.emit("model_select", { model: h.ctx.model });
			expect(stopWidget(h)).not.toEqual(SEALED_WIDGET);
			const concurrentClosing = await h.registration.streamSimple(h.ctx.model, { systemPrompt: "", messages: [{ role: "user", content: [{ type: "text", text: "Concurrent while closing" }], timestamp: Date.now() }] }, { reasoning: "high" }).result();
			expect(shown(concurrentClosing)).toBe(AGY_COPY.busy);
			releaseClose();
			const done = await retiring;
			expect(done.message.stopReason).toBe("error");
			expect(seal.owner).toBeUndefined();
			expect(stopWidget(h)).not.toEqual(SEALED_WIDGET);
		}
		finally {
			releaseClose();
			closeSpy.mockRestore();
			await h.close();
		}
	});
});
