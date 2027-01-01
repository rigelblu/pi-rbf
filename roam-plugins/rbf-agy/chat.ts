// AGY in one Roam conversation. Its turn outlives Roam's requests: each of AGY's steps ends one answer, and Roam asks again.
import { BACKGROUND_CONTEXT, type Context, type Ctx, type PiRoamPrincipal, type RequestId, reportError } from "@earendil-works/pi-roam/v1";
import { conversationKey, type Location } from "@earendil-works/pi-roam/v1/harness";
import type { Api, ConversationId, EntryId, ExecutionEnv, Model } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ChatEntry, CompactEntry, type CompactReason, type Held, type Holds, LineEntry, type Now, OutcomeEntry, type OutcomeReason, type RefusalReason, type TurnState } from "./contract.ts";
import { AcpLostError, AcpReply, AcpRpcError } from "./lib/agy-acp.ts";
import { AcpCancelTimeoutError, AcpConfigError, AcpOwner, type AcpPromptHandlers, type AcpPromptResult, AcpStartError, isAcpUpFrontRefusal } from "./lib/agy-acp-session.ts";
import { parsePermissionRequest } from "./lib/agy-native.ts";
import { AGY_QUESTION_CLOSED, AGY_QUESTION_LIVE, parseAgyQuestionForm } from "./lib/agy-question.ts";
import { AGY_SUBAGENT_TOOL, AgySubagents } from "./lib/agy-subagent-rows.ts";
import { messages, whyNot } from "./messages.ts";
import { agyBinary, limitOf } from "./models.ts";
import { compactTurn, log, type Past, Stored } from "./stored.ts";
import { Ask, askCall, type Cards, callOf, cardOf, cutOff, endOf, LATE, LEFT, NOT_ANSWERED, NOT_SHOWN, Question, type Step, type StepCall, type StepEnd, type StoppedBy, Turn, UNSURE } from "./turn.ts";
import { checkCommand, checkMessage, type Not, oneLine, type Owner, promptOf, sift, type Waiting } from "./waiting.ts";

/** After AGY has gone on for this long, a step stops waiting for its command. */
const LET_GO_MS = 700;
const STOP_GRACE_MS = 3_000;
/** Keep this above STOP_GRACE_MS: a message sent right after Stop waits here for the stop to be confirmed. */
const ENDING_MS = 4_000;
const POLL_MS = 50;
/** How often a step, or a quiet moment, looks whether Tom picked another provider's model. */
const LOOK_MS = 200;

const COMMANDS_MS = 2_000;

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

const whyClosed = ({ kind }: AcpStartError): RefusalReason => (kind === "sign-in" ? "signIn" : "noStart");

/** What Roam lets the plugin do in this session's worker. */
export type Roam = {
	harness(): OpenHarness | undefined;
	asWorker<T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T>;
	machineName(location: Location): string | undefined;
	/** Roam keeps the worker while any chat is busy. Call it when that may have changed. */
	busy(): void;
	/** Tells the pages what AGY is doing: its subagents, and how full its context is. Call it when that may have changed. */
	now(): void;
	/** Withdraws the cards a worker left open when it died. */
	withdrawOld(): Promise<void>;
};
export type Request = {
	/** The conversation's choice of provider, which isn't `model.provider`. Empty once Tom has picked another one. */
	readonly provider: string;
	readonly model: Model<Api>;
	readonly effort: string | undefined;
	readonly owner: Owner;
	readonly signal: AbortSignal | undefined;
	/** The step calls whose results this request brings. */
	readonly results: readonly string[];
	readonly context: Context;
};
export type Answer = {
	text(delta: string): void;
	thinking(delta: string): void;
	step(id: string, call: StepCall): void;
	done(): void;
};
/** Tom's `/compact`, as Roam's task for it. */
export type Compaction = {
	readonly task: number;
	/** The provider of the picked model, one of AGY's. */
	readonly provider: string;
	readonly instructions: string | undefined;
	readonly signal: AbortSignal;
	readonly context: Context;
};
type Why = { readonly reason: RefusalReason; readonly about: readonly string[] };
/** The folder AGY starts in, or why it can't go on in this chat. */
type Place = { readonly folder: string } | Why;
type Tell = (reason: CompactReason, ...about: string[]) => Promise<true>;
/** Roam's run was stopped, and the answer ends the way Roam's own do. */
export class Stopped extends Error {}

export class Chat {
	readonly #stored: Stored;
	#agy: AcpOwner | undefined;
	#turn: Turn | undefined;
	#provider = "";
	#holds: Held | undefined;
	/** Another provider's model is asked, and its run isn't over. */
	#othersRun = false;
	#agyMachine: string | undefined;
	/** Why the plugin stopped AGY in the middle of one. */
	#compactCut: StoppedBy | undefined;
	/** Resolves once nobody sends AGY a message or a `/compact`. */
	#sending: Promise<void> = Promise.resolve();
	/** AGY's steps without an end. A command can run on after its turn, and its output then comes in a later one. */
	readonly #running = new Map<string, StepCall>();
	/** The subagents AGY sent. One counts as at work until AGY's turn that sent it ends: AGY doesn't say when one is done. */
	readonly #subagents = new AgySubagents();
	/** What AGY said of a subagent when it called for one. Its next word on it, that it was sent, has no name in it. */
	readonly #called = new Map<string, unknown>();
	/** Hears AGY's own word on how its turn ended, while the plugin shows work AGY started by itself. */
	#ownEnd: ((stopReason: string | undefined) => void) | undefined;

