// All issues, and finding among them: a view, words, and a value for each field. What narrows the list always shows, with
// one Clear. Titles and ids answer as one types; matches inside texts, which bd looks for, join a moment later.
import { Button, IconButton, Input, Text } from "@earendil-works/elanor-react";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	ChevronRightIcon,
	CloseSmallIcon,
	ErrorLine,
	ExpandMoreIcon,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./beads.module.css";
import type { Filter, Issue, SavedView } from "./contract.ts";
import { choicesOf, EVERYTHING_OPEN, FIELDS, findIn, narrows, sameFilter, wordsInTexts } from "./filter.ts";
import type { BeadsHeld } from "./held.ts";
import { Count, IssueButton, issueKey, Path, type Pick } from "./issue-parts.tsx";
import { type Pages, usePages } from "./loaded.ts";
import { LongList } from "./long-list.tsx";
import { messages } from "./messages.ts";
import { hasChildren, type Index, type Node, openAtFirst, pathOf } from "./tree.ts";
import { useRead } from "./use-issues.ts";

const VIEW_NAMES = {
	open: "viewOpen",
	ready: "viewReady",
	blocked: "viewBlocked",
	due: "viewDue",
	closed: "viewClosed",
	all: "viewAll",
} as const satisfies Record<Filter["view"], string>;

const VIEWS = ["open", "ready", "blocked", "due", "closed", "all"] as const;

const FIELD_NAMES = {
	type: "typeLabel",
	priority: "priorityLabel",
	label: "labelLabel",
	assignee: "assignTo",
} as const satisfies Record<(typeof FIELDS)[number], string>;

/** How many issues of a list show at first, and with each "more". */
const LISTED = 50;

/** How long the words stand still before bd looks for them in texts: a look keeps the agents out meanwhile. */
const PAUSE_MS = 600;

/** The issues bd found the words in, a page at a time; `open`: the closed ones left out. */
function useInTexts(beads: BeadsHeld, location: Location, words: string, open: boolean) {
	const wanted = wordsInTexts(words).join(" ");
	const [asked, setAsked] = useState("");
	useEffect(() => {
		const timer = setTimeout(() => setAsked(wanted), PAUSE_MS);
		return () => clearTimeout(timer);
	}, [wanted]);
	const pages = usePages(asked === "" ? "" : `${open} ${asked}`, (cursor, ctx) =>
		beads.find({ at: location, words: asked, open, cursor }, ctx),
	);
	const answered = asked === wanted && pages.issues !== undefined;
	const ids = useMemo(() => new Set(answered ? pages.issues?.map((issue) => issue.id) : []), [answered, pages.issues]);
	return {
		ids,
		looking: wanted !== "" && !answered && pages.error === undefined,
		further: answered && pages.further,
		more: pages.more,
		loading: pages.loading,
		error: pages.error,
	};
}

/**
 * The history the view shows, a page at a time, narrowed by the filter's fields. Words are not asked of it: they are
 * searched for (`useInTexts`).
 */
function useHistory(beads: BeadsHeld, location: Location, filter: Filter) {
	const on = (filter.view === "closed" || filter.view === "all") && filter.words.trim() === "";
	const { type, priority, label, assignee } = filter;
	return usePages(on ? JSON.stringify([type, priority, label, assignee]) : "", (cursor, ctx) =>
		beads.history({ at: location, type, priority, label, assignee, cursor }, ctx),
	);
}

/**
 * The issues the closed view lists: only as far back as history is read, so none is missing between two that show.
 */
function closedShown(issues: readonly Issue[], history: Pages): readonly Issue[] {
	const read = history.issues;
	if (read === undefined) return [];
	if (!history.further) return issues;
	const ids = new Set(read.map((issue) => issue.id));
	const last = read.at(-1)?.closed ?? "";
	return issues.filter((issue) => ids.has(issue.id) || (last !== "" && issue.closed >= last));
}

