import { BACKGROUND_CONTEXT, contribute, defineFacet, reportError, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import { type Command, command, pageHold, plugin, useAction, useCommand, useHeld, useMe, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import { FilePane } from "@earendil-works/pi-roam/v1/web/files";
import {
	type ComposerButtonProps,
	ComposerParts,
	SessionParts,
	type SideCommandsProps,
	sidePart,
	type SideTabNameProps,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { Component, type ComponentType, type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Newest, outie, Page } from "./contract.ts";
import { back, enter, handBack, keepBox, mayVisit, setBox, SHARED, watchKeyboard } from "./keyboard.ts";
import { anchorOf, draw, EDGE, frameOf, isLeaving, laid, lay, openLayer, putAway, scheme } from "./layer.ts";
import { messages } from "./messages.ts";
import { WINDOW } from "./window-icon.ts";

/** Keep the same rule as `otherName` in pages.ts: the outie is never at Roam's own name for this Mac. */
const HOST = location.hostname === "localhost" ? "127.0.0.1" : "localhost";
const ELSEWHERE = !["localhost", "127.0.0.1"].includes(location.hostname);

const listeners = new Set<() => void>();
const listen = (tell: () => void) => {
	listeners.add(tell);
	return () => void listeners.delete(tell);
};
const told = () => {
	for (const tell of listeners) tell();
};

/** The post you closed the outie at, the last one really in sight, and the one the outie last opened for. */
type Kept = { readonly closed: number; readonly seen: number; readonly opened: number };
const NONE: Kept = { closed: 0, seen: 0, opened: 0 };
const kept = (session: SessionId): Kept => {
	try {
		return { ...NONE, ...JSON.parse(localStorage.getItem(`rbf.outie:${session}`) ?? "{}") };
	} catch {
		return NONE;
	}
};
const keep = (session: SessionId, more: Partial<Kept>) => {
	localStorage.setItem(`rbf.outie:${session}`, JSON.stringify({ ...kept(session), ...more }));
	told();
};

/** Chats on this page, and those whose outie is open on it, in sight or behind another tab. */
const chats = new Map<SessionId, number>();
const outies = new Map<SessionId, number>();
const there = (all: Map<SessionId, number>, session: SessionId) => (all.get(session) ?? 0) > 0;
const count = (all: Map<SessionId, number>, session: SessionId, by: number) => void all.set(session, (all.get(session) ?? 0) + by);

/** Chats whose outie sits behind another tab with a post you haven't seen. Roam marks a new view with a dot of its own, but only once. */
const waiting = new Set<SessionId>();
const waits = () => waiting.size > 0;
const DOT = '<circle cx="26" cy="6" r="6" fill="var(--semantic-color-icon-information)"/>';
const Window = () => {
	const dot = useSyncExternalStore(listen, waits);
	return <svg viewBox="0 0 32 32" width="16" height="16" aria-hidden="true" data-outie-waits={dot} dangerouslySetInnerHTML={{ __html: dot ? WINDOW + DOT : WINDOW }} />;
};
const Plain = () => <svg viewBox="0 0 32 32" width="16" height="16" aria-hidden="true" dangerouslySetInnerHTML={{ __html: WINDOW }} />;

const Browse: Command = { id: outie.id("browse"), title: messages.message("browse"), icon: Plain, keys: ["alt+shift+o"] };
const Pane = plugin("rbf.outie").sidePart<undefined>("pane");

const useNewest = (session: SessionId) => useHeld(Newest, { session }, ["post", "machine", "name"]);
const heldOf = (hold: ReturnType<typeof useNewest>) => (hold.kind === "ready" ? hold.held : undefined);
const useSeen = (session: SessionId) => useSyncExternalStore(listen, () => kept(session).seen);
const useScheme = () =>
	useSyncExternalStore((tell) => {
		const eye = new MutationObserver(tell);
		eye.observe(document.documentElement, { attributes: true, attributeFilter: ["data-color-scheme"] });
		return () => eye.disconnect();
	}, scheme);

/** Mounted while the chat is on screen: its outie is open, unless you closed it at this post, or at the one a clear has just answered. */
function Follow({ session, open }: SideCommandsProps<undefined>) {
	const held = heldOf(useNewest(session));
	const post = held?.data.post;
	const action = useAction(held);
	const browse = () => action.run((ctx) => held!.plain.browse({ at: laid.get(session)?.page ?? "" }, ctx));
	useCommand(Browse, post && !ELSEWHERE ? browse : undefined);
	const known = useMe() !== undefined;
	const n = post?.n;
	const cleared = post?.cleared;
	useEffect(() => {
		count(chats, session, 1);
		return () => count(chats, session, -1);
	}, [session]);
	useEffect(() => {
		// Wait until Roam knows who you are: only then has it read this chat's saved layout, and an outie opened earlier would save a fresh one over it.
		if (!known || n === undefined) return;
		const soon = setTimeout(() => {
			const { closed } = kept(session);
			if (there(outies, session) || closed === n || (cleared && closed === n - 1)) return;
			keep(session, { opened: n });
			open(undefined, { focus: false });
		});
		return () => clearTimeout(soon);
	}, [n, known, session]);
	return null;
}

const UNSEEN: CSSProperties = { position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)" };

/** The tab's name, and whether a post waits behind another tab: a dot for the eye, and words for a screen reader as the post arrives. */
function Name({ session, onName }: SideTabNameProps<undefined>) {
	const newest = heldOf(useNewest(session))?.data;
	const post = newest?.post;
	const name = newest?.name ?? "Outie";
	const n = post?.n;
	const seen = useSeen(session);
	const last = useRef(n);
	last.current = n;
	useEffect(() => {
		count(outies, session, 1);
		if (kept(session).closed !== 0) keep(session, { closed: 0 });
		return () => {
			count(outies, session, -1);
			// Count it as closed only when its tab went and its chat stayed: leaving the chat takes both.
			setTimeout(() => {
				if (!there(chats, session) || there(outies, session)) return;
				keep(session, { closed: last.current ?? 0 });
				if (document.activeElement === document.body) back();
			});
		};
	}, [session]);
	const isWaiting = n !== undefined && n > seen && !post?.cleared;
	// Put the dot in the name only in a narrow window, where tabs have no icon. Leave it out while Roam shows its own, on a view it opened and you haven't
	// looked at.
	const dotted = useNarrowViewport() && isWaiting && seen >= kept(session).opened;
	useEffect(() => onName(dotted ? `${name} ●` : name), [name, dotted, onName]);
	useEffect(() => {
		if (!isWaiting) return;
		waiting.add(session);
		told();
		return () => {
			waiting.delete(session);
			told();
		};
	}, [isWaiting, session]);
	return (
		<span role="status" style={UNSEEN}>
			{isWaiting ? "New page in your outie" : ""}
		</span>
	);
}

function KeepKeyboard({ focus }: ComposerButtonProps) {
	useLayoutEffect(() => setBox(focus), [focus]);
	return null;
}

/** Tells the server, in the Mac app's engine only, that this page is alive and which posts it holds. */
let say: (() => void) | undefined;
const PAGE = { page: crypto.randomUUID() };
function Alive() {
	const hold = useHeld(Page, PAGE, []);
	const held = hold.kind === "ready" ? hold.held : undefined;
	useEffect(() => {
		if (held === undefined || !SHARED) return;
		const now = () => {
			const posts = [...laid].map(([session, { n }]) => ({ session: session as SessionId, n }));
			held.plain.alive({ posts, seen: !document.hidden }, BACKGROUND_CONTEXT).catch(() => {});
		};
		say = now;
		now();
		told();
		const every = setInterval(now, 1000);
		document.addEventListener("visibilitychange", now);
		return () => {
			clearInterval(every);
			document.removeEventListener("visibilitychange", now);
			say = undefined;
			told();
		};
	}, [held]);
	return null;
}

const QUIET: CSSProperties = { height: "100%", padding: 24, boxSizing: "border-box", display: "grid", placeItems: "center", textAlign: "center", fontSize: 13, opacity: 0.64 };
const Quiet = ({ children }: { children: ReactNode }) => (
	<div style={QUIET}>
		<p style={{ margin: 0 }}>{children}</p>
	</div>
);

/** Roam's own address, by any of this Mac's names. No post has a link there. */
const isRoam = (link: string) => {
	try {
		const { port, hostname } = new URL(link);
		return port === location.port && ["localhost", "127.0.0.1", "[::1]", location.hostname].includes(hostname);
	} catch {
		return true;
	}
};
/** Opens a website for a post, as Roam's own links do. */
const visit = (href: string) => {
	if (!/^(?:https?|mailto|tel):/i.test(href) || isRoam(href)) return;
	Object.assign(document.createElement("a"), { href, target: "_blank", rel: "noopener noreferrer" }).click();
};

/** Chats that have shown a post on this page. It still runs, so none of those posts stopped it, also when Roam moves the outie while one opens. */
const ran = new Set<SessionId>();
/** How long a post waits for `Alive` before the outie says that it can't show it. */
const PATIENCE = 5000;

const BESIDE: CSSProperties = { position: "absolute", inset: 0 };
const ALONE: CSSProperties = { position: "relative", flex: 1, minHeight: 0 };
const LINK: CSSProperties = { all: "unset", cursor: "pointer", textDecoration: "underline" };

function Outie({ session }: { session: SessionId }) {
	const hold = useNewest(session);
	const held = heldOf(hold);
	const newest = held?.data;
	const post = newest?.post;
	const machine = newest?.machine;
	const side = useSessionSide();
	const action = useAction(held);
	const theme = useScheme();
	const narrow = useNarrowViewport();
	const frame = useRef<HTMLIFrameElement | null>(null);
	const spot = useRef<HTMLDivElement>(null);
	useLayoutEffect(keepBox, []);
	const shown = useRef<{ n?: number; yours: boolean }>({ yours: false });
	if (shown.current.n !== post?.n) shown.current = { n: post?.n, yours: frame.current !== null && document.activeElement === frame.current };
	useEffect(() => {
		if (post) keep(session, { seen: post.n });
	}, [post?.n, session]);

	// Hold a stuck post back until you say so: it would stop Roam again each time the chat opens. Ask once, at the first look at the chat on this page.
	const asks = useRef<number | undefined>(undefined);
	if (asks.current === undefined && newest !== undefined) asks.current = post?.stuck && !ran.has(session) ? post.n : 0;
	const [anyway, setAnyway] = useState(false);
	const stuck = post != null && post.n === asks.current && !anyway;
	const watched = useSyncExternalStore(listen, () => say !== undefined || !SHARED);
	const [waited, setWaited] = useState(false);
	const alone = !watched && waited;
	useEffect(() => {
		setWaited(false);
		if (watched) return;
		const soon = setTimeout(setWaited, PATIENCE, true);
		return () => clearTimeout(soon);
	}, [watched]);
	const key = post && !stuck && !ELSEWHERE && watched ? `${post.n} ${post.src}` : undefined;
	useLayoutEffect(() => {
		if (post && !stuck) ran.add(session);
	}, [post?.n, session, stuck]);

	useLayoutEffect(() => {
		if (key === undefined || !post) return;
		const mine = frameOf(session, {
			key,
			n: post.n,
			src: `http://${HOST}${post.src}`,
			before: () => say?.(),
		});
		frame.current = mine.frame;
		mine.spot = spot.current;
		lay(mine, anchorOf(session));
		draw(mine);
		mine.frame.onload = () => {
			if (shown.current.yours && document.activeElement === mine.frame) enter(mine.frame);
		};
		if (shown.current.yours) enter(mine.frame);
		return () => {
			const had = document.activeElement === mine.frame;
			putAway(mine);
			if (had) mine.frame.blur();
		};
	}, [key, session]);
	useLayoutEffect(() => {
		if (frame.current) frame.current.style.colorScheme = theme ?? "light dark";
	}, [theme, key]);

	useEffect(() => {
		// Open nothing without `pressed`: any page can send these. The browser counts a real press in a post for Roam's page too, but also one in the chat. So
		// the keyboard has to be in the post as well, and only a press or the plugin gets it there (`keyboard.ts`).
		const hear = ({ data, origin, source }: MessageEvent) => {
			const mine = laid.get(session);
			if (frame.current === null || mine === undefined || typeof data !== "object" || data === null) return;
			const own = origin === new URL(frame.current.src).origin;
			const beneath = origin === "null" && (source as Window | null)?.parent === frame.current.contentWindow;
			const inIt = document.activeElement === frame.current;
			const pressed = inIt && navigator.userActivation.isActive;
			const link = data.outieLink ?? data.outieFile;
			if (typeof link === "string" && pressed && (own || beneath)) {
				if (mayVisit()) {
					if (data.outieFile === undefined) visit(link);
					else if (machine) side?.open(FilePane, { machine, path: link });
				}
				if (data.outieDone === true) handBack();
				return;
			}
			if (!own) return;
			if (data.outieDone === true && inIt) handBack();
			if (typeof data.outieAt === "string") mine.page = data.outieAt;
			const zoom = data.outieZoom;
			if (Array.isArray(zoom) && zoom.length === 3 && zoom.every(Number.isFinite)) {
				mine.at = [Math.min(5, Math.max(1, zoom[0])), zoom[1], zoom[2]];
				draw(mine);
			}
			if (data.outieBrowse === true && pressed && held !== undefined && mayVisit()) {
				void action.run((ctx) => held.plain.browse({ at: mine.page ?? "" }, ctx)).then((done) => {
					if (done.kind === "failed") (source as Window).postMessage({ outieSays: done.error }, origin);
				});
			}
		};
		addEventListener("message", hear);
		return () => removeEventListener("message", hear);
	}, [side, machine, session, held, action]);

	const words = () => {
		if (ELSEWHERE && post) return "Your outie shows on the Mac where Pi Roam runs";
		if (stuck)
			return (
				<>
					Pi Roam stood still with this page open.{" "}
					<button type="button" onClick={() => setAnyway(true)} style={LINK}>
						Show it anyway
					</button>
				</>
			);
		if (hold.kind === "unavailable") return "Only the owner of this Pi Roam sees the outie";
		if (hold.kind === "failed" || (post && alone)) return "Your outie couldn't show this page";
		return newest === undefined ? null : "Nothing here yet";
	};
	const place = { width: "100%", height: "100%", outlineOffset: 1 - EDGE, anchorName: anchorOf(session) } as CSSProperties;
	return (
		<div data-outie={post ? post.n : "none"} style={narrow ? ALONE : BESIDE}>
			{post && !stuck && !ELSEWHERE && !alone ? (
				<div ref={spot} data-outie-spot="" role="group" aria-label="Outie" tabIndex={0} onFocus={() => void (isLeaving() || enter(frame.current))} style={place} />
			) : (
				<Quiet>{words()}</Quiet>
			)}
		</div>
	);
}

/** An error boundary for each part: Roam has one for a whole chat, so a part that threw would take the message box with it. The next post is a new try. */
class Net extends Component<{ at?: number; words?: ReactNode; children: ReactNode }, { at?: number; failed: boolean }> {
	override state = { at: this.props.at, failed: false };
	static getDerivedStateFromProps = ({ at }: { at?: number }, was: { at?: number }) => (at === was.at ? null : { at, failed: false });
	static getDerivedStateFromError = () => ({ failed: true });
	override componentDidCatch(error: unknown) {
		reportError("rbf.outie: a part of the page failed", error);
	}
	override render() {
		return this.state.failed ? (this.props.words ?? null) : this.props.children;
	}
}
const FAILED = <Quiet>Your outie couldn't show this page</Quiet>;
function safe<Props extends object>(Part: ComponentType<Props>, words?: ReactNode) {
	return (props: Props) => (
		<Net words={words}>
			<Part {...props} />
		</Net>
	);
}
const View = (props: { session: SessionId }) => (
	<Net at={heldOf(useNewest(props.session))?.data.post?.n} words={FAILED}>
		<Outie {...props} />
	</Net>
);

export default defineFacet((host) => {
	contribute(host, outie.id("page"), (self) => {
		// Start these here, so an update under an open page ends the old ones and starts them anew.
		self.open(
			async () => [openLayer(), watchKeyboard()],
			async (ends) => {
				for (const end of ends) end();
			},
		);
		pageHold(self, Alive);
		self.contribute(SessionParts, [
			sidePart<undefined>({
				token: Pane,
				title: messages.message("title"),
				icon: Window,
				placement: "grouped",
				component: safe(View, FAILED),
				commands: safe(Follow),
				tabName: safe(Name),
				route: { parse: (parts: readonly string[]) => (parts.length > 0 ? undefined : { value: undefined, inner: [] }), format: () => [] },
			}),
		]);
		command(self, Browse);
		self.contribute(ComposerParts, [{ slot: "below", part: "rbf.outie.keep", component: safe(KeepKeyboard) }]);
		self.contribute(Translations, messages.translations);
	});
});
