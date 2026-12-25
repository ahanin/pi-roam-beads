// Sharing a project's issues through a git repository: with whom, what waits each way, one Sync, what came in and what it
// replaced, and a conflict's choice. The lists carry one line about it, and only while something waits.
import { Button, Input, Text } from "@earendil-works/elanor-react";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { ArrowBackIcon, ConfirmPopover, ErrorLine, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type RefObject, useCallback, useEffect, useEffectEvent, useId, useState } from "react";
import styles from "./beads.module.css";
import type { Field, Named, Replaced, Sharing, Synced } from "./contract.ts";
import type { BeadsHeld } from "./held.ts";
import { messages } from "./messages.ts";
import { CopyRequest } from "./start-view.tsx";
import { type Read, useRead } from "./use-issues.ts";

/** Sharing's piece of the address, in the place of an issue's id: bd's ids all hold a dash. */
export const SHARING = "sharing";

/** How often the remote is asked while the pane is in sight: it is somebody else's machine. */
const ASK_MS = 10 * 60_000;

/** With whom the issues are shared, asked as the pane has them (`on`), every `ASK_MS` in sight, and on `ask`. */
export function useSharing(
	beads: BeadsHeld,
	location: Location,
	pane: RefObject<HTMLElement | null>,
	on: boolean,
): { readonly sharing: Read<Sharing | undefined>; readonly ask: () => void } {
	const [asked, setAsked] = useState(0);
	const ask = useCallback(() => setAsked((count) => count + 1), []);
	const sharing = useRead(on ? asked : "off", async (ctx) =>
		on ? await beads.sharing({ at: location }, ctx) : undefined,
	);
	const tick = useEffectEvent(() => {
		if (document.visibilityState === "visible" && pane.current?.checkVisibility() === true) ask();
	});
	useEffect(() => {
		const timer = setInterval(() => tick(), ASK_MS);
		return () => clearInterval(timer);
	}, []);
	return { sharing, ask };
}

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

/** The lists' line about sharing, while something waits. */
export function Waiting({ sharing, onOpen }: { readonly sharing: Sharing | undefined; readonly onOpen: () => void }) {
	const waiting = useWaiting(sharing);
	if (waiting === undefined) return null;
	return (
		<button className={styles.waiting} data-beads-waiting="" onClick={onOpen} type="button">
			{waiting}
		</button>
	);
}

type SharingProps = {
	readonly beads: BeadsHeld;
	readonly location: Location;
	readonly sharing: Sharing | undefined;
	readonly error: string | undefined;
	readonly onBack: () => void;
	/** The issues or their sharing changed: both are read again. */
	readonly onChange: () => void;
};

/** The page about sharing. */
export function SharingView({ beads, location, sharing, error, onBack, onChange }: SharingProps) {
	const { t } = useMessages(messages);
	const [synced, setSynced] = useState<Synced>();
	const onSynced = (result: Synced | undefined) => {
		setSynced(result);
		onChange();
	};
	return (
		<div className={styles.page} data-beads-sharing="">
			<Button className={styles.start} hierarchy="tertiary" onClick={onBack}>
				<ArrowBackIcon />
				{t("back")}
			</Button>
			<h2 className={styles.detailTitle}>{t("sharing")}</h2>
			<ErrorLine text={error} />
			{sharing === undefined ? (
				error === undefined ? (
					<Text className={styles.note}>{t("loading")}</Text>
				) : null
			) : sharing.kind === "none" ? (
				<Connect beads={beads} location={location} onSynced={onSynced} sharing={sharing} />
			) : (
				<Shared beads={beads} location={location} onSynced={onSynced} sharing={sharing} synced={synced} />
			)}
			{synced?.kind === "done" ? (
				<Came beads={beads} location={location} onChange={onChange} synced={synced} />
			) : null}
		</div>
	);
}

type PartProps<K extends Sharing["kind"]> = {
	readonly beads: BeadsHeld;
	readonly location: Location;
	readonly sharing: Extract<Sharing, { kind: K }>;
	readonly onSynced: (synced: Synced | undefined) => void;
};

/** Not shared yet: where to, what that means, and the button that shares and sends. */
function Connect({ beads, location, sharing, onSynced }: PartProps<"none">) {
	const { t } = useMessages(messages);
	const action = useAction();
	const [address, setAddress] = useState(sharing.suggestion);
	const id = useId();
	const submit = async () => {
		const result = await action.run((ctx) => beads.connect({ at: location, address: address.trim() }, ctx));
		if (result.kind === "done") onSynced(result.value);
	};
	return (
		<>
			<Text>
				{t("sharingNone")} {sharing.mayChange ? t("sharingNoneLine") : null}
			</Text>
			{sharing.mayChange ? (
				<form
					className={styles.part}
					onSubmit={(event) => {
						event.preventDefault();
						void submit();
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
					<ErrorLine text={action.error} />
					<div className={styles.actions}>
						<Button data-beads-connect="" disabled={address.trim() === ""} pending={action.pending} type="submit">
							{action.pending ? t("syncing") : t("sharingConnect")}
						</Button>
					</div>
				</form>
			) : null}
		</>
	);
}

/** Shared: what waits, Sync, and what else there is to do. */
function Shared({
	beads,
	location,
	sharing,
	synced,
	onSynced,
}: PartProps<"remote"> & { readonly synced: Synced | undefined }) {
	const { t } = useMessages(messages);
	const action = useAction();
	const waiting = useWaiting(sharing);
	const { address, why, first, mayChange } = sharing;
	const sync = async (how: "both" | "get" | "send", keep?: "mine" | "theirs") => {
		const result = await action.run((ctx) => beads.sync({ at: location, how, keep, publish: first }, ctx));
		if (result.kind === "done") onSynced(result.value);
	};
	const state =
		why !== null
			? t(why, address)
			: first
				? t("sharingFirst")
				: waiting === undefined
					? t("sharingUpToDate")
					: waiting;
	return (
		<>
			<div className={styles.part}>
				<h3 className={styles.heading}>{first ? t("sharingTo") : t("sharingWith")}</h3>
				<span className={styles.address}>{address}</span>
				<output className={styles.line} data-beads-sharing-state="">
					{state}
				</output>
			</div>
			{first && mayChange ? <div className={styles.notice}>{t("sharingWarning", address)}</div> : null}
			{synced?.kind === "conflict" ? (
				<Conflict conflict={synced} onKeep={(side) => sync("both", side)} pending={action.pending} />
			) : null}
			<ErrorLine text={action.error} />
			{mayChange ? (
				<div className={styles.actions}>
					{synced?.kind === "conflict" ? null : (
						<Button data-beads-sync="" onClick={() => sync(first ? "send" : "both")} pending={action.pending}>
							{action.pending ? t("syncing") : first ? t("sharingFirstButton") : t("sync")}
						</Button>
					)}
					{first || synced?.kind === "conflict" ? null : (
						<>
							<Button disabled={action.pending} hierarchy="tertiary" onClick={() => sync("get")}>
								{t("getOnly")}
							</Button>
							<Button disabled={action.pending} hierarchy="tertiary" onClick={() => sync("send")}>
								{t("sendOnly")}
							</Button>
						</>
					)}
					<ConfirmPopover
						act={first ? t("sharingElsewhere") : t("stopSharing")}
						onConfirm={async (ctx) => {
							await beads.disconnect({ at: location }, ctx);
							onSynced(undefined);
						}}
						text={first ? t("sharingElsewhereLine") : t("stopSharingLine")}
						title={first ? t("sharingElsewhere") : t("stopSharing")}
						trigger={
							<Button disabled={action.pending} hierarchy="tertiary">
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
