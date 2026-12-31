// Whether this page is on another device: Roam opened there, over your private network, by its Mac's name.

export const AWAY = !["localhost", "127.0.0.1"].includes(location.hostname);
/** Where that Mac's posts are, but for the port. */
export const BASE = `${location.protocol}//${location.hostname}`;

/** Each version of the plugin adds its own rule to an open page. They only add up. */
let narrowed = false;
/**
 * Where a frame on this page may go on another device: to the Mac it shows, and never to an app on the device. It adds that to what Roam's server says, and the
 * browser holds a page to both. Name the Mac: `https:` alone lets in `https://localhost`, and so does Roam's own rule. Call it before the first post gets its
 * address.
 */
export function narrow(): void {
	if (!AWAY || narrowed) return;
	narrowed = true;
	const rule = document.createElement("meta");
	rule.httpEquiv = "content-security-policy";
	rule.content = `frame-src 'self' blob: data: ${BASE}:*`;
	document.head.append(rule);
}

/** On a touch screen the keyboard covers half of it. So only your own tap brings it up, as everywhere in Roam. */
export const TOUCH = matchMedia("(pointer: coarse)");
