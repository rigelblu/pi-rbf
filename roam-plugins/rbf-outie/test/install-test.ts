import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, scenario } from "./outie.ts";

const REPO = join(process.env.AGY_REPO!, "roam-plugins/rbf-outie");
/** Everything in a folder: each file by its path and its bytes. */
const all = (root: string): Record<string, string> =>
	Object.fromEntries(
		readdirSync(root, { recursive: true, withFileTypes: true })
			.map((each) => [join(each.parentPath, each.name), each] as const)
			.map(([path, each]) => [path.slice(root.length), each.isFile() ? readFileSync(path, "base64") : "a folder"]),
	);

scenario("22 install", async (t) => {
	const temp = realpathSync(mkdtempSync(join(tmpdir(), "install-")));
	const home = join(temp, "home");
	const put = (path: string, words: string) => {
		mkdirSync(join(home, path, ".."), { recursive: true });
		writeFileSync(join(home, path), words);
	};
	// What a home like the owner's holds beside the plugin: another plugin, Roam's own settings, cmux's, and posts.
	put(".config/pi/plugins/another/plugin.json", '{ "name": "another" }');
	put(".config/pi/pi.json", "{}");
	put(".config/cmux/cmux.json", "{}");
	put(".local/state/cm-126/pages/update-1.html", "<p>A post");
	const before = all(home);
	const dest = join(home, ".config/pi/plugins/rbf-outie");
	const notes = join(home, ".local/state/rbf-outie");

	const run = (words: readonly string[] = [], { from = REPO, env = {} }: { from?: string; env?: Record<string, string> } = {}) => {
		const { status, stdout, stderr } = spawnSync("/bin/bash", [join(from, "install.sh"), ...words], { encoding: "utf8", env: { PATH: process.env.PATH!, HOME: home, TMPDIR: tmpdir(), PI_ROAM_APP: process.env.AGY_ROAM_APP!, ...env } });
		return { status, out: stdout + stderr, lines: (stdout + stderr).trim().split("\n") };
	};
	const files = /^FILES="([^"]+)"$/m.exec(readFileSync(join(REPO, "install.sh"), "utf8"))![1]!.split(" ");

	const none = run(["--check"]);
	assert.equal(none.status, 1);
	assert.match(none.out, /^Not installed/, "--check says when there's nothing");

	const first = run();
	assert.equal(first.status, 0, first.out);
	assert.deepEqual(first.lines.slice(0, files.length), files.map((file) => `ok       ${file}`), "one ok line a file");
	assert.equal(first.lines[files.length], "ok       picture (built)");
	assert.match(first.lines.at(-1)!, /^Installed in .*press Apply on its Plugins page\.$/);
	assert.deepEqual(readdirSync(dest).sort(), [...files, "picture"].sort(), "the plugin's folder holds the plugin and nothing else");
	assert.equal(run().status, 0, "installed again, it ends well too");

	// Every file the plugin's code loads is one that install.sh copies.
	for (const file of files.filter((each) => /\.tsx?$/.test(each)))
		for (const [, needed] of readFileSync(join(REPO, file), "utf8").matchAll(/from "\.\/([^"]+)"/g)) assert.ok(files.includes(needed!), `${file} needs ${needed}, and install.sh copies it`);

	const same = run(["--check"]);
	assert.equal(same.status, 0, same.out);
	assert.match(same.out, /^Everything matches: Roam /);

	writeFileSync(join(dest, "layer.ts"), "// changed\n");
	const changed = run(["--check"]);
	assert.equal(changed.status, 1);
	assert.deepEqual(changed.lines, ["DIFFERS  layer.ts"], "--check names the file I changed, and no other");

	const other = join(temp, "Another Roam.app");
	mkdirSync(join(other, "Contents"), { recursive: true });
	writeFileSync(join(other, "Contents/Info.plist"), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>9.9.9</string><key>CFBundleVersion</key><string>1</string></dict></plist>');
	const mended = run([], { env: { PI_ROAM_APP: other } });
	assert.equal(mended.status, 0, mended.out);
	assert.match(mended.out, /^ok {7}layer\.ts \(replaced a different one\)$/m);
	const untested = run(["--check"], { env: { PI_ROAM_APP: other } });
	assert.equal(untested.status, 1);
	assert.match(untested.out, /^VERSION {2}Roam is 9\.9\.9 \(1\)\. The plugin was last tested with \d/, "--check names a Roam it wasn't tested with");
	t.diagnostic(untested.lines[0]!);

	// A link where a file goes: what it points at must stay as it is.
	const mine = join(temp, "mine.ts");
	writeFileSync(mine, "// mine\n");
	spawnSync("/bin/rm", ["-f", join(dest, "chat.ts")]);
	symlinkSync(mine, join(dest, "chat.ts"));
	assert.match(run().out, /^ok {7}chat\.ts \(replaced a different one\)$/m);
	assert.equal(readFileSync(mine, "utf8"), "// mine\n", "a file that a link points at stays as it is");

	// After a crash, Roam's note stays.
	mkdirSync(notes, { recursive: true });
	writeFileSync(join(notes, "4242.json"), '{ "pid": 4242 }');
	const gone = run(["--remove"]);
	assert.equal(gone.status, 0, gone.out);
	assert.ok(!existsSync(dest) && !existsSync(notes), "the plugin's folder and its notes are gone");
	assert.deepEqual(all(home), before, "everything else in the home is as it was, the post too");
	assert.match(run(["--remove"]).out, /^Not installed/, "and once more changes nothing");

	// No command line tools on this Mac.
	const bin = join(temp, "bin");
	mkdirSync(bin);
	writeFileSync(join(bin, "xcrun"), "#!/bin/sh\nexit 1\n");
	chmodSync(join(bin, "xcrun"), 0o755);
	const bare = run([], { env: { PATH: `${bin}:${process.env.PATH}` } });
	assert.equal(bare.status, 0, bare.out);
	assert.match(bare.out, /^MISSING {2}picture: .*xcode-select --install.*no agent can look at its page$/m, "without swiftc it ends well and says what's missing");
	assert.equal(run(["--remove"]).status, 0);
	assert.deepEqual(all(home), before);

	// Someone else's folder by that name, and a repo without one of the files.
	mkdirSync(dest);
	writeFileSync(join(dest, "notes.txt"), "mine");
	const theirs = all(home);
	for (const words of [[], ["--remove"]]) {
		const refused = run(words);
		assert.equal(refused.status, 1);
		assert.match(refused.out, /it isn't this plugin\. Nothing was (?:changed|removed)\./);
	}
	assert.deepEqual(all(home), theirs, "a folder that isn't the plugin's stays as it is");
	const half = join(temp, "half");
	cpSync(REPO, half, { recursive: true, filter: (path) => !path.endsWith("/keyboard.ts") && !path.includes("/test/") });
	const clean = join(temp, "clean");
	mkdirSync(clean);
	const missing = run([], { from: half, env: { HOME: clean } });
	assert.equal(missing.status, 1);
	assert.match(missing.out, /keyboard\.ts is missing from the repo\. Nothing was changed\./);
	assert.deepEqual(readdirSync(clean), [], "a repo without one of the files changes nothing");
});
