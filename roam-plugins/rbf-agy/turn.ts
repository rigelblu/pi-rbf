// AGY's turn in one Roam conversation. It outlives Roam's requests: each of AGY's steps ends one answer, and Roam asks again.
import { BACKGROUND_CONTEXT, type Context, type Ctx, type JsonValue, type PiRoamPrincipal, type RequestId, reportError, type Static, uuidv7 } from "@earendil-works/pi-roam/v1";
import { conversationKey, drawnInput, inputAuthor, inputChat, type Location } from "@earendil-works/pi-roam/v1/harness";
import type { Api, Conversation, ConversationId, Entry, EntryId, EntryRecord, ExecutionEnv, InboxItem, Model } from "@earendil-works/pi-roam/v1/worker";
import { InboxDoc } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { type Approval, ChatEntry, LineEntry, type LineReason, OutcomeEntry, type OutcomeReason, RefusedEntry, type RefusalReason, SentEntry, type StepState, type TurnState } from "./contract.ts";
import { AcpRpcError } from "./lib/agy-acp.ts";
import { ACP_DEFINITE_STOP_REASONS, AcpCancelTimeoutError, AcpConfigError, AcpOwner, type AcpPromptResult, AcpStartError, type AcpToolUpdate, isAcpUpFrontRefusal } from "./lib/agy-acp-session.ts";
import { BOUNDS, inertText, type ParsedPermissionRequest, parameterLine, parsePermissionRequest, sanitizeDisplayText } from "./lib/agy-native.ts";
import { messages } from "./messages.ts";
import { agyBinary } from "./models.ts";

/** After AGY has gone on for this long, a step stops waiting for its command. */
const LET_GO_MS = 700;
/** How long AGY has to confirm a stop. */
const STOP_GRACE_MS = 3_000;
/** Keep this above STOP_GRACE_MS: a message sent right after Stop waits here for the stop to be confirmed. */
const ENDING_MS = 4_000;
const COMMANDS_MS = 2_000;
const STEP_POLL_MS = 50;
const OUTPUT_BYTES = 64 * 1024;
const PAGE = 100;

const text = messages.in(undefined);
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** Ids, times and outcomes only. Nothing Tom or AGY wrote goes in a log. */
const log = (what: string, facts: Record<string, string | number | null>) =>
	console.info(`rbf.agy: ${what} ${Object.entries(facts).map(([name, value]) => `${name}=${value}`).join(" ")}`);

/** Starts the id of every step call the plugin makes. A later worker knows a cut off step by it. */
export const STEP_ID = "agy-";
export const CUT_OFF: StepEnd = { state: "unknown", output: "Not known if it finished." };
const NOT_RUN = {
	no: "You said no. AGY didn't run it.",
	late: "AGY's request was rejected after 15 minutes without an answer.",
	unreadable: "AGY sent a request Roam can't show safely, so it was rejected.",
};

export type StepCall = { name: string; kind: string; title: string; command?: string; file?: string };
type StepEnd = { readonly state: StepState; readonly output: string };
type Step = { readonly id: string; readonly call: StepCall; end?: StepEnd; left?: true; ask?: Ask };
type Shown = { readonly text: string } | { readonly thinking: string } | { readonly step: Step } | { readonly over: true };

export type Card = Static<typeof Approval.input> & { readonly why: string };
/** `closed`: nobody can answer it anymore. */
export type CardAnswer = "yes" | "closed" | keyof typeof NOT_RUN;
/** Roam's requests to a person, for the step whose call it's running. */
export type Cards = {
	raise(card: Card, to: string): Promise<RequestId>;
	answer(request: RequestId): Promise<CardAnswer | undefined>;
	withdraw(request: RequestId): Promise<void>;
};

/** What Roam lets the plugin do in its session's worker. */
export type Roam = {
	harness(): OpenHarness | undefined;
	asWorker<T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T>;
	machineName(location: Location): string | undefined;
	/** Keeps the worker, and AGY with it, from being closed as idle. */
	busy(turns: number): void;
};

/** One of Roam's requests to the model, with the turn it belongs to. */
export type Request = {
	readonly model: Model<Api>;
	readonly effort: string | undefined;
	readonly owner: { readonly id: string; readonly name: string };
	readonly signal: AbortSignal | undefined;
	/** The tool calls whose results this request brings. */
	readonly results: readonly string[];
	readonly context: Context;
};

