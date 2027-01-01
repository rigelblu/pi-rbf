import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { Login } from "./login.ts";

const NO_READ = [] as const;
/** He can sign in another way while a chat is open, and Roam tells us nothing of it. So we ask again, this often. */
const AGAIN = 30_000;

/** How he signed in to `provider`. `undefined`: not known yet. `null`: it can't be known. */
export function useLogin(workspace: WorkspaceId, provider: ProviderId | undefined): Login | null | undefined {
	const hold = useHeld(Login, provider === undefined ? undefined : { workspace, provider }, NO_READ);
	const read = hold.kind === "ready" ? hold.held.plain.read : undefined;
	const { overlap } = useAction();
	const [known, setKnown] = useState<{ readonly provider: ProviderId; readonly login: Login | null }>();
	useEffect(() => {
		if (read === undefined || provider === undefined) return;
		let gone = false;
		const ask = () =>
			void overlap((ctx) => read({}, ctx)).then((result) => {
				if (gone) return;
				const login = result.kind === "done" ? result.value : null;
				setKnown((was) => (was?.provider === provider && JSON.stringify(was.login) === JSON.stringify(login) ? was : { provider, login }));
			});
		ask();
		const again = setInterval(() => document.visibilityState === "visible" && ask(), AGAIN);
		return () => {
			gone = true;
			clearInterval(again);
		};
	}, [read, provider, overlap]);
	if (hold.kind === "failed" || hold.kind === "unavailable") return null;
	return known !== undefined && known.provider === provider ? known.login : undefined;
}
