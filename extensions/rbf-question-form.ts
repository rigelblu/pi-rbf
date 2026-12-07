import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import type { TUI } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { challengeText, createQuestionFormComponent, customBlocked, observeTerminalPointer, QUESTION_BLOCK_MARK, type NormalizedOption } from "./lib/question-form.js";

export {
	buildChips,
	buildSubmissionText,
	buildVisualLines,
	createQuestionFormComponent,
	FormKillRing,
	FormUndoStack,
	getActiveTheme,
	renderActiveChip,
	renderQuestionFormLines,
	styleBorder,
	wordWrapLine,
} from "./lib/question-form.js";
export type { FormVisualLine, NormalizedOption, QuestionChip, QuestionFormState, TextChunk } from "./lib/question-form.js";

// ─── Text detection heuristic ────────────────────────────────────────────────

/**
 * Extract numbered option lines from the tail of an assistant message.
 * Returns the option lines if a question pattern is detected, or null.
 *
 * Patterns detected:
 * 1. `Recommendation:` or `User Need Framing:` followed by a numbered list
 * 2. A line ending in `?` immediately preceding a numbered list
 * 3. Any numbered item containing `← recommended` or `(recommended)`
 *
 * Regular tutorial numbered lists do NOT trigger the form.
 */
export function detectQuestionOptions(text: string): string[] | null {
	const lines = text.split("\n");

	// Find all numbered list items (consecutive block at the end of the message)
	const numberedPattern = /^\s*(\d+)\.\s+(.+)/;
	let lastNumberedEnd = -1;
	let firstNumberedStart = -1;

	// Scan backward from end to find the last consecutive block of numbered items
	for (let i = lines.length - 1; i >= 0; i--) {
		const trimmed = lines[i].trim();
		if (trimmed === "") continue; // skip trailing blank lines
		if (numberedPattern.test(trimmed)) {
			if (lastNumberedEnd === -1) lastNumberedEnd = i;
			firstNumberedStart = i;
		} else {
			if (lastNumberedEnd !== -1) break; // we've left the numbered block
		}
	}

	if (lastNumberedEnd === -1 || firstNumberedStart === -1) return null;

	// Pi's own part for an AGY question ends in the mark: its list was answered in AGY's form, so it is no question for this one.
	if (lines.slice(lastNumberedEnd + 1).includes(QUESTION_BLOCK_MARK)) return null;

	// Extract the numbered items
	const numberedItems: string[] = [];
	for (let i = firstNumberedStart; i <= lastNumberedEnd; i++) {
		const match = lines[i].match(numberedPattern);
		if (match) numberedItems.push(lines[i].trim());
	}

	if (numberedItems.length < 2) return null;

	// Check for question context patterns
	const textBefore = lines.slice(0, firstNumberedStart).join("\n");

	// Pattern 1: Recommendation: or User Need Framing:
	if (/Recommendation:/i.test(textBefore) || /User Need Framing:/i.test(textBefore)) {
		return numberedItems;
	}

	// Pattern 2: A line ending in ? immediately preceding the numbered list
	for (let i = firstNumberedStart - 1; i >= 0; i--) {
		const trimmed = lines[i].trim();
		if (trimmed === "") continue;
		if (trimmed.endsWith("?")) return numberedItems;
		break; // first non-empty line before numbered list doesn't end with ?
	}

	// Pattern 3: Any numbered item with ← recommended or (recommended)
	const recommendedPattern = /←\s*recommended|\(recommended\)/i;
	for (const item of numberedItems) {
		if (recommendedPattern.test(item)) return numberedItems;
	}

	return null;
}

/**
 * Parse a numbered option line into a NormalizedOption.
 */
export function parseNumberedOption(line: string, index: number): NormalizedOption {
	const match = line.match(/^\s*\d+\.\s+(.*)/);
	const label = match ? match[1] : line;
	return {
		index,
		label,
		description: undefined,
		fullText: line.trim(),
	};
}

// ─── Tool schema ─────────────────────────────────────────────────────────────

const OptionObjectSchema = Type.Object({
	label: Type.String({ description: "Display label for the option" }),
	description: Type.Optional(Type.String({ description: "Optional description shown below label" })),
});

const OptionSchema = Type.Union([
	Type.String({ description: "Simple option text" }),
	OptionObjectSchema,
]);

const QuestionParams = Type.Object({
	question: Type.String({ description: "The question to ask the user" }),
	options: Type.Array(OptionSchema, { description: "Options for the user to choose from" }),
});

/**
 * Normalize a tool option into a NormalizedOption.
 */
export function normalizeToolOption(raw: string | { label: string; description?: string }, index: number): NormalizedOption {
	if (typeof raw === "string") {
		return {
			index,
			label: raw,
			description: undefined,
			fullText: `${index + 1}. ${raw}`,
		};
	}
	return {
		index,
		label: raw.label,
		description: raw.description,
		fullText: `${index + 1}. ${raw.label}`,
	};
}
// ─── Extension entry point ──────────────────────────────────────────────────

