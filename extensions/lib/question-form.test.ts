import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { visibleWidth } from "@earendil-works/pi-tui";
import {
	AGY_FIELD_MAX_BYTES,
	buildChips,
	createAgyQuestionFormComponent,
	createQuestionFormComponent,
	customBlocked,
	QUESTION_BLOCK_MARK,
	renderQuestionFormLines,
	wrapHint,
	type AgyFormConfig,
	type AgyFormResult,
} from "./question-form.ts";

// ─── helpers ─────────────────────────────────────────────────────────────────

const theme: any = { fg: (_: string, text: string) => text, bold: (text: string) => text };
const plain = (lines: string[]) => lines.map((line) => line.replace(/\x1b\[[0-9;]*m/g, ""));

const oneChoice = (over: Partial<AgyFormConfig> = {}): AgyFormConfig => ({ title: "Select Answer (1 of 2)", kind: "one", optionCount: 3, writeIn: true, maxFieldBytes: AGY_FIELD_MAX_BYTES, keyDelayMs: 0, ...over });
const manyChoices = (over: Partial<AgyFormConfig> = {}): AgyFormConfig => oneChoice({ title: "Select Answer (2 of 2)", kind: "many", ...over });

function agyForm(config: AgyFormConfig = oneChoice(), mode = "regular") {
	const done = vi.fn<(result: AgyFormResult) => void>();
	const tui: any = { mode, requestRender: vi.fn() };
	const comp = createAgyQuestionFormComponent(config, tui, theme, done);
	const rows = (width = 80) => plain(comp.render(width));
	const press = (...keys: string[]) => { for (const key of keys) comp.handleInput(key); };
	const type = (text: string) => { for (const ch of text) comp.handleInput(ch); };
	return { comp, done, tui, rows, press, type, text: (width = 80) => rows(width).join("\n").replace(/ +$/gm, "") };
}

// ─── AGY mode: what it draws ─────────────────────────────────────────────────

describe("AGY mode: layout", () => {
	// Cell for cell the form's rows in `rb-drive/projects/v0.x/06_plan-execute/screen-designs/pi-21.10/renders-text` (renders 01 and 05).
	it("draws the one-choice form at 80 columns: chip 1 lit, all chips on one row, the notes field and a hint with Esc at its end", () => {
		expect(agyForm().text(80)).toBe([
			"─ Select Answer (1 of 2) ───────────────────────────────────────────────────────",
			"    1     [ 2 ]   [ 3 ]   [ C. /convo-is-very-best ]   [ W. Write-in ]",
			"",
			"  Add notes to selection: (optional, press Tab or ↓ to type)",
			"",
			"  [1-3, C, W / ←→] select · [Tab/↓] notes · [Enter] answer · [Esc] ask in chat",
			"────────────────────────────────────────────────────────────────────────────────",
		].join("\n"));
	});

	it("draws the one-choice form at 40 columns: the chips wrap as pi-19's do and the hint breaks only between groups", () => {
		expect(agyForm().text(40)).toBe([
			"─ Select Answer (1 of 2) ───────────────",
			"    1     [ 2 ]   [ 3 ]",
			"  [ C. /convo-is-very-best ]",
			"  [ W. Write-in ]",
			"",
			"  Add notes to selection: (optional,",
			"  press Tab or ↓ to type)",
			"",
			"  [1-3, C, W / ←→] select",
			"  [Tab/↓] notes · [Enter] answer",
			"  [Esc] ask in chat",
			"────────────────────────────────────────",
		].join("\n"));
	});

	it("draws the yes/no form: chip 1 lit, no write-in chip, no field, a shorter hint", () => {
		expect(agyForm(oneChoice({ title: "Select Answer", optionCount: 2, writeIn: false })).text(80)).toBe([
			"─ Select Answer ────────────────────────────────────────────────────────────────",
			"    1     [ 2 ]   [ C. /convo-is-very-best ]",
			"",
			"  [1-2, C / ←→] select · [Enter] answer · [Esc] ask in chat",
			"────────────────────────────────────────────────────────────────────────────────",
		].join("\n"));
	});

	it("shows how many AGY requests wait, in the singular and the plural, directly above the hint", () => {
		for (const [count, line] of [[1, "1 more AGY request waiting"], [2, "2 more AGY requests waiting"]] as const) {
			const rows = agyForm(oneChoice({ waiting: () => count })).rows(80);
			const hint = rows.findIndex((row) => row.startsWith("  [1-3, C, W"));
			expect(hint).toBeGreaterThan(0);
			expect(rows[hint - 1].trim()).toBe(line);
		}
		expect(agyForm(oneChoice({ waiting: () => 0 })).text(80)).not.toContain("waiting");
	});

	it("adds Click / to the hint when the mouse is on, as pi-19's form does", () => {
		expect(agyForm(oneChoice(), "fullscreen").text(80)).toContain("[Click / 1-3, C, W / ←→] select · [Tab/↓] notes");
	});

	it("keeps every row inside the width at 80, 40 and 20 columns", () => {
		for (const width of [80, 40, 20]) {
			const form = agyForm();
			for (const key of ["", "2", "w", "\t"]) {
				if (key) form.press(key);
				for (const row of form.comp.render(width)) expect(visibleWidth(row)).toBeLessThanOrEqual(width);
			}
		}
	});
});

// ─── AGY mode: its keys ──────────────────────────────────────────────────────

describe("AGY mode: keys", () => {
	it("opens with chip 1 lit, as pi-19's form does, so Enter picks option 1", () => {
		const form = agyForm();
		expect(form.rows(80)[1]).toMatch(/^ {4}1 {5}\[ 2 \]/);
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "pick", option: 1 }]]);
	});

	it("returns the number picked, counted from 1, with Enter", () => {
		const form = agyForm();
		form.press("2", "\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "pick", option: 2 }]]);
	});

	it("keeps chip 1 lit when Tab opens the field, and returns the typed text as option 1's note", () => {
		const form = agyForm();
		form.press("\t");
		form.type("kiwi");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "pick", option: 1, other: "kiwi" }]]);
	});

	it("lights W with its key, and returns the typed text as the answer with no pick", () => {
		const form = agyForm();
		form.press("w");
		form.type("kiwi");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "other", text: "kiwi" }]]);
	});

	it("renders the write-in field and its hint for W, and the notes field for a number", () => {
		const form = agyForm();
		form.press("w");
		expect(form.text(80)).toContain("Write in your answer:");
		expect(form.text(80)).toContain("(required)");
		form.press("\t");
		expect(form.text(80)).toContain("Write in your answer: (required, press Tab or ↓ to type)");
		form.press("2");
		expect(form.text(80)).toContain("Add notes to selection: (optional, press Tab or ↓ to type)");
		expect(form.text(80)).toContain("[Tab/↓] notes · [Enter] answer");
	});

	it("keeps the number lit when notes are typed, and returns the pick with them", () => {
		const form = agyForm();
		form.press("2", "\t");
		form.type("calmer");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "pick", option: 2, other: "calmer" }]]);
	});

	it("takes text typed under W, then a number, as the number's note", () => {
		const form = agyForm();
		form.press("w");
		form.type("kiwi");
		form.press("\t", "2", "\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "pick", option: 2, other: "kiwi" }]]);
	});

	it("answers nothing on Enter in an empty write-in, and focuses the field instead", () => {
		const form = agyForm();
		form.press("w", "\r");
		expect(form.done).not.toHaveBeenCalled();
		expect(form.text(80)).toContain("[Tab/↑ top] choices · [Enter] answer");
	});

	it("shows the focused field's hint, with Esc on its own row at 80 columns", () => {
		const form = agyForm();
		form.press("w");
		const rows = form.rows(80);
		const at = rows.findIndex((row) => row.startsWith("  [Tab/↑ top]"));
		expect(rows[at].trim()).toBe("[Tab/↑ top] choices · [Enter] answer · [Shift+Enter] / [Ctrl+J] line");
		expect(rows[at + 1].trim()).toBe("[Esc] ask in chat");
	});

	it("returns the challenge with C, with the note when one is typed", () => {
		const bare = agyForm();
		bare.press("c", "\r");
		expect(bare.done.mock.calls).toEqual([[{ kind: "challenge" }]]);
		const noted = agyForm();
		noted.press("c", "\t");
		noted.type("hi there");
		noted.press("\r");
		expect(noted.done.mock.calls).toEqual([[{ kind: "challenge", notes: "hi there" }]]);
	});

	it("clears the field on the first Esc and asks in the chat on the second", () => {
		const form = agyForm();
		form.press("2", "\t");
		form.type("calmer");
		expect(form.text(80)).toContain("[Esc] clear");
		form.press("\x1b");
		expect(form.done).not.toHaveBeenCalled();
		expect(form.text(80)).not.toContain("calmer");
		form.press("\x1b");
		expect(form.done.mock.calls).toEqual([[{ kind: "chat" }]]);
	});

	it("moves the lit chip with the arrow keys, and stops at the first chip", () => {
		const form = agyForm();
		form.press("\x1b[C", "\x1b[C", "\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "pick", option: 3 }]]);
		const first = agyForm();
		first.press("\x1b[D", "\r");
		expect(first.done.mock.calls).toEqual([[{ kind: "pick", option: 1 }]]);
	});

	it("has no write-in chip, no Tab target, and ignores W when the question offers no write-in", () => {
		const form = agyForm(oneChoice({ optionCount: 2, writeIn: false }));
		form.press("w", "\t");
		form.type("x");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "pick", option: 1 }]]);
	});
});

