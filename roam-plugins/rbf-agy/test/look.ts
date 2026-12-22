// A session's chat in a browser, and AGY's steps as Tom sees them there.
import assert from "node:assert/strict";
import { tab } from "./roam.ts";
import { eventually, type Session } from "./sessions.ts";

export type Look = Awaited<ReturnType<typeof look>>;

export async function look(s: Session) {
	const w = await tab(s.roam.server, s.roam.me);
	await w.open(s.path);
	const evaluate = <T>(code: string) => w.browser.evaluate(code) as Promise<T>;
	const all = `[...document.querySelectorAll('[data-agy-step], [data-transcript-step-row="agy_step"]')]`;
	const line = (nth: number) => `${all}.at(${nth})`;
	const under = (nth: number) => `document.getElementById(${line(nth)}.getAttribute("aria-controls"))`;
	const lines = () => evaluate<string[]>(`${all}.map((each) => each.innerText.trim().replace(/\\s+/g, " "))`);
	const opened = async (nth: number) => {
		await w.browser.wait(`!!${under(nth)}?.innerText`);
		return evaluate<string>(`${under(nth)}.innerText.trim()`);
	};
	return {
		...w,
		line,
		under,
		opened,
		draws: (expected: readonly string[]) => eventually("the page's steps", lines, (seen) => JSON.stringify(seen) === JSON.stringify(expected)),
		expanded: (nth: number) => evaluate<string>(`${line(nth)}.getAttribute("aria-expanded")`),
		/** Opens a step and says what's under it. */
		openStep: async (nth: number) => {
			await evaluate(`${line(nth)}.click()`);
			return opened(nth);
		},
		inOrder: async (...parts: string[]) => {
			for (const part of parts) await w.sees(part);
			const words = await w.words();
			const places = parts.map((part) => words.lastIndexOf(part));
			assert.deepEqual(places, places.toSorted((a, b) => a - b), words);
		},
		/** How the page draws these words. */
		styleOf: (words: string) =>
			evaluate<{ color: string; size: number }>(
				`(() => { const { color, fontSize } = getComputedStyle([...document.querySelectorAll("p")].findLast((each) => each.textContent === ${JSON.stringify(words)})); return { color, size: parseFloat(fontSize) }; })()`,
			),
	};
}
