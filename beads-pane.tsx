// The Beads pane: what is in progress, over the tree of all issues (epics and parents, their children inside), read with
// `bd` where the conversation works. A click on an issue shows it alone, with its texts, its parents, its children and
// what blocks it; the address names it.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, IconButton, Input, SegmentedControl, Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import {
	ArrowBackIcon,
	ChevronRightIcon,
	ErrorLine,
	ExpandMoreIcon,
	NotAvailable,
	RefreshIcon,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type CSSProperties, useCallback, useMemo, useRef, useState } from "react";
import styles from "./beads.module.css";
import { Beads, type Issue } from "./contract.ts";
import { messages } from "./messages.ts";
import {
	type Index,
	indexOf,
	inProgress,
	type Node,
	openAtFirst,
	openBlockers,
	pathOf,
	type Scope,
	treeOf,
} from "./tree.ts";
import { usePoll, useRead, useTurnEnd } from "./use-issues.ts";

type Pick = (id: string | undefined) => void;

export function BeadsPane({ session, conversation, route }: SidePartProps<string | undefined>) {
	const { t } = useMessages(messages);
	const where = useConversationLocation(session, conversation);
	switch (where.kind) {
		case "loading":
			return <Text className={styles.note}>{t("loading")}</Text>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={where.error} />;
		case "ready":
			if (where.chosen === null) return <Text className={styles.note}>{t("nowhere")}</Text>;
			return (
				<FolderIssues
					conversation={where.key}
					key={`${session}\n${where.key}\n${where.chosen.machine}\n${where.chosen.folder}`}
					location={where.chosen}
					onPick={route.go}
					picked={route.value}
					session={session}
				/>
			);
	}
}

const NOTHING = [] as const;

type FolderProps = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly location: Location;
	readonly picked: string | undefined;
	readonly onPick: Pick;
};

/** The hold on the session's issues, then the pane over it. */
function FolderIssues(props: FolderProps) {
	const { t } = useMessages(messages);
	const hold = useHeld(Beads, { session: props.session }, NOTHING);
	switch (hold.kind) {
		case "loading":
			return <Text className={styles.note}>{t("loading")}</Text>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready":
			return <Issues {...props} beads={hold.held.plain} />;
	}
}

type BeadsHeld = Extract<ReturnType<typeof useHeld<typeof Beads, typeof NOTHING>>, { kind: "ready" }>["held"]["plain"];

function Issues({
	session,
	conversation,
	location,
	picked,
	onPick,
	beads,
}: FolderProps & { readonly beads: BeadsHeld }) {
	const { t } = useMessages(messages);
	const pane = useRef<HTMLDivElement>(null);
	const [reads, setReads] = useState(0);
	const refresh = useCallback(() => setReads((count) => count + 1), []);
	usePoll(pane, refresh);
	useTurnEnd(session, conversation, refresh);
	const { value, error } = useRead(reads, (ctx) => beads.list({ at: location }, ctx));
	const issues = value?.kind === "issues" ? value.issues : undefined;
	const index = useMemo(() => indexOf(issues ?? []), [issues]);
	// The lists stay mounted under a shown issue, so Back finds the search, the open rows and the scroll as they were.
	return (
		<div className={styles.pane} data-beads-pane="" ref={pane}>
			<ErrorLine text={error} />
			{value === undefined && error === undefined ? <Text className={styles.note}>{t("loading")}</Text> : null}
			{value === undefined && error !== undefined ? (
				<Button className={styles.start} hierarchy="secondary" onClick={refresh}>
					{t("refresh")}
				</Button>
			) : null}
			{value?.kind === "none" ? <Text className={styles.note}>{t("none", location.folder)}</Text> : null}
			{issues === undefined ? null : (
				<>
					<div className={styles.lists} hidden={picked !== undefined}>
						<Lists
							cut={value?.kind === "issues" && value.cut}
							index={index}
							issues={issues}
							onPick={onPick}
							onRefresh={refresh}
						/>
					</div>
					{picked === undefined ? null : (
						<Detail
							beads={beads}
							id={picked}
							index={index}
							key={picked}
							location={location}
							onPick={onPick}
							reads={reads}
						/>
					)}
				</>
			)}
		</div>
	);
}

const SCOPES: readonly Scope[] = ["open", "all"];

