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
 * - TALK3 — writes a few words every 50 ms, for 3 seconds
 * - BREAK — stops on an error
 * - MAKE=<a workspace> — starts a chat named "Helper" there with Roam's own tool, in a script
 * It answers `msg=` and what it got.
 */
function createStandIn(): Provider {
	return {
		...fauxProvider({ provider: PROVIDER }).provider,
		streamSimple: (model, context, options) => {
			const stream = createAssistantMessageEventStream();
			const last = context.messages.at(-1);
			const text = textOf(context.messages.filter((message) => message.role === "user").at(-1)?.content);
			const usage = { input: 1000, output: 10, cacheRead: 500, cacheWrite: 0, totalTokens: 1510, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
			const partial: AssistantMessage = { role: "assistant", content: [{ type: "text", text: "" }], api: model.api, provider: model.provider, model: model.id, usage, stopReason: "stop", timestamp: Date.now() };
			let said = "";
			const say = (delta: string) => {
				said += delta;
				partial.content = [{ type: "text", text: said }];
				stream.push({ type: "text_delta", contentIndex: 0, delta, partial });
			};
			const work = async () => {
				stream.push({ type: "start", partial });
				if (/\bBREAK\b/.test(text)) {
					partial.stopReason = "error";
					partial.errorMessage = "400 the stand-in broke";
					stream.push({ type: "error", reason: "error", error: partial });
					return;
				}
				const [, place] = /\bMAKE=(\S+)/.exec(text) ?? [];
				if (place !== undefined && last?.role === "user") {
					const code = `return await tools.pi__sessions__session__make({ workspace: ${JSON.stringify(place)}, name: "Helper", shared: true });`;
					const toolCall = { type: "toolCall" as const, id: `call-${Date.now()}`, name: CODEMODE_TOOL_NAME, arguments: { code } };
					partial.content = [toolCall];
					partial.stopReason = "toolUse";
					stream.push({ type: "toolcall_start", contentIndex: 0, partial });
					stream.push({ type: "toolcall_end", contentIndex: 0, toolCall, partial });
					stream.push({ type: "done", reason: "toolUse", message: partial });
					return;
				}
				stream.push({ type: "text_start", contentIndex: 0, partial });
				const end = Date.now() + Number(/\bTALK(\d+)\b/.exec(text)?.[1] ?? 0) * 1000;
				while (Date.now() < end) {
					if (!(await sleep(50, options?.signal))) {
						partial.stopReason = "aborted";
						stream.push({ type: "error", reason: "aborted", error: partial });
						return;
					}
					say("a few more words ");
				}
				say(`msg=${last?.role === "user" ? text : textOf(last?.content)}`);
				stream.push({ type: "text_end", contentIndex: 0, content: said, partial });
				stream.push({ type: "done", reason: "stop", message: partial });
			};
			void work();
			return stream;
		},
	};
}
