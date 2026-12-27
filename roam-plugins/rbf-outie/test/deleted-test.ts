import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { createServer } from "node:http";
import { type AddressInfo, connect, Server as Listener } from "node:net";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { Door, Store } from "../contract.ts";
import { listen } from "../pages.ts";
import { programs } from "./helpers-b.ts";
import { assert, type Edit, eventually, FRAME, goTo, inBoth, pane, pause, post, scenario, shows, type Session } from "./outie.ts";

/** Saves 50 times a second, and once more as it goes: as a post does that you scroll while its chat goes. */
const BUSY = `<p>Busy.</p><script>const root = location.pathname.split("/").slice(0, 2).join("/") + "/"; let n = 0;
const save = () => fetch(root + "!clicks", { method: "POST", keepalive: true, body: JSON.stringify(["cm126.toc.me.busy", String(++n)]) }).catch(() => {});
setInterval(save, 20); addEventListener("pagehide", save);</script>`;

/** What the plugin's store holds of this chat: its row in `posts`, and its rows in `clicks`. */
const rows = (s: Session): Promise<{ post: number | null; clicks: number }> =>
	s.roam.server.host.root(async (ctx) => {
		const store = await ctx.get(Store, {});
		const post = await store.post({ session: s.id }, ctx);
		return { post: post?.n ?? null, clicks: (JSON.parse(await store.saved({ session: s.id }, ctx)) as unknown[]).length };
	}, BACKGROUND_CONTEXT);
const answers = (port: number, at = "127.0.0.1") =>
	new Promise<boolean>((done) => {
		const line = connect(port, at, () => (line.destroy(), done(true))).on("error", () => done(false));
	});
/** The ports this process listens at, Roam's and the plugin's. */
const ports = () => spawnSync("/usr/sbin/lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-a", "-p", String(process.pid)], { encoding: "utf8" }).stdout.split("\n").slice(1).filter(Boolean).length;
const pages = () => readdirSync(join(process.env.CM126_DIR!, "pages")).filter((name) => name.endsWith(".html"));

/** Closes a chat's web server at each moment of its start: also while it looks for another port, as the first one is taken. */
async function closedAsItStarts(): Promise<void> {
	const another = createServer().listen(0, "::1");
	await new Promise((up) => another.once("listening", up));
	const taken = (another.address() as AddressInfo).port;
	const open = ports();
	for (const first of [0, taken]) {
		for (let moment = 0; moment < 30; moment++) {
			const server = createServer();
			const own = server.listen.bind(server) as (port: number, ...more: unknown[]) => typeof server;
			let tries = 0;
			server.listen = ((port: number, ...more: unknown[]) => own(tries++ === 0 ? first : port, ...more)) as typeof server.listen;
			const { port, close } = listen(server);
			let up = false;
			const said = port.then(() => (up = true, "up"), () => "closed");
			for (let i = 0; i < moment; i++) await new Promise((next) => setImmediate(next));
			const was = up ? "up" : "closed";
			close();
			assert.equal(await Promise.race([said, pause(1000)]), was, `closed ${moment} moments after its start, whoever waits for it hears so`);
		}
	}
	for (let steps = 0; steps < 6; steps++) {
		const server = createServer();
		const { port, close } = listen(server);
		server.once("listening", async () => {
			for (let i = 0; i < steps; i++) await null;
			close();
		});
		await assert.rejects(port, { name: "AbortError" }, `closed ${steps} steps after 127.0.0.1 is up: whoever waits hears that it was closed, and not that something broke`);
	}
	await pause(300);
	assert.equal(ports(), open, "and no port stays open");
	another.close();
}

/** Plays a Mac on which `::1` answers with `code`, and closes the server right before `listen` hears that, or right after. Without a code, `::1` is up. */
async function closedAsTheSecondComes(): Promise<void> {
	const own = Listener.prototype.listen as (...all: unknown[]) => Listener;
	const open = ports();
	const at = async (code: string | undefined, closes?: "before" | "after") => {
		const server = createServer();
		let tries = 0;
		let held: ReturnType<typeof listen> | undefined;
		Listener.prototype.listen = function (this: Listener, ...all: unknown[]) {
			if (all[1] !== "::1") return own.apply(this, all);
			tries++;
			const comes = code === undefined ? "listening" : "error";
			if (closes === "before") this.prependOnceListener(comes, () => held!.close());
			if (closes === "after") queueMicrotask(() => this.once(comes, () => held!.close())); // by then `listen` waits for it
			if (code === undefined) return own.apply(this, all);
			setImmediate(() => this.emit("error", Object.assign(new Error(code), { code })));
			return this;
		} as typeof own;
		try {
			held = listen(server);
			const said = await Promise.race([held.port.then(() => "up", () => "closed"), pause(3000)]);
			return { said, tries, errors: server.listenerCount("error"), listening: server.listening, close: held.close };
		} finally {
			Listener.prototype.listen = own as typeof Listener.prototype.listen;
		}
	};
	for (const code of [undefined, "EADDRNOTAVAIL", "EAFNOSUPPORT", "EADDRINUSE", "EMFILE"]) {
		for (const closes of ["before", "after"] as const) {
			const { said, listening } = await at(code, closes);
			assert.deepEqual([said, listening], ["closed", false], `closed right ${closes} ::1 says ${code ?? "it's up"}: nobody gets its port`);
		}
	}
	const without = await at("EADDRNOTAVAIL");
	assert.deepEqual([without.said, without.listening], ["up", true], "without ::1 it serves at 127.0.0.1 alone");
	without.close();
	const taken = await at("EADDRINUSE");
	assert.deepEqual([taken.said, taken.tries, taken.errors, taken.listening], ["closed", 10, 1, false], "each number taken at ::1: ten tries, one listener for errors, and then it gives up");
	const twice = createServer().listen(0, "127.0.0.1");
	await new Promise((up) => twice.once("listening", up));
	await assert.rejects(listen(twice).port, { code: "ERR_SERVER_ALREADY_LISTEN" }, "a start that fails at once is heard: a promise that nobody waits for would end Roam's server, and here this test");
	await pause(300);
	assert.equal(ports(), open, "and no port stays open");
}

