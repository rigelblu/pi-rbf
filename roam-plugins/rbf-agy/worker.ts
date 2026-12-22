import { BACKGROUND_CONTEXT, type Context, contribute, defineFacet, obj, opt, str, uuidv7 } from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import {
	type Api,
	type AssistantMessage,
	CompactionTask,
	type ConversationId,
	createAssistantMessageEventStream,
	defineExtension,
	GenerationTask,
	type HookApi,
	hook,
	type Model,
	type Provider,
	type SimpleStreamOptions,
	type TranscriptContext,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins, HeldThings, type InterfaceHeld, SessionHarness, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { AGY_API, AGY_TYPE, Agy, OWNER_ID, OWNER_NAME, STEP_TOOL } from "./contract.ts";
import { agyPlugin } from "./plugin.ts";
import { type Answer, Chat, CUT_OFF, type Roam, STEP_ID, Stopped } from "./turn.ts";

const TURN_MARK = "rbfAgyRequest";

const stepTool = (chats: Map<ConversationId, Chat>) =>
	defineTool({
		name: STEP_TOOL,
		direct: true,
		callers: ["model"],
		// After a crash Roam runs the call again, and the row then says that the step was cut off.
		replay: "safe",
		description: "Shows a step AGY ran. Only AGY uses this. It runs nothing.",
		parameters: obj({ name: str({ max: 200 }), kind: str({ max: 40 }), title: str({ max: 2_000 }), command: opt(str()), file: opt(str()) }),
		// turn.ts cuts the output, and says how much is left out.
		outputLimits: { maxBytes: 1024 * 1024, maxLines: 1_000_000 },
		execute: async (_args, api, context) => {
			const end = (await chats.get(api.conversationId)?.step(api.callId, context.abortSignal)) ?? (api.callId.startsWith(STEP_ID) ? CUT_OFF : undefined);
			if (end === undefined) return { isError: true, output: [{ type: "text", text: "This tool runs nothing. Only AGY uses it." }] };
			return { output: [{ type: "text", text: end.output }], details: { state: end.state } };
		},
	});

export default defineFacet((host, self) => {
	const chats = new Map<ConversationId, Chat>();
	const calls = new Map<string, { id: ConversationId; context: Context }>();
	let roam: Roam | undefined;

	contribute(host, agyPlugin.id("turns"), (object) => {
		const harness = object.registry(SessionHarness);
		const held = object.registry(HeldThings);
		const worker = object.registry(WorkerRuntime).value.host;
		const busy = object.writable(0);
		object.contribute(WorkerBusy, busy);
		roam = {
			harness: () => harness.value,
			asWorker: (run) => worker.root(run, BACKGROUND_CONTEXT),
			busy: (turns) => busy.set(busy.value + turns),
			machineName: ({ machine }) => {
				const thing = [...(held.value?.things.values() ?? [])].flat().find((each) => each.thing === machine && each.implements === Machine.name);
				return (thing as InterfaceHeld<typeof Machine> | undefined)?.ref.name.value;
			},
		};
		object.open(
			async () => chats,
			async () => void (await Promise.all([...chats.values()].map((chat) => chat.end()))),
		);
	});

	const isAgy = async (api: HookApi, context: Context) => {
		const { model } = await api.agent(context);
		return model !== undefined && api.models.getModel(model.provider, model.modelId)?.api === AGY_API;
	};
	const request = async (model: Model<Api>, { messages }: TranscriptContext, options: SimpleStreamOptions | undefined, answer: Answer) => {
		const mark = uuidv7();
		await options?.onPayload?.({ [TURN_MARK]: mark }, model);
		const call = calls.get(mark);
		calls.delete(mark);
		if (call === undefined || roam === undefined) throw new Error("AGY answers only messages typed in a session.");
		const { id, context } = call;
		const chat = chats.get(id) ?? new Chat(id, roam);
		chats.set(id, chat);
		await chat.answer(
			{
				context,
				model,
				effort: options?.reasoning,
				signal: options?.signal,
				owner: { id: options?.env?.[OWNER_ID] ?? "", name: options?.env?.[OWNER_NAME] ?? "" },
				results: messages.slice(messages.findLastIndex(({ role }) => role === "assistant") + 1).flatMap((message) => (message.role === "toolResult" ? [message.toolCallId] : [])),
			},
			answer,
		);
	};
	const stream: Provider["streamSimple"] = (model, context, options) => {
		const events = createAssistantMessageEventStream();
		const answer = writer(model, events);
		request(model, context, options, answer).catch((error: unknown) => answer.failed(error instanceof Stopped || options?.signal?.aborted === true ? undefined : error));
		return events;
	};

	thingHarness(self, Agy);
	self.contribute(ModelProviderCode, [
		{
			kind: Agy.name,
			load: async () => ({
				id: AGY_TYPE,
				name: "AGY",
				auth: { apiKey: { name: "AGY's own sign-in", resolve: async () => undefined } },
				getModels: () => [],
				streamSimple: stream,
				stream: (model, context, options) => stream(model, context, options as SimpleStreamOptions),
			}),
		},
	]);
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: agyPlugin.id("steps"),
			tools: [stepTool(chats)],
			hooks: [
				hook(GenerationTask, {
					beforeRequest: async (_request, api, context) => {
						const chat = chats.get(api.conversationId);
						if (chat !== undefined && !(await isAgy(api, context))) await chat.leave();
						return undefined;
					},
					beforeProviderRequest: ({ payload }, api, context) => {
						const mark = (payload as { [TURN_MARK]?: unknown } | undefined)?.[TURN_MARK];
						if (typeof mark === "string") calls.set(mark, { id: api.conversationId, context });
						return undefined;
					},
					onRunEnd: (_end, { conversationId }) => chats.get(conversationId)?.runEnded(),
				}),
				// Compaction would send AGY a prompt Tom didn't type.
				hook(CompactionTask, { beforeCompact: async (_compaction, api, context) => ((await isAgy(api, context)) ? { kind: "decline" } : undefined) }),
			],
		}),
	]);
});

