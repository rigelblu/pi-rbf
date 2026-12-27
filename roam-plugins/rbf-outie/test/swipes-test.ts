import { assert, FRAME, goTo, inBoth, inPost, pane, pause, post, scenario, type Session } from "./outie.ts";

type At = { x: number; y: number };
type Post = { who: string; aside: number; page: number; down: number; wide: At; plain: At; toggle: At | null; rows: (At & { text: string })[] };

/** A post with a part that scrolls sideways. `busy`: it hangs that long as it opens. `broad`: the whole page is wider than the outie. */
const body = (who: string, busy: number, broad: boolean) => `${broad ? `<div style="width:1900px;height:8px;background:#735"></div>` : ""}
<p>This is post <b>${who}</b>.</p><div id="wide" style="overflow-x:auto;height:120px"><div style="width:2400px;height:90px;background:linear-gradient(90deg,#357,#735)"></div></div><p id="plain" style="height:1400px">A long page.</p><script>
	const mid = (at) => { const { x, y, width, height } = at.getBoundingClientRect(); return { x: x + width / 2, y: y + Math.min(height / 2, 150), shown: width > 0 }; };
	setInterval(() => {
		const toggle = document.querySelector("#cm126-toc-toggle");
		top.postMessage({ test: "swipe", who: "${who}", aside: document.querySelector("#wide").scrollLeft, page: Math.round(scrollX), down: Math.round(scrollY), wide: mid(document.querySelector("#wide")), plain: mid(document.querySelector("#plain")),
			toggle: toggle && mid(toggle), rows: [...document.querySelectorAll("#cm126-toc a[href]")].map((a) => ({ text: a.innerText.trim(), ...mid(a) })).filter((row) => row.shown) }, "*");
	}, 40);
	const from = performance.now();
	while (performance.now() - from < ${busy});
	// Chrome hands a page that froze all the movement it missed as one, but only now and then: here it always comes when a swipe opened the page.
	if (${busy} && sessionStorage.getItem("been")) document.querySelector("#plain").dispatchEvent(new WheelEvent("wheel", { deltaX: -480, bubbles: true, cancelable: true, composed: true }));
	if (${busy}) sessionStorage.setItem("been", "1");
</script>`;
const EARS = `void (window.said = new Map(), addEventListener("message", (event) => { if (event.data?.test === "swipe") window.said.set(event.source, { ...event.data, at: performance.now() }); }))`;
/** What the post in sight says, or null when it says nothing: a page of the agent's own. */
const IN_SIGHT = `(() => { const it = window.said.get(${FRAME}?.contentWindow); return it && performance.now() - it.at < 400 ? it : null; })()`;
const NOTHING = "a page that says nothing";

