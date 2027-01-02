// What Roam says about a chat, as rules.ts takes it. The page and the server read it the same way.
import type { Context, RequestId, SelectionRow, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { sessionOf } from "@earendil-works/pi-roam/v1";
import { ReadAt, type SessionSummary } from "@earendil-works/pi-roam/v1/sessions";
import { madeAtOf, type Row } from "./rules.ts";

/** A chat's oldest open question that he can answer. */
export type Ask = { readonly since: number; readonly request: RequestId; readonly words: string };
export type Asks = ReadonlyMap<SessionId, Ask>;

type AskRow = {
	readonly request: RequestId;
	readonly workspace: WorkspaceId;
	/** The chat whose agent asks, also when it asks for something in its project. */
	readonly conversation?: { readonly session: SessionId } | undefined;
	readonly raisedAt: number;
	readonly why: string;
	readonly input: unknown;
};
type AskPage = (args: { readonly limit: number; readonly after?: RequestId }, ctx: Context) => Promise<{ readonly rows: readonly AskRow[]; readonly next?: RequestId | undefined }>;

/** What a question asks. Roam's own one has it in its input, the others say why they ask. */
function wordsOf({ input, why }: AskRow): string {
	const question = (input as { readonly question?: unknown } | null)?.question;
	return typeof question === "string" && question !== "" ? question : why;
}

/** Every open question that he can answer, by the chat that asks it. `page`: `RequestInbox.actionablePage`. */
export async function readAsks(page: AskPage, ctx: Context): Promise<Asks> {
	const asks = new Map<SessionId, Ask>();
	for (let after: RequestId | undefined, more = true; more; more = after !== undefined) {
		const { rows, next } = await page({ limit: 100, ...(after === undefined ? {} : { after }) }, ctx);
		for (const row of rows) {
			const session = row.conversation?.session ?? sessionOf(row.workspace);
			const known = asks.get(session);
			if (known === undefined || row.raisedAt < known.since) asks.set(session, { since: row.raisedAt, request: row.request, words: wordsOf(row) });
		}
		after = next;
	}
	return asks;
}

/** A chat in Roam's list. */
export function rowOf({ row, name, touchedAt, attention, summary, marks }: SelectionRow, asks: Asks): Row {
	const session = sessionOf(row as WorkspaceId);
	const { run = "idle", busy = 0, answeredAt = 0 } = (summary ?? {}) as Partial<SessionSummary>;
	const read = marks[ReadAt.name];
	return {
		session,
		name,
		madeAt: madeAtOf(session),
		touchedAt,
		attention,
		ran: run !== "idle" || busy > 0 || answeredAt > 0,
		answeredAt,
		readAt: typeof read === "number" ? read : undefined,
		asksSince: asks.get(session)?.since ?? 0,
		archivedAt: 0,
	};
}

/** Why a chat's last run stopped on an error, in Roam's short words. */
export const reasonOf = ({ summary }: SelectionRow): string => (summary as Partial<SessionSummary> | null)?.reason ?? "";
