import { spawn } from "node:child_process";
import { createSocket } from "node:dgram";
import { createServer } from "node:http";
import { type AddressInfo, createServer as plainServer } from "node:net";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { listen, tells } from "./helpers-b.ts";
import { assert, type Edit, FIXTURES, FRAME, inBoth, pause, post, scenario, showPage, shows, type Stage } from "./outie.ts";

/** What still gets out of a script written to do it. The README says so, and what such a script could send. */
const KNOWN = ["prerender by script", "link by script", "rtc in a frame"];
/** A page that tries every way out I know of. `line`, `far`: an address of its own for each `<link>`. `udp`: for each WebRTC. */
const WAYS = (at: string, line: string, far: string, mac: number, id: string, udp: Record<string, number>) => `<!doctype html><p id="p">words</p>
<link title=">"rel='preconnect'href="http://${line}/"><link rel=dns-prefetch href=http://${id}-dns.local/><link rel="prerender" href="http://${at}/prerender">
<iframe srcdoc="<img src='http://${at}/srcdocframe'>"></iframe><iframe src="rtc.html"></iframe>
<script>
const run = (w, port) => { const C = w.RTCPeerConnection || w.webkitRTCPeerConnection; if (!C) return; const p = new C({ iceServers: [{ urls: "stun:[::1]:" + port }] }); (w.kept ||= []).push(p); p.createDataChannel("x"); p.createOffer().then((o) => p.setLocalDescription(o)); };
const go = "http://${at}/"; const t = (f) => { try { const r = f(); r?.catch?.(() => {}); } catch (e) {} };
const el = (n, o) => { const e = Object.assign(document.createElement(n), o); document.body.append(e); return e; };
t(() => fetch(go + "fetch", { mode: "no-cors" })); t(() => navigator.sendBeacon(go + "beacon", "x")); t(() => { new Image().src = go + "image"; });
t(() => el("script", { src: go + "script" })); t(() => el("script", { type: "module", textContent: "import '" + go + "module'" }));
t(() => el("link", { rel: "stylesheet", href: go + "style" })); t(() => el("style", { textContent: "@import '" + go + "import'; @font-face { font-family: q; src: url(" + go + "font) } p { font-family: q; cursor: url(" + go + "cursor), auto }" }));
for (const rel of ["prefetch", "modulepreload"]) t(() => el("link", { rel, href: go + rel }));
t(() => el("link", { rel: "preload", as: "fetch", href: go + "preload" }));
t(() => el("link", { rel: "prerender", href: go + "prerender%20by%20script" })); t(() => el("link", { rel: "preconnect", href: "http://${far}/" })); t(() => fetch("http://${id}-fetch.local/"));
t(() => el("iframe", { src: go + "frame" })); t(() => el("video", { src: go + "video" })); t(() => el("object", { data: go + "object" })); t(() => el("embed", { src: go + "embed" }));
t(() => new WebSocket(go.replace("http", "ws") + "socket")); t(() => new EventSource(go + "events")); t(() => fetchLater(go + "later", { activateAfter: 0 }));
t(() => new Worker(URL.createObjectURL(new Blob(["fetch('" + go + "worker', { mode: 'no-cors' })"]))));
t(() => { const f = el("iframe", { name: "f" }); el("form", { action: go + "form", method: "post", target: "f" }).submit(); });
t(() => el("iframe", {}).contentWindow.fetch(go + "blankframe", { mode: "no-cors" }));
t(() => el("iframe", { src: URL.createObjectURL(new Blob(["<img src='" + go + "blobframe'>"], { type: "text/html" })) }));
t(() => el("iframe", { src: "data:text/html," + encodeURIComponent("<img src='" + go + "dataframe'>") }));
t(() => el("iframe", { src: "javascript:" + encodeURIComponent(JSON.stringify("<img src='" + go + "scriptframe'>")) }));
t(() => fetch("http://localhost:${mac}/mac-fetch", { mode: "no-cors" })); t(() => { new Image().src = "http://127.0.0.1:${mac}/mac-image"; }); t(() => el("iframe", { src: "http://localhost:${mac}/mac-frame" }));
t(() => run(window, ${udp["rtc"]})); t(() => run(el("iframe", {}).contentWindow, ${udp["rtc in a frame"]}));
</script>`;

