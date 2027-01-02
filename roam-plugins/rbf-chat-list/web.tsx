// Puts Tom's list and its bottom row in place of Roam's, and keeps what has to run while the list is hidden.
import { contribute, defineFacet, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type Command, Components, command, componentOf, navigate, pageHold, useCommand, useKeyMatch, useLinks, useMe, useNarrowViewport, useThings } from "@earendil-works/pi-roam/v1/web";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { type RailFootModel, RailFootView, type RailModel, RailView } from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { type Acts, useActs } from "./acts.ts";
import { type Chats, Shared, useChats, useLost, useUsed } from "./chats.ts";
import { List } from "./list.tsx";
import { useWhereKey, WhereCard, type WhereCardProps, WhereCardToken } from "./place-card.tsx";
import { chatList, messages } from "./plugin.ts";
import { waits } from "./rules.ts";
import { Safe } from "./safe.tsx";
import { WholeTips } from "./tips.tsx";
import { BottomRow, type Given, Strip } from "./top.tsx";
import { useLooks } from "./use-place.ts";

const OpenFirst: Command = { id: chatList.id("open-first"), title: messages.message("openFirst"), keys: ["mod+shift+u"] };
const ToggleRead: Command = { id: chatList.id("toggle-read"), title: messages.message("toggleRead"), keys: ["mod+alt+u"] };
/** What the gear at the bottom does. Roam has a command for the settings of the place shown, and none for these. */
const OpenSettings: Command = { id: chatList.id("settings"), title: messages.message("openSettings"), keys: ["mod+,"] };
const SendBack: Command = { id: chatList.id("send-back"), title: messages.message("sendBack"), keys: [{ key: "mod+ctrl+u", platform: "mac" }] };

/** Once he opens a chat, its mark goes, and so does the number of one that broke. Offline, that waits until he's back online. */
function useSeen({ open, held, facts, rows }: Chats, { note }: Acts): void {
	const row = rows.get(open);
	const broke = row?.attention === "failed" ? Math.max(row.touchedAt, facts.get(open)?.brokeAt ?? 0) : 0;
	const now = useRef(facts);
	now.current = facts;
	const entered = useRef("");
	const lost = useLost();
	const ready = held !== undefined && row !== undefined && !lost;
	useEffect(() => {
		if (!ready) return;
		const fact = now.current.get(open);
		const unseen = broke > (fact?.seenBroken ?? 0);
		const enters = entered.current !== open;
		entered.current = open;
		if (enters ? unseen || (fact?.unreadSince ?? 0) > 0 : unseen) void note(open, { kind: enters ? "read" : "saw-it-break" });
	}, [open, broke, ready, note]);
}

type Key = readonly [matches: (event: KeyboardEvent) => boolean, run: (() => void) | undefined];

/** Roam's text box takes every ⌘U for itself, also with Shift or Control, so a command on such a key never runs while he types. */
function useWhileTyping(keys: readonly Key[]): void {
	const now = useRef(keys);
	now.current = keys;
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (!(event.target instanceof HTMLElement) || !event.target.isContentEditable || event.isComposing) return;
			const run = now.current.find(([matches]) => matches(event))?.[1];
			if (run === undefined) return;
			event.preventDefault();
			event.stopPropagation();
			run();
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, []);
}

/** The chats, the three keys, what he has seen, and noticing that he uses a new chat. They work while the list is hidden too. */
function Always({ given }: { readonly given: Given }) {
	const chats = useChats();
	const acts = useActs(chats);
	const page = useMemo(() => ({ chats, acts }), [chats, acts]);
	useLayoutEffect(() => given.page.give(page), [given, page]);
	useSeen(chats, acts);
	const links = useLinks();
	const { open, held, facts, groups, line, rows, chats: shown, startedAt } = chats;
	const isChat = shown.has(open);
	const first = line[0]?.chat.row.session;
	const openFirst = first === undefined ? undefined : () => navigate(links.href({ kind: "workspace", workspace: first as WorkspaceId }));
	const canMark = isChat && held !== undefined;
	const toggleRead = !canMark || rows.get(open)!.asksSince > 0 ? undefined : () => {
		const marked = (facts.get(open)?.unreadSince ?? 0) > 0 || waits(shown.get(open)!, startedAt) !== undefined;
		void (marked ? acts.read(open) : acts.unread(open));
	};
	const sendBack = !canMark ? undefined : () => void acts.change(open, { kind: "send-back" });
	useCommand(OpenFirst, openFirst);
	useCommand(ToggleRead, toggleRead);
	useCommand(SendBack, sendBack);
	useWhileTyping([
		[useKeyMatch(OpenFirst), openFirst],
		[useKeyMatch(ToggleRead), toggleRead],
		[useKeyMatch(SendBack), sendBack],
	]);

	const use = useUsed(held);
	const empty = groups.draft.some(({ row, fact }) => row.session === open && fact.madeEmpty);
	return empty ? <Holds key={open} session={open} use={use} /> : null;
}

