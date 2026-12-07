import { beforeAll, describe, expect, it } from "vitest";
import { parseAgyQuestionForm, recordAnswers, type FormAnswer } from "./agy-acp-question.ts";
import { ACP_QUESTION_LINE, extractAgyAcpQuestion, fitAgyAcpQuestionRecord, formatAgyAcpQuestionLines, parseAgyAcpQuestion, type AgyAcpQuestionRecord } from "./agy-acp-approval.ts";

// A21.10-8: a rollback to v0.33.2 must still read every record `.10` saves. `V0332` is v0.33.2's `extensions/` tree, with the workspace's node_modules linked beside it (15_verification.md).
// rerun-checks.sh sets it. Unset, the case fails and never skips: a skip would hide a rollback check that didn't run.
const V0332 = process.env.V0332;

describe("a rollback to v0.33.2 reads .10's question records", () => {
	let old: { parseAgyAcpQuestion(record: unknown): unknown };
	beforeAll(async () => {
		if (!V0332) throw new Error("V0332 is not set: run through rerun-checks.sh");
		old = await import(/* @vite-ignore */ `${V0332}/extensions/lib/agy-acp-approval.ts`);
	});

	const base = { piSessionId: "pi", inputEntryId: "u1", acpSessionId: "acp", toolCallId: "call_1" };
	const text = (length: number, char = "t") => char.repeat(length);
	const both = (record: AgyAcpQuestionRecord, label: string) => {
		expect(old.parseAgyAcpQuestion(record), `v0.33.2 reads ${label}`).toBeDefined();
		const parsed = parseAgyAcpQuestion(record);
		expect(parsed, `.10 reads ${label}`).toBeDefined();
		return parsed!;
	};

	it("reads each of the four reasons, and the record of a question that arrived with no turn running", () => {
		for (const reason of ["closed", "turn-stopped", "unsupported"] as const) both({ ...base, questions: ["Q"], reply: "error", reason }, reason);
		both({ ...base, questions: ["Q"], reply: "accept", reason: "answered", answers: { "0": { shown: "2. Red", value: { q1: "2" } } } }, "answered");
		both({ ...base, inputEntryId: null, questions: ["Q"], reply: "error", reason: "turn-stopped" }, "no-turn");
	});

	it("reads an answer that never reached AGY, as an answered record with an error reply", () => {
		const parsed = both({ ...base, questions: ["Q"], reply: "error", reason: "answered", answers: { "0": { shown: "1. A", value: { q: "a" } } } }, "undelivered");
		expect(formatAgyAcpQuestionLines(parsed)[0]).toBe("AGY asked, but your answer didn't reach AGY:");
	});

	it("reads a record built at the bounds: 64 questions of 2048 bytes, 500 picks of 150 bytes and 100 KiB of own text, all cut to 2048 bytes ending in an ellipsis", () => {
		const props: Record<string, unknown> = {
			q0: { type: "array", title: text(2048, "a"), items: { anyOf: Array.from({ length: 500 }, (_, i) => ({ const: `c${i}`, title: `${i}`.padEnd(150, "x") })) } },
			q0_other: { type: "string" },
			q1: { type: "string", title: text(2048, "b"), enum: ["x", "y"] }, q1_other: { type: "string" },
		};
		for (let i = 2; i < 64; i++) props[`q${i}`] = { type: "string", title: text(2048, "c"), enum: ["x"] };
		const parsed = parseAgyQuestionForm({ mode: "form", requestedSchema: { type: "object", properties: props } });
		if (!parsed.ok) throw new Error("parse " + parsed.cause);
		const answers: FormAnswer[] = [
			{ kind: "many", values: Array.from({ length: 500 }, (_, i) => `c${i}`), other: text(100 * 1024, "k") },
			{ kind: "one", value: "y", other: text(100 * 1024, "k") },
			...Array.from({ length: 62 }, () => ({ kind: "one" as const, value: "x" })),
		];
		const record = fitAgyAcpQuestionRecord({ ...base, questions: parsed.form.questions.map((question) => question.text[0]!), reply: "accept", reason: "answered", answers: recordAnswers(parsed.form, answers) });
		both(record, "the bounds record");
		const [first, second] = [(record.answers as any)["0"], (record.answers as any)["1"]];
		for (const cut of [first.shown, first.value.q0_other, second.shown, second.value.q1_other]) {
			expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(2048);
			expect(cut.endsWith("…") || cut.endsWith('…"')).toBe(true);
		}
	});

	it("reads a record that passed 192 KiB only because of its shown lines, once each is dropped and each value kept", () => {
		const props: Record<string, unknown> = {};
		for (let i = 0; i < 64; i++) props[`q${i}`] = { type: "string", title: text(2000, "q"), oneOf: [{ const: "1", title: text(2040, "o") }] };
		const parsed = parseAgyQuestionForm({ mode: "form", requestedSchema: { type: "object", properties: props } });
		if (!parsed.ok) throw new Error("parse " + parsed.cause);
		const raw = { ...base, questions: parsed.form.questions.map((question) => question.text[0]!), reply: "accept" as const, reason: "answered" as const, answers: recordAnswers(parsed.form, Array(64).fill({ kind: "one", value: "1" })) };
		expect(Buffer.byteLength(JSON.stringify(raw)), "the case bites").toBeGreaterThan(192 * 1024);
		const fitted = fitAgyAcpQuestionRecord(raw);
		expect((fitted.answers as any)["0"]).toEqual({ value: { q0: "1" } });
		const lines = formatAgyAcpQuestionLines(both(fitted, "the record without its shown lines"));
		expect(lines.slice(1).every((line) => line.endsWith("→ (too long to show)"))).toBe(true);
	});

	it("reads a closed record whose names pass 192 KiB once JSON doubles their quotes, after each name is cut", () => {
		const props: Record<string, unknown> = {};
		for (let i = 0; i < 64; i++) props[`q${i}`] = { type: "boolean", title: '"'.repeat(4096) };
		const params = { mode: "form", toolCallId: "call_1", requestedSchema: { type: "object", properties: props } };
		const parsed = parseAgyQuestionForm(params);
		if (!parsed.ok) throw new Error("parse " + parsed.cause);
		const raw = { ...extractAgyAcpQuestion(params, { piSessionId: "pi", acpSessionId: "acp", inputEntryId: "u1" }), questions: parsed.form.questions.map((question) => question.text[0]!), reply: "error" as const, reason: "closed" as const };
		expect(old.parseAgyAcpQuestion(raw), "v0.33.2 refuses the record as it was built").toBeUndefined();
		both(fitAgyAcpQuestionRecord(raw), "the record with its names cut");
	});

	it("still reads a record that is over 192 KiB on its values alone as unavailable, on both, which is the one gap the design names", () => {
		const values = Array.from({ length: 1500 }, (_, i) => `${i}`.padEnd(150, "v"));
		const parsed = parseAgyQuestionForm({ mode: "form", requestedSchema: { type: "object", properties: { q: { type: "array", title: "q", items: { enum: values } } } } });
		if (!parsed.ok) throw new Error("parse " + parsed.cause);
		const record = fitAgyAcpQuestionRecord({ ...base, questions: ["q"], reply: "accept", reason: "answered", answers: recordAnswers(parsed.form, [{ kind: "many", values }]) });
		expect(old.parseAgyAcpQuestion(record)).toBeUndefined();
		expect(parseAgyAcpQuestion(record)).toBeUndefined();
	});

	it("draws .3's line for a record saved before .10, which has no reason", () => {
		const parsed = both({ ...base, questions: ["Q"] }, "a .3-era record");
		expect(formatAgyAcpQuestionLines(parsed)).toEqual([ACP_QUESTION_LINE]);
	});
});
