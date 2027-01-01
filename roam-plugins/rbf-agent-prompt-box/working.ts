import { type SessionId, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";

const NO_READ = [] as const;

/** Whether the agent works, from the feed Roam's own box holds too. The page updates only when it flips. */
export function useWorking(session: SessionId, conversation: ConversationKey): boolean {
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
			setWorking(false);
		};
	}, [reader, overlap]);
	return working;
}
