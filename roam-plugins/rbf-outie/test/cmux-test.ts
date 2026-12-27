import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { chrome } from "./eyes.ts";
import { assert, BOX, FIXTURES, fresh, PANE, pane, post, scenario, shows, SKILLS } from "./outie.ts";

const CMUX_PANE = join(SKILLS, "cmux-agent-pane/scripts/pane.py");
const STAND_IN = join(FIXTURES, "media/cmux-stand-in");
const TERMINAL = "22222222-2222-4222-8222-222222222222";
const PLUGIN = ".config/pi/plugins/rbf-outie/roam-cmux";
/** What cmux gives each program in one of its terminals. */
const inCmux = (root: string) => ({ CMUX_BUNDLED_CLI_PATH: STAND_IN, STAND_IN: join(root, "asked"), CMUX_SURFACE_ID: TERMINAL, CMUX_WORKSPACE_ID: "11111111-1111-4111-8111-111111111111" });

/** An agent in a cmux terminal, with a home of its own. `prepare` puts into that home what Roam and the plugin would. */
function terminal(prepare: (home: string) => void = () => {}, within: (home: string) => readonly string[] = () => []) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "cmux-")));
	const home = join(root, "home");
	mkdirSync(home);
	prepare(home);
	const env = { PATH: `${dirname(process.env.OUTIE_PYTHON!)}:${process.env.PATH}`, HOME: home, TMPDIR: root, CM126_DIR: join(root, "posts"), LANG: "en_US.UTF-8", ...inCmux(root) };
	const [program, ...before] = [...within(home), process.env.OUTIE_PYTHON!];
	return {
		// Don't block here: Roam runs in this process, and has to answer meanwhile.
		run: (script: string, ...words: string[]) =>
			new Promise<{ code: number; out: string; err: string }>((ended) =>
				execFile(program!, [...before, "-B", "-I", script, ...words], { env, cwd: FIXTURES, timeout: 120_000 }, (error, out, err) => ended({ code: error === null ? 0 : Number(error.code), out, err })),
			),
		/** Did cmux hear a question, and is there a post? */
		touched: () => existsSync(join(root, "asked.log")) || (existsSync(join(root, "posts")) && readdirSync(join(root, "posts"), { recursive: true }).length > 0),
	};
}
const withPlugin = (home: string) => {
	mkdirSync(join(home, PLUGIN, ".."), { recursive: true });
	cpSync(join(homedir(), PLUGIN), join(home, PLUGIN));
};
/** The note by which `roam-cmux` finds a running Roam. */
const withRoam = (home: string, note: string) => {
	withPlugin(home);
	mkdirSync(join(home, ".local/state/rbf-outie"), { recursive: true });
	writeFileSync(join(home, ".local/state/rbf-outie/1.json"), note);
};

scenario("19 cmux", async (t) => {
	// Without this, "cmux heard nothing" below could mean a stand-in that writes nothing down.
	const inTerminal = terminal();
	assert.ok((await inTerminal.run(CMUX_PANE, "whoami")).out.includes(TERMINAL), "in a cmux terminal, the skill for cmux finds its pane");
	assert.ok(inTerminal.touched(), "and cmux heard it");

	const roam = await fresh();
	const notes = join(homedir(), ".local/state/rbf-outie");
	const running = readFileSync(join(notes, readdirSync(notes).find((name) => name.endsWith(".json"))!), "utf8");
	for (const [how, prepare, says] of [
		["without the plugin", () => {}, /^outie\.py: the outie plugin isn't installed in Pi Roam\n$/],
		["with the plugin and no Roam", withPlugin, /^outie\.py: this isn't a Pi Roam chat/],
		["beside a Roam whose chats aren't this terminal", (home: string) => withRoam(home, running), /^outie\.py: this isn't a Pi Roam chat/],
	] as const) {
		const agent = terminal(prepare);
		for (const words of [["whoami"], ["page", "--call", "Hello", "--part", "a", "--view", "b", "--agent", "agy", "--turn", "1"], ["show", "file:///nowhere.html", "--agent", "agy", "--turn", "1"], ["clear", "--agent", "agy", "--turn", "1"]]) {
			const at = Date.now();
			const { code, out, err } = await agent.run(PANE, ...words);
			assert.ok(Date.now() - at < 4000, `${how}, ${words[0]} hears its no, and doesn't wait for one`);
			assert.equal(code, 1, `${how}, ${words[0]} fails`);
			assert.equal(out, "");
			assert.match(err, says, `${how}, ${words[0]} says why`);
		}
		assert.ok(!agent.touched(), `${how}, cmux heard nothing, and there is no post`);
	}

	// An agent's sandbox can keep its commands from the plugin's folder, from the note, or from Roam alone. None of them is "not installed" or "no chat".
	for (const rule of ['(deny file-read* (subpath "HOME/.config"))', '(deny file-read-data (subpath "HOME/.config"))', '(deny file-read* (subpath "HOME/.local/state"))', "(deny network*)"]) {
		const boxed = terminal((home) => withRoam(home, running), (home) => ["/usr/bin/sandbox-exec", "-p", `(version 1)(allow default)${rule.replace("HOME", home)}`]);
		const { code, err } = await boxed.run(PANE, "whoami");
		assert.equal(code, 1, rule);
		assert.equal(err, "outie.py: this command runs in a sandbox that keeps it from Pi Roam\n", rule);
	}

	// A Roam started from a cmux terminal hands that terminal's ids to its agents. Their posts go to Roam.
	Object.assign(process.env, inCmux(tmpdir()));
	const s = await roam.session();
	const w = await chrome(s);
	try {
		assert.ok(await w.wait(BOX, 15_000), "the chat opens");
		await post(s);
		await shows(w, 1);
		for (const words of [["record", "--all"], ["history", "sync"]]) {
			const said = await pane(s, words);
			assert.equal(said.code, 1);
			assert.match(said.err, new RegExp(`^outie\\.py: \`${words[0]}\` doesn't work in Pi Roam yet`));
		}
		for (const first of [["--cmux", STAND_IN], [`--cmux=${STAND_IN}`]]) {
			const said = await pane(s, [...first, "whoami"]);
			assert.equal(said.code, 1);
			assert.match(said.err, /^outie\.py: name the command first/);
		}
		assert.ok(!existsSync(join(tmpdir(), "asked.log")), "cmux heard nothing of it");
	} finally {
		await w.close();
	}

	// A Roam that hangs takes the question and never answers.
	const hung = createServer(() => {});
	await new Promise<void>((up) => hung.listen(0, "127.0.0.1", up));
	const agent = terminal((home) => withRoam(home, JSON.stringify({ pid: process.pid, url: `http://127.0.0.1:${(hung.address() as AddressInfo).port}/k/` })));
	const at = Date.now();
	const { code, err } = await agent.run(PANE, "whoami");
	const waited = Date.now() - at;
	hung.close();
	t.diagnostic(`beside a Roam that hangs, a command took ${waited} ms`);
	assert.ok(waited > 4000 && waited < 9000, `it gives up after 5 s: ${waited} ms`);
	assert.equal(code, 1);
	assert.match(err, /^outie\.py: this isn't a Pi Roam chat/);
});
