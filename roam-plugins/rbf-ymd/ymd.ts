import {
	imageLinks,
	type MarkdownComponents,
	type MarkdownHeadingProps,
	type MarkdownListItemProps,
	type MarkdownParagraphProps,
	type MarkdownTableCellProps,
	markdownComponents as base,
} from "@earendil-works/elanor-markdown/react";
import { Component, cloneElement, createElement, isValidElement, type ReactElement, type ReactNode } from "react";

export type YmdColor = "red" | "orange" | "yellow" | "green" | "blue" | "purple" | "black";

export const MARKER_COLORS: Readonly<Record<string, YmdColor>> = {
	"🔴": "red",
	"🟠": "orange",
	"🟡": "yellow",
	"🟢": "green",
	"🔵": "blue",
	"🟣": "purple",
	"⚫": "black",
};

export const LEVEL_COLORS: Readonly<Record<number, YmdColor>> = {
	1: "blue",
	2: "orange",
	3: "purple",
	4: "yellow",
	5: "green",
	6: "black",
};

export const MARKER_RE = /([🔴🟠🟡🟢🔵🟣⚫])\uFE0F? ?/u;
export const MAX_YMD_BYTES = 250_000;

const ENCODER = new TextEncoder();
const EMPTY_FRONTMATTER_RE = /^---[ \t]*\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
const FRONTMATTER_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
const YAML_KEY_RE = /^[A-Za-z0-9_.-]+[ \t]*:(?:[ \t]|$)/;
const YAML_COMMENT_RE = /^#(?:[ \t]|$)/;
const YAML_ITEM_RE = /^-[ \t]/;

export type FrontmatterSplit = {
	readonly frontmatter: string | undefined;
	readonly body: string;
};

export type TransformResult = {
	readonly children: ReactNode;
	readonly color: YmdColor | undefined;
};

export type YmdStyles = Readonly<Record<string, string>>;

export function utf8ByteLength(text: string): number {
	return ENCODER.encode(text).length;
}

export function splitFrontmatter(text: string): FrontmatterSplit {
	const stripped = text.startsWith("\uFEFF") ? text.slice(1) : text;
	const emptyMatch = EMPTY_FRONTMATTER_RE.exec(stripped);
	if (emptyMatch !== null) {
		return { frontmatter: undefined, body: stripped.slice(emptyMatch[0].length) };
	}
	const match = FRONTMATTER_RE.exec(stripped);
	if (match === null) {
		return { frontmatter: undefined, body: stripped };
	}
	const captured = match[1] ?? "";
	let hasKey = false;
	for (const line of captured.split(/\r?\n/)) {
		if (line.trim() === "" || line[0] === " " || line[0] === "\t") continue;
		if (YAML_KEY_RE.test(line)) {
			hasKey = true;
			continue;
		}
		if (YAML_COMMENT_RE.test(line)) continue;
		if (hasKey && YAML_ITEM_RE.test(line)) continue;
		return { frontmatter: undefined, body: stripped };
	}
	if (!hasKey) {
		return { frontmatter: undefined, body: stripped };
	}
	return { frontmatter: captured, body: stripped.slice(match[0].length) };
}

export function transformBlock(
	children: ReactNode,
	highlightCode: boolean,
	stopTypes: ReadonlySet<unknown>,
	wrapCode: (node: ReactElement, color: YmdColor) => ReactNode,
): TransformResult {
	try {
		const state: { color: YmdColor | undefined; highlighted: boolean } = {
			color: undefined,
			highlighted: false,
		};

		const walk = (node: ReactNode, inLink: boolean): ReactNode => {
			if (typeof node === "string") {
				if (state.color !== undefined) return node;
				const match = MARKER_RE.exec(node);
				if (match === null) return node;
				const color = MARKER_COLORS[match[1] ?? ""];
				if (color === undefined) return node;
				state.color = color;
				return node.slice(0, match.index) + node.slice(match.index + match[0].length);
			}
			if (Array.isArray(node)) {
				let changed = false;
				const out = new Array<ReactNode>(node.length);
				for (let i = 0; i < node.length; i++) {
					const item = node[i];
					const next = walk(item, inLink);
					if (next !== item) changed = true;
					out[i] = next;
				}
				return changed ? out : node;
			}
			if (!isValidElement(node)) return node;
			if (stopTypes.has(node.type)) return node;
			if (node.type === base.inlineCode) {
				if (highlightCode && state.color !== undefined && !state.highlighted) {
					state.highlighted = true;
					if (!inLink) return wrapCode(node, state.color);
				}
				return node;
			}
			const props = node.props as { readonly children?: ReactNode } | null | undefined;
			if (props === null || props === undefined || props.children === undefined) return node;
			const nextInLink = inLink || node.type === base.link;
			const walked = walk(props.children, nextInLink);
			return walked === props.children ? node : cloneElement(node, undefined, walked);
		};

		const nextChildren = walk(children, false);
		return { children: nextChildren, color: state.color };
	} catch {
		return { children, color: undefined };
	}
}

