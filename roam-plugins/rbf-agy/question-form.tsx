// A question with options, drawn with Roam's own parts. It knows nothing about AGY: what it says comes in as `words`, so another agent's question can use it.
import { Button, Checkbox, Field, Fieldset, Form, Radio, SelectionControlAndLabel, Separator, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import type { RequestFormProps } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { type Askable, checkFits, type Given, misfit } from "./lib/question-typed.ts";
import styles from "./question-form.module.css";

export type QuestionOption = { readonly name: string; readonly gain: string; readonly cost: string; readonly recommended: boolean };
export type QuestionInput = {
	readonly message: string;
	readonly check: boolean;
	readonly questions: readonly (Omit<Askable, "options"> & { readonly text: readonly string[]; readonly options: readonly QuestionOption[]; readonly says: string })[];
};
export type QuestionAnswer = { readonly how: "answer" | "check"; readonly answers: readonly Given[] };
export type QuestionWords = {
	readonly [name in "send" | "checkFirst" | "checkFirstHint" | "askInChat" | "recommended" | "ownAnswer" | "noteOrOwn" | "note" | "own" | "yourAnswer" | "tryAgainAny" | "tooLong" | "notSaved" | "meanwhile" | "checked"]: string;
} & { readonly [name in "yourAnswerThat" | "tryAgain"]: (fits: string) => string };
type Question = QuestionInput["questions"][number];

const OWN = "own";
const BLANK: Given = { picks: [], text: "" };

/** What a person has picked and typed, by request, for as long as the page is open: the form goes away when they look at another chat. */
const kept = new Map<string, QuestionAnswer>();
/** How tall each open card was. Roam builds the form anew once it is answered. */
const heights = new Map<string, number>();

function Option({ at, option, look, words, children }: { readonly at: number; readonly option: QuestionOption; readonly look: string; readonly words: QuestionWords; readonly children: ReactNode }) {
	const why = [option.gain, option.cost].filter(Boolean).join(" / ");
	return (
		<SelectionControlAndLabel control={children}>
			<span className={`${styles.option} ${look}`}>
				{at}. <bdi>{option.name}</bdi>
				{option.recommended ? <span className={styles.quiet}> · {words.recommended}</span> : null}
				{why === "" ? null : <span className={styles.why}>{why}</span>}
			</span>
		</SelectionControlAndLabel>
	);
}

type AskProps = {
	readonly question: Question;
	readonly given: Given;
	readonly change: (given: Given) => void;
	readonly words: QuestionWords;
	readonly disabled: boolean;
	readonly answered: boolean;
	readonly compact: boolean;
	/** Whether to say what is wrong with the answer. Not before a first Send. */
	readonly tried: boolean;
	readonly heading: boolean;
};

function Ask({ question, given, change, words, disabled, answered, compact, tried, heading }: AskProps) {
	const errorId = useId();
	const field = useRef<HTMLTextAreaElement>(null);
	const [own, setOwn] = useState(false);
	const { kind, options, writeIn, says, text } = question;
	const typed = kind === "text" || kind === "number";
	const wrong = misfit(question, given);
	const error = wrong === "long" ? words.tooLong : tried && wrong === "wrong" ? (says === "" ? words.tryAgainAny : words.tryAgain(says)) : undefined;
	const [pick] = given.picks;
	const chosen = pick !== undefined ? String(pick) : own || given.text.trim() !== "" ? OWN : "";
	const label = typed ? (says === "" ? words.yourAnswer : words.yourAnswerThat(says)) : given.picks.length > 0 ? words.note : chosen === OWN ? words.own : words.noteOrOwn;
	/** Once answered, what he picked stands out and the rest is grey. Not by disabling them: Roam then fades his pick too. */
	const lookOf = (picked: boolean) => (!answered ? "" : picked ? styles.mine! : styles.rest!);
	const choose = (value: string) => {
		setOwn(value === OWN);
		change({ ...given, picks: value === OWN ? [] : [Number(value)] });
		if (value === OWN) field.current?.focus();
	};
	const tick = (at: number, on: boolean) => change({ ...given, picks: on ? [...given.picks, at].sort((a, b) => a - b) : given.picks.filter((each) => each !== at) });
	return (
		<Stack align="stretch" gap={compact ? "small" : "medium"}>
			{heading ? <Text className={styles.words}>{text[0]}</Text> : null}
			{text[1] === undefined ? null : <Text className={styles.quiet}>{text[1]}</Text>}
			{typed ? null : (
				<Fieldset.Root aria-label={text[0]} disabled={disabled && !answered} render={kind === "many" ? undefined : <Radio.Group readOnly={answered} aria-label={text[0]} onValueChange={(value) => choose(String(value))} value={chosen} />}>
					<Stack align="stretch" gap={compact ? "xxSmall" : "small"}>
						{options.map((option, i) => (
							<Option key={i} at={i + 1} option={option} look={lookOf(given.picks.includes(i + 1))} words={words}>
								{kind === "many" ? (
									<Checkbox.Root data-question-pick={i + 1} readOnly={answered} checked={given.picks.includes(i + 1)} onCheckedChange={(on) => tick(i + 1, on === true)}>
										<Checkbox.Indicator />
									</Checkbox.Root>
								) : (
									<Radio.Root data-question-pick={i + 1} value={String(i + 1)}>
										<Radio.Indicator />
									</Radio.Root>
								)}
							</Option>
						))}
						{writeIn && kind === "one" ? (
							<SelectionControlAndLabel
								control={
									<Radio.Root data-question-pick={OWN} value={OWN}>
										<Radio.Indicator />
									</Radio.Root>
								}
							>
								<span className={lookOf(chosen === OWN)}>{words.ownAnswer}</span>
							</SelectionControlAndLabel>
						) : null}
					</Stack>
				</Fieldset.Root>
			)}
			{typed || writeIn ? (
				<Field.Root invalid={error !== undefined}>
					<TextArea ref={field} aria-label={label} aria-describedby={error === undefined ? undefined : errorId} placeholder={answered ? undefined : label} disabled={disabled && !answered} readOnly={answered} onValueChange={(text) => change({ ...given, text })} rows={compact ? 2 : 4} value={given.text} />
				</Field.Root>
			) : null}
			{error === undefined ? null : (
				<Text className={styles.error} id={errorId} role="alert">
					{error}
				</Text>
			)}
		</Stack>
	);
}

type FormProps = RequestFormProps<QuestionInput, QuestionAnswer> & { readonly words: QuestionWords };

export function QuestionForm({ request, input, compact, status, mine, draft, setDraft, canAnswer, answer, decline, refreshing, pending, failed, words }: FormProps) {
	const box = useRef<HTMLDivElement>(null);
	const place = `${request} ${compact}`;
	const [tried, setTried] = useState(false);
	const open = canAnswer || (refreshing && status === "open");
	const checked = !open && mine?.how === "check";
	const given = open ? ((draft ?? kept.get(request))?.answers ?? input.questions.map(() => BLANK)) : checked ? undefined : mine?.answers;
	const drawn = given !== undefined;
	// While his answer stays drawn, the card stays as tall as it was, so nothing moves under the pointer. Roam adds a line of its own to an answered card.
	useLayoutEffect(() => {
		const form = box.current;
		const card = form?.parentElement;
		if (!form || !card) return;
		if (open) {
			const sized = new ResizeObserver(() => heights.set(place, card.offsetHeight));
			sized.observe(card);
			return () => sized.disconnect();
		}
		form.style.minBlockSize = "";
		const tall = heights.get(place);
		if (drawn && tall !== undefined) form.style.minBlockSize = `${Math.max(form.offsetHeight, tall - (card.offsetHeight - form.offsetHeight))}px`;
	}, [open, drawn, place]);
	useEffect(() => {
		if (status !== "open") kept.delete(request);
	}, [status, request]);
	if (!drawn)
		return (
			<div ref={box} data-question-answered={status}>
				{checked ? <Text className={styles.words}>{[words.checked, mine.answers[0]?.text.trim()].filter(Boolean).join("\n")}</Text> : null}
			</div>
		);
	const change = (at: number, one: Given) => {
		if (!open) return;
		const next: QuestionAnswer = { how: "answer", answers: given.map((each, i) => (i === at ? one : each)) };
		kept.set(request, next);
		setDraft(next);
	};
	const misfits = input.questions.map((question, i) => misfit(question, given[i] ?? BLANK));
	const mineSoFar = given.map(({ text }) => text.trim()).filter(Boolean).join("\n");
	const busy = pending || !canAnswer;
	const send = () => {
		if (busy || misfits.includes("none")) return;
		setTried(true);
		if (misfits.every((each) => each === undefined)) void answer({ how: "answer", answers: given.map(({ picks, text }) => ({ picks: [...picks], text })) });
	};
	const check = () => void answer({ how: "check", answers: input.questions.map((_question, i) => ({ picks: [], text: i === 0 ? mineSoFar : "" })) });
	return (
		<div ref={box} {...(open ? { "data-question-form": "" } : { "data-question-answered": status })}>
			<Form onFormSubmit={send}>
				<div className={styles.form}>
					{input.message === "" ? null : <Text className={styles.quiet}>{input.message}</Text>}
					{input.questions.map((question, i) => (
						<Stack key={i} align="stretch" gap="medium">
							{i === 0 ? null : <Separator />}
							<Ask question={question} given={given[i] ?? BLANK} change={(one) => change(i, one)} words={words} disabled={!open || pending} answered={!open} compact={compact} tried={open && tried} heading={input.questions.length > 1} />
						</Stack>
					))}
					{open && failed ? (
						<Text className={styles.error} role="alert">
							{words.notSaved}
						</Text>
					) : null}
					{open ? (
						<div className={styles.actions}>
							{/* A declined card can't carry his words, so it's off while there are any. */}
							<Button className={styles.first} data-question-chat="" hierarchy="tertiary" disabled={busy || mineSoFar !== ""} onClick={() => void decline()}>
								{words.askInChat}
							</Button>
							{input.check ? (
								<Button data-question-check="" hierarchy="secondary" title={words.checkFirstHint} disabled={busy || !checkFits(mineSoFar)} onClick={check}>
									{words.checkFirst}
								</Button>
							) : null}
							<Button data-question-send="" type="submit" disabled={busy || misfits.includes("none")} pending={pending}>
								{words.send}
							</Button>
						</div>
					) : null}
					{/* In the Inbox there's nothing below it to type in. */}
					{open && compact ? <Text className={styles.quiet}>{words.meanwhile}</Text> : null}
				</div>
			</Form>
		</div>
	);
}
