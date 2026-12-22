// What the tests share: a scripted AGY, and AGY in a throwaway Roam.
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Ctx, BACKGROUND_CONTEXT as context, type PiRoamPrincipal, type Reference, SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import type { ModelInfo } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { Browser, DESKTOP, type OpenedPage, openPage, owner, type PagePerson, SHOTS, TEST_MODEL_PROVIDER, type TestServer } from "@earendil-works/pi-roam/v1/testing";
import { Agy } from "../contract.ts";

export { context };
export const PLUGIN = fileURLToPath(new URL("../", import.meta.url));
export const REAL_LIST = readFileSync(new URL("agy-models-1.6.2.txt", import.meta.url), "utf8");

export type Script = { readonly out?: string; readonly err?: string; readonly code?: number; readonly seconds?: number };

export function scriptedAgy(first: Script) {
	const folder = mkdtempSync(join(tmpdir(), "agy-"));
	const bin = join(folder, "agy");
	const log = join(folder, "runs");
	writeFileSync(log, "");
	const play = ({ out = "", err = "Fetching available models...\n", code = 0, seconds = 0 }: Script) => {
		writeFileSync(join(folder, "out"), out);
		writeFileSync(join(folder, "err"), err);
		writeFileSync(bin, `#!/bin/sh\necho "$*" >>'${log}'\ncat '${folder}/err' >&2\nsleep ${seconds}\ncat '${folder}/out'\nexit ${code}\n`);
		chmodSync(bin, 0o755);
	};
	play(first);
	process.env.RBF_AGY_BIN = bin;
	return { play, runs: () => readFileSync(log, "utf8").split("\n").filter(Boolean) };
}

export const LISTS: Script = { out: REAL_LIST };
export const SIGNED_OUT: Script = {
	err: "Fetching available models...\nError: Please sign in to view available models. Launch the CLI without arguments to sign in.\n",
	code: 1,
};
export const MISSING = "/nowhere/agy";

export async function addAgy(server: TestServer) {
	const { person } = await owner(server, context);
	return server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const workspace = await things.pi({}, ctx);
		const { thing } = await makeThing(things, Agy, { workspace, name: "AGY", input: {}, by: { kind: "person", person } }, ctx);
		return { workspace, thing };
	}, context);
}

export async function withAgy<T>(server: TestServer, use: (agy: Reference<typeof Agy.contract>, ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	const where = await addAgy(server);
	return server.host.root(async (ctx) => use(await ctx.get(Agy.contract, where), ctx), context, { principal: await owner(server, context) });
}

export const namesOf = (rows: readonly ModelInfo[]) => rows.map(({ name }) => name);

export async function page(before?: (server: TestServer) => Promise<PagePerson | void>): Promise<OpenedPage & Hands> {
	const opened = await openPage(
		{
			plugins: [PLUGIN, TEST_MODEL_PROVIDER],
			viewport: DESKTOP,
			as: async (server) => {
				const who = await before?.(server);
				return who ?? owner(server, context);
			},
		},
		context,
	);
	return Object.assign(opened, hands(opened.browser));
}

/** A browser on a Roam that's already running, such as one that restarted. */
export async function tab(server: TestServer, { person, name }: PagePerson) {
	const { token } = await server.host.root(
		async (ctx) => (await ctx.get(SignIns, {})).issue({ person, name, provider: "test", subject: person, label: "browser test", kind: "browser" }, ctx),
		context,
	);
	const browser = await Browser.start();
	const origin = `http://127.0.0.1:${server.port}`;
	await browser.size(DESKTOP);
	await browser.open(`${origin}/_pi-roam/signed-in`);
	await browser.evaluate(`localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)}, ${JSON.stringify(token)})`);
	let closed: Promise<void> | undefined;
	return { browser, open: (path: string) => browser.open(`${origin}${path}`), close: () => (closed ??= browser.close()), ...hands(browser) };
}

export type Hands = ReturnType<typeof hands>;

function hands(browser: Browser) {
	const button = (words: string) => `[...document.querySelectorAll("button, a")].findLast((each) => each.checkVisibility() && each.innerText.trim().startsWith(${JSON.stringify(words)}))`;
	return {
		press: async (words: string) => {
			await browser.wait(`!!${button(words)} && !${button(words)}.disabled`);
			await browser.evaluate(`${button(words)}.click()`);
		},
		sees: (words: string) => browser.wait(`document.body.innerText.includes(${JSON.stringify(words)})`),
		words: () => browser.evaluate(`document.body.innerText`) as Promise<string>,
		shot: async (name: string) => {
			// Wait out Roam's own animations
			await new Promise((done) => setTimeout(done, 700));
			await browser.screenshot(join(SHOTS, `${name}.png`));
		},
		/** The same moment in light and in dark. */
		shots: async (name: string) => {
			for (const scheme of ["dark", "light"] as const) {
				await browser.colorScheme(scheme);
				await new Promise((done) => setTimeout(done, scheme === "dark" ? 700 : 200));
				await browser.screenshot(join(SHOTS, `${name}-${scheme}.png`));
			}
		},
	};
}
