import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pluginFile } from "@earendil-works/chord/plugins";
import { BACKGROUND_CONTEXT, contribute, defineFacet, invalid, type SessionId } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { admitOwner, ConfigFiles, configFile, Http, OneThing, PublicAddresses, ServerRuntime, Things, WorkerRunners } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { chatOf, keptTerminals } from "./chat.ts";
import { commands } from "./commands.ts";
import { Door, Newest, outie, Page, Store } from "./contract.ts";
import { Devices, FIRST, MANY, onOf, ROAM, SCHEME } from "./devices.ts";
import { messages } from "./messages.ts";
import { addresses, bodyOf, listen, postServer } from "./pages.ts";
import { pictures } from "./picture.ts";
import { savedInTurn, serveStore } from "./store.ts";

/** Keep the same as `CLEARED_NAME` in pane.py: the name of the page its `clear` writes. */
const CLEARED = /\/cleared-[0-9a-f-]{1,8}-\d{4}-\d{2}-\d{2}T\d{6}\.\d{3}Z\.html$/;
/** Where `roam-cmux` finds this Roam. Keep the same as `notes` there and `NOTES` in install.sh. */
const NOTES = join(homedir(), ".local/state/rbf-outie");
const QUIET = 4;
/** How long Roam's page has to say without a break that it's alive, before the posts in it count as well. It says so once a second. */
const WELL = 2000;
const BREAK = 1500;

const report = (error: unknown) => console.error(`rbf.outie: ${(error as Error)?.stack ?? error}`);

/** cmux's settings may hold comments, and a comma after the last entry. */
const loose = (text: string) =>
	JSON.parse(
		text
			.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "$1")
			.replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, "$1"),
	);

function outieName(): string {
	try {
		const { names = {} } = loose(readFileSync(join(homedir(), ".config/cmux/cmux.json"), "utf8")).agentPane ?? {};
		return [names.pi, names["*"]].find((each) => typeof each === "string" && each.trim() !== "") ?? "Outie";
	} catch {
		return "Outie";
	}
}

const BROWSER = `ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("https://example.com")).path.js`;
/** Opens a post in your own browser, by the browser's name. Without one, `open` goes by the kind of file, and would run a script or an app that an agent posted. */
function openInBrowser(url: string): void {
	execFile("/usr/bin/osascript", ["-l", "JavaScript", "-e", BROWSER], (error, app) => {
		if (error) return report(error);
		// Leave out the error's own words: they hold the whole command, and in it words that a post picks.
		execFile("/usr/bin/open", ["-a", app.trim(), url], (failed) => void (failed && report(new Error(`the browser didn't open: ${failed.code}`))));
	});
}

