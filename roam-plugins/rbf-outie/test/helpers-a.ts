// What more than one of these scenarios needs: Roam's tabs and menus, and a page that tells what it sees.
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { createServer, type IncomingHttpHeaders, request } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { assert, clickOn, type Edit, type Eyes, FRAME, inPost, pause } from "./outie.ts";

export const has = (code: string) => `!!(${code})`;
/** The title on a view's tab, or undefined without that view. */
export const title = (name: string) => `[...document.querySelectorAll("[data-pane-title]")].find((each) => each.innerText.trim().startsWith("${name}"))`;
export const paneTab = (name: string) => `${title(name)}?.closest("[data-pane-tab]")`;
/** Whether a view's tab is the one in front of its pane. */
export const inFront = (name: string) => `((tab) => !!tab && (tab.getAttribute("aria-selected") === "true" || !!tab.querySelector("[aria-selected=true]")))(${paneTab(name)})`;
export const button = (label: string) => `[...document.querySelectorAll('button[aria-label="${label}"]')].at(-1)`;
const item = (name: string) => `[...document.querySelectorAll("[role=menuitem], [role=option]")].find((each) => each.innerText.trim().startsWith("${name}"))`;

/** Opens a view by the "+" of the last pane, as your own hand does. */
export async function addView(w: Eyes, name: string): Promise<void> {
	await clickOn(w, button("Add a view"));
	assert.ok(await w.wait(item(name), 5000), `${w.engine}: Add a view offers ${name}`);
	await pause(200);
	await clickOn(w, item(name));
	assert.ok(await w.wait(inFront(name), 5000), `${w.engine}: ${name} opens in front`);
}
export const TERMINAL = `document.querySelector("[data-terminal-input]")`;
/** Opens a Roam terminal beside the chat, with the keyboard in it. */
export async function openTerminal(w: Eyes): Promise<void> {
	await addView(w, "Terminal");
	if (!(await w.wait(TERMINAL, 3000))) await clickOn(w, `[...document.querySelectorAll("button")].find((each) => each.checkVisibility() && each.innerText.trim().startsWith("New terminal"))`);
	assert.ok(await w.wait(TERMINAL, 9000), `${w.engine}: a Roam terminal opens`);
	await pause(1500);
	await w.evaluate(`void ${TERMINAL}.focus()`);
}
/** Loads the chat's page anew, and waits for its tabs. */
export async function load(w: Eyes): Promise<void> {
	await w.evaluate("void (window.before = true)");
	await w.reload();
	assert.ok(await w.wait(`window.before !== true && ${title("Chat")}`, 15_000), `${w.engine}: the page loads again`);
}
/** Clicks a view's tab, and fails unless it comes to the front. */
export async function bring(w: Eyes, name: string): Promise<void> {
	await clickOn(w, paneTab(name));
	assert.ok(await w.wait(inFront(name), 3000), `${w.engine}: ${name} comes to the front at a click on its tab`);
}

// --- Inside a post ---
// Roam's page can't read a post: it's another web origin. So the plugin's copy gets one more script, which answers what a test asks.
const AFTER = "\tif (seen) ${sized(root)}\n})()</script>";
export const ASKABLE: Edit = [
	"inside.ts",
	AFTER,
	`${AFTER}<script>addEventListener("message", (event) => {
	if (event.source !== parent || typeof event.data?.testAsk !== "string") return;
	let said;
	try { said = eval(event.data.testAsk); } catch (error) { said = "ERROR " + error; }
	parent.postMessage({ testSaid: said, testId: event.data.testId }, "*");
})</script>`,
];
/** What `code` comes to in the post in sight, or null while nothing answers. Needs `ASKABLE`. */
export const ask = <T>(w: Eyes, code: string): Promise<T> =>
	w.evaluate<T>(`new Promise((done) => {
		const id = Math.random();
		const hear = ({ data }) => {
			if (data?.testId !== id) return;
			removeEventListener("message", hear);
			done(data.testSaid ?? null);
		};
		addEventListener("message", hear);
		(${FRAME})?.contentWindow.postMessage({ testAsk: ${JSON.stringify(code)}, testId: id }, "*");
		setTimeout(() => done(null), 500);
	})`);