export default function rbfQuestionForm(pi: ExtensionAPI): void {
	let lastAssistantText = "";
	let pendingToolOptions: NormalizedOption[] | null = null;
	let lastDetectedOptions: NormalizedOption[] | null = null;
	let isFormOpen = false;

	/**
	 * Open the question form replacing the input box via ctx.ui.custom().
	 */
	async function openQuestionForm(options: NormalizedOption[], ctx: ExtensionContext): Promise<void> {
		if (isFormOpen || options.length === 0) return;
		if (ctx.mode !== "tui") return;

		// Cache for accidental ESC recovery
		lastDetectedOptions = options;
		isFormOpen = true;

		try {
			const customFn = (ctx.ui as any).custom;
			if (typeof customFn === "function") {
				const result = await customBlocked<string | null>(ctx.ui, (tui: TUI, theme: Theme, kb: any, done: (res: string | null) => void) => {
					return createQuestionFormComponent(options, tui, theme, done, kb, observeTerminalPointer);
				}, { kind: "question", message: "Select Answer" });

				if (result) {
					// `C` goes through Pi's skill expansion, so the model gets the skill's steps, not the bare command. A pick or a write-in goes as typed.
					if (result === challengeText() || result.startsWith(`${challengeText()} `)) pi.sendUserMessage(result, { expandPromptTemplates: true });
					else pi.sendUserMessage(result);
				}
			}
		} finally {
			isFormOpen = false;
		}
	}

	// ─── Event handlers ──────────────────────────────────────────────────────

	pi.on("agent_end", async (event, _ctx) => {
		lastAssistantText = "";
		if (!event.messages) return;

		for (let i = event.messages.length - 1; i >= 0; i--) {
			const msg = event.messages[i] as any;
			if (msg.role === "assistant") {
				if (typeof msg.content === "string") {
					lastAssistantText = msg.content;
				} else if (Array.isArray(msg.content)) {
					lastAssistantText = msg.content
						.filter((block: any) => block.type === "text")
						.map((block: any) => block.text)
						.join("\n");
				}
				break;
			}
		}
		// AGY asked a newer question than the saved list's, so Ctrl+Q and /answer-question must not bring back an older one.
		if (lastAssistantText.split("\n").includes(QUESTION_BLOCK_MARK)) lastDetectedOptions = null;
	});

	pi.on("agent_settled", async (_event, ctx) => {
		// Priority 1: tool-provided options
		if (pendingToolOptions) {
			const options = pendingToolOptions;
			pendingToolOptions = null;
			await openQuestionForm(options, ctx);
			return;
		}

		// Priority 2: text detection heuristic
		if (lastAssistantText) {
			const detectedLines = detectQuestionOptions(lastAssistantText);
			if (detectedLines) {
				const options = detectedLines.map((line, i) => parseNumberedOption(line, i));
				await openQuestionForm(options, ctx);
			}
		}
	});

	// ─── Slash Commands & Shortcut to re-open after ESC ───────────────────────

	pi.registerCommand("answer-question", {
		description: "Re-open the selection form for the last agent question",
		handler: async (_args, ctx) => {
			if (!lastDetectedOptions || lastDetectedOptions.length === 0) {
				ctx.ui.notify("No recent question options to pick from", "warning");
				return;
			}
			await openQuestionForm(lastDetectedOptions, ctx);
		},
	});

	pi.registerShortcut("ctrl+q", {
		description: "Re-open the selection form for the last agent question",
		handler: async (ctx) => {
			if (!lastDetectedOptions || lastDetectedOptions.length === 0) {
				return;
			}
			await openQuestionForm(lastDetectedOptions, ctx);
		},
	});

	// ─── Tool registration ───────────────────────────────────────────────────

	const toolDef = {
		name: "question",
		label: "Question",
		description: "Ask the user a question and let them pick from options. Use when you need user input to proceed.",
		parameters: QuestionParams,
		executionMode: "sequential" as const,

		async execute(
			_toolCallId: string,
			params: { question: string; options: Array<string | { label: string; description?: string }> },
			_signal: AbortSignal,
			_onUpdate: any,
			ctx: any,
		) {
			const normalized = params.options.map((opt, i) => normalizeToolOption(opt, i));

			if (ctx.mode === "tui") {
				pendingToolOptions = normalized;
			}

			const optionsText = normalized.map((opt) => opt.fullText).join("\n");
			return {
				content: [{ type: "text" as const, text: `${params.question}\n\n${optionsText}\n\nWaiting for user selection...` }],
				details: {
					question: params.question,
					options: normalized.map((o) => o.label),
				},
			};
		},

		renderCall(args: any, theme: any, _context: any) {
			let text = theme.fg("toolTitle", theme.bold("question ")) + theme.fg("muted", args.question);
			const opts = Array.isArray(args.options) ? args.options : [];
			if (opts.length) {
				const labels = opts.map((o: any) => typeof o === "string" ? o : o.label);
				const numbered = labels.map((o: string, i: number) => `${i + 1}. ${o}`);
				text += `\n${theme.fg("dim", `  Options: ${numbered.join(", ")}`)}`;
			}
			return new Text(text, 0, 0);
		},

		renderResult(result: any, _options: any, theme: any, _context: any) {
			const details = result.details as { question: string; options: string[]; answer?: string } | undefined;
			if (!details) {
				const text = result.content[0];
				return new Text(text?.type === "text" ? text.text : "", 0, 0);
			}
			return new Text(theme.fg("muted", "Waiting for selection…"), 0, 0);
		},
	};

	pi.registerTool(toolDef);

	pi.registerTool({
		...toolDef,
		name: "ask_question",
		label: "Ask Question",
	});
}
