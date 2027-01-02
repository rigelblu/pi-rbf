// Stands in for the chat list in the tests: offers the card that says where a chat works, in each way the real one may.
import { contribute, defineFacet, plugin, Translations } from "@earendil-works/pi-roam/v1";
import { type Command, Components, command, componentOf, pageHold, Popover, plugin as web, useCommand, usePopup } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";

const list = plugin("rbf.chat-list");
const messages = list.messages({ en: { open: "Show where this chat works" } });
const Open: Command = { id: list.id("where"), title: messages.message("open"), keys: ["mod+i"] };
/** The types are where.tsx's. Written down apart, as the real chat list does. */
const WhereCard = web("rbf.chat-list").component<any>("where-card");
export const VERSION = "one";

type Way = { readonly offers?: boolean; readonly draws?: "card" | "nothing" | "error"; readonly words?: readonly unknown[] | null; readonly machine?: boolean; readonly twin?: boolean };
declare global {
	interface Window {
		testWhere?: Way;
	}
}
const SHOP = [{ text: "shop · ", drops: true }, { text: "euro-prices" }];
const stored = () => (window.testWhere ??= JSON.parse(localStorage.getItem("test-where") ?? "{}") as Way);
const useWay = () => useSyncExternalStore((heard) => (addEventListener("test-where", heard), () => removeEventListener("test-where", heard)), stored);

function Card({ session, conversation, Button, box, focus }: any) {
	const { draws = "card", words = SHOP, machine = true } = useWay();
	const popup = usePopup();
	const turn = () => popup.onOpenChange(!popup.open);
	useCommand(Open, turn);
	const latest = useRef(turn);
	useLayoutEffect(() => {
		latest.current = turn;
	});
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (!event.metaKey || event.key.toLowerCase() !== "i" || !box()?.contains(event.target as Node)) return;
			event.preventDefault();
			event.stopPropagation();
			latest.current();
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, [box]);
	if (draws === "error") throw new Error("planted in the card");
	if (draws === "nothing") return null;
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger render={<Button where={{ words: words ?? undefined, machine }} />} />
			<Popover.Portal>
				<Popover.Positioner align="start" anchor={box} side="top" sideOffset={8}>
					<Popover.Popup data-test-card={VERSION} data-test-of={`${session} ${conversation}`} finalFocus={() => (focus(), false)}>
						<button type="button">in the card</button>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

/** The same card under another name, as after an update that takes one's place in one go. */
const Twin = (props: any) => <Card {...props} />;

export default defineFacet((host, self) => {
	self.contribute(Translations, messages.translations);
	command(self, Open);
	contribute(host, list.id("card"), (self) => {
		const ours = [componentOf(WhereCard, Card)];
		const offered = self.writable<typeof ours>(ours);
		self.contribute(Components, offered);
		pageHold(self, () => {
			const { offers = true, twin = false } = useWay();
			useLayoutEffect(() => offered.set(!offers ? [] : twin ? [componentOf(WhereCard, Twin)] : ours), [offers, twin]);
			return null;
		});
	});
});
