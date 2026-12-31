// The script at the top of every page the outie serves. The page's own scripts come after it, and each counts as hostile: whatever this says to Roam's page or
// to the server, they can say too.

import { POSTS } from "./contract.ts";

const PLANE = (() => {
	const shape = "M2.9 0H4.1V1.3H7V2.9H4.1V5H5.2V6.1H1.8V5H2.9V2.9H0V1.3H2.9Z";
	const edge = [6, 5, 4, 3, 2, 1]
		.map((i) => `<path d="${shape}" fill="#4d9abf" transform="translate(${(i * 0.0655).toFixed(3)} ${(i * 0.0753).toFixed(3)})"/>`)
		.join("");
	return `<svg width="16" height="16" viewBox="-.2 -.4 7.6 7.6" aria-hidden="true">${edge}<path d="${shape}" fill="#f08f88"/><path d="M2.9 0H4.1V6.1H2.9Z" fill="#f8b0a9"/></svg>`;
})();

/** Keeps a post's steps out of Roam's Back, which the page shares: the list and two fingers lead from post to post. */
const STAY = `
	history.pushState = history.replaceState;
	history.back = history.forward = history.go = () => {};
`;

/**
 * Where a link you pressed leads, once the page's own scripts are done with the click. One to a page of the post's own shows in its place, also one that asks
 * for a window. Any other is for Roam's page to open.
 */
const LINKS = `
	const leave = (to, byMouse) => {
		const what = to.protocol === "file:" ? { outieFile: decodeURIComponent(to.pathname) } : { outieLink: to.href };
		top.postMessage({ ...what, outieDone: byMouse }, "*");
	};
	const led = (event) => {
		const link = event.button < 2 && event.composedPath().find((each) => each.matches?.("a[href], area[href]"));
		if (!link || link.hasAttribute("download")) return [];
		const to = new URL(link.href.baseVal ?? link.href, document.baseURI);
		return to.origin === location.origin || /^(?:https?|file|mailto|tel):$/.test(to.protocol) ? [link, to] : [];
	};
	for (const type of ["click", "auxclick"]) {
		// Set the target first, in the capture phase: the page then stays whatever its own scripts do with the click.
		addEventListener(type, (event) => {
			const [link, to] = led(event);
			if (link && to.origin !== location.origin) link.setAttribute("target", "_blank");
		}, true);
		addEventListener(type, (event) => {
			const [link, to] = led(event);
			if (!link || event.defaultPrevented) return;
			event.preventDefault();
			if (to.origin === location.origin) location.replace(to);
			else leave(to, event.detail > 0);
		});
	}
	window.open = (url) => {
		if (!url) return null;
		const to = new URL(url, location.href);
		if (to.origin === location.origin) location.replace(to);
		else leave(to);
		return null;
	};
`;

/** For a page inside a post. That page has no address of its own, so the browser gives it no storage: this one lasts as long as the page. */
const STORAGE = `
	for (const name of ["localStorage", "sessionStorage"]) try { window[name].length; } catch {
		const kept = new Map();
		Object.defineProperty(window, name, { value: {
			getItem: (key) => kept.get(String(key)) ?? null,
			setItem: (key, text) => void kept.set(String(key), String(text)),
			removeItem: (key) => void kept.delete(String(key)),
			clear: () => kept.clear(),
			key: (at) => [...kept.keys()][at] ?? null,
			get length() { return kept.size; },
		} });
	}
`;

/**
 * On another device only, ahead of all the rest. The chats a window shows take turns at its ten addresses there, so nothing a post leaves may stay in the browser.
 * `mark`: the chat's own. `saved`: its saved clicks, as JSON.
 */
