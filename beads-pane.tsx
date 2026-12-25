// The Beads pane: the Now page (`now-view.tsx`), and behind it the tree of all issues (epics and parents, their children
// inside), read with `bd` where the conversation works. A click on an issue shows it alone, with its texts, its parents, its children and
// what blocks it; the address names it.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, Input, SegmentedControl, Text } from "@earendil-works/elanor-react";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import {
	ArrowBackIcon,
	ChevronRightIcon,
	ErrorLine,
	ExpandMoreIcon,
	NotAvailable,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo, useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type CSSProperties, useCallback, useMemo, useRef, useState } from "react";
import { type Acting, Acts, LastAct, useActing } from "./act-view.tsx";
import styles from "./beads.module.css";
import { Beads, type Issue, type IssuesRead } from "./contract.ts";
import { type BeadsHeld, NOTHING } from "./held.ts";
import { Facts, type Pick, StatusDot, useStatusName } from "./issue-parts.tsx";
import { messages } from "./messages.ts";
import { NowPage } from "./now-view.tsx";
import { SHARING, SharingView, useSharing, Waiting } from "./sharing-view.tsx";
import { Missing, StartHere } from "./start-view.tsx";
import { blockersOf, type Index, indexOf, type Node, openAtFirst, pathOf, type Scope, treeOf } from "./tree.ts";
import { usePoll, useRead, useTurnEnd } from "./use-issues.ts";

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
	// `fresh`: how many of the looks a person asked for, which read everything again.
	const [looks, setLooks] = useState({ count: 0, fresh: 0 });
	const look = useCallback(() => setLooks(({ count, fresh }) => ({ count: count + 1, fresh })), []);
	const refresh = useCallback(() => setLooks(({ count, fresh }) => ({ count: count + 1, fresh: fresh + 1 })), []);
	usePoll(pane, look);
	useTurnEnd(session, conversation, look);
	const last = useRef<{ readonly fresh: number; readonly value?: Exclude<IssuesRead, { kind: "same" }> }>({
		fresh: 0,
	});
	const { value, error } = useRead(looks.count, async (ctx) => {
		const { fresh, value: had } = last.current;
		const known = had?.kind === "issues" ? had.version : undefined;
		const read = await beads.list({ at: location, known, fresh: looks.fresh > fresh }, ctx);
		// `same` answers only a version this pane has, so there is a last answer.
		const now = read.kind === "same" ? had! : read;
		last.current = { fresh: looks.fresh, value: now };
		return now;
	});
	const issues = value?.kind === "issues" ? value.issues : undefined;
	const index = useMemo(() => indexOf(issues ?? []), [issues]);
	const { sharing, ask } = useSharing(beads, location, pane, issues !== undefined);
	// Whether the shown issue was opened from the tree, so the way back leads there; one opened from another keeps it.
	const [fromAll, setFromAll] = useState(false);
	const pick: Pick = (id) => {
		if (picked === undefined || picked === ALL) setFromAll(picked === ALL);
		onPick(id);
	};
	const { value: me } = useRead("me", (ctx) => beads.me({}, ctx), looks.count);
	const acting = useActing(beads, location, me, look);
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
			{value?.kind === "missing" ? <Missing onRetry={refresh} /> : null}
			{value?.kind === "none" ? <StartHere beads={beads} location={location} onDone={refresh} /> : null}
			{issues === undefined ? null : (
				<>
					<LastAct acting={acting} />
					<div className={styles.lists} hidden={picked !== undefined}>
						<NowPage
							acting={acting}
							index={index}
							issues={issues}
							onPick={pick}
							onRefresh={refresh}
							session={session}
							waiting={<Waiting onOpen={() => pick(SHARING)} sharing={sharing.value} />}
						/>
					</div>
					<div className={styles.lists} hidden={picked !== ALL}>
						<AllIssues cut={value?.kind === "issues" && value.cut} index={index} issues={issues} onPick={pick} />
					</div>
					{picked === SHARING ? (
						<SharingView
							beads={beads}
							error={sharing.error}
							location={location}
							onBack={() => pick(undefined)}
							onChange={() => {
								refresh();
								ask();
							}}
							sharing={sharing.value}
						/>
					) : null}
					{picked === undefined || picked === ALL || picked === SHARING ? null : (
						<Detail
							acting={acting}
							beads={beads}
							fromAll={fromAll}
							id={picked}
							index={index}
							key={picked}
							location={location}
							onPick={pick}
							retry={looks.count}
							version={value?.kind === "issues" ? value.version : ""}
						/>
					)}
				</>
			)}
		</div>
	);
}

/** The page of all issues' piece of the address, in the place of an issue's id: bd's ids all hold a dash. */
const ALL = "all";

/** The way back to the page an issue, or the tree, was opened from. */
function BackTo({ all = false, onPick }: { readonly all?: boolean; readonly onPick: Pick }) {
	const { t } = useMessages(messages);
	return (
		<Button
			className={styles.start}
			data-beads-back=""
			hierarchy="tertiary"
			onClick={() => onPick(all ? ALL : undefined)}
		>
			<ArrowBackIcon />
			{all ? t("allIssues") : t("now")}
		</Button>
	);
}

const SCOPES: readonly Scope[] = ["open", "all"];

