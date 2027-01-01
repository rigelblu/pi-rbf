import { Composer } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type ConversationKey, inputMentions } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { type EntryRecord, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type RefObject, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { RemoveIcon } from "./icons.tsx";
import { isPictureName, type Landed, numbersOf, type Picture, picturesIn, type SaidFile, saidFiles, type Segment, samePictures } from "./picture-rules.ts";
import { messages } from "./plugin.ts";
import { type Small, useSmall } from "./small-picture.ts";
import styles from "./web.module.css";

const NO_READ = [] as const;
/** The mark on Roam's pill of each picture he attached, in his words. One with a number reads "Image 1" (web.module.css). */
const MARK = "data-rbf-pic";
/** Roam uploads no file over this. */
const UPLOAD_MAX = 25 * 1024 * 1024;

/** Makes `pill` read as picture `nth`, or as Roam draws it for 0. */
function number(pill: Element, nth: number) {
	const inner = pill.querySelector("[data-chip-kind]");
	if (nth === 0) inner?.removeAttribute("data-rbf-nth");
	else if (inner !== null && inner.getAttribute("data-rbf-nth") !== String(nth)) inner.setAttribute("data-rbf-nth", String(nth));
}

/** A whole chat, its messages and its box, as Roam marks it. */
const chatOf = (here: RefObject<HTMLElement | null>) => here.current?.closest<HTMLElement>("[data-attach-drop]") ?? null;
const textOf = (here: RefObject<HTMLElement | null>) => here.current?.closest("[data-composer-field]")?.querySelector<HTMLElement>("[data-message]") ?? null;

/**
 * The file behind each upload, by its pill's id: Roam tells a plugin only its name. Kept here, so another chat and back
 * keeps it. `left` is when its pill went: Roam puts the same pill back when it refuses a send.
 */
const files = new Map<string, { readonly file: File; readonly chat: string; left?: number }>();
const KEEP = 10 * 60_000;

/** Lets go of the files of `chat` whose pills have been gone a while. */
function tidy(chat: string, pills: ReadonlySet<string>) {
	const now = Date.now();
	for (const [id, one] of files) {
		if (one.chat === chat) one.left = pills.has(id) ? undefined : (one.left ?? now);
		if (one.left !== undefined && now - one.left > KEEP) files.delete(id);
	}
}

/** A picture he attached. `key` stays the same when its upload lands, and its pill gets a new id. */
type Row = Picture & { readonly key: string };

function follow(was: readonly Row[], now: readonly Picture[]): readonly Row[] {
	return now.map((one, i) => {
		const same = was.find(({ id }) => id === one.id);
		if (same !== undefined) return { ...one, key: same.key };
		const upload = was.length === now.length ? was[i] : undefined;
		const landed = upload !== undefined && upload.landed === undefined && one.landed !== undefined && upload.name === one.name && !now.some(({ id }) => id === upload.id);
		return { ...one, key: landed ? upload.key : one.id };
	});
}

/** How a picture goes, as Roam's pill says it. */
type Goes = "uploading" | "wrong" | "selected" | undefined;

function goesOf(pill: Element): Goes {
	if (pill.querySelector('[data-upload="failed"], [data-upload="gone"], [data-mention-unavailable]') !== null) return "wrong";
	if (pill.hasAttribute("data-selected")) return "selected";
	return pill.querySelector('[data-upload="uploading"]') === null ? undefined : "uploading";
}

/** The pictures he attached, in a row above his words, as far as the agent gets them. In his words, Roam's pill for each reads as its number. */
export function Pictures({ where }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const pictures = Composer.useValue(picturesIn as never, samePictures as never) as readonly Picture[];
	const actions = Composer.useActions();
	const here = useRef<HTMLSpanElement>(null);
	const given = useRef<File[]>([]);
	const last = useRef<readonly Row[]>([]);
	const [rows, setRows] = useState<readonly Row[]>([]);
	const [goes, setGoes] = useState<ReadonlyMap<string, Goes>>(new Map());
	/** The ones that aren't simply drawn or being drawn, by key. */
	const [how, setHow] = useState<ReadonlyMap<string, Small["kind"]>>(new Map());
	const chatKey = JSON.stringify([where.workspace, where.session, where.conversation]);
	const [ringed, setRinged] = useState<string>();

	useLayoutEffect(() => {
		for (const { id, name, attached, landed } of pictures) {
			if (!attached || landed !== undefined || files.has(id)) continue;
			const at = given.current.findIndex((file) => file.name === name);
			if (at !== -1) files.set(id, { file: given.current.splice(at, 1)[0]!, chat: chatKey });
		}
		const was = last.current;
		last.current = follow(was, pictures);
		// An upload that landed keeps its key and gets a new id.
		for (const { id, key } of was) if (last.current.some((one) => one.key === key && one.id !== id)) files.delete(id);
		tidy(chatKey, new Set(pictures.map(({ id }) => id)));
		setRows(last.current);
	}, [pictures]);

	useEffect(() => {
		const chat = chatOf(here);
		const box = here.current?.closest("[data-composer-field]");
		if (chat === null || box == null) return;
		const keep = (list: FileList | null | undefined) => {
			if (list == null || list.length === 0) return;
			const these = [...list].filter(({ size }) => size <= UPLOAD_MAX);
			given.current = these;
			// Roam's pills come at once. What none took must not go to a later one.
			setTimeout(() => {
				if (given.current === these) given.current = [];
			}, 1000);
		};
		const onDrop = (event: DragEvent) => keep(event.dataTransfer?.files);
		const onPaste = (event: ClipboardEvent) => {
			if (box.contains(event.target as Node)) keep(event.clipboardData?.files);
		};
		const onPick = ({ target }: Event) => {
			if (target instanceof HTMLInputElement && target.type === "file" && box.contains(target)) keep(target.files);
		};
		chat.addEventListener("drop", onDrop, true);
		chat.addEventListener("paste", onPaste, true);
		chat.addEventListener("change", onPick, true);
		return () => {
			chat.removeEventListener("drop", onDrop, true);
			chat.removeEventListener("paste", onPaste, true);
			chat.removeEventListener("change", onPick, true);
		};
	}, []);

	const { numbers, over } = numbersOf(rows, ({ id, key, name }) => goes.get(id) === "wrong" || how.get(key) === "not" || (!isPictureName(name) && how.get(key) !== "drawn"));
	/** The number of each one that stands in the row. One we can't draw keeps its number, and shows its name. */
	const shown = new Map(rows.flatMap(({ id, key }) => (numbers.has(id) && how.get(key) !== "undrawn" ? [[id, numbers.get(id)!] as const] : [])));
	const numbered = JSON.stringify([...shown]);
	// The editor draws a pill anew when it likes, so the mark is put back.
	useLayoutEffect(() => {
		const text = textOf(here);
		if (text === null || rows.length === 0) return;
		const nth = new Map(JSON.parse(numbered) as [string, number][]);
		const look = () => {
			const now = new Map<string, Goes>();
			for (const { id, key, attached } of rows) {
				const pill = text.querySelector(`[data-chip-id="${CSS.escape(id)}"]`);
				if (pill === null) continue;
				now.set(id, goesOf(pill));
				pill.toggleAttribute(MARK, attached);
				number(pill, now.get(id) === "wrong" ? 0 : (nth.get(id) ?? 0));
				pill.toggleAttribute("data-rbf-ringed", key === ringed);
			}
			setGoes((was) => (was.size === now.size && [...now].every(([id, how]) => was.has(id) && was.get(id) === how) ? was : now));
		};
		look();
		const seen = new MutationObserver(look);
		seen.observe(text, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-upload", "data-mention-unavailable", "data-selected"] });
		return () => {
			seen.disconnect();
			for (const pill of text.querySelectorAll(`[${MARK}]`)) {
				number(pill, 0);
				pill.removeAttribute(MARK);
				pill.removeAttribute("data-rbf-ringed");
			}
		};
	}, [rows, numbered, ringed]);

	/** Takes picture `id` out whole, with the space Roam put after it. */
	const remove = (id: string) => {
		const value = actions.getValue() as readonly Segment[];
		let start = 0;
		for (const [i, segment] of value.entries()) {
			if (typeof segment !== "string" && segment.id === id) {
				const next = value[i + 1];
				const space = typeof next === "string" && next.startsWith(" ") ? 1 : 0;
				return void actions.insert("", { at: { start, end: start + 1 + space } } as never);
			}
			start += typeof segment === "string" ? segment.length : 1;
		}
	};
	/** Takes an erasing key beside a picture: a ring first, then the picture. Roam would turn it into the words "@name". */
	const erase = (text: HTMLElement, side: "before" | "after", held: boolean): boolean => {
		const row = rows.find(({ id }) => id === pictureBeside(text, side));
		if (row === undefined) return false;
		if (ringed === row.key || goes.get(row.id) === "selected") {
			// A held key never takes one out.
			if (held) return true;
			setRinged(undefined);
			remove(row.id);
		} else setRinged(row.key);
		return true;
	};
	const onKey = useEffectEvent((event: KeyboardEvent) => {
		const text = textOf(here);
		if (text === null || !text.contains(event.target as Node) || event.isComposing || event.keyCode === 229) return;
		// On a Mac ⌃H and ⌃D erase too.
		const key = event.ctrlKey ? ({ h: "Backspace", d: "Delete" }[event.key.toLowerCase()] ?? event.key) : event.key;
		const erases = (key === "Backspace" || key === "Delete") && !event.metaKey;
		const selected = event.key === "Escape" ? selectedPicture(text) : undefined;
		const took = (erases && erase(text, key === "Backspace" ? "before" : "after", event.repeat)) || (event.key === "Escape" && (ringed !== undefined || selected !== undefined));
		if (!took) return setRinged(undefined);
		event.preventDefault();
		event.stopPropagation();
		if (event.key !== "Escape") return;
		setRinged(undefined);
		if (selected === undefined) return;
		// Roam lets go of it only when it sees another selection, and the cursor already stands beside it. So it's shown
		// one, and then the cursor where it was. In one step: no key or click of his comes between.
		const at = getSelection();
		const [node, offset] = [at?.anchorNode, at?.anchorOffset ?? 0];
		if (at == null || node == null) return;
		at.selectAllChildren(text);
		document.dispatchEvent(new Event("selectionchange"));
		at.collapse(node, offset);
		document.dispatchEvent(new Event("selectionchange"));
	});
	/** An erasing key that came without a key of its own, as from a phone's keyboard. */
	const onErase = useEffectEvent((event: InputEvent) => {
		const text = textOf(here);
		const [, side] = /^delete(?:Content|Word)(Backward|Forward)$/.exec(event.inputType) ?? [];
		if (text === null || side === undefined || !text.contains(event.target as Node) || event.isComposing) return;
		if (!erase(text, side === "Backward" ? "before" : "after", false)) return;
		event.preventDefault();
		event.stopPropagation();
	});
	useEffect(() => {
		if (rows.length === 0) return;
		const listen = (event: KeyboardEvent) => onKey(event);
		const letGo = () => setRinged(undefined);
		const input = (event: InputEvent) => onErase(event);
		document.addEventListener("keydown", listen, true);
		document.addEventListener("beforeinput", input, true);
		document.addEventListener("pointerdown", letGo, true);
		return () => {
			document.removeEventListener("keydown", listen, true);
			document.removeEventListener("beforeinput", input, true);
			document.removeEventListener("pointerdown", letGo, true);
		};
	}, [rows.length === 0]);

	const tell = (key: string, kind: Small["kind"] | undefined) =>
		setHow((was) => {
			if (was.get(key) === kind) return was;
			const now = new Map(was);
			if (kind === undefined) now.delete(key);
			else now.set(key, kind);
			return now;
		});
	return (
		<>
			<span hidden ref={here} />
			{rows.length === 0 ? null : (
				<div className={styles.pictures} data-rbf-pictures="" hidden={shown.size === 0}>
					{rows.filter(({ attached }) => attached).map((row) => (
						<BoxPicture
							key={row.key}
							onKind={tell}
							paler={goes.get(row.id) === "uploading"}
							remove={() => {
								remove(row.id);
								actions.focus({ at: "caret" });
							}}
							ringed={ringed === row.key || goes.get(row.id) === "selected"}
							row={row}
							nth={shown.get(row.id) ?? 0}
							workspace={where.workspace}
						/>
					))}
				</div>
			)}
			{over ? (
				<div className={styles.limit} data-rbf-limit="">
					{t("firstPictures")}
				</div>
			) : null}
		</>
	);
}

/** The pill of the one picture an arrow key or a click selected. Inside a longer selection each pill has Roam's mark too. */
function selectedPicture(text: HTMLElement): HTMLElement | undefined {
	if (getSelection()?.isCollapsed !== true) return undefined;
	const all = text.querySelectorAll<HTMLElement>("[data-chip-id][data-selected]");
	return all.length === 1 && all[0]!.hasAttribute(MARK) ? all[0] : undefined;
}

/** The id of the picture right beside the cursor, or of the selected one. */
function pictureBeside(text: HTMLElement, side: "before" | "after"): string | undefined {
	const selected = selectedPicture(text);
	if (selected !== undefined) return selected.dataset.chipId;
	const pills = [...text.querySelectorAll<HTMLElement>(`[${MARK}]`)];
	const selection = getSelection();
	if (selection === null || !selection.isCollapsed || !text.contains(selection.anchorNode)) return undefined;
	const cursor = selection.getRangeAt(0);
	for (const pill of side === "before" ? pills.reverse() : pills) {
		const between = document.createRange();
		between.selectNode(pill);
		between.collapse(side === "after");
		const order = cursor.compareBoundaryPoints(Range.START_TO_START, between);
		if (side === "before" ? order < 0 : order > 0) continue;
		if (side === "before") between.setEnd(cursor.startContainer, cursor.startOffset);
		else between.setStart(cursor.startContainer, cursor.startOffset);
		const words = between.toString().replace(/[\u200b\u2060\ufeff]/g, "").replaceAll("\u00a0", " ");
		// Roam puts a space after each picture, so the cursor stands after that.
		return words === "" || (side === "before" && words === " ") ? pill.dataset.chipId : undefined;
	}
	return undefined;
}

type BoxPictureProps = {
	readonly row: Row;
	readonly workspace: WorkspaceId;
	/** Its number, or 0 for one that isn't shown. */
	readonly nth: number;
	readonly paler: boolean;
	readonly ringed: boolean;
	readonly remove: () => void;
	readonly onKind: (key: string, kind: Small["kind"] | undefined) => void;
};

function BoxPicture({ row, workspace, nth, paler, ringed, remove, onKind }: BoxPictureProps) {
	const { t } = useMessages(messages);
	const small = useSmall(workspace, files.get(row.id)?.file, row.landed, !isPictureName(row.name));
	const src = small.kind === "drawn" ? small.src : undefined;
	useEffect(() => onKind(row.key, small.kind), [small.kind]);
	useEffect(() => () => onKind(row.key, undefined), []);
	if (nth === 0) return null;
	return (
		<span className={styles.picture} data-rbf-picture={src ? "shown" : "waiting"} data-paler={paler ? "" : undefined} data-ringed={ringed ? "" : undefined}>
			{src ? <img alt={`${nth}: ${row.name}`} draggable={false} src={src} /> : null}
			<Caption name={row.name} nth={nth} />
			<button aria-label={t("takeOut", nth, row.name)} className={styles.remove} data-rbf-remove="" onClick={remove} type="button">
				<RemoveIcon />
			</button>
		</span>
	);
}

/** Its number, and its name while he points at it. */
function Caption({ nth, name }: { readonly nth: number; readonly name: string }) {
	return (
		<span aria-hidden className={styles.caption}>
			<span data-rbf-nth="">{nth}</span>
			<span className={styles.name}>{name}</span>
		</span>
	);
}

/** One sent message that shows a file he attached: its entry, where the row goes, and the pills of those files. */
type Sent = { readonly entry: number; readonly place: HTMLElement; readonly pills: readonly HTMLElement[] };

const SENT = '[data-row-key^="e:"] [data-transcript-user] [data-mention-copy]:has([data-file-chip="place"])';
const nameOf = (pill: HTMLElement) => pill.querySelector('[data-file-chip="name"]')?.textContent ?? "";

/** The pictures in the messages he sent, in this chat. */
export function SentPictures({ where: { session, conversation } }: ComposerButtonProps) {
	const here = useRef<HTMLSpanElement>(null);
	const [sent, setSent] = useState<readonly Sent[]>([]);
	useEffect(() => {
		const chat = chatOf(here);
		if (chat === null) return;
		const now = new Map<Element, Sent>();
		const look = () => {
			const found = new Map<Element, HTMLElement[]>();
			for (const pill of chat.querySelectorAll<HTMLElement>(SENT)) {
				const row = pill.closest("[data-row-key]")!;
				found.set(row, [...(found.get(row) ?? []), pill]);
			}
			let changed = false;
			for (const [row, { place, pills }] of now) {
				const same = found.get(row);
				if (same?.length === pills.length && same.every((pill, i) => pill === pills[i]) && place.isConnected) continue;
				place.remove();
				now.delete(row);
				changed = true;
			}
			for (const [row, pills] of found) {
				if (now.has(row)) continue;
				// The part of the bubble that holds his words: a sender's name stays above the pictures.
				const bubble = row.querySelector("[data-transcript-user]")?.firstElementChild;
				const words = [...(bubble?.children ?? [])].find((part) => part.contains(pills[0]!));
				if (bubble == null || words === undefined) continue;
				const place = document.createElement("div");
				bubble.insertBefore(place, words);
				now.set(row, { entry: Number(row.getAttribute("data-row-key")!.slice(2)), place, pills });
				changed = true;
			}
			if (changed) setSent([...now.values()]);
		};
		look();
		// An agent's words come as many small changes. Only a whole row or a pill is worth a look.
		const isRow = (node: Node) => node instanceof Element && (node.matches("[data-row-key], [data-mention-copy]") || node.querySelector("[data-transcript-user], [data-mention-copy]") !== null);
		const seen = new MutationObserver((changes) => {
			if (changes.some(({ addedNodes, removedNodes }) => [...addedNodes, ...removedNodes].some(isRow))) look();
		});
		seen.observe(chat, { childList: true, subtree: true });
		return () => {
			seen.disconnect();
			for (const { place } of now.values()) place.remove();
		};
	}, []);
	return (
		<>
			<span hidden ref={here} />
			{session === undefined || conversation === undefined
				? null
				: sent.map((one) => createPortal(<SentRow conversation={conversation} sent={one} session={session} />, one.place, String(one.entry)))}
		</>
	);
}

/** What each sent message says about the files he attached. A sent message never changes. */
const saidBy = new Map<string, readonly SaidFile[]>();

function SentRow({ session, conversation, sent: { entry, pills } }: { readonly session: SessionId; readonly conversation: ConversationKey; readonly sent: Sent }) {
	const id = `${session} ${conversation} ${entry}`;
	const hold = useHeld(AgentConversation, { session, conversation }, NO_READ);
	const feed = hold.kind === "ready" ? hold.held : undefined;
	const reader = feed?.can.read;
	const { overlap } = useAction(feed);
	const [said, setSaid] = useState(saidBy.get(id));
	const [tries, setTries] = useState(0);
	useEffect(() => {
		if (reader === undefined || said !== undefined) return;
		let gone = false;
		void overlap((ctx) => reader.entries({ minEntry: entry as never, maxEntry: entry as never, limit: 1 }, ctx)).then((result) => {
			if (gone) return;
			if (result.kind !== "done") return void (tries < 2 && setTimeout(() => gone || setTries(tries + 1), 2000));
			const item = (result.value.items as readonly EntryRecord[]).find((one) => one.id === entry);
			const content = item?.model?.[0]?.content;
			const files = saidFiles(inputMentions(item), Array.isArray(content) ? (content as Parameters<typeof saidFiles>[1]) : []);
			saidBy.set(id, files);
			setSaid(files);
		});
		return () => {
			gone = true;
		};
	}, [reader, said, overlap, tries]);
	// Each pill says its name, so a picture never stands for another file.
	const fits = said === undefined || (said.length === pills.length && said.every(({ name }, i) => name === nameOf(pills[i]!)));
	if (!fits) return null;
	const all = pills.flatMap((pill, i) => {
		const name = nameOf(pill);
		// Until Roam has answered, a gray place for what looks like a picture, so that nothing jumps.
		const file = said?.[i];
		return file?.nth !== undefined || (said === undefined && isPictureName(name)) ? [{ i, name, nth: file?.nth, landed: file?.landed, pill }] : [];
	});
	const shown = (said === undefined ? all.slice(0, 4) : all);
	if (shown.length === 0) return null;
	return (
		<div className={styles.sent} data-rbf-sent="">
			{shown.map(({ i, name, nth, landed, pill }, at) => (
				<SentPicture key={i} landed={landed} name={name} nth={nth ?? at + 1} pill={pill} workspace={session as unknown as WorkspaceId} />
			))}
		</div>
	);
}

type SentPictureProps = {
	readonly name: string;
	readonly nth: number;
	readonly landed: Landed | undefined;
	readonly pill: HTMLElement;
	readonly workspace: WorkspaceId;
};

function SentPicture({ name, nth, landed, pill, workspace }: SentPictureProps) {
	const { t } = useMessages(messages);
	const button = useRef<HTMLButtonElement>(null);
	const small = useSmall(workspace, undefined, landed);
	const src = small.kind === "drawn" ? small.src : undefined;
	// One we can't draw keeps its place in the count, and Roam's name.
	const stands = small.kind === "drawn" || small.kind === "drawing";
	useLayoutEffect(() => {
		number(pill, stands ? nth : 0);
		return () => number(pill, 0);
	}, [pill, nth, stands]);
	if (!stands) return null;
	return (
		<button
			aria-label={t("openPicture", nth, name)}
			className={styles.picture}
			data-rbf-picture={src ? "shown" : "waiting"}
			onClick={() => {
				// Roam opens it full screen, and gives the keys back to its own pill.
				afterDialog(() => button.current?.focus());
				pill.click();
			}}
			ref={button}
			type="button"
		>
			{src ? <img alt="" draggable={false} src={src} /> : null}
			<Caption name={name} nth={nth} />
		</button>
	);
}

/** Runs `then` once the next dialog that opens has closed. */
function afterDialog(then: () => void) {
	let open = false;
	const seen = new MutationObserver(() => {
		const now = document.querySelector('[role="dialog"]') !== null;
		if (open && !now) {
			seen.disconnect();
			// After Roam's own move of the keys.
			requestAnimationFrame(() => requestAnimationFrame(then));
		}
		open = now;
	});
	seen.observe(document.body, { childList: true, subtree: true });
	setTimeout(() => {
		if (!open) seen.disconnect();
	}, 3000);
}