/** What is in progress, over the tree. */
function Lists({
	issues,
	index,
	cut,
	onPick,
	onRefresh,
}: {
	readonly issues: readonly Issue[];
	readonly index: Index;
	readonly cut: boolean;
	readonly onPick: Pick;
	readonly onRefresh: () => void;
}) {
	const { t } = useMessages(messages);
	const [scope, setScope] = useState<Scope>("open");
	const [search, setSearch] = useState("");
	// The rows the reader opened or closed; the rest follow `atFirst`, or are open while searching.
	const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map());
	const working = useMemo(() => inProgress(issues), [issues]);
	const atFirst = useMemo(() => openAtFirst(index, issues), [index, issues]);
	const nodes = useMemo(() => treeOf(index, scope, search), [index, scope, search]);
	const searching = search.trim() !== "";
	const isOpen = (id: string) => (searching ? true : (chosen.get(id) ?? atFirst.has(id)));
	const onOpen = (id: string, open: boolean) => setChosen((now) => new Map(now).set(id, open));
	return (
		<>
			<section aria-label={t("inProgress")} data-beads-in-progress="">
				<div className={styles.head}>
					<h3 className={styles.heading}>
						{t("inProgress")} <span className={styles.count}>{working.length}</span>
					</h3>
					<IconButton aria-label={t("refresh")} hierarchy="tertiary" onClick={onRefresh}>
						<RefreshIcon />
					</IconButton>
				</div>
				{working.length === 0 ? <Text className={styles.note}>{t("nothingInProgress")}</Text> : null}
				<ul className={styles.list}>
					{working.map((issue) => (
						<li key={issue.id}>
							<button
								className={styles.card}
								data-beads-working={issue.id}
								onClick={() => onPick(issue.id)}
								type="button"
							>
								<Path issues={pathOf(index, issue)} />
								<span className={styles.cardTitle}>
									<StatusDot index={index} issue={issue} />
									<span>{issue.title}</span>
								</span>
								<span className={styles.meta}>
									<Facts index={index} issue={issue} />
									{issue.assignee === "" ? null : <span>{issue.assignee}</span>}
								</span>
							</button>
						</li>
					))}
				</ul>
			</section>
			<section aria-label={t("issues")} className={styles.section}>
				<div className={styles.head}>
					<h3 className={styles.heading}>{t("issues")}</h3>
					<SegmentedControl.Root<Scope>
						aria-label={t("scope")}
						density="compact"
						onValueChange={([next]) => {
							if (next !== undefined) setScope(next);
						}}
						value={[scope]}
					>
						{SCOPES.map((each) => (
							<SegmentedControl.Item key={each} value={each}>
								{each === "open" ? t("scopeOpen") : t("scopeAll")}
							</SegmentedControl.Item>
						))}
					</SegmentedControl.Root>
				</div>
				<Input
					aria-label={t("search")}
					onChange={(event) => setSearch(event.currentTarget.value)}
					placeholder={t("search")}
					value={search}
				/>
				{nodes.length === 0 ? (
					<Text className={styles.note}>
						{searching ? t("noMatch") : issues.length === 0 ? t("noIssues") : t("noOpen")}
					</Text>
				) : (
					<Tree depth={0} index={index} isOpen={isOpen} nodes={nodes} onOpen={onOpen} onPick={onPick} />
				)}
				{cut ? <Text className={styles.note}>{t("cut")}</Text> : null}
			</section>
		</>
	);
}

type TreeProps = {
	readonly nodes: readonly Node[];
	readonly depth: number;
	readonly index: Index;
	readonly isOpen: (id: string) => boolean;
	readonly onOpen: (id: string, open: boolean) => void;
	readonly onPick: Pick;
};

/** Nodes as rows, each open one's children inside it. */
function Tree(props: TreeProps) {
	const { t } = useMessages(messages);
	const { nodes, depth, index, isOpen, onOpen, onPick } = props;
	const indent: CSSProperties & { readonly "--beads-depth": number } = { "--beads-depth": depth };
	return (
		<ul className={styles.list}>
			{nodes.map(({ issue, children }) => {
				const { closed, total } = index.progressOf(issue);
				const open = children.length > 0 && isOpen(issue.id);
				return (
					<li key={issue.id}>
						<div className={styles.row} data-beads-row={issue.id} data-status={issue.status} style={indent}>
							{children.length === 0 ? (
								<span className={styles.chevron} />
							) : (
								<button
									aria-expanded={open}
									aria-label={open ? t("collapse", issue.id) : t("expand", issue.id)}
									className={styles.chevron}
									onClick={() => onOpen(issue.id, !open)}
									type="button"
								>
									{open ? <ExpandMoreIcon /> : <ChevronRightIcon />}
								</button>
							)}
							<IssueButton index={index} issue={issue} onPick={onPick} />
							{index.children.has(issue.id) ? (
								<span aria-label={t("issuesClosed", closed, total)} className={styles.count} role="img">
									{`${closed}/${total}`}
								</span>
							) : null}
						</div>
						{open ? <Tree {...props} depth={depth + 1} nodes={children} /> : null}
					</li>
				);
			})}
		</ul>
	);
}

/** An issue on one line, which shows it. */
function IssueButton({
	issue,
	index,
	onPick,
}: {
	readonly issue: Issue;
	readonly index: Index;
	readonly onPick: Pick;
}) {
	return (
		<button className={styles.issue} onClick={() => onPick(issue.id)} title={issue.title} type="button">
			<StatusDot index={index} issue={issue} />
			<span className={styles.title}>{issue.title}</span>
			<span className={styles.meta}>
				<Facts index={index} issue={issue} />
			</span>
		</button>
	);
}

