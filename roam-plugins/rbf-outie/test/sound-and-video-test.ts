import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { listen, tells } from "./helpers-b.ts";
import { assert, FIXTURES, FRAME, inBoth, pane, pause, scenario, showPage, shows } from "./outie.ts";

const ffmpeg = (words: string[]) => execFileSync(process.env.OUTIE_FFMPEG!, ["-v", "error", "-y", ...words]);
const dot = (png: string) => [...ffmpeg(["-i", png, "-vf", "crop=1:1:100:60", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])];
const green = ([red, g, blue]: number[]) => g! > 150 && red! < 100 && blue! < 120;

/** A second of silence. */
const wav = () => {
	const sound = Buffer.alloc(44 + 16_000);
	sound.write("RIFF", 0);
	sound.writeUInt32LE(36 + 16_000, 4);
	sound.write("WAVEfmt ", 8);
	for (const [at, value] of [[16, 16], [24, 8000], [28, 16_000]] as const) sound.writeUInt32LE(value, at);
	for (const [at, value] of [[20, 1], [22, 1], [32, 2], [34, 16]] as const) sound.writeUInt16LE(value, at);
	sound.write("data", 36);
	sound.writeUInt32LE(16_000, 40);
	return sound;
};

const FILM = `<!doctype html><body style="margin:0;background:#fff"><video autoplay muted playsinline src="dark-first.mp4" width="320" height="180"></video><script>
	const film = document.querySelector("video");
	setInterval(() => top.postMessage({ test: "film", at: film.currentTime, ended: film.ended }, "*"), 100);
</script>`;
// Only in the agent's look (top === window). The track holds silence, so nothing can be heard either way.
const SOUND = `<!doctype html><body style="margin:0;background:#fff"><div style="width:320px;height:180px;background:blue"></div><script>
	if (top === window) new Audio("quiet.m4a").play().then(() => (document.querySelector("div").style.background = "red"), () => (document.querySelector("div").style.background = "lime"));
</script>`;

const FILES = ["clip.mp4", "tone.m4a", "tone.mp3", "tone.wav"] as const;
/** Every sound and video muted, and only the video ever played: the Mac stays silent. */
const media = (id: string, src: string) => `<${src.endsWith("mp4") ? "video width=120 playsinline" : "audio"} id="${id}" src="${src}" preload="auto" muted></${src.endsWith("mp4") ? "video" : "audio"}>`;
const page = (here: string, elsewhere: string) => `<!doctype html><body>
${FILES.map((file) => media(`name ${file}`, file) + media(`path ${file}`, `file://${here}/${file}`) + media(`elsewhere ${file}`, `file://${elsewhere}/${file}`) + media(`elsewhere by path ${file}`, `${elsewhere}/${file}`)).join("\n")}
<video id="big" preload="metadata" muted playsinline width="120"></video>
<script>
	const all = [...document.querySelectorAll("audio, video")].filter((each) => each.id !== "big");
	for (const each of all) each.muted = true;
	const state = (e) => e.error || e.networkState === 3 ? "missing" : e.readyState >= 2 ? "ready" : "not ready " + e.readyState;
	const film = document.getElementById("name clip.mp4"), big = document.getElementById("big");
	let played = 0, jumped = 0, bigAt = 0, bigMs = 0, asked = 0;
	addEventListener("message", async (event) => {
		if (event.data === "play") {
			await film.play();
			setTimeout(() => {
				played = film.currentTime;
				film.pause();
				film.addEventListener("seeked", () => { jumped = film.currentTime; }, { once: true });
				film.currentTime = 2.5;
			}, 700);
		}
		if (event.data === "big") {
			asked = performance.now();
			big.addEventListener("loadedmetadata", () => { big.currentTime = 35; }, { once: true });
			big.addEventListener("seeked", () => { bigAt = big.currentTime; bigMs = performance.now() - asked; }, { once: true });
			big.src = "clip-big.mp4";
		}
	});
	setInterval(() => top.postMessage({ test: "media", ready: Object.fromEntries(all.map((each) => [each.id, state(each)])), played, jumped, bigAt, bigMs }, "*"), 50);
