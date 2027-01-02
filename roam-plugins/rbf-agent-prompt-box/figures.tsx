// The line under the box: how full the chat is, and what it costs. Roam draws both, and AGY its own count in Roam's place.
// We draw neither. We mark the line, and web.module.css does the rest. Without our marks the line is Roam's own.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useRef } from "react";
import { agysFull, Figures as FigureSwitches, type Full, fullOf, keyOf, NEAR, percentOf, type Shown, shownFor, startsWith, tokensOf } from "./figure-rules.ts";
import { messages } from "./plugin.ts";
import { useLogin } from "./use-login.ts";

type Here = { readonly session: SessionId; readonly conversation: ConversationKey };

const MODEL = ["model"] as const;
const CURRENT = ["current"] as const;
/** What a line shows when nothing more can be known. */
const NO_MORE: Shown = { context: true, cost: false };

const CONTEXT = '[data-composer-figures] [data-figure="context"]';
const MARKS = ["data-rbf-context", "data-rbf-cost"] as const;
/** On a context button: `near` from 80%, else `far`. `words`: only the tokens used are known. `none`: nothing is. */
const RING = "data-rbf-ring";
const TIP = "data-rbf-tip";
const SAID = "aria-description";
const SHARE = "--rbf-share";
/** The same whole number as in the tooltip, for the chat list's card. Not there while nobody knows it. */
const PERCENT = "data-rbf-percent";

export function Figures({ where: { session, conversation } }: ComposerButtonProps) {
	return session === undefined || conversation === undefined ? null : <FiguresIn conversation={conversation} session={session} />;
}

function FiguresIn({ session, conversation }: Here) {
	const { t } = useMessages(messages);
	const here = useRef<HTMLSpanElement>(null);
	const { shown, size } = useShown({ session, conversation });
	const context = shown === undefined ? "waiting" : shown.context ? "on" : "off";
	const cost = shown?.cost === true ? "on" : "off";
	useLayoutEffect(() => {
		const line = here.current?.closest<HTMLElement>("[data-composer-footer]");
		if (line == null) return;
		const mark = () => markLine(line, { context, cost }, size, (full) => (typeof full === "number" ? t("contextUsed", full) : t("contextTip", Math.floor(percentOf(full)), Math.min(full.used, full.limit), full.limit, full.compacts)));
		mark();
		const seen = new MutationObserver(mark);
		seen.observe(line, { subtree: true, childList: true, attributes: true, characterData: true, attributeFilter: ["aria-valuenow", "data-agy-compacts"] });
		return () => {
			seen.disconnect();
			clear(line);
		};
	}, [context, cost, size, t]);
	return <span hidden ref={here} />;
}

/** What he wants to see for the model he picked (`undefined`: not known yet), and how much that model holds (`null`: nobody says, `undefined`: not known yet). */
function useShown({ session, conversation }: Here): { readonly shown: Shown | undefined; readonly size: number | null | undefined } {
	const choice = useHeld(ConversationChoice, { session, conversation }, MODEL);
	const mine = useHeld(MyPreferences, { key: FigureSwitches.name }, CURRENT);
	const picked = choice.kind === "ready" ? choice.held.data.model : null;
	const login = useLogin(session, picked?.provider);
	const offered = useSessionModels(session, "own");
	// Not `usePreference`: it gives the default until his own is in.
	const current = mine.kind === "ready" ? mine.held.data.current : undefined;
	const rows = offered.kind === "ready" ? offered.rows.find(({ provider }) => provider === picked?.provider) : undefined;
	const model = rows?.models.find((one) => one.model === picked?.model);
	const size = model?.contextWindow ?? (offered.kind === "loading" ? undefined : null);
	if (choice.kind === "loading" || mine.kind === "loading") return { shown: undefined, size };
	if (picked == null || current === undefined) return { shown: NO_MORE, size };
	const starts = login == null || model === undefined ? NO_MORE : startsWith(model.cost, login);
	return { shown: shownFor(readPreferenceValue(FigureSwitches, current), keyOf(picked.provider, picked.model), starts), size };
}

