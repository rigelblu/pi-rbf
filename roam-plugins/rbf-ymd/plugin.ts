import { plugin } from "@earendil-works/pi-roam/v1";

export const ymdPlugin = plugin("rbf.ymd");

export const messages = ymdPlugin.messages({
	en: {
		ymd: "YMD",
		frontmatter: "Frontmatter",
		cantShow: "This file can't be shown here.",
		staleMissing: "This file was moved or deleted. Showing the last version.",
		staleUnreadable: "This file can't be shown here anymore (too large or not text). Showing the last version.",
	},
});
