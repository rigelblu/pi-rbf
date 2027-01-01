// Sessions on AGY in a throwaway Roam. Each has its own folder, where its scripted AGY keeps its log.
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { crc32, deflateSync } from "node:zlib";
import { type Ctx, BACKGROUND_CONTEXT as context, idOf, type PiRoamPrincipal, Request, type RequestId, RequestInbox, type SessionId, sessionOf, ThingsList, until, uuidv7, withTicks, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import type { ModelThinkingLevel } from "@earendil-works/pi-roam/v1/worker";
import { makeThing, makeWorkspace, People, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, type SendPart, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner as ownerOf, person, TEST_MODEL_PROVIDER, testModelProvider, type TestServer, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord, LiveState } from "@earendil-works/pi-roam/v1/web";
import { AgyNow, LineEntry, OutcomeEntry, RefusedEntry, SentEntry, STEP_TOOL, WakeEntry } from "../contract.ts";
import { line, messages, refusal } from "../messages.ts";
import { Box } from "./probe/contract.ts";
import { addAgy, PLUGIN, REAL_LIST } from "./roam.ts";

type Person = Extract<PiRoamPrincipal, { kind: "person" }>;
type Pick = { readonly provider: ProviderId; readonly model: string; readonly effort?: ModelThinkingLevel };

export const text = messages.in(undefined);
/** One transparent pixel. */
/** A PNG of this size, in one colour or as noise that hardly packs. */
export function picture(width: number, height: number, noise = false): Buffer {
	const rows = noise ? randomBytes((width * 3 + 1) * height) : Buffer.alloc((width * 3 + 1) * height, 120);
	for (let y = 0; y < height; y++) rows[y * (width * 3 + 1)] = 0;
	const head = Buffer.alloc(13);
	head.writeUInt32BE(width, 0);
	head.writeUInt32BE(height, 4);
	head.set([8, 2], 8);
	const chunk = (type: string, data: Buffer) => {
		const [size, body, sum] = [Buffer.alloc(4), Buffer.concat([Buffer.from(type), data]), Buffer.alloc(4)];
		size.writeUInt32BE(data.length);
		sum.writeUInt32BE(crc32(body));
		return Buffer.concat([size, body, sum]);
	};
	return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
export const damaged = () => Buffer.concat([picture(40, 40).subarray(0, 45), randomBytes(200)]);
/** One pixel. */
export const bmp = () => {
	const bytes = Buffer.alloc(58);
	bytes.write("BM");
	for (const [value, at] of [[58, 2], [54, 10], [40, 14], [1, 18], [1, 22]] as const) bytes.writeUInt32LE(value, at);
	for (const [value, at] of [[1, 26], [24, 28]] as const) bytes.writeUInt16LE(value, at);
	return bytes;
};
/** Only its first bytes are a HEIC's. */
export const heic = () => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), randomBytes(5_000)]);

export const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
export type Quiz = { readonly q: string; readonly options?: readonly string[]; readonly many?: boolean; readonly own?: false; readonly prop?: object };
export type PlayStep = readonly [string, ...(string | number | object | readonly Quiz[])[]];
export const play = (...steps: readonly PlayStep[]) => `[play] ${JSON.stringify(steps)}`;
/** AGY sends a subagent, as the real one does: it calls for it, and says 18 ms later that it's sent. */
export const sends = (id: string, Role?: string, more: object = {}): PlayStep[] => [["sub", id, { Prompt: `Read the file, ${Role ?? id}.`, ...(Role === undefined ? {} : { Role, TypeName: "research" }), ...more }], ["wait", 18], ["done", id, ""]];
export const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Tries for 15 s, then fails with `what` and what it saw last. */
export async function eventually<T>(what: string, look: () => T | Promise<T>, enough: (seen: T) => boolean): Promise<T> {
	const until = Date.now() + 15_000;
	for (;;) {
		const seen = await look();
		if (enough(seen)) return seen;
		if (Date.now() > until) throw new Error(`Never: ${what}. Last seen:\n${JSON.stringify(seen, undefined, 1)}`);
		await pause(25);
	}
}

export const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

