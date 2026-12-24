// The beads plugin's contract: an issue as the pane lists it, one issue's texts, and `Beads { session }`, which reads
// them with `bd` on the machine and in the folder a conversation works in. Read only. Data only: every facet imports it.
import {
	arr,
	bool,
	int,
	lit,
	method,
	nul,
	obj,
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

/**
 * An issue as the lists show it. `status` and `type` are bd's words (a project may add its own); `parent`: its epic's
 * or parent's id, `null` for none; `blockers`: the ids of the issues that block it, open or closed; `updated` and
 * `started`: ISO times, `""` where bd gives none.
 */
export const Issue = obj({
	id: IssueId,
	title: str({ max: 1_000 }),
	status: str({ max: 60 }),
	priority: int(),
	type: str({ max: 60 }),
	assignee: str({ max: 200 }),
	parent: union([IssueId, nul()]),
	blockers: arr(IssueId),
	updated: str({ max: 60 }),
	started: str({ max: 60 }),
});

/** An issue as the lists show it (see `Issue`). */
export type Issue = Static<typeof Issue>;

/** What a folder holds: no beads database, or its issues. */
export const IssuesRead = union([
	obj({ kind: lit("none") }),
	obj({ kind: lit("issues"), issues: arr(Issue, { max: ISSUES_MAX }), cut: bool() }),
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
		/** Every issue of the database `at`'s folder belongs to, read now; `none` where it has none. */
		list: method(obj({ at: LocationInput }), IssuesRead),
		/** Issue `id`'s texts, read now. */
		show: method(obj({ at: LocationInput, id: IssueId }), IssueTexts),
	},
});
