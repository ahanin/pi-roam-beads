// The beads plugin's texts people read: the pane's and the server's refusals.
import { formatTime } from "@earendil-works/pi-roam/v1";
import { beadsPlugin } from "./plugin.ts";

const WHEN: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };

export const messages = beadsPlugin.messages({
	en: {
		title: "Beads",
		loading: "Loading…",
		refresh: "Refresh",
		nowhere: "This conversation works in no folder, so it has no issues to show.",
		none: (folder: string) => `No beads database in ${folder}. Run bd init there to start one.`,
		cut: "The oldest closed issues aren't listed.",
		inProgress: "In progress",
		nothingInProgress: "Nothing is in progress.",
		issues: "Issues",
		scope: "Issues to show",
		scopeOpen: "Open",
		scopeAll: "All",
		search: "Search issues",
		noMatch: "No issues match.",
		noIssues: "No issues yet.",
		noOpen: "No open issues.",
		expand: (id: string) => `Expand ${id}`,
		collapse: (id: string) => `Collapse ${id}`,
		issuesClosed: (closed: number, total: number) => `${closed} of ${total} issues closed`,
		/** A status dot's name for an issue with others under it: its status and how far it is. */
		statusDone: (status: string, percent: number) => `${status}, ${percent}% done`,
		blocked: "Blocked",
		statusOpen: "Open",
		statusInProgress: "In progress",
		statusBlocked: "Blocked",
		statusDeferred: "Deferred",
		statusClosed: "Closed",
		statusPinned: "Pinned",
		statusHooked: "With an agent",
		ready: "Ready to start",
		/** What a gate waits for. */
		waitsForPerson: "Waits for a person",
		waitsUntil: (at: number) => `Waits until ${formatTime(at, WHEN)}`,
		waitsForPullRequest: (id: string) =>
			id === "" ? "Waits for a pull request to merge" : `Waits for pull request ${id} to merge`,
		waitsForRun: (id: string) =>
			id === "" ? "Waits for a GitHub run to pass" : `Waits for GitHub run ${id} to pass`,
		waitsForIssue: (id: string) => (id === "" ? "Waits for another issue" : `Waits for ${id} to close`),
		waitsForOther: (type: string) => (type === "" ? "Waits for something outside" : `Waits for ${type}`),
		/** A blocker in another project: what it is to provide, and the project. */
		blockedElsewhere: (what: string, project: string) => `${what}, from the project ${project}`,
		priority: (priority: number) => `P${priority}`,
		back: "All issues",
		parents: "Part of",
		blockedBy: "Blocked by",
		children: "Children",
		description: "Description",
		design: "Design",
		acceptance: "Acceptance criteria",
		notes: "Notes",
		closeReason: "Close reason",
		noText: "This issue has no description.",
		noIssue: (id: string) => `There is no issue ${id}.`,
		notInstalled: "Beads (bd) is not installed on this machine.",
		failed: (words: string) => `bd failed: ${words}`,
		needsUse: "You need Use on this machine to see its issues.",
		noFolder: (folder: string) => `${folder} is no folder on this machine.`,
		notPresent: "You aren't in this session.",
		unreachable: "The machine can't be reached now.",
	},
});
