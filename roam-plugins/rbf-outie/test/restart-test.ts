import { ask, ASKABLE, door, told } from "./helpers-a.ts";
import { chrome, type Eyes, webkit } from "./eyes.ts";
import { assert, BOX, fresh, FRAME, post, scenario, shows } from "./outie.ts";

const SRC = `(${FRAME})?.src`;

scenario("12 restart", async (t) => {
	const roam = await fresh([ASKABLE]);
	let port = roam.server.port;
	const front = await door(() => port);
	roam.server = front.behind(roam.server);
	const open: { w: Eyes; s: Awaited<ReturnType<typeof roam.session>>; was: string }[] = [];
	try {
		for (const eyes of [chrome, webkit]) {
			const s = await roam.session();
			const w = await eyes(s);
			const each = { w, s, was: "" };
			open.push(each);
			assert.ok(await w.wait(BOX, 15_000), "the chat opens");
			await post(s, { call: "Before the restart" });
			await shows(w, 1);
			await post(s, { call: "The newest before it" });
			await shows(w, 2);
			await told(w, "the post has loaded", `document.querySelector(".call")?.textContent === "The newest before it"`);
			each.was = await w.evaluate<string>(SRC);
		}

		await roam.restart();
		const from = Date.now();
		port = roam.server.port;
		roam.server = front.behind(roam.server);
		for (const { w, was } of open) {
			// Nothing is pressed from here on.
			assert.ok(await w.wait(`${SRC} && ${SRC} !== ${JSON.stringify(was)}`, 5000), `${w.engine}: the outie takes the post's new address`);
			await shows(w, 2, 5000);
			await told(w, "the outie shows its post again", `document.querySelector(".call")?.textContent === "The newest before it"`, Math.max(0, from + 5000 - Date.now()));
			const took = Date.now() - from;
			t.diagnostic(`${w.engine}: the post showed again after ${took} ms`);
			assert.ok(took <= 5000, `${w.engine}: the post shows again within 5 s, and it took ${took} ms`);
		}
		for (const { w, s } of open) {
			await post(s, { call: "After the restart" });
			await shows(w, 3);
			await told(w, "the next post shows", `document.querySelector(".call")?.textContent === "After the restart"`);
			assert.equal(await ask(w, "document.readyState"), "complete");
		}
	} finally {
		for (const { w } of open) await w.close();
		front.close();
	}
});