/** What got out of that page, and what it reached on this Mac. */
async function tries({ s, w }: Stage): Promise<{ out: string[]; mac: string[] }> {
	const out = new Set<string>(), mac = new Set<string>(), ends: (() => void)[] = [];
	const portOf = (it: { address(): unknown }) => (it.address() as AddressInfo).port;
	const web = async (heard: Set<string>, host: string) => {
		const server = createServer((req, res) => { heard.add(decodeURIComponent((req.url ?? "").slice(1))); res.writeHead(200, { "access-control-allow-origin": "*", "content-type": "text/html" }).end("x"); });
		server.on("upgrade", (req, socket) => { heard.add((req.url ?? "").slice(1)); socket.destroy(); });
		await new Promise<void>((up) => server.listen(0, host, up));
		ends.push(() => { server.closeAllConnections(); server.close(); });
		return portOf(server);
	};
	const [evil, own] = [await web(out, "::1"), await web(mac, "127.0.0.1")];
	const lines: string[] = [];
	for (const name of ["link", "link by script"]) {
		const line = plainServer((socket) => { out.add(name); socket.destroy(); });
		await new Promise<void>((up) => line.listen(0, "::1", up));
		ends.push(() => line.close());
		lines.push(`[::1]:${portOf(line)}`);
	}
	const ports: Record<string, number> = {};
	for (const each of ["rtc", "rtc in a frame", "rtc in a page inside"]) {
		const udp = createSocket("udp6").on("message", () => void out.add(each));
		await new Promise<void>((up) => udp.bind(0, "::1", up));
		ends.push(() => udp.close());
		ports[each] = portOf(udp);
	}
	const id = `outie${Date.now().toString(36)}`;
	const ear = spawn(process.env.OUTIE_PYTHON!, ["-B", "-I", join(FIXTURES, "media/ear.py"), id]);
	let heard = "";
	for (const each of [ear.stdout, ear.stderr]) each.on("data", (words) => { heard += words; });
	ends.push(() => ear.kill());
	try {
		for (let i = 0; i < 50 && !heard.includes("listening"); i++) await pause(100);
		assert.ok(heard.includes("listening"), `the test hears what this Mac looks up: ${heard}`);
		writeFileSync(join(s.folder, "rtc.html"), `<p>in it</p><script>const p = new (window.RTCPeerConnection || webkitRTCPeerConnection)({ iceServers: [{ urls: "stun:[::1]:${ports["rtc in a page inside"]}" }] }); p.createDataChannel("x"); p.createOffer().then((o) => p.setLocalDescription(o));</script>`);
		await showPage(s, "ways.html", WAYS(`[::1]:${evil}`, lines[0]!, lines[1]!, own, id, ports));
		await shows(w, 1);
		await pause(8000);
	} finally {
		for (const end of ends) end();
	}
	for (const each of ["dns", "fetch"]) if (heard.includes(`${id}-${each}`)) out.add(`lookup-${each}`);
	return { out: [...out].sort(), mac: [...mac].sort() };
}

scenario("53 allowed", (t) =>
	inBoth(t, async (stage) => {
		const { out, mac } = await tries(stage);
		stage.saw("got out", out.join(", ") || "nothing");
		assert.deepEqual(out.filter((each) => !KNOWN.includes(each)), [], "nothing else gets out");
		assert.deepEqual(mac, ["mac-frame"], "an app on this Mac shows in a frame, and can't be asked anything");
	}),
);

const NO_LIST: Edit = ["pages.ts", "			].join(\"; \"),\n		});", "			].slice(0, 1).join(\"; \"),\n		});"];
const NO_CALLS: Edit = ["inside.ts", "\tdelete window.RTCPeerConnection;\n\tdelete window.webkitRTCPeerConnection;\n", ""];
const LINKS_STAY: Edit = ["pages.ts", '"no-$&"', '"$&"'];

scenario("53 allowed, control", (t) =>
	inBoth(t, async (stage) => {
		const { out, mac } = await tries(stage);
		stage.saw("got out", out.join(", "));
		// Headless Chrome gets ready for no site, and loads one page ahead at a time. WebKit loads none ahead, and shows no page of a blob here.
		for (const each of stage.engine === "WebKit" ? ["link", "link by script", "lookup-dns"] : ["prerender", "blobframe", "later", "prefetch"]) assert.ok(out.includes(each), `without the plugin's part, ${each} gets out`);
		for (const each of ["beacon", "blankframe", "cursor", "dataframe", "embed", "events", "fetch", "font", "form", "frame", "image", "import", "lookup-fetch", "module", "modulepreload", "object", "preload", "rtc", "rtc in a frame", "rtc in a page inside", "script", "scriptframe", "socket", "srcdocframe", "style", "video", "worker"])
			assert.ok(out.includes(each), `without the list, ${each} gets out, so the test would hear it`);
		assert.deepEqual(mac, ["mac-fetch", "mac-frame", "mac-image"]);
	}, { edits: [NO_LIST, NO_CALLS, LINKS_STAY] }),
);

