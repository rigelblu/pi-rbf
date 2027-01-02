// Where a chat works: the lines at the bottom of its card, and the card over the text box that the button opens there.
import { type KindName, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { plugin, Popover, useMe, useMessages, usePopup, useThings } from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { shownChoice, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { type ComponentProps, type ComponentType, type KeyboardEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLate } from "./chats.ts";
import { DownIcon, SmallCheckIcon } from "./icons.tsx";
import { FolderMenu, WorktreeMenu } from "./place-menus.tsx";
import { isScratch, lastPart, treeOf, type WhereWord, wordsOf } from "./place-rules.ts";
import { chatList, messages } from "./plugin.ts";
import { useAgent, useMoves, useSpots, useWhereabouts, type Whereabouts } from "./use-place.ts";
import styles from "./web.module.css";

type LineId = "model" | "context" | "repo" | "worktree" | "branch" | "folder" | "machine" | "where";
type Line = {
	readonly id: LineId;
	readonly value: string;
	/** What a double-click copies, when it isn't the value. */
	readonly copies?: string;
	readonly tip?: string;
	/** He can change it, so it has an arrow. */
	readonly opens?: boolean;
};
export type MenuId = "" | "worktree" | "folder";

const LABEL = { model: "model", context: "context", repo: "repo", worktree: "worktree", branch: "branch", folder: "folder", machine: "machine", where: "where" } as const satisfies Record<LineId, string>;
const COPIED_MS = 1000;
const MOVED_MS = 150;
/** AGY's own plugin runs its chats, and keeps each in the folder it started in. */
const AGY = { kind: AgentKind.kind, name: "rbf.agy.agy" as KindName };

/** How full a chat is, from the ring under its text box. `at`: something on that line, "open" when only its page is known, and nothing when it has none. */
function usePercent(session: SessionId, at: RefObject<HTMLElement | null> | "open" | undefined): string {
	const [percent, setPercent] = useState("");
	useEffect(() => {
		if (at === undefined) return;
		const ring = (): Element | undefined => {
			const all = at === "open" ? [...document.querySelectorAll(`:is([data-coding-session="${session}"], [data-transcript-session="${session}"]) [data-composer-footer]`)].filter((line) => line.closest("[data-subagents-pane]") === null) : [at.current?.closest("[data-composer-footer]")];
			return all.length === 1 ? (all[0]?.querySelector('[data-figure="context"][data-rbf-percent]') ?? undefined) : undefined;
		};
		const read = () => setPercent(ring()?.getAttribute("data-rbf-percent") ?? "");
		read();
		const observer = new MutationObserver(read);
		observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-rbf-percent"] });
		return () => observer.disconnect();
	}, [session, at]);
	return at === undefined ? "" : percent;
}

type LinesProps = {
	readonly session: SessionId;
	readonly conversation?: ConversationKey;
	readonly percentAt: RefObject<HTMLElement | null> | "open" | undefined;
	/** Over the text box: its menus open upwards, and each line he can change shows its key. */
	readonly over: boolean;
	readonly menu: MenuId;
	readonly setMenu: (menu: MenuId) => void;
};

/** The model a conversation runs on: its own, else the chat's. */
function choiceOf({ settings, conversations, model }: NonNullable<ReturnType<typeof useAgent>>["data"], conversation: ConversationKey | undefined) {
	const of = (row: { readonly conversation: ConversationKey }) => row.conversation === conversation;
	return settings.rows.find(of)?.model ?? conversations.rows.find(of)?.model ?? model;
}

/** The three groups, parted by space alone. */
export function WhereLines({ session, conversation: given, percentAt, over, menu, setMenu }: LinesProps) {
	const { t } = useMessages(messages);
	const workspace = session as unknown as WorkspaceId;
	const { state, conversation, at, place, sure, slow } = useWhereabouts(session, given);
	const agent = useAgent(session);
	const models = useSessionModels(workspace, "own");
	const machines = useMachines(workspace);
	const devices = useThings(workspace, { kind: ThisDevice });
	const agys = useThings(workspace, { kind: AGY });
	const percent = usePercent(session, percentAt);
	const moves = useMoves(agent, conversation);
	const root = useRef<HTMLDivElement>(null);
	const touched = useRef(false);
	const cameFrom = useRef<HTMLElement | null>(null);
	const first = state !== "ready" || agent === undefined ? "" : place?.kind === "repo" ? "worktree" : "folder";
	useEffect(() => {
		// The keys start on what he most likely came to change, also when it's there a moment after the card.
		if (over && first !== "" && !touched.current) (root.current?.querySelector<HTMLElement>(`[data-rbf-line="${first}"]`) ?? null)?.focus();
	}, [over, first]);
	const choice = agent === undefined ? null : choiceOf(agent.data, conversation);
	const isAgy = choice !== null && agys.kind === "ready" && agys.rows.some(({ thing }) => thing === (choice.provider as string));
	const machine = machines.kind === "ready" ? machines.rows.find((row) => row.machine === at?.machine) : undefined;
	const offline = machine?.status === "unavailable" || place?.kind === "off";
	const moving = moves.to !== undefined && agys.kind === "ready" && !isAgy && !offline;
	const repo = place?.kind === "repo" ? place : undefined;
	const settled = state === "ready" && agent !== undefined && agys.kind === "ready" && (at === undefined || place !== undefined || slow);
	const cannotOpen = menu !== "" && settled && !(moving && (menu === "folder" || repo !== undefined));
	useEffect(() => {
		if (cannotOpen) setMenu("");
	}, [cannotOpen]);
	if (state !== "ready" || agent === undefined) return null;

	const stays = isAgy ? { tip: t("staysInAgy") } : {};

	const shown = choice === null ? undefined : shownChoice(models.kind === "ready" ? models.rows : undefined, choice);
	const agentLines: Line[] = [
		...(shown === undefined ? [] : [{ id: "model" as const, value: shown.thinking === "off" ? shown.name : `${shown.name} · ${shown.thinking}` }]),
		...(percent === "" ? [] : [{ id: "context" as const, value: t("used", percent) }]),
	];
	const tree = repo === undefined ? undefined : treeOf(repo);
	const codeLines: Line[] =
		repo === undefined || tree === undefined
			? []
			: [
					{ id: "repo", value: repo.repo, tip: repo.trees[0]!.path },
					{ id: "worktree", value: tree.name, opens: moving, ...stays },
					...(tree.branch !== "" ? [{ id: "branch" as const, value: tree.branch }] : repo.near !== "" ? [{ id: "branch" as const, value: t("onTopOf", repo.near), copies: repo.near }] : sure ? [] : [{ id: "branch" as const, value: "", copies: "" }]),
				];
	const here = devices.kind === "ready" && devices.rows.some(({ thing }) => thing === (at?.machine as string));
	const machineName = here ? t("thisMac") : (machine?.name ?? "");
	const folderName = at === undefined ? "" : isScratch(at.folder) ? t("scratchFolder") : lastPart(at.folder);
	const placeLines: Line[] = [
		at === undefined
			? { id: "folder", value: t("noFolder"), copies: "", opens: moving }
			: { id: "folder", value: place?.kind === "gone" ? t("folderGone", folderName) : folderName, copies: at.folder, tip: at.folder, opens: moving, ...stays },
		...(at === undefined || machineName === "" ? [] : [{ id: "machine" as const, value: offline ? t("offline", machineName) : machineName, copies: machineName }]),
		{ id: "where", value: t("here") },
	];

	const groups = [agentLines, codeLines, placeLines].filter((lines) => lines.length > 0);
	const anchor = (id: LineId) => () => root.current?.querySelector<HTMLElement>(`[data-rbf-line="${id}"] [data-rbf-value]`) ?? null;
	const openMenu = (id: MenuId) => {
		cameFrom.current = over ? null : (document.activeElement as HTMLElement | null);
		setMenu(menu === id ? "" : id);
	};
	const close = () => {
		setMenu("");
		// Beside the list he only pointed at the card, so he goes on where his keys were.
		const back = cameFrom.current?.isConnected ? cameFrom.current : root.current?.querySelector<HTMLElement>(`[data-rbf-line="${menu}"]`);
		back?.focus();
	};
	const shared = { card: root, close, over, workspace };
	const onKeyDown = (event: KeyboardEvent) => {
		touched.current = true;
		const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
		if (step === undefined) return;
		event.preventDefault();
		const lines = [...(root.current?.querySelectorAll<HTMLElement>("[data-rbf-line]") ?? [])];
		lines[Math.min(lines.length - 1, Math.max(0, lines.indexOf(document.activeElement as HTMLElement) + step))]?.focus();
	};
	return (
		<div className={styles.facts} data-rbf-lines="" onKeyDown={onKeyDown} ref={root}>
			{groups.map((lines) => (
				<div className={styles.factGroup} key={lines.at(-1)!.id}>
					{lines.map((line) => (
						<LineRow key={line.id} letter={over} line={line} menuOpen={menu === line.id} open={line.opens ? () => openMenu(line.id as MenuId) : undefined} />
					))}
				</div>
			))}
			{moves.refused === "" ? null : <div className={styles.factRefused} role="alert">{moves.refused}</div>}
			{menu === "worktree" && moving && repo !== undefined && at !== undefined ? <WorktreeMenu {...shared} anchor={anchor("worktree")} at={at} move={moves.to!} repo={repo} /> : null}
			{menu === "folder" && moving ? <FolderMenu {...shared} anchor={anchor("folder")} at={at} device={devices.kind === "ready" ? devices.rows[0]?.thing : undefined} move={moves.to!} repo={repo} /> : null}
		</div>
	);
}

const KEY = { worktree: "W", folder: "F" } as const;

function LineRow({ line: { id, value, copies = value, tip, opens = false }, letter, menuOpen, open }: { readonly line: Line; readonly letter: boolean; readonly menuOpen: boolean; readonly open: (() => void) | undefined }) {
	const { t } = useMessages(messages);
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), COPIED_MS);
		return () => clearTimeout(timer);
	}, [copied]);
	const copy = () => {
		if (copies !== "") void navigator.clipboard.writeText(copies).then(() => setCopied(true), () => {});
	};
	const onKeyDown = (event: KeyboardEvent) => {
		if (open !== undefined && event.key === "Enter") {
			event.preventDefault();
			open();
		} else if (event.key.toLowerCase() === "c" && (event.metaKey || event.ctrlKey)) {
			event.preventDefault();
			copy();
		}
	};
	const label = t(LABEL[id]);
	// A press leaves the keys where they are, as in his text box while he only points at the card.
	return (
		<div aria-haspopup={opens ? "dialog" : undefined} aria-label={`${label}, ${tip ?? value}`} className={styles.fact} data-open={menuOpen || undefined} data-opens={opens || undefined} data-rbf-line={id} onKeyDown={onKeyDown} onMouseDown={(event) => event.preventDefault()} role={opens ? "button" : "group"} tabIndex={-1}>
			<span aria-hidden className={styles.factLabel}>{label}</span>
			<span className={styles.factWords}>
				<span aria-hidden={!copied} className={styles.factValue} data-copied={copied || undefined} data-rbf-value="" data-rbf-whole={copied ? undefined : tip} onDoubleClick={copy} role={copied ? "status" : undefined}>
					{copied ? <><SmallCheckIcon />{t("copied")}</> : value}
				</span>
				{opens ? <span aria-hidden className={styles.factArrow} data-rbf-arrow="" onClick={open}><DownIcon /></span> : null}
			</span>
			{opens && letter ? <span aria-hidden className={styles.factKey}>{KEY[id as keyof typeof KEY]}</span> : null}
		</div>
	);
}

