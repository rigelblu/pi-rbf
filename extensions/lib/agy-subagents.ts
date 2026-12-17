// #pi-21.9: what Pi knows of AGY's subagents. A subagent is one `invoke_subagent` tool call in AGY's ACP frames; AGY sends nothing from inside it and nothing when one finishes, so a row says only what the turn that sent it did.
import { wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { sanitizeDisplayText } from "./agy-native.js";

export const AGY_SUBAGENT_TOOL = "invoke_subagent";
/** AGY 1.5.32's keys in the call's `rawInput`. */
const KEY = { role: "Role", type: "TypeName", prompt: "Prompt" } as const;
export const SUBAGENT_LIMITS = { name: 60, task: 2000, rows: 128 } as const;
export const UNNAMED_SUBAGENT = "Unnamed subagent";
export const SUBAGENTS_HEADER = "AGY subagents · since this chat opened";
export const SUBAGENTS_EMPTY = "No subagents since this chat opened.";
export const SUBAGENTS_TRUNCATED = "Older subagents not shown";
export const SUBAGENTS_NO_TASK = "Task not provided";

export type SubagentStatus = "working" | "finished" | "stopped" | "unreported";
export type SubagentEnd = Exclude<SubagentStatus, "working">;
const STATUS_WORD: Record<SubagentStatus, string> = { working: "Working", finished: "Finished", stopped: "Stopped", unreported: "Not reported" };

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const cut = (text: string, max: number): string => { const chars = Array.from(text); return chars.length > max ? chars.slice(0, max - 1).join("") + "…" : text; };
const oneLine = (v: unknown): string => typeof v === "string" ? cut(sanitizeDisplayText(v).replace(/\s+/g, " ").trim(), SUBAGENT_LIMITS.name) : "";

/** `Role (TypeName)`; the one that exists when only one does; `Unnamed subagent` when neither does. */
export function subagentName(rawInput: unknown): string {
	if (!isRecord(rawInput)) return UNNAMED_SUBAGENT;
	const role = oneLine(rawInput[KEY.role]), type = oneLine(rawInput[KEY.type]);
	if (role && type && role !== type) return `${role} (${type})`;
	return role || type || UNNAMED_SUBAGENT;
}

/** The task AGY gave the subagent: its `Prompt`, sanitized, at most 2,000 characters. */
export function subagentTask(rawInput: unknown): string {
	const prompt = isRecord(rawInput) ? rawInput[KEY.prompt] : undefined;
	if (typeof prompt !== "string") return SUBAGENTS_NO_TASK;
	const text = sanitizeDisplayText(prompt).replace(/\t/g, " ").trim();
	return text ? cut(text, SUBAGENT_LIMITS.task) : SUBAGENTS_NO_TASK;
}

interface SubagentRow { toolCallId: string; name: string; task: string; sentAt: number; owner: object; turn: number; status: SubagentStatus }
const clock = (at: number) => { const d = new Date(at), two = (n: number) => String(n).padStart(2, "0"); return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; };

/**
 * Every subagent AGY sent in this chat since it opened in Pi, newest last. Only this class changes a row's status, and a row that left `working` never changes again.
 * `owner` is the AGY owner whose turn sent it: a turn's end settles only that owner's rows, so an old owner's late shutdown can't settle a new owner's.
 * `turn` is the number of the AGY turn that sent it, as the owner counts them: a stop reason AGY gave for one turn settles the rows of that turn and the ones before it, never a later turn's. Only `unreported`, and the
 * stop a verified shutdown makes, may cover every row of the owner.
 */
export class AgySubagents {
	private readonly rows = new Map<string, SubagentRow>();
	private truncated = false;
	private readonly listeners = new Set<() => void>();

	get size(): number { return this.rows.size; }
	working(): number { let n = 0; for (const row of this.rows.values()) if (row.status === "working") n++; return n; }
	onChange(listener: () => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
	private changed(): void { for (const listener of [...this.listeners]) { try { listener(); } catch { } } }

	sent(toolCallId: string, rawInput: unknown, at: number, owner: object, turn: number): void {
		if (this.rows.has(toolCallId)) return;
		this.rows.set(toolCallId, { toolCallId, name: subagentName(rawInput), task: subagentTask(rawInput), sentAt: at, owner, turn, status: "working" });
		if (this.rows.size > SUBAGENT_LIMITS.rows) { this.rows.delete(this.rows.keys().next().value!); this.truncated = true; }
		this.changed();
	}
	failed(toolCallId: string): void { if (this.rows.get(toolCallId)?.status === "working" && this.rows.delete(toolCallId)) this.changed(); }
	/** Settles the owner's working rows: all of them, or with `throughTurn` only those sent in that turn or an earlier one. */
	turnEnded(how: SubagentEnd, owner: object, throughTurn = Infinity): boolean {
		let moved = false;
		for (const row of this.rows.values()) if (row.status === "working" && row.owner === owner && row.turn <= throughTurn) { row.status = how; moved = true; }
		if (moved) this.changed();
		return moved;
	}
	clear(): void { if (!this.rows.size && !this.truncated) return; this.rows.clear(); this.truncated = false; this.changed(); }

	/** The list: header, then each subagent newest first, numbered up from the oldest kept, then the notice for what the cap dropped. */
	lines(width: number): string[] {
		const w = Math.max(1, width), wrap = (text: string) => wrapTextWithAnsi(text, w);
		const out = [...wrap(SUBAGENTS_HEADER)];
		if (!this.rows.size) return [...out, ...wrap(SUBAGENTS_EMPTY)];
		const rows = [...this.rows.values()];
		for (let i = rows.length - 1; i >= 0; i--) {
			const row = rows[i]!;
			out.push(...wrap(`${i + 1}. ${row.name} · ${STATUS_WORD[row.status]}`), ...wrap(`   Sent ${clock(row.sentAt)}`));
			for (const line of row.task.split("\n")) if (line.trim()) out.push(...wrapTextWithAnsi(line, Math.max(1, w - 3)).map(part => `   ${part}`));
		}
		if (this.truncated) out.push(...wrap(SUBAGENTS_TRUNCATED));
		return out;
	}
}

/** The terminal's hand pointer over the footer label. A copy of `createCodexAgentPointer` in `extensions/rbf-codex.ts`: change both together. OSC 22 uses CSS shapes on these direct hosts; elsewhere the hover highlight alone shows. */
export function hostPointer(env: NodeJS.ProcessEnv = process.env, tty: boolean | undefined = process.stdout.isTTY, write: (data: string) => void = data => { process.stdout.write(data); }) {
	const supported = !!tty && !env.TMUX && !env.STY && (env.TERM_PROGRAM === "ghostty" || env.TERM_PROGRAM === "cmux" || env.TERM === "xterm-ghostty" || env.TERM === "xterm-kitty" || !!env.KITTY_WINDOW_ID);
	let active = false;
	return (inside: boolean) => {
		if (!supported || inside === active) return;
		try { write("\x1b]22;" + (inside ? "pointer" : "text") + "\x1b\\"); active = inside; } catch { }
	};
}
