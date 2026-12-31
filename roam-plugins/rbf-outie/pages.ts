import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { open, readFile, realpath, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, request, type Server, type ServerResponse } from "node:http";
import { type AddressInfo, createServer as createTwin, type Server as Listener } from "node:net";
import { basename, extname, join, sep } from "node:path";
import { type Duplex, pipeline } from "node:stream";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createGzip, gzip } from "node:zlib";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { FIRST, LISTEN, MANY, type On, PICTURES, ROAM, SCHEME } from "./devices.ts";
import { inner, inside, SAVED, sized } from "./inside.ts";
import type { Sight } from "./picture.ts";

const HTML = "text/html; charset=utf-8";
const TEXT = "text/plain; charset=utf-8";
const SCRIPT = "text/javascript; charset=utf-8";
const PDF = "application/pdf";
const TYPES: Readonly<Record<string, string>> = {
	".html": HTML, ".htm": HTML, ".js": SCRIPT, ".mjs": SCRIPT, ".css": "text/css; charset=utf-8", ".txt": TEXT, ".json": "application/json", ".pdf": PDF,
	".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".heic": "image/heic",
	".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
	".m4a": "audio/mp4", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".aac": "audio/aac", ".aiff": "audio/aiff", ".flac": "audio/flac", ".ogg": "audio/ogg", ".opus": "audio/ogg",
	".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf",
};

const SHOWN = new Set(["document", "iframe", "script", "style", "image", "font", "audio", "video"]);
const SEEN = new Set(["image", "audio", "video"]);
const NESTED = new Set(["object", "embed"]);
const SITE = "!site";
/** The largest page to read whole, which only a page needs: its text is changed on the way. */
const LARGEST = 50_000_000;

/** Letters of cookies that no app leaves by itself. */
const MUCH = 8000;
const SANDBOX = "sandbox allow-scripts allow-forms allow-modals allow-downloads";
const LOOPBACK = ["localhost", "127.0.0.1"];
/** Roam's page has one of this Mac's two names for itself, the outie the other: two origins, so neither can read the other. `web.tsx` picks by the same rule. */
const otherName = (name: string) => (name === "localhost" ? "127.0.0.1" : "localhost");

/**
 * The addresses around a request: its own, the one of Roam's page, which alone may show a post, and the one that a post's pictures come from. On this Mac the
 * two names make them strangers to each other. On another device their ports do. `apps`: where the owner's apps are. On another device this Mac's names mean that
 * device, so there are none.
 */
