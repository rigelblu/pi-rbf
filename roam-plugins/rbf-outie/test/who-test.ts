// Who can open a post on another device, and what turning them on and off does.
import { rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { MySignIns } from "@earendil-works/pi-roam/v1/sign-in";
import { ANN, ask, device, elsewhere, FAR, FILE, FIRST, HTTP, LISTEN, ME, Network, PICTURES, ROAM, srcOf, statusOf, toPost, turnOn, write } from "./network.ts";
import { assert, type Edit, eventually, fresh, goTo, pause, post, scenario, SHOWN, showPage } from "./outie.ts";

/** Roam's live connection, with this sign-in. */
const live = (headers: Readonly<Record<string, string>>, token: string) =>
	new Promise<number | string>((done) => {
		const asked = http.request({ host: "127.0.0.1", port: LISTEN, path: "/chord", headers: { host: `${FAR}:${ROAM}`, origin: `https://${FAR}:${ROAM}`, connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", "sec-websocket-protocol": `pi-roam, pi.token.${token}`, ...headers } });
		asked.on("upgrade", (got, socket) => (socket.destroy(), done(got.statusCode!))).on("response", (got) => (got.resume(), done(got.statusCode!))).on("error", () => done("refused"));
		asked.end();
	});

/** One line for each request: what it is, and what each of the lock's rules answers it. */
const EXPECTED: Readonly<Record<string, number | string>> = {
	"the owner, asked by Roam's page": 200,
	"1 someone else": 403,
	"1 the owner's name with letters before it": 403,
	"1 the owner's name with letters after it": 403,
	"1 the owner's name in capitals": 403,
	"1 nobody's name": 403,
	"1 Roam's own page, for someone else": 403,
	"1 Roam's live connection, for someone else": "refused",
	"Roam's own page, for the owner": 200,
	"Roam's live connection, for the owner": 101,
	"2 no key": 404,
	"2 a made-up key": 404,
	"3 another name of this Mac": 404,
	"3 a port past the ten": 404,
	"4 a post at the pictures' address": 404,
	"4 a picture there": 200,
	"4 a picture there, for someone else": 403,
	"5 a click from the post": 204,
	"5 a click from another post's address": 403,
	"5 a click from someone else": 403,
	"5 something sent to a file": 404,
	"6 the post as data": 403,
	"6 the post as a script that stays": 403,
	"6 by one that doesn't say": 403,
	"7 in a tab of its own": 403,
	"8 by another post's address": 403,
	"8 by a website": 403,
	"8 by an app on this Mac": 403,
	"9 a link in the folder that leads out of it": 404,
	"9 a file one folder up": 404,
	"a page inside the post": 200,
	"a page inside the post, for someone else": 403,
};

const rules = async (t: Parameters<Parameters<typeof scenario>[1]>[0], edits: readonly Edit[] = []) => {
	const got: Record<string, number | string> = {};
	await elsewhere(
		t,
		async ({ w, roam, s }) => {
			await showPage(s, "in/post.html", `<p>The post.</p><img src="dot.svg"><iframe src="beside.html"></iframe>`);
			writeFileSync(join(s.folder, "in/dot.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>`);
			writeFileSync(join(s.folder, "in/beside.html"), "<p>Beside it.</p>");
			writeFileSync(join(s.folder, "above.txt"), "one folder up");
			symlinkSync(join(s.folder, "above.txt"), join(s.folder, "in/leads-out.txt"));
			await toPost(w);
			const src = await srcOf(w);
			const at = src.pathname;
			const key = `/${at.split("/")[1]}`;
			const port = Number(src.port);
			const roams = { host: `${FAR}:${ROAM}` };
			const click = JSON.stringify(["cm126.toc.me.x", "{}"]);
			const token = await w.evaluate<string>(`localStorage.getItem(${JSON.stringify(SIGN_IN_STORAGE)})`);
			const as = (name: string) => ({ "tailscale-user-login": name });
			const same = { "sec-fetch-site": "same-origin" };
			Object.assign(got, {
				"the owner, asked by Roam's page": await statusOf(at, ME, { port }),
				"1 someone else": await statusOf(at, ANN, { port }),
				"1 the owner's name with letters before it": await statusOf(at, as("my-owner@example.com"), { port }),
				"1 the owner's name with letters after it": await statusOf(at, as("owner@example.com.au"), { port }),
				"1 the owner's name in capitals": await statusOf(at, as("OWNER@example.com"), { port }),
				"1 nobody's name": await statusOf(at, {}, { port }),
				"1 Roam's own page, for someone else": await statusOf("/", { ...ANN, ...roams }, { dest: "document" }),
				"1 Roam's live connection, for someone else": await live(ANN, token),
				"Roam's own page, for the owner": await statusOf("/", { ...ME, ...roams }, { dest: "document" }),
				"Roam's live connection, for the owner": await live(ME, token),
				"2 no key": await statusOf("/post.html", ME, { port }),
				"2 a made-up key": await statusOf(`/${"x".repeat(24)}/post.html`, ME, { port }),
				"3 another name of this Mac": await statusOf(at, { ...ME, host: `other.localhost:${port}` }),
				"3 a port past the ten": await statusOf(at, ME, { port: FIRST + 10 }),
				"4 a post at the pictures' address": await statusOf(at, ME, { port: PICTURES }),
				"4 a picture there": await statusOf(`${key}/dot.svg`, ME, { port: PICTURES, dest: "image" }),
				"4 a picture there, for someone else": await statusOf(`${key}/dot.svg`, ANN, { port: PICTURES, dest: "image" }),
				"5 a click from the post": await statusOf(`${key}/!clicks`, { ...ME, ...same }, { port, method: "POST", dest: "empty", body: click }),
				"5 a click from another post's address": await statusOf(`${key}/!clicks`, ME, { port, method: "POST", dest: "empty", body: click }),
				"5 a click from someone else": await statusOf(`${key}/!clicks`, { ...ANN, ...same }, { port, method: "POST", dest: "empty", body: click }),
				"5 something sent to a file": await statusOf(at, { ...ME, ...same }, { port, method: "POST", dest: "empty", body: click }),
				"6 the post as data": await statusOf(at, ME, { port, dest: "empty" }),
				"6 the post as a script that stays": await statusOf(at, ME, { port, dest: "serviceworker" }),
				"6 by one that doesn't say": await statusOf(at, ME, { port, dest: "" }),
				"7 in a tab of its own": await statusOf(at, { ...ME, "sec-fetch-site": "none" }, { port, dest: "document" }),
				"8 by another post's address": await statusOf(at, { ...ME, referer: `http://${FAR}:${port + 1}/` }, { port }),
				"8 by a website": await statusOf(at, { ...ME, referer: "https://example.com/", "sec-fetch-site": "cross-site" }, { port }),
				"8 by an app on this Mac": await statusOf(at, { ...ME, referer: "http://127.0.0.1:3000/" }, { port }),
				"9 a link in the folder that leads out of it": await statusOf(`${key}/leads-out.txt`, ME, { port }),
				"9 a file one folder up": await statusOf(`${key}/..%2fabove.txt`, ME, { port }),
				"a page inside the post": await statusOf(`${key}/!in/beside.html`, ME, { port }),
				"a page inside the post, for someone else": await statusOf(`${key}/!in/beside.html`, ANN, { port }),
			});
			if (edits.length > 0) return;
			assert.match((await ask(at, { ...ME, "sec-fetch-site": "none" }, { port, dest: "document" })).text, /This page shows beside its chat, in Pi Roam/, "the owner is told why a tab gets nothing");

			// Tags that nobody closed. A search from each of them to the page's end would hold Roam's server up, and Roam with it.
			writeFileSync(join(s.folder, "in/tags.html"), `<p>Tags.</p>${"<iframe ".repeat(30_000)}`);
			const since = Date.now();
			assert.equal(await statusOf(`${key}/tags.html`, ME, { port }), 200);
			assert.ok(Date.now() - since < 1500, `30,000 open tags are answered at once, and took ${Date.now() - since} ms`);

			// A guest in the chat.
			const guest = await device("WebKit", s, undefined, await roam.guest("Ann"));
			await pause(2000);
			assert.equal(await guest.evaluate(`document.querySelectorAll("iframe").length`), 0, "a guest gets no frame");
			assert.equal(await guest.evaluate(`document.documentElement.outerHTML.includes(${JSON.stringify(key.slice(1))})`), false, "and no key");
			await guest.close();

			// After Roam starts again, an address from before opens nothing.
			await roam.restart();
			turnOn(roam);
			await eventually("the plugin listens again", () => statusOf("/"), (status) => status === 404);
			assert.equal(await statusOf(at, ME, { port }), 404, "a key from before Roam's restart opens nothing");
		},
		{ edits, engines: ["WebKit"], first: (s) => post(s) },
	);
	return got;
};

scenario("who gets in", async (t) => {
	assert.deepEqual(await rules(t), EXPECTED);
	// Each rule taken out: the lines that name it change, so they do look at it.
	const without: readonly [rule: string, edit: Edit | readonly Edit[], changed: readonly string[]][] = [
		["the owner's name", ["pages.ts", 'now !== null && headers["tailscale-user-login"] === now.owner', "now !== null"], Object.keys(EXPECTED).filter((each) => /^1 |someone else/.test(each))],
		// It's looked at twice, so take out both.
		["the key", [["pages.ts", "cameFrom.get(key)?.session,", "(cameFrom.get(key) ?? [...cameFrom.values()].at(-1))?.session,"], ["pages.ts", "const came = cameFrom.get(key);", "const came = cameFrom.get(key) ?? [...cameFrom.values()].at(-1);"]], ["2 a made-up key"]],
		["the name and the port", ["pages.ts", "away ? name !== on.host || !(pictures || isPosts(Number(port)))", "away ? false"], ["3 another name of this Mac", "3 a port past the ten"]],
		["what the pictures' address hands out", ["pages.ts", 'if (pictures && (req.method !== "GET" || !SEEN.has(dest))) return send(404);', ""], ["4 a post at the pictures' address"]],
		["who may send a click", ["pages.ts", 'if (req.headers["sec-fetch-site"] !== "same-origin") return 403;', ""], ["5 a click from another post's address"]],
		["what it's asked as", ["pages.ts", 'if (req.method !== "GET" || !(SHOWN.has(dest) || (within && NESTED.has(dest)))) return send(403);', ""], ["6 the post as data", "6 the post as a script that stays", "6 by one that doesn't say"]],
		["a tab of its own", ["pages.ts", '(away || site !== "none")', '(!away && site !== "none")'], ["7 in a tab of its own"]],
		["who may show a post", ["pages.ts", 'if (away && dest === "iframe" && !within && site !== "same-origin" && !isAbove(req.headers.referer, on)) return send(403);', ""], ["8 by another post's address", "8 by a website", "8 by an app on this Mac"]],
		["the folder", ["pages.ts", "if (!path.startsWith(folder + sep)) throw missing();", 'if (path === "") throw missing();'], ["9 a link in the folder that leads out of it"]],
	];
	for (const [rule, edit, changed] of without) {
		const got = await rules(t, (Array.isArray(edit[0]) ? edit : [edit]) as readonly Edit[]);
		const differ = Object.keys(EXPECTED).filter((each) => got[each] !== EXPECTED[each]);
		t.diagnostic(`without ${rule}: ${differ.join("; ")}`);
		assert.deepEqual(differ.sort(), [...changed].sort(), `without ${rule}`);
	}
});

scenario("on and off", async (t) => {
	const roam = await fresh(HTTP);
	const net = await new Network().open();
	try {
		const s = await roam.session();
		await post(s);
		const here = `http://127.0.0.1:${roam.server.port}`;
		const link = async () => new URL((await roam.as(roam.me, async (ctx) => (await ctx.get(MySignIns, {})).linkDevice({ origin: here }, ctx)) as unknown as { url: string }).url).origin;
		const roams = () => statusOf("/", { ...ME, host: `${FAR}:${ROAM}` }, { dest: "document" });
		const within = async (what: string, ms: number, look: () => Promise<unknown>) => {
			const since = Date.now();
			while (!(await look())) {
				if (Date.now() - since > ms) assert.fail(`${what}, not within ${ms} ms`);
				await pause(40);
			}
			t.diagnostic(`${what}: after ${Date.now() - since} ms`);
		};
		assert.equal(await roams(), "ECONNREFUSED", "off, as it comes");
		assert.equal(await link(), here, "a sign-in link is for this Mac's own address");

		turnOn(roam);
		await within("on: Roam's page answers", 1000, async () => (await roams()) === 200);
		await within("a sign-in link is for the network's name", 1000, async () => (await link()) === `https://${FAR}:${ROAM}`);
		const w = await device("WebKit", s);
		try {
			await toPost(w, 1);
			const at = await srcOf(w);
			const asked = () => statusOf(at.pathname, ME, { port: Number(at.port) });
			assert.equal(await asked(), 200);

			write(roam, '{ "host": ');
			await pause(1500);
			assert.deepEqual([await roams(), await asked()], [200, 200], "a broken file changes nothing");
			turnOn(roam, { owner: "someone-else@example.com" });
			await within("someone else's name in it: the owner's opens nothing", 1500, async () => (await roams()) === 403 && (await asked()) === 403);
			assert.ok(await w.wait(`document.body.innerText.includes("Offline")`, 5000), "and the page that was open loses its live connection");
			await post(s);
			await pause(2500);
			assert.notEqual(await w.evaluate(SHOWN), "2", "so the next post doesn't get there");
			turnOn(roam);
			await within("the owner's again", 1500, async () => (await roams()) === 200);
			await w.reload();
			await toPost(w, 2);

			rmSync(FILE(roam));
			await within("off: nothing answers", 2000, async () => (await roams()) === "ECONNREFUSED" && (await asked()) === "ECONNREFUSED");
			assert.ok(await w.wait(`document.body.innerText.includes("Offline")`, 5000), "an open page loses its live connection too");
			await within("and a link is for this Mac again", 1000, async () => (await link()) === here);
		} finally {
			await w.close();
		}
	} finally {
		net.close();
	}
});

scenario("taken port", async (t) => {
	const other = createServer((each) => each.destroy());
	await new Promise<void>((up) => other.listen(LISTEN, "127.0.0.1", up));
	const free = () => new Promise<void>((done) => other.close(() => done()));
	try {
		const roam = await fresh(HTTP);
		const s = await roam.session();
		turnOn(roam);
		await pause(2500);
		assert.equal((await fetch(`http://127.0.0.1:${roam.server.port}/`)).status, 200, "Roam goes on");
		await post(s);
		await free();
		const since = Date.now();
		await eventually("the port is free, and other devices get an answer", () => statusOf("/"), (status) => status === 404);
		assert.ok(Date.now() - since < 2500, `after ${Date.now() - since} ms`);
		t.diagnostic(`free again: an answer after ${Date.now() - since} ms`);
	} finally {
		if (other.listening) await free();
	}
});

const deleted = async (t: Parameters<Parameters<typeof scenario>[1]>[0], edits: readonly Edit[]) => {
	let after: (number | string)[] = [];
	await elsewhere(
		t,
		async ({ w, roam, s }) => {
			const stays = await roam.session();
			await post(stays);
			const at: URL[] = [];
			for (const each of [s, stays]) {
				if (each !== s) await goTo(w, each);
				await toPost(w, 1);
				at.push(await srcOf(w));
			}
			const both = () => Promise.all(at.map((each) => statusOf(each.pathname, ME, { port: Number(each.port) })));
			assert.deepEqual(await both(), [200, 200]);
			await s.delete();
			for (let i = 0; i < 40 && (await both())[0] === 200; i++) await pause(250);
			after = await both();
		},
		{ edits, engines: ["WebKit"], first: (s) => post(s) },
	);
	return after;
};
scenario("a deleted chat's address", async (t) => {
	assert.deepEqual(await deleted(t, []), [404, 200]);
	assert.deepEqual(await deleted(t, [["pages.ts", "			at.forget(session);\n", ""]]), [200, 200], "the control: without that line it still opens");
});

scenario("a sign-in that ends", (t) =>
	elsewhere(
		t,
		async ({ w, engine, roam, s }) => {
			await toPost(w, 1);
			const other = await device(engine === "Chrome" ? "WebKit" : "Chrome", s);
			try {
				await toPost(other, 1);
				const [signIn] = (await w.evaluate<string>(`localStorage.getItem(${JSON.stringify(SIGN_IN_STORAGE)})`)).split(".");
				await roam.server.host.root(async (ctx) => (await ctx.get(SignIns, {})).revoke({ person: roam.me.person, signIn } as never, ctx), context);
				assert.ok(await w.wait(`document.body.innerText.includes("Signed out")`, 1000), `${engine}: it says so within 1 s`);
				assert.equal(await w.evaluate(`document.querySelectorAll("iframe").length`), 0, `${engine}: no post is left in its page`);
				await w.reload();
				assert.ok(await w.wait(`document.body.innerText.includes("Signed out")`, 9000), `${engine}: also after it loads again`);
				assert.equal(await w.evaluate(`document.querySelectorAll("iframe").length`), 0);
				await post(s);
				await toPost(other, 2);
			} finally {
				await other.close();
			}
		},
		{ first: (s) => post(s) },
	),
);
