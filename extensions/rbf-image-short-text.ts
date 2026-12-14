import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type {
	ExtensionAPI,
	InputEvent,
	InputEventResult,
} from "@earendil-works/pi-coding-agent";
import { CustomEditor, InteractiveMode } from "@earendil-works/pi-coding-agent";
import { Editor } from "@earendil-works/pi-tui";

export interface ImageContent {
	type: "image";
	data: string;
	mimeType: string;
}

export const PATCHED_SYMBOL = Symbol.for("rbf.imageShortText.patched");
export const EDITOR_PATCHED_SYMBOL = Symbol.for("rbf.imageShortText.editorPatched");
export const ACTIVE_MANAGER_SYMBOL = Symbol.for("rbf.imageShortText.activeManager");
export const ORIGINAL_PASTE_KEY = Symbol.for("rbf.imageShortText.originalHandlePaste");
export const ORIGINAL_INSERT_KEY = Symbol.for("rbf.imageShortText.originalInsertTextAtCursor");
export const STORE_SYMBOL = Symbol.for("rbf.imageShortText.store");

/** The numbers of the chips a text names, in either spelling: `[Image #1]` and `[Image 1]`. Nine digits at most: from 2^53 on, adding 1 no longer gives a new number. */
function chipNumbers(text: string): number[] {
	const numbers: number[] = [];
	for (const match of text.matchAll(/\[Image\s+#?(\d{1,9})\]/gi)) {
		const num = parseInt(match[1], 10);
		if (!Number.isNaN(num) && num > 0) numbers.push(num);
	}
	return numbers;
}

function messageText(content: string | { type: string; text?: string }[]): string {
	return typeof content === "string" ? content : content.map(block => block.text ?? "").join("\n");
}

export interface ImageEntry {
	chip: string;
	filePath: string;
	mimeType: string;
	data: string; // base64
}

export function normalizePastedPath(input: string): string {
	if (typeof input !== "string") {
		return "";
	}
	let s = input.trim();
	// Strip surrounding double or single quotes
	if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
		s = s.slice(1, -1).trim();
	}
	// Strip file:// scheme if present
	if (s.startsWith("file://")) {
		try {
			s = decodeURIComponent(new URL(s).pathname);
		} catch {
			s = decodeURIComponent(s.slice(7));
		}
	}
	// Unescape terminal-escaped spaces (e.g. "/path/to/my\ image.png")
	s = s.replace(/\\ /g, " ");
	return s;
}

export function isClipboardImageFile(filePath: string): boolean {
	if (typeof filePath !== "string" || !filePath.trim()) {
		return false;
	}
	const cleaned = normalizePastedPath(filePath);
	if (!cleaned) {
		return false;
	}
	// Reject multi-line text (pasting text or code blocks that mention paths)
	if (cleaned.includes("\n") || cleaned.includes("\r")) {
		return false;
	}
	const ext = path.extname(cleaned).toLowerCase();
	if (![".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext)) {
		return false;
	}

	const fileName = path.basename(cleaned);
	const resolvedPath = path.resolve(cleaned);
	const resolvedTmp = path.resolve(os.tmpdir());
	const dir = path.dirname(resolvedPath);

	const isInTempDir =
		dir === resolvedTmp ||
		resolvedPath.startsWith(resolvedTmp + path.sep) ||
		resolvedPath.startsWith("/tmp/") ||
		resolvedPath.startsWith("/private/tmp/") ||
		resolvedPath.startsWith("/var/tmp/") ||
		resolvedPath.startsWith("/var/folders/");

	const isTempClipboard =
		(fileName.startsWith("clipboard-") || fileName.startsWith("pi-clipboard-")) &&
		isInTempDir;

	const isCleanShot =
		fileName.startsWith("CleanShot") ||
		resolvedPath.includes("/Library/Application Support/CleanShot/") ||
		resolvedPath.includes("/CleanShot/media/");

	if (!isTempClipboard && !isCleanShot) {
		return false;
	}

	try {
		const stat = fs.statSync(cleaned);
		if (!stat.isFile() || stat.size === 0) {
			return false;
		}
		// Max file size: 25MB to prevent Node OOM
		if (stat.size > 25 * 1024 * 1024) {
			return false;
		}
		return true;
	} catch {
		return false;
	}
}

export function extractMimeType(filePath: string): string {
	const ext = path.extname(filePath).toLowerCase();
	switch (ext) {
		case ".jpg":
		case ".jpeg":
			return "image/jpeg";
		case ".webp":
			return "image/webp";
		case ".gif":
			return "image/gif";
		case ".png":
		default:
			return "image/png";
	}
}

/** `last` is the highest number used so far. */
interface ImageStore {
	last: number;
	images: Map<string, ImageEntry>;
}

/** The store lives as long as Pi, not as long as a chat or a load of this file: Up brings back messages from before `/new` and `/reload`, and a number must never name a second image. */
function piWideStore(): ImageStore {
	return ((globalThis as any)[STORE_SYMBOL] ??= { last: 0, images: new Map() });
}

export class ImageShortTextManager {
	constructor(private readonly store: ImageStore = { last: 0, images: new Map() }) {}

	public registerImage(chip: string, entry: ImageEntry): void {
		this.store.images.set(chip, entry);
	}

	public getImage(chip: string): ImageEntry | undefined {
		return this.store.images.get(chip);
	}

	public getActiveEntries(): ImageEntry[] {
		return Array.from(this.store.images.values());
	}

	public clear(): void {
		this.store.images.clear();
	}

	/** Numbers these texts name are never given to a new image. */
	public skipNumbersIn(texts: string[]): void {
		this.store.last = Math.max(this.store.last, ...texts.flatMap(chipNumbers));
	}

	public handlePaste(pastedText: string, currentText: string): { chip: string; entry: ImageEntry } | null {
		if (!isClipboardImageFile(pastedText)) {
			return null;
		}
		const filePath = normalizePastedPath(pastedText);
		this.skipNumbersIn([currentText]);
		const chip = `[Image #${++this.store.last}]`;
		const mimeType = extractMimeType(filePath);
		let data: string;
		try {
			const buffer = fs.readFileSync(filePath);
			data = buffer.toString("base64");
		} catch {
			return null;
		}

		const entry: ImageEntry = {
			chip,
			filePath,
			mimeType,
			data,
		};
		this.registerImage(chip, entry);
		return { chip, entry };
	}

	public transformInput(text: string): { action: "transform"; text: string; images: ImageContent[] } | null {
		const foundNumbers = new Set(chipNumbers(text));

		const images: ImageContent[] = [];
		for (const num of foundNumbers) {
			const entry = this.store.images.get(`[Image #${num}]`) ?? this.store.images.get(`[Image ${num}]`);
			if (entry) {
				images.push({
					type: "image",
					mimeType: entry.mimeType,
					data: entry.data,
				});
			}
		}

		if (images.length > 0) {
			return {
				action: "transform",
				text,
				images,
			};
		}

		return null;
	}
}

export function setActiveManager(manager: ImageShortTextManager | undefined): void {
	(globalThis as any)[ACTIVE_MANAGER_SYMBOL] = manager;
}

export function getActiveManager(): ImageShortTextManager | undefined {
	return (globalThis as any)[ACTIVE_MANAGER_SYMBOL];
}

export function patchEditorPaste(): void {
	const protos: any[] = [];
	if (typeof Editor !== "undefined" && Editor?.prototype) {
		protos.push(Editor.prototype);
	}
	if (typeof CustomEditor !== "undefined" && CustomEditor?.prototype) {
		protos.push(CustomEditor.prototype);
	}

	for (const proto of protos) {
		if (proto[EDITOR_PATCHED_SYMBOL]) {
			continue;
		}
		proto[EDITOR_PATCHED_SYMBOL] = true;

		const originalHandlePaste = proto.handlePaste;
		if (typeof originalHandlePaste === "function") {
			proto[ORIGINAL_PASTE_KEY] = originalHandlePaste;
			proto.handlePaste = function (this: any, pastedText: string): void {
				const manager = getActiveManager();
				if (!manager || typeof pastedText !== "string") {
					return originalHandlePaste.call(this, pastedText);
				}

				const currentText = typeof this.getText === "function" ? this.getText() : "";
				const result = manager.handlePaste(pastedText, currentText);
				if (result) {
					// Check if a space is needed before the chip
					const currentLine = this.state?.lines?.[this.state.cursorLine] ?? "";
					const charBeforeCursor = this.state?.cursorCol > 0 ? currentLine[this.state.cursorCol - 1] : "";
					let chipToInsert = result.chip;
					if (charBeforeCursor && /\w/.test(charBeforeCursor)) {
						chipToInsert = ` ${chipToInsert}`;
					}
					return originalHandlePaste.call(this, chipToInsert);
				}

				return originalHandlePaste.call(this, pastedText);
			};
		}

		const originalInsertTextAtCursor = proto.insertTextAtCursor;
		if (typeof originalInsertTextAtCursor === "function") {
			proto[ORIGINAL_INSERT_KEY] = originalInsertTextAtCursor;
			proto.insertTextAtCursor = function (this: any, text: string): void {
				const manager = getActiveManager();
				if (!manager || typeof text !== "string") {
					return originalInsertTextAtCursor.call(this, text);
				}

				const currentText = typeof this.getText === "function" ? this.getText() : "";
				const result = manager.handlePaste(text, currentText);
				if (result) {
					const currentLine = this.state?.lines?.[this.state.cursorLine] ?? "";
					const charBeforeCursor = this.state?.cursorCol > 0 ? currentLine[this.state.cursorCol - 1] : "";
					let chipToInsert = result.chip;
					if (charBeforeCursor && /\w/.test(charBeforeCursor)) {
						chipToInsert = ` ${chipToInsert}`;
					}
					return originalInsertTextAtCursor.call(this, chipToInsert);
				}

				return originalInsertTextAtCursor.call(this, text);
			};
		}
	}
}

export function unpatchEditorPaste(): void {
	const protos: any[] = [];
	if (typeof Editor !== "undefined" && Editor?.prototype) {
		protos.push(Editor.prototype);
	}
	if (typeof CustomEditor !== "undefined" && CustomEditor?.prototype) {
		protos.push(CustomEditor.prototype);
	}

	for (const proto of protos) {
		const origPaste = proto[ORIGINAL_PASTE_KEY];
		if (origPaste) {
			proto.handlePaste = origPaste;
			delete proto[ORIGINAL_PASTE_KEY];
		}
		const origInsert = proto[ORIGINAL_INSERT_KEY];
		if (origInsert) {
			proto.insertTextAtCursor = origInsert;
			delete proto[ORIGINAL_INSERT_KEY];
		}
		delete proto[EDITOR_PATCHED_SYMBOL];
	}
}

export function patchInteractiveModePaste(): void {
	if (typeof InteractiveMode === "undefined" || !InteractiveMode || !InteractiveMode.prototype) {
		return;
	}
	if ((InteractiveMode.prototype as any)[PATCHED_SYMBOL]) {
		return;
	}

	const originalHandleClipboardPaste = (InteractiveMode.prototype as any).handleClipboardPaste;
	if (typeof originalHandleClipboardPaste !== "function") {
		return;
	}

	(InteractiveMode.prototype as any)[PATCHED_SYMBOL] = true;
	(InteractiveMode.prototype as any)[Symbol.for("rbf.imageShortText.origInteractivePaste")] = originalHandleClipboardPaste;

	(InteractiveMode.prototype as any).handleClipboardPaste = async function (this: any) {
		const manager = getActiveManager();
		if (!manager || !this.editor?.insertTextAtCursor) {
			return originalHandleClipboardPaste.call(this);
		}

		const origInsert = this.editor.insertTextAtCursor;
		let interceptedText: string | undefined;
		this.editor.insertTextAtCursor = (text: string) => {
			interceptedText = text;
		};

		try {
			await originalHandleClipboardPaste.call(this);
		} finally {
			this.editor.insertTextAtCursor = origInsert;
		}

		if (interceptedText !== undefined) {
			const currentEditorText = this.editor.getText?.() ?? "";
			const result = manager.handlePaste(interceptedText, currentEditorText);
			if (result) {
				origInsert.call(this.editor, result.chip);
			} else {
				origInsert.call(this.editor, interceptedText);
			}
			this.ui?.requestRender?.();
		}
	};
}

export function unpatchInteractiveModePaste(): void {
	if (typeof InteractiveMode === "undefined" || !InteractiveMode || !InteractiveMode.prototype) {
		return;
	}
	const orig = (InteractiveMode.prototype as any)[Symbol.for("rbf.imageShortText.origInteractivePaste")];
	if (orig) {
		(InteractiveMode.prototype as any).handleClipboardPaste = orig;
		delete (InteractiveMode.prototype as any)[Symbol.for("rbf.imageShortText.origInteractivePaste")];
	}
	delete (InteractiveMode.prototype as any)[PATCHED_SYMBOL];
}

export default function rbfImageShortText(pi: ExtensionAPI): void {
	// Not active yet: Pi accepts a paste before session_start, when the numbers this chat's saved messages name aren't known.
	const manager = new ImageShortTextManager(piWideStore());
	patchInteractiveModePaste();
	patchEditorPaste();

	pi.on("input", async (event: InputEvent): Promise<InputEventResult> => {
		// Two loaded copies (an installed one and a `-e` one) share the store: only the active one attaches.
		const active = getActiveManager();
		if (active && active !== manager) return { action: "continue" };
		const result = manager.transformInput(event.text);
		if (result) {
			const combinedImages: ImageContent[] = [
				...(event.images ?? []),
				...result.images,
			];
			return {
				action: "transform",
				text: result.text,
				images: combinedImages,
			};
		}
		return { action: "continue" };
	});

	pi.on("session_start", (event, ctx) => {
		// Another chat starts here; `/reload` and `/fork` go on with the same one.
		if (event.reason === "new" || event.reason === "resume") manager.clear();
		manager.skipNumbersIn(ctx.sessionManager.getEntries().flatMap(entry => entry.type === "message" && entry.message.role === "user" ? [messageText(entry.message.content)] : []));
		setActiveManager(manager);
		patchEditorPaste();
	});

	pi.on("session_shutdown", () => {
		if (getActiveManager() === manager) {
			setActiveManager(undefined);
		}
	});
}
