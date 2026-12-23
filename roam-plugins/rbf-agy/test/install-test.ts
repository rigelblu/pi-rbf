import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeEach, it } from "node:test";
import { testServer } from "@earendil-works/pi-roam/v1/testing";
import { context, scriptedAgy, SIGNED_OUT, withAgy } from "./roam.ts";

const REPO = process.env.AGY_REPO!;
const SCRIPT = join(REPO, "roam-plugins/rbf-agy/install.sh");
const constant = (name: string) => new RegExp(`^${name}="(.*)"$`, "m").exec(readFileSync(SCRIPT, "utf8"))![1]!;
const [, ROAM, BUILD] = /^(\S+) \((\d+)\)$/.exec(constant("TESTED_ROAM"))!;

let home: string;
let plugin: string;
let agy: string;
let app: string;

function versions(roam: string, build: string, agyVersion: string) {
	mkdirSync(join(app, "Contents"), { recursive: true });
	writeFileSync(
		join(app, "Contents/Info.plist"),
		`<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>${roam}</string><key>CFBundleVersion</key><string>${build}</string></dict></plist>`,
	);
	writeFileSync(agy, `#!/bin/sh\n[ "$*" = --version ] || exit 64\necho ${agyVersion}\n`);
	chmodSync(agy, 0o755);
}

beforeEach(() => {
	const folder = mkdtempSync(join(tmpdir(), "install-"));
	home = join(folder, "home");
	mkdirSync(home);
	plugin = join(home, ".config/pi/plugins/rbf-agy");
	agy = join(folder, "agy");
	app = join(folder, "Roam.app");
	versions(ROAM!, BUILD!, constant("TESTED_AGY"));
});

function run(script: string, ...args: string[]) {
	const { status, stdout, stderr } = spawnSync("/bin/bash", [script, ...args], { encoding: "utf8", env: { HOME: home, PATH: "/usr/bin:/bin", PI_ROAM_APP: app, RBF_AGY_BIN: agy } });
	return { status, said: stdout + stderr };
}
const install = (...args: string[]) => run(SCRIPT, ...args);
const files = (folder: string) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((each) => !each.isDirectory()).map((each) => join(each.parentPath, each.name).slice(folder.length + 1)).sort();

it("31 install: ok for each file, and the plugin loads in Roam", async () => {
	const { status, said } = install();
	assert.equal(status, 0, said);
	const installed = files(plugin);
	assert.equal(installed.length, 17);
	assert.deepEqual([...said.matchAll(/^ok +(\S+)$/gm)].map(([, file]) => file).sort(), installed);
	const check = install("--check");
	assert.equal(check.status, 0, check.said);
	assert.match(check.said, /Everything matches/);
	symlinkSync(join(process.env.AGY_ROAM_APP!, "Contents/Resources/runtime/pi-roam/node_modules"), join(dirname(home), "node_modules"));
	scriptedAgy(SIGNED_OUT);
	const server = await testServer({ plugins: [plugin] }, context);
	try {
		await withAgy(server, async (ref) => assert.equal(ref.info.value.providerName, "Antigravity (harness)"));
	} finally {
		await server.close(context);
	}
});

it("31 install: the README names the versions install.sh was tested with", () => {
	const readme = readFileSync(join(REPO, "roam-plugins/rbf-agy/README.md"), "utf8");
	assert.ok(readme.includes(`Last tested with Roam ${constant("TESTED_ROAM")} and AGY ${constant("TESTED_AGY")}.`));
});

it("31 install: --check names an edited, a missing and an extra file, and changes nothing", () => {
	install();
	appendFileSync(join(plugin, "lib/agy-native.ts"), " ");
	rmSync(join(plugin, "worker.ts"));
	writeFileSync(join(plugin, "mine.txt"), "x");
	const before = files(plugin);
	const { status, said } = install("--check");
	assert.equal(status, 1);
	assert.deepEqual(said.trim().split("\n"), ["MISSING  worker.ts", "DIFFERS  lib/agy-native.ts", "EXTRA    mine.txt"]);
	assert.deepEqual(files(plugin), before);
	const again = install();
	assert.match(again.said, /^ok +lib\/agy-native\.ts \(replaced a different one\)$/m);
	assert.match(again.said, /^EXTRA +mine\.txt/m);
	assert.ok(existsSync(join(plugin, "mine.txt")));
});

it("31 install: --check names every single file when one byte of it changes", () => {
	install();
	for (const file of files(plugin)) {
		const was = readFileSync(join(plugin, file));
		const now = Buffer.from(was);
		now[now.length - 1]! ^= 1;
		writeFileSync(join(plugin, file), now);
		const { status, said } = install("--check");
		assert.equal(status, 1);
		assert.equal(said.trim(), `DIFFERS  ${file}`);
		writeFileSync(join(plugin, file), was);
	}
});

it("31 install: --check names both versions of another Roam and another AGY", () => {
	install();
	versions("1.11.0", "202701010000", "1.7.0");
	const { status, said } = install("--check");
	assert.equal(status, 1);
	assert.deepEqual(said.trim().split("\n"), [
		`VERSION  Roam is 1.11.0 (202701010000). The plugin was last tested with ${constant("TESTED_ROAM")}`,
		`VERSION  AGY is 1.7.0. The plugin was last tested with ${constant("TESTED_AGY")}`,
	]);
	rmSync(app, { recursive: true });
	rmSync(agy);
	const gone = install("--check");
	assert.equal(gone.status, 1);
	assert.match(gone.said, /Roam is not found at .*\n.*AGY is not found at /);
});

