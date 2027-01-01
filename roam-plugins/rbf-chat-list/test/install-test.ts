// install.sh in a home folder of its own, from a copy of the repo's files. No Pi Roam starts.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)));

async function installer() {
	const top = await mkdtemp(join(tmpdir(), "install-"));
	const [repo, home] = [join(top, "repo"), join(top, "home")];
	await mkdir(home);
	await cp(PLUGIN, repo, { recursive: true, filter: (from) => !from.startsWith(join(PLUGIN, "test")) });
	const run = async (...args: string[]) => {
		try {
			const { stdout } = await promisify(execFile)("/bin/bash", [join(repo, "install.sh"), ...args], { env: { ...process.env, HOME: home } });
			return { code: 0, out: stdout };
		} catch (error) {
			const { code, stdout, stderr } = error as { code: number; stdout: string; stderr: string };
			return { code, out: stdout + stderr };
		}
	};
	return { repo, folder: join(home, ".config/pi/plugins/rbf-chat-list"), root: join(home, ".config/pi/plugins"), run };
}

it("22 install: in, check, out", async () => {
	const { repo, folder, root, run } = await installer();
	assert.equal((await run()).code, 0);
	const mine = (await readdir(repo)).filter((name) => !["install.sh", "test.sh", "README.md", "tsconfig.json"].includes(name)).sort();
	assert.deepEqual((await readdir(folder)).sort(), mine, "every file the plugin needs, and no other");
	assert.equal((await run("--check")).code, 0);

	await writeFile(join(folder, "rules.ts"), `${await readFile(join(folder, "rules.ts"), "utf8")} `);
	const differs = await run("--check");
	assert.equal(differs.code, 1);
	assert.match(differs.out, /DIFFERS {2}rules\.ts/);

	await writeFile(join(folder, "his.txt"), "his");
	const left = await run("--remove");
	assert.equal(left.code, 1);
	assert.match(left.out, /LEFT {5}his\.txt/);
	assert.deepEqual(await readdir(folder), ["his.txt"]);
	assert.match((await readdir(join(root, "..", "plugins-backup"))).join(), /rbf-chat-list/, "the changed file was kept");
});
