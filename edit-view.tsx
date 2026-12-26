// Making and editing issues: the form for a new one, an issue's title, texts and rarer fields edited where they stand, its
// labels, its relations, and deleting it. What a person writes is kept until it is saved, also when somebody else changed
// the same meanwhile.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import { Button, IconButton, Input, Text, TextArea } from "@earendil-works/elanor-react";
import { CloseSmallIcon, EditIcon, ErrorLine, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useId, useRef, useState } from "react";
import { type Acting, drafts } from "./act-view.tsx";
import { offerOf } from "./acts.ts";
import styles from "./beads.module.css";
import type { EditField, Issue, IssueTexts, Relate } from "./contract.ts";
import { wordsInTexts } from "./filter.ts";
import { IssueButton, type Pick, StatusDot } from "./issue-parts.tsx";
import { usePages, useStill } from "./loaded.ts";
import { LongList } from "./long-list.tsx";
import { messages } from "./messages.ts";
import type { Change } from "./patches.ts";
import { candidates, MADE, type Related, type Relation, relateTo, relationsOf } from "./relations.ts";
import type { Index } from "./tree.ts";
import { useRead } from "./use-issues.ts";

/** bd's own types a person makes; a project's own are added from its issues. */
const TYPES = ["task", "bug", "feature", "chore", "epic", "decision", "spike", "story", "milestone"];

function typesOf(index: Index): string[] {
	const types = new Set(TYPES);
	for (const issue of index.byId.values()) if (issue.gate === null && issue.type !== "") types.add(issue.type);
	return [...types];
}

const PRIORITIES = [0, 1, 2, 3, 4];

/**
 * A new issue in `parent`, or in none: a title and Enter. It stays open for the next one, the title empty and focused.
 */
