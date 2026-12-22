import { CodeSnippet, Notice, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { ErrorLine, RowList, TerminalIcon, type ThingSettingsProps, thingPage, useAction, useMessageText } from "@earendil-works/pi-roam/v1/web";
import { ModelsRefreshedRow, ModelsRow } from "@earendil-works/pi-roam/v1/web/providers";
import { entryRenderer } from "@earendil-works/pi-roam/v1/web/transcript";
import { Agy, LineEntry, RefusedEntry } from "./contract.ts";
import { messages, refusal } from "./messages.ts";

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

export default defineFacet((_host, self) => {
	thingPage(self, Agy, {
		title: messages.message("agy"),
		icon: TerminalIcon,
		views: [],
		configuration: true,
		settings: { component: Settings, read: SETTINGS_READ },
	});
	entryRenderer(self, LineEntry, function Line({ entry }) {
		return <Text>{useMessageText()(messages.message(entry.data.reason))}</Text>;
	});
	entryRenderer(self, RefusedEntry, function Refused({ entry: { data } }) {
		const text = useMessageText();
		return data.drawn ? <Text>{text(refusal(data))}</Text> : null;
	});
	self.contribute(Translations, messages.translations);
});
