// Loader for the real-Pi RPC tests of pi-21.15.1. It is the ACP host probe with these changes: every handler the provider registers gets a ctx whose `mode` is "tui" (the provider refuses outside the terminal, and RPC
// mode is the only way to drive Pi 1.9.1 here), `PI2115_START_DELAY_MS` makes every run's `before_agent_start` take that long, so a run stays "starting" while a second message arrives, and `PI2115_SLOW_INPUT_MS` adds a slow `input` handler after the provider's.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import probe from "./rbf-agy-acp-host-extension.js";
export default function steerRpcHost(pi: ExtensionAPI) {
	const asTerminal = (ctx: any) => new Proxy(ctx, {
		get(target, prop) {
			if (prop === "mode") return "tui";
			return Reflect.get(target, prop, target);
		},
	});
	const wrapped = (target: any) => new Proxy(target, {
		get(api: any, prop) {
			if (prop === "on") return (name: string, handler: (event: any, ctx: any) => unknown) => api.on(name, (event: any, ctx: any) => handler(event, asTerminal(ctx)));
			const value = api[prop];
			return typeof value === "function" ? value.bind(api) : value;
		},
	});
	probe(wrapped(pi));
	const delay = Number(process.env.PI2115_START_DELAY_MS ?? 0);
	if (delay > 0) pi.on("before_agent_start", async () => { await new Promise(resolve => setTimeout(resolve, delay)); });
	// `PI2115_SLOW_INPUT_MS`: an `input` handler that loads after the provider's and takes that long, so Pi stays idle that long after a held message is let go and before its run starts.
	const slowInput = Number(process.env.PI2115_SLOW_INPUT_MS ?? 0);
	if (slowInput > 0) pi.on("input", async () => { await new Promise(resolve => setTimeout(resolve, slowInput)); });
}
