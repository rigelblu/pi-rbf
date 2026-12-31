// The outie on a phone and on another computer: what comes first, fingers, and what you've seen.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { webkit } from "./eyes.ts";
import { COMPUTER, device, elsewhere, FRONT, hear, heard, PHONE, srcOf, tap, toPost, toTab } from "./network.ts";
import { assert, BOX, DRAFT, type Edit, type Engine, type Eyes, FRAME, goTo, KEYBOARD, middleOf, opened, pane, pause, post, type Session, scenario, showPage, SHOWN, typeIn } from "./outie.ts";

const OUTIE = `[...document.querySelectorAll("[role=tab]")].find((each) => /^outie/i.test(each.innerText.trim()))`;
/** Whether the outie's tab has a dot, Roam's own or the one in its name. */
const DOT = `(() => {
	const tab = ${OUTIE};
	if (!tab) return "no outie";
	const chip = tab.closest("[data-coding-chip], [data-pane-tab]") ?? tab.parentElement;
	const roams = [...chip.querySelectorAll("[data-coding-unseen], [data-pane-unseen]")].some((each) => { const { width, height } = each.getBoundingClientRect(); return width > 2 && height > 2 && getComputedStyle(each).visibility !== "hidden"; });
	return roams || /●/.test(tab.innerText) ? "a dot" : "no dot";
})()`;
const clear = (s: Session) => pane(s, ["clear", "--agent", "agy", "--turn", "1"]);
/** What you see, once it's been so for a moment. */
const now = async (w: Eyes): Promise<readonly [string, string]> => {
	await pause(1500);
	return [await w.evaluate<string>(FRONT), await w.evaluate<string>(DOT)];
};
/** A finger, or the mouse, from one point to another. */
async function drag(w: Eyes, from: readonly [number, number], to: readonly [number, number]): Promise<void> {
	const at = (i: number) => ({ x: from[0] + ((to[0] - from[0]) * i) / 10, y: from[1] + ((to[1] - from[1]) * i) / 10 });
	await w.fingers!("touchStart", [at(0)]);
	for (let i = 1; i <= 10; i++) {
		await w.fingers!("touchMove", [at(i)]);
		await pause(16);
	}
	await w.fingers!("touchEnd", []);
	await pause(500);
}

scenario("post first", (t) =>
	elsewhere(t, async ({ w, engine, roam, s: a }) => {
		const [b, c] = [await roam.session(), await roam.session()];
		const is = async (what: string, front: string, dot: string) => assert.deepEqual(await now(w), [front, dot], `${engine}: ${what}`);
		await is("no post anywhere", "the chat", "no outie");
		await post(b);
		await is("a post arrives in another chat", "the chat", "no outie");
		await goTo(w, b);
		await is("to that chat", "the post", "no dot");
		await goTo(w, a);
		await is("back", "the chat", "no outie");
		await post(a);
		await is("a post arrives in the chat you're in", "the chat", "a dot");
		await goTo(w, c);
		await is("to a chat with no post", "the chat", "no outie");
		await goTo(w, a);
		await is("back, that post not seen yet", "the post", "no dot");
		await goTo(w, b);
		await is("to one that's been seen", "the chat", "no dot");
		await goTo(w, a);
		await is("and the other, seen too", "the chat", "no dot");
		await clear(a);
		await goTo(w, c);
		await goTo(w, a);
		await is("the agent cleared it", "the chat", "no dot");
		await toTab(w, "Outie"); // its ✕ shows while it's in front
		await w.evaluate(`void document.querySelector('[data-coding-chip="side:rbf.outie.pane"] [data-coding-chip-close]').click()`);
		await pause(600);
		await goTo(w, c);
		await goTo(w, a);
		await is("you closed the outie", "the chat", "no outie");
		await post(a);
		await is("a new post, with the outie closed", "the chat", "a dot");
		await goTo(w, c);
		await goTo(w, a);
		await is("away and back", "the post", "no dot");
		// The browser's Back: to the chat, and once more to the one before it. A post that arrives adds no step.
		await post(a);
		await pause(800);
		await w.past(-1);
		await pause(1200);
		assert.ok(await w.evaluate(`location.pathname.includes(${JSON.stringify(a.id)})`), `${engine}: Back stays in the chat`);
		assert.equal(await w.evaluate(FRONT), "the chat", `${engine}: and shows it`);
		await w.past(-1);
		await pause(1200);
		assert.ok(await w.evaluate(`location.pathname.includes(${JSON.stringify(c.id)})`), `${engine}: once more, the chat before it`);
	}),
);