// ─── AGY mode: several choices ───────────────────────────────────────────────

describe("AGY mode: several choices", () => {
	it("draws render 08 at 80 columns: no chat chip, chip 1 lit, and Try again above the chips after Enter on nothing", () => {
		const form = agyForm(manyChoices());
		form.press("\r");
		expect(form.done).not.toHaveBeenCalled();
		expect(form.text(80)).toBe([
			"─ Select Answer (2 of 2) ───────────────────────────────────────────────────────",
			"  Try again: tick at least one with Space, or write in your own",
			"    1     [ 2 ]   [ 3 ]   [ C. /convo-is-very-best ]   [ W. Write-in ]",
			"",
			"  Write in your answer: (press W, Tab or ↓ to type)",
			"",
			"  [1-3, C, W / ←→] select · [Space] tick · [Tab/↓] write in · [Enter] answer",
			"  [Esc] ask in chat",
			"────────────────────────────────────────────────────────────────────────────────",
		].join("\n"));
	});

	it("draws render 02 at 80 and 40 columns: 2 and 3 ticked, 3 lit, kiwi in the field with the focused field's hint", () => {
		const form = agyForm(manyChoices());
		form.press("2", " ", "3", " ", "\t");
		form.type("kiwi");
		expect(form.text(80)).toBe([
			"─ Select Answer (2 of 2) ───────────────────────────────────────────────────────",
			"  [ 1 ]   [ ✓ 2 ]     ✓ 3     [ C. /convo-is-very-best ]   [ W. Write-in ]",
			"",
			"  Write in your answer: kiwi",
			"",
			"  [Tab/↑ top] choices · [Enter] answer · [Shift+Enter] / [Ctrl+J] line",
			"  [Esc] clear",
			"────────────────────────────────────────────────────────────────────────────────",
		].join("\n"));
		expect(form.text(40)).toBe([
			"─ Select Answer (2 of 2) ───────────────",
			"  [ 1 ]   [ ✓ 2 ]     ✓ 3",
			"  [ C. /convo-is-very-best ]",
			"  [ W. Write-in ]",
			"",
			"  Write in your answer: kiwi",
			"",
			"  [Tab/↑ top] choices · [Enter] answer",
			"  [Shift+Enter] / [Ctrl+J] line",
			"  [Esc] clear",
			"────────────────────────────────────────",
		].join("\n"));
	});

	it("opens on chip 1, and Enter on it answers nothing", () => {
		const form = agyForm(manyChoices());
		expect(form.text(80)).not.toContain("Ask me in the chat");
		expect(form.rows(80)[1]).toMatch(/^ {4}1 {5}\[ 2 \]/);
		form.press("\r");
		expect(form.done).not.toHaveBeenCalled();
	});

	it("ticks and unticks the lit number with Space, and reads a tick as ✓ n", () => {
		const form = agyForm(manyChoices());
		form.press("2", " ", "3", " ");
		expect(form.rows(80)[1]).toContain("[ ✓ 2 ]");
		expect(form.rows(80)[1]).toContain("✓ 3");
		form.press("2", " ");
		expect(form.rows(80)[1]).not.toContain("✓ 2");
		expect(form.rows(80)[1]).toContain("2");
	});

	it("returns the ticks in the options' order, whatever order they were ticked in", () => {
		const form = agyForm(manyChoices());
		form.press("3", " ", "1", " ", "\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "many", options: [1, 3] }]]);
	});

	it("answers nothing on Enter with nothing ticked or written, shows Try again until the next Enter, then answers once something is ticked", () => {
		const form = agyForm(manyChoices());
		form.press("\r");
		expect(form.rows(80)[1].trim()).toBe("Try again: tick at least one with Space, or write in your own");
		form.press("2", "l");
		expect(form.rows(80)[1].trim()).toBe("Try again: tick at least one with Space, or write in your own");
		form.press("2", " ", "\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "many", options: [2] }]]);
		expect(form.rows(80).join("\n")).not.toContain("Try again");
	});

	it("clears Try again on the next Enter even when that Enter answers nothing, as when it moves into the field", () => {
		const form = agyForm(manyChoices());
		form.press("\r");
		expect(form.text(80)).toContain("Try again");
		form.press("w", "\t", "\r");
		expect(form.done).not.toHaveBeenCalled();
		expect(form.text(80)).not.toContain("Try again");
	});

	it("draws Try again in the warning color", () => {
		const tagged: any = { fg: (role: string, text: string) => `<${role}>${text}</${role}>`, bold: (text: string) => text };
		const comp = createAgyQuestionFormComponent(manyChoices(), { mode: "regular", requestRender: vi.fn() } as any, tagged, vi.fn());
		comp.handleInput("\r");
		// Wide, because the tags are visible characters here and the form cuts a row at its width.
		expect(comp.render(120)[1]).toContain("<warning>Try again: tick at least one with Space, or write in your own</warning>");
	});

	it("shows the shorter Try again line when the question takes no write-in", () => {
		const form = agyForm(manyChoices({ writeIn: false }));
		form.press("\r");
		expect(form.rows(80)[1].trim()).toBe("Try again: tick at least one with Space");
		expect(form.text(80)).toContain("[1-3, C / ←→] select · [Space] tick · [Enter] answer · [Esc] ask in chat");
	});

	it("wraps the Try again line at 40 columns and keeps every row inside the width", () => {
		const form = agyForm(manyChoices());
		form.press("\r");
		const rows = form.rows(40);
		expect(rows.slice(1, 3).map((row) => row.trim())).toEqual(["Try again: tick at least one with", "Space, or write in your own"]);
		for (const row of form.comp.render(40)) expect(visibleWidth(row)).toBeLessThanOrEqual(40);
	});

	it("keeps every row inside the width with every number ticked and a Try again line, at 80, 40 and 20 columns", () => {
		const form = agyForm(manyChoices({ optionCount: 12 }));
		form.press("\r");
		for (let n = 1; n <= 9; n++) form.press(String(n), " ");
		for (const width of [80, 40, 20]) for (const row of form.comp.render(width)) expect(visibleWidth(row), `${width}: ${row}`).toBeLessThanOrEqual(width);
	});

	it("keeps the lit number as the cursor on Tab: the field stays Write in your answer, and its text goes beside the ticks", () => {
		const form = agyForm(manyChoices());
		form.press("2", " ", "3", " ", "\t");
		expect(form.text(80)).toContain("Write in your answer:");
		expect(form.text(80)).not.toContain("Add notes");
		form.type("kiwi");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "many", options: [2, 3], other: "kiwi" }]]);
	});

	it("returns the text alone, with no ticked option, when only own text is written", () => {
		const form = agyForm(manyChoices());
		form.press("w");
		form.type("kiwi");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "many", options: [], other: "kiwi" }]]);
	});

	it("reads W as a write-in that is not required: no (required) marker, and Enter on its empty field answers with the ticks", () => {
		const form = agyForm(manyChoices());
		form.press("2", " ", "w");
		expect(form.text(80)).not.toContain("(required)");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "many", options: [2] }]]);
	});

	it("moves to the field on Enter on the chips with W lit and the field empty, even with ticks", () => {
		const form = agyForm(manyChoices());
		form.press("2", " ", "w", "\t");
		expect(form.text(80)).toContain("[1-3, C, W / ←→] select");
		form.press("\r");
		expect(form.done).not.toHaveBeenCalled();
		expect(form.text(80)).toContain("[Tab/↑ top] choices");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "many", options: [2] }]]);
	});

	it("types a space into the focused field instead of ticking", () => {
		const form = agyForm(manyChoices());
		form.press("2", "\t");
		form.type("a b");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "many", options: [], other: "a b" }]]);
	});

	it("ticks nothing on C or W, and lets C drop the ticks: its note reads Add notes to selection and the challenge holds no ticks", () => {
		const form = agyForm(manyChoices());
		form.press("2", " ", "3", " ", "c", " ");
		expect(form.rows(80)[1]).toContain("✓ 2");
		expect(form.text(80)).toContain("Add notes to selection: (optional, press Tab or ↓ to type)");
		form.press("\t");
		form.type("hi there");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "challenge", notes: "hi there" }]]);
	});

	it("returns the bare challenge for C and Enter on several choices", () => {
		const form = agyForm(manyChoices());
		form.press("2", " ", "c", "\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "challenge" }]]);
	});

	it("hands the question to the chat on Esc, and clears a written-in field first", () => {
		const form = agyForm(manyChoices());
		form.press("2", " ", "\t");
		form.type("kiwi");
		form.press("\x1b");
		expect(form.done).not.toHaveBeenCalled();
		form.press("\x1b");
		expect(form.done.mock.calls).toEqual([[{ kind: "chat" }]]);
	});

	it("takes Space on a one-choice question as nothing", () => {
		const form = agyForm();
		form.press("2", " ", "\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "pick", option: 2 }]]);
		expect(agyForm().text(80)).not.toContain("[Space] tick");
	});

	describe("a click", () => {
		const event = (p: { x: number; y: number; width: number; height: number }, type: string) => ({ ...p, type, button: "left", screenX: p.x, screenY: p.y, shift: false, alt: false, ctrl: false }) as any;
		const click = (form: ReturnType<typeof agyForm>, label: string) => {
			const lines = form.rows(80);
			const y = lines.findIndex((row, i) => i > 0 && row.includes(label));
			const p = { x: lines[y].indexOf(label), y, width: 80, height: lines.length };
			form.comp.handleMouse!(event(p, "press"));
			form.comp.handleMouse!(event(p, "release"));
			form.comp.handleMouse!(event(p, "click"));
		};

		it("selects a number chip and ticks it, and a second click unticks it", () => {
			const form = agyForm(manyChoices(), "fullscreen");
			click(form, "2");
			expect(form.rows(80)[1]).toContain("✓ 2");
			click(form, "✓ 2");
			expect(form.rows(80)[1]).not.toContain("✓");
		});

		it("lands on the chip it points at when a Try again line sits above the chips", () => {
			const form = agyForm(manyChoices(), "fullscreen");
			form.press("\r");
			expect(form.rows(80)[1]).toContain("Try again");
			click(form, "3");
			expect(form.rows(80)[2]).toContain("✓ 3");
			form.press("\r");
			expect(form.done.mock.calls).toEqual([[{ kind: "many", options: [3] }]]);
		});

		it("selects C and W without ticking them", () => {
			const form = agyForm(manyChoices(), "fullscreen");
			click(form, "C. /convo-is-very-best");
			form.press("\r");
			expect(form.done.mock.calls).toEqual([[{ kind: "challenge" }]]);
		});
	});
});

