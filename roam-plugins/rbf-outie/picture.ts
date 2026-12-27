import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { SessionId } from "@earendil-works/pi-roam/v1";

/** The size and colours a chat's outie shows at. */
export type Sight = { readonly width: number; readonly height: number; readonly dark: boolean };

/** A chat's newest post, drawn again where nobody sees it: what cmux's own pane is to pane.py's questions. */
export type Picture = {
	readonly at: string;
	readonly since: number;
	/** "" once it has loaded, else why it didn't. */
	readonly failed: Promise<string>;
	ask(op: "eval" | "shot", more?: object): Promise<string>;
	see(sight: Sight): void;
	stay(): void;
	close(): void;
};

const IDLE = 30_000;
const UNSEEN: Sight = { width: 480, height: 800, dark: false };
const NOT_THERE = "the picture program isn't there";

function openPicture(program: string, at: string, sight: Sight, gone: () => void): Picture {
	const child = spawn(program, [], { stdio: ["pipe", "pipe", "ignore"] });
	const waiting = new Map<number, (said: { value?: unknown; error?: string }) => void>();
	let next = 0;
	let ended = false;
	let idle: NodeJS.Timeout | undefined;
	const close = () => {
		clearTimeout(idle);
		child.kill("SIGKILL");
	};
	const stay = () => {
		clearTimeout(idle);
		idle = setTimeout(close, IDLE);
	};
	const end = () => {
		ended = true;
		clearTimeout(idle);
		for (const tell of waiting.values()) tell({ error: NOT_THERE });
		waiting.clear();
		gone();
	};
	child.on("error", end).on("exit", end);
	// With too many files open the program gets no pipes, and `error` comes a moment later.
	const piped = child.stdin !== undefined;
	if (piped) {
		child.stdin.on("error", () => {});
		createInterface({ input: child.stdout.on("error", () => {}) }).on("line", (line) => {
			let said;
			try {
				said = JSON.parse(line);
			} catch {
				return; // Half a line: the program was ended in the middle of a picture, and `end` tells who waits.
			}
			waiting.get(said.id)?.(said);
			waiting.delete(said.id);
		});
	}
	const ask = (op: string, more: object = {}) =>
		new Promise<any>((done, fail) => {
			if (ended || !piped) return fail(new Error(NOT_THERE));
			const id = ++next;
			waiting.set(id, ({ value, error }) => (error === undefined ? done(value) : fail(new Error(error))));
			child.stdin.write(`${JSON.stringify({ id, op, ...more })}\n`);
		});
	stay();
	const failed = ask("open", { url: at, ...sight }).then(
		() => "",
		(error: Error) => error.message,
	);
	const see = (now: Sight) => void ask("look", now).catch(() => {});
	return { at, since: Date.now(), failed, ask, see, stay, close };
}

/** One picture program a chat, started when an agent first asks about its pane. */
export function pictures(program: () => string) {
	const open = new Map<SessionId, Picture>();
	const sights = new Map<SessionId, Sight>();
	/** Let go of it at once: it goes on for a moment, and a question asked then would get no answer. */
	const close = (session: SessionId) => {
		open.get(session)?.close();
		open.delete(session);
	};
	return {
		look(session: SessionId, at: string): Picture {
			const now = open.get(session);
			if (now?.at === at) {
				now.stay();
				return now;
			}
			close(session);
			const made: Picture = openPicture(program(), at, sights.get(session) ?? UNSEEN, () => {
				if (open.get(session) === made) open.delete(session);
			});
			open.set(session, made);
			return made;
		},
		saw: (session: SessionId, sight: Sight): void => {
			sights.set(session, sight);
			open.get(session)?.see(sight);
		},
		close,
		forget: (session: SessionId) => {
			close(session);
			sights.delete(session);
		},
		closeAll: () => {
			for (const session of [...open.keys()]) close(session);
		},
	};
}
