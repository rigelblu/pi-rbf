// The menus of a card's Worktree and Folder: one list of folders, with what stays behind under it.
import { type Context, type FolderPath, sessionOf, withAbortSignal, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { Vcs } from "@earendil-works/pi-roam/v1/vcs";
import { Popover, useAction, useHeld, useMessages, usePopup } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLate } from "./chats.ts";
import { BrowseIcon, CheckIcon, FolderIcon, HomeIcon, SearchIcon } from "./icons.tsx";
import { changedFiles, found, isScratch, lastPart, parentName, parentOf, recentOn, type Repo, treeOf, typedPath } from "./place-rules.ts";
import { messages } from "./plugin.ts";
import { type At, type Moves, useSpots } from "./use-place.ts";
import styles from "./web.module.css";

type Shared = {
	readonly workspace: WorkspaceId;
	/** The card's lines: a menu ends where they do. */
	readonly card: RefObject<HTMLElement | null>;
	/** The value it changes. */
	readonly anchor: () => HTMLElement | null;
	readonly over: boolean;
	readonly close: () => void;
	readonly move: NonNullable<Moves["to"]>;
};

type Choice = {
	readonly id: string;
	readonly icon: ReactNode;
	readonly words: string;
	/** In small gray words at its right. */
	readonly aside?: string;
	readonly tip?: string;
	readonly here?: boolean;
	readonly act: () => void;
	/** Above it: a name for what follows, or only some space. */
	readonly heading?: string;
	readonly gap?: boolean;
};

/** From the gray behind a value to the menu's edge, so that a choice's icon starts right above the words. */
const INSET = 12;
const CARD_EDGE = 16;
const ASK_MS = 150;
const SEARCHING_MS = 400;

const NONE = [] as const;
const HOME = ["home"] as const;

/** What a move leaves in the worktree the chat is in. "": nothing, or nobody knows. */
function useStays(workspace: WorkspaceId, at: At | undefined, repo: Repo | undefined): string {
	const { t } = useMessages(messages);
	const hold = useHeld(Vcs, { session: sessionOf(workspace) }, NONE);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	const [count, setCount] = useState<{ readonly of: string; readonly files: number; readonly cut: boolean }>();
	const counts = repo?.counts === true ? repo.top : undefined;
	const machine = at?.machine;
	useEffect(() => {
		if (held === undefined || machine === undefined || counts === undefined) return;
		const where = { machine, folder: counts as FolderPath };
		// Nobody needs the answer once the menu is closed, so git stops too.
		const closed = new AbortController();
		void overlap(async (context: Context) => {
			const ctx = withAbortSignal(closed.signal, context);
			const read = await held.plain.stack({ at: where }, ctx);
			const working = read.kind === "repository" ? read.stack.revisions.find(({ kind }) => kind === "working") : undefined;
			if (working === undefined) return undefined;
			return held.plain.files({ at: where, range: { from: working.revision, to: working.revision } }, ctx);
		}).then((answer) => {
			if (!closed.signal.aborted && answer.kind === "done" && answer.value !== undefined) setCount({ of: `${machine} ${counts}`, files: changedFiles(answer.value), cut: answer.value.cut });
		});
		return () => closed.abort();
	}, [held, overlap, machine, counts]);
	if (repo === undefined) return "";
	const { name } = treeOf(repo);
	if (!repo.counts) return t("mayStayBehind", name);
	return count === undefined || count.of !== `${machine} ${repo.top}` || count.files === 0 ? "" : t("staysBehind", count.files, count.cut, name);
}

export function WorktreeMenu({ at, repo, move, ...shared }: Shared & { readonly at: At; readonly repo: Repo }) {
	const { t } = useMessages(messages);
	const here = treeOf(repo);
	const choices = repo.trees.map(({ path, name }, nth): Choice => ({
		id: path,
		icon: <FolderIcon />,
		words: name,
		tip: path,
		here: path === here.path,
		...(nth === 0 ? { heading: t("worktreesOf", repo.repo) } : {}),
		act: () => path !== here.path && move(at.machine, path as FolderPath),
	}));
	return <Choices {...shared} choices={choices} name="worktree" note={useStays(shared.workspace, at, repo)} title={t("worktreesOf", repo.repo)} />;
}

