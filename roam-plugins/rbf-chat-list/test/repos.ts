// Made-up repos for the tests: a shop with worktrees, and every other kind of folder a chat can work in.
import { execFileSync } from "node:child_process";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";

const ME = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false", "-c", "protocol.file.allow=always"];
export const git = (cwd: string, ...args: readonly string[]) => execFileSync("git", [...ME, ...args], { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });

/** A repo with one file in it. */
export async function repoAt(folder: string): Promise<string> {
	await mkdir(folder, { recursive: true });
	await writeFile(join(folder, "readme.md"), "# Shop\n");
	git(folder, "init", "--quiet");
	git(folder, "add", ".");
	git(folder, "commit", "--quiet", "-m", "One");
	return folder;
}

export type Shop = Awaited<ReturnType<typeof shopIn>>;

/** `shop`, in its main copy and in worktrees beside it. */
export async function shopIn(home: string) {
	const shop = await repoAt(join(home, "src", "store"));
	const tree = (name: string, ...how: readonly string[]) => {
		const path = join(home, "trees", "store", name);
		git(shop, "worktree", "add", "--quiet", ...how, path);
		return path;
	};
	const [prices, cards] = [tree("euro-prices", "-b", "euro-prices_1"), tree("gift-cards", "--detach")];
	const web = join(prices, "web");
	await mkdir(web);
	const notes = join(home, "notes");
	await mkdir(notes);
	/** As jj 0.38 and older make one: nothing in it says git. */
	const onlyJj = join(home, "trees", "store", "new-logo");
	await mkdir(join(onlyJj, ".jj"), { recursive: true });
	await mkdir(join(shop, ".jj", "repo"), { recursive: true });
	await writeFile(join(onlyJj, ".jj", "repo"), relative(join(onlyJj, ".jj"), join(shop, ".jj", "repo")));
	return { home, shop, prices, cards, web, notes, onlyJj, gone: join(home, "trees", "store", "old-prices") };
}

/** A repo whose settings name a program wherever git would start one. Any of them writes `ran`. */
export async function trapIn(home: string): Promise<{ readonly folder: string; readonly ran: string }> {
	const folder = await repoAt(join(home, "trap"));
	const ran = join(home, "ran.txt");
	const program = join(home, "program.sh");
	await writeFile(program, `#!/bin/sh\necho "$0 $*" >> ${ran}\ncat\n`);
	await chmod(program, 0o755);
	await writeFile(join(folder, ".gitattributes"), "* filter=trap diff=trap\n");
	const hooks = join(folder, "hooks");
	await mkdir(hooks);
	for (const hook of ["post-index-change", "post-checkout", "reference-transaction"]) {
		await writeFile(join(hooks, hook), `#!/bin/sh\necho ${hook} >> ${ran}\n`);
		await chmod(join(hooks, hook), 0o755);
	}
	// A clone with parts missing fetches them from a source that is a program. The commit of `lost` is one of them.
	git(folder, "branch", "lost");
	git(folder, "checkout", "--quiet", "lost");
	git(folder, "commit", "--quiet", "--allow-empty", "-m", "Lost");
	const lost = git(folder, "rev-parse", "HEAD").trim();
	git(folder, "checkout", "--quiet", "--detach", "main");
	execFileSync("rm", ["-f", join(folder, ".git", "objects", lost.slice(0, 2), lost.slice(2))]);
	for (const [name, value] of [["core.fsmonitor", program], ["core.hooksPath", hooks], ["core.pager", program], ["log.showSignature", "true"], ["gpg.program", program], ["filter.trap.clean", program], ["filter.trap.smudge", program], ["diff.trap.textconv", program], ["core.repositoryformatversion", "1"], ["extensions.partialClone", "origin"], ["remote.origin.promisor", "true"], ["remote.origin.url", `ext::${program} fetch`], ["protocol.ext.allow", "always"]] as const) git(folder, "config", name, value);
	await writeFile(join(folder, "readme.md"), "# Changed\n");
	return { folder, ran };
}
