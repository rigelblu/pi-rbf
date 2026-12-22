// A message that waits for AGY, and whether it may go.
import { drawnInput, inputAuthor, inputChat } from "@earendil-works/pi-roam/v1/harness";
import type { EntryRecord, SubmissionId } from "@earendil-works/pi-roam/v1/worker";
import type { RefusalReason } from "./contract.ts";
import type { AcpOwner } from "./lib/agy-acp-session.ts";
import { BOUNDS, sanitizeDisplayText } from "./lib/agy-native.ts";

const COMMANDS_MS = 2_000;

/** `submission`: it's still in Roam's queue, so the chat has no entry of it. */
export type Waiting = { readonly entry: Pick<EntryRecord, "id" | "kind" | "data" | "model">; readonly submission?: SubmissionId };
export type Owner = { readonly id: string; readonly name: string };
export type Not = { readonly message: Waiting; readonly reason: RefusalReason; readonly about: readonly string[] };
type Reason = Omit<Not, "message"> | undefined;

const partsOf = ({ entry }: Waiting) => {
	const content = entry.model?.[0]?.role === "user" ? entry.model[0].content : [];
	return typeof content === "string" ? [{ type: "text" as const, text: content }] : content;
};
/** Without the sender's tag, and without what other people said to each other in the session. */
export const typed = (message: Waiting) =>
	partsOf(message)
		.slice(inputChat(message.entry) === undefined ? 1 : 2)
		.flatMap((part) => (part.type === "text" ? [part.text] : []))
		.join("\n")
		.trim();
export const oneLine = (raw: string, length: number) =>
	[...sanitizeDisplayText(raw).replace(/\s+/g, " ").trim()].slice(0, length).join("").trim();

export function checkMessage(message: Waiting, owner: Owner): Reason {
	const author = inputAuthor(message.entry);
	if (author?.kind !== "person" || author.person !== owner.id || drawnInput(message.entry) !== undefined) return { reason: "notOwner", about: [owner.name] };
	if (partsOf(message).some(({ type }) => type !== "text")) return { reason: "image", about: [] };
	const size = Buffer.byteLength(typed(message));
	if (size === 0 || size > BOUNDS.MAX_PROMPT_BYTES) return { reason: "size", about: [] };
	return undefined;
}

export async function checkCommand(message: Waiting, agy: AcpOwner): Promise<Reason> {
	const name = /^\/(\S+)/.exec(typed(message))?.[1];
	if (name === undefined) return undefined;
	const names = await agy.commandList(COMMANDS_MS);
	if (names !== undefined && !names.has(name)) return undefined;
	return { reason: names === undefined ? "noCommandList" : "command", about: [oneLine(name, 64)] };
}

/** Leaves the messages that pass in `going`, and adds the others to `nots`. */
export async function sift(going: readonly Waiting[], nots: Not[], check: (message: Waiting) => Promise<Reason> | Reason): Promise<Waiting[]> {
	const ok: Waiting[] = [];
	for (const message of going) {
		const not = await check(message);
		if (not === undefined) ok.push(message);
		else nots.push({ message, ...not });
	}
	return ok;
}
