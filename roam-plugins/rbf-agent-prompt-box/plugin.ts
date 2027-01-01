import { plugin } from "@earendil-works/pi-roam/v1";

export const promptBoxPlugin = plugin("rbf.agent-prompt-box");

/** "75K", and "1.2M", where a whole million would say too little. */
const tokens = (count: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: count < 999_500 ? 0 : 1 }).format(count);

export const messages = promptBoxPlugin.messages({
	en: {
		plus: "Add to message or chat",
		upload: "Upload a file",
		feature: "Feature",
		soon: "Coming soon",
		commands: "Commands",
		compactHint: "Shorten a long chat",
		steerKey: "↵ at its next step",
		followUpKey: "⌥↵ when it's done",
		stop: "Stop",
		stopAgent: "Stop the agent",
		takeOut: (nth: number, name: string) => `Take out image ${nth}, ${name}`,
		openPicture: (nth: number, name: string) => `Open image ${nth}, ${name}`,
		contextTip: (percent: number, used: number, limit: number, compacts: boolean) =>
			`Context: ${percent}% used, ${tokens(used)} of ${tokens(limit)}${compacts ? " before it compacts" : ""}`,
		contextUsed: (used: number) => `${tokens(used)} used`,
		figures: "Context and cost",
		figuresHint:
			"Choose what stands under the box you write in, for each model. The context ring is full where the agent shortens the chat by itself. From 80% it turns violet, and without it nothing tells you. The cost is the whole session's at list prices, also for what a subscription paid.",
		context: "Context",
		cost: "Cost",
		switchName: (part: string, model: string) => `${part}, ${model}`,
		noModels: "No models yet. Add a model provider first.",
		firstPictures: "Your agent gets the first 4 pictures.",
	},
});

/** Our words in place of Roam's own, by Roam's names for them (`pi.transcript`). */
export const ROAM_WORDS = {
	// web.module.css compares with this one, for a short hint in a narrow box.
	placeholder: "/ for skills, @ to mention",
	queuedSteer: "at its next step",
	queuedFollowUp: "when it's done",
	// Roam's own word. enter.ts compares with it, so it's ours to set.
	searching: "Searching…",
} as const;
