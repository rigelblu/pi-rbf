// The one menu of the list, where he points: a right click's, the circle's, the snooze menu with its month, and the
// question before archiving, each in the other's place.
import { Menu, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { ChatItem } from "./items.ts";
import { ArchiveIcon, BringBackIcon, CheckIcon, Chevron, DeleteIcon, MoveIcon, PinIcon, ReadIcon, RenameIcon, ShareIcon, StatusCircle, UnpinIcon, UnreadIcon } from "./icons.tsx";
import { messages } from "./plugin.ts";
import { clockAt, dayText, type Sleep, STATUSES, type Status, wakeTime } from "./rules.ts";
import styles from "./web.module.css";
import { MONTH_NAMES, timeText, wholeWakeText } from "./words.ts";

export type MenuPage = "chat" | "status" | "snooze" | "day" | "archive";
export type MenuDoes = {
	pin(pinned: boolean): void;
	mark(as: "read" | "unread"): void;
	rename(): void;
	share(): void;
	move(): void;
	remove(): void;
	status(status: Exclude<Status, "new" | "snoozed">): void;
	sleep(sleep: Sleep): void;
	/** Starts asking for the chat it waits for. */
	pickChat(): void;
	archive(): void;
	bringBack(): void;
};

const LABEL: Readonly<Record<Status, "noStatus" | "doing" | "snoozed" | "next" | "upcoming" | "future" | "closed">> = { new: "noStatus", doing: "doing", snoozed: "snoozed", next: "next", upcoming: "upcoming", future: "future", closed: "closed" };
export const statusLabel = (status: Status) => LABEL[status];

const KEYS = { pinned: "⌥↑ ⌥↓", mark: "⌥⌘U" } as const;

export function ChatMenu({ item, page, setPage, close, does, zone, canArchive }: { readonly item: ChatItem; /** Not before every chat is in, or a thread could stay behind. */ readonly canArchive: boolean; readonly page: MenuPage; readonly setPage: (page: MenuPage) => void; readonly close: () => void; readonly does: MenuDoes; readonly zone: string }) {
	const { t } = useMessages(messages);
	const [now] = useState(() => Date.now());
	const first = useRef(page);
	useEffect(() => {
		if (first.current === page) return;
		first.current = page;
		// The menu would go on at the row it was on. Before an archive, that's Cancel.
		const rows = [...document.querySelectorAll<HTMLElement>("[data-rbf-menu] [role='menuitem']")];
		(page === "archive" ? rows.at(-1) : rows[0])?.focus();
	}, [page]);
	const then = (act: () => void) => () => {
		close();
		act();
	};
	const aside = (words: ReactNode) => <span className={styles.aside}>{words}</span>;
	const to = (next: MenuPage) => ({ closeOnClick: false, onClick: () => setPage(next) });
	const gap = <div aria-hidden className={styles.gap} />;
	const row = (name: string, icon: ReactNode, words: string, act: () => void, end?: ReactNode) => (
		<Menu.Item className={styles.item} data-rbf-item={name} endAdornment={end} icon={icon} onClick={then(act)}>
			{words}
		</Menu.Item>
	);
	const remove = (
		<Menu.Item className={`${styles.item} ${styles.delete}`} data-rbf-item="delete" icon={<DeleteIcon />} onClick={then(does.remove)}>
			{t("delete")}
		</Menu.Item>
	);
	const archive = (
		<Menu.Item className={styles.item} data-rbf-item="archive" disabled={!canArchive} icon={<ArchiveIcon />} {...to("archive")}>
			{t("archive")}
		</Menu.Item>
	);

	switch (page) {
		case "chat":
			if (item.group === "archived") return row("bring-back", <BringBackIcon />, t("bringBack"), does.bringBack);
			if (item.group === "draft") return remove;
			return (
				<>
					{item.group === "pinned" && item.depth === 0 ? row("unpin", <UnpinIcon />, t("unpin"), () => does.pin(false)) : row("pin", <PinIcon />, t("pin"), () => does.pin(true))}
					{item.canMark === "" ? null : row("mark", item.canMark === "read" ? <ReadIcon /> : <UnreadIcon />, t(item.canMark === "read" ? "markRead" : "markUnread"), () => does.mark(item.canMark as "read" | "unread"), item.open ? aside(KEYS.mark) : undefined)}
					{gap}
					{row("rename", <RenameIcon />, t("rename"), does.rename)}
					<Menu.Item className={styles.item} data-rbf-item="status" endAdornment={aside(t(LABEL[item.status]))} icon={<Circle status={item.status} />} {...to("status")}>
						{t("status")}
					</Menu.Item>
					{row("share", <ShareIcon />, t("share"), does.share)}
					{row("move", <MoveIcon />, t("move"), does.move)}
					{gap}
					{remove}
				</>
			);
		case "status":
			return (
				<>
					{STATUSES.map((status) => {
						const has = status === item.status;
						const check = has ? <span className={styles.check}><CheckIcon /></span> : null;
						if (status !== "snoozed") {
							return (
								<Menu.Item aria-current={has || undefined} className={styles.item} data-rbf-item={status} endAdornment={check} icon={<Circle status={status} />} key={status} onClick={then(() => does.status(status))}>
									{t(LABEL[status])}
								</Menu.Item>
							);
						}
						const until = (
							<>
								{check}
								<button className={styles.until} data-rbf-item="until" onClick={(event) => { event.stopPropagation(); setPage("snooze"); }} tabIndex={-1} type="button">
									{t("until")}
								</button>
							</>
						);
						const toReasons = (event: KeyboardEvent) => {
							if (event.key !== "ArrowRight") return;
							event.preventDefault();
							setPage("snooze");
						};
						return (
							<Menu.Item aria-current={has || undefined} className={styles.item} data-rbf-item={status} endAdornment={until} icon={<Circle status={status} />} key={status} onClick={then(() => does.sleep({ until: "parked" }))} onKeyDown={toReasons}>
								{t("snoozed")}
							</Menu.Item>
						);
					})}
					{gap}
					{archive}
				</>
			);
		case "snooze": {
			const at = (until: "hour" | "evening" | "morning" | "monday", words: string) => {
				const ms = wakeTime({ until }, now, zone);
				return ms === undefined ? null : row(until, null, words, () => does.sleep({ until }), aside(timeText(ms, zone)));
			};
			return (
				<div className={styles.reasons}>
					<Label words={t("breakUntil")} />
					{at("hour", t("inAnHour"))}
					{at("evening", t("thisEvening"))}
					{at("morning", t("inTheMorning"))}
					{gap}
					<Label words={t("pausedUntil")} />
					{at("monday", t("monday"))}
					<Menu.Item className={styles.item} data-rbf-item="day" {...to("day")}>
						{t("anotherDay")}
					</Menu.Item>
					{gap}
					<Label words={t("stuckUntil")} />
					{row("chat", null, t("anotherChat"), does.pickChat)}
					{gap}
					<Label words={t("parked")} />
					{row("parked", null, t("noDate"), () => does.sleep({ until: "parked" }))}
				</div>
			);
		}
		case "day":
			return <Month now={now} pick={(day) => then(() => does.sleep({ until: "day", day }))()} zone={zone} />;
		case "archive":
			return (
				<>
					<div className={styles.question} data-rbf-question="" id="rbf-archive-question">
						{t("archiveAsks", item.threads)}
					</div>
					{row("archive-yes", <ArchiveIcon />, t("archive"), does.archive)}
					<Menu.Item className={`${styles.item} ${styles.noIcon}`} data-rbf-item="cancel">
						{t("cancel")}
					</Menu.Item>
				</>
			);
	}
}

const Circle = ({ status }: { readonly status: Status }) => (
	<span className={styles.menuCircle} data-status={status}>
		<StatusCircle status={status} />
	</span>
);

const Label = ({ words }: { readonly words: string }) => <div className={styles.label}>{words}</div>;

const STEPS: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/** One month, to pick the day he comes back to a chat. */
function Month({ now, zone, pick }: { readonly now: number; readonly zone: string; readonly pick: (day: string) => void }) {
	const { t } = useMessages(messages);
	const today = clockAt(now, zone);
	const [shown, setShown] = useState({ year: today.year, month: today.month });
	const [at, setAt] = useState("");
	const grid = useRef<HTMLDivElement>(null);
	const todayText = dayText(today);
	const days = new Date(Date.UTC(shown.year, shown.month, 0)).getUTCDate();
	// Monday first.
	const lead = (new Date(Date.UTC(shown.year, shown.month - 1, 1)).getUTCDay() + 6) % 7;
	const turn = (by: number) => {
		const date = new Date(Date.UTC(shown.year, shown.month - 1 + by, 1));
		setShown({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 });
		setAt("");
	};
	const goesBack = shown.year * 12 + shown.month > today.year * 12 + today.month;
	const back = at === "" ? undefined : wakeTime({ until: "day", day: at }, now, zone);
	useEffect(() => grid.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus(), [shown]);

	const onKeyDown = (event: KeyboardEvent) => {
		const step = STEPS[event.key];
		if (step === undefined) return;
		// The menu's own arrows go from row to row. Here they go by days and weeks.
		event.preventDefault();
		event.stopPropagation();
		const buttons = [...(grid.current?.querySelectorAll<HTMLElement>("button") ?? [])];
		const next = buttons.indexOf(document.activeElement as HTMLElement) + step;
		if (next >= buttons.length) turn(1);
		else if (next < 0) goesBack && turn(-1);
		else buttons[next]?.focus();
	};
	return (
		<div className={styles.month} data-rbf-month={`${shown.year}-${shown.month}`}>
			<div className={styles.monthHead}>
				<button aria-label="‹" className={styles.turn} disabled={!goesBack} onClick={() => turn(-1)} type="button">
					<span className={styles.flip}><Chevron folded /></span>
				</button>
				<span>{`${MONTH_NAMES[shown.month - 1]} ${shown.year}`}</span>
				<button aria-label="›" className={styles.turn} onClick={() => turn(1)} type="button">
					<Chevron folded />
				</button>
			</div>
			<div className={styles.days} onKeyDown={onKeyDown} ref={grid}>
				{["M", "T", "W", "T", "F", "S", "S"].map((name, i) => <span className={styles.weekday} key={`${name}${i}`}>{name}</span>)}
				{Array.from({ length: lead }, (_, i) => <span key={`lead${i}`} />)}
				{Array.from({ length: days }, (_, i) => {
					const day = dayText({ ...shown, day: i + 1 });
					return (
						<button className={styles.day} data-rbf-day={day} data-today={day === todayText || undefined} disabled={day <= todayText} key={day} onClick={() => pick(day)} onFocus={() => setAt(day)} onPointerEnter={() => setAt(day)} type="button">
							{i + 1}
						</button>
					);
				})}
			</div>
			<div className={styles.backOn}>{back === undefined ? " " : t("backOn", wholeWakeText(back, now, zone, t("tomorrow")))}</div>
		</div>
	);
}
