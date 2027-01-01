// One AGY turn: what AGY says and does, in the order Roam shows it, and AGY's questions to Tom.
import { type RequestId, type Static, uuidv7 } from "@earendil-works/pi-roam/v1";
import { AgyQuestion, Approval, type OutcomeReason, type StepState, type TurnState } from "./contract.ts";
import { ACP_DEFINITE_STOP_REASONS, type AcpOwner, type AcpPromptResult, type AcpToolUpdate } from "./lib/agy-acp-session.ts";
import { inertText, type ParsedPermissionRequest, parameterLine } from "./lib/agy-native.ts";
import { type AgyQuestionForm, askedOf, canCheck, checkContent, cleanText, givenContent, givenLines } from "./lib/agy-question.ts";
import { AGY_SUBAGENT_TOOL, subagentName, subagentTask } from "./lib/agy-subagent-rows.ts";
import type { Owner, Waiting } from "./waiting.ts";

const OUTPUT_BYTES = 64 * 1024;

/** Starts the id of every step call the plugin makes. A later worker knows a cut off step by it. */
export const STEP_ID = "agy-";
export const CUT_OFF: StepEnd = { state: "unknown", output: "Not known if it finished." };
export const LEFT: StepEnd = { state: "left", output: "Still running. AGY carried on." };
const NOT_RUN = {
	no: "You said no. AGY didn't run it.",
	late: "AGY's request was rejected after 15 minutes without an answer.",
	unreadable: "AGY sent a request Roam can't show safely, so it was rejected.",
};
const NOT_CHANGED = "You said no. AGY didn't change it.";
const NOT_PICKED = { chat: "You moved this question to the chat.", check: "You asked AGY to check its pick first.", late: "Not answered in time, so AGY asked it in the chat." };
export const LATE: StepEnd = { state: "unknown", output: "AGY's turn ended before it got your answer." };
export const UNSURE: StepEnd = { state: "unknown", output: "AGY's turn ended, and it may not have got your answer." };
export const NOT_SHOWN: StepEnd = { state: "no", output: "Roam couldn't show this question, so AGY asked it in the chat." };
export const NOT_ANSWERED: StepEnd = { state: "unknown", output: "Not answered. AGY's turn ended." };
/** The call AGY makes first when it has a question. The question comes after it, with the same id. */
const ASK_QUESTION = "ask_question";

/** Tom, his pick of another provider's model, or something that went wrong in Roam. */
export type StoppedBy = "stop" | "switched" | "restarted";
export type StepCall = { name: string; kind: string; title: string; command?: string; file?: string; /** What AGY gave a subagent to do. */ task?: string };
export type StepEnd = { readonly state: StepState; readonly output: string };
export type Step = { readonly id: string; readonly agyId: string; readonly call: StepCall; end?: StepEnd; left?: true | undefined; ask?: Ask };
type Shown = { readonly text: string } | { readonly thinking: string } | { readonly step: Step } | { readonly over: true };

export type Card = ({ readonly type: typeof Approval.name; readonly input: Static<typeof Approval.input> } | { readonly type: typeof AgyQuestion.name; readonly input: Static<typeof AgyQuestion.input> }) & { readonly why: string };
export type Settled = { readonly status: "resolved" | "declined" | "expired" | "closed"; readonly result?: unknown };
/** `closed`: nobody can answer it anymore. */
export type CardAnswer = "yes" | "closed" | keyof typeof NOT_RUN | "answered" | keyof typeof NOT_PICKED;
/** Roam's requests to a person, for the step whose call it's running. */
export type Cards = {
	raise(card: Card, to: string): Promise<RequestId>;
	answer(request: RequestId): Promise<Settled | undefined>;
	withdraw(request: RequestId): Promise<void>;
	/** Closes a card, and says whether Tom had answered it by then. `undefined`: Roam couldn't be read. */
	close(request: RequestId): Promise<boolean | undefined>;
};

/** AGY waiting for Tom. */
export class Ask {
	answered: CardAnswer | undefined;

	constructor(
		readonly card: Card,
		readonly reply: (answer: CardAnswer) => void,
	) {}

	read({ status }: Settled): CardAnswer {
		return ({ resolved: "yes", declined: "no", expired: "late", closed: "closed" } as const)[status];
	}

