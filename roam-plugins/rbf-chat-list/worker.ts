// A chat that an agent starts with Roam's own tool stands under that agent's chat.
import { contribute, defineFacet, reportError, type SessionId } from "@earendil-works/pi-roam/v1";
import { defineExtension, hook, ToolTask, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { AgentThread } from "./contract.ts";
import { chatList } from "./plugin.ts";

/** Roam's tool, and the `session` it answers with. Roam doesn't promise either: `test.sh "21 lean"` says so when they change. */
export const MAKE_SESSION = "pi__sessions__session__make";

export default defineFacet((host) => {
	contribute(host, chatList.id("agent-threads"), (self) => {
		const runtime = self.registry(WorkerRuntime);
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: chatList.id("agent-threads"),
				hooks: [
					hook(ToolTask, {
						afterTool: async (call, result, _api, context) => {
							if (call.name !== MAKE_SESSION || result.isError) return undefined;
							const child = (result.structuredOutput as { readonly session?: unknown } | undefined)?.session;
							if (typeof child !== "string") return undefined;
							try {
								await runtime.value.host.root(async (ctx) => (await ctx.get(AgentThread, {})).attach({ child: child as SessionId }, ctx), context);
							} catch (error) {
								reportError(`rbf.chat-list: ${child} doesn't stand under the chat that started it`, error, context);
							}
							return undefined;
						},
					}),
				],
			}),
		]);
	});
});
