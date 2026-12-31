// What another device shows over a slow link, over none, after Roam or the plugin has changed, and for each kind of page.
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { TestContext } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { ASKABLE, ask as inPost, told } from "./helpers-a.ts";
import { type Afar, COMPUTER, device, elsewhere, FRONT, hear, heard, HTTP, more, Network, PHONE, srcOf, statusOf, tap, toPost, toTab, turnOn } from "./network.ts";
import { webkit } from "./eyes.ts";
import { assert, type Edit, eventually, FIXTURES, FRAME, fresh, goTo, middleOf, pane, pause, post, scenario, type Session, show, showPage, SHOWN, WORDS } from "./outie.ts";

const SAYS = (what: string) => `<body style="background:#246;color:#fff"><p>${what}</p><script>setInterval(() => top.postMessage({ says: { what: "${what}", at: performance.timeOrigin } }, "*"), 100)</script>`;
/** Whether the post's frame can be seen. */
const SIGHT = `(() => { const frame = ${FRAME}; return !!frame && getComputedStyle(frame.parentElement).visibility !== "hidden"; })()`;
/** Until something shows. Fails if the frame is in sight while nothing of the post is: that's an empty page. */
const AGAIN = `[...document.querySelectorAll("[data-outie-spot] button")].at(-1)`;

/** How far the words stand out from what's behind them. */
const STANDS_OUT = `(() => {
	const words = document.querySelector("[data-outie-spot] [role=status]");
	const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
	const rgb = (colour) => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = colour; canvas.fillRect(0, 0, 1, 1); return [...canvas.getImageData(0, 0, 1, 1).data]; };
	let behind = [255, 255, 255, 255];
	const under = []; for (let each = words; each; each = each.parentElement) under.push(rgb(getComputedStyle(each).backgroundColor));
	for (const each of under.reverse()) if (each[3] > 0) behind = each;
	let alpha = 1; for (let each = words; each; each = each.parentElement) alpha *= Number(getComputedStyle(each).opacity);
	const front = rgb(getComputedStyle(words).color).map((each, i) => each * alpha + behind[i] * (1 - alpha));
	const light = (colour) => colour.slice(0, 3).map((each) => (each /= 255) <= 0.03928 ? each / 12.92 : ((each + 0.055) / 1.055) ** 2.4).reduce((sum, each, i) => sum + each * [0.2126, 0.7152, 0.0722][i], 0);
	const [a, b] = [light(front), light(behind)].sort((x, y) => y - x);
	return (a + 0.05) / (b + 0.05);
})()`;

scenario("slow link", (t) =>
	elsewhere(t, async ({ w, engine, roam, net, s: home, saw }) => {
		await hear(w, "says");
		const chat = async (what: string) => {
			const each = await roam.session();
			await showPage(each, "says.html", SAYS(what));
			await w.evaluate("void (window.says = null)");
			return each;
		};
		const words = () => w.evaluate<string>(WORDS);
		const shows = (what: string, ms: number) => heard(w, "says", `said.what === "${what}"`, ms);

		// The first words come 4 s late.
		const late = await chat("late");
		net.wait = 4000;
		await goTo(w, late);
		await pause(400);
		assert.equal(await w.evaluate(SIGHT), false, `${engine}: no empty page meanwhile`);
		await pause(1400);
		assert.equal(await words(), "Opening this page", engine);
		assert.ok((await w.evaluate<string>(`document.querySelector("[data-outie-spot] [role=status]")?.getAttribute("role")`)) === "status", `${engine}: a screen reader hears it`);
		for (const dark of [false, true]) {
			await w.dark(dark);
			await pause(300);
			const by = await w.evaluate<number>(STANDS_OUT);
			assert.ok(by >= 4.5, `${engine}, ${dark ? "dark" : "light"}: the words stand out ${by.toFixed(1)} to 1`);
			await w.shot(`elsewhere-opening-${dark ? "dark" : "light"}-${engine}`);
		}
		await w.dark(false);
		await shows("late", 9000);
		assert.equal(await w.evaluate(SIGHT), true);

		// No link.
		net.wait = 0;
		await goTo(w, home);
		const none = await chat("none");
		net.cut = true;
		await goTo(w, none);
		await pause(3000);
		assert.equal(await words(), "Opening this page", `${engine}: no link, after 3 s`);
		await pause(8000);
		assert.equal(await words(), "This page didn't open. Try again", `${engine}: after 11 s`);
		const high = await w.evaluate<number>(`${AGAIN}.getBoundingClientRect().height`);
		assert.ok(high >= 48, `${engine}: Try again is ${high} px high`);
		await w.shot(`elsewhere-late-${engine}`);
		const again = async () => {
			const at = await middleOf(w, AGAIN);
			await tap(w, at.x, at.y);
		};
		await again();
		await pause(1500);
		assert.equal(await words(), "Opening this page", `${engine}: a tap, still no link`);
		await pause(9500);
		assert.equal(await words(), "This page didn't open. Try again", engine);
		net.cut = false;
		await again();
		await shows("none", 2000);

		// The device says it's back on its network.
		await goTo(w, home);
		const back = await chat("back");
		net.cut = true;
		await goTo(w, back);
		await pause(2000);
		net.cut = false;
		await w.evaluate(`void dispatchEvent(new Event("online"))`);
		await shows("back", 2000);

		// You leave, and come back once the link is there.
		await goTo(w, home);
		const left = await chat("left");
		net.cut = true;
		await goTo(w, left);
		await pause(1500);
		await goTo(w, home);
		net.cut = false;
		await pause(10_500);
		await goTo(w, left);
		if ((await w.evaluate(FRONT)) === "the chat") await toTab(w, "Outie");
		await shows("left", 3000);
		saw("answers", net.answered.length);
	}),
);

