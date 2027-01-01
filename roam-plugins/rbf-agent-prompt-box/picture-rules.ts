import { lastName, pathParts } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";

/** What an agent gets of a message, by Roam's own rules (plugins/mentions/expansion.ts, plugins/files/file-expansion.ts). */
const PICTURES_MAX = 4;
const MENTIONS_MAX = 20;
export const PICTURE_BYTES_MAX = 20 * 1024 * 1024;

const FILE = "pi.files.file";

/** Whether a file is named like a picture. Roam goes by its first bytes (`isPicture`), and so do we once we have them. Until then its name is the best guess. */
export const isPictureName = (name: string) => /\.(a?png|jpe?g|jpe|jfif|jif|gif|webp)$/i.test(name);

/** Whether a file that starts with `head`, its first 12 bytes, is one of the four kinds an agent gets as a picture. */
export function isPicture(head: Uint8Array): boolean {
	const at = (from: number, text: string) => [...text].every((letter, i) => head[from + i] === letter.charCodeAt(0));
	return at(0, "\x89PNG\r\n\x1a\n") || at(0, "\xff\xd8\xff") || at(0, "GIF87a") || at(0, "GIF89a") || (at(0, "RIFF") && at(8, "WEBP"));
}

/** Where a file that landed is. */
export type Landed = { readonly machine: MachineId; readonly path: string };

/** A piece of his message: words, or one of Roam's pills. */
export type Segment = string | { readonly kind: string; readonly id: string; readonly label: string; readonly type?: string; readonly subject?: unknown };

/** A file in his message that may be a picture: each he attached, and one he named with "@" by its name. `nth` is its place among all the skills, people and files in it. */
export type Picture = {
	readonly id: string;
	readonly name: string;
	/** He gave the file. One he named with "@" is a word in his sentence, and only counts. */
	readonly attached: boolean;
	readonly nth: number;
	/** None while it's on its way. */
	readonly landed?: Landed;
};

/** Roam's own test for a file he attached (plugins/files/file-chip.tsx): right in a place's uploads folder. */
function inUploads(path: string): boolean {
	const names = pathParts(path)?.names ?? [];
	return names.at(-4)?.toLowerCase() === "pi" && names.at(-3) === "uploads";
}

/** A mention of a file he attached. */
export function attachedFile(mention: { readonly type?: string; readonly label: string; readonly subject?: unknown }): { readonly name: string; readonly landed: Landed } | undefined {
	if (mention.type !== FILE) return undefined;
	const landed = mention.subject as Landed;
	const name = lastName(mention.label);
	return inUploads(landed.path) ? { name, landed } : undefined;
}

/** The pictures in his message, in order. */
export function picturesIn(value: readonly Segment[]): readonly Picture[] {
	let nth = 0;
	const all: Picture[] = [];
	for (const segment of value) {
		if (typeof segment === "string" || (segment.kind !== "upload" && segment.kind !== "mention")) continue;
		nth++;
		const { id, label } = segment;
		if (segment.kind === "upload") {
			all.push({ id, name: label, attached: true, nth });
			continue;
		}
		const file = attachedFile(segment);
		if (file !== undefined || (segment.type === FILE && isPictureName(label))) all.push({ id, name: file?.name ?? label, attached: file !== undefined, nth, ...(file === undefined ? {} : { landed: file.landed }) });
	}
	return all;
}

export const samePictures = (a: readonly Picture[], b: readonly Picture[]) => a.length === b.length && a.every(({ id, nth }, i) => id === b[i]!.id && nth === b[i]!.nth);

/**
 * The number of each attached picture the agent gets, by its id, and whether there's one more than it gets. Nobody tells
 * the agent these numbers: it can only count the pictures it got. So one he named with "@" counts too, and one it can't
 * get at all (`isBad`) doesn't.
 */
export function numbersOf<P extends Picture>(pictures: readonly P[], isBad: (picture: P) => boolean): { readonly numbers: ReadonlyMap<string, number>; readonly over: boolean } {
	const can = pictures.filter((picture) => picture.nth <= MENTIONS_MAX && !isBad(picture));
	return { numbers: new Map(can.slice(0, PICTURES_MAX).flatMap(({ id, attached }, i) => (attached ? [[id, i + 1] as const] : []))), over: can.length > PICTURES_MAX };
}

/** What a sent message says about a file he attached. `nth` is its picture's number, if the agent got one. */
export type SaidFile = { readonly name: string; readonly nth?: number; readonly landed?: Landed };

type Part = { readonly type: string; readonly emptied?: { readonly type: string } };
type Said = { readonly type: string; readonly label: string; readonly subject: unknown; readonly blocks: number };

/**
 * The files he attached to a sent message, in order, with the numbers of the pictures the agent got. `parts` is what the
 * agent got: Roam puts what each mention gave at its end, `blocks` parts for each, in the mentions' order. To the page it
 * sends those parts emptied, and says in `emptied` what each held (plugins/sessions/image-references.ts).
 */
export function saidFiles(mentions: readonly Said[], parts: readonly Part[]): readonly SaidFile[] {
	let at = parts.length - mentions.reduce((sum, { blocks }) => sum + blocks, 0);
	let pictures = 0;
	return mentions.flatMap((mention): SaidFile[] => {
		const got = parts.slice(at, (at += mention.blocks)).some(({ type, emptied }) => (emptied?.type ?? type) === "image");
		if (got) pictures++;
		const file = attachedFile(mention);
		if (file === undefined) return [];
		return [got ? { name: file.name, nth: pictures, landed: file.landed } : { name: file.name }];
	});
}
