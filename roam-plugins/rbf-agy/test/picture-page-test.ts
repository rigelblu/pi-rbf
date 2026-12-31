// A picture as Tom gives it: pasted into Roam's own text box, in a real page.
import assert from "node:assert/strict";
import { after, beforeEach, it } from "node:test";
import { context, page } from "./roam.ts";
import { agyInFolders, damaged, eventually, pause, picture, Roam } from "./sessions.ts";

let roam: Roam;
let w: Awaited<ReturnType<typeof page>>;
beforeEach(async () => {
	process.env.RBF_AGY_BIN = agyInFolders();
	w ??= await page(async (server) => void (roam = await Roam.in(server)));
});
after(() => w?.close(context));

/** Not the hidden `textarea` that holds the same words for the form. */
const BOX = `document.querySelector('[contenteditable="true"]')`;
/** Roam's box takes no file until its attach part has loaded, so this pastes until the file's chip shows. */
const paste = (name: string, bytes: Buffer) =>
	eventually(`the chip of ${name} shows`, async () => {
		await w.browser.evaluate(`(() => {
			const data = new DataTransfer();
			data.items.add(new File([Uint8Array.from(atob("${bytes.toString("base64")}"), (each) => each.charCodeAt(0))], "${name}", { type: "image/png" }));
			const box = ${BOX};
			box.focus();
			box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
		})()`);
		await pause(700);
		return w.browser.evaluate(`${BOX}.innerText.includes("${name}")`);
	}, Boolean);

it("92 picture pasted: AGY gets it with its path in Roam's uploads folder, and a damaged one is named in the chat", async () => {
	const s = await roam.session();
	await w.open(s.path);
	await w.browser.wait(`!!${BOX}`);
	await paste("shot.png", picture(30, 20));
	await w.browser.enter();
	await s.ends();
	assert.match(s.got()[0]!, /^\[Image #1\] @"?\/.*uploads\/.*shot\.png"?$/);
	assert.deepEqual(s.pictures()[0]!.map(({ width, height }) => [width, height]), [[30, 20]]);
	await w.shots("92-1-shown");
	await paste("broken.png", damaged());
	await w.browser.enter();
	await s.ends(2);
	await w.sees("AGY wasn't shown broken.png. Pi Roam couldn't read it.");
	await w.shots("92-2-damaged");
	assert.deepEqual(w.browser.errors, []);
});
