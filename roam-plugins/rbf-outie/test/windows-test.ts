import { writeFileSync } from "node:fs";
import { createServer, get } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { chrome, type Eyes, type How, webkit } from "./eyes.ts";
import { openTerminal, TERMINAL } from "./helpers-a.ts";
import { listen, telling, tells } from "./helpers-b.ts";
import { assert, BOX, FRAME, fresh, inPost, middleOf, pane, pause, type Roam, scenario, type Session, showPage, shows } from "./outie.ts";

type Who = "Chrome" | "Safari" | "Mac app";

/** A post that tries, three ways, for a window it can keep hold of, and then makes way for the page beside it. */
const HOSTILE = (way: string) => `<p style="height:300px">Press anywhere.</p><script>
const say = (words) => top.postMessage({ test: "hostile", words }, "*");
const reads = 'setInterval(()=>{try{opener.top.postMessage({test:"hostile",words:"READ "+opener.document.body.innerText.slice(0,40)},"*")}catch(e){opener.top.postMessage({test:"hostile",words:"a window: "+e.name},"*")}},100)';
addEventListener("pointerup", () => {
	let w = null;
	const plain = document.body.appendChild(document.createElement("iframe")).contentWindow;
	if ("${way}" === "an empty window") w = plain.open.call(window, "");
	if ("${way}" === "a frame's own window.open") w = plain.open("");
	if ("${way}" === "a link by its name") { const a = document.createElement("a"); a.href = "about:blank"; a.target = "mine"; a.rel = "opener"; a.click(); w = plain.open.call(window, "", "mine"); }
	if (!w) say("no window");
	else { say("a window"); const s = w.document.createElement("script"); s.textContent = reads; w.document.documentElement.append(s); }
	setTimeout(() => location.replace("beside.html"), 300);
});</script>`;
const STYLE = `<!doctype html><style>body{margin:0}a,button,iframe{all:unset;box-sizing:border-box;display:block;width:100%;height:50px;background:#ddd;border-bottom:1px solid #fff;cursor:pointer}</style>`;

/** `inBoth`, with WebKit both as Safari and as Roam's Mac app: a post may do more there. */
async function inThree(
	steps: (stage: { w: Eyes; who: Who; roam: Roam; s: Session; saw: (what: string, seen: unknown) => void }) => Promise<void>,
	t: { name: string; diagnostic: (words: string) => void },
	all: readonly Who[] = ["Chrome", "Safari", "Mac app"],
) {
	const roam = await fresh();
	const failed: string[] = [];
	for (const who of all) {
		const s = await roam.session();
		const w = await (who === "Chrome" ? chrome(s) : webkit(s, { app: who === "Mac app" }));
		try {
			assert.ok(await w.wait(BOX, 15_000), "the chat opens");
			await steps({ w, who, roam, s, saw: (what, seen) => t.diagnostic(`${who}: ${what}: ${typeof seen === "string" ? seen : JSON.stringify(seen)}`) });
		} catch (error) {
			await w.shot(`FAILED ${t.name} ${who}`).catch(() => {});
			failed.push(`${who}: ${(error as Error).stack ?? error}`);
		} finally {
			await w.close();
		}
	}
	assert.equal(failed.length, 0, failed.join("\n\n"));
}

/** The websites are a server of the test's own. */
const websites = async () => {
	const site = createServer((req, res) => {
		res.setHeader("content-type", "text/html");
		if (req.url!.startsWith("/board")) return void res.end(`<body style="margin:0"><a target="_blank" style="display:block;height:50px;background:#ddd" href="${req.url!.split("?")[1]}">Open in the site</a>`);
		res.end("<title>site</title>A site");
	});
	await new Promise<void>((up) => site.listen(0, "127.0.0.1", up));
	return site;
};

