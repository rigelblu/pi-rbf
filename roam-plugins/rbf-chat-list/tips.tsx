// One tooltip and one card for the whole list, shown for what he points at.
import { createPortal, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Hand, Triangle } from "./icons.tsx";
import { messages } from "./plugin.ts";
import styles from "./web.module.css";

const WAIT_MS = 350;
/** Right after one tooltip the next comes at once. */
const WARM_MS = 400;

export type Card = { readonly name: string; readonly asks: string; readonly broke: string | undefined };
type Shown = { readonly kind: "tip"; readonly text: string; readonly x: number; readonly y: number } | { readonly kind: "card"; readonly card: Card; readonly x: number; readonly y: number };

/** `tipOf` and `cardOf` say what stands on an element with `data-rbf-tip` or `data-rbf-card`. */
export function Tips({ list, tipOf, cardOf }: { readonly list: RefObject<HTMLElement | null>; readonly tipOf: (tip: string) => string; readonly cardOf: (session: string) => Card | undefined }) {
	const [shown, setShown] = useState<Shown>();
	const says = useRef({ tipOf, cardOf });
	says.current = { tipOf, cardOf };
	useEffect(() => {
		const root = list.current;
		if (root === null) return;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let at: Element | null = null;
		let warmUntil = 0;
		const hide = () => {
			clearTimeout(timer);
			at = null;
			setShown((before) => {
				if (before?.kind === "tip") warmUntil = Date.now() + WARM_MS;
				return undefined;
			});
		};
		const show = (over: HTMLElement) => {
			const { left, bottom, top } = over.getBoundingClientRect();
			const { tipOf, cardOf } = says.current;
			const tip = over.dataset.rbfTip;
			if (tip !== undefined) return setShown({ kind: "tip", text: tipOf(tip), x: left, y: bottom + 6 });
			const card = cardOf(over.dataset.rbfCard ?? "");
			if (card !== undefined) setShown({ kind: "card", card, x: root.getBoundingClientRect().right + 8, y: top });
		};
		const onOver = (event: PointerEvent) => {
			const over = (event.target as Element).closest<HTMLElement>("[data-rbf-tip], [data-rbf-card]");
			if (over === at) return;
			hide();
			if (over === null || event.pointerType === "touch") return;
			at = over;
			timer = setTimeout(() => show(over), over.dataset.rbfTip !== undefined && Date.now() < warmUntil ? 0 : WAIT_MS);
		};
		root.addEventListener("pointerover", onOver);
		root.addEventListener("pointerleave", hide);
		for (const gone of ["pointerdown", "keydown", "scroll", "contextmenu", "dragstart"] as const) root.ownerDocument.addEventListener(gone, hide, true);
		return () => {
			clearTimeout(timer);
			root.removeEventListener("pointerover", onOver);
			root.removeEventListener("pointerleave", hide);
			for (const gone of ["pointerdown", "keydown", "scroll", "contextmenu", "dragstart"] as const) root.ownerDocument.removeEventListener(gone, hide, true);
		};
	}, [list]);

	if (shown === undefined) return null;
	const place = { insetInlineStart: shown.x, insetBlockStart: shown.y };
	return createPortal(
		shown.kind === "tip" ? (
			<div aria-hidden className={styles.tip} data-rbf-tip-shown="" style={place}>
				{shown.text}
			</div>
		) : (
			<CardBox card={shown.card} place={place} />
		),
		document.body,
	);
}

function CardBox({ card: { name, asks, broke }, place }: { readonly card: Card; readonly place: object }) {
	const { t } = useMessages(messages);
	return (
		<div aria-hidden className={styles.card} data-rbf-card-shown="" style={place}>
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
		</div>
	);
}