/** Every issue: the tree, its scope and its search. */
function AllIssues({
	issues,
	index,
	cut,
	onPick,
}: {
	readonly issues: readonly Issue[];
	readonly index: Index;
	readonly cut: boolean;
	readonly onPick: Pick;
}) {
	const { t } = useMessages(messages);
	const [scope, setScope] = useState<Scope>("open");
	const [search, setSearch] = useState("");
	// The rows the reader opened or closed; the rest follow `atFirst`, or are open while searching.
	const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map());
	const atFirst = useMemo(() => openAtFirst(index, issues), [index, issues]);
	const nodes = useMemo(() => treeOf(index, scope, search), [index, scope, search]);
	const searching = search.trim() !== "";
	const isOpen = (id: string) => (searching ? true : (chosen.get(id) ?? atFirst.has(id)));
	const onOpen = (id: string, open: boolean) => setChosen((now) => new Map(now).set(id, open));
	return (
		<>
			<BackTo onPick={onPick} />
			<section aria-label={t("allIssues")} className={styles.section} data-beads-all="">
				<div className={styles.head}>
					<h2 className={styles.detailTitle}>{t("allIssues")}</h2>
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
						<div className={styles.row} data-beads-row={issue.id} data-category={issue.category} style={indent}>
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
				<Facts issue={issue} />
			</span>
		</button>
	);
}

const TEXTS = ["description", "acceptance", "design", "notes", "closeReason"] as const;

/** One issue alone. */
function Detail({
	id,
	index,
	location,
	beads,
	version,
	retry,
	acting,
	fromAll,
	onPick,
}: {
	/** Shown from the tree of all issues, so the way back leads there. */
	readonly fromAll: boolean;
	readonly id: string;
	readonly index: Index;
	readonly location: Location;
	readonly beads: BeadsHeld;
	/** The issues' version: another one reads the texts again; `retry`: a look, which reads them after a failure. */
	readonly version: string;
	readonly retry: number;
	readonly acting: Acting;
	readonly onPick: Pick;
}) {
	const { t } = useMessages(messages);
	const issue = index.byId.get(id);
	const { value: texts, error } = useRead(version, (ctx) => beads.show({ at: location, id }, ctx), retry);
	const status = useStatusName(issue?.status ?? "");
	const progress = issue === undefined ? { closed: 0, total: 0 } : index.progressOf(issue);
	return (
		<div className={styles.detail} data-beads-detail={id}>
			<BackTo all={fromAll} onPick={onPick} />
			{issue === undefined ? null : (
				<>
					<h2 className={styles.detailTitle}>{issue.title}</h2>
					<div className={styles.meta}>
						<StatusDot index={index} issue={issue} />
						<span>{status}</span>
						{issue.ready ? <span>{t("ready")}</span> : null}
						{index.children.has(issue.id) ? (
							<span>{t("issuesClosed", progress.closed, progress.total)}</span>
						) : null}
						<Facts issue={issue} />
						{issue.assignee === "" ? null : <span>{issue.assignee}</span>}
					</div>
					<Acts acting={acting} full index={index} issue={issue} />
					<Related index={index} issues={pathOf(index, issue)} onPick={onPick} title={t("parents")} />
					<Blockers index={index} issue={issue} onPick={onPick} />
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
			{texts === undefined || texts.comments.length === 0 ? null : (
				<section aria-label={t("comments")} data-beads-comments="">
					<h3 className={styles.heading}>
						{t("comments")} <span className={styles.count}>{texts.comments.length}</span>
					</h3>
					{texts.comments.map((comment) => (
						<div className={styles.comment} key={comment.id}>
							<span className={styles.line}>
								{comment.author}
								{Number.isNaN(Date.parse(comment.at)) ? null : (
									<>
										{" · "}
										<TimeAgo at={Date.parse(comment.at) as EpochMs} />
									</>
								)}
							</span>
							<div className={styles.text}>
								<Markdown text={comment.text} />
							</div>
						</div>
					))}
				</section>
			)}
		</div>
	);
}

/** What blocks the shown issue, as bd says; another project's work by its name. */
function Blockers({ issue, index, onPick }: { readonly issue: Issue; readonly index: Index; readonly onPick: Pick }) {
	const { t } = useMessages(messages);
	const { here, elsewhere } = blockersOf(index, issue);
	const names = elsewhere.map((id) => {
		const [, project, what] = /^external:([^:]+):(.+)$/.exec(id) ?? [];
		return project === undefined || what === undefined ? id : t("blockedElsewhere", what, project);
	});
	return <Related index={index} issues={here} names={names} onPick={onPick} title={t("blockedBy")} />;
}

const NO_NAMES: readonly string[] = [];

/** Issues related to the shown one, and `names` of what isn't listed here, under `title`; nothing where there are none. */
function Related({
	title,
	issues,
	names = NO_NAMES,
	index,
	onPick,
}: {
	readonly title: string;
	readonly names?: readonly string[];
	readonly issues: readonly Issue[];
	readonly index: Index;
	readonly onPick: Pick;
}) {
	if (issues.length + names.length === 0) return null;
	return (
		<section aria-label={title}>
			<h3 className={styles.heading}>{title}</h3>
			<ul className={styles.list}>
				{issues.map((issue) => (
					<li className={styles.row} key={issue.id}>
						<IssueButton index={index} issue={issue} onPick={onPick} />
					</li>
				))}
				{names.map((name) => (
					<li className={styles.row} key={name}>
						{name}
					</li>
				))}
			</ul>
		</section>
	);
}
