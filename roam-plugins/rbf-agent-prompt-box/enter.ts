/** What the "/" list at the cursor needs to tell a path from a skill: the text after the "/", or undefined where no "/" list is meant. */
export type SlashQuery = string | undefined;

/** Whether Enter goes to the list (it picks the marked row, or waits for one), or sends the message. */
export function enterSends(query: string, list: { readonly hasRow: boolean; readonly searching: boolean }, altKey: boolean): boolean {
	// A second "/" in the word makes it a path, whatever the list shows.
	if (query.includes("/")) return true;
	// Option+Enter picks nothing in Roam.
	if (list.hasRow) return altKey;
	return !list.searching;
}

/**
 * Lets Enter send a message while the "/" list is open and has nothing to pick. Roam leaves Enter to an open list, also
 * to one that found nothing, so a message ending in a path stayed in the box. Returns whether it stepped in.
 *
 * ⌘Enter never picks from a list, so it always goes to Roam's own handler: it sends to the other reader, switches, or
 * does nothing. Left to an open list, it would reach the editor's own shortcut, which sends what's typed so far.
 *
 * When the list can't be found, as after a Roam update, nothing is sent: a message still in the box can be sent later,
 * and a half-typed one can't be taken back.
 */
export function letEnterSend(event: KeyboardEvent, text: HTMLElement, query: SlashQuery, searching: string): boolean {
	if (event.key !== "Enter" || event.ctrlKey || (event.shiftKey && !event.metaKey)) return false;
	// 229: WebKit can deliver the Enter that ends a composition with `isComposing` false.
	if (event.isComposing || event.keyCode === 229) return false;
	if (query === undefined || !text.hasAttribute("data-popup-open")) return false;
	const list = document.getElementById(text.getAttribute("aria-controls") ?? "");
	if (list === null) {
		// Holds back the editor's own shortcut. Without ⌘, Roam and the open list decide.
		if (event.metaKey) event.preventDefault();
		return false;
	}
	const hasRow = list.getAttribute("role") === "listbox" || list.querySelector("[role=option]") !== null;
	if (!event.metaKey && !enterSends(query, { hasRow, searching: list.textContent?.includes(searching) === true }, event.altKey)) return false;
	// Roam's key handler looks at this mark, and only at it. It runs next, for this same key press.
	text.removeAttribute("data-popup-open");
	setTimeout(() => {
		if (list.isConnected) text.setAttribute("data-popup-open", "");
	});
	return true;
}
