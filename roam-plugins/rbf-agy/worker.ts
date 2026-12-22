import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Agy } from "./contract.ts";

export default defineFacet((_host, self) => {
	thingHarness(self, Agy);
});