/** What the text box's plugin writes down for itself too. A change that breaks it needs a new name. */
export type WhereCardProps = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	/** The button under the box, which takes what the trigger gives it. */
	readonly Button: ComponentType<ComponentProps<"button"> & { readonly where: { readonly words: readonly WhereWord[] | undefined; readonly machine: boolean } }>;
	/** The box he writes in. */
	readonly box: () => HTMLElement | null;
	/** Puts the cursor back in it, where it was. */
	readonly focus: () => void;
};
export const WhereCardToken = plugin(chatList.name).component<WhereCardProps>("where-card");

type OpenCard = { readonly box: () => HTMLElement | null; readonly toggle: () => void; readonly isOpen: () => boolean };
/** The cards on the page that ⌘I can open, one for each text box. */
const cards = new Set<OpenCard>();

const FIELD = "input, textarea, select, [contenteditable]:not([contenteditable=false]), [data-terminal]";
/** A file he reads or writes, a window, a menu: what's there keeps its keys. Roam's editor is in a shadow root, so only its host shows. */
const ELSEWHERE = "[data-text-editor], [data-files-pane-file], [data-files-path], [role=dialog], [role=alertdialog], [role=menu]";
const inHelper = ({ box }: OpenCard) => box()?.closest("[data-subagents-pane]") != null;

