// The beads plugin's contract: an issue as the pane lists it, one issue's texts, and `Beads { session }`, which reads
// them with `bd` on the machine and in the folder a conversation works in. Read only. Data only: every facet imports it.
import {
	admin,
	arr,
	bool,
	EpochMs,
	FolderPath,
	int,
	lit,
	MessageSchema,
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
	viewer,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { beadsPlugin } from "./plugin.ts";

/** Whether people may change issues, setup and sharing from the pane: one switch in Pi, on at first. */
export const SettingsKind = beadsPlugin.thing("settings", {
	version: 1,
	state: { changes: bool() },
	methods: { setChanges: method(obj({ on: bool() })) },
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["changes"], atLeast: viewer },
		edit: { label: messages.message("tickEdit"), for: "people", gives: ["read", "setChanges"], atLeast: admin },
	},
	seed: { name: "Beads", input: {} },
});

/** The most issues one answer of the list holds. */
export const LIST_MAX = 2_000;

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

/** A relation as bd stores it on an issue: `to` another one, with bd's word for how. Parents are apart (`parent`). */
export const Link = obj({ to: str({ min: 1, max: 300 }), type: str({ min: 1, max: 60 }) });

/** A relation (see `Link`). */
export type Link = Static<typeof Link>;

/**
 * An issue as the lists show it. `status` and `type` are bd's words (a project may add its own), `category` what the
 * status counts as; `parent`: its epic's or parent's id, `null` for none; `blockers`: what blocks it now, as bd says: ids,
 * among them a blocked parent's, or `external:<project>:<capability>`; `links`: its other relations, open or
 * not; `human`: marked as needing a person; `ready`: bd offers it as work to start; `gate`:
 * what it waits for, `null` for no gate; `created`, `updated`, `started` and `closed`: ISO times, `""` where bd gives none; `due`: a day; `comments`: how many it
 * has, as a comment changes nothing else of it; `childCount`: how many children an open epic has, done ones too, and `childDone`: how
 * many of those are done.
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
	links: arr(Link),
	labels: arr(str({ max: 200 })),
	human: bool(),
	ready: bool(),
	gate: union([Gate, nul()]),
	created: str({ max: 60 }),
	updated: str({ max: 60 }),
	started: str({ max: 60 }),
	closed: str({ max: 60 }),
	due: str({ max: 10 }),
	comments: int({ min: 0 }),
	childCount: int({ min: 0 }),
	childDone: int({ min: 0 }),
});

/** An issue as the lists show it (see `Issue`). */
export type Issue = Static<typeof Issue>;

/** An issue by its id and title. */
export const Named = obj({ id: IssueId, title: str({ max: 1_000 }) });

/** An issue by its id and title (see `Named`). */
export type Named = Static<typeof Named>;

/** Names one state of the issues: another one means that something may differ. */
const Version = str({ min: 1, max: 200 });

/** What of the active set a list holds. */
const Coverage = {
	/** How many issues aren't done, listed or not. */
	total: int({ min: 0 }),
	/** Where `more` begins the next page of them; none where all are listed. */
	next: opt(str({ max: 100_000 })),
	/** More was closed lately than is listed. */
	recentCut: bool(),
	/** More is under way or waits for a person than is listed. */
	attentionCut: bool(),
};

/**
 * What a folder holds: no beads database, its issues, or (`same`) those of the version the caller has, or (`changes`) what
 * differs from that version, `base`; `missing`: bd isn't installed on the machine. The issues are the ones not done (of a
 * large store a page of them, what is under way or waits for a person, and what these name), those closed lately and their
 * done parents. The rest comes from `more` and `history`.
 */
export const IssuesRead = union([
	obj({ kind: lit("missing") }),
	obj({ kind: lit("none") }),
	obj({ kind: lit("same") }),
	obj({ kind: lit("issues"), version: Version, issues: arr(Issue, { max: LIST_MAX }), ...Coverage }),
	obj({
		kind: lit("changes"),
		version: Version,
		base: Version,
		changed: arr(Issue, { max: LIST_MAX }),
		removed: arr(IssueId, { max: LIST_MAX }),
		...Coverage,
	}),
]);

