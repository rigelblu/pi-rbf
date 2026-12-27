import { assert, goTo, inBoth, post, scenario, SHOWN, shows, type Eyes } from "./outie.ts";
import { chrome, webkit } from "./eyes.ts";

/** Opens the chat and fails unless its post is in sight within 5 s of that. */
async function within(what: string, open: () => Promise<Eyes>, saw: (what: string, seen: unknown) => void): Promise<void> {
	const from = Date.now();
	await shows(await open(), 1, 5000);
	const took = Date.now() - from;
	saw(what, `the post showed after ${took} ms`);
	assert.ok(took <= 5000, `${what}: the post shows within 5 s, and it took ${took} ms`);
}

scenario("2 away", (t) =>
	inBoth(t, async ({ w, engine, roam, s, saw }) => {
		const other = await roam.session();
		await post(other);
		assert.equal(await w.evaluate(SHOWN), null, "the chat on screen shows no outie of another chat's post");
		await within("another chat was on screen", async () => (await goTo(w, other), w), saw);

		const address = await w.evaluate<string>(`location.origin + ${JSON.stringify(s.path)}`);
		await w.go("about:blank");
		assert.ok(await w.wait(`location.href === "about:blank"`), "no page is open");
		await post(s);
		await within("no page was open", async () => (await w.go(address), w), saw);

		const third = await roam.session();
		await w.go("about:blank");
		assert.ok(await w.wait(`location.href === "about:blank"`), "no page is open");
		await post(third);
		await roam.restart();
		let again: Eyes | undefined;
		try {
			await within("Roam has quit and started again since", async () => (again = await (engine === "Chrome" ? chrome(third) : webkit(third))), saw);
		} finally {
			await again?.close();
		}
	}),
);
