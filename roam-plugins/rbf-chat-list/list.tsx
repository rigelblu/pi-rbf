// His chats, group by group, and everything he can do to one of them.
import { arr, obj, type SessionId, str, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionMention, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ConfirmSheet, ManageDialog, Menu, MoveDialog, navigate, preHoldLocate, useLinks, useMessages, usePageSlot, usePopup, usePreHold } from "@earendil-works/pi-roam/v1/web";
import type { RailModel } from "@earendil-works/pi-roam/v1/web/coding";
import { dragMentions } from "@earendil-works/pi-roam/v1/web/mentions";
import { WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent, memo, type PointerEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Acts } from "./acts.ts";
import { type Chats, useKept, useLost, web } from "./chats.ts";
import { Chevron, DragDots, Hand, NewIcon, StatusCircle, Triangle } from "./icons.tsx";
import { type ChatItem, type Folds, fold, type HeadingItem, hiding, isFolded, type Item, itemsOf, NO_FOLDS, type Sign } from "./items.ts";
import { ChatMenu, type MenuDoes, type MenuPage, statusLabel } from "./menus.tsx";
import { messages } from "./plugin.ts";
import { reasonOf } from "./roam.ts";
import { dayText, clockAt } from "./rules.ts";
import { type Card, Tips } from "./tips.tsx";
import { type Given, TopRow } from "./top.tsx";
import styles from "./web.module.css";
import { dateText, timeText, wakeText, wholeWakeText } from "./words.ts";

/** What he folded, on this device. */
const FoldSlot = web.pageSlot<Folds>("folds", { initial: NO_FOLDS, stored: { version: 1, schema: obj({ open: arr(str()), folded: arr(str()) }) } });

const DRAG = "application/x-rbf-chat-list";
const LOADING_AFTER_MS = 400;

type MenuAt = { readonly session: string; readonly page: MenuPage; readonly x: number; readonly y: number; readonly height: number };
type Window = { readonly kind: "share" | "move" | "remove"; readonly session: string };

/** The rows of before where nothing in them changed, so they aren't drawn again. */
function useSteady(items: readonly Item[]): readonly Item[] {
	const before = useRef(new Map<string, Item>());
	return useMemo(() => {
		const steady = items.map((item) => {
			const was = before.current.get(`${item.kind} ${item.id}`);
			return was !== undefined && (Object.keys(item) as (keyof Item)[]).every((key) => was[key] === item[key]) ? was : item;
		});
		before.current = new Map(steady.map((item) => [`${item.kind} ${item.id}`, item]));
		return steady;
	}, [items]);
}

/** The day it is, so that "tomorrow" becomes a time after midnight. */
function useToday(zone: string): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow((before) => (dayText(clockAt(before, zone)) === dayText(clockAt(Date.now(), zone)) ? before : Date.now())), 60_000);
		return () => clearInterval(timer);
	}, [zone]);
	return now;
}

export function List({ model, given }: { readonly model: RailModel; readonly given: Given }) {
	const page = useSyncExternalStore(given.page.subscribe, given.page.read);
	// An empty list would say he has no chats. An error brings Roam's own list back.
	if (page?.chats.state === "failed") throw new Error("rbf.chat-list: Roam couldn't list the chats");
	return page === undefined ? null : <ListOfChats {...page} given={given} model={model} />;
}

