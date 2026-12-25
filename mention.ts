// The mention of an issue: `@` in a message names it, by its machine, a folder of its database and its id. Data only: the
// page and the worker share it.
import { FolderPath, obj, type Static, str } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { defineMentionType } from "@earendil-works/pi-roam/v1/mentions";
import { beadsPlugin } from "./plugin.ts";

export const IssueSubject = obj({
	machine: MachineId,
	folder: FolderPath,
	id: str({ min: 1, max: 200, pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$" }),
});

/** What a mention of an issue names (see `IssueSubject`). */
export type IssueSubject = Static<typeof IssueSubject>;

export const IssueMention = defineMentionType(beadsPlugin.id("issue"), IssueSubject);

/** An issue's words in a message: its id, which the agent can use, and its title. */
export const labelOf = (id: string, title: string): string => `${id} ${title}`.slice(0, 300);
