import { execFileSync } from "node:child_process";
import { createServer, get, type IncomingHttpHeaders, request } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname } from "node:path";
import type { TestContext } from "node:test";
import { listen as atLocalhost } from "../pages.ts";
import { chrome, type Eyes, webkit } from "./eyes.ts";
import { assert, BOX, clickOn, type Edit, fresh, FRAME, middleOf, pause, type Stage, typeIn } from "./outie.ts";

export type Box = { readonly x: number; readonly y: number; readonly right: number; readonly bottom: number; readonly width: number; readonly height: number };
export const boxOf = (w: Eyes, code: string) =>
	w.evaluate<Box>(`(() => { const { x, y, right, bottom, width, height } = ${code}.getBoundingClientRect(); return { x, y, right, bottom, width, height }; })()`);

/** The part of Roam's page that holds the outie's tab. */
export const GROUP = `[...document.querySelectorAll("[data-pane-group]")].find((each) => [...each.querySelectorAll("[data-pane-tab]")].some((tab) => /outie/i.test(tab.innerText)))`;
export const tabNamed = (name: string) => `[...document.querySelectorAll("[data-pane-tab]")].find((each) => ${`/${name}/i`}.test(each.innerText))`;

/** The + button beside the outie's tab, and the item "Files" of its menu. */
export const PLUS = `[...${GROUP}.querySelectorAll("button")].filter((each) => !each.closest("[data-pane-tab]") && !(each.getAttribute("aria-label") ?? "").startsWith("Close") && each.getBoundingClientRect().x > ${tabNamed("outie")}.getBoundingClientRect().right - 2).sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x)[0]`;
export const FILES_ITEM = `[...document.querySelectorAll("[role=menuitem], [role=option]")].find((each) => /^files/i.test(each.innerText.trim()))`;

/** Puts Roam's Files view beside the outie's tab, in front. */
export const openFiles = async (w: Eyes): Promise<void> => {
	const plus = await middleOf(w, PLUS);
	await w.click(plus.x, plus.y);
	assert.ok(await w.wait(FILES_ITEM), "Roam's + menu offers Files");
	await pause(200); // the menu lies over the post, and Chrome gives a click there to the post until it has drawn the menu
	const item = await middleOf(w, FILES_ITEM);
	await w.click(item.x, item.y);
	assert.ok(await w.wait(`${tabNamed("files")} && !${FRAME}`), "Files is in front of the outie");
};

/** Keeps what each post's own script says of itself, by the name it gives: a test can't look into a post. */
export const listen = (w: Eyes) =>
	w.evaluate(`void (window.said === undefined && (window.said = {}, addEventListener("message", (event) => { if (typeof event.data?.test === "string") window.said[event.data.test] = event.data; })))`);
/** Fails unless the post of this name says something that `holds`, from now on. Answers it. */
export const tells = async <T>(w: Eyes, name: string, holds = "true", ms = 9000): Promise<T> => {
	const at = `window.said[${JSON.stringify(name)}]`;
	await w.evaluate(`void delete ${at}`);
	if (!(await w.wait(`${at} && ((it) => ${holds})(${at})`, ms))) assert.fail(`${w.engine}: the post ${name} never said that ${holds}. It says ${JSON.stringify(await w.evaluate(`${at} ?? "nothing"`))}`);
	return w.evaluate<T>(at);
};

/** A post that says under `name` which page it is, so a test can tell a post that loaded again. */
export const telling = (name: string, more = "") => `<!doctype html><body style="font:14px system-ui;margin:12px">${more}
<script>(() => { const born = Math.random(); setInterval(() => top.postMessage({ test: "${name}", born, wide: innerWidth }, "*"), 40); })();</script>`;

/** Fails unless what's in the middle of each of these is that thing itself, for a press by position. Answers how many there are. */
export const pressable = async (w: Eyes, what: string, selector: string): Promise<number> => {
	const { seen, hidden } = await w.evaluate<{ seen: number; hidden: string[] }>(`(() => {
		const all = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((each) => { const r = each.getBoundingClientRect(); return r.width > 20 && r.height > 8 && r.x >= 0 && r.y >= 0 && r.bottom <= innerHeight; });
		const hidden = all.filter((each) => { const r = each.getBoundingClientRect(), at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !at || at.tagName === "IFRAME" || !(each.contains(at) || (at.contains(each) && at !== document.body && at !== document.documentElement)); });
		return { seen: all.length, hidden: hidden.map((each) => each.innerText.trim() || each.getAttribute("aria-label") || each.tagName) };
	})()`);
	assert.ok(seen > 0, `${w.engine}: ${what}: there's something to press`);
	assert.deepEqual(hidden, [], `${w.engine}: ${what}: each can be pressed`);
	return seen;
};

/** What Roam's server answers a frame that asks for this page. */
export const answered = (src: string) =>
	new Promise<{ status?: number; type?: string; text: string }>((done, fail) => {
		get(src, { headers: { "sec-fetch-dest": "iframe", "sec-fetch-site": "cross-site" } }, (res) => {
			let text = "";
			res.setEncoding("utf8").on("data", (chunk) => (text += chunk));
			res.on("end", () => done({ status: res.statusCode, type: res.headers["content-type"], text }));
		}).on("error", fail);
	});

/** What a page of the outie's own says, read as the owner reads it: three clicks on the words in its middle copy them. `size`: the post's own. */
export const wordsInPost = async (w: Eyes, size: { wide: number; high: number }): Promise<string> => {
	const frame = await boxOf(w, FRAME);
	const [x, y] = [frame.x + size.wide / 2, frame.y + size.high / 2];
	await w.clip("nothing");
	for (const count of [1, 2, 3]) {
		await w.mouse("down", x, y, count);
		await w.mouse("up", x, y, count);
	}
	await pause(600);
	return (await w.clip()).text;
};