/** A terminal or a file he opened in a new chat keeps it in the list, also without a word. */
function Holds({ session, use }: { readonly session: string; readonly use: (session: string) => void }) {
	const things = useThings(session as WorkspaceId, { from: "here" });
	const holds = things.kind === "ready" && things.rows.some(({ kind }) => kind !== AgentKind.name);
	useEffect(() => {
		if (holds) use(session);
	}, [holds, use, session]);
	// Roam's list of terminals isn't for plugins. One that's on the page already is from the chat he came from.
	useEffect(() => {
		const terminals = () => [...document.querySelectorAll<HTMLElement>("[data-terminal]")].map(({ dataset }) => dataset.terminal);
		const before = new Set(terminals());
		const observer = new MutationObserver(() => {
			if (!terminals().some((id) => !before.has(id))) return;
			observer.disconnect();
			use(session);
		});
		observer.observe(document.body, { childList: true, subtree: true });
		return () => observer.disconnect();
	}, [session, use]);
	return null;
}

/** Of its own, because each look would draw again whoever asks. */
function Looks() {
	useLooks();
	return null;
}

/** Parts we offer Roam, or take back. Setting what's already set would end the page's hold on our part when he presses Apply. */
function offering<T>(self: Parameters<Parameters<typeof contribute>[2]>[0], parts: readonly T[]) {
	const offered = self.writable<readonly T[]>(parts);
	let now = true;
	const offer = (to: boolean) => {
		if (to === now) return;
		now = to;
		offered.set(to ? parts : []);
	};
	return [offered, offer] as const;
}

export default defineFacet((host, self) => {
	self.contribute(Translations, messages.translations);
	for (const one of [OpenFirst, ToggleRead, SendBack, OpenSettings]) command(self, one);

	const given: Given = { page: new Shared(), inbox: new Shared() };
	contribute(host, chatList.id("list"), (self) => {
		const OurList = ({ model }: { readonly model: RailModel }) => (
			<Safe onBroke={stepBack}>
				<List given={given} model={model} />
			</Safe>
		);
		const OurFoot = ({ model }: { readonly model: RailFootModel }) => {
			const { frame, inbox, settings } = model;
			useLayoutEffect(() => given.inbox.give(inbox), [inbox]);
			// Here and not in `Always`, so it's there when the gear is, and a window that's open keeps the key.
			useCommand(OpenSettings, settings?.toggle);
			return <Safe onBroke={stepBack}>{frame.kind === "sidebar" && frame.collapsed ? <Strip model={model} /> : <BottomRow model={model} />}</Safe>;
		};
		const ours = [componentOf(RailView, OurList, { replaces: true }), componentOf(RailFootView, OurFoot, { replaces: true })];
		// Roam gives a replacement no way to draw Roam's own part. So on a phone, and when ours breaks, ours isn't offered at all.
		const [offered, offer] = offering(self, ours);
		let broke = false;
		const stepBack = () => {
			broke = true;
			offer(false);
		};
		self.contribute(Components, offered);

		pageHold(self, () => {
			const narrow = useNarrowViewport();
			const me = useMe();
			// The server lets nobody else in on it, so anyone he invited has Roam's own list.
			const guest = me !== undefined && !(me.kind === "person" && me.owner);
			useLayoutEffect(() => offer(!narrow && !guest && !broke), [narrow, guest]);
			return guest ? null : (
				<Safe onBroke={stepBack}>
					<Always given={given} />
				</Safe>
			);
		});
	});

	// The button under the text box opens this card. It's there from the first moment, or Roam's computer icon would
	// show and go. Who may see it, it finds out by itself.
	contribute(host, chatList.id("where"), (self) => {
		const OurCard = (props: WhereCardProps) => (
			<Safe>
				<WhereCard {...props} />
			</Safe>
		);
		const [offered, offer] = offering(self, [componentOf(WhereCardToken, OurCard)]);
		self.contribute(Components, offered);
		pageHold(self, () => {
			const narrow = useNarrowViewport();
			useLayoutEffect(() => offer(!narrow), [narrow]);
			const me = useMe();
			useWhereKey();
			return narrow ? null : (
				<>
					<WholeTips />
					{me?.kind === "person" && me.owner ? <Looks /> : null}
				</>
			);
		});
	});
});