// ─── AGY mode: keys that must change nothing ─────────────────────────────────

describe("AGY mode: keys and shapes that change nothing", () => {
	it("ticks nothing on Space when C is lit on a several-choice question, so Enter on a number still finds nothing ticked", () => {
		const form = agyForm(manyChoices());
		form.press("c", " ", "1", "\r");
		expect(form.done).not.toHaveBeenCalled();
		expect(form.rows(80)[1]).toContain("Try again");
		expect(form.text(80)).not.toContain("NaN");
	});

	it("takes a paste as nothing on a question with no field, so a pick carries no text", () => {
		const form = agyForm(oneChoice({ optionCount: 2, writeIn: false }));
		form.press("\x1b[200~hello\x1b[201~", "1", "\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "pick", option: 1 }]]);
		const many = agyForm(manyChoices({ writeIn: false }));
		many.press("\x1b[200~hello\x1b[201~", "1", " ", "\r");
		expect(many.done.mock.calls).toEqual([[{ kind: "many", options: [1] }]]);
	});

	it("shows C and W by their letters on a pane too narrow for their labels, and the labels from 28 and 17 columns", () => {
		const text = (width: number) => agyForm().rows(width).join("\n");
		expect(text(28)).toContain("[ C. /convo-is-very-best ]");
		expect(text(27)).toContain("[ C ]");
		expect(text(27)).not.toContain("convo-is-very-best");
		expect(text(17)).toContain("[ W. Write-in ]");
		expect(text(16)).toContain("[ W ]");
		expect(text(16)).not.toContain("Write-in ]");
	});
});

// ─── AGY mode: a typed question ──────────────────────────────────────────────

describe("AGY mode: a typed question", () => {
	const wholeNumber = (text: string) => /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 10;
	const typedConfig = (over: Partial<AgyFormConfig> = {}): AgyFormConfig => ({
		title: "Select Answer", kind: "typed", optionCount: 0, writeIn: false,
		fieldLabel: "Your answer, a whole number from 1 to 10:", retryLabel: "Try again, a whole number from 1 to 10:", check: wholeNumber,
		maxFieldBytes: AGY_FIELD_MAX_BYTES, keyDelayMs: 0, ...over,
	});
	const typed = (over: Partial<AgyFormConfig> = {}) => agyForm(typedConfig(over));
	const rowsOf = (form: ReturnType<typeof agyForm>, width = 80) => form.rows(width).map((row) => row.replace(/ +$/, ""));

	it("draws render 04's shape before anything is typed: the field alone, no chips, and a hint of two groups", () => {
		const rows = rowsOf(typed());
		expect(rows).toHaveLength(5);
		expect(rows[0]).toBe("─ Select Answer ────────────────────────────────────────────────────────────────");
		expect(rows.slice(1)).toEqual([
			"  Your answer, a whole number from 1 to 10:",
			"",
			"  [Enter] answer · [Esc] ask in chat",
			"────────────────────────────────────────────────────────────────────────────────",
		]);
	});

	it("shows the cursor in the field from the start", () => {
		expect(typed().comp.render(80)[1]).toContain("\x1b[7m \x1b[0m");
	});

	it("shows Try again, <phrase>: and the typed text after 11 and Enter, as render 04 draws it, and the hint's Esc reads clear", () => {
		const form = typed();
		form.type("11");
		form.press("\r");
		expect(form.done).not.toHaveBeenCalled();
		expect(rowsOf(form).slice(1)).toEqual([
			"  Try again, a whole number from 1 to 10: 11",
			"",
			"  [Enter] answer · [Esc] clear",
			"────────────────────────────────────────────────────────────────────────────────",
		]);
	});

	it("shows the same retry label on Enter in an empty field, or one of spaces, and keeps the form open", () => {
		const form = typed();
		form.press("\r");
		expect(rowsOf(form)[1]).toBe("  Try again, a whole number from 1 to 10:");
		form.type("   ");
		form.press("\r");
		expect(rowsOf(form)[1]).toBe("  Try again, a whole number from 1 to 10:");
		expect(form.done).not.toHaveBeenCalled();
	});

	it("returns the trimmed text once it fits", () => {
		const form = typed();
		form.type("  7  ");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "typed", text: "7" }]]);
	});

	it("keeps the retry label while the text is edited, and drops it on the Enter that takes the text", () => {
		const form = typed();
		form.type("11");
		form.press("\r");
		form.press("\x7f");
		expect(rowsOf(form)[1]).toBe("  Try again, a whole number from 1 to 10: 1");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "typed", text: "1" }]]);
	});

	it("puts the retry label back after each refused Enter, and the plain one back after the next that passes", () => {
		const form = typed();
		form.type("x");
		form.press("\r");
		form.press("\r");
		expect(rowsOf(form)[1]).toBe("  Try again, a whole number from 1 to 10: x");
		form.press("\x7f", "5", "\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "typed", text: "5" }]]);
	});

	it("takes a plain text with its own labels, and refuses an empty one", () => {
		const form = typed({ fieldLabel: "Your answer:", retryLabel: "Try again, type an answer:", check: () => true });
		expect(rowsOf(form)[1]).toBe("  Your answer:");
		form.press("\r");
		expect(rowsOf(form)[1]).toBe("  Try again, type an answer:");
		form.type("Tuesday");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "typed", text: "Tuesday" }]]);
	});

	it("types c, w, h, l and digits into the field, which has no chips to move", () => {
		const form = typed({ check: () => true });
		form.type("cwhl 2");
		expect(rowsOf(form)[1]).toBe("  Your answer, a whole number from 1 to 10: cwhl 2");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "typed", text: "cwhl 2" }]]);
	});

	it("keeps the focus in the field on Tab and on Up from its first row", () => {
		const form = typed({ check: () => true });
		form.press("\t");
		form.type("a");
		form.press("\x1b[A");
		form.type("b");
		form.press("\t");
		form.type("c");
		expect(rowsOf(form)[1]).toBe("  Your answer, a whole number from 1 to 10: abc");
		expect(form.comp.render(80)[1]).toContain("\x1b[7m");
	});

	it("clears the text on the first Esc and keeps the focus, and asks in the chat on the second", () => {
		const form = typed({ check: () => true });
		form.type("abc");
		form.press("\x1b");
		expect(form.done).not.toHaveBeenCalled();
		expect(rowsOf(form).slice(1, 4)).toEqual(["  Your answer, a whole number from 1 to 10:", "", "  [Enter] answer · [Esc] ask in chat"]);
		form.type("d");
		expect(rowsOf(form)[1]).toBe("  Your answer, a whole number from 1 to 10: d");
		form.press("\x1b", "\x1b");
		expect(form.done.mock.calls).toEqual([[{ kind: "chat" }]]);
	});

	it("takes a line from Shift+Enter or Ctrl+J, and a paste, and hands the whole text to the check", () => {
		const seen: string[] = [];
		const form = typed({ check: (text) => { seen.push(text); return text.length > 5; } });
		form.type("1");
		form.press("\n");
		form.type("2");
		form.press("\r");
		expect(seen).toEqual(["1\n2"]);
		expect(form.done).not.toHaveBeenCalled();
		form.press("\x1b[200~345\n6\x1b[201~", "\r");
		expect(seen.at(-1)).toBe("1\n2345\n6");
		expect(form.done.mock.calls).toEqual([[{ kind: "typed", text: "1\n2345\n6" }]]);
	});

	it("keeps every row inside the width at 80, 40 and 20 columns, the retry label included", () => {
		for (const width of [80, 40, 20]) {
			const form = typed();
			form.type("11");
			for (const key of ["", "\r"]) {
				if (key) form.press(key);
				for (const row of form.comp.render(width)) expect(visibleWidth(row)).toBeLessThanOrEqual(width);
			}
		}
	});

	it("shows how many AGY requests wait, directly above the hint", () => {
		const rows = rowsOf(typed({ waiting: () => 2 }));
		expect(rows.slice(1, 5)).toEqual(["  Your answer, a whole number from 1 to 10:", "", "  2 more AGY requests waiting", "  [Enter] answer · [Esc] ask in chat"]);
	});

	it("draws no cursor, and takes no key, until the quiet second passes, and then focuses the field as it was", () => {
		vi.useFakeTimers();
		try {
			const form = typed({ keyDelayMs: 1000 });
			expect(form.comp.render(80)[1]).not.toContain("\x1b[7m");
			expect(rowsOf(form).slice(1, 4)).toEqual(["  Your answer, a whole number from 1 to 10:", "", "  [Enter] answer · [Esc] ask in chat"]);
			form.type("5");
			form.press("\r");
			expect(form.done).not.toHaveBeenCalled();
			expect(rowsOf(form)[1]).toBe("  Your answer, a whole number from 1 to 10:");
			vi.advanceTimersByTime(1000);
			expect(form.comp.render(80)[1]).toContain("\x1b[7m \x1b[0m");
			form.type("5");
			form.press("\r");
			expect(form.done.mock.calls).toEqual([[{ kind: "typed", text: "5" }]]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("draws a plain-text field with no cursor while unarmed", () => {
		vi.useFakeTimers();
		try {
			const form = typed({ keyDelayMs: 1000, fieldLabel: "Your answer:", retryLabel: "Try again, type an answer:" });
			expect(rowsOf(form)[1]).toBe("  Your answer:");
			expect(form.comp.render(80).join("\n")).not.toContain("\x1b[7m");
		} finally {
			vi.useRealTimers();
		}
	});

	it("takes no clicks, as there are no chips", () => {
		const form = agyForm(typedConfig(), "fullscreen");
		form.comp.render(80);
		const result = form.comp.handleMouse!({ type: "press", button: "left", x: 4, y: 1, width: 80, height: 5, screenX: 4, screenY: 1, shift: false, alt: false, ctrl: false } as any);
		expect(result).toBeUndefined();
		form.type("7");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "typed", text: "7" }]]);
	});
});

