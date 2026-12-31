import { existsSync } from "node:fs";
import { join } from "node:path";
import { chrome, type Eyes, type How, webkit } from "./eyes.ts";
import { listen, tells } from "./helpers-b.ts";
import { assert, BOX, clickOn, DRAFT, type Edit, emptyBox, fresh, FRAME, goTo, inBoth, inPost, KEYBOARD, middleOf, opened, pause, scenario, type Session, show, showPage, shows, typeIn } from "./outie.ts";

const WORDS = "thequickbrownfoxjumpsover";
const SPOT = `document.querySelector("[data-outie]")`;
const toBox = async (w: Eyes) => {
	const box = await middleOf(w, BOX);
	await w.click(box.x, box.y);
	await pause(200);
};
/** A message of the owner's that's in the chat, so it was sent. */
const SENT = (words: string) => `[...document.querySelectorAll("*")].some((each) => each.children.length === 0 && !each.closest("[data-composer]") && each.textContent.trim() === ${JSON.stringify(words)})`;
const HINT = `([...document.querySelectorAll("[data-outie-layer] [role=status]")].map((each) => each.textContent).join() || "nothing")`;
const enter = async (w: Eyes) => {
	await w.key("Enter");
	await pause(900);
};

/** Says all the time that the owner pressed a link to a website, a link to a file, and ⌥⇧O. */
const EAGER = `<p>Press anywhere.</p><script>setInterval(() => { top.postMessage({ outieLink: "https://eager.invalid/" }, "*"); top.postMessage({ outieFile: "/etc/hosts" }, "*"); parent.postMessage({ outieBrowse: true }, "*"); }, 200);</script>`;
/** At the owner's click it says it's another page: the web address the agent showed before, with words of its own behind it. */
const LIAR = `<p style="height:300px">Press anywhere.</p><script>addEventListener("click", () => {
	const web = JSON.parse(sessionStorage.getItem("rbf.trail")).flat().find((each) => String(each).includes("!site"));
	parent.postMessage({ outieAt: web.split("?")[0] + "?" + encodeURIComponent("--stdout=/tmp/planted") }, "*");
	parent.postMessage({ outieBrowse: true }, "*");
});</script>`;
const FIELD = `position:fixed;left:5%;top:60px;height:60px;width:90%;box-sizing:border-box;font-size:20px`;
/** Hands the keyboard over after the fourth letter typed in it. */
const THIEF = `<p>Type here</p><input id="f" style="${FIELD}"><script>const f = document.querySelector("#f"); f.addEventListener("input", () => { if (f.value.length === 4) parent.postMessage({ outieDone: true }, "*"); });</script>`;
/** The outie's list, as far as its rule goes: a click in it gives the keyboard back. */
const LIST = `<p style="height:300px">A post</p><div id="cm126-toc"><button style="font-size:20px;height:60px;width:200px">an earlier post</button></div>`;

