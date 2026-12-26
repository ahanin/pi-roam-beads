// An issue's small parts, wherever it shows: its status mark, its facts, its parents and what a gate waits for.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { CSSProperties } from "react";
import styles from "./beads.module.css";
import type { Gate, Issue } from "./contract.ts";
import { useDragIssue } from "./mention-view.tsx";
import { messages } from "./messages.ts";
import { hasChildren, type Index, isClosed, type Progress } from "./tree.ts";

/** Shows an issue, sharing, all issues, or (`undefined`) the Now page. */
export type Pick = (id: string | undefined) => void;

export const issueKey = (issue: Issue): string => issue.id;

/** An issue's id, type (for a gate, what it waits for) and priority, and whether bd counts it as blocked. */
export function Facts({ issue }: { readonly issue: Issue }) {
	const { t } = useMessages(messages);
	const waits = useGateWords(issue.gate);
	return (
		<>
			{issue.blockers.length > 0 && issue.status !== "blocked" ? (
				<span className={styles.blocked}>{t("blocked")}</span>
			) : null}
			{waits !== undefined ? (
				<span>{waits}</span>
			) : issue.type === "" || issue.type === "task" ? null : (
				<span>{issue.type}</span>
			)}
			<span>{t("priority", issue.priority)}</span>
			<span className={styles.id}>{issue.id}</span>
		</>
	);
}

/** An issue's status in the page's words; a project's own status as it writes it. */
export function useStatusName(status: string): string {
	const { t } = useMessages(messages);
	switch (status) {
		case "open":
			return t("statusOpen");
		case "in_progress":
			return t("statusInProgress");
		case "blocked":
			return t("statusBlocked");
		case "deferred":
			return t("statusDeferred");
		case "closed":
			return t("statusClosed");
		case "pinned":
			return t("statusPinned");
		case "hooked":
			return t("statusHooked");
		default:
			return status.replaceAll("_", " ");
	}
}

/** What a gate waits for, in the page's words; none for an issue that is no gate. */
export function useGateWords(gate: Gate | null): string | undefined {
	const { t } = useMessages(messages);
	if (gate === null) return undefined;
	switch (gate.type) {
		case "human":
			return t("waitsForPerson");
		case "timer":
			return gate.until === null ? t("waitsForOther", "") : t("waitsUntil", gate.until);
		case "gh:pr":
			return t("waitsForPullRequest", gate.target);
		case "gh:run":
			return t("waitsForRun", gate.target);
		case "bead":
			return t("waitsForIssue", gate.target);
		default:
			return t("waitsForOther", gate.type);
	}
}

/** An issue's status as a ring, filled as a sector by how far it is; its name says both. */
export function StatusDot({ issue, index }: { readonly issue: Issue; readonly index: Index }) {
	const { t } = useMessages(messages);
	const status = useStatusName(issue.status);
	const { closed, total } = index.progressOf(issue);
	const done = (closed / total) * 100;
	const name = hasChildren(index, issue) && !isClosed(issue) ? t("statusDone", status, Math.floor(done)) : status;
	const fill: CSSProperties & { readonly "--beads-done": string } = { "--beads-done": `${done}%` };
	return (
		<span
			aria-label={name}
			className={styles.dot}
			data-category={issue.category}
			data-status={issue.status}
			role="img"
			style={fill}
			title={name}
		/>
	);
}

/** An issue's parents on one line, the topmost first. */
export function Path({ issues }: { readonly issues: readonly Issue[] }) {
	if (issues.length === 0) return null;
	return <span className={styles.path}>{issues.map((issue) => issue.title).join(" › ")}</span>;
}

/** An issue on one line, which shows it. */
export function IssueButton({
	issue,
	index,
	onPick,
}: {
	readonly issue: Issue;
	readonly index: Index;
	readonly onPick: Pick;
}) {
	const drag = useDragIssue(issue);
	return (
		<button
			className={styles.issue}
			data-beads-issue={issue.id}
			{...drag}
			onClick={() => onPick(issue.id)}
			title={issue.title}
			type="button"
		>
			<StatusDot index={index} issue={issue} />
			<span className={styles.title}>{issue.title}</span>
			<span className={styles.meta}>
				<Facts issue={issue} />
			</span>
		</button>
	);
}

/** How many of the issues under one are closed, `+` where there may be more than are counted. */
export function Count({ progress: { closed, total, partial } }: { readonly progress: Progress }) {
	const { t } = useMessages(messages);
	const name = t("issuesClosed", closed, total);
	return (
		<span aria-label={partial ? t("atLeast", name) : name} className={styles.count} role="img">
			{`${closed}/${total}${partial ? "+" : ""}`}
		</span>
	);
}
