import { ask, ASKABLE, load, press, told } from "./helpers-a.ts";
import { chrome, webkit } from "./eyes.ts";
import { assert, inBoth, pane, pause, post, scenario, shows, type Edit, type Eyes, type Stage } from "./outie.ts";

const ROWS = `document.querySelectorAll("#cm126-toc a[href]").length`;
/** The last post is there, with all its scripts done: the list, if it draws one, is drawn. */
const loaded = async (w: Eyes) => {
	await told(w, "the newest post has loaded", `document.readyState === "complete" && document.querySelector(".call")?.textContent === "The third"`);
	await pause(600);
};

/** Three posts and a Clear, then the browser quits and opens again. Answers the new window, with the post loaded. */
async function clearAndQuit({ w, engine, s }: Stage, then: (w: Eyes) => Promise<void>): Promise<void> {
	await post(s, { call: "The first", part: "the first" });
	await post(s, { call: "The second", part: "the second" });
	await post(s, { call: "The third", part: "the third" });
	await shows(w, 3);
	await loaded(w);
	await press(w, "#cm126-toc-toggle");
	await told(w, "the list has rows", `${ROWS} > 0`);
	await pause(500);
	await press(w, "#cm126-toc-clear");
	await told(w, "Clear leaves no row", `${ROWS} === 0`);
	await pause(1500); // the click is kept on its way, at most three times a second
	await then(w);
	await w.close();
	const again = await (engine === "Chrome" ? chrome(s) : webkit(s));
	try {
		await shows(again, 3);
		await loaded(again);
		await then(again);
	} finally {
		await again.close();
	}
}

const run = (t: Parameters<Parameters<typeof scenario>[1]>[0], then: (stage: Stage, w: Eyes, time: number) => Promise<void>, edits: readonly Edit[] = []) =>
	inBoth(t, async (stage) => {
		let time = 0;
		await clearAndQuit(stage, (w) => then(stage, w, ++time));
	}, { edits: [ASKABLE, ...edits] });

scenario("11 clear", (t) =>
	run(t, async ({ engine, s }, w, time) => {
		const none = async (when: string) => {
			await loaded(w);
			assert.equal(await ask(w, ROWS), 0, `${engine}: still no row ${when}`);
		};
		if (time === 1) {
			await load(w);
			return none("after a page load");
		}
		await none("after the browser quits and opens again");
		const checked = await pane(s, ["check", "--wait", "0"]);
		assert.equal(checked.code, 0, checked.err);
		await load(w);
		await none("after the agent's check");
	}),
);

scenario("11 clear, control", (t) =>
	run(
		t,
		async ({ engine }, w, time) => {
			if (time === 2) await told(w, `${engine}: without the plugin keeping your clicks, the rows are back after the quit`, `${ROWS} > 0`);
		},
		[["pages.ts", "await save(session, key, text);", "void save;"]],
	),
);
