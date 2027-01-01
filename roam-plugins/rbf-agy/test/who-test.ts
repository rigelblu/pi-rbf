// Who gets Tom's message, for each place it can be in and each thing that can happen next: AGY, the other model, or nobody. Never both.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import { alive, eventually, pause, type PlayStep, play, Roam, type Session, text } from "./sessions.ts";

const SAY = "use pnpm";
/** The plugin does these when a session's folder has the file. */
const at = (file: string) => `_exists(_join(this.#stored.opened?.folder ?? "", "${file}"))`;
const HOLD_MS = 1_000;

let roam: Roam;
let starts: Promise<Roam> | undefined;
// Not `before`: it also runs in a file where no test has the name asked for, and then nothing closes Roam.
beforeEach(async () => {
	const stores = "sent = await this.#stored.sent(turn.id, going, turn.agy.heldPair());";
	const looks = "return model !== undefined && model.provider !== this.#provider;";
	const next = "const shown = await turn.next(request.signal);";
	starts ??= Roam.start({
		edits: [
			["chat.ts", 'import { messages, whyNot } from "./messages.ts";', 'import { existsSync as _exists } from "node:fs"; import { join as _join } from "node:path"; import { messages, whyNot } from "./messages.ts";'],
			["chat.ts", stores, `${stores} while (${at("hold-sent")}) await sleep(20);`],
			["chat.ts", looks, `if (${at("no-look")}) throw new Error("planned"); const yes = model !== undefined && model.provider !== this.#provider; if (yes && ${at("die-on-look")}) process.kill(process.pid, "SIGKILL"); return yes;`],
			["chat.ts", "// The model Roam is about to ask can", `while (${at("hold-request")} && !(await this.#switched())) await sleep(20); // The model Roam is about to ask can`],
			["chat.ts", "// Let go first:", `while (${at("hold-hand-over")}) await sleep(20); // Let go first:`],
			["chat.ts", next, `${next} if (${at("run-fails")}) throw new Error("planned");`],
			["stored.ts", 'return this.roam.asWorker(async (ctx) => {\n\t\t\tconst conversation = await this.conversation(ctx);\n\t\t\tconst submission', `if (entry === (OutcomeEntry as unknown) && _exists(_join(this.opened!.folder, "no-outcome"))) throw new Error("planned"); return this.roam.asWorker(async (ctx) => {\n\t\t\tconst conversation = await this.conversation(ctx);\n\t\t\tconst submission`],
			["stored.ts", 'import { messages } from "./messages.ts";', 'import { existsSync as _exists } from "node:fs"; import { join as _join } from "node:path"; import { messages, whyNot } from "./messages.ts";'],
			["lib/agy-acp-session.ts", "await new Promise(r => setImmediate(r)); // the replies are written before the prompt", `await new Promise(r => setTimeout(r, ${HOLD_MS}));`],
		],
	});
	roam = await starts;
});
after(() => roam?.close());