/** The picture programs this run's Roam has running. */
export const programs = (): string[] => {
	const run = basename(dirname(tmpdir()));
	return execFileSync("/bin/ps", ["-axo", "command="], { encoding: "utf8" }).split("\n").filter((line) => line.endsWith("/rbf-outie/picture") && line.includes(run));
};

/** Two fingers move for a fifth of a second over a point of the post. `by`: -1 to the right, the post before. */
export const swipe = async (w: Eyes, by: -1 | 1, x = 90, y = 200): Promise<void> => {
	const frame = await boxOf(w, FRAME);
	for (let i = 0; i < 12; i++) {
		await w.wheel(frame.x + x, frame.y + y, by * 25, 0);
		await pause(14);
	}
};

/** A web server of the test's own, at `localhost`. */
export const served = async (html: string): Promise<{ url: string; close: () => void }> => {
	const server = createServer((_req, res) => void res.writeHead(200, { "content-type": "text/html" }).end(html));
	const held = atLocalhost(server);
	const port = await held.port;
	return {
		url: `http://localhost${port}/`,
		close: held.close,
	};
};

const SEARCH = `[...document.querySelectorAll("a, button")].find((each) => /^search/i.test(each.innerText.trim()) && each.getBoundingClientRect().width > 0)`;
const option = (words: string) => `[...document.querySelectorAll("[role=option]")].find((each) => each.innerText.trim().startsWith(${JSON.stringify(words)}))`;
/** Roam's own Theme setting, picked in its Search. */
export async function pickTheme(w: Eyes, theme: "System" | "Dark" | "Light"): Promise<void> {
	await clickOn(w, SEARCH);
	await pause(700);
	await typeIn(w, "Theme");
	for (const words of ["Theme", theme]) {
		assert.ok(await w.wait(option(words), 5000), `${w.engine}: Roam's Search offers ${words}`);
		await clickOn(w, option(words));
	}
}

/** One of Roam's keys for a command, as ⌘= for Bigger text. */
export const roamKey = async (w: Eyes, key: string, code: string): Promise<void> => {
	await w.evaluate(`void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, code: ${JSON.stringify(code)}, metaKey: true, bubbles: true, cancelable: true }))`);
	await pause(300);
};

/** Roam at one address over a restart, as in the Mac app: the throwaway Roam takes a new port each time. */
async function door(target: () => number) {
	const to = (headers: IncomingHttpHeaders) => {
		const all: Record<string, unknown> = { ...headers, host: `127.0.0.1:${target()}` };
		for (const name of ["origin", "referer"]) if (all[name]) all[name] = String(all[name]).replace(/^(https?:\/\/[^/:]+):\d+/, `$1:${target()}`);
		return all as IncomingHttpHeaders;
	};
	const server = createServer((ask, answer) => {
		const up = request({ host: "127.0.0.1", port: target(), method: ask.method, path: ask.url, headers: to(ask.headers) }, (got) => {
			const rules = got.headers["content-security-policy"]; // Roam's page rules name its own address
			const mine = (server.address() as AddressInfo).port;
			answer.writeHead(got.statusCode!, rules === undefined ? got.headers : { ...got.headers, "content-security-policy": String(rules).replaceAll(`127.0.0.1:${target()}`, `127.0.0.1:${mine}`) });
			got.pipe(answer);
		});
		up.on("error", () => answer.destroy());
		ask.pipe(up);
	});
	server.on("upgrade", (ask, socket, head) => {
		const up = connect(target(), "127.0.0.1", () => {
			up.write(`${ask.method} ${ask.url} HTTP/1.1\r\n${Object.entries(to(ask.headers)).map(([name, value]) => `${name}: ${value}`).join("\r\n")}\r\n\r\n`);
			up.write(head);
			up.pipe(socket);
			socket.pipe(up);
		});
		up.on("error", () => socket.destroy()).on("close", () => socket.destroy());
		socket.on("error", () => up.destroy()).on("close", () => up.destroy());
	});
	await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
	return {
		port: (server.address() as AddressInfo).port,
		close: () => {
			server.close();
			server.closeAllConnections();
		},
	};
}

/** `inBoth`, with a way to make Roam quit and start again under the open page. */
export async function overRestarts(t: TestContext, steps: (stage: Stage & { restart: () => Promise<void> }) => Promise<void>, edits: readonly Edit[] = []): Promise<void> {
	const roam = await fresh(edits);
	let real = roam.server.port;
	const front = await door(() => real);
	const hide = () => {
		real = roam.server.port;
		roam.server = new Proxy(roam.server, {
			get: (server, name) => {
				if (name === "port") return front.port;
				const value = Reflect.get(server, name, server);
				return typeof value === "function" ? value.bind(server) : value;
			},
		});
	};
	hide();
	const failed: string[] = [];
	try {
		for (const engine of ["Chrome", "WebKit"] as const) {
			const s = await roam.session();
			const w = await (engine === "Chrome" ? chrome(s) : webkit(s));
			const saw = (what: string, seen: unknown) => t.diagnostic(`${engine}: ${what}: ${typeof seen === "string" ? seen : JSON.stringify(seen)}`);
			const restart = async () => {
				await roam.restart();
				hide();
			};
			try {
				assert.ok(await w.wait(BOX, 15_000), "the chat opens");
				await steps({ w, engine, roam, s, saw, restart });
			} catch (error) {
				await w.shot(`FAILED ${t.name.replaceAll("/", " ")} ${engine}`).catch(() => {});
				failed.push(`${engine}: ${(error as Error).stack ?? error}`);
			} finally {
				await w.close();
			}
		}
	} finally {
		front.close();
	}
	assert.equal(failed.length, 0, failed.join("\n\n"));
}
