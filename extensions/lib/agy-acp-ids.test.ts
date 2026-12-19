// Which AGY turn an answer's id belongs to. The scripted `agy` below sends exactly the frames a case lists, in the order the live probe of 2026-12-18 showed (see `ids` in agy-acp-session.ts).
import { afterEach, describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { AcpOwner, AcpStartError } from "./agy-acp-session.ts";

const roots = process.env.PI214_TEST_ROOT;
if (!roots) throw new Error("Resolve PI214_TEST_ROOT with eng-use-external-tmp before tests");
mkdirSync(roots, { recursive: true });
const fixture = JSON.parse(readFileSync(resolve(import.meta.dirname, "../test-support/fixtures/acp-1.5.3.json"), "utf8"));
/** Steps: `["say", id, text]`, `["tool"]`, `["reply", n, stopReason]` answers the n-th prompt, `["wait"]` holds until the next prompt or a cancel arrives. */
type Step = ["say", string, string] | ["tool"] | ["reply", number, string] | ["wait"];
const owners: AcpOwner[] = [];
afterEach(async () => { for (const o of owners.splice(0)) await o.close(); });
async function owner(script: Step[]): Promise<AcpOwner> {
	const dir = mkdtempSync(join(roots!, "ids-")), exe = join(dir, "agy.cjs");
	writeFileSync(exe, `#!${process.execPath}
const script = ${JSON.stringify(script)}, fixture = ${JSON.stringify({ initialize: { ...fixture.initialize, agentInfo: { name: "AGY", version: "1.6.0" } }, sessionNew: fixture.sessionNew })}, prompts = [];
let buf = "", poke = null, signals = 0, consumed = 1, running = false;
const send = f => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...f }) + "\\n"), update = u => send({ method: "session/update", params: { sessionId: "s1", update: u } });
async function play() { if (running) return; running = true; while (script.length) { const [what, a, b] = script.shift();
	if (what === "say") update({ sessionUpdate: "agent_message_chunk", messageId: a, content: { type: "text", text: b } });
	else if (what === "tool") update({ sessionUpdate: "tool_call", toolCallId: "t" + script.length, name: "run_command", status: "in_progress", kind: "execute", title: "ls" });
	else if (what === "reply") send({ id: prompts[a], result: { stopReason: b } });
	else { await new Promise(r => { if (signals > consumed) r(); else poke = r; }); consumed = signals; }
	await new Promise(r => setTimeout(r, 15)); } running = false; }
const signal = () => { signals++; const p = poke; poke = null; p?.(); };
process.stdin.on("data", d => { buf += d; let i; while ((i = buf.indexOf("\\n")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
	if (m.method === "initialize") send({ id: m.id, result: fixture.initialize });
	else if (m.method === "session/new") send({ id: m.id, result: { ...fixture.sessionNew, sessionId: "s1" } });
	else if (m.method === "session/prompt") { prompts.push(m.id); signal(); void play(); }
	else if (m.method === "session/cancel") signal();
	else if (m.id !== undefined) send({ id: m.id, result: {} }); } });
process.stdin.on("end", () => process.exit(0));`);
	chmodSync(exe, 0o700);
	const o = await AcpOwner.open({ executable: exe, cwd: dir, args: [] }); owners.push(o); return o;
}
const quiet = { text: () => { }, thought: () => { } }, sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function typeOver(script: Step[], stop?: number) {
	const o = await owner(script), d = o.prompt("D", quiet); await sleep(150); expect(o.release()).toBe(true);
	const esc = new AbortController(); if (stop) setTimeout(() => esc.abort(), stop);
	return { d: (await d).messageId, e: (await o.prompt("E", quiet, { signal: esc.signal })).messageId };
}

describe("pi-21.5 whose words an id is", () => {
	it("one turn after another: each keeps its own last id, and a turn that only ran tools has none", async () => {
		const o = await owner([["say", "step-1", "a"], ["tool"], ["say", "step-3", "b"], ["reply", 0, "end_turn"], ["wait"], ["tool"], ["reply", 1, "end_turn"]]);
		expect((await o.prompt("A", quiet)).messageId).toBe("step-3"); expect((await o.prompt("B", quiet)).messageId).toBeUndefined();
	});
	it("typed over a turn that had spoken: its late words stay its own, and the message that took over gets no id", async () => {
		expect(await typeOver([["say", "step-1", "one"], ["wait"], ["reply", 0, "end_turn"], ["say", "step-1", " late"], ["say", "step-3", "ok E"], ["reply", 1, "end_turn"]])).toEqual({ d: "step-1", e: undefined });
	});
	it("typed over a turn that had spoken, then stopped before AGY answered it: no id, never the earlier turn's", async () => {
		expect(await typeOver([["say", "step-1", "one"], ["wait"], ["reply", 0, "end_turn"], ["say", "step-1", " late"], ["wait"], ["reply", 1, "cancelled"]], 900)).toEqual({ d: "step-1", e: undefined });
	});
	it("typed over a turn that had not spoken yet, and stopped: the first words could be either turn's, so no id", async () => {
		expect(await typeOver([["tool"], ["wait"], ["reply", 0, "end_turn"], ["say", "step-2", "late"], ["wait"], ["reply", 1, "cancelled"]], 900)).toEqual({ d: undefined, e: undefined });
	});
	it("typed over a turn that spoke, ran a tool and spoke again under a new id, then stopped before AGY answered it: no id, never the earlier turn's", async () => {
		expect(await typeOver([["say", "step-1", "one"], ["tool"], ["wait"], ["reply", 0, "end_turn"], ["say", "step-3", " after the tool"], ["wait"], ["reply", 1, "cancelled"]], 900)).toEqual({ d: "step-1", e: undefined });
	});
	it("typed over a turn that spoke, ran a tool and spoke again under a new id, then ran only tools and was ended by AGY: no id, never the earlier turn's", async () => {
		expect(await typeOver([["say", "step-1", "one"], ["tool"], ["wait"], ["reply", 0, "end_turn"], ["say", "step-3", " after the tool"], ["tool"], ["reply", 1, "end_turn"]])).toEqual({ d: "step-1", e: undefined });
	});
	it("typed over a turn that had not spoken yet, and finished by AGY: no id either, since a tools-only answer looks the same", async () => {
		expect(await typeOver([["tool"], ["wait"], ["reply", 0, "end_turn"], ["say", "step-2", "late"], ["say", "step-4", "ok E"], ["reply", 1, "end_turn"]])).toEqual({ d: undefined, e: undefined });
	});
});

describe("pi-21.5 the copy AGY makes ends in the turn Pi asked for", () => {
	// A's turn spoke, ran a tool and spoke again under a new id, as real AGY's do. B came after it.
	const source = [{ role: "user", text: "A", id: "step-0" }, { role: "agent", text: "one", id: "step-1" }, { role: "agent", text: "two", id: "step-2" }, { role: "user", text: "B", id: "step-3" }, { role: "agent", text: "b", id: "step-4" }];
	async function fork(at: string, handedOver: boolean, mode = "ids") {
		const dir = mkdtempSync(join(roots!, "copy-")), log = join(dir, "native.jsonl"), exe = join(dir, "agy.cjs");
		writeFileSync(log + ".conversations.json", JSON.stringify({ src: source }));
		writeFileSync(exe, `#!${process.execPath}\nrequire(${JSON.stringify(resolve(import.meta.dirname, "../test-support/agy-acp-fake.cjs"))})(${JSON.stringify({ log, mode, release: join(dir, "release") })});\n`); chmodSync(exe, 0o700);
		const copy = () => Object.entries(JSON.parse(readFileSync(log + ".conversations.json", "utf8"))).find(([k]) => k !== "src")?.[1] as any[];
		try { const o = await AcpOwner.fork({ executable: exe, cwd: dir, args: [], source: "src", at, handedOver }); owners.push(o); return { ok: true, copy: copy().map(s => s.text) }; }
		catch (error) { expect(error).toBeInstanceOf(AcpStartError); return { ok: false, kind: (error as AcpStartError).kind, copy: copy()?.map(s => s.text) }; }
	}
	it("at the turn's last id: the copy is that turn, whole", async () => {
		expect(await fork("step-2", false)).toEqual({ ok: true, copy: ["A", "one", "two"] });
	});
	it("at an earlier id of a turn: AGY still copies the whole turn, so Pi refuses it, unless that turn was handed over", async () => {
		expect(await fork("step-1", false)).toEqual({ ok: false, kind: "fork-point", copy: ["A", "one", "two"] });
		expect(await fork("step-1", true)).toEqual({ ok: true, copy: ["A", "one", "two"] });
	});
	it("a handed-over turn's id still has to be in the copy's last turn", async () => {
		expect(await fork("step-4", true)).toEqual({ ok: true, copy: ["A", "one", "two", "B", "b"] });
		expect(await fork("step-1", true, "ids,fork-copies-all"), "an AGY that copied past A's turn").toEqual({ ok: false, kind: "fork-point", copy: ["A", "one", "two", "B", "b"] });
	});
});