type Place = { readonly steps: readonly PlayStep[]; reach(s: Session): Promise<unknown> };
const streams = (s: Session) => eventually("text streams", s.live, (live) => live !== "");
const waits = (s: Session) => eventually("it waits", s.queued, (all) => all.length === 1);
const queuedAsAgyWrites = async (s: Session) => (await streams(s), await s.send(SAY), await waits(s), s.set("queued"));
/** Stores the message as sent, and keeps it from AGY until AGY has done `what`. */
const storedUntil = async (s: Session, what: string) => {
	s.set("hold-sent");
	await s.sees("step: make");
	await s.send(SAY);
	await eventually("it's stored as sent", s.sent, (sent) => sent.length === 2);
	s.set("stored");
	await eventually(`AGY did ${what}`, s.log, (log) => JSON.stringify(log).includes(what));
	s.unset("hold-sent");
};
/** Stored as sent, and AGY asks something before it could take it. */
const storedWithCard: Place = {
	steps: [["start", "a", "make"], ["until", "stored"], ["start", "b", "npm test"], ["ask", "b"], ["wait", 9_000]],
	reach: async (s) => (await storedUntil(s, "session/request_permission"), await s.card()),
};
const placed: Place = {
	steps: [["text", "Looking."], ["until", "queued"], ["start", "a", "ls"], ["wait", 100], ["done", "a", "a.txt"], ["text", "One file."], ["until", "next"], ["wait", 500], ["start", "b", "make"], ["wait", 9_000]],
	reach: async (s) => (await queuedAsAgyWrites(s), await s.sees(`me: ${SAY}`), await streams(s)),
};
const PLACES = {
	/** In Roam's queue, while AGY asks Tom something. */
	queued: {
		steps: [["start", "a", "make"], ["ask", "a"], ["wait", 1_500], ["done", "a", "built"], ["wait", 9_000]],
		reach: async (s) => (await s.card(), await s.send(SAY), await waits(s)),
	},
	/** In Roam's queue, and the plugin is about to hand it over. */
	queuedLast: {
		steps: [["start", "a", "make"], ["until", "next"], ["done", "a", "built"]],
		reach: async (s) => (s.set("hold-hand-over"), await s.sees("step: make"), await s.send(SAY), await waits(s), await pause(300)),
	},
	/** In Roam's queue, while AGY writes. */
	queuedInText: {
		steps: [["text", "Looking."], ["until", "queued"], ["until", "next"], ["text", " More."], ["wait", 9_000]],
		reach: queuedAsAgyWrites,
	},
	queuedAtEnd: {
		steps: [["text", "Looking."], ["until", "queued"], ["until", "next"], ["wait", 1_000]],
		reach: queuedAsAgyWrites,
	},
	/** Roam put it in the chat between two steps, and AGY writes, so it can't get it yet. */
	placed,
	placedAtEnd: {
		steps: [["text", "Looking."], ["until", "queued"], ["start", "a", "ls"], ["wait", 100], ["done", "a", "a.txt"], ["text", "One file."], ["until", "next"], ["wait", 1_000]],
		reach: async (s) => (await queuedAsAgyWrites(s), await s.sees(`me: ${SAY}`), await streams(s)),
	},
	stored: storedWithCard,
	/** Stored as sent, Tom has just answered, and AGY hasn't got it. */
	storedAnswered: {
		steps: storedWithCard.steps,
		reach: async (s) => {
			await storedWithCard.reach(s);
			await s.answer((await s.card()).request, true);
			await eventually("AGY hears the yes", s.replies, (all) => all.length === 1);
		},
	},
	storedAtEnd: {
		steps: [["start", "a", "make"], ["until", "stored"], ["end", "end_turn"]],
		reach: (s) => storedUntil(s, '"stopReason"'),
	},
	taken: {
		steps: [["start", "a", "make"], ["wait", 9_000]],
		reach: async (s) => (await s.sees("step: make"), await s.send(SAY), await s.gets(SAY)),
	},
	takenAtEnd: {
		steps: [["start", "a", "make"], ["until", "taken"], ["done", "a", "built"]],
		reach: async (s) => (await s.sees("step: make"), await s.send(SAY), await s.gets(SAY), s.set("taken")),
	},
	/** AGY has written for so long that Roam stored some of it. */
	placedLong: { steps: placed.steps, reach: async (s) => (await placed.reach(s), await pause(1_200)) },
	/** AGY has it, and Roam asks for what comes after a step once the plugin can see the pick. */
	takenBetween: {
		steps: [["start", "a", "make"], ["until", "taken"], ["done", "a", "built"], ["wait", 9_000]],
		reach: async (s) => {
			await s.sees("step: make");
			await s.send(SAY);
			await s.gets(SAY);
			s.set("hold-request");
			s.set("taken");
			await s.sees("output: [ran] built");
		},
	},
	/** AGY has it, and writes: no step looks at the picked model. */
	takenInText: {
		steps: [["start", "a", "make"], ["until", "taken"], ["done", "a", "built"], ["text", "Built."], ["until", "next"], ["text", " More."], ["wait", 9_000]],
		reach: async (s) => (await s.sees("step: make"), await s.send(SAY), await s.gets(SAY), s.set("taken"), await streams(s)),
	},
} satisfies Record<string, Place>;

