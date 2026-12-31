import { createServer, type IncomingMessage, request } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import { SIGN_IN_STORAGE } from "@earendil-works/pi-roam/v1";
import { addView } from "./helpers-a.ts";
import { chrome, webkit } from "./eyes.ts";
import { FRONT, LISTEN, listens, turnOn } from "./network.ts";
import { assert, BOX, inBoth, pause, post, scenario, SHOWN, shows, WORDS, type Edit, type Session } from "./outie.ts";

const FAR = "phone.localhost";

/**
 * What a tunnel to this Mac does: takes a page's requests at its own name and hands them to Roam, which takes that name for one it's served at over https.
 * There's no certificate here, so Roam's page is told to stay on http.
 */
async function tunnel(port: number) {
	const headers = (from: IncomingMessage) => ({ ...from.headers, host: FAR, ...(from.headers.origin ? { origin: `https://${FAR}` } : {}) });
	const to = (from: IncomingMessage) => request({ host: "127.0.0.1", port, path: from.url, method: from.method, headers: headers(from) });
	const server = createServer((ask, answer) => {
		ask.pipe(
			to(ask)
				.on("response", (got) => {
					const { "strict-transport-security": _, "content-security-policy": rules, ...rest } = got.headers;
					const http = rules === undefined ? {} : { "content-security-policy": String(rules).replaceAll(`https://${FAR}`, `http://${FAR}:*`).replaceAll(`wss://${FAR}`, `ws://${FAR}:*`) };
					answer.writeHead(got.statusCode!, { ...rest, ...http });
					got.pipe(answer);
				})
				.on("error", () => answer.destroy()),
		);
	});
	server.on("upgrade", (ask, socket) => {
		to(ask)
			.on("upgrade", (got, far, head) => {
				socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(got.headers).map(([name, value]) => `${name}: ${value}`).join("\r\n")}\r\n\r\n`);
				if (head.length > 0) socket.write(head);
				far.pipe(socket).on("error", () => far.destroy());
				socket.pipe(far).on("error", () => socket.destroy());
			})
			.on("error", () => socket.destroy())
			.end();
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

/** Keeps all that Roam's page hears from its server from now on. */
const HEAR = `void (() => {
	const own = Object.getOwnPropertyDescriptor(MessageEvent.prototype, "data").get;
	window.heard = "";
	Object.defineProperty(MessageEvent.prototype, "data", { configurable: true, get() {
		const data = own.call(this);
		if (typeof data === "string") window.heard += data;
		else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) window.heard += new TextDecoder().decode(data);
		else if (data instanceof Blob) data.text().then((text) => { window.heard += text; });
		return data;
	} });
})()`;
/** The name of a post's page, which is in its address. */
const ADDRESS = /update-\d{4}-\d{2}-\d{2}T[\d.]+Z\.html/;

/** Has Roam accept the name, as you would for a phone: Roam refuses any it wasn't given. */
const ACCEPTS: readonly Edit[] = [["server.ts", "hosts: on === null ? [] : [", `hosts: on === null ? ["${FAR}"] : ["${FAR}", `], ["devices.ts", "LISTEN = 48444", `LISTEN = ${LISTEN}`]];

scenario("15 others", async (t) => {
	for (const on of [false, true]) await others(t, on);
});
const others = (t: TestContext, on: boolean) =>
	inBoth(t, async ({ w, engine, roam, s }) => {
		const open = (as: Session) => (engine === "Chrome" ? chrome(as) : webkit(as));

		// By another name, as from a phone. Also while other devices are on: posts come only by the network's own name.
		if (on) {
			turnOn(roam, { host: "network.localhost" });
			await listens(roam);
		}
		const far = await tunnel(roam.server.port);
		const phone = await open({ path: s.path, roam: { me: roam.me, server: { port: far.port, host: roam.server.host } } } as unknown as Session);
		try {
			const token = await phone.evaluate<string>(`localStorage.getItem(${JSON.stringify(SIGN_IN_STORAGE)})`);
			await phone.go(`http://${FAR}:${far.port}/_pi-roam/signed-in`);
			assert.ok(await phone.wait(`location.hostname === ${JSON.stringify(FAR)} && document.readyState === "complete"`), "Roam answers by that name");
			await phone.evaluate(`localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)}, ${JSON.stringify(token)})`);
			await phone.go(`http://${FAR}:${far.port}${s.path}`);
			assert.ok(await phone.wait(`location.hostname === ${JSON.stringify(FAR)} && ${BOX}`, 15_000), "the chat opens there");
			await post(s);
			assert.ok(await phone.wait(`${WORDS} === "Your outie shows on the Mac where Pi Roam runs"`, 9000), `${engine}: by another name the outie says where it shows, and says ${await phone.evaluate(WORDS)}`);
			await pause(1000);
			assert.equal(await phone.evaluate(`document.querySelectorAll("iframe").length`), 0, `${engine}: and holds no page`);
			await phone.size(393, 852);
			await phone.reload();
			assert.ok(await phone.wait(BOX, 15_000), `${engine}: in a narrow window the chat comes first, since the outie has nothing to show`);
			await pause(1500);
			assert.equal(await phone.evaluate(FRONT), "the chat");
		} finally {
			await phone.close();
			far.close();
		}
		if (on) return;

		// A second person in the chat.
		const ann = await roam.guest("Ann");
		const guest = await open({ path: s.path, roam: { me: ann, server: roam.server } } as unknown as Session);
		try {
			assert.ok(await guest.wait(`document.body.innerText.includes("Hello from ACP") && ${BOX}`, 15_000), "Ann sees the chat");
			assert.ok(await w.wait(SHOWN, 9000), "the owner's outie is open");
			await guest.evaluate(HEAR);
			await w.evaluate(HEAR);
			await post(s);
			await shows(w, 2);
			await pause(1500);
			assert.match(await w.evaluate<string>("window.heard"), ADDRESS, `${engine}: the plugin sends the owner the post's address`);
			assert.equal(await guest.evaluate(SHOWN), null, `${engine}: for a second person, nothing opens`);
			await addView(guest, "Outie");
			assert.ok(await guest.wait(`${WORDS} === "Only the owner of this Pi Roam sees the outie"`, 9000), `${engine}: opened by hand, it says who sees it, and says ${await guest.evaluate(WORDS)}`);
			await post(s);
			await shows(w, 3);
			await pause(1500);
			const heard = await guest.evaluate<string>("window.heard");
			assert.ok(heard.length > 0, "Ann's page hears the chat");
			assert.doesNotMatch(heard, ADDRESS, `${engine}: what the plugin sends that person holds no address`);
			assert.equal(await guest.evaluate(`document.querySelectorAll("iframe").length`), 0, `${engine}: and their page holds no post`);
		} finally {
			await guest.close();
		}
	}, { edits: ACCEPTS });