/** Which card ⌘I is for: the one that's open, else the chat the keys are in. In any other field the key isn't ours. */
function cardFor(target: EventTarget | null): OpenCard | undefined {
	const all = [...cards];
	const open = all.find((card) => card.isOpen());
	if (open !== undefined) return open;
	const element = target instanceof Element ? target : document.body;
	const field = element.closest(FIELD);
	if (field !== null) return all.find(({ box }) => box()?.contains(field));
	if (element.closest(ELSEWHERE) !== null) return undefined;
	// The chat beside another one: the nearest box that shares a part of the page with what he's in.
	for (let part: Element | null = element; part !== null && part !== document.body; part = part.parentElement) {
		const inside = all.filter(({ box }) => part!.contains(box()));
		if (inside.length > 0) return inside.find((card) => !inHelper(card)) ?? inside[0];
	}
	return all.find((card) => !inHelper(card)) ?? all[0];
}

/** Roam's text box takes ⌘I for itself, so it's caught before. Once for the whole page. */
export function useWhereKey(): void {
	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			if (event.key.toLowerCase() !== "i" || !event.metaKey || event.shiftKey || event.altKey || event.ctrlKey || event.isComposing) return;
			const card = cardFor(event.target);
			if (card === undefined) return;
			event.preventDefault();
			event.stopPropagation();
			if (!event.repeat) card.toggle();
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, []);
}