/** Asks until the post says yes, and fails with `what` when it doesn't. */
export async function told<T>(w: Eyes, what: string, code: string, ms = 9000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const said = await ask<T>(w, code);
		if (said && !String(said).startsWith("ERROR ")) return said;
		if (Date.now() > end) assert.fail(`${w.engine}: ${what}. The post says ${JSON.stringify(said)}`);
		await pause(60);
	}
}
const middle = (selector: string) => `((each) => { if (!each) return null; const { x, y, width, height } = each.getBoundingClientRect(); return width ? { x: x + width / 2, y: y + height / 2 } : null; })(document.querySelector(${JSON.stringify(selector)}))`;
export async function press(w: Eyes, selector: string): Promise<void> {
	// Chrome can miss a click in the first 35 ms after a new post is painted. Nobody clicks that soon.
	if (w.engine === "Chrome") await told(w, "it has been on screen for a moment", `performance.now() - performance.getEntriesByType("paint")[0]?.startTime > 150`);
	const at = await told<{ x: number; y: number }>(w, `${selector} is there to click`, middle(selector));
	const page = await inPost(w, at.x, at.y);
	await w.click(page.x, page.y);
}

// --- A picture's own bytes ---
/** A PNG's size, and the colours of this part of it, given in parts of 1 of its width and height, each as 0xRRGGBB. */
export function pictureOf(file: string, [left, top, right, bottom]: readonly number[] = [0, 0, 1, 1]): { width: number; height: number; pixels: number[] } {
	const bytes = readFileSync(file);
	let width = 0, height = 0, step = 4, deep = 1;
	const data: Buffer[] = [];
	for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at)) {
		const kind = bytes.toString("latin1", at + 4, at + 8);
		const body = bytes.subarray(at + 8, at + 8 + bytes.readUInt32BE(at));
		if (kind === "IHDR") {
			[width, height, deep] = [body.readUInt32BE(0), body.readUInt32BE(4), body[8]! / 8];
			step = (body[9] === 6 ? 4 : 3) * deep;
			assert.ok((body[9] === 2 || body[9] === 6) && body[12] === 0, "a plain colour picture");
		}
		if (kind === "IDAT") data.push(body);
	}
	const packed = inflateSync(Buffer.concat(data));
	const row = width * step;
	let above = Buffer.alloc(row);
	const pixels: number[] = [];
	for (let y = 0; y < height; y++) {
		const filter = packed[y * (row + 1)]!;
		const line = Buffer.from(packed.subarray(y * (row + 1) + 1, (y + 1) * (row + 1)));
		for (let x = 0; x < row; x++) {
			const a = x >= step ? line[x - step]! : 0, b = above[x]!, c = x >= step ? above[x - step]! : 0;
			const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
			line[x] = line[x]! + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter]!;
		}
		above = line;
		if (y < top! * height || y > bottom! * height) continue;
		for (let x = Math.ceil(left! * width); x < right! * width; x++) pixels.push(line[x * step]! * 65536 + line[x * step + deep]! * 256 + line[x * step + 2 * deep]!);
	}
	return { width, height, pixels };
}

// --- One address over a restart ---
// The test's Roam takes a new port each time it starts. The Mac app has one address, so this stands in front.
export async function door(target: () => number) {
	const fixed = (from: IncomingHttpHeaders) => {
		const to: Record<string, any> = { ...from, host: `127.0.0.1:${target()}` };
		for (const name of ["origin", "referer"]) if (to[name]) to[name] = to[name].replace(/^(https?:\/\/[^/:]+):\d+/, `$1:${target()}`);
		return to;
	};
	const server = createServer((ask, answer) => {
		const up = request({ host: "127.0.0.1", port: target(), method: ask.method, path: ask.url, headers: fixed(ask.headers) }, (got) => {
			// Roam's page rules name its own address.
			const rules = got.headers["content-security-policy"];
			const mine = (server.address() as AddressInfo).port;
			answer.writeHead(got.statusCode!, rules === undefined ? got.headers : { ...got.headers, "content-security-policy": String(rules).replaceAll(`127.0.0.1:${target()}`, `127.0.0.1:${mine}`) });
			got.pipe(answer);
		});
		up.on("error", () => answer.destroy());
		ask.pipe(up);
	});
	server.on("upgrade", (ask, socket, head) => {
		const up = connect(target(), "127.0.0.1", () => {
			const headers = Object.entries(fixed(ask.headers)).map(([name, value]) => `${name}: ${value}`);
			up.write(`${ask.method} ${ask.url} HTTP/1.1\r\n${headers.join("\r\n")}\r\n\r\n`);
			up.write(head);
			up.pipe(socket);
			socket.pipe(up);
		});
		up.on("error", () => socket.destroy());
		up.on("close", () => socket.destroy());
		socket.on("error", () => up.destroy());
		socket.on("close", () => up.destroy());
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	const port = (server.address() as AddressInfo).port;
	return {
		/** `of` as a page sees it, at the door's port. */
		behind: <T extends object>(of: T): T =>
			new Proxy(of, {
				get: (it, name) => {
					if (name === "port") return port;
					const value = Reflect.get(it, name, it);
					return typeof value === "function" ? value.bind(it) : value;
				},
			}),
		close: () => {
			server.close();
			server.closeAllConnections();
		},
	};
}