export type YmdErrorBoundaryProps = {
	readonly resetKey: string;
	readonly fallback: ReactNode;
	readonly children: ReactNode;
};

type YmdErrorBoundaryState = {
	readonly failed: boolean;
};

export class YmdErrorBoundary extends Component<YmdErrorBoundaryProps, YmdErrorBoundaryState> {
	override state: YmdErrorBoundaryState = { failed: false };

	static getDerivedStateFromError(): YmdErrorBoundaryState {
		return { failed: true };
	}

	override componentDidCatch(error: unknown): void {
		console.error("rbf.ymd render fallback:", error);
	}

	override componentDidUpdate(prevProps: YmdErrorBoundaryProps): void {
		if (this.state.failed && prevProps.resetKey !== this.props.resetKey) {
			this.setState({ failed: false });
		}
	}

	override render(): ReactNode {
		return this.state.failed ? this.props.fallback : this.props.children;
	}
}

export function createYmdComponents(styles: YmdStyles): Partial<MarkdownComponents> {
	const wrapCode = (node: ReactElement, color: YmdColor): ReactNode =>
		createElement(
			"span",
			{
				key: node.key ?? undefined,
				className: styles.word,
				"data-ymd-word": color,
			},
			node,
		);

	const stopTypes = new Set<unknown>([
		base.paragraph,
		base.heading,
		base.list,
		base.listItem,
		base.blockquote,
		base.table,
		base.tableRow,
		base.tableCell,
		base.codeBlock,
		base.keyboard,
		base.math,
		base.diagram,
		base.details,
		base.image,
		base.images,
		imageLinks.image,
		imageLinks.images,
	]);

	function YmdHeading({ depth, children, ...rest }: MarkdownHeadingProps) {
		const seen = transformBlock(children, false, stopTypes, wrapCode);
		const color = seen.color ?? LEVEL_COLORS[depth] ?? "black";
		return createElement(
			"div",
			{ className: styles.head, "data-ymd-head": color },
			createElement(base.heading, { ...rest, depth, children: seen.children }),
		);
	}

	function YmdParagraph({ children, ...rest }: MarkdownParagraphProps) {
		const seen = transformBlock(children, true, stopTypes, wrapCode);
		return createElement(base.paragraph, { ...rest, children: seen.children });
	}

	function YmdListItem({ children, ...rest }: MarkdownListItemProps) {
		const seen = transformBlock(children, true, stopTypes, wrapCode);
		return createElement(base.listItem, { ...rest, children: seen.children });
	}

	function YmdTableCell({ children, ...rest }: MarkdownTableCellProps) {
		const seen = transformBlock(children, false, stopTypes, wrapCode);
		return createElement(base.tableCell, { ...rest, children: seen.children });
	}

	stopTypes.add(YmdHeading);
	stopTypes.add(YmdParagraph);
	stopTypes.add(YmdListItem);
	stopTypes.add(YmdTableCell);

	return {
		...imageLinks,
		heading: YmdHeading,
		paragraph: YmdParagraph,
		listItem: YmdListItem,
		tableCell: YmdTableCell,
	};
}

export type PollReadResult =
	| { readonly kind: "done"; readonly value: string | undefined }
	| { readonly kind: "failed"; readonly error: string };

export type StaleKind = "missing" | "unreadable" | null;

export type FilePollOptions = {
	readonly read: (signal: AbortSignal) => Promise<PollReadResult>;
	readonly isVisible: () => boolean;
	readonly onBeforeTextChange: () => void;
	readonly onText: (text: string) => void;
	readonly onShown: () => void;
	readonly onInitialFail: (message: string | undefined) => void;
	readonly onStale: (stale: StaleKind) => void;
	readonly pollMs?: number;
	readonly stalePollMs?: number;
	readonly staleThreshold?: number;
	readonly emptyDebounceMs?: number;
};

