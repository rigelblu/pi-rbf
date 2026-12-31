import { Composer, type ComposerSuggestionTrigger, IconButton } from "@earendil-works/elanor-react";
import { defineFacet, type SessionId, Translations, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type MentionTypeName, rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	Components,
	componentOf,
	Menu,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import {
	type ComposerButtonProps,
	ComposerFooterView,
	type ComposerFooterViewProps,
	composerPart,
	type TextSourceProps,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { Component, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { letEnterSend, type SlashQuery } from "./enter.ts";
import { FeatureIcon, FolderIcon, MachineIcon, PlusIcon, UploadIcon } from "./icons.tsx";
import { messages, ROAM_WORDS, promptBoxPlugin } from "./plugin.ts";
import styles from "./web.module.css";

const COMPACT = "compact";
const SKILL = "pi.prompt.skill" as MentionTypeName;
const NO_READ = [] as const;
const ANYWHERE = { character: "/", position: "word-start" } as const satisfies ComposerSuggestionTrigger;
const SLASH_ANYWHERE: readonly ComposerSuggestionTrigger[] = [ANYWHERE];
const SLASH_AT_START: readonly ComposerSuggestionTrigger[] = [{ character: "/", position: "start" }];

/** An error in one of our parts takes away that part, and never the box he writes in. */
class Safe extends Component<{ readonly children: ReactNode; readonly fallback?: ReactNode }, { readonly broke: boolean }> {
	override state = { broke: false };

	static getDerivedStateFromError() {
		return { broke: true };
	}

	override render() {
		return this.state.broke ? (this.props.fallback ?? null) : this.props.children;
	}
}

/** Roam's box around one of our parts: the frame with his words and the buttons. */
const boxOf = (part: RefObject<HTMLElement | null>) => part.current?.closest<HTMLElement>("[data-composer-field]") ?? null;

/** Opens Roam's own file picker, so the file goes the way Roam's Attach sends it. */
const pickFile = (box: HTMLElement | null) => box?.querySelector<HTMLInputElement>('input[type="file"]')?.click();

function Plus(props: ComposerButtonProps) {
	return (
		<>
			<Safe>
				<Keys />
			</Safe>
			<Safe>
				<PlusMenu {...props} />
			</Safe>
		</>
	);
}

function PlusMenu({ focus }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const button = useRef<HTMLButtonElement>(null);
	const later = (name: "feature" | "machine" | "folder", icon: ReactNode) => (
		<Menu.Item className={styles.item} data-rbf-item={name} disabled endAdornment={<span className={styles.aside}>{t("soon")}</span>} icon={icon}>
			{t(name)}
		</Menu.Item>
	);
	return (
		<Menu.Root>
			<Menu.Trigger render={<IconButton aria-label={t("plus")} className={styles.plus} data-rbf-plus="" hierarchy="tertiary" ref={button} />}>
				<PlusIcon />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="start" anchor={() => boxOf(button)} side="top" sideOffset={8}>
					<Menu.Popup
						className={styles.menu}
						data-rbf-menu=""
						finalFocus={() => {
							focus();
							return false;
						}}
					>
						<Menu.Item
							className={styles.item}
							data-rbf-item="upload"
							endAdornment={<span className={styles.aside}>⌘U</span>}
							icon={<UploadIcon />}
							onClick={() => pickFile(boxOf(button))}
						>
							{t("upload")}
						</Menu.Item>
						<div aria-hidden className={styles.gap} />
						{later("feature", <FeatureIcon />)}
						{later("machine", <MachineIcon />)}
						{later("folder", <FolderIcon />)}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

/** Draws nothing. Enter over the "/" list, ⌘U, and where that list stands. */
function Keys() {
	const here = useRef<HTMLSpanElement>(null);
	const match = Composer.useSuggestionMatch(SLASH_ANYWHERE);
	const query = useRef<SlashQuery>(undefined);
	useLayoutEffect(() => {
		query.current = match?.query;
	});
	useEffect(() => {
		// Capturing on the document: before Roam's own handler, and before WebKit takes ⌘U for underline.
		const onKey = (event: KeyboardEvent) => {
			const box = boxOf(here);
			const text = box?.querySelector<HTMLElement>("[data-message]");
			if (!text?.contains(event.target as Node)) return;
			if (letEnterSend(event, text, query.current, ROAM_WORDS.searching)) return;
			if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.isComposing || event.key.toLowerCase() !== "u") return;
			event.preventDefault();
			event.stopPropagation();
			pickFile(box);
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, []);
	useListPlace(here);
	return <span hidden ref={here} />;
}

/** The least room above the box, in px, for the list to stand there. Under it, Roam's own place is used. */
const LIST_ROOM = 160;

/** While a list is open over the box, tells our styles where the box is: the list is as wide, and stands above it. */
function useListPlace(here: RefObject<HTMLElement | null>) {
	useEffect(() => {
		const box = boxOf(here);
		if (box === null) return;
		const root = document.documentElement;
		const isOpen = () => box.querySelector("[data-message]")?.hasAttribute("data-popup-open") === true;
		const place = () => {
			if (!isOpen()) return;
			const { left, top, width } = box.getBoundingClientRect();
			root.toggleAttribute("data-rbf-list", top >= LIST_ROOM);
			root.style.setProperty("--rbf-list-left", `${left}px`);
			root.style.setProperty("--rbf-list-bottom", `${root.clientHeight - top}px`);
			root.style.setProperty("--rbf-list-top", `${top}px`);
			root.style.setProperty("--rbf-list-width", `${width}px`);
		};
		const opened = new MutationObserver(place);
		opened.observe(box, { attributes: true, attributeFilter: ["data-popup-open"], subtree: true });
		const resized = new ResizeObserver(place);
		resized.observe(box);
		window.addEventListener("resize", place);
		return () => {
			opened.disconnect();
			resized.disconnect();
			window.removeEventListener("resize", place);
			if (isOpen()) root.removeAttribute("data-rbf-list");
		};
	}, [here]);
}

/** Whether the agent works, from the feed Roam's own box holds too. The page updates only when it flips. */
function useWorking(session: SessionId, conversation: ConversationKey): boolean {
	const hold = useHeld(AgentConversation, { session, conversation }, NO_READ);
	const feed = hold.kind === "ready" ? hold.held : undefined;
	const reader = feed?.can.read;
	const { overlap } = useAction(feed);
	const [working, setWorking] = useState(false);
	useEffect(() => {
		if (reader === undefined) return;
		const abort = new AbortController();
		let stop: (() => Promise<unknown>) | undefined;
		const apply = (view: unknown) => {
			// Null while the chat isn't there.
			const { docs } = (view ?? {}) as { readonly docs?: { readonly "pi.live"?: { readonly run?: unknown } } };
			setWorking(docs?.["pi.live"]?.run !== undefined);
		};
		void overlap((ctx) => reader.view.watch(withAbortSignal(abort.signal, ctx))).then((result) => {
			if (result.kind !== "done") return;
			const watched = result.value;
			if (abort.signal.aborted) return void watched.stop();
			stop = () => watched.stop();
			apply(watched.value);
			watched.start(async (call) => {
				if (!abort.signal.aborted && call.kind === "value") apply(call.value);
			});
		});
		return () => {
			abort.abort();
			void stop?.();
		};
	}, [reader, overlap]);
	return working;
}

function SendKeys({ where: { session, conversation } }: ComposerButtonProps) {
	if (session === undefined || conversation === undefined) return null;
	return (
		<Safe>
			<SendKeysIn conversation={conversation} session={session} />
		</Safe>
	);
}

function SendKeysIn({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const { t } = useMessages(messages);
	const { empty } = Composer.useStatus();
	const working = useWorking(session, conversation);
	if (!working || empty) return null;
	return (
		<span className={styles.keys} data-rbf-keys="">
			<span>{t("steerKey")}</span>
			<span>{t("followUpKey")}</span>
		</span>
	);
}

function Footer(props: ComposerFooterViewProps) {
	const { BuiltIn } = props;
	return (
		<Safe fallback={<BuiltIn {...props} />}>
			<FooterRow {...props} />
		</Safe>
	);
}

function FooterRow({ location, figures, pickers }: ComposerFooterViewProps) {
	return (
		<div className={styles.right} data-rbf-right="">
			{location}
			{figures}
			<div className={styles.model}>{pickers}</div>
		</div>
	);
}

/** `/compact`, as Roam lists it: at the very start of a message, for someone who may change the chat. */
function Compact(props: TextSourceProps) {
	return (
		<Safe fallback={<NoCompact {...props} />}>
			<CompactIn {...props} />
		</Safe>
	);
}

function CompactIn({ query, where: { session, conversation }, report }: TextSourceProps) {
	const { t } = useMessages(messages);
	const params = session === undefined || conversation === undefined ? undefined : { session, conversation };
	const hold = useHeld(AgentConversation, params, NO_READ);
	const known = params === undefined || hold.kind !== "loading";
	const mayCompact = hold.kind === "ready" && hold.held.can.configure !== undefined;
	const atStart = Composer.useSuggestionMatch(SLASH_AT_START) !== null;
	const hint = t("compactHint");
	useEffect(() => {
		const score = rankLabel(query, COMPACT);
		const items = mayCompact && atStart && score > 0 ? [{ key: COMPACT, label: COMPACT, hint, score, insert: `/${COMPACT} ` }] : [];
		report({ query, items, done: known });
	}, [query, report, mayCompact, known, atStart, hint]);
	return null;
}

/** Without a report, the whole "/" list would search forever. */
function NoCompact({ query, report }: TextSourceProps) {
	useEffect(() => report({ query, items: [], done: true }), [query, report]);
	return null;
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, [
		...messages.translations,
		{ namespace: "pi.transcript", locale: "en", override: true, messages: ROAM_WORDS },
	]);
	self.contribute(Components, [componentOf(ComposerFooterView, Footer, { replaces: true })]);
	composerPart(self, { slot: "controls", part: promptBoxPlugin.id("plus"), component: Plus });
	composerPart(self, { slot: "footer", part: promptBoxPlugin.id("send-keys"), component: SendKeys });
	composerPart(self, {
		slot: "suggestions",
		part: promptBoxPlugin.id("skills"),
		trigger: ANYWHERE,
		completes: { kind: "mentions", types: [SKILL] },
	});
	composerPart(self, {
		slot: "suggestions",
		part: promptBoxPlugin.id("compact"),
		trigger: ANYWHERE,
		completes: { kind: "text", title: messages.message("commands"), source: Compact },
	});
});
