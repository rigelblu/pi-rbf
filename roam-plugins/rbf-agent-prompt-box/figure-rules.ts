// What stands under the box for a model: pure rules, no page.

import { bool, map, obj, opt, type Static } from "@earendil-works/pi-roam/v1";
import { promptBoxPlugin } from "./plugin.ts";

const Switch = obj({ context: opt(bool()), cost: opt(bool()) });
const Switches = map(Switch);
export type Switches = Static<typeof Switches>;
export type Part = "context" | "cost";
export type Shown = Readonly<Record<Part, boolean>>;

/** Only what he changed, by `keyOf`. The name, the version and the keys last: they're on his server. */
export const Figures = promptBoxPlugin.preference<Switches>("figures", { version: 1, schema: Switches, default: {} });

export const keyOf = (provider: string, model: string) => `${provider}/${model}`;

type Prices = Readonly<Record<"input" | "output" | "cacheRead" | "cacheWrite", number>>;
type Login = { readonly providerType: string; readonly method: "api_key" | "oauth"; readonly status: "signedIn" | "signInAgain" };

/** A login with an account is a subscription, and one with a key isn't, except for these. */
const ACCOUNT_BY_USE = new Set(["openrouter", "radius"]);
const PLAN_WITH_KEY = new Set(["kimi-coding", "github-copilot", "opencode-go", "zai", "zai-coding-cn"]);

export const hasPrice = (prices: Prices) => Object.values(prices).some((price) => price > 0);

/** `undefined`: not known. Roam says "a key, sign in again" of a login it knows nothing about, too. */
export function paysByUse({ providerType, method, status }: Login): boolean | undefined {
	if (ACCOUNT_BY_USE.has(providerType)) return true;
	if (PLAN_WITH_KEY.has(providerType) || method === "oauth") return false;
	return status === "signedIn" ? true : undefined;
}

/** What starts on for a model, until he switches it. */
export const startsWith = (prices: Prices, login: Login): Shown => ({ context: true, cost: hasPrice(prices) && paysByUse(login) === true });

export const shownFor = (switches: Switches, key: string, starts: Shown): Shown => ({
	context: switches[key]?.context ?? starts.context,
	cost: switches[key]?.cost ?? starts.cost,
});

/** The switches with one turned. One that's back where it starts isn't kept. */
export function turned(switches: Switches, key: string, part: Part, on: boolean, starts: Shown): Switches {
	const { [key]: was, ...others } = switches;
	const { [part]: _, ...rest } = was ?? {};
	const next = on === starts[part] ? rest : { ...rest, [part]: on };
	return Object.keys(next).length === 0 ? others : { ...others, [key]: next };
}

/**
 * Roam's own defaults (pi-durable, `DEFAULT_COMPACTION_POLICY`): it starts to shorten a chat in the background above the
 * model's size less the first two, and always keeps the newest tokens, as many as the third. A page can't read them, so
 * "17 where it compacts" fails when Roam moves them.
 */
const [RESERVE, BACKGROUND, KEEPS] = [16_384, 32_768, 20_000];
/** Codex says a chat holds a billion tokens. That's no size. */
const NO_SIZE = 1_000_000_000;

/** From here on the ring says the agent will soon shorten the chat. */
export const NEAR = 80;

/** `compacts`: at `limit` the agent shortens the chat by itself. Else `limit` is all that the model holds. */
export type Full = { readonly used: number; readonly limit: number; readonly compacts: boolean; /** As AGY says it: both numbers are rounded there. */ readonly percent?: number };
export const percentOf = ({ used, limit, percent }: Full) => percent ?? Math.min((used / limit) * 100, 100);

/** How full Roam's agent is with `used` tokens, for a model that holds `size`. `undefined`: nobody knows what it holds. */
export function fullOf(used: number, size: number): Full | undefined {
	if (size <= 0 || size >= NO_SIZE) return undefined;
	const compactsAt = Math.max(size - RESERVE - BACKGROUND, KEEPS);
	return compactsAt < size ? { used, limit: compactsAt, compacts: true } : { used, limit: size, compacts: false };
}

/** "512K" as a number. `undefined` for anything else, such as "200 Tsd." */
export function tokensOf(said: string | null | undefined): number | undefined {
	const [, number, unit] = /^\s*(\d+(?:\.\d+)?)\s*([KMB]?)\s*$/.exec(said ?? "") ?? [];
	if (number === undefined) return undefined;
	return Number(number) * { "": 1, K: 1e3, M: 1e6, B: 1e9 }[unit as "" | "K" | "M" | "B"];
}

/** How full AGY says it is, as in "524K/1M" at 50%. It rounds both, so the tokens come from its words and never from the share. */
export function agysFull(said: string, percent: number, compacts: boolean): Full | undefined {
	const [used, limit] = said.split("/").map(tokensOf);
	return used === undefined || !limit ? undefined : { used, limit, compacts, percent };
}