const NEXT = {
	goesOn: async () => {},
	yes: async (s) => s.answer((await s.card()).request, true),
	stop: (s) => s.stop(),
	pick: (s) => s.pickOther(),
	/** The worker dies as soon as it finds out about the pick, before it does anything about it. */
	pickThenDie: async (s) => {
		const worker = (await s.workerPid())!;
		s.set("die-on-look");
		await s.pickOther();
		await eventually("the worker dies", () => alive(worker), (yes) => !yes);
		s.unset("die-on-look");
	},
	pickThenKill: async (s) => {
		const worker = (await s.workerPid())!;
		await s.pickOther();
		process.kill(worker, "SIGKILL");
	},
	agyDies: async (s) => void process.kill(s.pids()[0]!, "SIGKILL"),
	runFails: async (s) => (s.set("run-fails"), s.set("next"), await s.rests(), s.unset("run-fails")),
	takeBack: async (s) => {
		assert.equal(await s.takeBack(), "withdrawn");
		await NEXT.yes(s);
		await s.sees("built");
	},
	takeBackLast: async (s) => (assert.equal(await s.takeBack(), "withdrawn"), s.unset("hold-hand-over"), await pause(300), s.set("next"), await s.sees("built")),
} satisfies Record<string, (s: Session) => Promise<unknown>>;

type Cell = readonly [name: string, place: keyof typeof PLACES, next: keyof typeof NEXT, gets: "AGY" | "the other model" | "nobody", says: readonly Parameters<typeof text>[0][], queued?: "stays queued"];
// The names say the row and the column of the table.
const CELLS: readonly Cell[] = [
	["13 who gets it: queued, AGY's turn goes on", "queued", "yes", "AGY", []],
	["13 who gets it: queued, AGY's turn ends", "queuedAtEnd", "goesOn", "AGY", []],
	["27 who gets it: queued, Stop", "queued", "stop", "nobody", ["stop"]],
	["29 who gets it: queued, another model", "queued", "pick", "the other model", ["switched"]],
	["29 who gets it: queued, another model while AGY is quiet", "queuedAtEnd", "pick", "the other model", ["switched"]],
	["17 who gets it: queued, another model and a dead worker", "queued", "pickThenDie", "the other model", ["restarted"]],
	["17 who gets it: queued, another model and a dead worker while AGY writes", "queuedInText", "pickThenKill", "nobody", ["restarted"], "stays queued"],
	["17 who gets it: queued, AGY dies", "queued", "agyDies", "nobody", ["lost", "unknownOutcome"]],
	["34 who gets it: queued, the run fails", "queuedInText", "runFails", "nobody", ["restarted"], "stays queued"],
	["13 who gets it: queued, Tom takes it back", "queued", "takeBack", "nobody", []],
	["13 who gets it: queued, Tom takes it back at the last moment", "queuedLast", "takeBackLast", "nobody", []],

	["13 who gets it: in the chat, AGY's turn goes on", "placed", "goesOn", "AGY", []],
	["13 who gets it: in the chat, AGY's turn ends", "placedAtEnd", "goesOn", "AGY", []],
	["27 who gets it: in the chat, Stop", "placed", "stop", "nobody", ["tooSoon"]],
	["29 who gets it: in the chat, another model", "placed", "pick", "nobody", ["tooSoon", "switched"]],
	["29 who gets it: in the chat, another model as AGY's turn ends", "placedAtEnd", "pick", "nobody", ["tooSoon", "switched"]],
	["17 who gets it: in the chat, another model and a dead worker", "placed", "pickThenDie", "the other model", ["restarted"]],
	["17 who gets it: in the chat, another model and a dead worker long after AGY began to write", "placedLong", "pickThenDie", "nobody", ["restarted", "unknownOutcome"]],
	["17 who gets it: in the chat, AGY dies", "placed", "agyDies", "nobody", ["lost", "unknownOutcome"]],
	["34 who gets it: in the chat, the run fails", "placed", "runFails", "nobody", ["tooSoon", "restarted"]],

	["13 who gets it: stored, AGY's turn goes on", "storedAnswered", "goesOn", "AGY", []],
	["13 who gets it: stored, AGY's turn ends", "storedAtEnd", "goesOn", "AGY", []],
	["27 who gets it: stored, Stop while a card is open", "stored", "stop", "nobody", ["tooSoon", "stop"]],
	["27 who gets it: stored, Stop right after Tom's yes", "storedAnswered", "stop", "nobody", ["tooSoon", "stop"]],
	["29 who gets it: stored, another model while a card is open", "stored", "pick", "nobody", ["tooSoon", "switched"]],
	["29 who gets it: stored, another model right after Tom's yes", "storedAnswered", "pick", "nobody", ["tooSoon", "switched"]],
	["17 who gets it: stored, another model and a dead worker", "stored", "pickThenDie", "nobody", ["restarted"]],
	["17 who gets it: stored, AGY dies", "stored", "agyDies", "nobody", ["unknownOutcome", "lost"]],

	["13 who gets it: AGY has it, and its turn ends", "takenAtEnd", "goesOn", "AGY", []],
	["27 who gets it: AGY has it, Stop", "taken", "stop", "AGY", ["stop"]],
	["29 who gets it: AGY has it, another model", "taken", "pick", "AGY", ["switched"]],
	["29 who gets it: AGY has it, another model between two steps", "takenBetween", "pick", "AGY", ["switched"]],
	["17 who gets it: AGY has it, another model and a dead worker", "taken", "pickThenDie", "AGY", ["restarted"]],
	["17 who gets it: AGY has it, another model and a dead worker while AGY writes", "takenInText", "pickThenKill", "AGY", ["restarted"]],
	["17 who gets it: AGY has it, AGY dies", "taken", "agyDies", "AGY", ["lost"]],
	["34 who gets it: AGY has it, the run fails", "takenInText", "runFails", "AGY", ["restarted"]],
];

