// What the page knows about the folders his chats work in: asked once for everyone who shows it, and shown at once the
// next time.
import type { Context, FolderPath, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { arr, idOf, obj, str } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useHeld, useMessages, usePageSlot, useThing, useThings } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLate, useLost, web } from "./chats.ts";
import { ChatPlace } from "./contract.ts";
import { type Place, remember, type Spot } from "./place-rules.ts";
import { messages } from "./plugin.ts";

/** A folder on a machine, as a chat reaches it. */
export type At = { readonly workspace: WorkspaceId; readonly machine: MachineId; readonly folder: FolderPath };
type Look = (at: At) => Promise<Place | undefined>;
type Wanted = { readonly at: At; /** He only points at it, and may be gone before its turn. */ readonly passing: boolean };
type Known = { readonly place: Place; /** Ours, until the server has looked. */ readonly sure: boolean };

const AT_ONCE = 2;
/** An answer this old is good enough for a card that opens right after another. */
const FRESH_MS = 2000;
/** After that he sees the folder's name, and git's answer once it's there. */
const PATIENCE_MS = 1000;

const keyOf = ({ machine, folder }: At) => `${machine} ${folder}`;

class Places {
	look: Look | undefined;
	readonly #known = new Map<string, Known & { readonly at: number }>();
	readonly #listeners = new Set<() => void>();
	readonly #asking = new Set<string>();
	#waiting: readonly Wanted[] = [];

	readonly hear = (listener: () => void) => {
		this.#listeners.add(listener);
		return () => void this.#listeners.delete(listener);
	};
	readonly known = (at: At | undefined): Known | undefined => (at === undefined ? undefined : this.#known.get(keyOf(at)));

	want(at: At, passing = false): void {
		const key = keyOf(at);
		const known = this.#known.get(key);
		if (this.#asking.has(key) || (known?.sure && Date.now() - known.at < FRESH_MS)) return;
		if (known === undefined) this.#guess(at, key);
		const rest = this.#waiting.filter((one) => keyOf(one.at) !== key && !(passing && one.passing));
		this.#waiting = passing ? [{ at, passing }, ...rest] : [...rest, { at, passing }];
		this.pump();
	}

	pump(): void {
		while (this.look !== undefined && this.#asking.size < AT_ONCE && this.#waiting.length > 0) {
			const [first, ...rest] = this.#waiting;
			this.#waiting = rest;
			void this.#ask(this.look, first!.at);
		}
	}

	async #ask(look: Look, at: At): Promise<void> {
		const key = keyOf(at);
		this.#asking.add(key);
		const place = await look(at).catch(() => undefined);
		this.#asking.delete(key);
		if (place !== undefined) this.#tell(key, { place, sure: true });
		this.pump();
	}

	/** Another worktree of a repo we know: which one it is, and nothing that may have changed since. */
	#guess(at: At, key: string): void {
		for (const [from, { place }] of this.#known) {
			if (place.kind === "repo" && from.startsWith(`${at.machine} `) && place.trees.some(({ path }) => path === at.folder)) return this.#tell(key, { place: { ...place, top: at.folder, near: "", counts: true, trees: place.trees.map((tree) => ({ ...tree, branch: "" })) }, sure: false });
		}
	}

	#tell(key: string, known: Known): void {
		this.#known.set(key, { ...known, at: Date.now() });
		for (const listener of this.#listeners) listener();
	}
}

export const places = new Places();

const NONE = [] as const;

/** Lets every card on the page ask the server. Once per page, and not for someone he invited. */
export function useLooks(): void {
	const hold = useHeld(ChatPlace, {}, NONE);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(held);
	useEffect(() => {
		if (held === undefined) return;
		const look: Look = async (at) => {
			const answer = await overlap((ctx) => held.plain.look(at, ctx));
			return answer.kind === "done" ? answer.value : undefined;
		};
		places.look = look;
		places.pump();
		return () => {
			if (places.look === look) places.look = undefined;
		};
	}, [held, overlap]);
}