</script>`;
type Media = { ready: Record<string, string>; played: number; jumped: number; bigAt: number; bigMs: number };

scenario("36 sound and video", async (t) => {
	const made = mkdtempSync(join(tmpdir(), "big-"));
	const big = join(made, "big.mp4");
	ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=30", "-t", "40", "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "26M", "-minrate", "26M", "-maxrate", "26M", "-bufsize", "26M", "-x264-params", "nal-hrd=cbr", "-pix_fmt", "yuv420p", big]);
	assert.ok(statSync(big).size >= 120_000_000, `the big video is 120 MB, not ${statSync(big).size}`);

	await inBoth(t, async ({ w, s, saw }) => {
		await listen(w);
		for (const file of ["dark-first.mp4", "quiet.m4a"]) copyFileSync(join(FIXTURES, "media", file), join(s.folder, file));
		const look = async () => {
			const said = await pane(s, ["check", "--wait", "5"]);
			const png = /\/\S+\.png/.exec(said.out)?.[0];
			assert.ok(png, `the agent gets a picture: ${said.out}${said.err}`);
			return dot(png);
		};

		await showPage(s, "film.html", FILM);
		await shows(w, 1);
		const film = await tells<{ at: number }>(w, "film", "it.at > 0.6");
		saw("the silent film in the outie, with no press", film.at);
		await tells(w, "film", "it.ended", 15_000);
		const middle = await look();
		saw("the middle of the agent's picture", middle);
		assert.ok(green(middle), `in the agent's picture the middle of the film is green, as at its end, not ${middle}`);

		await showPage(s, "sound.html", SOUND);
		await shows(w, 2);
		await pause(700);
		const sounds = await look();
		saw("a sound that starts by itself, in the agent's look", sounds);
		assert.ok(green(sounds), `a sound that starts by itself is refused in the agent's look (lime), and the box is ${sounds}`);

		const elsewhere = join(s.folder, "..", `elsewhere-${s.id}`);
		mkdirSync(elsewhere, { recursive: true });
		for (const folder of [s.folder, elsewhere]) {
			for (const file of ["clip.mp4", "tone.m4a", "tone.mp3"]) copyFileSync(join(FIXTURES, "media", file), join(folder, file));
			writeFileSync(join(folder, "tone.wav"), wav());
		}
		copyFileSync(big, join(s.folder, "clip-big.mp4"));
		await showPage(s, "media.html", page(s.folder, elsewhere));
		await shows(w, 3);
		const { ready } = await tells<Media>(w, "media", `Object.values(it.ready).every((each) => each !== "not ready 0" && each !== "not ready 1")`, 15_000);
		saw("the sounds and the video", ready);
		for (const file of FILES) {
			assert.equal(ready[`name ${file}`], "ready", `${file} by its name is ready`);
			assert.equal(ready[`path ${file}`], "ready", `${file} by its whole path is ready`);
			assert.equal(ready[`elsewhere ${file}`], "missing", `${file} in another folder is missing, by its file: address`);
			assert.equal(ready[`elsewhere by path ${file}`], "missing", `${file} in another folder is missing, by its whole path`);
		}

		await w.evaluate(`void ${FRAME}.contentWindow.postMessage("play", "*")`);
		const played = await tells<Media>(w, "media", "it.jumped > 0");
		saw("the video", { played: played.played, jumped: played.jumped });
		assert.ok(played.played > 0.2, `the video plays: it got to ${played.played}`);
		assert.ok(Math.abs(played.jumped - 2.5) < 0.1, `it jumps to 2.5 s, not ${played.jumped}`);

		// The test and Roam's server are one process.
		const held = monitorEventLoopDelay({ resolution: 5 });
		held.enable();
		await w.evaluate(`void ${FRAME}.contentWindow.postMessage("big", "*")`);
		const jumped = await tells<Media>(w, "media", "it.bigAt > 0", 15_000);
		held.disable();
		const stood = held.max / 1e6;
		saw("a video of 120 MB", { at: jumped.bigAt, ms: jumped.bigMs, serverHeldUp: stood });
		assert.ok(Math.abs(jumped.bigAt - 35) < 0.1, `it jumps to 35 s, not ${jumped.bigAt}`);
		assert.ok(jumped.bigMs <= 1000, `within 1 s, not ${jumped.bigMs} ms`);
		assert.ok(stood <= 100, `Roam's server is held up for at most 100 ms, not ${stood}`);
	});
});
