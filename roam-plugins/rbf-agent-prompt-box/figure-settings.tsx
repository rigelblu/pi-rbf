// "Context and cost", a page in his own settings: for each model, what stands under the box.

import { Switch, Text } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import type { ModelInfo, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { ErrorLine, RowHeading, useAction, useHeld, useMessages, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useEffect, useRef, useState } from "react";
import { Figures, hasPrice, keyOf, type Part, type Shown, shownFor, startsWith, type Switches, turned } from "./figure-rules.ts";
import { messages } from "./plugin.ts";
import { useLogin } from "./use-login.ts";
import styles from "./web.module.css";

const INFO = ["info"] as const;
const CURRENT = ["current"] as const;

type Change = (switches: Switches) => Switches;

/** His switches, and a way to change them. Saves go one after the other, each from the last one that worked, so two quick presses both count. */
function useSwitches() {
	const hold = useHeld(MyPreferences, { key: Figures.name }, CURRENT);
	const action = useAction();
	const current = hold.kind === "ready" ? hold.held.data.current : undefined;
	const set = hold.kind === "ready" ? hold.held.plain.set : undefined;
	const [saved, setSaved] = useState<Switches>();
	const [waiting, setWaiting] = useState<readonly Change[]>([]);
	const last = useRef<Switches>(undefined);
	const line = useRef<Promise<void>>(Promise.resolve());
	const keep = (switches: Switches) => {
		last.current = switches;
		setSaved(switches);
	};
	useEffect(() => {
		if (current === undefined) return;
		// Another window's change counts too, also while a save of ours is out.
		keep(readPreferenceValue(Figures, current));
	}, [current, waiting.length === 0]);
	/** Answers why it couldn't be saved. The switch is back then. */
	const change = (make: Change): Promise<string | undefined> => {
		setWaiting((was) => [...was, make]);
		let why: string | undefined;
		line.current = line.current.then(async () => {
			const next = make(last.current ?? {});
			const result = await action.overlap((ctx) => set!({ version: Figures.version, value: next }, ctx));
			if (result.kind === "done") keep(next);
			else why = result.error;
			setWaiting((was) => was.filter((one) => one !== make));
		});
		return line.current.then(() => why);
	};
	return {
		switches: saved && waiting.reduce<Switches>((switches, make) => make(switches), saved),
		change: set === undefined ? undefined : change,
	};
}

export function FigureSettings() {
	const { t } = useMessages(messages);
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const info = pi.kind === "ready" ? pi.held.data.info : undefined;
	const id = info?.present === true ? info.workspace : undefined;
	const offered = useSessionModels(id, "new");
	const { switches, change } = useSwitches();
	const providers = offered.kind === "ready" ? offered.rows.filter(({ models }) => models.length > 0) : undefined;
	return (
		<div className={styles.settings} data-rbf-figure-settings="">
			<Text className={styles.hint}>{t("figuresHint")}</Text>
			<ErrorLine text={offered.kind === "failed" ? offered.error : offered.kind === "unavailable" ? offered.why : undefined} />
			{providers?.length === 0 ? <Text className={styles.hint}>{t("noModels")}</Text> : null}
			{id === undefined || switches === undefined ? null : providers?.map((rows) => <Provider change={change} key={rows.provider} pi={id} rows={rows} switches={switches} />)}
		</div>
	);
}

type Changing = { readonly switches: Switches; readonly change: ((make: Change) => Promise<string | undefined>) | undefined };

function Provider({ pi, rows: { provider, name, models }, ...changing }: Changing & { readonly pi: WorkspaceId; readonly rows: ProviderRows }) {
	const login = useLogin(pi, provider);
	if (login === undefined) return null;
	return (
		<section>
			<RowHeading>{name}</RowHeading>
			{models.map((model) => (
				<Model key={model.model} model={model} provider={provider} starts={login === null ? { context: true, cost: false } : startsWith(model.cost, login)} {...changing} />
			))}
		</section>
	);
}

function Model({ provider, model: { model, name, cost }, starts, switches, change }: Changing & { readonly provider: string; readonly model: ModelInfo; readonly starts: Shown }) {
	const { t } = useMessages(messages);
	const key = keyOf(provider, model);
	const shown = shownFor(switches, key, starts);
	const [errors, setErrors] = useState<Partial<Record<Part, string>>>({});
	const press = (part: Part, on: boolean) => {
		setErrors((was) => ({ ...was, [part]: undefined }));
		void change?.((was) => turned(was, key, part, on, starts)).then((why) => setErrors((was) => ({ ...was, [part]: why })));
	};
	const one = (part: Part) => (
		<label className={styles.switch}>
			{t(part)}
			<Switch.Root
				aria-label={t("switchName", t(part), name)}
				checked={shown[part]}
				data-rbf-switch={`${part} ${model}`}
				disabled={change === undefined}
				onCheckedChange={(on) => press(part, on)}
			>
				<Switch.Thumb />
			</Switch.Root>
		</label>
	);
	return (
		<>
			<div className={styles.figureRow} data-rbf-figure-row={model}>
				<span className={styles.modelName}>{name}</span>
				{one("context")}
				{/* Roam would say $0.00 for it. */}
				{hasPrice(cost) ? one("cost") : <span className={styles.switch} />}
			</div>
			<ErrorLine text={errors.context ?? errors.cost} />
		</>
	);
}