/** What a folder holds (see `IssuesRead`). */
export type IssuesRead = Static<typeof IssuesRead>;

/** The most issues one page of history or of a search holds. */
export const PAGE = 100;

/** A page of issues: `next` is where the next one begins, none at the end; `total`: how many there are, on the first. */
export const IssuePage = obj({
	issues: arr(Issue, { max: 2 * PAGE }),
	next: opt(str({ max: 100_000 })),
	total: opt(int({ min: 0 })),
});

/** A page of issues (see `IssuePage`). */
export type IssuePage = Static<typeof IssuePage>;

/** The most issues `related` answers beside the one asked for. */
export const RELATED_MAX = 200;

/** One comment; it can't be changed or removed. */
export const Comment = obj({
	id: str({ max: 200 }),
	author: str({ max: 200 }),
	text: str({ max: TEXT_MAX }),
	at: str({ max: 60 }),
});

/** One comment (see `Comment`). */
export type Comment = Static<typeof Comment>;

/** The most comments one read answers, the latest. */
export const COMMENTS_MAX = 200;

/** The fields a person edits one at a time, each as text: `due` a day, `estimate` minutes, `""` for none. */
export const EditField = oneOf(
	"title",
	"type",
	"description",
	"acceptance",
	"design",
	"notes",
	"due",
	"estimate",
	"spec",
	"external",
);

/** A field a person edits (see `EditField`). */
export type EditField = Static<typeof EditField>;

/**
 * One issue's texts, as Markdown (`""` where it has none), its comments, the first first, and its rarer fields. `whole`:
 * no text was cut for its length, so they may be edited.
 */
export const IssueTexts = obj({
	description: str({ max: TEXT_MAX }),
	design: str({ max: TEXT_MAX }),
	acceptance: str({ max: TEXT_MAX }),
	notes: str({ max: TEXT_MAX }),
	closeReason: str({ max: TEXT_MAX }),
	comments: arr(Comment, { max: COMMENTS_MAX }),
	due: str({ max: 10 }),
	estimate: str({ max: 12 }),
	spec: str({ max: 2_000 }),
	external: str({ max: 2_000 }),
	whole: bool(),
});

/** One issue's texts (see `IssueTexts`). */
export type IssueTexts = Static<typeof IssueTexts>;

/** Why a git repository didn't answer: none there (or none this machine may see), no access, no connection, or else. */
export const Unreachable = oneOf("notFound", "noAccess", "offline", "other");

/** Why a git repository didn't answer (see `Unreachable`). */
export type Unreachable = Static<typeof Unreachable>;

/**
 * What setting up issues in a folder would meet. `root`: where they would go, the git repository's top or the folder
 * itself; `git`: whether that is a repository; `place`: `home` and `worktree` are no place for them; `swept`: the
 * person's own uncommitted files that bd's commit would take along; `configured`: bd's settings are there and only the issues are missing;
 * `remote`: the project's git remote as shown (`""`: none) and what it `holds`: issues, none, or not known (`why`);
 * `present`: the files there that agents' instructions would be added to; `name`: a short name for ids.
 */
export const Start = obj({
	root: FolderPath,
	git: bool(),
	place: oneOf("ok", "home", "worktree"),
	swept: arr(str({ max: 1_000 }), { max: 50 }),
	configured: bool(),
	remote: str({ max: 1_000 }),
	holds: oneOf("issues", "nothing", "unknown"),
	why: union([Unreachable, nul()]),
	present: arr(str({ max: 200 })),
	name: str({ max: 60 }),
	mayChange: bool(),
});

/** What setting up issues in a folder would meet (see `Start`). */
export type Start = Static<typeof Start>;

/** A short name for ids: `shop` makes `shop-a3f`. */
export const IdName = str({ min: 1, max: 40, pattern: "^[a-z][a-z0-9]*(-[a-z0-9]+)*$" });

