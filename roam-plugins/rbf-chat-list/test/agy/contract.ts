import { editor, obj, plugin } from "@earendil-works/pi-roam/v1";
import { type ModelId, ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";

/** The name of AGY's own plugin and its model provider: that's how the card knows an AGY chat. */
export const agyPlugin = plugin("rbf.agy");
export const Agy = agyPlugin.thing("agy", { implements: ModelProvider, version: 1, make: { atLeast: editor, for: "people" }, ticks: {}, input: obj({}) });

export const PROVIDER = "agy-standin" as ProviderTypeId;

const model = (id: string, name: string) => ({
	id: id as ModelId,
	name,
	api: "agy-standin",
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