	constructor(
		readonly id: ConversationId,
		readonly roam: Roam,
	) {
		this.#stored = new Stored(id, roam, (sent) => promptOf(sent, this.#agyMachine).lines);
		this.#subagents.onChange(() => roam.now());
	}

	/** The names of the subagents at work. */
	get subagents(): string[] {
		return this.#subagents.workingNames();
	}

	/** How full AGY's context is, by its own last word. */
	get context(): Now["context"] {
		if (this.#holds === undefined) return null;
		const { used, size, model, provider } = this.#holds;
		return { used, size, limit: limitOf(model, size), provider };
	}

	/** Without a running AGY, what its last turn stored is its last word. It never throws: the page reads the subagents from the same place. */
	async remember(): Promise<void> {
		const late = () => this.#agy !== undefined || this.#othersRun;
		if (late()) return;
		const holds = await this.roam.asWorker((ctx) => this.#stored.holds(ctx)).catch((error: unknown): undefined => {
			reportError("rbf.agy: reading AGY's count", error, BACKGROUND_CONTEXT);
		});
		if (late()) return;
		this.#holds = holds;
		this.roam.now();
	}

	/** What a turn's outcome stores. A version of the plugin from before `/compact` can't read a size without a count. */
	get #count(): Holds | undefined {
		const { used } = this.#holds ?? { used: null };
		return used === null ? undefined : { ...this.#holds!, used };
	}

	#forget() {
		if (this.#holds === undefined) return;
		this.#holds = undefined;
		this.roam.now();
	}

