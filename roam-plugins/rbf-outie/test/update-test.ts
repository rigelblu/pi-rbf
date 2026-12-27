import { appendFileSync, cpSync, mkdtempSync, readdirSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { hotSwapProbe } from "@earendil-works/pi-roam/v1/testing";
import { listen, telling, tells } from "./helpers-b.ts";
import { assert, goTo, inBoth, pause, PLUGIN, scenario, showPage, shows } from "./outie.ts";

/** The copy of the plugin that this scenario's Roam runs: the last one made. */
const running = () =>
	readdirSync(tmpdir())
		.filter((each) => each.startsWith("outie-"))
		.map((each) => join(tmpdir(), each, "rbf-outie"))
		.sort((a, b) => statSync(b).birthtimeMs - statSync(a).birthtimeMs)[0]!;

scenario("42 update", async (t) => {
	let version = 0;
	await inBoth(t, async ({ w, roam, s: a, saw }) => {
		const b = await roam.session();
		const at = running();
		await listen(w);
		const post = async (chat: typeof a, name: string, n: number) => {
			await showPage(chat, `${name}.html`, telling(name));
			await shows(w, n);
			await tells(w, name);
		};
		await goTo(w, b);
		await post(b, "B1", 1);
		await goTo(w, a);
		await post(a, "A1", 1);
		await pause(800);

		const only = async (what: string, name: string) => {
			await w.evaluate("void (window.said = {})");
			await pause(1200);
			assert.deepEqual(await w.evaluate("Object.keys(window.said)"), [name], `${what}: only the post in front runs`);
		};
		const clean = async (what: string) => {
			assert.equal(await w.evaluate(`document.querySelectorAll("[data-outie-layer]").length`), 1, `${what}: one layer`);
			assert.equal(await w.evaluate(`document.adoptedStyleSheets.filter((sheet) => [...sheet.cssRules].some((rule) => rule.cssText.includes("outie-layer"))).length`), 1, `${what}: one style sheet of the plugin's`);
		};
		const update = async (name: string) => {
			version += 1;
			// Append real code: a changed comment falls out of what Roam builds, and then Roam updates nothing.
			for (const file of ["web.tsx", "server.ts"]) appendFileSync(join(at, file), `\nObject.assign(globalThis, { rbfOutieVersion: ${version} });\n`);
			await roam.server.apply(BACKGROUND_CONTEXT);
			assert.ok(await w.wait(`window.rbfOutieVersion === ${version}`, 15_000), `update ${version}: the open page has the new code`);
			await tells(w, name, "true", 9000);
			await pause(800);
			await clean(`update ${version}`);
			await only(`update ${version}`, name);
			assert.equal(await w.evaluate(`document.querySelectorAll("[data-outie-layer] iframe").length`), 1, `update ${version}: the posts of the version before are gone`);
			saw(`update ${version}`, "the post is there again by itself");
		};

		await update("A1");
		await post(a, "A2", 2);
		await only("the next post", "A2");
		await goTo(w, b);
		await shows(w, 1);
		await tells(w, "B1");
		await clean("the other chat");
		await goTo(w, a);
		await shows(w, 2);

		await update("A2");
		await post(a, "A3", 3);
		await goTo(w, b);
		await shows(w, 1);
		await tells(w, "B1");
		await clean("after both updates");
	});

	const copy = join(mkdtempSync(join(realpathSync(tmpdir()), "swap-")), "rbf-outie");
	cpSync(PLUGIN, copy, { recursive: true, filter: (file) => file !== join(PLUGIN, "test") && file !== join(PLUGIN, "tsconfig.json") });
	for (const lane of ["idle", "together"] as const) {
		const report = await hotSwapProbe({ lane, plugins: [copy] }, BACKGROUND_CONTEXT);
		t.diagnostic(`${lane}: old code kept ${report.retained.length} times; looked at ${report.marked.join(", ")}`);
		assert.deepEqual(report.applyFailures, [], `${lane}: each update is made`);
		assert.equal(report.retained.length, 0, `${lane}: the old code is kept 0 times: ${JSON.stringify(report.retained.slice(0, 2)).slice(0, 600)}`);
		assert.ok(report.marked.some((each) => each.endsWith("/web")) && report.marked.some((each) => each.endsWith("/server")), `${lane}: it looked at the page and the server: ${report.marked.join(", ")}`);
	}
});