export type FilePollHandle = {
	readonly wake: () => void;
	readonly refresh: () => void;
	readonly stop: () => void;
};

export function startFilePolling(options: FilePollOptions): FilePollHandle {
	const pollMs = options.pollMs ?? 1_000;
	const stalePollMs = options.stalePollMs ?? 5_000;
	const staleThreshold = options.staleThreshold ?? 3;
	const emptyDebounceMs = options.emptyDebounceMs ?? 300;

	const ac = new AbortController();
	let shown = false;
	let inFlight = false;
	let pendingWake = false;
	let pendingConfirmEmpty = false;
	let failCount = 0;
	let currentDelay = 0;
	let lastText: string | undefined;
	let lastStale: StaleKind = null;
	let pollTimer: ReturnType<typeof setInterval> | undefined;
	let emptyTimer: ReturnType<typeof setTimeout> | undefined;

	const setStale = (next: StaleKind) => {
		if (next === lastStale) return;
		lastStale = next;
		options.onStale(next);
	};

	const clearEmptyTimer = () => {
		if (emptyTimer !== undefined) {
			clearTimeout(emptyTimer);
			emptyTimer = undefined;
		}
		pendingConfirmEmpty = false;
	};

	const setPollDelay = (delay: number) => {
		if (pollTimer !== undefined && currentDelay === delay) return;
		if (pollTimer !== undefined) clearInterval(pollTimer);
		currentDelay = delay;
		pollTimer = setInterval(() => {
			void readOnce(false);
		}, delay);
	};

	const recordPollFailure = (kind: Exclude<StaleKind, null>) => {
		failCount += 1;
		if (failCount >= staleThreshold) {
			setStale(kind);
			setPollDelay(stalePollMs);
		}
	};

	const readOnce = async (confirmEmpty: boolean) => {
		if (ac.signal.aborted) return;
		if (inFlight) {
			if (confirmEmpty) pendingConfirmEmpty = true;
			return;
		}
		if (shown && !options.isVisible()) return;
		inFlight = true;
		try {
			const res = await options.read(ac.signal);
			if (ac.signal.aborted) return;
			if (res.kind === "failed") {
				clearEmptyTimer();
				if (!shown) {
					options.onInitialFail(res.error);
					return;
				}
				recordPollFailure("missing");
				return;
			}
			const read = res.value;
			if (read === undefined) {
				clearEmptyTimer();
				if (!shown) {
					options.onInitialFail(undefined);
					return;
				}
				recordPollFailure("unreadable");
				return;
			}
			failCount = 0;
			setStale(null);
			if (shown) setPollDelay(pollMs);
			if (read === "" && lastText !== undefined && lastText !== "" && !confirmEmpty) {
				if (emptyTimer === undefined) {
					emptyTimer = setTimeout(() => {
						emptyTimer = undefined;
						void readOnce(true);
					}, emptyDebounceMs);
				}
				return;
			}
			clearEmptyTimer();
			if (read !== lastText) {
				if (lastText !== undefined && options.isVisible()) {
					options.onBeforeTextChange();
				}
				lastText = read;
				options.onText(read);
			}
			if (!shown) {
				shown = true;
				options.onShown();
				setPollDelay(pollMs);
			}
		} finally {
			inFlight = false;
			if (!ac.signal.aborted && (pendingWake || pendingConfirmEmpty)) {
				const confirm = pendingConfirmEmpty;
				pendingWake = false;
				pendingConfirmEmpty = false;
				void readOnce(confirm);
			}
		}
	};

	const wake = () => {
		if (ac.signal.aborted || !shown) return;
		if (!options.isVisible()) return;
		if (inFlight) {
			pendingWake = true;
			return;
		}
		void readOnce(false);
	};

	const refresh = () => {
		if (ac.signal.aborted) return;
		if (shown && !options.isVisible()) return;
		if (inFlight) {
			pendingWake = true;
			return;
		}
		void readOnce(false);
	};

	const stop = () => {
		ac.abort();
		if (pollTimer !== undefined) clearInterval(pollTimer);
		clearEmptyTimer();
	};

	void readOnce(false);
	return { wake, refresh, stop };
}
