// Roam opened from another device of yours, over your private network (Tailscale). What stands here is in devices.sh too: keep both the same.

import { int, obj, str } from "@earendil-works/pi-roam/v1";
import { type ConfigState, defineConfigFile } from "@earendil-works/pi-roam/v1/server";
import { outie } from "./contract.ts";

/** This Mac's ports on that network: Roam's page, the pictures that posts show, and the first of the posts' own. */
export const ROAM = 48440;
export const PICTURES = 48445;
export const FIRST = 48450;
/** Each post a window keeps has one of these to itself, so no two can read each other. Keep it at least `KEEP` in layer.ts. */
export const MANY = 10;
/** Where all of these lead, on this Mac only. */
export const LISTEN = 48444;
export const SCHEME = "https";

/** This Mac's name on the network, whose devices may ask, and the port where Roam itself listens on this Mac. */
export type On = { readonly host: string; readonly owner: string; readonly roam: number };

/** `devices.sh on` writes it, `off` takes it away, and Roam follows it as it changes. */
export const Devices = defineConfigFile({
	name: "rbf.outie.json",
	format: "jsonc",
	schema: obj({ host: str(), owner: str(), roam: int() }),
	display: { "/host": "value", "/owner": "present", "/roam": "value" },
	reporters: [outie.id("devices")],
});
/** A file that can't be read keeps what it said last. */
export const onOf = ({ layers: { pi } }: ConfigState<On, On>): On | null => (pi.kind === "read" ? pi.value : pi.kind === "unreadable" ? (pi.held?.value ?? null) : null);
