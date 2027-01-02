// Where the chat works: the button under the box, at the left. The chat list (rbf.chat-list) knows the words and draws the
// card around our button. The two share only a name and the types below, which each writes down for itself.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { plugin, useComponent } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentProps, type ComponentType, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useFit } from "./fit.ts";
import { ArrowDownIcon } from "./icons.tsx";
import { Safe } from "./safe.tsx";
import styles from "./web.module.css";

/** `drops`: the first to go on a narrow line. `strong`: in the main color. */
export type WhereWord = { readonly text: string; readonly drops?: true; readonly strong?: true };
export type Where = {
	/** Never empty. `undefined`: not known yet. */
	readonly words: readonly WhereWord[] | undefined;
	/** The card changes the machine too, so Roam's computer icon can go. */
	readonly machine: boolean;
};
export type WhereButtonProps = ComponentProps<"button"> & { readonly where: Where };
export type WhereCardProps = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	/** The card's trigger: `<Popover.Trigger render={<Button aria-label="…" where={…} />} />`. */
	readonly Button: ComponentType<WhereButtonProps>;
	/** The box he writes in, which the card stands above. */
	readonly box: () => HTMLElement | null;
	/** Puts the cursor back in the box, where it was. */
	readonly focus: () => void;
};
/** A change that breaks these types needs a new name: he can have one plugin newer than the other. */
const WhereCard = plugin("rbf.chat-list").component<WhereCardProps>("where-card");

/** How long Roam's computer icon stays away for words that aren't there yet. */
const PATIENCE = 2000;

function useLate(waits: boolean): boolean {
	const [late, setLate] = useState(false);
	useEffect(() => {
		if (!waits) return;
		const timer = setTimeout(() => setLate(true), PATIENCE);
		return () => {
			clearTimeout(timer);
			setLate(false);
		};
	}, [waits]);
	return waits && late;
}

/** Its own `className` would be the card's word on how our button looks. */
function WhereButton({ where: { words, machine }, className: _theirs, ...trigger }: WhereButtonProps) {
	const said = useRef<HTMLSpanElement>(null);
	// The chat list isn't ours, so an empty list counts as none too.
	const known = words !== undefined && words.length > 0;
	useFit(said, known);
	const late = useLate(!known);
	return (
		<button type="button" {...trigger} aria-label={trigger["aria-label"] ?? words?.map(({ text }) => text).join("")} className={styles.where} data-rbf-where={machine && !late ? "all" : "folder"} disabled={!known || trigger.disabled}>
			<span className={styles.whereWords} ref={said}>
				{words?.map(({ text, drops, strong }, nth) => (
					<span data-drops={drops} data-strong={strong} key={nth}>
						{text}
					</span>
				))}
			</span>
			<ArrowDownIcon />
		</button>
	);
}

let versions = 0;
const seen = new WeakMap<object, number>();
/** Another number for each new version of the card, so that one gets another try after an error. Roam draws each chat anew. */
function versionOf(card: object): number {
	const known = seen.get(card) ?? ++versions;
	seen.set(card, known);
	return known;
}

export function WhereItWorks({ where: { session, conversation }, focus }: ComposerButtonProps) {
	const Card = useComponent(WhereCard);
	const here = useRef<HTMLSpanElement>(null);
	const latest = useRef(focus);
	useLayoutEffect(() => {
		latest.current = focus;
	});
	// From our own line and never from the page: beside another chat, that would find the other one's box.
	const box = useCallback(() => here.current?.closest("[data-composer]")?.querySelector<HTMLElement>("[data-composer-field]") ?? null, []);
	const back = useCallback(() => latest.current(), []);
	if (Card === undefined || session === undefined || conversation === undefined) return null;
	return (
		<>
			<span hidden ref={here} />
			<Safe key={versionOf(Card)}>
				<Card box={box} Button={WhereButton} conversation={conversation} focus={back} session={session} />
			</Safe>
		</>
	);
}
