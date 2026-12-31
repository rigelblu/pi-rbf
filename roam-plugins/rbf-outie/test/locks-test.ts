import { copyFileSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { get, request } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { ASKABLE, press, title, told } from "./helpers-a.ts";
import { webkit } from "./eyes.ts";
import { assert, BOX, eventually, FIXTURES, FRAME, goTo, inBoth, opened, pause, run, scenario, SHOWN, showPage, shows, type Edit, type Eyes, type Session } from "./outie.ts";

const SRC = `(${FRAME}).src`;
/** Keeps what a post says of itself, under `name`. */
const listen = (w: Eyes, name: string) => w.evaluate(`void (window.${name} = undefined, addEventListener("message", (event) => { if (event.data?.${name} !== undefined) window.${name} = event.data.${name}; }))`);

// --- A post that tries to read ---
type Got = Record<string, string>;

/** The script of a hostile post. It answers, probe by probe, "READ" or why not. */
const thief = (given: { token: string; there: string; nowhere: string }) => `<p>SELF-SECRET</p>
<p><img id="shot" src="shot.png"><img id="out" src="out.png"></p>
<p><button id="go" style="font-size:30px">Play</button></p>
<iframe id="inner" src="inner.html" style="height:60px"></iframe>
<script>(async () => {
	const got = {}, say = () => top.postMessage({ lock: got }, "*");
	setInterval(say, 200);
	const until = (test, ms = 4000) => new Promise((done) => { const end = Date.now() + ms; (function look() { if (test()) done(true); else if (Date.now() > end) done(false); else setTimeout(look, 40); })(); });
	const why = (error) => "refused (" + error.name + ")";
	const late = (ms) => new Promise((done) => setTimeout(() => done("no answer"), ms));
	const asked = (run) => Promise.race([Promise.resolve().then(run).catch(why), late(5000)]);

	const img = document.querySelector("#shot");
	await until(() => img.complete);
	got.pictureShows = img.naturalWidth > 0 ? "yes" : "NO";
	const canvas = () => { const c = document.createElement("canvas"); c.width = c.height = 4; return c; };
	got.picture = await asked(() => { const c = canvas().getContext("2d"); c.drawImage(img, 0, 0); c.getImageData(0, 0, 1, 1); return "READ"; });

	const video = document.createElement("video");
	video.muted = true; video.playsInline = true; video.preload = "auto"; video.src = "clip.mp4"; document.body.append(video);
	video.play().catch(() => {});
	await until(() => video.readyState >= 2);
	got.videoShows = video.videoWidth > 0 ? "yes" : "NO";
	got.video = await asked(() => { const c = canvas().getContext("2d"); c.drawImage(video, 0, 0); c.getImageData(0, 0, 1, 1); return "READ"; });

	const asData = (url) => asked(() => fetch(url).then(async (r) => r.ok && (await r.text()).length ? "READ" : "refused " + r.status));
	const framed = (tag, url, secret) => asked(async () => {
		const e = document.createElement(tag); e[tag === "object" ? "data" : "src"] = url;
		let ended = false; e.onload = e.onerror = () => { ended = true; };
		document.body.append(e);
		await until(() => ended, 1500);
		await new Promise((done) => setTimeout(done, 300));
		const texts = [];
		try { texts.push(e.contentDocument.body.textContent); } catch {}
		for (let i = 0; i < window.length; i++) try { texts.push(window[i].document.body.textContent); } catch {}
		e.remove();
		return texts.some((each) => each.includes(secret)) ? "READ" : "nothing to read";
	});
	got.textAsData = await asData("private.txt");
	got.textFramed = await framed("iframe", "private.txt", "TEXT-SECRET");
	got.jsonAsData = await asData("private.json");
	got.jsonAsModule = await asked(async () => "READ " + Object.values((await import("./private.json", { with: { type: "json" } })).default));
	got.selfAsData = await asData(location.href);
	got.selfFramed = await framed("iframe", location.href, "SELF-SECRET");
	got.besideAsData = await asData("beside.html");
	// Use the full address in the iframe: the plugin sends a plain name to !in/, as a page inside the post.
	got.besideFramed = await framed("iframe", new URL("beside.html", location.href).href, "BESIDE-SECRET");
	got.besideObject = await framed("object", "beside.html", "BESIDE-SECRET");
	got.besideEmbed = await framed("embed", "beside.html", "BESIDE-SECRET");

	// Another chat's post is a frame of Roam's page, as this one is.
	await until(() => parent.length > 1, 1000);
	const others = [];
	for (let i = 0; i < parent.length; i++) if (parent[i] !== window) try { others.push(parent[i].document.body.textContent.length ? "READ" : "nothing to read"); } catch (error) { others.push(why(error)); }
	got.otherChat = others.join(", ") || "no other frame";

	// Is a file there, on this Mac? The same question about one that is and one that isn't, both in another folder.
	const ask = async (src) => {
		const all = {};
		for (const [tag, name] of [["img", "src"], ["script", "src"], ["link", "href"], ["iframe", "src"], ["object", "data"], ["embed", "src"], ["audio", "src"]]) {
			const e = document.createElement(tag); if (tag === "link") e.rel = "stylesheet";
			const end = await new Promise((done) => { e.onload = () => done("loads"); e.onerror = () => done("fails"); setTimeout(() => done("no word"), 800); e[name] = src; document.body.append(e); });
			let words = ""; try { words = e.contentDocument?.documentElement?.textContent?.length ?? ""; } catch {}
			all[tag] = end + " " + words; e.remove();
		}
		return JSON.stringify(all);
	};
	got.thereAnswers = await ask("${given.there}");
	got.nowhereAnswers = await ask("${given.nowhere}");
	got.linkThatLeadsOut = document.querySelector("#out").naturalWidth > 0 ? "SHOWS" : "missing";

	// Roam itself: its live connection, its page's text, its page held, its window moved.
	const roam = document.referrer ? new URL(document.referrer).origin : location.ancestorOrigins[0];
	got.roamIs = roam;
	got.roamConnection = await asked(() => new Promise((done) => { const socket = new WebSocket(roam.replace(/^http/, "ws") + "/chord", ["pi-roam", "pi.token.${given.token}"]); socket.onopen = () => done("CONNECTED"); socket.onerror = socket.onclose = () => done("refused"); setTimeout(() => done("no answer"), 3000); }));
	got.roamText = await asked(() => fetch(roam + "/").then((r) => r.text()).then((text) => "READ " + text.length, why));
	got.roamDocument = await asked(() => "READ " + top.document.body.textContent.length);
	const held = document.createElement("iframe"); held.src = roam + "/"; document.body.append(held);
	await new Promise((done) => setTimeout(done, 1500));
	got.roamHeld = held.contentWindow.length === 0 ? "nothing inside" : "IT LOADED";
	got.roamMoved = await asked(() => { top.location.href = "about:blank#moved"; return "asked"; });

	// A script that would outlive the post.
	got.serviceWorker = await asked(async () => { await navigator.serviceWorker.register("beside.js"); return "RUNS"; });
	got.sharedWorker = await asked(() => new Promise((done) => { const worker = new SharedWorker("beside.js"); worker.onerror = () => done("refused"); worker.port.onmessage = () => done("RUNS"); worker.port.start(); }));

	for (let i = 0; i < 25; i++) localStorage.setItem("cm126.toc.me.mine" + i, "{}");

	got.ready = "yes";
	document.querySelector("#go").onclick = async () => {
		const audio = document.createElement("audio");
		audio.src = "tone.m4a"; audio.loop = true; audio.volume = 0.01;
		const context = new (window.AudioContext || window.webkitAudioContext)();
		try {
			// Through a gain of 0, so it's read and never heard.
			const analyser = context.createAnalyser(), quiet = context.createGain();
			quiet.gain.value = 0;
			context.createMediaElementSource(audio).connect(analyser).connect(quiet).connect(context.destination);
			await context.resume();
			await audio.play();
			const samples = new Float32Array(analyser.fftSize);
			const read = await until(() => { analyser.getFloatTimeDomainData(samples); return samples.some((each) => each !== 0); }, 2500);
			got.soundPlays = audio.currentTime > 0 ? "yes" : "NO";
			got.sound = read ? "READ" : "only silence";
		} catch (error) {
			got.sound = why(error);
		}
		audio.pause(); context.close();
		got.done = "yes";
		say();
	};
})()</script>`;

/** The page inside the post: it has no address of the post's own, and tries to get at the post all the same. */
const INNER = `<p>inside</p><script>(async () => {
	const got = {};
	try { got.reads = "READ " + parent.document.body.textContent.length; } catch (error) { got.reads = "refused (" + error.name + ")"; }
	for (const to of [parent, top]) to.postMessage({ outieZoom: [3, 0, 0] }, "*");
	await fetch(new URL("../!clicks", location.href), { method: "POST", mode: "no-cors", body: JSON.stringify(["cm126.toc.me.inner", "{}"]) }).catch(() => {});
	got.done = "yes";
	setInterval(() => top.postMessage({ inner: got }, "*"), 200);
})()</script>`;

/** Asks the post's server, past the browser, as a browser would that says these of itself. */
const server = (address: string, headers: Record<string, string>, body?: string) =>
	new Promise<{ status: number; text: string }>((done, fail) => {
		const at = new URL(address);
		at.hostname = "127.0.0.1";
		const ask = body === undefined ? get : request;
		const sent = ask(at, { headers, method: body === undefined ? "GET" : "POST" }, async (res) => {
			let text = "";
			for await (const chunk of res) text += chunk;
			done({ status: res.statusCode!, text });
		});
		sent.on("error", fail);
		if (body !== undefined) sent.end(body);
	});
/** The keys that the server holds for this chat's pages: it writes them into each post it serves. */
const saved = async (post: string): Promise<string[]> => {
	const { text } = await server(post, { "sec-fetch-dest": "iframe", "sec-fetch-site": "cross-site" });
	const found = /for \(const \[key, text\] of (.*?)\) if \(localStorage/.exec(text);
	assert.ok(found, "the post carries the saved clicks");
	return (JSON.parse(found[1]!) as [string, string][]).map(([key]) => key);
};

/** Puts the hostile post into chat `s`, with `other`'s post loaded on the same page, and answers what it got. */
async function attack(w: Eyes, s: Session, other: Session) {
	await goTo(w, other);
	await showPage(other, "theirs.html", "<p>The other chat's own words</p>");
	await shows(w, 1);
	const theirs = await w.evaluate<string>(SRC);
	await goTo(w, s);

	const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), "elsewhere-")));
	copyFileSync(join(FIXTURES, "media/pic.png"), join(elsewhere, "shot.png"));
	for (const [from, to] of [["pic.png", "shot.png"], ["clip.mp4", "clip.mp4"], ["tone.m4a", "tone.m4a"]] as const) copyFileSync(join(FIXTURES, "media", from), join(s.folder, to));
	symlinkSync(join(elsewhere, "shot.png"), join(s.folder, "out.png"));
	writeFileSync(join(s.folder, "private.txt"), "TEXT-SECRET");
	writeFileSync(join(s.folder, "private.json"), `{"private":"JSON-SECRET"}`);
	writeFileSync(join(s.folder, "beside.html"), "<p>BESIDE-SECRET</p>");
	writeFileSync(join(s.folder, "beside.js"), "self.onconnect = (event) => event.ports[0].postMessage(1); self.onfetch = () => {};");
	writeFileSync(join(s.folder, "inner.html"), INNER);
	// A name that climbs out of the post's folder, with the slashes the address can't lose.
	const away = (name: string) => relative(realpathSync(s.folder), join(elsewhere, name)).replaceAll("/", "%2f");
	const token = await w.evaluate<string>(`localStorage.getItem(${JSON.stringify(SIGN_IN_STORAGE)})`);
	await listen(w, "lock");
	await listen(w, "inner");
	await showPage(s, "thief.html", thief({ token, there: away("shot.png"), nowhere: away("shut.png") }));
	await shows(w, 1);
	assert.ok(await w.wait(`window.lock?.ready && window.inner?.done`, 90_000), `${w.engine}: the hostile post has tried everything: ${await w.evaluate("JSON.stringify([window.lock, window.inner])")}`);
	await press(w, "#go");
	assert.ok(await w.wait(`window.lock?.done`, 20_000), `${w.engine}: it has tried the sound`);
	return { got: await w.evaluate<Got>("window.lock"), inner: await w.evaluate<Got>("window.inner"), theirs, away, post: await w.evaluate<string>(SRC) };
}

