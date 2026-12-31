import { bool, eq, type FacetHost, int, type PiRoamPrincipal, query, SessionId, str } from "@earendil-works/pi-roam/v1";
import { KEYS, outie, POSTS, Store } from "./contract.ts";

const Posts = outie.table("posts", {
	version: 1,
	columns: { session: SessionId, n: int(), url: str(), before: str(), stuck: bool() },
	key: ["session"],
});
/** The last post of a chat that you've seen, on any device. A table of its own: with a new shape for `posts`, the version before this one couldn't post any more. */
const Seen = outie.table("seen", { version: 1, columns: { session: SessionId, n: int() }, key: ["session"] });
const Clicks = outie.table("clicks", {
	version: 1,
	columns: { session: SessionId, key: str(), text: str() },
	key: ["session", "key"],
});

/** What a chat's pages save, at most three times a second. A page can save thousands of times: the first is written at once, and of those right after it the last for each key. */
export function savedInTurn(write: (session: SessionId, key: string, text: string) => Promise<unknown>, report: (error: unknown) => void) {
	type Turn = { waits: Map<string, string>; next?: NodeJS.Timeout };
	const turns = new Map<SessionId, Turn>();
	let closed = false;
	return {
		save: async (session: SessionId, key: string, text: string): Promise<void> => {
			if (closed) return;
			const now = turns.get(session);
			if (now !== undefined) {
				if (now.waits.size < KEYS || now.waits.has(key)) now.waits.set(key, text);
				return;
			}
			const turn: Turn = { waits: new Map([[key, text]]) };
			turns.set(session, turn);
			const go = async () => {
				const { waits } = turn;
				if (waits.size === 0) return void turns.delete(session);
				turn.waits = new Map();
				try {
					for (const [each, last] of waits) {
						if (closed) return;
						await write(session, each, last);
					}
				} finally {
					// Only now, so a slow turn can't write an older value over a newer one.
					if (!closed) turn.next = setTimeout(() => void go().catch(report), 300);
				}
			};
			await go();
		},
		close: () => {
			closed = true;
			for (const { next } of turns.values()) clearTimeout(next);
		},
	};
}

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Store, (_params, self) => {
		const posts = self.table(Posts);
		const clicks = self.table(Clicks);
		const seen = self.table(Seen);
		const clicksOf = (session: SessionId) => query(Clicks).where((row) => eq(row.session, session));
		return {
			posts: self.queries(
				posts,
				{ reads: ["n", "url", "before", "stuck"], map: ({ n, url, before, stuck }) => ({ n, url, before, stuck }) },
				{ of: ({ session }: { session: SessionId }) => query(Posts).where((row) => eq(row.session, session)) },
			),
			post: ({ session }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(posts, { session });
					return row === undefined ? null : { n: row.n, url: row.url, before: row.before, stuck: row.stuck };
				}, ctx),
			put: ({ session, url }, ctx) =>
				self.tx(async (tx) => {
					const was = await tx.get(posts, { session });
					const before = was === undefined ? [] : [...JSON.parse(was.before), was.url].slice(1 - POSTS);
					const now = { n: (was?.n ?? 0) + 1, url, before: JSON.stringify(before), stuck: false };
					tx.put(posts, { session, ...now });
					return now;
				}, ctx),
			stuck: ({ session, n, stuck }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(posts, { session });
					if (row?.n === n && row.stuck !== stuck) tx.put(posts, { ...row, session, stuck });
					return null;
				}, ctx),
			seen: self.queries(seen, { reads: ["n"], map: ({ n }) => ({ n }) }, { of: ({ session }: { session: SessionId }) => query(Seen).where((row) => eq(row.session, session)) }),
			// It only rises, and never past the newest: a device that's behind can't make a post new again.
			saw: ({ session, n }, ctx) =>
				self.tx(async (tx) => {
					const newest = (await tx.get(posts, { session }))?.n ?? 0;
					const was = (await tx.get(seen, { session }))?.n ?? 0;
					if (n > was && n <= newest) tx.put(seen, { session, n });
					return null;
				}, ctx),
			clicked: ({ session, key, text }, ctx) =>
				self.tx(async (tx) => {
					const keys = new Set([key]);
					for await (const row of tx.rows(clicks, clicksOf(session))) keys.add(row.key);
					if (keys.size <= KEYS && (await tx.get(posts, { session })) !== undefined) tx.put(clicks, { session, key, text });
					return null;
				}, ctx),
			saved: ({ session }, ctx) =>
				self.tx(async (tx) => {
					const saved: [string, string][] = [];
					for await (const { key, text } of tx.rows(clicks, clicksOf(session))) saved.push([key, text]);
					return JSON.stringify(saved);
				}, ctx),
			forget: ({ session }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(posts, { session });
					tx.delete(seen, { session });
					tx.deleteWhere(clicks, (row) => eq(row.session, session));
					return null;
				}, ctx),
		};
	});
}