// ─── AGY mode: the quiet second ──────────────────────────────────────────────

describe("AGY mode: the quiet second", () => {
	beforeEach(() => { vi.useFakeTimers(); });
	afterEach(() => { vi.useRealTimers(); });
	const quiet = (over: Partial<AgyFormConfig> = {}) => oneChoice({ keyDelayMs: 1000, ...over });
	const chipsRow = (form: ReturnType<typeof agyForm>) => form.rows(80)[1];
	const CHIPS = ["[ 1 ]", "[ 2 ]", "[ 3 ]", "[ C. /convo-is-very-best ]", "[ W. Write-in ]"];
	const event = (p: { x: number; y: number; width: number; height: number }, type: string, button = "left") => ({ ...p, type, button, screenX: p.x, screenY: p.y, shift: false, alt: false, ctrl: false }) as any;
	const at = (form: ReturnType<typeof agyForm>, label: string) => {
		const lines = form.rows(80);
		const y = lines.findIndex((row, i) => i > 0 && row.includes(label));
		return { x: lines[y].indexOf(label), y, width: 80, height: lines.length };
	};
	const click = (form: ReturnType<typeof agyForm>, label: string) => {
		const p = at(form, label);
		return ["press", "release", "click"].map((type) => form.comp.handleMouse!(event(p, type)));
	};

	it("draws every chip with its brackets until the second passes, and the rest of the form as it does after", () => {
		const form = agyForm(quiet());
		const unarmed = form.text(80);
		for (const chip of CHIPS) expect(unarmed).toContain(chip);
		vi.advanceTimersByTime(1000);
		expect(form.text(80)).toBe(unarmed.replace("  [ 1 ]   [ 2 ]", "    1     [ 2 ]"));
	});

	it("drops 2 and Enter before 1000 ms pass, each restarting the second, then lights chip 1 and redraws, and Enter picks option 1", () => {
		const form = agyForm(quiet());
		vi.advanceTimersByTime(999);
		form.press("2");
		vi.advanceTimersByTime(999);
		form.press("\r");
		vi.advanceTimersByTime(999);
		expect(form.done).not.toHaveBeenCalled();
		expect(chipsRow(form)).toContain("[ 1 ]");
		expect(chipsRow(form)).toContain("[ 2 ]");
		form.tui.requestRender.mockClear();
		vi.advanceTimersByTime(1);
		expect(form.tui.requestRender).toHaveBeenCalledTimes(1);
		expect(chipsRow(form)).not.toContain("[ 1 ]");
		expect(chipsRow(form)).toMatch(/^ {4}1 {5}\[ 2 \]/);
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "pick", option: 1 }]]);
	});

	it("takes Enter after the second as a pick of option 1 on a single-choice question, and the Enter inside it as nothing", () => {
		const form = agyForm(quiet());
		form.press("\r");
		expect(form.done).not.toHaveBeenCalled();
		vi.advanceTimersByTime(999);
		form.press("\r");
		expect(form.done).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1000);
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "pick", option: 1 }]]);
		const yesNo = agyForm(quiet({ optionCount: 2, writeIn: false }));
		vi.advanceTimersByTime(1000);
		yesNo.press("\r");
		expect(yesNo.done.mock.calls, "a yes/no question opens on its first option too").toEqual([[{ kind: "pick", option: 1 }]]);
	});

	it("takes 2 then Enter as a pick once the second has passed", () => {
		const form = agyForm(quiet());
		vi.advanceTimersByTime(1000);
		form.press("2", "\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "pick", option: 2 }]]);
	});

	it("takes Tab, kiwi, Enter from chip 1 as option 1's note once the second has passed", () => {
		const form = agyForm(quiet());
		vi.advanceTimersByTime(1000);
		form.press("\t");
		form.type("kiwi");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "pick", option: 1, other: "kiwi" }]]);
	});

	it("drops a typed sentence whole when each key comes inside the second, whatever the keys would have meant", () => {
		const form = agyForm(quiet());
		for (const key of "c w 2 h l\t\r\x1b") { form.press(key); vi.advanceTimersByTime(200); }
		expect(form.done).not.toHaveBeenCalled();
		vi.advanceTimersByTime(799);
		expect(chipsRow(form)).toContain("[ 1 ]");
		vi.advanceTimersByTime(1);
		expect(chipsRow(form)).not.toContain("[ 1 ]");
		form.press("\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "pick", option: 1 }]]);
	});

	it("arms a several-choice question with its first chip lit", () => {
		const form = agyForm(manyChoices({ keyDelayMs: 1000 }));
		expect(chipsRow(form)).toContain("[ 1 ]");
		expect(form.text(80)).not.toContain("Ask me in the chat");
		form.press("1", "\r");
		expect(form.done).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1000);
		expect(chipsRow(form)).not.toContain("[ 1 ]");
		form.press("\r");
		expect(form.rows(80)[1]).toContain("Try again");
	});

	describe("the mouse", () => {
		it("drops a click and restarts the second, so the chip it pointed at is neither ticked nor lit", () => {
			const form = agyForm(manyChoices({ keyDelayMs: 1000 }), "fullscreen");
			vi.advanceTimersByTime(600);
			expect(click(form, "[ 2 ]")).toEqual([{ handled: true, render: false }, { handled: true, render: false }, { handled: true, render: false }]);
			vi.advanceTimersByTime(999);
			expect(chipsRow(form)).toContain("[ 1 ]");
			vi.advanceTimersByTime(1);
			expect(chipsRow(form)).not.toContain("[ 1 ]");
			expect(form.text(80)).not.toContain("✓");
			form.press("\r");
			expect(form.rows(80)[1]).toContain("Try again");
		});

		it("takes a click once the second has passed", () => {
			const form = agyForm(manyChoices({ keyDelayMs: 1000 }), "fullscreen");
			vi.advanceTimersByTime(1000);
			click(form, "[ 2 ]");
			expect(form.text(80)).toContain("✓ 2");
		});

		it("does not restart the second for a pointer move", () => {
			const form = agyForm(quiet(), "fullscreen");
			vi.advanceTimersByTime(600);
			expect(form.comp.handleMouse!(event(at(form, "[ 2 ]"), "move", "none"))).toBeUndefined();
			vi.advanceTimersByTime(399);
			expect(chipsRow(form)).toContain("[ 1 ]");
			vi.advanceTimersByTime(1);
			expect(chipsRow(form)).not.toContain("[ 1 ]");
		});

		it("restarts the second for a wheel turn, and leaves the turn to Pi", () => {
			const form = agyForm(quiet(), "fullscreen");
			vi.advanceTimersByTime(600);
			expect(form.comp.handleMouse!({ ...event(at(form, "[ 2 ]"), "wheel", "none"), wheelDelta: 3 })).toBeUndefined();
			vi.advanceTimersByTime(999);
			expect(chipsRow(form)).toContain("[ 1 ]");
			vi.advanceTimersByTime(1);
			expect(chipsRow(form)).not.toContain("[ 1 ]");
		});
	});

	it("leaves no timer behind when it is disposed while unarmed, and when it finishes", () => {
		const form = agyForm(quiet());
		expect(vi.getTimerCount()).toBe(1);
		form.comp.dispose();
		expect(vi.getTimerCount()).toBe(0);
		vi.advanceTimersByTime(5000);
		expect(form.tui.requestRender).not.toHaveBeenCalled();
	});

	it("takes keys at once, with no timer and chip lit in its first render, when keyDelayMs is 0", () => {
		const form = agyForm(oneChoice({ keyDelayMs: 0 }));
		expect(vi.getTimerCount()).toBe(0);
		expect(chipsRow(form)).not.toContain("[ 1 ]");
		form.press("2", "\r");
		expect(form.done.mock.calls).toEqual([[{ kind: "pick", option: 2 }]]);
	});

	it("gives pi-19's own form no quiet second: no timer, chip 1 lit in its first render, keys taken at once", () => {
		const done = vi.fn();
		const tui: any = { mode: "regular", requestRender: vi.fn() };
		const comp = createQuestionFormComponent([{ index: 0, label: "Fast", fullText: "1. Fast" }, { index: 1, label: "Slow", fullText: "2. Slow" }], tui, theme, done);
		expect(vi.getTimerCount()).toBe(0);
		expect(plain(comp.render(80))[1]).not.toContain("[ 1 ]");
		comp.handleInput("\r");
		expect(done.mock.calls).toEqual([["1. Fast"]]);
	});
});

