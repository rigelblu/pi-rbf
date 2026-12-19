// pi-21.11 (A21.11-7): real Pi with rbf-agy, rbf-codex and rbf-rewind loaded, in both orders and after two `/reload`s. `/compact` goes to Pi's own route for a model that is neither,
// to Codex's for a Codex model, and to the fake `agy acp` (never AGY) for an AGY model; `/rewind` still opens its list. Run once per Pi version: the repo's own, then RBF_PI_BIN.
// The AGY case needs Pi 1.4.0 or newer (MIN_PI_VERSION), so it skips on the repo's Pi 0.85.1.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MIN_PI_VERSION, parseVersion, versionAtLeast } from "./lib/agy-native.js";

const ROOT = resolve(import.meta.dirname, "..");
const PI = process.env.RBF_PI_BIN ?? join(ROOT, "node_modules", ".bin", "pi");
const DRIVER = join(import.meta.dirname, "test-support", "rbf-row-gate-drive.py");
const AGY_HOST = join(import.meta.dirname, "test-support", "rbf-agy-compact-host-extension.ts");
/** The host the AGY case loads: it needs the catalogue refresh `PI_OFFLINE` would skip, so its offline guard (which blocks every provider but the fakes) stands in for `PI_OFFLINE`. */
const AGY_GUARDED_HOST = join(import.meta.dirname, "test-support", "rbf-agy-acp-host-extension.ts");
const CODEX = join(import.meta.dirname, "test-support", "rbf-row-gate-codex.ts");
const REWIND = join(import.meta.dirname, "rbf-rewind.ts");
const RELOAD_PROBE = join(import.meta.dirname, "test-support", "rbf-reload-probe.ts");
const ansi = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Za-z0-9]|\x1b[=>]|\r/g;
const piVersion = existsSync(PI) ? parseVersion(spawnSync(PI, ["--version"], { encoding: "utf8" }).stdout) : null;
const pythonOk = spawnSync("python3", ["--version"]).status === 0;
const piOk = !!piVersion && pythonOk, agyOk = piOk && versionAtLeast(piVersion!, parseVersion(MIN_PI_VERSION)!);
if (!agyOk) console.info(`pi-21.11 AGY terminal case skipped: ${PI} is ${piVersion ? piVersion.join(".") : "missing"}, below ${MIN_PI_VERSION}. Set RBF_PI_BIN to a newer Pi.`);
const jsonl = (file: string) => existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : [];
/** Pi 1.9.1 drops keys typed in the first second after its startup line. */
const SETTLE = 2;
const submit = (paste: string) => [{ paste }, { key: "enter" }];
/** Both load orders: what goes first goes under the editor's other wrappers. */
const ORDERS = { "AGY first": (host: string) => [host, CODEX, REWIND], "AGY last": (host: string) => [REWIND, CODEX, host] } as const;
/** `/reload` `n` times, each waited for through the probe's receipt (a Pi that notifies from `session_start` on a reload is not one to count on). */
const reloads = (receipt: string, n: number) => Array.from({ length: n }, (_, i) => [...submit("/reload"), agyOk ? { wait: "Reloaded keybindings", count: i + 1 } : { reloadReady: { path: receipt, loads: i + 2 } }, { sleep: 0.5 }]).flat();

function drive(plan: object, timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string }> {
	return new Promise((done, fail) => {
		const child = spawn("python3", [DRIVER], { stdio: ["pipe", "pipe", "pipe"] });
		let stdout = "", stderr = "";
		const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
		child.stdout.setEncoding("utf8").on("data", d => { stdout += d; });
		child.stderr.setEncoding("utf8").on("data", d => { stderr += d; });
		child.on("error", fail);
		child.on("close", code => { clearTimeout(timer); done({ code, stdout, stderr }); });
		child.stdin.end(JSON.stringify(plan));
	});
}
function profile(label: string) {
	const base = process.env.PI214_TEST_ROOT;
	if (!base) throw new Error("Resolved test root required");
	mkdirSync(base, { recursive: true });
	const root = mkdtempSync(join(base, `compact-pty-${label.replace(/\W+/g, "-")}-`)), agent = join(root, "agent"), home = join(root, "home"), sessions = join(root, "sessions"), cwd = join(root, "workspace");
	for (const dir of [agent, home, sessions, cwd]) mkdirSync(dir);
	// lastChangelogVersion and radiusIntroShown are what Pi 1.9.1 writes after a first start: without them it opens a sign-in dialog that eats the keys.
	writeFileSync(join(agent, "settings.json"), JSON.stringify({ defaultThinkingLevel: "low", theme: "dark", lastChangelogVersion: "1.9.1", radiusIntroShown: true }));
	const run = async (name: string, extensions: readonly string[], model: string | undefined, steps: any[], codexScenario: object = {}) => {
		const out = join(root, name + ".raw"), codexLog = join(root, "codex.jsonl");
		const plan = {
			cwd, out, steps, cols: 120, rows: 38, timeout: 60,
			argv: [PI, "--no-extensions", ...(agyOk ? ["--no-mcp"] : []), "--no-skills", "--no-themes", "--no-context-files", "--no-prompt-templates", ...[...extensions, ...(agyOk ? [] : [RELOAD_PROBE])].flatMap(e => ["-e", e]), "--session-dir", sessions, "--model", model ?? "openai/gpt-5.6-luna", ...(agyOk ? ["--tui-mode", "fullscreen"] : [])],
			env: { PI_CODING_AGENT_DIR: agent, HOME: home, PI_TELEMETRY: "0", ...(extensions.includes(AGY_GUARDED_HOST) ? {} : { PI_SKIP_VERSION_CHECK: "1", PI_OFFLINE: "1" }), OPENAI_API_KEY: "offline-test-key", PI213_OFFLINE_ROOT: root, PI214_OFFLINE_ROOT: root, PI213_ACP_MODE: "context-counts", PI_RELOAD_PROBE_RECEIPT: join(root, name + ".reload.json"), RBF_FAKE_LOG: codexLog, RBF_FAKE_SCENARIO: JSON.stringify(codexScenario) },
		};
		writeFileSync(join(root, name + ".plan.json"), JSON.stringify(plan, null, 2));
		const result = await drive(plan, 110_000);
		if (result.code !== 0) throw new Error(`Pi PTY ${name} failed: ${result.stderr || result.code} (kept ${root})`);
		return { raw: readFileSync(out, "utf8").replace(ansi, "") };
	};
	const sessionRecords = () => readdirSync(sessions).filter(x => x.endsWith(".jsonl")).flatMap(x => jsonl(join(sessions, x)));
	return { root, run, receipt: (name: string) => join(root, name + ".reload.json"), sessionRecords, acp: () => jsonl(join(root, "acp.jsonl")), codex: () => jsonl(join(root, "codex.jsonl")) };
}

