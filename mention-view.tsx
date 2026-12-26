// Issues in the chat: `@` finds them where the conversation works, a sent one opens in the pane, and an issue in the pane
// is dragged into a message or copied for one.
import type { FacetSelf, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import { mentionPart, rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import { TaskAltIcon, useHeld } from "@earendil-works/pi-roam/v1/web";
import {
	copyMentionParts,
	dragMentions,
	mentionType,
	type SourceItem,
	type SourceProps,
	useMentionSearch,
} from "@earendil-works/pi-roam/v1/web/mentions";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { createContext, type DragEvent, useCallback, useContext, useLayoutEffect, useRef } from "react";
import { Beads, type Issue } from "./contract.ts";
import { BeadsPaneToken } from "./contract.web.ts";
import { type Held, heldAfter } from "./delta.ts";
import { wordsInTexts } from "./filter.ts";
import { type BeadsHeld, NOTHING } from "./held.ts";
import { IssueMention, type IssueSubject, labelOf } from "./mention.ts";
import { messages } from "./messages.ts";

export function issueMentionPage(self: FacetSelf): void {
	mentionType(self, IssueMention, {
		title: messages.message("mentionTitle"),
		icon: TaskAltIcon,
		source: IssueSource,
		open: ({ id }) => ({ kind: "side", show: (side) => side.open(BeadsPaneToken, id) }),
		describe: () => messages.message("mentionOne"),
		dragText: ({ id }) => id,
	});
}

type Props = SourceProps<IssueSubject>;

/** The issues of the composer's own conversation; no other place has any to offer. */
function IssueSource(props: Props) {
	const { base, where, query, report } = props;
	const { session, conversation } = where;
	const here = base && session !== undefined && conversation !== undefined;
	useNothing(!here, query, report);
	return here ? <SessionSource {...props} conversation={conversation} session={session} /> : null;
}

/** Reports that nothing was found, while `nothing`. */
function useNothing(nothing: boolean, query: string, report: Props["report"]): void {
	useLayoutEffect(() => {
		if (nothing) report({ query, items: [], done: true });
	}, [nothing, query, report]);
}

function SessionSource(props: Props & { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const { session, conversation, query, report } = props;
	const place = useConversationLocation(session, conversation);
	const hold = useHeld(Beads, { session }, NOTHING);
	const at = place.kind === "ready" ? place.chosen : undefined;
	const waiting = place.kind === "loading" || hold.kind === "loading";
	const ready = hold.kind === "ready" && at !== undefined && at !== null;
	useNothing(!ready && !waiting, query, report);
	return ready ? <Searching {...props} at={at} beads={hold.held.plain} /> : null;
}

/** An issue in the suggestions: open ones before closed ones that fit as well. */
function itemOf(issue: Issue, at: Location, query: string): SourceItem<IssueSubject>[] {
	const score = Math.max(rankLabel(query, issue.title), rankLabel(query, issue.id));
	if (score === 0 || issue.gate !== null) return [];
	return [
		{
			key: `${at.machine}\n${issue.id}`,
			subject: { machine: at.machine, folder: at.folder, id: issue.id },
			label: labelOf(issue.id, issue.title),
			score: issue.category === "done" ? score / 2 : score,
		},
	];
}

const SHOWN = 20;

function Searching({ beads, at, ...props }: Props & { readonly beads: BeadsHeld; readonly at: Location }) {
	const last = useRef<Held>(undefined);
	const search = useCallback(
		async (query: string, ctx: Parameters<BeadsHeld["list"]>[1]) => {
			const read = heldAfter(last.current, await beads.list({ at, known: last.current?.version }, ctx));
			if (read.kind !== "issues") return [];
			last.current = read;
			const listed = new Set(read.issues.map((issue) => issue.id));
			// History is searched by bd, for words from three letters. Without its answer the list's matches still show.
			const words = query.slice(0, 200);
			const none = { issues: [] };
			const found =
				wordsInTexts(words).length === 0 ? [] : (await beads.find({ at, words }, ctx).catch(() => none)).issues;
			return [...read.issues, ...found.filter((issue) => !listed.has(issue.id))]
				.flatMap((issue) => itemOf(issue, at, query))
				.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label))
				.slice(0, SHOWN);
		},
		[beads, at],
	);
	useMentionSearch(props, search);
	return null;
}

/** Where the pane's issues are, for taking them into a message; none outside the pane. */
export const InPane = createContext<{ readonly workspace: WorkspaceId; readonly at: Location } | undefined>(undefined);

const partOf = (issue: Issue, at: Location) =>
	mentionPart(IssueMention, { machine: at.machine, folder: at.folder, id: issue.id }, labelOf(issue.id, issue.title));

/** What makes an issue's row one to drag into a message. */
export function useDragIssue(issue: Issue) {
	const pane = useContext(InPane);
	if (pane === undefined || issue.gate !== null) return {};
	return {
		draggable: true,
		onDragStart: (event: DragEvent<HTMLElement>) =>
			dragMentions(event.dataTransfer, { from: pane.workspace, mentions: [partOf(issue, pane.at)] }, issue.id),
	};
}

/** Copies an issue so that a paste into a message mentions it, and a paste elsewhere writes its id and title. */
export function useCopyIssue(issue: Issue): (() => boolean) | undefined {
	const pane = useContext(InPane);
	if (pane === undefined || issue.gate !== null) return undefined;
	return () => {
		let copied = false;
		const onCopy = (event: ClipboardEvent) => {
			if (event.clipboardData === null) return;
			copyMentionParts(event.clipboardData, [partOf(issue, pane.at)]);
			event.clipboardData.setData("text/plain", labelOf(issue.id, issue.title));
			event.preventDefault();
			event.stopImmediatePropagation();
			copied = true;
		};
		// The page's own type goes on a copy event alone; the clipboard's async API takes no such type.
		document.addEventListener("copy", onCopy, true);
		document.execCommand("copy");
		document.removeEventListener("copy", onCopy, true);
		return copied;
	};
}
