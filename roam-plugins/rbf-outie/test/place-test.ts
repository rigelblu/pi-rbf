import { createServer } from "node:http";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { listen as atLocalhost } from "../pages.ts";
import { listen, overRestarts, swipe, tells } from "./helpers-b.ts";
import { assert, type Edit, BOX, FRAME, goTo, inPost, pause, scenario, showPage, shows } from "./outie.ts";

type At = { who: string; y: number; born: number; tall: number; link: { x: number; y: number } | null };

const page = (who: string, more = `<div style="height:2500px"></div>`) => `<!doctype html><body style="margin:0;font:14px system-ui"><p>Post ${who}</p>${more}<script>
	const born = Math.random();
	addEventListener("message", (event) => { if (typeof event.data?.scroll === "number") scrollTo(0, event.data.scroll); });
	setInterval(() => { const link = document.querySelector("a[id=link]")?.getBoundingClientRect(); top.postMessage({ test: "at", who: "${who}", born, y: Math.round(scrollY), tall: document.documentElement.scrollHeight, link: link ? { x: link.x + link.width / 2, y: link.y + link.height / 2 } : null }, "*"); }, 40);
</script>`;

/** The late picture comes from a server of the test's own, which the list of what a page may load keeps out. */
const LATE: Edit = ["pages.ts", "`default-src ${always}`", "`default-src ${always} http://localhost:*`"];

scenario("45 place", async (t) => {
	// A picture that comes late, so the post that holds it grows while it loads.
	const slow = createServer((_req, res) => void setTimeout(() => res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "no-store" }).end(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="2000"><rect width="100" height="2000" fill="#999"/></svg>`), 1500));
	const held = atLocalhost(slow);
	const port = await held.port;
	const late = `<div style="height:1000px"></div><img src="http://localhost${port}/tall.svg" style="display:block">`;
	try {
		await overRestarts(t, async ({ w, roam, s, saw, restart }) => {
			const other = await roam.session();
			await listen(w);
			const scroll = async (who: string, y: number) => {
				await w.evaluate(`void ${FRAME}.contentWindow.postMessage({ scroll: ${y} }, "*")`);
				await tells(w, "at", `it.who === "${who}" && it.y === ${y}`);
				await pause(600); // the place is noted once the post rests
			};
			/** The post in sight, and where it stands once it has settled. */
			const is = async (what: string, who: string, y: number) => {
				await tells(w, "at", `it.who === "${who}" && it.y === ${y}`, 12_000);
				await pause(900);
				const now = await tells<At>(w, "at");
				saw(what, `${now.who} at ${now.y}`);
				assert.deepEqual([now.who, now.y], [who, y], what);
			};
			let n = 0;
			const post = async (who: string, more?: string) => {
				await showPage(s, `${who}.html`, page(who, more));
				await shows(w, ++n);
				await is(`${who} starts from the top`, who, 0);
			};

			await post("A");
			await scroll("A", 700);
			await post("B");
			await scroll("B", 400);
			await swipe(w, -1);
			await is("two fingers to the right", "A", 700);
			await pause(1000);
			await swipe(w, 1);
			const frame = await inPost(w, 90, 200);
			for (let i = 0; i < 55; i++) {
				await w.wheel(frame.x, frame.y, Math.max(1, Math.round(25 * 0.94 ** i)), 0);
				await pause(14);
			}
			await is("to the left, with the trackpad gliding on", "B", 400);

			await w.click(frame.x, frame.y);
			await pause(400);
			await w.command("[");
			await is("⌘[ with the keyboard in the post", "A", 700);
			await w.click(frame.x, frame.y);
			await pause(400);
			await w.command("]");
			await is("⌘]", "B", 400);

			await w.reload();
			assert.ok(await w.wait(BOX, 15_000), "the page loads again");
			await listen(w);
			await is("after a page load", "B", 400);

			await post("G", late);
			await tells(w, "at", `it.who === "G" && it.tall > 2500`);
			await scroll("G", 1200);
			await post("N");
			await pause(800);
			await swipe(w, -1);
			await tells(w, "at", `it.who === "G" && it.tall < 1500`); // it's there before its picture
			await is("a post that grows while it loads", "G", 1200);
			await pause(500);
			await swipe(w, 1);
			await is("and back to the newest", "N", 0);
			await swipe(w, -1);
			await tells(w, "at", `it.who === "G" && it.tall < 1500`);
			await w.wheel(frame.x, frame.y, 0, 200);
			await w.wheel(frame.x, frame.y, 0, 100);
			await tells(w, "at", `it.who === "G" && it.tall > 2500`);
			await pause(1000);
			const meanwhile = await tells<At>(w, "at");
			saw("where the owner scrolled to meanwhile", meanwhile.y);
			assert.ok(meanwhile.y > 0 && meanwhile.y < 1000, `the owner's own scroll while it loads stays: ${meanwhile.y}`);
			await swipe(w, 1);
			await is("to the newest again", "N", 0);

			await scroll("N", 900);
			await goTo(w, other);
			await goTo(w, s);
			await is("the newest after another chat", "N", 900);

			const { born } = await tells<At>(w, "at");
			await restart();
			await tells(w, "at", `it.born !== ${born}`, 30_000);
			await is("after Roam has quit", "N", 900);
			await swipe(w, -1);
			await is("two fingers to the right", "G", meanwhile.y);
			await pause(1500);
			await swipe(w, -1);
			await is("and again", "B", 400);
			await pause(600);
			await swipe(w, -1);
			await is("and again", "A", 700);

			writeFileSync(join(s.folder, "beside.html"), page("beside"));
			await post("L", `<p><a id="link" href="beside.html">beside</a></p><div style="height:2500px"></div>`);
			const follow = async (what: string) => {
				const { link } = await tells<At>(w, "at", `it.who === "L"`);
				const at = await inPost(w, link!.x, link!.y);
				await w.click(at.x, at.y);
				await is(what, "beside", 0);
			};
			await follow("a page opened by a link starts from the top");
			await scroll("beside", 300);
			await swipe(w, -1);
			await is("back from it", "L", 0);
			await pause(600);
			await follow("and so it does the next time");
		}, [LATE]);
	} finally {
		held.close();
	}
});
