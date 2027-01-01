import { Button, Chip, CodeSnippet, Collapsible, InlineCode, Meter, Notice, Stack, Text, Ticker } from "@earendil-works/elanor-react";
import { defineFacet, type MessageData, type Static, Translations } from "@earendil-works/pi-roam/v1";
import {
	BuildIcon,
	ChatBubbleIcon,
	createPortal,
	EditIcon,
	ErrorLine,
	ExpandLessIcon,
	ExpandMoreIcon,
	PageConnection,
	Popover,
	type RequestFormProps,
	requestForm,
	RowList,
	SmartToyIcon,
	TerminalIcon,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useHeld,
	useMessages,
	useMessageText,
	usePopup,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { ModelsRefreshedRow, ModelsRow } from "@earendil-works/pi-roam/v1/web/providers";
import { type CardCall, type ComposerButtonProps, composerPart, entryRenderer, type ItemCall, type Label, toolCard, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { Component, type ComponentType, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Agy, AgyNow, AgyQuestion, Approval, LineEntry, RefusedEntry, STEP_TOOL, type StepState, WakeEntry } from "./contract.ts";
import { line, messages, refusal } from "./messages.ts";
import { type QuestionAnswer, QuestionForm, type QuestionInput, type QuestionWords } from "./question-form.tsx";
import styles from "./web.module.css";

const SETTINGS_READ = ["info", "models", "modelsRefreshedAt"] as const;

function Settings({ held, readOnly }: ThingSettingsProps<typeof Agy, typeof SETTINGS_READ>) {
	const text = useMessageText();
	const { info, models, modelsRefreshedAt } = held.data;
	const refresh = readOnly ? undefined : held.can.manage?.refreshModels;
	const refreshing = useAction(held.can.manage);
	return (
		<Stack align="stretch" gap="small">
			{info.catalog.kind === "failed" ? (
				<Notice.Root data-agy-problem={info.catalog.message.key} defaultOpen live={false} semantic="negative">
					<Notice.Icon />
					<Notice.Title>{text(info.catalog.message)}</Notice.Title>
					{info.catalog.details === "" ? null : (
						<Notice.Detail>
							<CodeSnippet>{info.catalog.details}</CodeSnippet>
						</Notice.Detail>
					)}
				</Notice.Root>
			) : null}
			<RowList>
				{info.catalog.kind === "failed" ? null : <ModelsRow models={models.rows} providerName={info.providerName} />}
				<ModelsRefreshedRow
					refresh={refresh && { run: () => void refreshing.run((ctx) => refresh({}, ctx)), pending: refreshing.pending }}
					refreshedAt={modelsRefreshedAt}
				/>
			</RowList>
			<ErrorLine text={refreshing.error} />
		</Stack>
	);
}

type SafeProps = { readonly plain: readonly unknown[]; readonly children: ReactNode };

/** Without this, one part that can't be drawn takes the whole chat away: Roam catches errors only around a page. */
class Safe extends Component<SafeProps, { readonly failed: boolean }> {
	override state = { failed: false };
	static getDerivedStateFromError = () => ({ failed: true });
	override render() {
		if (!this.state.failed) return this.props.children;
		return <span className={styles.plain}>{this.props.plain.filter((each) => typeof each === "string").join("\n")}</span>;
	}
}

const safe =
	<P extends object>(Part: ComponentType<P>, plain: (props: P) => readonly unknown[]) =>
	(props: P) => (
		<Safe plain={plain(props)}>
			<Part {...props} />
		</Safe>
	);

type What = { readonly kind: "command" | "edit" | "question" | "subagent" | "tool"; readonly whole: string; readonly short: string; readonly task?: string };

/** What a stored step did. Its fields may be missing: another version of the plugin may have stored it. */
function whatOf({ args }: CardCall): What | undefined {
	const { command, file, kind, task, title } = args.kind === "object" ? args.value : {};
	if (typeof command === "string") return { kind: "command", whole: command, short: command };
	if (kind === "edit" && typeof file === "string") return { kind: "edit", whole: file, short: file.split("/").findLast((part) => part !== "") ?? file };
	if (kind === "subagent" && typeof title === "string") return { kind: "subagent", whole: title, short: title, ...(typeof task === "string" ? { task } : {}) };
	return typeof title === "string" ? { kind: kind === "question" ? "question" : "tool", whole: title, short: title } : undefined;
}

/** For a step without a row of its own yet: Roam draws it, and an error here would take the whole chat away. */
function label(call: CardCall, verbs: { readonly [kind in What["kind"]]?: "running" | "editing" | "asking" | "sending" | "subagent" } = {}): Label {
	const { kind, short } = whatOf(call) ?? { kind: "tool", short: STEP_TOOL };
	const verb = verbs[kind];
	return { kind: kind === "question" || kind === "subagent" ? "tool" : kind, verb: verb === undefined ? messages.message("itself", short) : messages.message(verb), object: short };
}

const ICONS = { command: TerminalIcon, edit: EditIcon, question: ChatBubbleIcon, subagent: SmartToyIcon, tool: BuildIcon };
const RAN = { command: "ran", edit: "edited", question: "asked", subagent: "sent", tool: undefined } as const;
const STARTED = { command: "started", edit: "startedEditing", question: "asked", subagent: "subagent", tool: "started" } as const;
const VERBS = { ran: RAN, failed: { ...RAN, subagent: "didntSend" }, no: { command: "didntRun", edit: "didntEdit", question: "asked", subagent: "didntSend", tool: "didntRun" }, left: STARTED, unknown: STARTED } as const;

const SHOWN_LINES = 12;

/** The end of a long output, because that's where a command says what went wrong. */
function Output({ output }: { readonly output: string }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const lines = output.replace(/\n$/, "").split("\n");
	const long = lines.length > SHOWN_LINES;
	return (
		<>
			<CodeSnippet className={styles.output} data-cut={long && !open ? "" : undefined}>
				{(open ? lines : lines.slice(-SHOWN_LINES)).join("\n")}
			</CodeSnippet>
			{long ? (
				<Button className={styles.more} hierarchy="tertiary" density="compact" iconEnd={open ? <ExpandLessIcon /> : <ExpandMoreIcon />} aria-expanded={open} onClick={() => setOpen(!open)}>
					{t(open ? "showLess" : "showMore")}
				</Button>
			) : null}
		</>
	);
}

function StepRow({ call }: { readonly call: ItemCall }) {
	const { t } = useMessages(messages);
	const item = useRef<HTMLSpanElement>(null);
	const [cut, setCut] = useState(false);
	const what = whatOf(call);
	const { state } = call.details as { readonly state: StepState };
	if (what === undefined || !(state in VERBS)) throw new Error("AGY: a stored step has fields this version can't read");
	const verb = VERBS[state][what.kind];
	const Icon = ICONS[what.kind];
	const code = what.kind === "command";
	const subagent = what.kind === "subagent";
	const failed = state === "failed";
	const measure = (open: boolean) => open && setCut(what.whole !== what.short || what.whole.includes("\n") || item.current!.scrollWidth > item.current!.clientWidth);
	return (
		<Collapsible.Root className={styles.row} onOpenChange={measure}>
			<Ticker.Root active={false} live={false}>
				<Ticker.Line className={styles.line} data-agy-step={state} render={(line) => <Collapsible.Trigger {...line} />}>
					<Ticker.Viewport>
						<Ticker.Item ref={item} value="step" semantic={failed ? "negative" : "neutral"}>
							<Icon />
							{verb === undefined ? null : (
								<>
									<span className={styles.verb}>{t(verb)}</span>{" "}
								</>
							)}
							{code ? <InlineCode variant="plain">{what.short}</InlineCode> : <bdi>{what.short}</bdi>}
							{failed && !subagent ? ` · ${t("failed")}` : null}
						</Ticker.Item>
					</Ticker.Viewport>
					<Ticker.End aria-hidden>
						<ExpandMoreIcon className={styles.fold} />
					</Ticker.End>
				</Ticker.Line>
			</Ticker.Root>
			<Collapsible.Panel className={styles.opened}>
				{cut ? <Text className={styles.quiet}>{code ? <InlineCode variant="plain">{what.whole}</InlineCode> : what.whole}</Text> : null}
				{what.task === undefined ? null : <Text className={styles.quiet}>{what.task}</Text>}
				{subagent && state === "ran" ? null : state === "ran" || failed ? <Output output={call.output ?? ""} /> : <Text className={styles.quiet}>{call.output}</Text>}
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}

function Asked({ input: { kind, what, more } }: { readonly input: Static<typeof Approval.input> }) {
	const text = useMessageText();
	return (
		<>
			<span className={styles.small}>{text(messages.message(kind))}</span>
			{kind === "askOther" ? (
				what
			) : (
				<span data-agy-asks="" className={styles.asked}>
					{/* Each word on its own, or a line could end inside `--no-audit`. */}
					{what.split(/(\s+)/).map((part, nth) => (
						<span key={nth} className={/^\s*$/.test(part) ? undefined : styles.word}>
							{part}
						</span>
					))}
				</span>
			)}
			{more.map((line, nth) => (
				<span key={nth} className={styles.small}>
					{line}
				</span>
			))}
		</>
	);
}

function AskedForm(props: RequestFormProps<QuestionInput, QuestionAnswer>) {
	const { t } = useMessages(messages);
	const plain = ["send", "checkFirst", "checkFirstHint", "askInChat", "recommended", "ownAnswer", "noteOrOwn", "note", "own", "yourAnswer", "tryAgainAny", "tooLong", "notSaved", "meanwhile", "checked"] as const;
	const words = { ...Object.fromEntries(plain.map((name) => [name, t(name)])), yourAnswerThat: (fits: string) => t("yourAnswerThat", fits), tryAgain: (fits: string) => t("tryAgain", fits) } as QuestionWords;
	return <QuestionForm {...props} words={words} />;
}

type Words = { readonly words: MessageData };
const Quiet = ({ words }: Words) => <Text className={styles.quiet}>{useMessageText()(words)}</Text>;

const Refused = ({ words }: Words) => (
	<Notice.Root live={false} semantic="negative">
		<Notice.Icon />
		<Notice.Title>{useMessageText()(words)}</Notice.Title>
	</Notice.Root>
);

const NOW_READ = ["subagents"] as const;
const CONTEXT_READ = ["context"] as const;
const MODEL_READ = ["model"] as const;

function Subagents({ where: { session, conversation } }: ComposerButtonProps) {
	return session === undefined || conversation === undefined ? null : <SubagentCount session={session} conversation={conversation} />;
}

type Where = Required<Pick<ComposerButtonProps["where"], "session" | "conversation">>;

/** The subagents at work, above the text box. Roam has no place for a plugin there, so this looks for the composer's header, and stays under the box when Roam has moved it. */
function SubagentCount({ session, conversation }: { readonly [key in keyof Where]: NonNullable<Where[key]> }) {
	const { t } = useMessages(messages);
	const hold = useHeld(AgyNow, { session, conversation }, NOW_READ);
	// The hold keeps its last value while the page has lost Roam, and nobody would update that count.
	const connected = useRegistry(PageConnection) === "connected";
	const names = connected && hold.kind === "ready" ? hold.held.data.subagents : [];
	const here = useRef<HTMLSpanElement>(null);
	const [header, setHeader] = useState<Element | null>();
	const shows = names.length > 0;
	useLayoutEffect(() => {
		if (!shows) return setHeader(undefined);
		const first = here.current?.closest("[data-composer-below]")?.previousElementSibling?.firstElementChild;
		// Without its header, the composer's first part is the text field.
		setHeader(first?.nextElementSibling?.matches("[data-composer-field]") ? first : null);
	}, [shows]);
	if (!shows) return null;
	// Leave nothing in the slot once the place is found: the row under the box takes room as soon as it holds something.
	if (header === undefined) return <span ref={here} hidden />;
	const count = (
		<Chip.Root variant="soft" className={styles.subagents} data-agy-subagents={names.length}>
			<Chip.Icon>
				<WorkingMark working />
			</Chip.Icon>
			<Chip.Label>
				{t("subagentsRunning", names.length)} <span className={styles.names}>· {names.flatMap((name, nth) => [nth === 0 ? "" : ", ", <bdi key={nth}>{name}</bdi>])}</span>
			</Chip.Label>
		</Chip.Root>
	);
	return header === null ? count : createPortal(count, header);
}

function ContextHere({ where: { session, conversation } }: ComposerButtonProps) {
	return session === undefined || conversation === undefined ? null : <ContextFigure session={session} conversation={conversation} />;
}

/** How Roam's own figure looks here, by its classes: in Roam's box and in Tom's. */
type Roams = { readonly figures: Element; readonly button: string; readonly meter: string; readonly track: string; readonly neutral: string };

/** AGY's own count, in the place of Roam's: Roam only guesses it from the text. Once it's drawn, web.module.css hides Roam's, so Roam's is back when this one can't be drawn. */
function ContextFigure({ session, conversation }: { readonly [key in keyof Where]: NonNullable<Where[key]> }) {
	const { t } = useMessages(messages);
	const now = useHeld(AgyNow, { session, conversation }, CONTEXT_READ);
	const choice = useHeld(ConversationChoice, { session, conversation }, MODEL_READ);
	const popup = usePopup();
	const here = useRef<HTMLSpanElement>(null);
	const [roams, setRoams] = useState<Roams>();
	const held = now.kind === "ready" ? now.held.data.context : null;
	const picked = choice.kind === "ready" ? choice.held.data.model?.provider : undefined;
	// Another model gets the chat's text, not what AGY holds, and Roam's own guess is right for it.
	const context = held !== null && held.provider === picked ? held : null;
	useLayoutEffect(() => {
		const figures = here.current?.closest("[data-composer-below]")?.previousElementSibling?.querySelector("[data-composer-figures]");
		const button = figures?.querySelector('[data-figure="context"]:not([data-agy-context])');
		const meter = button?.firstElementChild;
		if (!figures || !button) return setRoams(undefined);
		setRoams((was) => (was?.figures === figures ? was : { figures, button: button.className, meter: meter?.className ?? "", track: meter?.firstElementChild?.className ?? "", neutral: meter?.firstElementChild?.firstElementChild?.className ?? "" }));
	});
	const mark = <span ref={here} hidden />;
	if (context === null || roams === undefined) return mark;
	const { used, limit, size } = context;
	const share = Math.min((used ?? 0) / limit, 1);
	const semantic = share < 0.8 ? "neutral" : share < 0.95 ? "warning" : "negative";
	return (
		<>
			{mark}
			{createPortal(
				<Popover.Root popup={popup}>
					<Popover.Trigger aria-label={used === null ? t("unknownName", limit) : t("contextName", used, limit)} className={`${roams.button} ${styles.context}`} data-figure="context" data-agy-context="" data-agy-compacts={limit < size ? "" : undefined}>
						<Meter.Root aria-hidden className={roams.meter} render={<span />} semantic={semantic} value={share * 100}>
							<Meter.Track className={roams.track} render={<span />}>
								<Meter.Indicator className={semantic === "neutral" ? roams.neutral : undefined} render={<span />} />
							</Meter.Track>
						</Meter.Root>
						<span data-figure-value="">
							{used === null ? t("noTokens") : t("tokens", used)}
							{t("ofLimit", limit)}
						</span>
						{used === null ? <span data-figure-loading="" hidden /> : null}
					</Popover.Trigger>
					<Popover.Portal>
						<Popover.Positioner align="end" side="top" sideOffset={4}>
							<Popover.Popup data-agy-context-detail="">
								<Popover.Title>{t("context")}</Popover.Title>
								<Text>{used === null ? t("newSize") : t("usedOf", used, limit)}</Text>
								{limit < size ? <Text className={styles.quiet}>{t("shortensAt", limit)}</Text> : null}
							</Popover.Popup>
						</Popover.Positioner>
					</Popover.Portal>
				</Popover.Root>,
				roams.figures,
			)}
		</>
	);
}

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "below", part: "rbf.agy.subagents", component: safe(Subagents, () => []) });
	composerPart(self, { slot: "below", part: "rbf.agy.context", component: safe(ContextHere, () => []) });
	thingPage(self, Agy, {
		title: messages.message("agy"),
		icon: TerminalIcon,
		views: [],
		configuration: true,
		settings: { component: Settings, read: SETTINGS_READ },
	});
	entryRenderer(self, LineEntry, safe(({ entry }) => <Quiet words={line(entry.data)} />, ({ entry }) => ["AGY", entry.data?.reason]));
	entryRenderer(self, WakeEntry, safe(() => <Quiet words={messages.message("wake")} />, () => ["AGY"]));
	entryRenderer(self, RefusedEntry, safe(({ entry }) => <Refused words={refusal(entry.data)} />, ({ entry }) => ["AGY", entry.data?.reason]));
	requestForm(self, Approval, undefined, { icon: TerminalIcon, description: safe(Asked, ({ input }) => [Approval.describeInput(input)]) });
	requestForm(self, AgyQuestion, safe(AskedForm, ({ input }) => input.questions.flatMap(({ text, options }) => [text[0], ...options.map(({ name }, i) => `${i + 1}. ${name}`)])), { icon: ChatBubbleIcon, keepDraft: true });
	toolCard(self, STEP_TOOL, {
		running: (call) => label(call, { command: "running", edit: "editing", question: "asking", subagent: "sending" }),
		describe: (call) => label(call, { subagent: "subagent" }),
		input: () => null,
		standalone: true,
		item: safe(StepRow, ({ call }) => [whatOf(call)?.whole ?? STEP_TOOL, call.output]),
	});
	self.contribute(Translations, messages.translations);
});
