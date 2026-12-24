// The beads plugin on the page: the Beads pane, a side entry of a session view, and its texts.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { type RouteShape, TaskAltIcon } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { BeadsPane } from "./beads-pane.tsx";
import { BeadsPaneToken } from "./contract.web.ts";
import { messages } from "./messages.ts";

/** The pane's piece of the address: the issue it shows, or none (the lists). */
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
			// Drawn anew it would read bd again and drop the search and what is open.
			keepMounted: true,
		}),
	]);
	self.contribute(Translations, messages.translations);
});