/**
 * With whom a database is shared: nobody (`suggestion`: the project's own git remote, `""` for none), or a remote, as
 * shown. `first`: it holds no issues yet, so nothing was ever sent; `send` and `get`: changes waiting each way; `why`: it
 * didn't answer.
 */
export const Sharing = union([
	obj({ kind: lit("none"), suggestion: str({ max: 1_000 }) }),
	obj({
		kind: lit("remote"),
		address: str({ max: 1_000 }),
		first: bool(),
		send: int({ min: 0 }),
		get: int({ min: 0 }),
		why: union([Unreachable, nul()]),
	}),
]);

/** With whom a database is shared (see `Sharing`). */
export type Sharing = Static<typeof Sharing>;

/** The fields bd compares between two states of an issue. */
export const Field = oneOf("title", "description", "status", "priority");

/** A field bd compares (see `Field`). */
export type Field = Static<typeof Field>;

/** A change of this side that a later one from the other side replaced: what it was, and what stands now. */
export const Replaced = obj({
	id: IssueId,
	title: str({ max: 1_000 }),
	field: Field,
	mine: str({ max: TEXT_MAX }),
	now: str({ max: TEXT_MAX }),
});

/** A replaced change (see `Replaced`). */
export type Replaced = Static<typeof Replaced>;

/** The most issues each list of a sync names. */
export const NAMED_MAX = 100;

const Names = arr(Named, { max: NAMED_MAX });

/**
 * What a sync did: what came in (`added`, `changed`, `removed`) and what it `replaced`; or a conflict bd won't settle, with
 * nothing sent and nothing changed: the issues only here, only there, and those that differ.
 */
export const Synced = union([
	obj({
		kind: lit("done"),
		added: Names,
		changed: Names,
		removed: Names,
		replaced: arr(Replaced, { max: NAMED_MAX }),
	}),
	obj({ kind: lit("conflict"), here: Names, there: Names, different: Names }),
]);

/** What a sync did (see `Synced`). */
export type Synced = Static<typeof Synced>;

/** Where a setup or a sync is. */
export const Step = oneOf("setUp", "ask", "compare", "get", "check", "send", "read");

/** Where a setup or a sync is (see `Step`). */
export type Step = Static<typeof Step>;

const What = oneOf("setUp", "connect", "sync", "get", "send", "stop");

/** A setup or a sync under way: who started it, and when. */
export const Running = obj({ what: What, step: Step, by: str({ max: 200 }), since: EpochMs });

/** A setup or a sync under way (see `Running`). */
export type Running = Static<typeof Running>;

/** What the last setup or sync came to, until somebody put it away: what it did, or why it failed. */
export const Outcome = obj({
	id: str({ max: 60 }),
	what: What,
	by: str({ max: 200 }),
	at: EpochMs,
	synced: union([Synced, nul()]),
	failed: union([MessageSchema, nul()]),
});

/** What the last setup or sync came to (see `Outcome`). */
export type Outcome = Static<typeof Outcome>;

/**
 * A project as it is now, for every page at once. `remote`: with whom it is shared (`null`: not looked at yet), when that
 * was asked last and when it last answered (0: never); what waits to be sent is counted here, so it is always so.
 * `version`: the issues' as last read; `unfinished`: bd's settings are in the project and not in git.
 */
export const Live = obj({
	running: union([Running, nul()]),
	outcome: union([Outcome, nul()]),
	remote: union([obj({ sharing: Sharing, asked: EpochMs, answered: EpochMs }), nul()]),
	version: str({ max: 200 }),
	unfinished: bool(),
});

/** A project as it is now (see `Live`). */
export type Live = Static<typeof Live>;

/** The project at a folder, live, for a person or an agent present in the session who may use the machine. */
export const LiveProject = beadsPlugin.remote("live", {
	version: 1,
	params: { session: SessionId, machine: MachineId, folder: FolderPath },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { now: Live },
	methods: {},
});

const Address = str({ min: 1, max: 1_000 });

