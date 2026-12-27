import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { join } from "node:path";
import { ASKABLE, told } from "./helpers-a.ts";
import { assert, BOX, goTo, inBoth, PANE, pane, pause, post, scenario, shows } from "./outie.ts";

const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;
/** A diff that takes `changed` lines and puts as many in their place, half each. */
const diff = (changed: number) => {
	const half = changed / 2;
	const lines = (sign: string, name: string) => Array.from({ length: half }, (_, i) => `${sign}const ${name}${i} = { name: "item ${i}", size: ${i} };`).join("\n");
	return `diff --git a/src/long.ts b/src/long.ts\n--- a/src/long.ts\n+++ b/src/long.ts\n@@ -1,${half} +1,${half} @@\n${lines("-", "old")}\n${lines("+", "new")}\n`;
};
const POSTS = 20;

scenario("20 speed", (t) =>
	inBoth(t, async ({ w, engine, roam, s, saw }) => {
		saw("the Mac's load as this starts", loadavg().map((each) => each.toFixed(1)).join(", "));

		// 20 posts, one at a time, each timed from the moment the agent's `show` starts.
		await w.evaluate(`void (window.seen = {}, addEventListener("message", (event) => { if (event.data?.seen) window.seen[event.data.seen] ??= event.data.at; }))`);
		const command = [process.env.OUTIE_PYTHON!, "-B", "-I", PANE].map(quoted).join(" ");
		const now = `/usr/bin/perl -MTime::HiRes=time -e 'printf "%d", time * 1000'`;
		for (let i = 1; i <= POSTS; i++) writeFileSync(join(s.folder, `body${i}.html`), `<p>Post ${i}.</p><script>addEventListener("load", () => top.postMessage({ seen: ${i}, at: Date.now() }, "*"));</script>`);
		writeFileSync(
			join(s.folder, "posts.sh"),
			`export CM126_DIR=${quoted(process.env.CM126_DIR!)}
i=1
while [ $i -le ${POSTS} ]; do
	U=$(${command} page --call "Post $i" --part "speed" --view "post $i" --body-file body$i.html --agent agy --turn 1) || exit 1
	${now} >t0-$i
	${command} show "$U" --agent agy --turn 1 >said-$i 2>&1
	${now} >t1-$i
	sleep 3
	i=$((i + 1))
done
touch done
`,
		);
		await s.send(`[run] /bin/sh posts.sh`);
		for (let i = 0; i < 1500 && !existsSync(join(s.folder, "done")); i++) await pause(100);
		assert.ok(existsSync(join(s.folder, "done")), "the 20 posts are made");
		const at = (name: string) => Number(readFileSync(join(s.folder, name), "utf8"));
		const seen = await w.evaluate<Record<string, number>>("window.seen");
		const sight: number[] = [];
		const shows_: number[] = [];
		for (let i = 1; i <= POSTS; i++) {
			assert.match(readFileSync(join(s.folder, `said-${i}`), "utf8"), /"how"/, `show ${i} answered`);
			assert.ok(seen[i], `${engine}: post ${i} came into sight`);
			sight.push(seen[i]! - at(`t0-${i}`));
			shows_.push(at(`t1-${i}`) - at(`t0-${i}`));
		}
		const sorted = sight.toSorted((a, b) => a - b);
		saw("ms from show to the post in sight", sight.join(", "));
		saw("ms show took", shows_.join(", "));
		assert.ok(sorted[POSTS / 2 - 1]! <= 1100, `${engine}: half the posts are in sight within 1.1 s: the ${POSTS / 2}th took ${sorted[POSTS / 2 - 1]} ms`);
		assert.ok(sorted.at(-1)! <= 2500, `${engine}: all are in sight within 2.5 s: the slowest took ${sorted.at(-1)} ms`);
		assert.ok(Math.max(...shows_) <= 5000, `${engine}: show answers within 5 s: the slowest took ${Math.max(...shows_)} ms`);

		const from = Date.now();
		const checked = await pane(s, ["check"]);
		const took = Date.now() - from;
		assert.equal(checked.code, 0, checked.err);
		saw("ms check took, with its usual wait", took);
		assert.ok(took <= 12_000, `${engine}: check answers within 12 s: it took ${took} ms`);

		if (engine !== "WebKit") return;
		// How long Roam's own page stands still while a diff opens, in a chat that's been open for two seconds.
		const fresh = await roam.session();
		await goTo(w, fresh);
		assert.ok(await w.wait(BOX, 9000));
		await pause(2000);
		await w.evaluate(`void (window.longest = 0, window.was = performance.now(), setInterval(() => { const now = performance.now(); window.longest = Math.max(window.longest, now - window.was - 10); window.was = now; }, 10))`);
		let n = 0;
		const stands: string[] = [];
		const over: string[] = [];
		// The largest one counts by its fastest of three: a busy Mac only adds time. The others count at once, because the first post's time holds the opening of the outie.
		for (const [what, changed, limit, times] of [["a small diff", 2, 300, 1], ["a diff of 264 lines", 264, 500, 1], ["a diff of 2,000 lines", 2000, 2500, 3]] as const) {
			const file = join(fresh.folder, `${changed}.diff`);
			writeFileSync(file, diff(changed));
			const each: number[] = [];
			for (let time = 1; time <= times; time++) {
				const call = times === 1 ? what : `${what}, ${time}`;
				await pause(500);
				await w.evaluate("void (window.longest = 0)");
				await post(fresh, { call, more: ["--diff", file] });
				await shows(w, ++n);
				await told(w, `${call} is drawn`, `document.querySelector(".call")?.textContent === ${JSON.stringify(call)} && [...document.querySelectorAll("*")].some((each) => each.shadowRoot?.querySelector("[data-line]"))`, 15_000);
				await pause(1500);
				each.push(Math.round(await w.evaluate<number>("window.longest")));
			}
			stands.push(`${what}: ${each.join(", ")} ms`);
			if (Math.min(...each) > limit) over.push(`${what} holds Roam's page for ${Math.min(...each)} ms, over ${limit}`);
		}
		saw("Roam's page stands still at the longest", stands.join("; "));
		assert.deepEqual(over, [], `${engine}: Roam's page stands still no longer than it may`);
	}, { edits: [ASKABLE] }),
);
