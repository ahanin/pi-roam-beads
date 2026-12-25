// The Beads pane: the Now page (`now-view.tsx`), and behind it the tree of all issues (epics and parents, their children
// inside), read with `bd` where the conversation works. A click on an issue shows it alone, with its texts, its parents, its children and
// what blocks it; the address names it.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, Text } from "@earendil-works/elanor-react";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import { ArrowBackIcon, ErrorLine, NotAvailable, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo, useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Acting, Acts, LastAct, useActing } from "./act-view.tsx";
import styles from "./beads.module.css";
import { Beads, type Issue, type IssuesRead } from "./contract.ts";
import { ALL, FIND, NEW, SHARING } from "./contract.web.ts";
import { AddForm, Editable, Properties, Relations, Remove, Texts } from "./edit-view.tsx";
import { FindPage } from "./find-view.tsx";
import { type BeadsHeld, NOTHING } from "./held.ts";
import { Facts, IssueButton, type Pick, StatusDot, useStatusName } from "./issue-parts.tsx";
import { askOf, moveIn, pressIn } from "./keys.ts";
import { InPane, useCopyIssue } from "./mention-view.tsx";
import { messages } from "./messages.ts";
import { NowPage } from "./now-view.tsx";
import { orderBefore } from "./order.ts";
import { SharingView, useSharing, Waiting } from "./sharing-view.tsx";
import { Missing, StartHere } from "./start-view.tsx";
import { type Index, indexOf } from "./tree.ts";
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
	const page = picked === FIND ? ALL : picked === NEW ? undefined : picked;
	// Whether the shown issue was opened from the tree, so the way back leads there; one opened from another keeps it.
	const [fromAll, setFromAll] = useState(false);
	const pick: Pick = (id) => {
		if (page === undefined || page === ALL) setFromAll(page === ALL);
		onPick(id);
	};
	const [adding, setAdding] = useState(false);
	const [focused, setFocused] = useState(0);
	useEffect(() => {
		if (picked === NEW) setAdding(true);
		if (picked === FIND) setFocused((count) => count + 1);
	}, [picked]);
	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const root = pane.current;
		const ask = askOf(event);
		if (root === null || ask === undefined || issues === undefined) return;
		const taken = {
			find: () => {
				setFocused(focused + 1);
				if (page !== ALL) pick(FIND);
				return true;
			},
			new: () => {
				if (acting.me === undefined) return false;
				setAdding(true);
				if (page !== undefined) pick(undefined);
				return true;
			},
			back: () => {
				if (page === undefined) return false;
				pick(fromAll && page !== ALL && page !== SHARING ? ALL : undefined);
				return true;
			},
			comment: () => pressIn(root, '[data-beads-detail] [data-beads-act="comment"]'),
			edit: () =>
				pressIn(
					root,
					'[data-beads-detail] :is([data-beads-edit="description"], [data-beads-add-field="description"])',
				),
			next: () => moveIn(root, "next"),
			previous: () => moveIn(root, "previous"),
		}[ask]();
		if (taken) event.preventDefault();
	};
	const { value: me } = useRead("me", (ctx) => beads.me({}, ctx), looks.count);
	const acting = useActing(beads, location, me, look);
	const here = useMemo(() => ({ workspace: session, at: location }), [session, location]);
	// The lists stay mounted under a shown issue, so Back finds the search, the open rows and the scroll as they were.
	return (
		<InPane value={here}>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: its keys are shortcuts to controls inside it. */}
			<div className={styles.pane} data-beads-pane="" onKeyDown={onKeyDown} ref={pane} tabIndex={-1}>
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
						<LastAct acting={acting} index={index} onPick={pick} shown={page} />
						<div className={styles.lists} hidden={page !== undefined}>
							<NowPage
								acting={acting}
								adding={adding}
								onAdding={setAdding}
								index={index}
								issues={issues}
								onPick={pick}
								onRefresh={refresh}
								session={session}
								waiting={<Waiting onOpen={() => pick(SHARING)} sharing={sharing.value} />}
							/>
						</div>
						<div className={styles.lists} hidden={page !== ALL}>
							<BackTo onPick={pick} />
							<FindPage
								beads={beads}
								cut={value?.kind === "issues" && value.cut}
								focused={focused}
								index={index}
								issues={issues}
								location={location}
								onPick={pick}
							/>
						</div>
						{page === SHARING ? (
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
						{page === undefined || page === ALL || page === SHARING ? null : (
							<Detail
								acting={acting}
								beads={beads}
								fromAll={fromAll}
								id={page}
								index={index}
								key={page}
								location={location}
								onPick={pick}
								retry={looks.count}
								version={value?.kind === "issues" ? value.version : ""}
							/>
						)}
					</>
				)}
			</div>
		</InPane>
	);
}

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

