// One AGY turn: what AGY says and does, in the order Roam shows it, and AGY's questions to Tom.
import { type RequestId, type Static, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { Approval, OutcomeReason, StepState, TurnState } from "./contract.ts";
import { ACP_DEFINITE_STOP_REASONS, type AcpOwner, type AcpPromptResult, type AcpToolUpdate } from "./lib/agy-acp-session.ts";
import { inertText, type ParsedPermissionRequest, parameterLine } from "./lib/agy-native.ts";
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

/** Tom, his pick of another provider's model, or something that went wrong in Roam. */
export type StoppedBy = "stop" | "switched" | "restarted";
export type StepCall = { name: string; kind: string; title: string; command?: string; file?: string };
export type StepEnd = { readonly state: StepState; readonly output: string };
type Step = { readonly id: string; readonly agyId: string; readonly call: StepCall; end?: StepEnd; left?: true | undefined; ask?: Ask };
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

/** AGY waiting for permission. It gets the first answer, and no other. */
export class Ask {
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
		this.end(step, { state: update.status === "failed" ? "failed" : "ran", output: outputOf(update) });
		if (step.left) this.show({ step: { ...step, id: `${STEP_ID}${uuidv7()}`, left: undefined } });
	}

	end(step: Step, end: StepEnd) {
		if (step.end !== undefined) return;
		step.end = end;
		this.running.delete(step.agyId);
		step.ask?.settle("closed");
	}

	/** Gives AGY its answer. A no ends the step: AGY can report a rejected one as completed. */
	settle(step: Step, answer: CardAnswer) {
		step.ask!.settle(answer);
		if (!(answer in NOT_RUN)) return;
		const edit = answer === "no" && step.call.kind === "edit" && step.call.file !== undefined;
		this.end(step, { state: "no", output: edit ? NOT_CHANGED : NOT_RUN[answer as keyof typeof NOT_RUN] });
	}

	async next(signal: AbortSignal | undefined): Promise<Shown | undefined> {
		while (this.shown.length === 0 && signal?.aborted !== true) {
			await new Promise<void>((wake) => {
				this.#wake = () => {
					signal?.removeEventListener("abort", this.#wake);
					wake();
				};
				signal?.addEventListener("abort", this.#wake);
			});
		}
		return signal?.aborted === true ? undefined : this.shown.shift();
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

export function callOf({ name, kind, title, rawInput }: Partial<AcpToolUpdate>): StepCall {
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
export function cardOf({ kind, title, command, bypassSandbox, cwd, details, parameters }: ParsedPermissionRequest): Card {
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