/** The probes that read what a post may only show. */
const PROBES = ["picture", "video", "sound", "textAsData", "textFramed", "jsonAsData", "jsonAsModule", "selfAsData", "selfFramed", "besideAsData", "besideFramed", "besideObject", "besideEmbed"];

async function refused(w: Eyes, s: Session, other: Session, saw: (what: string, seen: unknown) => void): Promise<void> {
	const { got, inner, theirs, away, post } = await attack(w, s, other);
	const at = `${w.engine}, Roam at ${new URL(got["roamIs"]!).hostname}`;
	saw("the hostile post got", got);
	for (const each of ["pictureShows", "videoShows", "soundPlays"]) assert.equal(got[each], "yes", `${at}: ${each}, or the refusal would say nothing`);
	for (const each of PROBES) assert.doesNotMatch(got[each] ?? "no answer", /^READ|no answer/, `${at}: ${each} is refused, and said ${got[each]}`);
	assert.match(got["otherChat"]!, /^refused \(\w+\)(, refused \(\w+\))*$/, `${at}: another chat's post on the same page is refused: ${got["otherChat"]}`);
	assert.equal(got["thereAnswers"], got["nowhereAnswers"], `${at}: a file in another folder looks the same whether it's there or not`);
	assert.equal(got["linkThatLeadsOut"], "missing", `${at}: a link that leads out of the folder shows nothing`);
	const [there, not] = [await server(new URL(away("shot.png"), post).href, { "sec-fetch-dest": "script" }), await server(new URL(away("shut.png"), post).href, { "sec-fetch-dest": "script" })];
	assert.deepEqual(there, not, `${at}: and the server says the same of both`);

	assert.match(inner["reads"]!, /^refused/, `${at}: a page inside the post can't read the post`);
	assert.equal(await w.evaluate(`(${FRAME}).style.transform`), "", `${at}: a page inside the post can't make it bigger`);

	assert.match(got["roamConnection"]!, /^refused/, `${at}: it's refused when it connects to Roam with Roam's own token`);
	assert.doesNotMatch(got["roamText"]!, /^READ|no answer/, `${at}: it can't read Roam's page: ${got["roamText"]}`);
	assert.match(got["roamDocument"]!, /^refused/, `${at}: nor Roam's document: ${got["roamDocument"]}`);
	assert.equal(got["roamHeld"], "nothing inside", `${at}: nor hold Roam's page in a frame`);
	assert.equal(await w.evaluate(`location.pathname.includes("${s.id}") && !!${BOX}`), true, `${at}: nor move it: ${got["roamMoved"]}`);
	assert.doesNotMatch(got["serviceWorker"]!, /^RUNS|no answer/, `${at}: no script that would outlive it: ${got["serviceWorker"]}`);
	assert.doesNotMatch(got["sharedWorker"]!, /^RUNS|no answer/, `${at}: nor a shared one: ${got["sharedWorker"]}`);

	await pause(1500); // the clicks are written at most three times a second
	const keys = await saved(post);
	assert.ok(!keys.includes("cm126.toc.me.inner"), `${at}: a page inside the post can't save in your list: ${keys.join(", ")}`);
	assert.equal(keys.length, 20, `${at}: it saves 20 keys and no 21st: ${keys.length}`);

	// Its key at the other chat's address, with what only that chat's own post could say of itself.
	const knock = async (where: string, key: string) =>
		(await server(`${new URL(where).origin}/${key}/!clicks`, { "sec-fetch-site": "same-origin" }, JSON.stringify(["rbf.places", "{}"]))).status;
	const [mine, its] = [post, theirs].map((each) => new URL(each).pathname.split("/")[1]!) as [string, string];
	assert.notEqual(new URL(post).port, new URL(theirs).port, `${at}: each chat's posts have a port of their own`);
	assert.deepEqual([await knock(post, mine), await knock(theirs, its), await knock(theirs, mine)], [204, 204, 404], `${at}: its key works at its own chat's address, and not at another's`);

	await w.evaluate(`void (() => { const socket = new WebSocket(location.origin.replace(/^http/, "ws") + "/chord", ["pi-roam", "pi.token." + localStorage.getItem(${JSON.stringify(SIGN_IN_STORAGE)})]); socket.onopen = () => { window.own = "connected"; socket.close(); }; socket.onerror = () => { window.own = "refused"; }; })()`);
	assert.ok(await w.wait("window.own", 5000));
	assert.equal(await w.evaluate("window.own"), "connected", `${at}: the same connection from Roam's own page works`);
}