scenario("35 swipes", (t) =>
	inBoth(t, async ({ w, roam, s: a, saw }) => {
		const b = await roam.session();
		const now = () => w.evaluate<Post | null>(IN_SIGHT);
		let start = 0;
		let gained = 0;
		const then = async (what: string, who: string) => {
			await pause(500);
			const seen = (await now())?.who ?? NOTHING;
			const length = await w.evaluate<number>("history.length");
			start ||= length;
			saw(what, `${seen}; history ${length - start}`);
			assert.equal(seen, who, what);
			assert.equal(length - start, gained, `${what}: Back has ${gained} steps more than at first: only another chat adds one`);
		};
		const put = async (chat: Session, who: string, { busy = 0, broad = false } = {}) => {
			await post(chat, { call: `Post ${who}`, part: who, view: who, body: body(who, busy, broad) });
			assert.ok(await w.wait(`${IN_SIGHT}?.who === ${JSON.stringify(who)}`), `post ${who} shows`);
			await pause(700);
		};
		/** Where the fingers are: over a part of the post, or just over the outie. */
		const spot = async (over: "plain" | "wide" | "outie") => {
			const seen = await now();
			return seen && over !== "outie" ? await inPost(w, seen[over].x, seen[over].y) : await inPost(w, 90, 300);
		};
		const roll = async (at: At, dx: number, dy: number, times: number) => {
			for (let i = 0; i < times; i++) {
				await w.wheel(at.x, at.y, dx, dy);
				await pause(14);
			}
		};
		/** Fingers move for a fifth of a second, then the trackpad glides on for a second. */
		const swipe = async (way: "right" | "left", over: "plain" | "wide" | "outie" = "plain", glide = 55) => {
			const at = await spot(over);
			const by = way === "right" ? -25 : 25;
			await roll(at, by, 0, 12);
			for (let i = 0; i < glide; i++) {
				await w.wheel(at.x, at.y, Math.round(by * 0.94 ** i) || Math.sign(by), 0);
				await pause(14);
			}
		};

		await w.evaluate(EARS);
		await put(a, "1");
		await put(a, "2");
		await put(a, "3");
		await then("three posts, one after the other", "3");
		for (const who of ["2", "1", "1"]) {
			await swipe("right");
			await then("a swipe to the right", who);
		}
		for (const who of ["2", "3", "3"]) {
			await swipe("left");
			await then("a swipe to the left", who);
		}

		const row = `${IN_SIGHT}?.rows.find((row) => row.text === "1")`;
		if (!(await w.evaluate(`!!(${row})`))) {
			const toggle = (await now())!.toggle!;
			const at = await inPost(w, toggle.x, toggle.y);
			await w.click(at.x, at.y);
		}
		assert.ok(await w.wait(row), `the list has a row for 1: ${JSON.stringify((await now())?.rows.map((each) => each.text))}`);
		const found = await w.evaluate<At>(row);
		const at = await inPost(w, found.x, found.y);
		await w.click(at.x, at.y);
		await then("a click on 1 in the list", "1");
		await pause(500); // a page's first half second doesn't count
		await swipe("right");
		await then("a swipe to the right after it", "3");
		await swipe("left");
		await then("and to the left again", "1");

		await put(a, "4");
		await then("a new post has come", "4");
		await swipe("right");
		await then("a swipe to the right shows the one the owner was on", "1");
		await swipe("left");
		await then("and to the left the new one", "4");

		await swipe("left", "wide");
		assert.ok((await now())!.aside > 0, "the wide part scrolls");
		await then("over a wide part, to the left", "4");
		await swipe("right", "wide");
		assert.ok((await now())!.aside < 20, "and scrolls back");
		await then("over it, to the right and on past its edge", "4");

		await roll(await spot("plain"), -6, 22, 40);
		assert.ok((await now())!.down > 0, "the post scrolls down");
		await then("a scroll down that drifts to the side", "4");
		await roll(await spot("plain"), 0, -30, 40);
		await pause(400);
		await roll(await spot("plain"), -12, 0, 6);
		await then("after 72 px", "4");

		const middle = await inPost(w, 90, 300);
		await w.pinch(middle.x, middle.y, 1);
		assert.ok(await w.wait(`${FRAME}.getBoundingClientRect().width > 1.5 * ${FRAME}.offsetWidth`), "the post is pinched closer");
		await pause(500);
		await swipe("right");
		await then("in a post pinched closer", "4");
		for (let i = 0; i < 2; i++) await w.pinch(middle.x, middle.y, -0.9);
		assert.ok(await w.wait(`Math.abs(${FRAME}.getBoundingClientRect().width - ${FRAME}.offsetWidth) < 2`), "the pinch is back");
		await pause(500);

		const cleared = await pane(a, ["clear", "--agent", "agy", "--turn", "1"]);
		assert.equal(cleared.code, 0, cleared.err);
		await pause(1200);
		await then("the agent clears", NOTHING);
		await swipe("right");
		await then("a swipe to the right shows the last post", "4");

		await put(a, "5");
		await put(a, "6", { busy: 800 });
		await put(a, "7");
		await swipe("right", "plain", 90);
		await pause(600);
		await then("a post that's busy for 0.8 s as it opens isn't skipped", "6");

		await put(a, "8", { broad: true });
		await swipe("left", "outie");
		assert.ok((await now())!.page > 0, "the wide page scrolls");
		await then("in a page wider than the outie, to the left", "8");
		await swipe("right", "outie");
		assert.ok((await now())!.page < 20, "and scrolls back");
		await then("and to the right", "8");

		await goTo(w, b);
		gained += 1;
		await put(b, "9");
		await then("another chat, with one post", "9");
		await swipe("right");
		await then("a swipe there, with nothing before it", "9");
		await goTo(w, a);
		gained += 1;
		await then("the first chat again", "8");
	}),
);
