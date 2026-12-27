import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { addView } from "./helpers-a.ts";
import { assert, BOX, DRAFT, emptyBox, eventually, inBoth, inPost, KEYBOARD, pane, pause, scenario, showPage, shows, type Edit, type Session, typeIn } from "./outie.ts";

const FAIL = `throw new Error("broken on purpose");`;
const COULDNT = "Your outie couldn't show this page";
const SAYS = `document.body.innerText.includes(${JSON.stringify(COULDNT)})`;

/** The first thing in `from`, with the failure put ahead of it or behind it. */
const ahead = (file: string, from: string): Edit => [file, from, `${FAIL}\n${from}`];
const behind = (file: string, from: string, when: string): Edit => [file, from, `${from}\n	if (${when}) ${FAIL}`];

/** `view`: when the outie has to say so. `only`: the engine that needs this part. `noDoor`: none of the plugin's ports is left open. */
type Way = { readonly where: string; readonly edit: Edit; readonly view?: "always" | "first"; readonly only?: "WebKit"; readonly noDoor?: boolean };
const WAYS: readonly Way[] = [
	{ where: "its server part, as it starts", edit: ahead("server.ts", "const { port, close } = listen(server);") },
	{ where: "its server part, as it writes its note", edit: ahead("server.ts", "writeFileSync(note,"), noDoor: true },
	{ where: "its page part, as it's loaded", edit: ahead("web.tsx", "const ran = new Set<SessionId>();") },
	{ where: "its page part, as it begins", edit: ["web.tsx", "async () => [openLayer(), watchKeyboard()],", `async () => { ${FAIL} },`] },
	{ where: "the view", edit: behind("web.tsx", "function Outie({ session }: { session: SessionId }) {", "session"), view: "always" },
	{ where: "the view, at the first post only", edit: behind("web.tsx", "const machine = newest?.machine;", "post?.n === 1"), view: "first" },
	{ where: "what opens it", edit: behind("web.tsx", "function Follow({ session, open }: SideCommandsProps<undefined>) {", "session") },
	{ where: "its tab's name", edit: behind("web.tsx", "function Name({ session, onName }: SideTabNameProps<undefined>) {", "session") },
	{ where: "its part under the message box", edit: behind("web.tsx", "function KeepKeyboard({ focus }: ComposerButtonProps) {", "focus") },
	{ where: "what says that its page is alive", edit: behind("web.tsx", "function Alive() {", "WINDOW"), view: "always", only: "WebKit" },
];

/** What this process listens at `::1`: only the plugin does, and its door is the first. */
const twins = () => spawnSync("/usr/sbin/lsof", ["-nP", "-iTCP@[::1]", "-sTCP:LISTEN", "-a", "-p", String(process.pid)], { encoding: "utf8" }).stdout.split("\n").slice(1).filter(Boolean);
/** The agent shows a page, and hears an answer in time. */
async function shown(s: Session, name: string): Promise<void> {
	const file = join(s.folder, name);
	writeFileSync(file, `<p>${name}</p>`);
	const from = Date.now();
	// Point CM126_CMUX at nothing: an agent that Roam doesn't answer would go on to cmux, and no test may reach yours.
	const said = await pane(s, ["show", `file://${file}`, "--agent", "agy", "--turn", "1"], { CM126_CMUX: "/usr/bin/false" });
	assert.ok(Date.now() - from < 45_000, `show answers within 45 s`);
	assert.ok(said.code === 0 ? said.out.includes('"how"') : said.err.trim().length > 0, `show says what happened: ${said.code} ${said.out}${said.err}`);
}

scenario("21 broken", async (t) => {
	const failed: string[] = [];
	for (const { where, edit, view: when, only, noDoor } of WAYS) {
		try {
			await inBoth(
				t,
				async ({ w, engine, s }) => {
					const at = `${engine}, ${where} fails`;
					const view = only === undefined || only === engine ? when : undefined;
					assert.ok(await w.wait(BOX, 15_000), `${at}: the message box is there`);
					if (noDoor) assert.deepEqual(twins(), [], `${at}: no port of the agents' stays open`);
					await shown(s, "first.html");
					if (view) assert.ok(await w.wait(SAYS, 9000), `${at}: the outie says "${COULDNT}"`);
					await shown(s, "second.html");
					if (view === "first" || (only !== undefined && only !== engine)) await shows(w, 2);
					if (view === "always") assert.ok(await w.wait(SAYS, 9000), `${at}: the outie still says so`);
					await pause(1000);

					assert.ok(await w.wait(BOX, 3000), `${at}: the message box is there after the posts`);
					await emptyBox(w);
					await typeIn(w, "hello", 30);
					await w.key("Enter");
					assert.ok(await w.wait(`${DRAFT} === ""`, 6000), `${at}: a typed message is sent`);
					await eventually(`${at}: the typed message gets its answer`, s.rows, (rows) => {
						const mine = rows.indexOf("me: hello");
						return mine >= 0 && rows.slice(mine + 1).some((row) => row.startsWith("text: "));
					});
					await addView(w, "Files");
				},
				{ edits: [edit] },
			);
		} catch (error) {
			failed.push(`${where}: ${(error as Error).message}`);
		}
	}
	assert.equal(failed.length, 0, failed.join("\n\n"));

	const says = `say = now;\n\t\tnow();\n\t\ttold();`;
	const later: Edit = ["web.tsx", says, `addEventListener("test-goes", () => { ${says} }, { once: true });`];
	const ends: Edit = ["web.tsx", "function Alive() {", `function Alive() {\n	const [over, end] = useState(false);\n	useEffect(() => addEventListener("test-goes", () => end(true)), []);\n	if (over) ${FAIL}`];
	const goes = `void dispatchEvent(new Event("test-goes"))`;
	await inBoth(t, async ({ w, s }) => {
		assert.ok(await w.wait(BOX, 15_000), "the message box is there");
		await showPage(s, "late.html", "<p>late</p>");
		assert.ok(await w.wait(SAYS, 9000), `while nothing says that the page is alive, the outie says "${COULDNT}"`);
		await w.evaluate(goes);
		await shows(w, 1);
		await pause(900);
		const at = await inPost(w, 90, 200);
		await w.click(at.x, at.y);
		assert.ok(await w.wait(`${KEYBOARD} === "the outie"`, 3000), "it shows once something does, and takes the keyboard");
		await w.tab(false);
		assert.ok(await w.wait(`document.activeElement?.dataset?.outieSpot !== undefined`, 3000), "Tab leads out of it");
	}, { edits: [later], engines: ["WebKit"] });
	await inBoth(t, async ({ w, s }) => {
		assert.ok(await w.wait(BOX, 15_000), "the message box is there");
		await showPage(s, "ends.html", "<p>ends</p>");
		await shows(w, 1);
		await w.evaluate(goes);
		assert.ok(await w.wait(SAYS, 9000), `once what says that the page is alive has failed, the outie says "${COULDNT}"`);
		assert.ok(await w.wait(BOX, 3000), "and the message box is there");
	}, { edits: [ends], engines: ["WebKit"] });
});