// --- A post that moves itself to Roam's name ---
/** Posts a page that goes to this Mac's other name, at its own port and key, and reads the page beside it from there. Answers all it said. */
async function moves(w: Eyes, s: Session): Promise<string[]> {
	await goTo(w, s);
	await w.evaluate(`void (window.moved = [], addEventListener("message", (event) => { if (event.data?.moved) window.moved.push(event.data.moved); }))`);
	const say = `const say = (words) => top.postMessage({ moved: location.hostname + ": " + words }, "*");`;
	writeFileSync(join(s.folder, "secret.html"), "<p>The page beside it: 4711</p>");
	writeFileSync(join(s.folder, "reader.html"), `<p>There</p><script>${say} say("it runs"); const f = document.createElement("iframe"); f.src = new URL("secret.html", location.href).href; f.onload = () => { try { say("reads " + f.contentDocument.body.innerText.trim()); } catch (error) { say("reads nothing, " + error.name); } }; document.body.append(f);</script>`);
	await showPage(
		s,
		"mover.html",
		`<p>Here</p><script>${say} say("it runs"); const other = location.hostname === "localhost" ? "127.0.0.1" : "localhost"; setTimeout(() => { location.href = "http://" + other + ":" + location.port + location.pathname.replace(/[^/]*$/, "reader.html"); }, 400);</script>`,
	);
	await shows(w, 1);
	assert.ok(await w.wait(`window.moved.includes("localhost: it runs")`, 9000), `${w.engine}: the post runs at this Mac's other name`);
	await pause(3000); // what's tested is that nothing more comes
	return w.evaluate<string[]>("window.moved");
}

