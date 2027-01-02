import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AutoAwesomeIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { Agy, agyPlugin } from "./contract.ts";

const messages = agyPlugin.messages({ en: { title: "Stand-in AGY" } });

export default defineFacet((_host, self) => {
	thingPage(self, Agy, { title: messages.message("title"), icon: AutoAwesomeIcon, views: [], configuration: true });
	self.contribute(Translations, messages.translations);
});
