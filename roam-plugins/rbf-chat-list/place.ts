// Asks git, on the chat's machine, which repo and worktree a folder is in. Git runs in folders nobody has checked, so it
// runs as Roam's own git does (plugins/git/git-run.ts): no shell, nothing that the repo's settings name, and not for long.
import { type Context, type FacetHost, type FolderPath, type PiRoamPrincipal, reportError } from "@earendil-works/pi-roam/v1";
import { admitOwner, type ExecutionEnv, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { ChatPlace } from "./contract.ts";
import { jjMainCopy, nearest, parentOf, type Place, repoOf, treeOf } from "./place-rules.ts";

const GUARDS = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "core.pager=cat", "-c", "core.quotepath=off", "-c", "color.ui=false"] as const;
/** In English, so that a folder in no repo can be told from any other error. */
const ENV = { GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_PAGER: "cat", LC_ALL: "C" };
const SECONDS = 5;
const LONGEST = 1024 * 1024;
/** Not in a repo, in the folder of a bare one, or in `.git` itself. */
const NO_REPO = /not a git repository|must be run in a work tree/;

type Said = { readonly code: number; readonly out: string; readonly err: string };

async function git(env: ExecutionEnv, cwd: string, args: readonly string[], ctx: Context): Promise<Said> {
	const said = { stdout: "", stderr: "" };
	const result = await env.exec(
		["git", ...GUARDS, ...args],
		{
			cwd,
			timeout: SECONDS,
			env: ENV,
			onOutput: (text, _ctx, { stream }) => {
				if (said[stream].length < LONGEST) said[stream] += text;
			},
		},
		ctx,
	);
	if (!result.ok) throw result.error.code === "timeout" ? new Error(`git took longer than ${SECONDS} seconds`) : result.error;
	return { code: result.value.exitCode, out: said.stdout, err: said.stderr };
}

const LIST = ["worktree", "list", "--porcelain"] as const;
/** By history and not by date: a rebase gives a whole stack the same second. Merges come along without a branch, so it's more than one line. */
const NEAREST = ["log", "--topo-order", "--simplify-by-decoration", "--decorate-refs=refs/heads/", "--no-show-signature", "--no-notes", "--format=%D", "-n", "200", "HEAD", "--"] as const;

/** The main copy of a folder that only jj knows, and the worktree the folder is in. */
async function jjOf(env: ExecutionEnv, folder: string, ctx: Context): Promise<{ readonly main: string; readonly top: string } | undefined> {
	for (let top = folder; ; top = parentOf(top)) {
		const said = await env.readTextFile(`${top === "/" ? "" : top}/.jj/repo`, ctx);
		const main = said.ok ? jjMainCopy(top, said.value) : undefined;
		if (main !== undefined) return { main, top };
		if (said.ok || said.error.code !== "not_found" || top === "/") return undefined;
	}
}

/** Where `folder` is. A git that can't answer throws. */
async function placeOf(env: ExecutionEnv, folder: string, ctx: Context): Promise<Place> {
	// All at once: he waits for the slowest, and not for their sum.
	const asked = Promise.all([git(env, folder, ["rev-parse", "--show-toplevel"], ctx), git(env, folder, LIST, ctx), git(env, folder, NEAREST, ctx)]);
	asked.catch(() => {});
	const info = await env.fileInfo(folder, ctx);
	if (!info.ok && info.error.code === "not_found") return { kind: "gone" };
	const [top, list, near] = await asked;
	if (top.code !== 0) {
		if (!NO_REPO.test(top.err)) throw new Error(`git rev-parse: ${top.err.split("\n")[0]}`);
		const jj = await jjOf(env, folder, ctx);
		if (jj === undefined || !(await env.fileInfo(jj.main, ctx)).ok) return { kind: "none" };
		const others = await git(env, jj.main, LIST, ctx);
		return repoOf(others.out, jj.top, "", false) ?? { kind: "none" };
	}
	const at = top.out.replace(/\n$/, "");
	const repo = repoOf(list.out, at, "");
	if (repo === undefined) throw new Error(`git worktree list: ${list.err.split("\n")[0]}`);
	return treeOf(repo).branch !== "" ? repo : { ...repo, near: nearest(near.out) };
}

/** Each kind of failure on each machine, said once: he may point at a hundred chats. */
const told = new Set<string>();

export function servePlaces(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		ChatPlace,
		(_params, _principal, _admitted, self) => {
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			return {
				look: async ({ workspace, machine, folder }, ctx) => {
					const at = await reachMachine(things, keep.value, workspace, machine, ctx).catch(() => undefined);
					if (at === undefined) return { kind: "off" };
					try {
						const place = await placeOf(at.env, folder, ctx);
						return place.kind === "repo" ? { ...place, trees: [...place.trees] } : place;
					} catch (error) {
						ctx.abortSignal?.throwIfAborted();
						// Git's words end with a path of his, if they hold one.
						const why = (error instanceof Error ? error.message : String(error)).replace(/['"~/].*$/s, "…");
						if (!told.has(`${machine} ${why}`)) {
							told.add(`${machine} ${why}`);
							reportError("rbf.chat-list: git couldn't say where a chat works", new Error(why), ctx);
						}
						return { kind: "none" };
					}
				},
			};
		},
		// Its server reaches any machine for it, so nobody but the Pi's owner may ask.
		{ admit: admitOwner },
	);
}