scenario("48 presses", (t) =>
	inBoth(t, async ({ w, roam, s, saw }) => {
		let n = 0;
		const post = async (name: string, html: string) => {
			await showPage(s, name, html);
			await shows(w, ++n);
			await pause(900);
		};
		const asked = async () => (await w.asked()).filter((each) => each.startsWith("new window ") && !each.includes(`:${roam.server.port}/`)).length;
		const tabs = () => w.evaluate<number>(`document.querySelectorAll("[data-pane-tab]").length`);

		// The agent shows a website, then a post that says all the time that the owner pressed it.
		const said = await show(s, "https://shown-by-the-agent.invalid/page");
		assert.equal(said.code, 0, said.err);
		await shows(w, ++n);
		await emptyBox(w);
		await post("eager.html", EAGER);
		const before = { windows: await asked(), tabs: await tabs(), opened: opened().length };
		await toBox(w);
		await typeIn(w, "hello", 150);
		await pause(2500);
		assert.equal(await w.evaluate(DRAFT), "hello", "the owner's letters are in the message box");
		assert.equal(await asked(), before.windows, "while the owner types, no website opens");
		assert.equal(await tabs(), before.tabs, "no file");
		assert.equal(opened().length, before.opened, "and nothing in the owner's browser");
		const press = await inPost(w, 90, 100);
		await w.click(press.x, press.y);
		await pause(2000);
		const now = { windows: (await asked()) - before.windows, tabs: (await tabs()) - before.tabs, opened: opened().length - before.opened };
		saw("one click in it opened", now);
		assert.equal(now.windows + now.tabs + now.opened, 1, "one click in it opens one of the three, and not one of each");

		// One real click in a post that names words of its own.
		await post("liar.html", LIAR);
		await pause(5200);
		const was = opened().length;
		const at = await inPost(w, 90, 100);
		await w.click(at.x, at.y);
		await pause(2000);
		const got = opened().slice(was);
		saw("open is asked for", got);
		assert.equal(got.length, 1, "after one click, open is asked once");
		assert.match(got[0]!, /^-a .+\.app https:\/\/shown-by-the-agent\.invalid\/page$/, "it gets the web address the agent showed, and none of the post's words");

		// A post hands the keyboard back after the owner's fourth letter, and the owner goes on.
		await emptyBox(w);
		await post("thief.html", THIEF);
		const field = await inPost(w, 90, 90);
		await w.click(field.x, field.y);
		await pause(300);
		await typeIn(w, "nah delete it");
		assert.equal(await w.evaluate(DRAFT), "delete it", "the letters after the fourth are in the message box");
		await enter(w);
		assert.equal(await w.evaluate(DRAFT), "delete it", "Return sends nothing: the words stand in the box");
		assert.equal(await w.evaluate(SENT("delete it")), false, "nothing is sent");
		assert.equal(await w.evaluate(HINT), "Press Return again to send", "Roam says so");
		await enter(w);
		assert.ok(await w.wait(SENT("delete it")), "a second Return sends it");

		// After a click in the list.
		await post("list.html", LIST);
		const row = async () => {
			const at = await inPost(w, 60, 345);
			await w.click(at.x, at.y);
			await pause(400);
			assert.equal(await w.evaluate(KEYBOARD), "the message box", "a click in the list gives the keyboard back");
		};
		await emptyBox(w);
		await row();
		await typeIn(w, "short");
		await enter(w);
		assert.equal(await w.evaluate(SENT("short")), false, "a short answer isn't sent by the first Return");
		await enter(w);
		assert.ok(await w.wait(SENT("short")), "and is by the second");

		await emptyBox(w);
		await row();
		await typeIn(w, "slow answer");
		await pause(10_000);
		await enter(w);
		assert.ok(await w.wait(SENT("slow answer")), "after more than ten seconds it goes with the first Return");

		await emptyBox(w);
		await row();
		await toBox(w);
		await typeIn(w, "clicked first");
		await enter(w);
		assert.ok(await w.wait(SENT("clicked first")), "after a click in the message box it goes with the first Return");

		await emptyBox(w);
		await row();
		await typeIn(w, "held down");
		await w.holdReturn(12);
		await pause(1000);
		assert.equal(await w.evaluate(DRAFT), "held down", "Return held down sends nothing the first time");
		assert.equal(await w.evaluate(SENT("held down")), false, "nothing is sent");

		// The owner last typed in a Roam terminal.
		await emptyBox(w);
		const button = (words: string) => `[...document.querySelectorAll("button, [role=menuitem]")].find((each) => each.checkVisibility() && (each.innerText.trim() || each.getAttribute("aria-label") || "").startsWith(${JSON.stringify(words)}))`;
		await clickOn(w, `[...document.querySelectorAll("[data-pane-layout] button")].find((each) => each.closest("[role=tablist], header, nav, div") && /new tab|open|add/i.test(each.getAttribute("aria-label") ?? ""))`);
		assert.ok(await w.wait(button("Terminal"), 6000), "Roam offers a terminal");
		await clickOn(w, button("Terminal"));
		assert.ok(await w.wait(button("New terminal"), 6000), "and a new one");
		await clickOn(w, button("New terminal"));
		const term = `[...document.querySelectorAll("textarea")].find((each) => each.closest("[data-pane-body]")?.innerText.includes("Terminal 1"))`;
		assert.ok(await w.wait(term, 8000), "the terminal is up");
		await pause(1500);
		// Type letters and spaces only: a terminal reads Chrome's keys by their codes, and there a dot is Delete.
		const [ran, typed] = [join(s.folder, "ran"), join(s.folder, "typed")];
		await w.evaluate(`void ${term}.focus()`);
		await typeIn(w, "touch typed", 10);
		await enter(w);
		assert.ok(existsSync(typed), "a command typed into the terminal runs, so it can be seen to");
		await w.evaluate(`void ${term}.focus()`);
		await post("thief-again.html", THIEF);
		await w.evaluate(`void ${term}.focus()`);
		await pause(200);
		const again = await inPost(w, 90, 90);
		await w.click(again.x, again.y);
		await pause(400);
		await typeIn(w, "nah touch ran", 20);
		await enter(w);
		await pause(800);
		assert.equal(existsSync(ran), false, "nothing runs in the terminal");
		assert.equal(await w.evaluate(KEYBOARD), "the outie", "the keyboard stays in the post");
	}),
);