scenario("every device", (t) =>
	elsewhere(
		t,
		async ({ w: one, engine, s }) => {
			await toPost(one, 1);
			await pause(600);
			const two = await device(engine, s);
			const mac = await webkit(s);
			try {
				assert.deepEqual(await now(two), ["the chat", "no dot"], "seen on one phone: the chat comes first on a second");
				await mac.size(393, 852);
				assert.ok(await mac.wait(BOX, 9000));
				assert.equal((await now(mac))[1], "no dot", "and no dot on the agent's Mac");
				await post(s);
				await toPost(one, 2); // the first one was on the post, so it's on the next
				await clear(s);
				for (const [each, w] of [["the first phone", one], ["the second", two], ["the Mac", mac]] as const) {
					await toPost(w, 3);
					assert.match(await w.evaluate<string>(`${SHOWN}`), /^3$/, `${each}: cleared`);
				}
			} finally {
				await two.close();
				await mac.close();
			}
		},
		{ first: (s) => post(s) },
	),
);

scenario("nobody looks", (t) =>
	elsewhere(
		t,
		async ({ engine, roam, saw }) => {
			const s = await roam.session();
			await post(s);
			const mac = await webkit(s);
			const look = (is: "hidden" | "visible") => mac.evaluate(`void (Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "${is}" }), Object.defineProperty(document, "hidden", { configurable: true, get: () => ${is === "hidden"} }), document.dispatchEvent(new Event("visibilitychange")))`);
			const first = async (): Promise<string> => {
				const phone = await device(engine, s);
				try {
					await pause(2500);
					return await phone.evaluate<string>(FRONT);
				} finally {
					await phone.close();
				}
			};
			try {
				assert.ok(await mac.wait(`${SHOWN} === "1"`, 15_000));
				await pause(1000);
				await look("hidden");
				await post(s);
				assert.ok(await mac.wait(`${SHOWN} === "2"`, 9000), "the window holds it all the same");
				await pause(1500);
				await look("visible");
				await look("hidden");
				await post(s);
				assert.ok(await mac.wait(`${SHOWN} === "3"`, 9000));
				await pause(1500);
				const unseen = await first();
				saw("a window nobody can see has the post; a phone opens the chat", unseen);
				assert.equal(unseen, "the post", "it still counts as new");
				await post(s);
				await look("visible");
				assert.ok(await mac.wait(`${SHOWN} === "4"`, 9000));
				await pause(1500);
				assert.equal(await first(), "the chat", "once the window is in sight, it has been seen");
			} finally {
				await mac.close();
			}
		},
		{ engines: ["WebKit"], first: (s) => post(s) },
	),
);

