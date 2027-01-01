// How he signed in to a model's provider, asked of Roam's server: a page can't hold a provider without knowing its kind.

import { method, obj, Server, type Static, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ModelProviderInfo, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { promptBoxPlugin } from "./plugin.ts";

export const Login = promptBoxPlugin.remote("login", {
	version: 1,
	params: { workspace: WorkspaceId, provider: ProviderId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { read: method(obj({}), ModelProviderInfo) },
});
export type Login = Static<typeof ModelProviderInfo>;