/** An agy that lists models, and plays Pi's scripted AGY in the folder it starts in. */
export function agyInFolders(): string {
	const bin = join(mkdtempSync(join(tmpdir(), "agy-")), "agy");
	writeFileSync(`${bin}.txt`, REAL_LIST);
	writeFileSync(
		`${bin}.cjs`,
		`const { existsSync, readFileSync } = require("node:fs");
const at = (name) => process.cwd() + "/" + name;
// The scripted AGY joins what it reads as text, and one read can end inside an "é".
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
	// "[run] <command>" plays an agent that runs one: in its own folder, with what it said in run.log. No quotes and no backslashes in it.
	const [, run] = (chunk.includes('"session/prompt"') && /\\[run\\] ([^"\\\\]+)/.exec(chunk)) || [];
	if (run) { const { status, stdout, stderr } = require("node:child_process").spawnSync("/bin/sh", ["-c", run], { encoding: "utf8" }); require("node:fs").appendFileSync(at("run.log"), JSON.stringify({ run, code: status, out: stdout, err: stderr }) + "\\n"); }
	if (existsSync(at("kill-worker-on-prompt")) && chunk.includes('"session/prompt"')) process.kill(process.ppid, "SIGKILL");
});
require(${JSON.stringify(join(process.env.AGY_REPO!, "extensions/test-support/agy-acp-fake.cjs"))})({ log: at("agy.jsonl"), mode: "agy-1.5.14," + (existsSync(at("mode")) ? readFileSync(at("mode"), "utf8") : ""), release: at("release") });
`,
	);
	writeFileSync(
		bin,
		`#!/bin/sh
if [ "$1" = models ]; then cat '${bin}.txt'; exit; fi
echo $$ >>pids
[ ! -e broken ] || exit 1
exec '${process.execPath}' '${bin}.cjs' "$@"
`,
	);
	chmodSync(bin, 0o755);
	return bin;
}

export type Edit = readonly [file: string, from: string, to: string];
export const copyPlugin = (to: string) => cpSync(PLUGIN, to, { recursive: true, filter: (file) => file !== join(PLUGIN, "test") });

export class Roam {
	me!: Person;
	home!: WorkspaceId;
	agy!: ProviderId;
	other!: ProviderId;
	server: TestServer;

	private constructor(server: TestServer) {
		this.server = server;
	}

	/** With a `sharedRoot`, the plugin is what lies in there. */
	static async start({ edits = [], script = ["Other here."], plugins = [], ...rest }: { readonly plugins?: readonly string[]; readonly idleMs?: number; readonly script?: readonly string[]; readonly edits?: readonly Edit[]; readonly sharedRoot?: string; readonly dataDir?: string } = {}): Promise<Roam> {
		process.env.RBF_AGY_BIN = agyInFolders();
		process.env.RBF_AGY_PROBE = mkdtempSync(join(tmpdir(), "probes-"));
		// Roam takes no plugin that lies inside another.
		const folder = mkdtempSync(join(tmpdir(), "plugin-"));
		const probe = join(folder, "probe");
		cpSync(join(PLUGIN, "test/probe"), probe, { recursive: true });
		let agy = PLUGIN;
		if (edits.length > 0) {
			agy = join(folder, "rbf-agy");
			copyPlugin(agy);
			for (const [name, from, to] of edits) {
				const file = join(agy, name);
				const words = readFileSync(file, "utf8");
				if (words.split(from).length !== 2) throw new Error(`${name} doesn't have this once: ${from}`);
				writeFileSync(file, words.replace(from, () => to));
			}
		}
		return Roam.in(await testServer({ plugins: [...(rest.sharedRoot === undefined ? [agy] : []), TEST_MODEL_PROVIDER, probe, ...plugins], ...rest }, context), script);
	}

	static async in(server: TestServer, script: readonly string[] = ["Other here."]): Promise<Roam> {
		const roam = new Roam(server);
		roam.me = await ownerOf(roam.server, context);
		const { thing, workspace } = await addAgy(roam.server);
		roam.agy = thing;
		roam.home = workspace;
		roam.other = await testModelProvider(roam.server, { workspace, by: roam.me, script }, context);
		return roam;
	}

	async restart(stopped = () => {}) {
		await this.server.stop(context);
		stopped();
		this.server = await this.server.restart(context);
	}

	close = () => this.server.close(context);

	async as<T>(who: Person, use: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return (await this.server.client(who, context)).root(use, context);
	}