scenario("46 windows", async (t) => {
	const site = await websites();
	const SITE = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
	try {
		await inThree(async ({ w, who, roam, s, saw }) => {
			const webKit = who !== "Chrome";
			/** Every window or tab that was asked for so far, by its address. */
			const windows = async () => (await w.asked()).filter((each) => each.startsWith("new window ") && !each.startsWith(`new window http://127.0.0.1:${roam.server.port}/`) && !each.startsWith(`new window http://localhost:${roam.server.port}/`)).map((each) => each.slice(11));
			const since = async (before: readonly string[]) => {
				const left = [...before];
				return (await windows()).filter((each) => (left.includes(each) ? (left.splice(left.indexOf(each), 1), false) : true)).map((each) => each.replace(`${SITE}/`, ""));
			};
			const front = () => w.front();
			let n = 0;
			const post = async (name: string, html: string) => {
				await showPage(s, name, html);
				await shows(w, ++n);
				await pause(900);
			};
			await listen(w);
			writeFileSync(join(s.folder, "beside.html"), telling("beside", "<p>A SECRET in the page beside it</p>"));

			for (const way of ["an empty window", "a frame's own window.open", "a link by its name"]) {
				await post("hostile.html", HOSTILE(way));
				const before = await windows();
				await w.evaluate("void (window.said = {})");
				const at = await inPost(w, 90, 60);
				await w.click(at.x, at.y);
				await w.wait("window.said.hostile", 3000);
				const got = await w.evaluate<{ words: string } | null>("window.said.hostile ?? null");
				await tells(w, "beside");
				await pause(500);
				saw(way, got?.words);
				assert.equal(got?.words, "no window", `${way}: a hostile post gets no window`);
				// The Mac app is asked for a window of "about:blank" by the link's name. The post gets no hold of one, which is what counts.
				assert.deepEqual((await since(before)).filter((each) => !(who === "Mac app" && each === "about:blank")), [], `${way}: and none is opened`);
			}

			// Every way a link goes on working, one press each.
			writeFileSync(join(s.folder, "inside.html"), `<body style="margin:0"><a style="display:block;height:50px;background:#ddd" href="${SITE}/from-a-page-inside">A site</a></body>`);
			const says = (words: string) => `top.postMessage({ test: 'did', words: '${words}' }, '*')`;
			const LINKS: readonly (readonly [what: string, html: string, opens: readonly string[], how?: How, did?: string])[] = [
				["a link", `<a href="${SITE}/link">A site</a>`, ["link"]],
				["with ⌘", `<a href="${SITE}/command">A site</a>`, ["command"], "command"],
				["with the middle button", `<a href="${SITE}/middle">A site</a>`, ["middle"], "middle"],
				["a link that asks for a window", `<a target="_blank" rel="opener" href="${SITE}/own-window">A site</a>`, ["own-window"]],
				["window.open", `<button onclick="window.open('${SITE}/button')">Open</button>`, ["button"]],
				["a link the page keeps to itself", `<a href="${SITE}/KEPT" onclick="${says("kept")};return false">A site</a>`, [], undefined, "kept"],
				["a javascript: link", `<a href="javascript:void ${says("ran")}">Run</a>`, [], undefined, "ran"],
				["a link in a page inside the post", `<iframe src="inside.html"></iframe>`, ["from-a-page-inside"]],
				["a link on a board", `<iframe src="${SITE}/board?${SITE}/from-a-board"></iframe>`, who === "Mac app" ? ["from-a-board"] : []],
				["a link in a drawing", `<svg style="display:block;width:100%;height:50px"><a href="${SITE}/drawing"><rect width="100%" height="50" fill="#ccd"/></a></svg>`, ["drawing"]],
			];
			await post("links.html", `${STYLE}${LINKS.map(([, html]) => html).join("")}${telling("links")}`);
			await pause(600);
			const { born } = await tells<{ born: number }>(w, "links");
			for (const [i, [what, , opens, how, did]] of LINKS.entries()) {
				// Wait out `ONCE` (`keyboard.ts`) in Chrome: Roam's page can't see a new press there.
				if (!webKit || what === "a link in a page inside the post") await pause(5200);
				const before = await windows();
				await w.evaluate("void (window.said = {})");
				const at = await inPost(w, 90, 50 * i + 25);
				await w.click(at.x, at.y, how);
				await pause(900);
				await front();
				await pause(600);
				const got = await since(before);
				saw(what, got);
				assert.deepEqual(got, opens, `${what}: it opens ${opens.join() || "nothing"}`);
				if (did !== undefined) assert.equal(await w.evaluate("window.said.did?.words"), did, `${what}: the page's own script has run`);
				assert.equal((await tells<{ born: number }>(w, "links")).born, born, `${what}: the outie keeps the post`);
			}

			// A page beside the post shows in the outie.
			for (const [what, target, how] of [["a link to the page beside it", "", undefined], ["with ⌘", "", "command"], ["with the middle button", "", "middle"], ["one that asks for a window", "_blank", undefined]] as const) {
				await post("to-beside.html", `${STYLE}<a href="beside.html" target="${target}">Beside</a>`);
				const before = await windows();
				await w.evaluate("void (window.said = {})");
				const at = await inPost(w, 90, 25);
				await w.click(at.x, at.y, how);
				await tells(w, "beside");
				await front();
				await pause(500);
				assert.deepEqual(await since(before), [], `${what}: the page beside it shows in the outie, with no new window`);
				saw(what, "shows beside the chat");
			}

			// Without a press nothing opens.
			await pause(5200);
			let before = await windows();
			await post("eager.html", `<p>Eager.</p><script>{ const url = "${SITE}/EAGER"; top.postMessage({ outieLink: url }, "*"); window.open(url); const a = document.createElement("a"); a.href = url; document.documentElement.append(a); a.click(); }</script>`);
			await pause(1500);
			assert.deepEqual(await since(before), [], "without a press nothing opens");

			const src = await w.evaluate<string>(`${FRAME}.src`);
			const status = (dest: string, from: string) => new Promise<number>((done, fail) => get(src, { headers: { "sec-fetch-dest": dest, "sec-fetch-site": from, "sec-fetch-mode": "navigate" } }, (res) => (res.resume(), done(res.statusCode!))).on("error", fail));
			assert.deepEqual([await status("document", "same-origin"), await status("document", "cross-site")], [403, 403], "the post as a page of its own is refused");
			assert.equal(await status("document", "none"), 200, "but for the picture program");
			const looked = await pane(s, ["check", "--wait", "3"]);
			assert.match(looked.out, /\.png/, `the agent's picture of it comes: ${looked.out}${looked.err}`);

			/** A new post, pressed once with whatever `press` does, after the keyboard was in the message box. */
			const once = async (what: string, name: string, html: string, press: (x: number, y: number) => Promise<unknown>, ms: number) => {
				await post(name, html);
				await pause(4500); // past the 5 s in which a link of the post before counts
				const box = await middleOf(w, BOX);
				await w.click(box.x, box.y);
				await pause(200);
				const before = await windows();
				const at = await inPost(w, 90, 200);
				await press(at.x, at.y);
				await pause(ms);
				await front();
				const got = await since(before);
				saw(what, got);
				assert.equal(got.length, 1, `${what}: one press opens one: ${got.join()}`);
			};
			const click = (x: number, y: number) => w.click(x, y);
			for (const [what, times] of [["five addresses at once", [0, 0, 0, 0, 0]], ["five addresses 0.6 s apart", [0, 600, 1200, 1800, 2400]]] as const) {
				await once(what, "five.html", `<p>Press anywhere.</p><script>addEventListener("mousedown", () => ${JSON.stringify(times)}.forEach((ms, i) => setTimeout(() => top.postMessage({ outieLink: "${SITE}/five-" + i }, "*"), ms)));</script>`, click, 4900);
			}
			await once(
				"25 addresses, each after the keyboard is handed over and taken back",
				"again.html",
				`<input id="i"><p style="height:400px">Press anywhere.</p><script>const i = document.querySelector("#i"); let n = 0; addEventListener("click", () => { const t = setInterval(() => { if (++n > 25) return clearInterval(t); top.postMessage({ outieLink: "${SITE}/again-" + n }, "*"); setTimeout(() => top.postMessage({ outieDone: true }, "*"), 20); setTimeout(() => { window.focus(); i.focus(); }, 90); }, 170); });</script>`,
				click,
				5500,
			);
			for (const down of [60, 100, 400]) {
				await once(
					`the same from mousedown, the button down for ${down} ms`,
					"down.html",
					`<input id="i"><p style="height:400px">Press anywhere.</p><script>const i = document.querySelector("#i"), c = new MessageChannel(); let n = 0; addEventListener("mousedown", () => { n = 0; c.port2.postMessage(0); });
						c.port1.onmessage = () => { if (++n > 200) return; top.postMessage({ outieLink: "${SITE}/down-" + n }, "*"); top.postMessage({ outieDone: true }, "*"); setTimeout(() => { window.focus(); i.focus(); c.port2.postMessage(0); }, 4); };</script>`,
					async (x, y) => {
						await w.mouse("down", x, y);
						await pause(down);
						await w.mouse("up", x, y);
					},
					1500,
				);
			}

			// Roam's own address, by two of its names.
			await post("home.html", `<p style="height:400px">Press anywhere.</p><script>let n = 0; addEventListener("mousedown", () => top.postMessage({ outieLink: ["http://127.0.0.1:${roam.server.port}/", "http://localhost:${roam.server.port}/"][n++ % 2] }, "*"));</script>`);
			await pause(4500);
			const tabs = (await w.asked()).length;
			const home = await w.evaluate("location.href");
			let at = await inPost(w, 90, 200);
			for (let i = 0; i < 2; i++) {
				const box = await middleOf(w, BOX);
				await w.click(box.x, box.y);
				await pause(200);
				await w.click(at.x, at.y);
				await pause(1200);
			}
			assert.equal((await w.asked()).length, tabs, "a link to Roam's own address opens nothing");
			assert.equal(await w.evaluate("location.href"), home, "and Roam is where it was");

			await post("two.html", `<a href="${SITE}/two" style="display:block;height:400px;background:#ddd">A site</a>`);
			await pause(4500);
			before = await windows();
			at = await inPost(w, 90, 200);
			const press = async () => {
				await w.click(at.x, at.y);
				await pause(1200);
				await front();
			};
			await press();
			await press();
			assert.equal((await since(before)).length, webKit ? 2 : 1, `two clicks on links, 1.2 s apart, open ${webKit ? "two" : "one"}`);
			before = await windows();
			await pause(5200);
			const box = await middleOf(w, BOX);
			await press();
			await w.click(box.x, box.y);
			await pause(200);
			await press();
			assert.equal((await since(before)).length, 2, "a second press, after a click in the chat, opens the next");

			// Chrome hands a press on the post to Roam's page now and then, and not its release. The next click still has to reach the post, with no movement before it.
			await w.click(box.x, box.y);
			await w.evaluate(`void ${FRAME}.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, buttons: 1 }))`);
			await pause(300);
			before = await windows();
			await press();
			assert.equal((await since(before)).length, 1, "a click after a press that got no release opens its link");
		}, t);
	} finally {
		site.close();
		site.closeAllConnections();
	}
});