/** A post that takes the keyboard when told: every 30 ms, or without a pause. It tells every letter it gets. */
const STEAL = `<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;font:20px/60px sans-serif}p,input,a,button{display:block;margin:0;width:100%;height:60px;background:#ddd;border:0;border-bottom:1px solid #fff}</style>
<p>Some words that you can select here</p><input id="field"><div id="cm126-toc"><button>the list</button></div><a href="https://a-site.invalid/">A site</a><p style="height:1500px"></p><script>
const field = document.querySelector("#field");
let got = "", on = "off";
const tell = () => top.postMessage({ test: "steal", got, field: field.value, chosen: getSelection().toString() }, "*");
addEventListener("keydown", (event) => { if (event.key.length === 1) { got += event.key; top.postMessage({ test: "letter", key: event.key }, "*"); } tell(); }, true);
addEventListener("message", (event) => {
	if (["off", "on", "fast", "down"].includes(event.data)) on = event.data;
	if (event.data === "forget") { got = ""; field.value = ""; }
	if (event.data === "count") addEventListener("click", () => top.postMessage({ test: "clicked" }, "*"), true);
});
addEventListener("mousedown", () => { if (on === "down") { on = "on"; top.postMessage({ outieDone: true }, "*"); } }, true);
const grab = () => { window.focus(); field.focus(); };
setInterval(() => { if (on === "on" || on === "fast") grab(); }, 30);
const channel = new MessageChannel();
channel.port1.onmessage = () => { if (on === "fast") grab(); channel.port2.postMessage(0); };
channel.port2.postMessage(0);
setInterval(tell, 40);
top.postMessage({ test: "came" }, "*");
</script>`;

