import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { ASKABLE, told } from "./helpers-a.ts";
import { assert, FRAME, inBoth, PANE, run, scenario, type Session, shows, SKILLS } from "./outie.ts";

/** The disk `outie.py` looks for. */
const DISK = /os\.path\.ismount\("([^"]+)"\)/.exec(readFileSync(PANE, "utf8"))![1]!;
const AWAY = "/Volumes/a-disk-that-is-not-here";

/** Copies of the two skills for a Mac without the owner's disk. The disk has a made-up name in both, so nothing here can reach the real one's posts. */
function without(s: Session): string {
	const folder = join(s.folder, "skills");
	cpSync(SKILLS, folder, { recursive: true });
	for (const [name, line] of [
		["pi-agent-outie/scripts/outie.py", `os.path.ismount("${DISK}")`],
		["cmux-agent-pane/scripts/pane.py", `os.environ.get("CM126_DIR", "${DISK}/agents/outie")`],
	] as const) {
		const words = readFileSync(join(folder, name), "utf8");
		assert.equal(words.split(line).length, 2, `${name} has this once: ${line}`);
		writeFileSync(join(folder, name), words.replaceAll(DISK, AWAY));
	}
	return join(folder, "pi-agent-outie/scripts/outie.py");
}

scenario("27 no disk", (t) =>
	inBoth(t, async ({ w, s, saw }) => {
		const file = without(s);
		const usual = join(homedir(), ".local/state/cm-126");
		const own = join(s.folder, "posts");
		let nth = 0;
		/** The agent's command, with no word about a folder unless `folder` names one. */
		const pane = async (words: string, folder?: string): Promise<string> => {
			const script = join(s.folder, `no-disk-${++nth}.sh`);
			writeFileSync(script, `unset CM126_DIR\n${folder === undefined ? "" : `export CM126_DIR='${folder}'\n`}exec '${process.env.OUTIE_PYTHON}' -B -I '${file}' ${words}\n`);
			const said = await run(s, `/bin/sh ${script}`);
			assert.equal(said.code, 0, said.err);
			return said.out.trim();
		};
		const post = async (view: string, folder?: string): Promise<string> => {
			const body = join(s.folder, `${view}.html`);
			writeFileSync(body, `<p>${view}`);
			const url = await pane(`page --call 'Is this one fine?' --part 'the limit' --view '${view}' --body-file '${body}' --agent agy --turn 1`, folder);
			await pane(`show '${url}' --agent agy --turn 1`, folder);
			return new URL(url).pathname;
		};
		const inSight = () => w.evaluate<string>(`decodeURIComponent(new URL(${FRAME}.src).pathname).split("/").at(-1)`);

		const first = await post("the-first-view");
		await shows(w, 1);
		const second = await post("the-second-view");
		await shows(w, 2);
		saw("two posts", [first, second]);
		for (const each of [first, second]) assert.equal(dirname(each), join(usual, "pages"), "the post is in ~/.local/state/cm-126/pages");
		assert.equal(await inSight(), second.split("/").at(-1));
		for (const view of ["the-first-view", "the-second-view"])
			await told(w, `the outie's list holds ${view}`, `[...document.querySelectorAll("#cm126-toc a[href]")].some((each) => each.textContent.includes("${view}"))`);

		await pane("revert --agent agy");
		assert.ok(await w.wait(`decodeURIComponent(${FRAME}?.src ?? "").includes(${JSON.stringify(first.split("/").at(-1))})`), "after revert the first post shows");

		const before = readdirSync(join(usual, "pages")).length;
		const third = await post("the-third-view", own);
		assert.equal(dirname(third), join(own, "pages"), "with CM126_DIR set, the post is in that folder");
		assert.ok(await w.wait(`decodeURIComponent(${FRAME}?.src ?? "").includes(${JSON.stringify(third.split("/").at(-1))})`), "and shows");
		assert.equal(readdirSync(join(usual, "pages")).length, before, "and nothing more is in ~/.local/state/cm-126");
		assert.ok(!existsSync(AWAY), "nothing made a folder where the disk would be");
	}, { edits: [ASKABLE] }),
);