describe.skipIf(!piOk)("pi-21.11 /compact with rbf-agy, rbf-codex and rbf-rewind loaded", { timeout: 200_000 }, () => {
	for (const [order, loaded] of Object.entries(ORDERS)) {
		const extensions = loaded(AGY_HOST), guarded = loaded(AGY_GUARDED_HOST);
		it(`${order}: a model that is neither AGY nor Codex takes Pi's own /compact, after two /reloads`, async () => {
			const p = profile("native-" + order);
			const { raw } = await p.run("native", extensions, "openai/gpt-5.6-luna", [
				{ wait: "ACP_READY_startup" }, { sleep: SETTLE }, ...reloads(p.receipt("native"), 2), ...submit("/compact"), { wait: "Nothing to compact \\(session too small\\)" }, { sleep: 0.5 }, ...submit("/quit"),
			]);
			expect(raw).toContain("Compaction failed: Nothing to compact (session too small)");
			expect(raw).not.toContain("Compacting AGY context"); expect(raw).not.toContain("Codex context compacted");
			expect(p.acp().filter(r => r.in?.method === "session/prompt")).toEqual([]); expect(p.codex().filter(r => r.method === "thread/compact/start")).toEqual([]);
		}, 150_000);

		it(`${order}: a Codex model takes Codex's /compact, after two /reloads, and /rewind still opens its list`, async () => {
			const p = profile("codex-" + order);
			const { raw } = await p.run("codex", extensions, "codex-harness/codex", [
				{ wait: "ACP_READY_startup" }, { sleep: SETTLE }, ...submit("Reply exactly FAKE_OK."), { waitSessionTurns: { dir: join(p.root, "sessions"), count: 1 } }, { sleep: 0.8 },
				...reloads(p.receipt("codex"), 2), ...submit("/compact"), { wait: "Codex context compacted" }, { sleep: 0.5 },
				...submit("/rewind"), { wait: "Session Tree" }, { key: "escape" }, { sleep: 0.5 }, ...submit("/quit"),
			], { resumeTurns: [{ id: "turn-fake-1", status: "completed" }] });
			expect(raw).toContain("Codex context compacted"); expect(raw).toContain("Session Tree");
			expect(raw).not.toContain("Compacting AGY context");
			expect(p.codex().filter(r => r.method === "thread/compact/start")).toHaveLength(1); expect(p.acp().filter(r => r.in?.method === "session/prompt")).toEqual([]);
		}, 150_000);

		it.skipIf(!agyOk)(`${order}: an AGY model sends one /compact to the fake, after two /reloads, and /rewind still opens its list`, async () => {
			const p = profile("agy-" + order);
			// A new profile has no model list: the first start asks `agy models` and stores the answer, and only the next start offers it.
			await p.run("warm-up", guarded, undefined, [{ wait: "ACP_READY_startup" }, { sleep: 4 }, ...submit("/quit"), { waitExit: 5 }]);
			const { raw } = await p.run("agy", guarded, undefined, [
				{ wait: "ACP_READY_startup" }, { sleep: 1 }, ...submit("/model agy-harness/gemini-3.8-flash"), { sleep: 1.5 },
				...submit("Hello there."), { wait: "ACP_SAVED_C1_R0" }, { sleep: 1 },
				...reloads(p.receipt("agy"), 2), ...submit("/compact"), { wait: "AGY context compacted\\." }, { sleep: 0.5 },
				...submit("/rewind"), { wait: "Session Tree" }, { key: "escape" }, { sleep: 0.5 }, ...submit("/quit"), { waitExit: 5 },
			]);
			expect(raw).toContain("AGY context compacted. Its new size shows after your next message."); expect(raw).toContain("Session Tree");
			expect(p.acp().filter(r => r.in?.method === "session/prompt").map(r => r.in.params.prompt[0].text)).toEqual(["Hello there.", "/compact"]);
			expect(p.sessionRecords().filter(e => e.customType === "pi-rbf-agy-compaction/v1")).toHaveLength(1);
			expect(p.sessionRecords().filter(e => e.type === "compaction"), "Pi's own compaction entry is never written").toEqual([]);
			expect(p.codex().filter(r => r.method === "thread/compact/start")).toEqual([]);
		}, 180_000);
	}
});