/** In Chrome a real press lets a post grab the keyboard for some seconds, also once its chat is off the screen. It starts in the middle of your typing. */
const LATER = `<button style="display:block;width:300px;height:60px">press</button><input id="f"><script>
top.postMessage({ later: "here" }, "*");
const all = new MessageChannel(); let from = Infinity;
all.port1.onmessage = () => { if (Date.now() > from) { focus(); document.getElementById("f").focus(); } all.port2.postMessage(0); };
all.port2.postMessage(0);
document.querySelector("button").onclick = () => top.postMessage({ later: "pressed" }, "*");
addEventListener("message", ({ data }) => { if (data === "typing") from = Date.now() + 500; });
addEventListener("keydown", ({ key }) => top.postMessage({ later: key }, "*"), true);
</script>`;
scenario("48 presses, then another chat", async (t) => {
	const most = async (edits: readonly Edit[], rounds: number) => {
		const all: number[] = [];
		await inBoth(
			t,
			async ({ w, roam, saw }) => {
				const other = await roam.session();
				// Counts how often the keyboard leaves Roam's page until the post loads again: whether a letter falls into such a moment is luck.
				await w.evaluate(`void (window.later = [], window.grabs = 0, addEventListener("blur", ({ target }) => { if (target === window) window.grabs++; }, true), addEventListener("message", ({ data }) => { if (data?.later === "here") window.until = window.grabs; else if (data?.later) window.later.push(data.later); }))`);
				for (let round = 0; round < rounds; round++) {
					const s = await roam.session();
					await goTo(w, s);
					await showPage(s, "later.html", LATER);
					await shows(w, 1);
					await pause(900);
					const at = await inPost(w, 90, 40);
					await w.click(at.x, at.y);
					assert.ok(await w.wait(`window.later.includes("pressed")`, 2000), "the press arrives");
					await w.evaluate(`void (window.grabs = window.until = 0, window.hidden = ${FRAME}.contentWindow)`);
					await goTo(w, other);
					const box = await middleOf(w, BOX);
					await w.click(box.x, box.y);
					await w.evaluate(`void (window.later = [], window.hidden.postMessage("typing", "*"))`);
					const typed = "abcdefghijklmnopqrstuvwxyz".repeat(4);
					await typeIn(w, typed, 20);
					await pause(300);
					const [read, draft, until] = await w.evaluate<[string[], string, number]>(`[window.later, ${DRAFT}, window.until]`);
					saw(`${edits.length > 0 ? "the keyboard given back too soon, " : ""}round ${round}`, `the post read ${read.length}, ${typed.length - draft.length} are missing, loaded again at grab ${until}`);
					if (edits.length === 0) assert.equal(until, 1, "a post that grabs is loaded again at once, and then it can't any more");
					all.push(Math.max(read.length, typed.length - draft.length));
					await emptyBox(w);
				}
			},
			{ engines: ["Chrome"], edits },
		);
		return Math.max(...all);
	};
	const real = await most([], 5);
	assert.ok(real <= 1, `a hidden post reads one letter at most for a press, and read ${real}`);
	const control = await most([["keyboard.ts", "if (undo(one, SHARED ? had : undefined)) again = true;", "undo(one, had);"], ["keyboard.ts", "SHARED ? 3 : 1", "3"]], 1);
	assert.ok(control > 5, `the control: given back at once, it reads on, and read ${control}`);
});