scenario("17 deleted", async (t) => {
	await closedAsItStarts();
	await closedAsTheSecondComes();
	await inBoth(t, async ({ w, engine, roam, s: gone, saw }) => {
		const [stays, shelf] = [await roam.session(), await roam.session()];
		const open = ports();
		for (const s of [stays, shelf]) {
			await goTo(w, s);
			await pause(500);
		}
		assert.equal(ports(), open, `${engine}: a chat with no post has no port of its own`);
		for (const s of [stays, shelf, gone]) {
			await goTo(w, s);
			await post(s, { body: BUSY });
			await post(s, { body: BUSY });
			await shows(w, 2);
			await pause(1200); // long enough for its saves to be written
		}
		const kept = { stays: await rows(stays), shelf: await rows(shelf) };
		const before = await rows(gone);
		assert.ok(before.post === 2 && before.clicks > 0 && kept.stays.post === 2 && kept.stays.clicks > 0 && kept.shelf.post === 2 && kept.shelf.clicks > 0, `each chat has its rows: ${JSON.stringify([before, kept])}`);
		const files = pages();
		const port = Number(new URL(await w.evaluate<string>(`${FRAME}.src`)).port);
		assert.ok(await answers(port), "the chat's posts are served");

		await shelf.archive();
		await gone.delete();
		const from = Date.now();
		let now = await rows(gone);
		while ((now.post !== null || now.clicks > 0) && Date.now() - from < 2000) {
			await pause(100);
			now = await rows(gone);
		}
		saw("the deleted chat's rows", `${JSON.stringify(now)} after ${Date.now() - from} ms`);
		assert.deepEqual(now, { post: null, clicks: 0 }, `${engine}: within 2 s the store holds no row of the deleted chat`);
		assert.deepEqual([await answers(port), await answers(port, "::1")], [false, false], `${engine}: and its posts are served no more`);
		const late = roam.server.host.root(async (ctx) => (await ctx.get(Door, {})).place({ session: gone.id }, ctx), BACKGROUND_CONTEXT);
		await assert.rejects(late, /deleted/, `${engine}: what was asked a moment before gives it no port again`);
		await pause(8000); // what's tested is that none comes back
		assert.deepEqual(await rows(gone), { post: null, clicks: 0 }, `${engine}: and 8 s later still none`);
		assert.equal(ports(), open + 4, `${engine}: of the three chats' ports, at two addresses each, the deleted one's stay closed`);
		assert.deepEqual({ stays: await rows(stays), shelf: await rows(shelf) }, kept, `${engine}: another chat keeps all its rows, and so does an archived one`);
		assert.deepEqual(pages().filter((name) => files.includes(name)), files, `${engine}: the deleted chat's pages are still in the posts folder`);
		assert.ok(files.length >= 6);
	});
	// An agent asks about its outie, and the chat goes while the answer waits for the chat's port.
	const hold: { until?: Promise<unknown>; held?: number } = ((globalThis as { rbfHold?: object }).rbfHold = {});
	const holds: Edit = ["server.ts", "return pages.place(session);", `const port = await pages.place(session);
			const hold = (globalThis as any).rbfHold;
			if (hold.until) await (hold.held = (hold.held ?? 0) + 1, hold.until);
			return port;`];
	await inBoth(t, async ({ w, s }) => {
		await post(s);
		await shows(w, 1);
		let go = () => {};
		hold.until = new Promise<void>((on) => void (go = on));
		void pane(s, ["check"]).catch(() => {}); // it never ends: its chat goes
		try {
			await eventually("the answer waits for the port", () => hold.held, Boolean);
			await s.delete();
			await eventually("the chat's rows are gone", () => rows(s), ({ post }) => post === null);
			assert.deepEqual(programs(), [], "no picture was started so far");
		} finally {
			go();
		}
		await pause(1500);
		assert.deepEqual(programs(), [], "a chat that's deleted by then gets no picture");
	}, { edits: [holds], engines: ["Chrome"] });
});