/** An issue's id, type and priority, and whether something open blocks it. */
function Facts({ issue, index }: { readonly issue: Issue; readonly index: Index }) {
	const { t } = useMessages(messages);
	const blocked = issue.status !== "closed" && openBlockers(index, issue).length > 0;
	return (
		<>
			{blocked ? <span className={styles.blocked}>{t("blocked")}</span> : null}
			{issue.type === "" || issue.type === "task" ? null : <span>{issue.type}</span>}
			<span>{t("priority", issue.priority)}</span>
			<span className={styles.id}>{issue.id}</span>
		</>
	);
}

/** An issue's status in the page's words; a project's own status as it writes it. */
function useStatusName(status: string): string {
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
		default:
			return status;
	}
}

/** An issue's status as a ring, filled as a sector by how far it is; its name says both. */
function StatusDot({ issue, index }: { readonly issue: Issue; readonly index: Index }) {
	const { t } = useMessages(messages);
	const status = useStatusName(issue.status);
	const { closed, total } = index.progressOf(issue);
	const done = (closed / total) * 100;
	const name =
		index.children.has(issue.id) && issue.status !== "closed" ? t("statusDone", status, Math.floor(done)) : status;
	const fill: CSSProperties & { readonly "--beads-done": string } = { "--beads-done": `${done}%` };
	return (
		<span aria-label={name} className={styles.dot} data-status={issue.status} role="img" style={fill} title={name} />
	);
}

/** An issue's parents on one line, the topmost first. */
function Path({ issues }: { readonly issues: readonly Issue[] }) {
	if (issues.length === 0) return null;
	return <span className={styles.path}>{issues.map((issue) => issue.title).join(" › ")}</span>;
}

const TEXTS = ["description", "acceptance", "design", "notes", "closeReason"] as const;

/** One issue alone. */
function Detail({
	id,
	index,
	location,
	beads,
	reads,
	onPick,
}: {
	readonly id: string;
	readonly index: Index;
	readonly location: Location;
	readonly beads: BeadsHeld;
	readonly reads: number;
	readonly onPick: Pick;
}) {
	const { t } = useMessages(messages);
	const issue = index.byId.get(id);
	const { value: texts, error } = useRead(reads, (ctx) => beads.show({ at: location, id }, ctx));
	const status = useStatusName(issue?.status ?? "");
	const progress = issue === undefined ? { closed: 0, total: 0 } : index.progressOf(issue);
	return (
		<div className={styles.detail} data-beads-detail={id}>
			<Button className={styles.start} hierarchy="tertiary" onClick={() => onPick(undefined)}>
				<ArrowBackIcon />
				{t("back")}
			</Button>
			{issue === undefined ? null : (
				<>
					<h2 className={styles.detailTitle}>{issue.title}</h2>
					<div className={styles.meta}>
						<StatusDot index={index} issue={issue} />
						<span>{status}</span>
						{index.children.has(issue.id) ? (
							<span>{t("issuesClosed", progress.closed, progress.total)}</span>
						) : null}
						<Facts index={index} issue={issue} />
						{issue.assignee === "" ? null : <span>{issue.assignee}</span>}
					</div>
					<Related index={index} issues={pathOf(index, issue)} onPick={onPick} title={t("parents")} />
					<Related index={index} issues={openBlockers(index, issue)} onPick={onPick} title={t("blockedBy")} />
				</>
			)}
			<ErrorLine text={error} />
			{texts === undefined && error === undefined ? <Text className={styles.note}>{t("loading")}</Text> : null}
			{texts === undefined
				? null
				: TEXTS.filter((each) => texts[each] !== "").map((each) => (
						<section key={each}>
							<h3 className={styles.heading}>{t(each)}</h3>
							<div className={styles.text}>
								<Markdown text={texts[each]} />
							</div>
						</section>
					))}
			{texts !== undefined && TEXTS.every((each) => texts[each] === "") ? (
				<Text className={styles.note}>{t("noText")}</Text>
			) : null}
			<Related index={index} issues={index.children.get(id) ?? []} onPick={onPick} title={t("children")} />
		</div>
	);
}

/** Issues related to the shown one, under `title`; nothing where there are none. */
function Related({
	title,
	issues,
	index,
	onPick,
}: {
	readonly title: string;
	readonly issues: readonly Issue[];
	readonly index: Index;
	readonly onPick: Pick;
}) {
	if (issues.length === 0) return null;
	return (
		<section aria-label={title}>
			<h3 className={styles.heading}>{title}</h3>
			<ul className={styles.list}>
				{issues.map((issue) => (
					<li className={styles.row} key={issue.id}>
						<IssueButton index={index} issue={issue} onPick={onPick} />
					</li>
				))}
			</ul>
		</section>
	);
}
