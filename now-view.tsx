// The Now page: what needs a person, the work under way by stream, and the other streams for the whole picture. Each part
// is there only while it has something to say; "nothing needs you" is said in a line. Every issue opens on a press.
import { IconButton, Text } from "@earendil-works/elanor-react";
import type { EpochMs, SessionId } from "@earendil-works/pi-roam/v1";
import { AddIcon, CloudSyncIcon, RefreshIcon, SearchIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { type Acting, Acts } from "./act-view.tsx";
import styles from "./beads.module.css";
import type { Issue } from "./contract.ts";
import { ALL, SHARING } from "./contract.web.ts";
import { AddForm } from "./edit-view.tsx";
import { Count, issueKey, type Pick, StatusDot, useGateWords } from "./issue-parts.tsx";
import { LongList } from "./long-list.tsx";
import { useDragIssue } from "./mention-view.tsx";
import { messages } from "./messages.ts";
import { type Need, nowOf, quietFor, type Stream } from "./now.ts";
import { blockersOf, hasChildren, type Index, isClosed } from "./tree.ts";
import { useNow } from "./use-issues.ts";

/** How many other streams show before "more": fewer beside work under way, which they are the background of. */
const OTHERS_BESIDE = 5;
const OTHERS_ALONE = 8;

/** How many issues in no epic show, where no epic gathers them. */
const LOOSE = 3;

const needKey = ({ issue }: Need) => issue.id;
const streamKey = ({ epic }: Stream) => epic?.id ?? "";

type Shown = { readonly index: Index; readonly now: number; readonly onPick: Pick };

export function NowPage({
	session,
	issues,
	index,
	waiting,
	recentCut,
	attentionCut,
	total,
	acting,
	adding,
	onAdding,
	onPick,
	onRefresh,
}: {
	readonly session: SessionId;
	readonly issues: readonly Issue[];
	readonly index: Index;
	/** The line about sharing, while something waits. */
	readonly waiting: ReactNode;
	/** More was closed since yesterday than is listed. */
	readonly recentCut: boolean;
	/** More is under way or waits for a person than is listed. */
	readonly attentionCut: boolean;
	/** How many issues aren't done; more than are listed in a large store. */
	readonly total: number;
	readonly acting: Acting;
	/** Whether the form for a new issue is open. */
	readonly adding: boolean;
	readonly onAdding: (adding: boolean) => void;
	readonly onPick: Pick;
	readonly onRefresh: () => void;
}) {
	const { t } = useMessages(messages);
	const now = useNow(60_000);
	const { needs, active, others, loose, inProgress, quiet } = useMemo(
		() => nowOf(index, issues, now),
		[index, issues, now],
	);
	useEffect(() => tellNeeds(session, needs.length), [session, needs.length]);
	const loaded = issues.filter((issue) => !isClosed(issue)).length;
	// The streams whose news shows; kept here, as a stream far from what shows is not in the page.
	const [recents, setRecents] = useState<ReadonlySet<string>>(new Set());
	const toggleRecent = (key: string) =>
		setRecents((had) => {
			const next = new Set(had);
			if (!next.delete(key)) next.add(key);
			return next;
		});
	const [allOthers, setAllOthers] = useState(false);
	const shown = { index, now, onPick };
	const most = active.length > 0 ? OTHERS_BESIDE : OTHERS_ALONE;
	return (
		<>
			<div className={styles.head}>
				{needs.length === 0 ? (
					<Text className={styles.note}>{issues.length === 0 ? t("noIssues") : t("nothingNeedsYou")}</Text>
				) : (
					<h3 className={styles.heading}>
						{t("needsYou")} <span className={styles.count}>{needs.length}</span>
					</h3>
				)}
				<div className={styles.tools}>
					{acting.me === undefined ? null : (
						<IconButton
							aria-expanded={adding}
							aria-label={t("add")}
							data-beads-new=""
							hierarchy="tertiary"
							onClick={() => onAdding(!adding)}
							title={t("add")}
						>
							<AddIcon />
						</IconButton>
					)}
					<IconButton
						aria-label={t("allIssues")}
						data-beads-all-open=""
						hierarchy="tertiary"
						onClick={() => onPick(ALL)}
						title={t("allIssues")}
					>
						<SearchIcon />
					</IconButton>
					<IconButton
						aria-label={t("sharing")}
						data-beads-sharing-open=""
						hierarchy="tertiary"
						onClick={() => onPick(SHARING)}
						title={t("sharing")}
					>
						<CloudSyncIcon />
					</IconButton>
					<IconButton aria-label={t("refresh")} hierarchy="tertiary" onClick={onRefresh} title={t("refresh")}>
						<RefreshIcon />
					</IconButton>
				</div>
			</div>
			{waiting}
			{adding ? <AddForm acting={acting} index={index} onClose={() => onAdding(false)} parent={undefined} /> : null}
			{needs.length === 0 ? null : (
				<LongList
					aria-label={t("needsYou")}
					className={styles.list}
					items={needs}
					keyOf={needKey}
					row={(need, place) => (
						<li {...place} className={styles.need}>
							<NeedEntry {...shown} need={need} />
							<Acts acting={acting} full={false} index={index} issue={need.issue} />
						</li>
					)}
				/>
			)}
			{active.length === 0 ? (
				issues.length === 0 ? null : (
					<Text className={styles.note}>{t("nobodyWorks")}</Text>
				)
			) : (
				<section aria-label={t("underWay")} className={styles.section} data-beads-in-progress="">
					<h3 className={styles.heading}>
						{t("underWay")} <span className={styles.count}>{t("underWayCount", inProgress, quiet)}</span>
					</h3>
					<LongList
						className={styles.streams}
						items={active}
						keyOf={streamKey}
						row={(stream, place) => (
							<li {...place} className={styles.stream} data-beads-stream={streamKey(stream)}>
								<ActiveStream
									{...shown}
									onToggle={() => toggleRecent(streamKey(stream))}
									open={recents.has(streamKey(stream))}
									stream={stream}
								/>
							</li>
						)}
					/>
				</section>
			)}
			{others.length === 0 ? null : (
				<section aria-label={t("otherStreams")} className={styles.section} data-beads-others="">
					<h3 className={styles.heading}>
						{active.length > 0 ? t("otherStreams") : t("streams")}{" "}
						<span className={styles.count}>{others.length}</span>
					</h3>
					<LongList
						className={styles.streams}
						data-short=""
						items={allOthers ? others : others.slice(0, most)}
						keyOf={streamKey}
						row={(stream, place) => (
							<li {...place} className={styles.stream} data-beads-stream={stream.epic?.id}>
								{stream.epic === undefined ? null : <Entry {...shown} issue={stream.epic} />}
								{active.length > 0 ? null : <Next {...shown} stream={stream} />}
							</li>
						)}
					/>
					{others.length <= most ? null : (
						<button className={styles.toggle} onClick={() => setAllOthers(!allOthers)} type="button">
							{allOthers ? t("fewer") : t("more", others.length - most)}
						</button>
					)}
				</section>
			)}
			{loose === undefined ? null : (
				<section aria-label={t("noEpic")} className={styles.section} data-beads-loose="">
					<h3 className={styles.heading}>
						{others.length + active.length === 0 ? t("next") : t("noEpic")}{" "}
						<span className={styles.count}>{t("readyCount", loose.next.length)}</span>
					</h3>
					<ul className={styles.list}>
						{loose.next.slice(0, LOOSE).map((issue) => (
							<li key={issue.id}>
								<Entry {...shown} issue={issue} />
							</li>
						))}
					</ul>
				</section>
			)}
			{total > loaded ? (
				<Text className={styles.note} data-beads-partial="">
					{t("openLoaded", loaded, total)}
				</Text>
			) : null}
			{attentionCut ? <Text className={styles.note}>{t("attentionCut")}</Text> : null}
			{recentCut ? <Text className={styles.note}>{t("recentCut")}</Text> : null}
			<button className={styles.waiting} onClick={() => onPick(ALL)} type="button">
				{t("allIssues")}
			</button>
		</>
	);
}

/** A stream somebody works on: its epic, the work beside a rule, what is next, and what happened since yesterday. */
function ActiveStream({
	stream,
	open,
	onToggle,
	...shown
}: Shown & {
	readonly stream: Stream;
	/** Whether what happened since yesterday shows. */
	readonly open: boolean;
	readonly onToggle: () => void;
}) {
	const { t } = useMessages(messages);
	const { epic, working, finished, made } = stream;
	return (
		<>
			{epic === undefined ? (
				<h4 className={styles.heading}>{t("noEpic")}</h4>
			) : (
				<Entry {...shown} issue={epic}>
					{working.length > 0 ? null : (
						<span className={styles.under}>
							{t("claimedWhole")} · <Since {...shown} issue={epic} />
						</span>
					)}
				</Entry>
			)}
			<div className={styles.within}>
				{working.length === 0 ? null : (
					<LongList
						className={styles.list}
						items={working}
						keyOf={issueKey}
						row={(issue, place) => (
							<li {...place} data-beads-working={issue.id}>
								<Entry {...shown} issue={issue}>
									<span className={styles.under}>
										{issue.assignee === "" ? null : `${issue.assignee} · `}
										<Since {...shown} issue={issue} />
									</span>
									<WaitsFor index={shown.index} issue={issue} />
								</Entry>
							</li>
						)}
					/>
				)}
				<Next {...shown} stream={stream} />
				{finished.length + made.length === 0 ? null : (
					<button aria-expanded={open} className={styles.toggle} onClick={onToggle} type="button">
						{t("sinceYesterday", finished.length, made.length)}
					</button>
				)}
				{open ? (
					<LongList
						className={styles.list}
						data-beads-recent=""
						items={[...finished, ...made]}
						keyOf={issueKey}
						row={(issue, place) => (
							<li {...place}>
								<Entry {...shown} issue={issue} />
							</li>
						)}
					/>
				) : null}
			</div>
		</>
	);
}

/** An issue as an entry of the page, `children` under its title; one with issues under it says how many are closed. */
function Entry({ issue, index, onPick, children }: Shown & { readonly issue: Issue; readonly children?: ReactNode }) {
	const drag = useDragIssue(issue);
	return (
		<button
			className={styles.entry}
			data-beads-issue={issue.id}
			data-epic={issue.type === "epic" || undefined}
			{...drag}
			onClick={() => onPick(issue.id)}
			title={issue.title}
			type="button"
		>
			<StatusDot index={index} issue={issue} />
			<span className={styles.entryTitle}>{issue.title}</span>
			{hasChildren(index, issue) ? <Count progress={index.progressOf(issue)} /> : <span />}
			{children}
		</button>
	);
}

/** When an issue last changed, or how long it has been quiet. */
function Since({ issue, now }: Shown & { readonly issue: Issue }) {
	const { t } = useMessages(messages);
	const quiet = quietFor(issue, now);
	const at = Date.parse(issue.updated);
	if (Number.isNaN(at)) return null;
	if (quiet === undefined) return <TimeAgo at={at as EpochMs} />;
	const hours = Math.floor(quiet / 3_600_000);
	return <>{hours < 48 ? t("quietHours", hours) : t("quietDays", Math.floor(hours / 24))}</>;
}

/** The first of what blocks an issue in progress. */
function WaitsFor({ issue, index }: { readonly issue: Issue; readonly index: Index }) {
	const { t } = useMessages(messages);
	const { here, elsewhere } = blockersOf(index, issue);
	const what = here[0]?.title ?? elsewhere[0];
	if (what === undefined) return null;
	return <span className={`${styles.under} ${styles.blocked}`}>{t("waitsFor", what)}</span>;
}

/** The issue to start next in a stream. */
function Next({ stream, onPick }: Shown & { readonly stream: Stream }) {
	const { t } = useMessages(messages);
	const [next] = stream.next;
	if (next === undefined) return null;
	return (
		<button
			className={styles.toggle}
			data-beads-next={next.id}
			onClick={() => onPick(next.id)}
			title={next.title}
			type="button"
		>
			<span className={styles.nextLine}>
				{t("next")} <span className={styles.nextTitle}>{next.title}</span>
			</span>
		</button>
	);
}

/** What waits for a person. */
function NeedEntry({ need: { issue, holds }, onPick }: Shown & { readonly need: Need }) {
	const { t } = useMessages(messages);
	const waits = useGateWords(issue.gate);
	const at = Date.parse(issue.created);
	return (
		<button
			className={styles.entry}
			data-beads-issue={issue.id}
			data-beads-need={issue.id}
			data-plain=""
			onClick={() => onPick(issue.id)}
			type="button"
		>
			<span className={styles.entryTitle}>{issue.title}</span>
			<span className={styles.under}>
				{[waits, holds > 0 ? t("holds", holds) : undefined].filter((each) => each !== undefined).join(" · ")}
				{waits === undefined && holds === 0 ? null : " · "}
				{Number.isNaN(at) ? null : <TimeAgo at={at as EpochMs} />}
			</span>
		</button>
	);
}

/** How much needs a person, by session, from the pane to its tab: the tab stands outside the pane. */
const needsBySession = new Map<SessionId, number>();
const listeners = new Set<() => void>();

function tellNeeds(session: SessionId, count: number): void {
	if (needsBySession.get(session) === count) return;
	needsBySession.set(session, count);
	for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
	listeners.add(listener);
	return () => listeners.delete(listener);
};

/** Names the pane's tab with what needs a person, once the pane has read it; draws nothing. */
export function TabName({
	session,
	onName,
}: {
	readonly session: SessionId;
	readonly onName: (name: string | undefined) => void;
}) {
	const { t } = useMessages(messages);
	const count = useSyncExternalStore(subscribe, () => needsBySession.get(session) ?? 0);
	const name = count === 0 ? undefined : t("tabNeeds", count);
	useEffect(() => onName(name), [name, onName]);
	return null;
}
