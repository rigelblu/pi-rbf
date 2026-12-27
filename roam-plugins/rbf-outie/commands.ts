import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { Picture } from "./picture.ts";

export type Answer = { readonly out: string; readonly err: string; readonly code: number; readonly png?: string };

type Post = { readonly url: string };
type Needs = {
	readonly newest: (session: SessionId) => Promise<Post | null>;
	readonly put: (session: SessionId, url: string) => Promise<void>;
	readonly look: (session: SessionId, url: string) => Promise<Picture>;
};

const ok = (out: unknown): Answer => ({ out: typeof out === "string" ? out : `${JSON.stringify(out)}\n`, err: "", code: 0 });
const no = (err: string): Answer => ({ out: "", err: `${err}\n`, code: 1 });
const pause = (ms: number) => new Promise<undefined>((done) => setTimeout(done, Math.max(0, ms), undefined));
const within = <T>(asked: Promise<T>, by: number) => Promise.race([asked, pause(by - Date.now())]);

const NO_PICTURE = "there's no picture of the outie";
const STUCK = `${NO_PICTURE}: the page is stuck`;
/** Say this and not the page's own error: that can hold a post's words, and an error that gets out of here ends up in Roam's log. */
const BROKE = `${NO_PICTURE}: the page broke the question`;
/** A board or an app fills in after its page has loaded. */
const FILLS_IN = 8000;
/** Keep it the same as `patience` in roam-cmux: whoever asked has gone by then. */
const PATIENCE = 40_000;

const ADDRESS = /^(?:(?:file|https?|about|data|javascript|mailto|tel|sms|s?ftp|ftps|ssh|wss?|cmux|cmux-figma|view-source):|[a-z][a-z\d+.-]*:\/\/)/i;

/** The page an agent wants to show, or what's wrong with it. Keep the rules the same as cmux RBF's `CLI/AgentPaneCLIRules.swift`. */
export async function pageOf(said: string, here: string): Promise<string | Answer> {
	const text = said.trim();
	const refused = `not a file, file://, https:// or http:// page: ${said}`;
	try {
		const to = ADDRESS.test(text) ? new URL(text) : pathToFileURL(resolve(here, text.replace(/^~(?=\/|$)/, homedir())));
		if (/^https?:$/.test(to.protocol)) {
			const figma = /^(www\.)?figma\.com$/.test(to.host);
			return figma ? no("a Figma address doesn't show in the outie: put the board in a page of your own (Figma's embed in an iframe) and show that page") : to.href;
		}
		const path = fileURLToPath(to);
		const file = await stat(path).catch(() => undefined);
		if (file === undefined && /^[^/:]+:\d+$/.test(text)) return no(`${refused.trimEnd()}; did you mean http://${text}?`);
		if (file === undefined) return no(`no such file: ${path}`);
		return file.isDirectory() ? no(`not a file: ${path}`) : to.href;
	} catch {
		return no(refused);
	}
}

/** Answers the commands that `pane.py` would run on cmux, in cmux's words, for the chat they run in. */
export function commands({ newest, put, look }: Needs) {
	const browser = async (session: SessionId, url: string, words: readonly string[]): Promise<Answer> => {
		const picture = await look(session, url);
		const ask = words[2];
		const after = (flag: string) => (words.includes(flag) ? words[words.indexOf(flag) + 1] : undefined);
		const asked = Number(after("--timeout-ms") ?? 5000);
		const until = Date.now() + (Number.isFinite(asked) ? Math.min(asked, PATIENCE) : 5000);

		// Hold the answer for a moment, so a waiting agent starts this command a few times and not fifty.
		if (ask === "url") return ok((await Promise.race([picture.failed, pause(900)])) === "" ? `${url}\n` : "\n");

		const failed = (await within(picture.failed, ask === "wait" ? until : Date.now() + 15_000)) ?? "it's still loading";
		if (failed !== "") return no(`${NO_PICTURE}: ${failed}`);
		if (ask === "wait") {
			const wanted = after("--function");
			if (wanted === undefined) return ok("{}\n");
			// Swap in the file's address: pane.py compares `location.href` with it, and the page is served at another.
			const code = wanted.replaceAll("location.href", JSON.stringify(url));
			while ((await within(picture.ask("eval", { code }).catch(() => "false"), until)) !== "true") {
				if (Date.now() > until) return no("timed out");
				await pause(40);
			}
			return ok("{}\n");
		}
		if (ask === "eval") {
			const said = picture.ask("eval", { code: words[3] }).then((value) => ok({ value: JSON.parse(value) }));
			return (await within(said.catch(() => no(BROKE)), Date.now() + 5000)) ?? no(STUCK);
		}
		if (ask === "screenshot") {
			await pause(picture.since + FILLS_IN - Date.now());
			const shot = picture.ask("shot").then((png) => ({ ...ok(""), png }));
			return (await within(shot.catch(() => no(BROKE)), Date.now() + 5000)) ?? no(STUCK);
		}
		return no(`Pi Roam can't do this: ${words.join(" ")}`);
	};

	return async (session: SessionId, words: readonly string[], here: string): Promise<Answer> => {
		// Give ids in capitals: pane.py's `TERMINAL_ID` reads only 0-9, A-F and -.
		const me = session.toUpperCase();
		const ids = { workspace_id: me, owner_surface_id: me, surface_id: me, pane_id: me };
		const post = await newest(session);
		const [first, second] = words;
		switch (first === "agent-pane" ? `agent-pane ${second}` : first) {
			case "whoami":
				return ok(me);
			case "--version":
				return ok("Pi Roam, by rbf.outie\n");
			case "identify":
				return ok({ caller: ids });
			case "tree":
				return ok({ windows: [{ workspaces: [{ id: me, panes: [me] }] }] });
			case "list-pane-surfaces":
				// Start the picture here: `check` asks this first, then waits.
				if (post !== null) void look(session, post.url).catch(() => {});
				return ok({ surfaces: post === null ? [] : [{ id: me }] });
			case "agent-pane --help":
				return ok("agent-pane show <url>\nagent-pane clear\nagent-pane list\n");
			case "agent-pane list":
				return ok({ agent_panes: post === null ? [] : [{ ...ids, url: post.url }] });
			case "agent-pane clear":
				return no("this chat has no outie to clear");
			case "agent-pane show": {
				const url = await pageOf(words[2] ?? "", here);
				if (typeof url !== "string") return url;
				await put(session, url);
				return ok({ ...ids, action: post === null ? "opened" : "navigated" });
			}
			case "browser":
				if (post !== null) return browser(session, post.url, words);
		}
		return no(`Pi Roam can't do this: ${words.join(" ")}`);
	};
}