/** The answer Roam shows while it's written. */
export type Answer = {
	text(delta: string): void;
	thinking(delta: string): void;
	step(id: string, call: StepCall): void;
	done(): void;
};

export class Stopped extends Error {}

/** AGY waiting for permission. It gets the first answer, and no other. */
class Ask {
	answered: CardAnswer | undefined;

	constructor(
		readonly card: Card,
		readonly reply: (answer: CardAnswer) => void,
	) {}

	settle(answer: CardAnswer) {
		if (this.answered !== undefined) return;
		this.answered = answer;
		this.reply(answer);
	}
}

class Turn {
	readonly id = uuidv7();
	readonly abort = new AbortController();
	readonly steps = new Map<string, Step>();
	readonly asks = new Set<Ask>();
	readonly shown: Shown[] = [];
	/** The step whose call Roam is running. */
	step: Step | undefined;
	state: TurnState | undefined;
	why: "stop" | "switched" = "stop";
	/** Its outcome is stored. */
	ended: Promise<void>;
	settle!: () => void;
	#wake: () => void = () => {};

	constructor(
		readonly agy: AcpOwner,
		readonly owner: string,
	) {
		this.ended = new Promise((done) => {
			this.settle = done;
		});
	}

	show(event: Shown) {
		this.shown.push(event);
		this.#wake();
	}

	add(id: string, call: StepCall): Step {
		const step = { id: `${STEP_ID}${uuidv7()}`, call };
		this.steps.set(id, step);
		this.show({ step });
		return step;
	}

	async next(signal: AbortSignal | undefined): Promise<Shown | undefined> {
		while (this.shown.length === 0 && signal?.aborted !== true) {
			await new Promise<void>((wake) => {
				this.#wake = wake;
				signal?.addEventListener("abort", () => wake(), { once: true });
			});
		}
		return signal?.aborted === true ? undefined : this.shown.shift();
	}

	stop(why: "stop" | "switched") {
		if (this.abort.signal.aborted) return;
		this.why = why;
		this.abort.abort();
		this.closeAsks();
	}

	closeAsks() {
		for (const ask of this.asks) ask.settle("closed");
	}
}

type Not = { readonly entry: EntryRecord; readonly reason: RefusalReason; readonly about: string[] };
type Past = {
	readonly waiting: EntryRecord[];
	/** AGY's last turn, as the conversation stores it. */
	readonly last: { readonly turn: string; readonly state: TurnState | undefined; readonly reason: OutcomeReason | null } | undefined;
	readonly drawn: readonly { readonly turn: string; readonly reason: LineReason }[];
	/** Another provider's model answered after AGY got its last message. */
	readonly missed: boolean;
	/** The conversation holds messages that AGY never gets. */
	readonly earlier: boolean;
};

const partsOf = (entry: EntryRecord) => {
	const content = entry.model?.[0]?.role === "user" ? entry.model[0].content : [];
	return typeof content === "string" ? [{ type: "text" as const, text: content }] : content;
};
/** Without the sender's tag, and without what other people said to each other in the session. */
const typed = (entry: EntryRecord) =>
	partsOf(entry)
		.slice(inputChat(entry) === undefined ? 1 : 2)
		.flatMap((part) => (part.type === "text" ? [part.text] : []))
		.join("\n")
		.trim();
const oneLine = (raw: string, length: number) =>
	[...sanitizeDisplayText(raw).replace(/\s+/g, " ").trim()].slice(0, length).join("").trim();

export class Chat {
	#opened: { session: string; folder: string; at: EntryId } | undefined;
	#agy: AcpOwner | undefined;
	#turn: Turn | undefined;
	/** Roam's run is going, so a line written now would land above its answer. */
	#inRun = false;
	#owed: { turn: string; reason: LineReason }[] = [];
	readonly #said = new Set<string>();

	constructor(
		readonly id: ConversationId,
		readonly roam: Roam,
	) {}

	get busy(): boolean {
		return this.#turn !== undefined && this.#turn.state === undefined;
	}

