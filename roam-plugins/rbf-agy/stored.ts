// What the plugin stores in a conversation about AGY, and what it reads back. A new worker knows nothing else.
import { BACKGROUND_CONTEXT, type Context, type JsonValue, reportError, uuidv7 } from "@earendil-works/pi-roam/v1";
import { inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { type Conversation, type ConversationId, type Entry, type EntryDraft, type EntryId, type EntryRecord, InboxDoc, type InboxItem, LiveDoc, type SubmissionId } from "@earendil-works/pi-roam/v1/worker";
import type { Roam } from "./chat.ts";
import { AGY_API, ChatEntry, CompactEntry, type Held, type Holds, type Line, LineEntry, type LineReason, OutcomeEntry, type OutcomeReason, type RefusalReason, RefusedEntry, SentEntry, type TurnState, WakeEntry } from "./contract.ts";
import { messages } from "./messages.ts";
import type { Not, Waiting } from "./waiting.ts";

const PAGE = 100;
/** AGY didn't run for the message at all. */
const NO_AGY: readonly RefusalReason[] = ["noStart", "signIn", "machine"];

export type Past = {
	readonly waiting: Waiting[];
	/** AGY's last turn, or an earlier one that has no outcome. */
	readonly last: { readonly turn: string; readonly state: TurnState | undefined; readonly reason: OutcomeReason | null } | undefined;
	/** The model and effort of AGY's newest turn. */
	readonly pair: { readonly model: string; readonly effort: string | null } | undefined;
	readonly drawn: readonly { readonly turn: string; readonly reason: LineReason }[];
	/** Another provider's model answered after AGY got its last message. */
	readonly missed: boolean;
	/** The conversation holds messages that AGY never gets. */
	readonly earlier: boolean;
	/** The last thing in the conversation: AGY's own work starts, a message that already went or was refused, or something else. */
	readonly newest: "wake" | "named" | "other";
};

/** Ids, times and outcomes only. Nothing Tom or AGY wrote goes in a log. */
export const log = (what: string, facts: Record<string, string | number | null>) =>
	console.info(`rbf.agy: ${what} ${Object.entries(facts).map(([name, value]) => `${name}=${value}`).join(" ")}`);

const namesOf = (going: readonly Waiting[]) => ({
	messages: going.flatMap(({ entry, submission }) => (submission === undefined ? [entry.id] : [])),
	submissions: going.flatMap(({ submission }) => (submission === undefined ? [] : [submission])),
});
const asWaiting = (item: Exclude<InboxItem, { mode: "write" }>): Waiting => ({
	entry: { ...item.entry!, id: 0 as EntryId, model: [{ role: "user", content: item.content, timestamp: 0 }] } as Waiting["entry"],
	submission: item.id,
});

/** What a line of a `/compact` has for its turn. */
export const compactTurn = (task: number) => `compact ${task}`;

const answerOf = ({ model }: EntryRecord) => (model?.[0]?.role === "assistant" ? model[0] : undefined);

export class Stored {
	opened: { session: string; folder: string; at: EntryId } | undefined;
	/** Messages refused in Roam's queue, with their entry once Roam has put them in the chat. */
	readonly #queued = new Map<SubmissionId, EntryId | undefined>();
	/** Roam's run is going, so a line written now would land above its answer. */
	#inRun = false;
	#owed: { turn: string; reason: LineReason }[] = [];
	readonly #said = new Set<string>();

	constructor(
		readonly id: ConversationId,
		readonly roam: Roam,
		/** What the chat says right under messages that AGY gets. */
		readonly lines: (sent: readonly Waiting[]) => readonly Omit<Line, "turn">[],
	) {}

	/** Reads back to the last message sent. The first time in this worker, back to where AGY's chat opened. */
	async past(context: Context): Promise<Past> {
		const conversation = await this.conversation(context);
		const rows = await this.#writes(context);
		// A forked conversation shows its parent's entries too, and AGY's chat belongs to the parent.
		const own = () => rows.filter((row) => row.conversationId === this.id);
		const until = this.opened === undefined ? ChatEntry : SentEntry;
		let cursor: Parameters<Conversation["entries"]>[2];
		do {
			const page = await conversation.entries({ order: "descending" }, PAGE, cursor, context);
			rows.push(...page.items);
			cursor = page.next;
		} while (cursor !== undefined && !own().some((row) => until.is(row)));

		const mine = own();
		const opened = mine.find((row) => ChatEntry.is(row));
		if (this.opened === undefined && opened !== undefined && ChatEntry.is(opened)) this.opened = { ...opened.data, at: opened.id };
		const sent = mine.flatMap((row) => (SentEntry.is(row) ? [row.data] : []));
		const refused = mine.flatMap((row) => (RefusedEntry.is(row) ? [row.data] : []));
		const outcomes = mine.flatMap((row) => (OutcomeEntry.is(row) ? [row.data] : []));
		const outcomeOf = (turn: string) => outcomes.find((outcome) => outcome.turn === turn);
		const last = sent.find(({ turn }) => outcomeOf(turn) === undefined) ?? sent[0];
		const named = await this.#named([...sent, ...refused], context);
		const other = mine.findIndex((row) => answerOf(row) !== undefined && answerOf(row)?.api !== AGY_API);
		const fresh = other === -1 ? mine : mine.slice(0, other);
		const waits = (row: EntryRecord) => inputAuthor(row) !== undefined && !named.has(row.id);
		const waiting = fresh.filter(waits).reverse();
		const newest = mine.find((row) => row.model !== undefined && row.model.length > 0);
		return {
			waiting: waiting.map((entry) => ({ entry })),
			last: last && { turn: last.turn, state: outcomeOf(last.turn)?.state, reason: outcomeOf(last.turn)?.reason ?? null },
			pair: sent[0] && { model: sent[0].model, effort: sent[0].effort },
			drawn: mine.flatMap((row) => (LineEntry.is(row) ? [row.data] : [])),
			missed: sent.length > 0 && other !== -1 && (this.opened === undefined || mine[other]!.id > this.opened.at),
			earlier: rows.some((row) => inputAuthor(row) !== undefined && !named.has(row.id) && !waiting.includes(row)),
			newest: newest === undefined ? "other" : WakeEntry.is(newest) ? "wake" : named.has(newest.id) ? "named" : "other",
		};
	}

	/** `cut`: AGY's last turn has no outcome. `answered`: AGY got the last message that wasn't refused, or has begun to answer it. */
	async tail(context: Context): Promise<{ readonly cut: boolean; readonly answered: boolean }> {
		const conversation = await this.conversation(context);
		const rows = await this.#writes(context);
		let cursor: Parameters<Conversation["entries"]>[2];
		do {
			const page = await conversation.entries({ order: "descending" }, PAGE, cursor, context);
			rows.push(...page.items.filter(({ conversationId }) => conversationId === this.id));
			cursor = page.next;
			// Stop at a first page with nothing of AGY's: this runs before every other model's request, and a chat without AGY can be long.
		} while (cursor !== undefined && !rows.some((row) => SentEntry.is(row)) && rows.some((row) => answerOf(row)?.api === AGY_API));
		const sent = rows.flatMap((row) => (SentEntry.is(row) ? [row.data] : []));
		const cut = sent[0] !== undefined && !rows.some((row) => OutcomeEntry.is(row) && row.data.turn === sent[0]!.turn);
		const refused = await this.#named(rows.flatMap((row) => (RefusedEntry.is(row) ? [row.data] : [])), context);
		const last = rows.find((row) => answerOf(row) !== undefined || (row.model?.[0]?.role === "user" && !WakeEntry.is(row) && !refused.has(row.id)));
		return { cut, answered: last !== undefined && (answerOf(last)?.api === AGY_API || sent.some(({ messages }) => messages.includes(last.id))) };
	}

	/** What AGY held at the end of its last turn. Nothing where AGY can't go on: no number is better than an old one. A fork has none of its own, because AGY's chat belongs to the parent. */
	async holds(context: Context): Promise<Held | undefined> {
		const conversation = await this.conversation(context);
		const rows = await this.#writes(context);
		for (let cursor: Parameters<Conversation["entries"]>[2], first = true; first || cursor !== undefined; first = false) {
			const page = await conversation.entries({ order: "descending" }, PAGE, cursor, context);
			const mine = (first ? [...rows, ...page.items] : page.items).filter((row) => row.conversationId === this.id);
			// From here back it's all the parent's.
			if (mine.length === 0) return undefined;
			for (const row of mine) {
				if (OutcomeEntry.is(row)) return row.data.state === "unknown" ? undefined : row.data.holds;
				if (CompactEntry.is(row)) {
					const { size, model, provider } = row.data;
					return size === null || model === null || provider === null ? undefined : { used: null, size, model, provider };
				}
				// A turn without an outcome was cut off.
				if (SentEntry.is(row) || (RefusedEntry.is(row) && NO_AGY.includes(row.data.reason))) return undefined;
				if (answerOf(row) !== undefined && answerOf(row)?.api !== AGY_API) return undefined;
			}
			cursor = page.next;
		}
		return undefined;
	}

	/** Whether `/compact` went to AGY for this task of Roam's before, and whether the chat says anything about it. Roam runs a task again that was cut off. */
	async compaction(task: number, context: Context): Promise<{ readonly went: boolean; readonly told: boolean }> {
		const conversation = await this.conversation(context);
		const rows = await this.#writes(context);
		let cursor: Parameters<Conversation["entries"]>[2];
		do {
			const page = await conversation.entries({ order: "descending" }, PAGE, cursor, context);
			rows.push(...page.items);
			cursor = page.next;
			// Roam numbers tasks and entries from one count, so what is about this task has a higher number.
		} while (cursor !== undefined && rows.at(-1)!.id > task);
		return { went: rows.some((row) => CompactEntry.is(row) && row.data.task === task), told: rows.some((row) => LineEntry.is(row) && row.data.turn === compactTurn(task)) };
	}

	async #named(all: readonly { readonly messages: readonly number[]; readonly submissions?: readonly number[] }[], context: Context): Promise<Set<number>> {
		for (const submission of all.flatMap((data) => (data.submissions ?? []) as readonly SubmissionId[])) if (!this.#queued.has(submission)) this.#queued.set(submission, undefined);
		for (const [submission, entry] of this.#queued) if (entry === undefined) this.#queued.set(submission, await this.#placed(submission, context));
		return new Set([...all.flatMap((data) => data.messages), ...[...this.#queued.values()].filter((entry) => entry !== undefined)]);
	}

	/** The entry of a message that was in Roam's queue. None while it waits there, or after Stop gave it back to Tom. */
	async #placed(submission: SubmissionId, context: Context): Promise<EntryId | undefined> {
		return (await (await this.roam.harness()?.durable.submission(submission, context))?.status(context))?.entry;
	}

	/** What the plugin stored during Roam's run, and Roam puts in the chat later. The newest first. */
	#writes = async (context: Context) =>
		(await this.#inbox(context)).flatMap((item) => (item.mode === "write" ? [{ ...(item.entry as unknown as EntryRecord), conversationId: this.id }] : [])).reverse();

	#inbox = async (context: Context) => ((await this.roam.harness()?.durable.snapshot(InboxDoc, this.id, context))?.items ?? []) as readonly InboxItem[];

	/** Messages in Roam's queue for AGY's running turn that haven't been refused. One for after the turn isn't among them. */
	async waiting(): Promise<Waiting[]> {
		return this.#waitingIn(await this.roam.asWorker((ctx) => this.#inbox(ctx)));
	}

	#waitingIn = (items: readonly InboxItem[]) => items.flatMap((item) => (item.mode === "steer" && !this.#queued.has(item.id) && item.entry !== undefined && inputAuthor(item.entry) !== undefined ? [asWaiting(item)] : []));

	/** Whether an answer may end for a message that waits. Not while one waits for after the turn: Roam takes that one out of its queue too, and AGY would get it now. */
	async joins(): Promise<boolean> {
		const items = await this.roam.asWorker((ctx) => this.#inbox(ctx));
		return !items.some(({ mode }) => mode === "followUp") && this.#waitingIn(items).length > 0;
	}

	/** Whether a run of Roam's is going. */
	inRun = async () => (await this.roam.asWorker(async (ctx) => this.roam.harness()?.durable.snapshot(LiveDoc, this.id, ctx)))?.run !== undefined;

	/**
	 * Stores that AGY gets these messages, and in the same commit moves those in Roam's queue to the chat. Left there, Roam
	 * would start a run on them with whichever model is picked. Answers without the ones Tom took back meanwhile.
	 * Their lines go in it too: stored on their own during a run, they'd show up later.
	 */
	async sent(turn: string, going: readonly Waiting[], { model, effort }: { model: string; effort: string | null }, own = false): Promise<Waiting[]> {
		const sent = await this.roam.asWorker(async (ctx) =>
			(await this.conversation(ctx)).commit(async (tx) => {
				const { items } = await tx.doc(InboxDoc, this.id);
				const { run } = await tx.doc(LiveDoc, this.id);
				const inChat: Waiting[] = [];
				for (const message of going) {
					const at = items.findIndex(({ id }) => id === message.submission);
					const item = items[at];
					if (message.submission === undefined) inChat.push(message);
					if (item === undefined || item.mode === "write" || run === undefined) continue;
					const entry = await tx.appendEntry(this.id, { ...item.entry!, model: [{ role: "user", content: item.content, timestamp: Date.now() }] } as EntryDraft);
					tx.placeSubmission(item.id, entry.id);
					run.inputs.push(item.id);
					items.splice(at, 1);
					inChat.push({ entry });
				}
				if (own || inChat.length > 0) await tx.appendEntry(SentEntry, this.id, { data: { turn, messages: inChat.map(({ entry }) => entry.id), model, effort, own } });
				for (const line of this.lines(inChat)) await tx.appendEntry(LineEntry, this.id, { data: { turn, ...line } });
				return inChat;
			}, ctx),
		);
		if (own || sent.length > 0) log("sent", { turn, messages: sent.map(({ entry }) => entry.id).join(","), model, effort });
		return sent;
	}

	async refuse(nots: readonly Not[]): Promise<undefined> {
		if (nots.length > 0) await this.drawOwed();
		for (const same of Map.groupBy(nots, ({ reason, about }) => [reason, ...about].join("\n")).values()) {
			const { reason, about } = same[0]!;
			const names = namesOf(same.map(({ message }) => message));
			await this.store(RefusedEntry, { ...names, reason, about: [...about] });
			for (const submission of names.submissions) this.#queued.set(submission, undefined);
			log("refused", { messages: names.messages.join(","), submissions: names.submissions.join(","), reason });
		}
	}

	async outcome(turn: string, state: TurnState, reason: OutcomeReason | null, holds?: Holds): Promise<void> {
		log("ended", { turn, state, reason });
		// Without its outcome, the next message finds a turn that never ended, and is refused.
		await this.tell(OutcomeEntry, { turn, state, reason, ...(holds && { holds }) });
		this.owe(turn, reason);
	}

	runBegan() {
		this.#inRun = true;
	}

	runEnded() {
		this.#inRun = false;
		void this.drawOwed();
	}

	/** Roam's own `Stopped` says it. */
	saysStopped(turn: string) {
		this.#said.add(`${turn} stop`);
	}

	/** A turn's line goes under its answer, so it waits for the end of Roam's run. */
	owe(turn: string, reason: OutcomeReason | "lateAnswer" | null): void {
		if (reason === null || reason === "refused") return;
		if (this.#said.has(`${turn} ${reason}`)) return;
		this.#said.add(`${turn} ${reason}`);
		this.#owed.push({ turn, reason });
		if (!this.#inRun) void this.drawOwed();
	}

	async drawOwed(): Promise<void> {
		for (const line of this.#owed.splice(0)) await this.tell(LineEntry, line);
	}

	/** Starts a run of Roam's, in which AGY's own work shows. */
	wake = () =>
		this.roam.asWorker(async (ctx) => {
			const conversation = await this.conversation(ctx);
			await conversation.submit({ type: "input", requestId: uuidv7(), whenBusy: "followUp", content: messages.in(undefined)("wake"), entry: { kind: WakeEntry.kind, data: {} } }, ctx);
		});

	/** Stores what only tells Tom something: a turn never fails on it. */
	async tell<D extends JsonValue>(entry: Entry<D>, data: D): Promise<void> {
		await this.store(entry, data).catch((error: unknown) => reportError(`${entry.kind}: not stored`, error, BACKGROUND_CONTEXT));
	}

	/** Stores an entry, and resolves once it is stored. As the worker, so a Stop can't cut it off. */
	async store<D extends JsonValue>(entry: Entry<D>, data: D): Promise<EntryId | undefined> {
		return this.roam.asWorker(async (ctx) => {
			const conversation = await this.conversation(ctx);
			const submission = await conversation.submit({ type: "write", requestId: uuidv7(), entry: { kind: entry.kind, data } }, ctx);
			const status = await submission.status(ctx);
			return "entry" in status ? status.entry : undefined;
		});
	}

	async conversation(ctx: Context): Promise<Conversation> {
		const conversation = await this.roam.harness()?.durable.conversation(this.id, ctx);
		if (conversation === undefined) throw new Error("rbf.agy: the conversation isn't open");
		return conversation;
	}
}