/**
 * What a person looks for: a `view` of the issues (`ready`: to start, `closed`: the last closed first), `words`, and one
 * value of each field (`""`: any).
 */
export const Filter = obj({
	view: oneOf("open", "ready", "blocked", "due", "closed", "all"),
	words: str({ max: 200 }),
	type: str({ max: 60 }),
	priority: str({ max: 4 }),
	label: str({ max: 200 }),
	assignee: str({ max: 200 }),
});

/** What a person looks for (see `Filter`). */
export type Filter = Static<typeof Filter>;

const ViewName = str({ min: 1, max: 60 });

/** A filter a person keeps under a name, for one database. */
export const SavedView = obj({ name: ViewName, filter: Filter });

/** A kept filter (see `SavedView`). */
export type SavedView = Static<typeof SavedView>;

/** The most views a person keeps for one database. */
export const VIEWS_MAX = 50;

/** A type as bd writes it. */
const IssueType = str({ pattern: "^[a-z][a-z0-9_-]{0,59}$" });

const Words = str({ min: 1, max: 20_000 });
const Status = str({ max: 60 });
const Person = str({ max: 200 });
const Priority = int({ min: 0, max: 4 });

/** An issue as the person saw it when they acted. */
export const Seen = obj({ status: Status, assignee: Person, priority: int() });

/** An issue as the person saw it (see `Seen`). */
export type Seen = Static<typeof Seen>;

/**
 * What a person does to an issue. `answer` comments on a question and closes it, `approve` opens a gate; `close` with
 * `over`: also while somebody else works on it; `defer`: until a day, or some days or weeks from now.
 */
export const Act = union([
	obj({ kind: lit("comment"), text: Words }),
	obj({ kind: lit("answer"), text: Words }),
	obj({ kind: lit("approve") }),
	obj({ kind: lit("dismiss") }),
	obj({ kind: lit("claim") }),
	obj({ kind: lit("release") }),
	obj({ kind: lit("close"), reason: str({ max: 2_000 }), over: opt(bool()) }),
	obj({ kind: lit("reopen") }),
	obj({ kind: lit("defer"), until: str({ pattern: "^(\\+[1-9][0-9]{0,2}[dw]|[0-9]{4}-[0-9]{2}-[0-9]{2})$" }) }),
	obj({ kind: lit("comeBack") }),
	obj({ kind: lit("assign"), to: Person }),
	obj({ kind: lit("priority"), to: Priority }),
]);

/** What a person does to an issue (see `Act`). */
export type Act = Static<typeof Act>;

/** What takes an act back: the issue as it was, while its revision is still `after`. */
export const Undo = obj({
	id: IssueId,
	after: str({ max: 40 }),
	status: Status,
	assignee: Person,
	priority: int(),
	defer: str({ max: 60 }),
});

/** What takes an act back (see `Undo`). */
export type Undo = Static<typeof Undo>;

/** One field changed: `from` what the person saw, `to` what it becomes; swapped, it takes the change back. */
export const Edit = obj({ id: IssueId, field: EditField, from: str({ max: TEXT_MAX }), to: str({ max: TEXT_MAX }) });

/** One field changed (see `Edit`). */
export type Edit = Static<typeof Edit>;

const Label = str({ min: 1, max: 100, pattern: "^[^,\\s](.*[^,\\s])?$" });

/** Labels put on and taken off an issue; swapped, it takes the change back. */
export const Relabel = obj({
	id: IssueId,
	add: arr(Label, { max: 50 }),
	remove: arr(str({ min: 1, max: 200 }), { max: 50 }),
});

/** Labels put on and taken off (see `Relabel`). */
export type Relabel = Static<typeof Relabel>;

/**
 * A relation changed. `add` and `remove`: `from` depends on `to` (`blocks`: it waits for it), one undoing the other; `move`:
 * into the parent `to` from `was` (`""`: none); `close`: closed as a duplicate of, or replaced by, `to`; `reopen` undoes that.
 */
