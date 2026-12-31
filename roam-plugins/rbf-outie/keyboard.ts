// Who may have the keyboard. For five seconds after a press in it, the engine lets a post take the keyboard by script, and what you type next would be the
// post's to read. A post can also hand it over in the middle of your typing.

import { TOUCH } from "./elsewhere.ts";
import { type Laid, laid, layer } from "./layer.ts";

/**
 * The Mac app's engine, and Safari's. There a post shares its thread with Roam's page, and a real press in a post marks its frame `:active` in Roam's page
 * before the keyboard moves. In Chrome a post has a process of its own, and Roam's page sees neither.
 */
export const SHARED = "GestureEvent" in window;
/** After a post handed the keyboard over, the first Return within this time sends nothing. */
const HOLD = 10_000;
const ONCE = 5000;
/** In Chrome, how long a grab may take from what had the keyboard to the post: measured, 2 ms. */
const MOMENT = 250;
/** At this grab since your last press the post loads again. To the engine, nobody has pressed in it then. In Chrome it reads what you type during a grab. */
const GRABS = SHARED ? 3 : 1;

type Had = { readonly from: HTMLElement; readonly at?: Range };

/** Where the keyboard last was in Roam, and where you last typed. */
let last: HTMLElement | undefined;
let typed: HTMLElement | undefined;
/** Roam's own way into the message box: it knows where the caret was. */
let toBox: (() => void) | undefined;
/** The post the keyboard is in by a press or a Tab of yours, and the one the plugin itself is putting it in. */
let inside: Element | null = null;
let entering: Element | null = null;
let before: Had | undefined;
let used = false;
let handed = 0;
let stopping = false;
let visited = 0;

const isTerminal = (at: HTMLElement | undefined) => at?.isConnected === true && !at.isContentEditable;

export function setBox(focus: () => void): () => void {
	toBox = focus;
	return () => {
		if (toBox === focus) toBox = undefined;
	};
}

/** Roam opens an agent's view without taking the keyboard, but the split moves the chat's box, and a moved box loses it. */
export function keepBox(): void {
	if (!TOUCH.matches && document.activeElement === document.body && last?.isContentEditable) toBox?.();
}

/** Gives the keyboard back to where you were typing: a terminal, or the message box. */
export function back(): void {
	if (TOUCH.matches) return;
	if (isTerminal(typed)) typed?.focus({ preventScroll: true });
	else toBox?.();
}

/** `back`, when a post asks for it: never to a terminal, and the next Return in the box is held back once. */
export function handBack(): void {
	if (TOUCH.matches || isTerminal(typed)) return;
	back();
	handed = Date.now();
}

/** Puts the keyboard into a post. On its way there it passes through Roam's page, and that ends `inside`: so this has a mark of its own. */
export function enter(frame: HTMLIFrameElement | null): void {
	if (frame === null) return;
	frame.blur();
	entering = frame;
	frame.focus({ preventScroll: true });
	setTimeout(() => {
		if (entering === frame) entering = null;
	}, 100);
}

/** Whether a post may open a link, a file or itself now: one of them for a press. */
export function mayVisit(): boolean {
	if (Date.now() - visited <= ONCE) return false;
	visited = Date.now();
	return true;
}

/** Lets a press count again once its `:active` mark is gone: the mark stays as long as the button is down. */
const free = (frame: Element) => {
	if (frame.matches(":active")) setTimeout(free, 30, frame);
	else used = false;
};

const restore = ({ from, at }: Had) => {
	if (!from.isConnected) return;
	from.focus({ preventScroll: true });
	if (at !== undefined) getSelection()?.setBaseAndExtent(at.startContainer, at.startOffset, at.endContainer, at.endOffset);
};

/** Answers whether it loaded the post again: then nothing in there has the keyboard any more. */
const undo = (one: Laid, had?: Had): boolean => {
	const { frame, box } = one;
	if (document.activeElement !== frame || frame === inside) return false;
	const again = one.grabs >= GRABS;
	if (!again) frame.blur();
	else {
		one.grabs = 0;
		// Put the frame back where it is: that loads it again.
		box.insertBefore(frame, frame.nextSibling);
	}
	if (had !== undefined) restore(had);
	return again;
};