const NO_TEXTS = ["description", "acceptance", "design", "notes", "closeReason"] as const;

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
					<Editable
						acting={acting}
						field="title"
						issue={issue}
						kind="line"
						name={t("titleField")}
						value={issue.title}
					>
						{(edit) => (
							<div className={styles.head}>
								<h2 className={styles.detailTitle}>{issue.title}</h2>
								{edit}
							</div>
						)}
					</Editable>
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
					<Acts acting={acting} full index={index} issue={issue}>
						<CopyForChat issue={issue} />
						<Remove acting={acting} issue={issue} onRemoved={() => onPick(fromAll ? ALL : undefined)} />
					</Acts>
				</>
			)}
			<ErrorLine text={error} />
			{texts === undefined && error === undefined ? <Text className={styles.note}>{t("loading")}</Text> : null}
			{issue === undefined || texts === undefined ? null : (
				<>
					{acting.me === undefined && NO_TEXTS.every((each) => texts[each] === "") ? (
						<Text className={styles.note}>{t("noText")}</Text>
					) : null}
					<Texts acting={acting} issue={issue} texts={texts} />
				</>
			)}
			{issue === undefined ? null : (
				<>
					<Children acting={acting} index={index} issue={issue} onPick={onPick} />
					<Relations acting={acting} index={index} issue={issue} onPick={onPick} />
					<OrderBefore index={index} issue={issue} onPick={onPick} />
					{texts === undefined ? null : <Properties acting={acting} index={index} issue={issue} texts={texts} />}
				</>
			)}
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

/** Copies the issue for a message in the chat. */
function CopyForChat({ issue }: { readonly issue: Issue }) {
	const { t } = useMessages(messages);
	const copy = useCopyIssue(issue);
	const [copied, setCopied] = useState(false);
	if (copy === undefined) return null;
	return (
		<Button className={styles.start} data-beads-copy="" hierarchy="secondary" onClick={() => setCopied(copy())}>
			{copied ? t("copiedForChat") : t("copyForChat")}
		</Button>
	);
}

/** The order of work before the shown issue can start, on demand, where more than one step is before it. */
function OrderBefore({
	issue,
	index,
	onPick,
}: {
	readonly issue: Issue;
	readonly index: Index;
	readonly onPick: Pick;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);
	const { steps, longest } = useMemo(() => orderBefore(index, issue), [index, issue]);
	if (steps.length < 2) return null;
	return (
		<section className={styles.part}>
			<button
				aria-expanded={open}
				className={styles.offer}
				data-beads-order=""
				onClick={() => setOpen(!open)}
				type="button"
			>
				{t("order", steps.length)}
			</button>
			{open ? (
				<>
					<Text className={styles.line}>{t("orderLine")}</Text>
					<ol className={styles.streams} data-beads-steps="">
						{steps.map((step, at) => (
							<li className={styles.stream} key={step[0]?.id ?? at}>
								<h4 className={styles.line}>{at === 0 ? t("orderFirst") : t("orderStep", at + 1)}</h4>
								{step.map((each) => (
									<div className={styles.step} data-longest={longest.has(each.id) || undefined} key={each.id}>
										<IssueButton index={index} issue={each} onPick={onPick} />
									</div>
								))}
							</li>
						))}
					</ol>
				</>
			) : null}
		</section>
	);
}

/** The issues under the shown one, and the form for another. */
function Children({
	issue,
	index,
	acting,
	onPick,
}: {
	readonly issue: Issue;
	readonly index: Index;
	readonly acting: Acting;
	readonly onPick: Pick;
}) {
	const { t } = useMessages(messages);
	const [adding, setAdding] = useState(false);
	const children = index.children.get(issue.id) ?? [];
	const may = acting.me !== undefined && issue.gate === null && issue.category !== "done";
	if (children.length === 0 && !may) return null;
	return (
		<section aria-label={t("children")} className={styles.part}>
			{children.length === 0 ? null : (
				<>
					<h3 className={styles.heading}>{t("children")}</h3>
					<ul className={styles.list}>
						{children.map((child) => (
							<li className={styles.row} key={child.id}>
								<IssueButton index={index} issue={child} onPick={onPick} />
							</li>
						))}
					</ul>
				</>
			)}
			{!may ? null : adding ? (
				<AddForm acting={acting} index={index} onClose={() => setAdding(false)} parent={issue} />
			) : (
				<button className={styles.offer} data-beads-add-here="" onClick={() => setAdding(true)} type="button">
					{t("addHere")}
				</button>
			)}
		</section>
	);
}
