// Stands in for the owner's private network (Tailscale), on this Mac only, and opens Roam there as another device does. It has no certificate, so it's http where
// the real one is https. The rest of the plugin's rules stay as they are.
import { appendFileSync, chmodSync, rmSync, writeFileSync } from "node:fs";
import http, { type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { chrome, webkit } from "./eyes.ts";
import { assert, BOX, type Edit, type Engine, eventually, type Eyes, FRAME, fresh, pause, type Roam, type Session, SHOWN, WORDS } from "./outie.ts";

export const FAR = "phone.localhost";
export const OWNER = "owner@example.com";
/** The port on this Mac that the network leads to. Not the plugin's own number: the owner's Roam may be using that. */
export const LISTEN = 48344;
export const ROAM = 48440;
export const PICTURES = 48445;
export const FIRST = 48450;
export const HTTP: readonly Edit[] = [
	["devices.ts", 'SCHEME = "https"', 'SCHEME = "http"'],
	["devices.ts", "LISTEN = 48444", `LISTEN = ${LISTEN}`],
	["server.ts", "origin: `${SCHEME}://", "origin: `https://"],
];
/** What the network puts on each request: who asks. */
export const ME = { "tailscale-user-login": OWNER };
export const ANN = { "tailscale-user-login": "ann@example.com" };

const settings = (roam: Roam) => join((roam.server as unknown as { dataDir: string }).dataDir, "rbf.outie.json");
/** Writes the settings file, as `devices.sh on` does. */
export const write = (roam: Roam, words: string): void => {
	writeFileSync(settings(roam), words, { mode: 0o600 });
	chmodSync(settings(roam), 0o600);
};
export const FILE = settings;
export const turnOn = (roam: Roam, more: object = {}): void => write(roam, JSON.stringify({ host: FAR, owner: OWNER, roam: roam.server.port, ...more }));

export type Answer = { readonly status: number | string; readonly size: number; readonly headers: IncomingHttpHeaders; readonly text: string };
/** Asks the plugin's own server, past the network. Without more words it's what Roam's page on a device does when it puts a post into a frame. */
export const ask = (path: string, headers: Readonly<Record<string, string>> = ME, { dest = "iframe", method = "GET", body = "", port = FIRST }: { dest?: string; method?: string; body?: string; port?: number } = {}) =>
	new Promise<Answer>((done) => {
		const all = { host: `${FAR}:${port}`, "sec-fetch-dest": dest, "sec-fetch-site": "same-site", referer: `http://${FAR}:${ROAM}/`, ...headers };
		const asked = http.request({ host: "127.0.0.1", port: LISTEN, path, method, headers: all }, (got) => {
			const parts: Buffer[] = [];
			got.on("data", (part: Buffer) => void parts.push(part)).on("end", () => {
				const whole = Buffer.concat(parts);
				done({ status: got.statusCode!, size: whole.length, headers: got.headers, text: whole.toString("utf8") });
			});
		});
		asked.on("error", (error) => done({ status: (error as NodeJS.ErrnoException).code ?? "failed", size: 0, headers: {}, text: "" }));
		asked.end(body);
	});
export const statusOf = async (...words: Parameters<typeof ask>) => (await ask(...words)).status;

/** Waits until the plugin listens. Pi Roam can miss a change to the file, and something new in that folder makes it look again: `devices.sh on` does the same. */
export const listens = (roam: Roam) => {
	let n = 0;
	return eventually("the plugin listens for other devices", () => {
		if (++n % 40 === 0) {
			writeFileSync(`${settings(roam)}.new`, "");
			rmSync(`${settings(roam)}.new`);
		}
		return statusOf("/");
	}, (status) => status === 404);
};

/** The network between a device and this Mac. */
export class Network {
	/** ms before each answer. */
	wait = 0;
	/** Bytes a second, all requests for posts together. 0: as fast as it goes. */
	rate = 0;
	/** No link: requests for posts fail. */
	cut = false;
	/** What came for the posts, and what the plugin answered: `48450 200 GET /<key>/x.html`. */
	readonly answered: string[] = [];
	/** Letters of cookies in each request for Roam itself. */
	readonly cookies: number[] = [];
	readonly #servers: http.Server[] = [];
	#free = 0;

	async open(): Promise<this> {
		for (const port of [ROAM, PICTURES, ...Array.from({ length: 10 }, (_, nth) => FIRST + nth)]) {
			const server = http.createServer({ maxHeaderSize: 4 * 1024 * 1024 }, (ask, answer) => void this.#lead(port, ask, answer));
			if (port === ROAM) this.#live(server);
			await new Promise<void>((up, fail) => server.once("error", fail).listen(port, "127.0.0.1", up));
			this.#servers.push(server);
		}
		return this;
	}
	close(): void {
		for (const server of this.#servers.splice(0)) {
			server.close();
			server.closeAllConnections();
		}
	}
	/** Roam takes its page there for one over https, so its Origin has to say so. */
	#headers = (port: number, { headers }: IncomingMessage) => ({ ...headers, ...ME, ...(port === ROAM && headers.origin ? { origin: headers.origin.replace(/^http:/, "https:") } : {}) });
	async #lead(port: number, ask: IncomingMessage, answer: ServerResponse): Promise<void> {
		if (port === ROAM) this.cookies.push((ask.headers.cookie ?? "").length);
		else if (this.cut) return void ask.socket.destroy();
		else await pause(this.wait);
		const asked = http.request({ host: "127.0.0.1", port: LISTEN, path: ask.url, method: ask.method, headers: this.#headers(port, ask) }, async (got) => {
			if (port !== ROAM) this.answered.push(`${port} ${got.statusCode} ${ask.method} ${ask.url}`);
			const { "strict-transport-security": _, "content-security-policy": rules, ...rest } = got.headers;
			const here = String(rules).replaceAll(`https://${FAR}:${ROAM}`, `http://${FAR}:${ROAM}`).replaceAll(`wss://${FAR}:${ROAM}`, `ws://${FAR}:${ROAM}`);
			answer.writeHead(got.statusCode!, rules === undefined ? rest : { ...rest, "content-security-policy": here });
			got.on("error", () => answer.destroy());
			if (port === ROAM || this.rate === 0) return void got.pipe(answer);
			try {
				for await (const part of got) {
					// A run that ends sets the rate back to 0 while a page may still be on its way.
					if (this.rate > 0) {
						const now = Date.now();
						this.#free = Math.max(this.#free, now) + (part.length / this.rate) * 1000;
						await pause(this.#free - now);
					}
					answer.write(part);
				}
				answer.end();
			} catch {
				// The browser hung up halfway.
				answer.destroy();
			}
		});
		asked.on("error", () => answer.destroy());
		answer.on("close", () => asked.destroy());
		ask.pipe(asked);
	}
	#live(server: http.Server): void {
		server.on("upgrade", (ask, socket) => {
			socket.on("error", () => socket.destroy());
			const asked = http.request({ host: "127.0.0.1", port: LISTEN, path: ask.url, headers: this.#headers(ROAM, ask) });
			asked.on("upgrade", (got, far, first) => {
				socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(got.headers).map(([name, value]) => `${name}: ${value}`).join("\r\n")}\r\n\r\n`);
				socket.write(first);
				far.on("error", () => far.destroy()).on("close", () => socket.destroy());
				socket.on("close", () => far.destroy());
				far.pipe(socket).pipe(far);
			});
			asked.on("response", () => socket.destroy()).on("error", () => socket.destroy());
			asked.end();
		});
	}
}

export const PHONE = [393, 852] as const;
export const COMPUTER = [1280, 900] as const;
/** Opens a chat on another device: a browser with nothing in it from before. In Chrome a phone is pressed with fingers. */
export async function device(engine: Engine, s: Session, [width, height]: readonly [number, number] = PHONE, me = s.roam.me): Promise<Eyes> {
	const there = { path: s.path, roam: { me, server: { port: ROAM, host: s.roam.server.host } } } as unknown as Session;
	if (engine === "WebKit") {
		const w = await webkit(there, { name: FAR, app: false });
		await w.size(width, height);
		await ready(w);
		return w;
	}
	const w = await chrome({ path: s.path, roam: { me, server: s.roam.server } } as unknown as Session);
	const token = await w.evaluate<string>(`localStorage.getItem(${JSON.stringify(SIGN_IN_STORAGE)})`);
	if (width < COMPUTER[0]) await w.hand!(width, height);
	await w.go(`http://${FAR}:${ROAM}/_pi-roam/signed-in`);
	assert.ok(await w.wait(`location.hostname === "${FAR}" && document.readyState === "complete"`), "Roam answers at that name");
	await w.evaluate(`localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)}, ${JSON.stringify(token)})`);
	await w.go(`http://${FAR}:${ROAM}${s.path}`);
	await ready(w);
	return w;
}
const ready = async (w: Eyes) => assert.ok(await w.wait(`${BOX} || document.querySelector("[data-outie]")`, 15_000), `${w.engine}: the chat opens on the other device`);
/** A click, or on a phone in Chrome a finger's tap. */
export async function tap(w: Eyes, x: number, y: number): Promise<void> {
	if (w.engine !== "Chrome" || !(await w.evaluate(`matchMedia("(pointer: coarse)").matches`))) return w.click(x, y);
	await w.fingers!("touchStart", [{ x, y }]);
	await w.fingers!("touchEnd", []);
}

/** What you'd see in the middle of the outie or the chat: the post, the outie's words, or the chat. */
export const FRONT = `(() => {
	const top = (each) => { const { x, y, width, height } = each?.getBoundingClientRect() ?? {}; return width > 0 ? document.elementFromPoint(x + width / 2, y + height / 2) : null; };
	const frame = ${FRAME}, outie = document.querySelector("[data-outie]");
	return frame && top(frame) === frame ? "the post" : outie && outie.contains(top(outie)) ? "the outie's words" : "the chat";
})()`;
const TAB = (name: string) => `[...document.querySelectorAll("[role=tab]")].find((each) => each.innerText.trim().startsWith("${name}"))`;
/** Taps a view's tab where you'd tap it, so not when something lies over it. */
export async function toTab(w: Eyes, name: "Outie" | "Chat"): Promise<void> {
	assert.ok(await w.wait(TAB(name), 9000), `${w.engine}: there's a tab ${name}`);
	const at = await w.evaluate<{ x: number; y: number; free: boolean }>(`(() => { const tab = ${TAB(name)}, { x, y, width, height } = tab.getBoundingClientRect(), at = { x: x + width / 2, y: y + height / 2 }; return { ...at, free: tab.contains(document.elementFromPoint(at.x, at.y)) }; })()`);
	assert.ok(at.free, `${w.engine}: nothing lies over the tab ${name}`);
	await tap(w, at.x, at.y);
	await pause(400);
}
/** Brings the post in front, if it isn't, and waits until it shows. */
export async function toPost(w: Eyes, n?: number, ms = 9000): Promise<void> {
	assert.ok(await w.wait(`document.querySelector("[data-outie]") || ${TAB("Outie")}`, ms), `${w.engine}: the chat has an outie`);
	if (!(await w.wait(`${FRONT} === "the post"`, 1500)) && (await w.evaluate(FRONT)) === "the chat") await toTab(w, "Outie");
	const there = `${FRONT} === "the post"${n === undefined ? "" : ` && ${SHOWN} === "${n}"`}`;
	if (!(await w.wait(there, ms))) assert.fail(`${w.engine}: post ${n ?? ""} isn't in front, but ${await w.evaluate(FRONT)}: ${await w.evaluate(WORDS)}`);
	await pause(300);
}
/** The address of the post in sight. Its key is written down for the runner, which looks for it in what Roam printed. */
export async function srcOf(w: Eyes): Promise<URL> {
	const src = new URL(await w.evaluate<string>(`${FRAME}.src`));
	appendFileSync(join(tmpdir(), "keys.txt"), `${src.pathname.split("/")[1]}\n`);
	return src;
}
/** Keeps what the posts tell Roam's page under `name`. */
export const hear = (w: Eyes, name: string) => w.evaluate(`void addEventListener("message", ({ data }) => { if (data?.${name}) window.${name} = data.${name}; })`);
/** The last thing the posts told under `name`, once it's as `when` says. */
export async function heard<T>(w: Eyes, name: string, when = "true", ms = 9000): Promise<T> {
	if (!(await w.wait(`((said) => said && (${when}))(window.${name})`, ms))) assert.fail(`${w.engine}: the post never said ${name}, or not so that ${when}: ${JSON.stringify(await w.evaluate(`window.${name} ?? null`))}`);
	return w.evaluate<T>(`window.${name}`);
}

export type Afar = { readonly w: Eyes; readonly engine: Engine; readonly roam: Roam; readonly net: Network; /** The chat on screen. */ readonly s: Session; readonly saw: (what: string, seen: unknown) => void };
type Ways = { readonly edits?: readonly Edit[]; readonly engines?: readonly Engine[]; readonly size?: readonly [number, number]; /** What's in the chat before the device opens it. */ readonly first?: (s: Session, roam: Roam) => Promise<unknown> };
/** The same steps on another device, in each engine, with a chat of its own. Other devices are on. */
export async function elsewhere(t: TestContext, steps: (afar: Afar) => Promise<void>, { edits = [], engines = ["Chrome", "WebKit"], size = PHONE, first }: Ways = {}): Promise<void> {
	const roam = await fresh([...HTTP, ...edits]);
	turnOn(roam);
	await listens(roam);
	const net = await new Network().open();
	const failed: string[] = [];
	try {
		for (const engine of engines) {
			const saw = (what: string, seen: unknown) => t.diagnostic(`${engine}: ${what}: ${typeof seen === "string" ? seen : JSON.stringify(seen)}`);
			let w: Eyes | undefined;
			try {
				const s = await roam.session();
				await first?.(s, roam);
				w = await device(engine, s, size);
				await steps({ w, engine, roam, net, s, saw });
			} catch (error) {
				await w?.shot(`FAILED ${t.name.replaceAll("/", " ")} ${engine}`).catch(() => {});
				failed.push(`${engine}: ${(error as Error).stack ?? error}`);
			} finally {
				Object.assign(net, { wait: 0, rate: 0, cut: false });
				await w?.close();
			}
		}
	} finally {
		net.close();
	}
	assert.equal(failed.length, 0, failed.join("\n\n"));
}
/** What's in the second list and not yet in the first. A browser gives its windows in any order. */
export const more = (before: readonly string[], after: readonly string[]): string[] => {
	const left = [...before];
	return after.filter((each) => {
		const at = left.indexOf(each);
		if (at < 0) return true;
		left.splice(at, 1);
		return false;
	});
};
