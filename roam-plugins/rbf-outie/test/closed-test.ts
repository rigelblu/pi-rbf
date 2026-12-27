import { addView, button, has, load, title } from "./helpers-a.ts";
import { assert, BOX, clickOn, goTo, inBoth, pane, post, scenario, shows } from "./outie.ts";

const OUTIE = has(title("Outie"));

scenario("3 closed", (t) =>
	inBoth(t, async ({ w, engine, roam, s }) => {
		const other = await roam.session();
		const close = async () => {
			await clickOn(w, button("Close Outie"));
			assert.ok(await w.wait(`!${OUTIE}`, 3000), `${engine}: the × closes the outie`);
		};
		const stays = async (after: string) => {
			assert.ok(await w.wait(BOX, 15_000), "the chat is there");
			assert.equal(await w.wait(OUTIE, 1500), false, `${engine}: the outie is still closed after ${after}`);
		};
		const awayAndBack = async () => {
			await goTo(w, other);
			await goTo(w, s);
		};

		await post(s);
		await post(s);
		await shows(w, 2);
		await close();
		await awayAndBack();
		await stays("going to another chat and back");
		for (let time = 1; time <= 4; time++) {
			await load(w);
			await stays(`page load ${time}`);
		}

		const cleared = await pane(s, ["clear", "--agent", "agy", "--turn", "1"]);
		assert.equal(cleared.code, 0, `the agent's clear runs: ${cleared.err}`);
		await stays("the agent's clear");
		await awayAndBack();
		await stays("the agent's clear, and going away and back");

		await post(s);
		assert.ok(await w.wait(OUTIE, 9000), `${engine}: the next post opens the outie`);
		await shows(w, 4); // the cleared page was post 3

		await close();
		await addView(w, "Outie");
		await shows(w, 4);
		for (let time = 1; time <= 4; time++) {
			await load(w);
			assert.ok(await w.wait(OUTIE, 5000), `${engine}: opened by hand, the outie is open after page load ${time}`);
			await shows(w, 4);
		}
	}),
);