const CLICKS = `<p>clicks</p><script>addEventListener("message", ({ data }) => { if (data?.set) localStorage.setItem("cm126.toc.me.n", data.set); }); setInterval(() => top.postMessage({ clicks: localStorage.getItem("cm126.toc.me.n") ?? "none" }, "*"), 100)</script>`;
scenario("lost click", (t) =>
	elsewhere(
		t,
		async ({ w, engine, net, s }) => {
			await hear(w, "clicks");
			await toPost(w);
			net.cut = true;
			for (const each of ["one", "two"]) {
				await w.evaluate(`void ${FRAME}.contentWindow.postMessage({ set: "${each}" }, "*")`);
				await pause(200);
			}
			await heard(w, "clicks", `said === "two"`, 1000);
			await pause(1000);
			net.cut = false;
			await pause(7000);
			const mac = await webkit(s);
			try {
				await hear(mac, "clicks");
				assert.equal(await heard(mac, "clicks"), "two", `${engine}: the agent's Mac has the last click`);
			} finally {
				await mac.close();
			}
		},
		{ first: (s) => showPage(s, "clicks.html", CLICKS) },
	),
);

scenario("states", (t) =>
	elsewhere(t, async ({ w, engine, roam }) => {
		const chats: [what: string, make: (s: Session) => Promise<unknown>, seen: RegExp | true][] = [
			["a post whose file is gone", async (s) => (await showPage(s, "gone.html", "<p>soon gone</p>"), rmSync(join(s.folder, "gone.html"))), /This page's file isn't on the agent's Mac now/],
			["only coloured boxes", (s) => showPage(s, "boxes.html", `<!doctype html><title>boxes</title><div style="height:40vh;background:#246"></div><div style="height:40vh;background:#a53"></div>`), true],
			["an app inside a post", (s) => showPage(s, "app.html", `<p>around the app</p><iframe src="http://localhost:48999/"></iframe>`), /around the app/],
			["an app by itself", (s) => show(s, "http://localhost:48999/"), /This app runs on the agent's Mac and shows only there/],
			["a website", (s) => show(s, "https://example.com/"), /Open example\.com in your browser/],
			["cleared", async (s) => (await post(s), await pane(s, ["clear", "--agent", "agy", "--turn", "1"])), /Nothing to answer right now/],
		];
		for (const [what, make, seen] of chats) {
			const each = await roam.session();
			await make(each);
			await goTo(w, each);
			await toPost(w);
			await pause(900);
			const words = () => inPost<string>(w, `document.body.innerText + " " + [...document.querySelectorAll("iframe")].map((each) => each.srcdoc).join(" ")`);
			if (seen !== true) assert.match(await words(), seen, `${engine}: ${what}`);
			if (what === "an app inside a post") assert.match(await words(), /This app runs on the agent's Mac and shows only there/, engine);
			await w.shot(`elsewhere-state ${what} ${engine}`);
			await pause(11_000);
			assert.equal(await w.evaluate(FRONT), "the post", `${engine}: ${what}, still after 12 s: ${await w.evaluate(WORDS)}`);
		}
	}, { edits: [ASKABLE], engines: ["WebKit"] }),
);

const media = (name: string) => join(FIXTURES, "media", name);
scenario("kinds of posts", async (t) => {
	for (const size of [PHONE, COMPUTER])
		await elsewhere(
			t,
			async ({ w, engine, roam }) => {
				const s = await roam.session();
				for (const name of ["pic.png", "clip.mp4"]) copyFileSync(media(name), join(s.folder, name));
				writeFileSync(join(s.folder, "notes.md"), "# Notes in a text file\n");
				writeFileSync(join(s.folder, "one.pdf"), "%PDF-1.4\n");
				const shown = async (name: string) => {
					await show(s, `file://${join(s.folder, name)}`);
					if (name === "pic.png") await goTo(w, s);
					await toPost(w);
					await pause(900);
				};
				for (const [name, look] of [["pic.png", `document.querySelector("img").naturalWidth > 0`], ["clip.mp4", `document.querySelector("video").readyState >= 1`], ["notes.md", `!!document.querySelector("iframe")`], ["one.pdf", `document.body.innerText.includes("A PDF doesn't show here. It opens on the agent's Mac")`]] as const) {
					await shown(name);
					await told(w, `${name} shows`, look);
					await w.shot(`elsewhere-kind ${name} ${engine} ${size[0]}`);
					if (size === PHONE) await pause(10_500);
					assert.equal(await w.evaluate(FRONT), "the post", `${engine}: ${name}: ${await w.evaluate(WORDS)}`);
				}
				// A page from another folder has another key.
				const key = (await srcOf(w)).pathname.split("/")[1];
				mkdirSync(join(s.folder, "deep"));
				await showPage(s, "deep/there.html", "<p>from another folder</p>");
				await told(w, "the page from another folder", `document.body.innerText.includes("from another folder")`);
				assert.notEqual((await srcOf(w)).pathname.split("/")[1], key, engine);
			},
			{ edits: [ASKABLE], size, engines: ["WebKit"] },
		);
});

const FIGMA = "https://www.figma.com/design/nrPSsILSYjesyc5UHjYYa4/Embed-Kit-2-0-examples?node-id=1-2";
scenario("what a post holds", (t) =>
	elsewhere(
		t,
		async ({ w, engine, s, saw }) => {
			await post(s, { more: ["--diagram", join(FIXTURES, "flow.mmd"), "--diff", join(FIXTURES, "change.diff")] });
			await toPost(w, 1);
			await told(w, "the diagram is drawn", `!!document.querySelector("svg")`, 20_000);
			await told(w, "the diff is drawn", `!!document.querySelector("diffs-container, [data-diff] *, .diff")`, 20_000);
			await w.shot(`elsewhere-holds-drawn-${engine}`);
			const names = ["clip.mp4", "tone.m4a", "tone.mp3"];
			for (const name of ["pic.png", ...names]) copyFileSync(media(name), join(s.folder, name));
			await showPage(s, "holds.html", `<p>holds</p><img src="pic.png">${names.map((name) => (name.endsWith("mp4") ? `<video muted playsinline preload="auto" width="120" src="${name}"></video>` : `<audio muted preload="auto" src="${name}"></audio>`)).join("")}`);
			await told(w, "the picture shows", `document.querySelector("img")?.naturalWidth > 0`);
			// A phone loads a sound only at your tap. This asks for it as that does.
			await inPost(w, `(document.querySelectorAll("video, audio").forEach((each) => each.load()), true)`);
			await told(w, "the video and the sounds are ready", `[...document.querySelectorAll("video, audio")].every((each) => each.readyState >= 1) && document.querySelectorAll("video, audio").length === 3`, 15_000);
			// Figma's own sample board, from the web.
			const made = await pane(s, ["page", "--figma-link", FIGMA, "--call", "The board", "--part", "the board", "--view", "live", "--agent", "agy", "--turn", "1"]);
			await show(s, made.out.trim());
			await told(w, "its last line has a link", `[...document.links].some((each) => each.textContent === "Open in Figma")`);
			await pause(20_000);
			await w.shot(`elsewhere-holds-board-${engine}`);
			const at = await inPost<{ x: number; y: number }>(w, `(() => { const link = [...document.links].find((each) => each.textContent === "Open in Figma"); link.scrollIntoView({ block: "center" }); const { x, y, width, height } = link.getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2 }; })()`);
			const frame = await w.evaluate<{ x: number; y: number }>(`(({ x, y }) => ({ x, y }))(${FRAME}.getBoundingClientRect())`);
			const before = await w.asked();
			await tap(w, frame.x + at.x, frame.y + at.y);
			await pause(2500);
			const opened = more(before, await w.asked());
			saw("a tap on Open in Figma", opened);
			assert.ok(opened.some((each) => each.includes("figma.com/design/nrPSsILSYjesyc5UHjYYa4")), `${engine}: a tap opens the board: ${opened.join("; ")}`);
		},
		{ edits: [ASKABLE], size: COMPUTER },
	),
);

const TALL = `<!doctype html><style>body { margin: 0 } p { height: 6000px; margin: 0; font: 18px system-ui }</style><p>tall</p><script>addEventListener("message", ({ data }) => { if (data?.to !== undefined) scrollTo(0, data.to); if (data?.go) location.replace(data.go); if (data?.back) dispatchEvent(new KeyboardEvent("keydown", { key: "[", metaKey: true })); }); setInterval(() => top.postMessage({ tall: { page: location.pathname.split("/").at(-1), at: Math.round(scrollY) } }, "*"), 80)</script>`;
scenario("how far you had scrolled", (t) =>
	elsewhere(
		t,
		async ({ w, engine, s }) => {
			const at = (each: typeof w, page: string, there: string) => heard(each, "tall", `said.page === "${page}" && ${there}`);
			const tell = (each: typeof w, what: object) => each.evaluate(`void ${FRAME}.contentWindow.postMessage(${JSON.stringify(what)}, "*")`);
			const mac = async (steps: (m: typeof w) => Promise<unknown>) => {
				const m = await webkit(s);
				try {
					await hear(m, "tall");
					await heard(m, "tall");
					await steps(m);
				} finally {
					await m.close();
				}
			};
			await hear(w, "tall");
			await toPost(w);
			await at(w, "tall.html", "said.at === 0");
			await mac(async (m) => {
				await tell(m, { to: 1500 });
				await at(m, "tall.html", "said.at === 1500");
				await pause(1200);
			});
			await w.reload();
			await hear(w, "tall");
			await toPost(w);
			await at(w, "tall.html", "said.at === 0");
			await tell(w, { to: 900 });
			await at(w, "tall.html", "said.at === 900");
			await pause(1200);
			await tell(w, { go: "beside.html" });
			await at(w, "beside.html", "true");
			await pause(600);
			await tell(w, { back: true });
			await at(w, "tall.html", "said.at === 900");
			await mac((m) => at(m, "tall.html", "said.at === 1500"));

		},
		{ first: async (s) => (writeFileSync(join(s.folder, "beside.html"), TALL), await showPage(s, "tall.html", TALL)) },
	),
);

scenario("list mark", (t) =>
	elsewhere(t, async ({ w, engine, roam, s: home, saw }) => {
		const chat = await roam.session();
		/** How the chat's row looks in the list: its parts, each with its weight and colour, but for the time. */
		const row = async (name: string) => {
			await w.evaluate(`void document.querySelector("[data-coding-rail-open]")?.click()`);
			await pause(900);
			await w.evaluate(`void document.querySelectorAll('nav[data-coding-rail] [aria-expanded="false"]').forEach((each) => /^Show what is in/.test(each.getAttribute("aria-label") ?? "") && each.click())`);
			await pause(700);
			const said = await w.evaluate<string>(`(() => {
				const link = [...document.querySelectorAll("nav[data-coding-rail] a[href]")].find((each) => each.getAttribute("href").includes(${JSON.stringify(chat.id)}));
				if (!link) return "no row";
				const row = link.parentElement;
				return [row, ...row.querySelectorAll("*")].filter((each) => !/^(?:now|\\d+\\w)$/.test(each.textContent.trim())).map((each) => { const { fontWeight, color, backgroundColor } = getComputedStyle(each); return [each.tagName, each.getAttribute("aria-label") ?? "", fontWeight, color, backgroundColor].join(" "); }).join("|");
			})()`);
			await w.shot(`elsewhere-list-mark-${name}-${engine}`);
			await tap(w, PHONE[0] - 8, PHONE[1] / 2);
			await pause(700);
			return said;
		};
		await chat.send("[run] true");
		await goTo(w, chat);
		await pause(1500);
		await goTo(w, home);
		await pause(800);
		const read = await row("read");
		await post(chat);
		await pause(800);
		const marked = await row("marked");
		assert.notEqual(marked, read, `${engine}: something new came, and the row says so`);
		await goTo(w, chat);
		await toPost(w, 1);
		await pause(1200);
		await goTo(w, home);
		await pause(800);
		const after = await row("after");
		saw("its mark", marked.split("|").filter((each) => !read.includes(each)));
		assert.equal(after, read, `${engine}: you've seen its post and not its chat, and the mark is gone`);
	}),
);

scenario("restart elsewhere", (t) =>
	elsewhere(
		t,
		async ({ w, engine, roam, s }) => {
			await toPost(w, 1);
			const before = await srcOf(w);
			await roam.restart();
			turnOn(roam);
			await eventually("the plugin listens again", () => statusOf("/"), (status) => status === 404);
			assert.ok(await w.wait(`!document.body.innerText.includes("Offline")`, 20_000));
			assert.ok(await w.wait(`${FRONT} === "the post" && ${SHOWN} === "1"`, 3000), `${engine}: the old post is there`);
			await w.evaluate("void (window.here = true)");
			await post(s);
			await toPost(w, 2);
			const after = await srcOf(w);
			assert.notEqual(after.pathname.split("/")[1], before.pathname.split("/")[1], `${engine}: with a new key`);
			assert.equal(await w.evaluate("window.here"), true, `${engine}: and the page wasn't loaded again`);
		},
		{ first: (s) => post(s) },
	),
);

/** The copy of the plugin that this scenario's Roam runs: the last one made. */
const running = () =>
	readdirSync(tmpdir())
		.filter((each) => each.startsWith("outie-"))
		.map((each) => join(tmpdir(), each, "rbf-outie"))
		.sort((a, b) => statSync(b).birthtimeMs - statSync(a).birthtimeMs)[0]!;
const LAYERS = `[...document.querySelectorAll("[data-outie-layer]")].map((each) => each.dataset.outieLayer || "first")`;
const update = async (t: TestContext, edits: readonly Edit[], steps: (afar: Afar, others: readonly Session[]) => Promise<void>, engines: Afar["engine"][] = ["Chrome", "WebKit"]) =>
	elsewhere(
		t,
		async (afar) => {
			const { w, roam, s, engine } = afar;
			const two = await roam.session();
			await showPage(two, "says.html", SAYS("two"));
			await hear(w, "says");
			await goTo(w, two);
			await toPost(w);
			await heard(w, "says", `said.what === "two"`);
			await w.evaluate("void (window.here = true)");
			const layer = join(running(), "layer.ts");
			const words = execFileSync("/bin/cat", [layer], { encoding: "utf8" });
			const now = /outieLayer = "(.*?)"/.exec(words)![1]!;
			writeFileSync(layer, words.replace(`outieLayer = "${now}"`, `outieLayer = "${engine}"`));
			await roam.server.apply(BACKGROUND_CONTEXT);
			assert.ok(await w.wait(`${LAYERS}.includes("${engine}")`, 9000), `${engine}: the page takes the later version by itself`);
			await pause(1500);
			await steps(afar, [s, two]);
		},
		{ edits, engines, first: (s) => showPage(s, "says.html", SAYS("one")) },
	);
scenario("update elsewhere", async (t) => {
	await update(t, [], async ({ w, engine, roam }, [one, two]) => {
		assert.deepEqual(await w.evaluate(LAYERS), [engine], `${engine}: before the agent posts again, only the later version's layer is in the page`);
		await toPost(w);
		await showPage(two!, "says.html", SAYS("two again"));
		await heard(w, "says", `said.what === "two again"`);
		const three = await roam.session();
		await showPage(three, "says.html", `${SAYS("three")}<script>setInterval(() => { const read = []; for (let i = 0; i < parent.length; i++) { if (parent[i] === window) continue; try { read.push(parent[i].document.body.innerText.trim()); } catch { read.push("refused"); } } top.postMessage({ others: read }, "*"); }, 100)</script>`);
		await hear(w, "others");
		for (const [chat, what] of [[one!, "one"], [three, "three"]] as const) {
			await goTo(w, chat);
			await toPost(w);
			await heard(w, "says", `said.what === "${what}"`);
		}
		const others = await heard<string[]>(w, "others", "said.length > 0");
		assert.ok(others.every((each) => each === "refused"), `${engine}: the third chat's post reads no other: ${others.join(", ")}`);
		assert.equal(await w.evaluate("window.here"), true, `${engine}: nobody loaded the page again`);
	});
	await update(t, [["layer.ts", "		layer.remove();\n", ""]], async ({ w }) => assert.deepEqual((await w.evaluate<string[]>(LAYERS)).length, 2, "the control: the older layer stays"), ["WebKit"]);
});

/** v0.37.2 of this plugin, the last one without other devices, from this repo's history. */
const OLD = "3af98187";
scenario("there and back", async (t) => {
	const roam = await fresh(HTTP);
	const s = await roam.session();
	const at = realpathSync(running());
	const mine = join(mkdtempSync(join(tmpdir(), "mine-")), "rbf-outie");
	cpSync(at, mine, { recursive: true });
	const older = mkdtempSync(join(tmpdir(), "older-"));
	const git = (...words: string[]) => execFileSync("/usr/bin/git", ["-C", process.env.AGY_REPO!, ...words], { maxBuffer: 1e8 });
	for (const file of git("ls-tree", "--name-only", OLD, "roam-plugins/rbf-outie/").toString().split("\n").filter((each) => /\.(?:ts|tsx|json|swift)$|roam-cmux$/.test(each) && !each.endsWith("tsconfig.json"))) writeFileSync(join(older, basename(file)), git("show", `${OLD}:${file}`), { mode: 0o755 });
	const swap = async (from: string) => {
		await roam.restart(() => {
			for (const each of readdirSync(at)) rmSync(join(at, each), { recursive: true });
			cpSync(from, at, { recursive: true });
		});
	};
	await swap(older);
	await post(s);
	await swap(mine);
	turnOn(roam);
	await post(s);
	const net = await new Network().open();
	try {
		const w = await device("WebKit", s);
		await toPost(w, 2);
		await pause(800);
		await w.close();
	} finally {
		net.close();
	}
	await swap(older);
	await post(s);
	const w = await webkit(s);
	try {
		assert.ok(await w.wait(`${SHOWN} === "3" && ${FRAME}`, 9000), "the version before still posts and shows, on the same data");
	} finally {
		await w.close();
	}
	t.diagnostic("v0.37.2, this one, v0.37.2 again");
});

/** The network to the owner's other Mac, as measured on 2026-12-26: 0.9 MB a second, 80 ms a trip. */
scenario("speed elsewhere", (t) =>
	elsewhere(
		t,
		async ({ w, engine, roam, net, s: home, saw }) => {
			Object.assign(net, { wait: 80, rate: 900_000 });
			await hear(w, "says");
			const noise = (bytes: number) => `<!--${Array.from({ length: Math.ceil(bytes / 11) }, () => Math.random().toString(36).slice(2, 13)).join("")}-->`;
			const times: Record<string, number> = {};
			const open = async (name: string, make: (s: Session) => Promise<unknown>, seen: string, whole: string, most: readonly [number, number]) => {
				const s = await roam.session();
				await make(s);
				await goTo(w, home);
				await w.evaluate("void (window.says = null)");
				const since = Date.now();
				await w.evaluate(`void (() => { history.pushState(null, "", ${JSON.stringify(s.path)}); dispatchEvent(new PopStateEvent("popstate")); })()`);
				assert.ok(await w.wait(seen, 15_000), `${engine}: ${name} shows`);
				times[`${name}, first words`] = Date.now() - since;
				if (whole !== "") {
					await told(w, `${name} is whole`, whole, 15_000);
					times[`${name}, whole`] = Date.now() - since;
				}
				assert.ok(times[`${name}, first words`]! <= most[0], `${engine}: ${JSON.stringify(times)}`);
				if (whole !== "") assert.ok(times[`${name}, whole`]! <= most[1], `${engine}: ${JSON.stringify(times)}`);
				return s;
			};
			const there = `${SIGHT} && ${FRONT} === "the post"`;
			const ready = `document.readyState === "complete"`;
			await open("a diff", (s) => post(s, { more: ["--diff", join(FIXTURES, "change.diff")] }), there, ready, [1000, 2500]);
			await open("1.1 MB", (s) => showPage(s, "big.html", `<p>big</p>${noise(1_100_000)}`), there, ready, [1000, 2800]);
			// Packed it's 0.7 MB, so 0.8 s on that link.
			assert.ok(times["1.1 MB, whole"]! >= 700, `${engine}: the link is slow: ${JSON.stringify(times)}`);
			await open("5.7 MB", (s) => showPage(s, "huge.html", `<p>huge</p>${noise(5_700_000)}`), there, "", [1000, 0]);
			const since = Date.now();
			await goTo(w, home);
			assert.ok(Date.now() - since < 1500, `${engine}: another chat opens while that one is on its way: ${Date.now() - since} ms`);
			saw("ms", times);
		},
		{ edits: [ASKABLE] },
	),
);