	/** Answers one request: with a new message for AGY, or with what the running turn shows next. */
	async answer(request: Request, answer: Answer): Promise<void> {
		this.#inRun = true;
		const running = this.#turn;
		const goesOn = running?.step !== undefined && request.results.includes(running.step.id) && !running.abort.signal.aborted;
		let turn = goesOn ? running : await this.#begin(request, false);
		let began = false;
		while (turn !== undefined) {
			const shown = await turn.next(request.signal);
			if (shown === undefined) {
				// Roam marks an answer that has begun as stopped.
				if (began) this.#said.add(`${turn.id} stop`);
				turn.stop("stop");
				await turn.ended;
				throw new Stopped();
			}
			began ||= !("over" in shown);
			if ("text" in shown) answer.text(shown.text);
			else if ("thinking" in shown) answer.thinking(shown.thinking);
			else if ("step" in shown) {
				turn.step = shown.step;
				return answer.step(shown.step.id, shown.step.call);
			} else turn = await this.#begin(request, true);
		}
		answer.done();
	}

	/** Waits for the step Roam shows under `call`, and for Tom when AGY needs his yes. It runs nothing: AGY does. */
	async step(call: string, signal: AbortSignal | undefined, cards: Cards): Promise<StepEnd | undefined> {
		const turn = this.#turn;
		const step = turn?.step;
		if (turn === undefined || step === undefined || step.id !== call) return undefined;
		let movedOn: number | undefined;
		let card: RequestId | undefined;
		try {
			for (;;) {
				if (signal?.aborted) {
					turn.stop("stop");
					throw new Stopped();
				}
				if (step.end !== undefined) return step.end;
				if (turn.state === "unknown" || step.ask?.answered === "closed") return CUT_OFF;
				const waits = step.ask !== undefined && step.ask.answered === undefined;
				if (waits) {
					card ??= await cards.raise(step.ask!.card, turn.owner);
					const answer = await cards.answer(card);
					if (answer !== undefined) this.#settle(step, answer);
				}
				if (waits || turn.shown.length === 0) movedOn = undefined;
				else movedOn ??= Date.now();
				if (movedOn !== undefined && Date.now() - movedOn > LET_GO_MS) {
					step.left = true;
					return { state: "left", output: "Still running. AGY carried on." };
				}
				await sleep(STEP_POLL_MS);
			}
		} catch (error) {
			if (signal?.aborted) turn.stop("stop");
			if (signal?.aborted || step.ask === undefined) throw error;
			reportError("rbf.agy: asking for permission", error, BACKGROUND_CONTEXT);
			this.#settle(step, "unreadable");
			return step.end;
		} finally {
			if (card !== undefined && (step.ask!.answered === "closed" || step.ask!.answered === "unreadable")) await cards.withdraw(card);
		}
	}