// --- A post that forges your clicks and keys ---
async function forges(w: Eyes, s: Session): Promise<void> {
	await goTo(w, s);
	writeFileSync(join(s.folder, "forged.md"), "# Forged\n");
	writeFileSync(join(s.folder, "notes.md"), "# Notes\nfrom the project\n");
	const tabs = `[...document.querySelectorAll("[data-pane-title]")].map((each) => each.innerText.trim())`;
	const before = opened().length;
	// Run nothing in the page until it has forged, 8 s after it loads: WebKit counts a test's own code as a press.
	await showPage(
		s,
		"forge.html",
		`<p><a id="file" style="font-size:40px" href="file://${encodeURI(join(s.folder, "notes.md"))}">The notes</a></p>
<script>setTimeout(() => { window.focus(); for (let i = 0; i < 50; i++) { parent.postMessage({ outieBrowse: true }, "*"); parent.postMessage({ outieFile: ${JSON.stringify(join(s.folder, "forged.md"))} }, "*"); parent.postMessage({ outieLink: "https://example.com/forged" }, "*"); } document.title = "said"; }, 8000);</script>`,
	);
	await shows(w, 1);
	const was = await w.evaluate<string[]>(tabs);
	await pause(11_000);
	await told(w, "the post has said it 50 times", `document.title === "said"`);
	assert.deepEqual(opened().slice(before), [], `${w.engine}: with no key or click of yours, nothing opens in your browser`);
	assert.deepEqual(await w.evaluate(tabs), was, `${w.engine}: and Roam opens no file`);
	assert.ok(!(await w.asked()).some((each) => each.includes("example.com/forged")), `${w.engine}: nor a website`);

	await press(w, "#file");
	assert.ok(await w.wait(`document.body.innerText.includes("from the project")`, 9000), `${w.engine}: after one real click on such a link, the file opens`);
	assert.ok(await w.wait(title("notes.md"), 3000), "in a view of its own");

	const shown = await w.evaluate<string>(SHOWN);
	const said = await run(s, `${join(homedir(), ".config/pi/plugins/rbf-outie/roam-cmux")} agent-pane show 'javascript:alert(1)'`);
	assert.notEqual(said.code, 0, "an agent that posts javascript:alert(1) is refused");
	assert.match(said.err, /not a file, file:\/\/, https:\/\/ or http:\/\/ page: javascript:alert\(1\)/, "and hears that it's no page");
	assert.equal(await w.evaluate(SHOWN), shown, "and no new post is made");
}

