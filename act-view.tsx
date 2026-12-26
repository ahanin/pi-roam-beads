// Acting on issues: the buttons an issue offers, their small forms, and the line that says what was done last with its
// Undo. The line stands until the next act, wherever in the pane the person went meanwhile.
import { Button, IconButton, Input, SegmentedControl, TextArea } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { CloseSmallIcon, ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useId, useState } from "react";
import { type ActKind, offerOf } from "./acts.ts";
import styles from "./beads.module.css";
import type { Act, Issue } from "./contract.ts";
import type { BeadsHeld } from "./held.ts";
import { messages } from "./messages.ts";
import { after, before, type Change, type Patch } from "./patches.ts";
import type { Index } from "./tree.ts";

/** What takes a change back, and what shows once it did. */
export type Back = { readonly call: (ctx: Context) => Promise<unknown>; readonly shows?: Change };

/** What was done last: to which issue, in words, and what takes it back. */
type Last = {
	readonly id: string;
	readonly title: string;
	readonly words: string;
	readonly back: Back | undefined;
	/** The change made the issue, so taking it back leaves none to open. */
	readonly made: boolean;
	readonly warning?: string | undefined;
};

/** What a change is about. */
export type Subject = { readonly id: string; readonly title: string };

/** Changing issues, for the whole pane: one change at a time, and the last one. */
export type Acting = {
	/** The name the person's changes carry; none while it isn't known or they may make no changes. */
	readonly me: string | undefined;
	readonly beads: BeadsHeld;
	readonly location: Location;
	readonly pending: boolean;
	/** The person's own changes, for what is shown until a read has them. */
	readonly patches: readonly Patch[];
	readonly last: Last | undefined;
	/** Why the last change or its undo failed, and on which issue. */
	readonly failure: { readonly id: string; readonly words: string } | undefined;
	/** Who holds the issue the person wanted to close: it waits for their word. */
	readonly held: { readonly id: string; readonly by: string; readonly act: Act } | undefined;
	/** Does `act`; whether it was done. */
	readonly run: (issue: Issue, act: Act) => Promise<boolean>;
	/** Claim after a successful save. Keep that save visible even if claiming fails. */
	readonly startSaved: (issue: Issue) => Promise<boolean>;
	/**
	 * Makes a change `call` and says so in `words`; what it answered, none where it failed. `then`: what that answer shows
	 * at once, what takes the change back, and the issue's id where only the answer names it.
	 */
	readonly change: <T>(
		subject: Subject,
		words: string,
		call: (ctx: Context) => Promise<T>,
		then?: (value: T) => { readonly shows?: Change; readonly back?: Back; readonly id?: string },
	) => Promise<{ readonly value: T } | undefined>;
	readonly undo: () => void;
	/** Hides the last change's line, a failure and a question about who holds the issue. */
	readonly clear: () => void;
};

