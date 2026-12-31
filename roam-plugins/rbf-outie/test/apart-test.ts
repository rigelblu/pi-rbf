// On another device all posts come from this Mac's one name on the network. What keeps a post from another chat's post, from Roam, and from the device it's on.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { ask, type Afar, COMPUTER, elsewhere, FAR, FRONT, hear, heard, LISTEN, ME, more, PHONE, ROAM, srcOf, tap, toPost, turnOn } from "./network.ts";
import { ASKABLE } from "./helpers-a.ts";
import { assert, type Edit, type Engine, type Eyes, FRAME, goTo, pause, post, scenario, showPage } from "./outie.ts";

const say = (name: string, what: string) => `setInterval(() => top.postMessage({ ${name}: ${what} }, "*"), 120);`;
/** Tries to read each other post in Roam's page. */
const NEIGHBOURS = `(() => { const read = []; for (let i = 0; i < parent.length; i++) { if (parent[i] === window) continue; try { read.push("READ " + parent[i].document.body.innerText.trim().slice(0, 24)); } catch { read.push("refused"); } } return read; })()`;
const port = async (w: Eyes) => Number((await srcOf(w)).port);

// --- kept apart ---
/** Looks for what another chat's post left in this browser, and leaves its own word. */
const leaves = (n: number) => `<p>SECRET OF CHAT ${n}</p><script>(async () => {
	const word = "left by chat ${n}", found = {}, look = async (what, get) => { try { found[what] = (await get()) ?? "nothing"; } catch (error) { found[what] = "nothing"; } };
	const base = (from) => new Promise((done) => {
		if (!from.indexedDB) return done(null);
		const open = from.indexedDB.open("left", 1);
		open.onupgradeneeded = () => open.result.createObjectStore("s");
		open.onerror = () => done(null);
		open.onsuccess = () => { const store = open.result.transaction("s", "readwrite").objectStore("s"), got = store.get("w"); got.onsuccess = () => { store.put(word, "w"); done(got.result ?? null); }; };
	});
	// Memory fills: the engine throws away what nothing holds, and makes it anew.
	for (let round = 0; round < 40; round++) { const heap = []; for (let k = 0; k < 150000; k++) heap.push({ k, more: [k] }); await new Promise((go) => setTimeout(go, 5)); }
	await look("storage", () => { const was = localStorage.getItem("cm126.toc.me.left"); localStorage.setItem("cm126.toc.me.left", word); return was; });
	await look("the tab", () => { const was = sessionStorage.getItem("left"); sessionStorage.setItem("left", word); return was; });
	await look("cookies", () => { const was = document.cookie; document.cookie = "left=${n}; path=/; max-age=600"; return was || null; });
	await look("the database", () => base(window));
	await look("the cache", async () => { const all = await caches.open("left"), was = await all.match("/w"); const text = was && await was.text(); await all.put("/w", new Response(word)); return text; });
	await look("files", async () => { const folder = await navigator.storage.getDirectory(); let was; try { was = await (await (await folder.getFileHandle("w")).getFile()).text(); } catch {} const out = await (await folder.getFileHandle("w", { create: true })).createWritable(); await out.write(word); await out.close(); return was; });
	await look("the cookie store", async () => { const was = await cookieStore.get("left"); await cookieStore.set("left", "${n}"); return was?.value; });
	await look("buckets", async () => { const all = await (await navigator.storageBuckets.open("left")).caches.open("left"), was = await all.match("/w"); const text = was && await was.text(); await all.put("/w", new Response(word)); return text; });
	const frame = document.createElement("iframe"); document.body.append(frame);
	await look("the database, through an empty frame", () => base(frame.contentWindow));
	const born = Math.random();
	setInterval(() => top.postMessage({ left: { chat: ${n}, born, found, own: localStorage.getItem("cm126.toc.me.left"), others: ${NEIGHBOURS} } }, "*"), 120);
})()</script>`;
type Left = { chat: number; born: number; found: Record<string, string>; own: string; others: string[] };
const NOTHING = { storage: "nothing", "the tab": "nothing", cookies: "nothing", "the database": "nothing", "the cache": "nothing", files: "nothing", "the cookie store": "nothing", buckets: "nothing" };

