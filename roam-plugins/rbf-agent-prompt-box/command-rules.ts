/** Roam's own commands. `/compact` is the only one (Roam 1.12.0). */
const COMMANDS = ["/compact"];

/** The length of the command a message starts with, as Roam reads it: at the very start, and then a space or nothing. */
export function commandLength(text: string): number {
	return COMMANDS.find((command) => text === command || (text.startsWith(command) && /\s/.test(text[command.length]!)))?.length ?? 0;
}

/** Where that command stands in the box. */
export function commandAtStart(text: HTMLElement): Range | undefined {
	const first = document.createTreeWalker(text, NodeFilter.SHOW_TEXT).nextNode() as Text | null;
	if (first === null) return undefined;
	const length = commandLength(text.textContent ?? "");
	// In one piece, or not at all: a skill or a picture before it means it's no command.
	if (length === 0 || first.data.length < length) return undefined;
	const range = document.createRange();
	range.setStart(first, 0);
	range.setEnd(first, length);
	return range;
}