describe("", { concurrency: 6 }, () => {
	for (const [name, place, next, gets, says, queued] of CELLS) {
		it(name, async () => {
			const s = await roam.session();
			await s.send(play(...PLACES[place].steps));
			await PLACES[place].reach(s);
			await NEXT[next](s);
			s.set("next");
			const now = async () => {
				const rows = await s.rows();
				return {
					agy: s.took().filter((words) => words.includes(SAY)).length,
					other: rows.filter((row) => row.startsWith("text: Other")).length,
					says: rows.filter((row) => row.startsWith("line:")),
					queued: await s.queued(),
				};
			};
			const right = { agy: gets === "AGY" ? 1 : 0, other: gets === "the other model" ? 1 : 0, says: says.map((key) => `line: ${text(key)}`), queued: queued === undefined ? [] : [SAY] };
			await eventually("it's settled", now, (is) => is.agy >= right.agy && is.other >= right.other && is.says.length >= says.length).catch(() => {});
			// Then the check below says what's missing. Long enough for a second agent to get it, or for a line too many.
			await pause(800);
			assert.deepEqual(await now(), right, JSON.stringify(await s.rows()));
			if (queued === undefined) return;
			await s.send("go on");
			await eventually("one of them gets it with the next message", now, (is) => is.agy + is.other === 1 && is.queued.length === 0);
		});
	}
});

it("29 pick mid-turn: the plugin can't find out which model is picked", async () => {
	const s = await roam.session();
	await s.send(play(...PLACES.taken.steps));
	await PLACES.taken.reach(s);
	s.set("no-look");
	await s.pickOther();
	await s.ends();
	await s.sees(`line: ${text("restarted")}`);
	// Roam asks the other model now, and the plugin can't tell that either.
	await s.send("your turn");
	await s.sees(`line: ${text("noStart")}`);
	await eventually("AGY's process ends", () => s.pids().filter(alive), (left) => left.length === 0);
	await s.rests();
	const rows = await s.rows();
	assert.ok(rows.every((row) => row !== `line: ${text("stop")}` && !row.startsWith("text: Other")), JSON.stringify(rows));
	s.unset("no-look");
	await s.send("and now?");
	await s.sees("text: Other");
});

it("29 pick mid-turn: a turn whose end can't be stored still ends", async () => {
	const s = await roam.session();
	await s.send(play(...PLACES.taken.steps));
	await PLACES.taken.reach(s);
	const worker = await s.workerPid();
	s.set("no-outcome");
	await s.pickOther();
	await s.rests();
	assert.equal(await s.workerPid(), worker);
	s.unset("no-outcome");
	await s.send("your turn");
	await s.sees("text: Other");
	assert.equal(s.got().length, 2);
});
