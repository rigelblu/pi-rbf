import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AutoAwesomeIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { StandIn, standInPlugin } from "./contract.ts";

const messages = standInPlugin.messages({ en: { title: "Stand-in agent" } });

export default defineFacet((_host, self) => {
	thingPage(self, StandIn, { title: messages.message("title"), icon: AutoAwesomeIcon, views: [], configuration: true });
	self.contribute(Translations, messages.translations);
});
