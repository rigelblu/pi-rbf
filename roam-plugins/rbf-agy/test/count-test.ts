// The count of Tom's messages to AGY, on a throwaway Roam's store and on made-up Pi sessions.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, it } from "node:test";
import { context } from "./roam.ts";
import { play, Roam } from "./sessions.ts";

const WORDS = "count-marker-21";
const MARKER = "rbf-agy-acp-dispatch/v1";
let home: string;
let pis: string;
beforeEach(() => {
	before = undefined;
	home = mkdtempSync(join(tmpdir(), "count-"));
	pis = join(home, "Library/Application Support/Pi/pis");
	emptyRoam();
	piSession("empty");
});

/** Node code to run before the count. */
let before: string | undefined;
function count(...days: string[]) {
	const { status, stdout, stderr } = spawnSync("/bin/bash", [join(process.env.AGY_REPO!, "roam-plugins/rbf-agy/count.sh"), ...days], {
		encoding: "utf8",
		env: { HOME: home, PATH: "/usr/bin:/bin", TZ: "America/New_York", PI_ROAM_APP: process.env.AGY_ROAM_APP, ...(before === undefined ? {} : { NODE_OPTIONS: `--import=${before}` }) },
	});
	assert.ok(!`${stdout}${stderr}`.includes(WORDS), `it prints chat text:\n${stdout}${stderr}`);
	return { status, stderr, rows: stdout.trim().split("\n").map((row) => row.trim().split(/\s+/)) };
}

const put = (file: string, words: string) => {
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, words);
	return file;
};
const emptyRoam = () => put(join(pis, "default/server/store.sqlite"), "");
const piSession = (name: string, ...entries: (object | string)[]) =>
	put(join(home, `.pi/agent/sessions/--project--/${name}.jsonl`), [{ type: "session" }, ...entries].map((entry) => `${typeof entry === "string" ? entry : JSON.stringify(entry)}\n`).join(""));
const dispatch = (userId: string, timestamp: string, acpSessionId = "chat-1") => ({ type: "custom", customType: MARKER, timestamp, data: { acpSessionId, userId } });
const files = (folder: string) =>
	readdirSync(folder, { recursive: true, withFileTypes: true }).flatMap((each) => (each.isFile() ? [`${join(each.parentPath, each.name)} ${readFileSync(join(each.parentPath, each.name)).toString("base64")}`] : [])).sort();
const today = () => new Date().toLocaleDateString("sv", { timeZone: "America/New_York" });

it("21 count: Roam's 3 messages, without two refused ones and AGY's own turn, while Roam runs and after", async () => {
	rmSync(join(home, "Library"), { recursive: true });
	const dataDir = join(pis, "default");
	mkdirSync(dataDir, { recursive: true, mode: 0o700 });
	const from = today();
	const roam = await Roam.start({ dataDir });
	const three = () => {
		const { status, stderr, rows } = count(from, today());
		assert.deepEqual([status, rows.at(-1)], [0, ["Total", "3", "0"]], stderr);
	};
	try {
		const s = await roam.session();
		await s.send(play(["text", WORDS], ["start", "a", "make"], ["wait", 1_500], ["done", "a", "built"], ["end", "end_turn"], ["wait", 200], ["text", "All by myself."]));
		await s.sees("step: make");
		await s.send(`${WORDS} handed over`);
		await s.gets("handed over");
		await s.ends(2);
		await s.send("/goal");
		await s.sees("line: AGY would run /goal");
		// AGY gets this one and says no, so it's named as sent and as refused.
		await s.send("[invalid]");
		await s.sees("line: AGY refused this message");
		await s.send(`${WORDS} last`);
		await s.gets("last");
		await s.ends(4);
		const sent = await s.sent();
		assert.equal(sent.filter(({ own }) => own).length, 1);
		three();
		await roam.server.stop(context);
		const all = files(pis);
		three();
		assert.deepEqual(files(pis), all);
	} finally {
		await roam.close();
	}
});