export default defineFacet((host, facet) => {
	facet.contribute(ConfigFiles, [Devices]);
	const at = addresses();
	serveStore(host);

	host.serve(Door, (_params, self) => {
		// Follow it live: Roam makes this Mac's own entry while it starts, maybe after this plugin.
		const device = self.get(OneThing, { kind: ThisDevice.name }).thing;
		const runtime = self.registry(ServerRuntime);
		const runners = self.registry(WorkerRunners);
		const machines = self.registry(MachineConnections);
		const store = self.get(Store, {});
		const newest = (session: SessionId) => store.post({ session }, BACKGROUND_CONTEXT);

		/** Chats deleted since Roam started. What an agent or a page asked a moment before may still come, and would give the chat a port or a row again. */
		const deleted = new Set<SessionId>();
		const refuse = (session: SessionId) => {
			if (deleted.has(session)) throw new Error("this chat is deleted");
		};
		const seen = pictures(() => pluginFile("picture"));
		const saves = savedInTurn((session, key, text) => store.clicked({ session, key, text }, BACKGROUND_CONTEXT), report);
		const pages = postServer({
			at,
			newest,
			saved: (session) => store.saved({ session }, BACKGROUND_CONTEXT),
			save: saves.save,
			saw: (session, sight) => void (deleted.has(session) || seen.saw(session, sight)),
			report,
		});
		self.on(self.follow(configFile(self, Devices).attach), ({ value }) => pages.devices(onOf(value)));
		const place = async (session: SessionId) => {
			refuse(session);
			return pages.place(session);
		};
		const answer = commands({
			newest,
			put: async (session, url) => {
				refuse(session);
				seen.close(session);
				await store.put({ session, url }, BACKGROUND_CONTEXT);
			},
			look: async (session, url) => {
				const port = await place(session);
				refuse(session);
				return seen.look(session, `http://127.0.0.1${at.of(port, session, url)}`);
			},
		});

		const terminals = () =>
			runtime.value.host.root(async (ctx) => {
				const things = await ctx.get(Things, {});
				const pi = await things.pi({}, ctx);
				const machine = await reachMachine(things, machines.value, pi, device.value, ctx);
				return (await machine?.terminals?.list(keptTerminals(pi))) ?? [];
			}, BACKGROUND_CONTEXT);

		self.open(
			async () => {
				// Give the agents a server and a key of their own: a page can read its own address, and could run commands with it.
				const key = randomBytes(18).toString("base64url");
				const state = { closing: false };
				const hear = async (req: IncomingMessage, res: ServerResponse) => {
					const send = (status: number, body = "") => void res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(body);
					if (state.closing || req.method !== "POST" || req.url !== `/${key}/`) return send(404);
					try {
						const { words, pids, here } = await bodyOf(req);
						const chat = await chatOf(pids, runners.value?.state() ?? {}, terminals);
						send(200, JSON.stringify(chat === undefined ? null : await answer(chat, words, here)));
					} catch (error) {
						if (!state.closing) report(error);
						send(500);
					}
				};
				const server = createServer((req, res) =>
					void hear(req, res).catch((error) => {
						report(error);
						res.destroy();
					}),
				);
				const { port, close } = listen(server);
				const note = join(NOTES, `${process.pid}.json`);
				try {
					const url = `http://127.0.0.1${await port}/${key}/`;
					mkdirSync(NOTES, { recursive: true, mode: 0o700 });
					writeFileSync(note, JSON.stringify({ pid: process.pid, url }), { mode: 0o600 });
				} catch (error) {
					close();
					throw error;
				}
				return { close, note, state };
			},
			async ({ close, note, state }) => {
				state.closing = true;
				rmSync(note, { force: true });
				seen.closeAll();
				close();
				pages.close();
				// Drop what's left: when Roam quits, the store has ended by now.
				saves.close();
			},
		);
		return {
			place: ({ session }) => place(session),
			forget: async ({ session }) => {
				deleted.add(session);
				pages.forget(session);
				seen.forget(session);
				return null;
			},
			machine: self.derive([device], ([id]) => (id as unknown as MachineId | undefined) ?? null),
		};
	});

	host.serve(
		Newest,
		({ session }, _principal, _admitted, self) => {
			const door = self.get(Door, {});
			const store = self.get(Store, {});
			const base = self.writable("");
			const row = self.liveQuery(store.posts.of, { session }, { first: 1 });
			const seen = self.liveQuery(store.seen.of, { session }, { first: 1 });
			const devices = self.follow(configFile(self, Devices).attach);
			// Give a chat a port only once it has a post. If it has one, do that before the page's first look: it asks only then about a post that stopped Roam.
			const serve = async () => base.set(await door.place({ session }, BACKGROUND_CONTEXT));
			self.open(
				async () => {
					if ((await store.post({ session }, BACKGROUND_CONTEXT)) !== null) await serve();
				},
				async () => {},
			);
			self.on(row, async ({ value: { rows } }) => {
				if (rows.length > 0 && base.value === "") await serve();
			});
			return {
				name: self.derive([door.machine, row], () => outieName()),
				machine: self.derive([door.machine], ([id]) => id),
				post: self.derive([row, base], ([{ rows }, base]) => {
					const [post] = rows;
					if (post === undefined || base === "") return null;
					return { n: post.n, src: at.of(base, session, post.url), cleared: CLEARED.test(post.url), stuck: post.stuck };
				}),
				away: self.derive([devices], ([state]) => (onOf(state) === null ? 0 : FIRST)),
				seen: self.derive([seen], ([{ rows }]) => rows[0]?.n ?? 0),
				// Answer with this Mac's clock: a chat's mark goes by the time of its answers.
				saw: async ({ n }, ctx) => {
					await store.saw({ session, n }, ctx);
					return Date.now();
				},
				// Open it from the server: in the Mac app a page's own window.open does nothing.
				browse: async ({ at: shown }, ctx) => {
					const url = at.source(session, shown) ?? (await store.post({ session }, ctx))?.url;
					if (url === undefined) return null;
					const there = !url.startsWith("file:") || (await stat(new URL(url)).catch(() => undefined))?.isFile();
					if (!there) throw invalid("args", "rbf.outie: no such file", { message: messages.message("gone") });
					openInBrowser(url);
					return null;
				},
			};
		},
		{ admit: admitOwner },
	);

	host.serve(
		Page,
		(_page, _principal, _admitted, self) => {
			const store = self.get(Store, {});
			type Held = { readonly session: SessionId; readonly n: number; readonly since: number; well: boolean };
			let posts: readonly Held[] = [];
			let quiet = 0;
			let last = -Infinity;
			let unbroken = 0;
			let seen = true;
			const mark = (these: readonly Held[], stuck: boolean) => {
				for (const { session, n } of these) void store.stuck({ session, n, stuck }, BACKGROUND_CONTEXT).catch(report);
			};
			self.open(
				async () =>
					setInterval(() => {
						if (!seen || ++quiet !== QUIET) return;
						for (const each of posts) each.well = false;
						mark(posts, true);
					}, 1000),
				async (every) => clearInterval(every),
			);
			return {
				alive: async (now) => {
					const at = performance.now();
					posts = now.posts.map(({ session, n }) => posts.find((each) => each.session === session && each.n === n) ?? { session, n, since: at, well: false });
					if (at - last >= BREAK) unbroken = at;
					last = at;
					const well = posts.filter((each) => !each.well && at - Math.max(each.since, unbroken) >= WELL);
					for (const each of well) each.well = true;
					mark(well, false);
					seen = now.seen;
					quiet = 0;
					return null;
				},
			};
		},
		{ admit: admitOwner },
	);

	contribute(host, outie.id("outie"), (self) => {
		// Open the door now, before any chat's page: an agent may post with none there.
		self.get(Door, {});
		self.contribute(SessionRemoved, async (session, ctx) => {
			const [door, store] = [await ctx.get(Door, {}), await ctx.get(Store, {})];
			// Forget it at the door first: from then on nothing writes the chat a new row.
			await door.forget({ session }, ctx);
			await store.forget({ session }, ctx);
		});
		const devices = self.follow(configFile(self, Devices).attach);
		self.contribute(
			Http,
			self.derive([devices], ([state]) => {
				const on = onOf(state);
				const posts = on === null ? [] : Array.from({ length: MANY }, (_, nth) => `${SCHEME}://${on.host}:${FIRST + nth}`);
				return {
					hosts: on === null ? [] : [`${on.host}:${ROAM}`],
					csp: { "frame-src": ["'self'", "http://localhost:*", "http://127.0.0.1:*", ...posts] },
				};
			}),
		);
		// *Sign in another device* makes its link there.
		self.contribute(PublicAddresses, self.derive([devices], ([state]) => {
			const on = onOf(state);
			return on === null ? null : { kind: "host" as const, origin: `${SCHEME}://${on.host}:${ROAM}` };
		}));
	});
});