/** `device`: the Mac that Pi Roam runs on, for a chat with no folder. */
export function FolderMenu({ at, repo, device, move, ...shared }: Shared & { readonly at: At | undefined; readonly repo: Repo | undefined; readonly device: string | undefined }) {
	const { t } = useMessages(messages);
	const machine = at?.machine ?? (device as MachineId | undefined);
	const [spots] = useSpots();
	const [query, setQuery] = useState("");
	const files = useHeld(Files, machine === undefined ? undefined : { workspace: shared.workspace, machine }, HOME);
	const held = files.kind === "ready" ? files.held : undefined;
	const home = held?.data.home?.kind === "found" ? held.data.home.home : undefined;
	const recent = useMemo(() => (machine === undefined ? [] : recentOn(spots, machine, at?.folder)), [spots, machine, at?.folder]);
	const beside = parentOf(repo?.trees[0]?.path ?? at?.folder ?? "/");
	const results = useFound(held, query, { recent, beside, home });

	const folder = (path: string, more: Partial<Choice> = {}): Choice => ({
		id: path,
		icon: <FolderIcon />,
		words: isScratch(path) ? t("scratchFolder") : lastPart(path),
		...(parentName(path) === "" || isScratch(path) || path === at?.folder ? {} : { aside: t("inFolder", parentName(path)) }),
		tip: path,
		here: path === at?.folder,
		act: () => path !== at?.folder && machine !== undefined && move(machine, path as FolderPath),
		...more,
	});
	const start = (): readonly Choice[] => [
		...(at === undefined ? [] : [folder(at.folder)]),
		...recent.map((path, nth) => folder(path, nth === 0 ? { heading: t("recent") } : {})),
		...(home === undefined ? [] : [folder(home, { id: "home", icon: <HomeIcon />, words: t("homeFolder"), aside: "", gap: true })]),
		{ id: "browse", icon: <BrowseIcon />, words: t("browse"), gap: home === undefined, act: () => setQuery(`${(at?.folder ?? home ?? "").replace(/\/$/, "")}/`) },
	];
	return (
		<Choices
			{...shared}
			choices={query === "" ? start() : results.folders.map((path) => folder(path))}
			empty={results.asking ? (results.late ? t("searching") : "") : t("noFolderCalled", query.split("/").filter(Boolean).at(-1) ?? query)}
			name="folder"
			note={useStays(shared.workspace, at, repo)}
			search={{ query, setQuery }}
			title={t("folder")}
		/>
	);
}

type HeldFiles = Extract<ReturnType<typeof useHeld<typeof Files, typeof HOME>>, { readonly kind: "ready" }>["held"];

/** The folders with a name he types, or the ones in a folder he types. */
function useFound(held: HeldFiles | undefined, query: string, { recent, beside, home }: { readonly recent: readonly string[]; readonly beside: string; readonly home: string | undefined }) {
	const { overlap } = useAction(held);
	const [answer, setAnswer] = useState<{ readonly query: string; readonly folders: readonly string[] }>({ query: "", folders: [] });
	useEffect(() => {
		if (query === "" || held === undefined) return;
		const next = new AbortController();
		const timer = setTimeout(async () => {
			const below = (folder: string, paths: readonly string[]) => paths.map((path) => `${folder === "/" ? "" : folder}/${path}`);
			const named = async (folder: string) => {
				const answer = await overlap((ctx) => held.plain.search({ folder: folder as never, query, only: "folders" }, withAbortSignal(next.signal, ctx)));
				return answer.kind === "done" ? below(folder, answer.value.files.map(({ path }) => path)) : [];
			};
			const typed = typedPath(query, home);
			let folders: readonly string[];
			if (typed === undefined) {
				// The repo's neighbors may be on another disk than his home.
				const places = [...new Set([beside, home].filter((place): place is string => place !== undefined && place !== "/"))];
				folders = found(query, recent, ...(await Promise.all(places.map(named))));
			} else {
				const answer = await overlap((ctx) => held.plain.complete({ folder: typed.folder as never, prefix: typed.start }, withAbortSignal(next.signal, ctx)));
				const inside = answer.kind === "done" ? answer.value.entries.filter(({ kind }) => kind === "directory").map(({ name }) => name) : [];
				folders = [...(typed.start === "" && answer.kind === "done" ? [typed.folder] : []), ...below(typed.folder, inside)];
			}
			if (!next.signal.aborted) setAnswer({ query, folders });
		}, ASK_MS);
		return () => {
			next.abort();
			clearTimeout(timer);
		};
	}, [held, overlap, query, recent, beside, home]);
	const asking = answer.query !== query;
	return { folders: answer.folders, asking, late: useLate(asking && answer.folders.length === 0, SEARCHING_MS) };
}