export function AddForm({
	parent,
	index,
	acting,
	onClose,
}: {
	readonly parent: Issue | undefined;
	readonly index: Index;
	readonly acting: Acting;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const key = `add\n${parent?.id ?? ""}`;
	const [title, setTitle] = useState(() => drafts.get(key) ?? "");
	const [type, setType] = useState("task");
	const [priority, setPriority] = useState(2);
	const input = useRef<HTMLInputElement>(null);
	const id = useId();
	const { beads, location, change, failure, pending } = acting;
	const write = (text: string) => {
		setTitle(text);
		drafts.set(key, text);
	};
	const submit = async (start = false) => {
		const wanted = title.trim();
		if (wanted === "" || pending) return;
		const made = await change(
			{ id: "", title: wanted },
			t("didAdd"),
			(ctx) => beads.create({ at: location, title: wanted, type, priority, parent: parent?.id ?? "" }, ctx),
			({ id, revision }) => ({
				id,
				shows: { kind: "made", issue: madeOf(id, wanted, type, priority, parent) },
				back: {
					call: (ctx) => beads.uncreate({ at: location, id, revision }, ctx),
					shows: { kind: "gone" },
				},
			}),
		);
		if (made === undefined) return;
		write("");
		if (start) await acting.startSaved(madeOf(made.value.id, wanted, type, priority, parent));
		input.current?.focus();
	};
	return (
		<form
			className={styles.more}
			data-beads-add-form=""
			onKeyDown={(event) => {
				if (event.key === "Escape") onClose();
			}}
			onSubmit={(event) => {
				event.preventDefault();
				void submit();
			}}
		>
			<div className={styles.part}>
				<label className={styles.heading} htmlFor={id}>
					{t("addTitle")}
				</label>
				<Input
					autoFocus
					id={id}
					maxLength={500}
					readOnly={pending}
					onChange={(event) => write(event.currentTarget.value)}
					ref={input}
					value={title}
				/>
				{parent === undefined ? null : <span className={styles.line}>{t("addIn", parent.title)}</span>}
			</div>
			<div className={styles.actions}>
				<Choice label={t("typeLabel")} onChange={setType} options={typesOf(index)} value={type} />
				<Choice
					label={t("priorityLabel")}
					nameOf={(each) => t("priority", Number(each))}
					onChange={(each) => setPriority(Number(each))}
					options={PRIORITIES.map(String)}
					value={String(priority)}
				/>
			</div>
			<ErrorLine text={failure?.id === "" ? failure.words : undefined} />
			<div className={styles.actions}>
				<Button data-beads-add="" disabled={title.trim() === ""} pending={pending} type="submit">
					{t("addButton")}
				</Button>
				<Button
					data-beads-start-work=""
					disabled={pending || !title.trim()}
					hierarchy="secondary"
					type="button"
					onClick={() => void submit(true)}
				>
					{t("doClaim")}
				</Button>
				<Button hierarchy="tertiary" onClick={onClose}>
					{t("addDone")}
				</Button>
			</div>
		</form>
	);
}

/** A new issue as it shows until a read has it. */
function madeOf(id: string, title: string, type: string, priority: number, parent: Issue | undefined): Issue {
	const now = new Date().toISOString();
	return {
		id,
		title,
		type,
		priority,
		status: "open",
		category: "active",
		assignee: "",
		parent: parent?.id ?? null,
		blockers: [],
		links: [],
		// bd gives it its parent's.
		labels: parent?.labels ?? [],
		human: false,
		ready: true,
		gate: null,
		created: now,
		updated: now,
		started: "",
		closed: "",
		due: "",
		comments: 0,
		childCount: 0,
	};
}

/** What shows of an issue whose `field` became `value`. */
function showsOf(field: EditField, value: string): Change {
	if (field === "title" || field === "type") return { kind: "changed", part: { [field]: value } };
	return { kind: "changed", part: field === "due" ? { due: value } : {}, texts: { [field]: value } };
}

/** One of a few words. */
function Choice({
	label,
	options,
	value,
	nameOf = (each) => each,
	onChange,
	disabled,
}: {
	readonly label: string;
	readonly options: readonly string[];
	readonly value: string;
	readonly nameOf?: (option: string) => string;
	readonly onChange: (option: string) => void;
	readonly disabled?: boolean;
}) {
	return (
		<select
			aria-label={label}
			className={styles.date}
			disabled={disabled}
			onChange={(event) => onChange(event.currentTarget.value)}
			title={label}
			value={value}
		>
			{options.includes(value) ? null : <option value={value}>{nameOf(value)}</option>}
			{options.map((each) => (
				<option key={each} value={each}>
					{nameOf(each)}
				</option>
			))}
		</select>
	);
}

type FieldKind = "line" | "text" | "date" | "hours";

/**
 * One field: `children` with a quiet Edit, or its form. The text the person started from goes along with a save, so what
 * somebody else wrote meanwhile isn't written over: it shows beside the draft, and the person decides.
 */
export function Editable({
	index,
	issue,
	field,
	name,
	value,
	kind,
	acting,
	adding,
	children,
}: {
	readonly issue: Issue;
	readonly index: Index;
	readonly field: EditField;
	/** The field's name, as the person reads it. */
	readonly name: string;
	readonly value: string;
	readonly kind: FieldKind;
	readonly acting: Acting;
	/** The field has no value and is being given one: its form shows at once, and this is called as it closes. */
	readonly adding?: (() => void) | undefined;
	readonly children: (edit: ReactNode) => ReactNode;
}) {
	const { t } = useMessages(messages);
	const key = `edit ${field}\n${issue.id}`;
	const shown = kind === "hours" ? hoursOf(value) : value;
	const [from, setFrom] = useState(adding === undefined ? undefined : value);
	const [draft, setDraft] = useState(() => drafts.get(key) ?? shown);
	const id = useId();
	const { me, pending, change, beads, location, failure } = acting;
	if (from === undefined)
		return children(
			me === undefined ? null : (
				<IconButton
					aria-label={t("editOf", name)}
					data-beads-edit={field}
					hierarchy="tertiary"
					onClick={() => {
						setFrom(value);
						setDraft(drafts.get(key) ?? shown);
					}}
					title={t("editOf", name)}
				>
					<EditIcon />
				</IconButton>
			),
		);
	const write = (text: string) => {
		setDraft(text);
		drafts.set(key, text);
	};
	const close = () => {
		drafts.delete(key);
		setFrom(undefined);
		adding?.();
	};
	const to = kind === "hours" ? minutesOf(draft) : kind === "text" ? draft.replace(/\s+$/, "") : draft.trim();
	const overtaken = value !== from;
	const canStart = me !== undefined && offerOf(issue, index, me).first.includes("claim");
	const save = async (start = false) => {
		if (to === undefined || pending || overtaken || me === undefined) return;
		if (to === from) {
			if (!start || (await acting.run(issue, { kind: "claim" }))) close();
			return;
		}
		const edit = { id: issue.id, field, from, to };
		const saved = await change(
			issue,
			t("didEdit", name),
			(ctx) => beads.edit({ at: location, edit }, ctx),
			() => ({
				shows: showsOf(field, to),
				back: {
					call: (ctx) => beads.edit({ at: location, edit: { ...edit, from: to, to: from } }, ctx),
					shows: showsOf(field, from),
				},
			}),
		);
		if (saved === undefined) return;
		close();
		if (start) await acting.startSaved(field === "title" ? { ...issue, title: to } : issue);
	};
	const control = {
		autoFocus: true,
		"data-beads-editing": field,
		readOnly: pending,
		id,
		onChange: (event: { currentTarget: { value: string } }) => write(event.currentTarget.value),
		value: draft,
	};
	return (
		<form
			className={styles.part}
			onKeyDown={(event) => {
				if (event.key === "Escape") close();
			}}
			onSubmit={(event) => {
				event.preventDefault();
				void save();
			}}
		>
			<label className={styles.heading} htmlFor={id}>
				{name}
			</label>
			{kind === "text" ? (
				<TextArea {...control} maxLength={50_000} rows={Math.min(16, Math.max(4, draft.split("\n").length + 1))} />
			) : kind === "date" ? (
				<input {...control} className={styles.date} type="date" />
			) : (
				<Input {...control} inputMode={kind === "hours" ? "decimal" : undefined} maxLength={1_000} />
			)}
			<ErrorLine text={failure?.id === issue.id ? failure.words : undefined} />
			{overtaken ? (
				<div className={styles.notice} data-beads-overtaken="">
					{t("editNow")}
					<div className={styles.text}>{value === "" ? t("none") : <Markdown text={shown} />}</div>
				</div>
			) : null}
			<div className={styles.actions}>
				{overtaken ? (
					<Button data-beads-mine="" disabled={pending} hierarchy="secondary" onClick={() => setFrom(value)}>
						{t("editMine")}
					</Button>
				) : (
					<Button data-beads-save="" disabled={to === undefined} pending={pending} type="submit">
						{t("save")}
					</Button>
				)}
				{canStart && !overtaken ? (
					<Button
						type="button"
						data-beads-start-work=""
						hierarchy="secondary"
						disabled={pending || to === undefined || (field === "title" && !to)}
						onClick={() => void save(true)}
					>
						{t("doClaim")}
					</Button>
				) : null}
				<Button disabled={pending} hierarchy="tertiary" onClick={close}>
					{t("cancel")}
				</Button>
			</div>
		</form>
	);
}

/** Minutes as hours: `90` is `1.5`. */
const hoursOf = (minutes: string) => (minutes === "" ? "" : String(Math.round((Number(minutes) / 60) * 100) / 100));

/** Hours as minutes, with a point or a comma; none for no number. */
function minutesOf(hours: string): string | undefined {
	const text = hours.trim().replace(",", ".");
	if (text === "") return "";
	const minutes = Math.round(Number(text) * 60);
	return Number.isFinite(minutes) && minutes > 0 ? String(minutes) : undefined;
}

const TEXTS = ["description", "acceptance", "design", "notes"] as const;

/** An issue's texts, each edited in place; those it hasn't are offered in one line. */
export function Texts({
	index,
	issue,
	texts,
	acting,
}: {
	readonly issue: Issue;
	readonly texts: IssueTexts;
	readonly index: Index;
	readonly acting: Acting;
}) {
	const { t } = useMessages(messages);
	const [adding, setAdding] = useState<EditField>();
	const may = acting.me !== undefined;
	const missing = TEXTS.filter((field) => texts[field] === "" && adding !== field);
	const readOnly = { ...acting, me: undefined };
	return (
		<>
			{TEXTS.filter((field) => !missing.includes(field)).map((field) => (
				<section aria-label={t(field)} key={field}>
					<Editable
						index={index}
						acting={texts.whole ? acting : readOnly}
						adding={adding === field ? () => setAdding(undefined) : undefined}
						field={field}
						issue={issue}
						kind="text"
						name={t(field)}
						value={texts[field]}
					>
						{(edit) => (
							<>
								<div className={styles.head}>
									<h3 className={styles.heading}>{t(field)}</h3>
									{edit}
								</div>
								<div className={styles.text}>
									{texts[field] === "" ? (
										<Text className={styles.note}>{t("none")}</Text>
									) : (
										<Markdown text={texts[field]} />
									)}
								</div>
							</>
						)}
					</Editable>
				</section>
			))}
			{texts.whole || !may ? null : <Text className={styles.note}>{t("editCut")}</Text>}
			{!may || !texts.whole ? null : (
				<Missing fields={missing.map((field) => [field, t(field)])} onAdd={setAdding} />
			)}
			{texts.closeReason === "" ? null : (
				<section>
					<h3 className={styles.heading}>{t("closeReason")}</h3>
					<div className={styles.text}>
						<Markdown text={texts.closeReason} />
					</div>
				</section>
			)}
		</>
	);
}

/** The fields an issue has nothing in, offered in one line. */
function Missing({
	fields,
	onAdd,
}: {
	readonly fields: readonly (readonly [EditField, string])[];
	readonly onAdd: (field: EditField) => void;
}) {
	const { t } = useMessages(messages);
	if (fields.length === 0) return null;
	return (
		<div className={styles.actions}>
			<span className={styles.line}>{t("addText")}</span>
			{fields.map(([field, name]) => (
				<button
					className={styles.offer}
					data-beads-add-field={field}
					key={field}
					onClick={() => onAdd(field)}
					type="button"
				>
					{name}
				</button>
			))}
		</div>
	);
}

/** An issue's rarer fields and its labels, a line each. */
export function Properties({
	issue,
	texts,
	index,
	acting,
}: {
	readonly issue: Issue;
	readonly texts: IssueTexts;
	readonly index: Index;
	readonly acting: Acting;
}) {
	const { t } = useMessages(messages);
	const { me, pending, change, beads, location } = acting;
	const [adding, setAdding] = useState<EditField>();
	const fields = [
		["due", t("due"), "date", texts.due],
		["estimate", t("estimate"), "hours", texts.estimate === "" ? "" : t("estimateShown", hoursOf(texts.estimate))],
		["spec", t("spec"), "line", texts.spec],
		["external", t("external"), "line", texts.external],
	] as const;
	const setType = (to: string) => {
		const edit = { id: issue.id, field: "type", from: issue.type, to } as const;
		void change(
			issue,
			t("didEdit", t("typeLabel")),
			(ctx) => beads.edit({ at: location, edit }, ctx),
			() => ({
				shows: showsOf("type", to),
				back: {
					call: (ctx) => beads.edit({ at: location, edit: { ...edit, from: to, to: issue.type } }, ctx),
					shows: showsOf("type", issue.type),
				},
			}),
		);
	};
	return (
		<section aria-label={t("properties")} className={styles.part} data-beads-properties="">
			<h3 className={styles.heading}>{t("properties")}</h3>
			<div className={styles.property}>
				<span className={styles.line}>{t("typeLabel")}</span>
				{me === undefined || issue.gate !== null ? (
					<span>{issue.type}</span>
				) : (
					<Choice
						disabled={pending}
						label={t("typeLabel")}
						onChange={setType}
						options={typesOf(index)}
						value={issue.type}
					/>
				)}
			</div>
			<Labels acting={acting} index={index} issue={issue} />
			{fields.map(([field, name, kind, shown]) =>
				shown === "" && adding !== field ? null : (
					<Editable
						index={index}
						acting={acting}
						adding={adding === field ? () => setAdding(undefined) : undefined}
						field={field}
						issue={issue}
						key={field}
						kind={kind}
						name={name}
						value={texts[field]}
					>
						{(edit) => (
							<div className={styles.property}>
								<span className={styles.line}>{name}</span>
								<span className={styles.address}>{shown}</span>
								{edit}
							</div>
						)}
					</Editable>
				),
			)}
			{me === undefined ? null : (
				<Missing
					fields={fields
						.filter(([field, , , shown]) => shown === "" && adding !== field)
						.map(([field, name]) => [field, name])}
					onAdd={setAdding}
				/>
			)}
		</section>
	);
}

function Labels({ issue, index, acting }: { readonly issue: Issue; readonly index: Index; readonly acting: Acting }) {
	const { t } = useMessages(messages);
	const [label, setLabel] = useState("");
	const known = useId();
	const { me, pending, change, beads, location } = acting;
	if (me === undefined && issue.labels.length === 0) return null;
	const relabel = (add: string[], remove: string[]) =>
		change(
			issue,
			t("didRelabel"),
			(ctx) => beads.relabel({ at: location, relabel: { id: issue.id, add, remove } }, ctx),
			(done) => ({
				shows: {
					kind: "changed",
					part: { labels: [...issue.labels.filter((each) => !done.remove.includes(each)), ...done.add] },
				},
				back: {
					call: (ctx) =>
						beads.relabel({ at: location, relabel: { id: issue.id, add: done.remove, remove: done.add } }, ctx),
					shows: { kind: "changed", part: { labels: issue.labels } },
				},
			}),
		);
	const wanted = label.trim();
	const labels = new Set([...index.byId.values()].flatMap((each) => each.labels));
	return (
		<div className={styles.property}>
			<span className={styles.line}>{t("labels")}</span>
			<div className={styles.actions}>
				{issue.labels.map((each) => (
					<span className={styles.label} data-beads-label={each} key={each}>
						{each}
						{me === undefined ? null : (
							<button
								aria-label={t("labelRemove", each)}
								disabled={pending}
								onClick={() => void relabel([], [each])}
								title={t("labelRemove", each)}
								type="button"
							>
								<CloseSmallIcon />
							</button>
						)}
					</span>
				))}
				{me === undefined ? null : (
					<form
						className={styles.actions}
						onSubmit={async (event) => {
							event.preventDefault();
							if (wanted !== "" && !wanted.includes(",") && (await relabel([wanted], [])) !== undefined)
								setLabel("");
						}}
					>
						<input
							aria-label={t("labelNew")}
							autoCapitalize="none"
							className={styles.date}
							data-beads-label-new=""
							list={known}
							maxLength={100}
							onChange={(event) => setLabel(event.currentTarget.value)}
							placeholder={t("labelNew")}
							size={12}
							value={label}
						/>
						<datalist id={known}>
							{[...labels].sort().map((each) => (
								<option key={each} value={each} />
							))}
						</datalist>
						{wanted === "" ? null : (
							<Button disabled={pending || wanted.includes(",")} hierarchy="secondary" type="submit">
								{t("labelAdd")}
							</Button>
						)}
					</form>
				)}
			</div>
		</div>
	);
}

const RELATION_NAMES = {
	partOf: "relatesPartOf",
	blockedBy: "relatesBlockedBy",
	blocks: "relatesBlocks",
	foundDuring: "relatesFoundDuring",
	found: "relatesFound",
	duplicateOf: "relatesDuplicateOf",
	duplicates: "relatesDuplicates",
	replacedBy: "relatesReplacedBy",
	replaces: "relatesReplaces",
	related: "relatesTo",
} as const satisfies Record<Relation, string>;

/** How many issues a search for one to relate to shows. */
const FOUND = 6;

const relatedKey = (related: Related) => related.id;

/** An issue's relations, by how the other issues stand to it, and the form for a new one. */
export function Relations({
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
	const { me, pending, change, beads, location } = acting;
	const relate = (what: Relate, words: string) =>
		change(
			issue,
			words,
			(ctx) => beads.relate({ at: location, relate: what }, ctx),
			(back) => ({ back: { call: (ctx) => beads.relate({ at: location, relate: back }, ctx) } }),
		);
	const nameOf = ({ id, issue: other }: Related) => {
		const [, project, what] = /^external:([^:]+):(.+)$/.exec(id) ?? [];
		return other?.title ?? (project === undefined || what === undefined ? id : t("blockedElsewhere", what, project));
	};
	return (
		<>
			{relationsOf(index, issue).map(([relation, others]) => (
				<section aria-label={t(RELATION_NAMES[relation])} key={relation}>
					<h3 className={styles.heading}>{t(RELATION_NAMES[relation])}</h3>
					<LongList
						className={styles.list}
						items={others}
						keyOf={relatedKey}
						row={(other, place) => (
							<li {...place} className={styles.row}>
								{other.issue === undefined ? (
									<span className={styles.title}>{nameOf(other)}</span>
								) : (
									<IssueButton index={index} issue={other.issue} onPick={onPick} />
								)}
								{me === undefined || other.remove === undefined ? null : (
									<IconButton
										aria-label={t("relationRemove", nameOf(other))}
										data-beads-unrelate={other.id}
										disabled={pending}
										hierarchy="tertiary"
										onClick={() => {
											if (other.remove !== undefined)
												void relate(
													other.remove,
													other.remove.kind === "move" ? t("didMove") : t("didUnrelate"),
												);
										}}
										title={t("relationRemove", nameOf(other))}
									>
										<CloseSmallIcon />
									</IconButton>
								)}
							</li>
						)}
					/>
				</section>
			))}
			{me === undefined || issue.gate !== null ? null : adding ? (
				<AddRelation
					acting={acting}
					index={index}
					issue={issue}
					onClose={() => setAdding(false)}
					onRelate={async (relation, other) => {
						const words =
							relation === "partOf"
								? t("didMove")
								: relation === "duplicateOf"
									? t("didDuplicate")
									: relation === "replacedBy"
										? t("didReplace")
										: t("didRelate");
						if ((await relate(relateTo(issue, relation, other), words)) !== undefined) setAdding(false);
					}}
				/>
			) : (
				<button className={styles.offer} data-beads-relate="" onClick={() => setAdding(true)} type="button">
					{t("relationAdd")}
				</button>
			)}
		</>
	);
}

type Made = (typeof MADE)[number];

function AddRelation({
	issue,
	index,
	acting: { beads, location, pending },
	onRelate,
	onClose,
}: {
	readonly issue: Issue;
	readonly index: Index;
	readonly acting: Acting;
	readonly onRelate: (relation: Made, other: Issue) => Promise<void>;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const [relation, setRelation] = useState<Made>("blockedBy");
	const [search, setSearch] = useState("");
	// History is searched by bd, so a done issue not here yet can be picked too.
	const words = useStill(wordsInTexts(search).join(" "));
	usePages(words, (cursor, ctx) => beads.find({ at: location, words, cursor }, ctx));
	const found = candidates(index, issue, search, FOUND);
	// A closed issue can't be closed again as one of these.
	const offered = MADE.filter(
		(each) => issue.category !== "done" || (each !== "duplicateOf" && each !== "replacedBy"),
	);
	return (
		<fieldset
			className={styles.more}
			data-beads-relating=""
			onKeyDown={(event) => {
				if (event.key === "Escape") onClose();
			}}
		>
			<legend className={styles.heading}>{t("relationAdd")}</legend>
			<Choice
				label={t("relationHow")}
				nameOf={(each) => t(RELATION_NAMES[each as Made])}
				onChange={(each) => setRelation(each as Made)}
				options={offered}
				value={relation}
			/>
			{relation === "duplicateOf" || relation === "replacedBy" ? (
				<span className={styles.line}>{t("relationCloses")}</span>
			) : null}
			<Input
				aria-label={t("relationFind")}
				autoFocus
				onChange={(event) => setSearch(event.currentTarget.value)}
				placeholder={t("relationFind")}
				value={search}
			/>
			{search.trim() !== "" && found.length === 0 ? <Text className={styles.note}>{t("noMatch")}</Text> : null}
			<ul className={styles.list}>
				{found.map((other) => (
					<li className={styles.row} data-beads-found={other.id} key={other.id}>
						<button
							className={styles.issue}
							disabled={pending}
							onClick={() => void onRelate(relation, other)}
							title={other.title}
							type="button"
						>
							<StatusDot index={index} issue={other} />
							<span className={styles.title}>{other.title}</span>
							<span className={`${styles.meta} ${styles.id}`}>{other.id}</span>
						</button>
					</li>
				))}
			</ul>
			<Button className={styles.start} hierarchy="tertiary" onClick={onClose}>
				{t("cancel")}
			</Button>
		</fieldset>
	);
}

/** How many of the issues that would go are named. */
const DOOMED_NAMED = 10;

/** Deleting, the one thing that asks first: what would go is named, as bd says it. */
export function Remove({
	issue,
	acting,
	onRemoved,
}: {
	readonly issue: Issue;
	readonly acting: Acting;
	readonly onRemoved: () => void;
}) {
	const { t } = useMessages(messages);
	const [asking, setAsking] = useState(false);
	if (!asking)
		return (
			<Button
				className={styles.start}
				data-beads-remove=""
				disabled={acting.pending}
				hierarchy="secondary"
				onClick={() => setAsking(true)}
			>
				{t("remove")}
			</Button>
		);
	return <AskRemove acting={acting} issue={issue} onCancel={() => setAsking(false)} onRemoved={onRemoved} />;
}

function AskRemove({
	issue,
	acting,
	onCancel,
	onRemoved,
}: {
	readonly issue: Issue;
	readonly acting: Acting;
	readonly onCancel: () => void;
	readonly onRemoved: () => void;
}) {
	const { t } = useMessages(messages);
	const { beads, location, pending, change } = acting;
	const { value: doomed, error } = useRead(issue.id, (ctx) => beads.doomed({ at: location, id: issue.id }, ctx));
	return (
		<div className={styles.notice} data-beads-removing="" role="alert">
			<ErrorLine text={error} />
			{doomed === undefined ? (
				error === undefined ? (
					t("loading")
				) : null
			) : (
				<>
					<strong>{t("removeAsk", doomed.length)}</strong>
					{doomed.length === 1 ? null : (
						<ul>
							{doomed.slice(0, DOOMED_NAMED).map(({ id, title }) => (
								<li key={id}>{title}</li>
							))}
							{doomed.length > DOOMED_NAMED ? <li>{t("more", doomed.length - DOOMED_NAMED)}</li> : null}
						</ul>
					)}
					{t("removeCloseInstead")}
				</>
			)}
			<div className={styles.actions}>
				<Button hierarchy="primary" onClick={onCancel}>
					{t("cancel")}
				</Button>
				{doomed === undefined ? null : (
					<Button
						data-beads-remove-now=""
						hierarchy="secondary"
						onClick={async () => {
							const ids = doomed.map((each) => each.id);
							const gone = await change(
								issue,
								t("didRemove"),
								(ctx) => beads.remove({ at: location, id: issue.id, ids }, ctx),
								() => ({ shows: { kind: "gone" } }),
							);
							if (gone !== undefined) onRemoved();
						}}
						pending={pending}
					>
						{t("removeButton", doomed.length)}
					</Button>
				)}
			</div>
		</div>
	);
}