export function useActing(
	beads: BeadsHeld,
	location: Location,
	me: { readonly name: string; readonly mayChange: boolean } | undefined,
	/** The issues may have changed. */
	onChange: () => void,
): Acting {
	const { t } = useMessages(messages);
	const action = useAction();
	const [last, setLast] = useState<Last>();
	const [patches, setPatches] = useState<readonly Patch[]>([]);
	const [failure, setFailure] = useState<Acting["failure"]>();
	const [held, setHeld] = useState<Acting["held"]>();
	const clear = () => {
		setLast(undefined);
		setFailure(undefined);
		setHeld(undefined);
	};
	/** Calls once at a time; a failure is kept for its issue, and the issues are read again, as they may be why. */
	const call = async <T,>(
		id: string,
		ask: (ctx: Context) => Promise<T>,
		afterSave = false,
	): Promise<{ readonly value: T } | undefined> => {
		const result = await action.run(ask);
		if (result.kind === "failed") {
			if (afterSave) {
				setLast((saved) => (saved?.id === id ? { ...saved, warning: t("notStarted", result.error) } : saved));
			} else {
				clear();
				setFailure({ id, words: result.error });
			}
			onChange();
		}
		if (result.kind !== "done") return undefined;
		clear();
		return { value: result.value };
	};
	const show = (id: string, change: Change | undefined) => {
		if (change === undefined) return;
		const at = Date.now();
		setPatches((all) => [...all.filter((each) => at - each.at < PATCH_MS), { id, at, change }]);
	};
	const change: Acting["change"] = async (subject, words, ask, then) => {
		const done = await call(subject.id, ask);
		if (done === undefined) return undefined;
		const { shows, back, id = subject.id } = then?.(done.value) ?? {};
		show(id, shows);
		setLast({ id, title: subject.title, words, back, made: shows?.kind === "made" });
		onChange();
		return done;
	};
	const run = async (issue: Issue, act: Act, afterSave = false) => {
		const { id, title, status, assignee, priority } = issue;
		const done = await call(
			id,
			(ctx) => beads.act({ at: location, id, seen: { status, assignee, priority }, act }, ctx),
			afterSave,
		);
		if (done === undefined) return false;
		if (done.value.kind === "held") {
			setHeld({ id, by: done.value.by, act });
			return false;
		}
		drafts.delete(`${act.kind}\n${id}`);
		const { undo } = done.value;
		show(id, { kind: "changed", part: after(issue, act, me?.name ?? "") });
		const back: Back | undefined =
			undo === null
				? undefined
				: {
						call: (ctx) => beads.undo({ at: location, undo }, ctx),
						shows: { kind: "changed", part: before(issue, undo) },
					};
		setLast({ id, title, words: t(DID[act.kind]), back, made: false });
		onChange();
		return true;
	};
	const undo = async () => {
		if (last?.back === undefined) return;
		const done = await call(last.id, last.back.call);
		if (done === undefined) return;
		show(last.id, last.back.shows);
		setLast({ ...last, id: last.made ? "" : last.id, words: t("undone"), back: undefined, warning: undefined });
		onChange();
	};
	return {
		me: me?.mayChange === true ? me.name : undefined,
		beads,
		location,
		pending: action.pending,
		patches,
		last,
		failure,
		held,
		run,
		startSaved: (issue) => run(issue, { kind: "claim" }, true),
		change,
		undo: () => void undo(),
		clear,
	};
}

/** How long a change is kept to show, however slow the reads are. */
const PATCH_MS = 10 * 60_000;

const DID = {
	comment: "didComment",
	answer: "didAnswer",
	approve: "didApprove",
	dismiss: "didDismiss",
	claim: "didClaim",
	release: "didRelease",
	close: "didClose",
	reopen: "didReopen",
	defer: "didDefer",
	comeBack: "didComeBack",
	assign: "didAssign",
	priority: "didPriority",
} as const satisfies Record<ActKind, string>;

/** What was done last, with Undo where there is one, and the way to the issue where it doesn't show. */
export function LastAct({
	acting,
	index,
	shown,
	onPick,
}: {
	readonly acting: Acting;
	readonly index: Index;
	readonly shown: string | undefined;
	readonly onPick: (id: string) => void;
}) {
	const { t } = useMessages(messages);
	const { last, pending, undo, clear } = acting;
	return (
		<output className={styles.lastSlot}>
			<ErrorLine text={last?.warning} />
			{last === undefined ? null : (
				<span className={styles.last} data-beads-last={last.id}>
					<span className={styles.lastWords}>
						{last.words}: {last.title}
					</span>
					{last.id === shown || !index.byId.has(last.id) ? null : (
						<Button data-beads-open-last="" hierarchy="tertiary" onClick={() => onPick(last.id)}>
							{t("openIt")}
						</Button>
					)}
					{last.back === undefined ? null : (
						<Button data-beads-undo="" hierarchy="tertiary" onClick={undo} pending={pending}>
							{t("undo")}
						</Button>
					)}
					<IconButton
						disabled={pending}
						aria-label={t("dismissLine")}
						hierarchy="tertiary"
						onClick={clear}
						title={t("dismissLine")}
					>
						<CloseSmallIcon />
					</IconButton>
				</span>
			)}
		</output>
	);
}

const NAMES = {
	comment: "doComment",
	answer: "doAnswer",
	approve: "doApprove",
	dismiss: "doDismiss",
	claim: "doClaim",
	release: "doRelease",
	close: "doClose",
	reopen: "doReopen",
	defer: "doDefer",
	comeBack: "doComeBack",
	assign: "doAssign",
	priority: "priorityLabel",
} as const satisfies Record<ActKind, string>;

/** Acts that say something first. */
type Written = "comment" | "answer" | "close";

/** What a person has written and not sent, by what it is for and the issue, for as long as the page lives. */
export const drafts = new Map<string, string>();

