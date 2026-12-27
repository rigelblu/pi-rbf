import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { callAnswer, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { ask, ASKABLE, openTerminal, told } from "./helpers-a.ts";
import { chrome, type Eyes, webkit } from "./eyes.ts";
import { assert, BOX, clickOn, FIXTURES, inBoth, PANE, pause, run, scenario, SHOWN, shows, type Session } from "./outie.ts";

const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/** A script in `folder` that shows a page saying `words`, as an agent's `pane.py show` does. What it heard is in `said`. */
function poster(folder: string, name: string, words: string, env: Readonly<Record<string, string>> = {}): { script: string; said: string } {
	const page = join(folder, `${name}.html`);
	const script = join(folder, name);
	const said = `${script}.said`;
	writeFileSync(page, `<p id="who">${words}</p>`);
	// Point CM126_CMUX at nothing: the skill stops when Roam doesn't answer, and if that broke, no test may reach your cmux.
	const set = Object.entries({ CM126_DIR: process.env.CM126_DIR!, CM126_CMUX: "/usr/bin/false", ...env }).map(([key, value]) => `export ${key}=${quoted(value)}`);
	const show = [process.env.OUTIE_PYTHON!, "-B", "-I", PANE, "show", `file://${page}`, "--agent", "agy", "--turn", "1"].map(quoted).join(" ");
	writeFileSync(script, `${set.join("\n")}\n${show} >${quoted(said)}.new 2>&1\nmv ${quoted(said)}.new ${quoted(said)}\n`);
	return { script, said };
}
const heard = async (file: string): Promise<string> => {
	for (let i = 0; i < 200 && !existsSync(file); i++) await pause(100);
	assert.ok(existsSync(file), `the agent's command ends: ${file}`);
	return readFileSync(file, "utf8");
};

/** The post saying `words` shows beside `right`'s chat, and nothing beside `other`'s. */
async function beside(what: string, right: Eyes, other: Eyes, words: string): Promise<void> {
	await shows(right, 1);
	await told(right, `${what}: the post shows beside its chat`, `document.querySelector("#who")?.textContent === ${JSON.stringify(words)}`);
	assert.equal(await other.wait(SHOWN, 1500), false, `${right.engine}: ${what}: and not beside a second chat`);
}

/** Opens a Roam terminal beside the chat, and runs `name` there by typing it: it's in the terminal's own folder. */
async function typed(w: Eyes, s: Session, name: string): Promise<void> {
	await openTerminal(w);
	for (const letter of `sh ${name}`) await w.key(letter);
	await w.key("Enter");
}

scenario("18 agents", (t) =>
	inBoth(t, async ({ engine, roam, saw }) => {
		const eyes = engine === "Chrome" ? chrome : webkit;
		const open: Eyes[] = [];
		const stops: string[] = [];
		/** Two new chats, each in a window of its own. */
		const pair = async (more: { other?: boolean } = {}) => {
			const [a, b] = [await roam.session(more), await roam.session()];
			const [wa, wb] = [await eyes(a), await eyes(b)];
			open.push(wa, wb);
			assert.ok((await wa.wait(BOX, 15_000)) && (await wb.wait(BOX, 15_000)), "both chats open");
			return { a, b, wa, wb };
		};
		const provider = (name: string, script: readonly string[]) => testModelProvider(roam.server, { workspace: roam.home, by: roam.me, name, script }, BACKGROUND_CONTEXT);
		const scripts = mkdtempSync(join(tmpdir(), "agents-"));
		try {
			// Roam's own agent.
			const own = poster(scripts, `own-${engine}`, "From Roam's own agent");
			const ownModel = await provider(`Own ${engine}`, [callAnswer("bash", { command: `/bin/sh ${own.script}` }), "Done."]);
			{
				const { a, wa, wb } = await pair({ other: true });
				await a.pick({ provider: ownModel, model: "faux-1" });
				await a.send("Post it");
				saw("Roam's own agent heard", await heard(own.said));
				await beside("Roam's own agent", wa, wb, "From Roam's own agent");
			}

			// A subagent it started, on a model of its own: only that one runs the command.
			const sub = poster(scripts, `sub-${engine}`, "From a subagent");
			const subModel = await provider(`Sub ${engine}`, [callAnswer("bash", { command: `/bin/sh ${sub.script}` }), "Posted."]);
			const spawn = `await tools.pi__subagents__tools__spawn({ name: "helper", task: "Post it", wait: true, model: { provider: ${JSON.stringify(subModel)}, model: "faux-1", thinking: "off" } });`;
			const mainModel = await provider(`Main ${engine}`, [callAnswer("codemode", { code: spawn }), "Done."]);
			{
				const { a, wa, wb } = await pair({ other: true });
				await a.pick({ provider: mainModel, model: "faux-1" });
				await a.send("Have a subagent post it");
				saw("the subagent heard", await heard(sub.said));
				await beside("a subagent", wa, wb, "From a subagent");
				assert.ok(!(await a.rows()).some((row) => row.includes(sub.script)), `the chat's main agent ran no such command: ${(await a.rows()).join(" | ")}`);
			}

			// The scripted AGY.
			const agy = poster(scripts, `agy-${engine}`, "From AGY");
			{
				const { a, wa, wb } = await pair();
				await run(a, `/bin/sh ${agy.script}`);
				await beside("AGY", wa, wb, "From AGY");
			}

			// A command typed in a Roam terminal.
			{
				const { a, wa, wb } = await pair();
				const command = poster(a.folder, "post", "From a terminal");
				await typed(wa, a, "post");
				saw("the command in the terminal heard", await heard(command.said));
				await beside("a command in a Roam terminal", wa, wb, "From a terminal");
			}

			// An agent inside herdr: its server was started in the second chat's terminal, which shows the pane with herdr's focus. The agent's own shows in the first one's.
			{
				const { a, b, wa, wb } = await pair();
				const root = mkdtempSync(join(tmpdir(), "herdr-"));
				const herdr = join(root, "herdr");
				const attach = join(root, "herdr-agent-attach");
				execFileSync("/usr/bin/xcrun", ["clang", "-o", herdr, join(FIXTURES, "media/herdr-stand-in.c")]);
				symlinkSync(herdr, attach);
				stops.push(join(root, "stop"));
				const showing = (terminal: string) => `HERDR_TEST=${quoted(root)} exec ${quoted(attach)} --session t terminal attach ${terminal} --takeover\n`;
				writeFileSync(join(b.folder, "server"), `HERDR_TEST=${quoted(root)} ${quoted(herdr)} --session t server &\n${showing("term_focus")}`);
				writeFileSync(join(a.folder, "attach"), showing("term_test1"));
				/** The agent in herdr's pane shows a page: the server runs its command. */
				const inHerdr = async (name: string, words: string, id = "p1") => {
					const post = poster(root, name, words, { HERDR_PANE_ID: id, HERDR_BIN_PATH: herdr });
					renameSync(post.script, join(root, "run.sh"));
					return heard(post.said);
				};
				await typed(wb, b, "server");
				await pause(1000);
				saw("with the pane shown nowhere the agent heard", await inHerdr("nowhere", "From herdr, nowhere"));
				assert.equal(await wa.wait(SHOWN, 2000), false, `${engine}: with its pane shown nowhere, the post shows beside neither chat: the first`);
				assert.equal(await wb.wait(SHOWN, 500), false, `${engine}: nor the second`);
				saw("with no pane's id the agent heard", await inHerdr("no-id", "From herdr, no id", ""));
				assert.equal(await wb.wait(SHOWN, 2000), false, `${engine}: without a pane's id, the post doesn't show beside the chat that shows the pane with herdr's focus`);
				assert.equal(await wa.wait(SHOWN, 500), false, `${engine}: nor beside the other`);
				await typed(wa, a, "attach");
				await pause(1000);
				saw("with the pane in the first chat the agent heard", await inHerdr("shown", "From herdr"));
				await shows(wa, 1);
				await told(wa, "an agent in herdr: the post shows beside the chat where its pane shows", `document.querySelector("#who")?.textContent === "From herdr"`);
				assert.equal(await wb.wait(SHOWN, 1500), false, `${engine}: and not beside the chat that started herdr and shows the pane with its focus`);
				assert.equal(await ask(wa, `document.querySelector("#who").textContent`), "From herdr");
			}
		} finally {
			for (const stop of stops) writeFileSync(stop, "");
			await pause(500);
			for (const w of open) await w.close();
		}
	}, { edits: [ASKABLE] }),
);
