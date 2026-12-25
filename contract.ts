// The beads plugin's contract: an issue as the pane lists it, one issue's texts, and `Beads { session }`, which reads
// them with `bd` on the machine and in the folder a conversation works in. Read only. Data only: every facet imports it.
import {
	arr,
	bool,
	EpochMs,
	int,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { beadsPlugin } from "./plugin.ts";

/** The most issues one read answers; past it the oldest closed ones are left out (`cut`). */
export const ISSUES_MAX = 5_000;

/** The most characters of one of an issue's texts. */
export const TEXT_MAX = 50_000;

/** An issue's id as bd writes it (`shop-a1b.2`). */
export const IssueId = str({ min: 1, max: 200 });

/** What bd counts a status as: open to work, being worked on or waiting, put aside, or finished. */
export const Category = oneOf("active", "wip", "frozen", "done");

/** What bd counts a status as (see `Category`). */
export type Category = Static<typeof Category>;

/**
 * What a gate waits for: `type` in bd's words (`human`, `timer`, `gh:pr`, `gh:run`, `bead`), `target` the pull request,
 * run or issue (`""`: none), `until` when a timer ends (`null`: no timer).
 */
export const Gate = obj({ type: str({ max: 60 }), target: str({ max: 300 }), until: union([EpochMs, nul()]) });

/** What a gate waits for (see `Gate`). */
export type Gate = Static<typeof Gate>;

/**
 * An issue as the lists show it. `status` and `type` are bd's words (a project may add its own), `category` what the
 * status counts as; `parent`: its epic's or parent's id, `null` for none; `blockers`: what blocks it now, as bd says: ids,
 * among them a blocked parent's, or `external:<project>:<capability>`; `ready`: bd offers it as work to start; `gate`:
 * what it waits for, `null` for no gate; `updated` and `started`: ISO times, `""` where bd gives none.
 */
export const Issue = obj({
	id: IssueId,
	title: str({ max: 1_000 }),
	status: str({ max: 60 }),
	priority: int(),
	type: str({ max: 60 }),
	assignee: str({ max: 200 }),
	category: Category,
	parent: union([IssueId, nul()]),
	blockers: arr(str({ min: 1, max: 300 })),
	ready: bool(),
	gate: union([Gate, nul()]),
	updated: str({ max: 60 }),
	started: str({ max: 60 }),
});

/** An issue as the lists show it (see `Issue`). */
export type Issue = Static<typeof Issue>;

/** Names one state of the issues: another one means that something may differ. */
const Version = str({ min: 1, max: 200 });

/** What a folder holds: no beads database, its issues, or (`same`) those of the version the caller has. */
export const IssuesRead = union([
	obj({ kind: lit("none") }),
	obj({ kind: lit("same") }),
	obj({ kind: lit("issues"), version: Version, issues: arr(Issue, { max: ISSUES_MAX }), cut: bool() }),
]);

/** What a folder holds (see `IssuesRead`). */
export type IssuesRead = Static<typeof IssuesRead>;

/** One issue's texts, as Markdown; `""` where it has none. */
export const IssueTexts = obj({
	description: str({ max: TEXT_MAX }),
	design: str({ max: TEXT_MAX }),
	acceptance: str({ max: TEXT_MAX }),
	notes: str({ max: TEXT_MAX }),
	closeReason: str({ max: TEXT_MAX }),
});

/** One issue's texts (see `IssueTexts`). */
export type IssueTexts = Static<typeof IssueTexts>;

/** A session's issues, for a person or an agent present in it who may use the machine named. */
export const Beads = beadsPlugin.remote("issues", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		/**
		 * Every issue of the database `at`'s folder belongs to; `none` where it has none. `known`: the version the caller
		 * has, answered `same` while it stands. `fresh`: read all again, also where bd reports no change.
		 */
		list: method(obj({ at: LocationInput, known: opt(Version), fresh: opt(bool()) }), IssuesRead),
		/** Issue `id`'s texts, read now. */
		show: method(obj({ at: LocationInput, id: IssueId }), IssueTexts),
	},
});