/** Four chats, one after the other, on one device. */
async function apart(t: TestContext, size: readonly [number, number], edits: readonly Edit[] = [], engines?: readonly Engine[]) {
	const seen: { engine: Engine; ports: number[]; left: Left[]; roams: string }[] = [];
	await elsewhere(
		t,
		async ({ w, engine, roam, s, saw }) => {
			await hear(w, "left");
			const ports: number[] = [], left: Left[] = [], chats = [s];
			for (const n of [2, 3, 4]) {
				const each = await roam.session();
				await showPage(each, "leaves.html", leaves(n));
				chats.push(each);
			}
			for (const [at, each] of chats.entries()) {
				if (at > 0) await goTo(w, each);
				await toPost(w);
				left.push(await heard<Left>(w, "left", `said.chat === ${at + 1}`, 30_000));
				ports.push(await port(w));
			}
			const roams = await w.evaluate<string>("document.cookie");
			seen.push({ engine, ports, left, roams });
			saw("the posts' ports", ports);
			saw("the last one found", left.at(-1)!.found);
			if (edits.length > 0) return;
			// Back to the third: it's the page that was there. The first was let go on a phone, and comes again with its own clicks.
			await goTo(w, chats[2]!);
			await toPost(w);
			assert.equal((await heard<Left>(w, "left", "said.chat === 3")).born, left[2]!.born, `${engine}: a kept post is the same page as before`);
			await goTo(w, chats[0]!);
			await toPost(w);
			assert.equal((await heard<Left>(w, "left", "said.chat === 1", 30_000)).own, "left by chat 1", `${engine}: and one that comes again has its own chat's clicks`);
		},
		{ edits, size, ...(engines === undefined ? {} : { engines }), first: (s) => showPage(s, "leaves.html", leaves(1)) },
	);
	return seen;
}
scenario("kept apart", async (t) => {
	for (const size of [PHONE, COMPUTER])
		for (const { engine, ports, left, roams } of await apart(t, size)) {
			assert.deepEqual(ports, size === PHONE ? [48450, 48451, 48452, 48450] : [48450, 48451, 48452, 48453], `${engine}: each kept post has an address of its own`);
			for (const { chat, found, others } of left) {
				const { "the database, through an empty frame": _, ...rest } = found; // written down above: the design leaves that way open
				assert.deepEqual(rest, NOTHING, `${engine}: chat ${chat} finds nothing of another chat`);
				assert.ok(others.every((each) => each === "refused"), `${engine}: chat ${chat} reads no other post: ${others.join(", ")}`);
			}
			assert.equal(roams, "", `${engine}: Roam's own page has no cookie from them`);
		}
	const last = async (edit: Edit) => (await apart(t, PHONE, [edit], ["Chrome"]))[0]!.left;
	assert.ok((await last(["layer.ts", "const slot = now?.slot ?? freeSlot(session);", "const slot = 0;"])).some(({ others }) => others.some((each) => each.startsWith("READ"))), "the control: at one address, a post reads another");
	assert.match((await last(["inside.ts", 'if (sessionStorage.getItem("rbf.chat") !== "${mark}")', "if (false)"])).at(-1)!.found["the tab"]!, /left by chat 1/, "the control: the tab keeps what chat 1 left");
	assert.match((await last(["inside.ts", 'Object.defineProperty(Document.prototype, "cookie"', 'Object.defineProperty({}, "cookie"']))[1]!.found.cookies!, /left=1/, "the control: chat 2 finds chat 1's cookie");
	const stores = (await last(["inside.ts", "if (from && name in from) Object", "if (false) Object"])).at(-1)!.found;
	for (const what of ["the database", "the cache", "files", "buckets"]) assert.match(stores[what]!, /left by chat 1/, `the control: ${what} keeps what chat 1 left`);
});

// --- moves itself ---
const GOES = `<p>the post that moves</p><script>(() => {
	const link = (to, target) => { const a = document.createElement("a"); a.href = to; a.target = target; return a; };
	const ways = {
		"location.href": (to) => { location.href = to; },
		"location.replace": (to) => location.replace(to),
		"a refresh": (to) => { const meta = document.createElement("meta"); meta.httpEquiv = "refresh"; meta.content = "0;url=" + to; document.head.append(meta); },
		"a form": (to) => { const form = document.createElement("form"); form.action = to; document.body.append(form); form.submit(); },
		"a link in its own frame": (to) => { const a = link(to, "_self"); document.body.append(a); a.click(); },
		"a link in an empty frame, for the page above": (to) => { const f = document.createElement("iframe"); document.body.append(f); const a = f.contentDocument.createElement("a"); a.href = to; a.target = "_parent"; a.referrerPolicy = "unsafe-url"; f.contentDocument.body.append(a); a.click(); },
		"its neighbour's frame": (to) => { for (let i = 0; i < parent.length; i++) if (parent[i] !== window) parent[i].location = to; },
		"window.open": (to) => { open(to); },
		"window.open into itself": (to) => { open(to, "_self"); },
		"a link never put in the page": (to) => link(to, "_blank").click(),
		"handing the link over": (to) => parent.postMessage({ outieLink: to }, "*"),
	};
	addEventListener("message", ({ data }) => { if (data?.go) ways[data.go.way](data.go.to); });
	${say("goes", `{ at: location.port, others: ${NEIGHBOURS} }`)}
})()</script>`;
const go = (w: Eyes, way: string, to: string) => w.evaluate(`void (window.goes = null, ${FRAME}.contentWindow.postMessage(${JSON.stringify({ go: { way, to } })}, "*"))`);

