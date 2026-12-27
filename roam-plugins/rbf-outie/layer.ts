// A frame that leaves the page loads again when it's back, and Roam takes a chat's views out of its page when you go to another chat. So the posts live in a
// layer of their own, and each is laid over its pane. That way a post stays as you left it, as in cmux.

/** Roam's own Mac app, by the channel it gives its page. */
const APP = (window as { webkit?: { messageHandlers?: Record<string, unknown> } }).webkit?.messageHandlers?.piHost !== undefined;
const KEEP = 10;
/** Room for Roam's divider. Keep it the same as the inset of `.divider::before` in Roam's `plugins/layout/pane-splits.module.css`. */
export const EDGE = 4;

export type Laid = {
	/** The post's number in its chat, and its address: another one is another frame. */
	readonly key: string;
	readonly n: number;
	readonly box: HTMLDivElement;
	readonly frame: HTMLIFrameElement;
	at: readonly [closer: number, left: number, up: number];
	/** The pane's size when it was last in sight. */
	room: readonly [width: number, height: number];
	spot?: HTMLElement | null;
	/** The address the frame shows now, which can be an earlier post's. */
	page?: string;
	grabs: number;
};

/** By chat, the one shown last at the end. */
export const laid = new Map<string, Laid>();

export const layer = document.createElement("div");
layer.style.cssText = "position: fixed; z-index: 0; width: 0; height: 0; top: 0; left: 0";
layer.dataset.outieLayer = "";

// Let the pointer through while a press from Roam's page lasts: Roam looks for its own pane under it. Show the posts half see-through while a tab is dragged:
// Roam's mark, `data-drop`, lies under them. That name isn't published, so an update can change it.
const sheet = new CSSStyleSheet();
sheet.replaceSync(`
	[data-outie-layer][data-press] iframe { pointer-events: none !important }
	body:has([data-drop]) > [data-outie-layer] iframe { opacity: .5 }
`);
let ending: ReturnType<typeof setTimeout> | undefined;
const press = (on: boolean): void => {
	clearTimeout(ending);
	ending = undefined;
	layer.toggleAttribute("data-press", on);
};

// Make the pane the Tab stop, not the post, which comes after all of Roam's page. The stops beside its frame, there only while the keyboard is in it, take Tab and
// Shift-Tab back to the pane.
let leaving = false;
export const isLeaving = () => leaving;
const stop = (of: () => Laid) => {
	const it = document.createElement("i");
	it.tabIndex = -1;
	it.addEventListener("focus", () => {
		leaving = true;
		of().spot?.focus({ preventScroll: true });
		leaving = false;
	});
	return it;
};
const stops = () => {
	for (const { box, frame } of laid.values()) for (const each of box.querySelectorAll("i")) each.tabIndex = document.activeElement === frame ? 0 : -1;
};

export const anchorOf = (session: string) => `--rbf-outie-${session.replace(/[^\w-]/g, "")}`;
export const scheme = () => document.documentElement.dataset.colorScheme;

/** Draws the frame at Roam's own text size (its Bigger text, ⌘+) and at the pinch's. It's laid out as much smaller first, so the post still fills its pane. */
export function draw(one: Laid): void {
	const { width, height } = one.box.getBoundingClientRect();
	if (width > 0 && height > 0) one.room = [width, height];
	const [closer, left, up] = one.at;
	const [wide, high] = one.room;
	const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
	const plain = size === 1 && closer === 1;
	one.frame.style.cssText = [
		"border: 0; margin: 0; pointer-events: auto; position: absolute; top: 0; transform-origin: 0 0",
		`color-scheme: ${scheme() ?? "light dark"}`,
		`left: ${EDGE}px`,
		// In points. Tied to the pane like the place, WebKit would lay the post out without a size first, and a grid in it can keep rows from then.
		`width: ${(wide - 2 * EDGE) / size}px`,
		`height: ${(high - EDGE) / size}px`,
		plain ? "" : `transform: translate(${left * size}px, ${up * size}px) scale(${closer * size})`,
	].join("; ");
}

/** The chat's post in its frame: the one kept, or a new one for a new post. `before` is called ahead of its first request. */
export function frameOf(session: string, { key, n, src, before }: { key: string; n: number; src: string; before: () => void }): Laid {
	let now = laid.get(session);
	if (now?.key !== key) {
		now?.box.remove();
		const frame = document.createElement("iframe");
		frame.title = "Outie";
		frame.setAttribute("sandbox", `allow-scripts allow-same-origin allow-forms allow-modals allow-downloads${APP ? " allow-popups allow-popups-to-escape-sandbox" : ""}`);
		frame.allow = "fullscreen";
		frame.tabIndex = -1;
		const box = document.createElement("div");
		const made: Laid = { key, n, box, frame, at: [1, 0, 0], room: [0, 0], grabs: 0 };
		box.append(stop(() => made), frame, stop(() => made));
		laid.set(session, made);
		before();
		frame.src = src;
		layer.append(box);
		new ResizeObserver(() => draw(made)).observe(box);
		now = made;
	}
	laid.delete(session);
	laid.set(session, now);
	for (const [each, { box, frame }] of laid) {
		if (laid.size <= KEEP) break;
		if (!frame.inert) continue;
		box.remove();
		laid.delete(each);
	}
	return now;
}

export function lay({ box, frame }: Laid, anchor: string): void {
	frame.inert = false;
	box.style.cssText = `position: fixed; overflow: hidden; pointer-events: none; left: anchor(${anchor} left); top: anchor(${anchor} top); width: anchor-size(${anchor} width); height: anchor-size(${anchor} height)`;
}

/** Out of sight at the size it had, so nothing in it moves, and out of reach of the keyboard. */
export function putAway({ box, frame, room: [width, height] }: Laid): void {
	box.style.cssText = `position: fixed; overflow: hidden; left: -20000px; top: 0; width: ${width}px; height: ${height}px`;
	frame.inert = true;
}

/** Puts the layer into Roam's page, and returns what takes it out again. */
export function openLayer(): () => void {
	document.querySelector("#root")!.after(layer);
	document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
	const over = new AbortController();
	const on = { capture: true, signal: over.signal };
	// A press on a post is no drag of Roam's. Right after its window comes to the front, Chrome hands Roam's page one of those, and never the release.
	addEventListener("pointerdown", (event) => press(event.button === 0 && !layer.contains(event.target as Node)), on);
	// Whichever comes, and after Roam has looked where you let go. WebKit leaves `pointerup` out now and then and only says `mouseup`, and a context menu can
	// keep both to itself. Without an end, your next click would go through the post.
	for (const end of ["pointerup", "mouseup", "pointercancel", "contextmenu"]) addEventListener(end, () => void setTimeout(press, 0, false), on);
	// The last resort, when no release came at all. It waits, because WebKit asks the Mac which buttons are down now: when you let go of a tab while you still
	// move, the move before the release says "none" already, and Roam has yet to look where you let go.
	addEventListener("pointermove", (event) => void (event.buttons === 0 && layer.hasAttribute("data-press") && (ending ??= setTimeout(press, 100, false))), on);
	addEventListener("focusin", stops, on);
	addEventListener("blur", stops, { signal: over.signal });
	const bigger = new MutationObserver(() => {
		for (const each of laid.values()) draw(each);
	});
	bigger.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
	return () => {
		over.abort();
		bigger.disconnect();
		layer.remove();
		document.adoptedStyleSheets = document.adoptedStyleSheets.filter((each) => each !== sheet);
	};
}
