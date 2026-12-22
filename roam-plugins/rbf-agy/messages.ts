import { agyPlugin } from "./plugin.ts";

export const messages = agyPlugin.messages({
	en: {
		agy: "AGY",
		notInstalled: "AGY isn't installed on this Mac. Install it, then press Refresh models.",
		signedOut: "AGY isn't signed in on this Mac. Run agy in a terminal, sign in, then press Refresh models.",
		noList: "AGY didn't list its models. Press Refresh models to try again.",
	},
});
