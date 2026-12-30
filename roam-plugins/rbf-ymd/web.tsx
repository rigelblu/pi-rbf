import { imageLinks, Markdown, type MarkdownTasks } from "@earendil-works/elanor-markdown/react";
import { defineFacet, Translations, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type FileViewerProps, fileViewer, type ViewedFile, type ViewerStatus } from "@earendil-works/pi-roam/v1/web/files";
import { type RefObject, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { messages, ymdPlugin } from "./plugin.ts";
import styles from "./web.module.css";
import {
	createYmdComponents,
	type FilePollHandle,
	MAX_YMD_BYTES,
	type StaleKind,
	splitFrontmatter,
	startFilePolling,
	utf8ByteLength,
	YmdErrorBoundary,
} from "./ymd.ts";

const SCROLL_HOLD_MS = 2_000;

const READ_ONLY_TASKS: MarkdownTasks = {
	ticked: new Map<number, boolean>(),
	onChange: () => {},
};

const YMD_COMPONENTS = createYmdComponents(styles);

export function isViewerVisible(el: HTMLElement | null): boolean {
	return !document.hidden && el !== null && el.closest("[hidden]") === null;
}

export function findScrollContainer(el: HTMLElement | null): HTMLElement | null {
	let fallback: HTMLElement | null = null;
	let cur = el?.parentElement ?? null;
	while (cur !== null) {
		const overflowY = getComputedStyle(cur).overflowY;
		if (overflowY === "auto" || overflowY === "scroll") {
			if (cur.scrollHeight > cur.clientHeight) return cur;
			if (fallback === null) fallback = cur;
		}
		cur = cur.parentElement;
	}
	return fallback;
}

type ScrollTarget = {
	readonly top: number;
	readonly expiresAt: number;
};

type FilePollerProps = {
	readonly file: ViewedFile;
	readonly rootRef: RefObject<HTMLDivElement | null>;
	readonly onReset: () => void;
	readonly onBeforeTextChange: () => void;
	readonly onText: (text: string) => void;
	readonly onStale: (stale: StaleKind) => void;
	readonly onStatus: (status: ViewerStatus) => void;
	readonly cantShow: string;
};

// Keep useAction() isolated in a null-rendering child so its per-poll pending state transitions never re-render Viewer.
function FilePoller({
	file,
	rootRef,
	onReset,
	onBeforeTextChange,
	onText,
	onStale,
	onStatus,
	cantShow,
}: FilePollerProps) {
	const action = useAction();
	const fileRef = useRef(file);
	const handleRef = useRef<FilePollHandle | null>(null);
	const activePathRef = useRef<string | undefined>(undefined);
	const seenFileRef = useRef(file);

	useLayoutEffect(() => {
		fileRef.current = file;
	}, [file]);

	const ask = useEffectEvent(action.overlap);
	const reset = useEffectEvent(onReset);
	const beforeChange = useEffectEvent(onBeforeTextChange);
	const applyText = useEffectEvent(onText);
	const applyStale = useEffectEvent(onStale);
	const reportStatus = useEffectEvent(onStatus);
	const cantShowText = useEffectEvent(() => cantShow);

	useEffect(() => {
		const path = file.path;
		if (activePathRef.current !== undefined && activePathRef.current !== path) {
			reset();
		}
		activePathRef.current = path;

		const handle = startFilePolling({
			read: (signal) => ask((ctx) => fileRef.current.text(withAbortSignal(signal, ctx))),
			isVisible: () => isViewerVisible(rootRef.current),
			onBeforeTextChange: beforeChange,
			onText: applyText,
			onShown: () => reportStatus({ kind: "shown" }),
			onInitialFail: (message) => reportStatus({ kind: "failed", text: message ?? cantShowText() }),
			onStale: applyStale,
		});
		handleRef.current = handle;

		window.addEventListener("focus", handle.wake);
		document.addEventListener("visibilitychange", handle.wake);
		return () => {
			handleRef.current = null;
			handle.stop();
			window.removeEventListener("focus", handle.wake);
			document.removeEventListener("visibilitychange", handle.wake);
		};
	}, [file.path, rootRef]);

	useEffect(() => {
		if (seenFileRef.current === file) return;
		const samePath = seenFileRef.current.path === file.path;
		seenFileRef.current = file;
		if (samePath) {
			handleRef.current?.refresh();
		}
	}, [file]);

	return null;
}

function Viewer({ file, onStatus }: FileViewerProps) {
	const { t } = useMessages(messages);
	const [text, setText] = useState<string | undefined>(undefined);
	const [frontmatterOpen, setFrontmatterOpen] = useState(false);
	const [stale, setStale] = useState<StaleKind>(null);
	const rootRef = useRef<HTMLDivElement | null>(null);
	const scrollTarget = useRef<ScrollTarget | null>(null);
	const preCommitTop = useRef<number | null>(null);
	const programmaticTop = useRef<number | null>(null);

	const handleReset = useCallback(() => {
		scrollTarget.current = null;
		preCommitTop.current = null;
		programmaticTop.current = null;
		setText(undefined);
		setFrontmatterOpen(false);
		setStale(null);
	}, []);

	const handleBeforeTextChange = useCallback(() => {
		const scroller = findScrollContainer(rootRef.current);
		if (scroller === null) return;
		preCommitTop.current = scroller.scrollTop;
		const now = Date.now();
		if (scrollTarget.current !== null && now <= scrollTarget.current.expiresAt) return;
		scrollTarget.current = scroller.scrollTop > 0 ? { top: scroller.scrollTop, expiresAt: now + SCROLL_HOLD_MS } : null;
	}, []);

	const hasText = text !== undefined;
	useEffect(() => {
		if (!hasText) return;
		const scroller = findScrollContainer(rootRef.current);
		if (scroller === null) return;
		const onScroll = () => {
			if (programmaticTop.current !== null && Math.abs(scroller.scrollTop - programmaticTop.current) <= 1) {
				programmaticTop.current = null;
				return;
			}
			programmaticTop.current = null;
			scrollTarget.current = null;
		};
		scroller.addEventListener("scroll", onScroll, { passive: true });
		return () => scroller.removeEventListener("scroll", onScroll);
	}, [hasText]);

	// Keep this restore in useLayoutEffect: WebKit snaps scrollTop to 0 on live reload even though Chromium preserves it.
	useLayoutEffect(() => {
		const prevTop = preCommitTop.current;
		preCommitTop.current = null;
		if (text === undefined || scrollTarget.current === null) return;
		if (!isViewerVisible(rootRef.current) || Date.now() > scrollTarget.current.expiresAt) {
			scrollTarget.current = null;
			return;
		}
		const scroller = findScrollContainer(rootRef.current);
		if (scroller === null) {
			scrollTarget.current = null;
			return;
		}
		const target = scrollTarget.current.top;
		scroller.scrollTop = target;
		if (prevTop === null || scroller.scrollTop !== prevTop) {
			programmaticTop.current = scroller.scrollTop;
		}
		const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
		if (maxScroll >= target || Math.abs(scroller.scrollTop - target) <= 1) {
			scrollTarget.current = null;
		}
	}, [text]);

	useLayoutEffect(() => {
		const root = rootRef.current;
		if (root === null) return;
		for (const cb of root.querySelectorAll<HTMLElement>('[role="checkbox"]')) {
			cb.tabIndex = -1;
			cb.setAttribute("aria-disabled", "true");
		}
	}, [text]);

	const parsed = useMemo(() => {
		if (text === undefined) return undefined;
		return {
			active: utf8ByteLength(text) <= MAX_YMD_BYTES,
			...splitFrontmatter(text),
		};
	}, [text]);

	const plainFallback =
		parsed === undefined ? null : <Markdown components={imageLinks} tasks={READ_ONLY_TASKS} text={parsed.body} />;

	return (
		<>
			<FilePoller
				cantShow={t("cantShow")}
				file={file}
				onBeforeTextChange={handleBeforeTextChange}
				onReset={handleReset}
				onStale={setStale}
				onStatus={onStatus}
				onText={setText}
				rootRef={rootRef}
			/>
			{parsed === undefined ? null : (
				<div className={styles.page} data-ymd={parsed.active ? "on" : "over-limit"} ref={rootRef}>
					{stale === null ? null : (
						<div className={styles.staleBanner} data-ymd-stale={stale} role="status">
							{t(stale === "missing" ? "staleMissing" : "staleUnreadable")}
						</div>
					)}
					{parsed.frontmatter === undefined ? null : (
						<details
							className={styles.frontmatter}
							data-ymd-frontmatter=""
							onToggle={(event) => setFrontmatterOpen(event.currentTarget.open)}
							open={frontmatterOpen}
						>
							<summary>{t("frontmatter")}</summary>
							<pre>{parsed.frontmatter}</pre>
						</details>
					)}
					<YmdErrorBoundary fallback={plainFallback} resetKey={parsed.body}>
						<Markdown components={parsed.active ? YMD_COMPONENTS : imageLinks} tasks={READ_ONLY_TASKS} text={parsed.body} />
					</YmdErrorBoundary>
				</div>
			)}
		</>
	);
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	fileViewer(self, {
		viewer: ymdPlugin.id("rendered"),
		title: messages.message("ymd"),
		extensions: ["md", "markdown", "mdown", "mkd"],
		holds: "text",
		component: Viewer,
	});
});
