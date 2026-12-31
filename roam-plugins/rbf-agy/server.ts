import { constant, defineFacet, epochNow, invalid, method, obj } from "@earendil-works/pi-roam/v1";
import { DEFAULT_PROMPT_CACHE, ModelCatalog, type ModelId, type ModelInfo, ModelsRefreshedAt } from "@earendil-works/pi-roam/v1/providers";
import { People, serveRequestTypes, thingServer } from "@earendil-works/pi-roam/v1/server";
import { ModelDefinitions, ModelRows, modelRows } from "@earendil-works/pi-roam/v1/server/providers";
import { AGY_TYPE, Agy, AgyQuestion, Approval, OWNER_ID, OWNER_NAME } from "./contract.ts";
import { LEVELS } from "./lib/agy-native.ts";
import { messages } from "./messages.ts";
import { definitionOf, type Listing, listModels } from "./models.ts";
import { agyPlugin } from "./plugin.ts";

const Models = agyPlugin.local("models", {
	version: 1,
	params: {},
	members: { rows: ModelRows, catalog: ModelCatalog, refreshedAt: ModelsRefreshedAt, refresh: method(obj({})) },
});

type Read = { readonly listing: Listing; readonly at: ModelsRefreshedAt };
const NOT_READ: Read = { listing: { kind: "listed", models: [] }, at: { kind: "never" } };

const NO_WARMING = { ...DEFAULT_PROMPT_CACHE, warm: false };

const infoOf = (model: Parameters<typeof definitionOf>[0]): ModelInfo => {
	const { id, name, reasoning, thinkingLevelMap, contextWindow, cost } = definitionOf(model);
	const thinkingLevels = reasoning ? LEVELS.filter((level) => thinkingLevelMap[level] !== null) : (["off"] as const);
	return { model: id as ModelId, name, reasoning, thinkingLevels: [...thinkingLevels], contextWindow, cost };
};

export default defineFacet((host, self) => {
	let last: Read | undefined;
	let reading: Promise<Read> | undefined;
	const read = (): Promise<Read> => {
		reading ??= listModels().then((listing) => {
			const at: ModelsRefreshedAt = listing.kind === "listed" ? { kind: "refreshed", at: epochNow() } : (last ?? NOT_READ).at;
			reading = undefined;
			last = { listing, at };
			return last;
		});
		return reading;
	};
	const known = async (): Promise<Read> => last ?? read();

	host.serve(Models, (_params, object) => {
		const shown = object.writable<Read>(last ?? NOT_READ);
		object.onLive(async () => shown.set(await known()));
		return {
			rows: modelRows(object, object.derive([shown], ([{ listing }]) => (listing.kind === "listed" ? listing.models.map(infoOf) : []))),
			catalog: object.derive([shown], ([{ listing }]): ModelCatalog =>
				listing.kind === "listed" ? { kind: "listed" } : { kind: "failed", message: messages.message(listing.reason), details: listing.details },
			),
			refreshedAt: object.derive([shown], ([{ at }]) => at),
			refresh: async () => {
				shown.set(await read());
				return null;
			},
		};
	});

	thingServer(host, Agy, {
		making: async () => void (await known()),
		implement: ({ self: object }) => {
			const models = object.get(Models, {});
			return {
				info: object.derive([models.catalog], ([catalog]) => ({
					providerType: AGY_TYPE,
					providerName: "Antigravity (harness)",
					method: "api_key" as const,
					status: "signedIn" as const,
					catalog,
				})),
				models: object.list("models", models.rows).value,
				modelsRefreshedAt: object.derive([models.refreshedAt], ([at]) => at),
				promptCache: constant(NO_WARMING),
				authorize: async (_args, ctx) => {
					const { person, name } = await (await ctx.get(People, {})).owner({}, ctx);
					return { auth: {}, env: { [OWNER_ID]: person, [OWNER_NAME]: name } };
				},
				signInAgain: async () => {
					throw invalid("args", "rbf.agy: AGY signs in itself");
				},
				refreshModels: (_args, ctx) => models.refresh({}, ctx),
				setPromptCache: async () => {
					throw invalid("args", "rbf.agy: cache warming stays off");
				},
			};
		},
	});

	serveRequestTypes(self, [Approval, AgyQuestion]);
	self.contribute(ModelDefinitions, [
		{
			kind: Agy.name,
			definition: async (_provider, id) => {
				const { listing } = await known();
				const model = listing.kind === "listed" ? listing.models.find((each) => each.id === id) : undefined;
				return model && definitionOf(model);
			},
		},
	]);
});
