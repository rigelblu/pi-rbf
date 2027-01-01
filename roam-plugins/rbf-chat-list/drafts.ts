// The words he hasn't sent yet. Roam keeps them in this browser, one record for each text box: written with every letter, gone when the box is empty.
import { useEffect, useMemo, useState } from "react";

/** The name of such a record: Roam's own, the person, the slot, the person again, the chat, the conversation. */
const RECORD = /^pi\.page-slot:([^:]+):pi\.transcript[^:]*draft:[^:]+:([^/]+)\//;
/** As much as a row or its card can show. */
const LONGEST = 200;
/** Roam also writes here after he left: a file that landed, or a message that couldn't be sent. The browser only tells other windows. */
const LOOK_MS = 2000;

/** What's in a text box, on one line. A file, a mention or a long paste is its label. */
export function wordsIn(record: string): string {
	try {
		const { value } = JSON.parse(record) as { readonly value?: unknown };
		if (!Array.isArray(value)) return "";
		const words = value.map((part: unknown) => (typeof part === "string" ? part : ((part as { readonly label?: unknown } | null)?.label ?? ""))).join("");
		return words.replace(/\s+/g, " ").trim().slice(0, LONGEST);
	} catch {
		return "";
	}
}

/** Whose record it is, and the chat it belongs to. */
export function ownerOf(name: string): { readonly person: string; readonly session: string } | undefined {
	const [, person, session] = RECORD.exec(name) ?? [];
	return person === undefined || session === undefined ? undefined : { person, session };
}

/** What he just sent, by chat. Roam empties the box at once and only later says that the agent runs. In between, the chat would look like one he left empty. */
const sent = new Map<string, string>();

/** The words in every text box of `person`, and the ones just sent in a chat that hasn't started. */
export function unsentWords(person: string | undefined): ReadonlyMap<string, string> {
	const all = new Map<string, string>();
	try {
		for (const name of Object.keys(localStorage)) {
			const owner = ownerOf(name);
			if (owner === undefined || owner.person !== person) continue;
			const words = wordsIn(localStorage.getItem(name) ?? "");
			if (words !== "") all.set(owner.session, words);
		}
	} catch {
		// The browser refuses its storage. Then Roam keeps no words there either.
	}
	for (const [session, words] of sent) {
		// Roam put them back: it couldn't send them.
		if (all.has(session)) sent.delete(session);
		else all.set(session, words);
	}
	return all;
}

/** Every chat's unsent words, as they were when he came to the chat that's `open`. So a draft's name doesn't change while he writes. */
export function useUnsentWords(open: string, person: string | undefined): ReadonlyMap<string, string> {
	const [look, setLook] = useState(0);
	const atFirst = useMemo(() => unsentWords(person).get(open), [open, person]);
	useEffect(() => {
		const others = () => JSON.stringify([...unsentWords(person)].filter(([session]) => session !== open));
		let before = others();
		const again = () => {
			const now = others();
			if (now === before) return;
			before = now;
			setLook((n) => n + 1);
		};
		const every = setInterval(() => document.visibilityState === "visible" && again(), LOOK_MS);
		const onStorage = ({ key }: StorageEvent) => (key === null || ownerOf(key) !== undefined) && again();
		window.addEventListener("storage", onStorage);
		return () => {
			clearInterval(every);
			window.removeEventListener("storage", onStorage);
		};
	}, [open, person]);
	useEffect(() => {
		const maySend = (event: Event) => {
			if (event instanceof KeyboardEvent && event.key !== "Enter") return;
			const words = unsentWords(person).get(open);
			if (words === undefined || sent.has(open)) return;
			// Roam empties the box while it takes the key. Any later, it was him.
			setTimeout(() => !unsentWords(person).has(open) && sent.set(open, words));
		};
		for (const kind of ["keydown", "click"]) document.addEventListener(kind, maySend, true);
		return () => {
			for (const kind of ["keydown", "click"]) document.removeEventListener(kind, maySend, true);
		};
	}, [open, person]);
	return useMemo(() => {
		void look;
		const all = new Map(unsentWords(person));
		if (atFirst === undefined) all.delete(open);
		else all.set(open, atFirst);
		return all;
	}, [open, person, atFirst, look]);
}