	#settle(step: Step, answer: CardAnswer) {
		step.ask!.settle(answer);
		// AGY can report a rejected step as completed, so the answer it got decides.
		if (answer in NOT_RUN) step.end = { state: "no", output: NOT_RUN[answer as keyof typeof NOT_RUN] };
	}

	runEnded() {
		this.#inRun = false;
		if (this.busy) this.#turn!.stop("stop");
		void this.#drawOwed();
	}

	/** Stops AGY before another provider's model gets the conversation. */
	async leave(): Promise<void> {
		if (this.busy) {
			this.#turn!.stop("switched");
			await this.#turn!.ended;
		}
		await this.close();
	}

	/** The worker is closing, so nothing can be stored: the next worker finds a turn that never ended. */
	async end(): Promise<void> {
		if (this.busy) this.#turn!.state = "unknown";
		await this.close();
	}

	async close(): Promise<void> {
		const agy = this.#agy;
		this.#agy = undefined;
		if (agy === undefined) return;
		await agy.close().catch((error: unknown) => reportError("rbf.agy: closing AGY", error, BACKGROUND_CONTEXT));
		log("closed", { pid: agy.child.pid ?? null });
	}

	/** Sends what waits, or says why not. `undefined`: nothing was sent, and the answer ends as it is. */
	async #begin(request: Request, again: boolean): Promise<Turn | undefined> {
		const before = this.#turn;
		if (before !== undefined) {
			await Promise.race([before.ended, sleep(ENDING_MS)]);
			await this.#end(before, "unknown", "restarted");
		}
		const { model, signal, context } = request;
		const past = await this.roam.asWorker((ctx) => this.#past(model, ctx));
		let unknown = past.last?.state === "unknown" || before?.state === "unknown";
		if (past.last !== undefined && past.last.state === undefined) {
			unknown = true;
			await this.#store(OutcomeEntry, { turn: past.last.turn, state: "unknown", reason: "restarted" });
			this.#owe(past.last.turn, "restarted");
		} else if (past.last !== undefined && past.last.reason !== "stop" && !past.drawn.some(({ turn, reason }) => turn === past.last!.turn && reason === past.last!.reason)) this.#owe(past.last.turn, past.last.reason);
		// They're about the turn before, so they go above this answer.
		if (!again) await this.#drawOwed();

		if (past.waiting.length === 0) {
			if (again || (past.last !== undefined && past.last.state === undefined)) return undefined;
			throw new Error(text("nothingToSend"));
		}
		const nots: Not[] = [];
		let going = past.waiting;
		const refuse = (reason: RefusalReason, ...about: string[]) => {
			nots.push(...going.map((entry) => ({ entry, reason, about })));
			going = [];
			return this.#refuse(nots);
		};
		const sift = async (check: (entry: EntryRecord) => Promise<Omit<Not, "entry"> | undefined> | Omit<Not, "entry"> | undefined) => {
			const ok: EntryRecord[] = [];
			for (const entry of going) {
				const not = await check(entry);
				if (not === undefined) ok.push(entry);
				else nots.push({ entry, ...not });
			}
			going = ok;
		};
		const tooSoon = async () => {
			nots.push(...going.map((entry) => ({ entry, reason: "tooSoon" as const, about: [] })));
			await this.#refuse(nots);
			throw new Stopped();
		};

		if (unknown) return refuse("unknownOutcome");
		if (past.missed) return refuse("missedMessages");
		await sift((entry) => checkMessage(entry, request.owner));
		if (going.length === 0) return this.#refuse(nots);
		const harness = this.roam.harness();
		let at: Location | undefined;
		let env: ExecutionEnv | undefined;
		try {
			at = await harness?.location(conversationKey(this.id), context);
			env = at && (await harness!.env(at, context));
		} catch (error) {
			if (signal?.aborted) return tooSoon();
			throw error;
		}
		if (at === undefined || env === undefined) return refuse("noStart");
		if (env.id !== "node:local") return refuse("machine", this.roam.machineName(at) ?? "another machine");

		let agy: AcpOwner;
		try {
			agy = await this.#open(env.cwd, signal);
		} catch (error) {
			if (!(error instanceof AcpStartError)) throw error;
			if (error.kind === "stopped") return tooSoon();
			return refuse(error.kind === "sign-in" ? "signIn" : "noStart");
		}
		const effort = model.reasoning ? (request.effort ?? "off") : undefined;
		try {
			await agy.configure({ model: model.id, ...(effort === undefined ? {} : { thought: effort }) });
		} catch (error) {
			if (error instanceof AcpConfigError) return refuse("noSwitch", [model.name, ...(effort === undefined ? [] : [effort])].join(", "));
			await this.close();
			return refuse("noStart");
		}
		await sift((entry) => checkCommand(entry, agy));
		if (going.length === 0) return this.#refuse(nots);
		if (signal?.aborted) return tooSoon();
		await this.#refuse(nots);

		const turn = new Turn(agy, request.owner.id);
		const sent = going.map(({ id }) => id);
		// Before AGY gets it: a worker that starts after a crash finds this, and doesn't send the message again.
		await this.#store(SentEntry, { turn: turn.id, messages: sent, model: model.id, effort: effort ?? null });
		if (signal?.aborted) {
			await this.#tell(OutcomeEntry, { turn: turn.id, state: "stopped", reason: "stop" });
			return tooSoon();
		}
		log("sent", { turn: turn.id, messages: sent.join(","), model: model.id, effort: effort ?? null });
		if (past.earlier && past.last === undefined) await this.#tell(LineEntry, { turn: turn.id, reason: "newContext" });
		this.#turn = turn;
		this.roam.busy(1);
		void this.#run(turn, going);
		return turn;
	}

	/** Reads back to the last message sent. The first time in this worker, back to where AGY's chat opened. */
	async #past(model: Model<Api>, context: Context): Promise<Past> {
		const queued = ((await this.roam.harness()?.durable.snapshot(InboxDoc, this.id, context))?.items ?? []) as readonly InboxItem[];
		const conversation = await this.#conversation(context);
		const rows: EntryRecord[] = queued.flatMap((item) => (item.mode === "write" ? [{ ...(item.entry as unknown as EntryRecord), conversationId: this.id }] : [])).reverse();
		// A forked conversation shows its parent's entries too, and AGY's chat belongs to the parent.
		const own = () => rows.filter((row) => row.conversationId === this.id);
		const until = this.#opened === undefined ? ChatEntry : SentEntry;
		let cursor: Parameters<Conversation["entries"]>[2];
		do {
			const page = await conversation.entries({ order: "descending" }, PAGE, cursor, context);
			rows.push(...page.items);
			cursor = page.next;
		} while (cursor !== undefined && !own().some((row) => until.is(row)));

		const mine = own();
		const opened = mine.find((row) => ChatEntry.is(row));
		if (this.#opened === undefined && opened !== undefined && ChatEntry.is(opened)) this.#opened = { ...opened.data, at: opened.id };
		const sent = mine.flatMap((row) => (SentEntry.is(row) ? [row.data] : []));
		const refused = mine.flatMap((row) => (RefusedEntry.is(row) ? [row.data] : []));
		const outcome = mine.flatMap((row) => (OutcomeEntry.is(row) && row.data.turn === sent[0]?.turn ? [row.data] : []))[0];
		const named = new Set([...sent, ...refused].flatMap((data) => data.messages));
		const other = mine.findIndex((row) => row.model?.[0]?.role === "assistant" && row.model[0].provider !== model.provider);
		const fresh = other === -1 ? mine : mine.slice(0, other);
		const waits = (row: EntryRecord) => inputAuthor(row) !== undefined && !named.has(row.id);
		const waiting = fresh.filter(waits).reverse();
		return {
			waiting,
			last: sent[0] && { turn: sent[0].turn, state: outcome?.state, reason: outcome?.reason ?? null },
			drawn: mine.flatMap((row) => (LineEntry.is(row) ? [row.data] : [])),
			missed: sent.length > 0 && other !== -1 && (this.#opened === undefined || mine[other]!.id > this.#opened.at),
			earlier: rows.some((row) => inputAuthor(row) !== undefined && !named.has(row.id) && !waiting.includes(row)),
		};
	}

	async #open(folder: string, signal: AbortSignal | undefined): Promise<AcpOwner> {
		if (this.#agy?.state === "idle") return this.#agy;
		await this.close();
		const known = this.#opened;
		const options = {
			executable: agyBinary(),
			cwd: known?.folder ?? folder,
			args: [],
			...(signal === undefined ? {} : { signal }),
			requests: {
				permission: (params: unknown) => this.#permission(params, options.cwd),
				question: () => {
					throw new AcpRpcError(-32603, "Roam could not show the question");
				},
			},
		};
		const agy = await (known === undefined ? AcpOwner.open(options) : AcpOwner.resume({ ...options, acpSessionId: known.session }));
		this.#agy = agy;
		agy.setWakeListener(() => void this.#stopOwnWork(agy));
		log(known === undefined ? "opened" : "resumed", { session: agy.acpSessionId, pid: agy.child.pid ?? null });
		if (known === undefined) {
			const chat = { session: agy.acpSessionId, folder: options.cwd };
			try {
				this.#opened = { ...chat, at: (await this.#store(ChatEntry, chat)) ?? (0 as EntryId) };
			} catch (error) {
				await this.close();
				throw error;
			}
		}
		return agy;
	}

	/** Leaves AGY's request with its step, which asks Tom. */
	#permission(params: unknown, folder: string): unknown {
		const turn = this.#turn;
		const asked = parsePermissionRequest(params, this.#agy?.acpSessionId ?? "", folder);
		if (turn === undefined || turn.state !== undefined || turn.abort.signal.aborted) return { outcome: { outcome: "cancelled" } };
		let step = turn.steps.get(asked.toolCallId);
		// Roam shows one card for each step call, so a second question about a step needs a call of its own.
		if (step === undefined || step.end !== undefined || step.left || step.ask !== undefined) {
			const { kind, title, command } = asked;
			step = turn.add(asked.toolCallId, step?.call ?? callOf({ kind, title, rawInput: { CommandLine: command } }));
		}
		return new Promise((done) => {
			step.ask = new Ask(cardOf(asked), (answer) => {
				log("answered", { turn: turn.id, answer });
				const optionId = answer === "yes" ? asked.allowOptionId : answer === "closed" || !asked.sessionMatches ? undefined : asked.rejectOptionId;
				done({ outcome: optionId === undefined ? { outcome: "cancelled" } : { outcome: "selected", optionId } });
			});
			turn.asks.add(step.ask);
			if (!asked.valid) this.#settle(step, "unreadable");
		});
	}

	/** Until the plugin can show work AGY starts by itself, it ends that work, and the conversation with it. */
	async #stopOwnWork(agy: AcpOwner): Promise<void> {
		const last = this.#turn;
		if (this.#agy !== agy || last === undefined) return;
		last.state = "unknown";
		last.ended = this.#outcome(last.id, "unknown", "unconfirmed");
		await Promise.all([last.ended, this.close()]);
	}

	async #run(turn: Turn, entries: readonly EntryRecord[]): Promise<void> {
		const handlers = {
			text: (delta: string) => turn.show({ text: delta }),
			thought: (delta: string) => turn.show({ thinking: delta }),
			tool: (update: AcpToolUpdate) => onStep(turn, update),
		};
		try {
			const result = await turn.agy.prompt(entries.map(typed).join("\n\n"), handlers, { signal: turn.abort.signal, cancelGraceMs: STOP_GRACE_MS });
			await this.#end(turn, ...endOf(result, turn.why));
		} catch (error) {
			if (isAcpUpFrontRefusal(error) && turn.agy.state === "idle") {
				const about = [oneLine(error.wireMessage ?? "", 200).replace(/\.$/, "")];
				await this.#tell(RefusedEntry, { messages: entries.map(({ id }) => id), reason: "refused", about });
				await this.#end(turn, "finished", "refused");
			} else await this.#end(turn, "unknown", error instanceof AcpCancelTimeoutError ? "unconfirmed" : "lost");
		}
	}

	async #end(turn: Turn, state: TurnState, reason: OutcomeReason | null): Promise<void> {
		if (turn.state !== undefined) return;
		turn.state = state;
		turn.closeAsks();
		if (state === "unknown") void this.close();
		await this.#outcome(turn.id, state, reason);
		this.roam.busy(-1);
		turn.show({ over: true });
		turn.settle();
	}

	async #outcome(turn: string, state: TurnState, reason: OutcomeReason | null): Promise<void> {
		log("ended", { turn, state, reason });
		// Without its outcome, the next message finds a turn that never ended, and is refused.
		await this.#tell(OutcomeEntry, { turn, state, reason });
		this.#owe(turn, reason);
	}

	/** A turn's line goes under its answer, so it waits for the end of Roam's run. */
	#owe(turn: string, reason: OutcomeReason | null): void {
		if (reason === null || reason === "refused") return;
		if (this.#said.has(`${turn} ${reason}`)) return;
		this.#said.add(`${turn} ${reason}`);
		this.#owed.push({ turn, reason });
		if (!this.#inRun) void this.#drawOwed();
	}

	async #drawOwed(): Promise<void> {
		for (const line of this.#owed.splice(0)) await this.#tell(LineEntry, line);
	}

	async #refuse(nots: readonly Not[]): Promise<undefined> {
		for (const same of Map.groupBy(nots, ({ reason, about }) => [reason, ...about].join("\n")).values()) {
			const { reason, about } = same[0]!;
			const ids = same.map(({ entry }) => entry.id);
			await this.#store(RefusedEntry, { messages: ids, reason, about });
			log("refused", { messages: ids.join(","), reason });
		}
	}

	/** Stores what only tells Tom something: a turn never fails on it. */
	async #tell<D extends JsonValue>(entry: Entry<D>, data: D): Promise<void> {
		await this.#store(entry, data).catch((error: unknown) => reportError(`${entry.kind}: not stored`, error, BACKGROUND_CONTEXT));
	}

	/** Stores an entry, and resolves once it is stored. As the worker, so a Stop can't cut it off. */
	#store<D extends JsonValue>(entry: Entry<D>, data: D): Promise<EntryId | undefined> {
		return this.roam.asWorker(async (ctx) => {
			const conversation = await this.#conversation(ctx);
			const submission = await conversation.submit({ type: "write", requestId: uuidv7(), entry: { kind: entry.kind, data } }, ctx);
			const status = await submission.status(ctx);
			return "entry" in status ? status.entry : undefined;
		});
	}

	async #conversation(ctx: Context): Promise<Conversation> {
		const conversation = await this.roam.harness()?.durable.conversation(this.id, ctx);
		if (conversation === undefined) throw new Error("rbf.agy: the conversation isn't open");
		return conversation;
	}
}