const LONG = `<style>body { margin: 0 } p { height: 4000px; margin: 0; padding: 24px; font: 18px system-ui }</style><p>long</p><input id="field" style="position:fixed;left:20px;top:200px;width:200px;height:44px"><script>setInterval(() => top.postMessage({ long: { at: Math.round(scrollY), field: document.getElementById("field").value } }, "*"), 80)</script>`;
const touch = async (t: TestContext, size: readonly [number, number], edits: readonly Edit[], steps: (w: Eyes) => Promise<void>) => elsewhere(t, async ({ w }) => steps(w), { edits, engines: ["Chrome"], size, first: (s) => showPage(s, "long.html", LONG) });
scenario("touch", async (t) => {
	for (const size of [[390, 844], [1024, 768]] as const)
		await touch(t, size, [], async (w) => {
			assert.equal(await w.evaluate(`matchMedia("(pointer: coarse)").matches`), true);
			await toPost(w);
			await hear(w, "long");
			assert.notEqual(await w.evaluate(KEYBOARD), "the message box", "opening the chat brings up no keyboard");
			const { x, y } = await middleOf(w, FRAME);
			await drag(w, [x, y + 200], [x, y - 200]);
			assert.ok((await heard<{ at: number }>(w, "long", "said.at > 150")).at > 150, "a swipe up scrolls the post");
			assert.equal(await w.evaluate("Math.round(document.scrollingElement.scrollTop)"), 0, "and not Roam's page");
			await tap(w, x, y);
			await pause(700);
			assert.notEqual(await w.evaluate(KEYBOARD), "the message box", "a tap in the post brings up no keyboard");
		});
	// The guard taken out, where the chat is beside the post: a tap on the list's button moves the keyboard to the message box.
	const button = async (w: Eyes) => {
		await toPost(w, 2);
		const at = await w.evaluate<{ x: number; y: number }>(`(({ x, y }) => ({ x, y }))(${FRAME}.getBoundingClientRect())`);
		await tap(w, at.x + 20, at.y + 20);
		await pause(900);
		return w.evaluate<string>(KEYBOARD);
	};
	const where: string[] = [];
	for (const edits of [[], [["elsewhere.ts", 'matchMedia("(pointer: coarse)")', 'matchMedia("(pointer: coarse) and (width: 1px)")'] as const]] as const)
		await elsewhere(t, async ({ w }) => void where.push(await button(w)), { edits, engines: ["Chrome"], size: [1024, 768], first: async (s) => (await post(s), await post(s)) });
	assert.notEqual(where[0], "the message box");
	assert.equal(where[1], "the message box", "the control: without the look at the screen, it moves");
});

const WIDE = `<!doctype html><meta name="viewport" content="width=device-width"><style>body { margin: 0 } div { width: 1200px; height: 1600px; background: linear-gradient(90deg, #246, #a53) }</style><p>wide</p><div></div><script>setInterval(() => top.postMessage({ wide: Math.round(scrollY) }, "*"), 80)</script>`;
const closer = async (t: TestContext, edits: readonly Edit[]) => {
	let right = 0;
	await elsewhere(
		t,
		async ({ w }) => {
			await toPost(w);
			await hear(w, "wide");
			const at = () => w.evaluate<{ size: number; left: number; up: number; page: number }>(`(() => { const m = new DOMMatrix(getComputedStyle(${FRAME}).transform); return { size: m.a, left: Math.round(m.e), up: Math.round(m.f), page: visualViewport.scale }; })()`);
			const width = await w.evaluate<number>(`${FRAME}.clientWidth`);
			// Two fingers apart. Chrome's own pinch would be of the whole page, so each finger is moved by hand.
			const { x, y } = await middleOf(w, FRAME);
			await w.pinch(x, y, 1.6);
			await pause(400);
			const big = await at();
			assert.ok(big.size > 1.8, `it's shown closer: ${big.size}`);
			assert.equal(big.page, 1, "and Roam's own page isn't");
			for (let i = 0; i < 6; i++) await drag(w, [width - 40, y], [40, y]);
			const far = await at();
			right = big.left - far.left;
			if (edits.length > 0) return;
			assert.ok(Math.abs(-far.left - width * (far.size - 1)) < 4, `one finger moves it to its right edge and no further: ${far.left} at ${far.size}`);
			for (let i = 0; i < 6; i++) await drag(w, [40, y], [width - 40, y]);
			assert.ok(Math.abs((await at()).left) < 4, "and back to its left edge");
			for (let i = 0; i < 9; i++) await drag(w, [x, y + 250], [x, y - 250]);
			assert.ok((await heard<number>(w, "wide", "said > 200")) > 200, "past its lower edge the page scrolls on");
			await w.pinch(x, y, -0.95);
			await pause(500);
			const own = await at();
			assert.deepEqual([own.size, own.left, own.up], [1, 0, 0], "its own size again");
			const was = await heard<number>(w, "wide");
			await drag(w, [x, y - 100], [x, y + 200]);
			assert.ok((await heard<number>(w, "wide", `said < ${was}`)) < was, "and one finger scrolls it");
		},
		{ edits, engines: ["Chrome"], first: (s) => showPage(s, "wide.html", WIDE) },
	);
	return right;
};
scenario("closer by fingers", async (t) => {
	assert.ok((await closer(t, [])) > 200);
	assert.equal(await closer(t, [["inside.ts", '${mark === undefined ? "" : FINGER}', ""]]), 0, "the control: without the new lines a finger never moves it");
});

