// #pi-21.9: what Pi and Pi Roam know of AGY's subagents. A subagent is one `invoke_subagent` tool call in AGY's ACP frames; AGY sends nothing from inside it and nothing when one finishes, so a row says only what the turn that sent it did. Keep Pi's own packages out of here: Pi Roam's AGY plugin runs a copy, and it has none of them.
import { sanitizeDisplayText } from "./agy-native.js";

export const AGY_SUBAGENT_TOOL = "invoke_subagent";
/** AGY 1.5.32's keys in the call's `rawInput`. */
const KEY = { role: "Role", type: "TypeName", prompt: "Prompt" } as const;
export const SUBAGENT_LIMITS = { name: 60, task: 2000, rows: 128 } as const;
export const UNNAMED_SUBAGENT = "Unnamed subagent";
export const SUBAGENTS_NO_TASK = "Task not provided";

export type SubagentStatus = "working" | "finished" | "stopped" | "unreported";
export type SubagentEnd = Exclude<SubagentStatus, "working">;

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const cut = (text: string, max: number): string => { const chars = Array.from(text); return chars.length > max ? chars.slice(0, max - 1).join("") + "…" : text; };
const oneLine = (v: unknown): string => typeof v === "string" ? cut(sanitizeDisplayText(v).replace(/\s+/g, " ").replace(/^[\p{Default_Ignorable_Code_Point}\s\u2800]+$/u, "").trim(), SUBAGENT_LIMITS.name) : "";

/** `Role (TypeName)`; the one that exists when only one does; `Unnamed subagent` when neither does. */
export function subagentName(rawInput: unknown): string {
	if (!isRecord(rawInput)) return UNNAMED_SUBAGENT;
	const role = oneLine(rawInput[KEY.role]), type = oneLine(rawInput[KEY.type]);
	if (role && type && role !== type) return `${role} (${type})`;
	return role || type || UNNAMED_SUBAGENT;
}

/** The name without its type, for where there's little room. */
export function subagentShortName(rawInput: unknown): string {
	return isRecord(rawInput) ? oneLine(rawInput[KEY.role]) || oneLine(rawInput[KEY.type]) || UNNAMED_SUBAGENT : UNNAMED_SUBAGENT;
}

/** The task AGY gave the subagent: its `Prompt`, sanitized, at most 2,000 characters. */
export function subagentTask(rawInput: unknown): string {
	const prompt = isRecord(rawInput) ? rawInput[KEY.prompt] : undefined;
	if (typeof prompt !== "string") return SUBAGENTS_NO_TASK;
	const text = sanitizeDisplayText(prompt).replace(/\t/g, " ").trim();
	return text ? cut(text, SUBAGENT_LIMITS.task) : SUBAGENTS_NO_TASK;
}

interface SubagentRow { toolCallId: string; name: string; shortName: string; task: string; sentAt: number; owner: object; turn: number; status: SubagentStatus }

/**
 * Every subagent AGY sent in this chat since it opened in Pi, newest last. Only this class changes a row's status, and a row that left `working` never changes again.
 * `owner` is the AGY owner whose turn sent it: a turn's end settles only that owner's rows, so an old owner's late shutdown can't settle a new owner's.
 * `turn` is the number of the AGY turn that sent it, as the owner counts them: a stop reason AGY gave for one turn settles the rows of that turn and the ones before it, never a later turn's. Only `unreported`, and the
 * stop a verified shutdown makes, may cover every row of the owner.
 */
export class AgySubagents {
	protected readonly rows = new Map<string, SubagentRow>();
	protected truncated = false;
	private readonly listeners = new Set<() => void>();

	get size(): number { return this.rows.size; }
	working(): number { let n = 0; for (const row of this.rows.values()) if (row.status === "working") n++; return n; }
	/** The short names of those at work, oldest first. */
	workingNames(): string[] { return [...this.rows.values()].filter(row => row.status === "working").map(row => row.shortName); }
	onChange(listener: () => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
	private changed(): void { for (const listener of [...this.listeners]) { try { listener(); } catch { } } }

	sent(toolCallId: string, rawInput: unknown, at: number, owner: object, turn: number): void {
		if (this.rows.has(toolCallId)) return;
		this.rows.set(toolCallId, { toolCallId, name: subagentName(rawInput), shortName: subagentShortName(rawInput), task: subagentTask(rawInput), sentAt: at, owner, turn, status: "working" });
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
}
