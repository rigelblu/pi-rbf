// A message that waits for AGY, and whether it may go.
import { drawnInput, inputAuthor, inputMentions, saidParts } from "@earendil-works/pi-roam/v1/harness";
import type { EntryRecord, SubmissionId } from "@earendil-works/pi-roam/v1/worker";
import type { RefusalReason } from "./contract.ts";
import type { AcpOwner, AcpPromptBlock } from "./lib/agy-acp-session.ts";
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
const FILE = "pi.files.file";
/** The path of a named file, when AGY can open it: it's on AGY's machine, and `@"…"` can hold its name. One with a line break can't go: AGY would read what follows as Tom's own words. */
const pathOf = ({ type, subject }: ReturnType<typeof inputMentions>[number], agyMachine: string | undefined) => {
	if (type !== FILE || subject === null) return undefined;
	const { machine, path } = subject as { machine: string; path: string };
	return machine === agyMachine && !/["\p{Cc}\u2028\u2029]/u.test(path) ? path : undefined;
};

/** A file Tom would call a picture. An SVG isn't one here: it's text, and AGY opens it. */
const isPicture = ({ type, subject }: ReturnType<typeof inputMentions>[number]) =>
	type === FILE && subject !== null && /\.(png|jpe?g|jfif|gif|webp|hei[cf]|bmp|tiff?|avif|jxl|dng)$/i.test((subject as { path: string }).path);

type Part = ReturnType<typeof partsOf>[number];
type Picture = Extract<AcpPromptBlock, { type: "image" }>;
/** AGY's own limit for all the pictures it gets at once. Past it, it refuses the message. */
const PICTURES_MAX = 30 * 1024 * 1024;
const fits = (pictures: readonly Picture[]) => pictures.reduce((sum, { data }) => sum + Buffer.byteLength(data, "base64"), 0) <= PICTURES_MAX;
const wordsIn = (parts: readonly Part[]) => parts.flatMap((part) => (part.type === "text" ? [part.text] : []));

/** Pasted pictures all have one name, so its place tells them apart. */
const nameOf = (mention: ReturnType<typeof inputMentions>[number], mentions: ReturnType<typeof inputMentions>) => {
	const files = mentions.filter(({ type }) => type === FILE);
	const twice = files.filter(({ label }) => label === mention.label).length > 1;
	return `${oneLine(mention.label, 64)}${twice ? ` (file ${files.indexOf(mention) + 1} of ${files.length})` : ""}`;
};

/** A picture AGY wasn't shown. `leftOut`: it's past a limit, or of another format. `damaged`: Roam couldn't read it. */
type Left = { readonly reason: "leftOut" | "damaged"; readonly name: string };

/**
 * Without the sender's tag, and without what other people said to each other in the session.
 * A named file goes as its path, without the text Roam adds: AGY opens it itself, as in Pi.
 * A picture gets Pi's label in front, and goes to `pictures`, which holds those of the messages before this one.
 */
function read(message: Waiting, agyMachine: string | undefined, pictures: Picture[] = []) {
	const parts = partsOf(message);
	const mentions = inputMentions(message.entry);
	const words = wordsIn(saidParts(parts, message.entry));
	const [kept, notes, left]: [string[], string[], Left[]] = [[], [], []];
	let added = parts.length - mentions.reduce((sum, { blocks }) => sum + blocks, 0);
	const named = mentions.map((mention) => {
		const own = parts.slice(added, (added += mention.blocks));
		const path = pathOf(mention, agyMachine);
		const name = path === undefined ? oneLine(words[0]!.slice(mention.at, mention.end), 1_000) : /\s/.test(path) ? `@"${path}"` : `@${path}`;
		const shown = own.find((part) => part.type === "image");
		if (shown === undefined && !isPicture(mention)) {
			// Roam's opening tag holds the name and the path as they are, line breaks too.
			if (path === undefined) kept.push(...wordsIn(own).map((part, i) => (i === 0 ? oneLine(part, 8_000) : part)));
			return name;
		}
		const picture = shown && { type: "image" as const, mimeType: shown.mimeType, data: shown.data };
		if (picture === undefined || !fits([...pictures, picture])) {
			const past = picture !== undefined || mention.outcome === "cut" || mention.outcome === "over";
			left.push({ reason: past ? "leftOut" : "damaged", name: nameOf(mention, mentions) });
			return `${name} (this picture isn't attached)`;
		}
		const label = `Image #${pictures.push(picture)}`;
		// Between the picture and its closing tag, Roam says how it changed the picture.
		const changed = wordsIn(own.slice(own.indexOf(shown!) + 1, -1)).join(" ");
		if (changed !== "") notes.push(`[${label}: ${changed} This is about the attached picture. The file itself is unchanged.]`);
		return `[${label}] ${name}`;
	});
	for (const [i, { at, end }] of [...mentions.entries()].toReversed()) words[0] = words[0]!.slice(0, at) + named[i] + words[0]!.slice(end);
	const text = [...words, ...kept].join("\n").trim();
	return { text: notes.length === 0 ? text : `${text}\n\n${notes.join("\n")}`, left };
}

const typed = (message: Waiting, agyMachine: string | undefined) => read(message, agyMachine).text;

/** What AGY gets of these messages, and what the chat says about the pictures it doesn't get. */
export function promptOf(going: readonly Waiting[], agyMachine: string | undefined) {
	const pictures: Picture[] = [];
	const all = going.map((message) => read(message, agyMachine, pictures));
	const left = Map.groupBy(all.flatMap((each) => each.left), ({ reason }) => reason);
	return {
		blocks: [{ type: "text" as const, text: all.map(({ text }) => text).join("\n\n") }, ...pictures],
		lines: [...left].map(([reason, of]) => ({ reason, about: of.map(({ name }) => name) })),
	};
}

export const oneLine = (raw: string, length: number) =>
	[...sanitizeDisplayText(raw).replace(/\s+/g, " ").trim()].slice(0, length).join("").trim();

export function checkMessage(message: Waiting, owner: Owner, agyMachine: string | undefined): Reason {
	const author = inputAuthor(message.entry);
	if (author?.kind !== "person" || author.person !== owner.id || drawnInput(message.entry) !== undefined) return { reason: "notOwner", about: [owner.name] };
	const size = Buffer.byteLength(typed(message, agyMachine));
	if (size === 0 || size > BOUNDS.MAX_PROMPT_BYTES) return { reason: "size", about: [] };
	return undefined;
}

export async function checkCommand(message: Waiting, agy: AcpOwner, agyMachine: string | undefined): Promise<Reason> {
	const name = /^\/(\S+)/.exec(typed(message, agyMachine))?.[1];
	if (name === undefined) return undefined;
	const names = await agy.commandList(COMMANDS_MS);
	if (names !== undefined && !names.has(name)) return undefined;
	return { reason: names === undefined ? "noCommandList" : "command", about: [oneLine(name, 64)] };
}

export async function sift(going: readonly Waiting[], nots: Not[], check: (message: Waiting) => Promise<Reason> | Reason): Promise<Waiting[]> {
	const ok: Waiting[] = [];
	for (const message of going) {
		const not = await check(message);
		if (not === undefined) ok.push(message);
		else nots.push({ message, ...not });
	}
	return ok;
}
