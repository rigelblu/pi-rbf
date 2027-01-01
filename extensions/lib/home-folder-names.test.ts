import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
/** Not the repo's own: packages, version control, and the link to our private documents. */
const SKIPPED = new Set(["node_modules", ".git", ".jj", "rb-drive", ".rb-drive-remote", ".rb-drive-public-share", "__pycache__", ".DS_Store"]);
const MADE_UP = new Set(["someone", "x"]);

/** The names that stand behind `/Users/`, but for made-up ones. */
const names = (text: string) => [...text.matchAll(/\/Users\/([A-Za-z0-9_][\w.-]*)/g)].map(([, name]) => name!).filter((name) => !MADE_UP.has(name));
const files = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((each) => SKIPPED.has(each.name) ? [] : each.isDirectory() ? files(join(folder, each.name)) : each.isFile() ? [join(folder, each.name)] : []);

it("sees a name, and lets a made-up one pass", () => {
	expect(names(["/Users", "ada/.local/bin/agy"].join("/"))).toEqual(["ada"]);
	expect(names("~/.local/bin/agy, /Users/someone/src and /Users/<you>/src")).toEqual([]);
});

// This repo is public. A home folder written out names its owner, and isn't there on another Mac: use `homedir()` in code, `~/` in a text, and `someone` in a test.
it("finds nobody's home folder in this repo's files", () => {
	const all = files(ROOT);
	expect(all.length).toBeGreaterThan(300);
	expect(all.flatMap((file) => names(readFileSync(file, "latin1")).map((name) => `${relative(ROOT, file)}: ${name}`))).toEqual([]);
});