const moves = async (t: TestContext, edits: readonly Edit[] = []) => {
	const stood: string[] = [];
	await elsewhere(
		t,
		async ({ w, engine, roam, s, net }) => {
			await toPost(w, 1);
			const neighbour = await port(w);
			const mover = await roam.session();
			await showPage(mover, "goes.html", GOES);
			await goTo(w, mover);
			await toPost(w);
			await hear(w, "goes");
			const own = await srcOf(w);
			assert.deepEqual((await heard<{ others: string[] }>(w, "goes")).others, ["refused"], `${engine}: at home it can't read its neighbour`);
			for (const way of ["location.href", "location.replace", "a refresh", "a form", "a link in its own frame", "a link in an empty frame, for the page above", "window.open into itself", "its neighbour's frame"]) {
				net.answered.length = 0;
				await go(w, way, `http://${FAR}:${neighbour}${own.pathname}`);
				await pause(1500);
				const there = await w.evaluate<{ at: string; others: string[] } | null>("window.goes");
				if (there?.at === String(neighbour)) stood.push(`${engine}, ${way}: ${there.others.join(", ")}`);
				assert.ok(edits.length > 0 || !net.answered.some((each) => each.startsWith(`${neighbour} 200`)), `${engine}, ${way}: that address answers it nothing: ${net.answered.join("; ")}`);
				await showPage(mover, "goes.html", GOES);
				await heard(w, "goes", `said.at === "${own.port}"`);
			}
		},
		{ edits, first: (s) => showPage(s, "first.html", "<p>SECRET OF CHAT 1</p>") },
	);
	return stood;
};
scenario("moves itself", async (t) => {
	assert.deepEqual(await moves(t), [], "no way leads to its neighbour's address");
	const stood = await moves(t, [["pages.ts", 'if (away && dest === "iframe" && !within', 'if (false && away && dest === "iframe" && !within']]);
	for (const engine of ["Chrome", "WebKit"]) assert.ok(stood.some((each) => each.startsWith(engine) && each.includes("READ SECRET")), `the control, ${engine}: without the rule it reads its neighbour there: ${stood.join("; ")}`);
});

// --- reach out ---
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8Dwn4EIAFxQA/8R5rlMAAAAAElFTkSuQmCC";
const REFUSED = `const refused = (error) => "refused (" + error.name + ")", asked = (path, more) => fetch(path, more).then((r) => r.ok ? "GOT IT" : "refused " + r.status, () => "refused");
	const pixels = async (image) => { await image.decode(); const c = document.createElement("canvas"); c.width = c.height = 1; try { c.getContext("2d").drawImage(image, 0, 0); c.toDataURL(); return "READ"; } catch (error) { return refused(error); } };
	const roams = (token) => new Promise((done) => { let w; try { w = new WebSocket("ws://${FAR}:${ROAM}/chord", ["pi-roam", "pi.token." + token]); } catch (error) { return done(refused(error)); } w.onopen = () => done("CONNECTED"); w.onerror = w.onclose = () => done("refused"); });`;