function ListOfChats({ model, given, chats, acts }: { readonly model: RailModel; readonly given: Given; readonly chats: Chats; readonly acts: Acts }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const preHold = usePreHold();
	useKept(chats);
	const lost = useLost();
	const [folds, setFolds] = usePageSlot(FoldSlot);
	const nameOf = useCallback((session: string) => chats.rows.get(session)?.name ?? "", [chats.rows]);
	const items = useSteady(useMemo(() => itemsOf(chats.groups, chats.line, folds, chats.open, nameOf), [chats.groups, chats.line, folds, chats.open, nameOf]));
	const today = useToday(chats.zone);
	const root = useRef<HTMLElement>(null);
	const tree = useRef<HTMLDivElement>(null);
	const [menu, setMenu] = useState<MenuAt>();
	const popup = usePopup();
	const [renaming, setRenaming] = useState("");
	const [picking, setPicking] = useState("");
	const [window_, setWindow] = useState<Window>();
	const [drop, setDrop] = useState<string>();
	/** Rename and Roam's windows take the cursor, so the closing menu must not give it back to the row. */
	const cursorGoes = useRef(false);
	const hrefOf = useCallback((session: string) => links.href({ kind: "workspace", workspace: session as WorkspaceId }), [links]);
	const now = useRef({ chats, items, folds, menu });
	now.current = { chats, items, folds, menu };

	const open = (session: string) => navigate(hrefOf(session));
	const focusRow = (id: string) => requestAnimationFrame(() => tree.current?.querySelector<HTMLElement>(`[data-rbf-stop="${id}"]`)?.focus());

	// Opening a chat that is in the list, by any way, shows it there: unfolded, and in view.
	const openChat = chats.chats.has(chats.open) || chats.groups.draft.some(({ row }) => row.session === chats.open) ? chats.open : "";
	useEffect(() => {
		if (openChat === "") return;
		const { chats, folds } = now.current;
		const shut = hiding(openChat, chats.groups, folds);
		if (shut.length > 0) setFolds((before) => shut.reduce((all, id) => fold(all, id, false), before));
	}, [openChat, setFolds]);
	const shows = items.some(({ id }) => id === openChat);
	useLayoutEffect(() => {
		if (shows) tree.current?.querySelector(`[data-rbf-chat="${openChat}"]`)?.scrollIntoView({ block: "nearest" });
	}, [openChat, shows]);

	const { change } = acts;

	const startNew = async (under: string) => {
		const made = await acts.make(under);
		if (made === undefined) return;
		if (under !== "") setFolds((before) => fold(before, under, false));
		open(made);
	};
	const bringBack = async (session: string) => {
		const chat = now.current.chats.chats.get(session);
		if (chat !== undefined && (await acts.bringBack(chat))) open(session);
	};
	/** Where he goes when he puts away the chat he's in: the one above it, or else below. */
	const above = (session: string) => {
		const rows = now.current.items.filter((item): item is ChatItem => item.kind === "chat");
		const at = rows.findIndex(({ id }) => id === session);
		const under = new Set(now.current.chats.chats.get(session) === undefined ? [] : allUnder(now.current.chats, session));
		const others = [...rows.slice(0, Math.max(at, 0)).reverse(), ...rows.slice(at + 1)].filter(({ id, group }) => !under.has(id) && group !== "archived" && group !== "draft");
		return others[0]?.id;
	};
	/** Takes him out of `going`, which are about to go. What it answers brings him back, if his chat isn't one that `went`. */
	const leave = (session: string, going: readonly string[]): ((went: readonly string[]) => void) => {
		const was = now.current.chats.open;
		if (!going.includes(was)) return () => undefined;
		const next = above(session);
		navigate(next === undefined ? links.href({ kind: "workspace", workspace: model.root }) : hrefOf(next));
		return (went) => {
			if (!went.includes(was) && now.current.chats.open === (next ?? model.root)) open(was);
		};
	};

	const openMenu = (session: string, page: MenuPage, at: DOMRect | { readonly left: number; readonly top: number; readonly height: number }) => {
		cursorGoes.current = false;
		setMenu({ session, page, x: at.left, y: at.top, height: at.height });
		popup.onOpenChange(true);
	};
	const closeMenu = () => popup.onOpenChange(false);
	const showWindow = (kind: Window["kind"], session: string) => {
		cursorGoes.current = true;
		setWindow({ kind, session });
	};
	const menuItem = menu === undefined ? undefined : items.find((item): item is ChatItem => item.kind === "chat" && item.id === menu.session);
	const does = (session: string): MenuDoes => ({
		pin: (pinned) => void change(session, pinned ? { kind: "pin", before: "" } : { kind: "unpin" }),
		mark: (as) => void (as === "read" ? acts.read(session) : acts.unread(session)),
		rename: () => {
			cursorGoes.current = true;
			setRenaming(session);
		},
		share: () => showWindow("share", session),
		move: () => showWindow("move", session),
		remove: () => showWindow("remove", session),
		status: (status) => void change(session, { kind: "status", status }),
		sleep: (sleep) => void change(session, { kind: "sleep", sleep }),
		pickChat: () => setPicking(session),
		archive: () => {
			const chat = now.current.chats.chats.get(session);
			if (chat === undefined) return;
			const next = above(session);
			const back = leave(session, allUnder(now.current.chats, session));
			void acts.archive(chat).then((went) => (went.includes(session) ? next !== undefined && focusRow(next) : back(went)));
		},
		bringBack: () => void bringBack(session),
	});

	useEffect(() => {
		if (picking === "") return;
		const onKey = (event: globalThis.KeyboardEvent) => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			event.stopPropagation();
			setPicking("");
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, [picking]);

	const sessionAt = (target: EventTarget) => (target as Element).closest<HTMLElement>("[data-rbf-chat]")?.dataset.rbfChat;
	const onClick = (event: MouseEvent) => {
		const session = sessionAt(event.target);
		if (session === undefined) return;
		if (picking !== "") {
			event.preventDefault();
			if (!chats.chats.has(session)) return;
			if (session !== picking) void change(picking, { kind: "sleep", sleep: { until: "chat", after: session } });
			return setPicking("");
		}
		const button = (event.target as Element).closest<HTMLElement>("[data-rbf-do]");
		switch (button?.dataset.rbfDo) {
			case "circle":
				// In Archived he can only bring it back: with another status it would still stand there.
				return openMenu(session, chats.rows.get(session)?.archivedAt ? "chat" : "status", button.getBoundingClientRect());
			case "fold":
				return setFolds((before) => fold(before, session, !isFolded(session, before)));
			case "new":
				return void startNew(session);
		}
		const plain = !(event.metaKey || event.ctrlKey || event.shiftKey);
		if (chats.rows.get(session)?.archivedAt && plain) {
			event.preventDefault();
			void bringBack(session);
		} else if ((event.target as Element).closest("a, button, input, [role=alert]") === null) {
			// A sign stands above the row's link, for its tooltip.
			open(session);
		}
	};
	const onContextMenu = (event: MouseEvent) => {
		const session = sessionAt(event.target);
		if (session === undefined || renaming === session) return;
		event.preventDefault();
		openMenu(session, "chat", { left: event.clientX, top: event.clientY, height: 0 });
	};
	const onPointerDown = (event: PointerEvent) => {
		const session = sessionAt(event.target);
		if (event.button === 0 && session !== undefined && (event.target as Element).closest("a") !== null && !chats.rows.get(session)?.archivedAt) preHoldLocate(preHold, { kind: "workspace", workspace: session as WorkspaceId });
	};

	const onKeyDown = (event: KeyboardEvent) => {
		const stop = (event.target as Element).closest<HTMLElement>("[data-rbf-stop]");
		if (stop === null) return;
		const id = stop.dataset.rbfStop!;
		const item = items.find((one) => one.id === id);
		if (event.metaKey && !event.shiftKey && !event.altKey && !event.ctrlKey && event.key.toLowerCase() === "z") {
			event.preventDefault();
			return void acts.undo();
		}
		if (item === undefined || event.metaKey || event.ctrlKey) return;
		const stops = [...(tree.current?.querySelectorAll<HTMLElement>("[data-rbf-stop]") ?? [])];
		const at = stops.indexOf(stop);
		const done = () => event.preventDefault();
		if (event.altKey) {
			if (item.kind !== "chat" || item.group !== "pinned" || item.depth > 0 || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
			done();
			const pins = chats.groups.pinned.map(({ row }) => row.session);
			const place = pins.indexOf(id) + (event.key === "ArrowUp" ? -1 : 2);
			if (place < 0 || place > pins.length) return;
			void change(id, { kind: "pin", before: pins[place] ?? "" }).then(() => focusRow(id));
			return;
		}
		const canFold = item.kind === "heading" || item.threads > 0;
		const setFolded = (to: boolean) => setFolds((before) => fold(before, id, to));
		switch (event.key) {
			case "ArrowDown":
				return done(), stops[at + 1]?.focus();
			case "ArrowUp":
				return done(), stops[at - 1]?.focus();
			case "ArrowRight":
				return done(), canFold && (item.folded ? setFolded(false) : stops[at + 1]?.focus());
			case "ArrowLeft": {
				done();
				if (canFold && !item.folded) return setFolded(true);
				const depth = item.kind === "chat" ? item.depth : 0;
				const parent = items.slice(0, items.indexOf(item)).findLast((one) => (one.kind === "chat" && one.depth < depth) || (depth === 0 && one.kind === "heading"));
				if (parent !== undefined) stops.find(({ dataset }) => dataset.rbfStop === parent.id)?.focus();
				return;
			}
			case "ContextMenu":
			case "F10": {
				if (event.key === "F10" && !event.shiftKey) return;
				done();
				if (item.kind === "chat") openMenu(id, "chat", stop.getBoundingClientRect());
			}
		}
	};

	const dragged = useRef("");
	const onDragStart = (event: DragEvent) => {
		const session = sessionAt(event.target);
		const item = items.find((one): one is ChatItem => one.kind === "chat" && one.id === session);
		if (session === undefined || item === undefined) return;
		const workspace = session as WorkspaceId;
		const parent = chats.parents.get(session) ?? model.root;
		const address = new URL(hrefOf(session), location.origin).href;
		dragMentions(event.dataTransfer, { from: workspace, mentions: [{ kind: "mention", type: SessionMention.name, subject: { session: session as SessionId }, label: item.name || t("draft") }] }, address);
		event.dataTransfer.setData("text/uri-list", address);
		event.dataTransfer.setData(DRAG, parent);
		event.dataTransfer.effectAllowed = "copyMove";
		dragged.current = item.group === "pinned" && item.depth === 0 ? session : "";
		setDrop(undefined);
	};
	/** The pinned chat he'd put it before. "": after the last. */
	const dropAt = (event: DragEvent): string | undefined => {
		if (dragged.current === "") return undefined;
		const rows = [...(tree.current?.querySelectorAll<HTMLElement>('[data-group="pinned"][data-depth="0"]') ?? [])];
		const last = [...(tree.current?.querySelectorAll<HTMLElement>('[data-group="pinned"]') ?? [])].at(-1);
		if (last === undefined || event.clientY > last.getBoundingClientRect().bottom + 30 || event.clientY < rows[0]!.getBoundingClientRect().top - 30) return undefined;
		const next = rows.find((row) => event.clientY < row.getBoundingClientRect().top + row.offsetHeight / 2);
		return next?.dataset.rbfChat ?? "";
	};
	const onDragOver = (event: DragEvent) => {
		const before = dropAt(event);
		setDrop(before);
		if (before === undefined) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = "move";
	};
	const onDrop = (event: DragEvent) => {
		const before = dropAt(event);
		const session = dragged.current;
		setDrop(undefined);
		if (before === undefined || before === session) return;
		event.preventDefault();
		void change(session, { kind: "pin", before });
	};
	const onDragEnd = () => {
		dragged.current = "";
		setDrop(undefined);
	};

	const tipOf = (tip: string): string => {
		const [kind, session = ""] = tip.split(" ");
		const item = now.current.items.find((one): one is ChatItem => one.kind === "chat" && one.id === session);
		if (kind === "new") return t("newThread");
		if (item === undefined) return "";
		if (kind === "circle") return circleTip(item, t, chats.zone);
		if (kind === "place") return t("placeSince", item.place, sinceText(item.since, chats.zone));
		return t(item.sign === "asks" ? "asks" : item.sign === "broke" ? "broke" : "works");
	};
	const cardOf = (session: string): Card | undefined => {
		const row = chats.rows.get(session);
		if (row === undefined || renaming === session) return undefined;
		const draft = chats.groups.draft.find(({ row }) => row.session === session);
		if (draft !== undefined) return draft.row.name === "" ? undefined : { session: session as SessionId, name: draft.row.name, asks: "", broke: undefined, archived: false, open: session === openChat };
		const listed = chats.listed.get(session);
		return { session: session as SessionId, name: row.name, archived: row.archivedAt > 0, open: session === openChat, asks: chats.asks.get(session as SessionId)?.words ?? "", broke: row.attention === "failed" && listed !== undefined ? reasonOf(listed) : undefined };
	};

	const drafts = chats.groups.draft.length;
	// A draft that goes while he points at the list leaves its room behind, or every row would jump from under his pointer.
	const points = useRef(false);
	const [room, setRoom] = useState({ drafts, left: 0 });
	if (room.drafts !== drafts) setRoom({ drafts, left: points.current ? Math.max(0, room.drafts + room.left - drafts) : 0 });
	// On the element itself: React also counts the menu and the windows as the list, and never says that he left them.
	useEffect(() => {
		const nav = root.current;
		if (nav === null) return;
		const enter = () => {
			points.current = true;
		};
		const leave = () => {
			points.current = false;
			setRoom((before) => (before.left === 0 ? before : { ...before, left: 0 }));
		};
		nav.addEventListener("pointerenter", enter);
		nav.addEventListener("pointerleave", leave);
		return () => {
			nav.removeEventListener("pointerenter", enter);
			nav.removeEventListener("pointerleave", leave);
		};
	}, []);

	const firstStop = items.find(({ id }) => id === openChat)?.id ?? items[0]?.id;
	const { refusal } = acts;
	const windowRow = window_ === undefined ? undefined : chats.rows.get(window_.session);
	const deletesDraft = chats.groups.draft.some(({ row }) => row.session === window_?.session);
	const anchor = useMemo(() => (menu === undefined ? undefined : { getBoundingClientRect: () => new DOMRect(menu.x, menu.y, 0, menu.height) }), [menu]);

	return (
		<nav aria-label={t("list")} className={styles.list} data-offline={lost || undefined} data-rbf-chats={chats.whole ? "whole" : chats.state}
			ref={root}>
			<TopRow given={given.inbox} asks={chats.line.filter(({ wait }) => wait.kind === "asks").length} makeNew={() => void startNew("")} pending={acts.pending} waits={chats.line.length} />
			{picking === "" ? null : <div className={styles.note} role="status">{t("clickTheChat")}</div>}
			{chats.noFacts ? <div className={styles.note} role="status">{t("noGroups")}</div> : null}
			{refusal !== undefined && !items.some(({ id }) => id === refusal.session) ? <Refused text={refusal.text} /> : null}
			<div className={styles.tree} data-picking={picking !== "" || undefined} onClick={onClick} onContextMenu={onContextMenu} onDragEnd={onDragEnd} onDragLeave={() => setDrop(undefined)} onDragOver={onDragOver} onDragStart={onDragStart} onDrop={onDrop} onKeyDown={onKeyDown} onPointerDown={onPointerDown} ref={tree} role="tree" aria-label={t("list")}>
				{chats.state === "loading" ? <Loading /> : items.length === 0 ? <div className={styles.none}>{t("noChats")}</div> : null}
				{items.flatMap((item, i) => {
					const roomAbove = i === drafts && room.left > 0 ? <DraftRoom key="room" rows={room.left} /> : null;
					const drawn = item.kind === "heading" ? (
						<Heading item={item} key={item.id} onFold={() => setFolds((before) => fold(before, item.id, !item.folded))} stop={item.id === firstStop} />
					) : (
						<ChatRow
							dropLine={drop === undefined || item.group !== "pinned" ? "" : drop === item.id ? "above" : drop === "" && items[i + 1]?.kind !== "chat" ? "below" : drop === "" && (items[i + 1] as ChatItem).group !== "pinned" ? "below" : ""}
							href={hrefOf(item.id)}
							item={item}
							key={item.id}
							refused={refusal?.session === item.id ? refusal.text : ""}
							stop={item.id === firstStop}
							wakes={item.status !== "snoozed" ? "" : item.wakeAt > 0 ? wakeText(item.wakeAt, Math.max(today, 0), chats.zone, t("tomorrow")) : item.after === "" ? "" : t("after", item.after)}
						>
							{renaming === item.id ? <RenameField acts={acts} done={() => { setRenaming(""); focusRow(item.id); }} name={item.name} session={item.id} /> : null}
						</ChatRow>
					);
					return roomAbove === null ? [drawn] : [roomAbove, drawn];
				})}
			</div>
			<Tips cardOf={cardOf} list={root} tipOf={tipOf} />
			<Menu.Root popup={popup}>
				{menu === undefined || menuItem === undefined ? null : (
					<Menu.Portal>
						<Menu.Positioner align="start" anchor={anchor} side="bottom" sideOffset={menu.height > 0 ? 8 : 2}>
							<Menu.Popup className={`${styles.menu} ${menu.page === "snooze" || menu.page === "day" ? styles.wide : ""}`} data-rbf-menu={menu.page} finalFocus={() => !cursorGoes.current && (tree.current?.querySelector<HTMLElement>(`[data-rbf-stop="${menu.session}"]`) ?? true)}>
								<ChatMenu canArchive={chats.whole} close={closeMenu} does={does(menu.session)} item={menuItem} page={menu.page} setPage={(page) => setMenu({ ...menu, page })} zone={chats.zone} />
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				)}
			</Menu.Root>
			{window_ === undefined || windowRow === undefined ? null : window_.kind === "share" ? (
				<ManageDialog onClose={() => setWindow(undefined)} workspace={window_.session as WorkspaceId} />
			) : window_.kind === "move" ? (
				<MoveDialog kind={SessionWorkspace.name} moving="workspace" onClose={() => setWindow(undefined)} parent={chats.parents.get(window_.session)!} workspace={window_.session as WorkspaceId} />
			) : (
				<ConfirmSheet
					act={t("delete")}
					data={{ "data-rbf-delete": "" }}
					onClose={() => setWindow(undefined)}
					onConfirm={(ctx) => {
						// Its threads stay, so he does too if he's in one.
						const back = leave(window_.session, [window_.session]);
						return acts.remove(window_.session, ctx).catch((error: unknown) => {
							back([]);
							throw error;
						});
					}}
					text={t(deletesDraft ? "deleteDraftText" : "deleteText")}
					title={deletesDraft ? t("deleteDraft") : t("deleteTitle", windowRow.name)}
				/>
			)}
		</nav>
	);
}

const allUnder = (chats: Chats, session: string): readonly string[] => {
	const chat = chats.chats.get(session);
	return chat === undefined ? [session] : [session, ...chat.threads.flatMap(({ row }) => allUnder(chats, row.session))];
};

const useWords = () => useMessages(messages).t;
type Words = ReturnType<typeof useWords>;

function circleTip(item: ChatItem, t: Words, zone: string): string {
	const status: string = t(statusLabel(item.status));
	if (item.status === "snoozed" && item.wakeAt > 0) return t("snoozedUntil", wholeWakeText(item.wakeAt, Date.now(), zone, t("tomorrow")));
	if (item.status === "snoozed" && item.after !== "") return t("snoozedAfter", item.after);
	return item.keptBy === "" ? status : t("keptInDoing", status, item.keptBy);
}

const sinceText = (since: number, zone: string) => (dayText(clockAt(since, zone)) === dayText(clockAt(Date.now(), zone)) ? timeText(since, zone) : dateText(since, zone));

const Refused = ({ text }: { readonly text: string }) => <div className={styles.refused} role="alert">{text}</div>;

function Loading() {
	const { t } = useMessages(messages);
	const [late, setLate] = useState(false);
	useEffect(() => {
		const timer = setTimeout(() => setLate(true), LOADING_AFTER_MS);
		return () => clearTimeout(timer);
	}, []);
	return late ? <div className={styles.none}>{t("loading")}</div> : null;
}

/** As high as `rows` drafts. */
const DraftRoom = ({ rows }: { readonly rows: number }) => <div aria-hidden className={styles.slot} data-rbf-room={rows}><div className={styles.room} data-group="draft" style={{ "--rows": rows } as CSSProperties} /></div>;

const HEADINGS: Readonly<Record<HeadingItem["id"], "draft" | "pinned" | "doing" | "snoozed" | "next" | "recentlyClosed" | "archived" | "noStatus">> = { draft: "draft", pinned: "pinned", new: "noStatus", doing: "doing", snoozed: "snoozed", next: "next", closed: "recentlyClosed", archived: "archived" };

const Heading = memo(function Heading({ item, onFold, stop }: { readonly item: HeadingItem; readonly onFold: () => void; readonly stop: boolean }) {
	const { t } = useMessages(messages);
	return (
		<button aria-expanded={!item.folded} aria-level={1} className={styles.heading} data-folded={item.folded || undefined} data-group={item.id} data-rbf-heading={item.id} data-rbf-stop={item.id} onClick={onFold} role="treeitem" tabIndex={stop ? 0 : -1} type="button">
			<span className={styles.headingName}>{t(HEADINGS[item.id])}</span>
			<span className={styles.count} data-rbf-count="">{item.count}</span>
			<span className={styles.chevron}><Chevron folded={item.folded} /></span>
			<span className={styles.space} />
			<Signs place={item.place} sign={item.sign} />
		</button>
	);
});

function Signs({ sign, place, session }: { readonly sign: Sign; readonly place: number; readonly session?: string }) {
	if (sign === "" && place === 0) return null;
	return (
		<span className={styles.signs} data-rbf-signs="">
			{sign === "" ? null : (
				<span className={styles.sign} data-rbf-tip={session === undefined ? undefined : `sign ${session}`}>
					{sign === "asks" ? <Hand /> : sign === "broke" ? <Triangle /> : <span className={styles.works} data-rbf-sign="works"><WorkingMark working /></span>}
				</span>
			)}
			{place === 0 ? null : <span className={styles.place} data-rbf-place={place} data-rbf-tip={session === undefined ? undefined : `place ${session}`}>{place}</span>}
		</span>
	);
}

const ChatRow = memo(function ChatRow({ item, href, wakes, refused, stop, dropLine, children }: { readonly item: ChatItem; readonly href: string; readonly wakes: string; readonly refused: string; readonly stop: boolean; readonly dropLine: "" | "above" | "below"; readonly children?: ReactNode }) {
	const { t } = useMessages(messages);
	const { id, depth, threads, folded, sign, place } = item;
	const isDraft = item.group === "draft";
	const label = isDraft ? [t("draft"), item.name].filter((part) => part !== "").join(": ") : [item.name, t(statusLabel(item.status)), sign === "" ? (place > 0 ? t("finished") : "") : t(sign), place > 0 ? t("placeInLine", place) : "", wakes].filter((part) => part !== "").join(", ");
	return (
		<div className={styles.slot} data-drop={dropLine || undefined} data-rbf-drawn="">
			<div className={styles.row} data-depth={depth} data-group={item.group} data-open={item.open || undefined} data-rbf-chat={id} data-stands={item.stands || undefined} data-status={item.status} style={{ "--depth": depth } as CSSProperties}>
				<span aria-hidden className={styles.lines} data-open-thread={item.openThread || undefined} data-status={item.topStatus}>
					{[...item.lines].map((more, level) => <span className={level === depth - 1 ? styles.elbow : styles.line} data-more={more === "1" || undefined} key={level} style={{ "--level": level } as CSSProperties} />)}
					{threads > 0 && !folded ? <span className={styles.stem} style={{ "--level": depth } as CSSProperties} /> : null}
				</span>
				{item.group === "pinned" && depth === 0 ? <span className={styles.dots} data-rbf-dots=""><DragDots /></span> : null}
				{isDraft ? <span aria-hidden className={styles.draft} data-rbf-draft=""><NewIcon /></span> : (
					<button aria-label={`${t("status")}: ${t(statusLabel(item.status))}`} className={styles.circle} data-rbf-do="circle" data-rbf-tip={`circle ${id}`} tabIndex={-1} type="button">
						<StatusCircle status={item.status} />
					</button>
				)}
				{children ?? (
					<a aria-expanded={threads > 0 ? !folded : undefined} aria-label={label} aria-level={item.group === "new" || isDraft ? depth + 1 : depth + 2} aria-selected={item.open} className={styles.link} data-rbf-card={id} data-rbf-stop={id} draggable href={href} role="treeitem" tabIndex={stop ? 0 : -1}>
						{item.name || t("draft")}
					</a>
				)}
				{threads > 0 ? (
					<button aria-hidden className={styles.fold} data-folded={folded || undefined} data-rbf-do="fold" tabIndex={-1} type="button">
						{folded ? <span>{threads}</span> : null}
						<Chevron folded={folded} />
					</button>
				) : null}
				<span className={styles.space} />
				{item.group === "archived" || isDraft ? null : (
					<button aria-label={t("newThread")} className={styles.pencil} data-rbf-do="new" data-rbf-tip={`new ${id}`} tabIndex={-1} type="button">
						<NewIcon />
					</button>
				)}
				{wakes !== "" && sign === "" && place === 0 ? <span className={styles.wakes} data-rbf-wakes="">{wakes}</span> : <Signs place={place} session={id} sign={sign} />}
			</div>
			{refused === "" ? null : <Refused text={refused} />}
		</div>
	);
});

function RenameField({ session, name, acts, done }: { readonly session: string; readonly name: string; readonly acts: Acts; readonly done: () => void }) {
	const { t } = useMessages(messages);
	const [draft, setDraft] = useState(name);
	const ended = useRef(false);
	const end = async (save: boolean) => {
		if (ended.current) return;
		ended.current = true;
		const next = draft.trim();
		if (save && next !== "" && next !== name && !(await acts.rename(session, next))) {
			ended.current = false;
			return;
		}
		done();
	};
	return (
		<input
			aria-label={t("rename")}
			className={styles.rename}
			data-rbf-rename=""
			// biome-ignore lint/a11y/noAutofocus: he just picked Rename.
			autoFocus
			onBlur={() => void end(true)}
			onChange={(event) => setDraft(event.target.value)}
			onFocus={(event) => event.target.select()}
			onKeyDown={(event) => {
				event.stopPropagation();
				if (event.nativeEvent.isComposing) return;
				if (event.key === "Enter") void end(true);
				if (event.key === "Escape") void end(false);
			}}
			value={draft}
		/>
	);
}