// ─── AGY mode: the field's size ──────────────────────────────────────────────

describe("AGY mode: the field's size", () => {
	const json = (text: string) => Buffer.byteLength(JSON.stringify(text));
	const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;

	it("cuts a paste of 20 KiB at 16 KiB of JSON, with no new copy", () => {
		const form = agyForm(oneChoice());
		form.press("w", paste("a".repeat(20 * 1024)), "\r");
		const { other } = form.done.mock.calls[0]![0] as { kind: "other"; text: string } & { other?: string };
		const text = (form.done.mock.calls[0]![0] as { text: string }).text;
		expect(json(text)).toBe(AGY_FIELD_MAX_BYTES);
		expect(text).toHaveLength(AGY_FIELD_MAX_BYTES - 2);
		expect(other).toBeUndefined();
	});

	it("counts the JSON encoding, not the characters: a lone surrogate costs 6 bytes, a quote and a line break 2, an é 2", () => {
		for (const [unit, cost] of [["\ud800", 6], ['"', 2], ["é", 2]] as const) {
			const form = agyForm(oneChoice());
			form.press("w", paste(unit.repeat(10000)), "\t", "2", "\r");
			const { other } = form.done.mock.calls[0]![0] as { other: string };
			expect(other.length, JSON.stringify(unit)).toBe(Math.floor((AGY_FIELD_MAX_BYTES - 2) / cost));
			expect(json(other)).toBeLessThanOrEqual(AGY_FIELD_MAX_BYTES);
		}
		const lines = agyForm(oneChoice());
		lines.press("w", paste("ab\n".repeat(10000)), "\t", "2", "\r");
		const { other } = lines.done.mock.calls[0]![0] as { other: string };
		expect(json(other)).toBeLessThanOrEqual(AGY_FIELD_MAX_BYTES);
		expect(json(other)).toBeGreaterThan(AGY_FIELD_MAX_BYTES - 5);
	});

	it("takes no more typed characters, Shift+Enter or later pastes once the field is full, and takes them again after a delete", () => {
		const form = agyForm(oneChoice());
		form.press("w", paste("a".repeat(AGY_FIELD_MAX_BYTES - 2)));
		form.type("bcd");
		form.press("\n", paste("zzz"), "\x7f", "x", "\r");
		const { text } = form.done.mock.calls[0]![0] as { text: string };
		expect(text).toBe("a".repeat(AGY_FIELD_MAX_BYTES - 3) + "x");
	});

	it("cuts a yank at the room left, not at the whole killed text", () => {
		const form = agyForm(oneChoice());
		form.press("w", paste("a".repeat(AGY_FIELD_MAX_BYTES - 2)), "\x15");
		form.press(paste("b".repeat(AGY_FIELD_MAX_BYTES - 12)), "\x19", "\r");
		const { text } = form.done.mock.calls[0]![0] as { text: string };
		expect(text).toBe("b".repeat(AGY_FIELD_MAX_BYTES - 12) + "a".repeat(10));
	});

	it("caps the field of a several-choice question the same", () => {
		const form = agyForm(manyChoices());
		form.press("w", paste("a".repeat(20 * 1024)), "\t", "2", " ", "\r");
		const result = form.done.mock.calls[0]![0] as { kind: "many"; other: string };
		expect(json(result.other)).toBe(AGY_FIELD_MAX_BYTES);
	});

	it("leaves pi-19's own form uncapped", () => {
		const done = vi.fn();
		const options = [{ index: 0, label: "1", fullText: "One" }];
		const comp = createQuestionFormComponent(options, { mode: "regular", requestRender: vi.fn() } as any, theme, done);
		comp.handleInput("w");
		comp.handleInput(paste("a".repeat(40 * 1024)));
		comp.handleInput("\r");
		expect(done.mock.calls[0]![0]).toHaveLength(40 * 1024);
	});
});

