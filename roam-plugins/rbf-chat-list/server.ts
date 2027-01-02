// Serves what Tom does with his chats, and does what needs no window: wakes one, closes a quiet one, notes when one broke.
import { allow, type Context, constant, contribute, defineFacet, deny, epochNow, type Host, type ListOf, NO_TIME, PI_WORKSPACE, type PiRoamPrincipal, type Reference, RequestInbox, SelectionList, type SessionId, type Watchable } from "@earendil-works/pi-roam/v1";
import { admitOwner, ServerRuntime, serveSelections, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { AgentThread, AllChats, type ChatFact, ChatFacts } from "./contract.ts";
import { servePlaces } from "./place.ts";
import { chatList, NEW_CHAT } from "./plugin.ts";
import { type Asks, readAsks, rowOf } from "./roam.ts";
import { type Fact, type Facts, factOf, type Seen, settled } from "./rules.ts";
import { ChatStore, serveStore, ZONE } from "./store.ts";

/** It also looks after every change, and when the next chat is due. */
const LOOK_MS = 60_000;

export default defineFacet((host) => {
	serveSelections(host, [AllChats]);
	serveStore(host);
	servePlaces(host);

	host.serve(
		ChatFacts,
		(_params, _principal, _admitted, self) => {
			const store = self.get(ChatStore, {});
			return {
				facts: self.list("facts", [[store.facts.all, {}]]).value,
				startedAt: self.derive([self.liveQuery(store.started.one, {}, { first: 1 })], ([{ rows }]) => rows[0]?.startedAt ?? NO_TIME),
				zone: constant(ZONE),
				change: (args, ctx) => store.change(args, ctx),
				undo: (args, ctx) => store.undo(args, ctx),
			};
		},
		// The list is one for the whole Pi and holds every chat, also those someone invited may not see.
		{ admit: admitOwner },
	);

	host.serve(
		AgentThread,
		(_params, _principal, { session }, self) => {
			const store = self.get(ChatStore, {});
			return {
				attach: async ({ child }, ctx) => {
					await store.change({ sessions: [child], change: { kind: "started-by", parent: session } }, ctx);
					return null;
				},
			};
		},
		{ admit: (_params, principal) => constant(principal.kind === "worker" ? allow({ session: principal.session }) : deny("rbf.chat-list: only a chat's own program says what it started")) },
	);

	contribute(host, chatList.id("forget"), (self) => {
		const store = self.get(ChatStore, {});
		self.contribute(SessionRemoved, async (session, ctx) => void (await store.forget({ session }, ctx)));
	});

	contribute(host, chatList.id("watch"), (self) => {
		const store = self.get(ChatStore, {});
		const runtime = self.registry(ServerRuntime);
		const facts = self.list("facts", [[store.facts.all, {}]]).value;
		// A watch that fails starts again after Roam's own pause, as if the server had just started.
		self.onLive((ctx) => watchChats(runtime.value.host, store, facts, ctx));
	});
});

type Store = Reference<typeof ChatStore>;

/** Follows every chat with the eyes of the Pi's owner: the server itself has no read marks. Ends only by an error or `ctx`'s abort. */
async function watchChats(host: Host<PiRoamPrincipal>, store: Store, facts: Watchable<ListOf<ChatFact>>, ctx: Context): Promise<void> {
	const startedAt = await store.begin({}, ctx);
	const owner = await host.root(async (root) => (await root.get(Things, {})).owner({}, root), ctx);
	await host.root(
		async (root) => {
			const { list, more } = await root.get(SelectionList, { screen: chatList.id("watch"), selection: AllChats.name, workspace: PI_WORKSPACE });
			const inbox = await root.get(RequestInbox, {});
			const bell = new Bell(root.abortSignal);
			let asks: Asks | undefined;
			let changes = 0;
			let failure: { readonly error: unknown } | undefined;
			const ring = async (call: { readonly kind: string; readonly error?: unknown }) => {
				if (call.kind === "failed") failure = { error: call.error };
				bell.ring();
			};
			const [chats, ours, questions] = [await list.watch(root), await facts.watch(root), await inbox.revision.watch(root)];
			chats.start(ring);
			ours.start(ring);
			questions.start(async (call) => {
				asks = undefined;
				changes++;
				await ring(call);
			});
			// Else it would go on with the rows it has, and see nothing new.
			for (const { closed } of [chats, ours, questions]) void closed.then(() => ring({ kind: "failed", error: new Error("rbf.chat-list: Roam ended a list the watch follows") }));

			let before: ReadonlyMap<string, Seen> = new Map();
			while (root.abortSignal?.aborted !== true) {
				if (failure !== undefined) throw failure.error;
				// A chat that isn't in yet would look like one that's gone. The list may have started over while the questions were read.
				while (list.value.moreAfter || asks === undefined) {
					if (list.value.moreAfter) {
						await more(root);
						continue;
					}
					const at = changes;
					const read = await readAsks((args, context) => inbox.actionablePage(args, context), root);
					if (at === changes) asks = read;
				}
				const now = epochNow();
				const rows = list.value.rows.map((row) => rowOf(row, asks!));
				const known = new Map(facts.value.rows.map((fact) => [fact.session, fact]));
				const { changed, nextAt } = settled(rows, known, before, now, startedAt, NEW_CHAT);
				const moved = await settle(store, known, changed, root);
				const last = before;
				// Tom changed one meanwhile: what happened in it still has to be noted, so it isn't seen yet.
				before = new Map(rows.flatMap(({ session, attention, answeredAt }) => {
					const seen = moved.has(session) ? last.get(session) : { attention, answeredAt };
					return seen === undefined ? [] : [[session, seen]];
				}));
				await bell.wait(moved.size > 0 ? 0 : nextAt > 0 ? Math.min(LOOK_MS, Math.max(0, nextAt - epochNow())) : LOOK_MS);
			}
		},
		ctx,
		{ principal: { kind: "person", person: owner, name: "Owner" } },
	);
}

/** Writes what changed by itself, and answers the chats Tom changed meanwhile. When one can't be written, the others still are. Then it fails, and Roam pauses, longer each time, before the watch starts again. */
async function settle(store: Store, known: Facts, changed: readonly Fact[], ctx: Context): Promise<ReadonlySet<string>> {
	const write = (facts: readonly Fact[]) => store.settle({ changes: facts.map((fact) => ({ was: factOf(known, fact.session) as ChatFact, now: fact as ChatFact })) }, ctx);
	if (changed.length === 0) return new Set();
	try {
		return new Set(await write(changed));
	} catch (error) {
		let failure = error;
		for (const fact of changed.length > 1 ? changed : []) {
			if (ctx.abortSignal?.aborted === true) break;
			await write([fact]).catch((cause: unknown) => {
				failure = new Error(`rbf.chat-list: ${fact.session} can't be written`, { cause });
			});
		}
		throw failure;
	}
}

/** Waits for a time or a ring, whichever comes first. A ring nobody waited for isn't lost. */
class Bell {
	#rung = false;
	#wake: (() => void) | undefined;

	constructor(signal: AbortSignal | undefined) {
		signal?.addEventListener("abort", () => this.ring(), { once: true });
	}

	ring(): void {
		this.#rung = true;
		this.#wake?.();
	}

	async wait(ms: number): Promise<void> {
		if (!this.#rung) {
			await new Promise<void>((resolve) => {
				const timer = setTimeout(resolve, ms);
				this.#wake = () => {
					clearTimeout(timer);
					resolve();
				};
			});
		}
		this.#wake = undefined;
		this.#rung = false;
	}
}