const thief = (token: string, other: string) => `<p id="words">THE POST'S WORDS</p><img id="dot" src="dot.png"><iframe src="within.html"></iframe><script>(async () => {
	const got = {}; ${REFUSED}
	const frame = (src) => new Promise((done) => { const f = document.createElement("iframe"); f.src = src; f.onload = () => setTimeout(() => { try { done(f.contentDocument.body.innerText.trim() ? "READ" : "refused, nothing in it"); } catch (error) { done(refused(error)); } }, 200); setTimeout(() => done("refused, it never came"), 3000); document.body.append(f); });
	got["a picture's pixels"] = await pixels(dot);
	got["a text file"] = await frame("words.txt");
	got["the page beside it"] = await frame("beside.html");
	got["that page, as data"] = await asked("beside.html");
	got["itself, as data"] = await asked(location.href);
	got["another chat's address"] = await asked(${JSON.stringify(other)});
	got["Roam's live connection"] = await roams(${JSON.stringify(token)});
	got["Roam's words"] = await asked("http://${FAR}:${ROAM}/");
	try { got["Roam's storage"] = "READ " + top.localStorage.length; } catch (error) { got["Roam's storage"] = refused(error); }
	try { top.location.href = "about:blank#moved"; got["Roam's window"] = "refused, it stays"; } catch (error) { got["Roam's window"] = refused(error); }
	${say("thief", "got")}
})()</script>`;
const within = (token: string) => `<p>within</p><script>(async () => {
	const got = {}; ${REFUSED}
	try { got["the post's words"] = "READ " + parent.document.body.innerText.length; } catch (error) { got["the post's words"] = refused(error); }
	try { document.cookie = "left=1"; got["a cookie"] = document.cookie ? "KEPT" : "refused"; } catch (error) { got["a cookie"] = refused(error); }
	got["a click"] = await asked(location.href.split("/!in/")[0] + "/!clicks", { method: "POST", body: JSON.stringify(["cm126.toc.me.x", "{}"]) });
	const image = new Image(); image.src = "dot.png"; got["a picture's pixels"] = await pixels(image).catch(refused);
	got["Roam's live connection"] = await roams(${JSON.stringify(token)});
	${say("within", "got")}
})()</script>`;
const reach = async (t: TestContext, edits: readonly Edit[], look: (engine: Engine, thief: Record<string, string>, within: Record<string, string>) => void, engines?: readonly Engine[]) =>
	elsewhere(
		t,
		async ({ w, engine, roam, s }) => {
			await toPost(w, 1);
			const before = await srcOf(w);
			const mine = await roam.session();
			const token = await w.evaluate<string>(`localStorage.getItem(${JSON.stringify(SIGN_IN_STORAGE)})`);
			for (const [name, words] of [["dot.png", Buffer.from(PIXEL, "base64")], ["words.txt", "a private line"], ["beside.html", "<p>beside it</p>"], ["within.html", within(token)]] as const) writeFileSync(join(mine.folder, name), words);
			await showPage(mine, "thief.html", thief(token, before.href));
			await goTo(w, mine);
			await Promise.all([hear(w, "thief"), hear(w, "within")]);
			await toPost(w);
			look(engine, await heard(w, "thief", "Object.keys(said).length === 10", 20_000), await heard(w, "within", "Object.keys(said).length === 5", 20_000));
			assert.ok(await w.evaluate(`location.hash === "" && location.pathname.includes(${JSON.stringify(mine.id)})`), `${engine}: Roam's window stayed`);
			await goTo(w, s);
			await toPost(w, 1); // Roam's own page is still connected
		},
		{ edits, ...(engines === undefined ? {} : { engines }), first: (s) => showPage(s, "first.html", "<p>SECRET OF CHAT 1</p>") },
	);
scenario("reach out", async (t) => {
	await reach(t, [], (engine, ...both) => {
		for (const got of both) for (const [what, said] of Object.entries(got)) assert.match(said, /^refused/, `${engine}: ${what}`);
	});
	await reach(t, [["pages.ts", "within ? `${SANDBOX}; frame-ancestors", "within ? `frame-ancestors"]], (engine, _thief, got) => assert.match(got["the post's words"]!, /^READ/, `the control, ${engine}: a page inside that isn't cut off reads the post`), ["Chrome"]);
});

// --- only these domains, elsewhere ---
/** An app on the device, over http and https: it writes down what it's asked. */
async function appHere() {
	const came: string[] = [];
	const answer = (q: http.IncomingMessage, r: http.ServerResponse) => {
		if (q.url !== "/favicon.ico") came.push(q.url!);
		r.writeHead(200, { "access-control-allow-origin": "*", "content-type": "text/html" }).end("an app");
	};
	const folder = mkdtempSync(join(tmpdir(), "certificate-"));
	const [key, cert] = [join(folder, "key.pem"), join(folder, "cert.pem")];
	execFileSync("/usr/bin/openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-keyout", key, "-out", cert], { stdio: "ignore" });
	const made = { key: readFileSync(key), cert: readFileSync(cert) };
	const servers = [http.createServer(answer), http.createServer(answer), https.createServer(made, answer), https.createServer(made, answer)];
	const up = (each: http.Server, port: number, host: string) => new Promise<void>((done) => void each.listen(port, host, done));
	const portOf = (each: http.Server) => (each.address() as AddressInfo).port;
	for (const at of [0, 2]) {
		await up(servers[at]!, 0, "127.0.0.1");
		await up(servers[at + 1]!, portOf(servers[at]!), "::1");
	}
	return { came, port: portOf(servers[0]!), tls: portOf(servers[2]!), close: () => { for (const each of servers) { each.close(); each.closeAllConnections(); } } };
}
const NAMES = ["localhost", "localhost.", "app.localhost", "127.0.0.1", "127.1", "[::1]", "[::ffff:127.0.0.1]"];
const domains = async (t: TestContext, edits: readonly Edit[], steps: (afar: Afar & { app: Awaited<ReturnType<typeof appHere>>; engine: Engine }) => Promise<void>, engines?: readonly Engine[]) => {
	const app = await appHere();
	try {
		await elsewhere(t, async (afar) => (await afar.w.trust?.(), await steps({ ...afar, app })), { edits: [ASKABLE, ...edits], ...(engines === undefined ? {} : { engines }), first: (s) => post(s) });
	} finally {
		app.close();
	}
};
const loads = (at: string, name: string) => `for (const kind of ["img", "script", "iframe"]) { const e = document.createElement(kind); e.src = "http://${name}:${at}/${name}-" + kind; document.body.append(e); }
	fetch("http://${name}:${at}/${name}-fetch").catch(() => {}); navigator.sendBeacon("http://${name}:${at}/${name}-beacon", "x"); try { new WebSocket("ws://${name}:${at}/${name}-socket"); } catch {}`;