it("21 count: Pi's 3 messages, by day, when a forked chat repeats 2 of them", () => {
	const all = [dispatch("m1", "2026-12-15T04:59:00Z"), dispatch("m2", "2026-12-15T05:01:00Z"), dispatch("m3", "2026-12-16T12:00:00Z")];
	piSession("first", { type: "message", message: { content: `${WORDS} ${MARKER}` } }, ...all, dispatch("early", "2026-12-14T04:59:00Z"), dispatch("late", "2026-12-17T05:00:00Z"));
	piSession("forked", ...all.slice(0, 2));
	assert.deepEqual(count("2026-12-14", "2026-12-16"), {
		status: 0,
		stderr: "",
		rows: [["Day", "Roam", "Pi"], ["2026-12-14", "0", "1"], ["2026-12-15", "0", "1"], ["2026-12-16", "0", "1"], ["Total", "0", "3"]],
	});
	piSession("other", dispatch("m1", "2026-12-15T12:00:00Z", "chat-2"));
	assert.deepEqual(count("2026-12-14", "2026-12-16").rows.at(-1), ["Total", "0", "4"]);
});

it("21 count: a store that Roam opens while it's being read is read again", () => {
	const store = put(join(pis, "default/workers/a/store.sqlite"), "");
	const db = new DatabaseSync(store);
	db.exec(`PRAGMA journal_mode = WAL; CREATE TABLE "pi.harness.durable:entries" (id, record);`);
	const at = Date.parse("2026-12-14T12:00:00Z");
	const add = db.prepare(`INSERT INTO "pi.harness.durable:entries" VALUES (?, ?)`);
	add.run(1, JSON.stringify({ kind: "pi.user", model: [{ timestamp: at }] }));
	add.run(2, JSON.stringify({ kind: "rbf.agy.sent", data: { turn: "t", messages: [1] } }));
	db.close();
	before = put(
		join(home, "opens.mjs"),
		`import { DatabaseSync } from "node:sqlite";
		const { exec } = DatabaseSync.prototype;
		DatabaseSync.prototype.exec = function (sql) {
			DatabaseSync.prototype.exec = exec;
			const roam = (globalThis.roam = new DatabaseSync(${JSON.stringify(store)}));
			roam.exec("CREATE TABLE more (id)");
			throw new Error("database disk image is malformed");
		};`,
	);
	const { status, stderr, rows } = count(...DAY);
	assert.deepEqual([status, rows.at(-1)], [0, ["Total", "1", "0"]], stderr);
});

const DAY = ["2026-12-14", "2026-12-14"];
it("21 count: a place it can't read is named, never counted as 0", () => {
	const unread = (place: "Roam" | "Pi", why: RegExp) => {
		const { status, stderr, rows } = count(...DAY);
		assert.equal(status, 1);
		assert.match(stderr, new RegExp(`^Couldn't count in ${place}: .*${why.source}`));
		assert.deepEqual(rows.slice(1).map((row) => row.slice(1)), Array(2).fill(place === "Roam" ? ["?", "0"] : ["0", "?"]));
	};
	assert.equal(count(...DAY).status, 0);
	mkdirSync(join(pis, "never-started"));
	assert.equal(count(...DAY).status, 0);
	const store = join(pis, "default/workers/a/store.sqlite");
	put(store, "not a database, but long enough to be looked at as one".repeat(20));
	unread("Roam", /workers\/a\/store\.sqlite: /);
	rmSync(store);
	new DatabaseSync(store).exec("CREATE TABLE other (id)");
	unread("Roam", /workers\/a\/store\.sqlite: no such table/);
	rmSync(join(pis, "default/server"), { recursive: true });
	unread("Roam", /no Pi in .* has a server\/store\.sqlite/);
	rmSync(join(home, "Library"), { recursive: true });
	unread("Roam", /ENOENT/);
	emptyRoam();
	piSession("broken", `{"customType":"${MARKER}","words":"${WORDS}`);
	unread("Pi", /broken\.jsonl: line 2 isn't JSON/);
	piSession("broken", { type: "custom", customType: MARKER, timestamp: "2026-12-14T12:00:00Z", data: {} });
	unread("Pi", /broken\.jsonl: line 2 is a record this script can't read/);
	rmSync(join(home, ".pi"), { recursive: true });
	unread("Pi", /ENOENT/);
	for (const days of [[], ["2026-12-14"], ["2026-12-15", "2026-12-14"], ["2026-02-30", "2026-03-01"], [...DAY, "x"]]) assert.equal(count(...days).status, 2);
});
