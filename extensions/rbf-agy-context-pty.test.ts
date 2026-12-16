import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MIN_PI_VERSION, parseVersion, versionAtLeast } from "./lib/agy-native.js";
import { replayScreen } from "./test-support/rbf-pty-screen.js";

const ROOT = resolve(import.meta.dirname, "..");
const PI = process.env.RBF_PI_BIN ?? join(ROOT, "node_modules", ".bin", "pi");
const piVersion = existsSync(PI) ? parseVersion(spawnSync(PI, ["--version"], { encoding: "utf8" }).stdout) : null;
const piOk = !!piVersion && versionAtLeast(piVersion, parseVersion(MIN_PI_VERSION)!), pythonOk = spawnSync("python3", ["--version"]).status === 0;
const READY = piOk && pythonOk;
if (!piOk) console.info(`pi-21.12 terminal test skipped: ${PI} is ${piVersion ? piVersion.join(".") : "missing or has no version"}, below ${MIN_PI_VERSION}. Set RBF_PI_BIN to a newer Pi.`);
else if (!pythonOk) console.info("pi-21.12 terminal test skipped: python3 is not available.");
const submit = (paste: string) => [{ paste }, { key: "enter" }];
const lines = (file: string) => readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));

function runDriver(plan: object, timeoutMs: number): Promise<{ status: number | null; stdout: string; stderr: string }> {
	return new Promise(done => {
		const child = spawn("python3", [join(ROOT, "extensions/test-support/rbf-row-gate-drive.py")], { stdio: ["pipe", "pipe", "pipe"] });
		let stdout = "", stderr = "";
		const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
		child.stdout.on("data", d => { stdout += d; });
		child.stderr.on("data", d => { stderr += d; });
		child.on("close", status => { clearTimeout(timer); done({ status, stdout, stderr }); });
		child.stdin.end(JSON.stringify(plan));
	});
}

function profile() {
	const base = process.env.PI214_TEST_ROOT;
	if (!base) throw new Error("Resolved test root required");
	mkdirSync(base, { recursive: true });
	const root = mkdtempSync(join(base, "context-pty-")), agent = join(root, "agent"), home = join(root, "home"), sessions = join(root, "sessions"), cwd = join(root, "workspace");
	for (const dir of [agent, home, sessions, cwd]) mkdirSync(dir);
	writeFileSync(join(agent, "settings.json"), JSON.stringify({ defaultThinkingLevel: "low", theme: "dark" }));
	const run = async (label: string, steps: any[], opts: { session?: string; cols?: number } = {}) => {
		const cols = opts.cols ?? 120, rows = 38, out = join(root, label + ".raw");
		const plan = {
			cwd, out, steps, cols, rows, timeout: 40,
			argv: [PI, "--no-extensions", "--no-mcp", "--no-skills", "--no-context-files", "--no-prompt-templates", "--no-builtin-tools", "-e", join(ROOT, "extensions/test-support/rbf-agy-acp-host-extension.ts"), "-e", join(ROOT, "extensions/rbf-status-line.ts"), "--session-dir", sessions, ...(opts.session ? ["--session", opts.session] : []), "--tui-mode", "fullscreen"],
			env: { PI_CODING_AGENT_DIR: agent, HOME: home, PI_TELEMETRY: "0", PI213_OFFLINE_ROOT: root, PI214_OFFLINE_ROOT: root, PI213_ACP_MODE: "context-counts" },
		};
		writeFileSync(join(root, label + ".plan.json"), JSON.stringify(plan, null, 2));
		const result = await runDriver(plan, 70000);
		expect(result.status, root + " " + result.stderr).toBe(0);
		const marks = JSON.parse(result.stdout), raw = readFileSync(out);
		const screenAt = (mark: string) => replayScreen(raw.subarray(0, marks[mark]), cols, rows).lines;
		const rowAt = (mark: string) => screenAt(mark).find(line => line.includes("AGY context:")) ?? "";
		return { rowAt, screenAt };
	};
	const sessionFile = () => {
		const holding = readdirSync(sessions).filter(x => x.endsWith(".jsonl")).map(x => join(sessions, x)).filter(f => readFileSync(f, "utf8").includes("rbf-agy-acp-completion/v1"));
		expect(holding, "exactly one saved session holds the completion").toHaveLength(1);
		return holding[0];
	};
	const file = (name: string) => existsSync(join(root, name)) ? lines(join(root, name)) : [];
	return { root, run, sessionFile, acp: () => file("acp.jsonl"), launches: () => file("launches.jsonl") };
}

describe.skipIf(!READY)("pi-21.12 AGY context count in an actual Pi", { timeout: 180000 }, () => {
	it("shows unknown, then AGY's count after a message, then the turn's saved count when the chat is reopened", async () => {
		const p = profile();
		// Start Pi once first: a new profile has no model list, so the first start asks `agy models` and stores the answer, and only the next start offers it.
		await p.run("warm-up", [{ wait: "ACP_READY_startup" }, { sleep: 4 }]);
		const first = await p.run("first", [
			{ wait: "ACP_READY_startup" }, { sleep: 1 }, ...submit("/model agy-harness/gemini-3.8-flash"), { sleep: 1.5 }, { snapshot: "before" },
			...submit("Hello there."), { wait: "ACP_SAVED_C1_R0" },
			{ writeFixtureFile: { path: join(p.root, "after-turn"), text: "" } }, { sleep: 1 }, { snapshot: "after" },
			...submit("/quit"), { waitExit: 5 },
		]);
		const before = first.rowAt("before"), after = first.rowAt("after");
		expect(before).toMatch(/AGY context: unknown {2,}gemini-3\.8-flash • low$/);
		expect(after).toMatch(/AGY context: 32k\/1\.0M {2,}gemini-3\.8-flash • low$/);
		expect(after).toMatch(/^💬 .*\| AGY context: 32k\/1\.0M/);
		const file = p.sessionFile(), completion = lines(file).find(e => e.customType === "rbf-agy-acp-completion/v1");
		expect(completion.data.context).toEqual({ used: 31000, size: 1048576 });

		const reopened = await p.run("reopen", [{ wait: "ACP_READY_startup" }, { sleep: 1.5 }, { snapshot: "reopened" }, ...submit("/quit"), { waitExit: 5 }], { session: file });
		expect(reopened.rowAt("reopened")).toMatch(/AGY context: 31k\/1\.0M {2,}gemini-3\.8-flash • low$/);

		expect(p.launches().length).toBeGreaterThan(0);
		for (const launch of p.launches()) expect(["acp", "models"]).toContain(launch.args?.[0]);
		expect(p.launches().some(l => l.args?.[0] === "acp")).toBe(true);
		expect(p.acp().filter(r => r.in?.method === "session/prompt").map(r => r.in.params.prompt[0].text)).toEqual(["Hello there."]);
	});
});