type Block = { type: "text"; text: string } | { type: "thinking"; thinking: string };

/** Writes one answer as pi-ai's events, block by block in the order AGY sent them. */
function writer(model: Model<Api>, events: ReturnType<typeof createAssistantMessageEventStream>): Answer & { failed(error: unknown): void } {
	const blocks: AssistantMessage["content"] = [];
	const at = () => blocks.length - 1;
	const message = (stopReason: AssistantMessage["stopReason"]): AssistantMessage => ({
		role: "assistant",
		content: structuredClone(blocks),
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
		stopReason,
		timestamp: Date.now(),
	});
	let open: Block | undefined;
	const close = () => {
		if (open?.type === "text") events.push({ type: "text_end", contentIndex: at(), content: open.text, partial: message("stop") });
		if (open?.type === "thinking") events.push({ type: "thinking_end", contentIndex: at(), content: open.thinking, partial: message("stop") });
		open = undefined;
	};
	const start = (block: Block) => {
		close();
		open = block;
		blocks.push(block);
		events.push({ type: `${block.type}_start`, contentIndex: at(), partial: message("stop") });
	};
	events.push({ type: "start", partial: message("stop") });
	return {
		text: (delta) => {
			if (open?.type !== "text") start({ type: "text", text: "" });
			(open as Extract<Block, { type: "text" }>).text += delta;
			events.push({ type: "text_delta", contentIndex: at(), delta, partial: message("stop") });
		},
		thinking: (delta) => {
			if (open?.type !== "thinking") start({ type: "thinking", thinking: "" });
			(open as Extract<Block, { type: "thinking" }>).thinking += delta;
			events.push({ type: "thinking_delta", contentIndex: at(), delta, partial: message("stop") });
		},
		step: (id, call) => {
			close();
			const toolCall = { type: "toolCall" as const, id, name: STEP_TOOL, arguments: call };
			blocks.push(toolCall);
			events.push({ type: "toolcall_start", contentIndex: at(), partial: message("toolUse") });
			events.push({ type: "toolcall_end", contentIndex: at(), toolCall, partial: message("toolUse") });
			events.push({ type: "done", reason: "toolUse", message: message("toolUse") });
		},
		done: () => {
			close();
			events.push({ type: "done", reason: "stop", message: message("stop") });
		},
		failed: (error) => {
			close();
			if (error === undefined) return events.push({ type: "error", reason: "aborted", error: message("aborted") });
			events.push({ type: "error", reason: "error", error: { ...message("error"), errorMessage: error instanceof Error ? error.message : String(error) } });
		},
	};
}
