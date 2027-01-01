import { defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import { type AssistantMessage, CODEMODE_TOOL_NAME, createAssistantMessageEventStream, fauxProvider } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { PROVIDER, StandIn } from "./contract.ts";

export default defineFacet((_host, self) => {
	thingHarness(self, StandIn);
	self.contribute(ModelProviderCode, [{ kind: StandIn.name, load: async () => createStandIn() }]);
});

function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((part) => (typeof part?.text === "string" ? part.text : "")).filter(Boolean).join("\n");
}

const sleep = (ms: number, signal?: AbortSignal) =>
	new Promise<boolean>((resolve) => {
		const done = () => {
			clearTimeout(timer);
			resolve(signal?.aborted !== true);
		};
		const timer = setTimeout(done, ms);
		signal?.addEventListener("abort", done, { once: true });
	});

/**
 * What it does, by words in the last message:
 * - SLOW3 — works for 3 seconds before it answers
 * - TALK3 — writes a few words every 50 ms, for 3 seconds
 * - FILL85.9 — leaves the chat 85.9% full
 * - HELPER — starts a helper named "price-helper"
 * It answers `msg=` and what it got, with the text of any skill. Before that, how wide each PNG is that it got.
 */
function createStandIn(): Provider {
	return {
		...fauxProvider({ provider: PROVIDER }).provider,
		streamSimple: (model, context, options) => {
			const stream = createAssistantMessageEventStream();
			const last = context.messages.at(-1);
			const asked = context.messages.filter((message) => message.role === "user").at(-1)?.content;
			const text = textOf(asked);
			const pictures = (Array.isArray(asked) ? asked : []).flatMap((part) => (part.type === "image" ? [Buffer.from(part.data, "base64").readUInt32BE(16)] : []));
			const full = /\bFILL([\d.]+)/.exec(text);
			const input = full === null ? 1000 : Math.round((model.contextWindow * Number(full[1])) / 100) - 510;
			const paid = model.cost.input > 0 ? 1.24 : 0;
			const usage = { input, output: 10, cacheRead: 500, cacheWrite: 0, totalTokens: input + 510, cost: { input: paid, output: 0, cacheRead: 0, cacheWrite: 0, total: paid } };
			const partial: AssistantMessage = { role: "assistant", content: [{ type: "text", text: "" }], api: model.api, provider: model.provider, model: model.id, usage, stopReason: "stop", timestamp: Date.now() };
			let said = "";
			const say = (delta: string) => {
				said += delta;
				partial.content = [{ type: "text", text: said }];
				stream.push({ type: "text_delta", contentIndex: 0, delta, partial });
			};
			const work = async () => {
				stream.push({ type: "start", partial });
				if (/\bHELPER\b/.test(text) && last?.role === "user") {
					const code = 'return await tools.pi__subagents__tools__spawn({ name: "price-helper", task: "Say hello." });';
					const toolCall = { type: "toolCall" as const, id: `call-${Date.now()}`, name: CODEMODE_TOOL_NAME, arguments: { code } };
					partial.content = [toolCall];
					partial.stopReason = "toolUse";
					stream.push({ type: "toolcall_start", contentIndex: 0, partial });
					stream.push({ type: "toolcall_end", contentIndex: 0, toolCall, partial });
					stream.push({ type: "done", reason: "toolUse", message: partial });
					return;
				}
				stream.push({ type: "text_start", contentIndex: 0, partial });
				const [, how, seconds] = /\b(SLOW|TALK)(\d+)\b/.exec(text) ?? [];
				const end = Date.now() + Number(seconds ?? 0) * 1000;
				if (how !== undefined) say("Working. ");
				while (Date.now() < end) {
					if (!(await sleep(how === "TALK" ? 50 : end - Date.now(), options?.signal))) {
						partial.stopReason = "aborted";
						stream.push({ type: "error", reason: "aborted", error: partial });
						return;
					}
					if (how === "TALK") say("a few more words ");
				}
				say(`${pictures.length === 0 ? "" : `pictures=[${pictures.join(",")}] `}msg=${text}`);
				stream.push({ type: "text_end", contentIndex: 0, content: said, partial });
				stream.push({ type: "done", reason: "stop", message: partial });
			};
			void work();
			return stream;
		},
	};
}
