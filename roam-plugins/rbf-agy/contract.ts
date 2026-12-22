import { editor, obj } from "@earendil-works/pi-roam/v1";
import { ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { agyPlugin } from "./plugin.ts";

export const Agy = agyPlugin.thing("agy", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	ticks: {},
	input: obj({}),
});

export const AGY_TYPE = "agy" as ProviderTypeId;