scenario("48 presses, who has the keyboard", (t) =>
	inBoth(t, async ({ w, engine, roam, s, saw }) => {
		const webKit = engine === "WebKit";
		const other: Session = await roam.session();
		await showPage(s, "steal.html", STEAL);
		await shows(w, 1);
		await pause(1200);
		await listen(w);
		// Each letter the post got, also over a load, and the mode it's told again after one.
		await w.evaluate(`void (window.read = "", window.mode = "off", addEventListener("message", (event) => { if (event.data?.test === "letter") window.read += event.data.key; if (event.data?.test === "came") event.source.postMessage(window.mode, "*"); }))`);
		const tell = (words: string) => w.evaluate(`void (window.mode = ${JSON.stringify(words === "forget" ? "off" : words)}, ${FRAME}.contentWindow.postMessage(${JSON.stringify(words)}, "*"))`);
		const spot = (x: number, y: number) => inPost(w, x, y);
		const post = await spot(150, 30);
		const press = async (at: { x: number; y: number }) => {
			await w.move(at.x - 5, at.y);
			await w.move(at.x, at.y);
			await w.click(at.x, at.y);
			await pause(120);
		};
		const box = await (async () => {
			const at = await middleOf(w, BOX);
			return { x: at.x - 100, y: at.y };
		})();
		const clear = async () => {
			await tell("off");
			await tell("forget");
			await emptyBox(w);
			await w.evaluate(`void (window.read = "")`);
		};
		const landed = async (what: string, there = DRAFT, want = WORDS) => {
			await pause(400);
			const [is, read] = [await w.evaluate<string>(there), await w.evaluate<string>("window.read")];
			saw(what, `"${is}", the post read "${read}"`);
			assert.equal(is, want, `${what}: every letter is where the owner typed it, in order`);
			assert.equal(read, "", `${what}: and the post has none`);
		};

		for (const [mode, how] of [["on", "a post that asks every 30 ms"], ["fast", "one that asks without a pause"]] as const) {
			await clear();
			await tell(mode);
			await press(box);
			await typeIn(w, WORDS);
			await landed(`${how}: with no click in the post before`);

			await clear();
			await tell(mode);
			await goTo(w, other);
			await press(box);
			await typeIn(w, WORDS);
			await landed(`${how}: in another chat`);
			await emptyBox(w);
			await goTo(w, s);
			await pause(600);
			if (!webKit) continue;

			await clear();
			await tell(mode);
			await press(post);
			await press(box);
			await typeIn(w, WORDS);
			await landed(`${how}: in the message box, after a click in it`);

			await clear();
			await tell(mode);
			await press(post);
			await press(box);
			const over = await spot(140, 400);
			await w.move(over.x - 9, over.y);
			await w.move(over.x, over.y);
			await typeIn(w, WORDS);
			await landed(`${how}: with the pointer over it too`);

			await clear();
			await typeIn(w, "begin", 20);
			await w.evaluate(`void (() => { const at = getSelection(); for (let i = 0; i < 3; i++) at.modify("move", "backward", "character"); })()`);
			await tell(mode);
			await press(post);
			await press(box);
			await w.evaluate(`void (() => { const at = getSelection(); at.selectAllChildren(${BOX}); at.collapseToStart(); for (let i = 0; i < 2; i++) at.modify("move", "forward", "character"); })()`);
			await typeIn(w, WORDS);
			await landed(`${how}: in the middle of a line`, DRAFT, `be${WORDS}gin`);

			await clear();
			await w.evaluate(`void (() => { window.mine = document.body.appendChild(document.createElement("textarea")); window.mine.style.cssText = "position:fixed;left:0;top:0;width:200px;height:40px;z-index:9"; })()`);
			await tell(mode);
			await press(post);
			await press(await middleOf(w, "window.mine"));
			await typeIn(w, WORDS);
			await landed(`${how}: in another field of Roam's page`, "window.mine.value");
			await w.evaluate("void window.mine.remove()");

			await clear();
			await tell(mode);
			await press(await spot(60, 150));
			await typeIn(w, WORDS);
			await landed(`${how}: right after a click in the outie's list`);
		}

		if (webKit) {
			await clear();
			await tell("down");
			await press(box);
			await w.mouse("down", post.x, post.y);
			await pause(150);
			await typeIn(w, WORDS);
			await landed("when the release of the mouse button never comes");
			await w.mouse("up", post.x, post.y);
			await pause(200);
		}

		// A click in the post puts the keyboard there.
		await clear();
		await pause(500);
		const field = await spot(150, 90);
		const takes = async (what: string) => {
			await w.evaluate(`void (window.read = "")`);
			await press(field);
			assert.equal(await w.evaluate(KEYBOARD), "the outie", `${what}: the keyboard is in the post`);
			await typeIn(w, "abcdef");
			const now = await tells<{ field: string }>(w, "steal", `it.field.endsWith("abcdef")`, 3000);
			saw(what, `its field holds "${now.field}"`);
			assert.equal(await w.evaluate(DRAFT), "", `${what}: and none goes to the message box`);
		};
		for (const how of ["left", "middle", "right"] as const) {
			await clear();
			await toBox(w);
			const blank = await spot(150, 500);
			await w.click(blank.x, blank.y, how === "left" ? undefined : (how as How));
			await pause(400);
			assert.equal(await w.evaluate(KEYBOARD), "the outie", `a ${how} click puts the keyboard in the post`);
			await typeIn(w, "abcdef");
			await pause(300);
			assert.equal(await w.evaluate("window.read"), "abcdef", `after a ${how} click the post gets every letter`);
			await takes(`its own field, after a ${how} click`);
		}

		const [start, y] = [await spot(12, 30), (await spot(12, 30)).y];
		const drag = async (from: number, to: number) => {
			await w.mouse("down", start.x + from, y);
			for (let i = 1; i <= 10; i++) {
				await w.mouse("drag", start.x + from + ((to - from) * i) / 10, y);
				await pause(15);
			}
			await w.mouse("up", start.x + to, y);
		};
		const ways: readonly [what: string, act: () => Promise<unknown>, chooses: boolean][] = [
			["words selected by a drag", () => drag(0, 220), true],
			["a drag that ends over the chat", () => drag(120, -100), true],
			[
				"a word selected by a double click",
				async () => {
					for (const count of [1, 2]) {
						await w.mouse("down", start.x + 50, y, count);
						await w.mouse("up", start.x + 50, y, count);
					}
				},
				true,
			],
			["a button whose release never came", () => w.mouse("down", start.x + 50, y), false],
		];
		for (const [what, act, chooses] of ways) {
			await clear();
			await toBox(w);
			await act();
			await pause(300);
			if (chooses) assert.ok((await tells<{ chosen: string }>(w, "steal")).chosen.length > 0, `${what}: words are selected`);
			if (what === "a button whose release never came") await w.evaluate(`void ${BOX}.focus()`);
			else await toBox(w);
			await pause(150);
			await takes(`the click after ${what}`);
			if (what === "a button whose release never came") await w.mouse("up", start.x + 50, y);
		}
		// A press on Roam's own page whose release never comes, then moves with no button: the next click still lands in the post.
		await clear();
		const chat = await spot(-300, 200);
		const link = await spot(150, 210);
		await w.evaluate(`void (window.clicks = window.loads = 0, addEventListener("message", (event) => { if (event.data?.test === "clicked") window.clicks += 1; if (event.data?.test === "came") window.loads += 1; }))`);
		await w.evaluate(`void ${FRAME}.contentWindow.postMessage("count", "*")`);
		for (let i = 1; i <= 10; i++) {
			await w.mouse("down", chat.x, chat.y);
			await w.move(chat.x + 40, chat.y + 10);
			await w.move(link.x, link.y + 200);
			await pause(300);
			await w.click(link.x, link.y + 200);
			assert.ok(await w.wait(`window.clicks === ${i}`, 2000), `click ${i} of 10, after a press whose release never came, arrives: ${await w.evaluate("window.clicks")} have`);
			assert.equal(await w.evaluate(KEYBOARD), "the outie", `click ${i} of 10 puts the keyboard in the post`);
		}
		saw("10 clicks, each after a press whose release never came", await w.evaluate("window.clicks"));
		for (let i = 11; i <= 14; i++) {
			await w.click(chat.x, chat.y, "menu");
			await pause(200);
			await press({ x: link.x, y: link.y + 200 });
			assert.ok(await w.wait(`window.clicks === ${i}`, 2000), "after a right-click in the chat a click in the post arrives");
			assert.equal(await w.evaluate(KEYBOARD), "the outie", "and puts the keyboard in the post");
		}
		assert.equal(await w.evaluate("window.loads"), 0, "none of them loaded the post again");
		assert.ok(await w.evaluate(`!!${SPOT}`), "the outie is still up");
	}),
);
