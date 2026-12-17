import { describe, expect, it } from "vitest";
import { visibleWidth } from "@earendil-works/pi-tui";
import { AgySubagents, SUBAGENTS_EMPTY, SUBAGENTS_HEADER, SUBAGENTS_NO_TASK, SUBAGENTS_TRUNCATED, hostPointer, subagentName, subagentTask } from "./agy-subagents.js";

const owner = {};
const at = (h: number, m: number, s: number) => new Date(2026, 11, 17, h, m, s).getTime();

describe("pi-21.9 name rule", () => {
	it("reads Role (TypeName), the one that exists, the one when both are the same, else Unnamed subagent", () => {
		expect(subagentName({ Role: "File Reader", TypeName: "research" })).toBe("File Reader (research)");
		expect(subagentName({ Role: "File Reader" })).toBe("File Reader");
		expect(subagentName({ TypeName: "research" })).toBe("research");
		expect(subagentName({ Role: "x", TypeName: "x" })).toBe("x");
		for (const raw of [{}, undefined, null, "File Reader", ["Role"], 7, { Role: "", TypeName: "  " }, { Role: 5 }, { Role: "\x1b[2J" }]) expect(subagentName(raw), JSON.stringify(raw)).toBe("Unnamed subagent");
		expect(subagentName({ Role: 5, TypeName: "research" })).toBe("research");
	});

	it("strips terminal control sequences and makes the name one line", () => {
		const name = subagentName({ Role: "A\x1b]0;pwned\x07B\x1b[2JC\nD\x9b31mE", TypeName: "t\u202ex" });
		expect(name).not.toMatch(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202e]/);
		expect(name).not.toContain("\n");
		expect(name).not.toContain("pwned");
		expect(name).toBe("ABC DE (tx)");
	});

	it("cuts a name past 60 characters to 60, ending with an ellipsis", () => {
		const name = subagentName({ Role: "r".repeat(200) });
		expect(Array.from(name)).toHaveLength(60);
		expect(name.endsWith("…")).toBe(true);
		expect(subagentName({ Role: "r".repeat(60) })).toBe("r".repeat(60));
		const both = subagentName({ Role: "a".repeat(100), TypeName: "b".repeat(100) });
		expect(both).toBe(`${"a".repeat(59)}… (${"b".repeat(59)}…)`);
	});

	it("keeps the task whole to 2,000 characters, cuts the rest with an ellipsis, and says when there is none", () => {
		expect(subagentTask({ Prompt: "p".repeat(3000) })).toBe("p".repeat(1999) + "…");
		expect(Array.from(subagentTask({ Prompt: "p".repeat(3000) }))).toHaveLength(2000);
		expect(subagentTask({ Prompt: "p".repeat(2000) })).toBe("p".repeat(2000));
		for (const raw of [{}, undefined, null, { Prompt: 5 }, { Prompt: "  \n " }, "Prompt"]) expect(subagentTask(raw), JSON.stringify(raw)).toBe(SUBAGENTS_NO_TASK);
		expect(subagentTask({ Prompt: "run\x1b]0;x\x07 it\x1b[2J" })).toBe("run it");
	});

	it("names the subagent in the list from the same rule, and never shows an escape", () => {
		const list = new AgySubagents();
		list.sent("a", { Role: "Evil\x1b]0;pwned\x07", TypeName: "research", Prompt: "do\x1b[2J it" }, at(21, 47, 3), owner, 0);
		const text = list.lines(80).join("\n");
		expect(text).not.toMatch(/\x1b/);
		expect(text).toContain("1. Evil (research) · Working");
		expect(text).toContain("   do it");
	});

	it("indents every wrapped line of a task by three columns, and no line is wider than the list", () => {
		const list = new AgySubagents();
		list.sent("a", { Role: "File Reader", Prompt: "Read the file code.txt and report the code word in it, then read package.json and report the version field too." }, at(21, 47, 3), owner, 0);
		const lines = list.lines(30), task = lines.slice(lines.findIndex(l => l.startsWith("   Sent ")) + 1);
		expect(task.length).toBeGreaterThan(2);
		for (const line of task) expect(line).toMatch(/^ {3}\S/);
		for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(30);
	});
});