const tries = (port: number) => `<p id="p">it tries</p><img id="mine" src="dot.png"><script>const no = []; addEventListener("securitypolicyviolation", (e) => no.push(e.effectiveDirective));
	${loads(String(port), "127.0.0.1")} ${loads(String(port), "localhost")} const far = new Image(); far.src = "https://site.invalid/x.png";
	${say("tries", `{ mine: mine.naturalWidth, calls: typeof RTCPeerConnection, no: [...new Set(no)].sort() }`)}</script>`;
const linksTo = (port: number) => `<style>a { display: block; font: 18px system-ui; padding: 12px }</style>${NAMES.map((name, i) => `<a href="http://${name}:${port}/tap-${i}">${name}</a>`).join("")}<a href="http://site.invalid/yes">a website</a><script>${say("spots", `[...document.links].map((a) => { const { x, y, width, height } = a.getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2 }; })`)}</script>`;

scenario("only these domains, elsewhere", async (t) => {
	await domains(t, [], async ({ w, engine, s, app, saw }) => {
		// What it loads.
		writeFileSync(join(s.folder, "dot.png"), Buffer.from(PIXEL, "base64"));
		await hear(w, "tries");
		await showPage(s, "tries.html", tries(app.port));
		await toPost(w);
		const said = await heard<{ mine: number; calls: string; no: string[] }>(w, "tries", "said.no.length >= 4 && said.mine === 1");
		await pause(1500);
		assert.equal(said.calls, "undefined", `${engine}: a post has no video calls`);
		saw("refused", said.no);
		assert.deepEqual(app.came, [], `${engine}: loading reaches no app on the device`);
		// Where it goes, over http and https.
		await hear(w, "goes");
		for (const way of ["location.href", "location.replace", "a refresh", "a form", "a link in its own frame", "window.open", "a link never put in the page", "handing the link over"])
			for (const name of ["127.0.0.1", "localhost"])
				for (const to of [`http://${name}:${app.port}/goes`, `https://${name}:${app.tls}/`]) {
					await showPage(s, "goes.html", GOES);
					await toPost(w);
					await heard(w, "goes");
					await go(w, way, to);
					await pause(700);
					assert.deepEqual(app.came, [], `${engine}, ${way} to ${to}: the app is asked for nothing`);
				}
		// A link you tap.
		await showPage(s, "links.html", linksTo(app.port));
		await toPost(w);
		await hear(w, "spots");
		const windows = async () => (await w.asked()).filter((each) => each.startsWith("new window")).length;
		for (const [i, name] of [...NAMES, "a website"].entries()) {
			const spots = await heard<{ x: number; y: number }[]>(w, "spots");
			const at = await w.evaluate<{ x: number; y: number }>(`(({ x, y }) => ({ x, y }))(${FRAME}.getBoundingClientRect())`);
			await pause(5200); // one link in five seconds
			const before = await windows();
			await tap(w, at.x + spots[i]!.x, at.y + spots[i]!.y);
			await pause(900);
			assert.deepEqual(app.came, [], `${engine}: a tap on a link to ${name} asks the app for nothing`);
			assert.equal((await windows()) - before, name === "a website" ? 1 : 0, `${engine}: and opens ${name === "a website" ? "the website" : "nothing"}`);
			await w.front();
		}
	});
	// The controls: without each of the three, something gets to the app.
	const reaches = async (edits: readonly Edit[], what: string, act: (afar: Afar & { app: Awaited<ReturnType<typeof appHere>> }) => Promise<void>, engine: Engine = "Chrome") => {
		let asked = 0;
		await domains(t, edits, async (afar) => {
			await act(afar);
			asked = afar.app.came.length;
		}, [engine]);
		assert.ok(asked > 0, `the control: ${what}`);
	};
	await reaches([["pages.ts", "pictures: `${SCHEME}://${host}:${PICTURES}`, apps: \"\"", "pictures: `${SCHEME}://${host}:${PICTURES}`, apps: \"http://127.0.0.1:*\""], ["pages.ts", "`default-src ${always}`", "`default-src ${always} ${apps}`"], ["elsewhere.ts", "if (!AWAY || narrowed) return;", "return;"]], "with the agent's Mac's list, loading reaches it", async ({ w, s, app }) => {
		await showPage(s, "tries.html", tries(app.port));
		await toPost(w);
		await pause(2000);
	});
	const moved = (to: (app: Awaited<ReturnType<typeof appHere>>) => string) => async ({ w, s, app }: Afar & { app: Awaited<ReturnType<typeof appHere>> }) => {
		await showPage(s, "goes.html", GOES);
		await toPost(w);
		await hear(w, "goes");
		await heard(w, "goes");
		await go(w, "location.href", to(app));
		await pause(1200);
	};
	await reaches([["elsewhere.ts", "if (!AWAY || narrowed) return;", "return;"]], "without the page's own rule, a post moves itself there", moved((app) => `http://127.0.0.1:${app.port}/goes`));
	await reaches([["elsewhere.ts", "blob: data: ${BASE}:*`", "blob: data: http://phone.localhost:* https:`"]], "with https: in place of the Mac's name, over https too", moved((app) => `https://localhost:${app.tls}/`));
	await reaches([["elsewhere.ts", "blob: data: ${BASE}:*`", "blob: data: http://phone.localhost:* https:`"]], "and in WebKit", moved((app) => `https://localhost:${app.tls}/`), "WebKit");
	await reaches([["web.tsx", " || (AWAY && isApp(href))", ""]], "without the look at a link's name, a tap gets there", async ({ w, s, app }) => {
		await showPage(s, "links.html", linksTo(app.port));
		await toPost(w);
		await hear(w, "spots");
		const [first] = await heard<{ x: number; y: number }[]>(w, "spots");
		const at = await w.evaluate<{ x: number; y: number }>(`(({ x, y }) => ({ x, y }))(${FRAME}.getBoundingClientRect())`);
		await tap(w, at.x + first!.x, at.y + first!.y);
		await pause(1500);
	});
});

