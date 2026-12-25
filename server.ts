// `Beads { session }` on the server, for a person or an agent present in the session. Each call checks what the caller
// reaches on the machine at the session now: it runs `bd` there, so Use (an agent: Work) is needed, Read is refused.
import {
	type Admission,
	type AdmitSelf,
	allow,
	type Ctx,
	defineFacet,
	deny,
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
import { commitOf, databaseOf, findIssues, installed, listIssues, showIssue } from "./bd.ts";
import { Beads, ISSUES_MAX } from "./contract.ts";
import { create, doomedBy, editOn, relabelOn, relateOn, removeAll, uncreate } from "./editing.ts";
import { wordsInTexts } from "./filter.ts";
import { messages } from "./messages.ts";
import { Reader, type Source } from "./reader.ts";
import { SettingsStore, serveSettings } from "./settings.ts";
import { connect, disconnect, putBack, type Site, setUp, sharingOf, startOf, sync } from "./sharing.ts";
import { serveViews, ViewsStore } from "./views.ts";

export default defineFacet((host) => {
	// Shared by every session: who may read is checked at each call, before it.
	const reader = new Reader();
	/** The folders where a setup or a sync runs: a second one waits for no one, it is refused. */
	const busy = new Set<string>();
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
			/** Runs a change at `at` for a caller who may make it; `alone`: one such at a time in a folder. */
			const changing = async <T>(
				at: LocationInput,
				change: (site: Site, home: FolderPath) => Promise<T>,
				ctx: Ctx,
				alone = true,
			): Promise<T> => {
				if (principal.kind !== "person" || !(await mayChange(ctx)))
					throw forbidden("beads: changes are off", { message: messages.message("changesOff") });
				const { env, folder, home } = await placed(at, ctx);
				const site = { env, folder, actor: principal.name };
				if (!alone) return change(site, home);
				const key = `${at.machine}\n${folder}`;
				if (busy.has(key)) throw invalid("args", "beads: busy", { message: messages.message("busy") });
				busy.add(key);
				try {
					return await change(site, home);
				} finally {
					busy.delete(key);
				}
			};
			const views = self.get(ViewsStore, {});
			/** Whose views, of which database: a person's own, whichever of its folders they look from. */
			const mine = async (at: LocationInput, ctx: Ctx) => {
				if (principal.kind !== "person") throw forbidden("beads: only people keep views");
				const { env, folder } = await placed(at, ctx);
				const database = await reader.databaseOf(sourceOf(env, at.machine, folder), false, ctx);
				return { person: principal.person, database: `${at.machine}\n${database ?? folder}` };
			};
			return {
				list: async ({ at, known, fresh }, ctx) => {
					const { env, folder } = await placed(at, ctx);
					if (known === undefined && !(await installed(env, folder, ctx))) return { kind: "missing" };
					const snapshot = await reader.read(sourceOf(env, at.machine, folder), fresh ?? false, ctx);
					if (snapshot === undefined) return { kind: "none" };
					if (snapshot.version === known) return { kind: "same" };
					return { kind: "issues", ...snapshot };
				},
				show: async ({ at, id }, ctx) => {
					const { env, folder } = await placed(at, ctx);
					return showIssue(env, folder, id, ctx);
				},
				find: async ({ at, words }, ctx) => {
					const { env, folder } = await placed(at, ctx);
					return (await findIssues(env, folder, wordsInTexts(words), ctx)).slice(0, ISSUES_MAX);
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
					changing(
						at,
						async (site, home) => {
							if ((await databaseOf(site.env, site.folder, ctx)) !== undefined)
								throw invalid("args", "beads: set up already", { message: messages.message("alreadySetUp") });
							const files = await setUp(site, home, { audience, agents, name, unseen: unseen ?? false }, ctx);
							return { files: files.slice(0, 200) };
						},
						ctx,
					),
				sharing: async ({ at }, ctx) => {
					const { env, folder } = await placed(at, ctx);
					return sharingOf(env, folder, await mayChange(ctx), ctx);
				},
				connect: async ({ at, address }, ctx) => changing(at, (site) => connect(site, address, ctx), ctx),
				disconnect: async ({ at }, ctx) => {
					await changing(at, (site) => disconnect(site, ctx), ctx);
					return null;
				},
				sync: async ({ at, how, publish, keep }, ctx) =>
					changing(at, (site) => sync(site, { how, publish: publish ?? false, keep }, ctx), ctx),
				me: async (_args, ctx) => ({
					name: principal.kind === "person" ? principal.name : "",
					mayChange: await mayChange(ctx),
				}),
				act: async ({ at, id, seen, act }, ctx) =>
					changing(at, (site) => actOn(site, id, seen, act, ctx), ctx, false),
				undo: async ({ at, undo }, ctx) => {
					await changing(at, (site) => undoOn(site, undo, ctx), ctx, false);
					return null;
				},
				create: async ({ at, title, type, priority, parent }, ctx) =>
					changing(at, (site) => create(site, { title, type, priority, parent }, ctx), ctx, false),
				uncreate: async ({ at, id, revision }, ctx) => {
					await changing(at, (site) => uncreate(site, id, revision, ctx), ctx, false);
					return null;
				},
				edit: async ({ at, edit }, ctx) => {
					await changing(at, (site) => editOn(site, edit, ctx), ctx, false);
					return null;
				},
				relabel: async ({ at, relabel }, ctx) => changing(at, (site) => relabelOn(site, relabel, ctx), ctx, false),
				relate: async ({ at, relate }, ctx) => changing(at, (site) => relateOn(site, relate, ctx), ctx, false),
				doomed: async ({ at, id }, ctx) => {
					const { env, folder } = await placed(at, ctx);
					return doomedBy({ env, folder, actor: "" }, id, ctx);
				},
				remove: async ({ at, id, ids }, ctx) => {
					await changing(at, (site) => removeAll(site, id, ids, ctx), ctx, false);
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

/** What the reader reads the issues of `folder` with. */
const sourceOf = (env: ExecutionEnv, machine: string, folder: string): Source => ({
	machine,
	folder,
	database: (context) => databaseOf(env, folder, context),
	commit: (context) => commitOf(env, folder, context),
	list: (context) => listIssues(env, folder, context),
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