// ─── shared fixes, in pi-19's own form too ──────────────────────────────────

describe("the shared layout rules", () => {
	const options = Array.from({ length: 3 }, (_, i) => ({ index: i, label: String(i + 1), fullText: `Option ${i + 1}` }));
	const codex = (width: number) => plain(renderQuestionFormLines({ chips: buildChips(options), selectedChipIndex: 0, focus: "options", notesText: "", notesCursorPos: 0, theme }, width, true));

	it("wraps pi-19's hint between its key groups, so [Esc] dismiss stays whole on the second row at 80 columns", () => {
		const rows = codex(80).map((row) => row.trimEnd());
		const at = rows.findIndex((row) => row.startsWith("  [Click / 1-3"));
		expect(rows[at]).toBe("  [Click / 1-3, C, W / ←→] select · [Tab/↓] notes · [Enter] submit");
		expect(rows[at + 1]).toBe("  [Esc] dismiss");
	});

	it("leaves no key group split across two rows at 40 columns", () => {
		const rows = codex(40).map((row) => row.trim());
		const at = rows.findIndex((row) => row.startsWith("[Click"));
		expect(rows.slice(at, at + 3)).toEqual(["[Click / 1-3, C, W / ←→] select", "[Tab/↓] notes · [Enter] submit", "[Esc] dismiss"]);
	});

	it("keeps pi-19's chips on one row when everything fits on it", () => {
		const rows = codex(120).map((row) => row.trim());
		expect(rows[1]).toBe("1     [ 2 ]   [ 3 ]   [ C. /convo-is-very-best ]   [ W. Write-in ]");
	});

	it("wraps a hint between groups, and a group wider than the limit at its spaces", () => {
		expect(wrapHint("[a] one · [b] two · [c] three", 20)).toEqual(["[a] one · [b] two", "[c] three"]);
		expect(wrapHint("[Click / 1-3, C, W / ←→] select", 12)).toEqual(["[Click /", "1-3, C, W /", "←→] select"]);
		expect(wrapHint("[a] one", 80)).toEqual(["[a] one"]);
	});

	it("starts C's row in pi-19's form too, when the chips need two rows and the numbers fit on one", () => {
		const six = Array.from({ length: 6 }, (_, i) => ({ index: i, label: String(i + 1), fullText: `Option ${i + 1}` }));
		const form = createQuestionFormComponent(six, { mode: "fullscreen", requestRender: vi.fn() } as any, theme, vi.fn());
		expect(plain(form.render(80)).slice(1, 3).map((row) => row.trim())).toEqual(["1     [ 2 ]   [ 3 ]   [ 4 ]   [ 5 ]   [ 6 ]", "[ C. /convo-is-very-best ]   [ W. Write-in ]"]);
	});
});

// ─── the waiting signal ──────────────────────────────────────────────────────

describe("customBlocked", () => {
	it("passes the factory and the blocked option to ctx.ui.custom, and returns what it resolves", async () => {
		const custom = vi.fn(async () => "picked");
		const factory = vi.fn() as any;
		const result = await customBlocked<string>({ custom } as any, factory, { kind: "question", message: "Select Answer" });
		expect(result).toBe("picked");
		expect(custom).toHaveBeenCalledWith(factory, { blocked: { kind: "question", message: "Select Answer" } });
	});

	it("names the mark pi-19 reads", () => {
		expect(QUESTION_BLOCK_MARK).toBe("<!-- pi-question-block -->");
	});
});
