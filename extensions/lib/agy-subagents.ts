// #pi-21.9: AGY's subagents as Pi draws them: the list's text, and the footer label's mouse pointer. What they are is in `agy-subagent-rows.ts`, which Pi Roam uses too.
import { wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { AgySubagents as SubagentRows, type SubagentStatus } from "./agy-subagent-rows.js";

export { AGY_SUBAGENT_TOOL, SUBAGENT_LIMITS, SUBAGENTS_NO_TASK, type SubagentEnd, type SubagentStatus, subagentName, subagentTask, UNNAMED_SUBAGENT } from "./agy-subagent-rows.js";

export const SUBAGENTS_HEADER = "AGY subagents · since this chat opened";
export const SUBAGENTS_EMPTY = "No subagents since this chat opened.";
export const SUBAGENTS_TRUNCATED = "Older subagents not shown";
const STATUS_WORD: Record<SubagentStatus, string> = { working: "Working", finished: "Finished", stopped: "Stopped", unreported: "Not reported" };

const clock = (at: number) => { const d = new Date(at), two = (n: number) => String(n).padStart(2, "0"); return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; };

export class AgySubagents extends SubagentRows {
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