const LETTERS: Readonly<Record<string, MenuId>> = { w: "worktree", f: "folder" };
const KEYS = new Set(["ArrowUp", "ArrowDown", "Enter", "Escape", "Tab", "Shift", "Meta", "Alt", "Control"]);

/** The card over the text box, and the words for the button that opens it. */
export function WhereCard(props: WhereCardProps) {
	const me = useMe();
	const whereabouts = useWhereabouts(props.session, props.conversation);
	const isHis = me === undefined || (me.kind === "person" && me.owner);
	// A card that isn't there must not listen to keys either, so all of it is in a part of its own.
	return isHis && whereabouts.state !== "hidden" ? <HisCard {...props} whereabouts={whereabouts} /> : null;
}

function HisCard({ session, conversation, Button, box, focus, whereabouts: { state, at, place, slow } }: WhereCardProps & { readonly whereabouts: Whereabouts }) {
	const { t } = useMessages(messages);
	// Held from now on, so its lines are there when the card opens.
	useAgent(session);
	const [, keep] = useSpots();
	const popup = usePopup();
	const [menu, setMenu] = useState<MenuId>("");
	const trigger = useRef<HTMLButtonElement>(null);
	const content = useRef<HTMLDivElement>(null);
	const last = useRef<readonly WhereWord[]>(undefined);
	// The words of the place he left may stand a moment longer, so they change once and not twice.
	const moved = useLate(last.current !== undefined && at !== undefined && place === undefined, MOVED_MS);
	const { open } = popup;
	const toggle = () => {
		setMenu("");
		popup.onOpenChange(!open);
	};
	const now = useRef({ open, toggle });
	useLayoutEffect(() => {
		now.current = { open, toggle };
	});
	useEffect(() => {
		const card: OpenCard = { box, toggle: () => now.current.toggle(), isOpen: () => now.current.open };
		cards.add(card);
		return () => void cards.delete(card);
	}, [box]);
	useEffect(() => {
		if (at !== undefined) keep(at);
	}, [at?.machine, at?.folder]);
	// In Apple's engine the text box keeps its selection while the card is open, so what he pastes or cuts would go there.
	useEffect(() => {
		if (!open) return;
		const stop = (event: Event) => {
			const at = event.target instanceof Element ? event.target : event.target instanceof Node ? event.target.parentElement : null;
			if (at?.closest("[data-rbf-choices] input") != null) return;
			event.preventDefault();
			event.stopPropagation();
		};
		for (const name of ["paste", "cut", "beforeinput"] as const) document.addEventListener(name, stop, true);
		return () => {
			for (const name of ["paste", "cut", "beforeinput"] as const) document.removeEventListener(name, stop, true);
		};
	}, [open]);

	const settled = state === "ready" && (at === undefined || place !== undefined || slow || moved);
	if (settled) last.current = wordsOf(at?.folder, place, { noFolder: t("noFolder"), scratch: t("scratchFolder") });
	const words = last.current;
	const said = words?.map(({ text }) => text.replace(/ · $/, "")).join(", ");

	const onKeyDown = (event: KeyboardEvent) => {
		if ((event.target as Element).closest("[data-rbf-choices]") !== null) return;
		const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
		const opens = plain ? LETTERS[event.key.toLowerCase()] : undefined;
		// Also before its line is there. Then the menu opens with it.
		if (opens !== undefined) setMenu(opens);
		// A key the card has no use for would be written into his words.
		if (!KEYS.has(event.key)) event.preventDefault();
	};
	return (
		<Popover.Root popup={{ ...popup, onOpenChange: (to, details) => { setMenu(""); popup.onOpenChange(to, details); } }}>
			<Popover.Trigger render={<Button aria-label={said === undefined ? t("whereItWorks") : `${t("whereItWorks")}: ${said}`} where={{ words, machine: false }} />} ref={trigger} />
			<Popover.Portal>
				<Popover.Positioner align="start" alignOffset={8} anchor={box} side="top" sideOffset={8}>
					<Popover.Popup
						aria-label={t("whereItWorks")}
						className={styles.over}
						data-rbf-where-card=""
						finalFocus={() => {
							focus();
							return false;
						}}
						initialFocus={() => content.current?.querySelector<HTMLElement>("[data-opens]") ?? content.current}
						onKeyDown={onKeyDown}
					>
						<div ref={content} tabIndex={-1}>
							<WhereLines conversation={conversation} menu={menu} over percentAt={trigger} session={session} setMenu={setMenu} />
						</div>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
