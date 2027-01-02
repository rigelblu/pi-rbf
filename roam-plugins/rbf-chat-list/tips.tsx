// One tooltip and one card for the whole list, shown for what he points at. And the whole path of a folder, wherever one
// of our cards or menus shows only its name.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { createPortal, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Hand, Triangle } from "./icons.tsx";
import { type MenuId, WhereLines } from "./place-card.tsx";
import { messages } from "./plugin.ts";
import { Safe } from "./safe.tsx";
import { useAgent, useWhereabouts } from "./use-place.ts";
import styles from "./web.module.css";

const WAIT_MS = 350;
/** Right after one tooltip the next comes at once. */
const WARM_MS = 400;
/** He rests on a row, and doesn't only pass it: what its card will say is asked for. */
const REST_MS = 150;
/** As long as the way from a row to its card takes, also across other rows. */
const LEAVE_MS = 300;
const EDGE = 8;
/** As wide as a whole path can get: web.module.css. */
const WHOLE = 420;

export type Card = {
	readonly session: SessionId;
	readonly name: string;
	readonly asks: string;
	readonly broke: string | undefined;
	/** Roam can't say where an archived chat works. */
	readonly archived: boolean;
	/** He's in it, so the ring under its text box is on the page. */
	readonly open: boolean;
};
type Shown = { readonly kind: "tip"; readonly text: string; readonly x: number; readonly y: number } | { readonly kind: "card"; readonly card: Card; readonly x: number; readonly y: number };

const inCard = (target: EventTarget | null) => target instanceof Element && target.closest("[data-rbf-card-shown], [data-rbf-choices]") !== null;

/** `tipOf` and `cardOf` say what stands on an element with `data-rbf-tip` or `data-rbf-card`. */
export function Tips({ list, tipOf, cardOf }: { readonly list: RefObject<HTMLElement | null>; readonly tipOf: (tip: string) => string; readonly cardOf: (session: string) => Card | undefined }) {
	const [shown, setShown] = useState<Shown>();
	const [near, setNear] = useState("");
	const [menu, setMenu] = useState<MenuId>("");
	const says = useRef({ tipOf, cardOf });
	says.current = { tipOf, cardOf };
	const now = useRef({ shown, menu });
	now.current = { shown, menu };
	const card = useRef({ enter: () => {}, leave: () => {}, hide: () => {} });
	useEffect(() => {
		const root = list.current;
		if (root === null) return;
		let coming: ReturnType<typeof setTimeout> | undefined;
		let resting: ReturnType<typeof setTimeout> | undefined;
		let leaving: ReturnType<typeof setTimeout> | undefined;
		let at: HTMLElement | null = null;
		let warmUntil = 0;
		const stay = () => {
			clearTimeout(leaving);
			leaving = undefined;
		};
		const hide = () => {
			clearTimeout(coming);
			clearTimeout(resting);
			stay();
			if (now.current.shown?.kind === "tip") warmUntil = Date.now() + WARM_MS;
			setMenu("");
			setNear("");
			setShown(undefined);
		};
		const show = (over: HTMLElement) => {
			if (!over.isConnected) return;
			const { left, bottom, top } = over.getBoundingClientRect();
			const { tipOf, cardOf } = says.current;
			const tip = over.dataset.rbfTip;
			if (tip !== undefined) return setShown({ kind: "tip", text: tipOf(tip), x: left, y: bottom + 6 });
			const card = cardOf(over.dataset.rbfCard ?? "");
			if (card !== undefined) setShown({ kind: "card", card, x: root.getBoundingClientRect().right + EDGE, y: top });
		};
		const comes = (over: HTMLElement) => {
			const isTip = over.dataset.rbfTip !== undefined;
			coming = setTimeout(() => show(over), isTip && Date.now() < warmUntil ? 0 : WAIT_MS);
			if (!isTip) resting = setTimeout(() => setNear(over.dataset.rbfCard ?? ""), REST_MS);
		};
		const leaves = () => {
			if (now.current.menu !== "" || leaving !== undefined) return;
			leaving = setTimeout(() => {
				leaving = undefined;
				if (now.current.menu !== "") return;
				hide();
				if (at !== null) show(at);
			}, LEAVE_MS);
		};
		const onOver = (event: PointerEvent) => {
			const over = (event.target as Element).closest<HTMLElement>("[data-rbf-tip], [data-rbf-card]");
			if (over === at) return;
			at = event.pointerType === "touch" ? null : over;
			const { shown } = now.current;
			if (shown?.kind === "card") return at?.dataset.rbfCard === shown.card.session ? stay() : leaves();
			hide();
			if (at !== null) comes(at);
		};
		const onLeave = () => {
			at = null;
			if (now.current.shown?.kind === "card") leaves();
			else hide();
		};
		const gone = (event: Event) => {
			// An agent that writes scrolls its chat all the time. Only his list's own scrolling counts.
			if (event.type === "scroll" && !(event.target instanceof Node && (event.target.contains(root) || root.contains(event.target)))) return;
			if (!inCard(event.target)) hide();
		};
		card.current = { enter: () => { at = null; stay(); }, leave: leaves, hide };
		root.addEventListener("pointerover", onOver);
		root.addEventListener("pointerleave", onLeave);
		const ends = ["pointerdown", "keydown", "scroll", "contextmenu", "dragstart"] as const;
		for (const end of ends) root.ownerDocument.addEventListener(end, gone, true);
		return () => {
			for (const timer of [coming, resting, leaving]) clearTimeout(timer);
			root.removeEventListener("pointerover", onOver);
			root.removeEventListener("pointerleave", onLeave);
			for (const end of ends) root.ownerDocument.removeEventListener(end, gone, true);
		};
	}, [list]);
	const wasOpen = useRef(false);
	useEffect(() => {
		// The menu covered the card, so it didn't hear whether his mouse left.
		if (wasOpen.current && menu === "" && document.querySelector("[data-rbf-card-shown]:hover") === null) card.current.leave();
		wasOpen.current = menu !== "";
	}, [menu]);

	// A chat that went away meanwhile, or is being renamed, has no card.
	const current = shown?.kind === "card" ? says.current.cardOf(shown.card.session) : undefined;
	const isGone = shown?.kind === "card" && current === undefined;
	useEffect(() => {
		if (isGone) card.current.hide();
	}, [isGone]);

	const warms = near === "" || says.current.cardOf(near)?.archived !== false ? null : <Near key={near} session={near as SessionId} />;
	if (shown === undefined || isGone) return warms;
	return (
		<>
			{warms}
			{createPortal(
				shown.kind === "tip" ? (
					<div aria-hidden className={styles.tip} data-rbf-tip-shown="" style={{ insetInlineStart: shown.x, insetBlockStart: shown.y }}>
						{shown.text}
					</div>
				) : (
					<CardBox at={shown} card={current!} key={shown.card.session} menu={menu} pointer={card} setMenu={setMenu} />
				),
				document.body,
			)}
		</>
	);
}

