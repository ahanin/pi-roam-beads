// The setting's part in Pi's Settings: whether the pane may change anything.
import { Stack } from "@earendil-works/elanor-react";
import { ErrorLine, SwitchRow, type ThingSettingsProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** What the part reads: its registration's `read`. */
export const SETTINGS_READ = ["changes"] as const;

export function SettingsPart({ held, readOnly }: ThingSettingsProps<typeof SettingsKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	return (
		<Stack gap="xSmall">
			<SwitchRow
				checked={held.data.changes}
				description={t("settingChangesLine")}
				label={t("settingChanges")}
				onChange={edit === undefined ? undefined : (on) => action.run((ctx) => edit.setChanges({ on }, ctx))}
			/>
			<ErrorLine text={action.error} />
		</Stack>
	);
}
