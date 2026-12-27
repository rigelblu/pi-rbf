import { listen, overRestarts, swipe, telling, tells } from "./helpers-b.ts";
import { assert, BOX, goTo, pause, scenario, type Session, showPage } from "./outie.ts";

scenario("44 way back", (t) =>
	overRestarts(t, async ({ w, roam, s, saw, restart }) => {
		const other = await roam.session();
		await listen(w);
		const post = async (who: string) => void (await showPage(s, `${who}.html`, telling("post", `<p>Post ${who}</p><script>setInterval(() => top.postMessage({ test: "who", who: "${who}" }, "*"), 40);</script><p style="height:900px"></p>`)));
		/** Fails unless the outie shows this post, and goes on showing it. */
		const is = async (what: string, who: string, ms = 9000) => {
			await tells(w, "who", `it.who === "${who}"`, ms);
			await pause(700); // a page's first half second doesn't count for the next swipe
			const now = await tells<{ who: string }>(w, "who");
			saw(what, now.who);
			assert.equal(now.who, who, what);
		};
		const back = async (what: string, ...posts: string[]) => {
			for (const who of posts) {
				await swipe(w, -1);
				await is(`${what}: two fingers to the right`, who);
			}
		};
		const forth = async (what: string, ...posts: string[]) => {
			for (const who of posts) {
				await swipe(w, 1);
				await is(`${what}: two fingers to the left`, who);
			}
		};

		await post("A");
		await is("the first post", "A");
		await post("B");
		await is("the second", "B");
		await goTo(w, other);
		await post("C");
		await post("D");
		await post("D");
		await goTo(w, s);
		await is("back in the chat", "D");
		await back("posts that came while the owner was elsewhere", "C", "B", "A");
		await forth("and back again", "B", "C", "D");
		await back("one step back", "C");
		await post("E");
		await is("a new post", "E");
		await back("from it", "C");
		await forth("and again", "E");

		const { born } = await tells<{ born: number }>(w, "post");
		await restart();
		assert.ok(await w.wait(BOX, 30_000), "the page is still open");
		await tells(w, "post", `it.born !== ${born}`, 30_000); // the old page goes on saying who it is until the new one is in
		await is("Roam has quit and started again", "E");
		await back("after the restart", "D", "C", "B", "A");
		await forth("after the restart", "B", "C", "D", "E");

		await back("before a page load", "D");
		await w.reload();
		assert.ok(await w.wait(BOX, 15_000), "the page loads again");
		await listen(w);
		await is("after a page load", "E");
		await back("after a page load", "D", "C", "B", "A");
		await forth("after a page load", "B", "C", "D", "E");
	}),
);
