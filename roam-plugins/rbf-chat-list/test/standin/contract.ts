import { editor, obj, plugin } from "@earendil-works/pi-roam/v1";
import { type ModelId, ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";

export const standInPlugin = plugin("rbf.chat-list-standin");

export const StandIn = standInPlugin.thing("model-provider", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	ticks: {},
	input: obj({}),
});

export const PROVIDER = "chat-list-standin" as ProviderTypeId;

const model = (id: string, name: string) => ({
	id: id as ModelId,
	name,
	api: "chat-list-standin",
	provider: PROVIDER,
	baseUrl: "http://localhost:0",
	reasoning: true,
	input: ["text" as const, "image" as const],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 200_000,
	maxTokens: 16_384,
});

export const SHORT = model("neon", "Neon");
export const MODELS = [SHORT];