export type Whereabouts = {
	/** `hidden`: Roam can't say where the chat works, or won't say it to him. */
	readonly state: "loading" | "hidden" | "ready";
	readonly conversation: ConversationKey | undefined;
	/** `undefined`, once ready: the chat has no folder. */
	readonly at: At | undefined;
	readonly place: Place | undefined;
	readonly sure: boolean;
	/** Git takes longer than he should wait. */
	readonly slow: boolean;
};

/** Where a chat works: its main conversation, or the given one. `asks`: how much it matters now. */
export function useWhereabouts(session: SessionId, conversation: ConversationKey | undefined, asks: "now" | "passing" = "now"): Whereabouts {
	const where = useConversationLocation(session, conversation);
	const chosen = where.kind === "ready" ? where.chosen : null;
	const [machine, folder] = [chosen?.machine, chosen?.folder];
	const at = machine === undefined || folder === undefined ? undefined : { workspace: session as unknown as WorkspaceId, machine, folder };
	const known = useSyncExternalStore(places.hear, () => places.known(at));
	useEffect(() => {
		if (at !== undefined) places.want(at, asks === "passing");
	}, [machine, folder, asks]);
	const slow = useLate(at !== undefined && known === undefined, PATIENCE_MS);
	return {
		state: where.kind === "loading" ? "loading" : where.kind === "ready" ? "ready" : "hidden",
		conversation: where.kind === "ready" ? where.key : conversation,
		at,
		place: known?.place,
		sure: known?.sure ?? false,
		slow,
	};
}

/** The last folders, kept on this device. */
const Spots = web.pageSlot<readonly Spot[]>("spots", { initial: [], stored: { version: 1, schema: arr(obj({ machine: str(), folder: str() })) } });

export function useSpots(): readonly [spots: readonly Spot[], keep: (spot: Spot) => void] {
	const [spots, setSpots] = usePageSlot(Spots);
	return [spots, ({ machine, folder }) => setSpots((before) => (before[0]?.machine === machine && before[0].folder === folder ? before : remember(before, { machine, folder })))];
}

const AGENT = ["settings", "model", "conversations"] as const;

/** The chat's agent, as Roam keeps it. */
export function useAgent(session: SessionId) {
	const listed = useThings(session as unknown as WorkspaceId, { kind: AgentKind });
	const nearest = listed.kind === "ready" ? listed.rows.at(-1) : undefined;
	const own = nearest?.from === null ? idOf(AgentKind, nearest) : undefined;
	const hold = useThing(AgentKind, session as unknown as WorkspaceId, own, AGENT);
	return hold.kind === "ready" ? hold.held : undefined;
}

export type Moves = {
	/** `undefined`: he may not move this chat. */
	readonly to: ((machine: MachineId, folder: FolderPath) => void) | undefined;
	/** Why Roam didn't move it. */
	readonly refused: string;
};

/** Moves a chat. One move at a time: Roam places a folder before it writes, so of two at once the first could win. */
export function useMoves(agent: ReturnType<typeof useAgent>, conversation: ConversationKey | undefined): Moves {
	const configure = agent?.can.configure;
	const { overlap } = useAction(configure);
	const { t } = useMessages(messages);
	const lost = useLost();
	const [refused, setRefused] = useState("");
	const [, keep] = useSpots();
	const now = useRef({ busy: false, next: undefined as (() => Promise<void>) | undefined });
	if (configure === undefined || conversation === undefined) return { to: undefined, refused: "" };
	const to = async (machine: MachineId, folder: FolderPath) => {
		if (lost) return setRefused(t("notMovedOffline"));
		// Each pick knows its own chat, however long it waits.
		const move = async () => {
			setRefused("");
			const location = { machine, folder };
			const done = await overlap((ctx: Context) => configure.moveLocation({ conversation, location }, ctx));
			if (done.kind === "done") keep(location);
			else if (done.kind === "failed") setRefused(done.error || t("notMoved"));
		};
		const line = now.current;
		line.next = move;
		if (line.busy) return;
		line.busy = true;
		try {
			for (let next: (() => Promise<void>) | undefined = move; next !== undefined; next = line.next) {
				line.next = undefined;
				await next();
			}
		} finally {
			line.busy = false;
		}
	};
	return { to: (machine, folder) => void to(machine, folder), refused };
}