const AWAY = (mark: string, saved: string) => `
	try {
		// Another chat's post was at this address before.
		if (sessionStorage.getItem("rbf.chat") !== "${mark}") {
			sessionStorage.clear();
			sessionStorage.setItem("rbf.chat", "${mark}");
		}
	} catch {}
	// Take them from the prototype and not from navigator's own objects: WebKit makes those anew when memory is short, whole again.
	for (const [from, name] of [[window, "indexedDB"], [window, "caches"], [window, "cookieStore"], [window.StorageManager?.prototype, "getDirectory"], [Navigator.prototype, "storageBuckets"]])
		if (from && name in from) Object.defineProperty(from, name, { value: undefined });
	const jar = new Map(); // A cookie would go to every address of that Mac's name.
	Object.defineProperty(Document.prototype, "cookie", {
		get: () => [...jar].map(([name, value]) => name + "=" + value).join("; "),
		set: (text) => {
			const [, name, value] = /^\\s*([^=;]*)=([^;]*)/.exec(String(text)) ?? [];
			if (!name) return;
			if (/max-age=0|expires=thu, 01 jan 1970/i.test(text)) jar.delete(name.trim());
			else jar.set(name.trim(), value.trim());
		},
	});
	const own = new Map(${saved.replaceAll("<", "\\u003c")});
	// Your place in a post is this window's own: at another width it's another place in the text.
	try { own.set("rbf.places", sessionStorage.getItem("rbf.places")); } catch {}
	const owed = new Map(); // A click that the link lost goes again, the newest of each, until that Mac has it.
	let later;
	const pay = () => {
		for (const [key, text] of owed)
			fetch(location.origin + root + "!clicks", { method: "POST", keepalive: true, body: JSON.stringify([key, text]) }).then(
				() => { if (owed.get(key) === text) owed.delete(key); },
				() => { clearTimeout(later); later = setTimeout(pay, 5000); },
			);
	};
	Object.defineProperty(window, "localStorage", { value: {
		getItem: (key) => own.get(String(key)) ?? null,
		setItem: (key, text) => {
			key = String(key);
			own.set(key, String(text));
			if (key === "rbf.places") sessionStorage.setItem(key, text);
			else if (seen && ${SAVED}.test(key)) { owed.set(key, String(text)); pay(); }
		},
		removeItem: (key) => void own.delete(String(key)),
		clear: () => own.clear(),
		key: (at) => [...own.keys()][at] ?? null,
		get length() { return own.size; },
	} });
	// Tell Roam's page once there's something to see, or once all has come and there's nothing.
	const here = () => parent.postMessage({ outieHere: true }, "*");
	const look = () => {
		if (document.body?.innerText.trim() || document.body?.querySelector("img, svg, canvas, video, iframe")) here();
		else setTimeout(look, 50);
	};
	if (seen) { look(); addEventListener("load", here); }
	// Figma's own link on a board needs a window, and a post has none there. So its last line has one.
	addEventListener("DOMContentLoaded", () => {
		for (const board of document.querySelectorAll('iframe[src^="https://embed.figma.com/"]')) {
			const from = new URL(board.src), link = document.createElement("a"), node = from.searchParams.get("node-id");
			link.href = "https://www.figma.com" + from.pathname + (node ? "?node-id=" + node : "");
			link.textContent = "Open in Figma";
			link.style.cssText = "color: inherit; padding: 14px 4px; margin: -14px 0";
			(document.querySelector("footer") ?? document.body).append(" \\u00b7 ", link);
		}
	});
`;

/** The keys a page may save: the list's own, from pane.py, and your place in each post. */
export const SAVED = /^(?:cm126\.toc\.me\.|rbf\.places$)/;
/** Your saved clicks go in as the page starts, and each new one comes out. */
const CLICKS = (saved: string) => `
	try {
		for (const [key, text] of ${saved.replaceAll("<", "\\u003c")}) if (localStorage.getItem(key) === null) localStorage.setItem(key, text);
		const set = Storage.prototype.setItem;
		Storage.prototype.setItem = function (key, text) {
			set.call(this, key, text);
			if (this === localStorage && ${SAVED}.test(key)) tell("!clicks", [String(key), String(text)]);
		};
	} catch {}`;
const DONE = `
	addEventListener("click", (event) => {
		if (event.detail > 0 && event.target.closest?.("#cm126-toc")) parent.postMessage({ outieDone: true }, "*");
	}, true);
`;

/** The outie's own words, at the bottom of the post. */
const WORDS = `
	let note, gone;
	// Make the element before its words: a screen reader reads out only what changes in one that's already there.
	const line = () => {
		if (note?.isConnected) return;
		note = document.documentElement.appendChild(document.createElement("div"));
		note.setAttribute("role", "status");
		note.style.cssText = "all: initial; position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); z-index: 2147483647; opacity: 0; padding: 6px 12px; border-radius: 999px; background: #222; color: #fff; font: 13px -apple-system, sans-serif; pointer-events: none; user-select: none; -webkit-user-select: none";
	};
	const say = (words, ms) => {
		note.textContent = words;
		note.style.opacity = 1;
		clearTimeout(gone);
		gone = setTimeout(() => { note.style.opacity = 0; note.textContent = ""; }, ms);
	};
	addEventListener("message", (event) => {
		if (event.source === parent && note && typeof event.data?.outieSays === "string") say(event.data.outieSays, 4000);
	});
	addEventListener("keydown", (event) => {
		if (!event.altKey || !event.shiftKey || event.metaKey || event.ctrlKey || event.code !== "KeyO") return;
		event.preventDefault();
		line();
		parent.postMessage({ outieBrowse: true }, "*");
	}, true);
`;

