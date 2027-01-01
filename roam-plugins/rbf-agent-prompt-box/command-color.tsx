// Roam's own command in his words, in a color. It's plain text, which the editor would undo any change to, so the browser
// colors the letters and nothing in the page changes (CSS custom highlights).

import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef } from "react";
import { commandAtStart } from "./command-rules.ts";

const NO_READ = [] as const;
/** web.module.css has its color. */
const NAME = "rbf-command";

/** Each box has its own stretch in the one highlight of the page. */
function colored(): Highlight {
	const has = CSS.highlights.get(NAME);
	if (has !== undefined) return has;
	const made = new Highlight();
	CSS.highlights.set(NAME, made);
	return made;
}

export function CommandColor({ where: { session, conversation } }: ComposerButtonProps) {
	const here = useRef<HTMLSpanElement>(null);
	const hold = useHeld(AgentConversation, session === undefined || conversation === undefined ? undefined : { session, conversation }, NO_READ);
	/** Roam runs it only for someone who may change the chat. */
	const runs = hold.kind === "ready" && hold.held.can.configure !== undefined;
	useEffect(() => {
		const text = here.current?.closest("[data-composer-field]")?.querySelector<HTMLElement>("[data-message]");
		if (text == null || !runs || !("highlights" in CSS)) return;
		const all = colored();
		let now: Range | undefined;
		const look = () => {
			if (now !== undefined) all.delete(now);
			now = commandAtStart(text);
			if (now !== undefined) all.add(now);
		};
		look();
		const seen = new MutationObserver(look);
		seen.observe(text, { childList: true, characterData: true, subtree: true });
		return () => {
			seen.disconnect();
			if (now !== undefined) all.delete(now);
		};
	}, [runs]);
	return <span hidden ref={here} />;
}