type ChoicesProps = Omit<Shared, "workspace" | "move"> & {
	readonly name: string;
	readonly title: string;
	readonly choices: readonly Choice[];
	/** What stays behind, under the list. */
	readonly note: string;
	readonly search?: { readonly query: string; readonly setQuery: (query: string) => void };
	/** Instead of the choices, when there are none. */
	readonly empty?: string;
};

function Choices({ name, title, choices, note, search, empty = "", card, anchor, over, close }: ChoicesProps) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const id = useId();
	const list = useRef<HTMLDivElement>(null);
	const field = useRef<HTMLInputElement>(null);
	const [at, setAt] = useState(() => choices.find(({ here }) => here)?.id ?? choices[0]?.id ?? "");
	const [room, setRoom] = useState(0);
	const active = choices.find((choice) => choice.id === at) ?? choices[0];
	const { open, onOpenChange } = popup;
	useEffect(() => onOpenChange(true), []);
	const wasOpen = useRef(false);
	useEffect(() => {
		if (wasOpen.current && !open) close();
		wasOpen.current = open;
	}, [open]);
	useLayoutEffect(() => {
		const [words, lines] = [anchor()?.getBoundingClientRect(), card.current?.getBoundingClientRect()];
		if (words !== undefined && lines !== undefined) setRoom(lines.right + CARD_EDGE - words.left + INSET);
	}, [open]);
	useEffect(() => list.current?.querySelector(`[data-active]`)?.scrollIntoView({ block: "nearest" }), [active?.id, open]);

	const pick = (choice: Choice) => {
		choice.act();
		if (choice.id === "browse") field.current?.focus();
		else close();
	};
	const onKeyDown = (event: KeyboardEvent) => {
		const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
		if (step !== undefined) {
			event.preventDefault();
			const next = choices[choices.indexOf(active!) + step];
			if (next !== undefined) setAt(next.id);
		} else if (event.key === "Enter") {
			event.preventDefault();
			if (active !== undefined) pick(active);
		} else if (event.key === "Escape") {
			event.preventDefault();
			close();
		} else if (search === undefined && event.key !== "Tab") event.preventDefault();
		event.stopPropagation();
	};
	return (
		<Popover.Root popup={popup}>
			<Popover.Portal>
				<Popover.Positioner align="start" alignOffset={-INSET} anchor={anchor} className={styles.choicesAt} side={over ? "top" : "bottom"} sideOffset={4}>
					<Popover.Popup aria-label={title} className={styles.choices} data-rbf-choices={name} finalFocus={false} initialFocus={() => field.current ?? list.current} onKeyDown={onKeyDown} style={{ minInlineSize: room }}>
						{search === undefined ? null : (
							<label className={styles.choiceSearch}>
								<SearchIcon />
								<input aria-activedescendant={active === undefined ? undefined : `${id}${active.id}`} aria-autocomplete="list" aria-controls={id} aria-expanded aria-label={t("search")} onChange={(event) => { search.setQuery(event.target.value); setAt(""); }} placeholder={t("search")} ref={field} role="combobox" spellCheck={false} type="text" value={search.query} />
							</label>
						)}
						<div aria-activedescendant={search !== undefined || active === undefined ? undefined : `${id}${active.id}`} aria-label={title} className={styles.choiceList} id={id} ref={list} role="listbox" tabIndex={-1}>
							{choices.map((choice) => (
								<Row active={choice === active} choice={choice} id={`${id}${choice.id}`} key={choice.id} pick={() => pick(choice)} point={() => setAt(choice.id)} />
							))}
							{choices.length > 0 || empty === "" ? null : <div className={styles.choiceNone} role="status">{empty}</div>}
						</div>
						{note === "" ? null : <div className={styles.choiceNote} data-rbf-stays="">{note}</div>}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function Row({ choice: { icon, words, aside, tip, here, heading, gap }, active, id, pick, point }: { readonly choice: Choice; readonly active: boolean; readonly id: string; readonly pick: () => void; readonly point: () => void }) {
	return (
		<>
			{heading === undefined ? null : <div className={styles.choiceHeading} role="presentation">{heading}</div>}
			{gap ? <div aria-hidden className={styles.gap} /> : null}
			<div aria-selected={here ?? false} className={styles.choice} data-active={active || undefined} data-rbf-choice={words} id={id} onClick={pick} onPointerMove={point} data-rbf-whole={tip} role="option">
				{icon}
				<span className={styles.choiceWords}>{words}</span>
				{aside ? <span className={styles.choiceAside}>{aside}</span> : null}
				{here ? <span className={styles.choiceCheck}><CheckIcon /></span> : null}
			</div>
		</>
	);
}
