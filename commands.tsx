// The pane's commands in Pi Roam's command menu, for the session around the focus: each opens the pane at its page.
import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { AddIcon, type Command, command, SearchIcon, TaskAltIcon, useCommand } from "@earendil-works/pi-roam/v1/web";
import type { SideCommandsProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { FIND, NEW } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { beadsPlugin } from "./plugin.ts";

const ShowIssues: Command = {
	id: beadsPlugin.id("show"),
	title: messages.message("commandShow"),
	icon: TaskAltIcon,
};
const FindIssue: Command = { id: beadsPlugin.id("find"), title: messages.message("commandFind"), icon: SearchIcon };
const NewIssue: Command = { id: beadsPlugin.id("new"), title: messages.message("commandNew"), icon: AddIcon };

export function beadsCommands(self: FacetSelf): void {
	command(self, ShowIssues);
	command(self, FindIssue);
	command(self, NewIssue);
}

/** The commands' handlers, mounted by a session view with a side area. */
export function BeadsCommands({ open }: SideCommandsProps<string | undefined>) {
	useCommand(ShowIssues, () => open(undefined));
	useCommand(FindIssue, () => open(FIND));
	useCommand(NewIssue, () => open(NEW));
	return null;
}
