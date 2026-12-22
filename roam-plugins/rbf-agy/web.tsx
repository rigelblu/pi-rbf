import { CodeSnippet, Notice, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, type Static, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, requestForm, RowList, TerminalIcon, type ThingSettingsProps, thingPage, useAction, useMessageText } from "@earendil-works/pi-roam/v1/web";
import { ModelsRefreshedRow, ModelsRow } from "@earendil-works/pi-roam/v1/web/providers";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { Agy, Approval, LineEntry, RefusedEntry, WakeEntry } from "./contract.ts";
import { line, messages, refusal } from "./messages.ts";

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

const CODE = { whiteSpace: "pre-wrap", fontFamily: "var(--semantic-font-family-code, ui-monospace, monospace)" } as const;
const WORD = { display: "inline-block", maxInlineSize: "100%", overflowWrap: "anywhere" } as const;
const SMALL = { display: "block", overflowWrap: "anywhere", font: "var(--semantic-typography-ui-secondary)" } as const;

function Asked({ input: { kind, what, more } }: { readonly input: Static<typeof Approval.input> }) {
	const text = useMessageText();
	return (
		<>
			<span style={SMALL}>{text(messages.message(kind))}</span>
			{kind === "askOther" ? (
				what
			) : (
				<span data-agy-asks="" style={CODE}>
					{/* Each word on its own, or a line could end inside `--no-audit`. */}
					{what.split(/(\s+)/).map((part, nth) => (
						<span key={nth} style={/^\s*$/.test(part) ? undefined : WORD}>
							{part}
						</span>
					))}
				</span>
			)}
			{more.map((line, nth) => (
				<span key={nth} style={SMALL}>
					{line}
				</span>
			))}
		</>
	);
}

export default defineFacet((_host, self) => {
	thingPage(self, Agy, {
		title: messages.message("agy"),
		icon: TerminalIcon,
		views: [],
		configuration: true,
		settings: { component: Settings, read: SETTINGS_READ },
	});
	entryRenderer(self, LineEntry, function Line({ entry }) {
		return <Text>{useMessageText()(line(entry.data))}</Text>;
	});
	entryRenderer(self, WakeEntry, function Wake() {
		return <Text>{useMessageText()(messages.message("wake"))}</Text>;
	});
	entryRenderer(self, RefusedEntry, function Refused({ entry: { data } }) {
		return (
			<Notice.Root live={false} semantic="negative">
				<Notice.Icon />
				<Notice.Title>{useMessageText()(refusal(data))}</Notice.Title>
			</Notice.Root>
		);
	});
	requestForm(self, Approval, undefined, { icon: TerminalIcon, description: Asked });
	self.contribute(Translations, messages.translations);
});