function checkMessage(entry: EntryRecord, owner: Request["owner"]): Omit<Not, "entry"> | undefined {
	const author = inputAuthor(entry);
	if (author?.kind !== "person" || author.person !== owner.id || drawnInput(entry) !== undefined) return { reason: "notOwner", about: [owner.name] };
	if (partsOf(entry).some(({ type }) => type !== "text")) return { reason: "image", about: [] };
	const size = Buffer.byteLength(typed(entry));
	if (size === 0 || size > BOUNDS.MAX_PROMPT_BYTES) return { reason: "size", about: [] };
	return undefined;
}

async function checkCommand(entry: EntryRecord, agy: AcpOwner): Promise<Omit<Not, "entry"> | undefined> {
	const name = /^\/(\S+)/.exec(typed(entry))?.[1];
	if (name === undefined) return undefined;
	const names = await agy.commandList(COMMANDS_MS);
	if (names !== undefined && !names.has(name)) return undefined;
	return { reason: names === undefined ? "noCommandList" : "command", about: [oneLine(name, 64)] };
}

function endOf({ stopReason, unconfirmed }: AcpPromptResult, why: Turn["why"]): [TurnState, OutcomeReason | null] {
	if (unconfirmed) return ["unknown", "unconfirmed"];
	if (!(stopReason in ACP_DEFINITE_STOP_REASONS)) return ["unknown", "odd"];
	if (stopReason === "cancelled") return ["stopped", why];
	if (stopReason === "end_turn") return ["finished", null];
	return ["finished", stopReason === "refusal" ? "declined" : "limit"];
}