describe("pi-21.9 lifecycle", () => {
	it("starts working, counts once per id, and drops a failed call", () => {
		const list = new AgySubagents();
		expect(list.size).toBe(0);
		list.sent("a", { Role: "File Reader", TypeName: "research" }, at(21, 47, 3), owner, 0);
		expect(list.working()).toBe(1);
		list.sent("a", { Role: "Other" }, at(21, 47, 4), owner, 0);
		expect(list.size, "the same id makes one row").toBe(1);
		expect(list.lines(80).join("\n")).toContain("File Reader (research)");
		list.sent("b", {}, at(21, 47, 5), owner, 0);
		expect(list.working()).toBe(2);
		list.failed("b");
		expect(list.size).toBe(1);
		expect(list.working()).toBe(1);
		list.failed("nope");
		expect(list.size).toBe(1);
	});

	it.each([["finished", "Finished"], ["stopped", "Stopped"], ["unreported", "Not reported"]] as const)("a turn ending %s settles every working row of its owner, once", (how, word) => {
		const list = new AgySubagents();
		list.sent("a", { Role: "A" }, at(1, 0, 0), owner, 0);
		list.sent("b", { Role: "B" }, at(1, 0, 1), owner, 0);
		expect(list.turnEnded(how, owner)).toBe(true);
		expect(list.working()).toBe(0);
		expect(list.lines(80).filter(l => /^\d+\. /.test(l))).toEqual([`2. B · ${word}`, `1. A · ${word}`]);
		for (const later of ["finished", "stopped", "unreported"] as const) expect(list.turnEnded(later, owner), "a settled row never changes").toBe(false);
		expect(list.lines(80).join("\n")).toContain(`1. A · ${word}`);
	});

	it("settles only the rows of the owner whose turn ended", () => {
		const list = new AgySubagents(), other = {};
		list.sent("a", { Role: "Old" }, at(1, 0, 0), other, 0);
		list.sent("b", { Role: "New" }, at(1, 0, 1), owner, 0);
		list.turnEnded("stopped", other);
		expect(list.working()).toBe(1);
		expect(list.lines(80).join("\n")).toMatch(/2\. New · Working[\s\S]*1\. Old · Stopped/);
	});

	it("lists newest first, numbered up from the oldest, with the sent time and the task", () => {
		const list = new AgySubagents();
		list.sent("a", { Role: "File Reader", TypeName: "research", Prompt: "Read extensions/README.md and report its first heading." }, at(21, 47, 3), owner, 0);
		list.sent("b", { Role: "Version Checker", TypeName: "research", Prompt: "Read package.json and report the version field." }, at(21, 47, 4), owner, 0);
		expect(list.lines(80)).toEqual([
			SUBAGENTS_HEADER,
			"2. Version Checker (research) · Working",
			"   Sent 21:47:04",
			"   Read package.json and report the version field.",
			"1. File Reader (research) · Working",
			"   Sent 21:47:03",
			"   Read extensions/README.md and report its first heading.",
		]);
	});

	it("says so when there are none", () => {
		expect(new AgySubagents().lines(80)).toEqual([SUBAGENTS_HEADER, SUBAGENTS_EMPTY]);
	});

	it("keeps 128 rows: the 129th drops the first, and the notice is the last line", () => {
		const list = new AgySubagents();
		for (let i = 0; i < 129; i++) list.sent(`id${i}`, { Role: `R${i}` }, at(1, 0, 0), owner, 0);
		expect(list.size).toBe(128);
		const lines = list.lines(80);
		expect(lines.at(-1)).toBe(SUBAGENTS_TRUNCATED);
		expect(lines.join("\n")).not.toContain("R0 ·");
		expect(lines.join("\n")).toContain("128. R128 · Working");
		expect(lines.join("\n")).toContain("1. R1 · Working");
		list.clear();
		expect(list.size).toBe(0);
		expect(list.lines(80)).toEqual([SUBAGENTS_HEADER, SUBAGENTS_EMPTY]);
	});

	it("wraps long rows to the width and asks for one redraw per change", () => {
		const list = new AgySubagents();
		let redraws = 0;
		const off = list.onChange(() => { redraws++; });
		list.sent("a", { Role: "File Reader", Prompt: "word ".repeat(40) }, at(1, 0, 0), owner, 0);
		expect(redraws).toBe(1);
		list.sent("a", {}, at(1, 0, 1), owner, 0);
		expect(redraws, "a repeat changes nothing").toBe(1);
		for (const line of list.lines(30)) expect(Array.from(line).length).toBeLessThanOrEqual(30);
		list.turnEnded("finished", owner);
		list.turnEnded("finished", owner);
		expect(redraws, "a settle is one change, and a second finds nothing to settle").toBe(2);
		off();
		list.clear();
		expect(redraws).toBe(2);
	});
});