type Way = { readonly own: string; readonly above: string; readonly pictures: string; readonly apps: string };
const near = (name: string, port: string): Way => ({ own: `http://${name}:${port}`, above: `http://${otherName(name)}:*`, pictures: `http://${otherName(name)}:${port}`, apps: LOOPBACK.map((each) => `http://${each}:*`).join(" ") });
const far = ({ host }: On, port: string): Way => ({ own: `${SCHEME}://${host}:${port}`, above: `${SCHEME}://${host}:${ROAM}`, pictures: `${SCHEME}://${host}:${PICTURES}`, apps: "" });
const isPosts = (port: number) => port >= FIRST && port < FIRST + MANY;
/** Whether Roam's page asked for a post. The browser says so, and no page can change what it says. */
const isAbove = (referer: string | undefined, { host }: On) => referer === `${SCHEME}://${host}:${ROAM}/`;
/** What's sent packed to another device: the link there can be slow. */
const PACKED = /^(?:text\/|application\/json|image\/svg)/;
const isPacked = (req: IncomingMessage, type: string) => PACKED.test(type) && /\bgzip\b/.test(String(req.headers["accept-encoding"]));
/** An app on this Mac. On another device its address means that device. */
const APP = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?:[:/?#]|$)/i;

/**
 * What a page may load from the web, each only as what it's for, by the browser's own name: `img` for a picture, `script` for a script. A domain goes on this list on
 * the owner's word. Figma's first address sends a board on to its second.
 */
const FROM_WEB = { frame: "https://embed.figma.com https://www.figma.com", style: "https://fonts.googleapis.com", font: "https://fonts.gstatic.com" };
/**
 * Everything else is kept from a page. `own`: the addresses its own files come from. `apps`: where the owner's apps are, which a page may show in a frame and not
 * ask anything of.
 */
const allowed = (own: string, apps: string): string => {
	const always = `${own} data: blob: 'unsafe-inline' 'unsafe-eval'`;
	const more = Object.entries({ ...FROM_WEB, frame: `${apps} ${FROM_WEB.frame}`.trim() }).map(([kind, sites]) => `${kind}-src ${always} ${sites}`);
	return [`default-src ${always}`, ...more, `form-action ${own}`].join("; ");
};

/** The outie's own few words, in the look of pane.py's "Nothing to answer right now" page. */
const quiet = (words: string) =>
	`<!doctype html><meta name="color-scheme" content="light dark"><style>html,body{height:100%;margin:0;background:light-dark(#fff,#1e1e1e)}body{display:flex;align-items:center;justify-content:center;text-align:center;font:13px system-ui;color:color-mix(in srgb,CanvasText 64%,transparent)}p{padding:24px}a{color:light-dark(#0d47a1,#bbdefb)}</style><p>${words}</p>`;

/** A web address posted as it is: an app on this Mac fills the outie, a website gets a link, since most refuse to be framed. */
const sitePage = (url: string) => {
	const { href, hostname } = new URL(url);
	const safe = href.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
	return LOOPBACK.includes(hostname)
		? `<!doctype html><style>html,body,iframe{margin:0;width:100%;height:100%;border:0}</style><iframe src="${safe}"></iframe>`
		: quiet(`<a href="${safe}" target="_blank" rel="noopener">Open ${hostname} in your browser</a>`);
};

const picturePage = (name: string) =>
	`<!doctype html><body style="margin:0;text-align:center"><img style="max-width:100%;max-height:100vh" src="${encodeURIComponent(name)}">`;

const ONLY_THERE = quiet("This app runs on the agent's Mac and shows only there").replaceAll("&", "&amp;").replaceAll('"', "&quot;");
/** A text by itself, on another device: only a page can say that it's there. */
const textPage = (path: string) =>
	`<!doctype html><style>html,body,iframe{margin:0;width:100%;height:100%;border:0}</style><iframe src="${path.split("/").map(encodeURIComponent).join("/")}"></iframe>`;

/** What a browser shows for a sound or a video by itself, as a page. */
const playerPage = (name: string, kind: string) =>
	`<!doctype html><body style="margin:0;height:100vh;display:grid;place-items:center;background:#000"><${kind} controls autoplay style="max-width:100%;max-height:100vh" src="${encodeURIComponent(name)}"></${kind}>`;

const plain = (path: string) => {
	try {
		return decodeURIComponent(path);
	} catch {
		return path;
	}
};

export async function bodyOf(req: IncomingMessage): Promise<any> {
	let text = "";
	req.setEncoding("utf8");
	for await (const chunk of req) {
		text += chunk;
		if (text.length > 1_000_000) throw new Error("too long");
	}
	return JSON.parse(text);
}

/** The port once the server is up. End it by `signal`: a server that's closed as it starts tells neither that it's up nor that it failed. */
async function starts(server: Listener, port: number, at: string, signal: AbortSignal): Promise<number> {
	signal.throwIfAborted();
	server.listen(port, at);
	await once(server, "listening", { signal });
	signal.throwIfAborted();
	return (server.address() as AddressInfo).port;
}

/**
 * Takes a port at both addresses that `localhost` means, `127.0.0.1` and `::1`. A browser asks at `::1` first, and another program may have the same number there: it
 * would answer in the outie's place. `close` ends both, also while they start.
 */
export function listen(server: Server): { readonly port: Promise<string>; readonly close: () => void } {
	const ending = new AbortController();
	const { signal } = ending;
	// Leave a listener for errors on each: one can come later, as with too many open files, and an error that nothing hears ends Roam's server.
	const twin = createTwin((line) => server.emit("connection", line)).on("error", () => {});
	server.on("error", () => {});
	const close = () => {
		ending.abort();
		twin.close();
		server.close();
		server.closeAllConnections();
	};
	const start = async (): Promise<string> => {
		for (let tries = 1; ; tries++) {
			const port = await starts(server, 0, "127.0.0.1", signal);
			const failed = await starts(twin, port, "::1", signal).then(() => undefined, (error: NodeJS.ErrnoException) => error);
			signal.throwIfAborted();
			// A Mac without `::1`: there `localhost` is only the one.
			if (failed === undefined || failed.code === "EADDRNOTAVAIL" || failed.code === "EAFNOSUPPORT") return `:${port}`;
			if (failed.code !== "EADDRINUSE" || tries === 10) throw failed;
			await new Promise((free) => server.close(free));
			signal.throwIfAborted();
		}
	};
	const port = start();
	port.catch(close);
	return { port, close };
}

const missing = () => Object.assign(new Error("no such file"), { code: "ENOENT" });
/** What the disk says of a name that no file can have, too. */
const MISSING = new Set(["ENOENT", "ENOTDIR", "ENAMETOOLONG", "ELOOP", "ERR_INVALID_ARG_VALUE"]);

/** What `extname` gives for a name without an ending. One that starts with a digit counts too: for `pi-83.4-board` it gives `.4-board`. */
const NO_ENDING = /^\.?(?:\d.*)?$/;
const PAGE_START = /^\s*<(?:!doctype\s+html|html)[\s>]/i;
/** An agent may save its page without `.html`. */
async function startsAsPage(path: string): Promise<boolean> {
	const file = await open(path);
	try {
		const { buffer, bytesRead } = await file.read(Buffer.alloc(512), 0, 512, 0);
		return PAGE_START.test(buffer.toString("utf8", 0, bytesRead));
	} finally {
		await file.close();
	}
}

/** The part of a file that a `Range` asks for, both ends included, or undefined when it lies past the file's end. */
function pieceOf(range: string | undefined, size: number): { from: number; to: number; whole: boolean } | undefined {
	const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(range ?? "") ?? [];
	if (!first && !last) return { from: 0, to: size - 1, whole: true };
	const from = first ? Number(first) : Math.max(0, size - Number(last));
	const to = first && last ? Math.min(Number(last), size - 1) : size - 1;
	return from > to ? undefined : { from, to, whole: false };
}

/**
 * Turns the file names a page shows into addresses here. And a `<link>` that only gets the browser ready for a domain into one that does nothing, since that reaches
 * a domain whether it's on the list or not. `folders` is where the post lies, as its address has it and as the disk has it. `beneath`: the folder in there that this
 * page is in, when a link led to it. `away`: it's for another device.
 */
function readdressed(text: string, root: string, folders: readonly string[], within: boolean, beneath: string, away: boolean): string {
	const nested = `${root}!in/`;
	const base = within ? nested : root;
	const here = (to: string, base: string) => {
		const path = to.replace(/^file:\/\/(?:localhost)?(?=\/)/i, "");
		const folder = folders.find((each) => path.startsWith(each));
		return folder === undefined ? path : base + path.slice(folder.length);
	};
	const TAGS = /<(img|image|video|audio|source|script|link|iframe|object|embed)\b(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^"'>]+)*(?:>|$)/gi;
	const ATTRIBUTES = /(?<=[\s"'/])(([\w:-]+)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
	const URLS = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s"'()]+))\s*\)/gi;
	return text
		.replace(TAGS, (tag: string, kind: string) =>
			tag.replace(ATTRIBUTES, (all, head, name, double, single, bare) => {
				if (/^rel$/i.test(name) && /^link$/i.test(kind)) return all.replace(/\b(?:preconnect|dns-prefetch|prerender)\b/gi, "no-$&");
				if (!/^(?:src|poster|href|xlink:href|data)$/i.test(name)) return all;
				const to = String(double ?? single ?? bare).trim();
				const quote = single === undefined ? '"' : "'";
				const frame = /^(?:iframe|object|embed)$/i.test(kind);
				if (away && /^iframe$/i.test(kind) && APP.test(to)) return ` srcdoc="${ONLY_THERE}"`;
				// Send a page inside a post to `!in/`, where it has no address of its own: it shows, and the post can't read it.
				const beside = frame && !within && to !== "" && !/^(?:[a-z][\w+.-]*:|\/|#)/i.test(to);
				const at = beside ? nested + beneath + to : here(to, frame ? nested : base);
				return at === to ? all : `${head}${quote}${at}${quote}`;
			}),
		)
		.replace(URLS, (all, double, single, bare) => {
			const to = double ?? single ?? bare;
			return all.replace(to, () => here(to, base));
		});
}

/** Where a chat's posts are served, and back. */
export function addresses() {
	const secret = randomBytes(18);
	/** The chat, and the folder or the web address that its posts came from, by the key in their address. A page can read its own address, so a web address isn't in it. */
	const cameFrom = new Map<string, { readonly session: SessionId; readonly place: string }>();
	const keyOf = (session: SessionId, from: string) => createHmac("sha256", secret).update(`${session} ${from}`).digest("base64url").slice(0, 24);
	const from = (session: SessionId, key: string): string | undefined => {
		const came = cameFrom.get(key);
		return came?.session === session ? came.place : undefined;
	};
	return {
		from,
		/** The chat that a key is for. On another device only the key says it: all posts come to one server there. */
		chatOf: (key: string): SessionId | undefined => cameFrom.get(key)?.session,
		/** A short mark of a chat, which says nothing about it. */
		markOf: (session: SessionId): string => keyOf(session, "mark").slice(0, 8),
		/** A deleted chat's keys open nothing any more. */
		forget: (session: SessionId): void => {
			for (const [key, came] of cameFrom) if (came.session === session) cameFrom.delete(key);
		},
		of: (base: string, session: SessionId, url: string): string => {
			const { protocol, search, hash } = new URL(url);
			const file = protocol === "file:";
			const place = file ? new URL(".", url).href : url;
			const key = keyOf(session, place);
			cameFrom.set(key, { session, place });
			return `${base}/${key}/${file ? encodeURIComponent(basename(fileURLToPath(url))) + search + hash : SITE}`;
		},
		/** The file or the web address behind an address here. Only one of this chat's posts, or a page beside one, has any. */
		source: (session: SessionId, at: string): string | undefined => {
			if (!URL.canParse(at, "http://x")) return undefined;
			const { pathname, search, hash } = new URL(at, "http://x");
			const [, key = "", ...file] = pathname.split("/");
			const place = from(session, key);
			return place?.startsWith("file:") ? place + file.join("/") + search + hash : place;
		},
	};
}

type Post = { readonly n: number; readonly url: string; readonly before: string };
type Needs = {
	readonly at: ReturnType<typeof addresses>;
	readonly newest: (session: SessionId) => Promise<Post | null>;
	readonly saved: (session: SessionId) => Promise<string>;
	readonly save: (session: SessionId, key: string, text: string) => Promise<void>;
	readonly saw: (session: SessionId, sight: Sight) => void;
	readonly report: (error: unknown) => void;
};

/** One small web server for each chat that has a post. Its own port makes a chat's posts a web origin of their own: two chats side by side can't read each other. */
export function postServer({ at, newest, saved, save, saw, report }: Needs) {
	const servers = new Map<SessionId, ReturnType<typeof listen>>();

	const place = (session: SessionId): Promise<string> => {
		const now = servers.get(session);
		if (now !== undefined) return now.port;
		// Catch here what `hand` lets through: an error that nothing catches ends Roam's server, and with it every chat.
		const server = createServer((req, res) =>
			void hand(session, req, res).catch((error) => {
				report(error);
				res.destroy();
			}),
		);
		const made = listen(server);
		servers.set(session, made);
		made.port.catch(() => void (servers.get(session) === made && servers.delete(session)));
		return made.port;
	};

	/** The chat's last 50 posts in order, each as [its number in the chat, its address], the same one twice in a row once. */
	const wayBack = async (session: SessionId): Promise<string> => {
		const post = await newest(session);
		const all: string[] = post === null ? [] : [...JSON.parse(post.before), post.url];
		const posts = all.map((url, i) => {
			const { pathname, search, hash } = new URL(at.of("", session, url), "http://x");
			return [(post?.n ?? 0) - all.length + 1 + i, pathname + search + hash] as const;
		});
		return JSON.stringify(posts.filter(([, each], i) => each !== posts[i + 1]?.[1]));
	};

	const pageOf = async (session: SessionId, root: string, text: string, folders: readonly string[], within: boolean, beneath: string, away: boolean): Promise<string> => {
		const shown = readdressed(text, root, folders, within, beneath, away);
		const first = within ? inner : inside(root, await saved(session), await wayBack(session), away ? at.markOf(session) : undefined);
		const doctype = /^\s*<!doctype[^>]*>/i.exec(shown)?.[0] ?? "";
		return doctype + first + shown.slice(doctype.length);
	};

	/** What a page saves, or says of its size. */
	const take = async (session: SessionId, what: string, req: IncomingMessage): Promise<number> => {
		if (what !== "!clicks" && what !== "!sight") return 404;
		if (req.headers["sec-fetch-site"] !== "same-origin") return 403;
		const said = await bodyOf(req).catch(() => null);
		if (what === "!clicks") {
			const [key, text] = Array.isArray(said) ? said : [];
			if (typeof key !== "string" || typeof text !== "string" || !SAVED.test(key) || key.length > 200 || text.length > 100_000) return 400;
			await save(session, key, text);
		} else {
			if (![said?.width, said?.height].every((each) => Number.isInteger(each) && each >= 200 && each <= 4000)) return 400;
			saw(session, { width: said.width, height: said.height, dark: said.dark === true });
		}
		return 204;
	};

	/** Hands a chat's page one of its posts, or what a post shows. `on`: the page is on another device. */
	const hand = async (session: SessionId, req: IncomingMessage, res: ServerResponse, on?: On): Promise<void> => {
		const [name = "", port = ""] = (req.headers.host ?? "").split(":");
		const way = on === undefined ? near(name, port) : far(on, port);
		const away = on !== undefined;
		let root = "";
		let within = false;
		const head = (type: string) => ({
			"content-type": type,
			"cache-control": "no-store",
			"referrer-policy": "no-referrer",
			"x-content-type-options": "nosniff",
			"cross-origin-opener-policy": "same-origin",
			"content-security-policy": [
				within ? `${SANDBOX}; frame-ancestors ${way.own} ${way.above}` : `frame-ancestors ${way.above}`,
				allowed(`${way.own} ${way.pictures}`, way.apps),
			].join("; "),
		});
		const send = (status: number, type = "text/plain", body: string | Buffer = "") => void res.writeHead(status, head(type)).end(body);
		const page = async (text: string, folders: readonly string[] = [], beneath = "") => pageOf(session, root, text, folders, within, beneath, away);
		const PACK = { "content-encoding": "gzip", vary: "accept-encoding" };
		try {
			const pictures = away && Number(port) === PICTURES;
			if (away ? name !== on.host || !(pictures || isPosts(Number(port))) : !LOOPBACK.includes(name) || port !== `${req.socket.localPort}`) return send(404);
			const { pathname } = new URL(req.url ?? "", "http://x");
			const [, key = "", ...rest] = plain(pathname).split("/");
			const from = at.from(session, key);
			if (from === undefined) return send(404);
			root = `/${key}/`;
			within = rest[0] === "!in";
			const what = rest.slice(within ? 1 : 0).join("/");
			const dest = String(req.headers["sec-fetch-dest"]);
			// The pictures' address hands out nothing that could run there.
			if (pictures && (req.method !== "GET" || !SEEN.has(dest))) return send(404);
			if (req.method === "POST") return send(await take(session, what, req));

			const site = req.headers["sec-fetch-site"];
			if (dest === "document" && (away || site !== "none")) return send(403, HTML, quiet("This page shows beside its chat, in Pi Roam"));
			if (req.method !== "GET" || !(SHOWN.has(dest) || (within && NESTED.has(dest)))) return send(403);
			// A chat's key is good at all of the posts' ports there, and a post can move itself: at its neighbour's it could read that one.
			if (away && dest === "iframe" && !within && site !== "same-origin" && !isAbove(req.headers.referer, on)) return send(403);
			if (SEEN.has(dest) && site === "same-origin") {
				res.setHeader("location", `${way.pictures}${req.url}`);
				return send(307);
			}
			if (what === "!size") return send(200, SCRIPT, sized(root));
			if (!from.startsWith("file:")) return what === SITE ? send(200, HTML, await page(sitePage(from))) : send(404);

			// Never wait for a file with a call that ends in `Sync`: all chats share this process, and a file in a cloud folder can take long to come.
			const folder = await realpath(fileURLToPath(from));
			const file = join(folder, what);
			const path = file.startsWith(folder + sep) ? await realpath(file) : "";
			if (!path.startsWith(folder + sep)) throw missing();
			const about = await stat(path);
			if (!about.isFile()) throw missing();
			const alone = dest === "document" || dest === "iframe" || NESTED.has(dest);
			const ending = extname(path).toLowerCase();
			const unnamed = async () => (NO_ENDING.test(ending) && (await startsAsPage(path)) ? HTML : TEXT);
			const type = TYPES[ending] ?? (alone ? await unnamed() : "application/octet-stream");
			const { size } = about;
			if (type === HTML) {
				if (size > LARGEST) throw new Error(`a page of ${size} bytes`);
				const beneath = pathname.slice(root.length, pathname.lastIndexOf("/") + 1).replaceAll("'", "%27");
				const text = await page(await readFile(path, "utf8"), [new URL(from).pathname, folder + sep], beneath);
				if (!away || !isPacked(req, type)) return send(200, HTML, text);
				const packed = await promisify(gzip)(text);
				res.writeHead(200, { ...head(HTML), ...PACK }).end(packed);
				return;
			}
			if (alone && type === PDF) return send(200, HTML, await page(quiet(`A PDF doesn't show here. ${away ? "It opens on the agent's Mac" : "⌥⇧O opens this page in your browser"}`)));
			if (alone && !within && type.startsWith("image/")) return send(200, HTML, await page(picturePage(basename(what))));
			const [plays] = /^(?:video|audio)(?=\/)/.exec(type) ?? [];
			if (alone && plays !== undefined) return send(200, HTML, await page(playerPage(basename(what), plays)));
			if (alone && !within && away) return send(200, HTML, await page(textPage(what)));
			if (within && dest === "font") res.setHeader("access-control-allow-origin", "null");
			if (size === 0) return send(200, type);

			const piece = pieceOf(req.headers.range, size);
			if (piece === undefined) {
				res.setHeader("content-range", `bytes */${size}`);
				return send(416);
			}
			const { from: start, to: end, whole } = piece;
			// The browser may have hung up while this waited for the file.
			if (res.destroyed) return;
			if (away && whole && isPacked(req, type)) {
				res.writeHead(200, { ...head(type), ...PACK });
				pipeline(createReadStream(path), createGzip(), res, () => {});
				return;
			}
			res.writeHead(whole ? 200 : 206, {
				...head(type),
				"accept-ranges": "bytes",
				"content-length": end - start + 1,
				...(whole ? {} : { "content-range": `bytes ${start}-${end}/${size}` }),
			});
			// Ignore the error: a browser cuts a file short when you go on.
			pipeline(createReadStream(path, { start, end }), res, () => {});
		} catch (error) {
			const { code } = error as NodeJS.ErrnoException;
			const gone = code !== undefined && MISSING.has(code);
			const words = quiet(gone ? `This page's file isn't on ${away ? "the agent's" : "this"} Mac now` : "Your outie couldn't show this page");
			// Leave out the disk's own words: they hold the name, and a post picks it.
			if (!gone) report(code === undefined ? error : new Error(`a page's file: ${code}`));
			// Send it as a post like any other, so two fingers still lead back to the one before.
			send(gone ? 404 : 500, HTML, await page(words).catch(() => words));
		}
	};

	/**
	 * Hands a request on to Roam itself, without its cookies. A post's script can leave some for this Mac's name, and the browser sends them to every port of it:
	 * enough of them and Roam refuses the browser for good. Roam sets none.
	 */
	const lead = ({ url, method, headers: { cookie: _, ...headers } }: IncomingMessage, { roam }: On) => request({ host: "127.0.0.1", port: roam, path: url, method, headers });
	/** The network's own word for who asks. It takes this name off anything that a device sends itself. */
	const isOwn = ({ headers }: IncomingMessage, now: On | null): now is On => now !== null && headers["tailscale-user-login"] === now.owner;
	/** The one server that other devices reach, by way of your private network. It's open only while they're on. */
	let on: On | null = null;
	let over = false;
	let busy = false;
	let told = false;
	// A post's script can leave cookies for this Mac's name, and the browser sends them along to every port. Take them in, or Node refuses the request.
	// No limit on how long a request takes: Node's five minutes would cut off a large file from a phone.
	const afar = createServer({ maxHeaderSize: 4 * 1024 * 1024, requestTimeout: 0 }, (req, res) => {
		const refuse = (status: number) => void res.writeHead(status, { "cache-control": "no-store" }).end();
		if (!isOwn(req, on)) return refuse(403);
		if (req.headers.host === `${on.host}:${ROAM}`) {
			const asked = lead(req, on).on("response", (answer) => {
				delete answer.headers["set-cookie"];
				// Whatever a script left there goes too, so nothing else at this Mac's name chokes on it.
				if ((req.headers.cookie ?? "").length > MUCH) answer.headers["clear-site-data"] = '"cookies"';
				res.writeHead(answer.statusCode ?? 502, answer.headers);
				pipeline(answer, res, () => {});
			});
			asked.on("error", () => (res.headersSent ? res.destroy() : refuse(502)));
			res.on("close", () => asked.destroy());
			req.pipe(asked);
			return;
		}
		const session = at.chatOf((req.url ?? "").split("/")[1] ?? "");
		if (session === undefined) return refuse(404);
		void hand(session, req, res, on).catch((error) => {
			report(error);
			res.destroy();
		});
	});
	// Roam's live connection. The server forgets it once it's handed over, so keep it: `off` ends it too.
	const live = new Set<Duplex>();
	afar.on("upgrade", (req, socket, first) => {
		socket.on("error", () => socket.destroy());
		if (!isOwn(req, on) || req.headers.host !== `${on.host}:${ROAM}`) return void socket.destroy();
		live.add(socket);
		const asked = lead(req, on)
			.on("upgrade", (answer, roam, more) => {
				const said = answer.rawHeaders.flatMap((each, n) => (n % 2 === 0 ? [`${each}: ${answer.rawHeaders[n + 1]}`] : []));
				socket.write(`HTTP/1.1 101 Switching Protocols\r\n${said.join("\r\n")}\r\n\r\n`);
				socket.write(more);
				roam.write(first);
				roam.on("error", () => socket.destroy()).on("close", () => socket.destroy());
				socket.on("close", () => roam.destroy());
				roam.pipe(socket).pipe(roam);
			})
			.on("response", () => socket.destroy())
			.on("error", () => socket.destroy());
		socket.on("close", () => {
			live.delete(socket);
			asked.destroy();
		});
		asked.end();
	});
	const listenAfar = (): void => {
		if (over || on === null || busy) return;
		busy = true;
		afar.listen(LISTEN, "127.0.0.1");
	};
	const shut = (): void => {
		if (!afar.listening) return;
		afar.close(() => {
			busy = false;
			listenAfar();
		});
		afar.closeAllConnections();
		for (const each of live) each.destroy();
	};
	afar.on("listening", () => {
		told = false;
		if (over || on === null) shut();
	});
	// Another program has the port, or the version of this plugin that an update takes over from. Without a listener for it, the error would end Roam's server.
	afar.on("error", (error) => {
		// It can also come while it listens, and a second `listen` would throw.
		busy = afar.listening;
		if (!told) report(new Error(`other devices wait for port ${LISTEN}: ${error.message}`));
		told = true;
		setTimeout(listenAfar, 1000).unref();
	});

	return {
		place,
		/** Whose devices may ask from now on, or nobody's. */
		devices: (now: On | null): void => {
			// What's open was let in by the old words, so it ends with them.
			const isOther = on === null || now === null || on.owner !== now.owner || on.host !== now.host || on.roam !== now.roam;
			on = now;
			if (isOther) shut();
			listenAfar();
		},
		forget: (session: SessionId) => {
			at.forget(session);
			servers.get(session)?.close();
			servers.delete(session);
		},
		close: () => {
			over = true;
			shut();
			for (const { close } of servers.values()) close();
		},
	};
}