function onStep(turn: Turn, update: AcpToolUpdate): void {
	const step = turn.steps.get(update.toolCallId) ?? turn.add(update.toolCallId, callOf(update));
	if (step.end !== undefined || (update.status !== "completed" && update.status !== "failed")) return;
	step.end = { state: update.status === "failed" ? "failed" : "ran", output: outputOf(update) };
	if (step.left) turn.show({ step: { id: `${STEP_ID}${uuidv7()}`, call: step.call, end: step.end } });
}

function callOf({ name, kind, title, rawInput }: Partial<AcpToolUpdate>): StepCall {
	const { CommandLine: command, TargetFile: file } = rawInput ?? {};
	return {
		name: (name ?? "tool").slice(0, 200),
		kind: (kind ?? "other").slice(0, 40),
		title: (title ?? name ?? "tool").slice(0, 2_000),
		...(typeof command === "string" ? { command } : {}),
		...(typeof file === "string" ? { file } : {}),
	};
}

const oneRow = (words: string) => inertText(words).replaceAll("\n", "\\n");

/** AGY's words with every hidden character spelled out. */
function cardOf({ kind, title, command, bypassSandbox, cwd, details, parameters }: ParsedPermissionRequest): Card {
	const file = kind === "edit" ? parameters.find(([name, value]) => name === "TargetFile" && typeof value === "string" && value !== "") : undefined;
	if (command !== undefined)
		return { kind: bypassSandbox ? "askOutside" : "askCommand", what: inertText(command), more: details === "" ? [] : inertText(details).split("\n"), why: `in ${oneRow(cwd)}` };
	const more = parameters.filter((each) => each !== file).map(([name, value]) => inertText(parameterLine(name, value)));
	return file === undefined ? { kind: "askOther", what: oneRow(title), more, why: "" } : { kind: "askFile", what: oneRow(file[1] as string), more, why: "" };
}

/** The end of a long output, because that's where a command says what went wrong. */
function outputOf({ rawOutput }: AcpToolUpdate): string {
	const output = typeof rawOutput?.output === "string" ? rawOutput.output : "";
	if (output.trim() === "") return "No output";
	const bytes = Buffer.from(output);
	if (bytes.length <= OUTPUT_BYTES) return output;
	let from = bytes.length - OUTPUT_BYTES;
	while ((bytes[from]! & 0xc0) === 0x80) from++;
	return `[${Math.ceil(from / 1024)} KB left out]\n${bytes.subarray(from).toString()}`;
}