/**
 * In Chrome, puts the keyboard back only once it has left the post (`isFree`). Sooner, Roam's page shows it in the message box while the post still gets all you
 * type.
 */
const giveBack = (had: Had, isFree: () => boolean, tries = 20): void => {
	if (document.activeElement !== document.body) return;
	if (isFree()) restore(had);
	else if (tries > 0) setTimeout(giveBack, 10, had, isFree, tries - 1);
};

/** On `blur`: of what had the keyboard, and then of the window when it has gone into a frame. */
const guard = ({ target }: FocusEvent) => {
	if (target instanceof HTMLElement) {
		const selection = target.isContentEditable ? getSelection() : null;
		const had: Had = { from: target, at: selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : undefined };
		before = had;
		const forget = () => {
			if (before === had) before = undefined;
		};
		// Forget it, but not before a grab by a post's script goes on. That's at once, and in Chrome a moment later.
		if (SHARED) queueMicrotask(forget);
		else setTimeout(forget, MOMENT);
		return;
	}
	const frame = document.activeElement;
	const one = [...laid.values()].find((each) => each.frame === frame);
	if (one === undefined || frame === null || frame === inside) return;
	if (frame === entering) inside = frame;
	else if (frame.matches(":active") && !used) {
		used = true;
		free(frame);
		visited = one.grabs = 0;
		inside = frame;
	} else if (SHARED || one.frame.inert) {
		// Undo it after the event: in it, the engine is still moving the keyboard and would go on over this. Do both: a microtask can come late, since the
		// script that grabs is another page's.
		const had = before;
		one.grabs += 1;
		let again = false;
		const end = () => {
			if (undo(one, SHARED ? had : undefined)) again = true;
		};
		queueMicrotask(end);
		setTimeout(end);
		if (!SHARED && had !== undefined) setTimeout(giveBack, 0, had, () => again || document.hasFocus());
	} else inside = frame;
};

const moved = ({ target }: FocusEvent) => {
	if (!(target instanceof HTMLElement) || target.tagName === "IFRAME") return;
	last = target;
	if (target.isContentEditable || target.matches("input, textarea")) typed = target;
};

const hint = document.createElement("div");
hint.setAttribute("role", "status");
hint.style.cssText =
	"position: fixed; transform: translate(-50%, -100%); padding: 6px 12px; border-radius: 999px; background: light-dark(#222, #eee); color: light-dark(#fff, #111); font: 13px -apple-system, sans-serif; white-space: nowrap; pointer-events: none";

const holdReturn = (event: KeyboardEvent) => {
	if (event.key !== "Enter" || event.isComposing) return;
	if (Date.now() - handed > HOLD && !(event.repeat && stopping)) {
		stopping = false;
		return;
	}
	stopping = true;
	handed = 0;
	event.preventDefault();
	event.stopImmediatePropagation();
	const box = (event.target as Element).closest("[data-composer]")?.getBoundingClientRect();
	hint.style.left = `${box ? box.left + box.width / 2 : innerWidth / 2}px`;
	hint.style.top = `${(box?.top ?? innerHeight) - 8}px`;
	hint.textContent = "Press Return again to send";
	layer.append(hint);
	setTimeout(() => hint.remove(), 3000);
};

export function watchKeyboard(): () => void {
	const over = new AbortController();
	const on = { capture: true, signal: over.signal };
	addEventListener("pointerdown", () => {
		handed = visited = 0;
		inside = null;
		for (const each of laid.values()) each.grabs = 0;
	}, on);
	addEventListener("focus", ({ target }) => {
		if (target === window) inside = null;
	}, on);
	addEventListener("blur", guard, on);
	addEventListener("focusin", moved, on);
	addEventListener("keydown", holdReturn, on);
	return () => over.abort();
}