describe("pi-21.9 settled rows", () => {
	it("a late failed update for a call whose row already settled removes nothing", () => {
		const list = new AgySubagents(), seen: number[] = [];
		list.sent("a", { Role: "A" }, at(21, 47, 3), owner, 0);
		list.turnEnded("finished", owner);
		list.onChange(() => seen.push(list.size));
		list.failed("a");
		expect(list.size).toBe(1);
		expect(list.lines(80).join("\n")).toContain("1. A · Finished");
		expect(seen).toEqual([]);
	});
});

describe("pi-21.9 turn-bound settles", () => {
	it("a turn's reply settles the rows sent in that turn and the ones before it, and leaves a later turn's rows working", () => {
		const list = new AgySubagents();
		list.sent("a", { Role: "A" }, at(21, 47, 3), owner, 0);
		list.sent("b", { Role: "B" }, at(21, 47, 4), owner, 1);
		list.sent("c", { Role: "C" }, at(21, 47, 5), owner, 2);
		list.turnEnded("finished", owner, 1);
		expect(list.lines(80).filter(l => /^\d+\. /.test(l))).toEqual(["3. C · Working", "2. B · Finished", "1. A · Finished"]);
	});

	it("a settle with no turn bound, a prompt's or a wake's result or a retire, settles every working row of the owner", () => {
		const list = new AgySubagents();
		list.sent("a", { Role: "A" }, at(21, 47, 3), owner, 0);
		list.sent("b", { Role: "B" }, at(21, 47, 4), owner, 5);
		list.turnEnded("stopped", owner);
		expect(list.working()).toBe(0);
	});
});

describe("pi-21.9 unknown shape", () => {
	it.each([null, "text", ["Role"], 7, { Role: 5 }, { Other: "x" }, { Role: { a: 1 }, TypeName: ["b"] }])("makes a row, without throwing, from rawInput %j", raw => {
		const list = new AgySubagents();
		expect(() => list.sent("a", raw, at(1, 0, 0), owner, 0)).not.toThrow();
		expect(list.lines(80).join("\n")).toContain("1. Unnamed subagent · Working");
	});

	it("takes the TypeName when only that one is a string", () => {
		const list = new AgySubagents();
		list.sent("a", { Role: 5, TypeName: "research" }, at(1, 0, 0), owner, 0);
		expect(list.lines(80).join("\n")).toContain("1. research · Working");
	});

	it("a listener that throws does not stop the change", () => {
		const list = new AgySubagents();
		list.onChange(() => { throw new Error("boom"); });
		expect(() => list.sent("a", {}, at(1, 0, 0), owner, 0)).not.toThrow();
		expect(list.size).toBe(1);
	});
});

describe("pi-21.9 pointer", () => {
	const case_ = (env: NodeJS.ProcessEnv, tty: boolean) => { const out: string[] = []; const point = hostPointer(env, tty, d => out.push(d)); point(true); point(true); point(false); return out; };
	it("sets the hand pointer on Ghostty, cmux and Kitty, once per change, and nothing elsewhere", () => {
		expect(case_({ TERM_PROGRAM: "ghostty" }, true)).toEqual(["\x1b]22;pointer\x1b\\", "\x1b]22;text\x1b\\"]);
		expect(case_({ TERM_PROGRAM: "cmux" }, true)).toHaveLength(2);
		expect(case_({ KITTY_WINDOW_ID: "1" }, true)).toHaveLength(2);
		expect(case_({ TERM_PROGRAM: "ghostty", TMUX: "x" }, true)).toEqual([]);
		expect(case_({ TERM_PROGRAM: "ghostty" }, false)).toEqual([]);
		expect(case_({ TERM_PROGRAM: "Apple_Terminal" }, true)).toEqual([]);
	});
});
