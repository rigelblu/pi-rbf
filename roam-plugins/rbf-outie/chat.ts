import type { SessionId } from "@earendil-works/pi-roam/v1";

type Worker = { readonly status: string; readonly pid?: number };
type Terminal = { readonly pid?: number; readonly tag?: unknown };
/** The part read here of Roam's `KeptTag` (`plugins/terminals/kept-tag.ts`). */
type Tag = { readonly owner?: { readonly session?: SessionId } };

/** Roam doesn't publish this name (`plugins/terminals/host.ts`). If an update renames it, an agent in a Roam terminal hears that it has no pane. */
export const keptTerminals = (pi: string) => `pi.terminals.kept:${pi}`;

/** The chat a command runs in, by the processes above it: one is the chat's worker, or the shell of a terminal that Roam keeps for the chat. */
export async function chatOf(
	pids: readonly number[],
	workers: Readonly<Record<SessionId, Worker>>,
	terminals: () => Promise<readonly Terminal[]>,
): Promise<SessionId | undefined> {
	const above = ({ pid }: { readonly pid?: number }) => pid !== undefined && pids.includes(pid);
	const worker = Object.entries(workers).find(([, each]) => above(each));
	if (worker !== undefined) return worker[0] as SessionId;
	return ((await terminals()).find(above)?.tag as Tag | undefined)?.owner?.session;
}
