// One chat's code without a Roam: the real `Chat`, the scripted AGY, and a stand-in for what Roam stores. For moments a whole Roam can't be held at.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Request, Roam } from "../chat.ts";
import { AGY_API } from "../contract.ts";
import { PLUGIN } from "./roam.ts";
import { agyInFolders, pause } from "./sessions.ts";

/** Node doesn't load a class with fields in its constructor's brackets, so this loads the plugin as JavaScript. */
function asJavaScript(): string {
	const typescript = createRequire(join(process.env.AGY_REPO!, "package.json"))("typescript") as { transpileModule(source: string, options: object): { outputText: string } };
	const compilerOptions = { target: "ESNext", module: "ESNext" };
	const to = mkdtempSync(join(tmpdir(), "javascript-"));
	mkdirSync(join(to, "lib"));
	for (const file of [...readdirSync(PLUGIN), ...readdirSync(join(PLUGIN, "lib")).map((each) => join("lib", each))]) {
		if (!file.endsWith(".ts")) continue;
		const { outputText } = typescript.transpileModule(readFileSync(join(PLUGIN, file), "utf8"), { compilerOptions });
		// Pi's files call each other `.js`.
		writeFileSync(join(to, file), outputText.replace(/(from "\.[^"]*)\.js"/g, '$1.ts"'));
	}
	return to;
}
const from = pathToFileURL(asJavaScript()).href;
export const { Chat } = (await import(`${from}/chat.ts`)) as typeof import("../chat.ts");
export const { Stored } = (await import(`${from}/stored.ts`)) as typeof import("../stored.ts");

type Row = { conversationId: number; id: number; kind: string; data?: any; model?: readonly object[] };
const ME = { kind: "person", person: "tom" };

export class Alone {
	readonly rows: Row[] = [];
	/** What the page was told about the count, in order. */
	readonly told: (number | undefined)[] = [];
	picked = "agy";
	machine = "node:local";
	/** Holds the next read of the chat until it's called. */
	held: Promise<void> | undefined;
	/** Roam takes no message of the plugin's own. */
	deaf = false;
	/** Runs once the plugin has stored that AGY gets a message. */
	onSent = () => {};
	chat: InstanceType<typeof Chat>;
	readonly #folder = mkdtempSync(join(tmpdir(), "alone-"));

	constructor() {
		process.env.RBF_AGY_BIN = agyInFolders();
		this.chat = this.#start();
	}

	get used(): number | undefined {
		return this.chat.context?.used ?? undefined;
	}

	#add = (row: Partial<Row>) => {
		const stored = { conversationId: 1, id: this.rows.length + 1, ...row } as Row;
		this.rows.push(stored);
		return stored;
	};

	#start() {
		const conversation = {
			agent: async () => ({ model: { provider: this.picked } }),
			entries: async (_query: unknown, size: number, at = 0) => {
				const all = this.rows.toReversed();
				const held = this.held;
				this.held = undefined;
				await held;
				return { items: all.slice(at, at + size), next: at + size < all.length ? at + size : undefined };
			},
			submit: async ({ type, entry }: { type: string; entry: Partial<Row> }) => {
				if (type === "input" && this.deaf) throw new Error("no run");
				const { id } = this.#add(entry);
				return { status: async () => ({ entry: id }) };
			},
			commit: async (run: (tx: object) => Promise<unknown>) => {
				const done = await run({ doc: async () => ({ items: [], run: {} }), appendEntry: async (entry: { kind: string }, _id: number, { data }: { data: object }) => this.#add({ kind: entry.kind, data }) });
				this.onSent();
				return done;
			},
		};
		const durable = { conversation: async () => conversation, snapshot: async () => ({ items: [] }), submission: async () => undefined };
		const harness = { durable, location: async () => ({ machine: "mac" }), env: async () => ({ id: this.machine, cwd: this.#folder }) };
		const roam = { harness: () => harness, asWorker: (run: (ctx: object) => unknown) => run({}), machineName: () => "Build box", busy: () => {}, now: () => void this.told.push(this.used), withdrawOld: async () => {} };
		return (this.chat = new Chat(1 as never, roam as unknown as Roam));
	}

	/** Tom's message, and Roam asks the plugin before it asks the picked model. */
	async asks(words: string): Promise<boolean> {
		this.#add({ kind: "pi.harness.input", data: { author: ME }, model: [{ role: "user", content: [{ type: "text", text: "<from Tom>" }, { type: "text", text: words }] }] });
		return this.chat.mayAsk(async () => this.picked === "agy");
	}

	/** A whole run on AGY, which answers in one piece. */
	async agy(words: string, signal?: AbortSignal): Promise<void> {
		if (!(await this.asks(words))) throw new Error("AGY isn't asked");
		const request = { provider: "agy", model: { id: "gemini-4-neon", name: "Neon", reasoning: false }, owner: { id: "tom", name: "Tom" }, signal, results: [], context: {} } as unknown as Request;
		const nothing = () => {};
		await this.chat.answer(request, { text: nothing, thinking: nothing, step: nothing, done: nothing }).catch((error: unknown) => {
			if (signal?.aborted !== true) throw error;
		});
		this.ends(AGY_API);
		await pause(50);
	}

	/** Roam's run is over. `api`: whose model answered in it. */
	ends(api?: string) {
		if (api !== undefined) this.#add({ kind: "pi.message", model: [{ role: "assistant", api, content: [] }] });
		this.chat.runEnded(false);
	}

	async restart() {
		await this.chat.end();
		this.#start();
	}

	/** What the newest entry of this kind says. */
	last = (kind: string) => this.rows.findLast((row) => row.kind === kind)?.data;
}
