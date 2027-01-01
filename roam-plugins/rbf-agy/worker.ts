import { BACKGROUND_CONTEXT, type Context, contribute, type Ctx, defineFacet, obj, opt, type PersonId, type PiRoamPrincipal, reportError, type RequestId, type SessionId, SessionRequests, SessionRequestWrites, str, until, uuidv7 } from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import {
	admitBySessionAccess,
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
	RequestSettled,
	type SimpleStreamOptions,
	type TaskId,
	type TranscriptContext,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins, HarnessSettings, HeldThings, type InterfaceHeld, SessionHarness, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { type Answer, Chat, type Roam, Stopped } from "./chat.ts";
import { AGY_API, AGY_TYPE, Agy, AgyNow, AgyQuestion, Approval, type Now, NowRows, OWNER_ID, OWNER_NAME, STEP_TOOL } from "./contract.ts";
import { agyPlugin } from "./plugin.ts";
import { type Card, type Cards, CUT_OFF, type Settled, STEP_ID } from "./turn.ts";

const TURN_MARK = "rbfAgyRequest";

/** The requests of a step. Roam keeps them when the worker dies, and the next one closes them. */
const CARDS: readonly string[] = [Approval.name, AgyQuestion.name];

type Desk = {
	raise(card: Card, to: string, call: { readonly conversationId: ConversationId; readonly callId: string; readonly taskId: TaskId }): Promise<RequestId>;
	withdraw: Cards["withdraw"];
	close: Cards["close"];
	withdrawOld: Roam["withdrawOld"];
};

const stepTool = (chats: Map<ConversationId, Chat>, desk: Desk) =>
	defineTool({
		name: STEP_TOOL,
		direct: true,
		callers: ["model"],
		// After a crash Roam runs the call again, and the row then says that the step was cut off.
		replay: "safe",
		description: "Shows a step AGY ran. Only AGY uses this. It runs nothing.",
		parameters: obj({ name: str({ max: 200 }), kind: str({ max: 40 }), title: str({ max: 2_000 }), command: opt(str()), file: opt(str()), task: opt(str()) }),
		// turn.ts cuts the output, and says how much is left out.
		outputLimits: { maxBytes: 1024 * 1024, maxLines: 1_000_000 },
		execute: async (_args, api, context) => {
			const shown = await chats.get(api.conversationId)?.step(api.callId, context.abortSignal, {
				raise: (card, to) => desk.raise(card, to, api),
				answer: async (request) => {
					const settled = await api.readSignal(RequestSettled, request, context);
					return settled?.kind === "value" ? (settled.value as Settled) : undefined;
				},
				withdraw: desk.withdraw,
				close: desk.close,
			});
			let end = shown;
			if (end === undefined && api.callId.startsWith(STEP_ID)) {
				await desk.withdrawOld();
				end = CUT_OFF;
			}
			if (end === undefined) return { isError: true, output: [{ type: "text", text: "This tool runs nothing. Only AGY uses it." }] };
			return { output: [{ type: "text", text: end.output }], details: { state: end.state }, ...(shown?.endsRun ? { control: { terminate: true } } : {}) };
		},
	});

export default defineFacet((host, self) => {
	const chats = new Map<ConversationId, Chat>();
	const began = Date.now();
	const calls = new Map<string, { id: ConversationId; provider: string; context: Context }>();
	let roam: Roam | undefined;
	let session: SessionId | undefined;
	let old: Promise<void> | undefined;
	const chatOf = (id: ConversationId): Chat | undefined => {
		if (roam !== undefined && !chats.has(id)) chats.set(id, new Chat(id, roam));
		return chats.get(id);
	};
	const failed = (error: unknown) => reportError("rbf.agy: withdrawing a request", error, BACKGROUND_CONTEXT);
	const unread = (error: unknown): undefined => {
		reportError("rbf.agy: reading a request", error, BACKGROUND_CONTEXT);
	};
	const requests = async (ctx: Ctx<PiRoamPrincipal>) => await ctx.get(SessionRequests, { session: session! });
	const desk: Desk = {
		// Not Roam's `raiseAsAgents`: a Stop would cut it off, and leave a card nobody withdraws.
		raise: async ({ type, input, why }, to, { conversationId, callId, taskId }) => {
			await desk.withdrawOld();
			const origin = { conversation: String(conversationId), toolCall: callId };
			const request = { type, input, why, to: [to as PersonId], origin, invocation: String(taskId) };
			return roam!.asWorker(async (ctx) => (await (await ctx.get(SessionRequestWrites, { session: session! })).raise(request, ctx)).request);
		},
		withdraw: (request) => roam!.asWorker(async (ctx) => void (await (await ctx.get(SessionRequestWrites, { session: session! })).withdraw({ request }, ctx))).catch(failed),
		close: async (request) => {
			// Withdrawn even when it can't be read: left open, it would take an answer AGY never gets.
			const status = () => roam!.asWorker(async (ctx) => (await (await requests(ctx)).read({ request }, ctx)).status).catch(unread);
			const before = (await status()) ?? "open";
			if (before !== "open") return before === "resolved";
			await desk.withdraw(request);
			const after = await status();
			return after === undefined ? undefined : after === "resolved";
		},
		withdrawOld: () =>
			(old ??= roam!
				.asWorker(async (ctx) => (await (await requests(ctx)).page({ closed: false, limit: 100 }, ctx)).rows)
				.then((rows) => Promise.all(rows.filter(({ type, raisedAt }) => CARDS.includes(type) && raisedAt < began).map(({ request }) => desk.withdraw(request))))
				.then(
					() => {},
					(error: unknown) => {
						old = undefined;
						failed(error);
					},
				)),
	};

	host.serve(NowRows, { compose: (table) => table[0]?.value ?? [] });
	host.serve(
		AgyNow,
		({ conversation }, _principal, _admitted, object) => {
			const rows = object.registry(NowRows);
			const harness = object.registry(SessionHarness);
			object.onLive(async (ctx) => {
				await until(harness, (open) => open !== undefined, ctx);
				await chatOf(conversationId(conversation))?.remember();
			});
			const mine = (all: readonly Now[]) => all.find((each) => each.conversation === conversation);
			return { subagents: () => object.derive([rows], ([all]) => [...(mine(all)?.subagents ?? [])]), context: () => object.derive([rows], ([all]) => mine(all)?.context ?? null) };
		},
		{ admit: admitBySessionAccess(AgyNow) },
	);

	contribute(host, agyPlugin.id("turns"), (object) => {
		const harness = object.registry(SessionHarness);
		const held = object.registry(HeldThings);
		const { host: worker, session: here } = object.registry(WorkerRuntime).value;
		session = here;
		const busy = object.writable(0);
		let closing = false;
		object.contribute(WorkerBusy, busy);
		// Roam keeps the newest 20,000 tokens of its own copy out of a compaction, and asks no plugin when that's all there is. AGY can hold far more than that copy.
		// It looks up one model at a time, so the answer needs no list: AGY's can be missing.
		const isAgys = (model: string | symbol) => [...(held.value?.things.values() ?? [])].flat().some(({ kind, thing }) => kind === Agy.name && String(model).startsWith(`${thing}/`));
		object.contribute(HarnessSettings, { compaction: { modelOverrides: new Proxy({}, { get: (_none, model) => (isAgys(model) ? { keepRecentTokens: 0 } : undefined) }) } });
		const now = object.writable<readonly Now[]>([]);
		object.contribute(NowRows, now);
		roam = {
			harness: () => harness.value,
			asWorker: (run) => worker.root(run, BACKGROUND_CONTEXT),
			busy: () => {
				if (!closing) busy.set([...chats.values()].filter((chat) => chat.busy).length);
			},
			now: () => {
				if (!closing) now.set([...chats].flatMap(([id, { subagents, context }]) => (subagents.length === 0 && context === null ? [] : [{ conversation: conversationKey(id), subagents, context }])));
			},
			withdrawOld: desk.withdrawOld,
			machineName: ({ machine }) => {
				const thing = [...(held.value?.things.values() ?? [])].flat().find((each) => each.thing === machine && each.implements === Machine.name);
				return (thing as InterfaceHeld<typeof Machine> | undefined)?.ref.name.value;
			},
		};
		object.open(
			async () => chats,
			async () => {
				// From here on, setting `busy` or `now` throws.
				closing = true;
				await Promise.all([...chats.values()].map((chat) => chat.end()));
			},
		);
	});

	const isAgy = async (api: HookApi, context: Context) => {
		const { model } = await api.agent(context);
		return model !== undefined && api.models.getModel(model.provider, model.modelId)?.api === AGY_API;
	};
	/** Ends a task of Roam's without an answer and without words. */
	const stopsItself = async (api: HookApi & { readonly taskId: TaskId }, context: Context): Promise<never> => {
		const signal = context.abortSignal!;
		await new Promise<void>((done, failed) => {
			signal.addEventListener("abort", () => done());
			roam!.harness()!.durable.abortTask(api.taskId, BACKGROUND_CONTEXT).catch(failed);
			if (signal.aborted) done();
		});
		throw new Stopped();
	};
	const request = async (model: Model<Api>, { messages }: TranscriptContext, options: SimpleStreamOptions | undefined, answer: Answer) => {
		const mark = uuidv7();
		await options?.onPayload?.({ [TURN_MARK]: mark }, model);
		const call = calls.get(mark);
		calls.delete(mark);
		const chat = call && chatOf(call.id);
		if (chat === undefined) throw new Error("AGY answers only messages typed in a session.");
		const { provider, context } = call!;
		await chat.answer(
			{
				context,
				provider,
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
				name: "Antigravity (harness)",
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
			tools: [stepTool(chats, desk)],
			hooks: [
				hook(GenerationTask, {
					beforeRequest: async (_request, api, context) => {
						if ((await chatOf(api.conversationId)?.mayAsk(() => isAgy(api, context))) !== false) return undefined;
						return stopsItself(api, context);
					},
					beforeProviderRequest: async ({ payload }, api, context) => {
						const mark = (payload as { [TURN_MARK]?: unknown } | undefined)?.[TURN_MARK];
						if (typeof mark === "string") calls.set(mark, { id: api.conversationId, provider: (await isAgy(api, context)) ? (await api.agent(context)).model!.provider : "", context });
						return undefined;
					},
					onRunEnd: (end, { conversationId }) => chats.get(conversationId)?.runEnded(end.kind === "unanswered" && end.reason === "aborted"),
				}),
				hook(CompactionTask, {
					beforeCompact: async ({ reason, instructions }, api, context) => {
						const chat = chatOf(api.conversationId);
						// One nobody asked for would send AGY a prompt Tom didn't type.
						if (reason !== "manual" || chat === undefined) return (await isAgy(api, context)) ? { kind: "decline" } : undefined;
						// Look first: Tom can have picked another model since Roam's worker went down in the middle of it.
						const again = await chat.compactedBefore(api.taskId).catch((error: unknown) => {
							reportError("rbf.agy: looking for an earlier compaction", error, BACKGROUND_CONTEXT);
							return false;
						});
						if (!again && !(await isAgy(api, context))) return undefined;
						const provider = (await api.agent(context)).model!.provider;
						await chat.compact({ task: api.taskId, provider, instructions, signal: context.abortSignal!, context });
						// Roam takes an error, or no answer, as leave to ask AGY for a summary of Roam's copy.
						return stopsItself(api, context);
					},
				}),
			],
		}),
	]);
});

type Block = { type: "text"; text: string } | { type: "thinking"; thinking: string };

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