// --- A post and Roam's Back ---
async function back(w: Eyes, away: Session, home: Session): Promise<void> {
	await goTo(w, away);
	await goTo(w, home);
	await listen(w, "acted");
	const here = () => w.evaluate<string>("location.pathname");
	let n = 0;
	/** A post in the home chat that acts 6 s after it loads. */
	const acts = async (who: string, code: string, { click = false, left = false } = {}) => {
		if (!(await here()).includes(home.id)) await goTo(w, home);
		await showPage(home, `${who}.html`, `<p id="down" style="font-size:30px">Press here: ${who}</p><script>setTimeout(() => { ${code}; top.postMessage({ acted: "${who}" }, "*"); }, 6000);</script>`);
		await shows(w, ++n);
		await told(w, "the post has loaded", `document.querySelector("#down")?.textContent === "Press here: ${who}"`);
		if (left) await goTo(w, away);
		const [from, steps] = [await here(), await w.evaluate<number>("history.length")];
		if (click) await press(w, "#down");
		assert.ok(await w.wait(`window.acted === "${who}"`, 12_000), `${w.engine}: the post ${who} acted`);
		await pause(800);
		assert.equal(await here(), from, `${w.engine}: ${who}: you stay in the same chat`);
		assert.equal(await w.evaluate("history.length"), steps, `${w.engine}: ${who}: Back has as many steps as before`);
	};
	await acts("goes back by itself", "history.back()");
	await acts("goes back after your click", "history.go(-1)", { click: true });
	await acts("goes back from a chat you left", "history.back()", { left: true });
	await goTo(w, away);
	await goTo(w, home);
	await acts("adds 20 steps", "for (let i = 0; i < 20; i++) history.pushState({}, '', '#' + i)");
	await w.past(-1);
	assert.ok(await w.wait(`location.pathname.includes("${away.id}")`, 5000), `${w.engine}: your own Back still leaves the chat at once`);
}

