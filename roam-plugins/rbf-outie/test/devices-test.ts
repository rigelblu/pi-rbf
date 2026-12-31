// The command that turns other devices on and off, against a made-up Tailscale that writes down each order.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, FIXTURES, scenario } from "./outie.ts";

const AT = join(process.env.AGY_REPO!, "roam-plugins/rbf-outie/devices.sh");
const NAME = "mac.example.ts.net";
const TWELVE = [48440, 48445, ...Array.from({ length: 10 }, (_, nth) => 48450 + nth)].map(String);
const lead = (port: string, to: string) => ({ TCP: { [port]: { HTTPS: true } }, Web: { [`${NAME}:${port}`]: { Handlers: { "/": { Proxy: to } } } } });
/** What else the owner shares: something of their own, and the page with old posts. */
const OWN = { TCP: { ...lead("443", "").TCP, ...lead("48430", "").TCP }, Web: { ...lead("443", "http://127.0.0.1:4173").Web, ...lead("48430", "http://127.0.0.1:48431").Web } };

function mac({ shares = OWN, script = AT, port = '{"port":8799}', ...more }: { shares?: object; script?: string; port?: string | null; is?: string; certs?: string[]; tag?: boolean; no?: string; drops?: string; silent?: number[]; deaf?: true | "always"; pi?: "closed" | "hangs" | "taken" } = {}) {
	const at = mkdtempSync(join(tmpdir(), "devices-"));
	mkdirSync(join(at, "data"));
	writeFileSync(join(at, "orders"), "");
	writeFileSync(join(at, "state.json"), JSON.stringify({ is: "Running", certs: [NAME], shares, ...more }));
	if (port !== null) writeFileSync(join(at, "port.json"), port);
	const file = join(at, "data/rbf.outie.json");
	const env = { PATH: `${FIXTURES}:${process.env.PATH!}`, HOME: at, FAKE: at, TAILSCALE: join(FIXTURES, "tailscale"), PI_DATA: join(at, "data"), PI_PORT_FILE: join(at, "port.json"), PI_WAIT: more.deaf === true ? "10" : "1" };
	return {
		file,
		env,
		run: (words: string, input = "") => {
			const { status, stdout, stderr } = spawnSync("/bin/bash", [script, ...words.split(" ").filter(Boolean)], { env, input, encoding: "utf8" });
			return { status, said: `${stdout}${stderr}`.trim() };
		},
		orders: () => readFileSync(join(at, "orders"), "utf8").split("\n").filter(Boolean),
		forget: () => writeFileSync(join(at, "orders"), ""),
		/** The words the plugin goes by, "" when it's shut. */
		heard: () => readFileSync(join(at, "heard"), "utf8"),
		shares: () => JSON.parse(readFileSync(join(at, "state.json"), "utf8")).shares,
		on: () => existsSync(file),
		set: (more: object) => writeFileSync(join(at, "state.json"), JSON.stringify({ ...JSON.parse(readFileSync(join(at, "state.json"), "utf8")), ...more })),
	};
}
const ON = `On. Open https://${NAME}:48440 on your other devices. This Mac has to be awake, with Pi Roam open.`;
/** `status` asks the plugin's own port, and the owner's Roam may have it. So the script gets another number here. */
const moved = (port: number) => {
	const file = join(mkdtempSync(join(tmpdir(), "moved-")), "devices.sh");
	const words = readFileSync(AT, "utf8");
	assert.equal(words.split("HERE=48444").length, 2);
	writeFileSync(file, words.replace("HERE=48444", `HERE=${port}`));
	return file;
};

