import { assert, FRAME, goTo, inBoth, inPost, pause, post, scenario, type Session } from "./outie.ts";

type At = { x: number; y: number; wide: number };
type Post = { who: string; toggle: At | null; rows: (At & { text: string })[] };

const body = (who: string) => `<p>This is post <b>${who}</b>.</p><p style="height:900px">A long page.</p><script>
	const mid = (at) => { const { x, y, width, height } = at.getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2, wide: width }; };
	setInterval(() => {
		const toggle = document.querySelector("#cm126-toc-toggle");
		top.postMessage({ test: "back", who: "${who}", toggle: toggle && mid(toggle), rows: [...document.querySelectorAll("#cm126-toc a[href]")].map((a) => ({ text: a.innerText.trim(), ...mid(a) })) }, "*");
	}, 50);
</script>`;
/** What each frame's post says of itself, by its window: the one in sight and those kept out of sight go on saying it. */
const EARS = `void (window.said = new Map(), addEventListener("message", (event) => { if (event.data?.test === "back") window.said.set(event.source, event.data); }))`;
const IN_SIGHT = `(document.querySelector("[data-outie]") ? window.said.get(${FRAME}?.contentWindow) : null)`;

const seen = new Map<string, string[]>();

scenario("32 back", async (t) => {
	await inBoth(t, async ({ w, engine, roam, s: b, saw }) => {
		const a = await roam.session();
		const answers: string[] = [];
		seen.set(engine, answers);
		const STATE = `(location.pathname.includes(${JSON.stringify(a.id)}) ? "A" : location.pathname.includes(${JSON.stringify(b.id)}) ? "B" : location.pathname) + " " + (document.querySelector("[data-outie]") ? ${IN_SIGHT}?.who ?? "a post that says nothing" : "nothing")`;
		let start = 0;
		let step = 0;
		/** One of the 18 steps: the chat and the post in sight, and how many steps Back has gained since the first. */
		const then = async (what: string, state: string, gained: number) => {
			step += 1;
			await w.wait(`${STATE} === ${JSON.stringify(state)}`);
			await pause(400);
			const now = await w.evaluate<string>(STATE);
			const length = await w.evaluate<number>("history.length");
			start ||= length;
			answers.push(`${now}, ${length - start}`);
			saw(`${step} ${what}`, answers.at(-1));
			assert.equal(now, state, `${step}. ${what}`);
			assert.equal(length - start, gained, `${step}. ${what}: Back has ${gained} steps more than at the first`);
			assert.ok(await w.evaluate("window.once === 1"), `${step}. ${what}: Roam's page never loads again`);
		};
		const put = async (chat: Session, who: string) => {
			await post(chat, { call: `Post ${who}`, part: who, view: who, body: body(who) });
			assert.ok(await w.wait(`${IN_SIGHT}?.who === ${JSON.stringify(who)}`), `post ${who} shows`);
			await pause(300);
		};
		/** A click on an earlier post in the outie's list, opened first if it's folded away. */
		const pick = async (who: string) => {
			const row = `${IN_SIGHT}?.rows.find((row) => row.text.includes(${JSON.stringify(who)}) && row.wide > 0)`;
			if (!(await w.evaluate(`!!(${row})`))) {
				const toggle = await w.evaluate<At>(`${IN_SIGHT}.toggle`);
				const at = await inPost(w, toggle.x, toggle.y);
				await w.click(at.x, at.y);
			}
			assert.ok(await w.wait(row), `the list has a row for ${who}: ${JSON.stringify(await w.evaluate(`${IN_SIGHT}?.rows.map((row) => row.text)`))}`);
			const found = await w.evaluate<At>(row);
			const at = await inPost(w, found.x, found.y);
			await w.click(at.x, at.y);
		};

		await w.evaluate(EARS);
		await w.evaluate("void (window.once = 1)");
		await goTo(w, a); // from the other chat, so Back never leaves Roam's page
		await put(a, "A1");
		await put(a, "A2");
		await put(a, "A3");
		await then("three posts, one after the other", "A A3", 0);
		await pick("A1");
		await then("a click on the first in the list", "A A1", 0);
		await w.past(-1);
		await then("Back", "B nothing", 0);
		await w.past(1);
		await then("Forward", "A A1", 0);
		await put(a, "A4");
		await then("a new post arrives", "A A4", 0);
		await w.past(-1);
		await then("Back", "B nothing", 0);
		await w.past(1);
		await then("Forward", "A A4", 0);
		await goTo(w, b);
		await put(b, "B1");
		await put(b, "B2");
		await then("the other chat, two posts", "B B2", 1);
		await pick("B1");
		await then("a click on the first in the list", "B B1", 1);
		await goTo(w, a);
		await then("the first chat again", "A A4", 2);
		await put(a, "A5");
		await put(a, "A6");
		await then("two new posts there", "A A6", 2);
		await pick("A5");
		await then("a click on the one before", "A A5", 2);
		for (const state of ["B B1", "A A5", "B B1"]) {
			await w.past(-1);
			await then("Back", state, 2);
		}
		for (const state of ["A A5", "B B1", "A A5"]) {
			await w.past(1);
			await then("Forward", state, 2);
		}
		assert.equal(step, 18);
	});
	assert.equal(seen.get("Chrome")?.length, 18);
	assert.deepEqual(seen.get("WebKit"), seen.get("Chrome"), "both engines give the same answer at each of the 18 steps");
});
