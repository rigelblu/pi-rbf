// What goes first when the line under the box is too narrow for everything. It's measured, because the words of the button
// at its left are as long as his folders' names. web.module.css says what each step hides.

import { type RefObject, useLayoutEffect } from "react";

const FIT = "data-rbf-fit";
const MEASURES = "data-rbf-measures";
const ASIDE = "data-rbf-aside";
/** On the line: the two send keys step aside. */
const HUSH = "data-rbf-hush";
/** 1 the repo, 2 the cost, 3 the ring, or from 80% the model, 4 the rest at the right. After that the name shortens. */
const STEPS = 4;
/** Beside the two send keys, a button with a shortened name says nothing in less than this, in px. */
const LEAST = 60;

/** In one go before the page is drawn, and from the start each time, so that one width always ends the same. */
function fit(line: HTMLElement) {
	const button = line.querySelector<HTMLElement>("[data-rbf-where]");
	const refusal = line.querySelector<HTMLElement>("[data-error-line]");
	button?.removeAttribute(ASIDE);
	line.removeAttribute(HUSH);
	line.setAttribute(MEASURES, "");
	let step = -1;
	do line.setAttribute(FIT, String(++step));
	while (step < STEPS && line.scrollWidth > line.clientWidth);
	// Why Roam refused a move matters more than a hint about two keys. It may be cut, so a tooltip has all of it.
	if (refusal !== null) {
		line.toggleAttribute(HUSH, line.scrollWidth > line.clientWidth);
		refusal.title = refusal.textContent ?? "";
	}
	line.removeAttribute(MEASURES);
	const words = button?.firstElementChild;
	if (button == null || words == null || line.querySelector("[data-rbf-keys]") === null || line.hasAttribute(HUSH)) return;
	button.toggleAttribute(ASIDE, words.scrollWidth > words.clientWidth && button.clientWidth < LEAST);
}

/** Fits the line `here` stands on, while `on`. Else that line keeps the rules it has without the button. */
export function useFit(here: RefObject<HTMLElement | null>, on: boolean) {
	useLayoutEffect(() => {
		if (!on) return;
		const line = here.current?.closest<HTMLElement>("[data-composer-footer]");
		if (line == null) return;
		const again = () => fit(line);
		again();
		// His text size in Roam changes the line's margins, and with them its size.
		const sized = new ResizeObserver(again);
		sized.observe(line);
		const changed = new MutationObserver(again);
		changed.observe(line, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["data-rbf-where", "data-drops", "data-rbf-ring", "data-rbf-tip", "data-rbf-cost", "data-rbf-context", "data-popup-open"] });
		// What has the keys stays on the line, and nothing else tells when they leave it.
		line.addEventListener("focusout", again);
		return () => {
			sized.disconnect();
			changed.disconnect();
			line.removeEventListener("focusout", again);
			line.removeAttribute(FIT);
			line.removeAttribute(HUSH);
		};
	}, [here, on]);
}
