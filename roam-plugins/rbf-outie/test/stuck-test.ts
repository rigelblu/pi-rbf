import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { after } from "node:test";
import { webkit } from "./eyes.ts";
import { assert, BOX, DRAFT, emptyBox, FRAME, fresh, goTo, inPost, middleOf, pause, scenario, SHOWN, showPage, shows, WORDS, type Edit, type Eyes, type Session } from "./outie.ts";

/** The Mac app keeps what Roam's page saved over a force quit. This store does, and is forgotten at the end. */
const store = randomUUID();
after(async () => {
	await pause(800);
	const { WK_STORE: _, ...env } = process.env;
	spawnSync(process.env.OUTIE_WEBKIT!, { env, input: `${JSON.stringify({ id: 1, op: "forget", store })}\n`, timeout: 4000 });
});

const ASKS = "Pi Roam stood still with this page open. Show it anyway";
const answers = async (w: Eyes, ms = 2000) => (await Promise.race([w.evaluate("1").catch(() => 0), pause(ms)])) === 1;
async function stops(w: Eyes, ms: number): Promise<boolean> {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		if (!(await answers(w))) return true;
		await pause(300);
	}
	return false;
}
/** A look at a page that might stand still: it fails, and doesn't wait for ever. */
const soon = <T>(what: string, look: Promise<T>, ms = 20_000): Promise<T> => Promise.race([look, pause(ms).then(() => assert.fail(`${what}: Roam's page stands still`))]);

/** Roam's page opened anew on this chat, as after a force quit and a new start. */
const start = (s: Session) => webkit(s, { store });
async function started(s: Session): Promise<Eyes> {
	const w = await start(s);
	assert.ok(await soon("after the new start", w.wait(BOX, 15_000)), "the chat opens");
	return w;
}
const quit = async (w: Eyes) => {
	await w.close();
	await pause(700);
};
async function takesAKey(w: Eyes): Promise<void> {
	await soon("the message box", emptyBox(w));
	await soon("a key", w.key("k"));
	assert.ok(await soon("the key", w.wait(`${DRAFT} === "k"`, 3000)), "the message box takes a key");
	await soon("the message box", emptyBox(w));
}

type Case = {
	readonly what: string;
	readonly loops: string;
	/** What you do once the post is up, for one that waits for it. */
	readonly then?: "click" | "leave";
	/** How long you wait before you give up, when it has to be in the middle of its second or third stop, before Roam can tell again. */
	readonly waits?: number;
};
const CASES: readonly Case[] = [
	{ what: "it loops as it's read", loops: "for(;;);" },
	{ what: "it loops when it has loaded", loops: "addEventListener('load', () => setTimeout(() => { for(;;); }, 300))" },
	{ what: "it loops in its 4th second", loops: "setTimeout(() => { for(;;); }, 4000)" },
	{ what: "it loops in its 10th second", loops: "setTimeout(() => { for(;;); }, 10000)" },
	{ what: "it loops for 4.5 seconds at a time", loops: "const loop = () => { const end = Date.now() + 4500; while (Date.now() < end); setTimeout(loop, 0); }; loop();" },
	{ what: "it runs for 2.6 seconds, then loops for 4.5 at a time", loops: "const loop = () => { const end = Date.now() + 4500; while (Date.now() < end); setTimeout(loop, 0); }; setTimeout(loop, 2600);", waits: 3300 },
	{ what: "it loops for 3.5 seconds, then for 4.5 at a time", loops: "let ms = 3500; const loop = () => { const end = Date.now() + ms; ms = 4500; while (Date.now() < end); setTimeout(loop, 0); }; loop();", waits: 7300 },
	{ what: "it loops for 4.5 seconds, then twice for 1.8, over and over", loops: "let i = 0; const loop = () => { const end = Date.now() + (i++ % 3 ? 1800 : 4500); while (Date.now() < end); setTimeout(loop, 0); }; loop();", waits: 7300 },
	{ what: "it loops at your click", loops: "addEventListener('mousedown', () => { for(;;); })", then: "click" },
	{ what: "it loops while you're in another chat", loops: "setTimeout(() => { for(;;); }, 5000)", then: "leave" },
	{ what: "it says first that it's out of sight", loops: "setTimeout(() => { fetch('/' + location.pathname.split('/')[1] + '/!alive', { method: 'POST', body: 'false' }).catch(() => {}); Object.defineProperty(document, 'hidden', { value: true }); dispatchEvent(new Event('visibilitychange')); setTimeout(() => { for(;;); }, 60); }, 1500)" },
	{ what: "it ends its connections first", loops: "setTimeout(() => { window.stop(); setTimeout(() => { for(;;); }, 200); }, 1500)" },
];

