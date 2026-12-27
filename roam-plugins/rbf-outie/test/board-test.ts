import { createServer } from "node:http";
import { join } from "node:path";
import { listen as atLocalhost } from "../pages.ts";
import { pictureOf } from "./helpers-a.ts";
import { assert, eventually, FRAME, inBoth, pane, pause, post, scenario, show, shows } from "./outie.ts";

/** Figma's own public sample file. */
const BOARD = "https://www.figma.com/design/nrPSsILSYjesyc5UHjYYa4/Embed-Kit-2-0-examples?node-id=1-2";

/** A small app as one of your own would run on localhost: it looks for a change in its code, and loads it. */
async function app() {
	let version = 1;
	const server = createServer((req, res) => {
		if (req.url === "/version") return void res.end(String(version));
		res.writeHead(200, { "content-type": "text/html" }).end(`<h1>Version ${version} of the app</h1><script>
			const say = () => top.postMessage({ app: ${version} }, "*");
			setInterval(say, 100);
			setInterval(async () => { if ((await (await fetch("/version")).text()) !== "${version}") location.reload(); }, 200);
		</script>`);
	});
	const held = atLocalhost(server);
	const port = await held.port;
	return {
		url: `http://localhost${port}/`,
		change: () => void version++,
		close: held.close,
	};
}

scenario("8 board and app", (t) =>
	inBoth(t, async ({ w, engine, s, saw }) => {
		let n = 0;
		if (engine === "WebKit") {
			// Skip the board in Chrome: Figma refuses a test Chrome.
			const made = await pane(s, ["page", "--call", "The board, live", "--part", "the board", "--view", "live", "--figma-link", BOARD, "--agent", "agy", "--turn", "1"]);
			assert.equal(made.code, 0, made.err);
			assert.equal((await show(s, made.out.trim())).code, 0);
			await shows(w, ++n);
			await eventually("Figma's viewer is asked for", () => w.asked(), (all) => all.some((each) => /^frame https:\/\/www\.figma\.com\/design\/.*viewer=1/.test(each)));
			const room = await w.evaluate<number[]>(`(() => { const at = ${FRAME}.getBoundingClientRect(); return [at.left / innerWidth, (at.top + 100) / innerHeight, at.right / innerWidth, (at.bottom - 40) / innerHeight]; })()`);
			const file = join(process.env.OUTIE_SHOTS!, "8-board.png");
			let found = 0;
			for (let tries = 0; tries < 40 && found < 100; tries++) {
				await pause(1000);
				await w.shot("8-board");
				found = new Set(pictureOf(file, room).pixels).size;
			}
			saw("colours where the board is", found);
			assert.ok(found >= 100, `${engine}: the board is drawn, not an empty box: ${found} colours in its place`);
			const logins = (await w.asked()).filter((each) => /\/(log-?in|sign-?up|sign-?in)\b/i.test(each));
			assert.deepEqual(logins, [], `${engine}: Figma asks for no log in`);
		}

		const running = await app();
		try {
			await w.evaluate(`void addEventListener("message", (event) => { if (event.data?.app) window.app = event.data.app; })`);
			await post(s, { call: "Unused" });
			assert.equal((await show(s, running.url)).code, 0);
			n += 2;
			await shows(w, n);
			assert.ok(await w.wait("window.app === 1", 9000), `${engine}: the app runs in the outie`);
			running.change();
			assert.ok(await w.wait("window.app === 2", 9000), `${engine}: the change in its code shows`);
			await shows(w, n);
		} finally {
			running.close();
		}
	}),
);
