import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { isPicture, type Landed, PICTURE_BYTES_MAX } from "./picture-rules.ts";

const NO_READ = [] as const;
/** A picture's place is 160 by 90 px. Three dots for each, so it's sharp. */
const [WIDE, HIGH, DOTS] = [480, 270, 3];
/** Not drawn by then: Roam's own pill shows. */
const LATE = 5000;

/** What's known of a picture. `not`: no agent gets this file as a picture. `undrawn`: we can't show it, or not yet. */
export type Small = { readonly kind: "drawn"; readonly src: string } | { readonly kind: "drawing" | "not" | "undrawn" };

class NotAPicture extends Error {}

/** A small picture of `blob`, as an address: its top left part, in the shape of its place. */
async function small(blob: Blob): Promise<string> {
	if (blob.size > PICTURE_BYTES_MAX || !isPicture(new Uint8Array(await blob.slice(0, 12).arrayBuffer()))) throw new NotAPicture();
	const whole = URL.createObjectURL(blob);
	try {
		const picture = new Image();
		picture.src = whole;
		await picture.decode();
		const { naturalWidth: wide, naturalHeight: high } = picture;
		const fills = Math.max(WIDE / wide, HIGH / high);
		// Filling its place would blow up one that's too low or too narrow. That one is shown whole, in the middle.
		const by = fills <= DOTS ? fills : Math.min(DOTS, WIDE / wide, HIGH / high);
		const [left, top] = fills <= DOTS ? [0, 0] : [(WIDE - wide * by) / 2, (HIGH - high * by) / 2];
		const canvas = document.createElement("canvas");
		[canvas.width, canvas.height] = [WIDE, HIGH];
		canvas.getContext("2d")!.drawImage(picture, left, top, wide * by, high * by);
		const made = await new Promise<Blob | null>((done) => canvas.toBlob(done));
		if (made === null) throw new Error("no small picture");
		return URL.createObjectURL(made);
	} finally {
		URL.revokeObjectURL(whole);
	}
}

/** A failed download is tried this often, this many ms apart. */
const [TRIES, AGAIN] = [3, 2000];

/**
 * A small picture of `file`, which he gave, until it has landed, and from then on of the landed one, which is what the
 * agent gets. The first drawing stays until the second is ready, and when that one can't be had. `peek`: it isn't named
 * like a picture, so its first bytes are read before the rest.
 */
export function useSmall(workspace: WorkspaceId, file: File | undefined, landed: Landed | undefined, peek = false): Small {
	const [now, setNow] = useState<Small>({ kind: "drawing" });
	const [late, setLate] = useState(false);
	const [tries, setTries] = useState(0);
	const kept = useRef<string>(undefined);
	const live = useRef(false);
	const known = useRef(false);
	/** The landed file it's drawn from. */
	const done = useRef<string>(undefined);
	const show = (next: Small) => {
		if (!live.current) {
			if (next.kind === "drawn") URL.revokeObjectURL(next.src);
			return;
		}
		// A failed download says nothing new of one that's known.
		if (next.kind === "undrawn" && known.current) return;
		known.current = next.kind !== "undrawn";
		if (kept.current !== undefined) URL.revokeObjectURL(kept.current);
		kept.current = next.kind === "drawn" ? next.src : undefined;
		setNow(next);
	};
	const made = (drawing: Promise<string>): Promise<Small> =>
		drawing.then(
			(src) => ({ kind: "drawn", src }),
			(error) => ({ kind: error instanceof NotAPicture ? "not" : "undrawn" }),
		);
	useEffect(() => {
		live.current = true;
		const timer = setTimeout(() => setLate(true), LATE);
		return () => {
			live.current = false;
			clearTimeout(timer);
			if (kept.current !== undefined) URL.revokeObjectURL(kept.current);
			kept.current = undefined;
		};
	}, []);

	// Kept until the landed one is there: the download may fail.
	const given = useRef<File>(undefined);
	if (file !== undefined && done.current === undefined) given.current = file;
	const own = given.current;
	useEffect(() => {
		if (own === undefined) return;
		let gone = false;
		void made(small(own)).then((next) => {
			if (!gone && done.current === undefined) show(next);
			else if (next.kind === "drawn") URL.revokeObjectURL(next.src);
		});
		return () => {
			gone = true;
		};
	}, [own]);

	const hold = useHeld(Files, landed === undefined ? undefined : { workspace, machine: landed.machine }, NO_READ);
	const files = hold.kind === "ready" ? hold.held.plain : undefined;
	const refused = landed !== undefined && (hold.kind === "failed" || hold.kind === "unavailable");
	const { overlap } = useAction(hold.kind === "ready" ? hold.held : undefined);
	const path = landed?.path;
	useEffect(() => {
		if (files === undefined || path === undefined || done.current === path) return;
		let gone = false;
		let again: ReturnType<typeof setTimeout> | undefined;
		void overlap(async (ctx) => {
			const load = async (headers: HeadersInit = {}) => {
				const { url } = await files.download({ path: path as never, lasts: "once" }, ctx);
				const answer = await fetch(url, { headers });
				if (!answer.ok) throw new Error(`the file's address answered ${answer.status}`);
				return answer.blob();
			};
			if (peek && !isPicture(new Uint8Array(await (await load({ Range: "bytes=0-11" })).slice(0, 12).arrayBuffer()))) return { kind: "not" } satisfies Small;
			return made(small(await load()));
		}).then((result) => {
			const next: Small = result.kind === "done" ? result.value : { kind: "undrawn" };
			if (gone) return void (next.kind === "drawn" && URL.revokeObjectURL(next.src));
			if (result.kind === "done") {
				done.current = path;
				given.current = undefined;
			} else if (tries + 1 < TRIES) again = setTimeout(() => setTries(tries + 1), AGAIN);
			show(next);
		});
		return () => {
			gone = true;
			clearTimeout(again);
		};
	}, [files, path, overlap, tries]);
	return now.kind === "drawing" && (refused || late) ? { kind: "undrawn" } : now;
}