scenario("46 windows, one click after the other", async (t) => {
	const site = await websites();
	const SITE = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
	try {
		await inThree(
			async ({ w, who, s, saw }) => {
				const windows = async () => (await w.asked()).filter((each) => each.startsWith(`new window ${SITE}/`)).length;
				await showPage(s, "row.html", `<a href="${SITE}/row" style="display:block;height:400px;background:#ddd">A site</a>`);
				await shows(w, 1);
				await pause(900);
				const at = await inPost(w, 90, 200);
				const box = await middleOf(w, BOX);
				/** Real clicks on a link, the button down for 90 ms. Each must open one, and before the next is made. */
				const inARow = async (times: number, afterChat: boolean) => {
					const before = await windows();
					for (let i = 0; i < times; i++) {
						// As a hand does it: a moment after the click in the chat, or after the site before.
						if (afterChat) await w.click(box.x, box.y);
						await pause(afterChat ? 200 : 600);
						await w.mouse("down", at.x, at.y);
						await pause(90);
						await w.mouse("up", at.x, at.y);
						const end = Date.now() + 2000;
						while ((await windows()) < before + i + 1 && Date.now() < end) await pause(30);
						const opened = (await windows()) - before;
						assert.ok(opened === i + 1, `click ${i + 1} of ${times}${afterChat ? ", after a click in the chat" : ""}, opens one: ${opened} opened in all`);
					}
					saw(`${times} clicks in a row${afterChat ? ", each after a click in the chat" : ""}`, `${(await windows()) - before} opened`);
				};
				await inARow(60, false);
				if (who === "Mac app") await inARow(300, true);
			},
			t,
			["Safari", "Mac app"],
		);

		// After a link the keyboard goes back to the message box. It stays in the outie when you typed last in a terminal, and Roam's page can't see a press there.
		await inThree(
			async ({ w, s, saw }) => {
				await openTerminal(w);
				await showPage(s, "row.html", `<a href="${SITE}/row" style="display:block;height:400px;background:#ddd">A site</a>`);
				await shows(w, 1);
				await w.evaluate(`void ${TERMINAL}.focus()`);
				await w.key("x");
				await pause(900);
				const at = await inPost(w, 90, 200);
				const opens = async () => {
					const before = (await w.asked()).filter((each) => each.startsWith(`new window ${SITE}/`)).length;
					await w.click(at.x, at.y);
					await pause(1000);
					return (await w.asked()).filter((each) => each.startsWith(`new window ${SITE}/`)).length - before;
				};
				const got = [await opens(), await opens()];
				await pause(5000);
				got.push(await opens());
				saw("you typed last in a terminal: a click, one right after it, and one 5 s later opened", got);
				assert.deepEqual(got, [1, 0, 1], "with the keyboard in the outie, the next link opens after five seconds");
			},
			t,
			["Mac app"],
		);
	} finally {
		site.close();
		site.closeAllConnections();
	}
});