/** Asks for what the card will say, so it's there when the card is. */
function Near({ session }: { readonly session: SessionId }) {
	useWhereabouts(session, undefined, "passing");
	useAgent(session);
	return null;
}

type CardBoxProps = {
	readonly card: Card;
	readonly at: { readonly x: number; readonly y: number };
	readonly pointer: RefObject<{ enter(): void; leave(): void; hide(): void }>;
	readonly menu: MenuId;
	readonly setMenu: (menu: MenuId) => void;
};

function CardBox({ card: { session, name, asks, broke, archived, open }, at, pointer, menu, setMenu }: CardBoxProps) {
	const { t } = useMessages(messages);
	const box = useRef<HTMLDivElement>(null);
	const [top, setTop] = useState(at.y);
	useLayoutEffect(() => {
		const element = box.current;
		if (element === null) return;
		const fit = () => setTop(Math.max(EDGE, Math.min(at.y, window.innerHeight - element.offsetHeight - EDGE)));
		fit();
		const observer = new ResizeObserver(fit);
		observer.observe(element);
		return () => observer.disconnect();
	}, [at.y]);
	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key === "Escape" && !(event.target as Element).closest("[data-rbf-choices]")) pointer.current.hide();
	};
	return (
		<div aria-label={name} className={styles.card} data-rbf-card-shown={session} onKeyDown={onKeyDown} onPointerLeave={() => pointer.current.leave()} onPointerMove={() => pointer.current.enter()} ref={box} role="group" style={{ insetInlineStart: at.x, insetBlockStart: top }}>
			<div className={styles.cardName}>{name}</div>
			{asks === "" ? null : (
				<div className={styles.cardAsks}>
					<Hand />
					<span>{asks}</span>
				</div>
			)}
			{asks !== "" || broke === undefined ? null : (
				<div className={styles.cardBroke}>
					<Triangle />
					<span>{t("stopped", broke)}</span>
				</div>
			)}
			{archived ? null : (
				<Safe key={session}>
					<WhereLines menu={menu} over={false} percentAt={open ? "open" : undefined} session={session} setMenu={setMenu} />
				</Safe>
			)}
		</div>
	);
}

/** Says the whole of what stands shortened on an element with `data-rbf-whole`. Once for the page. */
export function WholeTips() {
	const [shown, setShown] = useState<{ readonly text: string; readonly x: number; readonly y: number }>();
	useEffect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let at: Element | null = null;
		const hide = () => {
			clearTimeout(timer);
			at = null;
			setShown(undefined);
		};
		const onOver = (event: PointerEvent) => {
			const over = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-rbf-whole]") : null;
			if (over === at) return;
			hide();
			if (over === null || event.pointerType === "touch") return;
			at = over;
			timer = setTimeout(() => {
				const { left, bottom } = over.getBoundingClientRect();
				if (over.isConnected) setShown({ text: over.dataset.rbfWhole ?? "", x: Math.min(left, Math.max(EDGE, window.innerWidth - WHOLE - EDGE)), y: bottom + 6 });
			}, WAIT_MS);
		};
		document.addEventListener("pointerover", onOver);
		for (const gone of ["pointerdown", "keydown", "scroll"] as const) document.addEventListener(gone, hide, true);
		return () => {
			clearTimeout(timer);
			document.removeEventListener("pointerover", onOver);
			for (const gone of ["pointerdown", "keydown", "scroll"] as const) document.removeEventListener(gone, hide, true);
		};
	}, []);
	if (shown === undefined) return null;
	return createPortal(
		<div aria-hidden className={`${styles.tip} ${styles.whole}`} data-rbf-whole-shown="" style={{ insetInlineStart: shown.x, insetBlockStart: shown.y }}>
			{shown.text}
		</div>,
		document.body,
	);
}
