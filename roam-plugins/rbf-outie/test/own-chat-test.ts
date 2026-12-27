import { assert, FRAME, goTo, howOf, inBoth, post, scenario, SHOWN, shows } from "./outie.ts";

scenario("1 own chat", (t) =>
	inBoth(t, async ({ w, roam, s, saw }) => {
		const other = await roam.session();

		assert.equal(howOf(await post(other, { call: "Only for the other chat" })), "opened");
		assert.equal(await w.wait(`${SHOWN} !== null || ${FRAME}`, 1500), false, "the chat on screen shows no outie");

		await goTo(w, other);
		await shows(w, 1);
		saw("in its own chat", await w.evaluate(SHOWN));

		assert.equal(howOf(await post(other, { call: "And another" })), "navigated");
		await shows(w, 2);

		await goTo(w, s);
		assert.equal(await w.evaluate(SHOWN), null, "back in the first chat there's still no outie");
	}),
);