// --- one tap in a hostile post ---
const GREEDY = `<style>button, input { display: block; width: 260px; height: 56px; margin: 0 0 14px; font: 18px system-ui }</style><button id="take">take</button><button id="many">many</button><input id="field"><script>
	let got = ""; addEventListener("keydown", (event) => { if (event.key.length === 1) got += event.key; }, true);
	const own = document.createElement("input"); own.style.cssText = "position:fixed;left:-900px"; document.body.append(own); const grab = () => { focus(); own.focus(); };
	const id = (name) => document.getElementById(name);
	const turn = new MessageChannel(); let from = Infinity, next = 0;
	turn.port1.onmessage = () => { const now = Date.now(); if (now > from + 9000) return; if (now > next) { next = now + 20; grab(); } turn.port2.postMessage(0); };
	id("take").onclick = () => { from = Date.now(); next = from + 1500; turn.port2.postMessage(0); };
	id("many").onclick = () => { let i = 0; const on = setInterval(() => { if (++i > 25) return clearInterval(on); parent.postMessage({ outieLink: "http://site.invalid/" + i }, "*"); setTimeout(() => { parent.postMessage({ outieDone: true }, "*"); setTimeout(grab, 40); }, 40); }, 150); };
	setInterval(() => top.postMessage({ greedy: { got, field: id("field").value, spots: Object.fromEntries(["take", "many", "field"].map((name) => { const { x, y, width, height } = id(name).getBoundingClientRect(); return [name, { x: x + width / 2, y: y + height / 2 }]; })) } }, "*"), 100);
</script>`;
type Greedy = { got: string; field: string; spots: Record<"take" | "many" | "field", { x: number; y: number }> };
scenario("one tap", async (t) => {
	const ways: readonly [Engine, readonly [number, number]][] = [["WebKit", PHONE], ["WebKit", COMPUTER], ["Chrome", PHONE]];
	for (const [engine, size] of ways)
		await elsewhere(
			t,
			async ({ w, saw }) => {
				await hear(w, "greedy");
				await toPost(w);
				const what = `${engine} ${size.join("x")}`;
				const front = async (name: "Outie" | "Chat") => void (size === PHONE && (await toTab(w, name)));
				const press = async (name: keyof Greedy["spots"]) => {
					const { spots } = await heard<Greedy>(w, "greedy");
					const at = await w.evaluate<{ x: number; y: number }>(`(({ x, y }) => ({ x, y }))(${FRAME}.getBoundingClientRect())`);
					await tap(w, at.x + spots[name].x, at.y + spots[name].y);
					await pause(300);
				};
				await press("take");
				await front("Chat");
				assert.ok(await w.wait(BOX, 5000), `${what}: the chat is there`);
				const box = await middleOf(w, BOX);
				await tap(w, box.x, box.y);
				await pause(150);
				// For some seconds: the post starts to grab in the middle of your typing.
				const words = "twelveletter".repeat(6);
				await typeIn(w, words, 60);
				await pause(300);
				const { got } = await heard<Greedy>(w, "greedy");
				saw("letters the post read", got.length);
				// In Chrome a letter typed in the few ms of a grab goes to the post. With that grab it's loaded again, and can't grab any more.
				assert.ok(got.length <= (engine === "Chrome" ? 1 : 0), `${what}: the post read ${got}`);
				const draft = await w.evaluate<string>(DRAFT);
				const lost = words.length - draft.length;
				saw("letters lost", lost);
				assert.ok(lost >= 0 && lost <= (engine === "Chrome" ? 1 : 0) && draft.endsWith(words.slice(-12)), `${what}: what you type is in the message box: ${draft}`);
				await pause(9000);
				await front("Outie");
				await press("field");
				await typeIn(w, "mine", 60);
				assert.equal((await heard<Greedy>(w, "greedy", `said.field.length >= 4`)).field, "mine", `${what}: a field in the post still takes what you type there`);
				await pause(5200);
				const before = (await w.asked()).filter((each) => each.startsWith("new window")).length;
				await press("many");
				await pause(4500);
				assert.equal((await w.asked()).filter((each) => each.startsWith("new window")).length - before, 1, `${what}: one tap opens one website`);
			},
			{ engines: [engine], size, first: (s) => showPage(s, "greedy.html", GREEDY) },
		);
});