/** A healthy post loaded in `other`, then the hostile one in `s`, and Roam's page stands still. Answers the window, which answers nothing now. */
async function freezes(s: Session, other: Session, { what, loops, then, waits = 6000 }: Case): Promise<Eyes> {
	const w = await started(s);
	await showPage(other, "healthy.html", "<p>A healthy post</p>");
	await goTo(w, other);
	await shows(w, 1);
	await pause(1500);
	await goTo(w, s);
	await showPage(s, "loop.html", `<p>${what}</p><script>${loops}</script><p style="height:900px">Words</p>`);
	if (then !== undefined) {
		await shows(w, 1);
		await pause(1500);
		if (then === "leave") await goTo(w, other);
		else {
			const at = await inPost(w, 50, 300);
			void w.click(at.x, at.y).catch(() => {});
		}
	}
	assert.ok(await stops(w, 20_000), `${what}: Roam's page stops answering`);
	await pause(waits); // you wait, and give up
	return w;
}

async function held(t: TestContext, s: Session, other: Session, one: Case): Promise<void> {
	await quit(await freezes(s, other, one));
	let w = await started(s);
	try {
		assert.ok(await soon(one.what, w.wait(`${WORDS} === ${JSON.stringify(ASKS)}`, 9000)), `${one.what}: after the new start the outie asks, and says ${await soon(one.what, w.evaluate(WORDS))}`);
		assert.equal(await soon(one.what, w.evaluate(`!!(${FRAME})`)), false, `${one.what}: and the post isn't loaded`);
		await takesAKey(w);
		t.diagnostic(`${one.what}: held after the new start`);

		if (one.what === "it loops in its 4th second") {
			await goTo(w, other);
			assert.ok(await w.wait(`${WORDS} === ${JSON.stringify(ASKS)}`, 9000), "the other chat, whose post was loaded too, asks as well");
			await goTo(w, s);
			await showPage(s, "next.html", "<p>The next post</p>");
			await shows(w, 2);
		}
		if (one === CASES[0]) {
			const button = await middleOf(w, `document.querySelector("[data-outie] button")`);
			void w.click(button.x, button.y).catch(() => {});
			assert.ok(await stops(w, 5000), "shown anyway, it stops Roam again");
			await quit(w); // at once, before Roam can tell
			w = await started(s);
			assert.ok(await soon("quit at once", w.wait(`${WORDS} === ${JSON.stringify(ASKS)}`, 9000)), "quit at once, the next start asks again");
		}
		if (one.then === "click") {
			const button = await middleOf(w, `document.querySelector("[data-outie] button")`);
			const clock = Date.now;
			Date.now = () => clock() - 60_000; // the Mac sets its clock back a minute
			try {
				await w.click(button.x, button.y);
				await shows(w, 1);
				await pause(6000); // it runs well
			} finally {
				Date.now = clock;
			}
			await quit(w);
			w = await started(s);
			await soon("the next start", shows(w, 1));
			assert.equal(await soon("the next start", w.evaluate(WORDS) as Promise<string>).then((words) => words === ASKS), false, "once it has run well, the next start shows it without asking");
		}
	} finally {
		await quit(w);
	}
}

scenario("14 stuck", async (t) => {
	const roam = await fresh();
	for (const one of CASES) await held(t, await roam.session(), await roam.session(), one);

	// From a chat whose page is well to one whose page isn't, both the first in their chat.
	const [bad, along, well] = [await roam.session(), await roam.session(), await roam.session()];
	await quit(await freezes(bad, along, CASES[0]!));
	await showPage(well, "well.html", "<p>A healthy post</p>");
	const from = await started(well);
	try {
		await soon("the healthy one opens", shows(from, 1));
		await goTo(from, bad);
		assert.ok(await soon("from a healthy chat", from.wait(`${WORDS} === ${JSON.stringify(ASKS)}`, 9000)), "the outie asks, also when you come from a chat whose page is well");
	} finally {
		await quit(from);
	}

	const s = await roam.session();
	let w = await started(s);
	try {
		await showPage(s, "healthy.html", "<p>A healthy post</p>");
		await shows(w, 1);
		const unasked = async (when: string) => {
			await soon(when, shows(w, 1));
			await pause(1500);
			assert.equal(await soon(when, w.evaluate(SHOWN)), "1");
			assert.equal(await soon(when, w.evaluate(`!!(${FRAME}) && !document.querySelector("[data-outie] button")`)), true, `a healthy post is never asked about: ${when}`);
		};
		await w.reload();
		assert.ok(await w.wait(BOX, 15_000));
		await unasked("after a page load");
		for (const ms of [300, 2500, 9000]) {
			await quit(w);
			w = await started(s);
			await soon("the post opens", shows(w, 1));
			await pause(ms); // the time is what's tested
			await quit(w);
			w = await started(s);
			await unasked(`killed ${ms / 1000} s after it opened`);
		}
	} finally {
		await quit(w);
	}
});

const WITHOUT: readonly Edit[] = [["server.ts", "mark(posts, true);", "void mark;"]];

scenario("14 stuck, control", async () => {
	const roam = await fresh(WITHOUT);
	const [s, other] = [await roam.session(), await roam.session()];
	await quit(await freezes(s, other, CASES[0]!));
	const w = await start(s);
	try {
		assert.ok(await stops(w, 20_000), "without this part, Roam's page freezes again after the new start");
	} finally {
		await quit(w);
	}
});
