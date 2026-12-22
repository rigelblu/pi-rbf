#!/bin/bash
# Counts the messages you sent AGY, in Pi Roam and in Pi, for each day and in total.
#   count.sh 2026-12-14 2026-12-20
# It prints counts only, never a message, and changes nothing. If it can't read a place it says why, prints ? for it, and exits 1.
# PI_ROAM_APP says where Roam is, when it isn't in its usual place.
set -euo pipefail
NODE="${PI_ROAM_APP:-/Applications/Pi Roam.app}/Contents/Resources/runtime/node/bin/node"
[[ -x "$NODE" ]] || { echo "Can't count: there is no $NODE. Set PI_ROAM_APP." >&2; exit 1; }
exec "$NODE" --disable-warning=ExperimentalWarning --input-type=module - "$@" <<'JS'
import { createReadStream, existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const dayOf = (ms) => {
	const at = new Date(ms);
	return [at.getFullYear(), at.getMonth() + 1, at.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
};

const days = [];
const [first, last, ...more] = process.argv.slice(2);
if (more.length === 0 && [first, last].every((day) => /^\d{4}-\d\d-\d\d$/.test(day ?? "") && dayOf(new Date(`${day}T12:00`)) === day))
	for (const at = new Date(`${first}T12:00`); dayOf(at) <= last; at.setDate(at.getDate() + 1)) days.push(dayOf(at));
if (days.length === 0) {
	console.error("usage: count.sh <first day> <last day>, as in: count.sh 2026-12-14 2026-12-20");
	process.exit(2);
}

/** When each message went, by a name that is the same in every copy of it. */
async function inRoam() {
	const sent = new Map();
	// Where Roam's own `src/files.ts` puts the data of every Pi on a Mac. Other folders there start with a dot.
	const pis = join(homedir(), "Library/Application Support/Pi/pis");
	const names = foldersIn(pis).filter((name) => !name.startsWith("."));
	if (!names.some((pi) => existsSync(join(pis, pi, "server/store.sqlite")))) throw new Error(`no Pi in ${pis} has a server/store.sqlite`);
	for (const pi of names) {
		const workers = join(pis, pi, "workers");
		// Roam makes this folder with the first session.
		for (const session of existsSync(workers) ? foldersIn(workers) : []) {
			const store = join(workers, session, "store.sqlite");
			if (existsSync(store)) for (const [id, at] of reading(store, () => inStore(store))) sent.set(`${session} ${id}`, at);
		}
	}
	return [...sent.values()];
}

const foldersIn = (folder) => readdirSync(folder, { withFileTypes: true }).filter((each) => each.isDirectory()).map(({ name }) => name);

function reading(file, read) {
	try {
		return read();
	} catch (error) {
		throw new Error(`${file}: ${error.message}`);
	}
}

/**
 * A read-only connection to a store in WAL mode never holds up Roam's writes. But SQLite makes two files beside a store
 * that nobody has open, so that one is read as it lies there, and again if Roam opened it meanwhile.
 */
function inStore(store) {
	const inUse = existsSync(`${store}-wal`);
	const file = pathToFileURL(store);
	if (!inUse) file.searchParams.set("immutable", "1");
	const db = new DatabaseSync(file, { readOnly: true, timeout: 5_000 });
	try {
		db.exec("BEGIN");
		const found = messagesIn(db);
		if (inUse || !existsSync(`${store}-wal`)) return found;
	} finally {
		db.close();
	}
	return inStore(store);
}

function messagesIn(db) {
	const entries = '"pi.harness.durable:entries"';
	const named = db.prepare(`SELECT record ->> '$.data.turn' AS turn, record -> '$.data.messages' AS messages, record -> '$.data.submissions' AS submissions FROM ${entries} WHERE record ->> '$.kind' = ?`);
	const placed = db.prepare(`SELECT record ->> '$.entry' AS entry FROM "pi.harness.durable:submissions" WHERE id = ?`);
	const written = db.prepare(`SELECT record ->> '$.model[0].timestamp' AS at FROM ${entries} WHERE id = ?`);
	// A message that waited in Roam's queue is named by its submission, and once it's in the chat it can be named by its entry too.
	const idsOf = ({ messages, submissions }) => [...JSON.parse(messages), ...JSON.parse(submissions).map((id) => placed.get(id)?.entry ?? id)];
	const sent = new Map();
	for (const row of named.all("rbf.agy.sent")) {
		// The turn's id is a UUIDv7, which starts with the time.
		for (const id of idsOf(row)) sent.set(id, written.get(id)?.at ?? parseInt(row.turn.replaceAll("-", "").slice(0, 12), 16));
	}
	for (const row of named.all("rbf.agy.refused")) for (const id of idsOf(row)) sent.delete(id);
	return sent;
}

async function inPi() {
	const sent = new Map();
	const sessions = join(homedir(), ".pi/agent/sessions");
	for (const name of readdirSync(sessions, { recursive: true })) {
		if (!name.endsWith(".jsonl")) continue;
		const file = join(sessions, name);
		let nth = 0;
		for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
			nth++;
			if (!line.includes("rbf-agy-acp-dispatch/v1")) continue;
			let entry;
			try {
				entry = JSON.parse(line);
			} catch {
				// Not the parser's own words: they quote the line.
				throw new Error(`${file}: line ${nth} isn't JSON`);
			}
			if (entry.type !== "custom" || entry.customType !== "rbf-agy-acp-dispatch/v1") continue;
			const { acpSessionId, userId } = entry.data ?? {};
			const at = Date.parse(entry.timestamp);
			if (!acpSessionId || !userId || Number.isNaN(at)) throw new Error(`${file}: line ${nth} is a record this script can't read`);
			sent.set(`${acpSessionId} ${userId}`, at);
		}
	}
	return [...sent.values()];
}

async function count(place, look) {
	try {
		const found = Map.groupBy((await look()).map(dayOf), (day) => day);
		return days.map((day) => found.get(day)?.length ?? 0);
	} catch (error) {
		console.error(`Couldn't count in ${place}: ${error.message}`);
		process.exitCode = 1;
		return undefined;
	}
}

const roam = await count("Roam", inRoam);
const pi = await count("Pi", inPi);
const row = (name, ...counts) => console.log(name.padEnd(12) + counts.map((each) => String(each ?? "?").padStart(6)).join(""));
const total = (counts) => counts?.reduce((sum, each) => sum + each, 0);
row("Day", "Roam", "Pi");
for (const [nth, day] of days.entries()) row(day, roam?.[nth], pi?.[nth]);
row("Total", total(roam), total(pi));
JS
