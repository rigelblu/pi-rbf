import { Composer } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { type Command, useAction, useCommand, useHeld, useKeyMatch, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useRef } from "react";
import { messages, promptBoxPlugin } from "./plugin.ts";
import { useWorking } from "./working.ts";

/** Escape, as a command: Roam's key system finds the chat in use, and gives an open menu or dialog the key first. */
export const StopAgent: Command = { id: promptBoxPlugin.id("stop"), title: messages.message("stopAgent"), keys: ["escape"] };

const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';

/** Stops the agent with Escape wherever the cursor is in this chat, and with a button beside Send. */
export function Stop({ where: { session, conversation }, focus }: ComposerButtonProps) {
	if (session === undefined || conversation === undefined) return null;
	return <StopIn conversation={conversation} focus={focus} session={session} />;
}

function StopIn({ session, conversation, focus }: { readonly session: SessionId; readonly conversation: ConversationKey; readonly focus: () => void }) {
	const { t } = useMessages(messages);
	const { empty } = Composer.useStatus();
	const working = useWorking(session, conversation);
	const hold = useHeld(AgentConversation, { session, conversation }, []);
	const stopper = hold.kind === "ready" ? hold.held.can.stop : undefined;
	// The stop Roam's own button calls. A second one while the first is out does nothing.
	const { run } = useAction(stopper);
	const stop = working && stopper !== undefined ? () => run(stopper.abort) : undefined;
	useCommand(StopAgent, stop);

	const here = useRef<HTMLSpanElement>(null);
	const isStop = useKeyMatch(StopAgent);
	// Roam's key system leaves a text field's plain keys alone, so these are ours.
	const onKey = useEffectEvent((event: KeyboardEvent) => {
		if (stop === undefined || event.defaultPrevented || event.repeat || !isStop(event)) return;
		// 229: WebKit can deliver the key that ends a composition with `isComposing` false.
		if (event.isComposing || event.keyCode === 229 || !(event.target instanceof HTMLElement)) return;
		const field = event.target.closest<HTMLElement>(FIELD);
		if (field === null) return;
		if (field === here.current?.closest("[data-composer-field]")?.querySelector("[data-message]")) void stop();
		// Another field of this chat, like an answer on a card: what's in it stays. Roam marks a whole chat with this name.
		else if (here.current?.closest("[data-attach-drop]")?.contains(field)) field.blur();
		else return;
		event.preventDefault();
	});
	useEffect(() => {
		// On the window, so an open list, a card or Roam's own Stop has had the key before.
		const listen = (event: KeyboardEvent) => onKey(event);
		window.addEventListener("keydown", listen);
		return () => window.removeEventListener("keydown", listen);
	}, []);
	return (
		<>
			<span hidden ref={here} />
			{/* In an empty box Roam draws its own. */}
			{stop === undefined || empty ? null : (
				<Composer.Stop
					aria-label={t("stop")}
					data-rbf-stop=""
					onClick={() => {
						void stop();
						focus();
					}}
				/>
			)}
		</>
	);
}