export function FindPage({
	issues,
	index,
	beads,
	location,
	total,
	focused,
	onPick,
}: {
	readonly issues: readonly Issue[];
	readonly index: Index;
	readonly beads: BeadsHeld;
	readonly location: Location;
	/** How many issues aren't done, more than are held while the server still reads them. */
	readonly total: number;
	/** Counts the asks for the search field: each focuses it. */
	readonly focused: number;
	readonly onPick: Pick;
}) {
	const { t } = useMessages(messages);
	const [filter, setFilter] = useState(EVERYTHING_OPEN);
	const [filtering, setFiltering] = useState(false);
	const [most, setMost] = useState(LISTED);
	// The rows the reader opened or closed; the rest follow `atFirst`, or are open while something narrows the tree.
	const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map());
	const onOpen = useCallback((id: string, open: boolean) => setChosen((now) => new Map(now).set(id, open)), []);
	const search = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (focused > 0) search.current?.focus();
	}, [focused]);
	const open = filter.view !== "all" && filter.view !== "closed";
	const inTexts = useInTexts(beads, location, filter.words, open);
	const history = useHistory(beads, location, filter);
	const loaded = useMemo(() => issues.filter((issue) => issue.category !== "done").length, [issues]);
	// Open issues the server hasn't read yet: what the views over them find may be only part.
	const short = filter.view !== "closed" && total > loaded;
	const atFirst = useMemo(() => openAtFirst(index, issues), [index, issues]);
	const choices = useMemo(() => choicesOf(issues), [issues]);
	const worded = filter.words.trim() !== "";
	const found = useMemo(
		() =>
			findIn(
				index,
				filter.view === "closed" && !worded ? closedShown(issues, history) : issues,
				filter,
				inTexts.ids,
			),
		[index, issues, filter, inTexts.ids, worded, history],
	);
	const narrowed = narrows(filter);
	const rows = useMemo(
		() => (found.kind === "tree" ? rowsOf(found.nodes, (id) => narrowed || (chosen.get(id) ?? atFirst.has(id))) : []),
		[found, narrowed, chosen, atFirst],
	);
	// How many match in all, where bd says more do than are here, and how many closed ones aren't.
	const done = useMemo(
		() => (history.total === undefined ? 0 : findIn(index, issues, { ...filter, view: "closed" }, inTexts.ids).count),
		[index, issues, filter, inTexts.ids, history.total],
	);
	const listed = found.kind === "list" ? found.issues.slice(0, most) : [];
	const unloaded = history.total === undefined || !history.further ? 0 : Math.max(0, history.total - done);
	const count = found.count + (filter.view === "closed" ? unloaded : 0);
	// Words are searched for in texts from three letters, and a page of matches at a time.
	const partial =
		short ||
		(filter.view === "all" && unloaded > 0) ||
		(worded && (inTexts.further || (!open && wordsInTexts(filter.words).length === 0)));
	const change = (part: Partial<Filter>) => {
		setFilter({ ...filter, ...part });
		setMost(LISTED);
	};
	const nameOf = (field: (typeof FIELDS)[number], value: string) =>
		field === "priority" ? t("priority", Number(value)) : value;
	const views = useViews(beads, location);
	const kept = views.list.find((each) => sameFilter(each.filter, filter));
	const offered = VIEWS.filter(
		(view) => view !== "due" || filter.view === "due" || issues.some((each) => each.due !== ""),
	);
	return (
		<section aria-label={t("allIssues")} className={styles.section} data-beads-all="">
			<h2 className={styles.detailTitle}>{t("allIssues")}</h2>
			<Input
				aria-label={t("search")}
				data-beads-search=""
				maxLength={200}
				onChange={(event) => change({ words: event.currentTarget.value })}
				placeholder={t("search")}
				ref={search}
				value={filter.words}
			/>
			<div className={styles.actions}>
				<select
					aria-label={t("view")}
					className={styles.date}
					data-beads-view={filter.view}
					onChange={(event) => {
						const { value } = event.currentTarget;
						const own = views.list.find((each) => `own ${each.name}` === value);
						if (own !== undefined) setFilter(own.filter);
						else change({ view: value as Filter["view"] });
						setMost(LISTED);
					}}
					value={kept === undefined ? filter.view : `own ${kept.name}`}
				>
					{offered.map((view) => (
						<option key={view} value={view}>
							{t(VIEW_NAMES[view])}
						</option>
					))}
					{views.list.length === 0 ? null : (
						<optgroup label={t("viewsOwn")}>
							{views.list.map(({ name }) => (
								<option key={name} value={`own ${name}`}>
									{name}
								</option>
							))}
						</optgroup>
					)}
				</select>
				<Button
					aria-expanded={filtering}
					data-beads-filters=""
					hierarchy="tertiary"
					onClick={() => setFiltering(!filtering)}
				>
					{t("filters")}
				</Button>
			</div>
			{filtering ? (
				<div className={styles.more}>
					{FIELDS.map((field) => (
						<label className={styles.property} key={field}>
							<span className={styles.line}>{t(FIELD_NAMES[field])}</span>
							<select
								className={styles.date}
								data-beads-filter={field}
								onChange={(event) => change({ [field]: event.currentTarget.value })}
								value={filter[field]}
							>
								<option value="">{t("filterAny")}</option>
								{(filter[field] === "" || choices[field].includes(filter[field])
									? choices[field]
									: [filter[field], ...choices[field]]
								).map((value) => (
									<option key={value} value={value}>
										{nameOf(field, value)}
									</option>
								))}
							</select>
						</label>
					))}
				</div>
			) : null}
			{!narrowed ? null : (
				<div className={styles.actions} data-beads-narrowed="">
					{FIELDS.filter((field) => filter[field] !== "").map((field) => (
						<span className={styles.label} key={field}>
							{nameOf(field, filter[field])}
							<button
								aria-label={t("filterRemove", nameOf(field, filter[field]))}
								onClick={() => change({ [field]: "" })}
								type="button"
							>
								<CloseSmallIcon />
							</button>
						</span>
					))}
					<button
						className={styles.offer}
						data-beads-clear=""
						onClick={() => setFilter({ ...EVERYTHING_OPEN, view: filter.view })}
						type="button"
					>
						{t("filterClear")}
					</button>
				</div>
			)}
			<div className={styles.actions}>
				<output className={styles.line} data-beads-count={count}>
					{partial ? t("atLeast", t("foundCount", count)) : t("foundCount", count)}
					{inTexts.looking || history.loading ? ` ${t("lookingInTexts")}` : null}
				</output>
				<KeepView filter={filter} kept={kept} narrowed={narrowed} views={views} />
			</div>
			<ErrorLine text={inTexts.error} />
			<ErrorLine text={history.error} />
			{found.count === 0 && !inTexts.looking && !history.loading ? (
				<Text className={styles.note}>{issues.length === 0 ? t("noIssues") : t("noMatch")}</Text>
			) : found.kind === "tree" ? (
				<Tree index={index} onOpen={onOpen} onPick={onPick} rows={rows} />
			) : (
				<>
					<LongList
						className={styles.streams}
						data-beads-list=""
						data-short=""
						items={listed}
						keyOf={issueKey}
						row={(issue, at) => (
							<li
								aria-posinset={at + 1}
								aria-setsize={listed.length}
								className={styles.stream}
								data-beads-row={issue.id}
							>
								<Path issues={pathOf(index, issue)} />
								<IssueButton index={index} issue={issue} onPick={onPick} />
								{filter.view === "due" ? <span className={styles.line}>{t("dueOn", issue.due)}</span> : null}
							</li>
						)}
					/>
					{count <= most ? null : (
						<button
							className={styles.offer}
							data-beads-more-listed=""
							onClick={() => {
								setMost(most + LISTED);
								if (most + LISTED > found.count && history.further) history.more();
							}}
							type="button"
						>
							{t("more", count - most)}
						</button>
					)}
				</>
			)}
			{short ? <Text className={styles.note}>{t("openLoaded", loaded, total)}</Text> : null}
			{filter.view === "all" && unloaded > 0 ? (
				<>
					<Text className={styles.note}>{t("closedUnloaded", unloaded)}</Text>
					<button className={styles.offer} data-beads-load-closed="" onClick={history.more} type="button">
						{t("closedLoad")}
					</button>
				</>
			) : null}
			{worded && inTexts.further ? (
				<button className={styles.offer} data-beads-search-more="" onClick={inTexts.more} type="button">
					{t("searchMore")}
				</button>
			) : null}
			{worded && !open && wordsInTexts(filter.words).length === 0 ? (
				<Text className={styles.note}>{t("closedSearchShort")}</Text>
			) : null}
			<Text className={styles.line}>{t("keys")}</Text>
		</section>
	);
}

