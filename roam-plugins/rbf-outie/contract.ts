import { arr, bool, int, method, nul, obj, plugin, queries, Server, SessionId, str, union } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";

export const outie = plugin("rbf.outie");

/** How many posts a chat keeps for the way back, and how many keys its pages may save. */
export const POSTS = 50;
export const KEYS = 20;

/**
 * What a chat's page follows: its newest post, and where this Roam serves it. `away`: the first port of the posts' own on another device, 0 while those are off.
 * `seen`: the last post you've seen on any device.
 */
export const Newest = outie.remote("newest", {
	version: 2,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		post: union([nul(), obj({ n: int(), src: str(), cleared: bool(), stuck: bool() })]),
		machine: union([nul(), MachineId]),
		name: str(),
		away: int(),
		seen: int(),
	},
	methods: { browse: method(obj({ at: str() })), saw: method(obj({ n: int() }), int()) },
});

/**
 * Once a second in the Mac app's engine, Roam's page says which posts it holds and whether you can see it. A post shares its thread there, so when one hangs,
 * this stops.
 */
export const Page = outie.remote("page", {
	version: 1,
	params: { page: str() },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: { alive: method(obj({ posts: arr(obj({ session: SessionId, n: int() })), seen: bool() })) },
});

/** `before`: the posts before it, the oldest first, as JSON. `stuck`: Roam's page stood still while it was open, and hasn't moved since. */
export const PostRow = obj({ n: int(), url: str(), before: str(), stuck: bool() });

export const SeenRow = obj({ n: int() });

/** Where each chat's posts are served, a port of its own: `place` answers `:<port>`, and `forget` ends it. */
export const Door = outie.local("door", {
	version: 1,
	params: {},
	members: { place: method(obj({ session: SessionId }), str()), forget: method(obj({ session: SessionId })), machine: union([nul(), MachineId]) },
});

export const Store = outie.local("store", {
	version: 1,
	params: {},
	members: {
		posts: queries(PostRow, { of: obj({ session: SessionId }) }),
		post: method(obj({ session: SessionId }), union([nul(), PostRow])),
		put: method(obj({ session: SessionId, url: str() }), PostRow),
		stuck: method(obj({ session: SessionId, n: int(), stuck: bool() })),
		seen: queries(SeenRow, { of: obj({ session: SessionId }) }),
		saw: method(obj({ session: SessionId, n: int() })),
		clicked: method(obj({ session: SessionId, key: str(), text: str() })),
		saved: method(obj({ session: SessionId }), str()),
		forget: method(obj({ session: SessionId })),
	},
});