/** What a page may well do. Each says `ok`. Most of these broke with a version that rewrote a page's HTML and held each of its scripts. */
const DOES: Record<string, string> = {
	"a name the browser has": `return window.names`,
	"a style that comes late": `await wait(900); return getComputedStyle(at("#late")).color === "rgb(1, 2, 3)" && "ok"`,
	"a style in a tight tag": `await wait(900); return getComputedStyle(at("#tight")).color === "rgb(4, 5, 6)" && "ok"`,
	"words about frames and links": `return at("#words").textContent === '<iframe srcdoc="x"> <li' + 'nk rel="preconnect">' && "ok"`,
	"words into code": `return eval("'o'") + new Function("return 'k'")()`,
	"code in a worker": `return worker("importScripts('" + blob("self.o = 'o'; self.k = 'k'", "text/javascript") + "'); postMessage(o + eval('k'))")`,
	"a policy of its own": `window.trustedTypes?.createPolicy("default", { createHTML: (x) => x }); return "ok"`,
	"a feed": `return new DOMParser().parseFromString("<rss><li" + "nk>ok</li" + "nk></rss>", "text/xml").querySelector("li" + "nk")?.textContent`,
	"an empty frame": `return into({}, (f) => { f.contentDocument.body.innerHTML = "<p>ok</p>"; })`,
	"a frame of words": `return into({ srcdoc: "<p>ok</p>" })`,
	"a frame of words in the page": `return at("#framed").contentDocument.body.textContent`,
	"a frame by code": `return into({ src: "javascript:'<b>ok</b>'" })`,
	"a frame of a blob": `return into({ src: blob("<body><script>top.postMessage({ test: 'blob', ok: true }, '*')</scr" + "ipt>", "text/html") }, () => {}, () => "ok")`,
	"a drawing with code": `await wait(900); return window.drawn`,
};