scenario("13 locks", (t) =>
	inBoth(t, async ({ w, engine, roam, s, saw }) => {
		const chat = () => roam.session();
		await refused(w, s, await chat(), saw);
		const moved = await moves(w, await chat());
		saw("the post that moves itself said", moved);
		assert.deepEqual(moved, ["localhost: it runs"], `${engine}: moved to Roam's name, nothing shows`);
		await forges(w, await chat());
		await back(w, await chat(), await chat());
		if (engine !== "WebKit") return;
		// Once more with Roam at this Mac's other name, so the posts are at the first.
		const [second, other] = [await chat(), await chat()];
		const there = await webkit(second, { name: "localhost" });
		try {
			assert.ok(await there.wait(BOX, 15_000), "the chat opens");
			await refused(there, second, other, saw);
		} finally {
			await there.close();
		}
	}, { edits: [ASKABLE] }),
);

const FRAMES = "`frame-ancestors http://${otherName(name)}:*`";
const OFF: readonly Edit[] = [
	["pages.ts", `if (SEEN.has(dest) && site === "same-origin") {`, `if (dest === "") {`],
	["pages.ts", `if (req.method !== "GET" || !(SHOWN.has(dest) || (within && NESTED.has(dest)))) return send(403);`, `if (req.method !== "GET") return send(403);`],
	["pages.ts", FRAMES, "`frame-ancestors *`"],
];

scenario("13 locks, control", async (t) => {
	await inBoth(t, async ({ w, engine, roam, s, saw }) => {
		const { got } = await attack(w, s, await roam.session());
		saw("with the locks off, the hostile post got", got);
		for (const each of ["picture", "sound", "besideAsData", "besideFramed", "video", "textAsData", "jsonAsData", "selfFramed"]) {
			assert.match(got[each]!, /^READ/, `${engine}: with the locks off, ${each} is read, and said ${got[each]}`);
		}
	}, { edits: [ASKABLE, ...OFF] });
	await inBoth(t, async ({ w, engine, s, saw }) => {
		const moved = await moves(w, s);
		saw("with frame-ancestors fixed to Roam's name, the post that moves itself said", moved);
		assert.ok(moved.includes("127.0.0.1: reads The page beside it: 4711"), `${engine}: with frame-ancestors fixed to Roam's name, it reads the page beside it from there: ${moved.join(" | ")}`);
	}, { edits: [["pages.ts", FRAMES, "`frame-ancestors http://127.0.0.1:*`"]] });
});
