// What he does to a chat: in our table through `ChatFacts`, in Roam with his own rights.
import { type Context, type Ctx, type Host, MyMarks, PI_WORKSPACE, type PiRoamPrincipal, type SessionId, ThingsList, until, withTicks, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { AgentKind, ReadAt, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { slotOf, useAction, useHost, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useRef, useState } from "react";
import { type Chats, Made, useLost, useMyself } from "./chats.ts";
import type { Was } from "./contract.ts";
import { unsentWords } from "./drafts.ts";
import { messages, NEW_CHAT } from "./plugin.ts";
import { type Change, type Chat, EMPTY_REUSE_MS, inside, isUnsent, unreadSinceOf } from "./rules.ts";

/** What went wrong, and the chat it stands under ("": on top of the list). */
export type Refusal = { readonly session: string; readonly text: string };

export type Acts = {
	readonly refusal: Refusal | undefined;
	readonly pending: boolean;
	change(session: string, change: Change): Promise<boolean>;
	undo(): Promise<void>;
	read(session: string): Promise<void>;
	unread(session: string): Promise<void>;
	/** What the page notices by itself. It says nothing when that fails, and leaves what he reads in red alone. */
	note(session: string, change: Change): Promise<void>;
	/** Answers which of the chat and its threads went. */
	archive(chat: Chat): Promise<readonly string[]>;
	bringBack(chat: Chat): Promise<boolean>;
	rename(session: string, name: string): Promise<boolean>;
	remove(session: string, ctx: Context): Promise<unknown>;
	/** A new chat right below Pi, or a thread of `under`: the empty one from before, if there is one. Answers its workspace. */
	make(under: string): Promise<string | undefined>;
};

type Root = Ctx<PiRoamPrincipal>;

/** A chat's threads before the chat itself, so none is ever left without it. */
const threadsFirst = (chat: Chat): readonly Chat[] => [...chat.threads.flatMap(threadsFirst), chat];

/** More than he leaves empty in the 12 hours one can be opened again. */
const MADE_MAX = 30;
const UNDOABLE: ReadonlySet<Change["kind"]> = new Set(["status", "sleep", "pin", "unpin"]);

export function useActs(chats: Chats): Acts {
	const host = useHost() as Host<PiRoamPrincipal>;
	const lost = useLost();
	const { t } = useMessages(messages);
	const { overlap } = useAction(chats.held);
	// Of its own, or a call the page makes by itself would stop him from archiving, and say nothing.
	const { run, pending } = useAction(chats.held);
	const [refusal, setRefusal] = useState<Refusal>();
	const undoable = useRef<{ readonly session: string; readonly was: readonly Was[] }[]>([]);
	const person = useMyself();
	// `change` and the others stay the same functions while the chats change, so what depends on them doesn't run again. They read what's there when they run.
	const now = useRef({ chats, lost, t, person });
	now.current = { chats, lost, t, person };

	const acts = useMemo(() => {
		/** Runs one act for `session`. Offline, Roam would hold the call back and say nothing. */
		const attempt = async <T>(session: string, call: (ctx: Context) => Promise<T>, words?: () => string, once = false): Promise<{ readonly value: T } | undefined> => {
			const { lost, t } = now.current;
			setRefusal(undefined);
			if (lost) {
				setRefusal({ session, text: t("notSavedOffline") });
				return undefined;
			}
			const result = await (once ? run : overlap)(call);
			if (result.kind === "done") return { value: result.value };
			if (result.kind === "failed") setRefusal({ session, text: words?.() ?? ((now.current.chats.held !== undefined && result.error) || t("notSaved")) });
			return undefined;
		};
		const asHim = <T>(act: (root: Root) => Promise<T>) => (ctx: Context) => host.root(act, ctx);
		const facts = () => {
			const { held } = now.current.chats;
			if (held === undefined) throw new Error("rbf.chat-list: the chats' facts aren't held");
			return held.plain;
		};
		const send = (sessions: readonly string[], change: Change, ctx: Context) => facts().change({ sessions: [...sessions] as SessionId[], change: change as never }, ctx);

		const change = async (session: string, change: Change): Promise<boolean> => {
			const done = await attempt(session, (ctx) => send([session], change, ctx));
			if (done !== undefined && done.value.length > 0 && UNDOABLE.has(change.kind)) undoable.current.push({ session, was: done.value });
			return done !== undefined;
		};
		const nameOf = (session: string) => now.current.chats.rows.get(session)?.name ?? "";
		const parentOf = (session: string) => {
			const parent = now.current.chats.parents.get(session);
			if (parent === undefined) throw new Error(`rbf.chat-list: Roam doesn't list ${session}`);
			return parent;
		};
		const archiveOne = async (root: Root, session: string, archived: boolean) => {
			const move = withTicks(await root.get(Workspace, { workspace: parentOf(session) }), "move");
			if (move === undefined) throw new Error(`rbf.chat-list: no right to archive ${session}`);
			await move.archiveWorkspace({ workspace: session as WorkspaceId, archived }, root);
		};

		return {
			change,
			note: async (session: string, change: Change) => void (await overlap((ctx) => send([session], change, ctx))),
			undo: async () => {
				const last = undoable.current.pop();
				if (last === undefined) return;
				const done = await attempt(last.session, (ctx) => facts().undo({ was: [...last.was] }, ctx));
				if (done === undefined) undoable.current.push(last);
			},
			read: async (session: string) => {
				const row = now.current.chats.rows.get(session);
				await attempt(session, async (ctx) => {
					await send([session], { kind: "read" }, ctx);
					if (row === undefined || row.answeredAt <= (row.readAt ?? 0)) return;
					const workspace = session as WorkspaceId;
					await asHim(async (root) => (await root.get(MyMarks, {})).set({ workspace, row: workspace, mark: ReadAt.name, value: row.answeredAt }, root))(ctx);
				});
			},
			unread: async (session: string) => {
				const row = now.current.chats.rows.get(session);
				if (row !== undefined) await change(session, { kind: "unread", since: unreadSinceOf(row) });
			},
			archive: async (chat: Chat) => {
				const all = threadsFirst(chat).map(({ row }) => row.session);
				const top = chat.row.session;
				const gone: string[] = [];
				let at = top;
				await attempt(
					top,
					asHim(async (root) => {
						const was = await send(all, { kind: "archived", with: top }, root);
						try {
							for (const session of all) {
								at = session;
								await archiveOne(root, session, true);
								gone.push(session);
							}
						} catch (error) {
							const left = all.filter((session) => !gone.includes(session));
							await facts().undo({ was: was.filter(({ session }) => left.includes(session)) }, root);
							await send(left, { kind: "not-archived" }, root);
							throw error;
						}
					}),
					() => now.current.t("notArchived", nameOf(at)),
					true,
				);
				// ⌘Z leaves alone what's in the archive: it would pin a chat there again.
				undoable.current = undoable.current.map(({ session, was }) => ({ session, was: was.filter((one) => !gone.includes(one.session)) })).filter(({ was }) => was.length > 0);
				return gone;
			},
			bringBack: async (chat: Chat) => {
				const top = chat.row.session;
				const { facts: known, rows } = now.current.chats;
				const along = [...known.values()].filter(({ archivedWith, session }) => archivedWith === top && (rows.get(session)?.archivedAt ?? 0) > 0);
				let at = top;
				const done = await attempt(
					top,
					asHim(async (root) => {
						for (const session of [top, ...along.map((fact) => fact.session)]) {
							at = session;
							// First, or the server sees a quiet new chat and closes it before this is in.
							await send([session], { kind: "brought-back" }, root);
							try {
								await archiveOne(root, session, false);
							} catch (error) {
								await send([session], { kind: "archived", with: top }, root);
								throw error;
							}
						}
					}),
					() => now.current.t("notBroughtBack", nameOf(at)),
					true,
				);
				return done !== undefined;
			},
			rename: async (session: string, name: string) => {
				const done = await attempt(
					session,
					asHim(async (root) => {
						const rename = withTicks(await root.get(Workspace, { workspace: session as WorkspaceId }), "rename");
						if (rename === undefined) throw new Error(`rbf.chat-list: no right to rename ${session}`);
						await rename.setName({ name }, root);
					}),
				);
				return done !== undefined;
			},
			remove: (session: string, ctx: Context) =>
				asHim(async (root) => {
					const move = withTicks(await root.get(Workspace, { workspace: parentOf(session) }), "move");
					if (move === undefined) throw new Error(`rbf.chat-list: no right to delete ${session}`);
					await move.removeWorkspace({ workspace: session as WorkspaceId }, root);
				})(ctx),
			make: async (under: string) => {
				const { rows, facts: known } = now.current.chats;
				const words = unsentWords(now.current.person);
				const made = slotOf(host, Made);
				for (const row of rows.values()) {
					const fact = known.get(row.session);
					if (made.read().includes(row.session) && fact?.parent === under && fact.madeEmpty && row.archivedAt === 0 && Date.now() - row.madeAt < EMPTY_REUSE_MS && !words.has(row.session) && isUnsent(row, known, NEW_CHAT)) return row.session;
				}
				const done = await attempt(
					under,
					asHim(async (root) => {
						// Without our table it would be a chat like any other, and no thread.
						if (under !== "") facts();
						const place = under === "" ? PI_WORKSPACE : parentOf(under);
						const make = withTicks(await root.get(Workspace, { workspace: place }), "make");
						if (make === undefined) throw new Error("rbf.chat-list: no right to make a chat here");
						const location = under === "" ? undefined : await locationOf(root, under as WorkspaceId);
						const { workspace } = await make.makeWorkspace({ kind: SessionWorkspace.name, name: NEW_CHAT, input: { nameFromFirstMessage: true, ...(location === undefined ? {} : { location }) } }, root);
						if (now.current.chats.held !== undefined) await send([workspace], { kind: "made", parent: under }, root);
						return workspace as string;
					}),
					undefined,
					true,
				);
				if (done !== undefined) made.set([done.value, ...made.read()].slice(0, MADE_MAX));
				return done?.value;
			},
		};
	}, [host, overlap, run]);

	return useMemo(() => ({ ...acts, refusal, pending }), [acts, refusal, pending]);
}

/** The folder a chat works in, as a new chat's start. */
async function locationOf(root: Root, workspace: WorkspaceId) {
	const { list } = await root.get(ThingsList, { workspace, kind: AgentKind.name, from: "here" });
	const followed = await list.watch(root);
	const thing = followed.value.rows[0]?.thing;
	await followed.stop();
	if (thing === undefined) return undefined;
	const agent = await root.get(AgentKind.contract, { workspace, thing: thing as never });
	const location = await until(agent.location, () => true, root);
	return location === null ? undefined : { kind: "folder" as const, location };
}