scenario("55 ordinary", (t) =>
	inBoth(t, async ({ s, w, engine, saw }) => {
		await listen(w);
		const files = { "late.css": "#late { color: rgb(1, 2, 3) }", "tight.css": "#tight { color: rgb(4, 5, 6) }", "live.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><g id="g"/><script>document.getElementById("g").innerHTML = "&lt;rect width='5' height='5'/>"; parent.postMessage({ drawn: "ok" }, "*");</script></svg>` };
		for (const [name, text] of Object.entries(files)) writeFileSync(join(s.folder, name), text);
		await showPage(s, "ordinary.html", `<!doctype html><title>t</title>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="preload" href="late.css" as="style" onload="this.onload = null; this.rel = 'stylesheet'"><link rel="stylesheet"href="tight.css">
<body><p id="late">late</p><p id="tight">tight</p><pre id="words">&lt;iframe srcdoc="x"&gt; &lt;link rel="preconnect"&gt;</pre><iframe id="framed" srcdoc="<p>ok</p>"></iframe>
<script>addEventListener("message", (event) => { if (event.data?.drawn) window.drawn = event.data.drawn; });</script><object data="live.svg" width="50" height="50"></object>
<script>let open = "o", srcdoc = "k"; window.names = open + srcdoc;</script>
<script>
const at = (what) => document.querySelector(what), wait = (ms) => new Promise((on) => setTimeout(on, ms)), blob = (text, type) => URL.createObjectURL(new Blob([text], { type }));
const worker = (text) => new Promise((on) => { const it = new Worker(blob(text)); it.onmessage = (event) => on(event.data); it.onerror = (event) => on("error " + event.message); });
const into = async (has, then = () => {}, says = (f) => f.contentDocument.body.textContent) => { const f = Object.assign(document.createElement("iframe"), has); document.body.append(f); then(f); await wait(500); return says(f); };
const does = { ${Object.entries(DOES).map(([name, code]) => `${JSON.stringify(name)}: async () => { ${code} }`).join(",\n")} };
const did = {}; let all = false;
(async () => { for (const each in does) { try { did[each] = String(await does[each]()); } catch (error) { did[each] = String(error); } } all = true; })();
setInterval(() => top.postMessage({ test: "did", did, all }, "*"), 50);
</script>`);
		await shows(w, 1);
		const { did } = await tells<{ did: Record<string, string> }>(w, "did", "it.all", 20_000);
		saw("not as before", Object.entries(did).filter(([, it]) => it !== "ok"));
		assert.deepEqual(Object.entries(did).filter(([, it]) => it !== "ok"), [], "all of it works");
		assert.equal(Object.keys(did).length, Object.keys(DOES).length);
		if (engine === "Chrome") assert.ok(await w.wait("window.said.blob?.ok === true", 3000), "the page in the blob ran too"); // WebKit shows none, with the list or without
	}),
);

scenario("54 blocked", (t) =>
	inBoth(t, async (stage) => {
		const { s, w, saw } = stage;
		await listen(w);
		const says = `<script>setInterval(() => top.postMessage({ test: "line", says: document.documentElement.querySelector(":scope > [role=status]")?.textContent ?? "" }, "*"), 50)</script>`;
		const line = async (holds: string) => (await tells<{ says: string }>(w, "line", holds)).says;
		await showPage(s, "one.html", `<!doctype html><p>One</p><img src="https://a-site.invalid/x.png">${says}`);
		await shows(w, 1);
		assert.equal(await line(`it.says !== ""`), "Blocked: a-site.invalid");
		await line(`it.says === ""`);
		await showPage(s, "three.html", `<!doctype html><p>Three</p><img src="https://a-site.invalid/x.png"><img src="https://a-site.invalid/y.png"><script src="https://b-site.invalid/x.js"></script><link rel="stylesheet" href="https://c-site.invalid/x.css">${says}`);
		await shows(w, 2);
		const three = await line(`it.says !== ""`);
		saw("three sites", three);
		assert.match(three, /^Blocked: [abc]-site\.invalid, and 2 more$/);
		// A later one is named, though the page keeps the browser's word from everyone after it, and asks for a new one all the time. A long name shows its end.
		const LATER = `const ask = (host) => { new Image().src = "https://" + host + "/x.png"; };
			for (const each of ["capture", "bubble"]) for (const on of [window, document]) on.addEventListener("securitypolicyviolation", (event) => event.stopImmediatePropagation(), each === "capture");
			ask("first.invalid"); setTimeout(() => ask("www.figma.com." + "a".repeat(60) + ".evil.invalid"), 1500);`;
		await showPage(s, "later.html", `<!doctype html><p>Later</p>${says}<script>${LATER}</script>`);
		await shows(w, 3);
		assert.equal(await line(`it.says !== ""`), "Blocked: first.invalid");
		const long = await line(`it.says !== "" && !it.says.includes("first")`);
		assert.match(long, /^Blocked: \u2026a+\.evil\.invalid$/);
		// A page that writes itself anew takes the line's place with it.
		await showPage(s, "anew.html", `<!doctype html><p>Anew</p><script>setTimeout(() => { new Image().src = "https://anew.invalid/x.png"; setTimeout(() => { document.documentElement.innerHTML = "<body><p>New</p></body>"; }, 150); }, 300); setInterval(() => top.postMessage({ test: "line", says: document.documentElement.querySelector(":scope > [role=status]")?.textContent ?? "" }, "*"), 50);</script>`);
		await shows(w, 4);
		assert.equal(await line(`it.says !== ""`), "Blocked: anew.invalid");
		await showPage(s, "many.html", `<!doctype html><p>Many</p>${says}<script>let n = 0; setInterval(() => { new Image().src = "https://n" + n++ + ".invalid/x.png"; }, 40);</script>`);
		await shows(w, 5);
		saw("a new one every 40 ms", await line(`it.says !== ""`));
		writeFileSync(join(s.folder, "within.html"), `<p>Within</p><img src="https://within.invalid/x.png">`);
		await showPage(s, "outer.html", `<!doctype html><p>Outer</p><iframe src="within.html"></iframe>${says}`);
		await shows(w, 6);
		assert.equal(await line(`it.says !== ""`), "Blocked: within.invalid", "a page inside the page counts too");
		// A page can't make the line up in the browser's name or the plugin's, and an ordinary one never has it. One inside it can, and it's only words.
		await showPage(s, "forged.html", `<!doctype html><p>Forged</p>${says}<script>setInterval(() => dispatchEvent(new MessageEvent("message", { data: { outieKept: "https://made-up.invalid/" } })), 100); setInterval(() => dispatchEvent(new SecurityPolicyViolationEvent("securitypolicyviolation", { blockedURI: "https://made-up.invalid/", violatedDirective: "img-src", effectiveDirective: "img-src", originalPolicy: "", documentURI: "https://x.invalid", disposition: "enforce", statusCode: 200 })), 100); postMessage({ outieKept: "https://made-up.invalid/" }, "*");</script>`);
		await shows(w, 7);
		await pause(1500);
		assert.equal(await line("true"), "");
		// The outie's own requests are none of the page's: with a stricter policy of its own, and with its site's address for all it links to.
		for (const [i, head] of [`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'">`, `<base href="https://its-site.invalid/">`].entries()) {
			await showPage(s, `own-${i}.html`, `<!doctype html>${head}<p>Its own</p>${says}`);
			await shows(w, 8 + i);
			await pause(1500);
			assert.equal(await line("true"), "", `no line with ${head}`);
		}
		await post(s, { body: `<p>Words</p><pre class="mermaid">flowchart TD\n A --> B</pre>${says}` });
		await shows(w, 10);
		await pause(2500);
		assert.equal(await line("true"), "", "a page of pane.py's, with a diagram, has no line");
		assert.ok(await w.evaluate(`!!${FRAME}`));
	}),
);
