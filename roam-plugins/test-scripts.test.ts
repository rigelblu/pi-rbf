import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const plugins = readdirSync(here).filter((name) => existsSync(join(here, name, "test.sh")));
let root = "";
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("a Roam plugin's test.sh", () => {
	it("is looked at for every plugin", () => expect(plugins).toEqual(expect.arrayContaining(["rbf-agent-prompt-box", "rbf-agy", "rbf-chat-list", "rbf-outie", "rbf-ymd"])));

	// `cd "$(mktemp -d …)"` stays where it is when mktemp fails. The script then took the folder it was run from for its own, and deleted it at the end.
	it.each(plugins)("%s leaves the folder it's run from alone when it can't make its own", { timeout: 60_000 }, (plugin) => {
		root = mkdtempSync(join(tmpdir(), "test-sh-"));
		const [cwd, stubs, app] = ["checkout", "stubs", "Pi Roam.app"].map((name) => join(root, name)) as [string, string, string];
		mkdirSync(cwd);
		writeFileSync(join(cwd, "work.txt"), "mine");
		mkdirSync(join(app, "Contents/Resources/runtime/pi-roam/node_modules"), { recursive: true });
		// Write down what would be stopped or deleted, and do neither: a script with the fault could reach the real checkout from here.
		mkdirSync(stubs);
		for (const name of ["pkill", "killall", "rm"]) {
			writeFileSync(join(stubs, name), `#!/bin/sh\necho "${name} $*" >>'${join(root, "done")}'\n`);
			chmodSync(join(stubs, name), 0o755);
		}
		const env = { PATH: `${stubs}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: join(root, "home"), PI_ROAM_APP: app, TMPDIR: join(root, "gone") };

		const { status, stderr } = spawnSync("/bin/bash", [join(here, plugin, "test.sh"), "types"], { cwd, env, encoding: "utf8", timeout: 60_000 });

		expect(readdirSync(cwd), "the folder holds what it held").toEqual(["work.txt"]);
		expect(readFileSync(join(cwd, "work.txt"), "utf8")).toBe("mine");
		expect(existsSync(join(root, "done")), "nothing was stopped or deleted").toBe(false);
		expect(status).toBe(1);
		expect(stderr).toContain("mktemp");
	});
});
