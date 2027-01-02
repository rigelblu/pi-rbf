// A chat that an agent starts with Roam's own tool stands under that agent's chat. And an agent that goes into another
// worktree takes its chat along, because we tell it to.
import { contribute, defineFacet, reportError, type SessionId } from "@earendil-works/pi-roam/v1";
import { CODEMODE_TOOL_NAME, defineExtension, hook, section, ToolTask, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { AgentThread } from "./contract.ts";
import { chatList } from "./plugin.ts";

/** Roam's tool, and the `session` it answers with. Roam doesn't promise either: `test.sh "21 lean"` says so when they change. */
export const MAKE_SESSION = "pi__sessions__session__make";

/** Roam's tool, with the folder it takes. `test.sh "31 along"` makes this very call. */
export const MOVE_CHAT = "pi__sessions__session__configure";

/** Not for an agent that has neither the tool nor scripts to call it from. The same words every time, so they're sent once, and no model has to read the chat again. */
export const TAKE_ALONG = `This chat has a folder, and the person sees it beside the chat. When you start changing files in another worktree, first move this chat there: \`await tools.${MOVE_CHAT}({ location: { folder: "<its full path>" } })\`. Your next command then runs there. Don't move it only to read. Before that worktree is removed, move the chat back to the folder it came from, unless the person has moved it since.`;

export default defineFacet((host) => {
	contribute(host, chatList.id("agent-threads"), (self) => {
		const runtime = self.registry(WorkerRuntime);
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: chatList.id("agent-threads"),
				sections: [section("rbf_chat_folder", ({ agent }) => (agent.tools.some(({ name }) => name === CODEMODE_TOOL_NAME || name === MOVE_CHAT) ? TAKE_ALONG : undefined))],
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
