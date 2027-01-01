import { plugin } from "@earendil-works/pi-roam/v1";

export const promptBoxPlugin = plugin("rbf.agent-prompt-box");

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