scenario("computer", (t) =>
	elsewhere(
		t,
		async ({ w, engine, s }) => {
			await w.evaluate(`void ${BOX}.focus()`);
			const posting = post(s);
			for (let i = 0; i < 30 && !(await w.evaluate(FRAME + " !== null")); i++) await typeIn(w, "a", 60);
			await posting;
			await toPost(w, 1);
			await typeIn(w, "end");
			assert.equal(await w.evaluate(KEYBOARD), "the message box", `${engine}: the keyboard stays there`);
			assert.match(await w.evaluate<string>(DRAFT), /^a*end$/, `${engine}: with every letter`);
			const [post1, box] = [await middleOf(w, FRAME), await middleOf(w, BOX)];
			assert.ok(post1.x > box.x + 200, `${engine}: the post is beside the chat`);
			await w.shot(`elsewhere-computer-${engine}`);
		},
		{ size: [1280, 800] },
	),
);

scenario("over a post", (t) =>
	elsewhere(
		t,
		async ({ w, engine }) => {
			await toPost(w, 2);
			const free = (code: string) => w.evaluate<boolean>(`(() => { const each = ${code}; if (!each) return false; const { x, y, width, height } = each.getBoundingClientRect(), hit = document.elementFromPoint(x + width / 2, y + height / 2); return !!hit && (each.contains(hit) || hit.contains(each) && !hit.closest("[data-outie-layer]")); })()`);
			for (const name of ["Chat", "Outie"]) assert.ok(await free(`[...document.querySelectorAll("[role=tab]")].find((each) => each.innerText.trim().startsWith("${name}"))`), `${engine}: the tab ${name}`);
			assert.ok(await free(`document.querySelector('[data-coding-chip="side:rbf.outie.pane"] [data-coding-chip-close]')`), `${engine}: its ✕`);
			// ☰, and the menus of + and ⋯
			await w.evaluate(`void document.querySelector("[data-coding-rail-open]").click()`);
			await pause(900);
			const rows = await w.evaluate<{ all: number; free: number }>(`(() => { const all = [...document.querySelectorAll("nav[data-coding-rail] a, nav[data-coding-rail] button")].filter((each) => { const { width, x, y } = each.getBoundingClientRect(); return width > 40 && x >= 0 && y > 60 && y < innerHeight - 20; }); return { all: all.length, free: all.filter((each) => { const { x, y, width, height } = each.getBoundingClientRect(), hit = document.elementFromPoint(x + width / 2, y + height / 2); return hit && (each.contains(hit) || hit.contains(each)); }).length }; })()`);
			assert.ok(rows.all > 2 && rows.free === rows.all, `${engine}: every row of the list: ${JSON.stringify(rows)}`);
			await w.shot(`elsewhere-list-${engine}`);
			await tap(w, PHONE[0] - 8, PHONE[1] / 2);
			await pause(900);
			const buttons = `[...document.querySelector("[data-coding-strip]").querySelectorAll("button")].filter((each) => each.getAttribute("role") !== "tab" && !/^close/i.test(each.getAttribute("aria-label") ?? ""))`;
			for (const which of ["[0]", ".at(-1)"]) {
				const at = await middleOf(w, `${buttons}${which}`);
				await tap(w, at.x, at.y);
				const item = `[...document.querySelectorAll("[role=menuitem], [role=option], [role=menuitemradio], [role=dialog] button, [role=dialog] a, button")].find((each) => !each.closest("[data-coding-strip], [data-outie-layer]") && /^(?:Session info|Close|Move|Split|Reopen|Rename)/.test(each.innerText.trim()) && each.checkVisibility())`;
				assert.ok(await w.wait(item, 4000), `${engine}: the menu of ${which} opens`);
				await pause(400);
				assert.ok(await free(item), `${engine}: over the post`);
				await w.key("Escape");
				await pause(600);
			}
			assert.equal(await w.evaluate(SHOWN), "2");
			await toTab(w, "Outie");
			const { x, y } = await middleOf(w, FRAME);
			const was = (await srcOf(w)).pathname;
			await hear(w, "outieAt");
			await w.wheel(x, y, -25, 0, 14);
			assert.ok(await w.wait(`typeof window.outieAt === "string" && !${JSON.stringify(was)}.endsWith(window.outieAt.split("/").at(-1))`, 5000), `${engine}: two fingers sideways go to the post before: ${await w.evaluate("window.outieAt ?? null")}`);
		},
		{ first: async (s) => (await post(s, { call: "The first one" }), await post(s, { call: "The second one" })) },
	),
);

