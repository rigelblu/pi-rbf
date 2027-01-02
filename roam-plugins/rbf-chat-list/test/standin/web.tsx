import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AutoAwesomeIcon, plugin as web, thingPage, useComponent } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ComponentProps, useCallback, useRef } from "react";
import { StandIn, standInPlugin } from "./contract.ts";

const messages = standInPlugin.messages({ en: { title: "Stand-in agent" } });

declare global {
	interface Window {
		/** Everything the card ever gave the button, in order, as JSON. */
		testWords?: string[];
	}
}

/** The button under the text box, as the text box's plugin draws it: by the contract, and with no look of its own. */
function WhereButton({ where, ...trigger }: ComponentProps<"button"> & { readonly where: { readonly words: readonly { readonly text: string }[] | undefined; readonly machine: boolean } }) {
	const said = JSON.stringify(where.words) ?? "undefined";
	window.testWords ??= [];
	if (window.testWords.at(-1) !== said) window.testWords.push(said);
	return (
		<button type="button" {...trigger} data-test-machine={String(where.machine)} data-test-where="">
			{where.words?.map(({ text }) => text).join("")}
		</button>
	);
}
const WhereCard = web("rbf.chat-list").component<any>("where-card");

function Where({ where: { session, conversation }, focus }: ComposerButtonProps) {
	const Card = useComponent(WhereCard);
	const here = useRef<HTMLSpanElement>(null);
	const latest = useRef(focus);
	latest.current = focus;
	const box = useCallback(() => here.current?.closest("[data-composer]")?.querySelector<HTMLElement>("[data-composer-field]") ?? null, []);
	const back = useCallback(() => latest.current(), []);
	if (Card === undefined || session === undefined || conversation === undefined) return null;
	return (
		<>
			<span hidden ref={here} />
			{/* The ring, as the text box's plugin marks it. */}
			<span data-figure="context" data-test-ring="" />
			<Card box={box} Button={WhereButton} conversation={conversation} focus={back} session={session} />
		</>
	);
}

export default defineFacet((_host, self) => {
	thingPage(self, StandIn, { title: messages.message("title"), icon: AutoAwesomeIcon, views: [], configuration: true });
	self.contribute(Translations, messages.translations);
	composerPart(self, { slot: "footer", part: standInPlugin.id("where"), component: Where });
});