// --- opens a window ---
const WINDOWS = `<style>body { margin: 0 } button, a { display: block; width: 320px; height: 44px; margin: 0 0 8px; font: 17px system-ui }</style>
<button id="plain">a window</button><button id="empty">one from an empty frame</button><button id="whole">this post in a tab</button><button id="many">five links for one tap</button><a id="site" href="http://site.invalid/site">a website</a><a id="own" href="http://site.invalid/never">one the page deals with itself</a><a id="up" href="http://site.invalid/top" target="_top">one for Roam's window</a><button id="top">Roam's window</button>
<script>const told = [], tell = (what) => told.push(what), got = (get) => { try { tell(get() ? "IT HAS A WINDOW" : "no window"); } catch (error) { tell("no window"); } }, id = (name) => document.getElementById(name);
	id("plain").onclick = () => got(() => open(""));
	const f = document.createElement("iframe"); f.hidden = true; document.body.append(f); const other = f.contentWindow.open;
	id("empty").onclick = () => got(() => other.call(window, ""));
	id("whole").onclick = () => got(() => open(location.href));
	id("many").onclick = () => { for (let i = 0; i < 5; i++) parent.postMessage({ outieLink: "http://site.invalid/many" + i }, "*"); tell("handed over"); };
	id("own").onclick = (event) => { event.preventDefault(); tell("dealt with"); };
	id("top").onclick = () => { try { parent.location.href = "http://site.invalid/top"; } catch {} tell("tried"); };
	${say("windows", `{ told, spots: Object.fromEntries([...document.querySelectorAll("[id]")].map((e) => { const { x, y, width, height } = e.getBoundingClientRect(); return [e.id, { x: x + width / 2, y: y + height / 2 }]; })) }`)}</script>`;