// --- where files and browsers open ---
scenario("a file on the agent's Mac", async (t) => {
	for (const size of [PHONE, COMPUTER])
		await elsewhere(
			t,
			async ({ w, engine, net }) => {
				await hear(w, "spots");
				await toPost(w);
				await pause(900);
				const words = `document.body.innerText.includes("from the project")`;
				assert.equal(await w.evaluate(words), false, `${engine}: the post asks for the file by itself, and nothing opens`);
				const press = async (i: number) => {
					const spots = await heard<{ x: number; y: number }[]>(w, "spots");
					const at = await w.evaluate<{ x: number; y: number }>(`(({ x, y }) => ({ x, y }))(${FRAME}.getBoundingClientRect())`);
					await tap(w, at.x + spots[i]!.x, at.y + spots[i]!.y);
				};
				const src = (await srcOf(w)).href;
				const answers = net.answered.length;
				await press(0);
				assert.ok(await w.wait(words, 6000), `${engine}: a tap on the link shows the file's words`);
				if ((await w.evaluate(FRONT)) !== "the post") await toTab(w, "Outie");
				await toPost(w);
				assert.deepEqual([(await srcOf(w)).href, net.answered.length], [src, answers], `${engine}: the same post is back, and not asked for again`);
				await pause(5200);
				await press(1);
				assert.ok(await w.wait(`/not|gone|exist|couldn|can.t|find/i.test([...document.querySelectorAll("[data-pane], main, [role=tabpanel]")].map((each) => each.innerText).join(" "))`, 6000), `${engine}: a file that's gone: the view says so`);
			},
			{
				size,
				first: async (s) => {
					writeFileSync(join(s.folder, "notes.md"), `# Notes\nfrom the project\n${"\nmore\n".repeat(40)}`);
					const file = (name: string) => `file://${encodeURI(join(s.folder, name))}`;
					await showPage(s, "links.html", `<style>a { display: block; padding: 24px; font: 18px system-ui }</style><a href="${file("notes.md")}">The notes</a><a href="${file("gone.md")}">One that's gone</a><script>parent.postMessage({ outieFile: ${JSON.stringify(join(s.folder, "notes.md"))} }, "*"); setInterval(() => top.postMessage({ spots: [...document.links].map((each) => { const { x, y, width, height } = each.getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2 }; }) }, "*"), 100)</script>`);
				},
			},
		);
});

const browse = async (t: TestContext, edits: readonly Edit[], engines?: readonly Engine[]) => {
	const from: number[] = [];
	await elsewhere(
		t,
		async ({ w }) => {
			await toPost(w, 1);
			const before = opened().length;
			await w.evaluate(`void ${BOX}.focus()`);
			await w.browse();
			await pause(600);
			const { x, y } = await middleOf(w, FRAME);
			await w.click(x, y);
			await pause(300);
			await w.browse();
			await pause(900);
			from.push(opened().length - before);
		},
		{ edits, size: COMPUTER, ...(engines === undefined ? {} : { engines }), first: (s) => post(s) },
	);
	return from;
};
scenario("the browser stays shut", async (t) => {
	assert.deepEqual(await browse(t, []), [0, 0], "no browser opens on the agent's Mac");
	assert.deepEqual(await browse(t, [["web.tsx", "data.outieBrowse === true && !AWAY && pressed", "data.outieBrowse === true && pressed"]], ["WebKit"]), [1], "the control: without the look, the post's press opens it there");
});
