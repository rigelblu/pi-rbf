// A throwaway Pi Roam with stand-in agents and made-up chats.
import assert from "node:assert/strict";
import { appendFile, cp, mkdir, mkdtemp, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type Context, type Ctx, MyMarks, type PiRoamPrincipal, Question, type SessionId, sessionOf, until, withTicks, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeThing, OneThing, setRowFacts, Things } from "@earendil-works/pi-roam/v1/server";
import { ReadAt, ROOT_MAIN, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { agentAsks, ids, owner, type TestServer, testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { type ChatFact, ChatFacts } from "../contract.ts";
import { type Change, type Fact, newFact } from "../rules.ts";
import { ChatStore } from "../store.ts";
import { SHORT, StandIn } from "./standin/contract.ts";

export { context };
export const HERE = dirname(fileURLToPath(import.meta.url));
export const PLUGIN = dirname(HERE);
export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Waits until `answer` gives something true, and answers that. */
export async function eventually<T>(what: string, answer: () => Promise<T> | T, ms = 15_000): Promise<NonNullable<T>> {
	const end = Date.now() + ms;
	for (;;) {
		const value = await answer();
		if (value) return value as NonNullable<T>;
		if (Date.now() > end) throw new Error(`waited ${ms} ms for ${what}`);
		await pause(50);
	}
}

/** Copies the plugin without its tests into a folder of its own, with `edit` over its files. */
export async function copyPlugin(edit: (file: string, text: string) => string = (_file, text) => text): Promise<string> {
	const to = join(await mkdtemp(join(tmpdir(), "plugin-")), "rbf-chat-list");
	await cp(PLUGIN, to, { recursive: true, filter: (from) => !from.startsWith(HERE) });
	for (const file of (await readdir(to)).filter((name) => /\.tsx?$|\.css$/.test(name))) {
		const text = await readFile(join(to, file), "utf8");
		const edited = edit(file, text);
		if (edited !== text) await writeFile(join(to, file), edited);
	}
	return to;
}

/** `text` with `from` replaced by `to`, which must be there once. */
export function swap(text: string, from: string, to: string): string {
	assert.equal(text.split(from).length, 2, `"${from}" is in the file once`);
	return text.replace(from, () => to);
}

export type TestChat = { readonly name: string; readonly session: SessionId; readonly workspace: WorkspaceId; readonly parent: WorkspaceId; readonly path: string };
export type World = Awaited<ReturnType<typeof startWorld>>;

/** A Pi Roam with the chat list, two projects, and its owner. */
export async function startWorld({ plugin: given, others = [] }: { readonly plugin?: string; readonly others?: readonly string[] } = {}) {
	const plugin = given ?? (await copyPlugin());
	const folder = join(await realpath(await mkdtemp(join(await realpath(homedir()), "shop-"))), "shop");
	await mkdir(folder);
	await writeFile(join(folder, "readme.md"), "# Shop\n");
	let server: TestServer = await testServer({ plugins: [join(HERE, "standin"), plugin, ...others] }, context);
	const asServer = <T>(act: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>) => server.host.root(act, context);
	const pi = await asServer(async (ctx) => (await thingsStore(server.host, ctx)).pi);
	const me = await owner(server, context);
	const by = { kind: "person", person: me.person } as const;
	const made = await asServer(async (ctx) => {
		const store = await thingsStore(server.host, ctx);
		const device = await until((await ctx.get(OneThing, { kind: ThisDevice.name })).thing, (thing) => thing !== "", within("This device", ctx));
		await eventually("the coding app", async () => {
			const opens = (await store.workspace(pi, ctx))?.opensWith;
			return opens?.kind === "app" && opens.app === "pi.coding.app";
		});
		const { thing: provider } = await makeThing(await ctx.get(Things, {}), StandIn, { workspace: pi, name: "Stand-in", input: {}, by }, ctx);
		const project = (name: string) => store.makeWorkspace({ kind: Project.name, workspace: pi, name, input: { folder }, by }, ctx);
		return { device, provider, shop: await project("Shop"), garden: await project("Garden") };
	});
	const input = { model: { provider: made.provider, model: SHORT.id, thinking: "off" }, location: { kind: "folder", location: { machine: made.device, folder } } };

	const asPerson = <T>(act: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>, who: { readonly person: string; readonly name: string } = me) =>
		server.host.root(act, context, { principal: { kind: "person", person: who.person, name: who.name, signIn: ids.signIn("test") } as never });
	const world = {
		get server() {
			return server;
		},
		get origin() {
			return `http://127.0.0.1:${server.port}`;
		},
		folder,
		me,
		pi,
		shop: made.shop,
		garden: made.garden,
		input,
		asServer,
		asPerson,
		chat: async (name: string, place: WorkspaceId = made.shop): Promise<TestChat> => {
			const workspace = await asServer(async (ctx) => (await thingsStore(server.host, ctx)).makeWorkspace({ kind: SessionWorkspace.name, workspace: place, name, input, by } as never, ctx));
			return { name, session: sessionOf(workspace), workspace, parent: place, path: place === pi ? `/w/${pi}/${workspace}` : `/w/${pi}/${place}/${workspace}` };
		},
		/** Sets what Roam's list says about a chat, as if its agent had done it. A restart reads the agents again. */
		says: ({ workspace }: TestChat, { attention = "none", touchedAt, answeredAt = 0, reason }: { readonly attention?: "none" | "working" | "failed"; readonly touchedAt?: number; readonly answeredAt?: number; readonly reason?: string }) =>
			asServer(async (ctx) => {
				const run = attention === "failed" ? "failed" : attention === "working" ? "busy" : "idle";
				const summary = { run, busy: attention === "working" ? 1 : 0, answeredAt, main: ROOT_MAIN, ...(reason === undefined ? {} : { reason }) };
				await setRowFacts(await ctx.get(Things, {}), SessionWorkspace, { row: workspace, attention, touchedAt: touchedAt ?? answeredAt, summary } as never, ctx);
			}),
		asks: ({ session }: TestChat, question: string) => agentAsks(server.host, session, Question, { input: { question, choices: ["Yes", "No"] }, why: "It can't go on" }, context),
		/** He has read the chat's answers up to `at`. */
		reads: ({ workspace }: TestChat, at: number) =>
			asPerson(async (ctx) => void (await (await ctx.get(MyMarks, {})).set({ workspace, row: workspace, mark: ReadAt.name, value: at }, ctx))),
		/** When the chat's agent last answered, by Roam's own list. */
		answered: ({ workspace }: TestChat) =>
			asServer(async (ctx) => {
				const [facts] = await (await ctx.get(Things, {})).factsOf({ rows: [workspace] }, ctx);
				return (facts?.summary as { readonly answeredAt?: number } | null)?.answeredAt ?? 0;
			}),
		/** Sends the chat's agent a message, and its stand-in does what test/standin/worker.ts says. */
		send: ({ session }: TestChat, text: string) =>
			asServer(async (ctx) => void (await (await ctx.get(SessionControl, { session })).send({ text, author: { kind: "plugin", plugin: "rbf.chat-list-standin" as never, name: "Test" }, requestId: crypto.randomUUID(), whenBusy: "steer" } as never, ctx))),
		change: (chats: TestChat | readonly TestChat[], change: Change) =>
			asPerson(async (ctx) => (await ctx.get(ChatFacts, {})).change({ sessions: [chats].flat().map(({ session }) => session), change: change as never }, ctx)),
		facts: () => asPerson(async (ctx) => readFacts(ctx)),
		nameOf: ({ workspace }: TestChat) => asPerson(async (ctx) => (await ctx.get(Workspace, { workspace })).info.value.name),
		/** Lets a chat's agent start chats in the project it's in. */
		lets: ({ session, parent }: TestChat) => asPerson(async (ctx) => void (await (await ctx.get(Workspace, { workspace: parent })).setRole!({ party: { kind: "agent", session }, role: "editor" }, ctx))),
		factOf: async ({ session }: TestChat): Promise<Fact | undefined> => (await world.facts()).get(session),
		/** Writes a chat's facts as if the server had: to make a day pass. */
		rewrite: (chat: TestChat, more: Partial<Fact>) =>
			asServer(async (ctx) => {
				const was = (await world.factOf(chat)) ?? newFact(chat.session);
				assert.deepEqual(await (await ctx.get(ChatStore, {})).settle({ changes: [{ was: was as ChatFact, now: { ...was, ...more } as ChatFact }] }, ctx), []);
			}),
		archive: ({ workspace, parent }: TestChat, archived: boolean) =>
			asPerson(async (ctx) => void (await withTicks(await ctx.get(Workspace, { workspace: parent }), "move")!.archiveWorkspace({ workspace, archived }, ctx))),
		move: ({ workspace, parent }: TestChat, to: WorkspaceId) => asPerson(async (ctx) => void (await withTicks(await ctx.get(Workspace, { workspace: parent }), "move")!.moveWorkspace({ workspace, to }, ctx))),
		remove: ({ workspace, parent }: TestChat) => asPerson(async (ctx) => void (await withTicks(await ctx.get(Workspace, { workspace: parent }), "move")!.removeWorkspace({ workspace }, ctx))),
		/** What Apply does in Roam's settings after one of our files has changed: our part starts again, under every open page. */
		startAgain: async (file: string) => {
			await appendFile(join(plugin, file), `\nexport const again${Date.now()} = true;\n`);
			await server.apply(context);
		},
		restart: async () => {
			server = await server.restart(context);
		},
		close: () => server.close(context),
		talks: undefined as TestChat | undefined,
		drawn: undefined as Readonly<Record<string, TestChat>> | undefined,
	};
	return world;
}

async function readFacts(ctx: Ctx<PiRoamPrincipal>): Promise<ReadonlyMap<string, ChatFact>> {
	const { facts } = await ctx.get(ChatFacts, {});
	const followed = await facts.watch(ctx as Context);
	const { rows } = followed.value;
	await followed.stop();
	return new Map(rows.map((fact) => [fact.session, fact]));
}
