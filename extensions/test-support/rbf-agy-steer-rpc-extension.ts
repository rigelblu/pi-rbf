// Loader for the real-Pi RPC tests of pi-21.15. It is the ACP host probe with these changes: every handler the provider registers gets a ctx whose `mode` is "tui" (the provider refuses outside the terminal, and RPC
// mode is the only way to drive Pi 1.9.1 here), `PI2115_START_DELAY_MS` makes every run's `before_agent_start` take that long, so a run stays "starting" while a second message arrives, and `PI2115_SLOW_INPUT_MS` adds a slow `input` handler after the provider's.
// With `PI2115_IMAGES=1` it also loads rbf-image-short-text.ts after the provider, as the real folder does, over a simulated editor: RPC's `getEditorText` always returns "", so ctx.ui reads and writes `editorText` here.
// The commands `/editor-set <text>`, `/editor-clear` and `/paste-image <file>` stand for Tom typing, submitting and pasting; the chip a paste allocates is reported as the notice `PASTED <chip>`.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import rbfImageShortText, { getActiveManager } from "../rbf-image-short-text.js";
import probe from "./rbf-agy-acp-host-extension.js";
export default function steerRpcHost(pi: ExtensionAPI) {
	let editorText = "";
	const asTerminal = (ctx: any) => new Proxy(ctx, {
		get(target, prop) {
			if (prop === "mode") return "tui";
			if (prop === "ui") return new Proxy(target.ui, { get: (ui, name) => name === "getEditorText" ? () => editorText : name === "setEditorText" ? (text: string) => { editorText = text; ui.setEditorText(text); } : Reflect.get(ui, name, ui) });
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
	// `PI2115_SLOW_SETTLED_MS` and `PI2115_SLOW_AGENT_START_MS`: another extension that takes that long over the event, before the provider sees `agent_settled` and after it sees `agent_start`.
	const slow = (event: "agent_settled" | "agent_start", ms: number) => { if (ms > 0) (pi.on as any)(event, () => new Promise(resolve => setTimeout(resolve, ms))); };
	slow("agent_settled", Number(process.env.PI2115_SLOW_SETTLED_MS ?? 0));
	// `PI2115_SLOW_INPUT_BEFORE_MS`: an `input` handler that loads before the provider's and takes that long, so a message the provider sends again reaches its handler that much later.
	const slowInputBefore = Number(process.env.PI2115_SLOW_INPUT_BEFORE_MS ?? 0);
	if (slowInputBefore > 0) pi.on("input", async () => { await new Promise(resolve => setTimeout(resolve, slowInputBefore)); });
	probe(wrapped(pi));
	// `PI2115_SLOW_TURN_END_MS`: a `turn_end` handler that takes that long, so Pi's run stays open after a provider message ends and before Pi looks at its queue.
	const slowTurnEnd = Number(process.env.PI2115_SLOW_TURN_END_MS ?? 0);
	if (slowTurnEnd > 0) pi.on("turn_end", async () => { await new Promise(resolve => setTimeout(resolve, slowTurnEnd)); });
	slow("agent_start", Number(process.env.PI2115_SLOW_AGENT_START_MS ?? 0));
	const delay = Number(process.env.PI2115_START_DELAY_MS ?? 0);
	if (delay > 0) pi.on("before_agent_start", async () => { await new Promise(resolve => setTimeout(resolve, delay)); });
	// `PI2115_SLOW_INPUT_MS`: an `input` handler that loads after the provider's and takes that long, so Pi stays idle that long after a held message is let go and before its run starts.
	const slowInput = Number(process.env.PI2115_SLOW_INPUT_MS ?? 0);
	if (slowInput > 0) pi.on("input", async () => { await new Promise(resolve => setTimeout(resolve, slowInput)); });
	pi.registerCommand("reload-now", { description: "/reload, which RPC has no command for", handler: async (_args, ctx) => { await ctx.reload(); } });
	if (process.env.PI2115_IMAGES !== "1") return;
	rbfImageShortText(wrapped(pi));
	pi.registerCommand("editor-set", { description: "Set the simulated editor's text", handler: async (args) => { editorText = args; } });
	pi.registerCommand("editor-clear", { description: "Clear the simulated editor, as submitting does", handler: async () => { editorText = ""; } });
	pi.registerCommand("paste-image", { description: "Paste an image file into the simulated editor", handler: async (args, ctx) => {
		const pasted = getActiveManager()?.handlePaste(args.trim(), editorText);
		if (pasted) editorText += pasted.chip;
		ctx.ui.notify(`PASTED ${pasted?.chip ?? "nothing"}`, "info");
	} });
}
