// The README's install lists name every file that `rbf-agy.ts` loads. One that's missing leaves Pi without AGY after the next install, and no other test sees it.
import { readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const EXTENSIONS = join(dirname(fileURLToPath(import.meta.url)), "..");
const README = readFileSync(join(EXTENSIONS, "README.md"), "utf8");
/** The rollback leaves these, because `rbf-question-form` needs them too. */
const KEPT = ["lib/question-form.ts", "lib/question-typed.ts"];

/** `file` and every file of ours it loads, by any route. A type-only import loads nothing. */
function loaded(file: string, seen = new Set<string>()): Set<string> {
	const name = relative(EXTENSIONS, file);
	if (seen.has(name)) return seen;
	seen.add(name);
	const code = readFileSync(file, "utf8");
	for (const [, clause = "", from] of code.matchAll(/^(?:import|export)\s+([^;"']*?from\s+)?["'](\.{1,2}\/[^"']+)["']/gm))
		if (!clause.startsWith("type ")) loaded(join(dirname(file), from!.replace(/\.js$/, ".ts")), seen);
	for (const [, from] of code.matchAll(/\bimport\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g)) loaded(join(dirname(file), from!.replace(/\.js$/, ".ts")), seen);
	return seen;
}

it("the README installs and rolls back every file AGY in Pi loads", () => {
	const needs = [...loaded(join(EXTENSIONS, "rbf-agy.ts"))].sort();
	expect(needs.length).toBeGreaterThan(10);
	const lists = [...README.matchAll(/^\s*for f in (rbf-agy\.ts [^;]+); do (.*)$/gm)].map(([, files, does]) => ({ files: files!.split(" ").sort(), removes: does!.includes("rm -f") }));
	expect(lists.map(({ removes }) => removes)).toEqual([false, false, false, true]);
	for (const { files, removes } of lists) expect(files).toEqual(removes ? needs.filter((file) => !KEPT.includes(file)) : needs);
	const [, described] = /The implementation consists of \w+ files:\n((?:- .*\n)+)/.exec(README)!;
	expect([...described!.matchAll(/^- `extensions\/([^`]+)`/gm)].map(([, file]) => file!).sort()).toEqual(needs);
});
