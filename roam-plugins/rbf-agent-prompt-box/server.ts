// On Roam's server: keeps his switches for the line under the box, and tells how he signed in to a provider.

import { allow, constant, defineFacet, deny } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { thingAs } from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { Figures } from "./figure-rules.ts";
import { Login } from "./login.ts";

export default defineFacet((host, self) => {
	self.contribute(Preferences, [Figures]);
	host.serve(
		Login,
		({ workspace, provider }, _principal, _admission, object) => {
			const asProvider = thingAs(object, ModelProvider);
			// With the caller's own rights: who may not see the provider is refused here too.
			return { read: async (_nothing, ctx) => (await asProvider({ workspace, thing: provider }, ctx)).info.value };
		},
		{ admit: (_params, principal) => constant(principal.kind === "person" ? allow({}) : deny("only a person asks how they pay")) },
	);
});