	/** How the step ends on that answer. `undefined`: AGY says how. */
	endOn(answer: CardAnswer, { kind, file }: StepCall): StepEnd | undefined {
		if (!(answer in NOT_RUN)) return undefined;
		return { state: "no", output: answer === "no" && kind === "edit" && file !== undefined ? NOT_CHANGED : NOT_RUN[answer as keyof typeof NOT_RUN] };
	}

	/** AGY gets the first answer, and no other. Says whether this was it. */
	settle(answer: CardAnswer): boolean {
		if (this.answered !== undefined) return false;
		this.answered = answer;
		this.reply(answer);
		return true;
	}
}

export class Question extends Ask {
	content: Record<string, unknown> | undefined;
	#lines = "";

	constructor(
		readonly form: AgyQuestionForm,
		reply: (answer: CardAnswer) => void,
	) {
		super({ type: AgyQuestion.name, input: { message: form.message ?? "", check: canCheck(form), questions: askedOf(form) } as Static<typeof AgyQuestion.input>, why: "" }, reply);
	}

	override read({ status, result }: Settled): CardAnswer {
		if (status !== "resolved") return ({ declined: "chat", expired: "late", closed: "closed" } as const)[status];
		const { how, answers } = result as Static<typeof AgyQuestion.answer>;
		this.content = how === "check" ? checkContent(this.form, answers[0]?.text ?? "") : givenContent(this.form, answers);
		// Roam has checked it already. Sending AGY a value it didn't offer would be worse than asking again.
		if (this.content === undefined) return "chat";
		if (how === "check") return "check";
		this.#lines = givenLines(this.form, answers);
		return "answered";
	}

	/** Tom's answer is on its way to AGY, or was handed to it. Whether AGY read it, nobody knows. */
	get out(): boolean {
		return this.answered === "answered" || this.answered === "check";
	}

	/** How the step ends once the answer was handed to AGY. */
	get heard(): StepEnd {
		return this.answered === "check" ? { state: "no", output: NOT_PICKED.check } : { state: "ran", output: this.#lines };
	}

	override endOn(answer: CardAnswer): StepEnd | undefined {
		if (this.out) return undefined;
		return answer === "unreadable" ? NOT_SHOWN : { state: "no", output: NOT_PICKED[answer === "late" ? "late" : "chat"] };
	}
}

/** How a step ends when AGY's turn does and AGY didn't say. */
export const cutOff = ({ ask }: Step): StepEnd => (ask instanceof Question && ask.out ? UNSURE : CUT_OFF);

export class Turn {
	readonly id = uuidv7();
	readonly abort = new AbortController();
	readonly steps = new Map<string, Step>();
	readonly asks = new Set<Ask>();
	/** Messages Roam put in the chat between two steps, before AGY could get them. */
	placed: Waiting[] = [];
	readonly shown: Shown[] = [];
	/** The step whose call Roam is running. */
	step: Step | undefined;
	/** An answer ended so that Roam puts a waiting message in the chat. Its next request goes on with this turn. */
	paused = false;
	state: TurnState | undefined;
	why: StoppedBy = "stop";
	/** Its outcome is stored. */
	ended: Promise<void>;
	settled!: () => void;
	#wake: () => void = () => {};

	constructor(
		readonly agy: AcpOwner,
		readonly owner: Owner,
		/** The steps AGY hasn't ended, by its own id. They outlive the turn: a command can run on after it. */
		readonly running: Map<string, StepCall>,
	) {
		this.ended = new Promise((done) => {
			this.settled = done;
		});
	}

	show(event: Shown) {
		this.shown.push(event);
		this.#wake();
	}

	get asking(): boolean {
		return [...this.asks].some(({ answered }) => answered === undefined);
	}

	get questions(): number {
		return [...this.asks].filter((ask) => ask instanceof Question && ask.answered === undefined).length;
	}

	add(agyId: string, call: StepCall): Step {
		const step = { id: `${STEP_ID}${uuidv7()}`, agyId, call };
		this.steps.set(agyId, step);
		this.running.set(agyId, call);
		this.show({ step });
		return step;
	}

	tool(update: AcpToolUpdate) {
		const step = this.steps.get(update.toolCallId) ?? this.add(update.toolCallId, this.running.get(update.toolCallId) ?? callOf(update));
		if (step.end !== undefined || (update.status !== "completed" && update.status !== "failed")) return;
		this.end(step, step.ask instanceof Question && step.ask.out ? step.ask.heard : { state: update.status === "failed" ? "failed" : "ran", output: outputOf(update) });
		if (step.left) this.show({ step: { ...step, id: `${STEP_ID}${uuidv7()}`, left: undefined } });
	}