	#counted(agy: AcpOwner) {
		if (agy.contextCount === undefined) return;
		this.#holds = { ...agy.contextCount, model: agy.heldPair().model, provider: this.#provider || (this.#holds?.provider ?? "") };
		this.roam.now();
	}

	get #live(): boolean {
		return this.#turn !== undefined && this.#turn.state === undefined;
	}

	get busy(): boolean {
		return this.#live || this.#running.size > 0 || this.#agy?.state === "retired";
	}

	/** Answers one request: with a new message for AGY, or with what the running turn shows next. */
	async answer(request: Request, answer: Answer): Promise<void> {
		this.#stored.runBegan();
		this.#provider = request.provider;
		const running = this.#turn;
		const goesOn = running !== undefined && (running.paused || (running.step !== undefined && request.results.includes(running.step.id))) && !running.abort.signal.aborted;
		if (running !== undefined) running.paused = false;
		if (goesOn) running.placed = (await this.roam.asWorker((ctx) => this.#stored.past(ctx))).waiting;
		let turn = goesOn ? running : await this.#begin(request, false);
		let began = false;
		while (turn !== undefined) {
			while (turn.placed.length > 0 && turn.shown.length === 0 && turn.state === undefined && !turn.abort.signal.aborted && request.signal?.aborted !== true) {
				await this.#handOver(turn, turn.placed, request.signal);
				await sleep(POLL_MS);
			}
			if (await this.#messageWaits(turn, request.signal)) {
				turn.paused = true;
				return answer.done();
			}
			const shown = await turn.next(request.signal);
			if (shown === undefined) {
				// Roam marks an answer that has begun as stopped.
				if (began) this.#stored.saysStopped(turn.id);
				await this.#stop(turn);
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

	/** While AGY shows nothing: whether a message waits that AGY can take now. Stops AGY when Tom picks another provider's model. */
	async #messageWaits(turn: Turn, signal: AbortSignal | undefined): Promise<boolean> {
		let failed = false;
		while (turn.state === undefined && !turn.abort.signal.aborted && (await turn.quiet(LOOK_MS, signal))) {
			if (await this.#makesRoom(turn)) return false;
			if (turn.asking || !turn.agy.handOverReady()) continue;
			// A look that fails must not stop AGY. The next one is 200 ms away, so say it once.
			const joins = await this.#stored.joins().catch((error: unknown) => {
				if (!failed) reportError("rbf.agy: looking for a waiting message", error, BACKGROUND_CONTEXT);
				failed = true;
				return false;
			});
			if (joins) return turn.shown.length === 0 && turn.state === undefined;
		}
		return false;
	}

	/** Waits for the step Roam shows under `call`, and for Tom when AGY needs his yes or his answer. It runs nothing: AGY does. */
	async step(call: string, signal: AbortSignal | undefined, cards: Cards): Promise<(StepEnd & { readonly endsRun?: true }) | undefined> {
		const turn = this.#turn;
		const step = turn?.step;
		if (turn === undefined || step === undefined || step.id !== call) return undefined;
		let movedOn: number | undefined;
		let looked = 0;
		let card: RequestId | undefined;
		try {
			for (;;) {
				if (signal?.aborted) throw new Stopped();
				const waits = step.ask !== undefined && step.ask.answered === undefined;
				if (waits || turn.shown.length === 0) movedOn = undefined;
				else movedOn ??= Date.now();
				const left = movedOn !== undefined && Date.now() - movedOn > LET_GO_MS;
				const cut = turn.state === "unknown" || step.ask?.answered === "closed";
				if (cut) await this.#closeQuestion(turn, step, card, cards);
				const end: StepEnd | undefined = step.end ?? (cut ? cutOff(step) : left ? LEFT : undefined);
				if (end !== undefined || Date.now() - looked > LOOK_MS) {
					looked = Date.now();
					if (turn.abort.signal.aborted || (await this.#makesRoom(turn))) {
						await this.#closeQuestion(turn, step, card, cards);
						await turn.ended;
						await this.#notSent(turn.placed.splice(0), "tooSoon", []);
						if (this.#running.size > 0) await this.#leave(turn.why);
						return { ...(step.end ?? cutOff(step)), endsRun: true };
					}
				}
				if (end !== undefined) {
					if (end.state === "left") step.left = true;
					// It can have ended while the plugin looked at the model.
					return step.end ?? end;
				}
				if (waits) {
					card ??= await cards.raise(step.ask!.card, turn.owner.id);
					const settled = await cards.answer(card);
					if (settled !== undefined) turn.settle(step, step.ask!.read(settled));
				} else await this.#handOver(turn, [...turn.placed, ...(await this.#stored.waiting())], signal);
				await sleep(POLL_MS);
			}
		} catch (error) {
			if (signal?.aborted) {
				await this.#stop(turn);
				await this.#closeQuestion(turn, step, card, cards);
				throw error;
			}
			reportError("rbf.agy: waiting for a step", error, BACKGROUND_CONTEXT);
			if (step.ask !== undefined && step.ask.answered === undefined) turn.settle(step, "unreadable");
			if (step.end === undefined) step.left = true;
			return step.end ?? (turn.state === undefined ? LEFT : cutOff(step));
		} finally {
			const { answered } = step.ask ?? {};
			if (card !== undefined && (answered === "unreadable" || (answered === "closed" && !(step.ask instanceof Question)))) await cards.withdraw(card);
		}
	}

	/** Closes the card of a question AGY no longer waits on. An answer that crossed the end of the turn is told as such, or Tom would think AGY has it. */
	async #closeQuestion(turn: Turn, step: Step, card: RequestId | undefined, cards: Cards): Promise<void> {
		if (card === undefined || !(step.ask instanceof Question) || step.ask.out) return;
		const late = await cards.close(card);
		if (late) this.#tooLate(turn);
		// When AGY ended the question itself, the step has its end already.
		turn.end(step, late === undefined ? UNSURE : late ? LATE : NOT_ANSWERED);
	}

	/** Under the line that says how the turn ended. */
	#tooLate(turn: Turn) {
		void turn.ended.then(() => this.#stored.owe(turn.id, "lateAnswer"));
	}

	async #stop(turn: Turn): Promise<void> {
		turn.stop("stop");
		await this.#notSent(turn.placed.splice(0), "tooSoon", []);
	}

	runEnded(stopped: boolean) {
		if (this.#turn?.paused && !stopped) void this.#goesOnAlone(this.#turn);
		else if (this.#live) this.#turn!.stop(stopped ? "stop" : "restarted");
		this.#stored.runEnded();
		this.#othersRun = false;
		void this.remember();
	}

	/** Roam starts a new run on the message an answer ended for, in the same commit that ends the old one. None comes when Tom took it back just then: AGY works on, in a run of its own. */
	async #goesOnAlone(turn: Turn): Promise<void> {
		if ((await this.#stored.inRun().catch(() => false)) || !turn.paused) return;
		// AGY may have ended meanwhile, with its last words not shown yet.
		if (turn.state === undefined || turn.shown.some((each) => !("over" in each))) await this.#stored.wake().catch(() => turn.stop("restarted"));
	}

	/** Stops AGY once Tom picked another provider's model, or when the plugin can't find out: it must not start beside AGY. */
	async #makesRoom(turn: Turn): Promise<boolean> {
		const why = await this.#switched().then(
			(yes) => (yes ? "switched" : undefined),
			(error: unknown) => {
				reportError("rbf.agy: looking up the picked model", error, BACKGROUND_CONTEXT);
				return "restarted" as const;
			},
		);
		if (why !== undefined) turn.stop(why);
		return why !== undefined;
	}

	/** `false` when all there is to answer is what AGY has or refused, or when the plugin can't tell whether AGY must leave first. */
	async mayAsk(isAgy: () => Promise<boolean>): Promise<boolean> {
		try {
			// The model Roam is about to ask can be the one from before the pick.
			const left = this.#provider !== "" && (await this.#switched());
			if (left) await this.#leave();
			if (!left && (await isAgy())) return true;
			this.#othersRun = true;
			// AGY's turn goes on no further. Left paused, each end of the other model's run would start the next one.
			if (this.#turn !== undefined) this.#turn.paused = false;
			this.#forget();
			return !(await this.#closesCut());
		} catch (error) {
			// Without AGY here, a failed look must not cost Tom another model's answer.
			if (this.#agy === undefined) throw error;
			reportError("rbf.agy: looking up the picked model", error, BACKGROUND_CONTEXT);
			await this.#leave("restarted");
			await this.#notSent((await this.roam.asWorker((ctx) => this.#stored.past(ctx))).waiting, "noStart", []);
			return false;
		}
	}

	/** Says that a turn was cut off by the end of its worker, when another provider's model comes next. Whether that model has nothing to answer. */
	async #closesCut(): Promise<boolean> {
		const { cut, answered } = await this.roam.asWorker((ctx) => this.#stored.tail(ctx));
		if (!cut && !answered) return false;
		const past = await this.roam.asWorker((ctx) => this.#stored.past(ctx));
		await this.#cutOff(past.last);
		if (answered) await this.#stored.refuse(past.waiting.map((message) => ({ message, reason: "unknownOutcome", about: [] })));
		return answered;
	}

	/** Nobody is at work in AGY: no turn of ours, and nothing it began by itself. */
	get #free(): boolean {
		return !this.#live && !(this.#agy?.working ?? false) && !["prompting", "accepting", "waking", "released"].includes(this.#agy?.state ?? "idle");
	}

	/** Whether this task of Roam's has sent AGY `/compact`, or told Tom why not, before its worker ended. */
	compactedBefore = async (task: number): Promise<boolean> => {
		const { went, told } = await this.roam.asWorker((ctx) => this.#stored.compaction(task, ctx));
		return went || told;
	};

	/** Tom's `/compact`: AGY shortens its own context, once it's free. A line in the chat says how it ended. */
	async compact(compaction: Compaction): Promise<void> {
		const { task, instructions, signal } = compaction;
		const tell: Tell = async (reason, ...about) => {
			await this.#stored.tell(LineEntry, { turn: compactTurn(task), reason, ...(about.length > 0 && { about }) });
			return true;
		};
		try {
			const before = await this.roam.asWorker((ctx) => this.#stored.compaction(task, ctx));
			if (before.told) return;
			// AGY may have finished it. A second one would cost again.
			if (before.went) return void (await tell("compactUnsure"));
			if (instructions !== undefined) return void (await tell("compactInstructions"));
			while (!signal.aborted) {
				if (this.#free) {
					// Its outcome is stored a moment after AGY is free. Without it, the turn looks cut off.
					await Promise.race([this.#turn?.ended, sleep(ENDING_MS)]);
					if (await this.#alone(async () => this.#free && (await this.#compactNow(compaction, tell)))) return;
				}
				await sleep(POLL_MS);
			}
		} catch (error) {
			reportError("rbf.agy: compacting", error, BACKGROUND_CONTEXT);
			await tell("compactNot", whyNot({ reason: "noStart", about: [] }));
		}
	}

	/** `false`: AGY began something else just before, and `/compact` didn't go. */
	async #compactNow({ task, provider, signal, context }: Compaction, tell: Tell): Promise<boolean> {
		const not = (reason: RefusalReason, ...about: readonly string[]) => tell("compactNot", whyNot({ reason, about }));
		this.#provider = provider;
		const switched = async () => {
			const yes = await this.#switched();
			if (yes) await this.#leave();
			return yes;
		};
		if (await switched()) return true;
		const seen = await this.#look(false);
		const { last, pair } = seen.past;
		if (signal.aborted) return true;
		if (last === undefined || pair === undefined) return tell("compactNothing");
		const place = await this.#place(seen, context);
		if (signal.aborted) return true;
		if ("reason" in place) return not(place.reason, ...place.about);
		// `#open` closes an AGY that's at work.
		if (!this.#free) return false;
		let agy: AcpOwner;
		try {
			agy = await this.#open(place.folder, signal);
			// On what it holds AGY reads most of the chat from its cache. On a model Tom has just picked it would read none.
			await agy.configure({ model: pair.model, ...(pair.effort === null ? {} : { thought: pair.effort }) });
		} catch (error) {
			if (signal.aborted || (await switched())) return true;
			if (error instanceof AcpConfigError) return not("noSwitch", [pair.model, ...(pair.effort === null ? [] : [pair.effort])].join(", "));
			await this.#close();
			return not(error instanceof AcpStartError ? whyClosed(error) : "noStart");
		}
		const names = await agy.commandList(COMMANDS_MS);
		if (signal.aborted || (await switched())) return true;
		if (!names?.has("compact")) return tell(names === undefined ? "compactNoList" : "compactMissing");
		this.#holds ??= await this.roam.asWorker((ctx) => this.#stored.holds(ctx));
		const { size = null, model = null, provider: of = null } = this.#holds ?? {};
		// Again on a second try: what AGY did by itself in between has stored a count.
		await this.#stored.store(CompactEntry, { task, size, model, provider: of });
		if ((await switched()) || signal.aborted) return true;
		// Nothing may wait between this look and the send: AGY can begin something by itself.
		if (this.#agy !== agy || agy.state !== "idle" || !this.#free) return false;
		agy.forgetCounts();
		if (this.#holds !== undefined) this.#holds = { ...this.#holds, used: null };
		this.roam.now();
		this.#compactCut = undefined;
		log("compacting", { task });
		let said = "";
		let stepped = false;
		// A command from an earlier turn can end now.
		const left = new Set(this.#running.keys());
		const handlers: AcpPromptHandlers = {
			text: (delta) => void (said += delta),
			thought: () => {},
			tool: ({ toolCallId, status }) => {
				if (!left.has(toolCallId)) stepped = true;
				else if (status === "completed" || status === "failed") this.#running.delete(toolCallId);
				this.roam.busy();
			},
		};
		const result = await agy.prompt([{ type: "text", text: "/compact" }], handlers, { signal, cancelGraceMs: STOP_GRACE_MS, compaction: true }).catch((error: unknown) => error as Error);
		const quoted = (raw: string) => oneLine(raw, 200).replace(/\.$/, "");
		log("compacted", { task, ended: result instanceof Error ? result.name : result.stopReason });
		if (result instanceof AcpRpcError && isAcpUpFrontRefusal(result) && agy.state === "idle") return tell("compactRefused", quoted(result.wireMessage ?? ""));
		if (!(result instanceof Error) && !stepped && !result.diverged && !result.unconfirmed && !result.released) {
			if (result.stopReason === "cancelled") {
				// AGY ends its commands when it's stopped.
				this.#running.clear();
				this.roam.busy();
				return tell("compactCancelled");
			}
			const words = quoted(said);
			if (result.stopReason === "end_turn") return words === "" ? tell("compacted") : tell("compactWords", words);
		}
		// Its own answer, and not `#close`'s: another model may have closed it meanwhile.
		const gone = (await agy.close().catch(() => undefined))?.retirement === "complete";
		if (this.#agy === agy) await this.#close();
		await tell(this.#compactCut === "switched" ? "compactSwitched" : gone ? "compactUnsure" : "compactUnsafe");
		if (!gone) await this.#stored.outcome(last.turn, "unknown", "unconfirmed");
		return true;
	}

	#switched(): Promise<boolean> {
		return this.roam.asWorker(async (ctx) => {
			const { model } = await (await this.#stored.conversation(ctx)).agent(ctx);
			return model !== undefined && model.provider !== this.#provider;
		});
	}

	/** Stops AGY, and what it left running. */
	async #leave(why: StoppedBy = "switched"): Promise<void> {
		this.#compactCut = why;
		if (this.#live) {
			this.#turn!.stop(why);
			await this.#turn!.ended;
		}
		const cut = this.#running.size > 0 || this.#agy?.waking === true;
		const [state, reason] = (await this.#close()) ? (["stopped", why] as const) : (["unknown", "unconfirmed"] as const);
		if (cut && this.#turn !== undefined) await this.#stored.outcome(this.#turn.id, state, reason, this.#count);
	}

	async end(): Promise<void> {
		if (this.#live) this.#turn!.state = "unknown";
		await this.#close();
	}

	/** Stops work AGY started by itself, which no run shows yet. */
	#stopOwnWork(): void {
		if (!this.#agy?.waking) return;
		this.#agy.abandonWake();
		this.#agy.stopAbandonedWake();
		this.#running.clear();
		this.roam.busy();
	}

	/** Resolves once AGY has ended, with whether it stopped its work first. */
	async #close(): Promise<boolean> {
		this.#running.clear();
		const agy = this.#agy;
		if (agy === undefined) return true;
		this.#called.clear();
		this.#subagents.turnEnded("unreported", agy);
		const closing = agy.close();
		this.roam.busy();
		const outcome = await closing.catch((error: unknown) => reportError("rbf.agy: closing AGY", error, BACKGROUND_CONTEXT));
		if (this.#agy === agy) {
			this.#agy = undefined;
			log("closed", { pid: agy.child.pid ?? null });
			this.roam.busy();
		}
		return outcome?.classification === "clean";
	}

	/** Sends what waits, or says why not. `undefined`: there is nothing to show, and the answer ends as it is. */
	async #begin(request: Request, again: boolean): Promise<Turn | undefined> {
		const before = this.#turn;
		if (before !== undefined) {
			await Promise.race([before.ended, sleep(ENDING_MS)]);
			await this.#end(before, "unknown", "restarted");
		}
		const { past, cut } = await this.#look(again);
		if (past.waiting.length === 0) {
			if (past.newest === "wake" && this.#agy?.waking) return this.#showOwnWork(this.#agy, request.owner);
			// A compaction can have found the cut-off turn first.
			if (again || cut || past.last?.state === "unknown" || past.newest !== "other") return undefined;
			throw new Error(messages.in(undefined)("nothingToSend"));
		}
		// Look again: how a compaction ended decides whether the message may go.
		return this.#alone(async () => this.#send(request, await this.#look(again)));
	}

	async #look(again: boolean): Promise<{ readonly past: Past; readonly cut: boolean }> {
		const past = await this.roam.asWorker((ctx) => this.#stored.past(ctx));
		const { last } = past;
		const cut = await this.#cutOff(last);
		if (!cut && last !== undefined && last.reason !== "stop" && !past.drawn.some(({ turn, reason }) => turn === last.turn && reason === last.reason)) this.#stored.owe(last.turn, last.reason);
		// They're about the turn before, so they go above this answer.
		if (!again) await this.#stored.drawOwed();
		return { past, cut };
	}

	/** A message and a `/compact` never go to AGY at once. The one that comes second waits. */
	async #alone<T>(send: () => Promise<T>): Promise<T> {
		const before = this.#sending;
		let free!: () => void;
		this.#sending = new Promise((done) => {
			free = done;
		});
		await before;
		try {
			return await send();
		} finally {
			free();
		}
	}

	async #place({ past, cut }: { readonly past: Past; readonly cut: boolean }, context: Context): Promise<Place> {
		const not = (reason: RefusalReason, ...about: string[]) => ({ reason, about });
		if (cut || past.last?.state === "unknown" || this.#turn?.state === "unknown") return not("unknownOutcome");
		if (past.missed) return not("missedMessages");
		const harness = this.roam.harness();
		const at = await harness?.location(conversationKey(this.id), context);
		const env = at && (await harness!.env(at, context));
		if (at === undefined || env === undefined) return not("noStart");
		if (env.id !== "node:local") {
			this.#forget();
			return not("machine", this.roam.machineName(at) ?? "another machine");
		}
		this.#agyMachine = at.machine;
		return { folder: env.cwd };
	}

	async #send(request: Request, seen: { readonly past: Past; readonly cut: boolean }): Promise<Turn | undefined> {
		const { model, signal, context } = request;
		const { past } = seen;
		const { last } = past;
		const nots: Not[] = [];
		let going = past.waiting;
		const refuse = (reason: RefusalReason, ...about: string[]) => {
			nots.push(...going.map((message) => ({ message, reason, about })));
			return this.#stored.refuse(nots);
		};
		const tooSoon = async () => {
			this.#stopOwnWork();
			await refuse("tooSoon");
			throw new Stopped();
		};

		let place: Place;
		try {
			place = await this.#place(seen, context);
		} catch (error) {
			if (signal?.aborted) return tooSoon();
			throw error;
		}
		if ("reason" in place) return refuse(place.reason, ...place.about);
		going = await sift(going, nots, (message) => checkMessage(message, request.owner, this.#agyMachine));
		if (going.length === 0) return this.#stored.refuse(nots);

		let agy: AcpOwner;
		try {
			agy = await this.#open(place.folder, signal);
		} catch (error) {
			if (!(error instanceof AcpStartError)) throw error;
			if (error.kind === "stopped") return tooSoon();
			return refuse(whyClosed(error));
		}
		const effort = model.reasoning ? (request.effort ?? "off") : undefined;
		// AGY keeps its model while it works by itself, and the message joins that work.
		const joins = agy.working;
		try {
			if (!joins) await agy.configure({ model: model.id, ...(effort === undefined ? {} : { thought: effort }) });
		} catch (error) {
			if (error instanceof AcpConfigError) return refuse("noSwitch", [model.name, ...(effort === undefined ? [] : [effort])].join(", "));
			await this.#close();
			return refuse("noStart");
		}
		going = await sift(going, nots, (message) => checkCommand(message, agy, this.#agyMachine));
		if (going.length === 0) return this.#stored.refuse(nots);
		if (signal?.aborted) return tooSoon();
		await this.#stored.refuse(nots.splice(0));

		const turn = new Turn(agy, request.owner, this.#running);
		if (await this.#makesRoom(turn)) {
			await this.#leave(turn.why);
			return refuse("tooSoon");
		}
		await this.#stored.sent(turn.id, going, joins ? agy.heldPair() : { model: model.id, effort: effort ?? null });
		if (past.earlier && last === undefined) await this.#stored.tell(LineEntry, { turn: turn.id, reason: "newContext" });
		if (signal?.aborted) {
			await this.#stored.tell(OutcomeEntry, { turn: turn.id, state: "stopped", reason: "stop", ...(this.#count && { holds: this.#count }) });
			return tooSoon();
		}
		return this.#start(turn, this.#prompt(turn, going), going);
	}

	/** Whether AGY's last turn has no outcome, because its worker ended first. Then it gets one. */
	async #cutOff(last: Past["last"]): Promise<boolean> {
		if (last === undefined || last.state !== undefined || (this.#live && this.#turn!.id === last.turn)) return false;
		await this.#stored.store(OutcomeEntry, { turn: last.turn, state: "unknown", reason: "restarted" });
		this.#stored.owe(last.turn, "restarted");
		void this.roam.withdrawOld();
		return true;
	}

	async #showOwnWork(agy: AcpOwner, owner: Owner): Promise<Turn> {
		const turn = new Turn(agy, owner, this.#running);
		await this.#stored.sent(turn.id, [], agy.heldPair(), true);
		return this.#start(turn, this.#attach(turn), []);
	}

	#start(turn: Turn, work: () => Promise<AcpPromptResult>, going: readonly Waiting[]): Turn {
		this.#turn = turn;
		this.roam.busy();
		void this.#run(turn, work, going);
		return turn;
	}

	/** Gives AGY messages in the middle of its turn, once it's between two steps. A refused one leaves AGY at work. */
	async #handOver(turn: Turn, waiting: readonly Waiting[], signal: AbortSignal | undefined): Promise<void> {
		if (waiting.length === 0) return;
		const nots: Not[] = [];
		const checked = await sift(waiting, nots, (message) => checkMessage(message, turn.owner, this.#agyMachine));
		const going = await sift(checked, nots, (message) => checkCommand(message, turn.agy, this.#agyMachine));
		// Look after the messages are read: Tom picks the other model before he writes to it.
		if (await this.#makesRoom(turn)) return;
		await this.#stored.refuse(nots);
		turn.placed = turn.placed.filter((message) => going.includes(message));
		if (going.length === 0 || turn.asking || signal?.aborted || turn.abort.signal.aborted || turn.agy.diverged || !turn.agy.handOverReady()) return;
		// Let go first: AGY's turn could end while `sent` is being stored, and the message then starts AGY's next one.
		turn.agy.release();
		let sent: Waiting[] = [];
		try {
			sent = await this.#stored.sent(turn.id, going, turn.agy.heldPair());
		} finally {
			if (sent.length === 0) this.#goOn(turn);
		}
		if (sent.length === 0) return;
		turn.placed = [];
		if (signal?.aborted) turn.stop("stop");
		void this.#run(turn, this.#prompt(turn, sent), sent);
	}

	/** Shows the rest of a turn that was let go for a message AGY didn't take. */
	#goOn(turn: Turn): void {
		turn.agy.showReleased();
		if (turn.agy.waking) void this.#run(turn, this.#attach(turn), []);
		else if (turn.agy.state === "idle") void this.#end(turn, "finished", null);
		else void this.#end(turn, "unknown", "lost");
	}

	async #open(folder: string, signal: AbortSignal | undefined): Promise<AcpOwner> {
		if (this.#agy?.takesPrompt) return this.#agy;
		await this.#close();
		const known = this.#stored.opened;
		const options = {
			executable: agyBinary(),
			cwd: known?.folder ?? folder,
			args: [],
			...(signal === undefined ? {} : { signal }),
			requests: {
				permission: (params: unknown) => this.#permission(params, options.cwd),
				question: (params: unknown) => this.#question(params),
			},
		};
		const agy = await (known === undefined ? AcpOwner.open(options) : AcpOwner.resume({ ...options, acpSessionId: known.session }));
		this.#agy = agy;
		agy.setContextListener(() => this.#counted(agy));
		this.#counted(agy);
		const lost = (error?: unknown) => {
			if (error !== undefined) reportError("rbf.agy: showing AGY's own work", error, BACKGROUND_CONTEXT);
			return this.#loseOwnWork(agy);
		};
		agy.setTurnEndListener((stopReason, turn) => {
			this.#subagents.turnEnded("unreported", agy, turn);
			this.#ownEnd?.(stopReason);
		});
		agy.setWakeListener(() => void this.#speaksUp(agy).catch(lost), () => void lost());
		log(known === undefined ? "opened" : "resumed", { session: agy.acpSessionId, pid: agy.child.pid ?? null });
		if (known === undefined) {
			const chat = { session: agy.acpSessionId, folder: options.cwd };
			try {
				this.#stored.opened = { ...chat, at: (await this.#stored.store(ChatEntry, chat)) ?? (0 as EntryId) };
			} catch (error) {
				await this.#close();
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
			step = turn.add(asked.toolCallId, step?.call ?? callOf({ kind, title, rawInput: { ...Object.fromEntries(asked.parameters), CommandLine: command } }));
		}
		return new Promise((done) => {
			step.ask = new Ask(cardOf(asked), (answer) => {
				log("answered", { turn: turn.id, answer });
				const optionId = answer === "yes" ? asked.allowOptionId : answer === "closed" || !asked.sessionMatches ? undefined : asked.rejectOptionId;
				done({ outcome: optionId === undefined ? { outcome: "cancelled" } : { outcome: "selected", optionId } });
			});
			turn.asks.add(step.ask);
			if (!asked.valid) turn.settle(step, "unreadable");
		});
	}

	/** Leaves AGY's question with its step. A refused one AGY lists in the chat, and its turn ends. */
	#question(params: unknown): Promise<AcpReply> {
		const turn = this.#turn;
		const parsed = parseAgyQuestionForm(params);
		const { toolCallId } = (params ?? {}) as { toolCallId?: unknown };
		const id = typeof toolCallId === "string" ? toolCallId : "";
		let step = turn?.steps.get(id);
		if (turn === undefined || turn.state !== undefined || turn.abort.signal.aborted || !parsed.ok || turn.questions >= AGY_QUESTION_LIVE) {
			// AGY has shown its call already, and sends no end for it.
			if (step?.call.kind === "question" && step.ask === undefined) turn!.end(step, NOT_SHOWN);
			throw new AcpRpcError(-32603, "Roam could not show the question");
		}
		if (step === undefined || step.end !== undefined || step.left || step.ask !== undefined) step = turn.add(id, askCall(parsed.form.questions[0]!.text[0]!));
		return new Promise((done, failed) => {
			const ask = new Question(parsed.form, (answer) => {
				log("answered", { turn: turn.id, answer });
				if (!ask.out) return failed(new AcpRpcError(-32603, answer === "chat" ? AGY_QUESTION_CLOSED : answer === "late" ? "Nobody answered the question in time. Ask it in the chat." : "Roam could not show the question"));
				// AGY can go away with the answer on its way.
				done(
					new AcpReply({ action: "accept", content: ask.content }, (delivered) => {
						if (!delivered) this.#tooLate(turn);
						turn.end(step, delivered ? ask.heard : LATE);
					}),
				);
			});
			step.ask = ask;
			turn.asks.add(ask);
		});
	}

	/** AGY said something between turns. Its frames wait until a run of Roam's shows them. */
	async #speaksUp(agy: AcpOwner): Promise<void> {
		// `takesPrompt` is false when a turn already shows them.
		if (this.#agy !== agy || !agy.takesPrompt) return;
		if (await this.#switched()) await this.#leave();
		else await this.#stored.wake();
	}

	/** Roam started no run for AGY's own work, so nobody sees what AGY does. */
	async #loseOwnWork(agy: AcpOwner): Promise<void> {
		const last = this.#turn;
		if (this.#agy !== agy || last === undefined) return;
		last.state = "unknown";
		last.ended = this.#stored.outcome(last.id, "unknown", "unconfirmed");
		await Promise.all([last.ended, this.#close()]);
		await this.remember();
	}

	#handlers = (turn: Turn): AcpPromptHandlers => ({
		text: (delta) => turn.show({ text: delta }),
		thought: (delta) => turn.show({ thinking: delta }),
		tool: (update, agyTurn) => {
			const id = update.toolCallId;
			if (update.name === AGY_SUBAGENT_TOOL && update.rawInput !== undefined) this.#called.set(id, update.rawInput);
			turn.tool(update);
			const step = turn.steps.get(id);
			if (step?.call.kind !== "subagent" || step.end === undefined) return;
			// By the step's end: AGY calls a subagent Tom refused completed too.
			if (step.end.state === "ran") this.#subagents.sent(id, this.#called.get(id), Date.now(), turn.agy, agyTurn);
			this.#called.delete(id);
		},
	});

	#prompt = (turn: Turn, going: readonly Waiting[]) => async (): Promise<AcpPromptResult> => {
		const { agy, abort } = turn;
		if (abort.signal.aborted && agy.state === "released" && !agy.working) {
			await agy.stopReleased();
			return { stopReason: "cancelled", diverged: agy.diverged, usage: undefined, unsent: true };
		}
		return agy.prompt(promptOf(going, this.#agyMachine).blocks, this.#handlers(turn), { signal: abort.signal, cancelGraceMs: STOP_GRACE_MS });
	};

	#attach = (turn: Turn) => async (): Promise<AcpPromptResult> => {
		let stopReason = "end_turn";
		this.#ownEnd = (said) => {
			stopReason = said ?? stopReason;
		};
		try {
			const { ended, diverged } = await turn.agy.attachWake(this.#handlers(turn), { signal: turn.abort.signal, cancelGraceMs: STOP_GRACE_MS, busy: () => turn.asking });
			return { stopReason: ended === "cancelled" ? "cancelled" : stopReason, diverged, usage: undefined, ...(ended === "released" ? { released: true } : {}) };
		} finally {
			this.#ownEnd = undefined;
		}
	};

	async #run(turn: Turn, work: () => Promise<AcpPromptResult>, going: readonly Waiting[]): Promise<void> {
		const { agy } = turn;
		let end: [TurnState, OutcomeReason | null];
		try {
			const result = await work();
			if (result.released) return;
			if (result.unsent) await this.#notSent(going, "tooSoon", []);
			end = endOf(result, turn.why);
		} catch (error) {
			const joined = agy.state === "released";
			if (error instanceof AcpRpcError && (joined || (isAcpUpFrontRefusal(error) && agy.state === "idle"))) {
				const about = [oneLine(error.wireMessage ?? "", 200).replace(/\.$/, "")];
				if (joined) this.#goOn(turn);
				await this.#notSent(going, "refused", about);
				if (!joined) await this.#end(turn, "finished", "refused");
				return;
			}
			if ((error instanceof AcpLostError || error instanceof AcpCancelTimeoutError) && error.unsent) await this.#notSent(going, turn.abort.signal.aborted ? "tooSoon" : "unknownOutcome", []);
			end = ["unknown", error instanceof AcpCancelTimeoutError ? "unconfirmed" : "lost"];
		}
		await this.#end(turn, ...end);
	}

	async #notSent(going: readonly Waiting[], reason: RefusalReason, about: readonly string[]): Promise<void> {
		await this.#stored.refuse(going.map((message) => ({ message, reason, about }))).catch((error: unknown) => reportError("rbf.agy: a refusal wasn't stored", error, BACKGROUND_CONTEXT));
	}

	async #end(turn: Turn, state: TurnState, reason: OutcomeReason | null): Promise<void> {
		if (turn.state !== undefined) return;
		turn.state = state;
		turn.closeAsks();
		this.#subagents.turnEnded("unreported", turn.agy);
		if (state === "unknown") void this.#close().then(() => this.remember());
		// AGY ends its commands with a stopped turn.
		if (state === "stopped") this.#running.clear();
		if (turn.abort.signal.aborted) await this.#notSent(turn.placed.splice(0), "tooSoon", []);
		await this.#stored.outcome(turn.id, state, reason, this.#count);
		this.roam.busy();
		turn.show({ over: true });
		turn.settled();
	}
}