/** The actions `issue` offers: at once, and (`full`) under More. */
export function Acts({
	issue,
	index,
	acting,
	full,
	children,
}: {
	readonly issue: Issue;
	readonly index: Index;
	readonly acting: Acting;
	readonly full: boolean;
	/** What else stands under More. */
	readonly children?: ReactNode;
}) {
	const { t } = useMessages(messages);
	const [writing, setWriting] = useState<Written>();
	const [more, setMore] = useState(false);
	const { me, failure, held, run, clear, pending } = acting;
	if (me === undefined) return null;
	const { first, more: rest } = offerOf(issue, index, me);
	const press = (kind: ActKind) => {
		if (kind === "comment" || kind === "answer") setWriting(kind);
		else if (kind === "close") void run(issue, { kind, reason: "" });
		else if (kind !== "defer" && kind !== "assign" && kind !== "priority") void run(issue, { kind });
	};
	const nameOf = (kind: ActKind) =>
		kind === "approve" && issue.gate?.type !== "human"
			? t("doLetThrough")
			: kind === "release" && issue.assignee !== me
				? t("doReturn")
				: t(NAMES[kind]);
	const button = (kind: ActKind, primary: boolean) => (
		<Button
			data-beads-act={kind}
			disabled={pending}
			hierarchy={primary ? "primary" : "secondary"}
			key={kind}
			onClick={() => press(kind)}
		>
			{nameOf(kind)}
		</Button>
	);
	const pressed = rest.filter((kind) => kind !== "defer" && kind !== "assign" && kind !== "priority");
	const mayClose = first.includes("close") || rest.includes("close");
	return (
		<div className={styles.part} data-beads-acts={issue.id}>
			{writing !== undefined ? (
				<Writing
					issue={issue}
					kind={writing}
					onCancel={() => setWriting(undefined)}
					onSend={async (text) => {
						const act: Act = writing === "close" ? { kind: "close", reason: text } : { kind: writing, text };
						if (await run(issue, act)) setWriting(undefined);
					}}
					pending={pending}
				/>
			) : (
				<div className={styles.actions}>
					{first.map((kind, at) => button(kind, at === 0))}
					{full ? (
						<Button
							aria-expanded={more}
							data-beads-more=""
							disabled={pending}
							hierarchy="tertiary"
							onClick={() => setMore(!more)}
						>
							{t("moreActs")}
						</Button>
					) : null}
				</div>
			)}
			{held?.id === issue.id ? (
				<div className={styles.notice} data-beads-held="" role="alert">
					{t("heldBy", held.by)}
					<div className={styles.actions}>
						<Button
							data-beads-over=""
							disabled={pending}
							hierarchy="secondary"
							onClick={async () => {
								if (held.act.kind === "close" && (await run(issue, { ...held.act, over: true })))
									setWriting(undefined);
							}}
						>
							{t("closeAnyway")}
						</Button>
						<Button disabled={pending} hierarchy="tertiary" onClick={clear}>
							{t("cancel")}
						</Button>
					</div>
				</div>
			) : null}
			<ErrorLine text={failure?.id === issue.id ? failure.words : undefined} />
			{full && more && writing === undefined ? (
				<div className={styles.more} data-beads-more-acts="">
					<div className={styles.actions}>
						{pressed.map((kind) => button(kind, false))}
						{mayClose ? (
							<Button disabled={pending} hierarchy="secondary" onClick={() => setWriting("close")}>
								{t("doCloseWith")}
							</Button>
						) : null}
					</div>
					{rest.includes("priority") ? <Priority acting={acting} issue={issue} /> : null}
					{rest.includes("defer") ? <Defer acting={acting} issue={issue} /> : null}
					{rest.includes("assign") ? <Assign acting={acting} issue={issue} key={issue.assignee} /> : null}
					{children}
				</div>
			) : null}
		</div>
	);
}