/** Copies what you select with the mouse. Keep the rules the same as cmux RBF's `Sources/Panels/AgentPaneCopyOnSelect.swift`. */
const COPY = `
	const under = (event, what) => event.composedPath().some((each) => each.matches?.(what));
	const FIELD = "input, textarea, select, [role=textbox], [contenteditable]:not([contenteditable=false])";
	const CONTROL = "button, label, [role=button], [role=checkbox], [role=switch]";
	let from, picked;
	document.addEventListener("selectionchange", () => { picked = true; }, true);
	addEventListener("mousedown", (event) => {
		if (!event.isTrusted || event.button !== 0) return;
		picked = false;
		from = { x: event.clientX, y: event.clientY, field: under(event, FIELD), control: under(event, CONTROL) };
		line();
	}, true);
	addEventListener("mouseup", (event) => {
		const was = from;
		if (!event.isTrusted || event.button !== 0 || !was) return;
		from = undefined;
		const dragged = Math.hypot(event.clientX - was.x, event.clientY - was.y) >= 4;
		if (was.field || under(event, FIELD) || (was.control && (event.detail > 1 || !dragged))) return;
		setTimeout(() => {
			const all = String(getSelection());
			const text = event.detail > 2 ? all.replace(/[\\r\\n]+$/, "") : all;
			let keys = document.activeElement;
			while (keys?.shadowRoot?.activeElement) keys = keys.shadowRoot.activeElement;
			if (from || !picked || keys?.closest(FIELD) || !/\\S/.test(text)) return;
			const plain = (copy) => { copy.clipboardData.setData("text/plain", text); copy.preventDefault(); copy.stopImmediatePropagation(); };
			addEventListener("copy", plain, true);
			const copied = document.execCommand("copy");
			removeEventListener("copy", plain, true);
			if (copied) say("Copied to clipboard", 1200);
		});
	}, true);
`;

/** A pinch shows the post closer, as in cmux: it grows like a picture, under your fingers, and nothing in it moves. Roam's page draws it at that size. */
const PINCH = `
	let zoom = 1, left = 0, up = 0, was;
	const closer = (to, x, y, across = 0, down = 0) => {
		to = Math.min(5, Math.max(1, to));
		const wide = left + (zoom - to) * x - across, high = up + (zoom - to) * y - down;
		left = Math.min(0, Math.max(innerWidth * (1 - to), wide));
		up = Math.min(0, Math.max(innerHeight * (1 - to), high));
		zoom = to;
		mind();
		parent.postMessage({ outieZoom: [zoom, left, up] }, "*");
		return [(left - wide) / zoom, (up - high) / zoom]; // how far past its edge you moved
	};
	const wheel = (event) => {
		if (!event.ctrlKey && zoom === 1) return;
		event.preventDefault();
		if (event.ctrlKey) closer(zoom * Math.exp(-event.deltaY / 100), event.clientX, event.clientY);
		else scrollBy(...closer(zoom, 0, 0, event.deltaX, event.deltaY));
	};
	// Listen in the Mac app only once you've looked closer: a listener that can cancel holds up every scroll, and a pinch isn't a wheel there.
	const mind = () => (window.GestureEvent && zoom === 1 ? removeEventListener : addEventListener)("wheel", wheel, { passive: false });
	mind();
	addEventListener("gesturestart", (event) => { event.preventDefault(); was = zoom; });
	addEventListener("gesturechange", (event) => { event.preventDefault(); closer(was * event.scale, event.clientX, event.clientY); });
	addEventListener("gestureend", (event) => event.preventDefault());
`;

/** One finger moves a post that's shown closer: on a touch screen nothing else can. */
const FINGER = `
	let finger;
	addEventListener("touchstart", (event) => { finger = zoom > 1 && event.touches.length === 1 ? event.touches[0] : undefined; }, { passive: true });
	addEventListener("touchmove", (event) => {
		if (!finger || event.touches.length !== 1) { finger = undefined; return; }
		event.preventDefault();
		const now = event.touches[0];
		// Go by the screen: the post moves along under the finger.
		scrollBy(...closer(zoom, 0, 0, finger.screenX - now.screenX, finger.screenY - now.screenY));
		finger = now;
	}, { passive: false });
`;