function unmark(button: HTMLElement) {
	button.removeAttribute(RING);
	button.removeAttribute(TIP);
	button.removeAttribute(SAID);
	button.removeAttribute(PERCENT);
	button.style.removeProperty(SHARE);
}

function clear(line: HTMLElement) {
	for (const mark of MARKS) line.removeAttribute(mark);
	for (const button of line.querySelectorAll<HTMLElement>(`[${RING}]`)) unmark(button);
}

type Bar = { readonly button: HTMLElement; /** `undefined`: it can't be read. `null`: nothing is known, or not yet. A number: only the tokens used. */ readonly full: Full | number | null | undefined };

/** How full one button says the chat is. Roam counts against all the model holds, AGY against where it shortens the chat. */
function read(button: HTMLElement, size: number | null | undefined): Bar {
	const now = button.querySelector("[aria-valuenow]")?.getAttribute("aria-valuenow");
	const value = now == null || now === "" ? Number.NaN : Number(now);
	const said = button.querySelector("[data-figure-value]")?.textContent;
	const loading = button.querySelector("[data-figure-loading]") !== null;
	if (!Number.isFinite(value) || (said === undefined && !loading)) return { button, full: undefined };
	// Roam leaves the share from before in the bar while it loads, and says "–" when it doesn't know.
	if (loading || !/^\s*\d/.test(said ?? "")) return { button, full: null };
	if (button.hasAttribute("data-agy-context")) return { button, full: agysFull(said!, value, button.hasAttribute("data-agy-compacts")) };
	if (size === undefined) return { button, full: null };
	// Roam then says "75K/–", and leaves the meter at 0.
	if (size === null) return { button, full: tokensOf(said!.split("/")[0]) || null };
	// Roam shows a model he just picked at once. Ours comes from the server a moment later. In other languages, like
	// "200 Tsd.", its words can't be compared, and ours counts.
	const roams = tokensOf(said!.split("/")[1]);
	if (roams && Math.abs(roams / size - 1) > 0.1) return { button, full: null };
	const used = (value / 100) * size;
	return { button, full: fullOf(used, size) ?? (used >= 1 ? used : null) };
}

/** Marks the line only while every bar on it can be read: else Roam's own colors would be gone, and nothing in their place. */
function markLine(line: HTMLElement, marks: { readonly context: string; readonly cost: string }, size: number | null | undefined, says: (full: Full | number) => string) {
	// Roam's own bar is still there under AGY's, hidden, and with another number.
	const agys = line.querySelector(`${CONTEXT}[data-agy-context]`) !== null;
	const all = [...line.querySelectorAll<HTMLElement>(CONTEXT)];
	const bars = all.filter((button) => !agys || button.hasAttribute("data-agy-context")).map((button) => read(button, size));
	if (bars.length === 0 || bars.some(({ full }) => full === undefined)) return clear(line);
	for (const button of all) if (!bars.some((one) => one.button === button)) unmark(button);
	for (const { button, full } of bars) {
		if (full == null) {
			unmark(button);
			button.setAttribute(RING, "none");
			continue;
		}
		button.setAttribute(TIP, says(full));
		// Roam's own label counts to all the model holds.
		button.setAttribute(SAID, says(full));
		if (typeof full === "number") {
			button.style.removeProperty(SHARE);
			button.removeAttribute(PERCENT);
			button.setAttribute(RING, "words");
			continue;
		}
		const percent = percentOf(full);
		button.style.setProperty(SHARE, `${percent}%`);
		button.setAttribute(PERCENT, String(Math.floor(percent)));
		button.setAttribute(RING, percent >= NEAR ? "near" : "far");
	}
	line.setAttribute("data-rbf-context", marks.context);
	line.setAttribute("data-rbf-cost", marks.cost);
}
