// Puts Tom's list and its bottom row in place of Roam's, and keeps what has to run while the list is hidden.
import { contribute, defineFacet, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type Command, Components, command, componentOf, navigate, pageHold, useCommand, useKeyMatch, useLinks, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { type RailFootModel, RailFootView, type RailModel, RailView } from "@earendil-works/pi-roam/v1/web/coding";
import { Component, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { type Acts, useActs } from "./acts.ts";
import { type Chats, Shared, useChats, useLost, useUsed } from "./chats.ts";
import { List } from "./list.tsx";
import { chatList, messages } from "./plugin.ts";
import { waits } from "./rules.ts";
import { BottomRow, type Given, Strip } from "./top.tsx";

/** An error in our part draws nothing there, and says so to `onBroke`. */
class Safe extends Component<{ readonly children: ReactNode; readonly onBroke?: () => void }, { readonly broke: boolean }> {
	override state = { broke: false };

	static getDerivedStateFromError() {
		return { broke: true };
	}

	override componentDidCatch() {
		this.props.onBroke?.();
	}

	override render() {
		return this.state.broke ? null : this.props.children;
	}
}

const OpenFirst: Command = { id: chatList.id("open-first"), title: messages.message("openFirst"), keys: ["mod+shift+u"] };
const ToggleRead: Command = { id: chatList.id("toggle-read"), title: messages.message("toggleRead"), keys: ["mod+alt+u"] };
const SendBack: Command = { id: chatList.id("send-back"), title: messages.message("sendBack"), keys: [{ key: "mod+ctrl+u", platform: "mac" }] };

const PICKED_MS = 600;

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
	const { open, held, facts, line, rows, chats: shown, startedAt } = chats;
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
	const empty = facts.get(open)?.madeEmpty === true;
	useEffect(() => {
		if (!empty) return;
		let picked: ReturnType<typeof setTimeout> | undefined;
		const within = (event: Event, where: string) => (event.target as Element | null)?.closest?.(where) != null;
		const note = (event: Event) => {
			if (!within(event, "[data-rbf-chats], [data-rbf-menu], [data-command-menu]")) return use(open);
			// What he picks in Search goes to another chat or does something in this one, like opening a terminal. Still here a moment later: it was this one.
			const picks = event.type === "click" || (event instanceof KeyboardEvent && event.key === "Enter");
			if (!picks || !within(event, "[data-command-menu]")) return;
			clearTimeout(picked);
			picked = setTimeout(() => use(open), PICKED_MS);
		};
		// ⌘ with one of these goes to another chat, opens Search or hides the list. Any other key does something in this one.
		const onKey = (event: KeyboardEvent) => {
			const goesElsewhere = event.metaKey && ["k", "b", "u", "n", "[", "]"].includes(event.key.toLowerCase());
			if (!goesElsewhere && !["Meta", "Shift", "Alt", "Control", "Escape", "Tab"].includes(event.key)) note(event);
		};
		const onPress = (event: MouseEvent) => {
			if ((event.target as Element).closest("button, a, input, select, [role='button'], [role='menuitem'], [role='option']") !== null) note(event);
		};
		document.addEventListener("keydown", onKey, true);
		document.addEventListener("click", onPress, true);
		for (const kind of ["beforeinput", "input", "paste", "drop", "change"]) document.addEventListener(kind, note, true);
		return () => {
			clearTimeout(picked);
			document.removeEventListener("keydown", onKey, true);
			document.removeEventListener("click", onPress, true);
			for (const kind of ["beforeinput", "input", "paste", "drop", "change"]) document.removeEventListener(kind, note, true);
		};
	}, [empty, open, use]);
	return null;
}

export default defineFacet((host, self) => {
	self.contribute(Translations, messages.translations);
	for (const one of [OpenFirst, ToggleRead, SendBack]) command(self, one);

	const given: Given = { page: new Shared(), inbox: new Shared() };
	contribute(host, chatList.id("list"), (self) => {
		const OurList = ({ model }: { readonly model: RailModel }) => (
			<Safe onBroke={stepBack}>
				<List given={given} model={model} />
			</Safe>
		);
		const OurFoot = ({ model }: { readonly model: RailFootModel }) => {
			const { frame, inbox } = model;
			useLayoutEffect(() => given.inbox.give(inbox), [inbox]);
			return <Safe onBroke={stepBack}>{frame.kind === "sidebar" && frame.collapsed ? <Strip model={model} /> : <BottomRow model={model} />}</Safe>;
		};
		const ours = [componentOf(RailView, OurList, { replaces: true }), componentOf(RailFootView, OurFoot, { replaces: true })];
		// Roam gives a replacement no way to draw Roam's own part. So on a phone, and when ours breaks, ours isn't offered at all.
		const offered = self.writable<typeof ours>(ours);
		let broke = false;
		const stepBack = () => {
			broke = true;
			offered.set([]);
		};
		self.contribute(Components, offered);

		pageHold(self, () => {
			const narrow = useNarrowViewport();
			useLayoutEffect(() => offered.set(narrow || broke ? [] : ours), [narrow]);
			return (
				<Safe onBroke={stepBack}>
					<Always given={given} />
				</Safe>
			);
		});
	});
});
