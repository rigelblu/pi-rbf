// The rows above and under the list: how it's grouped, Search, the Inbox, New. And Pi's mark and Settings.
import { IconButton, Sidebar, Stack } from "@earendil-works/elanor-react";
import { DockToRightIcon, homePath, PiMark, useLinkHref, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { RailFootModel } from "@earendil-works/pi-roam/v1/web/coding";
import { CommandMenuButton } from "@earendil-works/pi-roam/v1/web/commands";
import { useSyncExternalStore } from "react";
import type { Acts } from "./acts.ts";
import type { Chats, Shared } from "./chats.ts";
import { Hand, InboxIcon, NewIcon, SearchIcon, SettingsIcon } from "./icons.tsx";
import { messages } from "./plugin.ts";
import styles from "./web.module.css";

type Inbox = RailFootModel["inbox"];

/** What the list shows that other parts of the page give it: the chats with what he can do to them, and the Inbox's button, which Roam gives to the foot. One `Acts`, so what a key couldn't do shows in the list too. */
export type Given = { readonly page: Shared<{ readonly chats: Chats; readonly acts: Acts }>; readonly inbox: Shared<Inbox> };

export function TopRow({ given, waits, asks, makeNew, pending }: { readonly given: Given["inbox"]; readonly waits: number; readonly asks: number; readonly makeNew: () => void; readonly pending: boolean }) {
	const { t } = useMessages(messages);
	const inbox = useSyncExternalStore(given.subscribe, given.read);
	const label = waits > 0 ? t("inboxWait", waits, asks) : t("inbox");
	return (
		<div className={styles.top} data-rbf-top="">
			<span className={styles.grouping}>{t("byStatus")}</span>
			<span className={styles.search} data-rbf-search="">
				<CommandMenuButton tipSide="bottom" />
				<SearchIcon />
			</span>
			{inbox === undefined ? null : (
				<button aria-label={label} aria-pressed={inbox.pressed} className={styles.inbox} data-rbf-inbox="" onClick={inbox.toggle} title={label} type="button">
					<InboxIcon />
					{asks > 0 ? <span className={styles.inboxHand}><Hand /></span> : null}
					{waits > 0 ? <span data-rbf-waits="">{waits}</span> : null}
				</button>
			)}
			<button aria-label={t("newChat")} className={styles.topButton} data-rbf-new="" disabled={pending} onClick={makeNew} title={t("newChat")} type="button">
				<NewIcon />
			</button>
		</div>
	);
}

export function BottomRow({ model: { settings } }: { readonly model: RailFootModel }) {
	const { t } = useMessages(messages);
	const href = useLinkHref();
	return (
		<div className={styles.bottom} data-rbf-bottom="">
			<a aria-label={t("home")} className={styles.topButton} href={href(homePath([]))} title={t("home")}>
				<PiMark size={18} />
			</a>
			{settings === undefined ? null : (
				<button aria-label={t("settings")} aria-pressed={settings.pressed} className={styles.topButton} data-rbf-settings="" onClick={settings.toggle} title={t("settings")} type="button">
					<SettingsIcon />
				</button>
			)}
		</div>
	);
}

/** Roam's thin strip while the list is hidden, with what Roam has on it: the Inbox, Settings, its arrow and Pi's mark. */
export function Strip({ model: { inbox, settings } }: { readonly model: RailFootModel }) {
	const { t } = useMessages(messages);
	const href = useLinkHref();
	return (
		<Stack align="center" data-rbf-strip="" direction="column" gap="small">
			{inbox === undefined ? null : (
				<IconButton aria-label={inbox.label} aria-pressed={inbox.pressed} hierarchy="tertiary" onClick={inbox.toggle}>
					<InboxIcon />
				</IconButton>
			)}
			{settings === undefined ? null : (
				<IconButton aria-label={t("settings")} aria-pressed={settings.pressed} hierarchy="tertiary" onClick={settings.toggle}>
					<SettingsIcon />
				</IconButton>
			)}
			<Sidebar.Trigger aria-expanded={false} aria-label={t("showList")} aria-pressed={undefined}>
				<DockToRightIcon aria-hidden="true" />
			</Sidebar.Trigger>
			<a aria-label={t("home")} href={href(homePath([]))}>
				<PiMark size={20} />
			</a>
		</Stack>
	);
}
