// Where a chat works, in his words: worked out from what git, jj and Roam say about its folder.

export type Tree = { readonly path: string; readonly name: string; /** "": none of its own. */ readonly branch: string };
export type Repo = {
	readonly kind: "repo";
	readonly repo: string;
	/** The top folder of the worktree the chat is in. */
	readonly top: string;
	/** The nearest branch its work is on top of, when it has none of its own. */
	readonly near: string;
	/** Git can say how many files changed here. */
	readonly counts: boolean;
	readonly trees: readonly Tree[];
};
/** What our server knows about a folder. `off`: its machine can't be reached. */
export type Place = { readonly kind: "none" | "gone" | "off" } | Repo;
/** A folder on a machine. */
export type Spot = { readonly machine: string; readonly folder: string };
/** A piece of the button's words. `drops`: the first to go on a narrow line. */
export type WhereWord = { readonly text: string; readonly drops?: true };

/** The main copy of a repo. Its folder's name is the repo's. */
export const MAIN = "main";
const RECENTS = 5;
const FOUND = 12;

const partsOf = (path: string) => path.split("/").filter(Boolean);
export const lastPart = (path: string): string => partsOf(path).at(-1) ?? "/";
export const parentOf = (path: string): string => `/${partsOf(path).slice(0, -1).join("/")}`;
/** The folder a folder is in, by name. "": it's at the very top. */
export const parentName = (path: string): string => partsOf(path).at(-2) ?? "";

/** A folder Roam made for one chat alone, and named by that chat's id. */
export const isScratch = (path: string): boolean => parentName(path) === "scratch" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(lastPart(path));

type Listed = { readonly path: string; readonly branch: string; readonly bare: boolean; readonly gone: boolean };

/** `git worktree list --porcelain`, as it says it. */
function listed(said: string): readonly Listed[] {
	return said.split(/\n\n+/).flatMap((block) => {
		const lines = block.split("\n");
		const after = (word: string) => lines.find((line) => line.startsWith(`${word} `))?.slice(word.length + 1);
		const path = after("worktree");
		const has = (word: string) => lines.some((line) => line === word || line.startsWith(`${word} `));
		return path === undefined ? [] : [{ path, branch: after("branch")?.replace(/^refs\/heads\//, "") ?? "", bare: has("bare"), gone: has("prunable") }];
	});
}

/** The disks here ignore case in names, and git keeps the case it was called with. */
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function repoName({ path, bare }: Listed): string {
	const name = bare ? lastPart(path).replace(/\.git$/, "") : lastPart(path);
	return name === "" || name.startsWith(".") ? lastPart(parentOf(path)) : name;
}

/** The repo that holds the folder `top`. `undefined`: git's list says nothing. */
export function repoOf(said: string, top: string, near: string, counts = true): Repo | undefined {
	const all = listed(said);
	const [first] = all;
	if (first === undefined) return undefined;
	// In a submodule git names a folder of its own as the first one.
	const copies = first.path.includes("/.git/modules/") ? [{ ...first, path: top }, ...all.slice(1)] : all;
	const trees = copies.flatMap(({ path, branch, bare, gone }, nth): readonly Tree[] => (bare || gone ? [] : [{ path, name: nth === 0 ? MAIN : lastPart(path), branch }]));
	const here = trees.some(({ path }) => same(path, top)) ? trees : [...trees, { path: top, name: lastPart(top), branch: "" }];
	const mainFirst = [...here].sort((a, b) => Number(b.path === copies[0]!.path) - Number(a.path === copies[0]!.path) || a.name.localeCompare(b.name, "en", { numeric: true }));
	return { kind: "repo", repo: repoName(copies[0]!), top, near, counts, trees: mainFirst };
}

/** The branch the work is on top of: the first one on the way down, from a line for each commit with its branches. Of several on one commit, the repo's own first one. */
export function nearest(said: string): string {
	const branches = said.split("\n").find((line) => line !== "")?.split(", ") ?? [];
	return branches.find((branch) => branch === "main" || branch === "master") ?? branches[0] ?? "";
}

export const treeOf = ({ trees, top }: Repo): Tree => trees.find(({ path }) => same(path, top))!;
const isMain = ({ trees }: Repo, { path, name }: Tree) => name === MAIN && trees[0]!.path === path;

/** Where the repo of a worktree that only jj knows has its main copy. `at`: the folder that holds `.jj`. `said`: the words in `.jj/repo`. */
export function jjMainCopy(at: string, said: string): string | undefined {
	const words = said.trim();
	if (words === "") return undefined;
	const path: string[] = [];
	for (const part of words.startsWith("/") ? words.split("/") : [...at.split("/"), ".jj", ...words.split("/")]) {
		if (part === "..") path.pop();
		else if (part !== "" && part !== ".") path.push(part);
	}
	return path.at(-1) === "repo" && path.at(-2) === ".jj" ? `/${path.slice(0, -2).join("/")}` : undefined;
}

/** What the button says. `folder`: none picked. `place`: nobody knows yet, or git has no answer. */
export function wordsOf(folder: string | undefined, place: Place | undefined, says: { readonly noFolder: string; readonly scratch: string }): readonly WhereWord[] {
	if (folder === undefined) return [{ text: says.noFolder }];
	if (isScratch(folder)) return [{ text: says.scratch }];
	if (place?.kind !== "repo") return [{ text: lastPart(folder) }];
	const tree = treeOf(place);
	return isMain(place, tree) ? [{ text: place.repo }] : [{ text: `${place.repo} · `, drops: true }, { text: tree.name }];
}

/** How many files a move leaves behind, as `Vcs.files` lists them: a whole new folder is one entry. */
export const changedFiles = ({ files, folders }: { readonly files: readonly unknown[]; readonly folders: readonly { readonly files: number }[] }): number => files.length + folders.reduce((sum, folder) => sum + folder.files, 0);

/** The last folders on each machine, the newest first. One more than are shown: the one he's in is among them. */
export function remember(spots: readonly Spot[], spot: Spot): readonly Spot[] {
	if (isScratch(spot.folder)) return spots;
	const rest = spots.filter(({ machine, folder }) => machine !== spot.machine || folder !== spot.folder);
	const kept = new Map<string, number>([[spot.machine, 1]]);
	return [
		spot,
		...rest.filter(({ machine }) => {
			const count = (kept.get(machine) ?? 0) + 1;
			kept.set(machine, count);
			return count <= RECENTS + 1;
		}),
	];
}

export const recentOn = (spots: readonly Spot[], machine: string, but?: string): readonly string[] => spots.filter((spot) => spot.machine === machine && spot.folder !== but).slice(0, RECENTS).map(({ folder }) => folder);

/** A path he types, and not a name: "/…" or "~/…". */
export function typedPath(query: string, home: string | undefined): { readonly folder: string; readonly start: string } | undefined {
	const whole = query === "~" || query.startsWith("~/") ? (home === undefined ? undefined : `${home}${query.slice(1)}`) : query;
	if (whole === undefined || !whole.startsWith("/")) return undefined;
	const cut = whole.lastIndexOf("/");
	return { folder: cut === 0 ? "/" : whole.slice(0, cut), start: whole.slice(cut + 1) };
}

/** What he sees for a name he types, each folder once: the ones he was in, the repo's neighbors, then the rest. */
export function found(query: string, recent: readonly string[], ...searched: readonly (readonly string[])[]): readonly string[] {
	const word = query.toLowerCase();
	const all = [...recent.filter((folder) => lastPart(folder).toLowerCase().includes(word)), ...searched.flat()];
	return [...new Set(all)].slice(0, FOUND);
}
