import { constant, defineFacet, invalid } from "@earendil-works/pi-roam/v1";
import { DEFAULT_PROMPT_CACHE, type ModelsRefreshedAt, PromptCache } from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ModelDefinitions, ModelRows, modelInfo, modelRows, setPromptCache } from "@earendil-works/pi-roam/v1/server/providers";
import { MODELS, PROVIDER, StandIn, standInPlugin } from "./contract.ts";

const PromptCacheValue = standInPlugin.thingValue(StandIn, "prompt-cache", { version: 1, schema: PromptCache, empty: DEFAULT_PROMPT_CACHE });
const Rows = standInPlugin.local("model-rows", { version: 1, params: {}, members: { rows: ModelRows } });
const INFOS = MODELS.map(modelInfo);

export default defineFacet((host, self) => {
	host.serve(Rows, (_params, object) => ({ rows: modelRows(object, constant(INFOS)) }));
	thingServer(host, StandIn, {
		values: [PromptCacheValue],
		implement: ({ thing, self: object }) => {
			const promptCache = PromptCacheValue.at(object, thing);
			return {
				info: constant({
					providerType: PROVIDER,
					providerName: "Stand-in",
					// A test sets it before it starts its Roam.
					method: (process.env.STANDIN_LOGIN === "account" ? "oauth" : "api_key") as "oauth" | "api_key",
					status: "signedIn" as const,
					catalog: { kind: "listed" as const },
				}),
				models: object.list("models", object.get(Rows, {}).rows).value,
				authorize: async () => ({ auth: { apiKey: "standin" } }),
				signInAgain: async () => {
					throw invalid("args", "a stand-in has no sign-in");
				},
				modelsRefreshedAt: constant<ModelsRefreshedAt>({ kind: "none" }),
				refreshModels: async () => {
					throw invalid("args", "a stand-in has no live models");
				},
				promptCache: promptCache.value,
				setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
			};
		},
	});
	self.contribute(ModelDefinitions, [
		{ kind: StandIn.name, definition: async (_thing, model) => MODELS.find(({ id }) => id === model), typed: async () => [] },
	]);
});
