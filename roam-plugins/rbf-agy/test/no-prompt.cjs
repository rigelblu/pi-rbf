// Runs the real `agy acp` for a test, and lets only calls through that can't make AGY work: `no-prompt.cjs <agy> <home>`.
const { spawn } = require("node:child_process");
const { appendFileSync } = require("node:fs");
const { createInterface } = require("node:readline");

const PASS = ["initialize", "session/new", "session/resume", "session/set_config_option", "session/close"];
const [, , agy, home] = process.argv;
const log = (words) => appendFileSync(`${process.cwd()}/real.log`, `${words}\n`);
const child = spawn(agy, ["acp"], { stdio: ["pipe", "inherit", "inherit"], env: { ...process.env, HOME: home } });
log(`pid ${child.pid}`);
child.on("exit", (code) => process.exit(code ?? 1));
child.stdin.on("error", () => {});
process.on("SIGTERM", () => child.kill());

const lines = createInterface({ input: process.stdin });
let blocked = false;
lines.on("line", (line) => {
	if (blocked) return;
	let call;
	try {
		call = JSON.parse(line);
	} catch {}
	const method = Array.isArray(call) ? undefined : call?.method;
	if (!PASS.includes(method)) {
		blocked = true;
		log(`blocked ${method}`);
		return child.kill("SIGKILL");
	}
	const { sessionId, configId, value } = call.params ?? {};
	log([method, sessionId, configId, value].filter(Boolean).join(" "));
	// The parsed call, not the line: AGY must not read it another way than this did.
	child.stdin.write(`${JSON.stringify(call)}\n`);
});
lines.on("close", () => child.stdin.end());