/**
 * Two fingers sideways go to the post you saw before, and back again, as in cmux. It's a trail of the outie's own: Roam's Back never hears of it. And a post you
 * come back to shows from where you'd scrolled to.
 */
const TRAIL = (posts: string) => `
	if (seen) try {
		const kept = (where, key, none) => {
			try { const was = JSON.parse(where.getItem(key)); return was.constructor === none.constructor ? was : none; } catch { return none; }
		};
		const here = location.pathname + location.search + location.hash;
		const posts = ${posts};
		const sent = posts.map(([, each]) => each), nth = sent.lastIndexOf(here), count = posts.at(-1)?.[0] ?? 0;
		let [at, known, ...files] = kept(sessionStorage, "rbf.trail", [nth, count, ...sent]); // known: up to which of the chat's posts it goes
		const keep = () => sessionStorage.setItem("rbf.trail", JSON.stringify([at, known, ...files]));
		parent.postMessage({ outieAt: here }, "*");

		const newest = nth >= 0 && nth === sent.length - 1;
		const missed = newest && known < count;
		const came = missed ? posts.filter(([n]) => n > known).map(([, each]) => each) : files[at] === here ? [] : [here];
		if (came.length) {
			files = [...files.slice(0, at + 1), ...came].filter((each, i, all) => each !== all[i + 1]).slice(-${POSTS});
			at = files.length - 1;
		}
		if (newest) known = count;
		keep();

		const name = posts[nth]?.[0] ?? here, places = () => kept(localStorage, "rbf.places", {});
		const place = came.length ? 0 : places()[name] ?? 0;
		let yours = !place;
		let spot = 0, rest;
		if (place) {
			const there = () => { if (!yours) scrollTo({ top: place, behavior: "instant" }); };
			const grows = new ResizeObserver(there);
			addEventListener("DOMContentLoaded", () => { there(); grows.observe(document.body); });
			addEventListener("load", () => { there(); setTimeout(() => { yours = true; grows.disconnect(); }, 1500); });
			for (const each of ["pointerdown", "keydown"]) addEventListener(each, () => { yours = true; }, true);
		}
		const save = () => {
			if (!yours) return;
			const last = Object.entries(places()).filter(([each]) => each > count - ${POSTS} || files.includes(each));
			localStorage.setItem("rbf.places", JSON.stringify({ ...Object.fromEntries(last), [name]: spot }));
		};
		addEventListener("scroll", () => { spot = Math.round(scrollY); clearTimeout(rest); rest = setTimeout(save, 200); });
		addEventListener("pagehide", save);

		const step = (by) => {
			// Any page before this one could write in the trail. Without the slash, an address put after this server's can lead to another.
			const to = files[at + by];
			if (!/^\\//.test(to)) return;
			at += by;
			keep();
			location.replace(location.origin + to);
		};
		addEventListener("keydown", (event) => {
			if (!event.metaKey || event.altKey || event.shiftKey || event.ctrlKey || !["[", "]"].includes(event.key)) return;
			event.preventDefault();
			step(event.key === "[" ? -1 : 1);
		});

		// Something under your fingers that scrolls sideways itself, or the whole page does.
		const flow = (each) => getComputedStyle(each).overflowX;
		const wide = (event) => event.composedPath().some((each) => {
			if (!(each instanceof Element) || each.scrollWidth <= each.clientWidth + 1) return false;
			if (each === document.scrollingElement) return ![each, document.body].some((one) => ["hidden", "clip"].includes(flow(one)));
			return ["auto", "scroll"].includes(flow(each));
		});
		// Count a new swipe only after 150 ms without movement, and none in a page's first half second: a trackpad glides on into the post the swipe opened.
		// Count that time in short timers: a page that froze gets all the movement it missed at once, after one late timer at most.
		let across = 0, down = 0, over = true, ticks, tick;
		const still = () => { tick = setTimeout(() => { if (--ticks) still(); }, 30); };
		const moved = () => {
			clearTimeout(tick);
			ticks = Math.max(5, Math.ceil((500 - performance.now()) / 30));
			still();
		};
		moved();
		addEventListener("wheel", (event) => {
			if (!ticks) { across = down = 0; over = event.ctrlKey || zoom > 1 || wide(event); }
			moved();
			const sideways = Math.abs(event.deltaX) > Math.abs(event.deltaY);
			// Stop Chrome's own swipe: it would take you out of the chat.
			if (!window.GestureEvent && !event.ctrlKey && sideways && !wide(event)) event.preventDefault();
			if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) yours = true;
			if (over) return;
			across += event.deltaX;
			down += event.deltaY;
			if (Math.abs(across) < 100 || Math.abs(across) < 2 * Math.abs(down)) return;
			over = true;
			step(Math.sign(across));
		}, { passive: Boolean(window.GestureEvent) });
	} catch {}
`;

