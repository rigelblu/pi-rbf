// How a scenario runs: in a throwaway Roam, on a page in Chrome's engine and one in Apple's.
import assert from "node:assert/strict";
import { it } from "node:test";
import { ENGINES, type EngineName, openPage, type Page } from "./page.ts";
import { startWorld, type World } from "./roam.ts";

export type Start = () => Promise<World>;
export type Act = (page: Page, engine: EngineName) => Promise<void>;

export async function inEngines(world: World, engines: readonly EngineName[], act: Act, name: string): Promise<void> {
	const failed: Error[] = [];
	try {
		await Promise.all(
			engines.map(async (engine) => {
				const page = await openPage(engine, world);
				try {
					await act(page, engine);
					assert.deepEqual(await page.errors(), [], "nothing went wrong on the page");
				} catch (error) {
					await page.snap(`failed-${name.split(" ")[0]}`).catch(() => {});
					failed.push(new Error(`${engine}: ${(error as Error).message}`, { cause: error }));
				} finally {
					await page.close();
				}
			}),
		);
		if (failed.length > 0) throw failed.length === 1 ? failed[0]! : new AggregateError(failed, failed.map(({ message }) => message).join("\n"));
		assert.deepEqual(world.server.errors, [], "Roam's server says nothing went wrong");
	} finally {
		await world.close();
	}
}

/** One Roam, and both engines in it at the same time, each with chats of its own. */
export const scenario = (name: string, act: Act, start: Start = () => startWorld()) => it(name, async () => inEngines(await start(), ENGINES, act, name));

/** A Roam for each engine: what it checks is one for the whole Pi, like the line. */
export const alone = (name: string, act: Act, start: Start = () => startWorld()) =>
	it(name, async () => {
		for (const engine of ENGINES) await inEngines(await start(), [engine], act, name);
	});