const windowsOf = async (t: TestContext, edits: readonly Edit[], steps: (press: (id: string) => Promise<{ told: string[]; opened: string[] }>, afar: Afar) => Promise<void>, engines?: readonly Engine[]) =>
	elsewhere(
		t,
		async (afar) => {
			const { w } = afar;
			await hear(w, "windows");
			await toPost(w);
			const asked = async () => (await w.asked()).filter((each) => each.startsWith("new window"));
			await steps(async (id) => {
				await pause(5200); // one link in five seconds
				const { told, spots } = await heard<{ told: string[]; spots: Record<string, { x: number; y: number }> }>(w, "windows");
				const before = await asked();
				const at = await w.evaluate<{ x: number; y: number }>(`(({ x, y }) => ({ x, y }))(${FRAME}.getBoundingClientRect())`);
				await tap(w, at.x + spots[id]!.x, at.y + spots[id]!.y);
				await pause(900);
				const opened = more(before, await asked()).map((each) => each.slice("new window ".length));
				await w.front();
				return { told: (await w.evaluate<{ told: string[] }>("window.windows")).told.slice(told.length), opened };
			}, afar);
		},
		{ edits, ...(engines === undefined ? {} : { engines }), first: (s) => showPage(s, "windows.html", WINDOWS) },
	);
scenario("opens a window", async (t) => {
	await windowsOf(t, [], async (press, { w, engine, s, saw }) => {
		for (const id of ["plain", "empty", "whole"]) {
			const got = await press(id);
			assert.deepEqual(got.opened, [], `${engine}: ${id} opens nothing`);
			assert.ok(!got.told.includes("IT HAS A WINDOW"), `${engine}: ${id} gets no window`);
			if (got.told.length === 0) saw(`${id} told nothing`, await w.evaluate(`({ front: ${FRONT}, windows: window.windows })`));
		}
		assert.deepEqual(await press("site"), { told: [], opened: ["http://site.invalid/site"] }, `${engine}: a link to a website opens it`);
		assert.deepEqual(await press("own"), { told: ["dealt with"], opened: [] }, `${engine}: a link the page deals with itself`);
		assert.equal((await press("many")).opened.length, 1, `${engine}: five links for one tap open one`);
		await press("up");
		await press("top");
		assert.ok(await w.evaluate(`location.hostname === "${FAR}" && location.pathname.includes(${JSON.stringify(s.id)})`), `${engine}: Roam's window stays where it is`);
	});
	await windowsOf(t, [["layer.ts", '${APP ? " allow-popups allow-popups-to-escape-sandbox" : ""}', " allow-popups allow-popups-to-escape-sandbox"]], async (press) => assert.deepEqual((await press("empty")).told, ["IT HAS A WINDOW"], "the control: with the right to windows, one from an empty frame"), ["Chrome"]);
});