/**
 * Names a domain the list in pages.ts kept from the page, or from a page inside it. Only words, never a link: a page can bring this up as often as it likes, and
 * one inside it can name any domain. Heard before the page's own scripts hear it, and said in time however many there are, so a page can't keep it quiet that way.
 */
const BLOCKED = `
	const kept = new Set();
	let fresh = [];
	const keep = (address) => {
		const { host, port, protocol } = URL.parse(address) ?? {};
		// The outie's own server: a policy that the page brings itself can keep that from it.
		if (port === location.port) return;
		if (!host || !/^(?:https?|wss?):$/.test(protocol) || kept.has(host) || kept.size > 999) return;
		kept.add(host);
		line();
		if (fresh.push(host) > 1) return;
		setTimeout(() => {
			const [first, ...more] = fresh;
			fresh = [];
			line(); // the page may have written itself anew since
			// Its end says whose it is.
			say("Blocked: " + (first.length > 60 ? "\u2026" + first.slice(-60) : first) + (more.length ? ", and " + more.length + " more" : ""), 6000);
		}, 400);
	};
	addEventListener("securitypolicyviolation", (event) => { if (event.isTrusted) keep(event.blockedURI); }, true);
	addEventListener("message", (event) => { if (event.isTrusted && ![parent, window].includes(event.source) && typeof event.data?.outieKept === "string") keep(event.data.outieKept); });
`;

/**
 * Takes the browser's video calls (WebRTC) from a page, since the list in pages.ts can't stop those. A script written to get around this still can, in a frame it
 * makes, and the README says what it could send. Closing that takes a rewrite of each page's HTML and a hold on every script, and both broke pages.
 */
const CALLS = `
	delete window.RTCPeerConnection;
	delete window.webkitRTCPeerConnection;
`;

/** The size and colours it shows at, for the agent's next picture. And the Pi plane on the list's button. */
const LOOK = `
	const dark = matchMedia("(prefers-color-scheme: dark)");
	const sight = () => { if (innerWidth > 0) tell("!sight", { width: innerWidth, height: innerHeight, dark: dark.matches }); };
	let soon;
	addEventListener("load", sight);
	dark.addEventListener("change", sight);
	addEventListener("resize", () => { clearTimeout(soon); soon = setTimeout(sight, 300); });
	new MutationObserver((_, eye) => {
		const button = document.querySelector("#cm126-toc-toggle");
		if (!button) return;
		eye.disconnect();
		button.innerHTML = ${JSON.stringify(PLANE)};
	}).observe(document, { childList: true, subtree: true });
`;

/**
 * Holds up the page below it until Chrome has told the frame its size, for half a second at most: a page that measures itself as it loads would come out wrong
 * for good.
 */
export const sized = (root: string) =>
	`if ((innerWidth === 0 || (innerWidth === 300 && innerHeight === 150)) && performance.now() < 500) document.write('<script src="${root}!size"><\\/script>');`;

/** What the server puts at the top of a page inside a post. */
export const inner = `<script>(() => {${CALLS}${STORAGE}${LINKS}${STAY}
	addEventListener("securitypolicyviolation", (event) => { if (event.isTrusted) parent.postMessage({ outieKept: event.blockedURI }, "*"); }, true);
})()</script>`;

/** What the server puts at the top of every post. `saved`: the chat's saved clicks, as JSON. `posts`: its last posts, as JSON. `mark`: the chat's, on another device only. */
export const inside = (root: string, saved: string, posts: string, mark?: string) => `<script>(() => {${CALLS}
	const root = ${JSON.stringify(root)};
	// Save nothing off screen, where the post is the top page: that's an agent's picture, and its load would write over your clicks.
	const seen = top !== window;
	const tell = (what, value) => seen && fetch(location.origin + root + what, { method: "POST", keepalive: true, body: JSON.stringify(value) }).catch(() => {});
${mark === undefined ? CLICKS(saved) : AWAY(mark, saved)}${DONE}${LINKS}${STAY}${WORDS}${BLOCKED}${COPY}${PINCH}${mark === undefined ? "" : FINGER}${TRAIL(posts)}${LOOK}
	if (seen) ${sized(root)}
})()</script>`;