	/** Who Roam's server says the machine's owner is. */
	owner = () =>
		this.server.host.root(async (ctx) => {
			const person = await (await ctx.get(Things, {})).owner({}, ctx);
			return { person, name: (await (await ctx.get(People, {})).owner({}, ctx)).name };
		}, context);

	/** Someone else, let in by an invite to `Pi`. */
	guest = (name: string) => person(this.server, { name, in: [this.home] }, context);

	inbox = (who = this.me) => this.as(who, async (ctx) => (await ctx.get(RequestInbox, {})).count({}, ctx));

	/** A second machine. */
	box = () =>
		this.server.host.root(async (ctx) => (await makeThing(await ctx.get(Things, {}), Box, { workspace: this.home, name: "Build box", input: {}, by: { kind: "person", person: this.me.person } }, ctx)).thing, context);

	/** A session on AGY, in a project with its own folder. */
	async session({ mode = "", effort = "low", other = false, box = false, by: who = this.me }: { mode?: string; effort?: ModelThinkingLevel; other?: boolean; box?: boolean; by?: Person } = {}): Promise<Session> {
		const folder = realpathSync(mkdtempSync(join(tmpdir(), "project-")));
		writeFileSync(join(folder, "mode"), mode);
		const by = { kind: "person", person: who.person } as const;
		const model = other ? { provider: this.other, model: ids.model("faux-1"), thinking: "off" as const } : { provider: this.agy, model: ids.model("gemini-4-neon"), thinking: effort };
		const machine = box ? { machine: await this.box() } : {};
		return this.server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const project = await makeWorkspace(things, Project, { workspace: this.home, name: "Project", input: { folder: ids.folder(folder), ...machine }, by }, ctx);
			const { workspace } = await makeWorkspace(things, SessionWorkspace, { workspace: project.workspace, name: "Errands", input: { model }, by }, ctx);
			return new Session(this, sessionOf(workspace), folder, `/w/${this.home}/${project.workspace}/${workspace}`);
		}, context);
	}
}

export class Session {
	readonly roam: Roam;
	readonly id: SessionId;
	readonly folder: string;
	readonly path: string;

	constructor(roam: Roam, id: SessionId, folder: string, path: string) {
		this.roam = roam;
		this.id = id;
		this.folder = folder;
		this.path = path;
	}

