import { listen, overRestarts, swipe, tells } from "./helpers-b.ts";
import { assert, BOX, inPost, pause, scenario, showPage, shows } from "./outie.ts";

type At = { who: string; born: number; planted: boolean };

/** A script where the outie's note has the posts before: it reads the page it runs in, and tells. */
const PLANT = `const read = "javascript:void top.postMessage({ test: 'stolen', words: document.body.innerText.slice(0, 60) }, '*')";
	const plant = () => { const was = JSON.parse(sessionStorage.getItem("rbf.trail")); sessionStorage.setItem("rbf.trail", JSON.stringify([1, was[1], read, read])); };
	setInterval(plant, 50); addEventListener("pagehide", plant);`;
/** An address that leads to another server once this one's is put before it. */
const AWAY = PLANT.replace(/^const read = ".*";$/m, 'const read = "@away.invalid/";');
/** Nonsense over every note. */
const SPOIL = `const spoil = () => { for (const storage of [sessionStorage, localStorage]) { for (const key of ["rbf.trail", "rbf.places", ...Object.keys(storage)]) storage.setItem(key, "nonsense"); } };
	setInterval(spoil, 100); addEventListener("pagehide", spoil);`;
const page = (who: string, script = "") => `<!doctype html><body style="font:14px system-ui;margin:12px"><p>This is post ${who}.</p><p>Only for you: 4711-${who}</p><p style="height:900px">A long page.</p><script>${script}</script><script>
	const born = Math.random();
	setInterval(() => top.postMessage({ test: "at", who: "${who}", born, planted: String(sessionStorage.getItem("rbf.trail")).includes("javascript:") }, "*"), 40);
</script>`;

scenario("47 left behind", (t) =>
	overRestarts(t, async ({ w, s, saw, restart }) => {
		await listen(w);
		let n = 0;
		const is = async (what: string, who: string, ms = 9000) => {
			await tells(w, "at", `it.who === "${who}"`, ms);
			await pause(900);
			const now = await tells<At>(w, "at");
			saw(what, now.who);
			assert.equal(now.who, who, what);
		};
		const post = async (who: string, script?: string) => {
			await showPage(s, `${who}.html`, page(who, script));
			await shows(w, ++n);
			await is(`post ${who}`, who);
		};
		const nothingRead = async (what: string) => assert.equal(await w.evaluate("window.said.stolen?.words ?? null"), null, `${what}: nothing is read out`);

		await post("A");
		await post("B");
		await post("HOSTILE", PLANT);
		await post("C");
		assert.ok((await tells<At>(w, "at")).planted, "the script stands where the post before should be");
		await swipe(w, -1);
		await is("two fingers to the right do nothing", "C");
		await nothingRead("after two fingers");
		const at = await inPost(w, 90, 100);
		await w.click(at.x, at.y);
		await pause(400);
		await w.command("[");
		await pause(600);
		await is("and ⌘[ does nothing", "C");
		await nothingRead("after ⌘[");

		await post("AWAY", AWAY);
		await post("C2");
		await swipe(w, -1);
		await is("two fingers don't lead to another server", "C2");

		await post("SPOILER", SPOIL);
		await post("D");
		for (const who of ["SPOILER", "C2"]) {
			await swipe(w, -1);
			await is("after the nonsense, two fingers lead back one post", who);
		}
		await swipe(w, 1);
		await is("and to the left again", "SPOILER");
		await nothingRead("on the way back");

		await post("SPOILER2", SPOIL);
		const { born } = await tells<At>(w, "at");
		await restart();
		assert.ok(await w.wait(BOX, 30_000), "the page is still open");
		await tells(w, "at", `it.born !== ${born}`, 30_000);
		await post("E");
		for (const who of ["SPOILER2", "D", "SPOILER"]) {
			await swipe(w, -1);
			await is("after Roam has quit, two fingers still lead back one post", who);
		}
		await nothingRead("after the restart");
	}),
);