/** A comment, an answer or a reason being written; what isn't sent is there again later. */
function Writing({
	issue,
	kind,
	pending,
	onSend,
	onCancel,
}: {
	readonly issue: Issue;
	readonly kind: Written;
	readonly pending: boolean;
	readonly onSend: (text: string) => Promise<void>;
	readonly onCancel: () => void;
}) {
	const { t } = useMessages(messages);
	const key = `${kind}\n${issue.id}`;
	const [text, setText] = useState(() => drafts.get(key) ?? "");
	const id = useId();
	const line = useId();
	const label = kind === "comment" ? t("commentLabel") : kind === "answer" ? t("answerLabel") : t("reasonLabel");
	return (
		<form
			className={styles.part}
			onSubmit={async (event) => {
				event.preventDefault();
				await onSend(text.trim());
			}}
		>
			<label className={styles.heading} htmlFor={id}>
				{label}
			</label>
			<TextArea
				aria-describedby={kind === "close" ? undefined : line}
				autoFocus
				data-beads-writing={kind}
				id={id}
				maxLength={kind === "close" ? 2_000 : 19_000}
				onChange={(event) => {
					setText(event.currentTarget.value);
					drafts.set(key, event.currentTarget.value);
				}}
				rows={3}
				value={text}
			/>
			{kind === "close" ? null : (
				<span className={styles.line} id={line}>
					{kind === "comment" ? t("commentStays") : t("answerStays")}
				</span>
			)}
			<div className={styles.actions}>
				<Button data-beads-send="" disabled={text.trim() === ""} pending={pending} type="submit">
					{kind === "close" ? t("doClose") : t("send")}
				</Button>
				<Button disabled={pending} hierarchy="tertiary" onClick={onCancel}>
					{t("cancel")}
				</Button>
			</div>
		</form>
	);
}

type FieldProps = { readonly issue: Issue; readonly acting: Acting };

const PRIORITIES = [0, 1, 2, 3, 4] as const;

function Priority({ issue, acting: { run, pending } }: FieldProps) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.part}>
			<span className={styles.heading}>{t("priorityLabel")}</span>
			<SegmentedControl.Root<string>
				aria-label={t("priorityLabel")}
				density="compact"
				disabled={pending}
				onValueChange={([next]) => {
					if (next !== undefined && Number(next) !== issue.priority)
						void run(issue, { kind: "priority", to: Number(next) });
				}}
				value={[String(issue.priority)]}
			>
				{PRIORITIES.map((each) => (
					<SegmentedControl.Item data-beads-priority={each} key={each} value={String(each)}>
						{t("priority", each)}
					</SegmentedControl.Item>
				))}
			</SegmentedControl.Root>
		</div>
	);
}

const SPANS = [
	["+1d", "deferDay"],
	["+1w", "deferWeek"],
	["+4w", "deferMonth"],
] as const;

function Defer({ issue, acting: { run, pending } }: FieldProps) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.part}>
			<span className={styles.heading}>{t("deferUntil")}</span>
			<div className={styles.actions}>
				{SPANS.map(([until, name]) => (
					<Button
						data-beads-defer={until}
						disabled={pending}
						hierarchy="secondary"
						key={until}
						onClick={() => void run(issue, { kind: "defer", until })}
					>
						{t(name)}
					</Button>
				))}
				<input
					aria-label={t("deferDate")}
					className={styles.date}
					disabled={pending}
					min={new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}
					onKeyDown={(event) => {
						if (event.key === "Enter") event.currentTarget.blur();
					}}
					// Left, not each change: a day typed part by part passes through others.
					onBlur={(event) => {
						const until = event.currentTarget.value;
						if (/^\d{4}-\d{2}-\d{2}$/.test(until) && event.currentTarget.validity.valid)
							void run(issue, { kind: "defer", until });
					}}
					type="date"
				/>
			</div>
		</div>
	);
}

function Assign({ issue, acting: { run, pending } }: FieldProps) {
	const { t } = useMessages(messages);
	const [to, setTo] = useState(issue.assignee);
	const id = useId();
	return (
		<form
			className={styles.part}
			onSubmit={(event) => {
				event.preventDefault();
				void run(issue, { kind: "assign", to: to.trim() });
			}}
		>
			<label className={styles.heading} htmlFor={id}>
				{t("assignTo")}
			</label>
			<div className={styles.actions}>
				<Input
					autoCapitalize="none"
					id={id}
					maxLength={200}
					onChange={(event) => setTo(event.currentTarget.value)}
					placeholder={t("assignHint")}
					spellCheck={false}
					value={to}
				/>
				<Button disabled={pending || to.trim() === issue.assignee} hierarchy="secondary" type="submit">
					{t("save")}
				</Button>
			</div>
		</form>
	);
}
