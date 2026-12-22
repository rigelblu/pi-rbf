import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, testModelProvider } from "@earendil-works/pi-roam/v1/testing";
import { addAgy, context, LISTS, MISSING, page, scriptedAgy, SIGNED_OUT } from "./roam.ts";
import { agyInFolders, play, Roam, type Session } from "./sessions.ts";

let w: Awaited<ReturnType<typeof page>> | undefined;
afterEach(async () => {
	await w?.close(context);
	w = undefined;
});

async function providers() {
	w = await page();
	await w.open("/");
	await w.browser.wait(`!!document.querySelector("[data-home-intro]")`);
	await w.browser.evaluate(`dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))`);
	await w.sees("All model providers");
	return w;
}

it("1 first screen: one click to Connected, then Coding on AGY", async () => {
	scriptedAgy(LISTS);
	const { press, sees, shot, words } = await providers();
	await shot("1-first-screen-1");
	await press("All model providers");
	await sees("AGY");
	await shot("1-first-screen-2-all-providers");
	await press("AGY");
	await sees("Connected");
	await sees("6 models");
	await shot("1-first-screen-3-connected");
	await press("Continue");
	await sees("Session defaults\nGlobal\nModel\nGemini Carbon\n(AGY)");
	await shot("1-first-screen-4-session-defaults");
	await press("Continue");
	await w!.browser.wait(`!!document.querySelector('[contenteditable="true"], textarea')`);
	assert.match(await words(), /Gemini Carbon/);
	await shot("1-first-screen-5-coding");
	assert.deepEqual(w!.browser.errors, []);
});

const words: [string, () => void, string][] = [
	["missing", () => void (process.env.RBF_AGY_BIN = MISSING), "AGY isn't installed on this Mac. Install it, then press Refresh models."],
	["signed-out", () => void scriptedAgy(SIGNED_OUT), "AGY isn't signed in on this Mac. Run agy in a terminal, sign in, then press Refresh models."],
	["odd-output", () => void scriptedAgy({ out: "Gemini Neon, high\n" }), "AGY didn't list its models. Press Refresh models to try again."],
];
for (const [name, set, reason] of words) {
	it(`10 no agy: AGY's settings say why, ${name}`, async () => {
		set();
		let path = "";
		w = await page(async (server) => {
			const { workspace, thing } = await addAgy(server);
			path = `/at/w/${workspace}/t/${thing}/settings`;
		});
		await w.open(path);
		await w.sees(reason);
		await w.shot(`10-no-agy-settings-${name}`);
		scriptedAgy(LISTS);
		await w.press("Refresh models");
		await w.browser.wait(`!document.body.innerText.includes(${JSON.stringify(reason)})`);
		await w.shot("2-models-settings");
		await w.press("Models");
		await w.sees("Orchestrator (Neon)");
		await w.shot("2-models-list");
		assert.deepEqual(w.browser.errors, []);
	});
}

it("10 no agy: the first screen, with AGY missing", async () => {
	process.env.RBF_AGY_BIN = MISSING;
	const { press, sees, shot } = await providers();
	await press("All model providers");
	await sees("AGY");
	await press("AGY");
	await sees("Connected\nGlobal\nAGY\nNo models available");
	await shot("10-no-agy-first-screen");
});

it("10 no agy: a session on another provider still answers", async () => {
	process.env.RBF_AGY_BIN = MISSING;
	let path = "";
	w = await page(async (server) => {
		const { workspace: pi } = await addAgy(server);
		const me = await owner(server, context);
		const by = { kind: "person", person: me.person } as const;
		const provider = await testModelProvider(server, { workspace: pi, by: me, script: ["Still here."] }, context);
		path = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const folder = ids.folder(mkdtempSync(join(tmpdir(), "project-")));
			const project = await makeWorkspace(things, Project, { workspace: pi, name: "Home", input: { folder }, by }, ctx);
			const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
			const session = await makeWorkspace(things, SessionWorkspace, { workspace: project.workspace, name: "Errands", input: { model }, by }, ctx);
			return `/w/${pi}/${project.workspace}/${session.workspace}`;
		}, context);
	});
	await w.open(path);
	const box = `[contenteditable="true"], textarea`;
	await w.browser.wait(`!!document.querySelector(${JSON.stringify(box)})`);
	await w.browser.type(box, "hello");
	await w.browser.enter();
	await w.sees("Still here.");
});

it("5 order: the page shows text, step, text and a turn's line, and the same after it's opened again", async () => {
	let path = "";
	let session!: Session;
	process.env.RBF_AGY_BIN = agyInFolders();
	w = await page(async (server) => {
		session = await (await Roam.in(server)).session();
		path = session.path;
	});
	await w.open(path);
	await session.send(play(["text", "Looking."], ["start", "a", "ls -1"], ["done", "a", "a.txt"], ["text", "One file."], ["end", "max_tokens"]));
	await session.ends();
	await session.send("/goal ship it");
	const inOrder = async () => {
		await w!.sees("AGY would run /goal as its own command.");
		const words = await w!.words();
		const places = ["Looking.", "Used agy_step", "One file.", "AGY reached a limit. Its answer may be cut off."].map((each) => words.lastIndexOf(each));
		assert.ok(places.every((place, nth) => place > (places[nth - 1] ?? -1)), `${places}: ${words}`);
	};
	await inOrder();
	await w.shot("5-order");
	await w.open(path);
	await inOrder();
	assert.deepEqual(w.browser.errors, []);
});
