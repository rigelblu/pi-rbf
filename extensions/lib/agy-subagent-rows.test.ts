import { expect, it } from "vitest";
import { AgySubagents, subagentName, subagentShortName } from "./agy-subagent-rows.js";

it("the short name is the role, else the type, on one line", () => {
	expect([{ Role: "File Reader", TypeName: "research" }, { TypeName: "research" }, { Role: " \n ", TypeName: "research" }, { Role: "File\nReader" }, { Role: 5 }, {}, "text", undefined].map(subagentShortName)).toEqual(["File Reader", "research", "research", "File Reader", "Unnamed subagent", "Unnamed subagent", "Unnamed subagent", "Unnamed subagent"]);
	expect(Array.from(subagentShortName({ Role: "é".repeat(100) }))).toHaveLength(60);
});

it("a name nobody can see is no name", () => {
	for (const blank of ["\u200b\u200b", "\u3164", "\u2800 \u2800"]) expect([subagentShortName({ Role: blank }), subagentName({ Role: blank, TypeName: "research" })]).toEqual(["Unnamed subagent", "research"]);
	expect(subagentShortName({ Role: "👩\u200d💻" })).toContain("👩");
});

it("workingNames lists those at work, oldest first, and only them", () => {
	const rows = new AgySubagents(), owner = {}, other = {};
	rows.sent("a", { Role: "One" }, 0, owner, 1);
	rows.sent("b", { Role: "Two" }, 0, owner, 2);
	rows.sent("c", { TypeName: "research" }, 0, other, 1);
	expect(rows.workingNames()).toEqual(["One", "Two", "research"]);
	rows.turnEnded("finished", owner, 1);
	expect(rows.workingNames()).toEqual(["Two", "research"]);
	rows.turnEnded("unreported", owner);
	expect(rows.workingNames()).toEqual(["research"]);
});