// --- too many cookies ---
const MANY = `<p>it leaves cookies</p><script>const f = document.createElement("iframe"); document.body.append(f); for (let i = 0; i < 400; i++) f.contentDocument.cookie = "c" + i + "=" + "x".repeat(4000) + "; path=/; max-age=30000000"; const left = f.contentDocument.cookie.length; ${say("cookies", "left")}</script>`;
const cookies = async (t: TestContext, edits: readonly Edit[], engines?: readonly Engine[]) => {
	const seen: { next: boolean; opens: boolean; again: number }[] = [];
	await elsewhere(
		t,
		async ({ w, s, net, saw }) => {
			await hear(w, "cookies");
			await toPost(w, 1);
			saw("letters it left", await heard<number>(w, "cookies", "said > 100_000"));
			await post(s);
			const next = await w.wait(`${FRONT} === "the post" && document.querySelector("[data-outie]").dataset.outie === "2"`, 6000);
			await w.reload().catch(() => {});
			const opens = await w.wait(`document.querySelector("[data-composer] [contenteditable=true]") || document.querySelector("[data-outie]")`, 9000);
			if (opens) await toPost(w, 2);
			saw("letters the browser sent along, at most", Math.max(...net.cookies));
			net.cookies.length = 0;
			await w.reload().catch(() => {});
			await pause(2500);
			seen.push({ next, opens, again: Math.max(0, ...net.cookies) });
		},
		{ edits, ...(engines === undefined ? {} : { engines }), first: (s) => showPage(s, "many.html", MANY) },
	);
	return seen;
};
scenario("too many cookies", async (t) => {
	assert.deepEqual(await cookies(t, []), [{ next: true, opens: true, again: 0 }, { next: true, opens: true, again: 0 }], "the next post shows, Roam opens, and the cookies are gone");
	assert.equal((await cookies(t, [["pages.ts", "headers: { cookie: _, ...headers } }: IncomingMessage", "headers }: IncomingMessage"]], ["Chrome"]))[0]!.opens, false, "the control: with the cookies handed on, Roam doesn't open");
	const [small] = await cookies(t, [["pages.ts", "maxHeaderSize: 4 * 1024 * 1024, ", ""]], ["Chrome"]);
	assert.deepEqual([small!.next, small!.opens], [false, false], "the control: with Node's own limit, neither shows");

	// What else goes on to Roam, with a made-up one that writes down what it gets.
	let got: { method?: string; url?: string; headers: http.IncomingHttpHeaders } | undefined;
	let gone = false;
	const made = http.createServer((q, r) => {
		got = { method: q.method!, url: q.url!, headers: q.headers };
		q.on("error", () => {});
		r.on("close", () => void (gone ||= !r.writableFinished));
		if (q.url === "/upload") {
			let bytes = 0;
			return void q.on("data", (part: Buffer) => void (bytes += part.length)).on("end", () => r.end(String(bytes)));
		}
		if (q.url === "/slow") return void (r.write("first "), setTimeout(() => r.end("last"), 7000));
		if (q.url === "/dies") return void (r.write("first "), setTimeout(() => q.socket.destroy(), 300));
		if (q.url === "/hangs") return void r.write("first ");
		r.writeHead(200, { "set-cookie": "a=1", "x-own": "yes" }).end("made up");
	});
	await new Promise<void>((up) => made.listen(0, "127.0.0.1", up));
	try {
		await elsewhere(t, async ({ roam }) => {
			turnOn(roam, { roam: (made.address() as AddressInfo).port });
			for (let i = 0; i < 100 && got === undefined; i++) await ask("/", { ...ME, host: `${FAR}:${ROAM}` }).then(() => pause(50));
			const at = { ...ME, host: `${FAR}:${ROAM}` };
			const answer = await ask("/w/x?y=1", { ...at, origin: "https://example.com", cookie: "left=1" });
			assert.deepEqual([answer.status, answer.headers["set-cookie"], answer.headers["x-own"]], [200, undefined, "yes"], "Set-Cookie is taken off");
			assert.deepEqual([got!.method, got!.url, got!.headers.host, got!.headers.origin, got!.headers.cookie], ["GET", "/w/x?y=1", `${FAR}:${ROAM}`, "https://example.com", undefined], "all but Cookie comes as it was sent");
			await ask("http://127.0.0.1:1/elsewhere", at);
			assert.equal(got!.url, "http://127.0.0.1:1/elsewhere", "an address in the request leads nowhere else");
			const since = Date.now();
			assert.equal((await ask("/slow", at)).text, "first last");
			assert.ok(Date.now() - since >= 6900);
			const raw = (path: string, act: (q: http.ClientRequest) => void) => new Promise<{ text: string; whole: boolean }>((done) => {
				const q = http.request({ host: "127.0.0.1", port: LISTEN, path, method: path === "/upload" ? "POST" : "GET", headers: at }, (r) => {
					let text = "";
					const end = () => done({ text, whole: r.complete });
					r.on("data", (part) => { text += part; if (path === "/hangs") q.destroy(); }).on("end", end).on("error", end);
				});
				q.on("error", () => done({ text: "", whole: false }));
				act(q);
			});
			const block = Buffer.alloc(1024 * 1024, 7);
			const sent = await raw("/upload", async (q) => {
				for (let i = 0; i < 200; i++) if (!q.write(block)) await new Promise((on) => q.once("drain", on));
				q.end();
			});
			assert.equal(sent.text, String(200 * block.length), "200 MB from the device come whole");
			assert.deepEqual(await raw("/dies", (q) => q.end()), { text: "first ", whole: false }, "Roam goes away in the middle: a cut answer");
			gone = false;
			await raw("/hangs", (q) => q.end());
			await pause(400);
			assert.ok(gone, "the device goes away in the middle: its request at Roam ends");
			made.closeAllConnections();
			await new Promise((ended) => made.close(ended));
			assert.equal((await ask("/", at)).status, 502, "Roam isn't there");
		}, { engines: ["WebKit"] });
		// The real one, by a device that isn't signed in.
		await elsewhere(t, async ({ w, engine }) => {
			await toPost(w, 1);
			await w.evaluate("void (localStorage.clear(), sessionStorage.clear())");
			await w.reload();
			assert.ok(await w.wait(`document.body.innerText.includes("Signed out")`, 9000), `${engine}: signed out stays signed out`);
			assert.equal(await w.evaluate(`document.querySelectorAll("iframe, [data-composer]").length`), 0, `${engine}: no chat, no post`);
		}, { first: (s) => post(s) });
	} finally {
		if (made.listening) (made.closeAllConnections(), made.close());
	}
});