type Views = {
	readonly list: readonly SavedView[];
	readonly pending: boolean;
	readonly error: string | undefined;
	readonly keep: (view: SavedView) => Promise<boolean>;
	readonly drop: (name: string) => Promise<boolean>;
};

/** The person's kept views, and changing them. */
function useViews(beads: BeadsHeld, location: Location): Views {
	const action = useAction();
	const { value } = useRead("views", (ctx) => beads.views({ at: location }, ctx));
	const [changed, setChanged] = useState<readonly SavedView[]>();
	const done = (result: { readonly kind: string; readonly value?: readonly SavedView[] }) => {
		if (result.kind !== "done" || result.value === undefined) return false;
		setChanged(result.value);
		return true;
	};
	return {
		list: changed ?? value ?? [],
		pending: action.pending,
		error: action.error,
		keep: async (view) => done(await action.run((ctx) => beads.keepView({ at: location, view }, ctx))),
		drop: async (name) => done(await action.run((ctx) => beads.dropView({ at: location, name }, ctx))),
	};
}

/** Keeping what is asked for under a name, offered once there is something to keep; or forgetting a kept one. */
function KeepView({
	filter,
	kept,
	narrowed,
	views,
}: {
	readonly filter: Filter;
	readonly kept: SavedView | undefined;
	readonly narrowed: boolean;
	readonly views: Views;
}) {
	const { t } = useMessages(messages);
	const [name, setName] = useState<string>();
	if (kept !== undefined)
		return (
			<button
				className={styles.offer}
				data-beads-drop-view=""
				disabled={views.pending}
				onClick={() => void views.drop(kept.name)}
				type="button"
			>
				{t("viewDrop", kept.name)}
			</button>
		);
	if (!narrowed) return null;
	if (name === undefined)
		return (
			<button className={styles.offer} data-beads-keep-view="" onClick={() => setName("")} type="button">
				{t("viewKeep")}
			</button>
		);
	const wanted = name.trim();
	return (
		<form
			className={styles.actions}
			onKeyDown={(event) => {
				if (event.key === "Escape") setName(undefined);
			}}
			onSubmit={async (event) => {
				event.preventDefault();
				const view = { name: wanted, filter: { ...filter, words: filter.words.trim() } };
				if (wanted !== "" && (await views.keep(view))) setName(undefined);
			}}
		>
			<Input
				aria-label={t("viewName")}
				autoFocus
				data-beads-view-name=""
				maxLength={60}
				onChange={(event) => setName(event.currentTarget.value)}
				placeholder={t("viewName")}
				value={name}
			/>
			<Button disabled={wanted === ""} pending={views.pending} type="submit">
				{t("save")}
			</Button>
			<IconButton
				aria-label={t("cancel")}
				hierarchy="tertiary"
				onClick={() => setName(undefined)}
				title={t("cancel")}
			>
				<CloseSmallIcon />
			</IconButton>
			<ErrorLine text={views.error} />
		</form>
	);
}

