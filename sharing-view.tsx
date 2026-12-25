// Sharing a project's issues through a git repository: with whom, what waits each way, one Sync, what came in and what it
// replaced, and a conflict's choice. The lists carry one line about it, and only while something waits.
import { Button, Input, Text } from "@earendil-works/elanor-react";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
	ArrowBackIcon,
	ConfirmPopover,
	ErrorLine,
	useAction,
	useMessages,
	useMessageText,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { type RefObject, useEffect, useEffectEvent, useId, useState } from "react";
import type { Acting } from "./act-view.tsx";
import styles from "./beads.module.css";
import type { Field, Live, Named, Outcome, Replaced, Running, Sharing, Synced } from "./contract.ts";
import type { BeadsHeld } from "./held.ts";
import { messages } from "./messages.ts";
import { Progress } from "./progress.tsx";
import { CopyRequest } from "./start-view.tsx";
import { useComesInSight } from "./use-issues.ts";

/** How often the remote is asked: rarely while nobody looks at sharing, as it is somebody else's machine. */
const SELDOM_MS = 10 * 60_000;
const OFTEN_MS = 60_000;

/** Has the server ask the remote while the issues show (`on`), more often on the page about sharing (`close`). */
export function useRemote(
	beads: BeadsHeld,
	location: Location,
	pane: RefObject<HTMLElement | null>,
	on: boolean,
	close: boolean,
): void {
	const { overlap } = useAction();
	const ask = useEffectEvent(() => {
		if (!on || document.visibilityState !== "visible" || pane.current?.checkVisibility() !== true) return;
		// Pages ask in turn; the server asks the remote for all of them. A failure shows as the state's age.
		const within = (close ? OFTEN_MS : SELDOM_MS) - 5_000;
		void overlap((ctx) => beads.askRemote({ at: location, within }, ctx));
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: `on` and `close` ask anew, the rest is read as it is.
	useEffect(() => {
		ask();
		const timer = setInterval(() => ask(), OFTEN_MS);
		return () => clearInterval(timer);
	}, [on, close]);
	useComesInSight(pane, () => ask());
}

type Remote = NonNullable<Live["remote"]>;

/** What waits each way, in words; none where nothing does. */
function useWaiting(sharing: Sharing | undefined): string | undefined {
	const { t } = useMessages(messages);
	if (sharing?.kind !== "remote" || sharing.first || sharing.send + sharing.get === 0) return undefined;
	return [
		sharing.send > 0 ? t("sharingToSend", sharing.send) : undefined,
		sharing.get > 0 ? t("sharingToGet", sharing.get) : undefined,
	]
		.filter((each) => each !== undefined)
		.join(" · ");
}

/** What the last sync came to that a person should know of; none where it went as wished. */
function useTrouble(outcome: Outcome | null | undefined): string | undefined {
	const { t } = useMessages(messages);
	if (outcome == null || outcome.what === "setUp") return undefined;
	if (outcome.failed !== null) return t("lastFailed");
	if (outcome.synced?.kind === "conflict") return t("lastConflict");
	const replaced = outcome.synced?.replaced.length ?? 0;
	return replaced > 0 ? t("lastReplaced", replaced) : undefined;
}

/** The Now page's line about sharing: a sync under way, what the last one needs known, or what waits. */
export function Waiting({ live, onOpen }: { readonly live: Live | undefined; readonly onOpen: () => void }) {
	const { t } = useMessages(messages);
	const waiting = useWaiting(live?.remote?.sharing);
	const trouble = useTrouble(live?.outcome);
	const running = live?.running != null && live.running.what !== "setUp";
	const words = running ? t("syncing") : (trouble ?? waiting);
	if (words === undefined) return null;
	return (
		<button
			className={styles.waiting}
			data-beads-waiting={running ? "running" : trouble !== undefined ? "trouble" : "changes"}
			onClick={onOpen}
			type="button"
		>
			{words}
		</button>
	);
}

/** A setup that was cut off before bd's settings were in git, and finishing it. */
export function Unfinished({ acting, live }: { readonly acting: Acting; readonly live: Live | undefined }) {
	const { t } = useMessages(messages);
	const action = useAction();
	if (live?.unfinished !== true || acting.me === undefined) return null;
	return (
		<div className={styles.notice} data-beads-unfinished="">
			{t("unfinished")}
			<ErrorLine text={action.error} />
			<div className={styles.actions}>
				<Button
					hierarchy="secondary"
					onClick={() => void action.run((ctx) => acting.beads.finish({ at: acting.location }, ctx))}
					pending={action.pending}
				>
					{t("finish")}
				</Button>
			</div>
		</div>
	);
}

type SharingProps = {
	readonly beads: BeadsHeld;
	readonly location: Location;
	/** The project as the server knows it, for every page the same; none until it is held. */
	readonly live: Live | undefined;
	readonly mayChange: boolean;
	readonly onBack: () => void;
	/** The issues may have changed. */
	readonly onChange: () => void;
};

/** The page about sharing. It keeps nothing of its own: what runs and what it came to is there for whoever comes. */
export function SharingView({ beads, location, live, mayChange, onBack, onChange }: SharingProps) {
	const { t } = useMessages(messages);
	const remote = live?.remote ?? undefined;
	const part = { beads, location, mayChange, running: live?.running ?? undefined };
	const outcome = live?.outcome ?? undefined;
	return (
		<div className={styles.page} data-beads-sharing="">
			<Button className={styles.start} hierarchy="tertiary" onClick={onBack}>
				<ArrowBackIcon />
				{t("now")}
			</Button>
			<h2 className={styles.detailTitle}>{t("sharing")}</h2>
			{remote === undefined ? (
				<Text className={styles.note}>{t("checking")}</Text>
			) : remote.sharing.kind === "none" ? (
				<Connect {...part} sharing={remote.sharing} />
			) : (
				<Shared {...part} outcome={outcome} remote={remote} sharing={remote.sharing} />
			)}
			{part.running !== undefined || outcome === undefined || outcome.what === "setUp" ? null : (
				<LastSync beads={beads} location={location} onChange={onChange} outcome={outcome} />
			)}
		</div>
	);
}

type PartProps<K extends Sharing["kind"]> = {
	readonly beads: BeadsHeld;
	readonly location: Location;
	readonly mayChange: boolean;
	readonly running: Running | undefined;
	readonly sharing: Extract<Sharing, { kind: K }>;
};

/** Not shared yet: where to, what that means, and the button that shares and sends. */
function Connect({ beads, location, mayChange, running, sharing }: PartProps<"none">) {
	const { t } = useMessages(messages);
	const action = useAction();
	const [address, setAddress] = useState(sharing.suggestion);
	const id = useId();
	if (running !== undefined) return <Progress running={running} />;
	return (
		<>
			<Text>
				{t("sharingNone")} {mayChange ? t("sharingNoneLine") : null}
			</Text>
			{mayChange ? (
				<form
					className={styles.part}
					onSubmit={(event) => {
						event.preventDefault();
						// What it comes to, a failure too, is told to every page.
						void action.run((ctx) => beads.connect({ at: location, address: address.trim() }, ctx));
					}}
				>
					<label className={styles.heading} htmlFor={id}>
						{t("sharingAddress")}
					</label>
					<Input
						autoCapitalize="none"
						id={id}
						maxLength={1000}
						onChange={(event) => setAddress(event.currentTarget.value)}
						placeholder={t("sharingAddressHint")}
						spellCheck={false}
						value={address}
					/>
					<div className={styles.notice}>{t("sharingWarning", address.trim())}</div>
					<div className={styles.actions}>
						<Button data-beads-connect="" disabled={address.trim() === ""} pending={action.pending} type="submit">
							{t("sharingConnect")}
						</Button>
					</div>
				</form>
			) : null}
		</>
	);
}

/** Shared: how things stand and since when that is known, Sync, and what else there is to do. */
function Shared({
	beads,
	location,
	mayChange,
	running,
	sharing,
	remote: { answered },
	outcome,
}: PartProps<"remote"> & { readonly remote: Remote; readonly outcome: Outcome | undefined }) {
	const { t } = useMessages(messages);
	const action = useAction();
	const waiting = useWaiting(sharing);
	const { address, why, first } = sharing;
	const conflict = outcome?.synced?.kind === "conflict" ? outcome.synced : undefined;
	const sync = (how: "both" | "get" | "send", keep?: "mine" | "theirs") =>
		void action.run((ctx) => beads.sync({ at: location, how, keep, publish: first }, ctx));
	const pending = action.pending || running !== undefined;
	return (
		<>
			<div className={styles.part}>
				<h3 className={styles.heading}>{first ? t("sharingTo") : t("sharingWith")}</h3>
				<span className={styles.address}>{address}</span>
				{running !== undefined ? null : (
					<output
						className={styles.line}
						data-beads-sharing-state={why ?? (waiting === undefined ? "same" : "waiting")}
					>
						{why !== null ? (
							<>
								{t(why, address)} {answered === 0 ? t("neverReached") : t("lastReached")}{" "}
								{answered === 0 ? null : <TimeAgo at={answered} />}
								{waiting === undefined ? null : ` · ${waiting}`}
							</>
						) : (
							<>
								{first ? t("sharingFirst") : (waiting ?? t("sharingUpToDate"))} · {t("checked")}{" "}
								<TimeAgo at={answered} />
							</>
						)}
					</output>
				)}
			</div>
			{running !== undefined ? <Progress running={running} /> : null}
			{first && mayChange && running === undefined ? (
				<div className={styles.notice}>{t("sharingWarning", address)}</div>
			) : null}
			{conflict !== undefined && running === undefined && mayChange ? (
				<Conflict conflict={conflict} onKeep={(side) => sync("both", side)} pending={pending} />
			) : null}
			{mayChange && running === undefined ? (
				<div className={styles.actions}>
					{conflict !== undefined ? null : (
						<Button data-beads-sync="" onClick={() => sync(first ? "send" : "both")} pending={pending}>
							{first ? t("sharingFirstButton") : t("sync")}
						</Button>
					)}
					{first || conflict !== undefined ? null : (
						<>
							<Button disabled={pending} hierarchy="tertiary" onClick={() => sync("get")}>
								{t("getOnly")}
							</Button>
							<Button disabled={pending} hierarchy="tertiary" onClick={() => sync("send")}>
								{t("sendOnly")}
							</Button>
						</>
					)}
					<ConfirmPopover
						act={first ? t("sharingElsewhere") : t("stopSharing")}
						onConfirm={async (ctx) => {
							await beads.disconnect({ at: location }, ctx);
						}}
						text={first ? t("sharingElsewhereLine") : t("stopSharingLine")}
						title={first ? t("sharingElsewhere") : t("stopSharing")}
						trigger={
							<Button disabled={pending} hierarchy="tertiary">
								{first ? t("sharingElsewhere") : t("stopSharing")}
							</Button>
						}
					/>
				</div>
			) : null}
			{why === "noAccess" || why === "notFound" ? <CopyRequest text={t("accessRequest", address)} /> : null}
		</>
	);
}

/** What the last sync came to, until somebody puts it away. */
function LastSync({
	beads,
	location,
	outcome,
	onChange,
}: {
	readonly beads: BeadsHeld;
	readonly location: Location;
	readonly outcome: Outcome;
	readonly onChange: () => void;
}) {
	const { t } = useMessages(messages);
	const worded = useMessageText();
	const action = useAction();
	const { synced, failed, by, at } = outcome;
	return (
		<section aria-label={t("lastSync")} className={styles.part} data-beads-last-sync="">
			<div className={styles.head}>
				<h3 className={styles.heading}>
					{t("lastSync")}{" "}
					<span className={styles.count}>
						{t("lastBy", by)} · <TimeAgo at={at} />
					</span>
				</h3>
				{synced?.kind === "conflict" ? null : (
					<Button
						data-beads-put-away=""
						hierarchy="tertiary"
						onClick={() => void action.run((ctx) => beads.dismiss({ at: location, outcome: outcome.id }, ctx))}
						pending={action.pending}
					>
						{t("putAway")}
					</Button>
				)}
			</div>
			<ErrorLine text={failed === null ? undefined : worded(failed)} />
			{synced?.kind === "done" ? (
				<Came beads={beads} location={location} onChange={onChange} synced={synced} />
			) : synced?.kind === "conflict" ? (
				<Text className={styles.note}>{t("lastConflict")}</Text>
			) : null}
		</section>
	);
}

/** A conflict: what differs, and whose side stands. */
function Conflict({
	conflict,
	onKeep,
	pending,
}: {
	readonly conflict: Extract<Synced, { kind: "conflict" }>;
	readonly onKeep: (side: "mine" | "theirs") => void;
	readonly pending: boolean;
}) {
	const { t } = useMessages(messages);
	return (
		<section aria-label={t("conflictTitle")} className={styles.part} data-beads-conflict="">
			<div className={styles.notice}>
				<strong>{t("conflictTitle")}</strong>
				{t("conflictLine")}
			</div>
			<Names names={conflict.here} title={t("conflictHere")} />
			<Names names={conflict.there} title={t("conflictThere")} />
			<Names names={conflict.different} title={t("conflictDifferent")} />
			<div className={styles.actions}>
				<Button data-beads-keep="mine" disabled={pending} hierarchy="secondary" onClick={() => onKeep("mine")}>
					{t("keepMine")}
				</Button>
				<Button data-beads-keep="theirs" disabled={pending} hierarchy="secondary" onClick={() => onKeep("theirs")}>
					{t("keepTheirs")}
				</Button>
			</div>
		</section>
	);
}

/** What a sync brought, the person's own replaced changes first. */
function Came({
	beads,
	location,
	synced,
	onChange,
}: {
	readonly beads: BeadsHeld;
	readonly location: Location;
	readonly synced: Extract<Synced, { kind: "done" }>;
	readonly onChange: () => void;
}) {
	const { t } = useMessages(messages);
	const { added, changed, removed, replaced } = synced;
	if (added.length + changed.length + removed.length + replaced.length === 0)
		return <Text className={styles.note}>{t("syncedNothing")}</Text>;
	return (
		<div className={styles.part} data-beads-came="">
			{replaced.length === 0 ? null : (
				<section aria-label={t("replacedTitle")} className={styles.part}>
					<h3 className={styles.heading}>{t("replacedTitle")}</h3>
					<Text className={styles.line}>{t("replacedLine")}</Text>
					{replaced.map((change) => (
						<ReplacedRow
							beads={beads}
							change={change}
							key={`${change.id}\n${change.field}\n${change.now}`}
							location={location}
							onChange={onChange}
						/>
					))}
				</section>
			)}
			<Names names={added} title={t("syncedAdded")} />
			<Names names={changed} title={t("syncedChanged")} />
			<Names names={removed} title={t("syncedRemoved")} />
		</div>
	);
}

const FIELD_NAMES = {
	title: "fieldTitle",
	description: "fieldDescription",
	status: "fieldStatus",
	priority: "fieldPriority",
} as const satisfies Record<Field, string>;

/** The most characters of a value a line quotes. */
const QUOTE = 120;

function ReplacedRow({
	beads,
	location,
	change,
	onChange,
}: {
	readonly beads: BeadsHeld;
	readonly location: Location;
	readonly change: Replaced;
	readonly onChange: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	const [done, setDone] = useState(false);
	const short = (text: string) => (text.length > QUOTE ? `${text.slice(0, QUOTE)}…` : text);
	const back = async () => {
		const result = await action.run((ctx) => beads.putBack({ at: location, change }, ctx));
		if (result.kind !== "done") return;
		setDone(true);
		onChange();
	};
	return (
		<div className={styles.part} data-beads-replaced={change.id}>
			<Text>
				{change.title} <span className={styles.id}>{change.id}</span>
				<span className={styles.line}>
					{t("replacedField", t(FIELD_NAMES[change.field]), short(change.mine), short(change.now))}
				</span>
			</Text>
			<ErrorLine text={action.error} />
			<div className={styles.actions}>
				<Button disabled={done} hierarchy="secondary" onClick={back} pending={action.pending}>
					{done ? t("putBackDone") : t("putBack")}
				</Button>
			</div>
		</div>
	);
}

/** Issues by name under a title; nothing where there are none. */
function Names({ title, names }: { readonly title: string; readonly names: readonly Named[] }) {
	if (names.length === 0) return null;
	return (
		<section aria-label={title}>
			<h3 className={styles.heading}>
				{title} <span className={styles.count}>{names.length}</span>
			</h3>
			<ul className={styles.list}>
				{names.map((each) => (
					<li key={each.id}>
						{each.title} <span className={`${styles.meta} ${styles.id}`}>{each.id}</span>
					</li>
				))}
			</ul>
		</section>
	);
}