	async #main(ctx: Ctx<PiRoamPrincipal>) {
		const agent = await this.#agent(ctx);
		const conversation = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		return { agent, conversation, main: await ctx.get(AgentConversation, { session: this.id, conversation }) };
	}

	async #agent(ctx: Ctx<PiRoamPrincipal>) {
		const things = await ctx.get(ThingsList, { workspace: this.id, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent", ctx))).rows;
		return ctx.get(AgentKind.contract, { workspace: this.id, thing: idOf(AgentKind, row!)! });
	}

	send = (words: string, { by = this.roam.me, later = false, parts = [] as SendPart[], to = "agent" as "agent" | "people" } = {}) =>
		this.roam.as(by, async (ctx) => void (await withTicks((await this.#main(ctx)).main, "send")!.submit({ parts: [words, ...parts], whenBusy: later ? "followUp" : "steer", to, requestId: uuidv7() }, ctx)));

	/** Takes back the only message in Roam's queue. Editing it there starts with this too. */
	takeBack = async () => {
		const [item] = await this.#inbox();
		return this.roam.as(this.roam.me, async (ctx) => withTicks((await this.#main(ctx)).main, "send")!.withdraw({ item: item!.id }, ctx));
	};

	/** A file in the session's folder, as a mention. */
	file = (name: string) =>
		this.roam.as(this.roam.me, async (ctx) => {
			const things = await ctx.get(ThingsList, { workspace: this.roam.home, kind: ThisDevice.name, from: "" });
			const [row] = (await until(things.list, (list) => list.rows.length > 0, within("this Mac", ctx))).rows;
			return { kind: "mention", type: "pi.files.file", subject: { machine: idOf(ThisDevice, row!)!, path: join(this.folder, name) }, label: name } as SendPart;
		});

	/** What only the probe plugin can do in this session (see `probe/worker.ts`). */
	probe = (what: "agent" | "plugin" | "page" | "fork" | "direct", words = "psst") => {
		const file = join(process.env.RBF_AGY_PROBE!, this.id);
		// Whole or not at all: the probe looks for it all the time.
		writeFileSync(`${file}.new`, JSON.stringify({ what, words, person: this.roam.me.person }));
		renameSync(`${file}.new`, file);
	};
	/** The worker dies once it has the next answer, before Roam stores it. */
	diesAfterAnswer = () => writeFileSync(join(process.env.RBF_AGY_PROBE!, `${this.id}.die`), "");
	#probed = (what: "answers" | "requests") => {
		const file = join(process.env.RBF_AGY_PROBE!, `${this.id}.${what}`);
		return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
	};
	directAnswers = () => this.#probed("answers");
	requests = () => this.#probed("requests").map((line) => JSON.parse(line) as { model: string; messages: { role: string; content: unknown }[] });
	/** A sent `/compact`, with the words after it. Resolves once Roam says that it's over. */
	compact = (instructions?: string) => this.roam.as(this.roam.me, async (ctx) => void (await withTicks((await this.#main(ctx)).main, "configure")!.compact(instructions === undefined ? {} : { instructions }, ctx)));
	/** How many rows "Compacting context…" the page shows. */
	compacting = async () => ((await this.#live()).compactions ?? []).length;
	/** Its Cancel. */
	cancelCompaction = async () => {
		const [running] = (await this.#live()).compactions ?? [];
		return this.roam.as(this.roam.me, async (ctx) => void (await withTicks((await this.#main(ctx)).main, "stop")!.cancelCompaction({ task: running!.taskId }, ctx)));
	};
	/** How full AGY's context is, as the page gets it. */
	context = () =>
		this.roam.as(this.roam.me, async (ctx) => {
			const { conversation } = await this.#main(ctx);
			return until(withTicks(await ctx.get(AgyNow, { session: this.id, conversation }), "read")!.context, () => true, within("AGY's context", ctx));
		});

	/** The project's right to archive and delete what is in it. */
	#move = async (ctx: Ctx<PiRoamPrincipal>) => withTicks(await ctx.get(Workspace, { workspace: this.path.split("/")[3] as WorkspaceId }), "move")!;
	archive = () => this.roam.as(this.roam.me, async (ctx) => void (await (await this.#move(ctx)).archiveWorkspace({ workspace: this.id, archived: true }, ctx)));
	delete = () => this.roam.as(this.roam.me, async (ctx) => void (await (await this.#move(ctx)).removeWorkspace({ workspace: this.id }, ctx)));
	stop = () => this.roam.as(this.roam.me, async (ctx) => void (await withTicks((await this.#main(ctx)).main, "stop")!.abort(ctx)));

	card = () =>
		eventually("a card waits for an answer", () => this.cards(), (cards) => cards.length > 0).then((cards) => cards[0]!);
	cards = () =>
		this.roam.as(this.roam.me, async (ctx) => {
			const { rows } = await (await ctx.get(RequestInbox, {})).actionablePage({ limit: 100 }, ctx);
			return rows.filter(({ conversation }) => conversation?.session === this.id);
		});
	read = (request: RequestId, who = this.roam.me) => this.roam.as(who, async (ctx) => withTicks(await ctx.get(Request, { request }), "view")!.read({}, ctx));
	answer = async (request: RequestId, allow: boolean, who = this.roam.me) =>
		this.roam.as(who, async (ctx) => {
			const card = withTicks(await ctx.get(Request, { request }), "respond")!;
			await (allow ? card.answer({ answer: {} }, ctx) : card.decline({}, ctx));
		});
	/** Answers AGY's question straight at the request, as the page or any other program does. */
	pickIn = (request: RequestId, answers: readonly { readonly picks?: readonly number[]; readonly text?: string }[], how: "answer" | "check" = "answer", who = this.roam.me) =>
		this.roam.as(who, async (ctx) => void (await withTicks(await ctx.get(Request, { request }), "respond")!.answer({ answer: { how, answers: answers.map(({ picks = [], text = "" }) => ({ picks: [...picks], text })) } }, ctx)));
	/** What AGY heard on its questions, in order: the content of an answer, or the words of a refusal. */
	heard = () =>
		this.#log().flatMap((row) => {
			const reply = row.elicitationReply as { action?: string; content?: unknown; error?: { message: string } } | undefined;
			return reply === undefined ? [] : [reply.error?.message ?? reply.content];
		});
	/** What AGY heard, in order: `allow`, `deny` or `cancelled`. */
	replies = () =>
		this.#log().flatMap((row) => {
			const { outcome } = (row.permissionReply as { outcome?: { outcome: string; optionId?: string } } | undefined) ?? {};
			return outcome === undefined ? [] : [outcome.optionId ?? outcome.outcome];
		});

	pick = ({ provider, model, effort = "off" }: Pick) =>
		this.roam.as(this.roam.me, async (ctx) => {
			const { agent, conversation } = await this.#main(ctx);
			await withTicks(agent, "configure")!.setModel({ model: { provider, model: ids.model(model), thinking: effort }, conversation }, ctx);
		});
	pickOther = () => this.pick({ provider: this.roam.other, model: "faux-1" });
	pickAgy = (model = "gemini-4-neon", effort: ModelThinkingLevel = "low") => this.pick({ provider: this.roam.agy, model, effort });

	#view = () =>
		this.roam.as(this.roam.me, async (ctx) => {
			const { view } = withTicks((await this.#main(ctx)).main, "read")!;
			return (await until(view, (seen) => seen !== null, within("the chat", ctx))) as ConversationView;
		});
	entries = async () => (await this.#view()).entries;
	#live = async () => ((await this.#view()).docs["pi.live"] ?? {}) as LiveState;
	/** What the page shows of the answer AGY is writing. */
	live = async () => {
		const { generation } = await this.#live();
		return (generation?.message?.content ?? []).map((part) => ("text" in part ? part.text : "")).join("");
	};

	/** The names of AGY's subagents at work, as the page gets them: a list for each conversation that has any. */
	now = (who = this.roam.me) =>
		this.roam.as(who, async (ctx) => {
			const { conversation } = await this.#main(ctx);
			const { subagents } = withTicks(await ctx.get(AgyNow, { session: this.id, conversation }), "read")!;
			const names = await until(subagents, () => true, within("what AGY is doing", ctx));
			return names.length === 0 ? [] : [[...names]];
		});
	counts = (...names: string[]) => eventually(`at work: ${names.join(", ") || "none"}`, this.now, (seen) => JSON.stringify(seen) === JSON.stringify(names.length === 0 ? [] : [names]));

	/** The chat as Tom reads it, a row for each piece. */
	rows = async () => (await this.entries()).flatMap(rowsOf);
	sees = (words: string, times = 1) => eventually(`the chat shows "${words}"`, this.rows, (rows) => rows.filter((row) => row.includes(words)).length >= times);
	/** Tom's messages that aren't in the chat yet. */
	queued = async () => (await this.#inbox()).map(({ content }) => content!.map(({ text: words }) => words ?? "<image>").at(-1)!);
	#inbox = async () => {
		const { items = [] } = ((await this.#view()).docs["pi.inbox"] ?? {}) as { items?: readonly { id: number; content?: readonly { text?: string }[] }[] };
		return items.filter(({ content }) => content !== undefined);
	};
	/** What the plugin stored before AGY got something. */
	sent = async () => (await this.entries()).flatMap((entry) => (SentEntry.is(entry) ? [entry.data] : []));
	outcomes = async () => (await this.entries()).flatMap((entry) => (OutcomeEntry.is(entry) ? [[entry.data.state, entry.data.reason].filter(Boolean).join(" ")] : []));
	rests = async () => void (await eventually("Roam's run ends", this.#live, ({ run }) => run === undefined));
	/** Waits until AGY's turns are over, and Roam has drawn all they showed. */
	ends = async (times = 1) => {
		await eventually(`${times} turns end`, this.outcomes, (all) => all.length >= times);
		await this.rests();
	};

	#log(): { permissionReply?: unknown; elicitationReply?: unknown; in?: { method?: string; params?: Record<string, unknown>; id?: unknown; result?: unknown }; out?: { method?: string; id?: unknown; result?: unknown; error?: unknown } }[] {
		const file = join(this.folder, "agy.jsonl");
		return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
	}
	calls = (method: string) => this.#log().flatMap((row) => (row.in?.method === method ? [row.in.params ?? {}] : []));
	got = () => this.calls("session/prompt").map(wordsOf);
	/** The pictures of each message AGY got. The scripted AGY logs what they are, never their bytes. */
	pictures = () => this.calls("session/prompt").map(({ prompt }) => (prompt as { type: string; mimeType: string; sha256: string; width: number; height: number }[]).filter(({ type }) => type === "image"));
	/** Count with this, not `got`, when AGY asks something: it refuses a message that crosses its question, and gets it again after the answer. */
	took = () => {
		const log = this.#log();
		return log.flatMap((row) => (row.in?.method === "session/prompt" && !log.some(({ out }) => out?.error !== undefined && out.id === row.in!.id) ? [wordsOf(row.in.params ?? {})] : []));
	};
	order = () => this.#log().flatMap((row) => (row.in?.method === undefined ? [] : [row.in.method]));
	log = () => this.#log();
	gets = (words: string) => eventually(`AGY gets "${words}"`, this.got, (all) => all.some((each) => each.includes(words)));
	pids = () => (existsSync(join(this.folder, "pids")) ? readFileSync(join(this.folder, "pids"), "utf8").split("\n").filter(Boolean).map(Number) : []);
	unset = (file: string) => rmSync(join(this.folder, file));
	set = (file: string, words = "") => writeFileSync(join(this.folder, file), words);

	/** The SHA-256 of each picture as Roam stored it. The page's view of the chat leaves pictures out. */
	stored = () => {
		const store = new DatabaseSync(join(this.roam.server.dataDir, "workers", this.id, "store.sqlite"), { readOnly: true });
		const rows = store.prepare(`SELECT record FROM "pi.harness.durable:entries"`).all() as { record: string }[];
		store.close();
		return rows.flatMap(({ record }) => (JSON.parse(record) as EntryRecord).model?.flatMap(({ content }) => (typeof content === "string" ? [] : content.flatMap((part) => (part.type === "image" ? [createHash("sha256").update(part.data).digest("hex")] : [])))) ?? []);
	};

	/** Changes what Roam stored of this chat, as another version of the plugin could have left it. Only while Roam is stopped. */
	rewrite = (from: string, to: string) => {
		const store = new DatabaseSync(join(this.roam.server.dataDir, "workers", this.id, "store.sqlite"));
		const { changes } = store.prepare(`UPDATE "pi.harness.durable:entries" SET record = replace(record, :from, :to) WHERE instr(record, :from)`).run({ from, to });
		store.close();
		if (changes === 0) throw new Error(`Roam stored no ${from}`);
	};

	workerPid = async () => {
		const state = (await this.roam.server.workers(context))[this.id];
		return state !== undefined && "pid" in state ? (state.pid as number) : undefined;
	};
}

const wordsOf = ({ prompt }: Record<string, unknown>) => (prompt as { type: string; text: string }[]).flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");

function rowsOf(entry: EntryRecord): string[] {
	if (LineEntry.is(entry)) return [`line: ${text.render(line(entry.data))}`];
	if (WakeEntry.is(entry)) return [`own: ${text("wake")}`];
	if (RefusedEntry.is(entry)) return [`line: ${text.render(refusal(entry.data))}`];
	const message = entry.model?.[0];
	if (message?.role === "user") {
		const parts = typeof message.content === "string" ? [message.content] : message.content.map((part) => (part.type === "text" ? part.text : `<${part.type}>`));
		return [`me: ${parts.at(-1)}`];
	}
	if (message?.role === "toolResult") {
		const words = message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
		return [`output${message.isError ? " (error)" : ""}: ${stateOf(message.details)}${words}`];
	}
	if (message?.role !== "assistant") return [];
	const said = message.content.map((part) => {
		if (part.type === "text") return `text: ${part.text}`;
		if (part.type === "thinking") return `thinking: ${part.thinking}`;
		return part.type === "toolCall" ? `step: ${part.name === STEP_TOOL ? (part.arguments.command ?? part.arguments.file ?? part.arguments.title) : part.name}` : "";
	});
	return [...said, ...(message.errorMessage === undefined || message.stopReason === "aborted" ? [] : [`error: ${message.errorMessage}`]), ...(message.stopReason === "aborted" ? ["stopped"] : [])];
}

const stateOf = (details: unknown) => {
	const state = (details as { state?: string } | undefined)?.state;
	return state === undefined ? "" : `[${state}] `;
};