export const Relate = union([
	obj({ kind: lit("add"), from: IssueId, to: IssueId, type: str({ max: 60 }) }),
	obj({ kind: lit("remove"), from: IssueId, to: str({ min: 1, max: 300 }), type: str({ max: 60 }) }),
	obj({ kind: lit("move"), id: IssueId, was: str({ max: 200 }), to: str({ max: 200 }) }),
	obj({ kind: lit("close"), id: IssueId, to: IssueId, as: oneOf("duplicates", "supersedes"), seen: Seen }),
	obj({ kind: lit("reopen"), to: IssueId, undo: Undo }),
]);

/** A relation changed (see `Relate`). */
export type Relate = Static<typeof Relate>;

/** What deleting an issue takes along: itself and all under it. */
export const Doomed = arr(Named, { max: 2_000 });

/** What an act came to: done (`undo` `null`: it can't be taken back), or not, as `by` works on the issue. */
export const Acted = union([
	obj({ kind: lit("done"), undo: union([Undo, nul()]) }),
	obj({ kind: lit("held"), by: Person }),
]);

/** What an act came to (see `Acted`). */
export type Acted = Static<typeof Acted>;

/** A session's issues, for a person or an agent present in it who may use the machine named; only people change them. */
export const Beads = beadsPlugin.remote("issues", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		/**
		 * The issues of the database `at`'s folder belongs to (see `IssuesRead`); `none` where it has none. `known`: the
		 * version the caller has, answered `same` while it stands. `fresh`: read all again, also where bd reports no change.
		 */
		list: method(obj({ at: LocationInput, known: opt(Version), fresh: opt(bool()) }), IssuesRead),
		/** A further page of the issues that aren't done, the last made first; `cursor`: the list's or a page's `next`. */
		more: method(obj({ at: LocationInput, cursor: str({ max: 100_000 }) }), IssuePage),
		/**
		 * A page of the done issues, the last closed first, narrowed by one value of each field (`""`: any) and by
		 * `parent`; `cursor`: a page's `next`.
		 */
		history: method(
			obj({
				at: LocationInput,
				type: str({ max: 60 }),
				priority: str({ max: 4 }),
				label: str({ max: 200 }),
				assignee: str({ max: 200 }),
				parent: opt(IssueId),
				cursor: opt(str({ max: 100_000 })),
			}),
			IssuePage,
		),
		/**
		 * Issue `id`, what it relates to, what relates to it and its parents, done ones too, so none of these is missing
		 * from what a pane holds; `partial`: more relate to it than are answered.
		 */
		related: method(
			obj({ at: LocationInput, id: IssueId }),
			obj({ issues: arr(Issue, { max: RELATED_MAX + 20 }), partial: bool() }),
		),
		/**
		 * A cheap hint, asked often: another `signal` than before means the database may have changed, so look again. `""`:
		 * none can be read.
		 */
		changed: method(obj({ at: LocationInput }), obj({ signal: str({ max: 64 }) })),
		/** Issue `id`'s texts, read now. */
		show: method(obj({ at: LocationInput, id: IssueId }), IssueTexts),
		/**
		 * A page of the issues, done ones too, that hold every one of `words` in their title, description or notes, the last
		 * made first; `cursor`: a page's `next`; `open`: the closed ones left out.
		 */
		find: method(
			obj({
				at: LocationInput,
				words: str({ min: 1, max: 200 }),
				cursor: opt(str({ max: 100_000 })),
				open: opt(bool()),
			}),
			IssuePage,
		),
		/** The calling person's kept views of the database, by name. */
		views: method(obj({ at: LocationInput }), arr(SavedView, { max: VIEWS_MAX })),
		/** Keeps a view, in place of one of that name; answers them all. */
		keepView: method(obj({ at: LocationInput, view: SavedView }), arr(SavedView, { max: VIEWS_MAX })),
		/** Forgets a view; answers the others. */
		dropView: method(obj({ at: LocationInput, name: ViewName }), arr(SavedView, { max: VIEWS_MAX })),
		/** What setting up issues for `at`'s folder would meet; it changes nothing. */
		start: method(obj({ at: LocationInput }), Start),
		/**
		 * Sets up issues, or gets those the project's remote holds. `everyone`: bd's settings go into the project, in a git
		 * commit; `me`: git sees nothing. `agents`: instructions for agents go in too. `unseen`: also where the remote didn't
		 * answer. Answers the files of the commit it made. Refused where a database is there already.
		 */
		setUp: method(
			obj({
				at: LocationInput,
				audience: oneOf("everyone", "me"),
				agents: bool(),
				name: IdName,
				unseen: opt(bool()),
			}),
			obj({ files: arr(str({ max: 1_000 }), { max: 200 }) }),
		),
		/**
		 * Asks the remote how things stand, for `LiveProject`; nothing where it was asked less than `within` milliseconds ago.
		 */
		askRemote: method(obj({ at: LocationInput, within: int({ min: 0 }) })),
		/** Puts the last setup's or sync's outcome away, for everybody. */
		dismiss: method(obj({ at: LocationInput, outcome: str({ max: 60 }) })),
		/** Puts bd's settings into git, where a setup was cut off before it did. */
		finish: method(obj({ at: LocationInput })),
		/**
		 * Shares the issues through the git repository `address` and sends them there at once: whoever can read it reads all
		 * of them, with their history. Refused, and left unshared, where it can't be reached or holds other issues.
		 */
		connect: method(obj({ at: LocationInput, address: Address }), Synced),
		/** Stops sharing; what the remote holds stays there. */
		disconnect: method(obj({ at: LocationInput })),
		/**
		 * Gets and sends (`how`: only one of them). `publish`: the person agreed to the first send, refused without. `keep`:
		 * after a conflict, whose side stands wherever both changed the same.
		 */
		sync: method(
			obj({
				at: LocationInput,
				how: oneOf("both", "get", "send"),
				publish: opt(bool()),
				keep: opt(oneOf("mine", "theirs")),
			}),
			Synced,
		),
		/** The name the caller's changes carry, and whether they may make any. */
		me: method(obj({}), obj({ name: Person, mayChange: bool() })),
		/** Does `act` to issue `id` under the caller's name; refused where it is no longer as `seen`. */
		act: method(obj({ at: LocationInput, id: IssueId, seen: Seen, act: Act }), Acted),
		/** Takes an act back; refused where the issue changed since. */
		undo: method(obj({ at: LocationInput, undo: Undo })),
		/** Makes an issue, in `parent` (`""`: in none); its id, and its revision, by which it is taken back unchanged. */
		create: method(
			obj({
				at: LocationInput,
				title: str({ min: 1, max: 500 }),
				type: IssueType,
				priority: Priority,
				parent: str({ max: 200 }),
			}),
			obj({ id: IssueId, revision: str({ max: 40 }) }),
		),
		/** Takes back an issue just made, while nobody changed it, said anything on it or put anything under it. */
		uncreate: method(obj({ at: LocationInput, id: IssueId, revision: str({ max: 40 }) })),
		/** Changes one field, while it still is `from`. */
		edit: method(obj({ at: LocationInput, edit: Edit })),
		/** Puts labels on and takes labels off; answers those that did change. */
		relabel: method(obj({ at: LocationInput, relabel: Relabel }), Relabel),
		/** Changes a relation; answers what takes it back. */
		relate: method(obj({ at: LocationInput, relate: Relate }), Relate),
		/** What deleting issue `id` would delete. */
		doomed: method(obj({ at: LocationInput, id: IssueId }), Doomed),
		/** Deletes issue `id` with all under it, for good; refused where that isn't what the person saw (`ids`). */
		remove: method(obj({ at: LocationInput, id: IssueId, ids: arr(IssueId, { max: 2_000 }) })),
		/** Writes a replaced change back, while the field is still what the caller saw (`change.now`). */
		putBack: method(obj({ at: LocationInput, change: Replaced })),
	},
});
