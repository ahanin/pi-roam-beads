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
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { type Acting, Acts, LastAct, useActing } from "./act-view.tsx";
import styles from "./beads.module.css";
import { Beads, type Issue, type IssuesRead, type Live, LiveProject } from "./contract.ts";
import { ALL, FIND, NEW, SHARING } from "./contract.web.ts";
import { applied } from "./delta.ts";
import { AddForm, Editable, Properties, Relations, Remove, Texts } from "./edit-view.tsx";
import { FindPage } from "./find-view.tsx";
import { type BeadsHeld, NOTHING } from "./held.ts";
import { Facts, IssueButton, type Pick, StatusDot, useStatusName } from "./issue-parts.tsx";
import { askOf, moveIn, pressIn } from "./keys.ts";
import { InPane, useCopyIssue } from "./mention-view.tsx";
import { messages } from "./messages.ts";
import { NowPage } from "./now-view.tsx";
import { orderBefore } from "./order.ts";
import { patched, patchedTexts } from "./patches.ts";
import { SharingView, Unfinished, useRemote, Waiting } from "./sharing-view.tsx";
import { Missing, StartHere } from "./start-view.tsx";
import { type Index, indexOf } from "./tree.ts";
import { type Looks, useLooks, useNow, useRead, useSignal, useTurnEnd } from "./use-issues.ts";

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

/** Older than this, what is shown says so. */
const OLD_MS = 60_000;
/** A look that takes longer than this is said to. */
const LONG_MS = 10_000;

/** How old what is shown is, once it is old, and that reading it takes long. */
function Age({ looks: { at, since } }: { readonly looks: Looks<unknown> }) {
	const { t } = useMessages(messages);
	const now = useNow(5_000);
	const long = since !== undefined && now - since > LONG_MS;
	const old = at !== undefined && now - at > OLD_MS;
	if (!long && !old) return null;
	return (
		<Text className={styles.line} data-beads-age="">
			{old ? (
				<>
					{t("shownAsOf")} <TimeAgo at={at as EpochMs} />.{" "}
				</>
			) : null}
			{long ? t("readingLong") : null}
		</Text>
	);
}

/** The project's live state from the server; none until it is held. */
function useLive(session: SessionId, { machine, folder }: Location): Live | undefined {
	const hold = useHeld(LiveProject, { session, machine, folder }, LIVE);
	return hold.kind === "ready" ? hold.held.data.now : undefined;
}

const LIVE = ["now"] as const;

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
	const last = useRef<Exclude<IssuesRead, { kind: "same" | "changes" }>>(undefined);
	const looks = useLooks(pane, async (fresh, ctx) => {
		const had = last.current;
		const known = had?.kind === "issues" ? had.version : undefined;
		const read = await beads.list({ at: location, known, fresh }, ctx);
		// `same` answers only a version this pane has, so there is a last answer.
		if (read.kind === "changes") {
			// Sent only for the version asked with, which is what `had` holds.
			if (had?.kind === "issues" && had.version === read.base)
				last.current = { kind: "issues", version: read.version, cut: read.cut, issues: applied(had.issues, read) };
		} else if (read.kind !== "same") last.current = read;
		return last.current!;
	});
	const { value, error, look, changed, refresh } = looks;
	useTurnEnd(session, conversation, look);
	useSignal(pane, (ctx) => beads.changed({ at: location }, ctx), changed, value?.kind === "issues");
	const { value: me } = useRead("me", (ctx) => beads.me({}, ctx), looks.at ?? 0);
	const acting = useActing(beads, location, me, look);
	const { patches } = acting;
	const readAt = looks.at ?? 0;
	const issues = useMemo(
		() => (value?.kind === "issues" ? patched(value.issues, patches, readAt) : undefined),
		[value, patches, readAt],
	);
	const index = useMemo(() => indexOf(issues ?? []), [issues]);
	const live = useLive(session, location);
	useRemote(beads, location, pane, issues !== undefined, picked === SHARING);
	// Another page saw a change, or a setup or a sync ended: this one looks too.
	const news = `${live?.version} ${live?.running === null}`;
	const seenNews = useRef(news);
	useEffect(() => {
		if (seenNews.current === news) return;
		seenNews.current = news;
		if (live !== undefined && (last.current?.kind !== "issues" || last.current.version !== live.version)) look();
	}, [news, live, look]);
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
	const here = useMemo(() => ({ workspace: session, at: location }), [session, location]);
	// The lists stay mounted under a shown issue, so Back finds the search, the open rows and the scroll as they were.
	return (
		<InPane value={here}>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: its keys are shortcuts to controls inside it. */}
			<div className={styles.pane} data-beads-pane="" onKeyDown={onKeyDown} ref={pane} tabIndex={-1}>
				<ErrorLine text={error} />
				<Age looks={looks} />
				{value === undefined && error === undefined ? <Text className={styles.note}>{t("loading")}</Text> : null}
				{value === undefined && error !== undefined ? (
					<Button className={styles.start} hierarchy="secondary" onClick={refresh}>
						{t("refresh")}
					</Button>
				) : null}
				{value?.kind === "missing" ? <Missing onRetry={refresh} /> : null}
				{value?.kind === "none" ? (
					<StartHere beads={beads} live={live} location={location} onDone={refresh} />
				) : null}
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
								waiting={
									<>
										<Waiting live={live} onOpen={() => pick(SHARING)} />
										<Unfinished acting={acting} live={live} />
									</>
								}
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
								live={live}
								location={location}
								mayChange={acting.me !== undefined}
								onBack={() => pick(undefined)}
								onChange={look}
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
								retry={looks.at ?? 0}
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
	const { value: read, at, error } = useRead(version, (ctx) => beads.show({ at: location, id }, ctx), retry);
	const texts = read === undefined ? undefined : patchedTexts(read, id, acting.patches, at ?? 0);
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