it("31 install: --remove takes out only rbf-agy/", () => {
	const others = { ".config/pi/plugins/other/plugin.json": "{}", ".pi/agent/extensions/rbf-agy.ts": "pi", ".local/share/pi/roam.db": "data" };
	for (const [file, text] of Object.entries(others)) {
		mkdirSync(dirname(join(home, file)), { recursive: true });
		writeFileSync(join(home, file), text);
	}
	const before = files(home);
	install();
	const { status, said } = install("--remove");
	assert.equal(status, 0, said);
	assert.ok(!existsSync(plugin));
	assert.deepEqual(files(home), before);
	assert.equal(install("--check").status, 1);
	assert.equal(install("--remove").status, 0);
});

it("31 install: --remove leaves a file that isn't ours, and says so", () => {
	install();
	writeFileSync(join(plugin, "mine.txt"), "x");
	const { status, said } = install("--remove");
	assert.equal(status, 1);
	assert.match(said, /^LEFT +mine\.txt$/m);
	assert.deepEqual(files(plugin), ["mine.txt"]);
});

it("31 install: a folder or link that isn't ours is never touched", () => {
	const mine = join(dirname(home), "mine");
	mkdirSync(mine);
	writeFileSync(join(mine, "plugin.json"), '{ "name": "rbf.agy" }');
	mkdirSync(dirname(plugin), { recursive: true });
	const cases = [
		() => (mkdirSync(plugin), writeFileSync(join(plugin, "plugin.json"), '{ "name": "someone.else" }')),
		() => mkdirSync(plugin),
		() => writeFileSync(plugin, "a file"),
		() => symlinkSync(mine, plugin),
	];
	for (const make of cases) {
		make();
		const before = files(dirname(plugin));
		for (const args of [[], ["--check"], ["--remove"]]) {
			const { status, said } = install(...args);
			assert.equal(status, 1);
			assert.match(said, /isn't this plugin/);
		}
		assert.deepEqual(files(dirname(plugin)), before);
		assert.deepEqual(files(mine), ["plugin.json"]);
		rmSync(plugin, { recursive: true });
	}
});

for (const to of ["folder", "file"] as const) {
	it(`31 install: a link to a ${to} is never followed`, () => {
		const outside = join(dirname(home), "outside");
		const target = to === "folder" ? outside : join(outside, "theirs.txt");
		const untouched = () => {
			assert.deepEqual(files(outside), ["theirs.txt"]);
			assert.equal(readFileSync(join(outside, "theirs.txt"), "utf8"), "theirs");
		};
		mkdirSync(outside);
		writeFileSync(join(outside, "theirs.txt"), "theirs");
		install();
		const ours = ["models.ts", "lib/agy-native.ts"];
		const links = [...ours, "models.ts.new", "lib/agy-native.ts.new"];
		const link = (names: string[]) => names.forEach((name) => (rmSync(join(plugin, name), { force: true }), symlinkSync(target, join(plugin, name))));

		link(links);
		const check = install("--check");
		assert.equal(check.status, 1);
		for (const file of ours) assert.match(check.said, new RegExp(`^DIFFERS +${file}$`, "m"));
		const again = install();
		assert.equal(again.status, 0, again.said);
		for (const file of ours) {
			assert.match(again.said, new RegExp(`^ok +${file} \\(replaced a different one\\)$`, "m"));
			assert.ok(lstatSync(join(plugin, file)).isFile());
		}
		untouched();

		link([...links, ".DS_Store", "lib/.DS_Store"]);
		assert.match(install("--remove").said, /^LEFT +models\.ts\.new$/m);
		assert.deepEqual(readdirSync(plugin).sort(), ["lib", "models.ts.new"]);
		assert.deepEqual(readdirSync(join(plugin, "lib")), ["agy-native.ts.new"]);
		untouched();
	});
}

it("31 install: --check names a link to a file with the same words", () => {
	install();
	rmSync(join(plugin, "models.ts"));
	symlinkSync(join(REPO, "roam-plugins/rbf-agy/models.ts"), join(plugin, "models.ts"));
	assert.equal(install("--check").said.trim(), "DIFFERS  models.ts");
});

it("31 install: a folder in a file's place stops it before anything changes", () => {
	install();
	rmSync(join(plugin, "web.tsx"));
	mkdirSync(join(plugin, "web.tsx"));
	appendFileSync(join(plugin, "models.ts"), " ");
	const { status, said } = install();
	assert.equal(status, 1);
	assert.match(said, /web\.tsx is a folder, not a file\. Nothing was changed\./);
	assert.match(install("--check").said, /^DIFFERS +models\.ts$/m);
});

it("31 install: a file missing from the repo stops it before anything changes", () => {
	const copy = join(dirname(home), "repo");
	for (const part of ["roam-plugins/rbf-agy", "extensions/lib"]) cpSync(join(REPO, part), join(copy, part), { recursive: true });
	rmSync(join(copy, "extensions/lib/agy-acp.ts"));
	const { status, said } = run(join(copy, "roam-plugins/rbf-agy/install.sh"));
	assert.equal(status, 1);
	assert.match(said, /agy-acp\.ts is missing from the repo\. Nothing was changed\./);
	assert.ok(!existsSync(plugin));
});