/** A row of the tree: how deep it stands, which it is of how many beside it, and whether it is open, where it can be. */
type TreeRow = {
	readonly issue: Issue;
	readonly depth: number;
	readonly at: number;
	readonly of: number;
	readonly open: boolean | undefined;
};

/** The rows `nodes` show, the children of an open one after it. */
function rowsOf(nodes: readonly Node[], isOpen: (id: string) => boolean): TreeRow[] {
	const rows: TreeRow[] = [];
	const add = (siblings: readonly Node[], depth: number) => {
		for (const [at, { issue, children }] of siblings.entries()) {
			const open = children.length === 0 ? undefined : isOpen(issue.id);
			rows.push({ issue, depth, at: at + 1, of: siblings.length, open });
			if (open) add(children, depth + 1);
		}
	};
	add(nodes, 0);
	return rows;
}

const rowKey = ({ issue }: TreeRow) => issue.id;

type TreeActs = {
	readonly index: Index;
	readonly onOpen: (id: string, open: boolean) => void;
	readonly onPick: Pick;
};

/** The tree as one list of rows, so only those near what shows need be in the page. */
function Tree({ rows, ...acts }: TreeActs & { readonly rows: readonly TreeRow[] }) {
	const { t } = useMessages(messages);
	return (
		<LongList
			aria-label={t("allIssues")}
			className={styles.list}
			items={rows}
			keyOf={rowKey}
			role="tree"
			row={(row) => <TreeItem {...acts} {...row} />}
		/>
	);
}

/** One row; drawn again only when it changed, as every scroll and typed letter asks for all of them. */
const TreeItem = memo(function TreeItem({ issue, depth, at, of, open, index, onOpen, onPick }: TreeActs & TreeRow) {
	const { t } = useMessages(messages);
	const indent: CSSProperties & { readonly "--beads-depth": number } = { "--beads-depth": depth };
	return (
		<li
			aria-expanded={open}
			aria-level={depth + 1}
			aria-posinset={at}
			aria-setsize={of}
			className={styles.row}
			data-beads-row={issue.id}
			data-category={issue.category}
			onKeyDown={({ key }) => {
				if ((key === "ArrowLeft" && open === true) || (key === "ArrowRight" && open === false))
					onOpen(issue.id, !open);
			}}
			role="treeitem"
			style={indent}
			tabIndex={-1}
		>
			{open === undefined ? (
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
			{hasChildren(index, issue) ? <Count progress={index.progressOf(issue)} /> : null}
		</li>
	);
});
