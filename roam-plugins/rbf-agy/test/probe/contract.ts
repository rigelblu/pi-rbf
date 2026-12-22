import { obj, plugin } from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";

export const probe = plugin("rbf.agy-probe");
/** A second machine. Its files are this Mac's. */
export const Box = probe.thing("box", { implements: Machine, version: 1, ticks: {}, input: obj({}) });