	end(step: Step, end: StepEnd) {
		if (step.end !== undefined) return;
		step.end = end;
		this.running.delete(step.agyId);
		step.ask?.settle("closed");
	}

	/** Gives AGY its answer. A no ends the step: AGY can report a rejected one as completed. An answer to a question ends it once it was handed over. */
	settle(step: Step, answer: CardAnswer) {
		if (!step.ask!.settle(answer)) return;
		const end = answer === "closed" ? undefined : step.ask!.endOn(answer, step.call);
		if (end !== undefined) this.end(step, end);
	}

	/** Waits until there's something to show, at most this long. */
	async quiet(ms: number, signal: AbortSignal | undefined): Promise<boolean> {
		const until = AbortSignal.any([AbortSignal.timeout(ms), ...(signal === undefined ? [] : [signal])]);
		await this.#wait(until);
		return this.shown.length === 0 && signal?.aborted !== true;
	}

	async next(signal: AbortSignal | undefined): Promise<Shown | undefined> {
		await this.#wait(signal);
		return signal?.aborted === true ? undefined : this.shown.shift();
	}

	async #wait(signal: AbortSignal | undefined): Promise<void> {
		while (this.shown.length === 0 && signal?.aborted !== true) {
			await new Promise<void>((wake) => {
				this.#wake = () => {
					signal?.removeEventListener("abort", this.#wake);
					wake();
				};
				signal?.addEventListener("abort", this.#wake);
			});
		}
	}

	stop(why: StoppedBy) {
		if (this.abort.signal.aborted) return;
		this.why = why;
		this.abort.abort();
		this.closeAsks();
	}

	closeAsks() {
		for (const ask of this.asks) ask.settle("closed");
	}
}

export function endOf({ stopReason, unconfirmed, diverged }: AcpPromptResult, why: Turn["why"]): [TurnState, OutcomeReason | null] {
	if (unconfirmed) return ["unknown", "unconfirmed"];
	if (diverged) return ["unknown", "diverged"];
	if (!(stopReason in ACP_DEFINITE_STOP_REASONS)) return ["unknown", "odd"];
	if (stopReason === "cancelled") return ["stopped", why];
	if (stopReason === "end_turn") return ["finished", null];
	return ["finished", stopReason === "refusal" ? "declined" : "limit"];
}

export const askCall = (question: string): StepCall => ({ name: ASK_QUESTION, kind: "question", title: cleanText(question, 2_000) || ASK_QUESTION });

export function callOf({ name, kind, title, rawInput }: Partial<AcpToolUpdate>): StepCall {
	const { CommandLine: command, TargetFile: file, questions } = rawInput ?? {};
	if (name === ASK_QUESTION) {
		const first = Array.isArray(questions) ? (questions[0] as { question?: unknown } | undefined)?.question : undefined;
		return askCall(typeof first === "string" ? first : "");
	}
	if (name === AGY_SUBAGENT_TOOL) return { name, kind: "subagent", title: subagentName(rawInput), task: subagentTask(rawInput) };
	return {
		name: (name ?? "tool").slice(0, 200),
		kind: (kind ?? "other").slice(0, 40),
		title: (title ?? name ?? "tool").slice(0, 2_000),
		...(typeof command === "string" ? { command } : {}),
		...(typeof file === "string" ? { file } : {}),
	};
}

const oneRow = (words: string) => inertText(words).replaceAll("\n", "\\n");

const approval = (input: Static<typeof Approval.input>, why = ""): Card => ({ type: Approval.name, input, why });

/** AGY's words with every hidden character spelled out. */
export function cardOf({ kind, title, command, bypassSandbox, cwd, details, parameters }: ParsedPermissionRequest): Card {
	const file = kind === "edit" ? parameters.find(([name, value]) => name === "TargetFile" && typeof value === "string" && value !== "") : undefined;
	if (command !== undefined)
		return approval({ kind: bypassSandbox ? "askOutside" : "askCommand", what: inertText(command), more: details === "" ? [] : inertText(details).split("\n") }, `in ${oneRow(cwd)}`);
	const more = parameters.filter((each) => each !== file).map(([name, value]) => inertText(parameterLine(name, value)));
	return approval(file === undefined ? { kind: "askOther", what: oneRow(title), more } : { kind: "askFile", what: oneRow(file[1] as string), more });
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
