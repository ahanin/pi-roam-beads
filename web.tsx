// The beads plugin on the page: the Beads pane, a side entry of a session view, and its texts.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { type RouteShape, TaskAltIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { BeadsPane } from "./beads-pane.tsx";
import { BeadsCommands, beadsCommands } from "./commands.tsx";
import { SettingsKind } from "./contract.ts";
import { BeadsPaneToken } from "./contract.web.ts";
import { issueMentionPage } from "./mention-view.tsx";
import { messages } from "./messages.ts";
import { TabName } from "./now-view.tsx";
import { SETTINGS_READ, SettingsPart } from "./settings-part.tsx";

/** The pane's piece of the address: the issue it shows, sharing, all issues, or none (Now). */
const issueRoute: RouteShape<string | undefined> = {
	parse: ([id, ...inner]) => ({ value: id, inner }),
	format: (id) => (id === undefined ? [] : [id]),
};

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: BeadsPaneToken,
			title: messages.message("title"),
			icon: TaskAltIcon,
			component: BeadsPane,
			route: issueRoute,
			tabName: TabName,
			commands: BeadsCommands,
			// Drawn anew it would read bd again and drop the search and what is open.
			keepMounted: true,
		}),
	]);
	beadsCommands(self);
	issueMentionPage(self);
	thingPage(self, SettingsKind, {
		title: messages.message("settingsTitle"),
		icon: TaskAltIcon,
		views: [],
		settings: { component: SettingsPart, read: SETTINGS_READ },
	});
	self.contribute(Translations, messages.translations);
});
