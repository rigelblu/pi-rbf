import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "node:test";
import { until } from "@earendil-works/pi-roam/v1";
import { ModelDefinitions } from "@earendil-works/pi-roam/v1/server/providers";
import { type TestServer, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { Agy } from "../contract.ts";
import { messages } from "../messages.ts";
import { listModels } from "../models.ts";
import { context, LISTS, MISSING, namesOf, PLUGIN, REAL_LIST, type Script, scriptedAgy, SIGNED_OUT, withAgy } from "./roam.ts";
import { agyInFolders } from "./sessions.ts";

let server: TestServer | undefined;
const roam = async () => (server = await testServer({ plugins: [PLUGIN] }, context));
afterEach(async () => {
	await server?.close(context);
	server = undefined;
});

const expected = (list: string) => {
	const rows = list.split("\n").map((line) => line.split("\t")[0]!).filter((id) => /^(gemini|claude)-/.test(id));
	return Object.fromEntries(
		[...new Set(rows.map((id) => id.replace(/-(low|medium|high|xhigh)$/, "")))].sort().map((id) => [id, ["low", "medium", "high", "xhigh"].filter((effort) => rows.includes(`${id}-${effort}`))]),
	);
};

const shown = () =>
	withAgy(server!, async (agy, ctx) => {
		const { rows } = await until(agy.models, ({ rows }) => rows.length > 0, within("the models", ctx));
		const definitions = (await server!.host.registry(ModelDefinitions, ctx)).value.get(Agy.name)!.value;
		const found: Record<string, unknown> = {};
		for (const { model, thinkingLevels } of rows.toSorted((a, b) => (a.model < b.model ? -1 : 1))) {
			const { thinkingLevelMap, reasoning } = (await definitions.definition(undefined as never, model, ctx)) as { thinkingLevelMap: Record<string, string | null>; reasoning: boolean };
			found[model] = Object.keys(thinkingLevelMap).filter((level) => thinkingLevelMap[level] !== null);
			assert.equal(reasoning, (found[model] as string[]).length > 0);
			assert.deepEqual(thinkingLevels, reasoning ? found[model] : ["off"]);
		}
		assert.equal(rows.length, Object.keys(found).length);
		return found;
	});

it("2 models: real, every Gemini and Claude model of a fresh `agy models` with its efforts", async () => {
	process.env.RBF_AGY_BIN = process.env.AGY_REAL_MODELS!;
	const list = execFileSync(process.env.AGY_REAL_MODELS!, ["models"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
	await roam();
	const models = await shown();
	assert.deepEqual(models, expected(list));
	console.log(models);
});

it("2 models: scripted, AGY 1.6.2's list", async () => {
	scriptedAgy(LISTS);
	await roam();
	const models = await shown();
	assert.deepEqual(models, expected(REAL_LIST));
	assert.deepEqual(models["gemini-4-carbon"], ["low", "medium", "high"]);
	assert.deepEqual(models["gemini-helium"], ["low", "medium", "high", "xhigh"]);
	assert.deepEqual(models["gemini-pro-orchestrator"], []);
	assert.deepEqual([models["claude-opus-5-5"], models["claude-sonnet-5-5"]], [["low", "medium", "high"], ["low", "medium", "high"]]);
	assert.ok(!Object.keys(models).some((id) => id.includes("gpt")));
});

it("2 models: the names drop the effort and keep the Orchestrators'", async () => {
	scriptedAgy(LISTS);
	const listing = await listModels();
	const names = listing.kind === "listed" ? listing.models.map(({ name }) => name).sort() : listing;
	assert.deepEqual(names, ["Claude Opus 5.5", "Claude Sonnet 5.5", "Gemini Carbon", "Gemini Helium", "Gemini Hydrogen", "Gemini Neon", "Orchestrator (Carbon)", "Orchestrator (Neon)"]);
});

it("2 models: read once, and again only by Refresh models", async () => {
	const agy = scriptedAgy(LISTS);
	await roam();
	await withAgy(server!, async (ref, ctx) => {
		await until(ref.models, ({ rows }) => rows.length === 8, within("the models", ctx));
		assert.deepEqual(agy.runs(), ["models"]);
		agy.play({ out: "gemini-new-high\tGemini New (High)\n" });
		await ref.refreshModels!({}, ctx);
		await until(ref.models, ({ rows }) => namesOf(rows).join() === "Gemini New", within("the new list", ctx));
		assert.deepEqual(agy.runs(), ["models", "models"]);
	});
});

const problems: [string, Script | undefined, "notInstalled" | "signedOut" | "noList", RegExp][] = [
	["missing", undefined, "notInstalled", /^$/],
	["signed out", SIGNED_OUT, "signedOut", /^$/],
	["not answering", { ...LISTS, seconds: 30 }, "noList", /no answer in 10 seconds/],
	["a crash", { err: "panic: \u001b[31mboom\u001b[0m\n", code: 2 }, "noList", /^panic: boom$/],
	["a format it doesn't know", { out: "Gemini Neon, high\n" }, "noList", /^Invalid .*: Gemini Neon, high$/],
	["an empty list", {}, "noList", /is empty/],
	["only models the plugin doesn't offer", { out: "gpt-oss-120b-medium\tGPT-OSS 120B (Medium)\n" }, "noList", /no Gemini or Claude model/],
	["a model listed twice", { out: "gemini-a-low\tA (Low)\ngemini-a-low\tA (Low)\n" }, "noList", /^Invalid or ambiguous .*: gemini-a-low\tA \(Low\)$/],
];
for (const [name, script, reason, details] of problems) {
	it(`10 no agy: ${name}`, async () => {
		if (script === undefined) process.env.RBF_AGY_BIN = MISSING;
		else scriptedAgy(script);
		await roam();
		await withAgy(server!, async (agy, ctx) => {
			const { catalog } = agy.info.value;
			assert.ok(catalog.kind === "failed", "the reason is there as soon as AGY is added");
			assert.deepEqual(catalog.message, messages.message(reason));
			assert.match(catalog.details, details);
			await until(agy.models, ({ rows }) => rows.length === 0, within("no models", ctx));
		});
	});
}

it("10 no agy: slow, but it answers", async () => {
	scriptedAgy({ ...LISTS, seconds: 3 });
	assert.equal((await listModels()).kind, "listed");
});

it("10 no agy: fixed, then Refresh models", async () => {
	const agy = scriptedAgy(SIGNED_OUT);
	await roam();
	await withAgy(server!, async (ref, ctx) => {
		assert.equal(ref.info.value.catalog.kind, "failed");
		agy.play(LISTS);
		await ref.refreshModels!({}, ctx);
		await until(ref.info, ({ catalog }) => catalog.kind === "listed", within("the list", ctx));
		await until(ref.models, ({ rows }) => rows.length === 8, within("the models", ctx));
		agy.play(SIGNED_OUT);
		await ref.refreshModels!({}, ctx);
		await until(ref.info, ({ catalog }) => catalog.kind === "failed", within("the reason", ctx));
		await until(ref.models, ({ rows }) => rows.length === 0, within("no models", ctx));
	});
});

it("20 roam's own: cache warming is off and stays off", async () => {
	scriptedAgy(LISTS);
	await roam();
	await withAgy(server!, async (agy, ctx) => {
		assert.equal(agy.promptCache.value.warm, false);
		await assert.rejects(agy.setPromptCache!({ warm: true }, ctx));
	});
});

it("the filter in front of the real AGY ends it before a prompt gets through", async () => {
	const folder = mkdtempSync(join(tmpdir(), "filter-"));
	const filter = spawn(process.execPath, [join(PLUGIN, "test/no-prompt.cjs"), agyInFolders(), folder], { cwd: folder });
	const calls = ["initialize", "session/prompt", "initialize"].map((method, id) => JSON.stringify({ jsonrpc: "2.0", id, method, params: {} }));
	filter.stdin.end(`${calls.join("\n")}\n`);
	await once(filter, "exit");
	assert.deepEqual(readFileSync(join(folder, "real.log"), "utf8").split("\n").slice(1), ["initialize", "blocked session/prompt", ""]);
	const got = existsSync(join(folder, "agy.jsonl")) ? readFileSync(join(folder, "agy.jsonl"), "utf8") : "";
	assert.doesNotMatch(got, /session\/prompt/);
});