scenario("devices.sh", async () => {
	// The numbers are the plugin's.
	const inPlugin = readFileSync(join(process.env.AGY_REPO!, "roam-plugins/rbf-outie/devices.ts"), "utf8");
	for (const [name, value] of [["ROAM", 48440], ["PICTURES", 48445], ["FIRST", 48450], ["MANY", 10], ["LISTEN", 48444]]) assert.ok(inPlugin.includes(`${name} = ${value};`), `${name} is ${value} in both`);

	const one = mac();
	assert.deepEqual(one.run("on --yes"), { status: 0, said: ON });
	assert.deepEqual(one.orders(), TWELVE.map((port) => `serve --yes --bg --https=${port} http://127.0.0.1:48444`), "twelve orders, all before the settings file is there");
	assert.deepEqual(JSON.parse(readFileSync(one.file, "utf8")), { host: NAME, owner: "owner@example.com", roam: 8799 });
	assert.equal(statSync(one.file).mode & 0o777, 0o600, "only the owner's account reads it");
	one.forget();
	assert.deepEqual(one.run("on --yes"), { status: 0, said: ON });
	assert.deepEqual(one.orders(), [], "on again: nothing to add");
	assert.deepEqual(one.run("off"), { status: 0, said: "Off." });
	assert.deepEqual(one.orders(), TWELVE.map((port) => `serve --yes --https=${port} off`), "twelve orders, after the settings file is gone");
	assert.deepEqual(one.shares(), OWN, "what else is shared is there as before");
	assert.equal(one.on(), false);

	for (const [what, there] of [["one is in use", lead("48450", "http://127.0.0.1:3000")], ["one is open to the internet", { ...lead("48450", "http://127.0.0.1:48444"), AllowFunnel: { [`${NAME}:48450`]: true } }]] as const) {
		const two = mac({ shares: there });
		assert.deepEqual(two.run("on --yes"), { status: 1, said: "devices.sh: you use 48450 in Tailscale for something else. I changed nothing" }, what);
		assert.deepEqual([two.orders(), two.on()], [[], false]);
		two.run("off");
		assert.deepEqual(two.shares(), there, `${what}: off leaves it alone too`);
	}

	// Tailscale falls silent at one of the looks: nothing of yours is replaced or taken away, whichever look it is.
	for (let nth = 1; nth <= 8; nth++) {
		const there = lead("48450", "http://127.0.0.1:3000");
		for (const silent of [[nth], [nth, nth + 1]]) {
			const mine = mac({ shares: there, silent });
			const { status, said } = mine.run("on --yes");
			assert.equal(status, 1, `silent at look ${silent}: ${said}`);
			assert.deepEqual([mine.orders(), mine.shares(), mine.on()], [[], there, false], `silent at look ${silent}`);
		}
		const free = mac({ silent: [nth] });
		const got = free.run("on --yes");
		if (got.status !== 0) assert.deepEqual([free.shares(), free.on()], [OWN, false], `silent at look ${nth}, with nothing in the way: ${got.said}`);
	}
	const quiet = mac();
	assert.equal(quiet.run("on --yes").status, 0);
	writeFileSync(join(quiet.env.FAKE, "looks"), "");
	quiet.set({ silent: [3] });
	assert.match(quiet.run("off").said, /Tailscale didn't answer.*Run this again: devices\.sh off/, "off says so when it can't see what's left to take away");
	assert.equal(quiet.on(), false, "closed all the same");

	// A Mac that shares nothing else: no false alarm.
	const alone = mac({ shares: {} });
	assert.equal(alone.run("on --yes").status, 0);
	assert.deepEqual(alone.run("off"), { status: 0, said: "Off." });
	assert.deepEqual(alone.shares(), {});

	// The Mac got another name: `on` adds the addresses under the new one.
	const renamed = mac();
	assert.equal(renamed.run("on --yes").status, 0);
	renamed.set({ name: "new.example.ts.net" });
	renamed.forget();
	assert.match(renamed.run("status").said, /^On, but Tailscale doesn't lead 48440 .* here/);
	assert.equal(renamed.run("on --yes").status, 0);
	assert.equal(renamed.orders().length, 12);
	assert.equal(JSON.parse(readFileSync(renamed.file, "utf8")).host, "new.example.ts.net");
	assert.match(renamed.run("off").said, /Tailscale still has 48440 .* under an older name of this Mac.* They lead to nothing\./, "off says what it can't take away");
	const beside = mac();
	assert.equal(beside.run("on --yes").status, 0);
	const both = beside.shares();
	both.Web[`${NAME}:48450`].Handlers["/mine"] = { Proxy: "http://127.0.0.1:3000" };
	beside.set({ shares: both });
	assert.match(beside.run("off").said, /^Tailscale still has 48450, .*beside something of yours\. They lead to nothing\. .*\nOff\.$/);
	assert.deepEqual(beside.shares().Web[`${NAME}:48450`], both.Web[`${NAME}:48450`], "a path of yours at one of the twelve stays");
	assert.match(beside.run("status").said, /^Off\.\nTailscale still has 48450, .*beside something of yours/);

	const no = mac({ no: "48453" });
	assert.deepEqual(no.run("on --yes"), { status: 1, said: "devices.sh: Tailscale said no to 48453, so other devices are off. It said: error: I say no to 48453" });
	assert.deepEqual([no.shares(), no.on()], [OWN, false], "the five before it are gone again");

	const drops = mac({ drops: "48453" });
	assert.deepEqual(drops.run("on --yes"), { status: 1, said: "devices.sh: Tailscale doesn't have all twelve, so other devices are off" });
	assert.deepEqual([drops.shares(), drops.on()], [OWN, false]);

	assert.deepEqual(mac({ is: "Stopped" }).run("on --yes"), { status: 1, said: "devices.sh: Tailscale isn't on" });
	assert.match(mac({ certs: [] }).run("on --yes").said, /no certificates yet/);
	assert.match(mac({ tag: true }).run("on --yes").said, /with a tag and not as a person/);
	for (const port of [null, "{", '{"port":"x"}']) {
		const none = mac({ port });
		assert.match(none.run("on --yes").said, /I can't find Pi Roam's port in .*Open Pi Roam once, then run this again/);
		assert.deepEqual([none.orders(), none.on()], [[], false]);
	}
	const stopped = mac({ is: "Stopped" });
	writeFileSync(stopped.file, "{}");
	assert.match(stopped.run("off").said, /They lead to nothing\. Run this again when it's on: devices\.sh off\nOff\./);
	assert.equal(stopped.on(), false, "closed all the same");

	// Pi Roam missed the change: the command makes it look again, and never says more than is so.
	const DEAF = "Quit Pi Roam and open it again, then look: devices.sh status";
	const MISSED = `Pi Roam missed it, and still answers other devices. ${DEAF}`;
	const MUTE = `Pi Roam doesn't say anything, so I can't tell whether other devices are off. ${DEAF}`;
	const deaf = mac({ deaf: true });
	assert.deepEqual(deaf.run("on --yes"), { status: 0, said: ON });
	assert.deepEqual(deaf.run("off"), { status: 0, said: "Off." });
	for (const pi of ["closed", undefined] as const) {
		const never = mac({ deaf: "always", ...(pi && { pi }) });
		assert.deepEqual(never.run("on --yes"), { status: 1, said: `On, but Pi Roam doesn't answer yet. Open it. Is it open already? ${DEAF}` });
		assert.equal(never.on(), true, "it opens as soon as Pi Roam does");
	}
	const was = mac();
	assert.equal(was.run("on --yes").status, 0);
	const words = was.heard();
	was.set({ deaf: "always" });
	assert.deepEqual(was.run("off"), { status: 1, said: MISSED });
	assert.deepEqual([was.on(), was.shares(), was.heard()], [false, OWN, words], "the addresses are gone all the same");
	assert.deepEqual(was.run("status"), { status: 1, said: MISSED });
	// On again, and the plugin still goes by the words from before: they answer as well, so that proves nothing.
	writeFileSync(join(was.env.FAKE, "port.json"), '{"port":8800}');
	assert.deepEqual(was.run("on --yes"), { status: 1, said: `${MISSED}\ndevices.sh: I couldn't turn off what was on before, and other devices may still get in` });
	assert.deepEqual([was.on(), was.shares()], [false, OWN]);
	const other = mac();
	assert.equal(other.run("on --yes").status, 0);
	writeFileSync(join(other.env.FAKE, "port.json"), '{"port":8800}');
	assert.deepEqual(other.run("on --yes"), { status: 0, said: ON });
	assert.equal(JSON.parse(other.heard()).roam, 8800, "On is said once the plugin goes by the new words");

	// What it says after it failed goes by what it found then.
	const worse = mac();
	assert.equal(worse.run("on --yes").status, 0);
	spawnSync(worse.env.TAILSCALE, ["serve", "--yes", "--https=48455", "off"], { env: worse.env });
	worse.set({ no: "48455", pi: "hangs" });
	assert.deepEqual(worse.run("on --yes"), { status: 1, said: `${MUTE}\ndevices.sh: I couldn't turn off what was on before, and other devices may still get in` });

	// Another program doesn't ask who it is, so nothing may lead to it.
	const taken = mac({ pi: "taken" });
	assert.deepEqual(taken.run("on --yes"), { status: 1, said: "devices.sh: another program has port 48444, so other devices are off. See which: lsof -nP -iTCP:48444" });
	assert.deepEqual([taken.shares(), taken.on()], [OWN, false]);

	// A Pi Roam that hangs still has the port open, and goes on later. That isn't off.
	const hangs = mac();
	assert.equal(hangs.run("on --yes").status, 0);
	hangs.set({ pi: "hangs" });
	assert.deepEqual(hangs.run("off"), { status: 1, said: MUTE });
	assert.deepEqual(hangs.run("status"), { status: 1, said: MUTE });
	hangs.set({ is: "Stopped" });
	assert.deepEqual(hangs.run("off"), { status: 1, said: `${MUTE}\nTailscale isn't on, so its addresses are still in its settings. They may still lead to Pi Roam. Run this again when it's on: devices.sh off` });
	// Tailscale isn't on: status still says what it knows from the plugin.
	hangs.set({ pi: undefined });
	assert.match(hangs.run("status").said, /^Off\.\nTailscale isn't on or didn't answer/);
	const unplugged = mac();
	assert.equal(unplugged.run("on --yes").status, 0);
	unplugged.set({ is: "Stopped" });
	assert.deepEqual(unplugged.run("status"), { status: 1, said: "On, but Tailscale isn't on" });

	// It asks first.
	const asked = mac();
	const said = asked.run("on", "n\n");
	assert.match(said.said, /This Mac's name, mac\.example\.ts\.net, goes into a public list of certificates, and stays in it\./);
	assert.match(said.said, /I changed nothing$/);
	assert.deepEqual([asked.orders(), asked.on()], [[], false]);
	assert.equal(asked.run("on", "y\n").status, 0);

	// ⌃C in the middle, and ⌃C once all is written and it waits for Pi Roam. Your keys reach each program it started too. Ten tries each, a few ms apart: where in
	// the script it arrives decides how that goes.
	for (const [when, more, isThen] of [["in the middle", {}, (cut: ReturnType<typeof mac>) => cut.orders().length >= 4], ["while it waits for Pi Roam", { pi: "closed" }, (cut: ReturnType<typeof mac>) => cut.on()]] as const)
		await Promise.all(Array.from({ length: 10 }, async (_, nth) => {
			const cut = mac(more);
			const child = spawn("/bin/bash", [AT, "on", "--yes"], { env: { ...cut.env, PI_WAIT: "30" }, detached: true });
			let told = "";
			child.stderr.on("data", (part) => { told += part; });
			while (!isThen(cut)) await new Promise((on) => setTimeout(on, 5));
			await new Promise((on) => setTimeout(on, nth * 7));
			process.kill(-child.pid!, "SIGINT");
			const code = await new Promise((done) => child.once("close", done));
			assert.deepEqual([code, cut.shares(), cut.on()], [1, OWN, false], `${when}, try ${nth}: it takes back what it had added: ${told}`);
			assert.match(told, /devices\.sh: stopped, so other devices are off\n$/, `${when}, try ${nth}`);
		}));

	// Status, with something else at the plugin's port, then the plugin.
	let answer: number | undefined = 200;
	const server = createServer((_q, r) => void (answer !== undefined && r.writeHead(answer).end()));
	const listen = (port: number) => new Promise<void>((up) => void server.listen(port, "127.0.0.1", up));
	const close = () => new Promise<void>((down) => (server.close(() => down()), server.closeAllConnections()));
	await listen(0);
	const { port } = server.address() as { port: number };
	const script = moved(port);
	const state = mac({ script });
	// The real curl. A proxy of yours isn't asked: it would say that nothing's there.
	const env = { ...state.env, PATH: process.env.PATH!, http_proxy: "http://127.0.0.1:9", PI_WAIT: "1" };
	const says = (...orders: string[]) => new Promise<string>((done) => {
		const real = spawn("/bin/bash", [script, ...orders], { env });
		let words = "";
		for (const from of [real.stdout, real.stderr]) from.on("data", (part) => { words += part; });
		real.once("close", () => done(words.trim()));
	});
	const status = () => says("status");
	assert.equal(await status(), "Off.");
	assert.equal(await says("on", "--yes"), `devices.sh: another program has port ${port}, so other devices are off. See which: lsof -nP -iTCP:${port}`);
	assert.deepEqual([state.shares(), state.on(), state.orders()], [OWN, false, []], "and no address ever led to it");
	await close();
	assert.match(await says("on", "--yes"), /^On, but Pi Roam doesn't answer yet\. Open it\./);
	assert.match(await status(), /^On, but Pi Roam doesn't answer yet\. Open it\./);
	await listen(port);
	assert.equal(await status(), `On, but another program has port ${port}, and the addresses lead to it. Turn them off: devices.sh off. See which: lsof -nP -iTCP:${port}`);
	// This one never shuts, so what it says can't be the new words.
	answer = 403;
	assert.equal(await status(), `On: https://${NAME}:48440`);
	assert.equal(await says("on", "--yes"), `${MISSED}\ndevices.sh: I couldn't turn off what was on before, and other devices may still get in`);
	assert.equal(await status(), MISSED);
	// It takes the request and says nothing.
	answer = undefined;
	assert.equal(await status(), MUTE);
	assert.equal(await says("off"), MUTE);
	await close();
	assert.equal(await status(), "Off.");
	assert.match(await says("on", "--yes"), /^On, but Pi Roam doesn't answer yet\. Open it\./);
	spawnSync(state.env.TAILSCALE, ["serve", "--yes", "--https=48455", "off"], { env: state.env });
	assert.equal(await status(), "On, but Tailscale doesn't lead 48455 here. Run: devices.sh on");
});
