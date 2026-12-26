// `Beads { session }` on the server, for a person or an agent present in the session. Each call checks what the caller
// reaches on the machine at the session now: it runs `bd` there, so Use (an agent: Work) is needed, Read is refused.
import {
	type Admission,
	type AdmitSelf,
	allow,
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	defineFacet,
	deny,
	type EpochMs,
	type FolderPath,
	forbidden,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import type { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { callerOfPrincipal, type ExecutionEnv, givesTo, placedFolder, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineHost, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { placeReachNow } from "@earendil-works/pi-roam/v1/server/files";
import { actOn, undoOn } from "./acting.ts";
import { listIssues } from "./active.ts";
import { commitOf, databaseOf, installed, showIssue } from "./bd.ts";
import { completion } from "./complete.ts";
import { Beads, type Running, type Synced } from "./contract.ts";
import { answerOf } from "./delta.ts";
import { create, doomedBy, editOn, relabelOn, relateOn, removeAll, uncreate } from "./editing.ts";
import { wordsInTexts } from "./filter.ts";
import { commitSettings, unfinishedIn } from "./git.ts";
import { Busy, type Place, Projects } from "./live.ts";
import { serveLive } from "./live-object.ts";
import { messages } from "./messages.ts";
import { closedIssues, findIssues, relatedOf } from "./pages.ts";
import { Reader, type Source } from "./reader.ts";
import { SettingsStore, serveSettings } from "./settings.ts";
import {
	connect,
	disconnect,
	putBack,
	type Site,
	type Stepping,
	setUp,
	sharingOf,
	startOf,
	sync,
	waitingIn,
} from "./sharing.ts";
import { Signals } from "./signal.ts";
import { serveViews, ViewsStore } from "./views.ts";

export default defineFacet((host) => {
	// Shared by every session: who may read is checked at each call, before it.
	const reader = new Reader();
	const signals = new Signals();
	/** What runs in each project and how it stands, for every page. */
	const projects = new Projects();
	/** The remotes being asked now, by place: who asks meanwhile shares the answer. */
	const asking = new Map<string, Promise<void>>();
	/** The state each database was last seen in, whose changes were counted. */
	const states = new Map<string, string | undefined>();
	serveLive(host, projects);
	serveSettings(host);
	serveViews(host);
	host.serve(
		Beads,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			/** `at`'s machine and folder, once the caller may use them. */
			const placed = async (
				{ machine, folder }: LocationInput,
				ctx: Ctx,
			): Promise<{ readonly env: ExecutionEnv; readonly folder: FolderPath; readonly home: FolderPath }> => {
				const reach = await placeReachNow(things, { workspace: session, machine }, caller, ctx);
				if (reach.kind === "none") throw forbidden(reach.denial.text, { message: reach.denial.message });
				if (reach.kind === "read")
					throw forbidden("beads: needs Use on the machine", { message: messages.message("needsUse") });
				let on: MachineHost | undefined;
				try {
					on = await reachMachine(things, keep.value, session, machine, ctx);
				} catch (error) {
					ctx.abortSignal?.throwIfAborted();
					throw unreachable(String(error));
				}
				if (on === undefined) throw unreachable(`no machine ${machine}`);
				const full = await placedFolder(on.env, folder, ctx);
				if (!full.ok)
					throw invalid("args", `beads: no folder ${folder}`, { message: messages.message("noFolder", folder) });
				return { env: on.env, folder: full.value, home: on.home };
			};
			const settings = self.get(SettingsStore, {});
			/** Whether the caller may change anything: a person, while the switch in Settings is on. */
			const mayChange = async (ctx: Ctx) => principal.kind === "person" && (await settings.changes({}, ctx));
			/** Runs a change at `at` for a caller who may make it. */
			const changing = async <T>(
				at: LocationInput,
				change: (site: Site, home: FolderPath) => Promise<T>,
				ctx: Ctx,
			): Promise<T> => {
				if (principal.kind !== "person" || !(await mayChange(ctx)))
					throw forbidden("beads: changes are off", { message: messages.message("changesOff") });
				const { env, folder, home } = await placed(at, ctx);
				return change({ env, folder, actor: principal.name }, home);
			};
			/** Runs a setup or a sync at `at` to its end, one at a time in a project, whether its caller stays or not. */
			const working = <T>(
				at: LocationInput,
				what: Running["what"],
				work: (site: Site, home: FolderPath, context: Context, step: Stepping) => Promise<T>,
				outcomeOf: (value: T) => Synced | null,
				ctx: Ctx,
			): Promise<T> =>
				changing(
					at,
					async (site, home) => {
						const place = { machine: at.machine, folder: site.folder };
						const ask = () => askRemote(place, site.env, BACKGROUND_CONTEXT);
						try {
							const value = await projects.work(
								place,
								{ what, by: site.actor },
								async (context, step) => {
									let value: T;
									try {
										value = await work(site, home, context, step);
									} catch (error) {
										// How it left the project; the remote may be why, and slow to say so.
										void ask().catch(() => {});
										throw error;
									}
									// Known before it counts as done, so no page shows what was before.
									await ask().catch(() => {});
									return value;
								},
								outcomeOf,
								ctx,
							);
							return value;
						} catch (error) {
							if (error instanceof Busy)
								throw invalid("args", "beads: busy", { message: messages.message("busy", error.running.by) });
							throw error;
						}
					},
					ctx,
				);
			/** Asks the remote how things stand and tells every page; who asks while it is being asked shares the answer. */
			const askRemote = (place: Place, env: ExecutionEnv, context: Context): Promise<void> => {
				const key = `${place.machine}\n${place.folder}`;
				const asked = asking.get(key);
				if (asked !== undefined) return asked;
				const now = Date.now() as EpochMs;
				const ask = sharingOf(env, place.folder, context)
					.then((sharing) => {
						const answered = sharing.kind === "none" || sharing.why === null;
						const before = projects.of(place).remote;
						projects.update(place, {
							remote: { sharing, asked: now, answered: answered ? now : (before?.answered ?? (0 as EpochMs)) },
						});
					})
					.finally(() => asking.delete(key));
				asking.set(key, ask);
				return ask;
			};
			/** Counts again what waits to be sent, after the issues changed; the remote isn't asked. */
			const countWaiting = async (place: Place, env: ExecutionEnv, context: Context) => {
				const { remote } = projects.of(place);
				if (remote === null || remote.sharing.kind !== "remote" || remote.sharing.first) return;
				const waiting = await waitingIn(env, place.folder, context);
				const now = projects.of(place).remote;
				if (waiting === undefined || now === null || now.sharing.kind !== "remote") return;
				projects.update(place, { remote: { ...now, sharing: { ...now.sharing, ...waiting } } });
			};
			const views = self.get(ViewsStore, {});
			/** Whose views, of which database: a person's own, whichever of its folders they look from. */
			const mine = async (at: LocationInput, ctx: Ctx) => {
				if (principal.kind !== "person") throw forbidden("beads: only people keep views");
				const { env, folder } = await placed(at, ctx);
				const database = await reader.databaseOf(sourceOf(env, at.machine, folder, signals), false, ctx);
				return { person: principal.person, database: `${at.machine}\n${database ?? folder}` };
			};
			/** What the statuses of `at`'s database count as, as its issues were last read. */
			const statusesAt = async (env: ExecutionEnv, machine: string, folder: string, ctx: Ctx) => {
				const source = sourceOf(env, machine, folder, signals);
				const database = await reader.databaseOf(source, false, ctx);
				if (database === undefined) return undefined;
				const last = reader.lastOf(machine, database) ?? (await reader.read(source, false, ctx))?.snapshot;
				return last?.statuses;
			};
			return {
				list: async ({ at, known, fresh, after }, ctx) => {
					const { env, folder } = await placed(at, ctx);
					// A further page is of what the look for the first one read: no new look for each.
					if (after !== undefined) {
						const database = await reader.databaseOf(sourceOf(env, at.machine, folder, signals), false, ctx);
						const held = database === undefined ? undefined : reader.lastOf(at.machine, database);
						if (held !== undefined) return answerOf(held, known, after);
					}
					if (known === undefined && !(await installed(env, folder, ctx))) return { kind: "missing" };
					const source = sourceOf(env, at.machine, folder, signals, (version) =>
						projects.update({ machine: at.machine, folder }, { version }),
					);
					const looked = await reader.read(source, fresh ?? false, ctx);
					if (looked === undefined) return { kind: "none" };
					const { snapshot, database, state } = looked;
					const place = { machine: at.machine, folder };
					projects.belongs(place, database);
					const seen = `${at.machine}\n${database}`;
					if (!states.has(seen) || states.get(seen) !== state || fresh) {
						states.set(seen, state);
						// The database lies in bd's folder in the project.
						const root = parentOf(parentOf(database));
						projects.update(place, { unfinished: await unfinishedIn(env, root, ctx) });
						await countWaiting(place, env, ctx);
					}
					projects.update(place, { version: snapshot.version });
					return answerOf(snapshot, known, after);
				},
				changed: async ({ at }, ctx) => {
					const { env, folder } = await placed(at, ctx);
					const database = await reader.databaseOf(sourceOf(env, at.machine, folder, signals), false, ctx);
					return { signal: database === undefined ? "" : await signals.of(env, at.machine, database) };
				},
				show: async ({ at, id }, ctx) => {
					const { env, folder } = await placed(at, ctx);
					return showIssue(env, folder, id, ctx);
				},
				history: async ({ at, cursor, ...narrow }, ctx) => {
					const { env, folder } = await placed(at, ctx);
					const statuses = await statusesAt(env, at.machine, folder, ctx);
					return closedIssues(env, folder, narrow, cursor, statuses, ctx);
				},
				related: async ({ at, id }, ctx) => {
					const { env, folder } = await placed(at, ctx);
					return relatedOf(env, folder, id, await statusesAt(env, at.machine, folder, ctx), ctx);
				},
				find: async ({ at, words, cursor, open }, ctx) => {
					const { env, folder } = await placed(at, ctx);
					const statuses = await statusesAt(env, at.machine, folder, ctx);
					return findIssues(env, folder, wordsInTexts(words), ctx, cursor, statuses, open);
				},
				views: async ({ at }, ctx) => views.list(await mine(at, ctx), ctx),
				keepView: async ({ at, view }, ctx) => {
					const whose = await mine(at, ctx);
					await views.keep({ ...whose, view }, ctx);
					return views.list(whose, ctx);
				},
				dropView: async ({ at, name }, ctx) => {
					const whose = await mine(at, ctx);
					await views.drop({ ...whose, name }, ctx);
					return views.list(whose, ctx);
				},
				start: async ({ at }, ctx) => {
					const { env, folder, home } = await placed(at, ctx);
					const { origin: _origin, root, ...start } = await startOf(env, folder, home, ctx);
					return { ...start, root: root as FolderPath, mayChange: await mayChange(ctx) };
				},
				setUp: async ({ at, audience, agents, name, unseen }, ctx) =>
					working(
						at,
						"setUp",
						async (site, home, context) => {
							if ((await databaseOf(site.env, site.folder, context)) !== undefined)
								throw invalid("args", "beads: set up already", { message: messages.message("alreadySetUp") });
							const want = { audience, agents, name, unseen: unseen ?? false };
							const files = await setUp(site, home, want, context);
							return { files: files.slice(0, 200) };
						},
						() => null,
						ctx,
					),
				finish: async ({ at }, ctx) => {
					await working(
						at,
						"setUp",
						async ({ env, folder }, _home, context) => {
							const database = await databaseOf(env, folder, context);
							if (database === undefined) return;
							await commitSettings(env, parentOf(parentOf(database)), context);
							projects.update({ machine: at.machine, folder }, { unfinished: false });
						},
						() => null,
						ctx,
					);
					return null;
				},
				askRemote: async ({ at, within }, ctx) => {
					const { env, folder } = await placed(at, ctx);
					const place = { machine: at.machine, folder };
					const { remote, running } = projects.of(place);
					// A sync under way tells how things stand when it ends.
					if (running === null && (remote === null || Date.now() - remote.asked >= within))
						await askRemote(place, env, ctx);
					return null;
				},
				dismiss: async ({ at, outcome }, ctx) => {
					const { folder } = await placed(at, ctx);
					const place = { machine: at.machine, folder };
					if (projects.of(place).outcome?.id === outcome) projects.update(place, { outcome: null });
					return null;
				},
				connect: async ({ at, address }, ctx) =>
					working(
						at,
						"connect",
						(site, _home, context, step) => connect(site, address, context, step),
						itself,
						ctx,
					),
				disconnect: async ({ at }, ctx) => {
					await working(
						at,
						"stop",
						(site, _home, context) => disconnect(site, context),
						() => null,
						ctx,
					);
					return null;
				},
				sync: async ({ at, how, publish, keep }, ctx) =>
					working(
						at,
						how === "both" ? "sync" : how,
						(site, _home, context, step) => sync(site, { how, publish: publish ?? false, keep }, context, step),
						itself,
						ctx,
					),
				me: async (_args, ctx) => ({
					name: principal.kind === "person" ? principal.name : "",
					mayChange: await mayChange(ctx),
				}),
				act: async ({ at, id, seen, act }, ctx) => changing(at, (site) => actOn(site, id, seen, act, ctx), ctx),
				undo: async ({ at, undo }, ctx) => {
					await changing(at, (site) => undoOn(site, undo, ctx), ctx);
					return null;
				},
				create: async ({ at, title, type, priority, parent }, ctx) =>
					changing(at, (site) => create(site, { title, type, priority, parent }, ctx), ctx),
				uncreate: async ({ at, id, revision }, ctx) => {
					await changing(at, (site) => uncreate(site, id, revision, ctx), ctx);
					return null;
				},
				edit: async ({ at, edit }, ctx) => {
					await changing(at, (site) => editOn(site, edit, ctx), ctx);
					return null;
				},
				relabel: async ({ at, relabel }, ctx) => changing(at, (site) => relabelOn(site, relabel, ctx), ctx),
				relate: async ({ at, relate }, ctx) => changing(at, (site) => relateOn(site, relate, ctx), ctx),
				doomed: async ({ at, id }, ctx) => {
					const { env, folder } = await placed(at, ctx);
					return doomedBy({ env, folder, actor: "" }, id, ctx);
				},
				remove: async ({ at, id, ids }, ctx) => {
					await changing(at, (site) => removeAll(site, id, ids, ctx), ctx);
					return null;
				},
				putBack: async ({ at, change }, ctx) => {
					await changing(at, (site) => putBack(site, change, ctx), ctx);
					return null;
				},
			};
		},
		{ admit: admitPresent },
	);
});

const itself = (synced: Synced) => synced;

/** The folder that holds `path`, on any system. */
const parentOf = (path: string) => path.replace(/[/\\][^/\\]*$/, "");

/**
 * What the reader reads the issues of `folder` with. What it compares holds the files' signal beside bd's last commit, so a
 * write bd commits later is read too.
 */
const sourceOf = (
	env: ExecutionEnv,
	machine: string,
	folder: string,
	signals: Signals,
	published?: (version: string) => void,
): Source => ({
	machine,
	folder,
	database: (context) => databaseOf(env, folder, context),
	state: async (context, database) => {
		const commit = await commitOf(env, folder, context);
		return commit === undefined ? undefined : `${commit} ${await signals.of(env, machine, database)}`;
	},
	list: (context, had) => listIssues(env, folder, context, had),
	complete: (held, touched, context) => completion(env, folder, held, touched, context),
	published,
});

function unreachable(why: string) {
	return invalid("args", `beads: the machine can't be reached: ${why}`, { message: messages.message("unreachable") });
}

const NOT_HERE: Admission<never> = deny("beads: not present in this session", messages.message("notPresent"));
const PRESENT: Admission<Record<string, never>> = allow({});

/** The admission of a caller present in the session, live. */
function admitPresent(
	{ session }: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const answers = givesTo(self, session, callerOfPrincipal(principal));
	return self.derive([answers], ([given]) => (Object.hasOwn(given, session) ? PRESENT : NOT_HERE));
}
